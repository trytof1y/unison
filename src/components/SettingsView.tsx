import { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  ChevronRight,
  Cpu,
  Download,
  Eye,
  EyeOff,
  Globe,
  History,
  Keyboard,
  Loader2,
  Mic2,
  Moon,
  Palette,
  Pin,
  RotateCcw,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Timer,
  Trash2,
  UserCircle2,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  BlacklistRule,
  PlaylistSummary,
  ProviderId,
  ProviderInfo,
  ProxyScope,
  ProxyTestResult,
  SettingsPayload,
  UpdateInfo,
} from '../types';
import { api } from '../lib/api';
import { isAndroidRuntime, isTvRuntime } from '../lib/desktopBridge';
import { AccountsView } from './AccountsView';
import { tr } from '../lib/i18n';

export type SettingsSection =
  | 'accounts'
  | 'appearance'
  | 'audio'
  | 'lyrics'
  | 'blacklist'
  | 'hotkeys'
  | 'network'
  | 'system'
  | 'updates';

interface SettingsViewProps {
  settings: SettingsPayload;
  initialSection?: SettingsSection;
  theme: 'light' | 'dark';
  showHomeLyrics: boolean;
  providers: ProviderInfo[];
  onChange: (patch: Partial<SettingsPayload>) => void;
  onToggleTheme: (e: React.MouseEvent<HTMLButtonElement>) => void;
  onToggleHomeLyrics: (val: boolean) => void;
  onReplaySplash?: () => void;
  onOpenEq: () => void;
  onRefreshProviders: () => Promise<void>;
  onClose?: () => void;
  onOpenAccountPlaylist: (provider: ProviderId, pl: PlaylistSummary) => void;
  onSyncAccountPlaylist: (provider: ProviderId, pl: PlaylistSummary) => Promise<void>;
  sleepTimerMode?: number | 'track' | null;
  sleepRemainingSec?: number | null;
  onSetSleepTimer?: (mode: number | 'track' | null) => void;
  updateInfo?: UpdateInfo | null;
  checkingUpdate?: boolean;
  onCheckUpdate?: () => void;
  onInstallUpdate?: () => void;
  onOpenChangelog?: () => void;
  notify: (msg: string, tone?: 'ok' | 'error') => void;
}

type ProxyScheme = 'socks5' | 'socks5h' | 'http' | 'https';

const PROXY_SCHEMES: { id: ProxyScheme; label: string; hint: string }[] = [
  { id: 'socks5', label: 'SOCKS5', hint: '127.0.0.1:10808' },
  { id: 'socks5h', label: 'SOCKS5H', hint: '127.0.0.1:10808' },
  { id: 'http', label: 'HTTP', hint: '127.0.0.1:10809' },
  { id: 'https', label: 'HTTPS', hint: 'proxy.example.com:8443' },
];

const ALL_SOURCES: { id: ProviderId; label: string }[] = [
  { id: 'soundcloud', label: 'SoundCloud' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'vk', label: 'VK' },
  { id: 'yandex', label: 'Яндекс' },
];

function getSourceLabel(s: { id: ProviderId; label: string }): string {
  return s.id === 'yandex' ? tr('Яндекс', 'Yandex') : s.label;
}

function getLyricsLabel(id: string): string {
  if (id === 'yandex') return tr('Яндекс Музыка', 'Yandex Music');
  const map: Record<string, string> = {
    lrclib: 'LRCLIB',
    netease: 'NetEase',
    kugou: 'Kugou',
    kuwo: 'Kuwo',
    lyricsovh: 'Lyrics.ovh',
  };
  return map[id] || id;
}

function getHotkeyLabel(key: string): string {
  const map: Record<string, [string, string]> = {
    command_palette: ['Быстрая палитра команд', 'Command palette'],
    play_pause: ['Пауза / воспроизведение', 'Play / Pause'],
    next: ['Следующий трек', 'Next track'],
    prev: ['Предыдущий трек', 'Previous track'],
    like: ['В избранное (лайк)', 'Toggle favorite'],
    lyrics: ['Открыть / скрыть текст', 'Toggle lyrics'],
    blacklist: ['Переключить BLACK LIST', 'Toggle BLACK LIST'],
    theme: ['Сменить тему (светлая / тёмная)', 'Toggle theme (light / dark)'],
    volume_up: ['Громкость выше', 'Volume up'],
    volume_down: ['Громкость ниже', 'Volume down'],
    mute: ['Выключить звук', 'Mute'],
    mini: ['Мини-плеер', 'Mini player'],
  };
  const pair = map[key];
  return pair ? tr(pair[0], pair[1]) : key;
}

function getHotkeyDesc(key: string): string | undefined {
  if (key === 'command_palette') return tr('Поиск треков, настроек и действий', 'Search tracks, settings & actions');
  return undefined;
}

function getGlobalHotkeyLabel(key: string): string {
  const map: Record<string, [string, string]> = {
    play_pause: ['Пауза / воспроизведение (глобально)', 'Play / Pause (global)'],
    next: ['Следующий трек (глобально)', 'Next track (global)'],
    prev: ['Предыдущий трек (глобально)', 'Previous track (global)'],
    like: ['Лайк текущему треку (глобально)', 'Like current track (global)'],
  };
  const pair = map[key];
  return pair ? tr(pair[0], pair[1]) : key;
}

const HOTKEY_LABELS: { key: string; label: string; desc?: string }[] = [
  { key: 'command_palette', label: 'Быстрая палитра команд', desc: 'Поиск треков, настроек и действий' },
  { key: 'play_pause', label: 'Пауза / воспроизведение' },
  { key: 'next', label: 'Следующий трек' },
  { key: 'prev', label: 'Предыдущий трек' },
  { key: 'like', label: 'В избранное (лайк)' },
  { key: 'lyrics', label: 'Открыть / скрыть текст' },
  { key: 'blacklist', label: 'Переключить BLACK LIST' },
  { key: 'theme', label: 'Сменить тему (светлая / тёмная)' },
  { key: 'volume_up', label: 'Громкость выше' },
  { key: 'volume_down', label: 'Громкость ниже' },
  { key: 'mute', label: 'Выключить звук' },
  { key: 'mini', label: 'Мини-плеер' },
];

const GLOBAL_HOTKEY_LABELS: { key: string; label: string }[] = [
  { key: 'play_pause', label: 'Пауза / воспроизведение (глобально)' },
  { key: 'next', label: 'Следующий трек (глобально)' },
  { key: 'prev', label: 'Предыдущий трек (глобально)' },
  { key: 'like', label: 'Лайк текущему треку (глобально)' },
];

const DEFAULT_HOTKEYS: Record<string, string> = {
  command_palette: 'Ctrl+K',
  play_pause: 'Space',
  next: 'Ctrl+ArrowRight',
  prev: 'Ctrl+ArrowLeft',
  like: 'Ctrl+Shift+L',
  lyrics: 'Ctrl+L',
  blacklist: 'Ctrl+Shift+B',
  theme: 'Ctrl+Shift+T',
  volume_up: 'Ctrl+ArrowUp',
  volume_down: 'Ctrl+ArrowDown',
  mute: 'Ctrl+M',
  mini: 'Ctrl+Shift+M',
};

const DEFAULT_GLOBAL_HOTKEYS: Record<string, string> = {
  play_pause: 'Ctrl+Alt+Space',
  next: 'Ctrl+Alt+ArrowRight',
  prev: 'Ctrl+Alt+ArrowLeft',
  like: 'Ctrl+Alt+L',
};

const DEFAULT_LYRICS_PRIORITY = ['yandex', 'lrclib', 'netease', 'kugou', 'kuwo', 'lyricsovh'];

