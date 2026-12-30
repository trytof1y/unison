import { useEffect, useMemo, useRef, useState } from 'react';
import { Command, CornerDownLeft, Search } from 'lucide-react';
import { tr } from '../lib/i18n';

export interface PaletteCommand {
  id: string;
  group: string;
  label: string;
  hint?: string;
  shortcut?: string;
  run: () => void;
}

interface CommandPaletteProps {
  commands: PaletteCommand[];
  onClose: () => void;
}

export function CommandPalette({ commands, onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands.slice(0, 40);
    return commands
      .filter((c) => `${c.label} ${c.group} ${c.hint || ''}`.toLowerCase().includes(q))
      .slice(0, 40);
  }, [commands, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx((i) => (filtered.length ? (i + 1) % filtered.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
      } else if (e.key === 'Enter' && filtered[activeIdx]) {
        e.preventDefault();
        filtered[activeIdx].run();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [filtered, activeIdx, onClose]);

  return (
    <div
      data-tv-scope="modal"
      className="fixed inset-0 z-50 flex items-start justify-center overflow-hidden overscroll-none bg-black/65 pt-[14vh] p-4 backdrop-blur-sm"
      onWheel={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="frosted-window flex max-h-[62vh] w-[min(calc(100%-1rem),36rem)] flex-col overflow-hidden rounded-2xl border border-ink/[0.14] bg-canvas/95 text-ink shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-ink/[0.08] px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-ink/45" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr('Поиск команды, трека, плейлиста или настройки…', 'Search commands, tracks, playlists, or settings…')}
            className="w-full bg-transparent text-sm text-ink placeholder:text-ink/35 focus:outline-none"
          />
          <kbd className="shrink-0 rounded border border-ink/[0.12] px-1.5 py-0.5 text-[0.625rem] font-semibold text-ink/45">
            ESC
          </kbd>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-10 text-xs text-ink/40">
              <Command className="h-5 w-5 opacity-40" />
              <span>{tr('Ничего не найдено', 'Nothing found')}</span>
            </div>
          ) : (
            filtered.map((cmd, idx) => {
              const active = idx === activeIdx;
              return (
                <button
                  key={cmd.id}
                  type="button"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => {
                    cmd.run();
                    onClose();
                  }}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-xs transition ${
                    active ? 'bg-ink text-canvas' : 'text-ink/80 hover:bg-ink/[0.06]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{cmd.label}</div>
                    <div className={`truncate text-[0.625rem] ${active ? 'text-canvas/65' : 'text-ink/40'}`}>
                      {cmd.group}
                      {cmd.hint ? ` · ${cmd.hint}` : ''}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {cmd.shortcut && (
                      <kbd
                        className={`rounded border px-1.5 py-0.5 text-[0.5625rem] font-semibold ${
                          active
                            ? 'border-canvas/30 text-canvas/80'
                            : 'border-ink/[0.12] text-ink/45'
                        }`}
                      >
                        {cmd.shortcut}
                      </kbd>
                    )}
                    {active && <CornerDownLeft className="h-3 w-3 opacity-70" />}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
