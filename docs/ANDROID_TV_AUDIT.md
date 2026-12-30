# Полный аудит Android TV версии — Unison TV v0.2.2

> **Назначение документа:** техническое задание для исправляющего агента по Android TV flavor (`app.unison.tv`, `IS_TV = true`). Содержит все TV-специфичные баги (D-Pad навигация, фокус-трапы, пульт, 10-foot UI, overscan, производительность) плюс ссылку на общие Android-баги, которые также воспроизводятся на TV.

## 1. Контекст и среда проверки

- **Платформа:** Android TV flavor (`app.unison.tv`, `IS_TV = true`, `android.software.leanback required="true"`, `compileSdk = 35`, `targetSdk = 35`, `minSdk = 26`).
- **Сборка:** `release/tv/Unison-TV-0.2.2.apk` (пересборка: `.\scripts\android\build_android.ps1 -Flavor tv`).
- **Живое тестирование:** Android TV AVD `unison_tv_1080p` (`1280×720 @ 213dpi`, viewport `961×541 CSS px`, DPR `1.33`, `rootFontSize: 13.5px`, `data-platform="android-tv"`, `data-theme="dark"`), подключённый аккаунт Яндекс Музыка Плюс.
- **Инструменты проверки:** чтение TV-специфичных файлов (`android/app/src/tv/*`, `MainActivity.kt`, `src/lib/tvSpatialNav.ts`, `src/components/BlackHoleLauncher.tsx`, `PlayerBar.tsx`, `EqPanel.tsx`, `TrackList.tsx`, `src/index.css`, `src/lib/uiScale.ts`, `index.html`) + живой D-Pad прогон через WebView DevTools CDP, скриншоты, `dumpsys gfxinfo` и `dumpsys meminfo`.

> **Важно (общие Android-баги):** TV-версия использует ту же общую Kotlin-базу (`android/app/src/main/`) и React-интерфейс (`src/`), поэтому **все общие Android-баги из `docs/ANDROID_PHONE_AUDIT.md` (P0-1 `PUT /api/settings` & `/api/state`, P0-2 `plain_lyrics`/`sources`, P0-3 `proxy_scope` & SOCKS5 auth, P0-5 `MediaSession Next/Prev` & `toggle` vs `play_pause`, P1-1..P1-7 `original_uid`, сортировка BLACK LIST, `hasCachedLyrics`, `Kuwo` cleartext, последовательный поиск, лимит 300 треков Яндекса и т.д.) также полностью актуальны для Android TV и должны быть исправлены в первую очередь.** Ниже перечислены проблемы, **специфичные для Android TV**.

---

## 2. TV-P0 — Критические баги (ломают управление с пульта TV)

### [TV-P0-1] В списках треков (`TrackList`) с пульта TV невозможно лайкнуть трек и открыть меню `...`
- **Файлы:**
  - `src/components/TrackList.tsx:383-409`
  - `src/lib/tvSpatialNav.ts:22` (`isElementEffectivelyVisible`)
- **Суть проблемы:** На Android TV (`vw = 961px > 768px`) активны десктопные `md:*` классы. В `TrackList.tsx` кнопка лайка (`Heart`) и кнопка контекстного меню (`MoreHorizontal`) скрыты через `opacity-0 group-hover:opacity-100` (`md:opacity-0 group-hover:opacity-100`). На телевизоре нет курсора мыши, `:hover` никогда не срабатывает, их `opacity` всегда `0`, а `tvSpatialNav.ts:22` (`parseFloat(cs.opacity) < 0.05`) отфильтровывает их как невидимые.
- **Последствия:** Пользователь TV не может ни лайкнуть трек, ни добавить его в плейлист/очередь, ни открыть BLACK LIST правила из списка треков.
- **Как исправить:**
  - Для `html[data-platform='android-tv']` сделать кнопки лайка и `...` в `TrackList` видимыми (`opacity: 0.7` в покое и `1` при фокусе на строке/кнопке, или показывать их через `:focus-within`).
  - Дополнительно привязать кнопку пульта **`KEYCODE_MENU`** (см. `TV-P1-2`) к открытию контекстного меню для сфокусированной строки трека.

---

### [TV-P0-2] С пульта TV невозможно перематывать трек и регулировать громкость (`opacity: 0` у `<input type="range">`)
- **Файлы:**
  - `src/components/PlayerBar.tsx:161-171` (полоса перемотки), `src/components/PlayerBar.tsx:620-632` (ползунок громкости)
  - `src/lib/tvSpatialNav.ts:22, 198-209, 321-329`
