import { useEffect, useRef } from 'react';
import { Loader2, Mic2 } from 'lucide-react';
import type { LyricsResult } from '../types';
import { LyricsSourceSwitcher } from './LyricsSourceSwitcher';
import { tr } from '../lib/i18n';

interface LyricsPanelProps {
  lyrics: LyricsResult | null;
  loading: boolean;
  active?: boolean;
  switchingSource?: boolean;
  onSelectSource?: (sourceId: string) => void;
  currentTimeMs: number;
  onSeekMs: (ms: number) => void;
}

export function LyricsPanel({
  lyrics,
  loading,
  active = true,
  switchingSource = false,
  onSelectSource,
  currentTimeMs,
  onSeekMs,
}: LyricsPanelProps) {
  const activeRef = useRef<HTMLButtonElement | null>(null);

  const activeIdx =
    lyrics?.synced && lyrics.lines.length
      ? lyrics.lines.reduce((acc, line, i) => (line.time_ms <= currentTimeMs + 250 ? i : acc), -1)
      : -1;

  // Scroll ONLY the panel's own scroll container (never scrollIntoView, which can
  // shift overflow-hidden ancestors like the PlayerBar container when drawer is hidden).
  useEffect(() => {
    if (!active) return;
    const el = activeRef.current;
    if (!el) return;
    const scroller = el.closest('.overflow-y-auto') as HTMLElement | null;
    if (!scroller) return;
    const target = el.offsetTop - scroller.clientHeight / 2 + el.offsetHeight / 2;
    scroller.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
  }, [activeIdx, active]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-xs text-ink/50">
        <Loader2 className="mb-2 h-5 w-5 animate-spin text-ink" />
        {tr('Ищем синхронизированный текст…', 'Searching for synced lyrics…')}
      </div>
    );
  }

  if (!lyrics || !lyrics.found) {
    return (
      <div className="flex flex-col items-center justify-center space-y-3 py-16 text-center text-xs text-ink/45">
        <Mic2 className="h-6 w-6 text-ink/25" />
        <span>
          {lyrics?.source
            ? tr(`На ${lyrics.source} текст не найден.`, `No lyrics found on ${lyrics.source}.`)
            : tr('Текст для этого трека не найден.', 'No lyrics found for this track.')}
        </span>
        {lyrics?.sources && lyrics.sources.length > 0 && (
          <LyricsSourceSwitcher
            activeSource={lyrics.source}
            activeSourceId={lyrics.source_id}
            sources={lyrics.sources}
            switching={switchingSource}
            onSelect={onSelectSource}
            variant="drawer"
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3 text-ink">
      <div className="flex items-center justify-between text-[0.6875rem] text-ink/50">
        <span>{lyrics.synced ? tr('Синхронизированный текст', 'Synced lyrics') : tr('Обычный текст', 'Plain lyrics')}</span>
        <LyricsSourceSwitcher
          activeSource={lyrics.source}
          activeSourceId={lyrics.source_id}
          sources={lyrics.sources}
          switching={switchingSource}
          onSelect={onSelectSource}
          variant="drawer"
        />
      </div>

      {lyrics.synced && lyrics.lines.length > 0 ? (
        <div className="space-y-1.5 py-3">
          {lyrics.lines.map((line, i) => {
            const isActive = i === activeIdx;
            const isPast = activeIdx >= 0 && i < activeIdx;
            return (
              <button
                key={`${line.time_ms}-${i}`}
                ref={isActive ? activeRef : null}
                onClick={() => onSeekMs(line.time_ms)}
                className={`block w-full rounded-lg px-2 py-1 text-left transition-all ${
                  isActive
                    ? 'bg-ink/[0.08] text-[0.9375rem] font-bold text-ink'
                    : isPast
                    ? 'text-sm text-ink/35 hover:text-ink/70'
                    : 'text-sm text-ink/60 hover:text-ink'
                }`}
              >
                {line.text}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="whitespace-pre-line text-sm leading-relaxed text-ink/80">
          {lyrics.plain_lyrics}
        </div>
      )}
    </div>
  );
}
