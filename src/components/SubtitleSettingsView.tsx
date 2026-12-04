import { useEffect } from 'react';
import { ArrowLeft, Check } from 'lucide-react';
import { BURG_LOGO_SRC } from '@/src/components/SplashScreen';
import type { AppSettings } from '@/src/types';
import { isBackRemoteKey } from '@/src/utils/tvNavigation';
import {
  DEFAULT_SUBTITLE_SETTINGS,
  getSubtitlePositionStyle,
  getSubtitleTextStyle,
  SUBTITLE_FONT_FAMILIES,
  SUBTITLE_FONT_WEIGHTS,
  SUBTITLE_OUTLINE_COLORS,
  SUBTITLE_TEXT_COLORS,
  type SubtitleStyleSettings,
} from '@/src/utils/subtitleStyle';

type SubtitleSettingsModel = SubtitleStyleSettings &
  Partial<
    Pick<
      AppSettings,
      'subtitlesEnabled' | 'subtitleLanguage' | 'subtitleSize' | 'subtitleDelaySeconds'
    >
  >;

interface SubtitleSettingsViewProps {
  settings: SubtitleSettingsModel;
  onUpdate: (patch: Partial<AppSettings>) => void;
  onBack: () => void;
}

interface SettingSliderRowProps {
  label: string;
  displayValue: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}

function SettingSliderRow({
  label,
  displayValue,
  value,
  min,
  max,
  step,
  onChange,
}: SettingSliderRowProps) {
  const pct = Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-semibold text-white">{label}</span>
        <span className="text-[11.5px] font-medium text-zinc-400 tabular-nums">
          {displayValue}
        </span>
      </div>

      <div className="relative h-6 flex items-center select-none">
        <div className="w-full h-1 rounded-full bg-[#3A3A3A] overflow-hidden">
          <div
            className="h-full bg-white rounded-full"
            style={{ width: `${pct}%` }}
          />
        </div>
        <div
          className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[18px] h-[18px] rounded-full bg-white shadow-md pointer-events-none"
          style={{ left: `${pct}%` }}
        />
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          aria-label={label}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        />
      </div>
    </div>
  );
}

