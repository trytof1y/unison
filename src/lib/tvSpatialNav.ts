import { setTvInputFocused } from './desktopBridge';

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'a[href]',
  'input:not([type="hidden"]):not([disabled])',
  'textarea:not([disabled])',
  'select:not([disabled])',
  '[role="button"]:not([aria-disabled="true"])',
  '[role="switch"]:not([aria-disabled="true"])',
  '[role="tab"]:not([aria-disabled="true"])',
  '[role="slider"]:not([aria-disabled="true"])',
  '[tabindex="0"]',
].join(',');

function isElementEffectivelyVisible(el: HTMLElement, skipOpacityOnRoot?: HTMLElement): boolean {
  if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return false;
  if (el.getAttribute('tabindex') === '-1' && el.tagName !== 'BUTTON' && el.tagName !== 'INPUT') return false;
  const r = el.getBoundingClientRect();
  if (r.width < 4 || r.height < 4) return false;
  const cs = window.getComputedStyle(el);
  if (cs.display === 'none' || cs.visibility === 'hidden' || cs.pointerEvents === 'none') return false;
  if (parseFloat(cs.opacity || '1') < 0.05) return false;

  // Walk ancestors to catch hidden drawers (aria-hidden, opacity: 0, pointer-events: none, display: none)
  let p: HTMLElement | null = el.parentElement;
  while (p && p !== document.body) {
    if (p.getAttribute('aria-hidden') === 'true') return false;
    const pcs = window.getComputedStyle(p);
    if (pcs.display === 'none' || pcs.visibility === 'hidden') return false;
    if (p !== skipOpacityOnRoot && parseFloat(pcs.opacity || '1') < 0.05) return false;
    p = p.parentElement;
  }
  return true;
}

function getEffectivePointerScope(el: HTMLElement): boolean {
  const cs = window.getComputedStyle(el);
  return cs.pointerEvents !== 'none';
}

function getScopeCandidates(root: HTMLElement): HTMLElement[] {
  const list = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  const skipOpacityRoot =
    root.getAttribute('data-tv-open') === 'true' || root.getAttribute('data-tv-scope') === 'overlay'
      ? root
      : undefined;
  return list.filter((el) => {
    if (!isElementEffectivelyVisible(el, skipOpacityRoot)) return false;
    if (!getEffectivePointerScope(el)) return false;
    return true;
  });
}

function isInteractiveModalContainer(el: HTMLElement): boolean {
  if (el.getAttribute('aria-hidden') === 'true') return false;
  const cs = window.getComputedStyle(el);
  if (cs.display === 'none' || cs.visibility === 'hidden') return false;
  const isDeclaredOpen =
    el.getAttribute('data-tv-open') === 'true' || el.getAttribute('data-tv-scope') === 'overlay';
  if (!isDeclaredOpen) {
    if (cs.pointerEvents === 'none') return false;
    if (parseFloat(cs.opacity || '1') < 0.05) return false;
  }
  return el.querySelector(FOCUSABLE_SELECTOR) !== null;
}

/**
 * Returns the topmost open window/overlay/drawer/sheet/modal container.
 * D-Pad navigation is strictly trapped inside the returned root so arrow keys
 * can NEVER escape to search bars, headers, or elements behind an open window.
 */
