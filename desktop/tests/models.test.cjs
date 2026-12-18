const assert = require("node:assert/strict");
const {test} = require("node:test");
const {mkdtemp, writeFile, mkdir, rm} = require("node:fs/promises");
const {tmpdir} = require("node:os");
const {join} = require("node:path");
// Os CLIs são simulados por t.mock.method(system, "run"); arquivos falsos tornam a resolução independente da máquina.
const fakeTools = require("node:fs").mkdtempSync(join(tmpdir(), "deptriagem-fake-tools-"));
for (const tool of ["claude", "codex", "opencode", "agy"]) {
  const fake = join(fakeTools, tool + ".exe");
  require("node:fs").writeFileSync(fake, "");
  process.env[`DEPTRIAGEM_${tool.toUpperCase()}_PATH`] = fake;
}
process.on("exit", () => require("node:fs").rmSync(fakeTools, {recursive: true, force: true}));
const system = require("../../build/electron/system");
const {modelGuidance, modelPlan, modelConfig, testModel, listModels, triageWithModel} = require("../../build/electron/models");

test("pares de provedores independentes, consentimento e inventário local", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, request) => {
    const input = JSON.parse(request.body);
    calls.push({url: String(url), input});
    const content = JSON.stringify({checks: [calls.length === 1 ? "review_lockfiles" : "review_catalog_coverage"]});
    if (String(url).startsWith("https://api.openai.com")) {
      return Response.json({output: [{type: "message", content: [{type: "output_text", text: content}]}]});
    }
    if (String(url).startsWith("https://generativelanguage")) {
      return Response.json({candidates: [{content: {parts: [{text: content}]}}]});
    }
    return Response.json({choices: [{message: {content}}]});
  });
  const evidence = {languages: {TypeScript: 5}, coverage_issues: ["no_packages_scanned"], findings_count: 0};
  const inventory = {packages: [{name: "internal-package", version: "1.2.3"}]};
  const keys = {openai: "fake-openai", gemini: "fake-gemini", opencode: "fake-zen"};
  for (const [agent, reviewer] of [
    ["launcher", "launcher"], ["launcher", "gemini"], ["openai", "opencode"], ["gemini", "gemini"],
  ]) {
    calls.length = 0;
    const plan = modelPlan({agent: {provider: agent, model: "example-a", port: 8081},
      reviewer: {provider: reviewer, model: "example-b", port: 8082}});
    const result = await modelGuidance(evidence, plan, true, keys, undefined, inventory);
    assert.deepEqual(result.roles.map(item => [item.provider, item.status]), [[agent, "suggestions"], [reviewer, "suggestions"]]);
    assert.equal(result.checks.length, 2);
    assert.match(JSON.stringify(calls[1].input), /previous_checks.*review_lockfiles/);
    for (const call of calls) {
      assert.equal(JSON.stringify(call.input).includes("internal-package"), call.url.startsWith("http://127.0.0.1"));
    }
  }
  calls.length = 0;
  const denied = await modelGuidance(evidence, modelPlan({agent: {provider: "gemini"}, reviewer: {provider: "launcher"}}),
    false, keys, undefined, inventory);
  assert.equal(calls.length, 1);
  assert.deepEqual(denied.roles.map(item => item.status), ["external_not_authorized", "suggestions"]);
});

test("valida escolhas de modelo e esforço", () => {
  assert.throws(() => modelPlan({reviewer: {provider: "other"}}));
  assert.throws(() => modelPlan({reviewer: {provider: "codex", model: "--bad"}}));
  assert.throws(() => modelPlan({agent: {provider: "claude", effort: "invalido"}}));
});

test("envia o esforço no formato de cada API", async t => {
  const requests = [];
  const content = JSON.stringify({checks: ["review_lockfiles"]});
  t.mock.method(globalThis, "fetch", async (url, request) => {
    requests.push(JSON.parse(request.body));
    return String(url).startsWith("https://api.openai.com")
      ? Response.json({output: [{type: "message", content: [{type: "output_text", text: content}]}]})
      : Response.json({candidates: [{content: {parts: [{text: content}]}}]});
  });
  const keys = {openai: "fake-openai", gemini: "fake-gemini"};
  for (const model of [
    {provider: "openai", model: "gpt-example", effort: "high"},
    {provider: "gemini", model: "gemini-3-flash", effort: "low"},
    {provider: "gemini", model: "gemini-2.5-pro", effort: "medium"},
  ]) assert.equal((await testModel(model, keys)).status, "connected");
  assert.deepEqual(requests[0].reasoning, {effort: "high"});
  assert.deepEqual(requests[1].generationConfig.thinkingConfig, {thinkingLevel: "LOW"});
  assert.deepEqual(requests[2].generationConfig.thinkingConfig, {thinkingBudget: 4096});
});