- **Подтверждено живьём:**
  - В диагностике `TV DIAG`: `{"aria":"Позиция воспроизведения","opacity":"0","w":756}` и `{"aria":"Громкость","opacity":"0","w":103}`.
  - При открытии поповера громкости (`volOpen = true`) фокус попал только на кнопку `Mute` (`12×12px`), а на ползунок громкости перейти невозможно (`volFocus2 = Mute`).
  - Кроме того, даже если сделать ползунок перемотки фокусируемым, у него `step={250}` (0.25 сек!), и `adjustRangeInput` в `tvSpatialNav.ts:202` двигает его по `0.25` секунды за нажатие (120 нажатий для перемотки на 30 секунд!).
- **Как исправить:**
  - В `isElementEffectivelyVisible()` (`tvSpatialNav.ts`) сделать исключение для `input[type="range"]` (проверять видимость родителя, а не собственную `opacity` инпута) и подсвечивать родительский трек при `.tv-focused` (или добавить `focus-within` рамку на контейнер ползунка).
  - В `adjustRangeInput()`: если `max > 10000` (миллисекунды прогресс-бара), использовать шаг `5000` мс (5 сек) или `10000` мс (10 сек) вместо `step=250`.

---

### [TV-P0-3] Невозможно выбрать источник «Моей волны» с пульта + тяжёлый `PuddleRippleEffect` при нажатии OK
- **Файлы:**
  - `src/components/BlackHoleLauncher.tsx:861-891, 995-1064`
- **Подтверждено живьём:**
  - Все 6 кнопок выбора источника Волны (`Моя волна`, `Микс Unison`, `VK Микс`, `Spotify`, `YouTube`, `SoundCloud`) имеют `opacity: 0` и `pointer-events: none` (`"pe": "none"`), пока `hovered === false`. На TV без мыши `onMouseEnter` никогда не срабатывает, а `WaveStudioView` используется только на мобильных — **на Android TV переключить источник Волны с пульта невозможно**.
  - При нажатии OK на центральной кнопке с пульта (`e.clientX === 0, e.clientY === 0`), `getHitZone(0, 0, el)` всегда возвращает `'plasma'` (вместо `'core'`), и запускает `PuddleRippleEffect` — генерацию `160×100` PNG dataURL каждый кадр + SVG `feDisplacementMap` поверх всего DOM на 2.3 секунды, что вешает GPU телевизора.
- **Как исправить:**
  - На `isTvRuntime()`: раскрывать орбитальные кнопки источников Волны при фокусе (`onFocus` / `.tv-focused` внутри контейнера `BlackHoleLauncher`) или добавить на TV доступ к `WaveStudioView` / отдельной строке выбора источника;
  - На `isTvRuntime()` отключать `PuddleRippleEffect` (тяжёлый SVG-фильтр на весь экран) и корректно различать `Enter` с пульта без координат мыши.

---

### [TV-P0-4] Капкан фокуса, пропажа фокуса и пустой график АЧХ в Эквалайзере (`EqPanel`) на TV
- **Файлы:**
  - `src/components/EqPanel.tsx:540-565` (`data-eq-band-idx`), `src/components/EqPanel.tsx:55-235` (`drawGraph`)
  - `src/lib/tvSpatialNav.ts:276-283, 311-319`
- **Подтверждено живьём (скриншот `02_tv_eq_open.png` и лог `EQ ESCAPE TEST`):**
  1. **При открытии EQ фокус не переносится внутрь панели** (`EQ INITIAL FOCUS = "UNISON"` в шапке за панелью) — пока пользователь не нажмёт стрелку.
  2. **Капкан фокуса на полосах EQ:** при фокусе на полосе (`data-eq-band-idx="1"`, `64 Hz`), `tvSpatialNav.ts:311-319` безусловно перехватывает `ArrowUp` и `ArrowDown` (`return;`) для шага ±0.5 dB — **уйти D-Pad'ом вверх (к пресетам, Вкл/Выкл, Закрыть) или вниз (к Preamp/Балансу) невозможно**.
  3. **Пропажа фокуса после нажатия стрелки на полосе:** в живом тесте после `ArrowUp` на полосе `64 Hz` результат `EQ ESCAPE TEST` вернул `{"afterUp": null, "afterDown": null}` — класс `.tv-focused` полностью исчез с экрана!
  4. **Пустой график АЧХ (`02_tv_eq_open.png`):** область `<canvas>` в EQ-консоли отображается пустым чёрным прямоугольником (без сетки, кривой и точек). Причина: `EqPanel` постоянно смонтирован в DOM с `opacity-0` (`App.tsx:3912`), а при открытии `rightTab === 'eq'` `drawGraph` не перерисовывается с актуальными размерами или `data-theme`.
