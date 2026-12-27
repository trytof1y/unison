import { useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  Loader2,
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
  { id: 'socks5h', label: 'SOCKS5H', hint: '127.0.0.1:10808 (DNS через прокси)' },
  { id: 'http', label: 'HTTP', hint: '127.0.0.1:10809 или user:pass@host:port' },
  { id: 'https', label: 'HTTPS', hint: 'user:pass@host:port' },
];

const ALL_SOURCES: { id: ProviderId; label: string }[] = [
  { id: 'soundcloud', label: 'SoundCloud' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'vk', label: 'VK' },
  { id: 'yandex', label: 'Яндекс' },
];

function splitProxyUrl(url: string): { scheme: ProxyScheme; address: string } {
  const trimmed = (url || '').trim();
  const match = trimmed.match(/^(socks5h|socks5|https|http):\/\/(.*)$/i);
  if (match) {
    return { scheme: match[1].toLowerCase() as ProxyScheme, address: match[2] };
  }
  return { scheme: 'socks5', address: trimmed };
}

export function SettingsView({ settings, onChange, notify }: SettingsViewProps) {
  const [showProxy, setShowProxy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ProxyTestResult | null>(null);
  const [preferredScheme, setPreferredScheme] = useState<ProxyScheme>(() => splitProxyUrl(settings.proxy_url).scheme);

  const parsed = splitProxyUrl(settings.proxy_url);
  const hasExplicitScheme = /^(socks5h|socks5|https|http):\/\//i.test((settings.proxy_url || '').trim());
  const activeScheme: ProxyScheme = hasExplicitScheme ? parsed.scheme : preferredScheme;
  const activeAddress = parsed.address;
  const schemeMeta = PROXY_SCHEMES.find((s) => s.id === activeScheme) ?? PROXY_SCHEMES[0];

  const handleSchemeSelect = (scheme: ProxyScheme) => {
    setPreferredScheme(scheme);
    const addr = activeAddress.trim();
    onChange({ proxy_url: addr ? `${scheme}://${addr}` : '' });
  };

  const handleAddressChange = (raw: string) => {
    const trimmed = raw.trim();
    const match = trimmed.match(/^(socks5h|socks5|https|http):\/\/(.*)$/i);
    if (match) {
      const detected = match[1].toLowerCase() as ProxyScheme;
      const rest = match[2];
      setPreferredScheme(detected);
      onChange({ proxy_url: rest ? `${detected}://${rest}` : '' });
      return;
    }
    onChange({ proxy_url: raw ? `${activeScheme}://${raw.trim()}` : '' });
  };

  const handleTestProxy = async () => {
    const url = (settings.proxy_url || '').trim();
    if (!url || !activeAddress.trim()) {
      notify('Сначала введите адрес прокси', 'error');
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
                Сначала выберите тип прокси, затем введите адрес подключения (поддерживаются v2ray / Xray / Nekoray / Clash).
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
                const selected = activeScheme === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => handleSchemeSelect(s.id)}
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

          {/* Step 2: Connection String */}
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-300">
              2. Строка подключения
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="flex flex-1 items-center overflow-hidden rounded-lg border border-border bg-canvas focus-within:border-accent">
                <span className="shrink-0 border-r border-border bg-elevated/80 px-3 py-2 font-mono text-xs text-accent">
                  {activeScheme}://
                </span>
                <div className="relative flex-1">
                  <input
                    type={showProxy ? 'text' : 'password'}
                    value={activeAddress}
                    onChange={(e) => handleAddressChange(e.target.value)}
                    placeholder={schemeMeta.hint}
                    className="w-full bg-transparent px-3 py-2 pr-9 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowProxy((v) => !v)}
                    className="absolute right-2.5 top-2 text-zinc-500 hover:text-zinc-200"
                    title="Показать / скрыть"
                  >
                    {showProxy ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
              <button
                onClick={() => void handleTestProxy()}
                disabled={testing || !activeAddress.trim()}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border bg-elevated px-4 py-2 text-xs font-medium text-zinc-100 transition hover:border-accent/50 hover:text-accent disabled:opacity-50"
              >
                {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Проверить
              </button>
            </div>
            <p className="mt-1.5 text-[11px] text-zinc-500">
              Можно вставить и полную ссылку — тип прокси определится автоматически.
            </p>
          </div>

          {/* Step 3: Scope */}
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
