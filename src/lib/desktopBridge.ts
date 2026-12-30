import type { ProviderId } from '../types';

type TauriInvoke = <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

interface UnisonAndroidInterface {
  getAppVersion: () => string;
  isTv?: () => boolean;
  setInputFocused?: (focused: boolean) => boolean;
  setNativeTheme: (theme: string) => boolean;
  setLanguage: (lang: string) => boolean;
  openExternal: (url: string) => boolean;
  openAuthWindow: (provider: string, url: string | null) => boolean;
  closeAuthWindow: () => boolean;
  downloadAndInstallUpdate: (url: string, version: string, sha256: string | null) => boolean;
  quitApp: () => boolean;
  moveTaskToBack?: () => boolean;
  saveImageToGallery?: (base64Png: string, filename: string) => boolean;
  audioLoad: (url: string, autoplay: boolean, startMs: number) => string;
  audioPlay: () => string;
  audioPause: () => string;
  audioStop: () => string;
  audioSeek: (ms: number) => string;
  audioSetVolume: (v: number) => boolean;
  audioSetFade: (v: number) => boolean;
  audioSetNormalize: (enabled: boolean) => boolean;
  audioSetBalance?: (bal: number) => boolean;
  audioSetAnalyserActive: (active: boolean) => boolean;
  audioGetState: () => string;
  audioSetEq: (enabled: boolean, gainsJson: string, preampDb: number) => boolean;
  audioGetSpectrum: () => string;
  updateMediaMetadata: (title: string, artist: string, album: string, artworkUrl: string | null) => void;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: {
      invoke?: TauriInvoke;
      transformCallback?: (cb: (event: { payload: unknown }) => void, once?: boolean) => number;
      unregisterCallback?: (id: number) => void;
    };
    __UNISON_RUNTIME__?: 'tauri' | 'pywebview' | 'android' | 'web';
    __UNISON_TV__?: boolean;
    UnisonAndroid?: UnisonAndroidInterface;
    __unisonEmit?: (eventName: string, payload: unknown) => void;
  }
}

export function isAndroidRuntime(): boolean {
  return typeof window !== 'undefined' && typeof window.UnisonAndroid === 'object' && window.UnisonAndroid !== null;
}

export function isTvRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.__UNISON_TV__ === true) return true;
  try {
    if (new URLSearchParams(window.location.search).get('tv') === '1') return true;
  } catch {
    // ignore
  }
  if (isAndroidRuntime() && typeof window.UnisonAndroid?.isTv === 'function') {
    try {
      return Boolean(window.UnisonAndroid.isTv());
    } catch {
      return false;
    }
  }
  return document.documentElement?.getAttribute('data-platform') === 'android-tv';
}

export function setTvInputFocused(focused: boolean): void {
  if (typeof window !== 'undefined' && isAndroidRuntime() && typeof window.UnisonAndroid?.setInputFocused === 'function') {
    try {
      window.UnisonAndroid.setInputFocused(focused);
    } catch {
      // ignore
    }
  }
}

/**
 * Installs an adapter inside Android WebView so AudioEngine, windowVisibility,
 * Settings, Accounts, and Updater talk straight to native Kotlin Media3/ExoPlayer
 * with zero duplicated business logic.
 */
