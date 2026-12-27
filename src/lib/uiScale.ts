export const UI_SCALE_REF_W = 1920;
export const UI_SCALE_REF_H = 1080;
export const UI_SCALE_AT_REF = 1.25;
export const UI_SCALE_MIN = 0.75;
export const UI_SCALE_MAX = 2.4;
export const BASE_ROOT_FONT_PX = 16;

/**
 * Computes root UI scale from window dimensions.
 * Reference: user's fullscreen (1920×1080) renders at 1.25× the original 16px root.
 */
export function computeUiScale(width: number, height: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return 1;
  }
  const raw = UI_SCALE_AT_REF * Math.min(width / UI_SCALE_REF_W, height / UI_SCALE_REF_H);
  return Math.max(UI_SCALE_MIN, Math.min(UI_SCALE_MAX, raw));
}

export function applyUiScale(miniMode = false): number {
  const scale = miniMode
    ? 1
    : computeUiScale(window.innerWidth, window.innerHeight);
  const root = document.documentElement;
  root.style.setProperty('--ui-scale', scale.toFixed(4));
  root.style.fontSize = `${(BASE_ROOT_FONT_PX * scale).toFixed(2)}px`;
  return scale;
}