export function SubtitleSettingsView({
  settings,
  onUpdate,
  onBack,
}: SubtitleSettingsViewProps) {
  const subsEnabled = settings.subtitlesEnabled !== false;
  const activeLanguage = settings.subtitleLanguage ?? 'English';
  const subtitleDelay =
    typeof settings.subtitleDelaySeconds === 'number' && Number.isFinite(settings.subtitleDelaySeconds)
      ? settings.subtitleDelaySeconds
      : 0;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isBackRemoteKey(e)) {
        e.preventDefault();
        e.stopPropagation();
        onBack();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onBack]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Subtitle settings"
      data-tv-handles-back="true"
      className="fixed inset-0 z-[110] bg-[#000000] text-white overflow-y-auto"
    >
      <div className="w-full max-w-[430px] md:max-w-3xl mx-auto px-4 pt-3 pb-10 space-y-3.5">
        {/* Top Bar: Back arrow + Subtitle settings */}
        <header className="flex items-center gap-2.5 py-0.5">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="w-9 h-9 -ml-1 rounded-full hover:bg-zinc-900 active:bg-zinc-800 flex items-center justify-center text-white shrink-0 cursor-pointer transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <h1 className="text-[17px] font-bold tracking-tight text-white">
            Subtitle settings
          </h1>
        </header>

        <div className="grid grid-cols-1 md:grid-cols-[270px_1fr] gap-3.5 md:items-start">
          {/* Preview Card: BURG App Logo Cinema Stage + Live Subtitle */}
          <div className="relative w-full aspect-video rounded-[20px] overflow-hidden bg-gradient-to-br from-[#141620] via-[#09090d] to-[#040406] border border-white/[0.08] select-none md:sticky md:top-3">
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-[radial-gradient(circle_at_50%_42%,rgba(var(--burg-accent-rgb,244,117,33),0.22),transparent_64%)] pointer-events-none"
            />
            <div className="relative w-full h-full flex flex-col items-center justify-center pb-5 pointer-events-none">
              <div className="w-20 h-20 rounded-2xl overflow-hidden border border-[var(--burg-accent,#f47521)]/45 shadow-[0_14px_34px_-12px_rgba(var(--burg-accent-rgb,244,117,33),0.55)] bg-[#0c0d12] flex items-center justify-center">
                <img
                  src={BURG_LOGO_SRC}
                  alt="BURG App Logo Preview"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover object-top"
                />
              </div>
              <span className="mt-2 font-display text-xs font-extrabold tracking-widest uppercase text-white/80">
                BURG<span className="text-[var(--burg-accent,#f47521)]">.</span> Cinema
              </span>
            </div>
            {subsEnabled ? (
              <div
                style={getSubtitlePositionStyle(settings.subtitleVerticalPosition)}
                className="absolute left-3 right-3 flex justify-center pointer-events-none px-1"
              >
                <span
                  style={getSubtitleTextStyle(settings, 14)}
                  className="inline-block px-2 py-0.5 rounded-md text-center max-w-full"
                >
                  {activeLanguage === 'Japanese'
                    ? 'BURGシネマへようこそ。鮮明な字幕でお楽しみください。'
                    : activeLanguage === 'Hindi'
                      ? 'BURG सिनेमा में आपका स्वागत है — क्रिस्टल-क्लियर सबटाइटल्स का आनंद लें।'
                      : activeLanguage === 'Spanish'
                        ? 'Bienvenido a BURG Cinema. Disfruta subtítulos nítidos.'
                        : 'Welcome to BURG Cinema. Enjoy crisp anime subtitles.'}
                </span>
              </div>
            ) : (
              <div className="absolute inset-0 bg-black/35 flex items-center justify-center pointer-events-none">
                <span className="px-3 py-1 rounded-full bg-black/75 text-[11px] font-semibold text-zinc-300">
                  Subtitles Disabled
                </span>
              </div>
            )}
          </div>

          <div className="space-y-3.5 min-w-0">

        {/* Card 0: Show Subtitles + Language */}
        <div className="bg-[#1A1A1A] rounded-[16px] p-3 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <span className="text-[12.5px] font-semibold text-white block">
                Show subtitles
              </span>
              <span className="text-[11px] text-zinc-400">
                Display captions inside the player
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={subsEnabled}
              aria-label="Show subtitles"
              onClick={() => onUpdate({ subtitlesEnabled: !subsEnabled })}
              className={`relative w-[42px] h-[24px] rounded-full transition-colors cursor-pointer shrink-0 ${
                subsEnabled ? 'bg-[#f47521]' : 'bg-[#333333]'
              }`}
            >
              <span
                className={`absolute top-[3px] w-[18px] h-[18px] rounded-full bg-white transition-[left] duration-150 ${
                  subsEnabled ? 'left-[21px]' : 'left-[3px]'
                }`}
              />
            </button>
          </div>

          <div className="space-y-2 pt-0.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12.5px] font-semibold text-white">
                Subtitle language
              </span>
              <span className="text-[11.5px] font-medium text-zinc-400">
                {activeLanguage}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {(['English', 'Japanese', 'Hindi', 'Spanish'] as const).map((lang) => {
                const selected = activeLanguage === lang;
                return (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => onUpdate({ subtitleLanguage: lang })}
                    className={`py-2 px-1.5 rounded-full text-[11.5px] text-center truncate transition-colors cursor-pointer ${
                      selected
                        ? 'bg-white text-black font-semibold'
                        : 'bg-[#2A2A2A] text-zinc-200 hover:bg-[#333333] font-medium'
                    }`}
                  >
                    {lang}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2 pt-1 border-t border-zinc-800/80">
            <SettingSliderRow
              label="Subtitle time delay"
              displayValue={
                subtitleDelay === 0
                  ? '0.0s (Synced)'
                  : `${subtitleDelay > 0 ? '+' : ''}${subtitleDelay.toFixed(1)}s`
              }
              value={subtitleDelay}
              min={-10}
              max={10}
              step={0.2}
              onChange={(val) =>
                onUpdate({ subtitleDelaySeconds: Math.round(val * 10) / 10 })
              }
            />
            <div className="grid grid-cols-5 gap-1.5">
              {([-0.5, -0.2, 0, 0.2, 0.5] as const).map((delta) => (
                <button
                  key={delta}
                  type="button"
                  onClick={() => {
                    if (delta === 0) {
                      onUpdate({ subtitleDelaySeconds: 0 });
                    } else {
                      const next = Math.max(
                        -10,
                        Math.min(10, Math.round((subtitleDelay + delta) * 10) / 10)
                      );
                      onUpdate({ subtitleDelaySeconds: next });
                    }
                  }}
                  className={`py-1.5 rounded-full text-[11px] font-semibold cursor-pointer transition-colors ${
                    delta === 0
                      ? 'bg-[#2A2A2A] hover:bg-[#353535] text-zinc-200'
                      : 'bg-[#252525] hover:bg-[#323232] text-white'
                  }`}
                >
                  {delta === 0 ? 'Reset' : `${delta > 0 ? '+' : ''}${delta}s`}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Card 1: Font family + Font weight */}
        <div className="bg-[#1A1A1A] rounded-[16px] p-3 space-y-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12.5px] font-semibold text-white">Font family</span>
              <span className="text-[11.5px] font-medium text-zinc-400">
                {settings.subtitleFontFamily}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5 w-full">
              {SUBTITLE_FONT_FAMILIES.map((font) => {
                const selected = settings.subtitleFontFamily === font.label;
                return (
                  <button
                    key={font.label}
                    type="button"
                    onClick={() => onUpdate({ subtitleFontFamily: font.label })}
                    style={{ fontFamily: font.cssFamily }}
                    className={`flex-1 min-w-[calc(33%-6px)] py-2 px-2.5 rounded-full text-[12px] text-center whitespace-nowrap transition-colors cursor-pointer ${
                      selected
                        ? 'bg-white text-black font-semibold'
                        : 'bg-[#2A2A2A] text-zinc-200 hover:bg-[#333333] font-medium'
                    }`}
                  >
                    {font.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2 pt-0.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12.5px] font-semibold text-white">Font weight</span>
              <span className="text-[11.5px] font-medium text-zinc-400">
                {settings.subtitleFontWeight}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5 w-full">
              {SUBTITLE_FONT_WEIGHTS.map((weight) => {
                const selected = settings.subtitleFontWeight === weight;
                return (
                  <button
                    key={weight}
                    type="button"
                    onClick={() => onUpdate({ subtitleFontWeight: weight })}
                    className={`w-full py-2 px-2.5 rounded-full text-[12px] text-center transition-colors cursor-pointer ${
                      weight === 'Bold' ? 'font-bold' : 'font-normal'
                    } ${
                      selected
                        ? 'bg-white text-black'
                        : 'bg-[#2A2A2A] text-zinc-200 hover:bg-[#333333]'
                    }`}
                  >
                    {weight}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Card 2: Font size, Vertical position, Outline thickness, Background opacity */}
        <div className="bg-[#1A1A1A] rounded-[16px] p-3 space-y-3.5">
          <SettingSliderRow
            label="Font size"
            displayValue={`${settings.subtitleFontSize}%`}
            value={settings.subtitleFontSize}
            min={50}
            max={200}
            step={5}
            onChange={(val) =>
              onUpdate({
                subtitleFontSize: val,
                subtitleSize: val <= 85 ? 'Small' : val >= 120 ? 'Large' : 'Medium',
              })
            }
          />
          <SettingSliderRow
            label="Vertical position"
            displayValue={`${settings.subtitleVerticalPosition}%`}
            value={settings.subtitleVerticalPosition}
            min={0}
            max={100}
            step={1}
            onChange={(val) => onUpdate({ subtitleVerticalPosition: val })}
          />
          <SettingSliderRow
            label="Outline thickness"
            displayValue={`${settings.subtitleOutlineThickness} dp`}
            value={settings.subtitleOutlineThickness}
            min={0}
            max={6}
            step={0.5}
            onChange={(val) => onUpdate({ subtitleOutlineThickness: val })}
          />
          <SettingSliderRow
            label="Background opacity"
            displayValue={`${settings.subtitleBgOpacity}%`}
            value={settings.subtitleBgOpacity}
            min={0}
            max={100}
            step={5}
            onChange={(val) => onUpdate({ subtitleBgOpacity: val })}
          />
        </div>

        {/* Card 3: Text color + Outline color circles */}
        <div className="bg-[#1A1A1A] rounded-[16px] p-3 space-y-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12.5px] font-semibold text-white">Text color</span>
              <span className="text-[11.5px] font-medium text-zinc-400">
                {settings.subtitleTextColor}
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              {SUBTITLE_TEXT_COLORS.map((swatch) => {
                const selected = settings.subtitleTextColor === swatch.label;
                return (
                  <button
                    key={swatch.label}
                    type="button"
                    aria-label={`Text color ${swatch.label}`}
                    onClick={() => onUpdate({ subtitleTextColor: swatch.label })}
                    style={{ backgroundColor: swatch.hex }}
                    className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition-transform active:scale-95 ${
                      swatch.label === 'Black' ? 'border border-zinc-700' : ''
                    } ${
                      selected
                        ? 'ring-2 ring-white ring-offset-2 ring-offset-[#1A1A1A]'
                        : ''
                    }`}
                  >
                    {selected && (
                      <Check
                        className={`w-4 h-4 ${
                          swatch.checkDark ? 'text-black' : 'text-white'
                        }`}
                        strokeWidth={2.75}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2 pt-0.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12.5px] font-semibold text-white">Outline color</span>
              <span className="text-[11.5px] font-medium text-zinc-400">
                {settings.subtitleOutlineColor}
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              {SUBTITLE_OUTLINE_COLORS.map((swatch) => {
                const selected = settings.subtitleOutlineColor === swatch.label;
                return (
                  <button
                    key={swatch.label}
                    type="button"
                    aria-label={`Outline color ${swatch.label}`}
                    onClick={() => onUpdate({ subtitleOutlineColor: swatch.label })}
                    style={{ backgroundColor: swatch.hex }}
                    className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition-transform active:scale-95 ${
                      swatch.label === 'Black' ? 'border border-zinc-700' : ''
                    } ${
                      selected
                        ? 'ring-2 ring-white ring-offset-2 ring-offset-[#1A1A1A]'
                        : ''
                    }`}
                  >
                    {selected && (
                      <Check
                        className={`w-4 h-4 ${
                          swatch.checkDark ? 'text-black' : 'text-white'
                        }`}
                        strokeWidth={2.75}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Bottom Reset pill button */}
        <button
          type="button"
          onClick={() =>
            onUpdate({
              ...DEFAULT_SUBTITLE_SETTINGS,
              subtitlesEnabled: true,
              subtitleLanguage: 'English',
              subtitleSize: 'Medium',
              subtitleDelaySeconds: 0,
            })
          }
          className="w-full rounded-full bg-[#2A2A2A] hover:bg-[#353535] active:bg-[#404040] text-white text-[13px] font-semibold py-2.5 transition-colors cursor-pointer"
        >
          Reset subtitle settings
        </button>
          </div>
        </div>
      </div>
    </div>
  );
}
