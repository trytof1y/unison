import { useEffect, useState } from 'react';
import { BarChart3, Clock, Disc3, Loader2, Music2, Play, Users } from 'lucide-react';
import type { ListeningStats, Track } from '../types';
import { api, formatDuration } from '../lib/api';
import { tr } from '../lib/i18n';

interface StatsViewProps {
  onPlayTrack: (track: Track, list: Track[]) => void;
  onOpenArtistName: (name: string) => void;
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

export function StatsView({ onPlayTrack, onOpenArtistName }: StatsViewProps) {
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

  const maxDay = Math.max(1, ...(stats?.by_day.map((d) => d.count) || [1]));
  const maxHour = Math.max(1, ...(stats?.by_hour.map((h) => h.count) || [1]));
  const totalProv = Math.max(1, ...(stats ? [stats.by_provider.reduce((a, b) => a + b.plays, 0)] : [1]));

  return (
    <div className="view-enter mx-auto flex h-full w-full max-w-[60rem] flex-col overflow-hidden rounded-3xl border border-ink/[0.1] bg-canvas/80 p-6 backdrop-blur-2xl">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink/[0.08] pb-4">
        <div className="flex items-center gap-2.5">
          <BarChart3 className="h-5 w-5 text-ink/75" />
          <div>
            <h1 className="text-lg font-bold tracking-tight text-ink">{tr('Статистика прослушиваний', 'Listening stats')}</h1>
            <p className="text-[0.6875rem] text-ink/50">{tr('Локально по истории в Unison — без отправки данных', 'Computed locally from Unison history — never uploaded')}</p>
          </div>
        </div>
        <div className="flex items-center gap-1 rounded-full border border-ink/[0.12] p-0.5">
          {([
            ['7d', tr('7 дней', '7 days')],
            ['30d', tr('30 дней', '30 days')],
            ['all', tr('Всё время', 'All time')],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setPeriod(id)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                period === id ? 'bg-ink text-canvas' : 'text-ink/55 hover:text-ink'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="flex flex-1 items-center justify-center py-16 text-xs text-ink/50">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          {tr('Считаем статистику…', 'Computing stats…')}
        </div>
      ) : !stats || stats.total_plays === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 py-16 text-center text-xs text-ink/45">
          <Disc3 className="h-8 w-8 text-ink/25" />
          <span>{tr('За этот период пока нет прослушиваний.', 'No plays recorded for this period yet.')}</span>
        </div>
      ) : (
        <div className="mt-5 min-h-0 flex-1 space-y-6 overflow-y-auto pr-1">
          {/* KPI grid */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { icon: Play, label: tr('Прослушиваний', 'Plays'), val: String(stats.total_plays) },
              { icon: Clock, label: tr('Время музыки', 'Listening time'), val: formatTotalTime(stats.total_ms) },
              { icon: Music2, label: tr('Уник. треков', 'Unique tracks'), val: String(stats.unique_tracks) },
              { icon: Users, label: tr('Уник. артистов', 'Unique artists'), val: String(stats.unique_artists) },
            ].map(({ icon: Icon, label, val }) => (
              <div
                key={label}
                className="rounded-2xl border border-ink/[0.08] bg-ink/[0.03] px-4 py-3.5"
              >
                <div className="flex items-center gap-1.5 text-[0.625rem] font-semibold uppercase tracking-[0.16em] text-ink/45">
                  <Icon className="h-3 w-3" />
                  <span>{label}</span>
                </div>
                <div className="mt-1.5 text-xl font-bold tracking-tight tabular-nums text-ink">{val}</div>
              </div>
            ))}
          </div>

          {/* Activity charts */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-ink/[0.08] bg-ink/[0.025] p-4">
              <div className="mb-3 text-[0.6875rem] font-bold uppercase tracking-[0.18em] text-ink/45">
                {tr('По дням', 'By day')}
              </div>
              <div className="flex h-28 items-end gap-1.5">
                {stats.by_day.map((d) => {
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

            <div className="rounded-2xl border border-ink/[0.08] bg-ink/[0.025] p-4">
              <div className="mb-3 text-[0.6875rem] font-bold uppercase tracking-[0.18em] text-ink/45">
                {tr('По часам суток', 'By hour')}
              </div>
              <div className="flex h-28 items-end gap-1">
                {stats.by_hour.map((h) => {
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
          </div>

          {/* Platforms breakdown */}
          <div className="rounded-2xl border border-ink/[0.08] bg-ink/[0.025] p-4">
            <div className="mb-3 text-[0.6875rem] font-bold uppercase tracking-[0.18em] text-ink/45">
              {tr('Платформы', 'Platforms')}
            </div>
            <div className="space-y-2.5">
              {stats.by_provider.map((p) => {
                const pct = Math.round((p.plays / totalProv) * 100);
                return (
                  <div key={p.provider} className="flex items-center gap-3 text-xs">
                    <span className="w-32 truncate text-ink/75">
                      {providerName(p.provider)}
                    </span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink/[0.08]">
                      <div className="h-full rounded-full bg-ink" style={{ width: `${Math.max(2, pct)}%` }} />
                    </div>
                    <span className="w-16 text-right tabular-nums text-ink/50">
                      {p.plays} · {pct}%
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Top tracks & artists */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-ink/[0.08] bg-ink/[0.025] p-4">
              <div className="mb-3 text-[0.6875rem] font-bold uppercase tracking-[0.18em] text-ink/45">
                {tr('Топ треков', 'Top tracks')}
              </div>
              <div className="divide-y divide-ink/[0.07]">
                {stats.top_tracks.map(({ track, plays }, i) => (
                  <button
                    key={`${track.provider}:${track.track_id}`}
                    type="button"
                    onClick={() =>
                      onPlayTrack(
                        track,
                        stats.top_tracks.map((x) => x.track),
                      )
                    }
                    className="flex w-full items-center gap-3 py-2 text-left transition hover:opacity-80"
                  >
                    <span className="w-4 text-right text-[0.6875rem] font-bold tabular-nums text-ink/35">
                      {i + 1}
                    </span>
                    <div className="h-8 w-8 shrink-0 overflow-hidden rounded-md bg-ink/[0.08]">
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

            <div className="rounded-2xl border border-ink/[0.08] bg-ink/[0.025] p-4">
              <div className="mb-3 text-[0.6875rem] font-bold uppercase tracking-[0.18em] text-ink/45">
                {tr('Топ артистов', 'Top artists')}
              </div>
              <div className="divide-y divide-ink/[0.07]">
                {stats.top_artists.map((a, i) => (
                  <button
                    key={a.name}
                    type="button"
                    onClick={() => onOpenArtistName(a.name)}
                    className="flex w-full items-center gap-3 py-2 text-left transition hover:opacity-80"
                  >
                    <span className="w-4 text-right text-[0.6875rem] font-bold tabular-nums text-ink/35">
                      {i + 1}
                    </span>
                    <div className="h-8 w-8 shrink-0 overflow-hidden rounded-full bg-ink/[0.08]">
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
                      <div className="text-[0.6875rem] text-ink/50">{formatTotalTime(a.total_ms)}</div>
                    </div>
                    <span className="shrink-0 tabular-nums text-[0.6875rem] font-semibold text-ink/55">
                      {a.plays}×
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
