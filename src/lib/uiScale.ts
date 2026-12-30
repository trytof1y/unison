export const UI_SCALE_REF_W = 1920;
export const UI_SCALE_REF_H = 1080;
export const UI_SCALE_AT_REF = 1.25;
export const UI_SCALE_AT_ZERO = 0.5;
export const UI_SCALE_MIN = 0.85;
export const UI_SCALE_MAX = 2.0;
export const BASE_ROOT_FONT_PX = 16;

let lastAppliedScale = -1;

/**
 * Computes root UI scale from window dimensions.
 * Smooth comfort curve:
 *   1920×1080 (fullscreen) → 1.25×
 *   1280×720               → 1.00×
 *   1024×576               → 0.90×
 *   small windows          → clamped at 0.85×
 *   2560×1440              → 1.50×
 */
export function computeUiScale(width: number, height: number, mul = 1): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return 1;
  }
  // On narrow portrait phones, give a comfortable larger mobile baseline instead of desktop downscale
  if (width <= 768) {
    const mobileBase = width <= 420 ? 1.125 : 1.05;
    return Math.max(0.95, Math.min(1.5, mobileBase * (mul || 1)));
  }
  const r = Math.min(width / UI_SCALE_REF_W, height / UI_SCALE_REF_H);
  const raw = (UI_SCALE_AT_ZERO + (UI_SCALE_AT_REF - UI_SCALE_AT_ZERO) * r) * (mul || 1);
  return Math.max(0.75, Math.min(UI_SCALE_MAX, raw));
}

export function applyUiScale(miniMode = false, force = false, mul = 1): number {
  const root = document.documentElement;
  if (root.getAttribute('data-platform') === 'android-tv') {
    const tvPx = Math.round(Math.max(12.5, Math.min(24, (window.innerWidth / 1920) * 27 * (mul || 1))) * 2) / 2;
    const tvScale = tvPx / BASE_ROOT_FONT_PX;
    root.style.setProperty('--ui-scale', tvScale.toFixed(4));
    root.style.fontSize = `${tvPx}px`;
    lastAppliedScale = tvScale;
    return tvScale;
  }
  const scale = miniMode
    ? 1
    : computeUiScale(window.innerWidth, window.innerHeight, mul);
  // Skip tiny sub-0.4% changes to avoid thrashing full-DOM reflow during resize drags
  if (!force && lastAppliedScale > 0 && Math.abs(scale - lastAppliedScale) < 0.004) {
    return lastAppliedScale;
  }
  lastAppliedScale = scale;
  root.style.setProperty('--ui-scale', scale.toFixed(4));
  const snappedPx = Math.round(BASE_ROOT_FONT_PX * scale * 2) / 2;
  root.style.fontSize = `${snappedPx}px`;
  return scale;
}
