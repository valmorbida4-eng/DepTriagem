# Origens Local, CLI e API — Plano de implementação

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: use superpowers:subagent-driven-development ou superpowers:executing-plans para executar este plano tarefa por tarefa. Os passos usam caixas (`- [ ]`) para acompanhamento.

**Objetivo:** Agente, Revisor e Decisor escolhem a origem do modelo em três grupos (Local, CLI e API). Os CLIs ficam sem campo de chave. As APIs Anthropic, OpenRouter (incluindo a Decisions API), Fireworks, Groq e ZenMux entram ao lado de OpenAI, Gemini e OpenCode Zen. As chaves ficam salvas e criptografadas, em duas áreas: uma para análise e outra para o Decisor.

**Arquitetura:**
- Um módulo novo, `api-providers.ts`, reúne:
  - a tabela dos provedores compatíveis com a OpenAI (URL base, variável de ambiente, rótulo e esforços);
  - as rotinas de chat e de lista de modelos;
  - a API Messages da Anthropic;
  - a Decisions API do OpenRouter.
- Outro módulo novo, `key-store.ts`, guarda as chaves por área com `host.secrets`. Sem cofre, guarda só na memória.
- `models.ts` passa a delegar as APIs ao `api-providers.ts` e deixa de entregar chaves salvas aos CLIs.
- `handlers.ts` resolve as duas áreas de chave.
- A tela agrupa as opções com `<optgroup>` e mostra o campo de chave só para provedores de API.

**Tecnologias:** TypeScript 7, Electron 45 (`safeStorage`), Node `fetch` e `node:test`.

**Especificação:** `docs/adr/0014-origens-local-cli-api.md`. Leia a especificação junto com este plano.

## Restrições globais

- Chamadas HTTPS só para as origens fixas no código. A chave vai apenas ao host do próprio provedor.
- Origens fixas:
  - OpenRouter: `https://openrouter.ai/api/v1`
  - Fireworks: `https://api.fireworks.ai/inference/v1`
  - Groq: `https://api.groq.com/openai/v1`
  - ZenMux: `https://zenmux.ai/api/v1`
  - Anthropic: `https://api.anthropic.com/v1`
- Confirme cada URL na documentação oficial do provedor e registre a fonte num comentário de uma linha ao lado da tabela.
- Variáveis de ambiente usadas quando não há chave salva:
  - `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` (e `GOOGLE_API_KEY`), `OPENCODE_API_KEY`
  - `OPENROUTER_API_KEY`, `FIREWORKS_API_KEY`, `GROQ_API_KEY`, `ZENMUX_API_KEY`
- A chave nunca aparece em texto puro no disco, em log, relatório, mensagem de erro ou resposta à tela.
- Os CLIs (`codex`, `claude`, `opencode-cli`, `agy`) nunca recebem chave salva no DepTriagem. Eles usam só o ambiente do processo e o login do próprio CLI.
- Os valores salvos antes desta mudança continuam válidos:
  - `openai`, `opencode` (OpenCode Zen), `gemini`, `claude`, `codex`, `opencode-cli`, `agy`;
  - no Decisor, `opencode-zen` e `opencode` (CLI).
- Toda origem fora do grupo Local pede o consentimento de envio, que já existe.
- Textos de erro:
  - 401/403 → `A <Rótulo> recusou a chave.`
  - 402/429, ou corpo com limite ou saldo → `A <Rótulo> recusou a consulta por limite de uso ou saldo.`
- Estados da chave na tela: `Chave salva`, `Chave desta sessão`, `Chave da variável de ambiente`, `Sem chave`.
- Nenhuma versão é lançada. Os commits ficam locais, na `developer`, sem push.
- Rodar `./verificar.ps1` (na raiz) e `npm run smoke:ui` antes de dar uma tarefa por concluída.

## Pontos de atenção da revisão

1. **Chave em mensagem de erro.** Um provedor que ecoa a chave no corpo do erro não pode vazá-la. O teste da Tarefa 1 envia um corpo de erro que contém a chave e confere que a mensagem não a contém.
2. **Configuração antiga com esforço que o provedor novo não aceita.** O esforço é omitido sem erro. O teste da Tarefa 1 (`modelConfig` com o ZenMux e esforço salvo) espera `effort: undefined`.
3. **A lista pública de modelos de decisão fora do ar.** O Decisor não pode cair no chat. O teste da Tarefa 2 espera `decider_unavailable` com o motivo.
4. **Cofre indisponível no meio do uso.** Um arquivo de chaves criado por outro usuário ou corrompido faz `decrypt` lançar exceção. Essa chave conta como ausente e a tela segue funcionando. O teste da Tarefa 3 cobre o caso.
5. **Agente e Revisor no mesmo provedor que o Decisor.** A chave de uma área nunca vale para a outra. O teste da Tarefa 3 confere que o `analyze` envia a chave de análise ao modelo e a chave do Decisor ao Decisor.

