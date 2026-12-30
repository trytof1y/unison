# Полный аудит Android-версии (телефон) — Unison v0.2.2

> **Назначение документа:** техническое задание для исправляющего агента. Содержит все выявленные баги, контрактные несовпадения, проблемы производительности, нативной интеграции Android и мобильного UI/UX, обнаруженные при полном аудите кода (`android/` + `src/`) и живом тестировании на эмуляторе.

## 1. Контекст и среда проверки

- **Платформа:** Android Phone flavor (`app.unison.player`, `IS_TV = false`, `compileSdk = 35`, `targetSdk = 35`, `minSdk = 26`).
- **Живое тестирование:** Android 15 (API 35, Pixel 7 AVD `unison_phone_api35`, `1080×2400 @ 420dpi`, viewport `412×915 CSS px`, DPR `2.625`), подключённый аккаунт Яндекс Музыка Плюс.
- **Инструменты проверки:** чтение всех 16 Kotlin-файлов, манифестов/ресурсов и мобильных React/TS/CSS модулей + живые запросы к `LocalServer` (`127.0.0.1:41731`), Chrome DevTools Protocol (`webview_devtools_remote`), `dumpsys gfxinfo`, `dumpsys meminfo`, `dumpsys media_session`, `dumpsys notification`, визуальный осмотр 18+ скриншотов.
- **Важно про сборку:** текущий `release/android/Unison-Android-0.2.2.apk` собран раньше последних незакоммиченных правок в `src/` (например, скрытие «Хоткеев» и подсказки Zapret через `!isAndroid` уже есть в `src/components/SettingsView.tsx`, но отсутствовало в старом APK). После внесения исправлений обязательно пересобрать APK через `.\scripts\android\build_android.ps1 -Flavor phone`.

---

## 2. P0 — Критические баги (ломают базовый функционал)

### [P0-1] Настройки и состояние плеера НЕ сохраняются на Android (`PUT` тело всегда пустое)
- **Файлы:**
  - `android/app/src/main/java/app/unison/player/LocalServer.kt:79-101` (`readBody`)
  - `android/app/src/main/java/app/unison/player/LocalServer.kt:656-672` (`/api/settings`, `/api/state`)
  - `src/lib/api.ts:348-352` (`saveSettings`, `saveUiState`)
- **Суть проблемы:** Фронтенд отправляет `PUT /api/settings` и `PUT /api/state`. В `LocalServer.readBody()` специальная обработка сделана только для `Method.PATCH`, а для `Method.PUT` вызывается `session.parseBody(map)` и возвращается `map["postData"] ?: ""`. В **NanoHTTPD 2.3.1** при `Method.PUT` тело запроса записывается во временный файл, а путь к нему кладётся в `map["content"]` — поле `map["postData"]` всегда `null`! В итоге `readBody()` возвращает `""`, `gson.fromJson` возвращает `null`, и сохраняется `emptyMap()`.
- **Подтверждено живьём:** `PUT /api/settings` с `{"volume":0.77,"bh_quality":"balanced"}` вернул неизменённые `volume=0.85, bh_quality=low`. После перезапуска приложения все настройки (тема, язык, EQ, прокси, качество, BLACK LIST) и очередь воспроизведения сбрасываются.
- **Как исправить:** В `LocalServer.readBody()` для `Method.PUT` (как и для `Method.PATCH`, или читая файл из `map["content"]` с последующим удалением, либо читая `session.inputStream` по `content-length` для обоих `PATCH` и `PUT`) корректно извлекать UTF-8 тело запроса.

---

### [P0-2] Обычные тексты песен отображаются пустыми + сломан переключатель источников текстов
- **Файлы:**
  - `android/app/src/main/java/app/unison/player/Models.kt:150-166` (`LyricsSourceInfo`, `LyricsResult`)
  - `android/app/src/main/java/app/unison/player/LyricsEngine.kt:175-256`
  - `android/app/src/main/java/app/unison/player/LocalServer.kt:541-547`
  - `src/types/index.ts:127-142`, `src/components/LyricsPanel.tsx:73,90,161`, `src/components/QuoteCardModal.tsx:24`
- **Суть проблемы:** Полное несовпадение имён JSON-полей между Android-бэкендом и React-фронтендом:
  - `LyricsResult`: Kotlin отдаёт `plain_text` и `available_sources`, а React читает **`plain_lyrics`** и **`sources`**.
  - `LyricsSourceInfo`: Kotlin отдаёт `name`, а React читает **`label`** (и ожидает `synced?: boolean | null`).
- **Подтверждено живьём:** `GET /api/lyrics` вернул ключи `available_sources, found, genius_url, lines, synced` — поля `plain_lyrics` и `sources` отсутствуют (`undefined`).
- **Последствия:** Все несинхронизированные тексты (Яндекс Музыка, Lyrics.ovh, пользовательский Genius) отображаются пустыми даже при `found: true`; `LyricsSourceSwitcher` вообще не рендерится; «Карточка-цитата» для обычных текстов пуста.
- **Как исправить:** Привести `Models.kt`, `LyricsEngine.kt` и `LocalServer.kt` в точное соответствие с `src/types/index.ts`:
  - `plain_lyrics` вместо `plain_text` (можно временно или напрямую переименовать, проверив все ссылки в Kotlin);
  - `sources` вместо `available_sources`;
  - в `LyricsSourceInfo` использовать `label` и `synced: Boolean?`.

---

### [P0-3] Прокси полностью сломан для YouTube (`youtube`, `youtube_soundcloud`) и SOCKS5 с паролем
- **Файлы:**
  - `android/app/src/main/java/app/unison/player/ProxySupport.kt:18,26,38-44,67-96`
  - `android/app/src/main/java/app/unison/player/UnisonDb.kt:115`
  - `src/components/SettingsView.tsx:1110-1118`
- **Суть проблемы:**
  1. `SettingsView.tsx` сохраняет `proxy_scope` со значениями: `'soundcloud'`, `'youtube'`, `'youtube_soundcloud'`, `'foreign'`, `'all'`. Но `ProxySupport.shouldProxy()` проверяет только `"all"`, `"foreign"`, `"soundcloud_only"`, а всё остальное отправляет в `else -> service == "soundcloud"`. В результате режимы **«Только YT»** и **«YT + SC»** вообще не проксируют YouTube!
  2. **SOCKS5 с авторизацией (`user:pass@host:port`) не работает:** `OkHttpClient.proxyAuthenticator` срабатывает только на HTTP `407 Proxy Authentication Required`, а для `Proxy.Type.SOCKS` JVM использует `java.net.Authenticator`.
  3. **`socks5h://` резолвит DNS локально:** `InetSocketAddress(host, port)` вызывает DNS lookup на клиенте; для `socks5h` нужен `InetSocketAddress.createUnresolved(host, port)`.
- **Как исправить:**
  - Обновить `shouldProxy(service)` и дефолт в `UnisonDb.kt`: поддержать все 5 значений (`"soundcloud"` / `"soundcloud_only"`, `"youtube"`, `"youtube_soundcloud"`, `"foreign"`, `"all"`).
  - Для SOCKS5 с логином/паролем регистрировать `java.net.Authenticator.setDefault(...)` (с проверкой `requestorType == RequestorType.PROXY`) и использовать `InetSocketAddress.createUnresolved` для `socks5h`.

---

### [P0-4] Критические лаги UI на Android — 100% Janky frames (~4 FPS)
- **Файлы:**
  - `src/components/BlackHoleCanvas.tsx:46-57` (и основной rAF-цикл)
  - `src/index.css:187-212, 622-737`
- **Подтверждено живьём (`dumpsys gfxinfo app.unison.player`):**
  ```text
  Total frames rendered: 1592
  Janky frames: 1592 (100.00%)
  50th percentile: 250ms  (~4 FPS)
  90th percentile: 500ms
  95th percentile: 600ms
  99th percentile: 1200ms
  Number Slow UI thread: 1592
  Number Slow issue draw commands: 1592
  ```
- **Причины:**
  1. В `src/index.css:187` отключение `backdrop-filter` для `bh_quality='low'` и `'static'` завёрнуто в `@media (min-width: 769px)`, а в мобильном блоке (`@media (max-width: 768px)`) везде принудительно выставлено `backdrop-filter: blur(34px) saturate(145%) !important` (на `.player-tray-sheet`, `.mobile-header-glass`, `.mobile-glass-fullscreen`, `.mobile-glass-drawer`, `.mobile-glass-capsule`, `.mobile-glass-surface`, `.search-morph.is-active`). Многопроходный Gaussian blur 34px поверх постоянно перерисовывающегося WebGL-канваса убивает мобильный GPU/композитор.
  2. `BlackHoleCanvas` даже при дефолтном `bh_quality = 'low'` рендерит **9 960 WebGL-частиц + полноэкранный фрагментный шейдер каждый кадр**, и **не ставит рендер на паузу**, когда экран полностью перекрыт шторкой Медиатеки (`trayStage > 0`), Настройками/Статистикой (`isOverlayView`) или `MobilePlayerSheet` (`mobilePlayerOpen`).
