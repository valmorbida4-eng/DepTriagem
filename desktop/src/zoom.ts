// Zoom da interface: os mesmos degraus, atalhos e limites do Llama Desktop Launcher.
export type ZoomDirection = "in" | "out" | "reset";
export const zoomSteps = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const least = zoomSteps[0], most = zoomSteps[zoomSteps.length - 1];

/** Valor salvo inválido volta a 100%; fora da faixa, ao limite mais próximo. */
export function clampZoom(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.min(most, Math.max(least, Math.round(value * 100) / 100)) : 1;
}

export function stepZoom(current: unknown, direction: ZoomDirection) {
  if (direction === "reset") return 1;
  const now = clampZoom(current);
  return direction === "in" ? zoomSteps.find(step => step > now) ?? most
    : [...zoomSteps].reverse().find(step => step < now) ?? least;
}

/** Ctrl (ou Cmd) com +, - e 0, inclusive no teclado numérico. */
export function zoomKey(input: {type?: string; key?: string; code?: string; control?: boolean; meta?: boolean; alt?: boolean}): ZoomDirection | undefined {
  if (input.type !== "keyDown" || !(input.control || input.meta) || input.alt) return undefined;
  if (input.key === "+" || input.key === "=" || input.code === "NumpadAdd") return "in";
  if (input.key === "-" || input.key === "_" || input.code === "NumpadSubtract") return "out";
  if (input.key === "0" || input.code === "Numpad0") return "reset";
  return undefined;
}