- **Как исправить:**
  - Ввести режим редактирования полосы по нажатию OK (`Enter` включает/выключает редактирование полосы с визуальным индикатором `↑↓`), чтобы в обычном режиме `ArrowUp`/`ArrowDown` свободно выходили из полос к пресетам и Preamp/Балансу.
  - Проверить, почему `.tv-focused` теряется при `unison-eq-step` (вероятно, `setFocused` вызывается без передобавления класса или перерендер затирает `className`? У `EqPanel` `className` вычисляется реактивно в React — если React перерендерит кнопку с обновлённым `className`, он **сотрёт императивно добавленный `el.classList.add('tv-focused')`**!! Это фундаментальная причина пропажи фокуса на ЛЮБОЙ реактивной кнопке!).
  - **Критическая первопричина потери `.tv-focused` по всему TV-приложению:** `tvSpatialNav.ts` добавляет класс через `el.classList.add('tv-focused')`, а при любом ре-рендере React элемента с динамическим `className` (кнопки EQ, табы, лайк, Play/Pause, переключатели в Настройках) React перезаписывает атрибут `class` и **стирает `tv-focused`**! Решение: использовать **`el.setAttribute('data-tv-focused', 'true')`** (который React никогда не трогает!) и стилизовать в CSS `[data-tv-focused='true']` вместо `.tv-focused`!
  - В `EqPanel.tsx`: перерисовывать `drawGraph()` через `ResizeObserver` и при изменении видимости (`rightTab === 'eq'`), а ещё лучше — не монтировать `EqPanel` пока `rightTab !== 'eq'`.

---

### [TV-P0-5] Медиатека на TV: потеря фокуса при открытии + сплющенная верхняя панель (`03_tv_library.png`)
- **Файлы:**
  - `src/components/LibraryView.tsx:180-340`
  - `src/App.tsx:4060-4065`, `src/lib/tvSpatialNav.ts:105-115, 255-285`
- **Подтверждено живьём (`03_tv_library.png` и `LIBRARY FOCUS === null`):**
  1. На скриншоте `03_tv_library.png` вся верхняя часть `LibraryView` («Избранное», «История», «ПЛЕЙЛИСТЫ / ТРЕКИ», иконки источников, поле фильтра, «Новый») **сильно сплющена по вертикали** (высота текста 3–4px), при этом сетка карточек плейлистов ниже нормальной высоты.
  2. Сразу после открытия Медиатеки `LIBRARY FOCUS === null` — ни один элемент в открытом листе не получил фокус автоматически (фокус пропал). Причина: `.player-tray` анимируется 660ms (`transition: transform 660ms`), а `scheduleSync()` срабатывает через `80ms`, когда элементы ещё за пределами viewport (`r.top > window.innerHeight`) или `opacity < 0.05`.
- **Как исправить:**
  - Найти и убрать причину вертикального сжатия верхнего блока в `LibraryView.tsx` на 960×540 TV (проверить `flex-1` / `min-h-0` / отсутствие `shrink-0` у верхних блоков внутри flex-контейнера).
  - В `tvSpatialNav.ts`: синхронизировать фокус после окончания перехода (`transitionend` на `[data-tv-scope]` или повторный `syncScope` через 350–450ms после смены `scope`), а также не отбрасывать кандидатов внутри скроллируемого `sheet` по `r.bottom`/`r.top` во время выезда шторки.

---

### [TV-P0-6] Кнопка `Back` на пульте: нельзя выйти из приложения + закрывает поиск/модалку вместо выхода из экранной клавиатуры
- **Файлы:**
  - `android/app/src/main/java/app/unison/player/MainActivity.kt:181-185`
  - `src/lib/tvSpatialNav.ts:457-463`
  - `src/App.tsx:2254-2294`
- **Суть проблемы:**
  1. При открытой экранной клавиатуре TV (`typingMode === true`) нажатие `Back` на пульте шлёт `unison-back`. `tvSpatialNav.ts:462` подписан на `unison-back` в bubble-фазе (без `capture: true` и без `stopImmediatePropagation()`), поэтому `App.tsx` успевает обработать `unison-back` раньше и закрывает сразу всю модалку/оверлей/поиск вместо того, чтобы просто выйти из `typingMode`.
  2. На корневом главном экране нажатие `Back` ничего не делает (`OnBackPressedCallback(true)` в `MainActivity.kt` безусловно поглощает событие) — пользователь не может выйти в лаунчер Android TV с пульта (нарушение требований Android TV / Leanback!).
