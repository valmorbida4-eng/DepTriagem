# ADR 0013 — Modo servidor web para VPS e Google Colab

**Status:** aceito em 2026-12-12.

## Contexto

Fora do desktop, o DepTriagem oferece a CLI e o MCP por stdio, sem
listener HTTP (ADR 0008). Para usá-lo numa VPS ou no Colab pelo navegador,
como o Llama Desktop Launcher, a interface atual precisa falar com o
núcleo por HTTP. A CLI compilada (`build/electron/cli.js`) já roda com
Node puro.

A ponte atual é estreita: o renderer só usa `window.deptriagem.invoke`,
`onProgress`, `onMonitor` e `onTheme`. O `main.ts` concentra os handlers
num mapa único que devolve `{ok, data}` ou `{ok: false, message}`.
O Electron aparece em poucos pontos: diálogos de arquivo, área de
transferência, `shell`, `safeStorage`, bandeja, notificações e tema.

## Abordagens consideradas

1. **Núcleo de handlers compartilhado e ponte HTTP (escolhida).** Os
   handlers saem do `main.ts` para um módulo sem Electron, que recebe um
   "anfitrião" com as operações de plataforma. O Electron e o servidor
   implementam o anfitrião; a mesma UI recebe uma ponte por `fetch`.
   Uma fonte de verdade para regras e validação, sem dependência npm nova.
2. **API HTTP sobre os comandos da CLI com UI nova.** Duplica a interface
   e os fluxos (consentimento externo, progresso, monitor). Descartada.
3. **Electron sob Xvfb com noVNC.** Exige Electron e servidor gráfico na
   VPS e no Colab, pesa mais e expõe uma área de tela inteira. Descartada.

## Decisão

### Servir a UI e trocar o IPC por HTTP

- O modo servidor é um processo Node puro, sem Electron, que serve a mesma
  tela no navegador. Novo comando `serve` na CLI: `node
  build/electron/cli.js serve [--host 127.0.0.1] [--port 8899]
  [--new-token]`. Usa `node:http`, sem dependência de produção, e nenhum
  módulo carregado por ele importa `electron` (um teste garante isso).
- `desktop/src/handlers.ts` concentra os handlers comuns e uma interface
  `Host` (modo, tema, segredos protegidos, avisos do monitor). `main.ts`
  acrescenta os handlers da janela (diálogos, área de transferência,
  `shell`, atualizador); `server.ts` acrescenta as versões web. A lista
  de canais fica em `handlers.ts`; o preload sandboxed mantém uma cópia,
  e um teste exige que as duas sejam iguais e que o servidor atenda a
  todos os canais.
- Rotas:
  - `GET /` e os estáticos de `build/electron` (`index.html`, `style.css`,
    `renderer.js`, `manuais/`, `vendor/`). Resolução por lista fixa, sem
    caminho vindo do pedido.
  - `POST /api/invoke/:canal` com JSON; resposta `{ok, data}` igual ao IPC.
    Canal fora da lista retorna 404.
  - `GET /api/events` por Server-Sent Events (`EventSource`, autenticado
    pelo cookie de sessão). Carrega `operation:progress`, `monitor:*` e o
    estado do servidor.
- `desktop/src/web-bridge.ts` define `window.deptriagem` com a mesma
  assinatura do preload. O servidor entrega `index.html` com esse script
  antes de `renderer.js` e uma CSP com `connect-src 'self'`. O arquivo
  do Electron permanece com `connect-src 'none'`.
- O tema segue `prefers-color-scheme` do navegador. `app:state` informa
  `mode: "web"` para a UI esconder ou trocar os controles abaixo.

### Segurança

- Bind padrão em `127.0.0.1`. Para abrir na rede, passe `--host 0.0.0.0`
  de propósito; o servidor imprime um aviso. Não há TLS embutido, e o
  caminho recomendado continua sendo túnel ou proxy com HTTPS.
