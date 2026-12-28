import { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Heart,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { AccountProfile, PlaylistSummary, ProviderId, ProviderInfo } from '../types';
import { api, openExternalUrl } from '../lib/api';
import { PROVIDER_LABELS, ProviderBadge } from './ProviderBadge';

interface AccountsViewProps {
  providers: ProviderInfo[];
  onRefreshProviders: () => Promise<void>;
  onOpenAccountPlaylist: (provider: ProviderId, pl: PlaylistSummary) => void;
  onSyncAccountPlaylist: (provider: ProviderId, pl: PlaylistSummary) => Promise<void>;
  notify: (msg: string, tone?: 'ok' | 'error') => void;
  embedded?: boolean;
}

const SP_CLIENT_ID_KEY = 'unison_spotify_client_id';

interface AuthEventDetail {
  provider: ProviderId;
  status: 'connected' | 'cancelled' | 'error';
  profile?: AccountProfile;
  error?: string;
}

export function AccountsView({
  providers,
  onRefreshProviders,
  onOpenAccountPlaylist,
  onSyncAccountPlaylist,
  notify,
  embedded = false,
}: AccountsViewProps) {
  const hasNativeAuth =
    typeof window !== 'undefined' && Boolean(window.pywebview?.api?.open_auth_window);

  const [expanded, setExpanded] = useState<ProviderId | null>(null);
  const [manualOpen, setManualOpen] = useState<Partial<Record<ProviderId, boolean>>>({});
  const [playlistsByProv, setPlaylistsByProv] = useState<Partial<Record<ProviderId, PlaylistSummary[]>>>({});
  const [loadingPl, setLoadingPl] = useState<Partial<Record<ProviderId, boolean>>>({});
  const [syncingKey, setSyncingKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<ProviderId | null>(null);
  const [waitingAuth, setWaitingAuth] = useState<ProviderId | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);

  const [yaOauthUrl, setYaOauthUrl] = useState('');
  const [yaToken, setYaToken] = useState('');

  const [spClientId, setSpClientId] = useState(() => {
    try {
      return localStorage.getItem(SP_CLIENT_ID_KEY) || '';
    } catch {
      return '';
    }
  });
  const [spRedirectHint, setSpRedirectHint] = useState(
    'http://127.0.0.1:41731/api/accounts/spotify/callback',
  );
  const [spToken, setSpToken] = useState('');
  const spPollRef = useRef<number | null>(null);

  const [vkOauthUrl, setVkOauthUrl] = useState('');
  const [vkToken, setVkToken] = useState('');
  const [vkUa, setVkUa] = useState('');

  const [scProfile, setScProfile] = useState('');
  const [scToken, setScToken] = useState('');

  const [ytName, setYtName] = useState('');
  const [ytUrls, setYtUrls] = useState('');
  const [ytCookies, setYtCookies] = useState('');

  useEffect(() => {
    void api
      .getYandexOAuthInfo()
      .then((d) => setYaOauthUrl(d.oauth_url))
      .catch(() => undefined);
    void api
      .getVkOAuthInfo()
      .then((d) => setVkOauthUrl(d.oauth_url))
      .catch(() => undefined);
    return () => {
      if (spPollRef.current !== null) {
        window.clearInterval(spPollRef.current);
        spPollRef.current = null;
      }
    };
  }, []);

  // Listen for automatic native WebView2 OAuth capture events
  useEffect(() => {
    const onAuthEvent = (e: Event) => {
      const detail = (e as CustomEvent<AuthEventDetail>).detail;
      if (!detail?.provider) return;
      const pid = detail.provider;
      setWaitingAuth((cur) => (cur === pid ? null : cur));
      if (pid === 'spotify' && spPollRef.current !== null) {
        window.clearInterval(spPollRef.current);
        spPollRef.current = null;
      }
      if (detail.status === 'connected') {
        const who = detail.profile?.display_name || detail.profile?.username || PROVIDER_LABELS[pid];
        notify(`${PROVIDER_LABELS[pid]} подключён: ${who}`);
        setManualOpen((prev) => ({ ...prev, [pid]: false }));
        void onRefreshProviders();
      } else if (detail.status === 'error') {
        notify(detail.error || `Не удалось войти в ${PROVIDER_LABELS[pid]}`, 'error');
      }
    };
    window.addEventListener('unison:account-auth', onAuthEvent);
    return () => window.removeEventListener('unison:account-auth', onAuthEvent);
  }, [notify, onRefreshProviders]);

  const loadPlaylists = async (pid: ProviderId) => {
    setLoadingPl((prev) => ({ ...prev, [pid]: true }));
    try {
      const list = await api.getAccountPlaylists(pid);
      setPlaylistsByProv((prev) => ({ ...prev, [pid]: list }));
    } catch (e) {
      notify(e instanceof Error ? e.message : `Не удалось загрузить плейлисты (${pid})`, 'error');
    } finally {
      setLoadingPl((prev) => ({ ...prev, [pid]: false }));
    }
  };

  useEffect(() => {
    for (const p of providers) {
      if (p.account?.connected && !playlistsByProv[p.id] && !loadingPl[p.id]) {
        void loadPlaylists(p.id);
      }
    }
  }, [providers]);

  const startSpotifyPoll = () => {
    if (spPollRef.current !== null) window.clearInterval(spPollRef.current);
    const startedAt = Date.now();
    spPollRef.current = window.setInterval(async () => {
      if (Date.now() - startedAt > 180_000) {
        if (spPollRef.current !== null) {
          window.clearInterval(spPollRef.current);
          spPollRef.current = null;
        }
        setWaitingAuth((cur) => (cur === 'spotify' ? null : cur));
        return;
      }
      try {
        const list = await api.getProviders();
        const sp = list.find((x) => x.id === 'spotify');
        if (sp?.account?.connected) {
          if (spPollRef.current !== null) {
            window.clearInterval(spPollRef.current);
            spPollRef.current = null;
          }
          setWaitingAuth((cur) => (cur === 'spotify' ? null : cur));
          notify(`Spotify подключён: ${sp.account.display_name || sp.account.username || 'готово'}`);
          await onRefreshProviders();
        }
      } catch {
        // ignore transient errors while polling
      }
    }, 1500);
  };

  const launchOneClickAuth = async (pid: ProviderId, urlOverride?: string) => {
    const authApi = window.pywebview?.api?.open_auth_window;
    if (pid === 'spotify') {
      const cid = spClientId.trim();
      if (!cid) {
        setExpanded('spotify');
        notify('Сначала укажите Spotify Client ID', 'error');
        return;
      }
      try {
        localStorage.setItem(SP_CLIENT_ID_KEY, cid);
      } catch {
        // ignore storage errors
      }
      setBusy('spotify');
      try {
        const res = await api.startSpotifyOAuth(cid);
        setSpRedirectHint(res.redirect_uri);
        setWaitingAuth('spotify');
        startSpotifyPoll();
        if (authApi) {
          const pop = await authApi('spotify', res.auth_url);
          if (!pop.ok) {
            openExternalUrl(res.auth_url);
          }
        } else {
          openExternalUrl(res.auth_url);
        }
      } catch (e) {
        setWaitingAuth(null);
        notify(e instanceof Error ? e.message : 'Ошибка OAuth Spotify', 'error');
      } finally {
        setBusy(null);
      }
      return;
    }

    const fallbackUrl =
      urlOverride || (pid === 'yandex' ? yaOauthUrl : pid === 'vk' ? vkOauthUrl : '');

    if (authApi) {
      setWaitingAuth(pid);
      try {
        const res = await authApi(pid, fallbackUrl);
        if (!res.ok) {
          setWaitingAuth(null);
          notify(res.error || 'Не удалось открыть окно входа', 'error');
        }
      } catch (e) {
        setWaitingAuth(null);
        const msg =
          e instanceof Error
            ? e.message
            : typeof e === 'string' && e.trim()
            ? e
            : 'Ошибка окна входа';
        notify(msg, 'error');
      }
      return;
    }

    // Browser dev fallback when not running inside WebView2 desktop shell
    setExpanded(pid);
    setManualOpen((prev) => ({ ...prev, [pid]: true }));
    if (fallbackUrl) openExternalUrl(fallbackUrl);
    notify('Завершите вход и вставьте ссылку/токен ниже');
  };

  const cancelWaitingAuth = () => {
    void window.pywebview?.api?.close_auth_window?.();
    if (spPollRef.current !== null) {
      window.clearInterval(spPollRef.current);
      spPollRef.current = null;
    }
    setWaitingAuth(null);
  };

  const handleDisconnect = async (pid: ProviderId) => {
    setBusy(pid);
    try {
      if (pid === 'yandex') await api.disconnectYandex();
      else if (pid === 'spotify') await api.disconnectSpotify();
      else if (pid === 'vk') await api.disconnectVk();
      else if (pid === 'soundcloud') await api.disconnectSoundCloud();
      else if (pid === 'youtube') await api.disconnectYouTube();
      setPlaylistsByProv((prev) => {
        const next = { ...prev };
        delete next[pid];
        return next;
      });
      await onRefreshProviders();
      notify(`${PROVIDER_LABELS[pid]} отключён`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Ошибка отключения', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleSync = async (pid: ProviderId, pl: PlaylistSummary) => {
    const key = `${pid}:${pl.id}`;
    setSyncingKey(key);
    try {
      await onSyncAccountPlaylist(pid, pl);
    } finally {
      setSyncingKey(null);
    }
  };

  const copyRedirectUri = async () => {
    try {
      await navigator.clipboard.writeText(spRedirectHint);
      setCopiedUri(true);
      window.setTimeout(() => setCopiedUri(false), 1800);
    } catch {
      notify('Не удалось скопировать URI', 'error');
    }
  };

  const connectedCount = providers.filter((p) => p.account?.connected).length;

  return (
    <div className={embedded ? "text-ink" : "frosted-window mx-auto max-w-4xl overflow-hidden rounded-2xl text-ink"}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink/[0.08] px-6 py-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Аккаунты и сервисы</h2>
          <p className="mt-1 text-xs text-ink/55">
            {hasNativeAuth
              ? 'Вход в один клик прямо внутри Unison — без копирования ссылок и токенов. Всё шифруется через Windows DPAPI.'
              : 'Все токены и cookies шифруются локально через Windows DPAPI.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-ink/12 bg-ink/[0.04] px-3 py-1 text-xs text-ink/75">
            <ShieldCheck className="h-3.5 w-3.5" />
            {connectedCount} / {providers.length}
          </span>
          <button
            onClick={() => void onRefreshProviders()}
            className="rounded-full border border-ink/12 bg-ink/[0.04] p-2 text-ink/70 transition hover:bg-ink/10 hover:text-ink"
            aria-label="Обновить статусы"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="divide-y divide-ink/[0.10]">
        {providers.map((p) => {
          const connected = Boolean(p.account?.connected);
          const isOpen = expanded === p.id;
          const isWaiting = waitingAuth === p.id;
          const showManual = Boolean(manualOpen[p.id]);
          const pls = playlistsByProv[p.id] ?? [];
          const isLoadingPl = Boolean(loadingPl[p.id]);
          const canQuickLogin =
            !connected &&
            (p.id === 'yandex' ||
              p.id === 'vk' ||
              p.id === 'soundcloud' ||
              p.id === 'youtube' ||
              (p.id === 'spotify' && Boolean(spClientId.trim())));

          return (
            <div key={p.id} className="overflow-hidden transition">
              <div
                onClick={() => setExpanded(isOpen ? null : p.id)}
                className="flex cursor-pointer items-center justify-between gap-4 px-6 py-4 hover:bg-ink/[0.025]"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <ProviderBadge provider={p.id} />
                    <span className="text-sm font-semibold">{p.name}</span>
                    {p.id === 'vk' && (
                      <span className="rounded-full border border-ink/25 bg-ink/[0.06] px-2 py-0.5 text-[0.625rem] font-medium text-ink/75">
                        Нестабильно
                      </span>
                    )}
                    {connected ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-ink px-2 py-0.5 text-[0.625rem] font-medium text-canvas">
                        <CheckCircle2 className="h-3 w-3" />
                        {p.account?.display_name || p.account?.username || 'Подключено'}
                      </span>
                    ) : (
                      <span className="rounded-full border border-ink/12 px-2 py-0.5 text-[0.625rem] text-ink/55">
                        {p.id === 'youtube' || p.id === 'soundcloud'
                          ? 'Поиск без входа'
                          : 'Не подключено'}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 truncate text-xs text-ink/55">
                    {connected && p.account?.subscription_label
                      ? p.account.subscription_label
                      : p.id === 'vk'
                      ? 'Ограничено VK API (коды 9 / 2222) — сторонние клиенты работают нестабильно'
                      : p.description}
                  </p>
                  {p.account?.error && !connected && (
                    <p className="mt-1 text-xs font-medium text-ink/75">{p.account.error}</p>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {connected ? (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDisconnect(p.id);
                      }}
                      disabled={busy === p.id}
                      className="inline-flex items-center gap-1.5 rounded-full border border-ink/15 bg-ink/[0.04] px-3 py-1.5 text-xs text-ink/70 transition hover:bg-ink hover:text-canvas"
                    >
                      <LogOut className="h-3 w-3" />
                      Отключить
                    </button>
                  ) : isWaiting ? (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 text-xs font-medium text-canvas"
                    >
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Ожидаем вход…</span>
                      <button
                        onClick={cancelWaitingAuth}
                        className="ml-0.5 rounded-full p-0.5 text-canvas/70 hover:bg-white/15 hover:text-canvas"
                        aria-label="Отменить"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ) : canQuickLogin ? (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void launchOneClickAuth(p.id);
                      }}
                      disabled={busy === p.id}
                      className="inline-flex items-center gap-1.5 rounded-full bg-ink px-4 py-1.5 text-xs font-semibold text-canvas transition hover:opacity-85 disabled:opacity-40"
                    >
                      Войти
                    </button>
                  ) : null}

                  {isOpen ? (
                    <ChevronUp className="h-4 w-4 text-ink/45" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-ink/45" />
                  )}
                </div>
              </div>

              {isOpen && (
                <div className="space-y-4 border-t border-ink/10 px-6 py-4">
                  {connected ? (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[0.6875rem] font-semibold uppercase tracking-widest text-ink/45">
                          Плейлисты и медиатека
                        </span>
                        <button
                          onClick={() => void loadPlaylists(p.id)}
                          disabled={isLoadingPl}
                          className="inline-flex items-center gap-1.5 rounded-full border border-ink/12 bg-ink/[0.04] px-3 py-1 text-xs text-ink/75 hover:bg-ink/10 disabled:opacity-50"
                        >
                          <RefreshCw className={`h-3 w-3 ${isLoadingPl ? 'animate-spin' : ''}`} />
                          Обновить
                        </button>
                      </div>
                      {isLoadingPl && pls.length === 0 ? (
                        <div className="flex items-center gap-2 py-4 text-xs text-ink/55">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Загружаем плейлисты…
                        </div>
                      ) : pls.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-ink/15 py-6 text-center text-xs text-ink/45">
                          Плейлистов не найдено.
                        </div>
                      ) : (
                        <div className="grid gap-2 sm:grid-cols-2">
                          {pls.map((pl) => (
                            <div
                              key={pl.id}
                              className="flex items-center justify-between gap-3 rounded-xl border border-ink/10 bg-ink/[0.04] p-2.5"
                            >
                              <button
                                onClick={() => onOpenAccountPlaylist(p.id, pl)}
                                className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                              >
                                <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-ink/[0.06]">
                                  {pl.is_virtual ? (
                                    <Heart className="h-4 w-4 fill-ink text-ink" />
                                  ) : pl.cover_url ? (
                                    <img
                                      src={pl.cover_url}
                                      alt=""
                                      className="h-full w-full object-cover grayscale-[20%]"
                                    />
                                  ) : (
                                    <span className="text-[0.625rem] font-bold uppercase text-ink/40">
                                      {p.id.slice(0, 2)}
                                    </span>
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <div className="truncate text-xs font-semibold">{pl.name}</div>
                                  <div className="text-[0.6875rem] text-ink/50">
                                    {pl.track_count > 0 ? `${pl.track_count} треков` : 'Открыть'}
                                  </div>
                                </div>
                              </button>
                              <button
                                onClick={() => void handleSync(p.id, pl)}
                                disabled={syncingKey === `${p.id}:${pl.id}`}
                                className="shrink-0 rounded-full border border-ink/15 bg-ink/[0.05] px-2.5 py-1 text-[0.6875rem] font-medium transition hover:bg-ink hover:text-canvas disabled:opacity-50"
                              >
                                {syncingKey === `${p.id}:${pl.id}` ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  'В библиотеку'
                                )}
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  ) : p.id === 'yandex' ? (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          onClick={() => void launchOneClickAuth('yandex')}
                          disabled={isWaiting}
                          className="inline-flex items-center gap-2 rounded-full bg-ink px-5 py-2 text-xs font-semibold text-canvas transition hover:opacity-90 disabled:opacity-50"
                        >
                          {isWaiting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                          {isWaiting ? 'Ожидаем вход…' : 'Войти в Яндекс'}
                        </button>
                        <span className="text-xs text-ink/55">
                          {hasNativeAuth
                            ? 'Откроется окно входа — токен подхватится сам.'
                            : 'Войдите в браузере и вставьте ссылку ниже.'}
                        </span>
                      </div>

                      <ManualToggle
                        open={showManual}
                        onToggle={() =>
                          setManualOpen((prev) => ({ ...prev, yandex: !prev.yandex }))
                        }
                        label="Вставить токен вручную"
                      />
                      {showManual && (
                        <div className="space-y-2.5 pt-1">
                          <button
                            onClick={() => yaOauthUrl && openExternalUrl(yaOauthUrl)}
                            className="inline-flex items-center gap-1.5 text-xs text-ink/60 underline underline-offset-2 hover:text-ink"
                          >
                            <ExternalLink className="h-3 w-3" />
                            Открыть ссылку входа в браузере
                          </button>
                          <TokenRow
                            value={yaToken}
                            onChange={setYaToken}
                            placeholder="Ссылка редиректа (#access_token=...) или токен"
                            busy={busy === 'yandex'}
                            onSubmit={async () => {
                              setBusy('yandex');
                              try {
                                const prof = await api.connectYandex(yaToken.trim());
                                setYaToken('');
                                notify(`Яндекс подключён: ${prof.display_name}`);
                                await onRefreshProviders();
                              } catch (e) {
                                notify(
                                  e instanceof Error ? e.message : 'Ошибка подключения',
                                  'error',
                                );
                              } finally {
                                setBusy(null);
                              }
                            }}
                          />
                        </div>
                      )}
                    </div>
                  ) : p.id === 'vk' ? (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          onClick={() => void launchOneClickAuth('vk')}
                          disabled={isWaiting}
                          className="inline-flex items-center gap-2 rounded-full bg-ink px-5 py-2 text-xs font-semibold text-canvas transition hover:opacity-90 disabled:opacity-50"
                        >
                          {isWaiting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                          {isWaiting ? 'Ожидаем вход…' : 'Войти в VK'}
                        </button>
                        <span className="text-xs text-ink/55">
                          {hasNativeAuth
                            ? 'Откроется окно входа — токен подхватится сам.'
                            : 'Войдите в браузере и вставьте ссылку ниже.'}
                        </span>
                      </div>

                      <ManualToggle
                        open={showManual}
                        onToggle={() => setManualOpen((prev) => ({ ...prev, vk: !prev.vk }))}
                        label="Вставить токен вручную"
                      />
                      {showManual && (
                        <div className="space-y-2.5 pt-1">
                          <button
                            onClick={() => vkOauthUrl && openExternalUrl(vkOauthUrl)}
                            className="inline-flex items-center gap-1.5 text-xs text-ink/60 underline underline-offset-2 hover:text-ink"
                          >
                            <ExternalLink className="h-3 w-3" />
                            Открыть ссылку входа в браузере
                          </button>
                          <input
                            value={vkUa}
                            onChange={(e) => setVkUa(e.target.value)}
                            placeholder="User-Agent (необязательно)"
                            className="w-full rounded-full border border-ink/15 bg-ink/[0.04] px-4 py-2 text-xs focus:border-ink focus:outline-none"
                          />
                          <TokenRow
                            value={vkToken}
                            onChange={setVkToken}
                            placeholder="Ссылка редиректа VK или токен"
                            busy={busy === 'vk'}
                            onSubmit={async () => {
                              if (waitingAuth === 'vk') cancelWaitingAuth();
                              setBusy('vk');
                              try {
                                const prof = await api.connectVk(vkToken.trim(), vkUa.trim());
                                setVkToken('');
                                notify(`VK подключён: ${prof.display_name}`);
                                await onRefreshProviders();
                              } catch (e) {
                                notify(e instanceof Error ? e.message : 'Ошибка VK', 'error');
                              } finally {
                                setBusy(null);
                              }
                            }}
                          />
                        </div>
                      )}
                    </div>
                  ) : p.id === 'spotify' ? (
                    <div className="space-y-3">
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <input
                          value={spClientId}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSpClientId(val);
                            try {
                              localStorage.setItem(SP_CLIENT_ID_KEY, val.trim());
                            } catch {
                              // ignore
                            }
                          }}
                          placeholder="Spotify Client ID (сохранится автоматически)"
                          className="flex-1 rounded-full border border-ink/15 bg-ink/[0.04] px-4 py-2 text-xs focus:border-ink focus:outline-none"
                        />
                        <button
                          onClick={() => void launchOneClickAuth('spotify')}
                          disabled={busy === 'spotify' || isWaiting || !spClientId.trim()}
                          className="inline-flex items-center justify-center gap-2 rounded-full bg-ink px-5 py-2 text-xs font-semibold text-canvas transition hover:opacity-90 disabled:opacity-40"
                        >
                          {(busy === 'spotify' || isWaiting) && (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          )}
                          {isWaiting ? 'Ожидаем вход…' : 'Войти в Spotify'}
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[0.6875rem] text-ink/55">
                        <button
                          onClick={() => openExternalUrl('https://developer.spotify.com/dashboard')}
                          className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-ink"
                        >
                          Dashboard
                          <ExternalLink className="h-3 w-3" />
                        </button>
                        <span>· Redirect URI:</span>
                        <button
                          onClick={() => void copyRedirectUri()}
                          className="inline-flex items-center gap-1.5 rounded-full border border-ink/12 bg-ink/[0.04] px-2.5 py-0.5 font-mono text-[0.625rem] text-ink/80 transition hover:bg-ink hover:text-canvas"
                          aria-label="Скопировать Redirect URI"
                        >
                          {spRedirectHint}
                          {copiedUri ? (
                            <Check className="h-3 w-3" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </button>
                      </div>

                      <ManualToggle
                        open={showManual}
                        onToggle={() =>
                          setManualOpen((prev) => ({ ...prev, spotify: !prev.spotify }))
                        }
                        label="Вставить токен вручную"
                      />
                      {showManual && (
                        <TokenRow
                          value={spToken}
                          onChange={setSpToken}
                          placeholder="Spotify access_token"
                          busy={busy === 'spotify'}
                          onSubmit={async () => {
                            setBusy('spotify');
                            try {
                              const prof = await api.connectSpotifyManual(
                                spToken.trim(),
                                spClientId.trim(),
                              );
                              setSpToken('');
                              notify(`Spotify подключён: ${prof.display_name}`);
                              await onRefreshProviders();
                            } catch (e) {
                              notify(e instanceof Error ? e.message : 'Ошибка Spotify', 'error');
                            } finally {
                              setBusy(null);
                            }
                          }}
                        />
                      )}
                    </div>
                  ) : p.id === 'soundcloud' ? (
                    <div className="space-y-3">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <button
                          onClick={() => void launchOneClickAuth('soundcloud')}
                          disabled={isWaiting}
                          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full bg-ink px-5 py-2 text-xs font-semibold text-canvas transition hover:opacity-90 disabled:opacity-50"
                        >
                          {isWaiting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                          {isWaiting ? 'Ожидаем вход…' : 'Войти в SoundCloud'}
                        </button>
                        <span className="text-center text-[0.6875rem] text-ink/40">или</span>
                        <input
                          value={scProfile}
                          onChange={(e) => setScProfile(e.target.value)}
                          onKeyDown={async (e) => {
                            if (e.key !== 'Enter' || !scProfile.trim()) return;
                            setBusy('soundcloud');
                            try {
                              const prof = await api.connectSoundCloud(scProfile.trim(), '');
                              notify(`SoundCloud подключён: ${prof.display_name}`);
                              await onRefreshProviders();
                            } catch (err) {
                              notify(
                                err instanceof Error ? err.message : 'Ошибка SoundCloud',
                                'error',
                              );
                            } finally {
                              setBusy(null);
                            }
                          }}
                          placeholder="ник или ссылка профиля (для публичных лайков)"
                          className="flex-1 rounded-full border border-ink/15 bg-ink/[0.04] px-4 py-2 text-xs focus:border-ink focus:outline-none"
                        />
                        {scProfile.trim() && (
                          <button
                            onClick={async () => {
                              setBusy('soundcloud');
                              try {
                                const prof = await api.connectSoundCloud(
                                  scProfile.trim(),
                                  scToken.trim(),
                                );
                                setScToken('');
                                notify(`SoundCloud подключён: ${prof.display_name}`);
                                await onRefreshProviders();
                              } catch (e) {
                                notify(
                                  e instanceof Error ? e.message : 'Ошибка SoundCloud',
                                  'error',
                                );
                              } finally {
                                setBusy(null);
                              }
                            }}
                            disabled={busy === 'soundcloud'}
                            className="inline-flex shrink-0 items-center justify-center rounded-full border border-ink/20 bg-ink/[0.04] px-4 py-2 text-xs font-medium text-ink transition hover:bg-ink hover:text-canvas"
                          >
                            ОК
                          </button>
                        )}
                      </div>

                      <ManualToggle
                        open={showManual}
                        onToggle={() =>
                          setManualOpen((prev) => ({ ...prev, soundcloud: !prev.soundcloud }))
                        }
                        label="Вставить oauth_token вручную"
                      />
                      {showManual && (
                        <TokenRow
                          value={scToken}
                          onChange={setScToken}
                          placeholder="SoundCloud oauth_token"
                          busy={busy === 'soundcloud'}
                          onSubmit={async () => {
                            setBusy('soundcloud');
                            try {
                              const prof = await api.connectSoundCloud(
                                scProfile.trim(),
                                scToken.trim(),
                              );
                              setScToken('');
                              notify(`SoundCloud подключён: ${prof.display_name}`);
                              await onRefreshProviders();
                            } catch (e) {
                              notify(
                                e instanceof Error ? e.message : 'Ошибка SoundCloud',
                                'error',
                              );
                            } finally {
                              setBusy(null);
                            }
                          }}
                        />
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          onClick={() => void launchOneClickAuth('youtube')}
                          disabled={isWaiting}
                          className="inline-flex items-center gap-2 rounded-full bg-ink px-5 py-2 text-xs font-semibold text-canvas transition hover:opacity-90 disabled:opacity-50"
                        >
                          {isWaiting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                          {isWaiting ? 'Ожидаем вход…' : 'Войти в YouTube'}
                        </button>
                        <span className="text-xs text-ink/55">
                          {hasNativeAuth
                            ? 'Откроется YouTube Music — cookies подхватятся сами и зашифруются локально.'
                            : 'Добавьте ссылки на плейлисты или cookies.txt вручную.'}
                        </span>
                      </div>

                      <ManualToggle
                        open={showManual}
                        onToggle={() =>
                          setManualOpen((prev) => ({ ...prev, youtube: !prev.youtube }))
                        }
                        label="Плейлисты или cookies.txt вручную"
                      />
                      {showManual && (
                        <div className="space-y-2.5 pt-1">
                          <input
                            value={ytName}
                            onChange={(e) => setYtName(e.target.value)}
                            placeholder="Имя профиля (необязательно)"
                            className="w-full rounded-full border border-ink/15 bg-ink/[0.04] px-4 py-2 text-xs focus:border-ink focus:outline-none"
                          />
                          <textarea
                            rows={2}
                            value={ytUrls}
                            onChange={(e) => setYtUrls(e.target.value)}
                            placeholder="https://music.youtube.com/playlist?list=..."
                            className="w-full rounded-xl border border-ink/15 bg-ink/[0.04] px-3.5 py-2 text-xs focus:border-ink focus:outline-none"
                          />
                          <textarea
                            rows={3}
                            value={ytCookies}
                            onChange={(e) => setYtCookies(e.target.value)}
                            placeholder="Netscape cookies.txt (необязательно)"
                            className="w-full rounded-xl border border-ink/15 bg-ink/[0.04] px-3.5 py-2 font-mono text-[0.6875rem] focus:border-ink focus:outline-none"
                          />
                          <button
                            onClick={async () => {
                              setBusy('youtube');
                              try {
                                const urls = ytUrls
                                  .split(/\r?\n/)
                                  .map((s) => s.trim())
                                  .filter(Boolean);
                                const prof = await api.connectYouTube(
                                  urls,
                                  ytCookies.trim(),
                                  ytName.trim(),
                                );
                                setYtCookies('');
                                notify(`YouTube подключён: ${prof.display_name}`);
                                await onRefreshProviders();
                              } catch (e) {
                                notify(
                                  e instanceof Error ? e.message : 'Ошибка YouTube',
                                  'error',
                                );
                              } finally {
                                setBusy(null);
                              }
                            }}
                            disabled={busy === 'youtube' || (!ytUrls.trim() && !ytCookies.trim())}
                            className="inline-flex items-center gap-2 rounded-full bg-ink px-5 py-2 text-xs font-semibold text-canvas hover:opacity-90 disabled:opacity-40"
                          >
                            {busy === 'youtube' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                            Сохранить YouTube
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ManualToggle({
  open,
  onToggle,
  label,
}: {
  open: boolean;
  onToggle: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="inline-flex items-center gap-1 text-[0.6875rem] text-ink/45 transition hover:text-ink/80"
    >
      {open ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
      {label}
    </button>
  );
}

function TokenRow({
  value,
  onChange,
  placeholder,
  busy,
  onSubmit,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  busy: boolean;
  onSubmit: () => Promise<void>;
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      <input
        type="password"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && value.trim() && void onSubmit()}
        placeholder={placeholder}
        className="flex-1 rounded-full border border-ink/15 bg-ink/[0.04] px-4 py-2 text-xs focus:border-ink focus:outline-none"
      />
      <button
        onClick={() => void onSubmit()}
        disabled={busy || !value.trim()}
        className="inline-flex items-center justify-center gap-2 rounded-full bg-ink px-5 py-2 text-xs font-semibold text-canvas hover:opacity-90 disabled:opacity-40"
      >
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        Подключить
      </button>
    </div>
  );
}
