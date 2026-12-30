param(
    [switch]$Headless
)

$env:JAVA_HOME = "D:\Programs Sys\jdk-17"
$env:ANDROID_HOME = "D:\Programs Sys\android-sdk"
$env:ANDROID_SDK_ROOT = "D:\Programs Sys\android-sdk"
$env:ANDROID_AVD_HOME = "D:\Programs Sys\android-avd"

$Emulator = Join-Path $env:ANDROID_HOME "emulator\emulator.exe"
$ArgsList = @(
    "-avd", "unison_tv_1080p",
    "-gpu", "host",
    "-cores", "6",
    "-memory", "4096",
    "-no-boot-anim",
    "-no-metrics"
)
if ($Headless) {
    $ArgsList += "-no-window"
}

Write-Host "Starting Android TV Emulator (unison_tv_1080p, tuned 720p / 6 cores / 4GB)..." -ForegroundColor Cyan
Write-Host "Remote keys: Arrow keys = D-Pad, Enter = OK, Esc / Backspace = Back, Home = Home" -ForegroundColor DarkGray
& $Emulator @ArgsList
