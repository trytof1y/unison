$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

$env:RUSTUP_HOME = "D:\Programs Sys\rustup"
$env:CARGO_HOME = "D:\Programs Sys\cargo"
$env:PATH = "D:\Programs Sys\cargo\bin;$env:PATH"

$SetupBat = "D:\Programs Sys\msvc\setup_x64.bat"
if (-not (Test-Path $SetupBat)) {
    throw "Portable MSVC not found at $SetupBat"
}

# Import INCLUDE, LIB, PATH from setup_x64.bat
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

Write-Host "[1/2] Building frontend dist/..." -ForegroundColor Cyan
Set-Location $Root
npm run build
if ($LASTEXITCODE -ne 0) { throw "npm run build failed" }

Write-Host "[2/2] Building native Rust/Tauri v2 shell (release)..." -ForegroundColor Cyan
Set-Location (Join-Path $Root "src-tauri")
& "D:\Programs Sys\cargo\bin\cargo.exe" build --release
if ($LASTEXITCODE -ne 0) { throw "cargo build --release failed" }

$Exe = Join-Path $Root "src-tauri\target\release\unison-shell.exe"
if (Test-Path $Exe) {
    $mb = [math]::Round((Get-Item $Exe).Length / 1MB, 2)
    Write-Host "`nDONE: $Exe ($mb MB)" -ForegroundColor Green
}
