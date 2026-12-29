import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Loader2 } from 'lucide-react';
import type { LyricsSourceInfo } from '../types';
import { tr } from '../lib/i18n';

interface LyricsSourceSwitcherProps {
  activeSource?: string | null;
  activeSourceId?: string | null;
  sources?: LyricsSourceInfo[];
  switching?: boolean;
  onSelect?: (sourceId: string) => void;
  variant?: 'atlas' | 'drawer';
}

function getStatusBadge(status: string): string {
  if (status === 'synced') return 'LRC';
  if (status === 'plain') return tr('текст', 'text');
  if (status === 'missing') return tr('нет', 'none');
  if (status === 'unavailable') return tr('не подкл.', 'offline');
  return status;
}

export function LyricsSourceSwitcher({
  activeSource,
  activeSourceId,
  sources,
  switching = false,
  onSelect,
  variant = 'atlas',
}: LyricsSourceSwitcherProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const list = sources ?? [];
  const canSwitch = Boolean(onSelect && list.length > 0);
  const label = activeSource || list.find((s) => s.id === activeSourceId)?.label || tr('Источник', 'Source');

  if (!activeSource && list.length === 0) return null;

  const isDrawer = variant === 'drawer';

  return (
    <div ref={rootRef} className="relative inline-flex items-center">
      <button
        type="button"
        disabled={!canSwitch || switching}
        onClick={(e) => {
          e.stopPropagation();
          if (canSwitch) setOpen((v) => !v);
        }}
        aria-label={canSwitch ? tr('Выбрать другой источник текста', 'Choose another lyrics source') : undefined}
        className={
          isDrawer
            ? `inline-flex items-center gap-1 rounded-full border border-ink/15 bg-white/60 px-2.5 py-0.5 text-[0.625rem] font-medium text-ink/70 transition ${
                canSwitch ? 'hover:border-ink/35 hover:bg-white/90 hover:text-ink' : ''
              } disabled:opacity-60`
            : `inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-[0.6875rem] font-normal normal-case tracking-wider text-ink/45 transition ${
                canSwitch ? 'hover:bg-ink/[0.06] hover:text-ink' : ''
              } disabled:opacity-70`
        }
      >
        {!isDrawer && <span className="opacity-60">·</span>}
        <span className="max-w-[140px] truncate">{label}</span>
        {switching ? (
          <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
        ) : canSwitch ? (
          <ChevronDown
            className={`h-3 w-3 shrink-0 opacity-65 transition-transform duration-200 ${
              open ? 'rotate-180' : ''
            }`}
          />
        ) : null}
      </button>

      {open && (
        <div
          role="menu"
          className={`absolute top-full z-50 mt-1.5 w-48 overflow-hidden rounded-xl border border-ink/15 bg-canvas/[0.94] py-1 shadow-[0_12px_32px_rgba(0,0,0,0.16)] backdrop-blur-xl ${
            isDrawer ? 'right-0' : 'left-0'
          }`}
        >
          <div className="px-2.5 pb-1 pt-1 text-[0.625rem] font-semibold uppercase tracking-[0.14em] text-ink/35">
            {tr('Источник текста', 'Lyrics source')}
          </div>
          {list.map((src) => {
            const isActive = src.id === activeSourceId;
            const disabled = src.status === 'unavailable';
            const badge = getStatusBadge(src.status);
            return (
              <button
                key={src.id}
                type="button"
                role="menuitem"
                disabled={disabled}
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(false);
                  if (!isActive && onSelect) onSelect(src.id);
                }}
                className={`flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[0.75rem] normal-case tracking-normal transition ${
                  isActive
                    ? 'bg-ink/[0.08] font-semibold text-ink'
                    : disabled
                    ? 'cursor-not-allowed text-ink/25'
                    : src.status === 'missing'
                    ? 'text-ink/45 hover:bg-ink/[0.05] hover:text-ink/80'
                    : 'text-ink/75 hover:bg-ink/[0.06] hover:text-ink'
                }`}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <Check
                    className={`h-3 w-3 shrink-0 transition-opacity ${
                      isActive ? 'opacity-100' : 'opacity-0'
                    }`}
                  />
                  <span className="truncate">{src.label}</span>
                </span>
                {badge && (
                  <span
                    className={`shrink-0 text-[0.625rem] font-medium ${
                      src.status === 'synced'
                        ? 'text-ink/60'
                        : src.status === 'plain'
                        ? 'text-ink/45'
                        : 'text-ink/30'
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