test("a busca normaliza IDs e usa a capacidade informada no catálogo da Anthropic", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({url, options});
    if (String(url).includes("after_id=")) return Response.json({data: [{id: "--invalid"}], has_more: false});
    return Response.json({data: [{id: "claude-example", display_name: "Claude Example",
      capabilities: {effort: {low: {supported: true}, medium: {supported: false}, high: {supported: true}}}}],
      has_more: true, last_id: "claude-example"});
  });
  const prior = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = "fake-claude";
  t.after(() => { if (prior === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = prior; });
  assert.deepEqual(await listModels("claude"), {source: "Catálogo da API Anthropic",
    models: [{id: "claude-example", label: "Claude Example", efforts: ["low", "high"]}]});
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.headers["x-api-key"], "fake-claude");
  assert.match(calls[1].url, /after_id=claude-example/);
  assert.ok(calls.every(item => item.options.body === undefined));
});

test("a busca do agy usa GEMINI_API_KEY do ambiente e filtra modelos Gemini de geração", async t => {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.match(url, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\?/);
    assert.equal(options.headers["x-goog-api-key"], "fake-agy");
    return Response.json({models: [
      {name: "models/gemini-example", displayName: "Gemini Example", supportedGenerationMethods: ["generateContent"]},
      {name: "models/gemini-example-embeddings", supportedGenerationMethods: ["embedContent"]},
      {name: "models/other", supportedGenerationMethods: ["generateContent"]},
    ]});
  });
  const prior = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "fake-agy";
  t.after(() => { if (prior === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = prior; });
  const result = await listModels("agy");
  assert.deepEqual(result.models.map(model => model.id), ["gemini-example"]);
});

test("a busca usa Claude Code e Antigravity CLI sem chaves de API", async t => {
  const environment = new Map();
  for (const key of ["ANTHROPIC_API_KEY", "GEMINI_API_KEY"]) {
    environment.set(key, process.env[key]);
    delete process.env[key];
  }
  t.after(() => {
    for (const [key, value] of environment) {
      if (value !== undefined) process.env[key] = value;
    }
  });
  const calls = [];
  t.mock.method(system, "run", async (program, args, options) => {
    calls.push({program, args, options});
    if (args[0] === "models") return {code: 0, diagnostics: "Fetching available models...",
      output: Buffer.from("gemini-example\tGemini Example\r\ngemini-example-2  Gemini Example 2\r\n")};
    const request = JSON.parse(options.input);
    return {code: 0, diagnostics: "", output: Buffer.from(JSON.stringify({type: "control_response",
      response: {subtype: "success", request_id: request.request_id, response: {
        models: [{value: "sonnet", displayName: "Sonnet", supportedEffortLevels: ["low", "high"]}],
      }},
    }))};
  });
  const claude = await listModels("claude");
  assert.deepEqual(claude, {source: "Claude Code CLI", models: [{id: "sonnet", label: "Sonnet", efforts: ["low", "high"]}]});
  assert.equal(JSON.parse(calls[0].options.input).request.subtype, "initialize");
  assert.equal(calls[0].args[calls[0].args.indexOf("--tools") + 1], "");
  const agy = await listModels("agy");
  assert.deepEqual(agy.models.map(model => model.id), ["gemini-example", "gemini-example-2"]);
  assert.equal(calls[1].options.cwd, tmpdir());
  assert.equal(calls[1].options.input, undefined);
});

test("usa a configuração de modelo no Decisor e exige autorização para o relato externo", async t => {
  const decision = {choice: "functional_bug", probabilities: {functional_bug: .92, security: .03, needs_review: .05}};
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, request) => {
    calls.push({url, payload: JSON.parse(request.body)});
    return Response.json({output: [{type: "message", content: [{type: "output_text", text: JSON.stringify(decision)}]}]});
  });
  const config = {mode: "openai", model: "modelo-ficticio", effort: "low"};
  const denied = await triageWithModel("Relato fictício", config);
  assert.deepEqual(denied, {queue: "needs_review", reason: "external_not_authorized"});
  assert.equal(calls.length, 0);
  const result = await triageWithModel("Relato fictício", config, undefined, undefined, true, {openai: "fake-key"});
  assert.equal(result.queue, "functional_bug");
  assert.deepEqual(calls[0].payload.reasoning, {effort: "low"});
  assert.equal(calls[0].payload.text.format.name, "deptriagem_routing");
  assert.match(calls[0].payload.input, /Relato fictício/);
});