- **Как исправить:**
  - Ставить WebGL-рендер `BlackHoleCanvas` на паузу (останавливать `requestAnimationFrame`), когда `trayStage > 0 || isOverlayView || mobilePlayerOpen` (полностью перекрыт), и возобновлять при возврате на главный экран.
  - На Android/мобильных уважать `bh_quality='low'` и `'static'`: в `low`/`static` отключать `backdrop-filter` (заменять на плотную матовую подложку `rgb(var(--color-canvas) / 0.94)`), а в `balanced`/`max` уменьшить радиус blur до `12–16px` и не вешать `backdrop-filter` на десятки вложенных карточек `.mobile-glass-surface` внутри скроллящихся списков.
  - Для Android-телефона в пресете `low` дополнительно ограничить FPS `BlackHoleCanvas` до 30fps и снизить число частиц (например, 2000+2000+600).

---

### [P0-5] Не работают MediaSession Next/Prev (шторка, lockscreen, Bluetooth) и аппаратная кнопка Play/Pause; `updateMetadata` пропускается во время игры
- **Файлы:**
  - `android/app/src/main/java/app/unison/player/PlaybackService.kt:34, 173-180, 349-364`
  - `android/app/src/main/java/app/unison/player/MainActivity.kt:211-235`
  - `src/App.tsx:2090-2104`
- **Суть проблемы:**
  1. `PlaybackService` передаёт в `MediaSession.Builder(this, player)` голый `ExoPlayer` с **одним** `MediaItem` (`player.setMediaItem(item, start)`). Кнопки Next / Prev в системной шторке, на экране блокировки, на Bluetooth-гарнитуре и в Android Auto не работают, потому что `ForwardingPlayer` с `COMMAND_SEEK_TO_NEXT`/`COMMAND_SEEK_TO_PREVIOUS` не реализован, а `PlaybackService.onMediaActionCallback` **нигде в `PlaybackService.kt` вообще не вызывается**!
  2. `MainActivity.dispatchKeyEvent()` на `KEYCODE_MEDIA_PLAY_PAUSE` шлёт `emitJs("unison-media-action", "toggle")`, а `App.tsx:2093` слушает **`"play_pause"`** (и вообще не обрабатывает `"stop"`). Из-за опечатки аппаратная кнопка Play/Pause не работает.
  3. `PlaybackService.updateMetadata()` содержит `if (player.playbackState == Player.STATE_IDLE || player.isPlaying) return@post` — если трек уже начал играть, обновление метаданных/обложки в системном уведомлении молча игнорируется.
- **Как исправить:**
  - Обернуть `player` для `MediaSession` в `ForwardingPlayer`: добавить `COMMAND_SEEK_TO_NEXT`, `COMMAND_SEEK_TO_NEXT_MEDIA_ITEM`, `COMMAND_SEEK_TO_PREVIOUS`, `COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM` в `getAvailableCommands()`, вернуть `true` из `hasNextMediaItem()` / `hasPreviousMediaItem()`, и в `seekToNext()` / `seekToPrevious()` вызывать `onMediaActionCallback?.invoke("next" / "prev")`.
  - В `MainActivity.kt` заменить `"toggle"` на `"play_pause"` (или в `App.tsx` принимать и `"toggle"`, и `"play_pause"`, плюс `"stop"`).
  - Передавать метаданные (`title`, `artist`, `album`, `artworkUrl`) либо сразу в `audioLoad(...)`, либо обновлять их в `ForwardingPlayer.getMediaMetadata()` + вызывать `player.replaceMediaItem` / `mediaSession.setCustomLayout` без прерывания буфера (в Media3 1.5 `setMediaMetadata` на `ForwardingPlayer` + `Player.EVENT_MEDIA_METADATA_CHANGED` обновляет уведомление мгновенно без пересоздания стрима).

---

### [P0-6] Клавиатура на Android 15 (targetSdk 35) перекрывает поля ввода (IME insets не обработаны)
- **Файлы:**
  - `android/app/src/main/java/app/unison/player/MainActivity.kt:59, 154-169`
  - `android/app/src/phone/AndroidManifest.xml:8` (`android:windowSoftInputMode="adjustResize"`)
- **Суть проблемы:** При `WindowCompat.setDecorFitsSystemWindows(window, false)` (и на Android 15 с `targetSdk = 35` по умолчанию) флаг `adjustResize` перестаёт автоматически сжимать `WebView`. В `ViewCompat.setOnApplyWindowInsetsListener` считываются только `statusBars`, `displayCutout` и `navigationBars`, а `WindowInsetsCompat.Type.ime()` игнорируется. При фокусе на полях ввода в нижней части экрана (настройки прокси, ручной ввод токенов, создание плейлиста, диалог Genius) клавиатура закрывает инпуты и кнопки.
- **Как исправить:** В `setOnApplyWindowInsetsListener` читать `val imeBottom = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom` и либо задавать `v.setPadding(0, 0, 0, imeBottom)` на `WebView` (когда клавиатура открыта), либо прокидывать `--ime-bottom` в CSS и корректно прокручивать активный инпут в видимую область.

---