- Token gerado e guardado pelo servidor, no modelo do Jupyter:
  - Se `DEPTRIAGEM_SERVER_TOKEN` existir (mínimo 32 caracteres), o
    servidor usa esse valor, como `DEPTRIAGEM_LAUNCHER_TOKEN` no Launcher.
  - Sem a variável, a primeira execução gera 32 bytes aleatórios e grava
    em `server-token` na pasta do perfil, com permissão só para o usuário
    (0600 no Linux e macOS; o perfil do Windows já é por usuário). O token
    se mantém entre reinícios; `serve --new-token` gera outro e invalida
    as sessões abertas.
  - Ao subir, o servidor imprime o link pronto
    `http://<host>:<porta>/?token=...`, visível no terminal da VPS ou na
    saída da célula do Colab, junto com o endereço do proxy.
  - No primeiro acesso, o servidor troca o token da URL por um cookie
    `HttpOnly`, `SameSite=Strict`, `Path=/` (com `Secure` quando o pedido
    chega por HTTPS) e redireciona para `/`, limpando a URL para o token
    não ficar no histórico. O cookie guarda um valor derivado do token por
    HMAC, não o próprio token. Scripts podem usar `Authorization: Bearer`.
  - Sem token ou cookie válido, o servidor responde 401 em tudo, inclusive
    na página e nos estáticos. Comparação em tempo constante e atraso
    crescente após falhas.
  - Proxies que registram a URL (como o do Colab) podem guardar o primeiro
    pedido com `?token=`; por isso o link impresso deve ser aberto só pelo
    dono e o token trocado com `--new-token` se vazar.
- Verificação de `Host` contra `127.0.0.1`, `localhost`, `[::1]` e os
  nomes passados em `--allow-host` (necessário para o proxy do Colab).
  POST exige `Content-Type: application/json` e `Origin` igual ao host,
  o que, com o `SameSite=Strict`, impede pedidos forjados por outros sites.
- Cabeçalhos: CSP, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: no-referrer`, `frame-ancestors 'none'`, `Cache-Control:
  no-store` na API. Corpo limitado (2 MiB; relatos e relatórios cabem).
- Acesso remoto:
  - VPS: `ssh -N -L 8899:127.0.0.1:8899 usuario@vps` e abrir
    `http://localhost:8899/?token=...` no PC.
  - Colab: `google.colab.output.serve_kernel_port_as_window(8899)`. O
    proxy do Colab só atende a conta Google da sessão; o token continua
    exigido e o domínio do proxy entra em `--allow-host`.
- Credenciais digitadas na UI (chaves de modelo, token do Launcher) ficam
  na memória do processo servidor, como hoje no processo principal.
  `safeStorage` não existe fora do Electron, então **Guardar token** fica
  indisponível; use `DEPTRIAGEM_LAUNCHER_TOKEN`.

### O que muda fora do desktop

| Recurso | No modo servidor |
| --- | --- |
| Seletor de pasta e de arquivo (`app:pick`) | Campo de caminho digitado, validado no servidor (absoluto e existente). |
| Relato `.txt` para triagem | Colar o texto ou escolher o arquivo no navegador (lido na própria página, até 1 MiB). |
| Salvar JSON (`app:save-report`) | Download pelo navegador. |
| Exportar análise (`app:export-analysis`) | Pasta com data na pasta de relatórios do servidor; a UI mostra o caminho. **Salvar JSON** baixa o relatório pelo navegador. |
| Copiar diagnóstico e configuração MCP | O servidor devolve o texto e a UI copia com `navigator.clipboard`. |
| Revelar pastas, abrir relatório do monitor | A pasta de configuração MCP aparece como caminho no servidor; o relatório do monitor vira download. |
| Atualizador (`update:*`) | Desativado. Atualização por `git pull`, `npm ci` e `npm run build`. |
| Abrir o Launcher, `gh auth login` pela UI | Desativados; orientação para o terminal (`gh auth login` ou `GH_TOKEN`). |
| Manuais do rodapé | Abrem em nova aba a partir de `/manuais/`. |
| Bandeja e notificações | Ausentes. |
| Monitor GitHub | Só roda com `serve --monitor`, com a trava `monitor.lock` no perfil; o desktop deixa de executar o monitor enquanto outro processo a mantém. Sem notificação. |
| Análise GitHub | Igual: `--github`/campo de repositório com `gh` autenticado. |

