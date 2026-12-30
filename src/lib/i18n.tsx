import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';

export type AppLanguage = 'ru' | 'en';

let currentLang: AppLanguage = 'ru';

export function setGlobalLanguage(lang: AppLanguage): void {
  currentLang = lang === 'en' ? 'en' : 'ru';
  if (typeof document !== 'undefined') {
    document.documentElement.lang = currentLang;
    document.title =
      currentLang === 'en'
        ? 'Unison — Unified Music Player'
        : 'Unison — Единый музыкальный плеер';
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('unison-lang', currentLang);
    }
  } catch {
    // ignore storage quota errors
  }
  if (typeof window !== 'undefined') {
    void window.pywebview?.api?.set_language?.(currentLang);
  }
}

export function getLang(): AppLanguage {
  return currentLang;
}

/**
 * Updates only the module-level language synchronously during render
 * (no DOM/storage/native IPC side effects), preventing 1-render lag in App().
 */
export function syncLanguageOnly(lang: AppLanguage | string | undefined): void {
  currentLang = lang === 'en' ? 'en' : 'ru';
}

/**
 * Lightweight bilingual selector.
 * Works both inside React components (re-rendered via I18nProvider)
 * and inside non-React helpers/builders (menuBuilders, formatters, etc.).
 */
export function tr(ru: string, en: string): string {
  return currentLang === 'en' ? en : ru;
}

interface I18nContextValue {
  lang: AppLanguage;
  tr: (ru: string, en: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: 'ru',
  tr,
});

export function I18nProvider({
  language,
  children,
}: {
  language: AppLanguage;
  children: ReactNode;
}) {
  const norm: AppLanguage = language === 'en' ? 'en' : 'ru';
  // Update synchronously during render so child components read the new language immediately
  currentLang = norm;

  useEffect(() => {
    setGlobalLanguage(norm);
  }, [norm]);

  const value = useMemo<I18nContextValue>(
    () => ({
      lang: norm,
      tr: (ru: string, en: string) => (norm === 'en' ? en : ru),
    }),
    [norm],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

export function useLang(): AppLanguage {
  return useContext(I18nContext).lang;
}

export function pluralTracks(n: number): string {
  if (currentLang === 'en') return n === 1 ? 'track' : 'tracks';
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return 'трек';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'трека';
  return 'треков';
}
