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

  const [yaOauthUrl, setYaOauthUrl] = useState('');
  const [yaSteps, setYaSteps] = useState<string[]>([]);
  const [yaToken, setYaToken] = useState('');

  const [spMode, setSpMode] = useState<'pkce' | 'token'>('pkce');
  const [spClientId, setSpClientId] = useState('');
  const [spRedirectHint, setSpRedirectHint] = useState('http://127.0.0.1:41731/api/accounts/spotify/callback');
  const [spToken, setSpToken] = useState('');

  const [vkOauthUrl, setVkOauthUrl] = useState('');
  const [vkSteps, setVkSteps] = useState<string[]>([]);
  const [vkToken, setVkToken] = useState('');
  const [vkUa, setVkUa] = useState('');

  const [scProfile, setScProfile] = useState('');
  const [scToken, setScToken] = useState('');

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
    <div className="frosted-window mx-auto max-w-4xl overflow-hidden rounded-2xl text-ink">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink/[0.10] px-6 py-5">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Аккаунты и сервисы</h2>
          <p className="mt-1 text-xs text-ink/55">
            Все токены и cookies шифруются локально через Windows DPAPI.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-ink/12 bg-white/60 px-3 py-1 text-xs text-ink/75">
            <ShieldCheck className="h-3.5 w-3.5" />
            {connectedCount} / {providers.length}
          </span>
          <button
            onClick={() => void onRefreshProviders()}
            className="rounded-full border border-ink/12 bg-white/60 p-2 text-ink/70 transition hover:bg-ink/10 hover:text-ink"
            title="Обновить статусы"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="divide-y divide-ink/[0.10]">
        {providers.map((p) => {
          const connected = Boolean(p.account?.connected);
          const isOpen = expanded === p.id;
          const pls = playlistsByProv[p.id] ?? [];
          const isLoadingPl = Boolean(loadingPl[p.id]);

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
                    {connected ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-ink px-2 py-0.5 text-[10px] font-medium text-[#f7f6f3]">
                        <CheckCircle2 className="h-3 w-3" />
                        {p.account?.display_name || p.account?.username || 'Подключено'}
                      </span>
                    ) : (
                      <span className="rounded-full border border-ink/12 px-2 py-0.5 text-[10px] text-ink/55">
                        {p.id === 'youtube' || p.id === 'soundcloud' ? 'Поиск без входа' : 'Не подключено'}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 truncate text-xs text-ink/55">
                    {connected && p.account?.subscription_label ? p.account.subscription_label : p.description}
                  </p>
                  {p.account?.error && !connected && (
                    <p className="mt-1 text-xs font-medium text-ink/75">{p.account.error}</p>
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
                      className="inline-flex items-center gap-1.5 rounded-full border border-ink/15 bg-white/60 px-3 py-1.5 text-xs text-ink/70 transition hover:bg-ink hover:text-[#f7f6f3]"
                    >
                      <LogOut className="h-3 w-3" />
                      Отключить
                    </button>
                  )}
                  {isOpen ? (
                    <ChevronUp className="h-4 w-4 text-ink/45" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-ink/45" />
                  )}
                </div>
              </div>

              {isOpen && (
                <div className="space-y-4 border-t border-ink/10 px-5 py-4">
                  {connected ? (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-widest text-ink/45">
                          Плейлисты и медиатека
                        </span>
                        <button
                          onClick={() => void loadPlaylists(p.id)}
                          disabled={isLoadingPl}
                          className="inline-flex items-center gap-1.5 rounded-full border border-ink/12 bg-white/60 px-3 py-1 text-xs text-ink/75 hover:bg-ink/10 disabled:opacity-50"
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
                              className="flex items-center justify-between gap-3 rounded-xl border border-ink/10 bg-white/60 p-2.5"
                            >
                              <button
                                onClick={() => onOpenAccountPlaylist(p.id, pl)}
                                className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                              >
                                <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-ink/[0.06]">
                                  {pl.is_virtual ? (
                                    <Heart className="h-4 w-4 fill-ink text-ink" />
                                  ) : pl.cover_url ? (
                                    <img src={pl.cover_url} alt="" className="h-full w-full object-cover grayscale-[20%]" />
                                  ) : (
                                    <span className="text-[10px] font-bold uppercase text-ink/40">
                                      {p.id.slice(0, 2)}
                                    </span>
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <div className="truncate text-xs font-semibold">{pl.name}</div>
                                  <div className="text-[11px] text-ink/50">
                                    {pl.track_count > 0 ? `${pl.track_count} треков` : 'Открыть'}
                                  </div>
                                </div>
                              </button>
                              <button
                                onClick={() => void handleSync(p.id, pl)}
                                disabled={syncingKey === `${p.id}:${pl.id}`}
                                className="shrink-0 rounded-full border border-ink/15 bg-white px-2.5 py-1 text-[11px] font-medium transition hover:bg-ink hover:text-[#f7f6f3] disabled:opacity-50"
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
                      <button
                        onClick={() => yaOauthUrl && openExternalUrl(yaOauthUrl)}
                        className="inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-xs font-semibold text-[#f7f6f3] hover:opacity-90"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Открыть вход в Яндекс
                      </button>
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
                          className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                            spMode === 'pkce' ? 'bg-ink text-[#f7f6f3]' : 'border border-ink/12 bg-white/60 text-ink/60'
                          }`}
                        >
                          OAuth PKCE
                        </button>
                        <button
                          onClick={() => setSpMode('token')}
                          className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                            spMode === 'token' ? 'bg-ink text-[#f7f6f3]' : 'border border-ink/12 bg-white/60 text-ink/60'
                          }`}
                        >
                          Вручную (токен)
                        </button>
                      </div>
                      {spMode === 'pkce' ? (
                        <div className="space-y-3">
                          <div className="rounded-xl border border-ink/10 bg-white/55 p-3 text-xs leading-relaxed text-ink/75">
                            <div>1. Создайте бесплатное приложение в <b>developer.spotify.com/dashboard</b>.</div>
                            <div className="mt-1">
                              2. Добавьте Redirect URI: <code className="rounded bg-ink/10 px-1.5 py-0.5 text-[11px]">{spRedirectHint}</code>
                            </div>
                            <div className="mt-1">3. Вставьте ваш <b>Client ID</b> ниже.</div>
                          </div>
                          <div className="flex flex-col gap-2 sm:flex-row">
                            <input
                              value={spClientId}
                              onChange={(e) => setSpClientId(e.target.value)}
                              placeholder="Spotify Client ID"
                              className="flex-1 rounded-full border border-ink/15 bg-white/70 px-4 py-2 text-xs focus:border-ink focus:outline-none"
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
                              className="inline-flex items-center justify-center gap-2 rounded-full bg-ink px-4 py-2 text-xs font-semibold text-[#f7f6f3] hover:opacity-90 disabled:opacity-40"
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
                          placeholder="Spotify access_token"
                          busy={busy === 'spotify'}
                          onSubmit={async () => {
                            setBusy('spotify');
                            try {
                              const prof = await api.connectSpotifyManual(spToken.trim(), spClientId.trim());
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
                  ) : p.id === 'vk' ? (
                    <div className="space-y-3">
                      <StepsList steps={vkSteps} />
                      <button
                        onClick={() => vkOauthUrl && openExternalUrl(vkOauthUrl)}
                        className="inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-xs font-semibold text-[#f7f6f3] hover:opacity-90"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Открыть вход в VK
                      </button>
                      <input
                        value={vkUa}
                        onChange={(e) => setVkUa(e.target.value)}
                        placeholder="User-Agent (необязательно)"
                        className="w-full rounded-full border border-ink/15 bg-white/70 px-4 py-2 text-xs focus:border-ink focus:outline-none"
                      />
                      <TokenRow
                        value={vkToken}
                        onChange={setVkToken}
                        placeholder="Ссылка редиректа VK или токен"
                        busy={busy === 'vk'}
                        onSubmit={async () => {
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
                  ) : p.id === 'soundcloud' ? (
                    <div className="space-y-3">
                      <p className="text-xs text-ink/55">
                        Укажите ник или ссылку профиля SoundCloud для лайков и треков. OAuth-токен — только для приватных.
                      </p>
                      <input
                        value={scProfile}
                        onChange={(e) => setScProfile(e.target.value)}
                        placeholder="https://soundcloud.com/username или username"
                        className="w-full rounded-full border border-ink/15 bg-white/70 px-4 py-2 text-xs focus:border-ink focus:outline-none"
                      />
                      <input
                        type="password"
                        value={scToken}
                        onChange={(e) => setScToken(e.target.value)}
                        placeholder="oauth_token (необязательно)"
                        className="w-full rounded-full border border-ink/15 bg-white/70 px-4 py-2 text-xs focus:border-ink focus:outline-none"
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
                        className="inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-xs font-semibold text-[#f7f6f3] hover:opacity-90 disabled:opacity-40"
                      >
                        {busy === 'soundcloud' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Подключить SoundCloud
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <p className="text-xs text-ink/55">
                        Ссылки на плейлисты YouTube / YT Music (по одной в строке) + опциональный Netscape cookies.txt.
                      </p>
                      <input
                        value={ytName}
                        onChange={(e) => setYtName(e.target.value)}
                        placeholder="Имя профиля"
                        className="w-full rounded-full border border-ink/15 bg-white/70 px-4 py-2 text-xs focus:border-ink focus:outline-none"
                      />
                      <textarea
                        rows={3}
                        value={ytUrls}
                        onChange={(e) => setYtUrls(e.target.value)}
                        placeholder="https://music.youtube.com/playlist?list=..."
                        className="w-full rounded-xl border border-ink/15 bg-white/70 px-3.5 py-2 text-xs focus:border-ink focus:outline-none"
                      />
                      <textarea
                        rows={3}
                        value={ytCookies}
                        onChange={(e) => setYtCookies(e.target.value)}
                        placeholder="Netscape cookies.txt (необязательно)"
                        className="w-full rounded-xl border border-ink/15 bg-white/70 px-3.5 py-2 font-mono text-[11px] focus:border-ink focus:outline-none"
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
                        className="inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-xs font-semibold text-[#f7f6f3] hover:opacity-90 disabled:opacity-40"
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
    <ol className="space-y-1.5 rounded-xl border border-ink/10 bg-white/55 p-3 text-xs text-ink/75">
      {steps.map((s, i) => (
        <li key={i} className="flex gap-2">
          <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-ink text-[10px] font-semibold text-[#f7f6f3]">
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
        className="flex-1 rounded-full border border-ink/15 bg-white/70 px-4 py-2 text-xs focus:border-ink focus:outline-none"
      />
      <button
        onClick={() => void onSubmit()}
        disabled={busy || !value.trim()}
        className="inline-flex items-center justify-center gap-2 rounded-full bg-ink px-5 py-2 text-xs font-semibold text-[#f7f6f3] hover:opacity-90 disabled:opacity-40"
      >
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        Подключить
      </button>
    </div>
  );
}
