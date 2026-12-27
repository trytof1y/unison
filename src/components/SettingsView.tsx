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
      proxy_url: composeProxyUrl({ scheme: s, hostPort: h, username: a ? u : '', password: a ? pw : '' }),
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
    <div className="mx-auto max-w-3xl space-y-5 text-ink">
      <div className="frosted-window rounded-2xl p-5">
        <h2 className="text-xl font-bold tracking-tight">Настройки</h2>
        <p className="mt-1 text-xs text-ink/55">
          Прокси, автоподмена цензурированных треков и качество аудиопотока.
        </p>
      </div>

      {/* Proxy Section */}
      <section className="frosted-window space-y-4 rounded-2xl p-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-ink/[0.07] text-ink">
              <Globe className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold">Прокси-сервер</h3>
              <p className="mt-0.5 text-xs text-ink/55">
                Сначала выберите тип, ниже укажите адрес:порт и при необходимости логин/пароль.
              </p>
            </div>
          </div>
          <button
            onClick={() => onChange({ proxy_enabled: !settings.proxy_enabled })}
            className={`rounded-full px-3.5 py-1 text-xs font-semibold transition ${
              settings.proxy_enabled ? 'bg-ink text-[#f7f6f3]' : 'bg-ink/10 text-ink/55'
            }`}
          >
            {settings.proxy_enabled ? 'Вкл' : 'Выкл'}
          </button>
        </div>

        <div className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-ink/75">1. Вид прокси</label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {PROXY_SCHEMES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => commitProxy({ scheme: s.id })}
                  className={`rounded-full border px-3 py-2 text-xs font-semibold transition ${
                    scheme === s.id
                      ? 'border-ink bg-ink text-[#f7f6f3]'
                      : 'border-ink/15 bg-white/60 text-ink/65 hover:text-ink'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-ink/75">2. Адрес и порт</label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="flex flex-1 items-center overflow-hidden rounded-full border border-ink/15 bg-white/70 focus-within:border-ink">
                <span className="shrink-0 border-r border-ink/10 bg-ink/[0.04] px-3.5 py-2 font-mono text-xs font-medium">
                  {scheme}://
                </span>
                <input
                  type="text"
                  value={hostPort}
                  onChange={(e) => handleHostInput(e.target.value)}
                  placeholder={schemeMeta.hint}
                  className="w-full bg-transparent px-3 py-2 font-mono text-xs placeholder:text-ink/40 focus:outline-none"
                />
              </div>
              <button
                onClick={() => void handleTestProxy()}
                disabled={testing || !hostPort.trim()}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full bg-ink px-5 py-2 text-xs font-semibold text-[#f7f6f3] transition hover:opacity-90 disabled:opacity-40"
              >
                {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Проверить
              </button>
            </div>
            <p className="mt-1.5 text-[11px] text-ink/45">
              Поддерживается вставка <code className="text-ink/65">host:port:login:password</code> или <code className="text-ink/65">socks5://login:password@host:port</code>.
            </p>
          </div>

          <div className="space-y-3 rounded-xl border border-ink/10 bg-white/55 p-3.5">
            <label className="flex cursor-pointer items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-xs font-medium text-ink/80">
                <Lock className="h-3.5 w-3.5 text-ink/50" />
                Авторизация (логин и пароль)
              </span>
              <input
                type="checkbox"
                checked={authEnabled}
                onChange={(e) => commitProxy({ authOn: e.target.checked })}
                className="h-4 w-4 accent-[#0a0a0c]"
              />
            </label>

            {authEnabled && (
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] text-ink/50">Логин</label>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => commitProxy({ username: e.target.value })}
                    placeholder="user"
                    autoComplete="off"
                    className="w-full rounded-full border border-ink/15 bg-white/80 px-3.5 py-2 font-mono text-xs focus:border-ink focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-ink/50">Пароль</label>
                  <div className="relative">
                    <input
                      type={showPass ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => commitProxy({ password: e.target.value })}
                      placeholder="••••••••"
                      autoComplete="off"
                      className="w-full rounded-full border border-ink/15 bg-white/80 px-3.5 py-2 pr-9 font-mono text-xs focus:border-ink focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass((v) => !v)}
                      className="absolute right-3 top-2 text-ink/45 hover:text-ink"
                    >
                      {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-ink/75">3. Где применять</label>
            <select
              value={settings.proxy_scope}
              onChange={(e) => onChange({ proxy_scope: e.target.value as ProxyScope })}
              className="w-full rounded-full border border-ink/15 bg-white/70 px-4 py-2 text-xs focus:border-ink focus:outline-none"
            >
              <option value="foreign">Только зарубежные (YouTube, SoundCloud, Spotify, LRCLIB)</option>
              <option value="youtube_soundcloud">Только YouTube и SoundCloud</option>
              <option value="all">Весь трафик (включая Яндекс и VK)</option>
            </select>
          </div>

          {testResult && (
            <div className="grid gap-2 rounded-xl border border-ink/10 bg-white/60 p-3 text-xs sm:grid-cols-3">
              <div className="flex items-center gap-2">
                {testResult.youtube_ok ? (
                  <CheckCircle2 className="h-4 w-4 text-ink" />
                ) : (
                  <XCircle className="h-4 w-4 text-ink/35" />
                )}
                <span>YouTube {testResult.youtube_ms != null ? `(${testResult.youtube_ms} мс)` : ''}</span>
              </div>
              <div className="flex items-center gap-2">
                {testResult.soundcloud_ok ? (
                  <CheckCircle2 className="h-4 w-4 text-ink" />
                ) : (
                  <XCircle className="h-4 w-4 text-ink/35" />
                )}
                <span>SoundCloud {testResult.soundcloud_ms != null ? `(${testResult.soundcloud_ms} мс)` : ''}</span>
              </div>
              <div className="truncate text-ink/60">
                IP: <span className="font-mono font-medium text-ink">{testResult.exit_ip || '—'}</span>
              </div>
              {testResult.error && (
                <div className="text-[11px] text-ink/65 sm:col-span-3">{testResult.error}</div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Auto-replace censored tracks */}
      <section className="frosted-window space-y-4 rounded-2xl p-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-ink/[0.07] text-ink">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold">Автоподмена цензурированных треков</h3>
              <p className="mt-0.5 text-xs text-ink/55">
                Ищет полные/Explicit версии вместо Clean / Radio Edit / недоступных треков. Оригинал сохраняется.
              </p>
            </div>
          </div>
          <button
            onClick={() => onChange({ auto_replace_censored: !settings.auto_replace_censored })}
            className={`rounded-full px-3.5 py-1 text-xs font-semibold transition ${
              settings.auto_replace_censored ? 'bg-ink text-[#f7f6f3]' : 'bg-ink/10 text-ink/55'
            }`}
          >
            {settings.auto_replace_censored ? 'Вкл' : 'Выкл'}
          </button>
        </div>

        <label className="flex cursor-pointer items-center gap-2.5 text-xs text-ink/75">
          <input
            type="checkbox"
            checked={settings.prefer_explicit}
            onChange={(e) => onChange({ prefer_explicit: e.target.checked })}
            className="h-4 w-4 accent-[#0a0a0c]"
          />
          Предпочитать Explicit-версии при совпадении названий
        </label>

        <div>
          <div className="mb-1.5 text-xs font-medium text-ink/75">Источники для поиска</div>
          <div className="flex flex-wrap gap-2">
            {ALL_SOURCES.map((s) => {
              const active = (settings.uncensored_sources || []).includes(s.id);
              return (
                <button
                  key={s.id}
                  onClick={() => toggleSource(s.id)}
                  className={`rounded-full border px-3.5 py-1.5 text-xs transition ${
                    active
                      ? 'border-ink bg-ink text-[#f7f6f3] font-medium'
                      : 'border-ink/15 bg-white/60 text-ink/60 hover:text-ink'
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
      <section className="frosted-window space-y-3 rounded-2xl p-5">
        <div className="flex items-center gap-2.5">
          <Sliders className="h-4 w-4" />
          <h3 className="text-sm font-semibold">Качество аудиопотока</h3>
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
              className={`rounded-full border px-3.5 py-1.5 text-xs transition ${
                settings.audio_quality === q.id
                  ? 'border-ink bg-ink text-[#f7f6f3] font-medium'
                  : 'border-ink/15 bg-white/60 text-ink/60 hover:text-ink'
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