### [P0-7] Системная кнопка/жест «Назад» ломает вложенную навигацию и не позволяет выйти из приложения
- **Файлы:**
  - `android/app/src/main/java/app/unison/player/MainActivity.kt:181-185`
  - `src/App.tsx:2254-2294`
  - `src/components/SettingsView.tsx:279-285`
  - `src/components/MobilePlayerSheet.tsx:100-108`
- **Подтверждено живьём:**
  1. Нажатие «Назад» при открытой очереди (`queueOpen`) внутри `MobilePlayerSheet` закрыло **весь плеер** (`{"sheetStillOpen":false}`), вместо того чтобы закрыть только шторку очереди. То же происходит при открытом меню `...` (`menuOpen`) или вкладках `lyrics`/`eq`.
  2. Нажатие «Назад» внутри подраздела Настроек («Сеть и прокси», `mobileInDetail === true`) закрыло **все Настройки целиком** (`{"inSettings":false}`), вместо возврата к списку разделов Настроек.
  3. На корневом главном экране `onBack` в `App.tsx` ничего не делает, а `MainActivity` безусловно перехватывает `OnBackPressedCallback(true)` — **пользователь вообще не может свернуть приложение системной кнопкой/жестом «Назад»**.
- **Как исправить:**
  - В `MobilePlayerSheet` и `SettingsView` подписаться на `unison-back` с `capture: true` (как уже сделано в `ContextMenu.tsx` и `PlayerBar.tsx`):
    - `MobilePlayerSheet`: закрывать по цепочке `menuPage !== 'main'` → `menuOpen` → `queueOpen` → `tab !== 'cover'` → и только потом позволить `App.tsx` закрыть сам плеер.
    - `SettingsView`: если `mobileInDetail === true` (и ширина ≤ 768px), перехватить событие (`stopImmediatePropagation()`) и вернуть `setMobileInDetail(false)`.
  - В `App.tsx`: если `onBack` не нашёл ничего, что нужно закрыть (пользователь на корневом главном экране), вызвать нативный метод `UnisonAndroid.moveTaskToBack()` (добавить в `UnisonJsBridge`: `runOnUiThread { moveTaskToBack(true) }`) — это свернёт приложение без остановки фонового воспроизведения!

---

## 3. P1 — Высокий приоритет (сломанные фичи и серьёзные API/UX баги)

### [P1-1] Невозможно удалить правила BLACK LIST на Android (`uid` vs `original_uid`)
- **Файлы:** `android/app/src/main/java/app/unison/player/UnisonDb.kt:600-665`, `src/components/SettingsView.tsx:1203-1244`, `src/types/index.ts:212-219`
- **Суть:** `UnisonDb.getBlacklistRules()` и `saveBlacklistRule()` возвращают поле `"uid"` и `"updated_at"`, а фронтенд ждёт `"original_uid"` и `"created_at"`. При нажатии на корзину в Настройках → BLACK LIST отправляется `DELETE /api/blacklist/rules/undefined`.
- **Фикс:** Возвращать `"original_uid"` (можно вместе с `"uid"`) и `"created_at"` в `UnisonDb.kt`.

### [P1-2] Кандидаты BLACK LIST не сортируются по релевантности (`Double as? Int`)
- **Файлы:** `android/app/src/main/java/app/unison/player/LocalServer.kt:599-605`
- **Суть:** В `cands` кладётся `"score" to (Math.round(score).toDouble() / 100.0)` (`Double`), а на следующей строке: `cands.sortByDescending { (it["score"] as? Int) ?: 0 }`. Приведение `Double as? Int` всегда `null` → `0`, сортировка не работает.
- **Фикс:** Заменить на `(it["score"] as? Number)?.toDouble() ?: 0.0`.

### [P1-3] Бейджи наличия текстов в списках треков не работают
- **Файлы:** `android/app/src/main/java/app/unison/player/UnisonDb.kt:587-600`, `LocalServer.kt:564-573`, `src/types/index.ts:144-147`, `src/components/TrackList.tsx:314-316`
- **Суть:**
  1. `UnisonDb.hasCachedLyrics()` ищет `WHERE cache_key LIKE "$uid:%"`, но `LyricsEngine.kt:190` сохраняет ключи с префиксом `v4:$uid:...` — совпадений никогда нет.
  2. `/api/lyrics/check-batch` возвращает `Map<String, String>` (`"synced"/"plain"/"unknown"`), а `TrackList` ожидает `{ has_lyrics: boolean, has_sync_lyrics: boolean }`.
- **Фикс:** Искать `LIKE "v4:$uid:%"` и возвращать `mapOf("has_lyrics" to ..., "has_sync_lyrics" to ...)`.

