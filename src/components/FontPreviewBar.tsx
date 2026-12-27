import { useEffect, useState } from 'react';
import { X } from 'lucide-react';

interface FontOption {
  id: string;
  label: string;
  family: string;
  note: string;
}

const FONT_OPTIONS: FontOption[] = [
  { id: 'inter', label: 'Inter', family: "'Inter', 'Segoe UI', system-ui, sans-serif", note: 'текущий' },
  { id: 'manrope', label: 'Manrope', family: "'Manrope', 'Segoe UI', sans-serif", note: 'геометрия' },
  { id: 'onest', label: 'Onest', family: "'Onest', 'Segoe UI', sans-serif", note: 'чистый RU' },
  { id: 'golos', label: 'Golos Text', family: "'Golos Text', 'Segoe UI', sans-serif", note: 'гуманист' },
  { id: 'bahnschrift', label: 'Bahnschrift', family: "'Bahnschrift', 'Segoe UI', sans-serif", note: 'DIN' },
  { id: 'ibm-mono', label: 'IBM Plex Mono', family: "'IBM Plex Mono', Consolas, monospace", note: 'Braun моно' },
  { id: 'jb-mono', label: 'JetBrains Mono', family: "'JetBrains Mono', Consolas, monospace", note: 'студио моно' },
  { id: 'cormorant', label: 'Cormorant', family: "'Cormorant Garamond', Georgia, serif", note: 'антиква' },
  { id: 'playfair', label: 'Playfair', family: "'Playfair Display', Georgia, serif", note: 'журнал' },
  { id: 'unbounded', label: 'Unbounded', family: "'Unbounded', 'Segoe UI', sans-serif", note: 'широкий' },
];

const STORAGE_KEY = 'unison_preview_font';

/**
 * Temporary borderless live font switcher so the user can compare real Cyrillic
 * fonts directly on top of the locked black hole and borderless Unison UI.
 */
export function FontPreviewBar() {
  const [open, setOpen] = useState(true);
  const [activeId, setActiveId] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) || 'inter';
    } catch {
      return 'inter';
    }
  });

  useEffect(() => {
    const opt = FONT_OPTIONS.find((f) => f.id === activeId) || FONT_OPTIONS[0];
    document.documentElement.style.setProperty('--unison-font', opt.family);
    try {
      localStorage.setItem(STORAGE_KEY, opt.id);
    } catch {
      // ignore
    }
  }, [activeId]);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed bottom-20 left-4 z-40 text-xs font-bold tracking-wider text-ink/45 transition hover:text-ink"
        title="Выбор шрифта"
      >
        Aa
      </button>
    );
  }

  return (
    <div className="surface-popover fixed bottom-20 left-4 z-40 w-52 rounded-2xl p-3 text-ink">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-ink/45">
          Шрифт (превью)
        </span>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="text-ink/40 transition hover:text-ink"
          title="Скрыть"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="space-y-0.5">
        {FONT_OPTIONS.map((f) => {
          const active = f.id === activeId;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => setActiveId(f.id)}
              style={{ fontFamily: f.family }}
              className={`flex w-full items-baseline justify-between gap-2 px-2 py-1 text-left text-xs transition ${
                active
                  ? 'border-b border-ink font-bold text-ink'
                  : 'text-ink/60 hover:text-ink'
              }`}
            >
              <span className="truncate">{f.label}</span>
              <span
                className="shrink-0 text-[10px] opacity-45"
                style={{ fontFamily: "'Inter', system-ui, sans-serif" }}
              >
                {f.note}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