test("o catálogo OpenCode inclui conexões por chave e mantém provedores após os primeiros 500 modelos", async t => {
  const fixture = await mkdtemp(join(tmpdir(), "deptriagem-opencode-catalog-test-"));
  const previous = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = fixture;
  t.after(async () => {
    if (previous === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previous;
    await rm(fixture, {recursive: true, force: true});
  });
  await mkdir(join(fixture, "opencode"));
  await writeFile(join(fixture, "opencode", "auth.json"), JSON.stringify({
    openrouter: {type: "api", key: "fake-openrouter"}, custom: {type: "api", key: "fake-custom"},
  }));
  let connections;
  t.mock.method(system, "run", async (_program, args, options) => {
    if (args[0] === "--version") return {code: 0, output: Buffer.from("1.19.5"), diagnostics: ""};
    connections = Object.keys(JSON.parse(options.env.OPENCODE_AUTH_CONTENT));
    const output = [...Array.from({length: 510}, (_, index) => "openrouter/example-" + index),
      "groq/example", "zenmux/example", "openrouter/~example/latest", "custom/example", "unknown/example"].join("\n");
    return {code: 0, output: Buffer.from(output), diagnostics: ""};
  });
  const result = await listModels("opencode-cli");
  assert.deepEqual(connections.sort(), ["custom", "openrouter"]);
  assert.equal(result.models.length, 514);
  assert.deepEqual(result.models.slice(-4).map(item => item.id),
    ["groq/example", "zenmux/example", "openrouter/~example/latest", "custom/example"]);
});

test("OpenCode 2.x usa servidor privado, modelo#variante e só a chave do provedor escolhido", async t => {
  const runs = [];
  const exported = [
    {integrationID: "fireworks-ai", active: true, value: {type: "key", key: "fake-fireworks"}},
    {integrationID: "anthropic", active: true, value: {type: "key", key: "fake-anthropic"}},
    {integrationID: "openrouter", active: false, value: {type: "key", key: "fake-inativa"}},
    {integrationID: "github-copilot", active: true, value: {type: "oauth", access: "fake-oauth"}},
  ];
  const checks = {checks: ["review_lockfiles"]};
  t.mock.method(system, "run", async (program, args, options) => {
    runs.push({program, args, options});
    const output = args[0] === "--version" ? "opencode v2.5.1\n"
      : args[0] === "auth" ? JSON.stringify(exported)
      : args[0] === "models" ? "anthropic/example\nfireworks-ai/accounts/fireworks/models/example\nopenrouter/example\n"
      : JSON.stringify({type: "text", part: {text: JSON.stringify(checks)}});
    return {code: 0, output: Buffer.from(output), diagnostics: ""};
  });
  const model = "fireworks-ai/accounts/fireworks/models/example";
  assert.equal((await testModel({provider: "opencode-cli", model, effort: "high"})).status, "connected");
  const [, exportRun, run] = runs;
  assert.deepEqual(exportRun.args, ["auth", "export", "--standalone"]);
  assert.notEqual(exportRun.options.env.HOME ?? exportRun.options.env.USERPROFILE, exportRun.options.cwd);
  assert.deepEqual(JSON.parse(exportRun.options.env.OPENCODE_CONFIG_CONTENT), {permission: {"*": "deny"}, mcp: {}, plugin: []});
  assert.equal(run.args[0], "run");
  assert.ok(run.args.includes("--standalone") && !run.args.includes("--pure") && !run.args.includes("--variant"));
  assert.equal(run.args[run.args.indexOf("--model") + 1], model + "#high");
  assert.equal(run.options.env.OPENCODE_AUTH_CONTENT, undefined);
  assert.equal(run.options.env.HOME, run.options.cwd);
  const config = JSON.parse(run.options.env.OPENCODE_CONFIG_CONTENT);
  assert.deepEqual(config.provider, {"fireworks-ai": {options: {apiKey: "fake-fireworks"}}});
  assert.deepEqual(config.permission, {"*": "deny"});

  runs.length = 0;
  const listed = await listModels("opencode-cli");
  const listing = runs.find(item => item.args[0] === "models");
  assert.deepEqual(listing.args, ["models", "--standalone"]);
  assert.deepEqual(Object.keys(JSON.parse(listing.options.env.OPENCODE_CONFIG_CONTENT).provider).sort(), ["anthropic", "fireworks-ai"]);
  assert.deepEqual(listed.models.map(item => item.id), ["anthropic/example", model, "openrouter/example"]);
});

test("OpenCode 2.x informa o motivo do erro do provedor", async t => {
  t.mock.method(system, "run", async (_program, args) => {
    if (args[0] === "--version") return {code: 0, output: Buffer.from("opencode v2.5.1"), diagnostics: ""};
    if (args[0] === "auth") return {code: 0, output: Buffer.from(JSON.stringify([
      {integrationID: "anthropic", active: true, value: {type: "key", key: "fake-anthropic"}}])), diagnostics: ""};
    return {code: 1, diagnostics: "", output: Buffer.from([
      JSON.stringify({type: "step_start"}),
      JSON.stringify({type: "error", error: {type: "provider.auth", message: "invalid x-api-key", status: 401}}),
    ].join("\n"))};
  });
  const result = await triageWithModel("Relato fictício", {mode: "opencode", model: "anthropic/example"}, undefined, undefined, true);
  assert.equal(result.reason, "decider_unavailable");
  assert.match(result.detail, /OpenCode CLI recusou a chave/);
  assert.doesNotMatch(result.detail, /fake-anthropic/);
});

test("o Decisor relata login expirado do Claude sem expor a saída do processo", async t => {
  const prior = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  t.after(() => { if (prior !== undefined) process.env.ANTHROPIC_API_KEY = prior; });
  let cliArgs;
  t.mock.method(system, "run", async (_program, args) => {
    cliArgs = args;
    return {code: 1, diagnostics: "", output: Buffer.from(JSON.stringify({
      result: "Failed to authenticate: OAuth session expired and could not be refreshed. fixture-secret",
    }))};
  });
  const result = await triageWithModel("Relato fictício", {mode: "claude", model: "haiku"}, undefined, undefined, true);
  assert.equal(result.reason, "decider_unavailable");
  assert.match(result.detail, /Claude Code.*expirada/);
  assert.doesNotMatch(result.detail, /fixture-secret/);
  assert.equal(cliArgs.includes("--bare"), false);
  assert.equal(cliArgs[cliArgs.indexOf("--tools") + 1], "");
});

test("OpenCode CLI e Antigravity CLI usam sessões isoladas e parâmetros de esforço", async t => {
  const fixture = await mkdtemp(join(tmpdir(), "deptriagem-cli-test-"));
  const previous = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = fixture;
  t.after(async () => {
    if (previous === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previous;
    await rm(fixture, {recursive: true, force: true});
  });
  await mkdir(join(fixture, "opencode"));
  await writeFile(join(fixture, "opencode", "auth.json"), JSON.stringify({
    openai: {type: "api", key: "fake-openai"}, anthropic: {type: "api", key: "fake-anthropic"},
  }));
  const runs = [];
  const checks = {checks: ["review_lockfiles"]};
  t.mock.method(system, "run", async (program, args, options) => {
    runs.push({program, args, options});
    if (args[0] === "run") {
      const attachment = args[args.indexOf("--file") + 1];
      assert.match(await require("node:fs/promises").readFile(attachment, "utf8"), /previous_checks/);
      assert.equal(args.some(value => value.includes("previous_checks")), false);
    }
    const output = args.includes("--version") ? "1.19.5\n" : args[0] === "run"
      ? JSON.stringify({type: "text", part: {text: JSON.stringify(checks)}})
      : JSON.stringify({event: "result", result: {status: "SUCCESS", response: JSON.stringify(checks)}});
    return {code: 0, output: Buffer.from(output), diagnostics: ""};
  });
  assert.equal((await testModel({provider: "opencode-cli", model: "openai/example", effort: "high"})).status, "connected");
  const priorGemini = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "fake-agy";
  t.after(() => { if (priorGemini === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = priorGemini; });
  assert.equal((await testModel({provider: "agy", model: "gemini-example", effort: "medium"}, {gemini: "fake-saved-gemini", agy: "fake-saved-gemini"})).status, "connected");
  const [, openCode, agy] = runs;
  assert.deepEqual(JSON.parse(openCode.options.env.OPENCODE_AUTH_CONTENT), {openai: {type: "api", key: "fake-openai"}});
  assert.deepEqual(JSON.parse(openCode.options.env.OPENCODE_PERMISSION), {"*": "deny"});
  assert.equal(openCode.options.env.HOME, openCode.options.cwd);
  assert.equal(openCode.args[openCode.args.indexOf("--variant") + 1], "high");
  const settings = JSON.parse(agy.args[agy.args.indexOf("--settings") + 1]);
  assert.equal(settings.agentMode, "plan");
  assert.equal(settings.toolPermission, "strict");
  assert.equal(settings.allowNonWorkspaceAccess, false);
  assert.ok(settings.permissions.deny.includes("command(*)"));
  assert.equal(agy.args[agy.args.indexOf("--model") + 1], "gemini-example");
  assert.equal(agy.args[agy.args.indexOf("--effort") + 1], "medium");
  assert.equal(agy.options.env.GEMINI_API_KEY, "fake-agy");
  assert.doesNotMatch(JSON.stringify(agy.options.env), /fake-saved-gemini/);
  assert.equal(agy.args[agy.args.indexOf("--input-format") + 1], "stream-json");
  assert.match(JSON.parse(agy.options.input).message.content, /previous_checks/);
  assert.equal(agy.args.some(value => value.includes("previous_checks")), false);
});

const apiEvidence = {languages: {TypeScript: 5}, coverage_issues: ["no_packages_scanned"], findings_count: 0};
const apiPlan = provider => modelPlan({agent: {provider, model: "x/y"}, reviewer: {provider: "off"}});

test("API compatível usa a origem e a chave do provedor", async t => {
  const bases = {openrouter: "https://openrouter.ai/api/v1", fireworks: "https://api.fireworks.ai/inference/v1",
    groq: "https://api.groq.com/openai/v1", zenmux: "https://zenmux.ai/api/v1"};
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, request) => {
    calls.push({url: String(url), headers: request.headers});
    return Response.json({choices: [{message: {content: JSON.stringify({checks: ["review_lockfiles"]})}}]});
  });
  for (const [provider, base] of Object.entries(bases)) {
    calls.length = 0;
    const result = await modelGuidance(apiEvidence, apiPlan(provider), true, {[provider]: "fake-" + provider});
    assert.equal(result.status, "suggestions");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, base + "/chat/completions");
    assert.equal(calls[0].headers.Authorization, "Bearer fake-" + provider);
  }
});

