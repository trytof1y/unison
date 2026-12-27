import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Heart,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  UserCircle2,
} from 'lucide-react';
import type { PlaylistSummary, ProviderInfo } from '../types';
import { api, openExternalUrl } from '../lib/api';
import { ProviderBadge } from './ProviderBadge';

interface AccountsViewProps {
  providers: ProviderInfo[];
  onRefreshProviders: () => Promise<void>;
  onOpenAccountPlaylist: (provider: 'yandex', pl: PlaylistSummary) => void;
  onSyncAccountPlaylist: (provider: 'yandex', pl: PlaylistSummary) => Promise<void>;
  notify: (msg: string, tone?: 'ok' | 'error') => void;
}

export function AccountsView({
  providers,
  onRefreshProviders,
  onOpenAccountPlaylist,
  onSyncAccountPlaylist,
  notify,
}: AccountsViewProps) {
  const [oauthUrl, setOauthUrl] = useState('');
  const [instructions, setInstructions] = useState<string[]>([]);
  const [tokenInput, setTokenInput] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [yaPlaylists, setYaPlaylists] = useState<PlaylistSummary[]>([]);
  const [loadingPl, setLoadingPl] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);

  const yandex = providers.find((p) => p.id === 'yandex');
  const yaConnected = Boolean(yandex?.account?.connected);

  useEffect(() => {
    void api.getYandexOAuthInfo().then((info) => {
      setOauthUrl(info.oauth_url);
      setInstructions(info.instructions);
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (yaConnected) {
      void loadYaPlaylists();
    } else {
      setYaPlaylists([]);
    }
  }, [yaConnected]);

  const loadYaPlaylists = async () => {
    setLoadingPl(true);
    try {
      const list = await api.getAccountPlaylists('yandex');
      setYaPlaylists(list);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Не удалось загрузить плейлисты Яндекса', 'error');
    } finally {
      setLoadingPl(false);
    }
  };

  const handleConnect = async () => {
    if (!tokenInput.trim()) return;
    setConnecting(true);
    try {
      const prof = await api.connectYandex(tokenInput.trim());
      setTokenInput('');
      notify(`Подключён аккаунт ${prof.display_name || prof.username || 'Яндекс'}`);
      await onRefreshProviders();
      await loadYaPlaylists();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Ошибка подключения Яндекс Музыки', 'error');
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    await api.disconnectYandex();
    notify('Аккаунт Яндекс Музыки отключён');
    await onRefreshProviders();
  };

  const handleSync = async (pl: PlaylistSummary) => {
    setSyncingId(pl.id);
    try {
      await onSyncAccountPlaylist('yandex', pl);
    } finally {
      setSyncingId(null);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-zinc-100">Аккаунты и платформы</h2>
        <p className="mt-1 text-sm text-zinc-400">
          Подключите свои аккаунты, чтобы подтягивать «Мне нравится», плейлисты и воспроизводить треки через единый плеер с эквалайзером.
        </p>
      </div>

      {/* Primary Card: Yandex Music */}
      <div className="rounded-2xl border border-[#ffcc00]/25 bg-surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#ffcc00]/15 text-[#ffd84d]">
              <UserCircle2 className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-semibold text-zinc-100">Яндекс Музыка</h3>
                {yaConnected ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-400">
                    <CheckCircle2 className="h-3 w-3" /> Подключено
                  </span>
                ) : (
                  <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-400">
                    Не подключено
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-zinc-400">
                {yandex?.description}
              </p>
            </div>
          </div>

          {yaConnected && (
            <button
              onClick={handleDisconnect}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-elevated px-3 py-1.5 text-xs text-zinc-300 transition hover:border-red-500/40 hover:text-red-400"
            >
              <LogOut className="h-3.5 w-3.5" />
              Отключить
            </button>
          )}
        </div>

        {yaConnected && yandex?.account ? (
          <div className="mt-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-canvas px-4 py-3">
              <div>
                <div className="text-sm font-medium text-zinc-100">
                  {yandex.account.display_name || yandex.account.username}
                </div>
                <div className="text-xs text-zinc-400">
                  {yandex.account.username ? `@${yandex.account.username} • ` : ''}
                  {yandex.account.subscription_label}
                </div>
              </div>
              <button
                onClick={loadYaPlaylists}
                disabled={loadingPl}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-elevated px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-hover disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingPl ? 'animate-spin' : ''}`} />
                Обновить плейлисты
              </button>
            </div>

            <div>
              <div className="mb-2.5 text-xs font-medium uppercase tracking-wider text-zinc-500">
                Ваши плейлисты Яндекс Музыки
              </div>
              {loadingPl && yaPlaylists.length === 0 ? (
                <div className="flex items-center gap-2 py-6 text-xs text-zinc-400">
                  <Loader2 className="h-4 w-4 animate-spin text-accent" />
                  Загружаем плейлисты аккаунта…
                </div>
              ) : (
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {yaPlaylists.map((pl) => (
                    <div
                      key={pl.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-border bg-canvas/80 p-3 transition hover:border-zinc-700"
                    >
                      <button
                        onClick={() => onOpenAccountPlaylist('yandex', pl)}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-elevated">
                          {pl.is_virtual ? (
                            <Heart className="h-5 w-5 fill-[#ffcc00] text-[#ffcc00]" />
                          ) : pl.cover_url ? (
                            <img src={pl.cover_url} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <span className="text-xs font-bold text-zinc-500">Я</span>
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-zinc-100">{pl.name}</div>
                          <div className="text-xs text-zinc-500">{pl.track_count} треков</div>
                        </div>
                      </button>

                      <button
                        onClick={() => handleSync(pl)}
                        disabled={syncingId === pl.id}
                        className="shrink-0 rounded-lg border border-border bg-elevated px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition hover:border-accent/50 hover:text-accent disabled:opacity-50"
                        title="Сохранить копию в общую библиотеку Unison"
                      >
                        {syncingId === pl.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'В библиотеку'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            <div className="rounded-xl border border-border bg-canvas p-4">
              <ol className="space-y-2 text-xs text-zinc-300">
                {instructions.map((step, i) => (
                  <li key={i} className="flex gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-elevated text-[10px] font-semibold text-accent">
                      {i + 1}
                    </span>
                    <span className="pt-0.5 leading-relaxed">{step}</span>
                  </li>
                ))}
              </ol>
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button
                  onClick={() => oauthUrl && openExternalUrl(oauthUrl)}
                  disabled={!oauthUrl}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#ffcc00] px-4 py-2 text-xs font-semibold text-black transition hover:bg-[#ffd833] disabled:opacity-50"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Открыть вход в Яндекс
                </button>
                <span className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                  Шифрование Windows DPAPI
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="password"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleConnect()}
                placeholder="Вставьте ссылку редиректа (https://music.yandex.ru/#access_token=...) или сам токен"
                className="flex-1 rounded-lg border border-border bg-canvas px-3.5 py-2.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-accent focus:outline-none"
              />
              <button
                onClick={handleConnect}
                disabled={connecting || !tokenInput.trim()}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-accent px-5 py-2.5 text-xs font-semibold text-black transition hover:brightness-110 disabled:opacity-50"
              >
                {connecting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Подключить
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Other providers grid */}
      <div className="grid gap-3 sm:grid-cols-2">
        {providers
          .filter((p) => p.id !== 'yandex')
          .map((p) => (
            <div key={p.id} className="rounded-xl border border-border bg-surface p-4">
              <div className="flex items-center justify-between gap-2">
                <ProviderBadge provider={p.id} />
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                    p.status === 'ready'
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {p.status === 'ready' ? 'Работает' : 'В плане'}
                </span>
              </div>
              <div className="mt-2.5 text-sm font-semibold text-zinc-100">{p.name}</div>
              <p className="mt-1 text-xs leading-relaxed text-zinc-400">{p.description}</p>
            </div>
          ))}
      </div>
    </div>
  );
}
