import { useState } from 'react';
import { AlertCircle, ArrowRightLeft, CheckCircle2, Download, Loader2, X } from 'lucide-react';
import type { ImportPlaylistResponse, ProviderId } from '../types';
import { api } from '../lib/api';
import { pluralTracks, tr } from '../lib/i18n';
import { ProviderBadge } from './ProviderBadge';

interface ImportViewProps {
  onImported: (resp: ImportPlaylistResponse) => void;
  onClose?: () => void;
  notify: (msg: string, tone?: 'ok' | 'error') => void;
}

const TARGET_OPTIONS: { id: ProviderId | ''; label: string }[] = [
  { id: '', label: 'Оригинальные источники' },
  { id: 'yandex', label: 'Яндекс Музыка' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'soundcloud', label: 'SoundCloud' },
];

export function ImportView({ onImported, onClose, notify }: ImportViewProps) {
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [targetProvider, setTargetProvider] = useState<ProviderId | ''>('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ImportPlaylistResponse | null>(null);

  const handleImport = async () => {
    if (!url.trim()) return;
    setLoading(true);
    setResult(null);
    try {
      const resp = await api.importPlaylist(url.trim(), name.trim() || undefined, targetProvider);
      setResult(resp);
      onImported(resp);
      notify(tr(`Импортировано: ${resp.playlist.name} (${resp.total_source} треков)`, `Imported: ${resp.playlist.name} (${resp.total_source} ${pluralTracks(resp.total_source)})`));
    } catch (e) {
      notify(e instanceof Error ? e.message : tr('Ошибка импорта плейлиста', 'Playlist import failed'), 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="frosted-window mx-auto w-[min(calc(100%-2.5rem),52rem)] overflow-hidden rounded-2xl text-ink">
      {/* Header */}
      <div className="flex items-start justify-between gap-4 border-b border-ink/[0.08] px-7 py-5">
        <div>
          <h2 className="text-base font-bold tracking-tight">{tr('Импорт и перенос плейлистов', 'Import & transfer playlists')}</h2>
          <p className="mt-1 text-xs text-ink/50">
            {tr('Яндекс Музыка', 'Yandex Music')} · Spotify · YouTube · SoundCloud (<span className="font-mono">/sets/</span>)
          </p>
        </div>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Закрыть', 'Close')}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink/[0.07] text-ink/70 transition active:scale-90"
          >
            <X strokeWidth={1.6} className="h-4 w-4" />
          </button>
        ) : (
          <ArrowRightLeft className="mt-0.5 h-4 w-4 shrink-0 text-ink/35" />
        )}
      </div>

      {/* Form */}
      <div className="divide-y divide-ink/[0.08]">
        <div className="px-7 py-5">
          <label className="mb-2 block text-[0.6875rem] font-semibold uppercase tracking-[0.16em] text-ink/45">
            {tr('Ссылка на плейлист', 'Playlist URL')}
          </label>
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && url.trim() && !loading) void handleImport();
            }}
            placeholder={tr('https://open.spotify.com/playlist/... или music.yandex.ru/...', 'https://open.spotify.com/playlist/... or music.yandex.ru/...')}
            className="w-full rounded-xl border border-ink/[0.12] bg-ink/[0.035] px-4 py-2.5 text-sm text-ink placeholder:text-ink/35 transition focus:border-ink/50 focus:bg-ink/[0.05] focus:outline-none"
          />
        </div>

        <div className="grid gap-6 px-7 py-5 sm:grid-cols-2">
          <div>
            <label className="mb-2 block text-[0.6875rem] font-semibold uppercase tracking-[0.16em] text-ink/45">
              {tr('Название в медиатеке', 'Library name')}
            </label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={tr('Возьмётся из источника', 'Use original title')}
              className="w-full rounded-xl border border-ink/[0.12] bg-ink/[0.035] px-4 py-2 text-sm text-ink placeholder:text-ink/35 transition focus:border-ink/50 focus:bg-ink/[0.05] focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-2 block text-[0.6875rem] font-semibold uppercase tracking-[0.16em] text-ink/45">
              {tr('Куда сопоставить треки', 'Match tracks to')}
            </label>
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {TARGET_OPTIONS.map((opt) => {
                const active = targetProvider === opt.id;
                return (
                  <button
                    key={opt.id || 'orig'}
                    type="button"
                    onClick={() => setTargetProvider(opt.id)}
                    className={`rounded-full px-3 py-1.5 text-xs transition ${
                      active
                        ? 'bg-ink font-semibold text-canvas'
                        : 'bg-ink/[0.06] text-ink/65 hover:bg-ink/[0.12] hover:text-ink'
                    }`}
                  >
                    {opt.id === '' ? tr('Оригинальные источники', 'Original sources') : opt.id === 'yandex' ? tr('Яндекс Музыка', 'Yandex Music') : opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 px-7 py-4">
          <span className="text-[0.6875rem] text-ink/45">
            {tr('Сопоставление идёт автоматически по названию, артисту и длительности.', 'Tracks are matched automatically by title, artist, and duration.')}
          </span>
          <button
            type="button"
            onClick={() => void handleImport()}
            disabled={loading || !url.trim()}
            className="inline-flex shrink-0 items-center gap-2 rounded-full bg-ink px-5 py-2 text-xs font-semibold text-canvas transition hover:opacity-90 disabled:opacity-35"
          >
            {loading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {tr('Импортируем…', 'Importing…')}
              </>
            ) : (
              <>
                <Download className="h-3.5 w-3.5" />
                {tr('Импортировать', 'Import')}
              </>
            )}
          </button>
        </div>

        {/* Result */}
        {result && (
          <div className="px-7 py-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-ink" />
                <span className="text-sm font-semibold">{result.playlist.name}</span>
                {result.items[0]?.source?.provider && (
                  <ProviderBadge provider={result.items[0].source.provider} />
                )}
              </div>
              <div className="flex items-center gap-4 tabular-nums text-[0.6875rem] text-ink/55">
                <span>{tr('Всего', 'Total')}: <strong className="text-ink">{result.total_source}</strong></span>
                <span>{tr('Найдено', 'Matched')}: <strong className="text-ink">{result.matched_count}</strong></span>
                <span>{tr('Без пары', 'Unmatched')}: <strong className="text-ink">{result.unmatched_count}</strong></span>
              </div>
            </div>

            <div className="max-h-64 divide-y divide-ink/[0.06] overflow-y-auto pr-1">
              {result.items.map((m, idx) => (
                <div key={idx} className="flex items-center justify-between gap-4 py-2 text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-ink">
                      {m.source.title}{' '}
                      <span className="font-normal text-ink/45">
                        — {m.source.artists.join(', ')}
                      </span>
                    </div>
                    {m.matched && (
                      <div className="mt-0.5 flex items-center gap-1.5 truncate text-[0.6875rem] text-ink/50">
                        <ArrowRightLeft className="h-2.5 w-2.5 shrink-0" />
                        <span className="truncate">{m.matched.title}</span>
                        <ProviderBadge provider={m.matched.provider} compact />
                        <span className="tabular-nums opacity-65">
                          {Math.round(m.score * 100)}%
                        </span>
                      </div>
                    )}
                  </div>
                  {m.status === 'matched' ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-ink/75" />
                  ) : m.status === 'kept_original' ? (
                    <span className="shrink-0 text-[0.625rem] uppercase tracking-wider text-ink/40">
                      {tr('Оригинал', 'Original')}
                    </span>
                  ) : (
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 text-ink/35" />
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
