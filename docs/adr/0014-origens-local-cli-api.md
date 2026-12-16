# ADR 0014 — Origens dos modelos em Local, CLI e API

**Status:** proposto.

## Intenção

O usuário quer trocar de provedor de modelo em qualquer uma das três
funções (Agente, Revisor e Decisor) sem depender de um CLI instalado, e
deixar o Launcher só para o que roda nesta máquina. Cada função passa a
ter três caminhos, com regras claras sobre onde a chave fica:

- **Local:** modelos desta máquina (Llama Desktop Launcher e, no Decisor,
  os servidores locais que já existem). Nenhuma chave.
- **CLI:** Codex, Claude Code, OpenCode e Antigravity (agy). Usa só o
  login ou a chave já configurados no próprio CLI. **Nenhum campo de
  chave na tela.** Quem não quer cadastrar chave no DepTriagem usa este
  caminho (por exemplo, o OpenCode CLI com as chaves do OpenCode).
- **API:** chamada direta do DepTriagem ao provedor, com chave salva no
  DepTriagem. Inclui Anthropic, OpenAI, Gemini e OpenCode Zen (já
  existem, menos a Anthropic) e **OpenRouter, Fireworks, Groq e ZenMux**
  (novos).

O Decisor tem chaves **próprias**, separadas das do Agente e do Revisor,
para permitir contas diferentes (por exemplo, uma conta do OpenRouter só
para um modelo de decisão como o TypeSafe Jev).

## Objetivos

1. Os seletores de origem do Agente, do Revisor e do Decisor mostram as
   opções agrupadas em **Local**, **CLI** e **API** (`<optgroup>`).
2. Escolher um CLI mostra só ID do modelo, Buscar modelos, Esforço e o
   aviso "Usa o login ou a chave já configurados no <CLI>". O Claude Code
   CLI e o agy perdem o campo "Chave para esta sessão" e os botões
   "Usar chave" e "Limpar chave da sessão".
3. Escolher uma API mostra o campo de chave com **Salvar** e **Remover**,
   o estado ("Chave salva", "Chave da variável de ambiente", "Sem chave")
   e **Buscar modelos**.
4. Novos provedores por API: **Anthropic**, **OpenRouter**, **Fireworks**,
   **Groq** e **ZenMux**, nas três funções.
5. No Decisor com OpenRouter, a lista de modelos inclui também os
   **modelos de decisão** (System One), que são chamados pela Decisions
   API (`POST https://openrouter.ai/api/v1/decisions`).
6. As chaves ficam salvas e protegidas entre sessões no app desktop.
7. Duas áreas de chave: **análise** (Agente e Revisor compartilham a chave
   de cada provedor) e **Decisor** (chaves próprias).

## Não objetivos

- Lançar versão: nada é publicado até o usuário liberar.
- Chave diferente entre Agente e Revisor.
- Opção de "API compatível" com URL livre digitada pelo usuário.
- Modelos de decisão no Agente ou no Revisor (eles precisam de texto).
- Decisions API em outros provedores além do OpenRouter.
- Mudar os protocolos do Launcher, do SystemOne local ou da API de chat
  local.
- Salvar chaves na CLI de terminal: ela continua lendo só variáveis de
  ambiente.

## Antiobjetivos (falha mesmo que funcione)

- A chave aparecer em texto puro no disco, em log, relatório, exportação,
  mensagem de erro ou de volta na tela depois de salva.
- A chave ser enviada a um host diferente do provedor dela.
- Um CLI mostrar campo de chave.
- A chave do Decisor ser usada pelo Agente ou pelo Revisor, ou o contrário.
- Configurações salvas antes desta mudança deixarem de funcionar.

## Restrições

- Chamadas HTTPS só para origens fixas no código, uma por provedor, como
  hoje (`post`/`providerJson` em `desktop/src/models.ts`).
- Toda origem de API externa exige o consentimento de envio já existente
  (por análise e por relato).