- **Как исправить:**
  - Подписать `onNativeBack` в `tvSpatialNav.ts` с `{ capture: true }`: если `typingMode === true`, вызвать `exitTypingMode()`, `ev.stopImmediatePropagation()` и `ev.preventDefault()`.
  - На корневом экране при `unison-back` вызывать `UnisonAndroid.moveTaskToBack()` (или двойной Back для выхода с тостом «Нажмите ещё раз для выхода»).

---

## 3. TV-P1 — Высокий приоритет

### [TV-P1-1] Высокий Jank на TV (91.81% Janky frames, ~14 FPS) + тяжеловесный `MutationObserver`
- **Файлы:**
  - `src/lib/tvSpatialNav.ts:440-455`
  - `src/components/BlackHoleCanvas.tsx`
- **Подтверждено живьём (`dumpsys gfxinfo app.unison.tv`):**
  ```text
  Total frames rendered: 2675
  Janky frames: 2456 (91.81%)
  50th percentile: 69ms (~14 FPS)
  90th percentile: 105ms
  95th percentile: 121ms
  99th percentile: 200ms
  ```
- **Причины:**
  1. `tvSpatialNav.ts:440` вешает `MutationObserver` на весь `document.body` с `childList: true, subtree: true`. Любое обновление DOM (таймер трека, спиннер, прогресс, текст песни) каждые 80ms вызывает `syncScope()` → `getScopeCandidates()` → сотни синхронных `getBoundingClientRect()` и `getComputedStyle()` (forced synchronous layout!).
  2. `BlackHoleCanvas` продолжает крутить 9 960 WebGL-частиц даже когда поверх него открыта непрозрачная шторка Медиатеки, Настроек или Статистики (`trayStage > 0 || isOverlayView`).
- **Как исправить:**
  - В `tvSpatialNav.ts`: не дёргать `getScopeCandidates()` при каждом `childList` изменении, если `focusedEl` всё ещё в DOM и видим; делать дебаунс 180–250ms и проверять сначала только `scope` и `focusedEl`.
  - Ставить `BlackHoleCanvas` на паузу под полноэкранными окнами/шторками на TV; для `android-tv` снизить нагрузку WebGL (30 FPS cap + меньше частиц по умолчанию).

---

### [TV-P1-2] Необработанные кнопки TV-пульта (`KEYCODE_MENU`, `FAST_FORWARD`, `REWIND`, `BUTTON_B`)
- **Файлы:**
  - `android/app/src/main/java/app/unison/player/MainActivity.kt:211-251`
  - `src/lib/tvSpatialNav.ts:300-355`
- **Суть:**
  - `MainActivity.kt:244` перехватывает `KeyEvent.KEYCODE_MENU` и отправляет `unison-tv-key` с `key: "Menu"`, но `tvSpatialNav.ts` вообще не обрабатывает `"Menu"`.
  - Кнопки пульта `KEYCODE_MEDIA_FAST_FORWARD` / `KEYCODE_MEDIA_REWIND` (перемотка ±10с) и геймпада `KEYCODE_BUTTON_B` (Назад) не обрабатываются.
- **Фикс:**
  - В `tvSpatialNav.ts` на `key === 'Menu'` искать кнопку `[data-track-menu]` внутри ближайшей строки трека или кнопку `aria-label="Дополнительные действия"` в `PlayerBar` и открывать контекстное меню.
  - В `MainActivity.kt` добавить обработку `KEYCODE_MEDIA_FAST_FORWARD` / `KEYCODE_MEDIA_REWIND` (±10с seek) и `KEYCODE_BUTTON_B` (`unison-back`).

---

### [TV-P1-3] Нарушение TV Overscan safe-area (элементы шапки в 12–17px от краёв экрана)
- **Файлы:**
  - `src/index.css:756-770`, `src/App.tsx` (header / footer)
- **Подтверждено живьём (`TV DIAG`):**
  - `overscanViolationsCount: 3` при 3% пороге (стандарт Android TV Leanback — 5%: `48px` слева/справа и `27px` сверху/снизу на 960×540):
    - `UNISON`: `left: 17px, top: 12px`
    - `Статистика`: `top: 13px`
    - `Настройки`: `right: 945px` (16px от правого края `961px`), `top: 13px`.
- **Фикс:** Для `html[data-platform='android-tv']` добавить внешний safe-padding (минимум `padding: 1.5rem 2.25rem` или `3%` по периметру) на корневой контейнер приложения, чтобы на реальных телевизорах с включённым overscan шапка и плеер не обрезались.

---