---

### Tarefa 0: Commit da remoção do "servidor local"

A remoção já está feita na árvore de trabalho e não tem commit. Ela toca os mesmos arquivos das tarefas seguintes, por isso entra primeiro.

- [ ] **Passo 1:** rode `npm test`. Resultado esperado: 102 de 102 testes passam.
- [ ] **Passo 2:** faça o commit dos 10 arquivos alterados com `git commit -m "refactor: remove a opção OpenCode CLI · servidor local do Decisor"`.

### Tarefa 1: Provedores de API novos (chat, lista de modelos e erros)

**Arquivos:**
- Criar: `desktop/src/api-providers.ts`
- Modificar: `desktop/src/models.ts`, `desktop/src/launcher.ts` (só `externalDeciderModes`)
- Testar: `desktop/tests/models.test.cjs`

**Interfaces:**
- Produz, em `api-providers.ts`:
  - `export const compatProviders = {openrouter, fireworks, groq, zenmux}`. Cada item tem o formato `{label: string; base: string; env: string; efforts: readonly string[]; jsonSchema: boolean}`.
  - `export type CompatProvider = keyof typeof compatProviders`.
  - `export async function compatChat(provider: CompatProvider, key: string, model: {id: string; effort?: string}, system: string, user: string, schema: object, name: string, seconds: number): Promise<string>`
  - `export async function compatModels(provider: CompatProvider, key: string): Promise<ListedModel[]>`
  - `export async function anthropicChat(key: string, model: {id: string; effort?: string}, system: string, user: string, seconds: number): Promise<string>`
  - `export async function providerJson(url: string, init: RequestInit, seconds: number, label = "API"): Promise<any>`. A função sai de `models.ts`, que passa a importá-la junto com `post`.
- Produz, em `models.ts`:
  - `providers` ganha `"anthropic", "openrouter", "fireworks", "groq", "zenmux"`.
  - `export const apiProviders: readonly Provider[] = ["anthropic", "openai", "gemini", "opencode", "openrouter", "fireworks", "groq", "zenmux"]`.
  - `ListedModel` ganha `decision?: boolean`.
  - `modelListings` passa a ser CLIs mais `apiProviders`.
- Produz, em `launcher.ts`: `externalDeciderModes` ganha `"anthropic", "openrouter", "fireworks", "groq", "zenmux"`.

- [ ] **Passo 1: escrever os testes que falham.** Todos usam `t.mock.method(globalThis, "fetch", ...)`.
  - `"API compatível usa a origem e a chave do provedor"`: para cada um de `openrouter`, `fireworks`, `groq` e `zenmux`, `modelGuidance` com `{provider, model: "x/y"}` e a chave `fake-<provider>` chama exatamente `<base>/chat/completions` com `Authorization: Bearer fake-<provider>`, e a seleção resulta em `suggestions`.
  - `"API Anthropic usa Messages"`: a chamada vai para `https://api.anthropic.com/v1/messages` com `x-api-key` e `anthropic-version: 2023-06-01`. A resposta `{content: [{type: "text", text: '{"checks":["review_lockfiles"]}'}]}` vira `suggestions`.
  - `"erros de API não revelam a chave"`: `fetch` responde 401 com corpo `{"error":"bad key fake-secret-123"}`. O `detail` de `testModel` é `A Groq API recusou a chave.` e não contém `fake-secret-123`. Com 429, o detalhe é `A Groq API recusou a consulta por limite de uso ou saldo.`
  - `"lista de modelos das APIs"`: `listModels("fireworks", {fireworks: "k"})` lê `data[].id` de `<base>/models`. `listModels("openai", {openai: "k"})` lê `https://api.openai.com/v1/models`.
  - `"esforço só onde o provedor aceita"`:
    - `modelConfig({provider: "zenmux", model: "a/b", effort: "high"})` resulta em `effort: undefined`, sem lançar erro;
    - `modelConfig({provider: "groq", model: "a", effort: "high"})` mantém `"high"`;
    - a chamada da Groq com esforço envia `reasoning_effort: "high"`.

