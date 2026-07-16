export interface HSL { h: number; s: number; l: number; }

export function hslToHex({ h, s, l }: HSL): string {
  const a = s * Math.min(l, 100 - l) / 10000;
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = l / 100 - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    return Math.round(255 * c).toString(16).padStart(2, '0');
  };
  return `#${f(9)}${f(3)}${f(0)}`;
}

export function hexToHsl(hex: string): HSL {
  const m = hex.replace('#', '').match(/.{2}/g);
  if (!m) return { h: 0, s: 0, l: 50 };
  const [r, g, b] = m.map(x => parseInt(x, 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = ((g - b) / d + (g < b ? 6 : 0)); break;
      case g: h = ((b - r) / d + 2); break;
      case b: h = ((r - g) / d + 4); break;
    }
    h *= 60;
  }
  return { h: Math.round(h * 10) / 10, s: Math.round(s * 1000) / 10, l: Math.round(l * 1000) / 10 };
}

export function hslToTokenString({ h, s, l }: HSL): string {
  return `${h} ${s}% ${l}%`;
}

export function parseTokenString(str: string): HSL | null {
  const m = str.match(/^([\d.]+)\s+([\d.]+)%\s+([\d.]+)%$/);
  if (!m) return null;
  return { h: parseFloat(m[1]), s: parseFloat(m[2]), l: parseFloat(m[3]) };
}

const SCALE_KEYS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900] as const;
export type ScaleKey = typeof SCALE_KEYS[number];

const lightL: Record<ScaleKey, (anchorL: number) => number> = {
  50: () => 97,
  100: () => 94,
  200: () => 88,
  300: () => 80,
  400: () => 70,
  500: (a) => a,
  600: (a) => Math.max(a - 7, 10),
  700: (a) => Math.max(a - 17, 8),
  800: (a) => Math.max(a - 27, 6),
  900: (a) => Math.max(a - 41, 4),
};

const darkL: Record<ScaleKey, (anchorL: number) => number> = {
  50: () => 18,
  100: () => 24,
  200: () => 32,
  300: () => 40,
  400: (a) => Math.min(a + 5, 80),
  500: (a) => a,
  600: (a) => Math.max(a - 5, 15),
  700: (a) => Math.max(a - 11, 12),
  800: (a) => Math.max(a - 19, 8),
  900: (a) => Math.max(a - 29, 5),
};

function satForScale(s: number, key: ScaleKey): number {
  if (key <= 100) return Math.max(s - 25, 30);
  if (key <= 200) return Math.max(s - 15, 40);
  if (key <= 300) return Math.max(s - 8, 50);
  if (key >= 800) return Math.max(s - 15, 30);
  if (key >= 900) return Math.max(s - 25, 20);
  return s;
}

export function generateScale(
  anchor: HSL,
  theme: 'light' | 'dark',
): Record<ScaleKey, string> {
  const lFn = theme === 'light' ? lightL : darkL;
  const result = {} as Record<ScaleKey, string>;
  for (const key of SCALE_KEYS) {
    const l = lFn[key](anchor.l);
    const s = key === 500 ? anchor.s : satForScale(anchor.s, key);
    result[key] = hslToTokenString({ h: anchor.h, s, l });
  }
  return result;
}

export const SEMANTIC_COLORS = ['primary', 'secondary', 'tertiary', 'success', 'warning', 'danger'] as const;
export type SemanticColor = typeof SEMANTIC_COLORS[number];

export function buildTokensFromAnchors(
  anchors: Record<SemanticColor, HSL>,
  theme: 'light' | 'dark',
): Record<string, string> {
  const tokens: Record<string, string> = {};
  for (const color of SEMANTIC_COLORS) {
    const scale = generateScale(anchors[color], theme);
    for (const key of SCALE_KEYS) {
      tokens[`--heroui-${color}-${key}`] = scale[key];
    }
    tokens[`--heroui-${color}`] = scale[500];
    tokens[`--heroui-${color}-foreground`] = '0 0% 100%';
  }
  return tokens;
}

export function extractAnchors(
  tokens: Record<string, string>,
): Record<SemanticColor, HSL> {
  const anchors = {} as Record<SemanticColor, HSL>;
  for (const color of SEMANTIC_COLORS) {
    const raw = tokens[`--heroui-${color}`] || tokens[`--heroui-${color}-500`];
    anchors[color] = parseTokenString(raw) || { h: 0, s: 0, l: 50 };
  }
  return anchors;
}
