import { History, Sparkles, X } from 'lucide-react';

export interface WhatsNewHighlight {
  title: string;
  desc: string;
}

export const CURRENT_APP_VERSION = '0.2.1';

export const CHANGELOG_VERSIONS: Array<{
  version: string;
  title: string;
  items: WhatsNewHighlight[];
}> = [
  {
    version: '0.2.1',
    title: 'Нативный Rust-аудиодвижок, пресеты фона и вкладка «Обновления»',
    items: [
      {
        title: 'Воспроизведение аудио и 10-полосный EQ на Rust (WASAPI)',
        desc: 'Прямой вывод звука через cpal/WASAPI, декодеры symphonia (MP3/AAC/FLAC/Ogg/WAV) и авто-fallback через ffmpeg (WebM/Opus/HLS).',
      },
      {
        title: 'Усыпление WebView2 в трее и при сворачивании',
        desc: 'Через 1.5 сек в фоне WebView2 переходит в TrySuspend — музыка продолжает играть на Rust при минимальной нагрузке на процессор.',
      },
      {
        title: 'Пресеты качества чёрной дыры и 10 FPS без фокуса',
        desc: 'Режимы «Максимум / Баланс / Минимум / Статика» в Настройки → Интерфейс; в лёгких режимах отключается размытие окон, а в фокусе держится стабильные 30 FPS.',
      },
      {
        title: 'Исправлена реакция на бас и оптимизирована мышь',
        desc: 'Реакция на бас работает сразу после запуска, Rust сам пушит энергию [sub, kick, mid] без IPC-спама, а наведение на центр не перерисовывает весь App.',
      },
      {
        title: 'Отдельная вкладка «Обновления» и история патчей',
        desc: 'Автообновление, проверка релизов и окно «Последние изменения» со всеми прошлыми версиями; окно «Что нового» теперь показывается строго один раз после обновы.',
      },
      {
        title: 'Полировка модалок и свободный скролл текста',
        desc: 'Скролл в модалках не крутит фон; синхронизированный текст можно свободно листать с автовозвратом к активной строке через 3.5 сек.',
      },
    ],
  },
  {
    version: '0.2.0',
    title: 'Иконки «Затмение», Discord RPC, SMTC, трей и палитра команд',
    items: [
      {
        title: 'Новые иконки «Затмение» (тёмная и светлая)',
        desc: 'Переключение стиля иконки окна, панели задач и системного трея прямо в Настройки → Интерфейс.',
      },
      {
        title: 'Режим текста скроллом вверх и витрина с винилом',
        desc: 'Скролл вверх открывает текст. Если текста нет — обложка с вращающимся винилом и подложкой под метаданные.',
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
  },
  {
    version: '0.1.0',
    title: 'Первый публичный релиз на Rust / Tauri v2',
    items: [
      {
        title: 'Нативная оболочка Rust + Tauri v2 и стриминг-прокси',
        desc: 'Быстрая лёгкая оболочка с встроенным Rust аудио-прокси и LRU-кэшем на 256 МБ.',
      },
      {
        title: 'Мультиплатформенный поиск и плейлисты',
        desc: 'Поддержка Яндекс Музыки, Spotify, SoundCloud, YouTube и VK Музыки (нестабильно) в едином интерфейсе.',
      },
      {
        title: 'Режим BLACK LIST и 7 источников текстов',
        desc: 'Автозамена цензурированных треков с переключателем на плеере и автоподбор текстов с фолбэком на Genius.',
      },
      {
        title: 'Установщик Windows со встроенным ffmpeg',
        desc: 'Полноценный установщик Unison-Setup и автопроверка обновлений на GitHub.',
      },
    ],
  },
];

export const WHATS_NEW_BY_VERSION: Record<string, WhatsNewHighlight[]> = Object.fromEntries(
  CHANGELOG_VERSIONS.map((v) => [v.version, v.items]),
);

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
      className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden overscroll-none bg-black/55 p-4 backdrop-blur-md"
      onWheel={(e) => e.stopPropagation()}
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

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5">
          {builtIn ? (
            <ul className="space-y-3">
              {builtIn.map((item, idx) => (
                <li key={idx} className="flex items-start gap-3">
                  <span
                    className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-ink/80"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 leading-relaxed">
                    <div className="text-[0.8125rem] font-semibold text-ink">{item.title}</div>
                    <div className="mt-0.5 text-[0.72rem] text-ink/55">{item.desc}</div>
                  </div>
                </li>
              ))}
            </ul>
          ) : fallbackLines.length > 0 ? (
            <ul className="space-y-2.5 text-xs leading-relaxed text-ink/75">
              {fallbackLines.map((ln, idx) => (
                <li key={idx} className="flex items-start gap-2.5">
                  <span
                    className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-ink/70"
                    aria-hidden="true"
                  />
                  <span>{ln}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-ink/60">Улучшения стабильности, производительности и оформления.</p>
          )}
        </div>

        <div className="flex items-center justify-end border-t border-ink/[0.08] px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-ink px-5 py-1.5 text-xs font-semibold text-canvas transition hover:opacity-85"
          >
            Отлично
          </button>
        </div>
      </div>
    </div>
  );
}

interface ChangelogModalProps {
  onClose: () => void;
}

export function ChangelogModal({ onClose }: ChangelogModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden overscroll-none bg-black/55 p-4 backdrop-blur-md"
      onWheel={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="frosted-window flex max-h-[84vh] w-[min(calc(100%-1rem),36rem)] flex-col overflow-hidden rounded-2xl border border-ink/[0.12] bg-canvas/95 text-ink shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-ink/[0.08] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-ink text-canvas">
              <History className="h-4 w-4" />
            </span>
            <div>
              <div className="text-[0.625rem] font-bold uppercase tracking-[0.2em] text-ink/45">
                История обновлений
              </div>
              <h2 className="text-base font-bold tracking-tight">Последние изменения</h2>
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

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5">
          <div className="space-y-6">
            {CHANGELOG_VERSIONS.map((rel, relIdx) => (
              <section
                key={rel.version}
                className={relIdx > 0 ? 'border-t border-ink/[0.08] pt-5' : ''}
              >
                <div className="flex items-center gap-2.5">
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-mono text-[0.6875rem] font-bold tabular-nums ${
                      relIdx === 0
                        ? 'bg-ink text-canvas'
                        : 'border border-ink/[0.16] text-ink/70'
                    }`}
                  >
                    v{rel.version}
                  </span>
                  {relIdx === 0 && (
                    <span className="text-[0.625rem] font-semibold uppercase tracking-[0.16em] text-ink/45">
                      Текущая
                    </span>
                  )}
                </div>
                <h3 className="mt-2 text-[0.8125rem] font-semibold text-ink/90">{rel.title}</h3>
                <ul className="mt-3 space-y-2.5">
                  {rel.items.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-3">
                      <span
                        className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-ink/75"
                        aria-hidden="true"
                      />
                      <div className="min-w-0 leading-relaxed">
                        <div className="text-[0.78rem] font-semibold text-ink">{item.title}</div>
                        <div className="mt-0.5 text-[0.71rem] text-ink/55">{item.desc}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-end border-t border-ink/[0.08] px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-ink px-5 py-1.5 text-xs font-semibold text-canvas transition hover:opacity-85"
          >
            Закрыть
          </button>
        </div>
      </div>
    </div>
  );
}