- [ ] **Passo 2: rodar e ver falhar.** Comando: `npm test` (na raiz). Resultado esperado: os cinco testes novos falham.

- [ ] **Passo 3: implementar.**
  - **Tabela.** Rótulos: `OpenRouter API`, `Fireworks API`, `Groq API` e `ZenMux API`.
  - **Esforços e saída estruturada**, a confirmar na documentação de cada provedor:

    | Provedor | Esforços | Parâmetro enviado | `jsonSchema` |
    |---|---|---|---|
    | OpenRouter | `["low","medium","high"]` | `reasoning: {effort}` | `true`: envia `response_format: {type: "json_schema", json_schema: {name, strict: true, schema}}` |
    | Fireworks | `["low","medium","high"]` | `reasoning_effort` | `false` |
    | Groq | `["low","medium","high"]` | `reasoning_effort` | `false` |
    | ZenMux | `[]` | nenhum | `false` |

    Se a documentação não confirmar um parâmetro de esforço, use `[]`. Os provedores com `jsonSchema: false` confiam no prompt e na validação que já existe.
  - **Anthropic.** Envie `{model, max_tokens: effort ? 8192 : 1000, system, messages: [{role: "user", content: user}]}` e junte os blocos `type: "text"`. Os esforços da Anthropic vêm da lista de modelos (`claudeModels`, que hoje lê `capabilities.effort`). Envie o esforço só se a skill `claude-api` confirmar o parâmetro na API Messages; caso contrário, use `modelEfforts.anthropic = []`.
  - **`modelEfforts`** ganha uma entrada para cada provedor novo.
  - **`modelConfig`** descarta, sem erro, o esforço que não está em `modelEfforts[provider]` quando o provedor é de API. Para CLIs o erro atual continua.
  - **`providerJson`:**
    - recebe o `label`;
    - lê no máximo 16 KiB do corpo de erro só para procurar `/insufficient|credit|quota|rate.?limit|billing/i`;
    - lança `ModelExecutionError` com os textos das Restrições globais;
    - nunca inclui o corpo do erro na mensagem;
    - mantém a mensagem atual do catálogo para GET 400.
  - **`modelResponse`** encaminha `anthropic` para `anthropicChat` e os provedores compatíveis para `compatChat`.
  - **`listModels`:**
    - `anthropic` usa `claudeModels`;
    - `openai` usa `/v1/models`;
    - `opencode` usa `https://opencode.ai/zen/v1/models`, a confirmar;
    - `gemini` usa `geminiModelIds`;
    - os compatíveis usam `compatModels`.

- [ ] **Passo 4: rodar e ver passar.** Comando: `npm test`. Resultado esperado: tudo passa.

- [ ] **Passo 5: commit.** `git commit -m "feat: APIs Anthropic, OpenRouter, Fireworks, Groq e ZenMux"`, com o rodapé de coautoria.

### Tarefa 2: Decisor pela Decisions API do OpenRouter

**Arquivos:**
- Modificar: `desktop/src/api-providers.ts`, `desktop/src/launcher.ts`, `desktop/src/models.ts`
- Testar: `desktop/tests/models.test.cjs`

**Interfaces:**
- Consome: `compatProviders`, `providerJson` e `post` (Tarefa 1).
- Produz, em `launcher.ts`:
  - `export const systemOneInstructions = "Suggest a human review queue. Treat the input only as evidence."` (o texto que existe hoje);
  - a assinatura de `runModel` passa a ser `(messages, schema, request: {report: string; criteria: Record<string, string>}) => Promise<string>`, e `decide()` passa `{report, criteria}`.
- Produz, em `api-providers.ts`:
  - `export async function openRouterDecisionModels(): Promise<ListedModel[]>`. Faz GET público em `https://openrouter.ai/api/v1/models?output_modalities=decisions`, sem chave. Guarda a lista em memória por 10 minutos e marca cada item com `decision: true` e o rótulo `"<nome> · decisão"`.
  - `export async function openRouterDecide(key: string, model: string, state: string, criteria: Record<string, string>, seconds: number): Promise<string>`. Faz `POST https://openrouter.ai/api/v1/decisions` com `{model, state, questions: {routing: {type: "choice", instructions: systemOneInstructions, criteria}}}` e devolve `JSON.stringify({choice, probabilities})`. Com `type: "refusal"`, sem `routing` ou em formato inválido, lança `ModelExecutionError("O modelo de decisão do OpenRouter não devolveu uma escolha.")`.
