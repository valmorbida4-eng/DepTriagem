import type {ReportProgress} from "./progress";
import {helpVideos} from "./help-videos";
import {mkdir, open, readFile, rm, stat} from "node:fs/promises";
import {homedir} from "node:os";
import {isAbsolute, join} from "node:path";
import {account, analyze, readRelato, repositories, review, type AnalyzeInput} from "./projects";
import {catalogStatus, installScanner, scanner, syncCatalogs} from "./catalogs";
import {control, deciderConfig, health, localModels, reviewerChat, roles, watchLauncher, type Role, type Chat} from "./launcher";
import {apiProviders, decideAnalysis, deciderProvider, listModels, modelConfig, modelEfforts, modelListings, modelPlan, testModel, triageWithModel, type Provider} from "./models";
import {atomicJson, cliTools, dataDir, json, message, port, run, saveSettings, settings, toolProgram, version, type Settings} from "./system";
import {keyArea, keyStore} from "./key-store";
import {monitorStatus, runMonitor, saveMonitor} from "./monitor";
import type {MonitorRun} from "./monitor-types";
import {mcpConfig, mcpConnection, mcpTarget, testMcp} from "./mcp";

/** Canais aceitos pela interface, iguais no preload do Electron e no servidor web. */
export const channels = [
  "app:state", "app:settings", "app:zoom", "app:pick", "app:read-report", "app:save-report", "app:export-analysis",
  "monitor:status", "monitor:save", "monitor:run", "monitor:open-report",
  "manual:open", "help:videos", "help:open-video", "diagnostics:copy",
  "tools:status", "model:credentials", "model:credential", "model:test", "model:list",
  "launcher:reviewer-models",
  "mcp:destination", "mcp:preview", "mcp:copy", "mcp:test", "mcp:open-location", "mcp:connection",
  "github:configured", "github:account", "github:repositories", "github:login", "project:analyze", "project:review",
  "catalog:status", "catalog:sync", "catalog:scanner", "catalog:install", "launcher:open",
  "launcher:control", "launcher:watch", "launcher:token-status", "launcher:remember-token", "launcher:forget-token", "launcher:health",
  "triage:run", "triage:test", "triage:models", "update:check", "update:download",
  "update:install", "update:last-install", "update:open-release",
] as const;
export type Channel = typeof channels[number];
export type Input = Record<string, unknown>;
export type Handler = (value: Input, progress?: ReportProgress) => unknown;

/** Operações que dependem de onde a interface roda: janela Electron ou navegador. */
export interface Secrets {
  available(): boolean;
  encrypt(text: string): string;
  decrypt(encoded: string): string;
}
export interface Host {
  mode: "desktop" | "web";
  packaged: boolean;
  dark(): boolean;
  secrets?: Secrets;
  /** Impede execuções do monitor enquanto o processo troca de versão. */
  busy?(): boolean;
  monitorSaved?(): Promise<void>;
  monitorFinished?(run: MonitorRun): void;
}

export function string(value: unknown) { return typeof value === "string" ? value : ""; }
export function optional(value: unknown) { return string(value).trim() || undefined; }
export function number(value: unknown) { return typeof value === "number" ? value : undefined; }
const chatInput = (value: unknown): Chat | undefined => {
  if (!value || typeof value !== "object") return undefined;
  const input = value as Input;
  return {port: number(input.port), model: optional(input.model), seconds: number(input.seconds)};
};

export async function validateReportsDir(folder: string) {
  if (!isAbsolute(folder) || !(await stat(folder).catch(() => undefined))?.isDirectory()) {
    throw new Error("Escolha uma pasta existente para salvar os relatórios em Configurações.");
  }
  return folder;
}

export async function reportsRoot(create = true) {
  const configured = (await settings()).reports_dir;
  const root = configured ? await validateReportsDir(configured) : join(dataDir, "reports");
  if (create) await mkdir(root, {recursive: true});
  return root;
}

export function validAnalysis(value: unknown) {
  if (!value || typeof value !== "object") return undefined;
  const report = value as Awaited<ReturnType<typeof analyze>>;
  if (report.schema_version !== 1 || !Array.isArray(report.findings) || !report.source) throw new Error("Relatório de análise inválido.");
  return report;
}

export async function selectedMcpTarget(input: Input) {
  const target = optional(input.target);
  switch (input.kind) {
    case "catalogs": return undefined;
    case "local":
      if (!target || !isAbsolute(target)) throw new Error("Selecione a pasta do projeto.");
      return mcpTarget(target, undefined, undefined, optional(input.commit));
    case "github":
      if (!target) throw new Error("Informe o repositório do GitHub.");
      return mcpTarget(undefined, target, optional(input.ref));
    default: throw new Error("Selecione o acesso do servidor MCP.");
  }
}