- Armazenamento protegido: `host.secrets` (Electron `safeStorage`, DPAPI no
  Windows), o mesmo do token do Launcher (`launcherTokenFile` em
  `handlers.ts`). No modo servidor web (`serve`, sem Electron) não há
  cofre: a chave vale só para a sessão do processo, e a tela diz isso.
- Resposta do modelo sempre validada pelo esquema que o DepTriagem já usa
  (verificações do Agente e Revisor, `choice`/`probabilities` do Decisor);
  resposta inválida vira "indisponível" e o Decisor manda para
  **Revisão humana**.
- Variáveis de ambiente continuam valendo como alternativa quando não há
  chave salva: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`,
  `OPENCODE_API_KEY`, `OPENROUTER_API_KEY`, `FIREWORKS_API_KEY`,
  `GROQ_API_KEY`, `ZENMUX_API_KEY`. O CLI continua lendo as dele
  (por exemplo, `ANTHROPIC_API_KEY` ativa o `--bare` do Claude Code).

## Abordagens consideradas

1. **Tabela de provedores compatíveis com o formato da OpenAI** —
   *escolhida pelo usuário.* Cada serviço é uma linha com URL base, caminho
   da lista de modelos, variável de ambiente e rótulo. Uma rotina faz o
   chat e a busca de modelos para OpenRouter, Fireworks, Groq e ZenMux. O
   OpenRouter ganha a chamada à Decisions API. Incluir outro serviço depois
   é uma linha a mais.
2. Um bloco de código por provedor, como OpenAI e Gemini hoje: ajuste
   individual mais fácil, mas quatro cópias quase iguais para testar.
3. Opção "API compatível" com URL e chave livres: genérica, mas o usuário
   precisa saber a URL e os erros e listas ficam genéricos.

Anthropic, OpenAI, Gemini e OpenCode Zen mantêm as rotinas próprias que já
têm (a Anthropic ganha a sua, com a API Messages), porque não usam o
formato de chat da OpenAI ou já funcionam.

## Decisões

### Origens por função

| Grupo | Agente e Revisor | Decisor |
|---|---|---|
| Local | Desativado, Llama Desktop Launcher | Llama Desktop Launcher, Servidor SystemOne local, Modelo local via API de chat |
| CLI | Codex, Claude Code, OpenCode, Antigravity (agy) | os mesmos |
| API | Anthropic, OpenAI, Gemini, OpenCode Zen, OpenRouter, Fireworks, Groq, ZenMux | os mesmos |

"Desativado" fica fora dos grupos, no topo, onde existe hoje. A opção
"OpenCode CLI · servidor local" do Decisor já foi removida (configuração
antiga vira "Modelo local via API de chat").

### Provedores novos

| Provedor | Origem | Chat | Lista de modelos | Variável |
|---|---|---|---|---|
| OpenRouter | `https://openrouter.ai/api/v1` | `/chat/completions` | `/models` e `/models?output_modalities=decisions` (pública) | `OPENROUTER_API_KEY` |
| Fireworks | `https://api.fireworks.ai/inference/v1` | `/chat/completions` | `/models` | `FIREWORKS_API_KEY` |
| Groq | `https://api.groq.com/openai/v1` | `/chat/completions` | `/models` | `GROQ_API_KEY` |
| ZenMux | `https://zenmux.ai/api/v1` | `/chat/completions` | `/models` | `ZENMUX_API_KEY` |
| Anthropic | `https://api.anthropic.com/v1` | `/messages` | `/models` (já usado por `claudeModels`) | `ANTHROPIC_API_KEY` |

O construtor confirma cada URL na documentação oficial do provedor antes de
fixá-la e registra a fonte no teste ou no código.

### Decisor com modelo de decisão (OpenRouter)

- Buscar modelos no Decisor com OpenRouter junta os modelos de chat e os de
  decisão; os de decisão aparecem marcados ("decisão").
- Modelo de decisão: `POST /api/v1/decisions` com
  `{model, state: <relato ou resumo>, questions: {routing: {type: "choice",
  instructions, criteria}}}` — o mesmo corpo que o modo SystemOne local já
  envia — e leitura de `answers.routing` (`choice`, `probabilities`).
  `type: "refusal"`, resposta sem `routing` ou fora do formato →
  `decider_unavailable`.
