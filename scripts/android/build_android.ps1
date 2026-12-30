param(
    [ValidateSet("release", "debug")]
    [string]$BuildType = "release",
    [ValidateSet("phone", "tv", "all")]
    [string]$Flavor = "phone"
)

$ErrorActionPreference = "Stop"
$Root = (Get-Item $PSScriptRoot).Parent.Parent.FullName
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

$env:JAVA_HOME = "D:\Programs Sys\jdk-17"
$env:ANDROID_HOME = "D:\Programs Sys\android-sdk"
$env:ANDROID_SDK_ROOT = "D:\Programs Sys\android-sdk"
$env:GRADLE_USER_HOME = "D:\Programs Sys\.gradle-cache"
$env:PATH = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:PATH"

$Gradle = "D:\Programs Sys\gradle-8.10.2\bin\gradle.bat"
$FlavorList = if ($Flavor -eq "all") { @("phone", "tv") } else { @($Flavor) }
$TypeCap = if ($BuildType -eq "release") { "Release" } else { "Debug" }

[string[]]$Tasks = @($FlavorList | ForEach-Object {
    $fCap = $_.Substring(0,1).ToUpper() + $_.Substring(1)
    "assemble$fCap$TypeCap"
})

Write-Host "[3/4] Building Android APK ($($Tasks -join ', ')) with Gradle 8.10.2 + JDK 17..." -ForegroundColor Cyan
Set-Location (Join-Path $Root "android")
& $Gradle @Tasks --no-daemon --stacktrace
if ($LASTEXITCODE -ne 0) { throw "Gradle build failed" }
Set-Location $Root

Write-Host "[4/4] Packaging APK(s) into release\android\ and release\tv\..." -ForegroundColor Cyan

foreach ($f in $FlavorList) {
    $ApkSrc = Join-Path $Root "android\app\build\outputs\apk\$f\$BuildType\app-$f-$BuildType.apk"
    if (-not (Test-Path $ApkSrc)) { throw "APK not found at $ApkSrc" }
    $SubDir = if ($f -eq "tv") { "release\tv" } else { "release\android" }
    $ReleaseDir = Join-Path $Root $SubDir
    New-Item -ItemType Directory -Force -Path $ReleaseDir | Out-Null
    $OutName = if ($f -eq "tv") { "Unison-TV-$Version.apk" } else { "Unison-Android-$Version.apk" }
    $ApkDst = Join-Path $ReleaseDir $OutName
    Copy-Item -Force $ApkSrc $ApkDst
    $SizeMb = [math]::Round((Get-Item $ApkDst).Length / 1MB, 1)
    $Hash = (Get-FileHash -Algorithm SHA256 $ApkDst).Hash.ToLower()
    $SumFile = Join-Path $ReleaseDir "SHA256SUMS.txt"
    "$Hash  $OutName" | Set-Content -Path $SumFile -Encoding ASCII
    Write-Host "DONE ($f): $ApkDst ($SizeMb MB)" -ForegroundColor Green
    Write-Host "SHA256: $Hash" -ForegroundColor DarkGray
}
