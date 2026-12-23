// Vídeos de ajuda, no mesmo formato do Llama Desktop Launcher: a lista (docs/help-videos.json) fica na main do
// repositório e os vídeos, em releases "videos-ajuda*", separadas das versões do programa. De cada id fica a maior
// versão que não passe da instalada (ou, se todas forem mais novas, a mais nova, marcada como newer). O endereço de
// cada vídeo é montado aqui, nunca vem pronto da lista.
import {version as installed} from "./system";
import {repository} from "./updates";

export interface HelpVideo {id: string; title: string; duration: number; version: string; url: string; newer: boolean}

export const videosBase = `https://github.com/${repository}/releases/download/`;
export const videosList = `https://raw.githubusercontent.com/${repository}/main/docs/help-videos.json`;
const listLimit = 256 * 1024;

export function helpVideoUrl(release: unknown, file: unknown) {
  if (typeof release !== "string" || !/^videos-ajuda(-\d+(\.\d+){1,2}(-\d+)?)?$/.test(release)) return undefined;
  if (typeof file !== "string" || !/^[A-Za-z0-9_-][A-Za-z0-9._-]*\.mp4$/.test(file)) return undefined;
  return videosBase + release + "/" + file;
}

/** Só endereços que o próprio DepTriagem montaria (usado ao abrir no navegador). */
export function isHelpVideoUrl(url: unknown): url is string {
  if (typeof url !== "string" || !url.startsWith(videosBase)) return false;
  const [release, file, ...rest] = url.slice(videosBase.length).split("/");
  return !rest.length && helpVideoUrl(release, file) === url;
}

function compare(left: string, right: string) {
  const a = left.split("-")[0].split(".").map(Number), b = right.split("-")[0].split(".").map(Number);
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] - b[index];
  return 0;
}

export function parseHelpVideos(text: string, current = installed): HelpVideo[] {
  const list = (JSON.parse(text) as {videos?: unknown} | null)?.videos;
  if (!Array.isArray(list)) throw new Error("Lista de vídeos inválida.");
  const chosen = new Map<string, HelpVideo>();
  for (const item of list) {
    const id = item?.id, title = item?.title?.["pt-BR"], url = helpVideoUrl(item?.release, item?.files?.["pt-BR"]);
    if (typeof id !== "string" || !id.trim() || typeof title !== "string" || !title.trim() || !url) continue;
    if (!Number.isFinite(item.duration) || item.duration <= 0) continue;
    if (typeof item.version !== "string" || !/^\d+\.\d+\.\d+$/.test(item.version)) continue;
    const video = {id, title: title.trim(), duration: Math.round(item.duration), version: item.version, url,
      newer: compare(item.version, current) > 0};
    const previous = chosen.get(id);
    if (!previous || (previous.newer !== video.newer ? previous.newer : compare(video.version, previous.version) > 0)) {
      chosen.set(id, video);
    }
  }
  return [...chosen.values()].sort((left, right) => compare(right.version, left.version));
}

export async function helpVideos(): Promise<HelpVideo[]> {
  try {
    const response = await fetch(videosList, {headers: {"User-Agent": `DepTriagem/${installed}`}, signal: AbortSignal.timeout(10_000)});
    if (!response.ok || Number(response.headers.get("content-length")) > listLimit) {
      await response.body?.cancel();
      throw new Error(`HTTP ${response.status}`);
    }
    return parseHelpVideos(await response.text());
  } catch { throw new Error("Não foi possível carregar a lista de vídeos."); }
}