export function installAndroidBridgeShim(): void {
  if (!isAndroidRuntime()) return;
  const native = window.UnisonAndroid!;
  const tv = isTvRuntime();
  window.__UNISON_RUNTIME__ = 'android';
  window.__UNISON_TV__ = tv;
  document.documentElement.setAttribute('data-platform', tv ? 'android-tv' : 'android');
  if (tv) {
    try {
      if (localStorage.getItem('unison-theme') !== 'light') {
        document.documentElement.setAttribute('data-theme', 'dark');
      }
    } catch {
      document.documentElement.setAttribute('data-theme', 'dark');
    }
  }

  const listeners = new Map<string, Set<(ev: { payload: unknown }) => void>>();
  const callbacks = new Map<number, (ev: { payload: unknown }) => void>();
  let nextCbId = 1;

  window.__unisonEmit = (eventName: string, payload: unknown) => {
    if (eventName === 'unison:account-auth') {
      window.dispatchEvent(new CustomEvent('unison:account-auth', { detail: payload }));
      return;
    }
    if (eventName === 'unison-tv-key') {
      window.dispatchEvent(new CustomEvent('unison-tv-key', { detail: payload }));
      return;
    }
    if (eventName === 'unison-update-progress') {
      window.dispatchEvent(new CustomEvent('unison-update-progress', { detail: payload }));
    }
    const set = listeners.get(eventName);
    if (!set) return;
    for (const fn of set) {
      try {
        fn({ payload });
      } catch {
        // ignore
      }
    }
  };

  const invoke: TauriInvoke = async <T = unknown>(cmd: string, args: Record<string, unknown> = {}): Promise<T> => {
    switch (cmd) {
      case 'plugin:event|listen': {
        const evName = String(args.event || '');
        const handlerId = Number(args.handler || 0);
        const cb = callbacks.get(handlerId);
        if (evName && cb) {
          if (!listeners.has(evName)) listeners.set(evName, new Set());
          listeners.get(evName)!.add(cb);
        }
        return handlerId as unknown as T;
      }
      case 'plugin:event|unlisten': {
        const evName = String(args.event || '');
        const handlerId = Number(args.eventId || 0);
        const cb = callbacks.get(handlerId);
        if (cb) listeners.get(evName)?.delete(cb);
        return undefined as unknown as T;
      }
      case 'audio_load':
        return JSON.parse(native.audioLoad(String(args.url || ''), Boolean(args.autoplay), Number(args.startMs ?? args.start_ms ?? 0))) as T;
      case 'audio_play':
        return JSON.parse(native.audioPlay()) as T;
      case 'audio_pause':
        return JSON.parse(native.audioPause()) as T;
      case 'audio_stop':
        return JSON.parse(native.audioStop()) as T;
      case 'audio_seek':
        return JSON.parse(native.audioSeek(Number(args.ms ?? 0))) as T;
      case 'audio_set_volume':
        return native.audioSetVolume(Number(args.volume ?? 0.85)) as unknown as T;
      case 'audio_set_fade':
        return native.audioSetFade(Number(args.value ?? 1)) as unknown as T;
      case 'audio_set_normalize':
        return native.audioSetNormalize(Boolean(args.enabled)) as unknown as T;
      case 'audio_set_analyser_active':
        return native.audioSetAnalyserActive(Boolean(args.active)) as unknown as T;
      case 'audio_get_state':
        return JSON.parse(native.audioGetState()) as T;
      case 'audio_set_eq':
        if (typeof args.balance === 'number' && typeof native.audioSetBalance === 'function') {
          native.audioSetBalance(args.balance);
        }
        return native.audioSetEq(
          Boolean(args.enabled),
          JSON.stringify(Array.isArray(args.gains) ? args.gains : []),
          Number(args.preampDb ?? args.preamp_db ?? 0),
        ) as unknown as T;
      case 'audio_set_balance':
        return (native.audioSetBalance?.(Number(args.balance ?? 0)) ?? false) as unknown as T;
      case 'audio_get_spectrum':
        return JSON.parse(native.audioGetSpectrum()) as T;
      default:
        return undefined as unknown as T;
    }
  };

  window.__TAURI_INTERNALS__ = {
    invoke,
    transformCallback: (cb) => {
      const id = nextCbId++;
      callbacks.set(id, cb);
      return id;
    },
    unregisterCallback: (id) => {
      callbacks.delete(id);
    },
  };

  window.pywebview = {
    api: {
      toggle_mini: async () => false,
      minimize_window: async () => false,
      toggle_maximize: async () => false,
      is_maximized: async () => true,
      close_window: async () => native.quitApp(),
      show_main_window: async () => true,
      quit_app: async () => native.quitApp(),
      set_window_prefs: async () => true,
      set_global_hotkeys: async () => [],
      update_media_metadata: async (p) => {
        native.updateMediaMetadata(p.title, p.artist, p.album, p.artworkUrl ?? null);
        return true;
      },
      app_ready: async () => true,
      set_native_theme: async (theme) => native.setNativeTheme(theme),
      set_app_icon: async () => true,
      set_language: async (lang) => native.setLanguage(lang),
      start_drag: async () => false,
      start_resize: async () => false,
      open_external: async (url) => native.openExternal(url),
      is_mini: async () => false,
      open_auth_window: async (provider, url) => ({ ok: native.openAuthWindow(provider, url ?? null) }),
      close_auth_window: async () => native.closeAuthWindow(),
      get_app_version: async () => native.getAppVersion(),
      download_and_install_update: async (url, version, sha256) => ({
        ok: native.downloadAndInstallUpdate(url, version, sha256 ?? null),
      }),
      ping_bench: async () => 0,
    },
  };

  queueMicrotask(() => {
    window.dispatchEvent(new Event('pywebviewready'));
  });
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
  if (isAndroidRuntime() || !isTauriRuntime()) return;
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