export function mcpDestination(host: string, workspace?: string) {
  const globalFiles = new Map([
    ["codex", [".codex", "config.toml"]],
    ["gemini", [".gemini", "settings.json"]],
    ["antigravity", [".gemini", "config", "mcp_config.json"]],
  ]);
  const projectFiles = new Map([
    ["claude", [".mcp.json"]], ["opencode", ["opencode.jsonc"]], ["opencode-v1", ["opencode.json"]],
    ["vscode", [".vscode", "mcp.json"]],
  ]);
  const globalFile = globalFiles.get(host);
  if (globalFile) return {path: join(homedir(), ...globalFile), needsWorkspace: false};
  const projectFile = projectFiles.get(host);
  if (!projectFile) throw new Error("Cliente MCP inválido.");
  if (workspace && isAbsolute(workspace)) return {path: join(workspace, ...projectFile), needsWorkspace: false};
  return {path: join(...projectFile), needsWorkspace: true};
}

export const launcherTokenFile = join(dataDir, "launcher-token.json");
export const apiKeysFile = join(dataDir, "api-keys.json");

export async function diagnosticsText() {
  const [status, scannerInfo] = await Promise.all([
    catalogStatus(), scanner().then(info => info.version, () => "indisponível"),
  ]);
  const sources = Object.entries(status).map(([name, item]) => ({
    fonte: name, data_fonte: item?.source_updated_at ?? null, baixado_em: item?.downloaded_at ?? null,
  }));
  return JSON.stringify({
    deptriagem: version, sistema: process.platform, arquitetura: process.arch,
    electron: process.versions.electron ?? null, node: process.versions.node, osv_scanner: scannerInfo, catalogos: sources,
  }, null, 2);
}

/** Trava entre processos para que só o desktop ou só o servidor execute o monitor. */
export const monitorLockFile = join(dataDir, "monitor.lock");
function alive(pid: number) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}
async function lockOwner() {
  const pid = Number((await readFile(monitorLockFile, "utf8").catch(() => "")).trim());
  return Number.isInteger(pid) && pid > 0 && pid !== process.pid && alive(pid) ? pid : undefined;
}
export async function monitorLockedByOther() { return Boolean(await lockOwner()); }
export async function acquireMonitorLock() {
  await mkdir(dataDir, {recursive: true});
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const file = await open(monitorLockFile, "wx", 0o600);
      await file.writeFile(String(process.pid));
      await file.close();
      return async () => {
        if (Number((await readFile(monitorLockFile, "utf8").catch(() => "")).trim()) === process.pid) await rm(monitorLockFile, {force: true});
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const owner = await lockOwner();
      if (owner) throw new Error(`O monitor já está sendo executado por outro processo do DepTriagem (PID ${owner}).`);
      await rm(monitorLockFile, {force: true});
    }
  }
  throw new Error("Não foi possível reservar o monitor.");
}

