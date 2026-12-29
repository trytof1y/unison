import { ArrowDownToLine, ExternalLink, Loader2, X } from 'lucide-react';
import type { UpdateInfo, UpdateProgressEvent } from '../types';
import { tr } from '../lib/i18n';

interface UpdateBannerProps {
  info: UpdateInfo;
  progress: UpdateProgressEvent | null;
  installing: boolean;
  onInstall: () => void;
  onOpenRelease: () => void;
  onDismiss: () => void;
}

function fmtBytes(n?: number | null): string {
  if (!n || n <= 0) return '';
  return `${(n / (1024 * 1024)).toFixed(1)} ${tr('МБ', 'MB')}`;
}

export function UpdateBanner({
  info,
  progress,
  installing,
  onInstall,
  onOpenRelease,
  onDismiss,
}: UpdateBannerProps) {
  const canSelfInstall = Boolean(
    info.download_url && typeof window !== 'undefined' && window.pywebview?.api?.download_and_install_update,
  );
  const pct = Math.max(0, Math.min(100, progress?.percent ?? 0));
  const summaryLine = (info.release_notes || '')
    .split('\n')
    .map((l) => l.replace(/^[-*#>\s]+/, '').trim())
    .find((l) => l.length > 0);

  return (
    <div
      className="fixed bottom-[6.25rem] right-6 z-40 w-[21.5rem] rounded-2xl border border-ink/[0.12] bg-canvas/90 p-4 text-ink shadow-xl backdrop-blur-xl transition-all duration-300"
      style={{ animation: 'viewEnter 320ms cubic-bezier(0.22, 1, 0.36, 1)' }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-ink/50">
            <span className="h-1.5 w-1.5 rounded-full bg-ink" />
            <span>{tr('Доступно обновление', 'Update available')}</span>
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-sm font-bold tabular-nums">v{info.latest_version}</span>
            <span className="text-[0.6875rem] text-ink/40 tabular-nums">
              {tr('сейчас', 'current')} v{info.current_version}
              {info.asset_size ? ` · ${fmtBytes(info.asset_size)}` : ''}
            </span>
          </div>
          {summaryLine && (
            <p className="mt-1 line-clamp-2 text-[0.75rem] leading-snug text-ink/60">
              {summaryLine}
            </p>
          )}
        </div>
        {!installing && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label={tr('Скрыть уведомление об обновлении', 'Dismiss update notification')}
            className="rounded-full p-1 text-ink/40 transition hover:bg-ink/[0.08] hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {progress?.phase === 'error' && (
        <p className="mt-2.5 rounded-lg bg-ink/[0.06] px-2.5 py-1.5 text-[0.6875rem] text-ink/80">
          {progress.error || tr('Не удалось установить обновление.', 'Failed to install update.')}
        </p>
      )}

      {installing && (
        <div className="mt-3">
          <div className="mb-1 flex items-center justify-between text-[0.6875rem] text-ink/55">
            <span>
              {progress?.phase === 'verifying'
                ? tr('Проверка SHA-256…', 'Verifying SHA-256…')
                : progress?.phase === 'launching'
                ? tr('Запуск установщика…', 'Launching installer…')
                : tr('Загрузка обновления…', 'Downloading update…')}
            </span>
            <span className="tabular-nums">{pct}%</span>
          </div>
          <div className="h-1 w-full overflow-hidden rounded-full bg-ink/[0.1]">
            <div
              className="h-full rounded-full bg-ink transition-[width] duration-150"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      )}

      {!installing && (
        <div className="mt-3 flex items-center gap-2">
          {canSelfInstall ? (
            <button
              type="button"
              onClick={onInstall}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-ink px-3.5 py-1.5 text-xs font-medium text-canvas transition hover:opacity-85"
            >
              <ArrowDownToLine className="h-3.5 w-3.5" />
              {tr('Обновить сейчас', 'Update now')}
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenRelease}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-ink px-3.5 py-1.5 text-xs font-medium text-canvas transition hover:opacity-85"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {tr('Скачать', 'Download')} v{info.latest_version}
            </button>
          )}
          <button
            type="button"
            onClick={onDismiss}
            className="rounded-full border border-ink/[0.14] px-3 py-1.5 text-xs text-ink/60 transition hover:bg-ink/[0.06] hover:text-ink"
          >
            {tr('Позже', 'Later')}
          </button>
        </div>
      )}

      {installing && progress?.phase === 'launching' && (
        <div className="mt-2 flex items-center gap-1.5 text-[0.6875rem] text-ink/50">
          <Loader2 className="h-3 w-3 animate-spin" />
          {tr('Приложение сейчас перезапустится…', 'The app will restart shortly…')}
        </div>
      )}
    </div>
  );
}
