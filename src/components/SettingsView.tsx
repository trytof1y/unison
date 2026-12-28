import { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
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
import { AccountsView } from './AccountsView';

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

const LYRICS_LABELS: Record<string, string> = {
  yandex: 'Яндекс Музыка',
  lrclib: 'LRCLIB',
  netease: 'NetEase',
  kugou: 'Kugou',
  kuwo: 'Kuwo',
  lyricsovh: 'Lyrics.ovh',
};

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
    .replace('Space', 'Пробел');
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
    <div className="flex items-center justify-between gap-6 py-4">
      <div className="min-w-0 flex-1">
        <div className="text-[0.8125rem] font-medium text-ink">{title}</div>
        {desc && <div className="mt-0.5 text-[0.6875rem] leading-relaxed text-ink/50">{desc}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function SectionTitle({ title, desc }: { title: string; desc?: string }) {
  return (
    <div className="border-b border-ink/[0.08] pb-4">
      <h2 className="text-base font-bold tracking-tight text-ink">{title}</h2>
      {desc && <p className="mt-1 text-xs text-ink/50">{desc}</p>}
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
  const [section, setSection] = useState<SettingsSection>(initialSection);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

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
      notify('Укажите адрес прокси (host:port)', 'error');
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testProxy(composed);
      setTestResult(res);
      if (res.ok) notify(`Прокси работает${res.exit_ip ? ` · ${res.exit_ip}` : ''}`);
      else notify(res.error || 'Не удалось подключиться через прокси', 'error');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Ошибка проверки прокси', 'error');
    } finally {
      setTesting(false);
    }
  };

  const handleClearCache = async (scope: 'lyrics' | 'streams' | 'all') => {
    setClearingScope(scope);
    try {
      const res = await api.clearCache(scope);
      if (scope === 'lyrics') notify(`Кэш текстов очищен (${res.cleared_lyrics})`);
      else if (scope === 'streams') notify('Кэш аудиопотоков очищен');
      else notify(`Кэш полностью очищен (тексты: ${res.cleared_lyrics})`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Не удалось очистить кэш', 'error');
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
      label: 'Аккаунты',
      icon: <UserCircle2 className="h-4 w-4" />,
      meta: connectedCount > 0 ? String(connectedCount) : undefined,
    },
    { id: 'appearance', label: 'Интерфейс', icon: <Palette className="h-4 w-4" /> },
    { id: 'audio', label: 'Звук', icon: <Volume2 className="h-4 w-4" /> },
    { id: 'lyrics', label: 'Тексты', icon: <Mic2 className="h-4 w-4" /> },
    {
      id: 'blacklist',
      label: 'BLACK LIST',
      icon: <Shield className="h-4 w-4" />,
      meta: blRules.length > 0 ? String(blRules.length) : undefined,
    },
    { id: 'hotkeys', label: 'Хоткеи', icon: <Keyboard className="h-4 w-4" /> },
    {
      id: 'network',
      label: 'Сеть и прокси',
      icon: <Globe className="h-4 w-4" />,
      meta: settings.proxy_enabled ? 'Вкл' : undefined,
    },
    { id: 'system', label: 'Система', icon: <Cpu className="h-4 w-4" /> },
    {
      id: 'updates',
      label: 'Обновления',
      icon: <Download className="h-4 w-4" />,
      meta: updateInfo?.has_update ? '!' : undefined,
    },
  ];

  return (
    <div className="frosted-window mx-auto flex h-[min(calc(100vh-7.5rem),42rem)] w-[min(calc(100%-2.5rem),58rem)] overflow-hidden rounded-2xl !bg-canvas/95 text-ink">
      {/* Left Navigation Sidebar */}
      <aside className="flex w-52 shrink-0 flex-col border-r border-ink/[0.08] py-5 sm:w-56">
        <div className="px-5 pb-4 text-[0.6875rem] font-bold uppercase tracking-[0.22em] text-ink/40">
          Настройки
        </div>
        <nav className="flex-1 space-y-0.5 px-2.5">
          {navItems.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setRecordingKey(null);
                  setSection(item.id);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[0.8125rem] transition ${
                  active
                    ? 'bg-ink font-semibold text-canvas'
                    : 'text-ink/65 hover:bg-ink/[0.06] hover:text-ink'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className={active ? 'opacity-100' : 'opacity-65'}>{item.icon}</span>
                  <span className="truncate">{item.label}</span>
                </span>
                {item.meta && (
                  <span
                    className={`shrink-0 tabular-nums text-[0.625rem] ${
                      active ? 'text-canvas/75' : 'text-ink/40'
                    }`}
                  >
                    {item.meta}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
        <div className="px-5 pt-3 text-[0.625rem] tabular-nums text-ink/35">
          Unison · v0.2.0
        </div>
      </aside>

      {/* Right Scrollable Settings Content */}
      <div className="min-w-0 flex-1 overflow-y-auto px-7 py-6">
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
              title="Интерфейс и тема"
              desc="Внешний вид окна, масштаб элементов и поведение чёрной дыры."
            />
            <div className="divide-y divide-ink/[0.07]">
              <SettingRow
                title="Тема оформления"
                desc="Можно также переключать кликом по логотипу Unison в шапке."
              >
                <button
                  type="button"
                  onClick={onToggleTheme}
                  className="inline-flex items-center gap-2 rounded-full border border-ink/[0.14] bg-ink/[0.04] px-3.5 py-1.5 text-xs font-medium text-ink transition hover:bg-ink hover:text-canvas"
                >
                  {theme === 'dark' ? (
                    <>
                      <Moon className="h-3.5 w-3.5" /> Тёмная
                    </>
                  ) : (
                    <>
                      <Sun className="h-3.5 w-3.5" /> Светлая
                    </>
                  )}
                </button>
              </SettingRow>

              <SettingRow
                title="Иконка приложения"
                desc="Стиль иконки «Затмение» для окна, панели задач и системного трея."
              >
                <div className="flex items-center gap-2">
                  {([
                    ['dark', 'Тёмная', '/icons/icon-dark.png'],
                    ['light', 'Светлая', '/icons/icon-light.png'],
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

              <SettingRow
                title="Масштаб интерфейса"
                desc="Множитель поверх адаптивного скейла от размера окна."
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

              <SettingRow
                title="Текст на главном экране"
                desc="Показывать колонку текста слева от чёрной дыры."
              >
                <Toggle
                  checked={showHomeLyrics}
                  onChange={onToggleHomeLyrics}
                  label="Текст на главном экране"
                />
              </SettingRow>

              {onReplaySplash && (
                <SettingRow
                  title="Анимация и звук запуска"
                  desc="Заставка ● UNISON → чёрная дыра с фирменным звуковым акцентом."
                >
                  <button
                    type="button"
                    onClick={onReplaySplash}
                    className="rounded-full border border-ink/[0.14] bg-ink/[0.04] px-3.5 py-1.5 text-xs font-medium text-ink transition hover:bg-ink hover:text-canvas"
                  >
                    Проиграть
                  </button>
                </SettingRow>
              )}

              <SettingRow
                title="Качество фона"
                desc="Число частиц, чёткость и размытие окон. В «Минимум» и «Статика» размытие отключается для разгрузки встройки."
              >
                <div className="flex flex-wrap justify-end gap-1">
                  {([
                    { id: 'max', label: 'Максимум' },
                    { id: 'balanced', label: 'Баланс' },
                    { id: 'low', label: 'Минимум' },
                    { id: 'static', label: 'Статика' },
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
                title="Реакция чёрной дыры на звук"
                desc="Пульсация обода от киков и дрожание частиц от 808 баса."
              >
                <Toggle
                  checked={settings.bh_audio_reactive ?? true}
                  onChange={(v) => onChange({ bh_audio_reactive: v })}
                  label="Реакция на звук"
                  disabled={(settings.bh_quality ?? 'max') === 'static'}
                />
              </SettingRow>

              <SettingRow title="Сила пульсации (кики)">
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

              <SettingRow title="Тряска частиц (бас)">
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
              title="Звук и воспроизведение"
              desc="Качество потока, переходы и замена цензурированных версий."
            />
            <div className="divide-y divide-ink/[0.07]">
              <SettingRow title="Качество аудио" desc="Влияет на выбираемый поток и расход трафика.">
                <div className="flex gap-1">
                  {(['high', 'medium', 'low'] as const).map((q) => {
                    const active = settings.audio_quality === q;
                    const label = q === 'high' ? 'Высокое' : q === 'medium' ? 'Среднее' : 'Экономия';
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

              <SettingRow title="Эквалайзер" desc="10-полосная параметрическая консоль с кривой АЧХ.">
                <button
                  type="button"
                  onClick={onOpenEq}
                  className="inline-flex items-center gap-1.5 rounded-full border border-ink/[0.14] bg-ink/[0.04] px-3.5 py-1.5 text-xs font-medium text-ink transition hover:bg-ink hover:text-canvas"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" /> Открыть EQ
                </button>
              </SettingRow>

              <SettingRow
                title="Плавный переход (Crossfade)"
                desc="Сохраняется в профиле (0 — без перекрытия)."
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
                    {settings.crossfade_sec ?? 0} с
                  </span>
                </div>
              </SettingRow>

              <SettingRow
                title="Нормализация громкости"
                desc="Выравнивать уровень громкости между площадками."
              >
                <Toggle
                  checked={Boolean(settings.normalize_volume)}
                  onChange={(v) => onChange({ normalize_volume: v })}
                  label="Нормализация громкости"
                />
              </SettingRow>

              <SettingRow
                title="Автоподбор при недоступности"
                desc="Искать копию трека на другой площадке, если основной поток не открылся."
              >
                <Toggle
                  checked={settings.auto_match_fallback}
                  onChange={(v) => onChange({ auto_match_fallback: v })}
                  label="Автоподбор трека"
                />
              </SettingRow>

              <SettingRow
                title="BLACK LIST — автозамена цензуры"
                desc="При включении автоматически ищет и подставляет версии без цензуры в любом плейлисте, альбоме и очереди."
              >
                <Toggle
                  checked={Boolean(settings.auto_replace_censored)}
                  onChange={(v) => onChange({ auto_replace_censored: v })}
                  label="BLACK LIST"
                />
              </SettingRow>

              <SettingRow
                title="Предпочитать Explicit"
                desc="Искать версии без цензуры при проверке плейлистов."
              >
                <Toggle
                  checked={settings.prefer_explicit}
                  onChange={(v) => onChange({ prefer_explicit: v })}
                  label="Предпочитать Explicit"
                />
              </SettingRow>

              <div className="py-4">
                <div className="mb-2.5 text-[0.8125rem] font-medium">
                  Приоритет источников без цензуры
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
                        <span className="font-medium">{meta?.label || src}</span>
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
              title="Тексты песен"
              desc="Порядок поиска источников, автопрокрут и размер шрифта в режиме фокуса."
            />
            <div className="divide-y divide-ink/[0.07]">
              <SettingRow
                title="Автопрокрут обычных текстов"
                desc="Плавно двигать несинхронизированные тексты по прогрессу трека."
              >
                <Toggle
                  checked={settings.lyrics_auto_follow ?? true}
                  onChange={(v) => onChange({ lyrics_auto_follow: v })}
                  label="Автопрокрут обычных текстов"
                />
              </SettingRow>

              <SettingRow
                title="Размер шрифта в режиме фокуса"
                desc="Крупный текст рядом с чёрной дырой."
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
                <div className="mb-1 text-[0.8125rem] font-medium">Приоритет источников текста</div>
                <div className="mb-3 text-[0.6875rem] text-ink/50">
                  Верхний источник используется первым при автоматическом поиске.
                </div>
                <div className="divide-y divide-ink/[0.06] rounded-xl border border-ink/[0.09] bg-ink/[0.025]">
                  {lyricsPriority.map((id, idx) => (
                    <div
                      key={id}
                      className="flex items-center justify-between px-4 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-3">
                        <span className="w-4 tabular-nums text-ink/35">{idx + 1}</span>
                        <span className="font-medium">{LYRICS_LABELS[id] || id}</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() =>
                            onChange({ lyrics_priority: moveItem(lyricsPriority, idx, -1) })
                          }
                          className="rounded p-1 text-ink/45 transition hover:bg-ink/[0.08] hover:text-ink disabled:opacity-20"
                          aria-label="Выше"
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
                          aria-label="Ниже"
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
              title="Сеть и прокси"
              desc="Маршрутизация трафика для YouTube, SoundCloud, Spotify и других площадок."
            />
            <div className="divide-y divide-ink/[0.07]">
              <SettingRow
                title="Использовать прокси"
                desc="Включает SOCKS5 / HTTP / HTTPS прокси для выбранных сервисов."
              >
                <Toggle
                  checked={settings.proxy_enabled}
                  onChange={(v) => onChange({ proxy_enabled: v })}
                  label="Использовать прокси"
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
                  <span className="text-xs text-ink/65">Авторизация (логин / пароль)</span>
                  <Toggle
                    checked={authEnabled}
                    onChange={(v) => applyProxyParts({ authEnabled: v })}
                    label="Авторизация прокси"
                  />
                </div>

                {authEnabled && (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <input
                      value={username}
                      onChange={(e) => applyProxyParts({ username: e.target.value })}
                      placeholder="Логин"
                      className="rounded-xl border border-ink/[0.12] bg-ink/[0.035] px-3.5 py-2 text-xs text-ink placeholder:text-ink/35 focus:border-ink/50 focus:outline-none"
                    />
                    <div className="relative">
                      <input
                        type={showPass ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => applyProxyParts({ password: e.target.value })}
                        placeholder="Пароль"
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
                        { id: 'soundcloud', label: 'Только SC' },
                        { id: 'youtube', label: 'Только YT' },
                        { id: 'youtube_soundcloud', label: 'YT + SC' },
                        { id: 'foreign', label: 'Зарубежные' },
                        { id: 'all', label: 'Весь трафик' },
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
                    Проверить
                  </button>
                </div>

                <p className="text-[0.6875rem] leading-relaxed text-ink/45">
                  Если YouTube работает через Zapret — выберите «Только SC»: YouTube пойдёт напрямую (без bot-check), а SoundCloud — через прокси.
                </p>

                {testResult && (
                  <div className="flex items-center gap-2 rounded-xl border border-ink/[0.09] bg-ink/[0.03] px-3.5 py-2 text-xs">
                    {testResult.ok ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-ink" />
                    ) : (
                      <XCircle className="h-4 w-4 shrink-0 text-ink/60" />
                    )}
                    <span className="text-ink/80">
                      {testResult.ok
                        ? `Соединение активно${testResult.exit_ip ? ` · IP ${testResult.exit_ip}` : ''} (YT: ${testResult.youtube_ok ? `${testResult.youtube_ms ?? 0} мс` : '—'}, SC: ${testResult.soundcloud_ok ? `${testResult.soundcloud_ms ?? 0} мс` : '—'})`
                        : testResult.error || 'Не удалось подключиться через прокси'}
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
              title="BLACK LIST и ручные привязки"
              desc="Управляйте закреплёнными версиями без цензуры и треками в белом списке (всегда играть оригинал)."
            />
            <div className="divide-y divide-ink/[0.07]">
              <SettingRow
                title="Автоматически заменять цензуру"
                desc="Следующие треки ищутся без цензуры ещё до начала воспроизведения."
              >
                <Toggle
                  checked={Boolean(settings.auto_replace_censored)}
                  onChange={(v) => onChange({ auto_replace_censored: v })}
                  label="Автоматически заменять цензуру"
                />
              </SettingRow>
              <SettingRow
                title="Предпочитать Explicit-релизы"
                desc="Давать приоритет оригинальным неизменённым версиям."
              >
                <Toggle
                  checked={settings.prefer_explicit ?? true}
                  onChange={(v) => onChange({ prefer_explicit: v })}
                  label="Предпочитать Explicit"
                />
              </SettingRow>
            </div>

            <div className="pt-2">
              <div className="mb-2.5 flex items-center justify-between text-[0.6875rem] font-bold uppercase tracking-[0.18em] text-ink/45">
                <span>Сохранённые правила ({blRules.length})</span>
                <span className="font-normal normal-case tracking-normal text-ink/40">
                  ПКМ по треку → «BLACK LIST · Правило…»
                </span>
              </div>
              {loadingBlRules ? (
                <div className="flex items-center gap-2 py-8 text-xs text-ink/50">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Загрузка правил…
                </div>
              ) : blRules.length === 0 ? (
                <div className="rounded-xl border border-ink/[0.08] bg-ink/[0.02] px-4 py-6 text-center text-xs text-ink/45">
                  Пока нет ни одного закреплённого или добавленного в белый список трека.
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
                            Белый список
                          </>
                        ) : (
                          <>
                            <Pin className="h-2.5 w-2.5" />
                            Закреплён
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
                            notify('Правило удалено');
                          });
                        }}
                        className="shrink-0 rounded-full p-1.5 text-ink/45 transition hover:bg-ink/10 hover:text-ink"
                        aria-label="Удалить правило"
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
              title="Горячие клавиши и палитра команд"
              desc="Нажмите на кнопку комбинации и введите нужное сочетание. Esc отменяет запись."
            />

            {/* In-app hotkeys */}
            <div>
              <div className="mb-2.5 flex items-center justify-between">
                <div className="flex items-center gap-2 text-[0.8125rem] font-medium">
                  <Keyboard className="h-3.5 w-3.5 text-ink/55" />
                  <span>Внутри приложения</span>
                </div>
                <button
                  type="button"
                  onClick={() => onChange({ hotkeys: { ...DEFAULT_HOTKEYS } })}
                  className="text-[0.6875rem] text-ink/45 transition hover:text-ink"
                >
                  Сбросить
                </button>
              </div>
              <div className="divide-y divide-ink/[0.06] rounded-xl border border-ink/[0.09] bg-ink/[0.025]">
                {HOTKEY_LABELS.map((hk) => {
                  const isRec = recordingKey === `app:${hk.key}`;
                  return (
                    <div key={hk.key} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                      <div className="min-w-0">
                        <div className="text-ink/85">{hk.label}</div>
                        {hk.desc && <div className="text-[0.625rem] text-ink/40">{hk.desc}</div>}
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
                          {isRec ? 'Нажмите…' : hotkeys[hk.key] ? formatHotkey(hotkeys[hk.key]) : 'Не задано'}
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
                  <div className="text-[0.8125rem] font-medium">Глобальные хоткеи (работают в фоне)</div>
                  <div className="text-[0.6875rem] text-ink/45">
                    Срабатывают в играх и любых программах через Windows API.
                  </div>
                </div>
                <Toggle
                  checked={settings.global_hotkeys_enabled ?? true}
                  onChange={(v) => onChange({ global_hotkeys_enabled: v })}
                  label="Глобальные хоткеи"
                />
              </div>
              <div className="divide-y divide-ink/[0.06] rounded-xl border border-ink/[0.09] bg-ink/[0.025]">
                {GLOBAL_HOTKEY_LABELS.map((hk) => {
                  const isRec = recordingKey === `global:${hk.key}`;
                  return (
                    <div key={hk.key} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                      <span className="text-ink/80">{hk.label}</span>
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
                          ? 'Нажмите…'
                          : globalHotkeys[hk.key]
                          ? formatHotkey(globalHotkeys[hk.key])
                          : 'Не задано'}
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
              title="Система и данные"
              desc="Поведение окна, системный трей, Discord, таймер сна, кэш и обновления."
            />
            <div className="divide-y divide-ink/[0.07]">
              <SettingRow
                title="Сворачивать в трей при закрытии"
                desc="Кнопка ✕ скрывает окно в область уведомлений Windows — музыка продолжает играть."
              >
                <Toggle
                  checked={settings.close_to_tray ?? true}
                  onChange={(v) => onChange({ close_to_tray: v })}
                  label="Сворачивать в трей"
                />
              </SettingRow>

              <SettingRow
                title="Discord Rich Presence"
                desc="Показывать текущий трек в статусе Discord (если запущено десктопное приложение Discord)."
              >
                <Toggle
                  checked={settings.discord_rpc_enabled ?? true}
                  onChange={(v) => onChange({ discord_rpc_enabled: v })}
                  label="Discord Rich Presence"
                />
              </SettingRow>

              <SettingRow
                title="Запоминать размер и положение окна"
                desc="Восстанавливать геометрию окна при следующем запуске."
              >
                <Toggle
                  checked={settings.window_remember_bounds ?? true}
                  onChange={(v) => onChange({ window_remember_bounds: v })}
                  label="Запоминать размер окна"
                />
              </SettingRow>

              <SettingRow
                title="Запускать развёрнутым"
                desc="Открывать приложение сразу на весь экран."
              >
                <Toggle
                  checked={Boolean(settings.window_start_maximized)}
                  onChange={(v) => onChange({ window_start_maximized: v })}
                  label="Запускать развёрнутым"
                />
              </SettingRow>

              {onSetSleepTimer && (
                <div className="py-4">
                  <div className="mb-2.5 flex items-center justify-between">
                    <div className="flex items-center gap-2 text-[0.8125rem] font-medium">
                      <Timer className="h-3.5 w-3.5 text-ink/55" />
                      <span>Таймер сна</span>
                    </div>
                    {sleepRemainingSec != null && sleepRemainingSec > 0 && (
                      <span className="tabular-nums text-[0.6875rem] text-ink/55">
                        Осталось {Math.ceil(sleepRemainingSec / 60)} мин
                      </span>
                    )}
                    {sleepTimerMode === 'track' && (
                      <span className="text-[0.6875rem] text-ink/55">После текущего трека</span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {([
                      [null, 'Выкл'],
                      [15, '15 мин'],
                      [30, '30 мин'],
                      [45, '45 мин'],
                      [60, '60 мин'],
                      ['track', 'После трека'],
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
                  <span>Кэш и сброс</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={clearingScope !== null}
                    onClick={() => void handleClearCache('lyrics')}
                    className="inline-flex items-center gap-1.5 rounded-full border border-ink/[0.14] bg-ink/[0.04] px-3.5 py-1.5 text-xs text-ink/80 transition hover:bg-ink hover:text-canvas disabled:opacity-40"
                  >
                    {clearingScope === 'lyrics' && <Loader2 className="h-3 w-3 animate-spin" />}
                    Очистить тексты
                  </button>
                  <button
                    type="button"
                    disabled={clearingScope !== null}
                    onClick={() => void handleClearCache('streams')}
                    className="inline-flex items-center gap-1.5 rounded-full border border-ink/[0.14] bg-ink/[0.04] px-3.5 py-1.5 text-xs text-ink/80 transition hover:bg-ink hover:text-canvas disabled:opacity-40"
                  >
                    {clearingScope === 'streams' && <Loader2 className="h-3 w-3 animate-spin" />}
                    Очистить потоки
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
                      notify('Настройки сброшены к значениям по умолчанию');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full border border-ink/[0.14] px-3.5 py-1.5 text-xs text-ink/60 transition hover:bg-ink hover:text-canvas"
                  >
                    <RotateCcw className="h-3 w-3" /> Сбросить настройки
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between pt-4 text-[0.6875rem] text-ink/40">
                <div>
                  Unison Desktop · <span className="tabular-nums">v{updateInfo?.current_version || '0.2.1'}</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {section === 'updates' && (
          <div key="sec-updates" className="view-enter space-y-1">
            <SectionTitle
              title="Обновления"
              desc="Автоматическая загрузка новых релизов с GitHub и история всех изменений."
            />
            <div className="divide-y divide-ink/[0.07]">
              <SettingRow
                title="Текущая версия"
                desc={
                  updateInfo?.has_update
                    ? `Доступна новая версия v${updateInfo.latest_version}`
                    : updateInfo?.error
                    ? 'Не удалось проверить обновления — проверьте соединение с GitHub.'
                    : 'Установлена актуальная версия Unison.'
                }
              >
                <div className="flex items-center gap-2">
                  <span className="rounded-full border border-ink/[0.14] px-3 py-1 font-mono text-xs font-semibold tabular-nums text-ink/80">
                    v{updateInfo?.current_version || '0.2.1'}
                  </span>
                  {updateInfo?.has_update && onInstallUpdate && (
                    <button
                      type="button"
                      onClick={onInstallUpdate}
                      className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3.5 py-1.5 text-xs font-semibold text-canvas transition hover:opacity-85"
                    >
                      Обновить до v{updateInfo.latest_version}
                    </button>
                  )}
                </div>
              </SettingRow>

              <SettingRow
                title="Автообновление"
                desc="Автоматически проверять GitHub и устанавливать новые версии Unison."
              >
                <Toggle
                  checked={settings.auto_update ?? true}
                  onChange={(v) => onChange({ auto_update: v })}
                  label="Автообновление"
                />
              </SettingRow>

              <SettingRow
                title="Проверить обновления"
                desc="Выполнить ручную проверку последних релизов прямо сейчас."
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
                  Проверить обновления
                </button>
              </SettingRow>

              <SettingRow
                title="Последние изменения"
                desc="Открыть список изменений всех версий Unison — от самой новой к старой."
              >
                <button
                  type="button"
                  onClick={onOpenChangelog}
                  className="inline-flex items-center gap-1.5 rounded-full border border-ink/[0.16] px-4 py-1.5 text-xs font-medium text-ink transition hover:bg-ink hover:text-canvas"
                >
                  <History className="h-3.5 w-3.5" />
                  Последние изменения
                </button>
              </SettingRow>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