test("API Anthropic usa Messages", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, request) => {
    calls.push({url: String(url), headers: request.headers, body: JSON.parse(request.body)});
    return Response.json({content: [{type: "text", text: '{"checks":["review_lockfiles"]}'}]});
  });
  const result = await modelGuidance(apiEvidence, apiPlan("anthropic"), true, {anthropic: "fake-anthropic"});
  assert.equal(result.status, "suggestions");
  assert.equal(calls[0].url, "https://api.anthropic.com/v1/messages");
  assert.equal(calls[0].headers["x-api-key"], "fake-anthropic");
  assert.equal(calls[0].headers["anthropic-version"], "2023-06-01");
  assert.equal(calls[0].body.max_tokens, 1000);
});

test("erros de API não revelam a chave", async t => {
  const keys = {groq: "fake-secret-123"};
  const answer = (body, status) => t.mock.method(globalThis, "fetch", async () => new Response(body, {status}));
  answer('{"error":"bad key fake-secret-123"}', 401);
  const denied = await testModel({provider: "groq", model: "a"}, keys);
  assert.equal(denied.detail, "A Groq API recusou a chave.");
  assert.doesNotMatch(JSON.stringify(denied), /fake-secret-123/);
  globalThis.fetch.mock.restore();
  answer('{"error":"bad key fake-secret-123"}', 429);
  assert.equal((await testModel({provider: "groq", model: "a"}, keys)).detail,
    "A Groq API recusou a consulta por limite de uso ou saldo.");
  globalThis.fetch.mock.restore();
  answer('{"error":"insufficient credit fake-secret-123"}', 400);
  const credit = await testModel({provider: "groq", model: "a"}, keys);
  assert.equal(credit.detail, "A Groq API recusou a consulta por limite de uso ou saldo.");
  assert.doesNotMatch(JSON.stringify(credit), /fake-secret-123/);
  assert.equal((await testModel({provider: "groq"}, keys)).status, "missing_model");
});

