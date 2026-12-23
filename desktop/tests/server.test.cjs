const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const {spawnSync} = require("node:child_process");
const {test} = require("node:test");

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "deptriagem-server-"));
process.env.DEPTRIAGEM_DATA_DIR = profile;
delete process.env.DEPTRIAGEM_SERVER_TOKEN;
const build = path.join(__dirname, "..", "..", "build", "electron");
const server = require(path.join(build, "server.js"));
const handlers = require(path.join(build, "handlers.js"));

function request(port, target, {method = "GET", headers = {}, body} = {}) {
  return new Promise((resolve, reject) => {
    const call = http.request({host: "127.0.0.1", port, path: target, method, headers}, response => {
      const chunks = [];
      response.on("data", chunk => chunks.push(chunk));
      response.on("end", () => resolve({status: response.statusCode, headers: response.headers, text: Buffer.concat(chunks).toString()}));
    });
    call.on("error", reject);
    if (body !== undefined) call.write(body);
    call.end();
  });
}

async function started(t, options = {}) {
  const running = await server.startServer({port: 0, ...options});
  t.after(() => running.close());
  const login = await request(running.port, "/?token=" + encodeURIComponent(running.token));
  const cookie = login.headers["set-cookie"]?.[0]?.split(";")[0];
  const origin = `http://127.0.0.1:${running.port}`;
  const invoke = (channel, input = {}, headers = {}) => request(running.port, "/api/invoke/" + channel, {
    method: "POST", body: JSON.stringify(input),
    headers: {"Content-Type": "application/json", Cookie: cookie, Origin: origin, ...headers},
  });
  return {running, login, cookie, origin, invoke};
}

test("gera o token com permissão restrita, mantém entre reinícios e troca com --new-token", async () => {
  fs.rmSync(server.serverTokenFile, {force: true});
  const first = await server.serverToken();
  assert.equal(first.source, "generated");
  assert.ok(first.token.length >= 43);
  if (process.platform !== "win32") assert.equal(fs.statSync(server.serverTokenFile).mode & 0o777, 0o600);
  const again = await server.serverToken();
  assert.deepEqual(again, {token: first.token, source: "file"});
  const renewed = await server.serverToken(true);
  assert.notEqual(renewed.token, first.token);
  assert.equal(fs.readFileSync(server.serverTokenFile, "utf8").trim(), renewed.token);
});

test("DEPTRIAGEM_SERVER_TOKEN tem precedência e exige 32 caracteres", async t => {
  t.after(() => { delete process.env.DEPTRIAGEM_SERVER_TOKEN; });
  process.env.DEPTRIAGEM_SERVER_TOKEN = "x".repeat(40);
  assert.deepEqual(await server.serverToken(true), {token: "x".repeat(40), source: "environment"});
  process.env.DEPTRIAGEM_SERVER_TOKEN = "curto";
  await assert.rejects(server.serverToken(), /32 caracteres/);
});

test("escuta em loopback e responde 401 sem token válido", async t => {
  const {running} = await started(t);
  assert.equal(running.server.address().address, "127.0.0.1");
  assert.equal(running.exposed, false);
  assert.match(running.url, /^http:\/\/127\.0\.0\.1:\d+\/\?token=/);
  for (const target of ["/", "/renderer.js", "/manuais/usuario.html", "/api/events?client=abcdefgh"]) {
    assert.equal((await request(running.port, target)).status, 401, target);
  }
  assert.equal((await request(running.port, "/?token=errado")).status, 401);
  assert.equal((await request(running.port, "/api/invoke/app:state", {method: "POST", body: "{}",
    headers: {"Content-Type": "application/json"}})).status, 401);
});