### [P1-4] Проблемы провайдеров текстов (Kuwo cleartext, Lyrics.ovh `+`, Yandex без LRC)
- **Файлы:** `android/app/src/main/java/app/unison/player/LyricsEngine.kt:423,468`, `YandexProvider.kt:308-317`, `android/app/src/main/res/xml/network_security_config.xml`
- **Суть:**
  1. `fetchKuwo()` стучится по `http://search.kuwo.cn/...` (cleartext HTTP), но `network_security_config.xml` разрешает HTTP только для `127.0.0.1`/`localhost` → OkHttp всегда падает с `CLEARTEXT communication not permitted`.
  2. `fetchLyricsOvh()` кодирует path-сегменты через `URLEncoder.encode` (пробел → `+` вместо `%20`).
  3. `YandexProvider.getLyrics()` берёт только старый `supplement -> fullLyrics` (plain text), хотя в описании провайдера заявлены синхронизированные тексты LRC (нужно портировать `/tracks/{id}/lyrics` с HMAC-SHA256 подписью из ПК-движка).
- **Фикс:** Перевести Kuwo на `https://` (или убрать, если HTTPS не поддерживается); для `lyrics.ovh` заменять `+` на `%20`; добавить LRC-загрузку в `YandexProvider.getLyrics()`.

### [P1-5] Рассинхрон ключей настроек и UI state между `UnisonDb.kt` и фронтендом
- **Файлы:** `android/app/src/main/java/app/unison/player/UnisonDb.kt:101-162`, `LocalServer.kt:525`, `src/types/index.ts:149-210`, `src/App.tsx:171-194`
- **Суть:** Разные имена ключей приводят к тому, что настройки на Android не применяются:
  - `lyrics_sources` (Kotlin `UnisonDb`/`LocalServer`) vs `lyrics_priority` (React `SettingsView`) → перестановка источников текстов в UI игнорируется;
  - `blacklist_mode` (Kotlin) vs `auto_replace_censored` (React);
  - `auto_update_enabled` (Kotlin) vs `auto_update` (React);
  - `repeat_mode` (Kotlin `UnisonDb.getUiState`) vs `repeat: boolean` (React `UiStatePayload`).
- **Фикс:** Унифицировать все ключи в `UnisonDb.kt` и `LocalServer.kt` строго по `src/types/index.ts`.

### [P1-6] Проблемы OAuth-авторизации и утечка WebView
- **Файлы:** `android/app/src/main/java/app/unison/player/MainActivity.kt:279-480`, `LocalServer.kt:176-253`, `src/components/AccountsView.tsx:167-215`
- **Суть:**
  1. При закрытии `authDialog` кнопкой «Закрыть» или «Назад» не отправляется событие `unison:account-auth` со `status: "cancelled"` → кнопка в `AccountsView` зависает в состоянии «Ожидаем вход…» со спиннером.
  2. В `tryFinishWithUrl()` нет обработки `provider == "youtube"` — окно YouTube Music открывается, но завершить вход невозможно.
  3. `AccountsView` для Spotify вызывает `POST /api/accounts/spotify/oauth-start`, которого нет в `LocalServer.kt` (возвращает 404).
  4. На Android 15 (edge-to-edge) `topBar` в `authDialog` не учитывает `statusBars`/`displayCutout` insets и залезает под статус-бар/вырез камеры.
  5. **Подтверждено живьём (`dumpsys meminfo`):** `WebViews: 2` после закрытия OAuth-диалога — в `setOnDismissListener` вызывается `loginWeb.destroy()` без предварительного `rootLayout.removeView(loginWeb)` и `loginWeb.stopLoading()`.
- **Фикс:** В `setOnDismissListener` проверять `!handledToken.get()` и слать `status: "cancelled"`, удалять `loginWeb` из `rootLayout` перед `destroy()`; добавить insets padding на `topBar` диалога; реализовать или скрыть неподдерживаемый one-click OAuth для Spotify/YouTube на Android.

### [P1-7] Проблемы поиска и пагинации
- **Файлы:** `android/app/src/main/java/app/unison/player/LocalServer.kt:359-409`, `Models.kt:139-145`, `YandexProvider.kt:233-246`, `NewPipeProviders.kt:71-80`
- **Суть:**
  1. `GET /api/search` опрашивает провайдеров **последовательно** (`provs.map { ... }`). При недоступности YouTube/SoundCloud без прокси запрос висит 25–50+ секунд (**подтверждено таймаутом 25с в живом тесте**).
  2. `GET /api/search/stream` (SSE) итерирует `for (f in futures) f.get()` в фиксированном порядке списка вместо `ExecutorCompletionService`, поэтому быстрые результаты блокируются ожиданием более раннего медленного провайдера.
  3. `SearchResponse` в `Models.kt` отдаёт `results` и `merged`, а `src/types/index.ts` ждёт `by_provider` и `tracks`.
  4. `YandexProvider.getArtistTracks()` не возвращает `next_offset` (React ждёт `next_offset` для пагинации) и игнорирует параметр `kind` (`popular`/`recent`).
  5. `NewPipeEngine.search()` не поддерживает `offset` — при подгрузке следующей страницы возвращает те же треки.
