param(
    [switch]$SkipFfmpeg
)

$ErrorActionPreference = "Stop"
$Root = (Get-Item $PSScriptRoot).Parent.Parent.FullName
Set-Location $Root

$Version = (Get-Content (Join-Path $Root "package.json") -Raw | ConvertFrom-Json).version
$PyInstaller = Join-Path $Root "engine\.venv\Scripts\pyinstaller.exe"

Write-Host "[1/5] Building React frontend (dist/)..." -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) { throw "Frontend build failed" }

Write-Host "[2/5] Building native Rust/Tauri v2 shell (release)..." -ForegroundColor Cyan
$env:RUSTUP_HOME = "D:\Programs Sys\rustup"
$env:CARGO_HOME = "D:\Programs Sys\cargo"
$env:PATH = "D:\Programs Sys\cargo\bin;$env:PATH"
$SetupBat = "D:\Programs Sys\msvc\setup_x64.bat"
if (Test-Path $SetupBat) {
    $envLines = cmd /c "`"$SetupBat`" >nul && set"
    foreach ($line in $envLines) {
        $idx = $line.IndexOf('=')
        if ($idx -gt 0) {
            $k = $line.Substring(0, $idx)
            $v = $line.Substring($idx + 1)
            if ($k -in @("PATH", "Path", "INCLUDE", "LIB", "VCToolsVersion", "WindowsSDKVersion", "VCToolsInstallDir", "WindowsSdkBinPath")) {
                Set-Item -Path "Env:$k" -Value $v
            }
        }
    }
}
Set-Location (Join-Path $Root "src-tauri")
& "D:\Programs Sys\cargo\bin\cargo.exe" build --release
if ($LASTEXITCODE -ne 0) { throw "Rust shell build failed" }
Set-Location $Root

Write-Host "[3/5] Cleaning previous desktop installer artifacts..." -ForegroundColor Cyan
$DesktopReleaseDir = Join-Path $Root "release\desktop"
foreach ($dir in @("build", "pyinstaller_dist", "release\desktop")) {
    $full = Join-Path $Root $dir
    if (Test-Path $full) { Remove-Item -Recurse -Force $full }
}
New-Item -ItemType Directory -Force -Path $DesktopReleaseDir | Out-Null

Write-Host "[4/5] Freezing headless UnisonEngine.exe (without pywebview/CLR)..." -ForegroundColor Cyan
if (-not (Test-Path $PyInstaller)) {
    throw "PyInstaller not found in engine\.venv."
}
& $PyInstaller --noconfirm --clean --distpath (Join-Path $Root "pyinstaller_dist") --workpath (Join-Path $Root "build") (Join-Path $Root "unison_engine.spec")
if ($LASTEXITCODE -ne 0) { throw "PyInstaller headless engine build failed" }

# Assemble final package: Unison.exe (Rust shell) + UnisonEngine.exe + _internal/
$PkgDir = Join-Path $Root "pyinstaller_dist\UnisonPackage"
$EngDir = Join-Path $Root "pyinstaller_dist\UnisonEngine"
New-Item -ItemType Directory -Force -Path $PkgDir | Out-Null
Copy-Item -Recurse -Force (Join-Path $EngDir "*") $PkgDir
Copy-Item -Force (Join-Path $Root "src-tauri\target\release\unison-shell.exe") (Join-Path $PkgDir "Unison.exe")

if (-not $SkipFfmpeg) {
    $ff = Get-Command ffmpeg -ErrorAction SilentlyContinue
    if ($ff) {
        Write-Host "[+] Bundling ffmpeg.exe ($($ff.Source))..." -ForegroundColor Yellow
        Copy-Item -Force $ff.Source (Join-Path $PkgDir "ffmpeg.exe")
    } else {
        Write-Host "[!] ffmpeg.exe not found in PATH — HLS streaming will require ffmpeg installed separately." -ForegroundColor DarkYellow
    }
}

Write-Host "[5/5] Compiling branded Windows Setup installer with Inno Setup..." -ForegroundColor Cyan
$IsccCandidates = @(
    "C:\Program Files (x86)\Inno Setup 6\ISCC.exe",
    "C:\Program Files\Inno Setup 6\ISCC.exe",
    "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe"
)
$Iscc = $IsccCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $Iscc) {
    throw "Inno Setup 6 (ISCC.exe) not found."
}
& $Iscc (Join-Path $Root "installer\unison.iss")
if ($LASTEXITCODE -ne 0) { throw "Inno Setup compilation failed" }

$SetupExe = Join-Path $DesktopReleaseDir "Unison-Setup-$Version.exe"
if (Test-Path $SetupExe) {
    $SizeMb = [math]::Round((Get-Item $SetupExe).Length / 1MB, 1)
    $Hash = (Get-FileHash -Algorithm SHA256 $SetupExe).Hash.ToLower()
    $SumFile = Join-Path $DesktopReleaseDir "SHA256SUMS.txt"
    "$Hash  Unison-Setup-$Version.exe" | Set-Content -Path $SumFile -Encoding ASCII
    Write-Host "`nDONE: $SetupExe ($SizeMb MB)" -ForegroundColor Green
    Write-Host "SHA256: $Hash" -ForegroundColor DarkGray
}