/** Handlers comuns ao Electron e ao servidor web; cada anfitrião acrescenta os seus. */
export function sharedHandlers(host: Host) {
  const keys = keyStore(apiKeysFile, host.secrets);
  const tokenProtectionAvailable = () => host.secrets?.available() ?? false;
  async function launcherToken(value: unknown, requestedPort?: number) {
    const explicit = optional(value);
    if (explicit) return explicit;
    if (!host.secrets || !tokenProtectionAvailable()) return undefined;
    const saved = await json<{encrypted: string; port: number}>(launcherTokenFile).catch(() => undefined);
    if (!saved || saved.port !== port(requestedPort, 8787)) return undefined;
    try { return host.secrets.decrypt(saved.encrypted); }
    catch { return undefined; }
  }
  async function tokenStatus() {
    return {protected: tokenProtectionAvailable(), saved: (await stat(launcherTokenFile).catch(() => undefined))?.isFile() ?? false};
  }
  async function automaticReviewer(primary: Chat | undefined, value: unknown, effort?: string) {
    const controlInput = value && typeof value === "object" ? value as Input : undefined;
    const selectedPort = number(controlInput?.port);
    const {source, ...chat} = await reviewerChat(primary, controlInput ? {
      port: selectedPort, token: await launcherToken(controlInput.token, selectedPort),
    } : undefined);
    return {source, model: modelConfig({provider: "launcher", ...chat, effort})};
  }
  return {
    "app:state": async () => ({version, settings: await settings(), dark: host.dark(), mode: host.mode,
      packaged: host.packaged, platform: process.platform, modelEfforts, modelListings, apiProviders}),
    "diagnostics:copy": () => diagnosticsText(),
    "help:videos": () => helpVideos(),
    "app:settings": async (value: Input) => {
      const patch: Settings = {};
      if (typeof value.catalog_dir === "string") patch.catalog_dir = value.catalog_dir.trim();
      if (typeof value.scanner === "string") patch.scanner = value.scanner.trim();
      if (typeof value.reports_dir === "string") {
        patch.reports_dir = value.reports_dir.trim() ? await validateReportsDir(value.reports_dir.trim()) : "";
      }
      if (value.theme === "system" || value.theme === "light" || value.theme === "dark") patch.theme = value.theme;
      if (typeof value.update_check === "boolean") patch.update_check = value.update_check;
      if (value.models !== undefined) patch.models = modelPlan(value.models);
      if (value.triage_decider !== undefined) patch.triage_decider = deciderConfig(value.triage_decider);
      if (value.launcher_reviewer && typeof value.launcher_reviewer === "object") {
        const {model, port: selectedPort} = chatInput(value.launcher_reviewer)!;
        if (model && (model.length > 120 || /[\x00-\x1f\x7f]/.test(model))) throw new Error("ID do Revisor local inválido.");
        patch.launcher_reviewer = {model, port: port(selectedPort, 8081)};
      }
      if (value.launcher_models && typeof value.launcher_models === "object") {
        const choices = value.launcher_models as Input;
        patch.launcher_models = Object.fromEntries(roles.flatMap(role => {
          const id = string(choices[role]);
          return /^m_[a-f0-9]{16}$/.test(id) ? [[role, id]] : [];
        }));
      }
      if (value.tools && typeof value.tools === "object" && !Array.isArray(value.tools)) {
        const input = value.tools as Input;
        const tools = {...(await settings()).tools};
        for (const tool of cliTools) {
          if (!Object.hasOwn(input, tool)) continue;
          const path = string(input[tool]).trim();
          if (!path) delete tools[tool];
          else if (path.length > 1024 || /[\x00-\x1f\x7f]/.test(path) || !isAbsolute(path)) {
            throw new Error(`Informe um caminho absoluto válido para o executável de ${tool}.`);
          } else tools[tool] = path;
        }
        patch.tools = tools;
      }
      return saveSettings(patch);
    },
    "tools:status": async () => Promise.all(cliTools.map(async tool => {
      try { return {tool, ...await toolProgram(tool)}; }
      catch (error) { return {tool, error: message(error)}; }
    })),
    "model:credentials": async (value: Input) => keys.status(keyArea(value.area)),
    "model:list": async (value: Input) => listModels(string(value.provider) as Provider, await keys.keys("analysis")),
    "launcher:reviewer-models": async (value: Input) => ({
      source: "Servidor do Revisor local",
      models: (await localModels(port(value.port, 8081))).map(id => ({id, label: id})),
    }),
    "model:credential": async (value: Input) => {
      const area = keyArea(value.area);
      const provider = string(value.provider) as Provider;
      if (value.key === "") await keys.remove(area, provider);
      else await keys.save(area, provider, value.key as string);
      return keys.status(area);
    },
    "model:test": async (value: Input) => {
      const local = chatInput(value.local);
      const selected = modelConfig(value.model);
      const auto = value.automaticReviewer === true ? await automaticReviewer(local, value.launcherControl, selected.effort) : undefined;
      const model = auto?.model ?? selected;
      const result = await testModel(model, await keys.keys("analysis"), {provider: "launcher", ...local});
      return auto && result.status === "connected"
        ? {...result, detail: `Conectado · ${auto.source === "dedicated" ? "Revisor dedicado" : "Modelo principal"} · ${model.model || "modelo-local"} · porta ${model.port ?? 8080}`} : result;
    },
    "mcp:destination": (value: Input) => mcpDestination(string(value.host), optional(value.workspace)),
    "mcp:preview": async (value: Input) => mcpConfig(string(value.host), await selectedMcpTarget(value), true),
    "mcp:copy": async (value: Input) => mcpConfig(string(value.host), await selectedMcpTarget(value), true),
    "mcp:test": async (value: Input, progress?: ReportProgress) => testMcp(await selectedMcpTarget(value), progress),
    "mcp:connection": async (value: Input) => mcpConnection(string(value.host), await selectedMcpTarget(value)),
    "app:read-report": (value: Input) => readRelato(string(value.path)),
    "github:configured": async () => {
      if (process.env.GH_TOKEN?.trim() || process.env.GITHUB_TOKEN?.trim()) return true;
      const result = await run("gh", ["config", "get", "user", "--host", "github.com"], {timeout: 5000})
        .catch(() => null);
      return result?.code === 0 && Boolean(result.output.toString().trim());
    },
    "github:account": () => account(),
    "github:repositories": () => repositories(),
    "project:analyze": async (value: Input, progress?: ReportProgress) => {
      const guidance = value.models === false ? undefined : chatInput(value.guidance);
      const models = value.models === false ? undefined : modelPlan(value.models);
      const auto = models && value.automaticReviewer === true
        ? await automaticReviewer(guidance, value.launcherControl, models.reviewer.effort) : undefined;
      if (models && auto) models.reviewer = auto.model;
      return analyze({
        kind: string(value.kind) as AnalyzeInput["kind"], target: string(value.target), ref: optional(value.ref),
        commit: optional(value.commit), catalog_dir: optional(value.catalog_dir), scanner: optional(value.scanner),
        models, reviewerLauncher: auto && {source: auto.source, model: auto.model.model ?? "modelo-local", port: auto.model.port ?? 8080},
        decider: value.decider ? deciderConfig(value.decider) : undefined, guidance,
        allowExternal: value.allowExternal === true,
        credentials: await keys.keys("analysis"), deciderCredentials: await keys.keys("decider"),
      }, progress);
    },
    "monitor:status": () => monitorStatus(),
    "monitor:save": async (value: Input) => {
      await saveMonitor(value);
      await host.monitorSaved?.();
      return monitorStatus();
    },
    "monitor:run": async (_: Input, progress?: ReportProgress) => {
      if (host.busy?.()) throw new Error("Uma atualização está em andamento.");
      if (await monitorLockedByOther()) throw new Error("O monitor está sendo executado por outro processo do DepTriagem.");
      const run = await runMonitor(true, progress);
      if (!run) throw new Error("Salve a configuracao ou aguarde a execucao em andamento.");
      host.monitorFinished?.(run);
      return monitorStatus();
    },
    "project:review": (value: Input) => review(string(value.osv), string(value.kev)),
    "catalog:status": (value: Input) => catalogStatus(optional(value.path)),
    "catalog:sync": (value: Input, progress?: ReportProgress) => syncCatalogs(optional(value.path), value.source || undefined, progress,
      optional(value.scanner)),
    "catalog:scanner": (value: Input) => scanner(optional(value.path)),
    "catalog:install": (_: Input, progress?: ReportProgress) => installScanner(progress),
    "launcher:token-status": () => tokenStatus(),
    "launcher:remember-token": async (value: Input) => {
      const token = optional(value.token);
      if (!token || !/^[\x21-\x7e]{32,256}$/.test(token)) throw new Error("Informe o token de controle do Launcher.");
      if (!host.secrets || !tokenProtectionAvailable()) {
        throw new Error(host.mode === "web"
          ? "No modo servidor, defina DEPTRIAGEM_LAUNCHER_TOKEN no ambiente do servidor."
          : "O armazenamento protegido não está disponível neste sistema.");
      }
      await atomicJson(launcherTokenFile, {port: port(number(value.port), 8787), encrypted: host.secrets.encrypt(token)});
      return tokenStatus();
    },
    "launcher:forget-token": async () => {
      await rm(launcherTokenFile, {force: true});
      return tokenStatus();
    },
    "launcher:watch": async (value: Input) => watchLauncher({port: number(value.port), token: await launcherToken(value.token, number(value.port))}),
    "launcher:control": async (value: Input) => control(string(value.action), {role: optional(value.role) as Role | undefined,
      port: number(value.port), token: await launcherToken(value.token, number(value.port)), model_id: optional(value.model_id)}),
    "launcher:health": (value: Input) => Promise.all([
      health("chat", number(value.chat)), health("decider", number(value.decider)),
    ]),
    "triage:run": async (value: Input) => {
      const decider = deciderConfig(value.decider);
      const note = value.note === true ? decider.mode === "chat" ?
        {port: decider.port, model: decider.model} : chatInput(value.launcherChat) : undefined;
      return triageWithModel(string(value.report), decider, undefined, note, value.allowExternal === true, await keys.keys("decider"));
    },
    "triage:test": async (value: Input) => {
      const decider = deciderConfig(value.decider);
      const deciderKeys = await keys.keys("decider");
      const result = value.analysis === true ? await decideAnalysis({
        packages_reported: 3, findings_count: 1, maximum_priority_count: 1,
        coverage: "inventory_scanned", coverage_issues: [],
      }, decider, true, deciderKeys) : await triageWithModel("Relato fictício: o botão Voltar voltou para a página inicial.", decider,
        undefined, undefined, true, deciderKeys);
      return {ok: result.reason !== "decider_unavailable", detail: result.detail};
    },
    "triage:models": async (value: Input) => {
      const decider = deciderConfig(value.decider);
      if (decider.mode === "chat") {
        return {source: "Servidor local em 127.0.0.1", models: (await localModels(decider.port)).map(id => ({id, label: id}))};
      }
      return listModels(deciderProvider(decider.mode), await keys.keys("decider"), "decider");
    },
  } satisfies Partial<Record<Channel, Handler>>;
}

