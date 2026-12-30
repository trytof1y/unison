import { History, Sparkles, X } from 'lucide-react';
import { getLang, tr } from '../lib/i18n';

export interface WhatsNewHighlight {
  title: string;
  titleEn: string;
  desc: string;
  descEn: string;
}

export const CURRENT_APP_VERSION = '0.2.3';

export const CHANGELOG_VERSIONS: Array<{
  version: string;
  title: string;
  titleEn: string;
  items: WhatsNewHighlight[];
}> = [
  {
    version: '0.2.3',
    title: 'Крупный аудит Android и Android TV: скорость, звук, тексты и D-Pad',
    titleEn: 'Android & Android TV audit fixes: speed, audio, lyrics & D-Pad',
    items: [
      {
        title: 'Сохранение настроек, прокси, MediaSession и IME на Android',
        titleEn: 'Settings persistence, proxy, MediaSession & IME on Android',
        desc: 'Исправлено сохранение настроек и состояния плеера (PUT), прокси для YouTube и SOCKS5 с авторизацией, переключение треков Next/Prev из шторки и Bluetooth, учёт клавиатуры на Android 15 и корректная цепочка кнопки «Назад» со сворачиванием приложения.',
        descEn: 'Fixed PUT settings/state persistence, YouTube & authenticated SOCKS5 proxies, lockscreen/Bluetooth Next/Prev commands, Android 15 IME insets, and nested Back navigation with background minimize.',
      },
      {
        title: 'Тексты LRC, BLACK LIST, провайдеры и автообновления',
        titleEn: 'Synced LRC lyrics, BLACK LIST, providers & updater fixes',
        desc: 'Добавлены синхронизированные LRC-тексты Яндекс Музыки, исправлено отображение обычных текстов и переключателя источников, удаление и сортировка правил BLACK LIST, пагинация VK/Spotify, снят лимит 300 треков «Мне нравится», экспорт карточек-цитат в Галерею и фидбек «Моей волны».',
        descEn: 'Added signed Yandex Music LRC lyrics, fixed plain lyrics and source switcher contracts, BLACK LIST deletion and sorting, VK/Spotify pagination, removed the 300-track Liked cap, Gallery export for quote cards, and My Wave feedback.',
      },
      {
        title: 'Плавный интерфейс и полная навигация с пульта Android TV',
        titleEn: 'Smoother UI & full Android TV D-Pad navigation',
        desc: 'Убраны лаги за счёт паузы WebGL под шторками и отключения тяжёлого размытия в режимах «Минимум»/«Статика». На Android TV фокус переведён на стабильный атрибут data-tv-focused, открыт доступ к лайкам, меню, перемотке, громкости, графику АЧХ, источникам «Моей волны» и overscan-отступам.',
        descEn: 'Eliminated UI jank by pausing WebGL behind overlays and disabling heavy blur in Low/Static presets. On Android TV, switched focus tracking to data-tv-focused, unlocked track actions, seek/volume sliders, EQ editing & curve redraw, Wave source buttons, and overscan safe-area.',
      },
    ],
  },
  {
    version: '0.2.2',
    title: 'Полная локализация на английский и переключатель языка',
    titleEn: 'Full English localization & live language switcher',
    items: [
      {
        title: 'Переключение Русский / English в настройках',
        titleEn: 'Russian / English toggle in Settings',
        desc: 'Новый переключатель языка в Настройки → Интерфейс. Смена языка происходит мгновенно без перезапуска и сохраняется между сессиями.',
        descEn: 'New language selector in Settings → Appearance. Switching updates the interface immediately without restarting and persists across sessions.',
      },
      {
        title: 'Переведено всё приложение и системные окна',
        titleEn: 'Complete UI & native shell translation',
        desc: 'Локализованы все экраны, плеер, медиатека, настройки, статистика, тексты, модалки, палитра команд, история изменений и карточки платформ.',
        descEn: 'Every screen, player control, library, settings tab, stats, lyrics, modals, command palette, changelog, and provider label is fully translated.',
      },
      {
        title: 'Локализация трея, Discord RPC и нативных окон',
        titleEn: 'Tray menu, Discord RPC & native window localization',
        desc: 'Меню системного трея, заголовок окна, окна входа в аккаунты, статус «Слушает Unison» в Discord и сообщения установщика/аудиодвижка адаптируются под выбранный язык.',
        descEn: 'System tray menu, window title, sign-in windows, Discord Rich Presence status, installer metadata, and audio/updater errors follow the selected language.',
      },
      {
        title: 'Переведены ошибки движка (FastAPI)',
        titleEn: 'Localized backend engine errors',
        desc: 'Сообщения об ошибках поиска артистов, импорта плейлистов, стриминга и подключения аккаунтов возвращаются на выбранном языке.',
        descEn: 'Error messages for artist lookup, playlist import, streaming, and account linking are returned in the active language.',
      },
    ],
  },
  {
    version: '0.2.1',
    title: 'Нативный Rust-аудиодвижок, пресеты фона и вкладка «Обновления»',
    titleEn: 'Native Rust audio engine, background presets & Updates tab',
    items: [
      {
        title: 'Воспроизведение аудио и 10-полосный EQ на Rust (WASAPI)',
        titleEn: 'Rust audio playback & 10-band EQ (WASAPI)',
        desc: 'Прямой вывод звука через cpal/WASAPI, декодеры symphonia (MP3/AAC/FLAC/Ogg/WAV) и авто-fallback через ffmpeg (WebM/Opus/HLS).',
        descEn: 'Direct cpal/WASAPI output with symphonia decoders (MP3/AAC/FLAC/Ogg/WAV) and automatic ffmpeg fallback (WebM/Opus/HLS).',
      },
      {
        title: 'Усыпление WebView2 в трее и при сворачивании',
        titleEn: 'WebView2 suspension in tray & minimized mode',
        desc: 'Через 1.5 сек в фоне WebView2 переходит в TrySuspend — музыка продолжает играть на Rust при минимальной нагрузке на процессор.',
        descEn: 'After 1.5s hidden, WebView2 enters TrySuspend — audio keeps playing in Rust with minimal CPU usage.',
      },
      {
        title: 'Пресеты качества чёрной дыры и 10 FPS без фокуса',
        titleEn: 'Black hole quality presets & 10 FPS unfocused',
        desc: 'Режимы «Максимум / Баланс / Минимум / Статика» в Настройки → Интерфейс; в лёгких режимах отключается размытие окон, а в фокусе держится стабильные 30 FPS.',
        descEn: 'Max / Balanced / Low / Static presets in Settings → Appearance; lighter modes disable animated blur while focused mode stays at a steady 30 FPS.',
      },
      {
        title: 'Исправлена реакция на бас и оптимизирована мышь',
        titleEn: 'Fixed bass reactivity & hover optimization',
        desc: 'Реакция на бас работает сразу после запуска, Rust сам пушит энергию [sub, kick, mid] без IPC-спама, а наведение на центр не перерисовывает весь App.',
        descEn: 'Bass reactivity works immediately on launch, Rust pushes [sub, kick, mid] energy with zero IPC polling, and core hover avoids re-rendering App.',
      },
      {
        title: 'Отдельная вкладка «Обновления» и история патчей',
        titleEn: 'Dedicated Updates tab & patch history',
        desc: 'Автообновление, проверка релизов и окно «Последние изменения» со всеми прошлыми версиями; окно «Что нового» теперь показывается строго один раз после обновы.',
        descEn: 'Auto-update, release check, and Latest Changes changelog modal; What’s New now appears strictly once after each update.',
      },
      {
        title: 'Полировка модалок и свободный скролл текста',
        titleEn: 'Modal polish & free lyrics scrolling',
        desc: 'Скролл в модалках не крутит фон; синхронизированный текст можно свободно листать с автовозвратом к активной строке через 3.5 сек.',
        descEn: 'Scrolling inside modals no longer scrolls the background; synced lyrics can be scrolled freely with a 3.5s auto-return.',
      },
    ],
  },
  {
    version: '0.2.0',
    title: 'Иконки «Затмение», Discord RPC, SMTC, трей и палитра команд',
    titleEn: 'Eclipse icons, Discord RPC, SMTC, tray & command palette',
    items: [
      {
        title: 'Новые иконки «Затмение» (тёмная и светлая)',
        titleEn: 'New Eclipse icons (dark & light)',
        desc: 'Переключение стиля иконки окна, панели задач и системного трея прямо в Настройки → Интерфейс.',
        descEn: 'Switch window, taskbar, and tray icon style directly in Settings → Appearance.',
      },
      {
        title: 'Режим текста скроллом вверх и витрина с винилом',
        titleEn: 'Scroll-up lyrics focus & vinyl showcase',
        desc: 'Скролл вверх открывает текст. Если текста нет — обложка с вращающимся винилом и подложкой под метаданные.',
        descEn: 'Scroll up to enter lyrics focus. When lyrics are missing, displays cover art with a spinning vinyl disc and frosted metadata.',
      },
      {
        title: 'Discord Rich Presence и Windows SMTC',
        titleEn: 'Discord Rich Presence & Windows SMTC',
        desc: 'Статус «Слушает Unison» с обложкой и таймлайном во всех активных Discord, плюс управление из Win+A и медиа-клавиш.',
        descEn: 'Live Listening to Unison presence across all active Discord clients plus Win+A and hardware media key controls.',
      },
      {
        title: 'Системный трей, один экземпляр и глобальные хоткеи',
        titleEn: 'System tray, single instance & global hotkeys',
        desc: 'Кнопка ✕ прячет в трей, повторный клик по ярлыку разворачивает окно, глобальные хоткеи работают поверх игр.',
        descEn: 'Close hides to tray, relaunching restores the open window, and global hotkeys work over games.',
      },
      {
        title: 'Палитра команд (Ctrl+K), вкладка «Хоткеи» и таймер сна',
        titleEn: 'Command Palette (Ctrl+K), Hotkeys tab & sleep timer',
        desc: 'Мгновенный поиск команд и треков, живая запись сочетаний клавиш и таймер сна в меню «…» на плеере.',
        descEn: 'Instant command & track search, live shortcut recorder, and sleep timer in the player “…” menu.',
      },
      {
        title: 'Статистика, карточка-цитата и правила BLACK LIST',
        titleEn: 'Stats, Quote Cards & BLACK LIST rules',
        desc: 'Личная статистика прослушиваний, экспорт цитат в PNG 1080×1080, белый список и ручная привязка версий без цензуры.',
        descEn: 'Local listening stats, 1080×1080 PNG lyric cards, whitelist, and manual uncensored version pinning.',
      },
      {
        title: 'Автообновление и более чёткий текст',
        titleEn: 'Auto-update & crisper typography',
        desc: 'Фоновая проверка новых релизов на GitHub, карточка изменений после обновления и чёткое grayscale-сглаживание шрифтов.',
        descEn: 'Background GitHub release checks, post-update What’s New card, and crisp grayscale text rendering.',
      },
    ],
  },
  {
    version: '0.1.0',
    title: 'Первый публичный релиз на Rust / Tauri v2',
    titleEn: 'First public Rust / Tauri v2 release',
    items: [
      {
        title: 'Нативная оболочка Rust + Tauri v2 и стриминг-прокси',
        titleEn: 'Native Rust + Tauri v2 shell & streaming proxy',
        desc: 'Быстрая лёгкая оболочка с встроенным Rust аудио-прокси и LRU-кэшем на 256 МБ.',
        descEn: 'Lightweight native shell with an embedded Rust audio proxy and 256 MB LRU disk cache.',
      },
      {
        title: 'Мультиплатформенный поиск и плейлисты',
        titleEn: 'Cross-platform search & playlists',
        desc: 'Поддержка Яндекс Музыки, Spotify, SoundCloud, YouTube и VK Музыки (нестабильно) в едином интерфейсе.',
        descEn: 'Yandex Music, Spotify, SoundCloud, YouTube, and VK Music (unstable) in one unified interface.',
      },
      {
        title: 'Режим BLACK LIST и 7 источников текстов',
        titleEn: 'BLACK LIST mode & 7 lyrics sources',
        desc: 'Автозамена цензурированных треков с переключателем на плеере и автоподбор текстов с фолбэком на Genius.',
        descEn: 'Automatic uncensored track replacement toggle and multi-source lyrics lookup with Genius fallback.',
      },
      {
        title: 'Установщик Windows со встроенным ffmpeg',
        titleEn: 'Windows installer with bundled ffmpeg',
        desc: 'Полноценный установщик Unison-Setup и автопроверка обновлений на GitHub.',
        descEn: 'Full Unison-Setup installer and GitHub release auto-checker.',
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
  const isEn = getLang() === 'en';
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
      data-tv-scope="modal"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden overscroll-none bg-black/70 p-4 backdrop-blur-md"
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
                {tr('Что нового', "What's new")}
              </div>
              <h2 className="text-base font-bold tracking-tight tabular-nums">Unison v{version}</h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Закрыть', 'Close')}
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
                    <div className="text-[0.8125rem] font-semibold text-ink">
                      {isEn ? item.titleEn : item.title}
                    </div>
                    <div className="mt-0.5 text-[0.72rem] text-ink/55">
                      {isEn ? item.descEn : item.desc}
                    </div>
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
            <p className="text-xs text-ink/60">
              {tr('Улучшения стабильности, производительности и оформления.', 'Stability, performance, and visual improvements.')}
            </p>
          )}
        </div>

        <div className="flex items-center justify-end border-t border-ink/[0.08] px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-ink px-5 py-1.5 text-xs font-semibold text-canvas transition hover:opacity-85"
          >
            {tr('Отлично', 'Got it')}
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
  const isEn = getLang() === 'en';
  return (
    <div
      data-tv-scope="modal"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden overscroll-none bg-black/70 p-4 backdrop-blur-md"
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
                {tr('История обновлений', 'Update history')}
              </div>
              <h2 className="text-base font-bold tracking-tight">{tr('Последние изменения', 'Latest changes')}</h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Закрыть', 'Close')}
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
                      {tr('Текущая', 'Current')}
                    </span>
                  )}
                </div>
                <h3 className="mt-2 text-[0.8125rem] font-semibold text-ink/90">
                  {isEn ? rel.titleEn : rel.title}
                </h3>
                <ul className="mt-3 space-y-2.5">
                  {rel.items.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-3">
                      <span
                        className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-ink/75"
                        aria-hidden="true"
                      />
                      <div className="min-w-0 leading-relaxed">
                        <div className="text-[0.78rem] font-semibold text-ink">
                          {isEn ? item.titleEn : item.title}
                        </div>
                        <div className="mt-0.5 text-[0.71rem] text-ink/55">
                          {isEn ? item.descEn : item.desc}
                        </div>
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
            {tr('Закрыть', 'Close')}
          </button>
        </div>
      </div>
    </div>
  );
}