test("troca o token da URL por cookie e redireciona sem o token", async t => {
  const {running, login, cookie} = await started(t);
  assert.equal(login.status, 303);
  assert.equal(login.headers.location, "./");
  assert.match(login.headers["set-cookie"][0], /HttpOnly; SameSite=Strict; Path=\//);
  assert.ok(!cookie.includes(running.token));
  const page = await request(running.port, "/", {headers: {Cookie: cookie}});
  assert.equal(page.status, 200);
  assert.match(page.text, /<script src="web-bridge.js" defer><\/script>\s*<script src="renderer.js" defer>/);
  assert.match(page.text, /connect-src 'self'/);
  assert.match(page.headers["content-security-policy"], /frame-ancestors 'none'/);
  assert.equal(page.headers["x-content-type-options"], "nosniff");
});

test("--new-token invalida o cookie anterior", async t => {
  const first = await started(t);
  await first.running.close();
  const second = await started(t, {newToken: true});
  assert.notEqual(second.running.token, first.running.token);
  assert.equal((await request(second.running.port, "/", {headers: {Cookie: first.cookie}})).status, 401);
  assert.equal((await request(second.running.port, "/", {headers: {Cookie: second.cookie}})).status, 200);
});

test("recusa Host e Origin desconhecidos e aceita o proxy autorizado", async t => {
  const {running, cookie, invoke} = await started(t, {allowHosts: ["exemplo-colab.example"]});
  assert.equal((await request(running.port, "/", {headers: {Cookie: cookie, Host: "atacante.example"}})).status, 403);
  assert.equal((await request(running.port, "/", {headers: {Cookie: cookie, Host: "exemplo-colab.example"}})).status, 200);
  assert.equal((await invoke("app:state", {}, {Origin: "http://atacante.example"})).status, 403);
  assert.equal((await invoke("app:state", {}, {Origin: "null"})).status, 403);
  assert.equal((await invoke("app:state", {}, {Origin: ""})).status, 403);
  assert.equal((await invoke("app:state", {}, {Origin: "https://exemplo-colab.example"})).status, 200);
  // Outra porta do mesmo computador é outra origem, mesmo sendo o mesmo site para o cookie.
  assert.equal((await invoke("app:state", {}, {Origin: `http://127.0.0.1:${running.port + 1}`})).status, 403);
  assert.equal((await invoke("app:state", {}, {Origin: `http://localhost:${running.port}`})).status, 403);
  assert.equal((await invoke("app:state", {}, {Origin: "http://exemplo-colab.example"})).status, 403);
});

test("o redirect do token preserva os outros parâmetros", async t => {
  const {running} = await started(t);
  const login = await request(running.port, `/manuais/usuario.html?token=${running.token}&secao=monitor`);
  assert.equal(login.status, 303);
  assert.equal(login.headers.location, "./usuario.html?secao=monitor");
});

test("valida método, tipo, tamanho e canal da API", async t => {
  const {running, invoke, cookie} = await started(t);
  const state = JSON.parse((await invoke("app:state")).text);
  assert.equal(state.ok, true);
  assert.equal(state.data.mode, "web");
  assert.equal((await invoke("system:exec")).status, 404);
  assert.equal((await request(running.port, "/api/invoke/app:state", {headers: {Cookie: cookie}})).status, 405);
  assert.equal((await invoke("app:state", {}, {"Content-Type": "text/plain"})).status, 415);
  const large = await invoke("app:state", {texto: "x".repeat(2 * 1024 * 1024 + 10)});
  assert.equal(large.status, 413);
  const bearer = await request(running.port, "/api/invoke/app:state", {method: "POST", body: "{}",
    headers: {"Content-Type": "application/json", Authorization: "Bearer " + running.token}});
  assert.equal(bearer.status, 200);
});

test("desativa no navegador o que depende do desktop, com orientação", async t => {
  const {invoke} = await started(t);
  for (const [channel, text] of [["update:check", /git pull/], ["update:install", /git pull/],
    ["github:login", /gh auth login/], ["app:pick", /digite o caminho/], ["launcher:open", /SSH/],
    ["launcher:remember-token", /DEPTRIAGEM_LAUNCHER_TOKEN/]]) {
    const reply = JSON.parse((await invoke(channel, {token: "t".repeat(40)})).text);
    assert.equal(reply.ok, false, channel);
    assert.match(reply.message, text, channel);
  }
  assert.deepEqual(JSON.parse((await invoke("update:last-install")).text), {ok: true, data: null});
  assert.deepEqual(JSON.parse((await invoke("launcher:token-status")).text), {ok: true, data: {protected: false, saved: false}});
});

test("serve apenas os arquivos estáticos da lista", async t => {
  const {running, cookie} = await started(t);
  const get = target => request(running.port, target, {headers: {Cookie: cookie}});
  assert.equal((await get("/manuais/usuario.html")).status, 200);
  assert.equal((await get("/web-bridge.js")).status, 200);
  for (const target of ["/../package.json", "/manuais/../main.js", "/manuais/..%2f..%2fpackage.json", "/main.js", "/server-token"]) {
    assert.equal((await get(target)).status, 404, target);
  }
});

test("envia o progresso da operação ao cliente que a pediu", async t => {
  const {running, cookie, invoke} = await started(t);
  const events = [];
  const stream = await new Promise(resolve => {
    const call = http.get({host: "127.0.0.1", port: running.port, path: "/api/events?client=cliente-teste-1",
      headers: {Cookie: cookie}}, resolve);
    t.after(() => call.destroy());
  });
  assert.equal(stream.headers["content-type"], "text/event-stream; charset=utf-8");
  stream.on("data", chunk => events.push(chunk.toString()));
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "deptriagem-projeto-"));
  fs.writeFileSync(path.join(folder, "package.json"), "{}");
  await invoke("project:analyze", {kind: "local", target: folder, models: false, progressId: "7",
    scanner: path.join(folder, "scanner-inexistente")}, {"X-DepTriagem-Client": "cliente-teste-1"});
  await new Promise(resolve => setTimeout(resolve, 100));
  const progress = events.join("").split("\n\n").filter(item => item.startsWith("event: operation:progress"));
  assert.ok(progress.length >= 1);
  assert.equal(JSON.parse(progress[0].split("\ndata: ")[1]).id, "7");
});

