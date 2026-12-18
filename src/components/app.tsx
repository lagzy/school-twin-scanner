import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type DependencyList,
  type ReactNode,
} from 'react';
import { displaySeededName, resolveLang, translate, type Lang, type NamedRecord, type TFunc } from '../i18n';
import { getSettings, saveSettings, subscribe } from '../lib/db';
import { DEFAULT_SETTINGS, type Settings } from '../lib/types';

function useLiveState<T>(
  query: () => Promise<T>,
  deps: DependencyList,
): { value: T | undefined; error: unknown } {
  const [state, setState] = useState<{ value?: T; error?: unknown }>({});
  useEffect(() => {
    let alive = true;
    const run = (): void => {
      query().then(
        (v) => {
          if (alive) setState({ value: v });
        },
        (e: unknown) => {
          console.error('query failed', e);
          if (alive) setState({ error: e });
        },
      );
    };
    run();
    const unsubscribe = subscribe(run);
    return () => {
      alive = false;
      unsubscribe();
    };
    // The caller lists what the query depends on.
  }, deps);
  return { value: state.value, error: state.error };
}

/**
 * Runs an IndexedDB query and runs it again whenever the database reports a change.
 * `undefined` until the first result is in.
 */
export function useLive<T>(query: () => Promise<T>, deps: DependencyList = []): T | undefined {
  return useLiveState(query, deps).value;
}

/** Object URL for a Blob, revoked when the Blob changes or the component goes away. */
export function useObjectUrl(blob: Blob | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return;
    }
    const created = URL.createObjectURL(blob);
    setUrl(created);
    return () => URL.revokeObjectURL(created);
  }, [blob]);
  return url;
}

interface AppContextValue {
  settings: Settings;
  updateSettings: (patch: Partial<Settings>) => Promise<void>;
  lang: Lang;
  t: TFunc;
  areaName: (area: NamedRecord) => string;
  layerName: (layer: NamedRecord) => string;
  formatDate: (iso: string | null) => string;
  formatBytes: (bytes: number) => string;
}

const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp outside AppProvider');
  return ctx;
}

const THEME_COLOR = { dark: '#0f1720', light: '#f4f6f8' };

function applyTheme(theme: Settings['theme']): void {
  const root = document.documentElement;
  if (theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = theme;
  try {
    localStorage.setItem('sts-theme', theme);
  } catch {
    // Private mode without storage: the theme is applied a moment later, nothing else.
  }
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', dark ? THEME_COLOR.dark : THEME_COLOR.light);
}

export function AppProvider({ children }: { children: ReactNode }) {
  const { value: loaded, error: loadError } = useLiveState(getSettings, []);
  // Every database write re-runs the query; keep one object while the values are the same.
  const signature = loaded ? JSON.stringify(loaded) : '';
  const stored = useMemo<Settings | undefined>(() => (signature ? JSON.parse(signature) : undefined), [signature]);
  const settings = stored ?? DEFAULT_SETTINGS;
  const lang = resolveLang(settings.lang, navigator.language ?? 'en');

  useEffect(() => {
    if (!stored) return;
    applyTheme(stored.theme);
    const media = matchMedia('(prefers-color-scheme: dark)');
    const onChange = (): void => applyTheme(stored.theme);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [stored]);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const value = useMemo<AppContextValue>(() => {
    const number = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 });
    const date = new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' });
    return {
      settings,
      updateSettings: async (patch) => {
        await saveSettings(patch);
      },
      lang,
      t: (key, params) => translate(lang, key, params),
      areaName: (area) => displaySeededName(lang, 'area', area),
      layerName: (layer) => displaySeededName(lang, 'layer', layer),
      formatDate: (iso) => {
        if (!iso) return '–';
        const d = new Date(iso);
        return Number.isNaN(d.getTime()) ? iso : date.format(d);
      },
      formatBytes: (bytes) => {
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 * 1024) return `${number.format(bytes / 1024)} kB`;
        if (bytes < 1024 ** 3) return `${number.format(bytes / 1024 ** 2)} MB`;
        return `${number.format(bytes / 1024 ** 3)} GB`;
      },
    };
  }, [settings, lang]);

  // Nothing is drawn before the settings are known, so the language never flips on screen.
  if (!stored) {
    if (loadError) {
      const errorLang = resolveLang(DEFAULT_SETTINGS.lang, navigator.language ?? 'en');
      return (
        <div className="app">
          <main className="content">
            <section className="card" data-testid="db-error">
              <h1>{translate(errorLang, 'app.name')}</h1>
              <p>{translate(errorLang, 'err.dbOpen')}</p>
              <button
                type="button"
                className="btn primary"
                onClick={() => window.location.reload()}
                data-testid="db-error-reload"
              >
                {translate(errorLang, 'common.reload')}
              </button>
            </section>
          </main>
        </div>
      );
    }
    return null;
  }
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
