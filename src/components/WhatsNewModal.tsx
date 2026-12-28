import { Sparkles, X } from 'lucide-react';

export interface WhatsNewHighlight {
  title: string;
  desc: string;
}

export const CURRENT_APP_VERSION = '0.2.0';

export const WHATS_NEW_BY_VERSION: Record<string, WhatsNewHighlight[]> = {
  '0.2.0': [
    {
      title: 'Новые иконки «Затмение» (тёмная и светлая)',
      desc: 'Переключайте стиль иконки окна, панели задач и системного трея прямо в Настройки → Интерфейс.',
    },
    {
      title: 'Режим текста скроллом вверх и витрина с винилом',
      desc: 'Скролл вверх открывает текст. Если текста нет — красивая обложка с вращающимся винилом и подложкой под метаданные.',
    },
    {
      title: 'Discord Rich Presence и Windows SMTC',
      desc: 'Статус «Слушает Unison» с обложкой и таймлайном во всех активных Discord, плюс управление из Win+A и медиа-клавиш.',
    },
    {
      title: 'Системный трей, один экземпляр и глобальные хоткеи',
      desc: 'Кнопка ✕ прячет в трей, повторный клик по ярлыку разворачивает окно, глобальные хоткеи работают поверх игр.',
    },
    {
      title: 'Палитра команд (Ctrl+K), вкладка «Хоткеи» и таймер сна',
      desc: 'Мгновенный поиск команд и треков, живая запись сочетаний клавиш и таймер сна в меню «…» на плеере.',
    },
    {
      title: 'Статистика, карточка-цитата и правила BLACK LIST',
      desc: 'Личная статистика прослушиваний, экспорт цитат в PNG 1080×1080, белый список и ручная привязка версий без цензуры.',
    },
    {
      title: 'Автообновление и более чёткий текст',
      desc: 'Фоновая проверка новых релизов на GitHub, карточка изменений после обновления и чёткое grayscale-сглаживание шрифтов.',
    },
  ],
};

interface WhatsNewModalProps {
  version: string;
  releaseNotes?: string | null;
  onClose: () => void;
}

export function WhatsNewModal({ version, releaseNotes, onClose }: WhatsNewModalProps) {
  const builtIn = WHATS_NEW_BY_VERSION[version];
  const fallbackLines = !builtIn && releaseNotes
    ? releaseNotes
        .split(/\r?\n/)
        .map((l) => l.replace(/^[-*#>\s]+/, '').trim())
        .filter((l) => l.length > 3)
        .slice(0, 10)
    : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-md"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="frosted-window flex max-h-[84vh] w-[min(calc(100%-1rem),34rem)] flex-col overflow-hidden rounded-2xl border border-ink/[0.12] bg-canvas/95 text-ink shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-ink/[0.08] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-ink text-canvas">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <div className="text-[0.625rem] font-bold uppercase tracking-[0.2em] text-ink/45">
                Что нового
              </div>
              <h2 className="text-base font-bold tracking-tight tabular-nums">Unison v{version}</h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="rounded-full p-1.5 text-ink/50 transition hover:bg-ink/10 hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-6 py-5">
          {builtIn ? (
            builtIn.map((item, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-ink/[0.07] bg-ink/[0.025] px-4 py-3"
              >
                <div className="text-[0.8125rem] font-semibold text-ink">{item.title}</div>
                <div className="mt-0.5 text-[0.72rem] leading-relaxed text-ink/55">{item.desc}</div>
              </div>
            ))
          ) : fallbackLines.length > 0 ? (
            <ul className="space-y-2 text-xs leading-relaxed text-ink/75">
              {fallbackLines.map((ln, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-ink/55" />
                  <span>{ln}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-ink/60">Улучшения стабильности, производительности и оформления.</p>
          )}
        </div>

        <div className="flex justify-end border-t border-ink/[0.08] px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-ink px-5 py-2 text-xs font-semibold text-canvas transition hover:opacity-90"
          >
            Отлично
          </button>
        </div>
      </div>
    </div>
  );
}
