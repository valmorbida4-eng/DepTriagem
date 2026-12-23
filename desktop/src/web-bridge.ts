// Ponte do modo servidor: oferece ao renderer a mesma API do preload do Electron usando HTTP.
(() => {
  type Reply = {ok: true; data: unknown} | {ok: false; message: string};
  const random = new Uint8Array(16);
  crypto.getRandomValues(random);
  const client = Array.from(random, byte => byte.toString(16).padStart(2, "0")).join("");
  const files = new Map<string, string>();
  const manuals: Record<string, string> = {usage: "usuario.html", integration: "integracoes.html", diagnostics: "manutencao.html"};
  const progressListeners: ((id: string, value: never) => void)[] = [];
  const monitorListeners: ((event: string, value: unknown) => void)[] = [];
  const themeListeners: ((dark: boolean) => void)[] = [];
  const scheme = matchMedia("(prefers-color-scheme: dark)");
  scheme.addEventListener("change", () => themeListeners.forEach(listener => listener(scheme.matches)));

  const events = new EventSource("api/events?client=" + client);
  events.addEventListener("operation:progress", event => {
    const {id, step} = JSON.parse((event as MessageEvent).data);
    progressListeners.forEach(listener => listener(id, step as never));
  });
  for (const name of ["changed", "progress", "error"]) {
    events.addEventListener("monitor:" + name, event => {
      const value = JSON.parse((event as MessageEvent).data);
      monitorListeners.forEach(listener => listener(name, value));
    });
  }

  async function remote(channel: string, input?: object): Promise<Reply> {
    const response = await fetch("api/invoke/" + channel, {
      method: "POST", credentials: "same-origin",
      headers: {"Content-Type": "application/json", "X-DepTriagem-Client": client},
      body: JSON.stringify(input ?? {}),
    });
    if (response.status === 401) return {ok: false, message: "Sessão expirada. Abra novamente o link com ?token= impresso pelo servidor."};
    if (!response.ok) return {ok: false, message: (await response.text()) || "Falha na comunicação com o servidor."};
    return response.json();
  }
  function download(href: string, name?: string) {
    const link = document.createElement("a");
    link.href = href;
    if (name) link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
  }
  function chooseText() {
    return new Promise<string | null>((resolve, reject) => {
      const picker = document.createElement("input");
      picker.type = "file";
      picker.accept = ".txt,.md,text/plain,text/markdown";
      picker.addEventListener("change", async () => {
        const file = picker.files?.[0];
        if (!file) return resolve(null);
        if (file.size > 1024 * 1024) return reject(new Error("O arquivo passa de 1 MB. Escolha um relato menor."));
        const key = "navegador:" + files.size + ":" + file.name;
        files.set(key, await file.text());
        resolve(key);
      });
      picker.addEventListener("cancel", () => resolve(null));
      picker.click();
    });
  }

  async function invoke(channel: string, input?: object): Promise<Reply> {
    const value = (input ?? {}) as Record<string, unknown>;
    try {
      switch (channel) {
        case "app:state": {
          const reply = await remote(channel, input);
          if (reply.ok) (reply.data as {dark: boolean}).dark = scheme.matches;
          return reply;
        }
        case "app:pick":
          if (value.type === "text") return {ok: true, data: await chooseText()};
          return {ok: false, message: "No navegador, digite o caminho no servidor no campo correspondente."};
        case "app:read-report": {
          const text = files.get(String(value.path));
          return text === undefined ? remote(channel, input) : {ok: true, data: text};
        }
        case "app:save-report": {
          if (value.report === undefined) return {ok: true, data: false};
          const blob = new Blob([JSON.stringify(value.report, null, 2) + "\n"], {type: "application/json"});
          const href = URL.createObjectURL(blob);
          download(href, "deptriagem-relatorio.json");
          setTimeout(() => URL.revokeObjectURL(href), 60_000);
          return {ok: true, data: true};
        }
        case "manual:open": {
          const file = manuals[String(value.name)];
          if (!file) return {ok: false, message: "Manual indisponível."};
          window.open("manuais/" + file, "_blank", "noopener");
          return {ok: true, data: true};
        }
        case "help:open-video": {
          const url = String(value.url);
          if (!url.startsWith("https://github.com/valmorbida4-eng/DepTriagem/releases/download/videos-ajuda")) {
            return {ok: false, message: "Endereço de vídeo inválido."};
          }
          window.open(url, "_blank", "noopener");
          return {ok: true, data: true};
        }
        case "diagnostics:copy":
        case "mcp:copy": {
          const reply = await remote(channel, input);
          if (!reply.ok) return reply;
          await navigator.clipboard.writeText(String(reply.data));
          return {ok: true, data: true};
        }
        case "monitor:open-report": {
          const reply = await remote(channel, input);
          if (!reply.ok) return reply;
          const {download: href, name} = reply.data as {download: string; name: string};
          download(href, name);
          return {ok: true, data: true};
        }
        default: return remote(channel, input);
      }
    } catch (error) {
      return {ok: false, message: error instanceof Error ? error.message : String(error)};
    }
  }

  window.deptriagem = {
    invoke: invoke as Window["deptriagem"]["invoke"],
    onMonitor(listener) { monitorListeners.push(listener); },
    onProgress(listener) { progressListeners.push(listener as (id: string, value: never) => void); },
    onTheme(listener) { themeListeners.push(listener); },
    onZoom() { /* No navegador, o zoom é o da própria página. */ },
  };
})();