test("lista de modelos das APIs", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, request) => {
    calls.push({url: String(url), headers: request.headers});
    return Response.json({data: [{id: "acme/model-a"}, {id: "acme/model-b"}]});
  });
  const fireworks = await listModels("fireworks", {fireworks: "k"});
  assert.deepEqual(fireworks.models.map(model => model.id), ["acme/model-a", "acme/model-b"]);
  assert.equal(calls[0].url, "https://api.fireworks.ai/inference/v1/models");
  assert.equal(calls[0].headers.Authorization, "Bearer k");
  await listModels("openai", {openai: "k"});
  assert.equal(calls[1].url, "https://api.openai.com/v1/models");
});

test("esforço só onde o provedor aceita", async t => {
  assert.equal(modelConfig({provider: "groq", model: "a", effort: "max"}).effort, undefined);
  assert.equal(modelConfig({provider: "groq", model: "a", effort: "high"}).effort, "high");
  const bodies = [];
  t.mock.method(globalThis, "fetch", async (url, request) => {
    bodies.push(JSON.parse(request.body));
    return Response.json({choices: [{message: {content: JSON.stringify({checks: []})}}]});
  });
  await testModel({provider: "groq", model: "a", effort: "high"}, {groq: "k"});
  assert.equal(bodies[0].reasoning_effort, "high");
  await testModel({provider: "openrouter", model: "a/b", effort: "low"}, {openrouter: "k"});
  assert.deepEqual(bodies[1].reasoning, {effort: "low"});
  assert.equal(bodies[1].response_format.type, "json_schema");
  await testModel({provider: "zenmux", model: "a/b", effort: "medium"}, {zenmux: "k"});
  assert.equal(bodies[2].reasoning_effort, "medium");
});

