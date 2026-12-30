import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, Moon, Sun, X } from 'lucide-react';
import type { LyricsResult, Track } from '../types';
import { tr } from '../lib/i18n';

interface QuoteCardModalProps {
  track: Track;
  lyrics: LyricsResult;
  initialTheme: 'light' | 'dark';
  onClose: () => void;
  notify: (msg: string, tone?: 'ok' | 'error') => void;
}

export function QuoteCardModal({
  track,
  lyrics,
  initialTheme,
  onClose,
  notify,
}: QuoteCardModalProps) {
  const allLines = useMemo(() => {
    if (lyrics.synced && lyrics.lines.length > 0) {
      return lyrics.lines.map((l) => l.text.trim()).filter(Boolean);
    }
    return (lyrics.plain_lyrics || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !/^\[[^\]]+\]$/.test(l));
  }, [lyrics]);

  const [selected, setSelected] = useState<number[]>(() =>
    allLines.length > 0 ? [0, ...(allLines.length > 1 ? [1] : [])] : [],
  );
  const [cardTheme, setCardTheme] = useState<'dark' | 'light'>(initialTheme);
  const [showCover, setShowCover] = useState(true);
  const [copied, setCopied] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const toggleIdx = (i: number) => {
    setSelected((cur) => {
      if (cur.includes(i)) {
        return cur.length > 1 ? cur.filter((x) => x !== i) : cur;
      }
      if (cur.length >= 4) {
        return [...cur.slice(1), i].sort((a, b) => a - b);
      }
      return [...cur, i].sort((a, b) => a - b);
    });
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const W = 1080;
    const H = 1080;
    canvas.width = W;
    canvas.height = H;

    const isDark = cardTheme === 'dark';
    const bg = isDark ? '#0a0a0c' : '#f7f6f3';
    const fg = isDark ? '#f5f4f0' : '#0f0f11';
    const muted = isDark ? 'rgba(245,244,240,0.52)' : 'rgba(15,15,17,0.5)';
    const hairline = isDark ? 'rgba(245,244,240,0.14)' : 'rgba(15,15,17,0.14)';

    const draw = (img?: HTMLImageElement | null) => {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      // Subtle monochrome orbital arcs echoing Unison's black hole
      ctx.save();
      ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(W * 0.92, H * 0.5, 420, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(W * 0.92, H * 0.5, 510, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Header: tiny dot + UNISON wordmark
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.arc(88, 92, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = '700 24px "Segoe UI", system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText('UNISON', 112, 93);

      // Quote lines wrapped cleanly
      const quoteLines = selected.map((idx) => allLines[idx]).filter(Boolean);
      const maxTextW = W - 176;
      const fontSize = quoteLines.length <= 2 ? 56 : quoteLines.length === 3 ? 48 : 42;
      const lineHeight = fontSize * 1.3;
      ctx.font = `700 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
      ctx.fillStyle = fg;
      ctx.textBaseline = 'top';

      const wrapped: string[] = [];
      for (const ql of quoteLines) {
        const words = ql.split(/\s+/);
        let cur = '';
        for (const w of words) {
          const test = cur ? `${cur} ${w}` : w;
          if (ctx.measureText(test).width > maxTextW && cur) {
            wrapped.push(cur);
            cur = w;
          } else {
            cur = test;
          }
        }
        if (cur) wrapped.push(cur);
      }

      const blockH = wrapped.length * lineHeight;
      let y = Math.max(190, (H - 220 - blockH) / 2 + 56);
      for (const ln of wrapped.slice(0, 10)) {
        ctx.fillText(ln, 88, y);
        y += lineHeight;
      }

      // Bottom hairline + metadata + cover
      const footY = H - 188;
      ctx.strokeStyle = hairline;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(88, footY - 34);
      ctx.lineTo(W - 88, footY - 34);
      ctx.stroke();

      let textX = 88;
      if (showCover && img) {
        const sz = 104;
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(88, footY, sz, sz, 16);
        ctx.clip();
        ctx.drawImage(img, 88, footY, sz, sz);
        ctx.restore();
        textX = 88 + sz + 28;
      }

      ctx.fillStyle = fg;
      ctx.font = '700 32px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(track.title.slice(0, 42), textX, footY + 18);

      ctx.fillStyle = muted;
      ctx.font = '500 24px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(track.artists.join(', ').slice(0, 52), textX, footY + 60);
    };

    if (showCover && track.artwork_url) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => draw(img);
      img.onerror = () => draw(null);
      img.src = track.artwork_url;
    } else {
      draw(null);
    }
  }, [selected, allLines, cardTheme, showCover, track]);

  const handleSavePng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const url = canvas.toDataURL('image/png');
      const safe = `${track.artists[0] || 'unison'}-${track.title}`
        .replace(/[\\/:*?"<>|]+/g, '_')
        .slice(0, 60);
      const filename = `${safe}-quote.png`;
      if (typeof window.UnisonAndroid?.saveImageToGallery === 'function') {
        const ok = window.UnisonAndroid.saveImageToGallery(url, filename);
        if (ok) {
          notify(tr('Карточка-цитата сохранена в Галерею', 'Quote card saved to Gallery'));
        } else {
          notify(tr('Не удалось сохранить изображение', 'Could not save image'), 'error');
        }
        return;
      }
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      notify(tr('Карточка-цитата сохранена', 'Quote card saved'));
    } catch {
      notify(tr('Не удалось экспортировать PNG (ограничение CORS обложки)', 'Could not export PNG (cover CORS restriction)'), 'error');
    }
  };

  const handleCopyPng = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('no blob');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setCopied(true);
      notify(tr('Карточка скопирована в буфер обмена', 'Quote card copied to clipboard'));
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      notify(tr('Буфер обмена недоступен — сохраните PNG', 'Clipboard unavailable — save PNG instead'), 'error');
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
      <div className="frosted-window flex max-h-[90vh] w-[min(calc(100%-1rem),56rem)] flex-col overflow-hidden rounded-2xl border border-ink/[0.12] bg-canvas/95 text-ink shadow-2xl">
        <div className="flex items-center justify-between border-b border-ink/[0.08] px-5 py-3.5">
          <div>
            <h3 className="text-sm font-bold tracking-tight">{tr('Карточка-цитата', 'Quote card')}</h3>
            <p className="text-[0.6875rem] text-ink/50">{tr('Выберите от 1 до 4 строк текста', 'Select 1 to 4 lyric lines')}</p>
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

        <div className="grid min-h-0 flex-1 grid-cols-1 gap-5 overflow-y-auto p-5 md:grid-cols-[1fr_19rem]">
          {/* Live PNG preview */}
          <div className="flex flex-col items-center gap-3">
            <canvas
              ref={canvasRef}
              className="aspect-square w-full max-w-[26rem] rounded-xl border border-ink/[0.12] shadow-lg"
            />
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setCardTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
                className="inline-flex items-center gap-1.5 rounded-full border border-ink/[0.15] px-3 py-1.5 text-xs font-medium text-ink/75 transition hover:bg-ink/[0.06] hover:text-ink"
              >
                {cardTheme === 'dark' ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
                <span>{cardTheme === 'dark' ? tr('Тёмная', 'Dark') : tr('Светлая', 'Light')}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowCover((v) => !v)}
                className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                  showCover
                    ? 'border-ink bg-ink text-canvas'
                    : 'border-ink/[0.15] text-ink/65 hover:text-ink'
                }`}
              >
                {tr('Обложка', 'Cover')}
              </button>
              <button
                type="button"
                onClick={() => void handleCopyPng()}
                className="inline-flex items-center gap-1.5 rounded-full border border-ink/[0.15] px-3 py-1.5 text-xs font-medium text-ink/85 transition hover:bg-ink/[0.08]"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{tr('Копировать', 'Copy')}</span>
              </button>
              <button
                type="button"
                onClick={handleSavePng}
                className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3.5 py-1.5 text-xs font-semibold text-canvas transition hover:opacity-90"
              >
                <Download className="h-3.5 w-3.5" />
                <span>PNG</span>
              </button>
            </div>
          </div>

          {/* Line picker */}
          <div className="flex max-h-[28rem] flex-col gap-1 overflow-y-auto pr-1">
            {allLines.map((line, i) => {
              const active = selected.includes(i);
              return (
                <button
                  key={`${i}-${line.slice(0, 10)}`}
                  type="button"
                  onClick={() => toggleIdx(i)}
                  className={`rounded-lg px-3 py-2 text-left text-xs leading-snug transition ${
                    active
                      ? 'bg-ink font-semibold text-canvas'
                      : 'text-ink/70 hover:bg-ink/[0.06] hover:text-ink'
                  }`}
                >
                  {line}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