test("monitor no servidor respeita a trava de outro processo", async () => {
  fs.writeFileSync(handlers.monitorLockFile, String(process.ppid));
  await assert.rejects(server.startServer({port: 0, monitor: true}), /outro processo/);
  assert.equal(await handlers.monitorLockedByOther(), true);
  fs.writeFileSync(handlers.monitorLockFile, "999999999");
  assert.equal(await handlers.monitorLockedByOther(), false);
  const release = await handlers.acquireMonitorLock();
  assert.equal(fs.readFileSync(handlers.monitorLockFile, "utf8"), String(process.pid));
  await release();
  assert.equal(fs.existsSync(handlers.monitorLockFile), false);
});

test("o comando serve roda com Node puro, sem carregar o Electron", () => {
  const hook = path.join(profile, "sem-electron.cjs");
  fs.writeFileSync(hook, `const Module = require("node:module");
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === "electron") throw new Error("electron carregado");
  return load.call(this, request, ...rest);
};`);
  const result = spawnSync(process.execPath, ["--require", hook, "-e",
    `require(${JSON.stringify(path.join(build, "server.js"))}); require(${JSON.stringify(path.join(build, "cli.js"))});`, "--", "--help"],
  {encoding: "utf8", env: {...process.env, DEPTRIAGEM_DATA_DIR: profile, ELECTRON_RUN_AS_NODE: ""}});
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /serve \[--host 127\.0\.0\.1\]/);
});

test("preload, handlers e servidor usam a mesma lista de canais", () => {
  const preload = fs.readFileSync(path.join(__dirname, "..", "src", "preload.ts"), "utf8");
  const listed = [...preload.slice(0, preload.indexOf("]);")).matchAll(/"([a-z]+:[a-z-]+)"/g)].map(match => match[1]);
  assert.deepEqual([...listed].sort(), [...handlers.channels].sort());
  assert.throws(() => server.webIndex("<html></html>"), /CSP/);
});

test("a janela e o navegador só carregam vídeos do GitHub", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "src", "index.html"), "utf8");
  const media = "media-src https://github.com https://objects.githubusercontent.com https://release-assets.githubusercontent.com;";
  assert.ok(html.includes(media));
  assert.ok(server.webIndex(html).includes(media));
});