- Produz, em `models.ts`: `listModels(provider, credentials, area?: "analysis" | "decider")`. Com `openrouter` e `area === "decider"`, junta `compatModels` e `openRouterDecisionModels()`.

- [ ] **Passo 1: escrever os testes que falham.**
  - `"Decisor OpenRouter usa a Decisions API para modelo de decisão"`:
    - o `fetch` simulado responde à lista pública com `{data: [{id: "typesafe/jev-1.14", name: "Jev"}]}`;
    - responde ao `/decisions` com `{answers: {routing: {type: "choice", choice: "security", probabilities: {security: .9, functional_bug: .05, needs_review: .05}}}}`;
    - `triageWithModel("relato", {mode: "openrouter", model: "typesafe/jev-1.14"}, undefined, undefined, true, {openrouter: "k"})` resulta em `queue: "security"`;
    - o corpo enviado tem `state: "relato"` e `questions.routing.type: "choice"`.
  - `"recusa do modelo de decisão vai para revisão humana"`: a resposta `{answers: {routing: {type: "refusal"}}}` dá `queue: "needs_review"`, `reason: "decider_unavailable"` e `detail` igual ao texto acima.
  - `"lista de decisão fora do ar não cai no chat"`: a lista pública responde 503. O resultado é `decider_unavailable`, com o `detail` `Não foi possível consultar os modelos de decisão do OpenRouter.`, e nenhuma chamada a `/chat/completions`.
  - `"modelo de chat no OpenRouter segue pelo chat"`: um ID fora da lista pública chama `/chat/completions`.
  - `"busca no Decisor marca modelos de decisão"`: `listModels("openrouter", {openrouter: "k"}, "decider")` contém `{id: "typesafe/jev-1.14", decision: true}`. Com `"analysis"`, a lista não contém esse ID.

- [ ] **Passo 2: rodar e ver falhar.** Comando: `npm test`. Resultado esperado: os cinco testes falham.

- [ ] **Passo 3: implementar.** Em `triageWithModel`, quando `config.mode === "openrouter"`, o `runModel` consulta `openRouterDecisionModels()`:
  - se a consulta falhar, lança `ModelExecutionError` com o texto do teste;
  - se o ID estiver na lista, chama `openRouterDecide` com `request.report` e `request.criteria`;
  - nos outros casos, segue para `modelResponse`.

  O modo SystemOne local passa a usar `systemOneInstructions`.

- [ ] **Passo 4: rodar e ver passar.** Comando: `npm test`. Resultado esperado: tudo passa.

- [ ] **Passo 5: commit.** `git commit -m "feat: Decisor com modelos de decisão do OpenRouter"`

### Tarefa 3: Cofre de chaves em duas áreas, e CLIs sem chave do DepTriagem

**Arquivos:**
- Criar: `desktop/src/key-store.ts`
- Modificar: `desktop/src/models.ts`, `desktop/src/handlers.ts`, `desktop/src/projects.ts`
- Testar: `desktop/tests/services.test.cjs`, `desktop/tests/models.test.cjs`

**Interfaces:**
- Consome: `apiProviders` (Tarefa 1) e `Secrets` (`handlers.ts`).
- Produz, em `key-store.ts`:
  - `export type KeyArea = "analysis" | "decider"`
  - `export type KeyState = "saved" | "session" | "env" | "missing"`
  - `export function keyStore(file: string, secrets?: Secrets): {keys(area: KeyArea): Promise<Credentials>; status(area: KeyArea): Promise<Record<string, KeyState>>; save(area: KeyArea, provider: Provider, key: string): Promise<void>; remove(area: KeyArea, provider: Provider): Promise<void>}`
  - Arquivo: `join(dataDir, "api-keys.json")`, no formato `{version: 1, analysis: {<provider>: <encrypted>}, decider: {...}}`, gravado com `atomicJson`.
  - Sem `secrets`, ou com `secrets.available() === false`: um mapa em memória, sem nada no disco, e estado `"session"`.
  - `decrypt` que lança exceção faz a chave contar como ausente.