test("Anthropic envia esforço e schema JSON em output_config", async t => {
  const bodies = [];
  t.mock.method(globalThis, "fetch", async (url, request) => {
    bodies.push(JSON.parse(request.body));
    return Response.json({content: [{type: "text", text: '{"checks":[]}'}]});
  });
  await testModel({provider: "anthropic", model: "claude-x", effort: "high"}, {anthropic: "k"});
  assert.equal(bodies[0].output_config.effort, "high");
  assert.equal(bodies[0].output_config.format.type, "json_schema");
  assert.equal(bodies[0].output_config.format.schema.type, "object");
  assert.equal(bodies[0].max_tokens, 8192);
  await testModel({provider: "anthropic", model: "claude-x"}, {anthropic: "k"});
  assert.equal(bodies[1].output_config.effort, undefined);
  assert.equal(bodies[1].output_config.format.type, "json_schema");
});

test("Decisor Anthropic pede schema de roteamento e aceita a resposta", async t => {
  const bodies = [];
  t.mock.method(globalThis, "fetch", async (url, request) => {
    bodies.push(JSON.parse(request.body));
    return Response.json({content: [{type: "text", text: JSON.stringify({choice: "security",
      probabilities: {security: .95, functional_bug: .03, needs_review: .02}})}]});
  });
  const result = await triageWithModel("relato", {mode: "anthropic", model: "claude-x"}, undefined, undefined, true, {anthropic: "k"});
  assert.equal(result.queue, "security");
  assert.deepEqual(bodies[0].output_config.format.schema.properties.choice.enum, ["security", "functional_bug", "needs_review"]);
});

const {resetDecisionModelsCache} = require("../../build/electron/api-providers");
const jevList = {data: [{id: "typesafe/jev-1.14", name: "Jev"}]};
const jevAnswer = {answers: {routing: {type: "choice", choice: "security",
  probabilities: {security: .9, functional_bug: .05, needs_review: .05}}}};
const decisionFetch = (t, {list = () => Response.json(jevList), decide = () => Response.json(jevAnswer)} = {}) => {
  resetDecisionModelsCache();
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, request) => {
    const address = String(url);
    calls.push({url: address, body: request?.body ? JSON.parse(request.body) : undefined, headers: request?.headers});
    if (address.includes("output_modalities=decisions")) return list();
    if (address.endsWith("/decisions")) return decide();
    if (address.endsWith("/models")) return Response.json({data: [{id: "acme/chat-1"}]});
    return Response.json({choices: [{message: {content: JSON.stringify({choice: "needs_review",
      probabilities: {security: 0, functional_bug: 0, needs_review: 1}})}}]});
  });
  return calls;
};

test("Decisor OpenRouter usa a Decisions API para modelo de decisão", async t => {
  const calls = decisionFetch(t);
  const result = await triageWithModel("relato", {mode: "openrouter", model: "typesafe/jev-1.14"}, undefined, undefined, true, {openrouter: "k"});
  assert.equal(result.queue, "security");
  const decision = calls.find(call => call.url === "https://openrouter.ai/api/v1/decisions");
  assert.equal(decision.body.state, "relato");
  assert.equal(decision.body.questions.routing.type, "choice");
  assert.equal(decision.headers.Authorization, "Bearer k");
});

test("recusa do modelo de decisão vai para revisão humana", async t => {
  const calls = decisionFetch(t, {decide: () => Response.json({answers: {routing: {type: "refusal"}}})});
  const result = await triageWithModel("relato", {mode: "openrouter", model: "typesafe/jev-1.14"}, undefined, undefined, true, {openrouter: "k"});
  assert.equal(result.queue, "needs_review");
  assert.equal(result.reason, "decider_unavailable");
  assert.equal(result.detail, "O modelo de decisão do OpenRouter não devolveu uma escolha.");
  assert.equal(calls.some(call => call.url.endsWith("/chat/completions")), false);
});

