$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$desktop = [Environment]::GetFolderPath("Desktop")
$lnkPath = Join-Path $desktop "Unison.lnk"

$wsh = New-Object -ComObject WScript.Shell
$sc = $wsh.CreateShortcut($lnkPath)
$sc.TargetPath = Join-Path $root "engine\.venv\Scripts\pythonw.exe"
$sc.Arguments = "`"$root\engine\run_desktop.py`""
$sc.WorkingDirectory = $root
$sc.Description = "Unison — Единый музыкальный плеер"
$icoPath = Join-Path $root "assets\unison-logo.ico"
if (Test-Path $icoPath) {
  $sc.IconLocation = "$icoPath,0"
}
$sc.Save()
Write-Host "Ярлык создан: $lnkPath" -ForegroundColor Green