### [TV-P1-4] Проблемы OAuth-авторизации на Android TV
- **Файлы:** `android/app/src/main/java/app/unison/player/MainActivity.kt:279-480`
- **Суть:** На TV авторизация в Яндекс/VK открывает обычный десктопный WebView (`openAuthDialog`), где навигация D-Pad'ом по веб-формам крайне нестабильна, при закрытии диалога не шлётся `status: "cancelled"`, и остаётся утечка второго `WebView` (`removeView` перед `destroy()`).
- **Фикс:** Как минимум исправить `cancelled` и `removeView`, добавить в `topBar` подсказку для TV-пульта (и при возможности добавить вход по QR-коду / device-flow или ввод короткого кода, чтобы не мучить пользователя вводом пароля с пульта TV).

---

## 4. TV-P2 — Средний приоритет (полировка 10-foot UI)

### [TV-P2-1] Конфликт `font-size` для Android TV (`9px` в CSS vs `13.5px` в JS)
- **Файлы:** `src/index.css:760-771`, `index.html:32-36`, `src/lib/uiScale.ts:36-41`
- **Суть:** `src/index.css:760` задаёт `html[data-platform='android-tv'] { font-size: 9px; }`, а `index.html` и `uiScale.ts` сразу перебивают его inline-стилем `13.5px` (`(960/1920)*27`). Правило в `index.css` мёртвое и вводит в заблуждение (а до выполнения JS вызывает скачок масштаба).
- **Фикс:** Оставить один источник истины для TV-масштаба (в `index.html` + `uiScale.ts`) и убрать конфликтующие `font-size: 9px` / `16px` из `src/index.css`.

### [TV-P2-2] Избыточные фокусируемые элементы в строках `TrackList` и мелкий target Mute (`12×12px`)
- **Файлы:** `src/components/TrackList.tsx:213-370`, `src/components/PlayerBar.tsx:603-610`, `src/lib/tvSpatialNav.ts:249`
- **Суть:**
  1. В каждой строке `TrackList` на TV фокусируются отдельно кнопка Play (`1`), кнопка названия трека (открывает альбом) и кнопка каждого артиста — при навигации Вправо/Влево фокус прыгает по 3–4 точкам в одной строке, а нажимая OK на названии трека пользователь неожиданно попадает в альбом вместо воспроизведения трека. На TV лучше делать фокусируемой саму строку (OK = Play, Menu = контекстное меню с «Открыть альбом / артиста / Лайк / В плейлист»).
  2. Кнопка Mute внутри поповера громкости (`PlayerBar.tsx:603`) имеет размер всего `12×12px` (`rect: { w: 12, h: 12 }`) — на TV-экране с 3 метров фокусное кольцо вокруг неё выглядит слишком мелким.
  3. В `tvSpatialNav.ts:249` `scrollIntoView({ behavior: 'smooth' })` при быстром удержании `ArrowDown` на длинных списках (300 треков в «Мне нравится») не успевает прокручивать экран — для `repeat === true` лучше использовать `behavior: 'auto'` (мгновенный скролл).

---

## 5. Чеклист верификации Android TV после исправлений

После внесения фиксов (включая общие Android-фиксы из `docs/ANDROID_PHONE_AUDIT.md`) пересобрать `.\scripts\android\build_android.ps1 -Flavor tv`, установить на `unison_tv_1080p` и проверить:
1. Замена `.tv-focused` на `data-tv-focused="true"` — фокус **никогда** не исчезает при клике/ре-рендере кнопок (EQ, Play/Pause, лайк, переключатели в Настройках).
2. В `TrackList` с пульта TV можно воспроизвести трек, поставить лайк и открыть меню `...` (в том числе по `KEYCODE_MENU`).
3. В `PlayerBar` с пульта TV можно сфокусировать и двигать полосу перемотки (шаг 5–10с) и ползунок громкости.
4. В `EqPanel` график АЧХ рисуется при открытии, фокус переходит внутрь EQ, а из полос `32..16k` можно свободно уходить вверх и вниз.
5. В `LibraryView` верхняя панель не сплющена, и при открытии Медиатеки фокус автоматически ставится на первый элемент.
6. В `BlackHoleLauncher` с пульта TV можно переключать источники Моей волны и запускать волну без лагающего `PuddleRippleEffect`.
7. Кнопка `Back` в режиме ввода текста закрывает только клавиатуру, а на главном экране сворачивает/выходит из приложения в лаунчер Android TV.
8. `dumpsys gfxinfo app.unison.tv` показывает резкое снижение jank (цель `< 16–20ms` медиана), а шапка и плеер вписываются в 5% overscan safe-area.
