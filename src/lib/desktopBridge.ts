import type { ProviderId } from '../types';

type TauriInvoke = <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

declare global {
  interface Window {
    __TAURI_INTERNALS__?: {
      invoke?: TauriInvoke;
      transformCallback?: (cb: (event: { payload: unknown }) => void, once?: boolean) => number;
      unregisterCallback?: (id: number) => void;
    };
    __UNISON_RUNTIME__?: 'tauri' | 'pywebview' | 'web';
  }
}

export function subscribeTauriEvent(
  eventName: string,
  handler: (payload: unknown) => void,
): () => void {
  const internals = typeof window !== 'undefined' ? window.__TAURI_INTERNALS__ : undefined;
  if (!internals?.invoke || !internals.transformCallback) return () => {};
  const cbId = internals.transformCallback((ev) => {
    handler(ev && typeof ev === 'object' && 'payload' in ev ? ev.payload : ev);
  });
  let unlistenId: number | null = null;
  let cancelled = false;
  void internals
    .invoke<number>('plugin:event|listen', {
      event: eventName,
      target: { kind: 'Any' },
      handler: cbId,
    })
    .then((id) => {
      if (cancelled) {
        void internals.invoke?.('plugin:event|unlisten', { event: eventName, eventId: id });
      } else {
        unlistenId = id;
      }
    })
    .catch(() => {});
  return () => {
    cancelled = true;
    if (unlistenId !== null) {
      void internals.invoke?.('plugin:event|unlisten', { event: eventName, eventId: unlistenId });
    }
    internals.unregisterCallback?.(cbId);
  };
}

export function isTauriRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.__TAURI_INTERNALS__?.invoke === 'function'
  );
}

/**
 * Exposes a lightweight window.pywebview.api-compatible adapter backed directly
 * by Tauri v2 Rust IPC commands so all existing UI components run on native Rust
 * without modifying every call site, while preserving full pywebview fallback.
 */
export function installTauriBridgeShim(): void {
  if (!isTauriRuntime()) return;
  const invoke = window.__TAURI_INTERNALS__!.invoke!;
  window.__UNISON_RUNTIME__ = 'tauri';

  const tauriApi = {
    toggle_mini: (enable?: boolean) =>
      invoke<boolean>('toggle_mini', { enable: enable ?? null }),
    minimize_window: () => invoke<boolean>('minimize_window'),
    toggle_maximize: () => invoke<boolean>('toggle_maximize'),
    is_maximized: () => invoke<boolean>('is_maximized'),
    close_window: () => invoke<boolean>('close_window'),
    show_main_window: () => invoke<boolean>('show_main_window'),
    quit_app: () => invoke<boolean>('quit_app'),
    set_window_prefs: (closeToTray: boolean, rememberBounds: boolean, startMaximized: boolean) =>
      invoke<boolean>('set_window_prefs', { closeToTray, rememberBounds, startMaximized }),
    set_global_hotkeys: (enabled: boolean, bindings: Record<string, string>) =>
      invoke<string[]>('set_global_hotkeys', { enabled, bindings }),
    update_media_metadata: (payload: {
      title: string;
      artist: string;
      album: string;
      artworkUrl?: string | null;
      externalUrl?: string | null;
      provider: string;
      isPlaying: boolean;
      positionMs: number;
      durationMs: number;
      hasTrack: boolean;
      discordEnabled: boolean;
    }) => invoke<boolean>('update_media_metadata', payload),
    app_ready: () => invoke<boolean>('app_ready'),
    set_native_theme: (theme: 'light' | 'dark') =>
      invoke<boolean>('set_native_theme', { theme }),
    set_app_icon: (variant: 'dark' | 'light') =>
      invoke<boolean>('set_app_icon', { variant }),
    set_language: (lang: 'ru' | 'en') =>
      invoke<boolean>('set_language', { lang }),
    start_drag: () => invoke<boolean>('start_drag'),
    start_resize: (edge: string) => invoke<boolean>('start_resize', { edge }),
    open_external: (url: string) => invoke<boolean>('open_external', { url }),
    is_mini: () => invoke<boolean>('is_mini'),
    open_auth_window: (provider: ProviderId, url?: string) =>
      invoke<{ ok: boolean; error?: string }>('open_auth_window', {
        provider,
        url: url && url.trim() ? url.trim() : null,
      }),
    close_auth_window: () => invoke<boolean>('close_auth_window'),
    get_app_version: () => invoke<string>('get_app_version'),
    download_and_install_update: (url: string, version: string, sha256?: string | null) =>
      invoke<{ ok: boolean; error?: string }>('download_and_install_update', {
        url,
        version,
        sha256: sha256 ?? null,
      }),
    ping_bench: () => invoke<number>('ping_bench'),
  };

  window.pywebview = {
    api: tauriApi,
  };

  // Notify listeners that follow the pywebviewready lifecycle
  queueMicrotask(() => {
    window.dispatchEvent(new Event('pywebviewready'));
  });
}