test("lista de decisão fora do ar não cai no chat", async t => {
  const calls = decisionFetch(t, {list: () => new Response("x", {status: 503})});
  const result = await triageWithModel("relato", {mode: "openrouter", model: "typesafe/jev-1.14"}, undefined, undefined, true, {openrouter: "k"});
  assert.equal(result.reason, "decider_unavailable");
  assert.equal(result.detail, "Não foi possível consultar os modelos de decisão do OpenRouter.");
  assert.equal(calls.some(call => call.url.endsWith("/chat/completions")), false);
});

test("modelo de chat no OpenRouter segue pelo chat", async t => {
  const calls = decisionFetch(t);
  await triageWithModel("relato", {mode: "openrouter", model: "acme/chat-1"}, undefined, undefined, true, {openrouter: "k"});
  assert.equal(calls.some(call => call.url === "https://openrouter.ai/api/v1/chat/completions"), true);
  assert.equal(calls.some(call => call.url.endsWith("/decisions")), false);
});

test("busca no Decisor marca modelos de decisão", async t => {
  const calls = decisionFetch(t);
  const decider = await listModels("openrouter", {openrouter: "k"}, "decider");
  assert.equal(decider.models.some(model => model.id === "typesafe/jev-1.14" && model.decision === true), true);
  assert.equal(decider.models.find(model => model.decision).label, "Jev · decisão");
  const analysis = await listModels("openrouter", {openrouter: "k"}, "analysis");
  assert.equal(analysis.models.some(model => model.id === "typesafe/jev-1.14"), false);
  assert.equal(calls.filter(call => call.url.includes("output_modalities")).length, 1);
});

test("ID nas duas listas do Decisor sai uma vez com decision", async t => {
  decisionFetch(t);
  t.mock.method(globalThis, "fetch", async url => String(url).includes("output_modalities=decisions")
    ? Response.json(jevList) : Response.json({data: [{id: "typesafe/jev-1.14"}, {id: "acme/chat-1"}]}));
  const {models} = await listModels("openrouter", {openrouter: "k"}, "decider");
  const same = models.filter(model => model.id === "typesafe/jev-1.14");
  assert.equal(same.length, 1);
  assert.equal(same[0].decision, true);
});

test("Decisor OpenRouter com modelo de decisão e sem chave não chama a API", async t => {
  const calls = decisionFetch(t);
  const saved = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  t.after(() => { if (saved !== undefined) process.env.OPENROUTER_API_KEY = saved; });
  const result = await triageWithModel("relato", {mode: "openrouter", model: "typesafe/jev-1.14"}, undefined, undefined, true, {});
  assert.equal(result.reason, "decider_unavailable");
  assert.ok(result.detail);
  assert.equal(calls.some(call => call.url.endsWith("/decisions") || call.url.endsWith("/chat/completions")), false);
});

test("Claude Code não recebe chave salva", async t => {
  const prior = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  t.after(() => { if (prior !== undefined) process.env.ANTHROPIC_API_KEY = prior; });
  const runs = [];
  t.mock.method(system, "run", async (program, args, options) => {
    runs.push({args, options});
    return {code: 0, diagnostics: "", output: Buffer.from(JSON.stringify({result: JSON.stringify({checks: ["review_lockfiles"]})}))};
  });
  const result = await testModel({provider: "claude"}, {anthropic: "fake-saved", claude: "fake-saved"});
  assert.equal(result.status, "connected");
  assert.equal(runs[0].args.includes("--bare"), false);
  assert.doesNotMatch(JSON.stringify(runs[0].options.env), /fake-saved/);
});

test("catálogo grande (> 256 KiB) é aceito, mas resposta de chat grande continua recusada", async t => {
  const rows = Array.from({length: 12_000}, (_, index) => ({id: `vendor/model-${index}`, name: "N".repeat(30)}));
  assert.ok(JSON.stringify({data: rows}).length > 256 * 1024);
  t.mock.method(globalThis, "fetch", async () => Response.json({data: rows}));
  const {models} = await listModels("openrouter", {openrouter: "k"});
  assert.equal(models.length, 2000);
  globalThis.fetch.mock.restore();
  t.mock.method(globalThis, "fetch", async () => Response.json({choices: [{message: {content: "x".repeat(300 * 1024)}}]}));
  const outcome = await testModel({provider: "groq", model: "a"}, {groq: "k"});
  assert.notEqual(outcome.status, "connected");
  assert.doesNotMatch(JSON.stringify(outcome), /xxxx/);
});

