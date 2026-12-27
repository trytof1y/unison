$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

$engineJob = Start-Process -FilePath "$root\engine\.venv\Scripts\python.exe" `
  -ArgumentList "$root\engine\run_desktop.py", "--headless" `
  -PassThru -NoNewWindow

try {
  Write-Host "Движок запущен (PID $($engineJob.Id)) на http://127.0.0.1:41731" -ForegroundColor Cyan
  Write-Host "Запускаю Vite dev-сервер на http://localhost:5173 ..." -ForegroundColor Green
  npm run dev
} finally {
  if ($engineJob -and -not $engineJob.HasExited) {
    Stop-Process -Id $engineJob.Id -Force -ErrorAction SilentlyContinue
  }
}
