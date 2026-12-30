import { useEffect, useState } from 'react';
import { Loader2, Music2, Pin, ShieldCheck, ShieldOff, X } from 'lucide-react';
import type { BlacklistCandidate, ProviderId, Track } from '../types';
import { api, formatDuration } from '../lib/api';
import { getProviderLabel } from './ProviderBadge';
import { tr } from '../lib/i18n';

interface BlacklistPickerModalProps {
  /** The track to configure a BLACK LIST rule for (if currently replaced, pass the original_censored track!). */
  originalTrack: Track;
  /** Currently playing replacement track, if any. */
  currentReplacement?: Track | null;
  priorityOrder?: ProviderId[];
  onPinned: (original: Track, replacement: Track) => void;
  onWhitelisted: (original: Track) => void;
  onClose: () => void;
  notify: (msg: string, tone?: 'ok' | 'error') => void;
}

const PROVIDER_SHORT: Record<string, string> = {
  yandex: 'Яндекс',
  soundcloud: 'SC',
  youtube: 'YT',
  vk: 'VK',
  spotify: 'Spotify',
};

export function BlacklistPickerModal({
  originalTrack,
  currentReplacement,
  priorityOrder,
  onPinned,
  onWhitelisted,
  onClose,
  notify,
}: BlacklistPickerModalProps) {
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<BlacklistCandidate[]>([]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    void api
      .searchUncensoredCandidates(originalTrack, priorityOrder)
      .then((res) => {
        if (alive) setCandidates(res.candidates || []);
      })
      .catch(() => {
        if (alive) setCandidates([]);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [originalTrack, priorityOrder]);

  const handlePin = async (replacement: Track) => {
    const uid = `${replacement.provider}:${replacement.track_id}`;
    setBusyId(uid);
    try {
      await api.pinBlacklistVersion(originalTrack, replacement, tr('Выбрано вручную', 'Selected manually'));
      notify(tr(`Закреплена версия: ${replacement.title}`, `Pinned version: ${replacement.title}`));
      onPinned(originalTrack, replacement);
      onClose();
    } catch {
      notify(tr('Не удалось закрепить версию', 'Failed to pin version'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleWhitelist = async () => {
    setBusyId('whitelist');
    try {
      await api.whitelistBlacklistTrack(originalTrack, tr('Добавлено вручную', 'Added manually'));
      notify(tr('Трек добавлен в белый список — всегда оригинал', 'Track whitelisted — always play original'));
      onWhitelisted(originalTrack);
      onClose();
    } catch {
      notify(tr('Не удалось добавить в белый список', 'Failed to whitelist track'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      data-tv-scope="modal"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden overscroll-none bg-black/70 p-4 backdrop-blur-md"
      onWheel={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="frosted-window flex max-h-[82vh] w-[min(calc(100%-1rem),38rem)] flex-col overflow-hidden rounded-2xl border border-ink/[0.12] bg-canvas/95 text-ink shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-ink/[0.08] px-5 py-3.5">
          <div className="min-w-0">
            <h3 className="text-sm font-bold tracking-tight">{tr('BLACK LIST · Правило для трека', 'BLACK LIST · Track rule')}</h3>
            <p className="truncate text-[0.6875rem] text-ink/50">
              {originalTrack.title} — {originalTrack.artists.join(', ')} ({getProviderLabel(originalTrack.provider)})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-ink/55 transition hover:bg-ink/10 hover:text-ink"
            aria-label={tr('Закрыть', 'Close')}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Quick rule buttons */}
        <div className="flex flex-wrap gap-2 border-b border-ink/[0.08] px-5 py-3">
          <button
            type="button"
            disabled={busyId !== null}
            onClick={() => void handleWhitelist()}
            className="inline-flex items-center gap-1.5 rounded-full border border-ink/[0.18] px-3.5 py-1.5 text-xs font-medium text-ink transition hover:bg-ink hover:text-canvas disabled:opacity-40"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>{tr('Всегда оригинал (белый список)', 'Always original (whitelist)')}</span>
          </button>
          {currentReplacement && (
            <button
              type="button"
              disabled={busyId !== null}
              onClick={() => void handlePin(currentReplacement)}
              className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3.5 py-1.5 text-xs font-semibold text-canvas transition hover:opacity-90 disabled:opacity-40"
            >
              <Pin className="h-3.5 w-3.5" />
              <span>{tr('Закрепить текущую замену', 'Pin current replacement')}</span>
            </button>
          )}
        </div>

        {/* Manual candidate picker */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <div className="mb-2 px-1 text-[0.625rem] font-bold uppercase tracking-[0.18em] text-ink/45">
            {tr('Выбрать версию вручную', 'Choose version manually')}
          </div>
          {loading ? (
            <div className="flex items-center justify-center py-12 text-xs text-ink/50">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              {tr('Ищем кандидаты на площадках…', 'Searching candidates across platforms…')}
            </div>
          ) : candidates.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-12 text-xs text-ink/40">
              <ShieldOff className="h-5 w-5 opacity-40" />
              <span>{tr('Подходящих версий не найдено', 'No matching versions found')}</span>
            </div>
          ) : (
            <div className="space-y-1">
              {candidates.map(({ track, score }) => {
                const uid = `${track.provider}:${track.track_id}`;
                const pct = Math.round(score > 1 ? Math.min(100, score) : score * 100);
                const dSec = Math.round(Math.abs((track.duration_ms || 0) - (originalTrack.duration_ms || 0)) / 1000);
                return (
                  <div
                    key={uid}
                    className="flex items-center gap-3 rounded-xl px-2.5 py-2 transition hover:bg-ink/[0.05]"
                  >
                    <div className="h-9 w-9 shrink-0 overflow-hidden rounded-lg bg-ink/[0.08]">
                      {track.artwork_url ? (
                        <img src={track.artwork_url} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-ink/30">
                          <Music2 className="h-4 w-4" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-ink">{track.title}</span>
                        {track.explicit && (
                          <span className="rounded bg-ink/[0.12] px-1 py-0.5 text-[0.5625rem] font-bold leading-none text-ink/70">
                            E
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[0.6875rem] text-ink/50">
                        {track.artists.join(', ')} · {getProviderLabel(track.provider)} · {formatDuration(track.duration_ms)}
                        {originalTrack.duration_ms ? ` (Δ${dSec}${tr('с', 's')})` : ''} · {pct}%
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void handlePin(track)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-ink px-3 py-1 text-[0.6875rem] font-semibold text-canvas transition hover:opacity-90 disabled:opacity-40"
                    >
                      {busyId === uid ? <Loader2 className="h-3 w-3 animate-spin" /> : <Pin className="h-3 w-3" />}
                      <span>{tr('Закрепить', 'Pin')}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