test("Decisor de API sem chave na área do Decisor informa o que cadastrar", async t => {
  const prior = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  t.after(() => { if (prior !== undefined) process.env.GROQ_API_KEY = prior; });
  const calls = [];
  t.mock.method(globalThis, "fetch", async url => { calls.push(String(url)); return Response.json({}); });
  const result = await triageWithModel("relato", {mode: "groq", model: "m"}, undefined, undefined, true, {});
  assert.equal(result.reason, "decider_unavailable");
  assert.equal(result.detail, "Cadastre a chave da Groq API ou defina GROQ_API_KEY.");
  assert.equal(calls.length, 0);
  const noModel = await triageWithModel("relato", {mode: "groq"}, undefined, undefined, true, {groq: "k"});
  assert.equal(noModel.detail, "Informe o ID do modelo.");
});

test("ID de modelo de decisão pode começar com til", () => {
  assert.equal(modelConfig({provider: "openrouter", model: "~perplexity/guardian-decider-latest"}).model,
    "~perplexity/guardian-decider-latest");
  assert.throws(() => modelConfig({provider: "openrouter", model: "-x"}));
});

test("lista de decisão indisponível devolve o catálogo de chat com aviso", async t => {
  decisionFetch(t, {list: () => new Response("x", {status: 503})});
  const result = await listModels("openrouter", {openrouter: "k"}, "decider");
  assert.equal(result.models.some(model => model.id === "acme/chat-1"), true);
  assert.match(result.source, /modelos de decisão indisponíveis/);
});

test("HTTP 400/404/5xx no POST informam provedor e status, sem corpo", async t => {
  const answer = status => t.mock.method(globalThis, "fetch", async () => new Response("segredo-do-corpo", {status}));
  for (const [status, expected] of [[400, "A Groq API recusou o modelo ou os parâmetros (HTTP 400)."],
    [404, "A Groq API recusou o modelo ou os parâmetros (HTTP 404)."], [503, "A Groq API está indisponível (HTTP 503)."]]) {
    answer(status);
    const outcome = await testModel({provider: "groq", model: "a"}, {groq: "k"});
    assert.equal(outcome.detail, expected);
    assert.doesNotMatch(JSON.stringify(outcome), /segredo-do-corpo/);
    globalThis.fetch.mock.restore();
  }
});

test("falha de conexão não ecoa a mensagem do fetch e chave de ambiente inválida conta como ausente", async t => {
  t.mock.method(globalThis, "fetch", async () => { throw new TypeError("Invalid header value: Bearer fake-secret-999"); });
  await assert.rejects(() => listModels("groq", {groq: "k"}), error => {
    assert.equal(error.message, "Não foi possível conectar à Groq API.");
    return true;
  });
  globalThis.fetch.mock.restore();
  const prior = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = "fake\nsecret";
  t.after(() => { if (prior === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = prior; });
  const calls = [];
  t.mock.method(globalThis, "fetch", async url => { calls.push(url); return Response.json({}); });
  const missing = await testModel({provider: "groq", model: "a"}, {});
  assert.notEqual(missing.status, "connected");
  assert.equal(calls.length, 0);
});

test("certificado interceptado (antivírus ou proxy) vira mensagem clara", async t => {
  const fail = code => t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("fetch failed", {cause: Object.assign(new Error("tls"), {code})});
  });
  fail("SELF_SIGNED_CERT_IN_CHAIN");
  const result = await testModel({provider: "openrouter", model: "a"}, {openrouter: "k"});
  assert.match(result.detail, /^A OpenRouter API usa um certificado que o DepTriagem não reconhece/);
  assert.match(result.detail, /antivírus ou proxy/);
  globalThis.fetch.mock.restore();
  fail("ECONNRESET");
  await assert.rejects(listModels("openrouter", {openrouter: "k"}), {message: "Não foi possível conectar à OpenRouter API (ECONNRESET)."});
  globalThis.fetch.mock.restore();
});

test("confia nos certificados do Windows além dos do Node", () => {
  const tls = require("node:tls");
  const before = tls.getCACertificates("default");
  try {
    assert.equal(system.trustSystemCertificates(), true);
    // O Node reescreve o PEM ao definir a lista; compara pela impressão digital.
    const print = cert => new (require("node:crypto").X509Certificate)(cert).fingerprint256;
    const now = new Set(tls.getCACertificates("default").map(print));
    for (const cert of tls.getCACertificates("system")) assert.ok(now.has(print(cert)));
    for (const cert of tls.getCACertificates("bundled")) assert.ok(now.has(print(cert)));
  } finally { tls.setDefaultCACertificates(before); }
});