export function getActiveTvScope(): HTMLElement {
  // 1. Context menu / popover menus (highest priority)
  const ctxMenus = Array.from(document.querySelectorAll<HTMLElement>('[data-ctx-menu-panel]'));
  for (let i = ctxMenus.length - 1; i >= 0; i--) {
    if (isInteractiveModalContainer(ctxMenus[i])) return ctxMenus[i];
  }

  // 2. Explicit modal dialogs (BlacklistPicker, QuoteCard, CommandPalette, WhatsNew, New/Rename Playlist, Genius)
  const explicitModals = Array.from(document.querySelectorAll<HTMLElement>('[data-tv-scope="modal"]'));
  for (let i = explicitModals.length - 1; i >= 0; i--) {
    if (isInteractiveModalContainer(explicitModals[i])) return explicitModals[i];
  }
  const fixedModals = Array.from(document.querySelectorAll<HTMLElement>('.fixed.inset-0.z-50, .fixed.inset-0.z-\\[60\\], .fixed.inset-0.z-\\[70\\], .fixed.inset-0.z-\\[80\\], .fixed.inset-0.z-\\[100\\]'));
  for (let i = fixedModals.length - 1; i >= 0; i--) {
    if (isInteractiveModalContainer(fixedModals[i])) return fixedModals[i];
  }

  // 3. Full overlays: SettingsView, StatsView, AccountsView
  const overlays = Array.from(document.querySelectorAll<HTMLElement>('[data-tv-scope="overlay"]'));
  for (let i = overlays.length - 1; i >= 0; i--) {
    if (isInteractiveModalContainer(overlays[i])) return overlays[i];
  }

  // 4. Right/Center floating drawers: EQ console or Lyrics drawer
  const drawers = Array.from(document.querySelectorAll<HTMLElement>('[data-tv-scope="drawer"]'));
  for (let i = drawers.length - 1; i >= 0; i--) {
    if (isInteractiveModalContainer(drawers[i])) return drawers[i];
  }

  // 5. Open sliding tray sheet (Library / Search Results / Artist / Album / Playlist / Liked / History / Queue)
  const sheets = Array.from(document.querySelectorAll<HTMLElement>('[data-tv-scope="sheet"][data-tv-open="true"]'));
  for (let i = sheets.length - 1; i >= 0; i--) {
    if (isInteractiveModalContainer(sheets[i])) return sheets[i];
  }

  // 6. Base Atlas screen (Header + Black Hole / Lyrics / Queue + PlayerBar)
  return document.body;
}

function isCloseButton(el: HTMLElement): boolean {
  const label = (el.getAttribute('aria-label') || el.getAttribute('title') || '').toLowerCase();
  return label.includes('закрыть') || label.includes('close') || el.dataset.tvRole === 'close';
}

function pickDefaultFocusableInScope(scope: HTMLElement): HTMLElement | null {
  const candidates = getScopeCandidates(scope);
  if (candidates.length === 0) return null;

  if (scope === document.body) {
    const playBtn = candidates.find((el) => {
      const lbl = (el.getAttribute('aria-label') || '').toLowerCase();
      return lbl.includes('воспроизвести') || lbl.includes('пауза') || lbl.includes('play') || lbl.includes('pause');
    });
    if (playBtn) return playBtn;
    const launcher = scope.querySelector<HTMLElement>('[data-bh-launcher-cta], button');
    if (launcher && candidates.includes(launcher)) return launcher;
  }

  // Prefer the first non-close, non-tiny-icon button inside the content
  const preferred = candidates.find((el) => !isCloseButton(el) && el.tagName !== 'INPUT');
  return preferred || candidates.find((el) => !isCloseButton(el)) || candidates[0];
}

function findNextInScope(
  scope: HTMLElement,
  current: HTMLElement | null,
  dir: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight',
): HTMLElement | null {
  const candidates = getScopeCandidates(scope);
  if (candidates.length === 0) return null;
  if (!current || !scope.contains(current) || !candidates.includes(current)) {
    return pickDefaultFocusableInScope(scope);
  }

  const cr = current.getBoundingClientRect();
  const cx = cr.left + cr.width / 2;
  const cy = cr.top + cr.height / 2;

  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const el of candidates) {
    if (el === current) continue;
    const r = el.getBoundingClientRect();
    const tx = r.left + r.width / 2;
    const ty = r.top + r.height / 2;
    const dx = tx - cx;
    const dy = ty - cy;

    let primary = 0;
    let secondary = 0;
    if (dir === 'ArrowRight') {
      if (dx <= 4) continue;
      primary = dx;
      secondary = Math.abs(dy);
    } else if (dir === 'ArrowLeft') {
      if (dx >= -4) continue;
      primary = -dx;
      secondary = Math.abs(dy);
    } else if (dir === 'ArrowDown') {
      if (dy <= 4) continue;
      primary = dy;
      secondary = Math.abs(dx);
    } else {
      if (dy >= -4) continue;
      primary = -dy;
      secondary = Math.abs(dx);
    }

    // Bonus when bounding boxes actually overlap along the perpendicular axis
    const overlapX = Math.max(0, Math.min(cr.right, r.right) - Math.max(cr.left, r.left));
    const overlapY = Math.max(0, Math.min(cr.bottom, r.bottom) - Math.max(cr.top, r.top));
    const aligned = (dir === 'ArrowLeft' || dir === 'ArrowRight') ? overlapY > 4 : overlapX > 4;
    const alignPenalty = aligned ? 0.8 : 2.35;

    const score = primary + secondary * alignPenalty;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }

  return best;
}