- **Фикс:** Параллелить `/api/search` через пул потоков с разумным per-provider таймаутом; перевести `/api/search/stream` на `ExecutorCompletionService`; вернуть `next_offset` в `getArtistTracks` и `has_more = false` для `NewPipeEngine` при `offset > 0`.

### [P1-8] «Моя волна» (`WaveStudioView`): не проверяется авторизация Яндекса + не отправляется фидбек
- **Файлы:** `src/components/WaveStudioView.tsx:46-48, 154-156`, `LocalServer.kt:635-652`
- **Суть:** `needsAuth` проверяет только `spotify` и `vk`, но **не `yandex`**. Без подключённого Яндекса нажатие Play на «Яндекс · Моя волна» вызывает `getRecommendations('yandex')`, `LocalServer` глотает 401 через `getOrDefault(emptyList())`, и ничего не происходит. Кроме того, `POST /api/recommendations/feedback` — заглушка, фидбек в Яндекс API не уходит.
- **Фикс:** Добавить `selectedSource === 'yandex'` в `needsAuth` и `locked` (и возвращать понятную ошибку 401 вместо пустого списка, если токен отсутствует); реализовать отправку фидбека в `YandexProvider` (`/rotor/station/user:onyourwave/feedback`).

### [P1-9] «Карточка-цитата» (`QuoteCardModal`): кнопка «Сохранить PNG» не работает в Android WebView
- **Файлы:** `src/components/QuoteCardModal.tsx:166-195`, `MainActivity.kt`
- **Суть:** `<a href="data:image/png;base64,..." download="...">` + `a.click()` в Android WebView без `DownloadListener` ничего не сохраняет, но UI показывает тост «Карточка-цитата сохранена». `navigator.clipboard.write` с `image/png` в WebView на `http://127.0.0.1` также недоступен.
- **Фикс:** Добавить метод `saveImageToGallery(base64Png: String, filename: String)` (или `shareImage`) в `UnisonJsBridge` через `MediaStore.Images` / `FileProvider` + `Intent.ACTION_SEND`, и вызывать его из `QuoteCardModal` на Android.

### [P1-10] `ImportView` на Android: нет кнопки закрытия, обещан неподдерживаемый Spotify, игнорируется `target_provider`
- **Файлы:** `src/components/ImportView.tsx:43-53,139`, `LocalServer.kt:492-511`
- **Суть:** На телефоне у `ImportView` нет кнопки `X` в шапке (в отличие от `SettingsView`/`StatsView`); `LocalServer.kt` не поддерживает ссылки Spotify, игнорирует `target_provider` и не возвращает `unmatched_count` (в UI отображается пустота после «Без пары:»).
- **Фикс:** Добавить мобильную шапку с `onClose`, вернуть `unmatched_count = 0` (или реальный счётчик при матчинге по `target_provider`), либо скрыть/пометить неподдерживаемые опции на Android.

### [P1-11] Автообновление APK: нет проверки разрешения на установку + игнорируется прокси
- **Файлы:** `android/app/src/main/java/app/unison/player/MainActivity.kt:482-537`, `LocalServer.kt:894-942`
- **Суть:**
  1. Перед `startActivity(installIntent)` не проверяется `packageManager.canRequestPackageInstalls()` (API 26+) — без него на ряде устройств установка молча не стартует.
  2. `checkUpdate()` и `downloadAndInstallApk()` используют `ProxySupport.direct()` — при включённом прокси и недоступном напрямую GitHub обновления не работают.
- **Фикс:** Проверять `canRequestPackageInstalls()` и при `false` открывать `Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES` (`package:$packageName`) с понятным уведомлением; использовать `ProxySupport.clientFor("github")`.

---

## 4. P2 — Средний приоритет (визуальные баги, аудио, мобильный UX, стабильность)

### [P2-1] Сильное просвечивание нижнего экрана сквозь `MobilePlayerSheet` и активный поиск
- **Файлы:** `src/index.css:674-685, 718-735`
- **Подтверждено живьём (скриншоты `08_mobile_player_cover.png`, `10_mobile_player_eq.png`, `15_search_suggest.png`):**
  - Сквозь полноэкранный плеер (`MobilePlayerSheet`) отчётливо читаются элементы шапки (`UNISON`, шестерёнка), чипы провайдеров, текст «Поиск музыки» и кнопка «Открыть поиск» — на вкладке EQ ползунки сливаются с текстом под ними.
  - При фокусе на поиске `.search-morph.is-active` (`0.64` непрозрачности) накладывается прямо поверх логотипа `UNISON` (под лупой) и иконки настроек (под крестиком `×`).
