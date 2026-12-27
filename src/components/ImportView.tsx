import { useState } from 'react';
import { AlertCircle, ArrowRightLeft, CheckCircle2, Download, Loader2 } from 'lucide-react';
import type { ImportPlaylistResponse, ProviderId } from '../types';
import { api } from '../lib/api';
import { ProviderBadge } from './ProviderBadge';

interface ImportViewProps {
  onImported: (resp: ImportPlaylistResponse) => void;
  notify: (msg: string, tone?: 'ok' | 'error') => void;
}

export function ImportView({ onImported, notify }: ImportViewProps) {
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
      notify(`Импортировано: ${resp.playlist.name} (${resp.total_source} треков)`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Ошибка импорта плейлиста', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5 text-ink">
      <div className="frosted-window rounded-2xl p-5">
        <h2 className="text-xl font-bold tracking-tight">Импорт и перенос плейлистов</h2>
        <p className="mt-1 text-xs text-ink/55">
          Вставьте ссылку на плейлист Яндекс Музыки, Spotify, YouTube или SoundCloud (`/sets/`).
        </p>
      </div>

      <div className="frosted-window space-y-4 rounded-2xl p-5">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-ink/75">Ссылка на плейлист</label>
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="music.yandex.ru/... | open.spotify.com/playlist/... | youtube.com/playlist?list=... | soundcloud.com/.../sets/..."
            className="w-full rounded-full border border-ink/15 bg-white/70 px-4 py-2.5 text-sm placeholder:text-ink/40 focus:border-ink focus:outline-none"
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-ink/75">
              Название в библиотеке
            </label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Возьмётся из источника"
              className="w-full rounded-full border border-ink/15 bg-white/70 px-4 py-2 text-sm placeholder:text-ink/40 focus:border-ink focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-ink/75">Режим переноса</label>
            <select
              value={targetProvider}
              onChange={(e) => setTargetProvider(e.target.value as ProviderId | '')}
              className="w-full rounded-full border border-ink/15 bg-white/70 px-4 py-2 text-sm focus:border-ink focus:outline-none"
            >
              <option value="">Оставить оригинальные источники</option>
              <option value="yandex">Сопоставить в Яндекс Музыку</option>
              <option value="youtube">Сопоставить в YouTube</option>
              <option value="soundcloud">Сопоставить в SoundCloud</option>
            </select>
          </div>
        </div>

        <button
          onClick={handleImport}
          disabled={loading || !url.trim()}
          className="inline-flex items-center gap-2 rounded-full bg-ink px-5 py-2.5 text-sm font-semibold text-[#f7f6f3] transition hover:opacity-90 disabled:opacity-40"
        >
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Импортируем…
            </>
          ) : targetProvider ? (
            <>
              <ArrowRightLeft className="h-4 w-4" />
              Перенести плейлист
            </>
          ) : (
            <>
              <Download className="h-4 w-4" />
              Импортировать плейлист
            </>
          )}
        </button>
      </div>

      {result && (
        <div className="frosted-window space-y-3 rounded-2xl p-5">
          <div>
            <h3 className="text-base font-bold">{result.playlist.name}</h3>
            <p className="text-xs text-ink/55">
              Всего: {result.total_source} • Совпало/сохранено: {result.matched_count}
              {result.unmatched_count > 0 ? ` • Не найдено (оставлен оригинал): ${result.unmatched_count}` : ''}
            </p>
          </div>

          <div className="max-h-80 divide-y divide-ink/[0.07] overflow-y-auto rounded-xl border border-ink/10 bg-white/60">
            {result.items.map((item, idx) => (
              <div key={idx} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">
                    {item.source.artists.join(', ')} — {item.source.title}
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <ProviderBadge provider={item.source.provider} compact />
                    {item.matched && item.matched.provider !== item.source.provider && (
                      <>
                        <span className="text-ink/40">→</span>
                        <ProviderBadge provider={item.matched.provider} compact />
                        <span className="truncate text-ink/55">{item.matched.title}</span>
                      </>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {item.status === 'unmatched' ? (
                    <span className="inline-flex items-center gap-1 text-ink/50">
                      <AlertCircle className="h-3.5 w-3.5" /> оригинал
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 font-medium text-ink">
                      <CheckCircle2 className="h-3.5 w-3.5" /> {Math.round(item.score)}%
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
