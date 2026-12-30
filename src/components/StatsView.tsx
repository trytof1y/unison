import { useEffect, useState } from 'react';
import { BarChart3, Clock, Disc3, Loader2, Music2, Play, Users, X } from 'lucide-react';
import type { ListeningStats, Track } from '../types';
import { api, formatDuration } from '../lib/api';
import { isTvRuntime } from '../lib/desktopBridge';
import { tr } from '../lib/i18n';

interface StatsViewProps {
  onPlayTrack: (track: Track, list: Track[]) => void;
  onOpenArtistName: (name: string) => void;
  onClose?: () => void;
}

const PROVIDER_NAME: Record<string, string> = {
  yandex: 'Яндекс Музыка',
  youtube: 'YouTube',
  soundcloud: 'SoundCloud',
  spotify: 'Spotify',
  vk: 'VK Музыка',
};

function providerName(id: string): string {
  if (id === 'yandex') return tr('Яндекс Музыка', 'Yandex Music');
  if (id === 'vk') return tr('VK Музыка', 'VK Music');
  return PROVIDER_NAME[id] || id;
}

function formatTotalTime(ms: number): string {
  const totalMin = Math.round(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h <= 0) return `${m} ${tr('мин', 'min')}`;
  return `${h} ${tr('ч', 'h')} ${m} ${tr('мин', 'min')}`;
}

