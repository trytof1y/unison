import { useEffect, useRef } from 'react';
import { Loader2, Mic2 } from 'lucide-react';
import type { LyricsResult } from '../types';

interface LyricsPanelProps {
  lyrics: LyricsResult | null;
  loading: boolean;
  currentTimeMs: number;
  onSeekMs: (ms: number) => void;
}

export function LyricsPanel({ lyrics, loading, currentTimeMs, onSeekMs }: LyricsPanelProps) {
  const activeRef = useRef<HTMLButtonElement | null>(null);

  const activeIdx =
    lyrics?.synced && lyrics.lines.length
      ? lyrics.lines.reduce((acc, line, i) => (line.time_ms <= currentTimeMs + 250 ? i : acc), -1)
      : -1;

  useEffect(() => {
    if (activeRef.current) {
      activeRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeIdx]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-xs text-zinc-400">
        <Loader2 className="mb-2 h-5 w-5 animate-spin text-accent" />
        Ищем синхронизированный текст…
      </div>
    );
  }

  if (!lyrics || !lyrics.found) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center text-xs text-zinc-500">
        <Mic2 className="mb-2 h-6 w-6 text-zinc-600" />
        <span>Текст для этого трека не найден.</span>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-[11px] text-zinc-400">
        <span>{lyrics.synced ? 'Синхронизированный текст' : 'Обычный текст'}</span>
        {lyrics.source && (
          <span className="rounded bg-elevated px-2 py-0.5 text-[10px] text-zinc-300">{lyrics.source}</span>
        )}
      </div>

      {lyrics.synced && lyrics.lines.length > 0 ? (
        <div className="space-y-2 py-4">
          {lyrics.lines.map((line, i) => {
            const isActive = i === activeIdx;
            const isPast = activeIdx >= 0 && i < activeIdx;
            return (
              <button
                key={`${line.time_ms}-${i}`}
                ref={isActive ? activeRef : null}
                onClick={() => onSeekMs(line.time_ms)}
                className={`block w-full rounded-md px-2 py-1 text-left transition-all ${
                  isActive
                    ? 'bg-accent-soft text-[15px] font-semibold text-accent'
                    : isPast
                    ? 'text-sm text-zinc-500 hover:text-zinc-300'
                    : 'text-sm text-zinc-300 hover:text-zinc-100'
                }`}
              >
                {line.text}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="whitespace-pre-line text-sm leading-relaxed text-zinc-300">
          {lyrics.plain_lyrics}
        </div>
      )}
    </div>
  );
}
