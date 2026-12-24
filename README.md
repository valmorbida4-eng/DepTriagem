# DepTriagem

**DepTriagem** é um aplicativo gratuito e de código aberto para encontrar e priorizar vulnerabilidades nas dependências dos seus projetos, no Windows, Linux e macOS. Ele analisa pastas locais, commits Git e repositórios do GitHub com o OSV-Scanner, compara os resultados com os catálogos OSV e CISA KEV baixados no seu computador e gera relatórios com CVSS e versões corrigidas. Funciona com npm, PyPI e NuGet, e também por linha de comando, servidor MCP e navegador.

**DepTriagem** is a free, open-source desktop app for dependency vulnerability scanning and triage on Windows, Linux and macOS. It scans local folders, Git commits and GitHub repositories with OSV-Scanner, matches the results against local copies of the OSV and CISA KEV catalogs, and reports CVSS scores and fixed versions. It covers npm, PyPI and NuGet, and also runs as a CLI, an MCP server and a web server. The interface and manuals are in Brazilian Portuguese.

**[Baixar a versão mais recente / Download the latest release](https://github.com/valmorbida4-eng/DepTriagem/releases/latest)**

**Vídeo de apresentação (v0.15.0, 1 min 51 s):**

https://github.com/user-attachments/assets/77bf595c-b3a9-47d2-8a23-1d7022076461

**[Video with English subtitles / Vídeo com legendas em inglês](https://github.com/valmorbida4-eng/DepTriagem/releases/download/videos-ajuda-0.15/deptriagem-v0.15.0-sub-EN-github-10mb.mp4)**

Aplicativo desktop de perfil pequeno para análise de dependências e triagem
local. A janela usa **Electron 45**, HTML, CSS e
TypeScript puro. O pacote não declara dependências npm de produção.

## Instalar e usar

| Sistema | Pacote | Arquitetura |
| --- | --- | --- |
| Windows | `DepTriagem-Setup-0.15.0-win-x64.exe` | x64 |
| Linux | AppImage, DEB ou RPM | x64 e ARM64 |
| macOS | DMG | Intel e Apple Silicon |

No Windows, abra o instalador e use o menu Iniciar ou o atalho. No
Linux, use o menu da distribuição após instalar DEB/RPM ou execute o
AppImage. No macOS, mova o DepTriagem do DMG para Aplicativos. Os pacotes
acompanham um arquivo de SHA-256. O OSV-Scanner e o GitHub CLI são
ferramentas externas usadas pela análise.

Os instaladores de Windows e macOS são distribuídos sem assinatura digital.
No primeiro uso pela interface, CLI ou MCP, o aplicativo copia as
preferências, os catálogos e o scanner gerenciado quando o SHA-256 do
executável confere. Cadastre novamente o token do Launcher se ele
estava guardado no perfil anterior.
Relatórios antigos e outras pastas permanecem no perfil anterior. Se o
destino de novos relatórios ficava naquele perfil, ele passa para a pasta
`reports` do DepTriagem. Scanners configurados manualmente precisam ser
selecionados novamente. Um perfil definido por `DEPTRIAGEM_DATA_DIR`
começa sem migração automática.

Os manuais **Uso**, **Integrações** e **Diagnóstico** estão no rodapé da
janela e funcionam offline. Em **Configurações → Preferências**, use
**Copiar diagnóstico** para copiar versões e datas dos catálogos.

- **Análise → Analisar aplicação:** selecione a pasta local ou um
  repositório GitHub. A referência do GitHub fica fixada em um commit.
  Escolha também **Agente** e **Revisor** na tela de análise.
  Em uma pasta Git, preencha **Commit Git local** com um hash, branch ou tag
  para analisar os arquivos gravados naquele commit. Com o campo vazio,
  o inventário usa os arquivos rastreados e não ignorados da pasta de trabalho.
  Arquivos como `requirements-dev.txt`, `dev-requirements.txt` e
  `requirements/dev.txt` entram na análise. Repositórios internos,
  submódulos e dependências ignoradas pelo Git aparecem como lacunas de
  cobertura.
  Worktrees vinculados podem ser analisados pela pasta, com cobertura
  parcial. A análise de commit requer uma pasta `.git` própria.
  **Exportar relatório completo** gera JSON, Markdown e, se houver parecer de IA,
  um JSON separado com o SHA-256 do relatório oficial.
- **Análise → Monitoramento GitHub:** selecione repositórios ou todos os
  acessíveis pela conta do GitHub CLI. Escolha a data inicial e a frequência
  horária, diária, semanal ou mensal. A análise usa o branch padrão e salva
  um JSON por repositório em `monitoramento` na pasta de relatórios.
  Para os catálogos OSV e CISA KEV, habilite a atualização automática e
  defina o intervalo em horas. O padrão é 24 horas.
  O histórico exibe achados novos, cobertura parcial e falhas. Na primeira
  análise, os achados existentes contam como novos.
- **Análise → Triagem de relatos:** escolha o Decisor salvo em Configurações
  ou o Decisor do Launcher. Quando o provedor é externo, autorize o envio de
  cada relato na tela de triagem.
- **Menu superior:** clique no botão de tema para alternar entre Sistema,
  Claro e Escuro. Em **Configurações → Preferências**, escolha a pasta
  padrão apresentada ao salvar relatórios JSON pela interface.
- **Configurações → Fontes e ferramentas:** instale ou selecione o
  OSV-Scanner, atualize os catálogos OSV de npm, PyPI e NuGet e o CISA KEV,
  e verifique a conta no GitHub CLI. Cada fonte mostra a data de
  atualização e quando a cópia local foi baixada. Antes de ativar cada
  nova cópia do OSV, o scanner testa se ela detecta um aviso conhecido
  daquele ecossistema. Uma falha preserva a cópia ativa.
- **Launcher:** ative a API local no Llama Desktop Launcher, copie o
  token e conecte pela porta de controle 8787 para iniciar e parar
  os modelos. A aba acompanha a conexão e a resposta de cada servidor.
  Use **Guardar token** se quiser reutilizar o token protegido neste perfil.
  Conectar manualmente por porta continua disponível.
  No Launcher compatível, selecione e inicie o **Revisor do Launcher**.
  Em **Analisar aplicação**, escolha **Revisor do Launcher (automático)**
  para usar o servidor dedicado quando ativo ou o modelo principal quando
  ele estiver ausente. Escolha **Modelo principal do Launcher** para
  usá-lo sempre. Para outra porta ou outro servidor, configure **Revisor local manual**.
  O resultado da análise identifica qual servidor a seleção automática usou.
- **Analisar aplicação → Modelos usados na análise:** para **Agente** e **Revisor**,
  escolha um dos modelos salvos em Configurações, o modelo ativo do Launcher ou
  desative o papel. Para **Decisor**, escolha o Decisor salvo, o do Launcher
  ou **Desativado**. A sugestão de fila aparece no resultado e no JSON.
  Autorize o envio do resumo para usar modelos externos.
- **Configurações → Modelos de IA:** escolha modelo e esforço, cadastre as chaves
  das APIs, teste com dados fictícios e salve Agente, Revisor e Decisor.
  A configuração do Decisor serve à análise e à triagem.
  Cada função escolhe a origem em três grupos: **Local** (Llama Desktop Launcher,
  e no Decisor também o Servidor SystemOne local e o Modelo local via API de chat),
  **CLI** (Codex, Claude Code, OpenCode e Antigravity) e **API** (Anthropic,
  OpenAI, Gemini, OpenCode Zen, OpenRouter, Fireworks, Groq e ZenMux).
  Somente os provedores de API mostram o campo **Chave da API**, com **Salvar**
  e **Remover**. Os CLIs não têm campo de chave: usam o login ou a chave já
  configurados no próprio CLI.
  O Agente e o Revisor compartilham a chave de cada provedor de API. O Decisor
  tem chaves próprias, separadas das de análise, para permitir contas diferentes.
  As chaves salvas ficam criptografadas pela proteção do sistema operacional
  (DPAPI no Windows), em `api-keys.json` na pasta de dados, e a tela nunca mostra
  a chave de volta, só o estado: **Chave salva**, **Chave desta sessão**,
  **Chave da variável de ambiente** ou **Sem chave**. Sem chave salva, o
  DepTriagem usa a variável de ambiente correspondente.
  No modo servidor web (`serve`), que não tem cofre, **Salvar** guarda a chave só
  na memória do processo, até reiniciar o servidor, e a tela mostra **Chave desta sessão**. Nesse modo, **Remover** também apaga a chave salva pelo aplicativo desktop no mesmo computador.
- **Executáveis dos CLIs:** em **Configurações → Modelos de IA**, informe o caminho
  absoluto de Claude Code, Codex, OpenCode e Antigravity (agy) quando o programa
  não estiver no PATH, e use **Salvar caminhos** para conferir o resultado. A
  linha de comando aceita `--claude-path`, `--codex-path`, `--opencode-path` e
  `--agy-path`, e o ambiente aceita `DEPTRIAGEM_CLAUDE_PATH`,
  `DEPTRIAGEM_CODEX_PATH`, `DEPTRIAGEM_OPENCODE_PATH` e `DEPTRIAGEM_AGY_PATH`.
  Sem configuração, o DepTriagem procura nos locais conhecidos de instalação e
  no PATH. Atalhos `.cmd` e `.ps1` não são executados.
- **Buscar modelos** aparece junto ao campo de ID nas configurações.
  A busca usa o catálogo das CLIs de Codex, OpenCode, Claude Code
  e Antigravity, e também o catálogo de cada API, com a chave salva ou a
  variável de ambiente correspondente. No Decisor com OpenRouter, a lista inclui
  os modelos de decisão, marcados com "· decisão". Com ANTHROPIC_API_KEY ou GEMINI_API_KEY definida no ambiente, o
  DepTriagem consulta a API correspondente. Ao escolher um modelo, o DepTriagem
  preenche o ID e aplica os níveis de esforço informados pelo catálogo.
- **Configurações → Atualizações:** confira as releases, leia as notas
  e baixe o pacote depois da validação do SHA-256. O Windows também oferece instalação integrada.

O scanner usa cópias dos lockfiles e snapshots locais. Os modelos sugerem
verificações de cobertura. O OSV-Scanner identifica os achados e a lista
CISA KEV ajuda a priorizá-los. Os achados incluem a severidade publicada,
o CVSS base, as versões corrigidas por aviso e divergências entre os avisos,
quando essas informações estão disponíveis.

| Grupo | Provedor | Configuração |
| --- | --- | --- |
| Local | Llama Desktop Launcher | Use o chat ativo ou informe a porta e o ID do modelo em cada papel. Sem chave. |
| Local (Decisor) | Servidor SystemOne local, Modelo local via API de chat | Porta e ID oferecidos pelo servidor local. Sem chave. |
| CLI | Codex CLI | Instalação e autenticação próprias do Codex. ID do modelo opcional. Sem campo de chave. |
| CLI | Claude Code CLI | Instalação do CLI e login ativo. Com `ANTHROPIC_API_KEY` no ambiente, o CLI usa `--bare`. ID do modelo opcional. Sem campo de chave. |
| CLI | OpenCode CLI | CLI 1.x ou 2.x e ID no formato `provedor/modelo`. A sessão isolada usa as conexões por chave da CLI: na 1.x, as do `auth.json`; na 2.x, as do `opencode auth export`, com servidor privado (`--standalone`) e o esforço como variante do modelo. Sem campo de chave. |
| CLI | Antigravity CLI (`agy`) | Executável `agy` no `PATH` e login ativo ou `GEMINI_API_KEY` no ambiente. ID do modelo opcional. Sem campo de chave. |
| API | Anthropic API | ID do modelo e chave `ANTHROPIC_API_KEY`. |
| API | ChatGPT / OpenAI API | ID do modelo e chave `OPENAI_API_KEY`. |
| API | Gemini API | ID do modelo e chave `GEMINI_API_KEY`, com `GOOGLE_API_KEY` como alternativa. |
| API | OpenCode Zen API | ID compatível com Chat Completions e chave `OPENCODE_API_KEY`. |
| API | OpenRouter API | ID do modelo e chave `OPENROUTER_API_KEY`. |
| API | Fireworks API | ID do modelo e chave `FIREWORKS_API_KEY`. |
| API | Groq API | ID do modelo e chave `GROQ_API_KEY`. |
| API | ZenMux API | ID do modelo e chave `ZENMUX_API_KEY`. |

Nas APIs, use **Salvar** no campo **Chave da API** para guardar a chave de
forma protegida, ou **Remover** para apagá-la. Também é possível definir as
variáveis acima no ambiente antes de abrir o aplicativo. Os serviços externos
recebem apenas o resumo autorizado, sem arquivos ou dados identificáveis de
dependências.

### Decisor com OpenRouter e modelos de decisão

No Decisor com OpenRouter, **Buscar modelos** lista também os modelos de
decisão, marcados com "· decisão", como `typesafe/jev-1.14`. Eles são chamados
pela Decisions API do OpenRouter. Se o modelo recusar a consulta ou a chamada
falhar, o relato vai para **Revisão humana**; o DepTriagem não usa o chat como
alternativa. Para usar a conta do OpenRouter só no Decisor, cadastre a chave
na área do Decisor, separada da área de análise.

O esforço disponível depende do provedor e do modelo. Use **Padrão** para
seguir a configuração do provedor. No OpenCode CLI, o esforço seleciona uma
variante do modelo. No Launcher, escolha **Configuração do servidor** para
usar o comportamento de raciocínio definido no servidor local.

## Linha de comando

Os pacotes incluem uma CLI que usa o Electron distribuído com o
aplicativo. No Windows, execute `resources/deptriagem.cmd`. No macOS, use
`sh "/Applications/DepTriagem.app/Contents/Resources/deptriagem.sh" --help`.
No Linux, execute com `sh` o arquivo `resources/deptriagem.sh` na pasta de
instalação ou em `squashfs-root/resources` após extrair a AppImage com
`--appimage-extract`. Em desenvolvimento, use `npm run cli -- --help`.
No Linux e macOS, autentique o GitHub CLI pelo terminal.

Para a escolha de modelos na CLI, use `--agent`, `--agent-model`,
`--agent-effort`, `--reviewer`, `--reviewer-model` e `--reviewer-effort`.
Use `opencode-cli` para o OpenCode CLI e `agy` para o Antigravity CLI.
Consulte os IDs com `models list --agent PROVEDOR`. Para consultar os
catálogos por API em vez da CLI do Claude ou do Antigravity, forneça a
chave correspondente pelo ambiente. A linha de comando nunca guarda chaves:
ela lê apenas as variáveis de ambiente (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`,
`GEMINI_API_KEY` ou `GOOGLE_API_KEY`, `OPENCODE_API_KEY`, `OPENROUTER_API_KEY`,
`FIREWORKS_API_KEY`, `GROQ_API_KEY` e `ZENMUX_API_KEY`). Os provedores de API
aceitos por `--agent`, `--reviewer` e `--decider` estão na ajuda (`--help`).

Para triagem sem o Launcher, use `triage RELATO.txt --decider systemone --decider-port 8090`
ou `triage RELATO.txt --decider chat --decider-port 8080 --decider-model ID`.
Para incluir a sugestão do Decisor na análise de dependências, passe
`--decider` e as opções correspondentes a `analyze`.
Para um modelo local no Decisor, selecione **Modelo local via API de chat** e
informe a porta e o ID oferecidos pelo servidor de chat. Se o Kev estiver
disponível exclusivamente por SystemOne, selecione **Servidor SystemOne local**.
Na CLI, use `--decider opencode --allow-external` para um provedor integrado
do OpenCode CLI, e `--decider opencode-zen --allow-external` para a API do OpenCode Zen.
Para o modelo de decisão do OpenRouter, use `--decider openrouter --decider-model ID --allow-external`
com a chave em `OPENROUTER_API_KEY`.

```powershell
$DepTriagemCli = "$env:LOCALAPPDATA\Programs\DepTriagem\resources\deptriagem.cmd"
& $DepTriagemCli --help
& $DepTriagemCli catalogs status
& $DepTriagemCli analyze --local "C:\Projetos\MinhaApp" --output "$env:TEMP\deptriagem-relatorio.json"
& $DepTriagemCli analyze --local "C:\Projetos\MinhaApp" --commit HEAD --report-dir "$env:TEMP\deptriagem-auditoria"
& $DepTriagemCli analyze --github dono/repositorio --ref main
& $DepTriagemCli models test --agent launcher --agent-port 8080
& $DepTriagemCli analyze --local "C:\Projetos\MinhaApp" --agent launcher --reviewer codex --allow-external
& $DepTriagemCli update check
```

A autenticação de repositórios usa `gh auth login --hostname github.com --web`.
Use um diretório novo para `--report-dir`. Essa opção substitui `--output`
na mesma chamada e grava `relatorio.json`, `relatorio.md` e, quando houver
parecer, `parecer-ia.json`.
Na análise, a saída é 0 para inventário analisado sem achados, 1 para
achados e 2 para cobertura parcial ou erro.

A interface acompanha etapas de análise e bytes de download. Quando o
total não está disponível, a barra fica indeterminada. Na CLI, adicione
`--progress` para receber eventos JSON no stderr e manter o resultado
no stdout.

No Windows, o monitor permanece na bandeja após fechar a janela.
Ao sair do DepTriagem ou desligar o PC, as execuções param. Ao reabrir,
um agendamento vencido faz uma execução de recuperação. Use
`monitor status` para consultar o histórico pela CLI. O monitor verifica
se algum catálogo atingiu o intervalo configurado antes de analisar os
repositórios.

## Servidor MCP

Em **Configurações → Integrações MCP**, escolha o cliente e o acesso, teste
o servidor local e copie a configuração. Use **Usar este projeto no MCP**
na tela de análise para reaproveitar a origem selecionada.

Use `mcp config CLIENTE --root PASTA` para gerar a configuração da
análise por agentes. O servidor local também pode consultar as datas
dos catálogos. [Configuração e ferramentas MCP](docs/mcp.md).

## Modo servidor (navegador)

O comando `serve` abre a mesma interface no navegador usando apenas o
Node.js, sem Electron. Use-o em uma VPS ou no Google Colab. Decisão em
[ADR 0013](docs/adr/0013-modo-servidor-web.md).

### Instalar no Linux sem interface gráfica

```sh
# Node.js 22.12+ e git; GitHub CLI (gh) opcional, para repositórios
git clone https://github.com/valmorbida4-eng/DepTriagem && cd DepTriagem
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci
npm run build
node build/electron/cli.js scanner-install
node build/electron/cli.js catalogs update
node build/electron/cli.js serve
```

O servidor imprime o link `http://127.0.0.1:8899/?token=...`. No primeiro
acesso, o navegador troca o token por um cookie de sessão e limpa a URL.
Sem token, todas as respostas são 401.

- **Token:** usa `DEPTRIAGEM_SERVER_TOKEN` (mínimo 32 caracteres) ou gera
  um e grava em `server-token` no perfil, com permissão só para o usuário.
  O token se mantém entre reinícios; `serve --new-token` gera outro e
  derruba as sessões abertas.
- **Rede:** escuta só em `127.0.0.1`. `--host 0.0.0.0` abre a rede de
  propósito e não tem HTTPS próprio; prefira túnel SSH ou proxy com HTTPS.
- **Opções:** `--port`, `--monitor` (executa o Monitoramento GitHub
  enquanto o servidor estiver ativo) e `--allow-host NOME` (domínio de um
  proxy, como o do Colab).
- **Perfil:** `DEPTRIAGEM_DATA_DIR` ou `~/.local/share/DepTriagem`, com
  preferências, scanner, catálogos (npm ocupa cerca de 220 MB) e relatórios.

No navegador, digite os caminhos de pastas e arquivos do servidor. O
relatório JSON é baixado pela página, e o relato da triagem pode ser
escolhido no computador local. A exportação completa vai para a pasta de
relatórios do servidor. O atualizador, a abertura do Launcher, o login do
GitHub pela tela e **Guardar token** ficam desativados: atualize com
`git pull`, `npm ci` e `npm run build`, use `gh auth login` ou `GH_TOKEN`
no servidor e `DEPTRIAGEM_LAUNCHER_TOKEN` para o Launcher.

### Acessar uma VPS

```sh
ssh -N -L 8899:127.0.0.1:8899 usuario@vps
```

Abra no PC o link impresso pelo servidor. Para usar o Llama Desktop
Launcher do PC, acrescente ao mesmo comando
`-R 8787:127.0.0.1:8787 -R 8080:127.0.0.1:8080 -R 8081:127.0.0.1:8081 -R 8090:127.0.0.1:8090`.
Na VPS, o Launcher aparece em loopback como no desktop. Também é possível
usar um servidor de chat local na VPS como **Revisor local manual** ou as
APIs externas com as chaves no ambiente.

### Usar no Google Colab

```python
from google.colab import drive, output
import os, subprocess, urllib.parse
drive.mount("/content/drive")
os.environ["DEPTRIAGEM_DATA_DIR"] = "/content/drive/MyDrive/DepTriagem"
subprocess.run("curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get install -y nodejs", shell=True, check=True)
subprocess.run("git clone https://github.com/valmorbida4-eng/DepTriagem /content/DepTriagem && cd /content/DepTriagem"
               " && ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci && npm run build", shell=True, check=True)
proxy = output.eval_js("google.colab.kernel.proxyPort(8899)")
subprocess.Popen(["node", "/content/DepTriagem/build/electron/cli.js", "serve",
                  "--allow-host", urllib.parse.urlparse(proxy).hostname],
                 stdout=open("/content/deptriagem.log", "w"), stderr=subprocess.STDOUT)
```

Leia o token em `/content/drive/MyDrive/DepTriagem/server-token` e abra
`<endereço do proxy>?token=<token>`. Com o perfil no Drive, o token, as
preferências e os catálogos persistem entre sessões. Na primeira sessão, rode
`scanner-install` e `catalogs update`. Para análises mais rápidas, copie a
pasta `catalogs` do perfil para `/content/catalogs` no início, informe essa
pasta em **Fontes e ferramentas** e copie de volta depois de atualizar os
catálogos.

## Desenvolvimento

Use Node.js 22.12 ou superior e npm. As três dependências diretas de
desenvolvimento são Electron, TypeScript e electron-builder.

```powershell
npm ci
npm start
npm test
npm run smoke:ui
npm run cli -- --help
npm run serve
npm run dist:win
```

Execute `npm run dist:win`, `npm run dist:linux` ou `npm run dist:mac` no
sistema correspondente. No Linux, a criação de RPM exige `rpm`.
O workflow **Build installers** empacota as arquiteturas em runners
nativos. Para o canal estável, anexe cada pacote e seu SHA-256 à release
da tag `vX.Y.Z`. A remoção do aplicativo preserva o perfil.

A janela carrega recursos locais. O processo de renderização fica isolado
e pede operações específicas ao processo principal. Consulte
[Segurança e privacidade](SECURITY.md) e a
[decisão da migração para Electron](docs/adr/0006-electron.md).

## Vídeos

O botão **Vídeos de ajuda**, no topo e no rodapé da janela, lista os vídeos
publicados e toca cada um na própria janela. A lista vem de
[docs/help-videos.json](docs/help-videos.json) na `main`, e os arquivos ficam
em releases `videos-ajuda*`, separadas das versões do programa.

- [Apresentação completa, em português (1:51)](https://github.com/valmorbida4-eng/DepTriagem/releases/download/videos-ajuda-0.15/deptriagem-v0.15.0-pt-BR.mp4)
- [Complete walkthrough, English subtitles (1:51)](https://github.com/valmorbida4-eng/DepTriagem/releases/download/videos-ajuda-0.15/deptriagem-v0.15.0-sub-EN-github-10mb.mp4)

## Manuais

- [Usuário](docs/manuais/usuario.html)
- [Integrações](docs/manuais/integracoes.html)
- [Diagnóstico e manutenção](docs/manuais/manutencao.html)

## Licença e fontes

O código do DepTriagem é distribuído sob a [licença MIT](LICENSE).
O calculador CVSS v4 mantém a licença da implementação original em
[desktop/vendor/cvss4/LICENSE](desktop/vendor/cvss4/LICENSE).

A análise usa o [OSV-Scanner](https://google.github.io/osv-scanner/) e os
catálogos do [OSV](https://osv.dev/), que agregam avisos de fontes como o
[GitHub Advisory Database](https://github.com/advisories). A priorização
usa o [CISA Known Exploited Vulnerabilities Catalog](https://www.cisa.gov/known-exploited-vulnerabilities-catalog).
