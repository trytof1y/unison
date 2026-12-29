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
  variant?: 'default' | 'gravity';
}

export function LyricsPanel({
  lyrics,
  loading,
  active = true,
  switchingSource = false,
  onSelectSource,
  currentTimeMs,
  onSeekMs,
  variant = 'default',
}: LyricsPanelProps) {
  const activeRef = useRef<HTMLButtonElement | null>(null);

  const activeIdx =
    lyrics?.synced && lyrics.lines.length
      ? lyrics.lines.reduce((acc, line, i) => (line.time_ms <= currentTimeMs + 250 ? i : acc), -1)
      : -1;

  // Scroll ONLY the panel's own scroll container using getBoundingClientRect() so
  // offsetParent differences (e.g. inside fixed MobilePlayerSheet) never push the
  // active line off-center toward the top.
  useEffect(() => {
    if (!active) return;
    const raf = requestAnimationFrame(() => {
      const el = activeRef.current;
      if (!el) return;
      const scroller = el.closest('.overflow-y-auto') as HTMLElement | null;
      if (!scroller) return;
      const sRect = scroller.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      const delta = eRect.top + eRect.height / 2 - (sRect.top + sRect.height / 2);
      if (Math.abs(delta) < 1) return;
      scroller.scrollTo({
        top: Math.max(0, scroller.scrollTop + delta),
        behavior: 'smooth',
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [activeIdx, active, lyrics?.lines?.length]);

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
        variant === 'gravity' ? (
          <div className="space-y-4 py-[48%] text-center">
            {lyrics.lines.map((line, i) => {
              const dist = activeIdx >= 0 ? Math.abs(i - activeIdx) : 0;
              const isActive = i === activeIdx;
              const blurPx = dist === 0 ? 0 : dist === 1 ? 1.2 : dist === 2 ? 2.4 : 3.5;
              const scale = dist === 0 ? 1.03 : dist === 1 ? 0.94 : dist === 2 ? 0.89 : 0.85;
              const opacity = activeIdx < 0 ? 0.72 : dist === 0 ? 1 : dist === 1 ? 0.48 : dist === 2 ? 0.28 : 0.16;
              return (
                <button
                  key={`${line.time_ms}-${i}`}
                  ref={isActive ? activeRef : null}
                  onClick={() => onSeekMs(line.time_ms)}
                  style={{
                    filter: activeIdx < 0 ? 'none' : `blur(${blurPx}px)`,
                    transform: `scale(${scale})`,
                    opacity,
                  }}
                  className={`block w-full px-3 py-1 text-center leading-snug transition-all duration-300 ease-out focus:outline-none ${
                    isActive
                      ? 'text-[1.22rem] font-black tracking-tight text-ink'
                      : 'text-[0.98rem] font-semibold text-ink'
                  }`}
                >
                  {line.text}
                </button>
              );
            })}
          </div>
        ) : (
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
        )
      ) : (
        <div
          className={`whitespace-pre-line leading-relaxed text-ink/85 ${
            variant === 'gravity' ? 'py-6 text-center text-[1rem] font-medium' : 'text-sm'
          }`}
        >
          {lyrics.plain_lyrics}
        </div>
      )}
    </div>
  );
}