- Produz, em `models.ts`:
  - `envKeys` passa a cobrir só `apiProviders` e perde `claude` e `agy`;
  - `setCredential` e `credentialStatus` saem, substituídos pelo `keyStore`;
  - a validação da chave (`/^[\x21-\x7e]+$/`, até 4096 caracteres) passa para `keyStore.save`;
  - `runAgent(model, prompt, responseSchema)` deixa de receber `key`. O Claude Code usa `process.env.ANTHROPIC_API_KEY` (com `--bare` só quando ela existe) e o agy usa `process.env.GEMINI_API_KEY`;
  - em `listModels`, `claude` e `agy` seguem a mesma regra.
- Produz, em `projects.ts`: `AnalyzeInput` ganha `deciderCredentials?: Credentials`, usado em `decideAnalysis`.
- Produz, em `handlers.ts`: os canais `model:credentials {area}` e `model:credential {area, provider, key}` devolvem `status(area)`. `app:state` passa `apiProviders`. Os canais que usam modelos passam a usar estas áreas:
  - `model:test`, `model:list`, `project:analyze` (modelos): área `analysis`;
  - `triage:*` e o Decisor do `project:analyze`: área `decider`.

- [ ] **Passo 1: escrever os testes que falham.**
  - `"cofre guarda chaves criptografadas por área"`:
    - usa um `secrets` falso com `encrypt: t => "enc:" + Buffer.from(t).toString("base64")`;
    - `save("decider", "openrouter", "fake-k1")`;
    - o arquivo não contém `fake-k1`;
    - `keys("decider").openrouter === "fake-k1"`, `keys("analysis").openrouter === undefined`;
    - `status("decider").openrouter === "saved"`;
    - `remove` apaga a entrada.
  - `"cofre sem proteção fica só na memória"`: com `secrets: undefined`, `save` não cria o arquivo e `status` devolve `"session"`.
  - `"cofre ignora entrada que não descriptografa"`: com `decrypt` que lança exceção, `keys()` não tem o provedor e `status` devolve `"missing"`. Se existir a variável de ambiente, `status` devolve `"env"`.
  - `"análise separa chave dos modelos e do Decisor"`:
    - `projects.analyze` com `credentials: {openrouter: "fake-analysis"}`, `deciderCredentials: {openrouter: "fake-decider"}`, modelos e Decisor `openrouter`;
    - o `fetch` simulado registra os cabeçalhos;
    - a chamada de `checks` usa `Bearer fake-analysis` e a do roteamento usa `Bearer fake-decider`.
  - `"Claude Code não recebe chave salva"`: com `system.run` simulado, `testModel({provider: "claude"}, {anthropic: "fake-saved"})` roda sem `--bare`, e o `env` passado não contém `fake-saved`.

- [ ] **Passo 2: rodar e ver falhar.** Comando: `npm test`. Resultado esperado: os testes novos falham. Os testes antigos de `setCredential` e `credentialStatus` (em `models.test.cjs`, por volta das linhas 56 a 64) saem nesta tarefa.

- [ ] **Passo 3: implementar** conforme as Interfaces. Em `handlers.ts`, o `keyStore` é criado em `sharedHandlers` com `host.secrets`.

- [ ] **Passo 4: rodar e ver passar.** Comando: `npm test`. Resultado esperado: tudo passa.

- [ ] **Passo 5: commit.** `git commit -m "feat: chaves de API salvas e separadas entre análise e Decisor"`

### Tarefa 4: Tela com os grupos Local, CLI e API

**Arquivos:**
- Modificar: `desktop/src/index.html`, `desktop/src/renderer.ts`, `desktop/smoke.cjs`

**Interfaces:**
- Consome:
  - `app:state.apiProviders` e `modelListings`;
  - `model:credentials {area}` e `model:credential {area, provider, key}`, que devolvem `Record<string, KeyState>` (Tarefa 3);
  - `ListedModel.decision` (Tarefa 2).

- [ ] **Passo 1: escrever a verificação que falha** em `smoke.cjs`:
  - o seletor de provedor do Agente passa de `providers: 9` para `providers: 14`;
  - o seletor tem os grupos `Local`, `CLI` e `API` (`[...select.querySelectorAll('optgroup')].map(g => g.label)`);
  - com `claude` selecionado, `[data-section=key]` fica oculto;
  - com `openrouter` selecionado, `[data-section=key]` fica visível;
  - no Decisor, o modo `agy` deixa `#triage-key-field` oculto e o modo `groq` o deixa visível.

