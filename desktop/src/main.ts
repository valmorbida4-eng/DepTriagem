import {app, BrowserWindow, Menu, Notification, Tray, clipboard, dialog, safeStorage, ipcMain, nativeTheme, shell, session} from "electron";
import type {ReportProgress} from "./progress";
import {mkdirSync} from "node:fs";
import {stat} from "node:fs/promises";
import {spawn} from "node:child_process";
import {dirname, isAbsolute, join} from "node:path";
import {pathToFileURL} from "node:url";
import {exportAnalysis} from "./reports";
import {atomicJson, dataDir, message, resolveExecutable, trustSystemCertificates, saveSettings, settings} from "./system";
import {monitorReport, monitorStatus, runMonitor} from "./monitor";
import type {MonitorRun} from "./monitor-types";
import {checkUpdate, fetchUpdate, lastInstall, launchVerifiedUpdate, repository, type Update} from "./updates";
import {migratePreviousProfile} from "./migration";
import {isHelpVideoUrl} from "./help-videos";
import {clampZoom, stepZoom, zoomKey, type ZoomDirection} from "./zoom";
import {mcpDestination, monitorLockedByOther, reportsRoot, sharedHandlers, string, validAnalysis, type Handler, type Input} from "./handlers";

trustSystemCertificates();
const profile = join(dataDir, "electron");
mkdirSync(profile, {recursive: true});
app.setPath("userData", profile);
const index = join(__dirname, "index.html");
let window: BrowserWindow | undefined;
let manualWindow: BrowserWindow | undefined;
const manuals = new Map([["usage", "usuario.html"], ["integration", "integracoes.html"], ["diagnostics", "manutencao.html"]]
  .map(([key, file]) => [key, pathToFileURL(join(__dirname, "manuais", file)).href]));

async function openManual(name: string) {
  const url = manuals.get(name);
  if (!window || !url) throw new Error("Manual indispon\u00edvel.");
  if (!manualWindow) {
    manualWindow = new BrowserWindow({width: 880, height: 740, parent: window, autoHideMenuBar: true,
      title: "Manuais do DepTriagem", webPreferences: {sandbox: true, contextIsolation: true, nodeIntegration: false}});
    manualWindow.webContents.setWindowOpenHandler(() => ({action: "deny"}));
    manualWindow.webContents.on("will-navigate", (event, target) => {
      if (![...manuals.values()].includes(target)) event.preventDefault();
    });
    manualWindow.on("closed", () => { manualWindow = undefined; });
  }
  await manualWindow.loadURL(url);
  manualWindow?.focus();
}

let tray: Tray | undefined;
let quitting = false;
let monitorActive = false;

function openMonitor() {
  if (!window) createWindow();
  window?.show();
  window?.focus();
  window?.webContents.send("monitor:open");
}

async function updateTray() {
  monitorActive = Boolean((await monitorStatus()).config?.enabled);
  if (!monitorActive) {
    tray?.destroy();
    tray = undefined;
    return;
  }
  if (tray || process.platform !== "win32") return;
  const icon = await app.getFileIcon(process.execPath, {size: "small"});
  if (icon.isEmpty() || !monitorActive || tray) return;
  tray = new Tray(icon);
  tray.setToolTip("DepTriagem - Monitoramento GitHub");
  tray.setContextMenu(Menu.buildFromTemplate([
    {label: "Abrir monitoramento", click: openMonitor},
    {label: "Sair do DepTriagem", click: () => app.quit()},
  ]));
  tray.on("double-click", openMonitor);
}

function notifyMonitor(run: MonitorRun) {
  const added = run.repos.reduce((total, item) => total + (item.added || 0), 0);
  const failures = run.repos.filter(item => item.error).length + run.warnings.length;
  if ((added || failures) && Notification.isSupported()) {
    const notification = new Notification({
      title: added ? "DepTriagem - Novos achados" : "DepTriagem - Monitoramento com pendencias",
      body: added ? `${added} novo(s) achado(s). Abra o historico para ver os relatorios.`
        : "Consulte o historico do monitoramento.",
    });
    notification.on("click", openMonitor);
    notification.show();
  }
  window?.webContents.send("monitor:changed", run);
}

