# Структура проекта Unison

`Unison` — монорепозиторий: **один общий React-интерфейс** (`src/`) собирается во все три версии — **ПК (Windows)**, **Android (телефон)** и **Android TV**.

```text
unison/
├── src/                  # Общий React / TypeScript интерфейс (все платформы)
├── assets/, public/      # Общие иконки и статические ресурсы
├── index.html            # Общая точка входа Vite (с автоопределением Android TV)
│
├── src-tauri/            # Только ПК: нативная оболочка Rust / Tauri v2
├── engine/               # Только ПК: Python-движок (engine/data/ — локальные данные, не коммитить)
├── installer/            # Только ПК: конфиг и графика Inno Setup (unison.iss)
├── unison*.spec          # Только ПК: конфиги PyInstaller
│
├── android/              # Android (общая база + разделение на телефон и ТВ)
│   └── app/src/
│       ├── main/         # Общий Kotlin-код, ресурсы и assets/www/ (копия dist/)
│       ├── phone/        # Только телефон: app.unison.player (IS_TV = false)
│       └── tv/           # Только ТВ: app.unison.tv (IS_TV = true, тема без сплэша)
│
├── scripts/              # Скрипты запуска и сборки, разложенные по платформам
│   ├── desktop/          # build_rust.ps1, build_installer.ps1, start_desktop.ps1, start_dev.ps1, create_shortcut.ps1
│   ├── android/          # build_android.ps1 (-Flavor phone | tv | all)
│   └── tv/               # start_tv_emulator.ps1 (локальный помощник, не коммитить)
│
├── release/              # Готовые сборки (в .gitignore), каждая платформа в своей подпапке
│   ├── desktop/          # Unison-Setup-<ver>.exe + SHA256SUMS.txt
│   ├── android/          # Unison-Android-<ver>.apk + SHA256SUMS.txt
│   └── tv/               # Unison-TV-<ver>.apk + SHA256SUMS.txt
│
├── Unison.bat            # Быстрый запуск ПК-версии (из корня)
└── Unison Dev.bat        # Быстрый запуск dev-режима ПК (вызывает scripts\desktop\start_dev.ps1)
```

---

## Что к какой платформе относится

| Платформа | Папки и конфиги | Скрипты | Готовая сборка |
|---|---|---|---|
| **Общее (все 3)** | `src/`, `index.html`, `assets/`, `public/`, `vite.config.ts`, `package.json`, `tsconfig.json`, `tailwind.config.js`, `postcss.config.js` | — | `dist/` (временная) |
| **ПК (Windows)** | `src-tauri/`, `engine/`, `installer/`, `unison.spec`, `unison_engine.spec` | `scripts/desktop/*`, `Unison.bat`, `Unison Dev.bat` | `release/desktop/` |
| **Android (общее)** | `android/app/src/main/`, `android/*.kts`, `android/*.properties` | `scripts/android/build_android.ps1` | — |
| **Телефон** | `android/app/src/phone/` (`app.unison.player`) | `scripts/android/build_android.ps1 -Flavor phone` | `release/android/` |
| **Android TV** | `android/app/src/tv/` (`app.unison.tv`) | `scripts/android/build_android.ps1 -Flavor tv`, `scripts/tv/start_tv_emulator.ps1` | `release/tv/` |

## Платформенные файлы внутри общего `src/`

Весь интерфейс общий, но несколько модулей обслуживают конкретную платформу:

- **ПК:** `src/lib/desktopBridge.ts`, `src/components/MiniPlayer.tsx`
- **Телефон:** `src/components/MobilePlayerSheet.tsx`, `src/components/WaveStudioView.tsx`
- **Android TV:** `src/lib/tvSpatialNav.ts` (а также ТВ-правила в `src/index.css`, `src/lib/uiScale.ts`, `index.html`)

## Частые команды (из корня `D:\Projects\unison`)

```powershell
# ПК: dev-режим (бэкенд + Vite)
.\scripts\desktop\start_dev.ps1

# ПК: сборка Rust-оболочки
.\scripts\desktop\build_rust.ps1

# ПК: полная сборка установщика (чистит только release\desktop\, APK не трогает)
.\scripts\desktop\build_installer.ps1

# Android телефон / ТВ / оба сразу
.\scripts\android\build_android.ps1 -Flavor phone
.\scripts\android\build_android.ps1 -Flavor tv
.\scripts\android\build_android.ps1 -Flavor all

# Эмулятор Android TV
.\scripts\tv\start_tv_emulator.ps1
```

## Временные и генерируемые папки

Можно не править вручную — пересоздаются сборками:
`dist/`, `build/`, `pyinstaller_dist/`, `node_modules/`, `src-tauri/target/`, `android/.kotlin/`, `android/app/build/`, `android/app/src/main/assets/www/`, `tsconfig.tsbuildinfo`.