function adjustRangeInput(input: HTMLInputElement, deltaSign: -1 | 1): void {
  const min = parseFloat(input.min || '0');
  const max = parseFloat(input.max || '100');
  const cur = parseFloat(input.value || String(min));
  const rawStep = parseFloat(input.step || '');
  const step = Number.isFinite(rawStep) && rawStep > 0 ? rawStep : (max - min) / 20;
  const next = Math.max(min, Math.min(max, cur + deltaSign * step));
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, String(next));
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

export function installTvSpatialNav(): () => void {
  let focusedEl: HTMLElement | null = null;
  let lastScope: HTMLElement | null = null;
  let typingMode = false;
  let syncTimer = 0;
  const returnFocusByScope = new WeakMap<HTMLElement, HTMLElement>();

  const setFocused = (el: HTMLElement | null, scroll = true) => {
    if (focusedEl && focusedEl !== el) {
      focusedEl.classList.remove('tv-focused');
    }
    focusedEl = el;
    if (el) {
      if (!el.classList.contains('tv-focused')) {
        el.classList.add('tv-focused');
      }
      // Avoid focusing <input> directly until user presses OK, so TV keyboard doesn't pop up randomly
      if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') {
        try {
          el.focus({ preventScroll: true });
        } catch {
          // ignore
        }
      }
      if (scroll) {
        try {
          el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
        } catch {
          // ignore
        }
      }
    }
  };

  const exitTypingMode = () => {
    if (!typingMode) return;
    typingMode = false;
    setTvInputFocused(false);
    const active = document.activeElement;
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
      active.blur();
    }
  };

  const syncScope = () => {
    syncTimer = 0;
    const scope = getActiveTvScope();
    if (scope !== lastScope) {
      // Exit typing mode if the active window changed
      if (typingMode && (!document.activeElement || !scope.contains(document.activeElement))) {
        exitTypingMode();
      }
      // Remember where focus was in the previous scope before entering a new window
      if (lastScope && focusedEl && lastScope.contains(focusedEl)) {
        returnFocusByScope.set(scope, focusedEl);
      }
      const prevScope = lastScope;
      lastScope = scope;

      // If we just closed a window, try restoring focus to the button that opened it
      const restoreTarget = prevScope ? returnFocusByScope.get(prevScope) : undefined;
      if (restoreTarget && scope.contains(restoreTarget) && isElementEffectivelyVisible(restoreTarget)) {
        setFocused(restoreTarget, false);
      } else {
        setFocused(pickDefaultFocusableInScope(scope), false);
      }
      return;
    }

    // Same scope: make sure focusedEl didn't disappear or drift outside scope
    if (!focusedEl || !document.body.contains(focusedEl) || !scope.contains(focusedEl) || !isElementEffectivelyVisible(focusedEl)) {
      setFocused(pickDefaultFocusableInScope(scope), false);
    }
  };

  const scheduleSync = () => {
    if (syncTimer) return;
    syncTimer = window.setTimeout(syncScope, 80);
  };

  const handleDirectionOrAction = (key: string) => {
    const scope = getActiveTvScope();
    if (scope !== lastScope) syncScope();

    if (typingMode) {
      if (key === 'Escape') {
        exitTypingMode();
      }
      return;
    }

    if (key === 'ArrowUp' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowRight') {
      // Allow horizontal arrow keys to adjust <input type="range"> sliders inside EQ/volume
      if (
        focusedEl instanceof HTMLInputElement &&
        focusedEl.type === 'range' &&
        (key === 'ArrowLeft' || key === 'ArrowRight')
      ) {
        adjustRangeInput(focusedEl, key === 'ArrowRight' ? 1 : -1);
        return;
      }

      const next = findNextInScope(scope, focusedEl, key);
      if (next) setFocused(next, true);
      return;
    }

    if (key === 'Enter') {
      if (!focusedEl || !scope.contains(focusedEl)) {
        setFocused(pickDefaultFocusableInScope(scope), false);
        return;
      }
      if (
        focusedEl instanceof HTMLInputElement &&
        focusedEl.type !== 'checkbox' &&
        focusedEl.type !== 'radio' &&
        focusedEl.type !== 'range' &&
        focusedEl.type !== 'button'
      ) {
        typingMode = true;
        setTvInputFocused(true);
        focusedEl.focus();
        return;
      }
      if (focusedEl instanceof HTMLTextAreaElement) {
        typingMode = true;
        setTvInputFocused(true);
        focusedEl.focus();
        return;
      }
      focusedEl.click();
      scheduleSync();
    }
  };

  const onNativeTvKey = (ev: Event) => {
    const detail = (ev as CustomEvent<{ key?: string }>).detail;
    if (detail?.key) handleDirectionOrAction(detail.key);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (typingMode) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        exitTypingMode();
      } else if (e.key === 'Enter' && document.activeElement instanceof HTMLInputElement) {
        // Exit typing mode smoothly right after submitting a single-line input (like search)
        window.setTimeout(() => exitTypingMode(), 80);
      }
      return;
    }

    if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      handleDirectionOrAction(e.key);
      return;
    }

    if (e.key === 'Escape' || e.key === 'Backspace') {
      e.preventDefault();
      e.stopPropagation();
      window.dispatchEvent(new CustomEvent('unison-back'));
      scheduleSync();
    }
  };

  const onFocusIn = (e: FocusEvent) => {
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;
    if (t instanceof HTMLInputElement && t.type !== 'range' && t.type !== 'checkbox' && t.type !== 'radio') {
      typingMode = true;
      setTvInputFocused(true);
      setFocused(t, false);
    } else if (t instanceof HTMLTextAreaElement) {
      typingMode = true;
      setTvInputFocused(true);
      setFocused(t, false);
    }
  };

  const onFocusOut = (e: FocusEvent) => {
    const t = e.target;
    if (typingMode && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement)) {
      window.setTimeout(() => {
        const a = document.activeElement;
        if (!(a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement)) {
          typingMode = false;
          setTvInputFocused(false);
        }
      }, 30);
    }
  };

  const onPointerMove = () => {
    // Allow hybrid mouse use during PC ?tv=1 preview without fighting focus
  };

  const onClick = () => {
    scheduleSync();
  };

  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === 'attributes') {
        scheduleSync();
        return;
      }
      if (m.addedNodes.length > 0 || m.removedNodes.length > 0) {
        scheduleSync();
        return;
      }
    }
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-hidden', 'data-tv-open', 'data-tv-scope'],
  });

  window.addEventListener('unison-tv-key', onNativeTvKey);
  window.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('focusin', onFocusIn);
  document.addEventListener('focusout', onFocusOut);
  document.addEventListener('click', onClick);
  document.addEventListener('pointermove', onPointerMove, { passive: true });

  // Initial focus pass after first paint
  const initTimer = window.setTimeout(() => syncScope(), 250);

  return () => {
    window.clearTimeout(initTimer);
    if (syncTimer) window.clearTimeout(syncTimer);
    observer.disconnect();
    window.removeEventListener('unison-tv-key', onNativeTvKey);
    window.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('focusin', onFocusIn);
    document.removeEventListener('focusout', onFocusOut);
    document.removeEventListener('click', onClick);
    document.removeEventListener('pointermove', onPointerMove);
    focusedEl?.classList.remove('tv-focused');
    exitTypingMode();
  };
}
