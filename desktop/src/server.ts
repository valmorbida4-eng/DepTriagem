import {createHmac, randomBytes, timingSafeEqual} from "node:crypto";
import {createReadStream} from "node:fs";
import {chmod, mkdir, readFile, readdir, stat, writeFile} from "node:fs/promises";
import {createServer, type IncomingMessage, type Server, type ServerResponse} from "node:http";
import type {AddressInfo} from "node:net";
import {basename, extname, join} from "node:path";
import {exportAnalysis} from "./reports";
import {dataDir, message} from "./system";
import {monitorReport, runMonitor} from "./monitor";
import {acquireMonitorLock, channels, mcpDestination, reportsRoot, sharedHandlers, string, validAnalysis, type Handler, type Input} from "./handlers";
import type {ReportProgress} from "./progress";

export const serverTokenFile = join(dataDir, "server-token");
const loopbackNames = ["127.0.0.1", "localhost", "::1", "[::1]"];
const bodyLimit = 2 * 1024 * 1024;
const downloadTtl = 10 * 60_000;
const maxStreamsPerClient = 4, maxStreams = 32, maxPendingRefusals = 32;
const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
};
const webCsp = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; " +
  "media-src https://github.com https://objects.githubusercontent.com https://release-assets.githubusercontent.com; " +
  "object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export interface ServeOptions {
  host?: string;
  port?: number;
  newToken?: boolean;
  monitor?: boolean;
  allowHosts?: string[];
  /** Pasta com index.html, renderer.js, web-bridge.js e manuais. */
  root?: string;
}

/** Token do servidor: variável de ambiente, arquivo do perfil ou um novo, gravado só para o usuário. */
export async function serverToken(renew = false) {
  const configured = process.env.DEPTRIAGEM_SERVER_TOKEN?.trim();
  if (configured) {
    if (configured.length < 32 || /[^\x21-\x7e]/.test(configured)) {
      throw new Error("DEPTRIAGEM_SERVER_TOKEN precisa de ao menos 32 caracteres ASCII visíveis.");
    }
    return {token: configured, source: "environment" as const};
  }
  if (!renew) {
    const saved = (await readFile(serverTokenFile, "utf8").catch(() => "")).trim();
    if (/^[A-Za-z0-9_-]{43,}$/.test(saved)) {
      await chmod(serverTokenFile, 0o600).catch(() => undefined);
      return {token: saved, source: "file" as const};
    }
  }
  await mkdir(dataDir, {recursive: true});
  const token = randomBytes(32).toString("base64url");
  await writeFile(serverTokenFile, token + "\n", {mode: 0o600});
  await chmod(serverTokenFile, 0o600).catch(() => undefined);
  return {token, source: "generated" as const};
}

function hostName(header: string | undefined) {
  if (!header) return "";
  const value = header.trim().toLowerCase();
  if (value.startsWith("[")) return value.slice(0, value.indexOf("]") + 1);
  return value.replace(/:\d+$/, "");
}

/** Origem completa (esquema, host e porta) igual à do pedido, ou um proxy HTTPS liberado com --allow-host. */
function sameOriginWith(origin: string, request: IncomingMessage, proxyHosts: Set<string>) {
  try {
    const parsed = new URL(origin);
    if (parsed.host.toLowerCase() === (request.headers.host || "").trim().toLowerCase()) return true;
    return parsed.protocol === "https:" && proxyHosts.has(hostName(parsed.host));
  } catch { return false; }
}

function equal(a: string, b: string) {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function cookies(request: IncomingMessage) {
  return Object.fromEntries((request.headers.cookie || "").split(";").flatMap(part => {
    const index = part.indexOf("=");
    return index > 0 ? [[part.slice(0, index).trim(), part.slice(index + 1).trim()]] : [];
  }));
}

async function body(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > bodyLimit) throw Object.assign(new Error("Pedido grande demais."), {status: 413});
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) return {};
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw Object.assign(new Error("JSON inválido."), {status: 400});
  return parsed as Input;
}