### Instalação headless no Linux

```sh
# Node 22.12+ e git; gh opcional para repositórios GitHub
git clone https://github.com/valmorbida4-eng/DepTriagem && cd DepTriagem
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci   # TypeScript compila com os tipos do pacote electron
npm run build
node build/electron/cli.js scanner-install   # OSV-Scanner gerenciado com SHA-256 fixo
node build/electron/cli.js catalogs update    # npm ~220 MB, PyPI, NuGet e KEV
node build/electron/cli.js serve
```

`npm test` e `npm run smoke:ui` continuam exigindo o Electron e não fazem
parte da instalação headless.

O perfil segue `DEPTRIAGEM_DATA_DIR` ou `$XDG_DATA_HOME/DepTriagem`
(padrão `~/.local/share/DepTriagem`): preferências, scanner, catálogos,
relatórios e monitor. Na VPS, o serviço pode rodar por uma unidade
`systemd --user` com o token num arquivo de ambiente com permissão 600.

No Colab, `/content` some ao fim da sessão. O notebook monta o Drive e
define `DEPTRIAGEM_DATA_DIR=/content/drive/MyDrive/DepTriagem`. Como o
OSV-Scanner lê os catálogos muitas vezes, o notebook copia
`catalogs/` para o disco local no início e aponta `catalog_dir` para a
cópia; uma sincronização nova volta ao Drive ao final. O README terá a
célula pronta. Com o perfil no Drive, o `server-token` gerado também
persiste entre sessões; quem preferir pode definir
`DEPTRIAGEM_SERVER_TOKEN` a partir dos Secrets do Colab.

### Papéis de modelo (Agente, Revisor, Decisor)

O cliente do Launcher continua aceitando apenas loopback (ADR 0002), e as
portas de chat e Decisor também são locais. O modo servidor não muda isso:

- **Launcher no PC, DepTriagem na VPS:** encaminhamento reverso no mesmo
  SSH, `ssh -L 8899:127.0.0.1:8899 -R 8787:127.0.0.1:8787
  -R 8080:127.0.0.1:8080 -R 8081:127.0.0.1:8081 -R 8090:127.0.0.1:8090
  usuario@vps`. Para o DepTriagem, o Launcher aparece em `127.0.0.1`.
- **Modelo na própria VPS ou no Colab:** um `llama-server` (ou outro
  servidor OpenAI compatível) em loopback, usado como **Revisor local
  manual**, chat direto do Decisor ou SystemOne pela porta.
- **APIs externas:** OpenAI, Gemini, Anthropic e OpenCode Zen pelas
  variáveis de ambiente ou **Usar chave**, com o mesmo consentimento por
  execução (ADR 0007). Codex, Claude Code, OpenCode e `agy` funcionam se a
  CLI estiver instalada e autenticada na máquina do servidor.

## Consequências

- O `main.ts` encolhe para janela, bandeja e `Host` Electron; os handlers
  passam a ter testes sem Electron.
- O ADR 0008 continua válido para o MCP. Este ADR introduz o primeiro
  listener HTTP, restrito ao comando `serve`.
- Testes novos em `desktop/tests/server.test.cjs`: 401 sem token ou com
  token errado, `Host` e `Origin` recusados, canal fora da lista, canais
  desativados com mensagem, bind padrão em loopback, token gerado com
  permissão 0600 e mantido entre reinícios, `DEPTRIAGEM_SERVER_TOKEN` com
  precedência, `--new-token` invalidando o cookie anterior, troca de
  `?token=` por cookie com redirecionamento, estáticos sem travessia de
  caminho, nenhum `require("electron")` no grafo do `serve`, evento de
  progresso pelo stream e uma análise completa de pasta de teste.
- Não fazem parte: TLS próprio, múltiplos usuários, contas ou login,
  Launcher remoto sem túnel e atualizador no modo servidor.