interface ParsedProxy {
  scheme: ProxyScheme;
  hostPort: string;
  username: string;
  password: string;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseProxyInput(raw: string, fallbackScheme: ProxyScheme = 'socks5'): ParsedProxy {
  let text = (raw || '').trim();
  let scheme: ProxyScheme = fallbackScheme;

  const schemeMatch = text.match(/^(socks5h|socks5|https|http):\/\/(.*)$/i);
  if (schemeMatch) {
    scheme = schemeMatch[1].toLowerCase() as ProxyScheme;
    text = schemeMatch[2].trim();
  }

  if (!text.includes('@')) {
    const parts = text.split(':');
    if (parts.length === 4 && /^\d+$/.test(parts[1])) {
      return { scheme, hostPort: `${parts[0]}:${parts[1]}`, username: parts[2], password: parts[3] };
    }
    return { scheme, hostPort: text, username: '', password: '' };
  }

  const atIdx = text.lastIndexOf('@');
  const authPart = text.slice(0, atIdx);
  const hostPort = text.slice(atIdx + 1);
  const colonIdx = authPart.indexOf(':');
  if (colonIdx === -1) {
    return { scheme, hostPort, username: safeDecode(authPart), password: '' };
  }
  return {
    scheme,
    hostPort,
    username: safeDecode(authPart.slice(0, colonIdx)),
    password: safeDecode(authPart.slice(colonIdx + 1)),
  };
}

function composeProxyUrl(p: ParsedProxy): string {
  const host = p.hostPort.trim();
  if (!host) return '';
  if (p.username.trim() || p.password) {
    return `${p.scheme}://${encodeURIComponent(p.username.trim())}:${encodeURIComponent(p.password)}@${host}`;
  }
  return `${p.scheme}://${host}`;
}

function formatHotkey(combo: string): string {
  return combo
    .replace('ArrowRight', '→')
    .replace('ArrowLeft', '←')
    .replace('ArrowUp', '↑')
    .replace('ArrowDown', '↓')
    .replace('Space', tr('Пробел', 'Space'));
}

function eventToCombo(e: React.KeyboardEvent): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null;
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  const keyName = e.code === 'Space' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  parts.push(keyName);
  return parts.join('+');
}