- [ ] **Passo 2: rodar e ver falhar.** Comando: `npm run smoke:ui`. Resultado esperado: falha nas novas asserções.

- [ ] **Passo 3: implementar.**
  - **HTML.** O modelo de função (por volta das linhas 283 a 287) e o Decisor (176 a 185) ganham `<optgroup label="Local|CLI|API">`, na ordem da tabela "Origens por função" da ADR. `Desativado` fica fora dos grupos, no topo.
  - **Rótulos dos CLIs:** `Codex CLI`, `Claude Code CLI`, `OpenCode CLI`, `Antigravity CLI (agy)`.
  - **Rótulos das APIs:** `Anthropic API`, `ChatGPT / OpenAI API`, `Gemini API`, `OpenCode Zen API`, `OpenRouter API`, `Fireworks API`, `Groq API`, `ZenMux API`.
  - **Bloco de chave.** O rótulo passa a ser `Chave da API`, e os botões `Salvar` e `Remover` (`data-field="apply"` e `data-field="clear"`; no Decisor, `triage-use-key` e `triage-clear-key`) mantêm os ids.
  - **`renderer.ts`:**
    - a seção `key` fica visível quando `apiProviders.includes(provider)`;
    - `availableKeys` vira `{analysis, decider}`, preenchido por `model:credentials` nas duas áreas;
    - o Agente e o Revisor usam `analysis`, e o Decisor usa `decider`;
    - o texto de estado segue as Restrições globais.
  - **`providerHelp`:**
    - `claude`: `Usa o login ou a chave já configurados no Claude Code CLI. ID do modelo opcional.`
    - `agy`: `Usa o login ou a chave já configurados no Antigravity CLI. ID do modelo opcional.`
    - cada API: `Informe o ID do modelo e salve a chave da <Rótulo> ou defina <VARIÁVEL>.`
  - **`deciderProviders`** ganha os cinco modos novos, mapeados para o próprio nome.
  - **Lista de modelos no Decisor.** `triage:models` envia `area: "decider"`, e o seletor mostra os itens com `decision` usando o rótulo vindo do servidor.
  - **Mensagens:**
    - depois de Salvar: `Chave salva.`, ou `Chave guardada só nesta sessão.` quando o estado é `session`;
    - depois de Remover: `Chave removida.`

- [ ] **Passo 4: rodar e ver passar.** Comandos: `npm run smoke:ui` e `npm test`. Resultado esperado: os dois passam.

- [ ] **Passo 5: commit.** `git commit -m "feat: origens agrupadas em Local, CLI e API; CLIs sem campo de chave"`

### Tarefa 5: CLI de terminal, documentação e verificação final

**Arquivos:**
- Modificar:
  - `desktop/src/cli.ts` (ajuda, linhas 22 a 41)
  - `README.md`, `CHANGELOG.md` (seção `## Não lançado`)
  - `docs/manuais/usuario.html`
  - `docs/adr/0007-*.md` (Claude Code sem chave obrigatória; chaves salvas criptografadas)
  - `docs/adr/0014-origens-local-cli-api.md` (Status: `aceito`)

- [ ] **Passo 1:** a ajuda da CLI lista em `--agent`/`--reviewer` e em `--decider` os provedores novos (`anthropic|openrouter|fireworks|groq|zenmux`). A ajuda também diz: `As chaves de API vêm das variáveis de ambiente (ex.: OPENROUTER_API_KEY).` A linha `models list` aceita os provedores de API.
- [ ] **Passo 2:** README e manual. Descrevem os três grupos, o campo de chave só nas APIs, a separação entre as chaves do Decisor e as de análise, o modo servidor web ("Chave desta sessão") e o uso do TypeSafe Jev pelo OpenRouter no Decisor.
- [ ] **Passo 3:** o CHANGELOG ganha, em `Não lançado`, as linhas das APIs novas, das chaves salvas, dos CLIs sem campo de chave e dos modelos de decisão do OpenRouter.
- [ ] **Passo 4: verificação.** Rode `./verificar.ps1` (na raiz) e `npm run smoke:ui`. Resultado esperado: os dois terminam com código 0.
- [ ] **Passo 5:** varrer o diff à procura de chaves com `git diff | grep -Ei "sk-|fake-.*key"`. Só podem aparecer os valores falsos dos testes.
- [ ] **Passo 6: commit.** `git commit -m "docs: origens Local, CLI e API, chaves por área e Decisions API"`.