export function StatsView({ onPlayTrack, onOpenArtistName, onClose }: StatsViewProps) {
  const [period, setPeriod] = useState<'7d' | '30d' | 'all'>('30d');
  const [stats, setStats] = useState<ListeningStats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    void api
      .getStats(period)
      .then((res) => {
        if (alive) setStats(res);
      })
      .catch(() => {
        if (alive) setStats(null);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [period]);

  const byDay = stats?.by_day ?? [];
  const byHour = stats?.by_hour ?? [];
  const byProvider = stats?.by_provider ?? [];
  const topTracks = stats?.top_tracks ?? [];
  const topArtists = stats?.top_artists ?? [];
  const maxDay = Math.max(1, ...byDay.map((d) => d.count));
  const maxHour = Math.max(1, ...byHour.map((h) => h.count));
  const totalProv = Math.max(1, byProvider.reduce((a, b) => a + b.plays, 0));

  return (
    <div
      className="frosted-window mobile-glass-fullscreen flex h-full w-full flex-col overflow-hidden rounded-none pt-3 text-ink md:view-enter md:mx-auto md:max-w-[60rem] md:rounded-3xl md:border md:border-ink/[0.1] md:bg-canvas/85 md:p-6 md:backdrop-blur-2xl"
      style={{
        paddingBottom: 'max(0.75rem, var(--safe-bottom, 0px))',
      }}
    >
      <div className="flex shrink-0 flex-col gap-3 border-b border-ink/[0.08] px-4 pb-3.5 md:flex-row md:flex-wrap md:items-center md:justify-between md:px-0 md:pb-4">
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5">
            <BarChart3 className="h-5 w-5 shrink-0 text-ink/75" />
            <div>
              <h1 className="text-base font-bold tracking-tight text-ink md:text-lg">{tr('Статистика прослушиваний', 'Listening stats')}</h1>
              <p className="hidden text-[0.6875rem] text-ink/50 md:block">{tr('Локально по истории в Unison — без отправки данных', 'Computed locally from Unison history — never uploaded')}</p>
            </div>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={tr('Закрыть статистику', 'Close stats')}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink/[0.07] text-ink/70 transition active:scale-90 active:bg-ink/[0.14] md:hidden"
            >
              <X strokeWidth={1.6} className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="flex items-center gap-2.5 self-start md:self-auto">
          <div className="flex items-center gap-1 rounded-full border border-ink/[0.12] bg-ink/[0.03] p-0.5">
            {([
              ['7d', tr('7 дней', '7 days')],
              ['30d', tr('30 дней', '30 days')],
              ['all', tr('Всё время', 'All time')],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setPeriod(id)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition md:px-3 md:py-1 ${
                  period === id ? 'bg-ink text-canvas' : 'text-ink/55 hover:text-ink'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {onClose && isTvRuntime() && (
            <button
              type="button"
              onClick={onClose}
              aria-label={tr('Закрыть статистику', 'Close stats')}
              data-tv-role="close"
              className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink/[0.08] text-ink/75 transition hover:bg-ink hover:text-canvas md:flex"
            >
              <X strokeWidth={1.6} className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="flex flex-1 items-center justify-center py-16 text-xs text-ink/50">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          {tr('Считаем статистику…', 'Computing stats…')}
        </div>
      ) : !stats || stats.total_plays === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-16 text-center text-xs text-ink/45">
          <Disc3 className="h-8 w-8 text-ink/25" />
          <span>{tr('За этот период пока нет прослушиваний.', 'No plays recorded for this period yet.')}</span>
        </div>
      ) : (
        <div className="mt-4 min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pb-6 md:mt-5 md:space-y-6 md:px-0 md:pb-0 md:pr-1">
          {/* KPI grid */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { icon: Play, label: tr('Прослуш.', 'Plays'), fullLabel: tr('Прослушиваний', 'Plays'), val: String(stats.total_plays) },
              { icon: Clock, label: tr('Время', 'Time'), fullLabel: tr('Время музыки', 'Listening time'), val: formatTotalTime(stats.total_ms ?? 0) },
              { icon: Music2, label: tr('Треков', 'Tracks'), fullLabel: tr('Уник. треков', 'Unique tracks'), val: String(stats.unique_tracks ?? 0) },
              { icon: Users, label: tr('Артистов', 'Artists'), fullLabel: tr('Уник. артистов', 'Unique artists'), val: String(stats.unique_artists ?? 0) },
            ].map(({ icon: Icon, label, fullLabel, val }) => (
              <div
                key={fullLabel}
                className="rounded-2xl border border-ink/[0.08] bg-ink/[0.03] px-4 py-3.5"
              >
                <div className="flex items-center gap-1.5 text-[0.625rem] font-semibold uppercase tracking-[0.12em] text-ink/45 md:tracking-[0.14em]">
                  <Icon className="h-3 w-3 shrink-0" />
                  <span className="truncate md:hidden">{label}</span>
                  <span className="hidden truncate md:inline">{fullLabel}</span>
                </div>
                <div className="mt-1.5 text-xl font-bold tracking-tight tabular-nums text-ink">{val}</div>
              </div>
            ))}
          </div>

          {/* Activity charts */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {byDay.length > 0 && (
              <div className="rounded-2xl border border-ink/[0.08] bg-ink/[0.025] p-4">
                <div className="mb-3 text-[0.6875rem] font-bold uppercase tracking-[0.18em] text-ink/45">
                  {tr('По дням', 'By day')}
                </div>
                <div className="flex h-28 items-end gap-1.5">
                  {byDay.map((d) => {
                    const pct = Math.max(4, Math.round((d.count / maxDay) * 100));
                    return (
                      <div key={d.date} className="group flex h-full flex-1 flex-col items-center justify-end gap-1">
                        <div
                          className={`w-full rounded-t transition-all ${
                            d.count > 0 ? 'bg-ink/80 group-hover:bg-ink' : 'bg-ink/[0.08]'
                          }`}
                          style={{ height: `${pct}%` }}
                        />
                        <span className="text-[0.5625rem] tabular-nums text-ink/35">{d.label.slice(0, 2)}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {byHour.length > 0 && (
              <div className="rounded-2xl border border-ink/[0.08] bg-ink/[0.025] p-4">
                <div className="mb-3 text-[0.6875rem] font-bold uppercase tracking-[0.18em] text-ink/45">
                  {tr('По часам суток', 'By hour')}
                </div>
                <div className="flex h-28 items-end gap-1">
                  {byHour.map((h) => {
                    const pct = Math.max(4, Math.round((h.count / maxHour) * 100));
                    return (
                      <div key={h.hour} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                        <div
                          className={`w-full rounded-t transition-all ${
                            h.count > 0 ? 'bg-ink/75' : 'bg-ink/[0.08]'
                          }`}
                          style={{ height: `${pct}%` }}
                        />
                        <span className="text-[0.5rem] tabular-nums text-ink/35">
                          {h.hour % 6 === 0 ? `${h.hour}` : ''}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Platforms breakdown */}
          {byProvider.length > 0 && (
            <div className="rounded-2xl border border-ink/[0.08] bg-ink/[0.025] p-4">
              <div className="mb-3 text-[0.6875rem] font-bold uppercase tracking-[0.18em] text-ink/45">
                {tr('Платформы', 'Platforms')}
              </div>
              <div className="space-y-2.5">
                {byProvider.map((p) => {
                  const pct = Math.round((p.plays / totalProv) * 100);
                  return (
                    <div key={p.provider} className="flex items-center gap-3 text-xs">
                      <span className="w-28 shrink-0 truncate text-ink/75 md:w-32">
                        {providerName(p.provider)}
                      </span>
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink/[0.08]">
                        <div className="h-full rounded-full bg-ink" style={{ width: `${Math.max(2, pct)}%` }} />
                      </div>
                      <span className="w-16 shrink-0 text-right tabular-nums text-ink/50">
                        {p.plays} · {pct}%
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Top tracks & artists */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {topTracks.length > 0 && (
              <div className="rounded-2xl border border-ink/[0.08] bg-ink/[0.025] p-4">
                <div className="mb-3 text-[0.6875rem] font-bold uppercase tracking-[0.18em] text-ink/45">
                  {tr('Топ треков', 'Top tracks')}
                </div>
                <div className="divide-y divide-ink/[0.07]">
                  {topTracks.map(({ track, plays }, i) => (
                    <button
                      key={`${track.provider}:${track.track_id}`}
                      type="button"
                      onClick={() =>
                        onPlayTrack(
                          track,
                          topTracks.map((x) => x.track),
                        )
                      }
                      className="flex w-full items-center gap-3 py-2 text-left transition hover:opacity-80"
                    >
                      <span className="w-4 text-right text-[0.6875rem] font-bold tabular-nums text-ink/35">
                        {i + 1}
                      </span>
                      <div className="h-9 w-9 shrink-0 overflow-hidden rounded-lg bg-ink/[0.08]">
                        {track.artwork_url ? (
                          <img src={track.artwork_url} alt="" className="h-full w-full object-cover" />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-ink/30">
                            <Music2 className="h-3.5 w-3.5" />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold text-ink">{track.title}</div>
                        <div className="truncate text-[0.6875rem] text-ink/50">
                          {track.artists.join(', ')} · {formatDuration(track.duration_ms)}
                        </div>
                      </div>
                      <span className="shrink-0 tabular-nums text-[0.6875rem] font-semibold text-ink/55">
                        {plays}×
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {topArtists.length > 0 && (
              <div className="rounded-2xl border border-ink/[0.08] bg-ink/[0.025] p-4">
                <div className="mb-3 text-[0.6875rem] font-bold uppercase tracking-[0.18em] text-ink/45">
                  {tr('Топ артистов', 'Top artists')}
                </div>
                <div className="divide-y divide-ink/[0.07]">
                  {topArtists.map((a, i) => (
                    <button
                      key={a.name}
                      type="button"
                      onClick={() => onOpenArtistName(a.name)}
                      className="flex w-full items-center gap-3 py-2 text-left transition hover:opacity-80"
                    >
                      <span className="w-4 text-right text-[0.6875rem] font-bold tabular-nums text-ink/35">
                        {i + 1}
                      </span>
                      <div className="h-9 w-9 shrink-0 overflow-hidden rounded-full bg-ink/[0.08]">
                        {a.artwork_url ? (
                          <img src={a.artwork_url} alt="" className="h-full w-full object-cover" />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-ink/30">
                            <Users className="h-3.5 w-3.5" />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold text-ink">{a.name}</div>
                        <div className="text-[0.6875rem] text-ink/50">{formatTotalTime(a.total_ms ?? 0)}</div>
                      </div>
                      <span className="shrink-0 tabular-nums text-[0.6875rem] font-semibold text-ink/55">
                        {a.plays}×
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
