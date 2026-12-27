import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  Loader2,
  Lock,
  ShieldAlert,
  Sliders,
  XCircle,
} from 'lucide-react';
import type { ProviderId, ProxyScope, ProxyTestResult, SettingsPayload } from '../types';
import { api } from '../lib/api';

interface SettingsViewProps {
  settings: SettingsPayload;
  onChange: (patch: Partial<SettingsPayload>) => void;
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

  // Handle common shop format: host:port:user:pass
  if (!text.includes('@')) {
    const parts = text.split(':');
    if (parts.length === 4 && /^\d+$/.test(parts[1])) {
      return {
        scheme,
        hostPort: `${parts[0]}:${parts[1]}`,
        username: parts[2],
        password: parts[3],
      };
    }
    return { scheme, hostPort: text, username: '', password: '' };
  }

  // Use last '@' so passwords containing '@' still work cleanly when unencoded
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
    const u = encodeURIComponent(p.username.trim());
    const pw = encodeURIComponent(p.password);
    return `${p.scheme}://${u}:${pw}@${host}`;
  }
  return `${p.scheme}://${host}`;
}

export function SettingsView({ settings, onChange, notify }: SettingsViewProps) {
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

  // Sync local fields if settings load asynchronously from backend on mount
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
      if (p.username || p.password) setAuthEnabled(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.proxy_url]);

  const commitProxy = (next: Partial<ParsedProxy> & { authOn?: boolean }) => {
    const s = next.scheme ?? scheme;
    const h = next.hostPort ?? hostPort;
    const a = next.authOn ?? authEnabled;
    const u = next.username ?? username;
    const pw = next.password ?? password;

    setScheme(s);
    setHostPort(h);
    setAuthEnabled(a);
    setUsername(u);
    setPassword(pw);

    onChange({
      proxy_url: composeProxyUrl({
        scheme: s,
        hostPort: h,
        username: a ? u : '',
        password: a ? pw : '',
      }),
    });
  };

  const handleHostInput = (raw: string) => {
    const trimmed = raw.trim();
    const looksFull =
      /^(socks5h|socks5|https|http):\/\//i.test(trimmed) ||
      trimmed.includes('@') ||
      (trimmed.split(':').length === 4 && /^\d+$/.test(trimmed.split(':')[1]));

    if (looksFull) {
      const p = parseProxyInput(trimmed, scheme);
      const hasAuth = Boolean(p.username || p.password);
      commitProxy({
        scheme: p.scheme,
        hostPort: p.hostPort,
        username: hasAuth ? p.username : username,
        password: hasAuth ? p.password : password,
        authOn: hasAuth ? true : authEnabled,
      });
      return;
    }
    commitProxy({ hostPort: raw });
  };

  const handleTestProxy = async () => {
    const url = composeProxyUrl({
      scheme,
      hostPort,
      username: authEnabled ? username : '',
      password: authEnabled ? password : '',
    });
    if (!url) {
      notify('Сначала введите адрес и порт прокси', 'error');
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testProxy(url);
      setTestResult(res);
      if (res.ok) notify('Прокси работает!');
      else notify(res.error || 'Прокси не ответил', 'error');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Ошибка проверки прокси', 'error');
    } finally {
      setTesting(false);
    }
  };

  const toggleSource = (id: ProviderId) => {
    const current = settings.uncensored_sources || ['soundcloud', 'youtube', 'vk', 'yandex'];
    if (current.includes(id)) {
      if (current.length === 1) return;
      onChange({ uncensored_sources: current.filter((x) => x !== id) });
    } else {
      onChange({ uncensored_sources: [...current, id] });
    }
  };

  const schemeMeta = PROXY_SCHEMES.find((s) => s.id === scheme) ?? PROXY_SCHEMES[0];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-zinc-100">Настройки</h2>
        <p className="mt-1 text-sm text-zinc-400">
          Сеть и прокси для зарубежных сервисов, автоподмена цензурированных треков и качество звука.
        </p>
      </div>

      {/* Proxy Section */}
      <section className="space-y-4 rounded-2xl border border-border bg-surface p-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
              <Globe className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">Прокси-сервер</h3>
              <p className="mt-0.5 text-xs text-zinc-400">
                Сначала выберите тип, ниже укажите сервер:порт и при необходимости логин/пароль.
              </p>
            </div>
          </div>
          <button
            onClick={() => onChange({ proxy_enabled: !settings.proxy_enabled })}
            className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
              settings.proxy_enabled ? 'bg-accent text-black' : 'bg-elevated text-zinc-400'
            }`}
          >
            {settings.proxy_enabled ? 'Вкл' : 'Выкл'}
          </button>
        </div>

        <div className="space-y-4">
          {/* Step 1: Proxy Type */}
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-300">
              1. Вид прокси
            </label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {PROXY_SCHEMES.map((s) => {
                const selected = scheme === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => commitProxy({ scheme: s.id })}
                    className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                      selected
                        ? 'border-accent/60 bg-accent-soft text-accent'
                        : 'border-border bg-canvas text-zinc-400 hover:border-zinc-700 hover:text-zinc-100'
                    }`}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step 2: Host:Port */}
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-300">
              2. Адрес и порт
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="flex flex-1 items-center overflow-hidden rounded-lg border border-border bg-canvas focus-within:border-accent">
                <span className="shrink-0 border-r border-border bg-elevated/80 px-3 py-2 font-mono text-xs text-accent">
                  {scheme}://
                </span>
                <input
                  type="text"
                  value={hostPort}
                  onChange={(e) => handleHostInput(e.target.value)}
                  placeholder={schemeMeta.hint}
                  className="w-full bg-transparent px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
                />
              </div>
              <button
                onClick={() => void handleTestProxy()}
                disabled={testing || !hostPort.trim()}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border bg-elevated px-4 py-2 text-xs font-medium text-zinc-100 transition hover:border-accent/50 hover:text-accent disabled:opacity-50"
              >
                {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Проверить
              </button>
            </div>
            <p className="mt-1.5 text-[11px] text-zinc-500">
              Можно вставить готовую строку вида <code className="text-zinc-400">host:port:login:password</code> или <code className="text-zinc-400">socks5://login:password@host:port</code> — поля заполнятся сами.
            </p>
          </div>

          {/* Step 3: Auth */}
          <div className="rounded-xl border border-border bg-canvas/70 p-3.5 space-y-3">
            <label className="flex cursor-pointer items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-xs font-medium text-zinc-200">
                <Lock className="h-3.5 w-3.5 text-zinc-400" />
                Авторизация (логин и пароль)
              </span>
              <input
                type="checkbox"
                checked={authEnabled}
                onChange={(e) => commitProxy({ authOn: e.target.checked })}
                className="h-4 w-4 rounded border-border bg-canvas accent-[#eab308]"
              />
            </label>

            {authEnabled && (
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">Логин</label>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => commitProxy({ username: e.target.value })}
                    placeholder="user"
                    autoComplete="off"
                    className="w-full rounded-lg border border-border bg-canvas px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-accent focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">Пароль</label>
                  <div className="relative">
                    <input
                      type={showPass ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => commitProxy({ password: e.target.value })}
                      placeholder="••••••••"
                      autoComplete="off"
                      className="w-full rounded-lg border border-border bg-canvas px-3 py-2 pr-9 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-accent focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass((v) => !v)}
                      className="absolute right-2.5 top-2 text-zinc-500 hover:text-zinc-200"
                      title="Показать / скрыть пароль"
                    >
                      {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Step 4: Scope */}
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-300">
              3. Где применять
            </label>
            <select
              value={settings.proxy_scope}
              onChange={(e) => onChange({ proxy_scope: e.target.value as ProxyScope })}
              className="w-full rounded-lg border border-border bg-canvas px-3 py-2 text-xs text-zinc-100 focus:border-accent focus:outline-none"
            >
              <option value="foreign">Только зарубежные (YouTube, SoundCloud, Spotify, LRCLIB) — рекомендуется</option>
              <option value="youtube_soundcloud">Только YouTube и SoundCloud</option>
              <option value="all">Весь трафик (включая Яндекс Музыку и VK)</option>
            </select>
          </div>

          {testResult && (
            <div className="grid gap-2 rounded-xl border border-border bg-canvas p-3 text-xs sm:grid-cols-3">
              <div className="flex items-center gap-2">
                {testResult.youtube_ok ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <XCircle className="h-4 w-4 text-red-400" />
                )}
                <span>
                  YouTube {testResult.youtube_ms != null ? `(${testResult.youtube_ms} мс)` : ''}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {testResult.soundcloud_ok ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <XCircle className="h-4 w-4 text-red-400" />
                )}
                <span>
                  SoundCloud {testResult.soundcloud_ms != null ? `(${testResult.soundcloud_ms} мс)` : ''}
                </span>
              </div>
              <div className="truncate text-zinc-400">
                IP: <span className="font-mono text-zinc-200">{testResult.exit_ip || '—'}</span>
              </div>
              {testResult.error && (
                <div className="text-[11px] text-amber-400 sm:col-span-3">{testResult.error}</div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Auto-replace censored tracks */}
      <section className="space-y-4 rounded-2xl border border-border bg-surface p-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">Автоподмена цензурированных треков</h3>
              <p className="mt-0.5 text-xs text-zinc-400">
                При импорте и синхронизации плейлистов ищет полные/Explicit версии вместо помеченных Clean, Radio Edit, Censored или недоступных треков. Оригинал сохраняется — можно откатить в один клик.
              </p>
            </div>
          </div>
          <button
            onClick={() => onChange({ auto_replace_censored: !settings.auto_replace_censored })}
            className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
              settings.auto_replace_censored ? 'bg-accent text-black' : 'bg-elevated text-zinc-400'
            }`}
          >
            {settings.auto_replace_censored ? 'Вкл' : 'Выкл'}
          </button>
        </div>

        <label className="flex cursor-pointer items-center gap-2.5 text-xs text-zinc-300">
          <input
            type="checkbox"
            checked={settings.prefer_explicit}
            onChange={(e) => onChange({ prefer_explicit: e.target.checked })}
            className="h-4 w-4 rounded border-border bg-canvas accent-[#eab308]"
          />
          Предпочитать Explicit-версии при совпадении названий
        </label>

        <div>
          <div className="mb-1.5 text-xs font-medium text-zinc-300">
            Источники для поиска версий без цензуры
          </div>
          <div className="flex flex-wrap gap-2">
            {ALL_SOURCES.map((s) => {
              const active = (settings.uncensored_sources || []).includes(s.id);
              return (
                <button
                  key={s.id}
                  onClick={() => toggleSource(s.id)}
                  className={`rounded-lg border px-3 py-1.5 text-xs transition ${
                    active
                      ? 'border-accent/50 bg-accent-soft font-medium text-accent'
                      : 'border-border bg-canvas text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {s.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Audio Quality */}
      <section className="space-y-3 rounded-2xl border border-border bg-surface p-5">
        <div className="flex items-center gap-2.5">
          <Sliders className="h-4 w-4 text-accent" />
          <h3 className="text-sm font-semibold text-zinc-100">Качество аудиопотока</h3>
        </div>
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'high', label: 'Высокое (до 320 kbps)' },
            { id: 'medium', label: 'Среднее (~192 kbps)' },
            { id: 'low', label: 'Экономное (~128 kbps)' },
          ].map((q) => (
            <button
              key={q.id}
              onClick={() => onChange({ audio_quality: q.id as SettingsPayload['audio_quality'] })}
              className={`rounded-lg border px-3 py-1.5 text-xs transition ${
                settings.audio_quality === q.id
                  ? 'border-accent/50 bg-accent-soft font-medium text-accent'
                  : 'border-border bg-canvas text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {q.label}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