function Toggle({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
        checked ? 'bg-ink' : 'bg-ink/[0.16]'
      } ${disabled ? 'cursor-not-allowed opacity-40' : ''}`}
    >
      <span
        className={`absolute top-0.5 h-4 w-4 rounded-full bg-canvas transition-transform ${
          checked ? 'left-[1.125rem]' : 'left-0.5'
        }`}
      />
    </button>
  );
}

function SettingRow({
  title,
  desc,
  children,
}: {
  title: string;
  desc?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 py-4 md:flex-row md:items-center md:justify-between md:gap-6">
      <div className="min-w-0 flex-1">
        <div className="text-[0.875rem] font-medium text-ink md:text-[0.8125rem]">{title}</div>
        {desc && <div className="mt-0.5 text-[0.75rem] leading-relaxed text-ink/50 md:text-[0.6875rem]">{desc}</div>}
      </div>
      <div className="shrink-0 self-start md:self-auto">{children}</div>
    </div>
  );
}

function SectionTitle({ title, desc }: { title: string; desc?: string }) {
  return (
    <div className="border-b border-ink/[0.08] pb-3.5 md:pb-4">
      <h2 className="text-lg font-bold tracking-tight text-ink md:text-base">{title}</h2>
      {desc && <p className="mt-1 text-[0.78rem] leading-relaxed text-ink/50 md:text-xs">{desc}</p>}
    </div>
  );
}

export function SettingsView({
  settings,
  initialSection = 'appearance',
  theme,
  showHomeLyrics,
  providers,
  onChange,
  onToggleTheme,
  onToggleHomeLyrics,
  onReplaySplash,
  onOpenEq,
  onRefreshProviders,
  onClose,
  onOpenAccountPlaylist,
  onSyncAccountPlaylist,
  sleepTimerMode = null,
  sleepRemainingSec = null,
  onSetSleepTimer,
  updateInfo,
  checkingUpdate,
  onCheckUpdate,
  onInstallUpdate,
  onOpenChangelog,
  notify,
}: SettingsViewProps) {
  const isAndroid = isAndroidRuntime();
  const isTv = isTvRuntime();
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [mobileInDetail, setMobileInDetail] = useState<boolean>(initialSection === 'accounts');

  useEffect(() => {
    setSection(initialSection);
    if (initialSection === 'accounts') setMobileInDetail(true);
  }, [initialSection]);

  // Capture-phase Android Back inside Settings mobile detail -> return to section list
  useEffect(() => {
    if (!mobileInDetail) return;
    const onNativeBack = (e: Event) => {
      if (window.innerWidth <= 768) {
        e.stopImmediatePropagation();
        e.preventDefault();
        setMobileInDetail(false);
      }
    };
    window.addEventListener('unison-back', onNativeBack, true);
    return () => window.removeEventListener('unison-back', onNativeBack, true);
  }, [mobileInDetail]);

  useEffect(() => {
    if (section === 'updates' && !updateInfo && !checkingUpdate) {
      onCheckUpdate?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section]);

  // BLACK LIST rules state
  const [blRules, setBlRules] = useState<BlacklistRule[]>([]);
  const [loadingBlRules, setLoadingBlRules] = useState(false);

  useEffect(() => {
    if (section !== 'blacklist') return;
    let alive = true;
    setLoadingBlRules(true);
    void api
      .getBlacklistRules()
      .then((res) => {
        if (alive) setBlRules(res);
      })
      .catch(() => {
        if (alive) setBlRules([]);
      })
      .finally(() => {
        if (alive) setLoadingBlRules(false);
      });
    return () => {
      alive = false;
    };
  }, [section]);

  // Proxy state
  const [scheme, setScheme] = useState<ProxyScheme>(() => parseProxyInput(settings.proxy_url).scheme);
  const [hostPort, setHostPort] = useState(() => parseProxyInput(settings.proxy_url).hostPort);
  const [username, setUsername] = useState(() => parseProxyInput(settings.proxy_url).username);
  const [password, setPassword] = useState(() => parseProxyInput(settings.proxy_url).password);
  const [authEnabled, setAuthEnabled] = useState(() => {
    const p = parseProxyInput(settings.proxy_url);
    return Boolean(p.username || p.password);
  });
  const [showPass, setShowPass] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ProxyTestResult | null>(null);

  // Hotkey capture & cache clearing
  const [recordingKey, setRecordingKey] = useState<string | null>(null);
  const [clearingScope, setClearingScope] = useState<'lyrics' | 'streams' | 'all' | null>(null);

  useEffect(() => {
    const currentComposed = composeProxyUrl({
      scheme,
      hostPort,
      username: authEnabled ? username : '',
      password: authEnabled ? password : '',
    });
    if (settings.proxy_url && settings.proxy_url !== currentComposed) {
      const p = parseProxyInput(settings.proxy_url);
      setScheme(p.scheme);
      setHostPort(p.hostPort);
      setUsername(p.username);
      setPassword(p.password);
      setAuthEnabled(Boolean(p.username || p.password));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.proxy_url]);

  const applyProxyParts = (next: Partial<ParsedProxy> & { authEnabled?: boolean }) => {
    const nextScheme = next.scheme ?? scheme;
    const nextHost = next.hostPort ?? hostPort;
    const nextAuth = next.authEnabled ?? authEnabled;
    const nextUser = next.username ?? username;
    const nextPass = next.password ?? password;
    setScheme(nextScheme);
    setHostPort(nextHost);
    setAuthEnabled(nextAuth);
    setUsername(nextUser);
    setPassword(nextPass);
    onChange({
      proxy_url: composeProxyUrl({
        scheme: nextScheme,
        hostPort: nextHost,
        username: nextAuth ? nextUser : '',
        password: nextAuth ? nextPass : '',
      }),
    });
  };

  const handleHostChange = (value: string) => {
    if (value.includes('://') || value.includes('@') || value.split(':').length === 4) {
      const p = parseProxyInput(value, scheme);
      applyProxyParts({
        scheme: p.scheme,
        hostPort: p.hostPort,
        username: p.username,
        password: p.password,
        authEnabled: Boolean(p.username || p.password),
      });
      return;
    }
    applyProxyParts({ hostPort: value });
  };

  const handleTestProxy = async () => {
    const composed = composeProxyUrl({
      scheme,
      hostPort,
      username: authEnabled ? username : '',
      password: authEnabled ? password : '',
    });
    if (!composed) {
      notify(tr('Укажите адрес прокси (host:port)', 'Enter proxy address (host:port)'), 'error');
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testProxy(composed);
      setTestResult(res);
      if (res.ok) notify(tr(`Прокси работает${res.exit_ip ? ` · ${res.exit_ip}` : ''}`, `Proxy connected${res.exit_ip ? ` · ${res.exit_ip}` : ''}`));
      else notify(res.error || tr('Не удалось подключиться через прокси', 'Failed to connect via proxy'), 'error');
    } catch (e) {
      notify(e instanceof Error ? e.message : tr('Ошибка проверки прокси', 'Proxy test failed'), 'error');
    } finally {
      setTesting(false);
    }
  };

  const handleClearCache = async (scope: 'lyrics' | 'streams' | 'all') => {
    setClearingScope(scope);
    try {
      const res = await api.clearCache(scope);
      if (scope === 'lyrics') notify(tr(`Кэш текстов очищен (${res.cleared_lyrics})`, `Lyrics cache cleared (${res.cleared_lyrics})`));
      else if (scope === 'streams') notify(tr('Кэш аудиопотоков очищен', 'Audio stream cache cleared'));
      else notify(tr(`Кэш полностью очищен (тексты: ${res.cleared_lyrics})`, `Cache cleared (lyrics: ${res.cleared_lyrics})`));
    } catch (e) {
      notify(e instanceof Error ? e.message : tr('Не удалось очистить кэш', 'Failed to clear cache'), 'error');
    } finally {
      setClearingScope(null);
    }
  };

  const moveItem = <T extends string>(list: T[], idx: number, dir: -1 | 1): T[] => {
    const target = idx + dir;
    if (target < 0 || target >= list.length) return list;
    const next = [...list];
    const [item] = next.splice(idx, 1);
    next.splice(target, 0, item);
    return next;
  };

  const connectedCount = providers.filter((p) => p.account?.connected).length;
  const lyricsPriority = settings.lyrics_priority?.length
    ? settings.lyrics_priority
    : DEFAULT_LYRICS_PRIORITY;
  const hotkeys = { ...DEFAULT_HOTKEYS, ...(settings.hotkeys || {}) };
  const globalHotkeys = { ...DEFAULT_GLOBAL_HOTKEYS, ...(settings.global_hotkeys || {}) };

  const navItems: { id: SettingsSection; label: string; icon: React.ReactNode; meta?: string }[] = [
    {
      id: 'accounts',
      label: tr('Аккаунты', 'Accounts'),
      icon: <UserCircle2 className="h-4 w-4" />,
      meta: connectedCount > 0 ? String(connectedCount) : undefined,
    },
    { id: 'appearance', label: tr('Интерфейс', 'Appearance'), icon: <Palette className="h-4 w-4" /> },
    { id: 'audio', label: tr('Звук', 'Audio'), icon: <Volume2 className="h-4 w-4" /> },
    { id: 'lyrics', label: tr('Тексты', 'Lyrics'), icon: <Mic2 className="h-4 w-4" /> },
    {
      id: 'blacklist',
      label: 'BLACK LIST',
      icon: <Shield className="h-4 w-4" />,
      meta: blRules.length > 0 ? String(blRules.length) : undefined,
    },
    ...(!isAndroid
      ? [{ id: 'hotkeys' as SettingsSection, label: tr('Хоткеи', 'Hotkeys'), icon: <Keyboard className="h-4 w-4" /> }]
      : []),
    {
      id: 'network',
      label: tr('Сеть и прокси', 'Network & Proxy'),
      icon: <Globe className="h-4 w-4" />,
      meta: settings.proxy_enabled ? tr('Вкл', 'On') : undefined,
    },
    { id: 'system', label: tr('Система', 'System'), icon: <Cpu className="h-4 w-4" /> },
    {
      id: 'updates',
      label: tr('Обновления', 'Updates'),
      icon: <Download className="h-4 w-4" />,
      meta: updateInfo?.has_update ? '!' : undefined,
    },
  ];

  const activeNavItem = navItems.find((n) => n.id === section) ?? navItems[0];

  return (
    <div
      className="frosted-window mobile-glass-fullscreen flex h-full w-full flex-col overflow-hidden rounded-none border-0 text-ink md:mx-auto md:h-[min(calc(100vh-7.5rem),42rem)] md:w-[min(calc(100%-2.5rem),58rem)] md:flex-row md:rounded-2xl md:border md:!bg-canvas/95"
      style={{ paddingBottom: 'var(--safe-bottom, 0px)' }}
    >
      {/* Left Navigation Sidebar — on mobile acts as full-screen section picker (master-detail) */}
      <aside
        className={`w-full shrink-0 flex-col md:flex md:w-56 md:border-b-0 md:border-r md:border-ink/[0.08] md:py-5 ${
          mobileInDetail ? 'hidden' : 'flex min-h-0 flex-1 overflow-y-auto pt-3'
        }`}
      >
        <div className="flex items-center justify-between px-4 pb-3 md:px-5 md:pb-4">
          <span className="text-[1.45rem] font-black tracking-tight text-ink md:text-[0.72rem] md:font-semibold md:uppercase md:tracking-[0.22em] md:text-ink/50">
            {tr('Настройки', 'Settings')}
          </span>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={tr('Закрыть настройки', 'Close settings')}
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink/[0.07] text-ink/70 transition active:scale-90 active:bg-ink/[0.14] hover:bg-ink/[0.14] hover:text-ink ${
                isTv ? '' : 'md:hidden'
              }`}
            >
              <X strokeWidth={1.6} className="h-4 w-4" />
            </button>
          )}
        </div>

        <nav className="flex flex-1 flex-col divide-y divide-ink/[0.07] px-4 md:block md:space-y-0.5 md:divide-y-0 md:px-2.5">
          {navItems.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setRecordingKey(null);
                  setSection(item.id);
                  setMobileInDetail(true);
                }}
                className={`flex w-full items-center justify-between gap-3 py-3.5 text-left transition active:opacity-70 md:rounded-xl md:px-3 md:py-2 md:text-[0.8125rem] ${
                  active
                    ? 'text-ink md:bg-ink md:font-semibold md:text-canvas'
                    : 'text-ink/85 hover:text-ink md:text-ink/65 md:hover:bg-ink/[0.06]'
                }`}
              >
                <span className="flex min-w-0 items-center gap-3 md:gap-2.5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink/[0.07] text-ink/80 md:h-auto md:w-auto md:bg-transparent md:text-current md:opacity-65">
                    {item.icon}
                  </span>
                  <span className="truncate text-[0.95rem] font-semibold md:text-[0.8125rem] md:font-normal">
                    {item.label}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {item.meta && (
                    <span
                      className={`rounded-full bg-ink/[0.09] px-2 py-0.5 tabular-nums text-[0.68rem] font-semibold text-ink/70 md:bg-transparent md:px-0 md:py-0 md:text-[0.625rem] ${
                        active ? 'md:text-canvas/75' : 'md:text-ink/40'
                      }`}
                    >
                      {item.meta}
                    </span>
                  )}
                  <ChevronRight className="h-4 w-4 text-ink/35 md:hidden" />
                </span>
              </button>
            );
          })}
        </nav>

        <div className="px-4 pb-6 pt-4 text-[0.68rem] tabular-nums text-ink/35 md:px-5 md:pb-0 md:pt-3 md:text-[0.625rem]">
          Unison · v0.2.2
        </div>
      </aside>

      {/* Right Scrollable Settings Content — on mobile shown after picking a section */}
      <div
        className={`min-w-0 flex-1 flex-col overflow-hidden md:flex ${
          mobileInDetail ? 'flex' : 'hidden'
        }`}
      >
        {/* Mobile detail header with Back arrow + section name + sleek close X */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-ink/[0.08] px-3 py-2.5 md:hidden">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setRecordingKey(null);
                setMobileInDetail(false);
              }}
              aria-label={tr('Назад к разделам', 'Back to sections')}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink/[0.07] text-ink/80 transition active:scale-90"
            >
              <ArrowLeft strokeWidth={1.7} className="h-4 w-4" />
            </button>
            <span className="truncate text-base font-bold tracking-tight text-ink">
              {activeNavItem.label}
            </span>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={tr('Закрыть настройки', 'Close settings')}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink/[0.07] text-ink/70 transition active:scale-90 active:bg-ink/[0.14]"
            >
              <X strokeWidth={1.6} className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-7 md:py-6">
        {section === 'accounts' && (
          <div key="sec-accounts" className="view-enter">
            <AccountsView
              embedded
              providers={providers}
              onRefreshProviders={onRefreshProviders}
              onOpenAccountPlaylist={onOpenAccountPlaylist}
              onSyncAccountPlaylist={onSyncAccountPlaylist}
              notify={notify}
            />
          </div>
        )}

        {section === 'appearance' && (
          <div key="sec-appearance" className="view-enter space-y-1">
            <SectionTitle
              title={tr('Интерфейс и тема', 'Appearance & Theme')}
              desc={tr('Язык, внешний вид окна, масштаб элементов и поведение чёрной дыры.', 'Language, theme, UI scale, and black hole behavior.')}
            />
            <div className="divide-y divide-ink/[0.07]">
              <SettingRow
                title={tr('Язык интерфейса', 'Interface language')}
                desc={tr('Мгновенно переключает язык всех окон и меню Unison.', 'Immediately switches language across all windows and menus.')}
              >
                <div className="flex items-center gap-1.5">
                  {([
                    ['ru', 'Русский'],
                    ['en', 'English'],
                  ] as const).map(([code, label]) => {
                    const active = (settings.language ?? 'ru') === code;
                    return (
                      <button
                        key={code}
                        type="button"
                        onClick={() => onChange({ language: code })}
                        className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                          active
                            ? 'bg-ink text-canvas'
                            : 'border border-ink/[0.14] text-ink/65 hover:border-ink/40 hover:text-ink'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </SettingRow>

              <SettingRow
                title={tr('Тема оформления', 'Theme')}
                desc={tr('Можно также переключать кликом по логотипу Unison в шапке.', 'You can also toggle it by clicking the Unison logo in the header.')}
              >
                <button
                  type="button"
                  onClick={onToggleTheme}
                  className="inline-flex items-center gap-2 rounded-full border border-ink/[0.14] bg-ink/[0.04] px-3.5 py-1.5 text-xs font-medium text-ink transition hover:bg-ink hover:text-canvas"
                >
                  {theme === 'dark' ? (
                    <>
                      <Moon className="h-3.5 w-3.5" /> {tr('Тёмная', 'Dark')}
                    </>
                  ) : (
                    <>
                      <Sun className="h-3.5 w-3.5" /> {tr('Светлая', 'Light')}
                    </>
                  )}
                </button>
              </SettingRow>

              {!isAndroid && (
              <SettingRow
                title={tr('Иконка приложения', 'App icon')}
                desc={tr('Стиль иконки «Затмение» для окна, панели задач и системного трея.', 'Eclipse icon style for the window, taskbar, and system tray.')}
              >
                <div className="flex items-center gap-2">
                  {([
                    ['dark', tr('Тёмная', 'Dark'), '/icons/icon-dark.png'],
                    ['light', tr('Светлая', 'Light'), '/icons/icon-light.png'],
                  ] as const).map(([variant, label, src]) => {
                    const active = (settings.app_icon_variant || 'dark') === variant;
                    return (
                      <button
                        key={variant}
                        type="button"
                        onClick={() => {
                          onChange({ app_icon_variant: variant });
                          void window.pywebview?.api?.set_app_icon?.(variant);
                        }}
                        className={`flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition ${
                          active
                            ? 'border-ink bg-ink text-canvas'
                            : 'border-ink/[0.14] bg-ink/[0.03] text-ink/75 hover:border-ink/35 hover:text-ink'
                        }`}
                      >
                        <img src={src} alt={label} className="h-6 w-6 rounded-md" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              </SettingRow>
              )}

              <SettingRow
                title={tr('Масштаб интерфейса', 'UI scale')}
                desc={tr('Множитель поверх адаптивного скейла от размера окна.', 'Multiplier on top of adaptive window scaling.')}
              >
                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    min={0.8}
                    max={1.3}
                    step={0.05}
                    value={settings.ui_scale_mul ?? 1}
                    onChange={(e) => onChange({ ui_scale_mul: parseFloat(e.target.value) })}
                    className="studio-slider w-28"
                  />
                  <span className="w-10 text-right tabular-nums text-xs font-semibold">
                    {Math.round((settings.ui_scale_mul ?? 1) * 100)}%
                  </span>
                </div>
              </SettingRow>

              {!(isAndroid && !isTv) && (
              <SettingRow
                title={tr('Текст на главном экране', 'Home screen lyrics')}
                desc={tr('Показывать колонку текста слева от чёрной дыры.', 'Show the lyrics column beside the black hole.')}
              >
                <Toggle
                  checked={showHomeLyrics}
                  onChange={onToggleHomeLyrics}
                  label={tr('Текст на главном экране', 'Home screen lyrics')}
                />
              </SettingRow>
              )}

              {onReplaySplash && (
                <SettingRow
                  title={tr('Анимация и звук запуска', 'Launch animation & sound')}
                  desc={tr('Заставка ● UNISON → чёрная дыра с фирменным звуковым акцентом.', 'Splash ● UNISON → black hole transition with signature chime.')}
                >
                  <button
                    type="button"
                    onClick={onReplaySplash}
                    className="rounded-full border border-ink/[0.14] bg-ink/[0.04] px-3.5 py-1.5 text-xs font-medium text-ink transition hover:bg-ink hover:text-canvas"
                  >
                    {tr('Проиграть', 'Preview')}
                  </button>
                </SettingRow>
              )}

              <SettingRow
                title={tr('Качество фона', 'Background quality')}
                desc={tr('Число частиц, чёткость и размытие окон. В «Минимум» и «Статика» размытие отключается для разгрузки встройки.', 'Particle count, resolution, and glass blur. Low and Static disable blur to reduce integrated GPU load.')}
              >
                <div className="flex flex-wrap justify-end gap-1">
                  {([
                    { id: 'max', label: tr('Максимум', 'Max') },
                    { id: 'balanced', label: tr('Баланс', 'Balanced') },
                    { id: 'low', label: tr('Минимум', 'Low') },
                    { id: 'static', label: tr('Статика', 'Static') },
                  ] as const).map((opt) => {
                    const active = (settings.bh_quality ?? 'max') === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onChange({ bh_quality: opt.id })}
                        className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                          active
                            ? 'bg-ink text-canvas'
                            : 'border border-ink/[0.14] text-ink/65 hover:border-ink/40 hover:text-ink'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </SettingRow>

              <SettingRow
                title={tr('Реакция чёрной дыры на звук', 'Audio-reactive black hole')}
                desc={tr('Пульсация обода от киков и дрожание частиц от 808 баса.', 'Rim pulse on kicks and particle tremor on 808 sub-bass.')}
              >
                <Toggle
                  checked={settings.bh_audio_reactive ?? true}
                  onChange={(v) => onChange({ bh_audio_reactive: v })}
                  label={tr('Реакция на звук', 'Audio reactive')}
                  disabled={(settings.bh_quality ?? 'max') === 'static'}
                />
              </SettingRow>

              <SettingRow title={tr('Сила пульсации (кики)', 'Pulse intensity (kicks)')}>
                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.1}
                    disabled={!(settings.bh_audio_reactive ?? true) || (settings.bh_quality ?? 'max') === 'static'}
                    value={settings.bh_kick_intensity ?? 1}
                    onChange={(e) => onChange({ bh_kick_intensity: parseFloat(e.target.value) })}
                    className="studio-slider w-28 disabled:opacity-40"
                  />
                  <span className="w-10 text-right tabular-nums text-xs font-semibold">
                    {Math.round((settings.bh_kick_intensity ?? 1) * 100)}%
                  </span>
                </div>
              </SettingRow>

              <SettingRow title={tr('Тряска частиц (бас)', 'Particle tremor (bass)')}>
                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.1}
                    disabled={!(settings.bh_audio_reactive ?? true) || (settings.bh_quality ?? 'max') === 'static'}
                    value={settings.bh_bass_tremor ?? 1}
                    onChange={(e) => onChange({ bh_bass_tremor: parseFloat(e.target.value) })}
                    className="studio-slider w-28 disabled:opacity-40"
                  />
                  <span className="w-10 text-right tabular-nums text-xs font-semibold">
                    {Math.round((settings.bh_bass_tremor ?? 1) * 100)}%
                  </span>
                </div>
              </SettingRow>
            </div>
          </div>
        )}

        {section === 'audio' && (
          <div key="sec-audio" className="view-enter space-y-1">
            <SectionTitle
              title={tr('Звук и воспроизведение', 'Audio & Playback')}
              desc={tr('Качество потока, переходы и замена цензурированных версий.', 'Stream quality, crossfade, and uncensored track replacement.')}
            />
            <div className="divide-y divide-ink/[0.07]">
              <SettingRow title={tr('Качество аудио', 'Audio quality')} desc={tr('Влияет на выбираемый поток и расход трафика.', 'Controls stream bitrate and data usage.')}>
                <div className="flex gap-1">
                  {(['high', 'medium', 'low'] as const).map((q) => {
                    const active = settings.audio_quality === q;
                    const label = q === 'high' ? tr('Высокое', 'High') : q === 'medium' ? tr('Среднее', 'Medium') : tr('Экономия', 'Low');
                    return (
                      <button
                        key={q}
                        type="button"
                        onClick={() => onChange({ audio_quality: q })}
                        className={`rounded-full px-3 py-1 text-xs transition ${
                          active
                            ? 'bg-ink font-semibold text-canvas'
                            : 'bg-ink/[0.06] text-ink/60 hover:bg-ink/[0.12] hover:text-ink'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </SettingRow>

              <SettingRow title={tr('Эквалайзер', 'Equalizer')} desc={tr('10-полосная параметрическая консоль с кривой АЧХ.', '10-band parametric EQ console with live frequency curve.')}>
                <button
                  type="button"
                  onClick={onOpenEq}
                  className="inline-flex items-center gap-1.5 rounded-full border border-ink/[0.14] bg-ink/[0.04] px-3.5 py-1.5 text-xs font-medium text-ink transition hover:bg-ink hover:text-canvas"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" /> {tr('Открыть EQ', 'Open EQ')}
                </button>
              </SettingRow>

              <SettingRow
                title={tr('Плавный переход (Crossfade)', 'Crossfade')}
                desc={tr('Сохраняется в профиле (0 — без перекрытия).', 'Saved in profile (0 = disabled).')}
              >
                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    min={0}
                    max={10}
                    step={1}
                    value={settings.crossfade_sec ?? 0}
                    onChange={(e) => onChange({ crossfade_sec: parseInt(e.target.value, 10) })}
                    className="studio-slider w-24"
                  />
                  <span className="w-10 text-right tabular-nums text-xs font-semibold">
                    {settings.crossfade_sec ?? 0} {tr('с', 's')}
                  </span>
                </div>
              </SettingRow>

              <SettingRow
                title={tr('Нормализация громкости', 'Volume normalization')}
                desc={tr('Выравнивать уровень громкости между площадками.', 'Level loudness evenly across streaming platforms.')}
              >
                <Toggle
                  checked={Boolean(settings.normalize_volume)}
                  onChange={(v) => onChange({ normalize_volume: v })}
                  label={tr('Нормализация громкости', 'Volume normalization')}
                />
              </SettingRow>

              <SettingRow
                title={tr('Автоподбор при недоступности', 'Auto fallback when unavailable')}
                desc={tr('Искать копию трека на другой площадке, если основной поток не открылся.', 'Search another platform if the primary stream fails.')}
              >
                <Toggle
                  checked={settings.auto_match_fallback}
                  onChange={(v) => onChange({ auto_match_fallback: v })}
                  label={tr('Автоподбор трека', 'Auto fallback')}
                />
              </SettingRow>

              <SettingRow
                title={tr('BLACK LIST — автозамена цензуры', 'BLACK LIST — auto-replace censored')}
                desc={tr('При включении автоматически ищет и подставляет версии без цензуры в любом плейлисте, альбоме и очереди.', 'Automatically finds and substitutes uncensored versions across playlists, albums, and queue.')}
              >
                <Toggle
                  checked={Boolean(settings.auto_replace_censored)}
                  onChange={(v) => onChange({ auto_replace_censored: v })}
                  label="BLACK LIST"
                />
              </SettingRow>

              <SettingRow
                title={tr('Предпочитать Explicit', 'Prefer Explicit')}
                desc={tr('Искать версии без цензуры при проверке плейлистов.', 'Prefer original uncensored releases during matching.')}
              >
                <Toggle
                  checked={settings.prefer_explicit}
                  onChange={(v) => onChange({ prefer_explicit: v })}
                  label={tr('Предпочитать Explicit', 'Prefer Explicit')}
                />
              </SettingRow>

              <div className="py-4">
                <div className="mb-2.5 text-[0.8125rem] font-medium">
                  {tr('Приоритет источников без цензуры', 'Uncensored source priority')}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {settings.uncensored_sources.map((src, idx) => {
                    const meta = ALL_SOURCES.find((s) => s.id === src);
                    return (
                      <div
                        key={src}
                        className="inline-flex items-center gap-1 rounded-full bg-ink/[0.06] px-2.5 py-1 text-xs"
                      >
                        <span className="tabular-nums text-[0.625rem] text-ink/40">{idx + 1}.</span>
                        <span className="font-medium">{meta ? getSourceLabel(meta) : src}</span>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() =>
                            onChange({ uncensored_sources: moveItem(settings.uncensored_sources, idx, -1) })
                          }
                          className="ml-0.5 rounded p-0.5 text-ink/45 hover:text-ink disabled:opacity-25"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === settings.uncensored_sources.length - 1}
                          onClick={() =>
                            onChange({ uncensored_sources: moveItem(settings.uncensored_sources, idx, 1) })
                          }
                          className="rounded p-0.5 text-ink/45 hover:text-ink disabled:opacity-25"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {section === 'lyrics' && (
          <div key="sec-lyrics" className="view-enter space-y-1">
            <SectionTitle
              title={tr('Тексты песен', 'Lyrics')}
              desc={tr('Порядок поиска источников, автопрокрут и размер шрифта в режиме фокуса.', 'Source search order, auto-scroll, and focus mode font size.')}
            />
            <div className="divide-y divide-ink/[0.07]">
              <SettingRow
                title={tr('Автопрокрут обычных текстов', 'Auto-scroll plain lyrics')}
                desc={tr('Плавно двигать несинхронизированные тексты по прогрессу трека.', 'Smoothly scroll unsynced lyrics with track progress.')}
              >
                <Toggle
                  checked={settings.lyrics_auto_follow ?? true}
                  onChange={(v) => onChange({ lyrics_auto_follow: v })}
                  label={tr('Автопрокрут обычных текстов', 'Auto-scroll plain lyrics')}
                />
              </SettingRow>

              <SettingRow
                title={tr('Размер шрифта в режиме фокуса', 'Focus mode font size')}
                desc={tr('Крупный текст рядом с чёрной дырой.', 'Large typography beside the black hole.')}
              >
                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    min={0.8}
                    max={1.3}
                    step={0.05}
                    value={settings.lyrics_font_scale ?? 1}
                    onChange={(e) => onChange({ lyrics_font_scale: parseFloat(e.target.value) })}
                    className="studio-slider w-28"
                  />
                  <span className="w-10 text-right tabular-nums text-xs font-semibold">
                    {Math.round((settings.lyrics_font_scale ?? 1) * 100)}%
                  </span>
                </div>
              </SettingRow>

              <div className="py-4">
                <div className="mb-1 text-[0.8125rem] font-medium">{tr('Приоритет источников текста', 'Lyrics source priority')}</div>
                <div className="mb-3 text-[0.6875rem] text-ink/50">
                  {tr('Верхний источник используется первым при автоматическом поиске.', 'The top source is checked first during automatic lookup.')}
                </div>
                <div className="divide-y divide-ink/[0.06] rounded-xl border border-ink/[0.09] bg-ink/[0.025]">
                  {lyricsPriority.map((id, idx) => (
                    <div
                      key={id}
                      className="flex items-center justify-between px-4 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-3">
                        <span className="w-4 tabular-nums text-ink/35">{idx + 1}</span>
                        <span className="font-medium">{getLyricsLabel(id)}</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() =>
                            onChange({ lyrics_priority: moveItem(lyricsPriority, idx, -1) })
                          }
                          className="rounded p-1 text-ink/45 transition hover:bg-ink/[0.08] hover:text-ink disabled:opacity-20"
                          aria-label={tr('Выше', 'Move up')}
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === lyricsPriority.length - 1}
                          onClick={() =>
                            onChange({ lyrics_priority: moveItem(lyricsPriority, idx, 1) })
                          }
                          className="rounded p-1 text-ink/45 transition hover:bg-ink/[0.08] hover:text-ink disabled:opacity-20"
                          aria-label={tr('Ниже', 'Move down')}
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {section === 'network' && (
          <div key="sec-network" className="view-enter space-y-1">
            <SectionTitle
              title={tr('Сеть и прокси', 'Network & Proxy')}
              desc={tr('Маршрутизация трафика для YouTube, SoundCloud, Spotify и других площадок.', 'Traffic routing for YouTube, SoundCloud, Spotify, and other platforms.')}
            />
            <div className="divide-y divide-ink/[0.07]">
              <SettingRow
                title={tr('Использовать прокси', 'Use proxy')}
                desc={tr('Включает SOCKS5 / HTTP / HTTPS прокси для выбранных сервисов.', 'Enables SOCKS5 / HTTP / HTTPS proxy for selected services.')}
              >
                <Toggle
                  checked={settings.proxy_enabled}
                  onChange={(v) => onChange({ proxy_enabled: v })}
                  label={tr('Использовать прокси', 'Use proxy')}
                />
              </SettingRow>

              <div className="space-y-3.5 py-4">
                <div className="flex flex-wrap gap-1.5">
                  {PROXY_SCHEMES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => applyProxyParts({ scheme: s.id })}
                      className={`rounded-full px-3 py-1 text-[0.6875rem] font-medium transition ${
                        scheme === s.id
                          ? 'bg-ink text-canvas'
                          : 'bg-ink/[0.06] text-ink/60 hover:bg-ink/[0.12] hover:text-ink'
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>

                <input
                  value={hostPort}
                  onChange={(e) => handleHostChange(e.target.value)}
                  placeholder={PROXY_SCHEMES.find((s) => s.id === scheme)?.hint || '127.0.0.1:10808'}
                  className="w-full rounded-xl border border-ink/[0.12] bg-ink/[0.035] px-4 py-2 text-xs text-ink placeholder:text-ink/35 focus:border-ink/50 focus:outline-none"
                />

                <div className="flex items-center justify-between">
                  <span className="text-xs text-ink/65">{tr('Авторизация (логин / пароль)', 'Authentication (user / pass)')}</span>
                  <Toggle
                    checked={authEnabled}
                    onChange={(v) => applyProxyParts({ authEnabled: v })}
                    label={tr('Авторизация прокси', 'Proxy authentication')}
                  />
                </div>

                {authEnabled && (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <input
                      value={username}
                      onChange={(e) => applyProxyParts({ username: e.target.value })}
                      placeholder={tr('Логин', 'Username')}
                      className="rounded-xl border border-ink/[0.12] bg-ink/[0.035] px-3.5 py-2 text-xs text-ink placeholder:text-ink/35 focus:border-ink/50 focus:outline-none"
                    />
                    <div className="relative">
                      <input
                        type={showPass ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => applyProxyParts({ password: e.target.value })}
                        placeholder={tr('Пароль', 'Password')}
                        className="w-full rounded-xl border border-ink/[0.12] bg-ink/[0.035] px-3.5 py-2 pr-9 text-xs text-ink placeholder:text-ink/35 focus:border-ink/50 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPass((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink/45 hover:text-ink"
                      >
                        {showPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: 'soundcloud', label: tr('Только SC', 'SC only') },
                        { id: 'youtube', label: tr('Только YT', 'YT only') },
                        { id: 'youtube_soundcloud', label: 'YT + SC' },
                        { id: 'foreign', label: tr('Зарубежные', 'Foreign') },
                        { id: 'all', label: tr('Весь трафик', 'All traffic') },
                      ] as { id: ProxyScope; label: string }[]
                    ).map((sc) => (
                      <button
                        key={sc.id}
                        type="button"
                        onClick={() => onChange({ proxy_scope: sc.id })}
                        className={`rounded-full px-3 py-1 text-[0.6875rem] transition ${
                          settings.proxy_scope === sc.id
                            ? 'bg-ink font-semibold text-canvas'
                            : 'bg-ink/[0.06] text-ink/60 hover:bg-ink/[0.12] hover:text-ink'
                        }`}
                      >
                        {sc.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleTestProxy()}
                    disabled={testing}
                    className="inline-flex items-center gap-1.5 rounded-full bg-ink px-4 py-1.5 text-xs font-semibold text-canvas transition hover:opacity-90 disabled:opacity-40"
                  >
                    {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {tr('Проверить', 'Test')}
                  </button>
                </div>

                {!isAndroid && (
                <p className="text-[0.6875rem] leading-relaxed text-ink/45">
                  {tr('Если YouTube работает через Zapret — выберите «Только SC»: YouTube пойдёт напрямую (без bot-check), а SoundCloud — через прокси.', 'If YouTube works via Zapret, choose “SC only”: YouTube connects directly while SoundCloud uses the proxy.')}
                </p>
                )}

                {testResult && (
                  <div className="flex items-center gap-2 rounded-xl border border-ink/[0.09] bg-ink/[0.03] px-3.5 py-2 text-xs">
                    {testResult.ok ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-ink" />
                    ) : (
                      <XCircle className="h-4 w-4 shrink-0 text-ink/60" />
                    )}
                    <span className="text-ink/80">
                      {testResult.ok
                        ? tr(
                            `Соединение активно${testResult.exit_ip ? ` · IP ${testResult.exit_ip}` : ''} (YT: ${testResult.youtube_ok ? `${testResult.youtube_ms ?? 0} мс` : '—'}, SC: ${testResult.soundcloud_ok ? `${testResult.soundcloud_ms ?? 0} мс` : '—'})`,
                            `Connected${testResult.exit_ip ? ` · IP ${testResult.exit_ip}` : ''} (YT: ${testResult.youtube_ok ? `${testResult.youtube_ms ?? 0} ms` : '—'}, SC: ${testResult.soundcloud_ok ? `${testResult.soundcloud_ms ?? 0} ms` : '—'})`,
                          )
                        : testResult.error || tr('Не удалось подключиться через прокси', 'Failed to connect via proxy')}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {section === 'blacklist' && (
          <div key="sec-blacklist" className="view-enter space-y-4">
            <SectionTitle
              title={tr('BLACK LIST и ручные привязки', 'BLACK LIST & manual rules')}
              desc={tr('Управляйте закреплёнными версиями без цензуры и треками в белом списке (всегда играть оригинал).', 'Manage pinned uncensored versions and whitelisted tracks (always play original).')}
            />
            <div className="divide-y divide-ink/[0.07]">
              <SettingRow
                title={tr('Автоматически заменять цензуру', 'Auto-replace censored tracks')}
                desc={tr('Следующие треки ищутся без цензуры ещё до начала воспроизведения.', 'Upcoming tracks are resolved to uncensored versions before playback starts.')}
              >
                <Toggle
                  checked={Boolean(settings.auto_replace_censored)}
                  onChange={(v) => onChange({ auto_replace_censored: v })}
                  label={tr('Автоматически заменять цензуру', 'Auto-replace censored tracks')}
                />
              </SettingRow>
              <SettingRow
                title={tr('Предпочитать Explicit-релизы', 'Prefer Explicit releases')}
                desc={tr('Давать приоритет оригинальным неизменённым версиям.', 'Prioritize original unaltered releases.')}
              >
                <Toggle
                  checked={settings.prefer_explicit ?? true}
                  onChange={(v) => onChange({ prefer_explicit: v })}
                  label={tr('Предпочитать Explicit', 'Prefer Explicit')}
                />
              </SettingRow>
            </div>

            <div className="pt-2">
              <div className="mb-2.5 flex items-center justify-between text-[0.6875rem] font-bold uppercase tracking-[0.18em] text-ink/45">
                <span>{tr('Сохранённые правила', 'Saved rules')} ({blRules.length})</span>
                <span className="font-normal normal-case tracking-normal text-ink/40">
                  {isAndroid
                    ? tr('Меню «…» на треке → «BLACK LIST · Правило…»', 'Track “…” menu → “BLACK LIST · Rule…”')
                    : tr('ПКМ по треку → «BLACK LIST · Правило…»', 'Right-click a track → “BLACK LIST · Rule…”')}
                </span>
              </div>
              {loadingBlRules ? (
                <div className="flex items-center gap-2 py-8 text-xs text-ink/50">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {tr('Загрузка правил…', 'Loading rules…')}
                </div>
              ) : blRules.length === 0 ? (
                <div className="rounded-xl border border-ink/[0.08] bg-ink/[0.02] px-4 py-6 text-center text-xs text-ink/45">
                  {tr('Пока нет ни одного закреплённого или добавленного в белый список трека.', 'No pinned or whitelisted tracks yet.')}
                </div>
              ) : (
                <div className="divide-y divide-ink/[0.07] rounded-xl border border-ink/[0.09] bg-ink/[0.02]">
                  {blRules.map((rule) => (
                    <div key={rule.original_uid} className="flex items-center gap-3 px-4 py-2.5 text-xs">
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[0.625rem] font-semibold ${
                          rule.action === 'whitelist'
                            ? 'bg-ink/[0.09] text-ink/75'
                            : 'bg-ink text-canvas'
                        }`}
                      >
                        {rule.action === 'whitelist' ? (
                          <>
                            <ShieldCheck className="h-2.5 w-2.5" />
                            {tr('Белый список', 'Whitelist')}
                          </>
                        ) : (
                          <>
                            <Pin className="h-2.5 w-2.5" />
                            {tr('Закреплён', 'Pinned')}
                          </>
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-ink">
                          {rule.original_track.title} — {rule.original_track.artists.join(', ')}
                        </div>
                        {rule.action === 'pin' && rule.replacement_track && (
                          <div className="truncate text-[0.6875rem] text-ink/45">
                            → {rule.replacement_track.title} ({rule.replacement_track.provider})
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          void api.deleteBlacklistRule(rule.original_uid).then(() => {
                            setBlRules((cur) => cur.filter((r) => r.original_uid !== rule.original_uid));
                            notify(tr('Правило удалено', 'Rule removed'));
                          });
                        }}
                        className="shrink-0 rounded-full p-1.5 text-ink/45 transition hover:bg-ink/10 hover:text-ink"
                        aria-label={tr('Удалить правило', 'Delete rule')}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {section === 'hotkeys' && (
          <div key="sec-hotkeys" className="view-enter space-y-5">
            <SectionTitle
              title={tr('Горячие клавиши и палитра команд', 'Hotkeys & command palette')}
              desc={tr('Нажмите на кнопку комбинации и введите нужное сочетание. Esc отменяет запись.', 'Click a shortcut button and press your key combo. Esc cancels recording.')}
            />

            {/* In-app hotkeys */}
            <div>
              <div className="mb-2.5 flex items-center justify-between">
                <div className="flex items-center gap-2 text-[0.8125rem] font-medium">
                  <Keyboard className="h-3.5 w-3.5 text-ink/55" />
                  <span>{tr('Внутри приложения', 'In-app')}</span>
                </div>
                <button
                  type="button"
                  onClick={() => onChange({ hotkeys: { ...DEFAULT_HOTKEYS } })}
                  className="text-[0.6875rem] text-ink/45 transition hover:text-ink"
                >
                  {tr('Сбросить', 'Reset')}
                </button>
              </div>
              <div className="divide-y divide-ink/[0.06] rounded-xl border border-ink/[0.09] bg-ink/[0.025]">
                {HOTKEY_LABELS.map((hk) => {
                  const isRec = recordingKey === `app:${hk.key}`;
                  return (
                    <div key={hk.key} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                      <div className="min-w-0">
                        <div className="text-ink/85">{getHotkeyLabel(hk.key)}</div>
                        {getHotkeyDesc(hk.key) && <div className="text-[0.625rem] text-ink/40">{getHotkeyDesc(hk.key)}</div>}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setRecordingKey(isRec ? null : `app:${hk.key}`)}
                          onKeyDown={(e) => {
                            if (!isRec) return;
                            e.preventDefault();
                            e.stopPropagation();
                            if (e.key === 'Escape') {
                              setRecordingKey(null);
                              return;
                            }
                            if (e.key === 'Backspace' || e.key === 'Delete') {
                              onChange({ hotkeys: { ...hotkeys, [hk.key]: '' } });
                              setRecordingKey(null);
                              return;
                            }
                            const combo = eventToCombo(e);
                            if (combo) {
                              onChange({ hotkeys: { ...hotkeys, [hk.key]: combo } });
                              setRecordingKey(null);
                            }
                          }}
                          className={`min-w-[7rem] rounded-lg px-2.5 py-1 text-center font-mono text-[0.6875rem] transition ${
                            isRec
                              ? 'bg-ink text-canvas'
                              : 'bg-ink/[0.07] text-ink/80 hover:bg-ink/[0.14]'
                          }`}
                        >
                          {isRec ? tr('Нажмите…', 'Press key…') : hotkeys[hk.key] ? formatHotkey(hotkeys[hk.key]) : tr('Не задано', 'Not set')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Global OS hotkeys */}
            <div>
              <div className="mb-2.5 flex items-center justify-between">
                <div>
                  <div className="text-[0.8125rem] font-medium">{tr('Глобальные хоткеи (работают в фоне)', 'Global hotkeys (background)')}</div>
                  <div className="text-[0.6875rem] text-ink/45">
                    {tr('Срабатывают в играх и любых программах через Windows API.', 'Work over games and other apps via Windows API.')}
                  </div>
                </div>
                <Toggle
                  checked={settings.global_hotkeys_enabled ?? true}
                  onChange={(v) => onChange({ global_hotkeys_enabled: v })}
                  label={tr('Глобальные хоткеи', 'Global hotkeys')}
                />
              </div>
              <div className="divide-y divide-ink/[0.06] rounded-xl border border-ink/[0.09] bg-ink/[0.025]">
                {GLOBAL_HOTKEY_LABELS.map((hk) => {
                  const isRec = recordingKey === `global:${hk.key}`;
                  return (
                    <div key={hk.key} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                      <span className="text-ink/80">{getGlobalHotkeyLabel(hk.key)}</span>
                      <button
                        type="button"
                        onClick={() => setRecordingKey(isRec ? null : `global:${hk.key}`)}
                        onKeyDown={(e) => {
                          if (!isRec) return;
                          e.preventDefault();
                          e.stopPropagation();
                          if (e.key === 'Escape') {
                            setRecordingKey(null);
                            return;
                          }
                          if (e.key === 'Backspace' || e.key === 'Delete') {
                            onChange({ global_hotkeys: { ...globalHotkeys, [hk.key]: '' } });
                            setRecordingKey(null);
                            return;
                          }
                          const combo = eventToCombo(e);
                          if (combo) {
                            onChange({ global_hotkeys: { ...globalHotkeys, [hk.key]: combo } });
                            setRecordingKey(null);
                          }
                        }}
                        className={`min-w-[7rem] rounded-lg px-2.5 py-1 text-center font-mono text-[0.6875rem] transition ${
                          isRec
                            ? 'bg-ink text-canvas'
                            : 'bg-ink/[0.07] text-ink/80 hover:bg-ink/[0.14]'
                        }`}
                      >
                        {isRec
                          ? tr('Нажмите…', 'Press key…')
                          : globalHotkeys[hk.key]
                          ? formatHotkey(globalHotkeys[hk.key])
                          : tr('Не задано', 'Not set')}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {section === 'system' && (
          <div key="sec-system" className="view-enter space-y-1">
            <SectionTitle
              title={tr('Система и данные', 'System & Data')}
              desc={
                isAndroid
                  ? tr('Таймер сна и управление локальным кэшем.', 'Sleep timer and local cache management.')
                  : tr('Поведение окна, системный трей, Discord, таймер сна и кэш.', 'Window behavior, system tray, Discord, sleep timer, and cache.')
              }
            />
            <div className="divide-y divide-ink/[0.07]">
              {!isAndroid && (
              <>
              <SettingRow
                title={tr('Сворачивать в трей при закрытии', 'Minimize to tray on close')}
                desc={tr('Кнопка ✕ скрывает окно в область уведомлений Windows — музыка продолжает играть.', 'The ✕ button hides the window to the Windows tray while music keeps playing.')}
              >
                <Toggle
                  checked={settings.close_to_tray ?? true}
                  onChange={(v) => onChange({ close_to_tray: v })}
                  label={tr('Сворачивать в трей', 'Minimize to tray')}
                />
              </SettingRow>

              <SettingRow
                title="Discord Rich Presence"
                desc={tr('Показывать текущий трек в статусе Discord (если запущено десктопное приложение Discord).', 'Show your current track on Discord (requires desktop Discord app).')}
              >
                <Toggle
                  checked={settings.discord_rpc_enabled ?? true}
                  onChange={(v) => onChange({ discord_rpc_enabled: v })}
                  label="Discord Rich Presence"
                />
              </SettingRow>

              <SettingRow
                title={tr('Запоминать размер и положение окна', 'Remember window size & position')}
                desc={tr('Восстанавливать геометрию окна при следующем запуске.', 'Restore window geometry on next launch.')}
              >
                <Toggle
                  checked={settings.window_remember_bounds ?? true}
                  onChange={(v) => onChange({ window_remember_bounds: v })}
                  label={tr('Запоминать размер окна', 'Remember window bounds')}
                />
              </SettingRow>

              <SettingRow
                title={tr('Запускать развёрнутым', 'Start maximized')}
                desc={tr('Открывать приложение сразу на весь экран.', 'Open the app maximized on launch.')}
              >
                <Toggle
                  checked={Boolean(settings.window_start_maximized)}
                  onChange={(v) => onChange({ window_start_maximized: v })}
                  label={tr('Запускать развёрнутым', 'Start maximized')}
                />
              </SettingRow>
              </>
              )}

              {onSetSleepTimer && (
                <div className="py-4">
                  <div className="mb-2.5 flex items-center justify-between">
                    <div className="flex items-center gap-2 text-[0.8125rem] font-medium">
                      <Timer className="h-3.5 w-3.5 text-ink/55" />
                      <span>{tr('Таймер сна', 'Sleep timer')}</span>
                    </div>
                    {sleepRemainingSec != null && sleepRemainingSec > 0 && (
                      <span className="tabular-nums text-[0.6875rem] text-ink/55">
                        {tr(`Осталось ${Math.ceil(sleepRemainingSec / 60)} мин`, `${Math.ceil(sleepRemainingSec / 60)} min left`)}
                      </span>
                    )}
                    {sleepTimerMode === 'track' && (
                      <span className="text-[0.6875rem] text-ink/55">{tr('После текущего трека', 'After current track')}</span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {([
                      [null, tr('Выкл', 'Off')],
                      [15, tr('15 мин', '15 min')],
                      [30, tr('30 мин', '30 min')],
                      [45, tr('45 мин', '45 min')],
                      [60, tr('60 мин', '60 min')],
                      ['track', tr('После трека', 'End of track')],
                    ] as const).map(([val, label]) => {
                      const active = sleepTimerMode === val;
                      return (
                        <button
                          key={String(val)}
                          type="button"
                          onClick={() => onSetSleepTimer(val)}
                          className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                            active
                              ? 'bg-ink text-canvas'
                              : 'border border-ink/[0.14] text-ink/70 hover:bg-ink/[0.06] hover:text-ink'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Cache & Reset */}
              <div className="py-4">
                <div className="mb-3 flex items-center gap-2 text-[0.8125rem] font-medium">
                  <Trash2 className="h-3.5 w-3.5 text-ink/55" />
                  <span>{tr('Кэш и сброс', 'Cache & reset')}</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={clearingScope !== null}
                    onClick={() => void handleClearCache('lyrics')}
                    className="inline-flex items-center gap-1.5 rounded-full border border-ink/[0.14] bg-ink/[0.04] px-3.5 py-1.5 text-xs text-ink/80 transition hover:bg-ink hover:text-canvas disabled:opacity-40"
                  >
                    {clearingScope === 'lyrics' && <Loader2 className="h-3 w-3 animate-spin" />}
                    {tr('Очистить тексты', 'Clear lyrics')}
                  </button>
                  <button
                    type="button"
                    disabled={clearingScope !== null}
                    onClick={() => void handleClearCache('streams')}
                    className="inline-flex items-center gap-1.5 rounded-full border border-ink/[0.14] bg-ink/[0.04] px-3.5 py-1.5 text-xs text-ink/80 transition hover:bg-ink hover:text-canvas disabled:opacity-40"
                  >
                    {clearingScope === 'streams' && <Loader2 className="h-3 w-3 animate-spin" />}
                    {tr('Очистить потоки', 'Clear streams')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onChange({
                        ui_scale_mul: 1,
                        bh_quality: 'max',
                        bh_audio_reactive: true,
                        bh_kick_intensity: 1,
                        bh_bass_tremor: 1,
                        lyrics_auto_follow: true,
                        lyrics_font_scale: 1,
                        lyrics_priority: [...DEFAULT_LYRICS_PRIORITY],
                        crossfade_sec: 0,
                        normalize_volume: false,
                        hotkeys: { ...DEFAULT_HOTKEYS },
                      });
                      notify(tr('Настройки сброшены к значениям по умолчанию', 'Settings reset to defaults'));
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full border border-ink/[0.14] px-3.5 py-1.5 text-xs text-ink/60 transition hover:bg-ink hover:text-canvas"
                  >
                    <RotateCcw className="h-3 w-3" /> {tr('Сбросить настройки', 'Reset settings')}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between pt-4 text-[0.6875rem] text-ink/40">
                <div>
                  Unison · <span className="tabular-nums">v{updateInfo?.current_version || '0.2.2'}</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {section === 'updates' && (
          <div key="sec-updates" className="view-enter space-y-1">
            <SectionTitle
              title={tr('Обновления', 'Updates')}
              desc={tr('Автоматическая загрузка новых релизов с GitHub и история всех изменений.', 'Automatic GitHub release updates and full patch history.')}
            />
            <div className="divide-y divide-ink/[0.07]">
              <SettingRow
                title={tr('Текущая версия', 'Current version')}
                desc={
                  updateInfo?.has_update
                    ? tr(`Доступна новая версия v${updateInfo.latest_version}`, `New version v${updateInfo.latest_version} is available`)
                    : updateInfo?.error
                    ? tr('Не удалось проверить обновления — проверьте соединение с GitHub.', 'Could not check updates — verify GitHub connectivity.')
                    : tr('Установлена актуальная версия Unison.', 'You are running the latest version of Unison.')
                }
              >
                <div className="flex items-center gap-2">
                  <span className="rounded-full border border-ink/[0.14] px-3 py-1 font-mono text-xs font-semibold tabular-nums text-ink/80">
                    v{updateInfo?.current_version || '0.2.2'}
                  </span>
                  {updateInfo?.has_update && onInstallUpdate && (
                    <button
                      type="button"
                      onClick={onInstallUpdate}
                      className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3.5 py-1.5 text-xs font-semibold text-canvas transition hover:opacity-85"
                    >
                      {tr('Обновить до', 'Update to')} v{updateInfo.latest_version}
                    </button>
                  )}
                </div>
              </SettingRow>

              <SettingRow
                title={tr('Автообновление', 'Auto-update')}
                desc={tr('Автоматически проверять GitHub и устанавливать новые версии Unison.', 'Automatically check GitHub and install new Unison releases.')}
              >
                <Toggle
                  checked={settings.auto_update ?? true}
                  onChange={(v) => onChange({ auto_update: v })}
                  label={tr('Автообновление', 'Auto-update')}
                />
              </SettingRow>

              <SettingRow
                title={tr('Проверить обновления', 'Check for updates')}
                desc={tr('Выполнить ручную проверку последних релизов прямо сейчас.', 'Manually check GitHub for the latest release right now.')}
              >
                <button
                  type="button"
                  disabled={Boolean(checkingUpdate)}
                  onClick={onCheckUpdate}
                  className="inline-flex items-center gap-1.5 rounded-full border border-ink/[0.16] px-4 py-1.5 text-xs font-medium text-ink transition hover:bg-ink hover:text-canvas disabled:opacity-45"
                >
                  {checkingUpdate ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  {tr('Проверить обновления', 'Check for updates')}
                </button>
              </SettingRow>

              <SettingRow
                title={tr('Последние изменения', 'Latest changes')}
                desc={tr('Открыть список изменений всех версий Unison — от самой новой к старой.', 'View patch notes for all Unison versions from newest to oldest.')}
              >
                <button
                  type="button"
                  onClick={onOpenChangelog}
                  className="inline-flex items-center gap-1.5 rounded-full border border-ink/[0.16] px-4 py-1.5 text-xs font-medium text-ink transition hover:bg-ink hover:text-canvas"
                >
                  <History className="h-3.5 w-3.5" />
                  {tr('Последние изменения', 'Latest changes')}
                </button>
              </SettingRow>
            </div>
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