- **Фикс:** Поднять непрозрачность `.mobile-glass-fullscreen` до `0.94–0.97` и `.search-morph.is-active` до `0.95+` (или скрывать элементы `<header>` через `opacity-0 pointer-events-none`, когда `searchFocused` на мобильном).

### [P2-2] Рассинхрон дефолтной темы при первом запуске (белый экран + белые иконки статус-бара)
- **Файлы:** `index.html:45-50`, `src/App.tsx:235-244`, `MainActivity.kt:77-78`, `UnisonDb.kt:116`
- **Подтверждено живьём:** При чистом запуске `UnisonDb` и `MainActivity` считают дефолтной темой `dark` (тёмный фон WebView + светлые/белые иконки статус-бара), но `index.html` и `App.tsx` при пустом `localStorage` включают `light` (`data-theme` не выставлен) — на светлом фоне белые иконки статус-бара не видны, а при старте происходит вспышка чёрного → белого.
- **Фикс:** Привести дефолт в `index.html` и `App.tsx` на Android (`isAndroidRuntime()`) к `'dark'` (как в `UnisonDb.kt` и `MainActivity.kt`), либо синхронно вызывать `setNativeTheme` сразу после инициализации `theme`.

### [P2-3] Race condition при инициализации `PlaybackService`
- **Файлы:** `MainActivity.kt:65, 553-577`
- **Суть:** `startService(Intent(this, PlaybackService::class.java))` асинхронный. Если JS успеет вызвать `audioLoad`, `audioSetVolume`, `audioSetEq` или `audioSetNormalize` до завершения `PlaybackService.onCreate()`, `PlaybackService.instance` будет `null` и вызовы молча потеряются.
- **Фикс:** Хранить в `PlaybackService.companion` отложенные конфиги (pending volume/eq/normalize/load) и применять их в `PlaybackService.onCreate()` при инициализации `ExoPlayer`.

### [P2-4] Баги DSP/эквалайзера на Android + неработающий ползунок Balance
- **Файлы:** `PlaybackService.kt:190-239`, `src/components/EqPanel.tsx`, `src/lib/desktopBridge.ts`, `MainActivity.kt`
- **Суть:**
  1. `DynamicsProcessing.Config.Builder` включает `postEqInUse = true` (10 полос), но `applyDsp()` настраивает только `preEq`, оставляя `postEq` неиспользуемым. Кроме того, `DynamicsProcessing.EqBand(enabled, cutoffFrequency, gain)` принимает **верхнюю граничную частоту** полосы (`cutoffFrequency`), а передаются центральные частоты `[32..16000]` (нужны геометрические средние между соседними полосами, например `[45, 90, 177, 354, 707, 1414, 2828, 5657, 11314, 20000]`).
  2. Ползунок **Баланс (L/R)** в `EqPanel` вообще не проброшен в `UnisonAndroid` / `PlaybackService` — на Android он ничего не делает.
- **Фикс:** Отключить `postEqInUse = false`, исправить частоты `EqBand` на cutoff-границы; либо реализовать `audioSetBalance` (через `DynamicsProcessing` per-channel inputGain или кастомный `AudioProcessor`), либо скрыть ползунок Balance на Android.

### [P2-5] Ограничения провайдеров плейлистов (`Yandex`, `VK`, `Spotify`)
- **Файлы:** `YandexProvider.kt:322-332, 372, 389-396`, `VkProvider.kt:109-130`, `SpotifyProvider.kt:125-158`
- **Суть:**
  - `YandexProvider.getUserPlaylists()` всегда ставит `track_count = 0` для «Мне нравится» (подтверждено на скриншоте `03_library_playlists.png`).
  - `YandexProvider.getPlaylistDetail("liked")` обрезает треки на `.take(300)`.
  - `YandexProvider.getPlaylistDetail(playlistId)` игнорирует собственную обложку плейлиста (`pl.getAsJsonObject("cover")?.get("uri")`) и берёт только обложку первого трека.
  - `VkProvider`: грузит максимум 100 треков (`count = 100`) и не загружает пользовательские плейлисты (`audio.getPlaylists`).
  - `SpotifyProvider`: грузит только первую страницу (`limit=50` для Liked Songs, первая страница для плейлистов) без пагинации `next`.

