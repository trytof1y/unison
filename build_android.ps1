param(
    [ValidateSet("release", "debug")]
    [string]$BuildType = "release"
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

$Version = (Get-Content (Join-Path $Root "package.json") -Raw | ConvertFrom-Json).version

Write-Host "[1/4] Building React frontend (dist/)..." -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) { throw "Frontend build failed" }

Write-Host "[2/4] Copying dist/ into android/app/src/main/assets/www/..." -ForegroundColor Cyan
$WwwDir = Join-Path $Root "android\app\src\main\assets\www"
if (Test-Path $WwwDir) { Remove-Item -Recurse -Force $WwwDir }
New-Item -ItemType Directory -Force -Path $WwwDir | Out-Null
Copy-Item -Recurse -Force (Join-Path $Root "dist\*") $WwwDir

Write-Host "[3/4] Building Android APK ($BuildType) with Gradle 8.10.2 + JDK 17..." -ForegroundColor Cyan
$env:JAVA_HOME = "D:\Programs Sys\jdk-17"
$env:ANDROID_HOME = "D:\Programs Sys\android-sdk"
$env:ANDROID_SDK_ROOT = "D:\Programs Sys\android-sdk"
$env:GRADLE_USER_HOME = "D:\Programs Sys\.gradle-cache"
$env:PATH = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:PATH"

$Gradle = "D:\Programs Sys\gradle-8.10.2\bin\gradle.bat"
$Task = if ($BuildType -eq "release") { "assembleRelease" } else { "assembleDebug" }

Set-Location (Join-Path $Root "android")
& $Gradle $Task --no-daemon --stacktrace
if ($LASTEXITCODE -ne 0) { throw "Gradle build failed" }
Set-Location $Root

Write-Host "[4/4] Packaging APK into release\..." -ForegroundColor Cyan
$ApkSrc = if ($BuildType -eq "release") {
    Join-Path $Root "android\app\build\outputs\apk\release\app-release.apk"
} else {
    Join-Path $Root "android\app\build\outputs\apk\debug\app-debug.apk"
}
if (-not (Test-Path $ApkSrc)) { throw "APK not found at $ApkSrc" }

$ReleaseDir = Join-Path $Root "release"
New-Item -ItemType Directory -Force -Path $ReleaseDir | Out-Null
$ApkDst = Join-Path $ReleaseDir "Unison-Android-$Version.apk"
Copy-Item -Force $ApkSrc $ApkDst

$SizeMb = [math]::Round((Get-Item $ApkDst).Length / 1MB, 1)
$Hash = (Get-FileHash -Algorithm SHA256 $ApkDst).Hash.ToLower()
Write-Host "`nDONE: $ApkDst ($SizeMb MB)" -ForegroundColor Green
Write-Host "SHA256: $Hash" -ForegroundColor DarkGray
