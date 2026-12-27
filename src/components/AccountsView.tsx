import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Heart,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { PlaylistSummary, ProviderId, ProviderInfo } from '../types';
import { api, openExternalUrl } from '../lib/api';
import { ProviderBadge } from './ProviderBadge';

interface AccountsViewProps {
  providers: ProviderInfo[];
  onRefreshProviders: () => Promise<void>;
  onOpenAccountPlaylist: (provider: ProviderId, pl: PlaylistSummary) => void;
  onSyncAccountPlaylist: (provider: ProviderId, pl: PlaylistSummary) => Promise<void>;
  notify: (msg: string, tone?: 'ok' | 'error') => void;
}

export function AccountsView({
  providers,
  onRefreshProviders,
  onOpenAccountPlaylist,
  onSyncAccountPlaylist,
  notify,
}: AccountsViewProps) {
  const [expanded, setExpanded] = useState<ProviderId | null>('yandex');
  const [playlistsByProv, setPlaylistsByProv] = useState<Partial<Record<ProviderId, PlaylistSummary[]>>>({});
  const [loadingPl, setLoadingPl] = useState<Partial<Record<ProviderId, boolean>>>({});
  const [syncingKey, setSyncingKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<ProviderId | null>(null);

  // Yandex
  const [yaOauthUrl, setYaOauthUrl] = useState('');
  const [yaSteps, setYaSteps] = useState<string[]>([]);
  const [yaToken, setYaToken] = useState('');

  // Spotify
  const [spMode, setSpMode] = useState<'pkce' | 'token'>('pkce');
  const [spClientId, setSpClientId] = useState('');
  const [spRedirectHint, setSpRedirectHint] = useState('http://127.0.0.1:41731/api/accounts/spotify/callback');
  const [spToken, setSpToken] = useState('');

  // VK
  const [vkOauthUrl, setVkOauthUrl] = useState('');
  const [vkSteps, setVkSteps] = useState<string[]>([]);
  const [vkToken, setVkToken] = useState('');
  const [vkUa, setVkUa] = useState('');

  // SoundCloud
  const [scProfile, setScProfile] = useState('');
  const [scToken, setScToken] = useState('');

  // YouTube
  const [ytName, setYtName] = useState('');
  const [ytUrls, setYtUrls] = useState('');
  const [ytCookies, setYtCookies] = useState('');

  useEffect(() => {
    void api.getYandexOAuthInfo().then((d) => {
      setYaOauthUrl(d.oauth_url);
      setYaSteps(d.instructions);
    }).catch(() => undefined);
    void api.getVkOAuthInfo().then((d) => {
      setVkOauthUrl(d.oauth_url);
      setVkSteps(d.instructions);
    }).catch(() => undefined);
  }, []);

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
      notify(`Аккаунт ${pid} отключён`);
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

  const connectedCount = providers.filter((p) => p.account?.connected).length;

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-zinc-100">Аккаунты и сервисы</h2>
          <p className="mt-1 text-sm text-zinc-400">
            Подключайте любые аккаунты — ваши любимые треки и плейлисты подтянутся в единую библиотеку. Все токены и cookies шифруются локально через Windows DPAPI.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1 text-xs text-zinc-300">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            Подключено: {connectedCount} / {providers.length}
          </span>
          <button
            onClick={() => void onRefreshProviders()}
            className="rounded-lg border border-border bg-surface p-2 text-zinc-300 transition hover:bg-hover"
            title="Обновить статусы"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="space-y-3">
        {providers.map((p) => {
          const connected = Boolean(p.account?.connected);
          const isOpen = expanded === p.id;
          const pls = playlistsByProv[p.id] ?? [];
          const isLoadingPl = Boolean(loadingPl[p.id]);

          return (
            <div
              key={p.id}
              className={`rounded-2xl border bg-surface transition ${
                connected ? 'border-emerald-500/25' : 'border-border'
              }`}
            >
              {/* Header */}
              <div
                onClick={() => setExpanded(isOpen ? null : p.id)}
                className="flex cursor-pointer items-center justify-between gap-4 px-5 py-4"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <ProviderBadge provider={p.id} />
                    <span className="text-sm font-semibold text-zinc-100">{p.name}</span>
                    {connected ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-400">
                        <CheckCircle2 className="h-3 w-3" />
                        {p.account?.display_name || p.account?.username || 'Подключено'}
                      </span>
                    ) : (
                      <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-400">
                        {p.id === 'youtube' || p.id === 'soundcloud' ? 'Поиск без входа' : 'Не подключено'}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 truncate text-xs text-zinc-400">
                    {connected && p.account?.subscription_label ? p.account.subscription_label : p.description}
                  </p>
                  {p.account?.error && !connected && (
                    <p className="mt-1 text-xs text-amber-400">{p.account.error}</p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {connected && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDisconnect(p.id);
                      }}
                      disabled={busy === p.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-elevated px-2.5 py-1.5 text-xs text-zinc-300 transition hover:border-red-500/40 hover:text-red-400"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      Отключить
                    </button>
                  )}
                  {isOpen ? (
                    <ChevronUp className="h-4 w-4 text-zinc-400" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-zinc-400" />
                  )}
                </div>
              </div>

              {/* Body */}
              {isOpen && (
                <div className="border-t border-border/70 px-5 py-4 space-y-4">
                  {connected ? (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium uppercase tracking-wider text-zinc-500">
                          Плейлисты и медиатека аккаунта
                        </span>
                        <button
                          onClick={() => void loadPlaylists(p.id)}
                          disabled={isLoadingPl}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-elevated px-3 py-1.5 text-xs text-zinc-200 hover:bg-hover disabled:opacity-50"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${isLoadingPl ? 'animate-spin' : ''}`} />
                          Обновить
                        </button>
                      </div>
                      {isLoadingPl && pls.length === 0 ? (
                        <div className="flex items-center gap-2 py-4 text-xs text-zinc-400">
                          <Loader2 className="h-4 w-4 animate-spin text-accent" />
                          Загружаем плейлисты…
                        </div>
                      ) : pls.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-border py-6 text-center text-xs text-zinc-500">
                          Плейлистов не найдено (или требуется токен с расширенными правами).
                        </div>
                      ) : (
                        <div className="grid gap-2 sm:grid-cols-2">
                          {pls.map((pl) => (
                            <div
                              key={pl.id}
                              className="flex items-center justify-between gap-3 rounded-xl border border-border bg-canvas/80 p-2.5"
                            >
                              <button
                                onClick={() => onOpenAccountPlaylist(p.id, pl)}
                                className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                              >
                                <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-elevated">
                                  {pl.is_virtual ? (
                                    <Heart className="h-4 w-4 fill-accent text-accent" />
                                  ) : pl.cover_url ? (
                                    <img src={pl.cover_url} alt="" className="h-full w-full object-cover" />
                                  ) : (
                                    <span className="text-[10px] font-semibold uppercase text-zinc-500">
                                      {p.id.slice(0, 2)}
                                    </span>
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <div className="truncate text-xs font-medium text-zinc-100">{pl.name}</div>
                                  <div className="text-[11px] text-zinc-500">
                                    {pl.track_count > 0 ? `${pl.track_count} треков` : 'Открыть / загрузить'}
                                  </div>
                                </div>
                              </button>
                              <button
                                onClick={() => void handleSync(p.id, pl)}
                                disabled={syncingKey === `${p.id}:${pl.id}`}
                                className="shrink-0 rounded-md border border-border bg-elevated px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 hover:border-accent/50 hover:text-accent disabled:opacity-50"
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
                      <StepsList steps={yaSteps} />
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          onClick={() => yaOauthUrl && openExternalUrl(yaOauthUrl)}
                          className="inline-flex items-center gap-2 rounded-lg bg-[#ffcc00] px-3.5 py-2 text-xs font-semibold text-black hover:brightness-105"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Открыть вход в Яндекс
                        </button>
                      </div>
                      <TokenRow
                        value={yaToken}
                        onChange={setYaToken}
                        placeholder="Вставьте ссылку редиректа (music.yandex.ru/#access_token=...) или токен"
                        busy={busy === 'yandex'}
                        onSubmit={async () => {
                          setBusy('yandex');
                          try {
                            const prof = await api.connectYandex(yaToken.trim());
                            setYaToken('');
                            notify(`Яндекс подключён: ${prof.display_name}`);
                            await onRefreshProviders();
                          } catch (e) {
                            notify(e instanceof Error ? e.message : 'Ошибка подключения', 'error');
                          } finally {
                            setBusy(null);
                          }
                        }}
                      />
                    </div>
                  ) : p.id === 'spotify' ? (
                    <div className="space-y-3">
                      <div className="flex gap-1.5">
                        <button
                          onClick={() => setSpMode('pkce')}
                          className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                            spMode === 'pkce' ? 'bg-accent-soft text-accent' : 'bg-elevated text-zinc-400'
                          }`}
                        >
                          OAuth PKCE (рекомендуется)
                        </button>
                        <button
                          onClick={() => setSpMode('token')}
                          className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                            spMode === 'token' ? 'bg-accent-soft text-accent' : 'bg-elevated text-zinc-400'
                          }`}
                        >
                          Вставить токен вручную
                        </button>
                      </div>

                      {spMode === 'pkce' ? (
                        <div className="space-y-3">
                          <div className="rounded-xl border border-border bg-canvas p-3 text-xs leading-relaxed text-zinc-300">
                            <div>1. Создайте бесплатное приложение в <b>developer.spotify.com/dashboard</b>.</div>
                            <div className="mt-1">
                              2. Добавьте Redirect URI: <code className="rounded bg-elevated px-1.5 py-0.5 text-[11px] text-emerald-400">{spRedirectHint}</code>
                            </div>
                            <div className="mt-1">3. Вставьте ваш <b>Client ID</b> ниже (Client Secret не нужен — используется PKCE).</div>
                          </div>
                          <div className="flex flex-col gap-2 sm:flex-row">
                            <input
                              value={spClientId}
                              onChange={(e) => setSpClientId(e.target.value)}
                              placeholder="Spotify Client ID"
                              className="flex-1 rounded-lg border border-border bg-canvas px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-accent focus:outline-none"
                            />
                            <button
                              onClick={async () => {
                                setBusy('spotify');
                                try {
                                  const res = await api.startSpotifyOAuth(spClientId.trim());
                                  setSpRedirectHint(res.redirect_uri);
                                  openExternalUrl(res.auth_url);
                                  notify('Завершите вход в браузере и нажмите «Обновить»');
                                } catch (e) {
                                  notify(e instanceof Error ? e.message : 'Ошибка OAuth Spotify', 'error');
                                } finally {
                                  setBusy(null);
                                }
                              }}
                              disabled={busy === 'spotify' || !spClientId.trim()}
                              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#1db954] px-4 py-2 text-xs font-semibold text-black hover:brightness-110 disabled:opacity-50"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              Войти через Spotify
                            </button>
                          </div>
                        </div>
                      ) : (
                        <TokenRow
                          value={spToken}
                          onChange={setSpToken}
                          placeholder="Вставьте Spotify access_token (с правами user-library-read playlist-read-private)"
                          busy={busy === 'spotify'}
                          onSubmit={async () => {
                            setBusy('spotify');
                            try {
                              const prof = await api.connectSpotifyManual(spToken.trim(), spClientId.trim());
                              setSpToken('');
                              notify(`Spotify подключён: ${prof.display_name}`);
                              await onRefreshProviders();
                            } catch (e) {
                              notify(e instanceof Error ? e.message : 'Ошибка подключения Spotify', 'error');
                            } finally {
                              setBusy(null);
                            }
                          }}
                        />
                      )}
                    </div>
                  ) : p.id === 'vk' ? (
                    <div className="space-y-3">
                      <StepsList steps={vkSteps} />
                      <button
                        onClick={() => vkOauthUrl && openExternalUrl(vkOauthUrl)}
                        className="inline-flex items-center gap-2 rounded-lg bg-[#3b82f6] px-3.5 py-2 text-xs font-semibold text-white hover:brightness-110"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Открыть вход в VK
                      </button>
                      <input
                        value={vkUa}
                        onChange={(e) => setVkUa(e.target.value)}
                        placeholder="User-Agent (необязательно — оставьте пустым для значения по умолчанию)"
                        className="w-full rounded-lg border border-border bg-canvas px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-accent focus:outline-none"
                      />
                      <TokenRow
                        value={vkToken}
                        onChange={setVkToken}
                        placeholder="Вставьте ссылку редиректа (oauth.vk.com/blank.html#access_token=...) или токен VK"
                        busy={busy === 'vk'}
                        onSubmit={async () => {
                          setBusy('vk');
                          try {
                            const prof = await api.connectVk(vkToken.trim(), vkUa.trim());
                            setVkToken('');
                            notify(`VK подключён: ${prof.display_name}`);
                            await onRefreshProviders();
                          } catch (e) {
                            notify(e instanceof Error ? e.message : 'Ошибка подключения VK', 'error');
                          } finally {
                            setBusy(null);
                          }
                        }}
                      />
                    </div>
                  ) : p.id === 'soundcloud' ? (
                    <div className="space-y-3">
                      <p className="text-xs text-zinc-400">
                        Укажите ник или ссылку на свой профиль SoundCloud, чтобы подтянуть «Лайки» и загруженные треки. OAuth-токен нужен только для приватных треков.
                      </p>
                      <input
                        value={scProfile}
                        onChange={(e) => setScProfile(e.target.value)}
                        placeholder="https://soundcloud.com/username или просто username"
                        className="w-full rounded-lg border border-border bg-canvas px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-accent focus:outline-none"
                      />
                      <input
                        type="password"
                        value={scToken}
                        onChange={(e) => setScToken(e.target.value)}
                        placeholder="oauth_token (необязательно)"
                        className="w-full rounded-lg border border-border bg-canvas px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-accent focus:outline-none"
                      />
                      <button
                        onClick={async () => {
                          setBusy('soundcloud');
                          try {
                            const prof = await api.connectSoundCloud(scProfile.trim(), scToken.trim());
                            setScToken('');
                            notify(`SoundCloud подключён: ${prof.display_name}`);
                            await onRefreshProviders();
                          } catch (e) {
                            notify(e instanceof Error ? e.message : 'Ошибка SoundCloud', 'error');
                          } finally {
                            setBusy(null);
                          }
                        }}
                        disabled={busy === 'soundcloud' || (!scProfile.trim() && !scToken.trim())}
                        className="inline-flex items-center gap-2 rounded-lg bg-[#ff7a1a] px-4 py-2 text-xs font-semibold text-black hover:brightness-110 disabled:opacity-50"
                      >
                        {busy === 'soundcloud' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Подключить SoundCloud
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <p className="text-xs text-zinc-400">
                        Добавьте ссылки на свои плейлисты YouTube / YT Music (по одной в строке). Для приватных плейлистов можно вставить содержимое файла cookies.txt (формат Netscape) — оно зашифруется через Windows DPAPI.
                      </p>
                      <input
                        value={ytName}
                        onChange={(e) => setYtName(e.target.value)}
                        placeholder="Имя профиля (например: Мой YT Music)"
                        className="w-full rounded-lg border border-border bg-canvas px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-accent focus:outline-none"
                      />
                      <textarea
                        rows={3}
                        value={ytUrls}
                        onChange={(e) => setYtUrls(e.target.value)}
                        placeholder="https://music.youtube.com/playlist?list=...&#10;https://www.youtube.com/playlist?list=..."
                        className="w-full rounded-lg border border-border bg-canvas px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-accent focus:outline-none"
                      />
                      <textarea
                        rows={3}
                        value={ytCookies}
                        onChange={(e) => setYtCookies(e.target.value)}
                        placeholder="Netscape cookies.txt (необязательно — для приватных плейлистов)"
                        className="w-full rounded-lg border border-border bg-canvas px-3 py-2 font-mono text-[11px] text-zinc-100 placeholder:text-zinc-500 focus:border-accent focus:outline-none"
                      />
                      <button
                        onClick={async () => {
                          setBusy('youtube');
                          try {
                            const urls = ytUrls.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
                            const prof = await api.connectYouTube(urls, ytCookies.trim(), ytName.trim());
                            setYtCookies('');
                            notify(`YouTube подключён: ${prof.display_name}`);
                            await onRefreshProviders();
                          } catch (e) {
                            notify(e instanceof Error ? e.message : 'Ошибка YouTube', 'error');
                          } finally {
                            setBusy(null);
                          }
                        }}
                        disabled={busy === 'youtube' || (!ytUrls.trim() && !ytCookies.trim())}
                        className="inline-flex items-center gap-2 rounded-lg bg-[#ff4d4f] px-4 py-2 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
                      >
                        {busy === 'youtube' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Сохранить YouTube
                      </button>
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

function StepsList({ steps }: { steps: string[] }) {
  if (!steps.length) return null;
  return (
    <ol className="space-y-1.5 rounded-xl border border-border bg-canvas p-3 text-xs text-zinc-300">
      {steps.map((s, i) => (
        <li key={i} className="flex gap-2">
          <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-elevated text-[10px] font-semibold text-accent">
            {i + 1}
          </span>
          <span className="leading-relaxed">{s}</span>
        </li>
      ))}
    </ol>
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
        className="flex-1 rounded-lg border border-border bg-canvas px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-accent focus:outline-none"
      />
      <button
        onClick={() => void onSubmit()}
        disabled={busy || !value.trim()}
        className="inline-flex items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-black hover:brightness-110 disabled:opacity-50"
      >
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        Подключить
      </button>
    </div>
  );
}
