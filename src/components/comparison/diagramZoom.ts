export type DiagramKind = "power" | "i2c" | "i2c-block";

const storageKeys: Record<DiagramKind, string> = {
  power: "autocheck_pt_zoom",
  i2c: "autocheck_i2c_zoom",
  "i2c-block": "autocheck_i2c_block_zoom",
};

export const MIN_ZOOM = 0.2;
export const MAX_ZOOM = 4;

function clampZoom(value: number) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
}

export function stepZoom(current: number, increase: boolean, factor = 1.25) {
  return clampZoom(increase ? current * factor : current / factor);
}

export function fitDiagramWidth(containerWidth: number, originalWidth: number) {
  if (!(originalWidth > 0)) return 1;
  return clampZoom(Math.min(1.5, (containerWidth - 8) / originalWidth));
}

export function readDiagramZoom(kind: DiagramKind) {
  try {
    const value = Number(window.localStorage.getItem(storageKeys[kind]));
    return Number.isFinite(value) && value > 0 ? clampZoom(value) : 1;
  } catch { return 1; }
}

export function saveDiagramZoom(kind: DiagramKind, value: number) {
  try { window.localStorage.setItem(storageKeys[kind], String(value)); }
  catch { /* The current view can still zoom when storage is unavailable. */ }
}
