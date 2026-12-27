@echo off
cd /d "%~dp0"
if not exist "dist\index.html" (
  echo Sobirayu interfeys Unison...
  call npm run build
)
start "" "%~dp0engine\.venv\Scripts\pythonw.exe" "%~dp0engine\run_desktop.py"
