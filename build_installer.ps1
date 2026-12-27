param(
    [switch]$IncludeFfmpeg
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

$VenvPy = Join-Path $Root "engine\.venv\Scripts\python.exe"
$PyInstaller = Join-Path $Root "engine\.venv\Scripts\pyinstaller.exe"

Write-Host "[1/4] Building React frontend (dist/)..." -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) { throw "Frontend build failed" }

Write-Host "[2/4] Cleaning previous installer artifacts..." -ForegroundColor Cyan
foreach ($dir in @("build", "pyinstaller_dist", "release")) {
    $full = Join-Path $Root $dir
    if (Test-Path $full) { Remove-Item -Recurse -Force $full }
}

Write-Host "[3/4] Freezing Unison.exe with PyInstaller..." -ForegroundColor Cyan
if (-not (Test-Path $PyInstaller)) {
    throw "PyInstaller not found in engine\.venv. Install with: uv pip install --python engine\.venv\Scripts\python.exe pyinstaller"
}
& $PyInstaller --noconfirm --clean --distpath (Join-Path $Root "pyinstaller_dist") --workpath (Join-Path $Root "build") (Join-Path $Root "unison.spec")
if ($LASTEXITCODE -ne 0) { throw "PyInstaller build failed" }

if ($IncludeFfmpeg) {
    $ff = Get-Command ffmpeg -ErrorAction SilentlyContinue
    if ($ff) {
        Write-Host "[+] Bundling ffmpeg.exe next to Unison.exe..." -ForegroundColor Yellow
        Copy-Item -Force $ff.Source (Join-Path $Root "pyinstaller_dist\Unison\ffmpeg.exe")
    } else {
        Write-Warning "ffmpeg not found in PATH; skipping -IncludeFfmpeg"
    }
}

Write-Host "[4/4] Building Windows Setup installer with Inno Setup..." -ForegroundColor Cyan
$IsccCandidates = @(
    "C:\Program Files (x86)\Inno Setup 6\ISCC.exe",
    "C:\Program Files\Inno Setup 6\ISCC.exe",
    "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe"
)
$Iscc = $IsccCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $Iscc) {
    throw "Inno Setup 6 (ISCC.exe) not found. Install via: winget install JRSoftware.InnoSetup"
}
& $Iscc (Join-Path $Root "installer\unison.iss")
if ($LASTEXITCODE -ne 0) { throw "Inno Setup compilation failed" }

$SetupExe = Join-Path $Root "release\Unison-Setup-0.1.0.exe"
if (Test-Path $SetupExe) {
    $SizeMb = [math]::Round((Get-Item $SetupExe).Length / 1MB, 1)
    Write-Host "`nDONE: $SetupExe ($SizeMb MB)" -ForegroundColor Green
}