- Modelo de chat: igual às outras APIs (esquema JSON de roteamento).
- Como saber se o modelo salvo é de decisão: o construtor escolhe (por
  exemplo, guardar um marcador na configuração ao escolher da lista, ou
  consultar a lista pública). Um ID digitado à mão precisa funcionar.

### Chaves

- Arquivo protegido no diretório de dados com duas áreas, `analysis` e
  `decider`, cada uma mapeando provedor → chave criptografada por
  `host.secrets`. Nome e formato do arquivo: escolha do construtor.
- Ordem de uso: chave salva da área → variável de ambiente → sem chave
  (erro "Cadastre a chave da <API> ou defina <VARIÁVEL>").
- A tela nunca recebe a chave de volta; só o estado. "Remover" apaga a
  entrada da área.
- As chaves de sessão que existem hoje para OpenAI, Gemini e OpenCode Zen
  passam a ser salvas da mesma forma.

### CLIs e chaves

Os CLIs nunca recebem chave salva no DepTriagem. O OpenCode CLI continua
como hoje: usa as credenciais do próprio OpenCode (`opencode auth export`
ou `auth.json`) e as variáveis de ambiente de `openCodeKeys`. O Codex usa a
autenticação dele. O Claude Code e o agy usam a sessão de login ou a
variável de ambiente (`ANTHROPIC_API_KEY` ativa o `--bare`;
`GEMINI_API_KEY` no agy), sem chave digitada na tela. Os valores salvos
`claude`, `agy`, `codex` e `opencode-cli` continuam válidos e significam
"CLI". Não há nada a migrar do disco: as chaves de sessão de hoje só
existem na memória.

### Consentimento

Continua como hoje: toda origem fora do grupo Local (CLIs e APIs) pede o
consentimento de envio. Local (Launcher, SystemOne local, API de chat
local) não pede.

### Modo servidor web

Sem cofre (`host.secrets` ausente), **Salvar** continua ativo e guarda a
chave só na memória do processo; o estado mostra "Chave desta sessão" em
vez de "Chave salva".

### Modelo de decisão escolhido à mão

O DepTriagem trata como modelo de decisão o ID que aparece na lista pública
`/api/v1/models?output_modalities=decisions` (consultada ao buscar modelos
e ao usar um ID sem marcador). Sem queda automática para o chat: se a
chamada falhar, o resultado é `decider_unavailable` com o motivo.

### Erros

- 401/403 → "A <API> recusou a chave." 402/429 ou mensagem de limite e
  saldo → "A <API> recusou a consulta por limite de uso ou saldo." Os
  textos nunca incluem a chave.

### Esforço

Só onde o provedor aceita o parâmetro de forma documentada; nos demais, o
seletor de esforço fica oculto e o parâmetro é omitido da chamada (um
esforço salvo antes é ignorado). Escolha do construtor por provedor.

### CLI de terminal

`--agent`, `--reviewer` e `--decider` aceitam os novos provedores. As
chaves vêm só das variáveis de ambiente.

## Deixado ao construtor

- Nomes internos dos novos provedores e modos (mantendo válidos os valores
  já salvos: `openai`, `opencode`, `gemini`, `opencode-zen` etc.).
- Uso de `response_format` com `json_schema` por provedor ou instrução no
  prompt mais validação, conforme o que cada API aceita.
- Saída estruturada na API Anthropic (ferramenta forçada ou formato de
  saída documentado).
- Formato do arquivo de chaves e a migração das chaves de sessão.
- Testes: provedores novos com `fetch` simulado, separação das áreas de
  chave, chave nunca em texto puro, Decisions API (resposta, recusa,
  inválida), CLI sem campo de chave no `smoke:ui`.
- Atualizar README, CHANGELOG ("Não lançado"), manual do usuário e a ADR
  0007 (Claude Code já não exige chave; chaves deixam de ser só de
  memória).
