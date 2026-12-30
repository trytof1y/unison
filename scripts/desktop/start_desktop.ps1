$ErrorActionPreference = "Stop"
$root = (Get-Item $PSScriptRoot).Parent.Parent.FullName
Set-Location $root

if (-not (Test-Path "$root\dist\index.html")) {
  Write-Host "Собираю фронтенд..." -ForegroundColor Yellow
  npm run build
}

Write-Host "Запускаю Unison (Python движок + нативное окно WebView2)..." -ForegroundColor Green
& "$root\engine\.venv\Scripts\python.exe" "$root\engine\run_desktop.py"