### [P2-6] Мобильные жесты, верстка и лишние десктопные элементы
- **Файлы:** `MobilePlayerSheet.tsx:152-182`, `PlayerBar.tsx:173-183, 200-204`, `ContextMenu.tsx:88-100`, `App.tsx:5238`, `SettingsView.tsx:802-812`, `src/index.css:187-212`
- **Проблемы:**
  1. **Жест закрытия `MobilePlayerSheet`:** работает только на `tab === 'cover'` (нельзя смахнуть плеер за верхнюю ручку, если открыт текст или EQ); в `handleTouchMove` сравнивается знаковый `dy > dx` (где `dx = Math.abs(...)`), из-за чего свайп вверх ложно фиксирует горизонтальную ось `'h'`.
  2. **Свайп мини-плеера (`PlayerBar.tsx:173-183`):** не проверяет вертикальный сдвиг `Math.abs(dy)` — при вертикальном скролле с небольшим диагональным сдвигом случайно переключается трек.
  3. **Обрезка подзаголовка мини-плеера (`02_home_screen.png`):** `"Нажмите, чтобы открыть п..."` не помещается на 412px экране — сократить до `"Открыть плеер"`.
  4. **Каскадное контекстное меню (`ContextMenu.tsx`):** ширина `w-[14rem]` (224px) × 2 уровня = 448px — на телефонах (360–412px) подменю «Добавить в плейлист» перекрывает основное меню и упирается в края экрана. На мобильных лучше открывать bottom-sheet со стеком страниц (как в `MobilePlayerSheet`).
  5. **Скрытый десктопный `EqPanel` (`rightDrawerRef`) смонтирован в DOM на телефоне:** подтверждено в дампе `HOME BUTTONS` (15+ невидимых кнопок `Flat`, `Bass Boost`, `32..16k`, `PREAMP`, `БАЛАНС` присутствуют в дереве на главном экране). Нужно не монтировать его на `md:hidden` / мобильной ширине.
  6. **Лишняя настройка в `SettingsView` на телефоне:** «Текст на главном экране (колонка слева от чёрной дыры)» показывается на Android-телефоне, хотя эта колонка на мобильном отсутствует.
  7. **Кнопка «Наверх» (`App.tsx:5238`):** `fixed bottom-6` не учитывает `--safe-bottom` и может перекрываться с нижней капсулой навигации.
  8. **Чипы провайдеров в поиске (`16_search_results.png`):** `SoundCloud` уезжает за правый край экрана без визуального fade-индикатора прокрутки.

### [P2-7] Надёжность, утечки ресурсов и безопасность в Android-коде
- **Файлы:** `MainActivity.kt:79, 134-140`, `LocalServer.kt:42, 864-882`, `KeystoreCrypto.kt:34-47`
- **Проблемы:**
  1. `WebView.setWebContentsDebuggingEnabled(true)` включён безусловно — должен быть только при `BuildConfig.DEBUG`.
  2. `onRenderProcessGone()` возвращает `false`, что приводит к падению всего процесса при сбое WebView-рендера; нужно пересоздавать/перезагружать `WebView` и возвращать `true`.
  3. `LocalServer.kt`: `streamCache` — обычный `mutableMapOf` (лучше `ConcurrentHashMap`); в `proxyAudioStream()` при `Method.HEAD` или обрыве чтения `okhttp3.Response` не закрывается явно (утечка соединений OkHttp).
  4. `KeystoreCrypto.encrypt()` при исключении Keystore молча возвращает `plain` (сохраняет OAuth-токен в SQLite в открытом виде).

---

## 5. Чеклист верификации после исправлений

После реализации фиксов пересобрать APK (`.\scripts\android\build_android.ps1 -Flavor phone`), установить на эмулятор/телефон и проверить:
1. `PUT /api/settings` и `PUT /api/state` сохраняют изменения и переживают полный перезапуск приложения (`am force-stop app.unison.player`).
2. `GET /api/lyrics` возвращает `plain_lyrics` и `sources` (с `label`); обычный текст и переключатель источников отображаются в `MobilePlayerSheet`.
3. `dumpsys gfxinfo app.unison.player` показывает медианное время кадра `< 16–20ms` (вместо `250ms` / 100% jank), WebGL-рендер остановлен под шторками.
4. `dumpsys media_session` при воспроизведении содержит `metadata` (название/артист/обложка) и биты `ACTION_SKIP_TO_NEXT` / `ACTION_SKIP_TO_PREVIOUS`; переключение треков из шторки и по `KEYCODE_MEDIA_PLAY_PAUSE` работает.
5. Кнопка/жест «Назад» последовательно закрывает: меню `...` → очередь → вкладки плеера → плеер; в Настройках возвращает из подраздела в список разделов; на главном экране сворачивает приложение в фон (`moveTaskToBack`).
6. При открытии клавиатуры в Настройках прокси / ручном вводе токена / поиске поле ввода не перекрыто клавиатурой.
7. Прокси в режимах `youtube` и `youtube_soundcloud` реально маршрутизирует YouTube-запросы через прокси; удаление правил BLACK LIST работает (`original_uid`).
8. `MobilePlayerSheet` и активный поиск не просвечивают текст нижнего экрана; при чистом запуске тема и цвета иконок статус-бара согласованы.
