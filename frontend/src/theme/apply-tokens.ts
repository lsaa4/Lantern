import type { ThemeTokens } from './default-tokens';

export function applyTokens(theme: 'light' | 'dark', tokens: ThemeTokens): void {
  const root = document.documentElement;
  const style = root.style;

  if (theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }

  for (const [key, value] of Object.entries(tokens)) {
    style.setProperty(key, value);
  }
}

export function clearTokens(tokens: ThemeTokens): void {
  const root = document.documentElement;
  for (const key of Object.keys(tokens)) {
    root.style.removeProperty(key);
  }
}

const TOKENS_CACHE_KEY = 'lantern_theme_tokens';

export function cacheTokens(tokens: { light: ThemeTokens; dark: ThemeTokens }): void {
  try {
    localStorage.setItem(TOKENS_CACHE_KEY, JSON.stringify(tokens));
  } catch {}
}

export function getCachedTokens(): { light: ThemeTokens; dark: ThemeTokens } | null {
  try {
    const cached = localStorage.getItem(TOKENS_CACHE_KEY);
    if (cached) return JSON.parse(cached);
  } catch {}
  return null;
}

export function applyCachedTokensSync(theme: 'light' | 'dark'): void {
  const cached = getCachedTokens();
  const tokens = cached ?? null;
  if (tokens) {
    applyTokens(theme, tokens[theme]);
  }
}
