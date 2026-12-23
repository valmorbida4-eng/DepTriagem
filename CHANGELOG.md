# Histórico de versões

## 0.15.0

- Novo botão **Vídeos de ajuda** no topo da janela e no rodapé: mostra a lista de vídeos por versão e toca o vídeo na própria janela, com a opção de abrir no navegador. Sem internet, oferece os manuais. Funciona também no modo servidor web.
- Novo ajuste de zoom no topo da janela, igual ao do Llama Desktop Launcher: botões **−**, **100%** e **+**, atalhos Ctrl + +, Ctrl + - e Ctrl + 0 e Ctrl com a roda do mouse, de 50% a 200%. O valor fica guardado.
- Primeiro vídeo: apresentação completa do DepTriagem (1:50), com narração em português. Há também uma versão legendada em inglês na release `videos-ajuda-0.15`.
- Corrige 29 alertas de segurança em dependências usadas só para gerar os instaladores (`cross-spawn`, `minimatch`, `plist`, `semver` e `tar`). O aplicativo continua sem dependências npm de produção.

## 0.14.2

- O progresso das operações (por exemplo, **Atualizar OSV e CISA KEV**) passa a flutuar no canto inferior direito da janela, e a mensagem de status fica numa barra fixa embaixo. Antes os dois ficavam fora da tela quando a página estava rolada, e só o botão desativado indicava que algo estava acontecendo.

## 0.14.1

- O DepTriagem passa a confiar também nos certificados instalados no sistema, além dos que vêm com o Node. Antivírus como o Kaspersky e proxies corporativos inspecionam a conexão com um certificado próprio, e as APIs (por exemplo, a OpenRouter) falhavam com **Não foi possível conectar**.
- Quando a conexão falha por certificado, a mensagem diz isso e sugere conferir antivírus ou proxy; nas outras falhas de conexão, a mensagem inclui o código técnico (por exemplo, `ECONNRESET`).

## 0.14.0

- Remove do Decisor a opção **OpenCode CLI · servidor local** (`--decider opencode-local`); a opção restante passa a se chamar só **OpenCode CLI**. Para um modelo local, use **Modelo local via API de chat**, que chama o mesmo `/v1/chat/completions`. Configurações salvas com o modo antigo passam para a API de chat com a mesma porta e o mesmo modelo.
- Agente, Revisor e Decisor agrupam as origens em **Local**, **CLI** e **API**. Os CLIs (Codex, Claude Code, OpenCode e Antigravity) não mostram campo de chave e usam só o login ou a chave já configurados no próprio CLI.
- Novas APIs: **Anthropic API**, **OpenRouter API**, **Fireworks API**, **Groq API** e **ZenMux API**, somadas a OpenAI, Gemini e OpenCode Zen, nas três funções. O esforço só aparece quando o provedor o aceita.
- As chaves das APIs são salvas de forma criptografada pela proteção do sistema operacional, com duas áreas: uma para Agente e Revisor, que compartilham a chave de cada provedor, e outra para o Decisor. No modo servidor web, a chave vale só para a sessão do processo. O terminal (CLI) continua lendo só variáveis de ambiente.
- No Decisor com OpenRouter, **Buscar modelos** inclui os modelos de decisão (por exemplo, `typesafe/jev-1.14`), chamados pela Decisions API. Se o modelo recusar a consulta ou falhar, o relato vai para revisão humana, sem usar o chat como alternativa.

## 0.13.3

- Suporta o OpenCode CLI 2.x no Agente, no Revisor e no Decisor, além da 1.x. Na 2.x, o DepTriagem usa as chaves salvas com `opencode auth login` (lidas por `opencode auth export`), roda a consulta num servidor privado (`--standalone`) e passa o esforço como variante do modelo. Erros do provedor, como chave recusada ou limite de uso, aparecem com uma mensagem própria em vez de "OpenCode CLI indisponível".

## 0.13.2

- Permite configurar o caminho dos executáveis de Claude Code, Codex, OpenCode e Antigravity (agy) em Configurações → Modelos de IA, com `--claude-path`, `--codex-path`, `--opencode-path`, `--agy-path` ou `DEPTRIAGEM_*_PATH`. Sem configuração, procura os locais conhecidos do npm antes do PATH. A recusa do OpenCode fora da linha 1.x informa a versão e o caminho encontrados.
- Corrige a atualização de catálogos OSV que, no Windows, às vezes dava um catálogo já validado como falho porque o antivírus ainda segurava a pasta temporária do controle positivo (`ENOTEMPTY`). A remoção agora tenta de novo, e uma pasta temporária que sobrar não invalida a prova.

## 0.13.1

- Corrige a atualização dos catálogos OSV no app instalado pelo MSIX: o controle positivo roda numa pasta temporária do sistema, e a falha mostra o motivo dado pelo scanner.

## 0.13.0

- Modo servidor web: `serve` abre a mesma interface no navegador com Node puro, sem Electron, para uso em VPS ou no Google Colab, com token persistente, cookie de sessão e escuta em `127.0.0.1` por padrão.
- Handlers da interface passam a ser compartilhados entre o Electron e o servidor.

## 0.12.6

- Move o botão de tema para o menu superior, com alternância entre Sistema, Claro e Escuro.

## 0.12.5

- Distingue conta GitHub desconectada, pendente de verificação e verificada em Configurações, Análise e Integrações MCP.

## 0.12.4

- Preserva nomes Unicode distintos ao aplicar regras do Git e identificar lacunas de arquivos ausentes no Windows.

## 0.12.3

- Consulta as regras de exclusão por arquivo para respeitar exceções em subpastas.
- Reconhece a grafia em maiúsculas de arquivos de exclusão no Windows.

## 0.12.2

- Perfis explícitos desativam a migração automática, e falhas de cópia preservam o uso do perfil atual.
- Cobertura parcial para ausências em sparse checkout e arquivos que o inventário não consegue ler.
- Consultas de exclusão em lotes maiores para os arquivos relevantes à análise.

## 0.12.1

- Inventário sem acesso do Git à árvore original, com suporte a caminhos longos e indicação de vínculos e áreas fora da cobertura.
- Migração local disponível na interface, na CLI e no MCP, incluindo o scanner gerenciado validado por SHA-256.

## 0.12.0

- Primeira versão do DepTriagem.
- Inventário local e GitHub, análise offline, catálogos verificáveis, exportação e monitoramento de dependências.
- Operações Git isoladas da configuração do projeto e relatório de lacunas em repositórios internos.
- Integração local com o Launcher e ferramentas MCP.
