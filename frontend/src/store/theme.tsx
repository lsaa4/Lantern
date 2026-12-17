import { createContext, useContext, useEffect, useState, useCallback, useRef, type ReactNode } from 'react';
import { api, isAuthenticated } from './api';
import { defaultTokens, type ThemeTokens } from '../theme/default-tokens';
import { applyTokens, cacheTokens, getCachedTokens } from '../theme/apply-tokens';

type Theme = 'light' | 'dark';

interface ThemeContextValue {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'light',
  setTheme: () => {},
  toggleTheme: () => {},
});

const THEME_STORAGE_KEY = 'lantern_theme';

function getCachedTheme(): Theme {
  try {
    const cached = localStorage.getItem(THEME_STORAGE_KEY);
    if (cached === 'dark' || cached === 'light') return cached;
  } catch {}
  return 'light';
}

function resolveTokens(): { light: ThemeTokens; dark: ThemeTokens } {
  const cached = getCachedTokens();
  if (cached && cached.light && cached.dark) return cached;
  return defaultTokens;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const userToggledRef = useRef(false);
  const [theme, setThemeState] = useState<Theme>(() => {
    const initial = getCachedTheme();
    const tokens = resolveTokens();
    applyTokens(initial, tokens[initial]);
    return initial;
  });

  const applyTheme = useCallback((t: Theme) => {
    const tokens = resolveTokens();
    applyTokens(t, tokens[t]);
    try { localStorage.setItem(THEME_STORAGE_KEY, t); } catch {}
  }, []);

  useEffect(() => {
    const syncFromServer = () => {
      if (!isAuthenticated()) return;
      // 本地已有主题记录时跳过；无记录才拉取后端 ui.theme
      try {
        if (localStorage.getItem(THEME_STORAGE_KEY)) return;
      } catch {}
      if (userToggledRef.current) return;
      api.get('/settings')
        .then(({ data }) => {
          if (userToggledRef.current) return;
          const saved = data['ui.theme'];
          const customTokens = data['ui.theme.tokens'];
          if (customTokens && typeof customTokens === 'object') {
            const merged = {
              light: { ...defaultTokens.light, ...(customTokens.light || {}) },
              dark: { ...defaultTokens.dark, ...(customTokens.dark || {}) },
            };
            cacheTokens(merged);
          }
          if (saved === 'dark' || saved === 'light') {
            setThemeState(saved);
            applyTheme(saved);
          }
        })
        .catch(() => {});
    };
    syncFromServer();
    window.addEventListener('auth:login', syncFromServer);
    return () => window.removeEventListener('auth:login', syncFromServer);
  }, [applyTheme]);

  const setTheme = useCallback((t: Theme) => {
    userToggledRef.current = true;
    setThemeState(t);
    applyTheme(t);
    api.put('/settings', { 'ui.theme': t }).catch(() => {});
  }, [applyTheme]);

  const toggleTheme = useCallback(() => {
    userToggledRef.current = true;
    setThemeState(prev => {
      const next = prev === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      api.put('/settings', { 'ui.theme': next }).catch(() => {});
      return next;
    });
  }, [applyTheme]);

  return (
    <ThemeContext.Provider value={{ theme, setTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
