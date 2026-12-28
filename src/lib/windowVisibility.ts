import { subscribeTauriEvent } from './desktopBridge';

type Listener = (visible: boolean) => void;

let nativeVisible = true;
let initialized = false;
let unlistenTauri: (() => void) | null = null;
const listeners = new Set<Listener>();

function computeVisible(): boolean {
  if (typeof document === 'undefined') return true;
  return nativeVisible && !document.hidden;
}

function notifyAll(): void {
  const vis = computeVisible();
  for (const cb of listeners) {
    try {
      cb(vis);
    } catch {
      // ignore subscriber errors
    }
  }
}

function ensureInit(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  document.addEventListener('visibilitychange', notifyAll);
  unlistenTauri = subscribeTauriEvent('unison-window-visible', (payload) => {
    const next = Boolean(payload);
    if (next !== nativeVisible) {
      nativeVisible = next;
      notifyAll();
    }
  });
}

export function isWindowVisible(): boolean {
  ensureInit();
  return computeVisible();
}

export function onWindowVisibleChange(cb: Listener): () => void {
  ensureInit();
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
    if (listeners.size === 0 && initialized) {
      document.removeEventListener('visibilitychange', notifyAll);
      unlistenTauri?.();
      unlistenTauri = null;
      initialized = false;
    }
  };
}
