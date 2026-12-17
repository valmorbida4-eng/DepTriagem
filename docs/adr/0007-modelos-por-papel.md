# ADR 0007 — Agente e revisor com provedores independentes

**Status:** aceito.

O usuário escolhe o provedor, a identificação do modelo e, quando local,
a porta para cada papel. A escolha fica no perfil. A CLI recebe a mesma
configuração por parâmetros. O Launcher pode atender aos dois papéis
pelo mesmo endpoint de chat ou por endpoints locais separados. O
servidor do Decisor continua dedicado à triagem.

O processo principal chama APIs HTTPS de origens fixas e executa
Codex CLI e Claude Code em diretórios temporários sem o projeto,
com shell, MCP e outras ferramentas desabilitados na integração. Para o
OpenCode, usa o serviço Zen via Chat Completions. Não há integração
com as sessões do CLI do OpenCode.

No fluxo de análise, cada chamada externa requer consentimento para
aquela execução. O resumo contém contagens por linguagem, identificadores
de lacunas de cobertura e o total de achados. O revisor também pode
receber identificadores de verificações permitidas validadas pelo
DepTriagem. O modelo local continua podendo usar o inventário de
dependências. Os achados do OSV e KEV independem dessas chamadas.

A UI guarda as chaves das APIs de forma criptografada pela proteção do
sistema operacional (`host.secrets`, DPAPI no Windows), em duas áreas: uma
para Agente e Revisor e outra para o Decisor. A tela recebe só o estado
da chave, nunca o valor. No modo servidor web, sem cofre, a chave fica só na
memória do processo. A alternativa no terminal é usar as variáveis de ambiente.
Claude Code usa o login da própria CLI ou `ANTHROPIC_API_KEY` no ambiente, sem
campo de chave na tela. Codex CLI usa sua autenticação própria. O relatório registra o provedor e o estado de cada
papel mais os identificadores de verificações sugeridas.

Os executáveis dos CLIs (Claude Code, Codex, OpenCode e Antigravity)
são resolvidos por uma função única, nesta ordem: opção da CLI
(`--claude-path` etc.), Configurações, variável `DEPTRIAGEM_<FERRAMENTA>_PATH`,
locais conhecidos de instalação e, por último, o PATH. Um caminho configurado
precisa ser absoluto e existir como arquivo; se estiver errado, o erro é
informado em vez de cair para a próxima fonte. O DepTriagem recusa executar
atalhos `.cmd` e `.ps1` do npm, porque rodá-los exige um shell e abriria
espaço para injeção de comandos. O único script aceito é o `codex.js`, rodado
pelo Node embutido do Electron, sem shell.

O OpenCode CLI é aceito nas linhas 1.x e 2.x, identificadas pelo `--version`.
Nas duas, a execução roda numa pasta temporária isolada, com permissões
negadas, sem MCP nem plugins, e recebe só a credencial do provedor escolhido.
Na 1.x, as credenciais vêm do `auth.json` por `OPENCODE_AUTH_CONTENT`, com
`run --pure` e `--variant`. A 2.x guarda as credenciais no próprio banco e
ignora `OPENCODE_AUTH_CONTENT`: o DepTriagem lê as chaves ativas com
`opencode auth export --standalone`, sem a configuração do usuário, e passa a
do provedor escolhido em `OPENCODE_CONFIG_CONTENT`. A consulta usa
`run --standalone`, que não depende do serviço em segundo plano, e o esforço
vai como `provedor/modelo#variante`. Conexões OAuth da 2.x não são repassadas.
