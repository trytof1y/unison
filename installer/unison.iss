; Unison Windows Installer — Native Rust/Tauri v2 Shell + Headless Python Engine
#define MyAppName "Unison"
#define MyAppVersion "0.2.3"
#define MyAppPublisher "trytof1y"
#define MyAppURL "https://github.com/trytof1y/unison"
#define MyAppExeName "Unison.exe"
#define SourceDir "..\pyinstaller_dist\UnisonPackage"

[Setup]
AppId={{8E5F47B1-3B92-4D90-A7D5-0C6E1F9B4E21}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}/issues
AppUpdatesURL={#MyAppURL}/releases
VersionInfoVersion={#MyAppVersion}.0
VersionInfoProductName={#MyAppName}
VersionInfoDescription=Unison — Unified Music Player (Rust / Tauri v2)
DefaultDirName={localappdata}\Programs\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
DisableWelcomePage=no
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir=..\release\desktop
OutputBaseFilename=Unison-Setup-{#MyAppVersion}
SetupIconFile=..\assets\unison-logo.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallDisplayName={#MyAppName}
WizardStyle=modern
WizardSizePercent=110
WizardImageFile=wizard-banner.bmp
WizardSmallImageFile=wizard-small.bmp
WizardImageStretch=yes
Compression=lzma2/ultra64
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=yes
CloseApplicationsFilter=Unison.exe,UnisonEngine.exe,unison-shell.exe
RestartApplications=yes

[Languages]
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Messages]
russian.WelcomeLabel1=Добро пожаловать в установщик [name]
russian.WelcomeLabel2=Это установит [name/ver] — единый музыкальный плеер для Яндекс Музыки, Spotify, VK, YouTube и SoundCloud с нативной оболочкой Rust/Tauri v2 и автообновлением.%n%nРекомендуется закрыть запущенную копию приложения перед продолжением.
english.WelcomeLabel1=Welcome to the [name] Setup Wizard
english.WelcomeLabel2=This will install [name/ver] — a unified music player for Yandex Music, Spotify, VK, YouTube, and SoundCloud with a native Rust/Tauri v2 shell and auto-updates.%n%nPlease close any running instance before continuing.

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\{#MyAppExeName}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent
