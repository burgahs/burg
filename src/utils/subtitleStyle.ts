import type { CSSProperties } from 'react';
import type {
  AppSettings,
  SubtitleFontFamily,
  SubtitleFontWeight,
  SubtitleOutlineColor,
  SubtitleTextColor,
} from '@/src/types';

export type SubtitleStyleSettings = Pick<
  AppSettings,
  | 'subtitleFontFamily'
  | 'subtitleFontWeight'
  | 'subtitleFontSize'
  | 'subtitleVerticalPosition'
  | 'subtitleOutlineThickness'
  | 'subtitleBgOpacity'
  | 'subtitleTextColor'
  | 'subtitleOutlineColor'
>;

export const DEFAULT_SUBTITLE_SETTINGS: SubtitleStyleSettings = {
  subtitleFontFamily: 'Default',
  subtitleFontWeight: 'Bold',
  subtitleFontSize: 100,
  subtitleVerticalPosition: 90,
  subtitleOutlineThickness: 2,
  subtitleBgOpacity: 0,
  subtitleTextColor: 'White',
  subtitleOutlineColor: 'Black',
};

export const SUBTITLE_FONT_FAMILIES: {
  label: SubtitleFontFamily;
  cssFamily: string;
}[] = [
  { label: 'Default', cssFamily: '"Plus Jakarta Sans", system-ui, sans-serif' },
  { label: 'Trebuchet', cssFamily: '"Trebuchet MS", "Lucida Sans Unicode", sans-serif' },
  { label: 'Inter', cssFamily: '"Inter", system-ui, sans-serif' },
  { label: 'Levenim', cssFamily: '"Levenim MT", "Noto Sans", Arial, sans-serif' },
  { label: 'Open Sans', cssFamily: '"Open Sans", system-ui, sans-serif' },
];

export const SUBTITLE_FONT_WEIGHTS: SubtitleFontWeight[] = ['Normal', 'Bold'];

export const SUBTITLE_TEXT_COLORS: {
  label: SubtitleTextColor;
  hex: string;
  checkDark: boolean;
}[] = [
  { label: 'White', hex: '#FFFFFF', checkDark: true },
  { label: 'Black', hex: '#000000', checkDark: false },
  { label: 'Yellow', hex: '#FACC15', checkDark: true },
  { label: 'Green', hex: '#22C55E', checkDark: true },
  { label: 'Pink', hex: '#F472B6', checkDark: true },
];

export const SUBTITLE_OUTLINE_COLORS: {
  label: SubtitleOutlineColor;
  hex: string;
  checkDark: boolean;
}[] = [
  { label: 'Black', hex: '#000000', checkDark: false },
  { label: 'Dark grey', hex: '#3F3F46', checkDark: false },
  { label: 'White', hex: '#FFFFFF', checkDark: true },
];

export function resolveFontFamilyCss(family: SubtitleFontFamily): string {
  return (
    SUBTITLE_FONT_FAMILIES.find((item) => item.label === family)?.cssFamily ??
    SUBTITLE_FONT_FAMILIES[0].cssFamily
  );
}

export function resolveTextColorHex(color: SubtitleTextColor): string {
  return SUBTITLE_TEXT_COLORS.find((c) => c.label === color)?.hex ?? '#FFFFFF';
}

export function resolveOutlineColorHex(color: SubtitleOutlineColor): string {
  return SUBTITLE_OUTLINE_COLORS.find((c) => c.label === color)?.hex ?? '#000000';
}

function buildOutlineShadow(thicknessDp: number, colorHex: string): string {
  if (thicknessDp <= 0) return 'none';
  const r = Math.min(6, Math.max(0.5, thicknessDp));
  const offsets: [number, number][] = [
    [-r, -r],
    [0, -r],
    [r, -r],
    [r, 0],
    [r, r],
    [0, r],
    [-r, r],
    [-r, 0],
  ];
  return offsets
    .map(([x, y]) => `${x.toFixed(1)}px ${y.toFixed(1)}px 0 ${colorHex}`)
    .join(', ');
}

export function getSubtitleTextStyle(
  settings: SubtitleStyleSettings,
  baseFontPx = 15
): CSSProperties {
  const fontSize = Math.round(((baseFontPx * settings.subtitleFontSize) / 100) * 10) / 10;
  const textHex = resolveTextColorHex(settings.subtitleTextColor);
  const outlineHex = resolveOutlineColorHex(settings.subtitleOutlineColor);
  const bgOpacity = Math.max(0, Math.min(100, settings.subtitleBgOpacity)) / 100;
  const dp = Math.max(0, settings.subtitleOutlineThickness);

  return {
    fontFamily: resolveFontFamilyCss(settings.subtitleFontFamily),
    fontWeight: settings.subtitleFontWeight === 'Bold' ? 700 : 400,
    fontSize: `${fontSize}px`,
    lineHeight: 1.32,
    color: textHex,
    backgroundColor: bgOpacity > 0 ? `rgba(0, 0, 0, ${bgOpacity.toFixed(2)})` : 'transparent',
    WebkitTextStroke: dp > 0 ? `${(dp * 1.45).toFixed(2)}px ${outlineHex}` : '0px transparent',
    paintOrder: 'stroke fill',
    textShadow: buildOutlineShadow(dp * 0.75, outlineHex),
  };
}

export function getSubtitlePositionStyle(verticalPosition: number): CSSProperties {
  const clamped = Math.max(5, Math.min(98, verticalPosition));
  return {
    top: `${clamped}%`,
    transform: `translateY(-${clamped}%)`,
  };
}

export interface ParsedSubtitleCue {
  start: number;
  end: number;
  text: string;
}

function parseVttTimestamp(raw: string): number {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':');
  if (parts.length === 3) {
    const h = Number(parts[0]) || 0;
    const m = Number(parts[1]) || 0;
    const s = Number(parts[2]) || 0;
    return h * 3600 + m * 60 + s;
  }
  if (parts.length === 2) {
    const m = Number(parts[0]) || 0;
    const s = Number(parts[1]) || 0;
    return m * 60 + s;
  }
  return Number(cleaned) || 0;
}

function decodeSubtitleEntities(text: string): string {
  return text
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;|&#x0*27;/gi, "'")
    .replace(/&#0*34;|&#x0*22;/gi, '"')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_m, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 0 && n < 0x10ffff ? String.fromCodePoint(n) : '';
    });
}

export function parseWebVttCues(vttContent: string): ParsedSubtitleCue[] {
  if (!vttContent || typeof vttContent !== 'string') return [];
  const normalized = vttContent
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n');

  const lines = normalized.split('\n');
  const cues: ParsedSubtitleCue[] = [];
  const timeLinePattern = /^\s*((?:\d{1,3}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?|\d+(?:[.,]\d{1,3})?)\s*-->\s*((?:\d{1,3}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?|\d+(?:[.,]\d{1,3})?)(?:\s+.*)?$/;

  let inSkipBlock = false;
  let activeStart = -1;
  let activeEnd = -1;
  let textLines: string[] = [];

  const flushActiveCue = () => {
    if (activeStart < 0 || activeEnd <= activeStart) {
      activeStart = -1;
      activeEnd = -1;
      textLines = [];
      return;
    }
    const rawText = textLines
      .join('\n')
      .replace(/<[^>]+>/g, '')
      .replace(/\{\\[^}]*\}/g, '')
      .trim();
    const cleaned = decodeSubtitleEntities(rawText).trim();
    if (cleaned) {
      cues.push({
        start: activeStart,
        end: activeEnd,
        text: cleaned,
      });
    }
    activeStart = -1;
    activeEnd = -1;
    textLines = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      inSkipBlock = false;
      flushActiveCue();
      continue;
    }

    if (
      activeStart < 0 &&
      (trimmed.startsWith('WEBVTT') ||
        trimmed.startsWith('NOTE') ||
        trimmed.startsWith('STYLE') ||
        trimmed.startsWith('REGION') ||
        trimmed.startsWith('X-TIMESTAMP-MAP') ||
        trimmed.startsWith('Kind:') ||
        trimmed.startsWith('Language:'))
    ) {
      if (trimmed.startsWith('NOTE') || trimmed.startsWith('STYLE') || trimmed.startsWith('REGION')) {
        inSkipBlock = true;
      }
      continue;
    }

    if (inSkipBlock) {
      continue;
    }

    const timeMatch = trimmed.match(timeLinePattern);
    if (timeMatch) {
      // Drop standalone numeric SRT/VTT cue index from preceding cue if separated without blank line
      if (
        textLines.length > 0 &&
        /^\d{1,6}$/.test(textLines[textLines.length - 1].trim())
      ) {
        textLines.pop();
      }
      flushActiveCue();
      const start = Math.max(0, parseVttTimestamp(timeMatch[1]));
      const end = Math.max(0, parseVttTimestamp(timeMatch[2]));
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
        activeStart = start;
        activeEnd = end;
      }
      continue;
    }

    if (trimmed.startsWith('X-TIMESTAMP-MAP')) {
      continue;
    }

    if (activeStart >= 0) {
      textLines.push(trimmed);
    }
  }

  flushActiveCue();
  cues.sort((a, b) => a.start - b.start || a.end - b.end);
  return cues;
}

export function buildCueCssRule(
  settings: SubtitleStyleSettings,
  selector = '#mainVideo video::cue'
): string {
  const family = resolveFontFamilyCss(settings.subtitleFontFamily);
  const weight = settings.subtitleFontWeight === 'Bold' ? 700 : 400;
  const fontSizePct = Math.max(50, Math.min(200, settings.subtitleFontSize));
  const color = resolveTextColorHex(settings.subtitleTextColor);
  const outlineHex = resolveOutlineColorHex(settings.subtitleOutlineColor);
  const bgOpacity = Math.max(0, Math.min(100, settings.subtitleBgOpacity)) / 100;
  const dp = Math.max(0, settings.subtitleOutlineThickness);
  const shadow = buildOutlineShadow(dp * 0.75, outlineHex);

  return `${selector} {
  font-family: ${family};
  font-weight: ${weight};
  font-size: ${fontSizePct}%;
  color: ${color};
  background-color: ${bgOpacity > 0 ? `rgba(0, 0, 0, ${bgOpacity.toFixed(2)})` : 'transparent'};
  text-shadow: ${shadow};
  -webkit-text-stroke: ${dp > 0 ? `${(dp * 1.1).toFixed(2)}px ${outlineHex}` : '0px transparent'};
}`;
}
