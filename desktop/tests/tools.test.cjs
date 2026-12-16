const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {test} = require("node:test");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "deptriagem-tools-"));
const home = path.join(root, "home");
const pathDir = path.join(root, "bin");
fs.mkdirSync(home);
fs.mkdirSync(pathDir);
process.env.DEPTRIAGEM_DATA_DIR = path.join(root, "profile");
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.APPDATA = path.join(root, "appdata");
process.env.LOCALAPPDATA = path.join(root, "localappdata");
process.env.PATH = pathDir;
delete process.env.DEPTRIAGEM_CLAUDE_PATH;
delete process.env.DEPTRIAGEM_OPENCODE_PATH;
const build = path.join(__dirname, "..", "..", "build", "electron");
const system = require(path.join(build, "system.js"));
const handlers = require(path.join(build, "handlers.js"));
const models = require(path.join(build, "models.js"));

const windows = process.platform === "win32";
const exe = name => windows ? name + ".exe" : name;
function file(...parts) {
  const target = path.join(root, ...parts);
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.writeFileSync(target, "#!/bin/sh\n", {mode: 0o755});
  return target;
}
const settingsFile = path.join(process.env.DEPTRIAGEM_DATA_DIR, "settings.json");
const resetSettings = () => fs.rmSync(settingsFile, {force: true});
test.afterEach(() => {
  system.setToolOverrides({});
  delete process.env.DEPTRIAGEM_CLAUDE_PATH;
  delete process.env.DEPTRIAGEM_OPENCODE_PATH;
  resetSettings();
});
test.after(() => fs.rmSync(root, {recursive: true, force: true}));

test("a ordem de busca é opção da CLI, Configurações, variável, local conhecido e PATH", async () => {
  const cli = file("manual", exe("claude-cli"));
  const configured = file("manual", exe("claude-settings"));
  const env = file("manual", exe("claude-env"));
  const known = file("home", ".local", "bin", exe("claude"));
  const onPath = file("bin", exe("claude"));
  assert.equal(known, path.join(home, ".local", "bin", exe("claude")));
  system.setToolOverrides({claude: cli});
  await system.saveSettings({tools: {claude: configured}});
  process.env.DEPTRIAGEM_CLAUDE_PATH = env;
  assert.deepEqual(await system.toolProgram("claude"), {program: cli, source: "cli"});
  system.setToolOverrides({});
  assert.deepEqual(await system.toolProgram("claude"), {program: configured, source: "settings"});
  resetSettings();
  assert.deepEqual(await system.toolProgram("claude"), {program: env, source: "env"});
  delete process.env.DEPTRIAGEM_CLAUDE_PATH;
  assert.deepEqual(await system.toolProgram("claude"), {program: known, source: "known"});
  fs.rmSync(known);
  const found = await system.toolProgram("claude");
  assert.equal(found.source, "path");
  assert.equal(path.resolve(found.program), path.resolve(onPath));
});

test("caminho relativo é recusado e caminho inexistente não cai para a próxima fonte", async () => {
  file("bin", exe("opencode"));
  system.setToolOverrides({opencode: "opencode.exe"});
  await assert.rejects(system.toolProgram("opencode"), /O caminho do OpenCode CLI precisa ser absoluto: opencode\.exe/);
  const missing = path.join(root, "nada", exe("opencode"));
  system.setToolOverrides({opencode: missing});
  await assert.rejects(system.toolProgram("opencode"), error => error.message === `O caminho configurado para o OpenCode CLI não existe: ${missing}`);
  system.setToolOverrides({});
  process.env.DEPTRIAGEM_OPENCODE_PATH = missing;
  await assert.rejects(system.toolProgram("opencode"), /não existe/);
});

test("valor vazio ou só com espaços conta como não configurado", async () => {
  const onPath = file("bin", exe("opencode"));
  system.setToolOverrides({opencode: "   "});
  process.env.DEPTRIAGEM_OPENCODE_PATH = "  ";
  await system.saveSettings({tools: {opencode: ""}});
  const found = await system.toolProgram("opencode");
  assert.equal(found.source, "path");
  assert.equal(path.resolve(found.program), path.resolve(onPath));
});

test("sem executável, o erro orienta a configuração", async () => {
  fs.rmSync(path.join(pathDir, exe("agy")), {force: true});
  await assert.rejects(system.toolProgram("agy"), error => error.message ===
    "Não foi possível localizar o Antigravity CLI (agy). Informe o caminho em Configurações → Modelos de IA → " +
    "Executáveis dos CLIs, com --agy-path ou com DEPTRIAGEM_AGY_PATH.");
  await assert.rejects(system.resolveExecutable("git-inexistente"), /nas pastas absolutas do PATH/);
});

test("o handler de Configurações valida e mescla os caminhos dos CLIs", async () => {
  const settings = handlers.sharedHandlers({})["app:settings"];
  const claude = file("manual", exe("claude"));
  const codex = file("manual", "codex.js");
  let saved = await settings({tools: {claude, desconhecido: claude}});
  assert.deepEqual(saved.tools, {claude});
  saved = await settings({tools: {codex}});
  assert.deepEqual(saved.tools, {claude, codex});
  await assert.rejects(settings({tools: {agy: "relativo/agy"}}), /caminho absoluto/);
  await assert.rejects(settings({tools: {agy: path.join(root, "a".repeat(1100))}}), /caminho absoluto/);
  await assert.rejects(settings({tools: {agy: path.join(root, "a\nb")}}), /caminho absoluto/);
  saved = await settings({tools: {claude: ""}});
  assert.deepEqual(saved.tools, {codex});
  const status = await handlers.sharedHandlers({})["tools:status"]({});
  assert.deepEqual(status.find(item => item.tool === "codex"), {tool: "codex", program: codex, source: "settings"});
  assert.deepEqual(status.find(item => item.tool === "agy").error?.includes("--agy-path"), true);
});

test("a recusa de versão do OpenCode informa a versão e o caminho encontrados", async t => {
  const fake = file("manual", exe("opencode-falso"));
  process.env.DEPTRIAGEM_OPENCODE_PATH = fake;
  const calls = [];
  // No Windows não há como criar um .exe falso portátil; o processo é simulado e o caminho resolvido é verificado.
  t.mock.method(system, "run", async (program, args) => {
    calls.push({program, args});
    return {code: 0, output: Buffer.from("opencode v3.0.0\n"), diagnostics: ""};
  });
  await assert.rejects(models.listModels("opencode-cli"),
    error => error.message === `Instale o OpenCode CLI 1.x ou 2.x. Encontrado: opencode v3.0.0 em ${fake}.`);
  assert.deepEqual(calls[0], {program: fake, args: ["--version"]});
});
