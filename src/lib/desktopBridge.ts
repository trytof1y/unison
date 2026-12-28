import type { ProviderId } from '../types';

type TauriInvoke = <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

declare global {
  interface Window {
    __TAURI_INTERNALS__?: {
      invoke?: TauriInvoke;
    };
    __UNISON_RUNTIME__?: 'tauri' | 'pywebview' | 'web';
  }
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
    app_ready: () => invoke<boolean>('app_ready'),
    set_native_theme: (theme: 'light' | 'dark') =>
      invoke<boolean>('set_native_theme', { theme }),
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
