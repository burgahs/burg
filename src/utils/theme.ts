export const DEFAULT_THEME_COLOR = '#f47521';

export interface BurgThemePreset {
  id: string;
  name: string;
  hex: string;
}

export const BURG_THEME_PRESETS: readonly BurgThemePreset[] = [
  { id: 'burg-orange', name: 'BURG Orange', hex: '#f47521' },
  { id: 'crimson', name: 'Crimson', hex: '#ef4444' },
  { id: 'cyber-cyan', name: 'Cyber Cyan', hex: '#06b6d4' },
  { id: 'royal-violet', name: 'Royal Violet', hex: '#8b5cf6' },
  { id: 'emerald', name: 'Emerald', hex: '#10b981' },
  { id: 'sakura', name: 'Sakura Pink', hex: '#ec4899' },
  { id: 'amber-gold', name: 'Solar Gold', hex: '#f59e0b' },
  { id: 'cobalt', name: 'Cobalt Blue', hex: '#3b82f6' },
] as const;

export function sanitizeThemeHexColor(
  raw: unknown,
  fallback: string = DEFAULT_THEME_COLOR
): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(trimmed)) {
    return trimmed;
  }
  if (/^#[0-9a-f]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed.split('');
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return fallback;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = sanitizeThemeHexColor(hex).slice(1);
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${clamp(r).toString(16).padStart(2, '0')}${clamp(g)
    .toString(16)
    .padStart(2, '0')}${clamp(b).toString(16).padStart(2, '0')}`;
}

export function lightenHex(hex: string, amount = 0.14): string {
  const { r, g, b } = hexToRgb(hex);
  return rgbToHex(
    r + (255 - r) * amount,
    g + (255 - g) * amount,
    b + (255 - b) * amount
  );
}

/**
 * Returns '#000000' or '#ffffff' depending on WCAG relative luminance so text
 * rendered on custom accent buttons always remains legible.
 */
export function getReadableAccentForeground(hex: string): '#000000' | '#ffffff' {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const lum = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return lum > 0.34 ? '#000000' : '#ffffff';
}

const STYLE_ELEMENT_ID = 'burg-dynamic-theme-overrides';

const OPACITY_STEPS = [5, 10, 12, 15, 18, 20, 25, 30, 35, 40, 45, 50, 55, 60, 70, 75, 80, 85, 90, 95];

export function applyBurgThemeColor(hexInput?: string): string {
  const accent = sanitizeThemeHexColor(hexInput, DEFAULT_THEME_COLOR);
  const hover = lightenHex(accent, 0.14);
  const fg = getReadableAccentForeground(accent);
  const { r, g, b } = hexToRgb(accent);

  if (typeof document === 'undefined') return accent;

  const rootStyle = document.documentElement.style;
  rootStyle.setProperty('--color-brand', accent);
  rootStyle.setProperty('--color-brand-hover', hover);
  rootStyle.setProperty('--burg-accent', accent);
  rootStyle.setProperty('--burg-accent-hover', hover);
  rootStyle.setProperty('--burg-accent-fg', fg);
  rootStyle.setProperty('--burg-accent-rgb', `${r}, ${g}, ${b}`);
  document.documentElement.setAttribute('data-burg-theme', accent);

  const existingStyle = document.getElementById(STYLE_ELEMENT_ID) as HTMLStyleElement | null;

  if (accent === DEFAULT_THEME_COLOR) {
    if (existingStyle) {
      existingStyle.textContent = '';
    }
    return accent;
  }

  const styleEl =
    existingStyle ??
    (() => {
      const el = document.createElement('style');
      el.id = STYLE_ELEMENT_ID;
      document.head.appendChild(el);
      return el;
    })();

  const opacityRules = OPACITY_STEPS.map((pct) => {
    const alpha = (pct / 100).toFixed(2);
    return `
      .bg-\\[\\#f47521\\]\\/${pct}, .bg-\\[\\#F47521\\]\\/${pct} { background-color: rgba(${r}, ${g}, ${b}, ${alpha}) !important; }
      .hover\\:bg-\\[\\#f47521\\]\\/${pct}:hover, .hover\\:bg-\\[\\#F47521\\]\\/${pct}:hover { background-color: rgba(${r}, ${g}, ${b}, ${alpha}) !important; }
      .border-\\[\\#f47521\\]\\/${pct}, .border-\\[\\#F47521\\]\\/${pct} { border-color: rgba(${r}, ${g}, ${b}, ${alpha}) !important; }
      .hover\\:border-\\[\\#f47521\\]\\/${pct}:hover, .hover\\:border-\\[\\#F47521\\]\\/${pct}:hover { border-color: rgba(${r}, ${g}, ${b}, ${alpha}) !important; }
      .text-\\[\\#f47521\\]\\/${pct}, .text-\\[\\#F47521\\]\\/${pct} { color: rgba(${r}, ${g}, ${b}, ${alpha}) !important; }
      .shadow-\\[\\#f47521\\]\\/${pct}, .shadow-\\[\\#F47521\\]\\/${pct} { --tw-shadow-color: rgba(${r}, ${g}, ${b}, ${alpha}) !important; }
    `;
  }).join('\n');

  styleEl.textContent = `
    .text-\\[\\#f47521\\], .text-\\[\\#F47521\\] { color: ${accent} !important; }
    .hover\\:text-\\[\\#f47521\\]:hover, .hover\\:text-\\[\\#F47521\\]:hover { color: ${accent} !important; }
    .hover\\:text-\\[\\#ff8638\\]:hover, .hover\\:text-\\[\\#FF8638\\]:hover { color: ${hover} !important; }
    .text-\\[\\#ff8638\\], .text-\\[\\#FF8638\\] { color: ${hover} !important; }
    .bg-\\[\\#f47521\\], .bg-\\[\\#F47521\\] { background-color: ${accent} !important; }
    .hover\\:bg-\\[\\#f47521\\]:hover, .hover\\:bg-\\[\\#F47521\\]:hover { background-color: ${accent} !important; }
    .hover\\:bg-\\[\\#ff8638\\]:hover, .hover\\:bg-\\[\\#FF8638\\]:hover { background-color: ${hover} !important; }
    .border-\\[\\#f47521\\], .border-\\[\\#F47521\\] { border-color: ${accent} !important; }
    .border-t-\\[\\#f47521\\], .border-t-\\[\\#F47521\\] { border-top-color: ${accent} !important; }
    .hover\\:border-\\[\\#f47521\\]:hover, .hover\\:border-\\[\\#F47521\\]:hover { border-color: ${accent} !important; }
    .focus\\:border-\\[\\#f47521\\]:focus, .focus\\:border-\\[\\#F47521\\]:focus { border-color: ${accent} !important; }
    .focus-within\\:border-\\[\\#f47521\\]:focus-within, .focus-within\\:border-\\[\\#F47521\\]:focus-within { border-color: ${accent} !important; }
    .focus-visible\\:outline-\\[\\#f47521\\]:focus-visible, .focus-visible\\:outline-\\[\\#F47521\\]:focus-visible { outline-color: ${accent} !important; }
    .ring-\\[\\#f47521\\], .ring-\\[\\#F47521\\] { --tw-ring-color: ${accent} !important; }
    .accent-\\[\\#f47521\\], .accent-\\[\\#F47521\\] { accent-color: ${accent} !important; }
    .fill-\\[\\#f47521\\], .fill-\\[\\#F47521\\] { fill: ${accent} !important; }
    .shadow-\\[\\#f47521\\]\\/20, .shadow-\\[\\#F47521\\]\\/20 { --tw-shadow-color: rgba(${r}, ${g}, ${b}, 0.20) !important; }
    .bg-\\[\\#f47521\\].text-black, .bg-\\[\\#F47521\\].text-black { color: ${fg} !important; }
    .bg-\\[\\#f47521\\].text-white, .bg-\\[\\#F47521\\].text-white { color: ${fg} !important; }
    ${opacityRules}
  `;

  return accent;
}
