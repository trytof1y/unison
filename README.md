<div align="center">

<img src="assets/unison.png" alt="Unison" width="72" />

# ● U N I S O N

**Единый минималистичный музыкальный плеер для Windows**  
Яндекс Музыка · Spotify · VK Музыка · YouTube Music · SoundCloud

[![Version](https://img.shields.io/badge/version-0.1.0-0a0a0c?style=flat-square)](https://github.com/trytof1y/unison/releases)
[![Shell](https://img.shields.io/badge/shell-Rust%20%2B%20Tauri%20v2-0a0a0c?style=flat-square)](#архитектура)
[![Frontend](https://img.shields.io/badge/UI-React%20%2B%20WebGL-0a0a0c?style=flat-square)](#особенности)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%20%2F%2011%20x64-0a0a0c?style=flat-square)](#установка)

<br />

<img src="docs/media/unison-preview.gif" alt="Unison Preview" width="90%" />

</div>

---

## О проекте

**Unison** объединяет все ваши музыкальные сервисы, плейлисты, рекомендации и тексты песен в одном спокойном монохромном десктопном окне.

В центре интерфейса — живая **WebGL чёрная дыра из 70 830 частиц**, реагирующая на ритм и бас трека. Оконная оболочка и локальный потоковый аудио-прокси с LRU-кэшем написаны на **Rust (Tauri v2 + tokio + reqwest)**, благодаря чему приложение запускается быстро, почти не тратит память и поддерживает Windows 11 Snap Layouts без лагов.

---

## Скриншоты

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/media/hero-home.jpg" alt="Главный экран Unison" />
      <br />
      <sub>Главный экран: чёрная дыра, синхронные тексты, очередь и плеер</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/media/lyrics-focus.jpg" alt="Режим фокуса текста" />
      <br />
      <sub>Режим фокуса текста у горизонта событий</sub>
    </td>
  </tr>
</table>

---

## Особенности

- **5 платформ в одном окне** — одновременный поиск, импорт и перенос плейлистов между Яндекс Музыкой, Spotify, VK Музыкой *(нестабильно — ограничения VK API)*, YouTube Music и SoundCloud.
- **Нативная оболочка на Rust / Tauri v2** — безрамочное окно с Windows 11 скруглениями и Snap Layouts, мгновенное восстановление после сворачивания (`DWMWA_CLOAK`, без вспышек и прозрачности), мини-плеер `400×178` поверх всех окон.
- **Быстрый Rust аудио-прокси с LRU-кэшем (256 МБ)** — потоковая раздача с `Range`/`206 Partial Content`, фоновый прогрев следующего трека, поддержка HTTP/HTTPS/SOCKS5 прокси и околонулевой CPU при переключении и перемотке.
- **Тексты песен из 7 источников** — Яндекс Музыка, LRCLIB, NetEase, Kugou, Kuwo, Lyrics.ovh + **редакторский 2-колоночный лист Genius** с сохранением правок. Разбор `Artist - Title` для SoundCloud/YouTube и автоматический поиск текста по оригинальному названию для `BLACK LIST`-треков.
- **BLACK LIST и щит на плеере** — автоподбор версий без цензуры *до* старта трека (с консенсус-поиском переименованных оригиналов) и мгновенное переключение «оригинал ↔ без цензуры» кнопкой-щитом прямо на `PlayerBar`.
- **Гибкий прокси под Zapret** — режимы `Только SC`, `Только YT`, `YT + SC`, `Зарубежные`, `Весь трафик` + поддержка SOCKS5 для HLS-потоков SoundCloud (встроенный `ffmpeg`).
- **Светлая и тёмная темы** — переключение по клику на логотип `● UNISON` с плавной круговой волной (`View Transitions API`).
- **Студийный 10-полосный эквалайзер** — интерактивная кривая АЧХ, живой спектр, пресеты, баланс и preamp.
- **«Моя волна» и очереди** — рекомендации с быстрым выбором источника прямо внутри ядра чёрной дыры.
- **Автообновление из GitHub Releases** — фоновая проверка новых версий, уведомление прямо в приложении, скачивание с прогрессом, проверкой `SHA-256` и тихой установкой с перезапуском.
- **Безопасное хранение аккаунтов** — токены и cookie шифруются локально через **Windows DPAPI** и никогда не покидают ваш ПК.

---

## Архитектура

```mermaid
flowchart LR
    UI["React + Vite + WebGL\n(WebView2)"] -->|"Tauri IPC"| RS["unison-shell.exe\n(Rust · Tauri v2)"]
    UI -->|"REST / Search / Lyrics"| PY["UnisonEngine.exe\n(Python · FastAPI · --headless)"]
    PY -->|"POST /internal/register\nPOST /internal/warm"| PX["Rust Audio Proxy\n(tokio · reqwest · 256 MB LRU)"]
    UI -->|"307 Redirect · Range / 206"| PX
    RS -->|"manages lifecycle"| PY
```

### Прирост от перехода оболочки и аудио-прокси на Rust

| Метрика | `pywebview` (Python + WinForms/CLR) | **Rust / Tauri v2 + Audio Proxy** | Разница |
|---|---:|---:|---:|
| **Суммарный Private RAM** *(без WebView2)* | `113.4 МБ` | **`78.8 МБ`** (`5.3` Rust + `73.5` Python) | **−30.5%** |
| **Суммарный Working Set** *(без WebView2)* | `150.9 МБ` | **`126.6 МБ`** | **−16.1%** |
| **CPU-время на старте** | `3.38 s` | **`2.77 s`** | **−18.0%** |
| **Готовность `/api/health`** | `3 801 мс` | **`2 880 мс`** *(окно: `1 292 мс`)* | **−24.2%** |
| **Бинарник оболочки** | `71.5 МБ` (папка) | **`5.10 МБ`** (один файл) | **в 14× меньше** |

---

## Установка

1. Перейдите в раздел **[Releases](https://github.com/trytof1y/unison/releases/latest)**.
2. Скачайте **`Unison-Setup-0.1.0.exe`** (опционально сверьте `SHA256SUMS.txt`).
3. Запустите установщик — права администратора не требуются (установка выполняется в `%LOCALAPPDATA%\Programs\Unison`).
4. Дальнейшие обновления будут приходить **автоматически прямо внутри приложения**.

> **Требования:** Windows 10/11 x64 и установленный Microsoft Edge WebView2 Runtime (предустановлен в Windows 11). Для HLS-потоков желателен `ffmpeg` в `PATH`.

---

## Сборка из исходников

```powershell
# 1. Зависимости фронтенда
npm install

# 2. Сборка нативной Rust/Tauri v2 оболочки (dist/ + unison-shell.exe)
powershell -ExecutionPolicy Bypass -File .\scripts\desktop\build_rust.ps1

# 3. Полная сборка брендированного установщика + SHA256SUMS.txt
powershell -ExecutionPolicy Bypass -File .\scripts\desktop\build_installer.ps1
```

---

## Выпуск новой версии (автообновление)

1. Поднимите версию в `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, `installer/unison.iss` и `_APP_VERSION` в `engine/app/main.py`.
2. Соберите установщик: `.\scripts\desktop\build_installer.ps1` (APK собираются через `.\scripts\android\build_android.ps1 -Flavor all`).
3. Создайте GitHub Release с тегом `vX.Y.Z` и прикрепите файлы из `release\desktop\`, `release\android\`, `release\tv\`:
   - `release\desktop\Unison-Setup-X.Y.Z.exe`
   - `release\android\Unison-Android-X.Y.Z.apk`
   - `release\tv\Unison-TV-X.Y.Z.apk`
   - общий `SHA256SUMS.txt` (объединённый из трёх подпапок)
4. У всех пользователей Unison автоматически появится уведомление об обновлении с проверкой `SHA-256` и установкой в один клик.

---

<div align="center">
  <sub>Сделано с вниманием к деталям · <a href="https://github.com/trytof1y/unison/releases">Скачать последнюю версию</a></sub>
</div>