async function tickMonitor() {
  try {
    if (handingOff || await monitorLockedByOther()) return;
    const run = await runMonitor(false, step => window?.webContents.send("monitor:progress", step));
    if (run) notifyMonitor(run);
  } catch (error) {
    window?.webContents.send("monitor:error", message(error));
  }
}
let currentUpdate: Update | undefined;
let verifiedAsset: {path: string; version: string; digest: string} | undefined;
let handingOff = false;

const tokenProtectionAvailable = () => safeStorage.isEncryptionAvailable() &&
  (process.platform !== "linux" || !["basic_text", "unknown"].includes(safeStorage.getSelectedStorageBackend()));

function handlers(): Record<string, Handler> {
  const shared = sharedHandlers({
    mode: "desktop", packaged: app.isPackaged, dark: () => nativeTheme.shouldUseDarkColors,
    secrets: {
      available: tokenProtectionAvailable,
      encrypt: text => safeStorage.encryptString(text).toString("base64"),
      decrypt: encoded => safeStorage.decryptString(Buffer.from(encoded, "base64")),
    },
    busy: () => handingOff,
    monitorSaved: () => updateTray(),
    monitorFinished: run => notifyMonitor(run),
  });
  return {
    ...shared,
    "manual:open": (value: Input) => openManual(string(value.name)),
    "app:zoom": async (value: Input) => {
      const direction = value.direction;
      return direction === "in" || direction === "out" || direction === "reset" ? changeZoom(direction) : zoom;
    },
    "help:open-video": async (value: Input) => {
      if (!isHelpVideoUrl(value.url)) throw new Error("Endereço de vídeo inválido.");
      await shell.openExternal(value.url);
      return true;
    },
    "diagnostics:copy": async () => {
      clipboard.writeText(await shared["diagnostics:copy"]());
      return true;
    },
    "mcp:copy": async (value: Input) => {
      clipboard.writeText(await shared["mcp:copy"](value));
      return true;
    },
    "mcp:open-location": async (value: Input) => {
      const destination = mcpDestination(string(value.host), string(value.workspace).trim() || undefined);
      if (destination.needsWorkspace) throw new Error("Selecione a pasta de trabalho do cliente.");
      if ((await stat(destination.path).catch(() => undefined))?.isFile()) {
        shell.showItemInFolder(destination.path);
        return true;
      }
      let directory = dirname(destination.path);
      while (!(await stat(directory).catch(() => undefined))?.isDirectory()) {
        const parent = dirname(directory);
        if (directory === parent) throw new Error("Não foi possível localizar a pasta de configuração.");
        directory = parent;
      }
      const error = await shell.openPath(directory);
      if (error) throw new Error(error);
      return true;
    },
    "app:pick": async (value: Input) => {
      const type = string(value.type);
      const types: Record<string, Electron.FileFilter[]> = {
        report: [{name: "Arquivos JSON", extensions: ["json"]}],
        text: [{name: "Texto", extensions: ["txt", "md"]}],
        scanner: process.platform === "win32" ? [{name: "Executável Windows", extensions: ["exe"]}] : [],
        executable: process.platform === "win32" ? [{name: "Executável ou shim JavaScript", extensions: ["exe", "js"]}] : [],
        folder: [],
      };
      if (!Object.hasOwn(types, type) || !window) throw new Error("Tipo de arquivo inválido.");
      const result = await dialog.showOpenDialog(window, {
        properties: type === "folder" ? ["openDirectory"] : ["openFile"], filters: types[type],
      });
      return result.canceled ? null : result.filePaths[0];
    },
    "app:save-report": async (value: Input) => {
      if (!window || value.report === undefined) return false;
      const root = await reportsRoot();
      const choice = await dialog.showSaveDialog(window, {defaultPath: join(root, "deptriagem-relatorio.json"),
        filters: [{name: "Relatório JSON", extensions: ["json"]}]});
      if (choice.canceled || !choice.filePath) return false;
      await atomicJson(choice.filePath, value.report);
      return true;
    },
    "app:export-analysis": async (value: Input) => {
      const report = validAnalysis(value.report);
      if (!window || !report) return null;
      const root = await reportsRoot();
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const choice = await dialog.showSaveDialog(window, {title: "Nome da pasta da exportação",
        defaultPath: join(root, "deptriagem-" + stamp), buttonLabel: "Exportar"});
      return choice.canceled || !choice.filePath ? null : exportAnalysis(choice.filePath, report);
    },
    "github:login": async () => {
      if (process.platform !== "win32") throw new Error("Execute gh auth login --web no terminal.");
      const gh = await resolveExecutable("gh");
      const command = join(process.env.SystemRoot || "C:\\Windows", "System32", "cmd.exe");
      if (!isAbsolute(command) || /["%\r\n]/.test(gh)) throw new Error("Execute gh auth login --web no terminal.");
      return new Promise<boolean>((resolve, reject) => {
        const child = spawn(command, ["/d", "/v:off", "/k", `""${gh}" auth login --hostname github.com --web"`],
          {detached: true, stdio: "ignore", windowsVerbatimArguments: true,
            env: {...process.env, NoDefaultCurrentDirectoryInExePath: "1"}});
        child.once("error", reject);
        child.once("spawn", () => { child.unref(); resolve(true); });
      });
    },
    "monitor:open-report": async (value: Input) => {
      const path = await monitorReport(value.id, value.repo);
      if (!path || !(await stat(path).catch(() => undefined))?.isFile()) throw new Error("Relatorio indisponivel.");
      shell.showItemInFolder(path);
      return true;
    },
    "launcher:open": async () => {
      if (process.platform === "win32") {
        const shortcut = join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs", "Llama Desktop Launcher.lnk");
        if ((await stat(shortcut).catch(() => undefined))?.isFile() && !await shell.openPath(shortcut)) return true;
        throw new Error("Abra o Llama Desktop Launcher pelo menu Iniciar.");
      }
      const target = process.platform === "darwin" ? ["open", "-a", "Llama Desktop Launcher"] : ["llama-desktop-launcher"];
      const [program, ...args] = target;
      const executable = await resolveExecutable(program);
      return new Promise<boolean>((resolve, reject) => {
        const child = spawn(executable, args, {windowsHide: true, detached: true, stdio: "ignore",
          env: {...process.env, ...(process.platform === "win32" ? {NoDefaultCurrentDirectoryInExePath: "1"} : {})}});
        child.once("error", () => reject(new Error("Abra o Llama Desktop Launcher pelo menu ou pelo execut\u00e1vel instalado.")));
        if (process.platform === "darwin") {
          child.once("close", code => code === 0 ? resolve(true) : reject(new Error("Llama Desktop Launcher indispon\u00edvel.")));
        } else child.once("spawn", () => { child.unref(); resolve(true); });
      });
    },
    "update:last-install": () => lastInstall(),
    "update:check": async () => {
      verifiedAsset = undefined;
      currentUpdate = await checkUpdate();
      return currentUpdate;
    },
    "update:download": async (_: Input, progress?: ReportProgress) => {
      const update = currentUpdate;
      if (!update?.version || !update.sha256) throw new Error("Consulte as releases primeiro.");
      const path = await fetchUpdate(update, undefined, progress);
      verifiedAsset = {path, version: update.version, digest: update.sha256};
      if (process.platform !== "win32") shell.showItemInFolder(path);
      return {asset: path, canInstall: app.isPackaged && process.platform === "win32"};
    },
    "update:install": async () => {
      const asset = verifiedAsset;
      if (!app.isPackaged || !asset || !window || handingOff) throw new Error("Atualiza\u00e7\u00e3o verificada n\u00e3o dispon\u00edvel.");
      handingOff = true;
      try {
        if ((await monitorStatus()).running) throw new Error("Aguarde a execu\u00e7\u00e3o do monitoramento terminar.");
        const {response} = await dialog.showMessageBox(window, {type: "question", title: "Atualizar DepTriagem",
          buttons: ["Cancelar", "Abrir instalador"], defaultId: 0, cancelId: 0,
          message: "Salve o trabalho aberto antes de atualizar.", detail: "O DepTriagem fechar\u00e1 e o instalador ser\u00e1 exibido."});
        if (!response) { handingOff = false; return false; }
        await launchVerifiedUpdate(asset.path, process.execPath, asset.digest, asset.version);
        setImmediate(() => app.quit());
        return true;
      } catch (error) {
        handingOff = false;
        throw error;
      }
    },
    "update:open-release": () => shell.openExternal(currentUpdate?.url || `https://github.com/${repository}/releases`),
  };
}

let zoom = 1;
function applyZoom() {
  if (!window || window.isDestroyed()) return;
  window.webContents.setZoomFactor(zoom);
  window.webContents.send("zoom:changed", zoom);
}
function changeZoom(direction: ZoomDirection) {
  const next = stepZoom(zoom, direction);
  if (next !== zoom) {
    zoom = next;
    void saveSettings({zoom}).catch(() => undefined);
  }
  applyZoom();
  return zoom;
}

function createWindow() {
  const options: Electron.BrowserWindowConstructorOptions = {
    width: 1150, height: 780, minWidth: 820, minHeight: 600, title: "DepTriagem",
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0e151a" : "#eef4f1", autoHideMenuBar: true,
    webPreferences: {preload: join(__dirname, "preload.js"), contextIsolation: true, sandbox: true,
      nodeIntegration: false, devTools: !app.isPackaged, webSecurity: true, zoomFactor: zoom},
  };
  window = new BrowserWindow(options);
  window.webContents.on("before-input-event", (event, input) => {
    const direction = zoomKey(input);
    if (!direction) return;
    event.preventDefault();
    changeZoom(direction);
  });
  // Um giro da roda com Ctrl gera vários eventos seguidos: um degrau a cada 80 ms.
  let lastWheel = 0;
  window.webContents.on("zoom-changed", (_event, direction) => {
    if (Date.now() - lastWheel < 80) return;
    lastWheel = Date.now();
    changeZoom(direction);
  });
  window.webContents.on("did-finish-load", applyZoom);
  window.webContents.setWindowOpenHandler(() => ({action: "deny"}));
  window.webContents.on("will-navigate", event => event.preventDefault());
  window.webContents.on("will-attach-webview", event => event.preventDefault());
  window.on("close", event => {
    if (!quitting && tray && monitorActive) {
      event.preventDefault();
      window?.hide();
    }
  });
  window.on("closed", () => { window = undefined; });
  void window.loadFile(index);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("before-quit", () => { quitting = true; });
  if (process.platform === "win32") app.setAppUserModelId("io.github.valmorbida4-eng.deptriagem");
  app.on("second-instance", () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  });
  void app.whenReady().then(async () => {
    const migrationError = await migratePreviousProfile().then(() => false, () => true);
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    for (const [channel, handle] of Object.entries(handlers())) {
      ipcMain.handle(channel, async (event, parameters: unknown) => {
        if (!window || event.sender !== window.webContents || event.senderFrame?.url !== pathToFileURL(index).href ||
          event.senderFrame !== window.webContents.mainFrame) throw new Error("Origem do pedido inválida.");
        const input = (parameters || {}) as Input;
        const id = string(input.progressId);
        const progress: ReportProgress | undefined = /^[0-9-]{1,40}$/.test(id) ? step => {
          if (!event.sender.isDestroyed()) event.sender.send("operation:progress", id, step);
        } : undefined;
        try { return {ok: true, data: await handle(input, progress)}; }
        catch (error) { return {ok: false, message: message(error)}; }
      });
    }
    nativeTheme.on("updated", () => window?.webContents.send("theme:changed", nativeTheme.shouldUseDarkColors));
    zoom = clampZoom((await settings()).zoom);
    createWindow();
    if (migrationError) void dialog.showMessageBox({type: "warning", title: "Migração do perfil",
      message: "A cópia do perfil anterior ficou incompleta. Confira as preferências e os catálogos."});
    void updateTray().catch(error => window?.webContents.send("monitor:error", message(error)));
    void tickMonitor();
    const timer = setInterval(() => { void tickMonitor(); }, 30_000);
    app.once("will-quit", () => clearInterval(timer));
    app.on("activate", () => { if (!window) createWindow(); });
  });
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
}