async function staticFiles(root: string) {
  const files = new Map<string, string>();
  for (const name of ["style.css", "renderer.js", "web-bridge.js"]) files.set("/" + name, join(root, name));
  const manuals = join(root, "manuais");
  for (const entry of await readdir(manuals, {withFileTypes: true}).catch(() => [])) {
    if (entry.isFile() && /^[\w.-]+$/.test(entry.name)) files.set("/manuais/" + entry.name, join(manuals, entry.name));
  }
  return files;
}

/** Página igual à do Electron, com a ponte HTTP antes do renderer e conexão liberada para a própria origem. */
export function webIndex(html: string) {
  const csp = /<meta http-equiv="Content-Security-Policy" content="[^"]*">/;
  const script = '<script src="renderer.js" defer></script>';
  if (!csp.test(html) || !html.includes(script)) throw new Error("index.html sem a CSP ou o script esperado.");
  return html.replace(csp, `<meta http-equiv="Content-Security-Policy" content="${webCsp}">`)
    .replace(script, '<script src="web-bridge.js" defer></script>\n' + script);
}

export async function startServer(options: ServeOptions = {}) {
  const host = options.host || "127.0.0.1";
  const root = options.root || __dirname;
  const {token, source} = await serverToken(options.newToken);
  const session = createHmac("sha256", token).update("deptriagem-web-session-v1").digest("base64url");
  const allowed = new Set([...loopbackNames, ...(options.allowHosts ?? []).map(item => hostName(item))]);
  if (!["0.0.0.0", "::"].includes(host)) allowed.add(hostName(host.includes(":") && !host.startsWith("[") ? `[${host}]` : host));
  const index = webIndex(await readFile(join(root, "index.html"), "utf8"));
  const files = await staticFiles(root);
  const downloads = new Map<string, {path: string; expires: number}>();
  const streams = new Map<ServerResponse, string>();
  // Falhas contadas por endereço; acima do limite de recusas pendentes, responde sem atraso.
  const failures = new Map<string, number>();
  let pendingRefusals = 0;
  const proxyHosts = new Set((options.allowHosts ?? []).map(item => hostName(item)));

  const send = (client: string | undefined, event: string, data: unknown) => {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const [response, owner] of streams) if (!client || owner === client) response.write(payload);
  };
  const offer = (path: string) => {
    const now = Date.now();
    for (const [key, item] of downloads) if (item.expires <= now) downloads.delete(key);
    const id = randomBytes(18).toString("base64url");
    downloads.set(id, {path, expires: now + downloadTtl});
    return "api/file/" + id;
  };
  const sameOrigin = (origin: string, request: IncomingMessage) => sameOriginWith(origin, request, proxyHosts);
  const unavailable = (text: string) => () => { throw new Error(text); };
  const shared = sharedHandlers({mode: "web", packaged: false, dark: () => false,
    monitorFinished: run => send(undefined, "monitor:changed", run)});
  const handlers: Record<string, Handler> = {
    ...shared,
    "app:pick": unavailable("No navegador, digite o caminho no servidor no campo correspondente."),
    "app:save-report": unavailable("No navegador, o relatório é baixado pela própria página."),
    "manual:open": unavailable("No navegador, os manuais abrem em uma nova aba."),
    "app:zoom": unavailable("No navegador, use o zoom da página."),
    "help:open-video": unavailable("No navegador, o vídeo abre em uma nova aba."),
    "app:export-analysis": async (value: Input) => {
      const report = validAnalysis(value.report);
      if (!report) return null;
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      return exportAnalysis(join(await reportsRoot(), "deptriagem-" + stamp), report);
    },
    "mcp:open-location": async (value: Input) => {
      const destination = mcpDestination(string(value.host), string(value.workspace).trim() || undefined);
      if (destination.needsWorkspace) throw new Error("Selecione a pasta de trabalho do cliente.");
      throw new Error("No modo servidor, edite o arquivo no próprio servidor: " + destination.path);
    },
    "monitor:open-report": async (value: Input) => {
      const path = await monitorReport(value.id, value.repo);
      if (!path || !(await stat(path).catch(() => undefined))?.isFile()) throw new Error("Relatorio indisponivel.");
      return {download: offer(path), name: basename(path)};
    },
    "github:login": unavailable("No modo servidor, execute gh auth login no terminal do servidor ou defina GH_TOKEN."),
    "launcher:open": unavailable("No modo servidor, inicie o Launcher na máquina dele e encaminhe as portas por SSH."),
    "update:last-install": () => null,
    "update:check": unavailable("No modo servidor, atualize com git pull, npm ci e npm run build."),
    "update:download": unavailable("No modo servidor, atualize com git pull, npm ci e npm run build."),
    "update:install": unavailable("No modo servidor, atualize com git pull, npm ci e npm run build."),
    "update:open-release": unavailable("No modo servidor, consulte as releases em github.com/valmorbida4-eng/DepTriagem."),
  };
  const missing = channels.filter(channel => !Object.hasOwn(handlers, channel));
  if (missing.length) throw new Error("Canais sem implementação no servidor: " + missing.join(", "));

  const headers = (response: ServerResponse) => {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("Content-Security-Policy", webCsp);
    response.setHeader("Cache-Control", "no-store");
  };
  const reply = (response: ServerResponse, status: number, text: string, type = "text/plain; charset=utf-8") => {
    response.writeHead(status, {"Content-Type": type});
    response.end(text);
  };
  const refuse = async (request: IncomingMessage, response: ServerResponse) => {
    const address = request.socket.remoteAddress || "";
    const count = Math.min((failures.get(address) ?? 0) + 1, 6);
    failures.set(address, count);
    if (failures.size > 1000) failures.clear();
    if (pendingRefusals < maxPendingRefusals) {
      pendingRefusals++;
      try { await new Promise(resolve => setTimeout(resolve, 100 * 2 ** count)); }
      finally { pendingRefusals--; }
    }
    reply(response, 401, "Acesso negado. Abra o link com ?token= impresso pelo servidor.");
  };

  async function handle(request: IncomingMessage, response: ServerResponse) {
    headers(response);
    if (!allowed.has(hostName(request.headers.host))) return reply(response, 403, "Host não permitido. Use --allow-host para o nome do proxy.");
    const url = new URL(request.url || "/", "http://local");
    const offered = url.searchParams.get("token");
    if (offered !== null) {
      if (!equal(offered, token)) return refuse(request, response);
      failures.delete(request.socket.remoteAddress || "");
      url.searchParams.delete("token");
      const secure = request.headers["x-forwarded-proto"] === "https" || "encrypted" in request.socket;
      response.writeHead(303, {
        "Set-Cookie": `deptriagem_session=${session}; HttpOnly; SameSite=Strict; Path=/${secure ? "; Secure" : ""}`,
        Location: "./" + (url.pathname.endsWith("/") ? "" : basename(url.pathname)) + url.search,
      });
      return response.end();
    }
    const bearer = /^Bearer (.+)$/.exec(request.headers.authorization || "")?.[1];
    const byCookie = equal(cookies(request).deptriagem_session || "", session);
    if (!byCookie && !(bearer && equal(bearer, token))) return refuse(request, response);
    failures.delete(request.socket.remoteAddress || "");

    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      return reply(response, 200, index, types[".html"]);
    }
    if (request.method === "GET" && files.has(url.pathname)) {
      const path = files.get(url.pathname)!;
      response.writeHead(200, {"Content-Type": types[extname(path)] || "application/octet-stream"});
      return createReadStream(path).on("error", () => response.destroy()).pipe(response);
    }
    if (request.method === "GET" && url.pathname.startsWith("/api/file/")) {
      const offeredFile = downloads.get(url.pathname.slice("/api/file/".length));
      const path = offeredFile && offeredFile.expires > Date.now() ? offeredFile.path : undefined;
      if (!path) return reply(response, 404, "Arquivo indisponível.");
      response.writeHead(200, {"Content-Type": types[extname(path)] || "application/octet-stream",
        "Content-Disposition": `attachment; filename="${basename(path).replace(/[^\w.-]/g, "_")}"`});
      return createReadStream(path).on("error", () => response.destroy()).pipe(response);
    }
    if (request.method === "GET" && url.pathname === "/api/events") {
      const client = url.searchParams.get("client") || "";
      if (!/^[\w-]{8,64}$/.test(client)) return reply(response, 400, "Cliente inválido.");
      response.writeHead(200, {"Content-Type": "text/event-stream; charset=utf-8", Connection: "keep-alive"});
      response.write(": conectado\n\n");
      const own = [...streams].filter(([, owner]) => owner === client).map(([item]) => item);
      for (const old of own.slice(0, Math.max(0, own.length - maxStreamsPerClient + 1))) { streams.delete(old); old.end(); }
      if (streams.size >= maxStreams) { const [oldest] = streams.keys(); streams.delete(oldest); oldest.end(); }
      streams.set(response, client);
      request.on("close", () => streams.delete(response));
      return;
    }
    const invoke = /^\/api\/invoke\/([a-z]+:[a-z-]+)$/.exec(url.pathname);
    if (invoke) {
      if (request.method !== "POST") return reply(response, 405, "Use POST.");
      const channel = invoke[1];
      const handler = (channels as readonly string[]).includes(channel) ? handlers[channel] : undefined;
      if (!handler) return reply(response, 404, "Operação inválida.");
      if (!/^application\/json\b/i.test(request.headers["content-type"] || "")) return reply(response, 415, "Envie JSON.");
      const origin = request.headers.origin;
      if (origin ? !sameOrigin(origin, request) : !bearer) return reply(response, 403, "Origem do pedido inválida.");
      let input: Input;
      try { input = await body(request); }
      catch (error) { return reply(response, (error as {status?: number}).status ?? 400, message(error)); }
      const client = string(request.headers["x-deptriagem-client"]);
      const id = string(input.progressId);
      const progress: ReportProgress | undefined = /^[0-9-]{1,40}$/.test(id) && /^[\w-]{8,64}$/.test(client)
        ? step => send(client, "operation:progress", {id, step}) : undefined;
      let result: unknown;
      try { result = {ok: true, data: await handler(input, progress)}; }
      catch (error) { result = {ok: false, message: message(error)}; }
      return reply(response, 200, JSON.stringify(result ?? null), types[".json"]);
    }
    return reply(response, 404, "Não encontrado.");
  }

  let releaseMonitor: (() => Promise<void>) | undefined;
  let timer: NodeJS.Timeout | undefined;
  if (options.monitor) {
    releaseMonitor = await acquireMonitorLock();
    const tick = async () => {
      try {
        const run = await runMonitor(false, step => send(undefined, "monitor:progress", step));
        if (run) send(undefined, "monitor:changed", run);
      } catch (error) { send(undefined, "monitor:error", message(error)); }
    };
    void tick();
    timer = setInterval(() => { void tick(); }, 30_000);
  }
  const heartbeat = setInterval(() => { for (const response of streams.keys()) response.write(": ativo\n\n"); }, 25_000);

  const server: Server = createServer((request, response) => {
    handle(request, response).catch(error => {
      if (!response.headersSent) reply(response, 500, message(error));
      else response.destroy();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 8899, host, () => { server.off("error", reject); resolve(); });
  });
  const address = server.address() as AddressInfo;
  const shown = ["0.0.0.0", "::"].includes(host) ? "127.0.0.1" : host.includes(":") ? `[${host}]` : host;
  return {
    server, token, tokenSource: source, port: address.port,
    url: `http://${shown}:${address.port}/?token=${token}`,
    exposed: !loopbackNames.includes(host),
    async close() {
      clearInterval(heartbeat);
      if (timer) clearInterval(timer);
      for (const response of streams.keys()) response.end();
      await new Promise<void>(resolve => server.close(() => resolve()));
      await releaseMonitor?.();
    },
  };
}
