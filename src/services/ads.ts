import {
  fetchAdsControlConfigFromCloud,
  isCurrentUserDeveloperAdmin,
  saveAdsControlConfigToCloud,
} from '@/src/firebase';
import { resolveApiUrl } from '@/src/utils/apiUrl';
import { isApkAppEnvironment } from '@/src/utils/platform';

export type AdPlacement = 'home' | 'player' | 'search';

export interface AdsControlConfig {
  adsEnabled: boolean;
  adMobAppId: string;
  bannerAdUnitId: string;
  interstitialAdUnitId: string;
  showOnHome: boolean;
  showOnPlayer: boolean;
  showOnSearch: boolean;
  customBannerImageUrl: string;
  customBannerClickUrl: string;
  customBannerTitle: string;
  customInterstitialMediaUrl: string;
  customInterstitialClickUrl: string;
  adTagUrl: string;
  adsterraEnabled: boolean;
  adsterraBannerKey: string;
  adsterraBannerHost: string;
  adsterraBannerWidth: number;
  adsterraBannerHeight: number;
  adsterraNativeScriptUrl: string;
  adsterraNativeContainerId: string;
  adsterraDirectLinkUrl: string;
  adsterraSocialBarUrl: string;
}

export const ADS_CONTROL_STORAGE_KEY = 'burg_ads_control_v1';
export const ADS_CONFIG_EVENT = 'burg-ads-config-updated';

// Everything starts strictly OFF and EMPTY by default.
export const DEFAULT_ADS_CONTROL_CONFIG: AdsControlConfig = {
  adsEnabled: false,
  adMobAppId: '',
  bannerAdUnitId: '',
  interstitialAdUnitId: '',
  showOnHome: false,
  showOnPlayer: false,
  showOnSearch: false,
  customBannerImageUrl: '',
  customBannerClickUrl: '',
  customBannerTitle: '',
  customInterstitialMediaUrl: '',
  customInterstitialClickUrl: '',
  adTagUrl: '',
  adsterraEnabled: false,
  adsterraBannerKey: '',
  adsterraBannerHost: 'www.highperformanceformat.com',
  adsterraBannerWidth: 728,
  adsterraBannerHeight: 90,
  adsterraNativeScriptUrl: '',
  adsterraNativeContainerId: '',
  adsterraDirectLinkUrl: '',
  adsterraSocialBarUrl: '',
};

function clampId(raw: unknown, maxLen = 128): string {
  return String(raw ?? '')
    .trim()
    .slice(0, maxLen);
}

export function sanitizeHttpAdUrl(raw: unknown): string {
  const trimmed = clampId(raw, 500);
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
    return '';
  } catch {
    return '';
  }
}

export function sanitizeAdsterraKey(raw: unknown): string {
  const trimmed = String(raw ?? '').trim().slice(0, 64);
  if (!trimmed) return '';
  return /^[a-zA-Z0-9_-]{8,64}$/.test(trimmed) ? trimmed : '';
}

export function sanitizeAdsterraHost(raw: unknown): string {
  let trimmed = String(raw ?? '').trim().slice(0, 160);
  if (!trimmed) return 'www.highperformanceformat.com';
  trimmed = trimmed.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
  if (!trimmed) return 'www.highperformanceformat.com';
  if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(trimmed)) {
    return trimmed;
  }
  return 'www.highperformanceformat.com';
}

export function sanitizeAdsterraContainerId(raw: unknown): string {
  const trimmed = String(raw ?? '').trim().slice(0, 128);
  if (!trimmed) return '';
  return /^[a-zA-Z0-9_-]{4,128}$/.test(trimmed) ? trimmed : '';
}

export function sanitizeAdsterraScriptUrl(raw: unknown): string {
  const trimmed = String(raw ?? '').trim().slice(0, 500);
  if (!trimmed) return '';
  const normalized = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'https:') return '';
    if (parsed.username || parsed.password) return '';
    const lowerHost = parsed.hostname.toLowerCase();
    if (
      lowerHost === 'localhost' ||
      lowerHost.endsWith('.local') ||
      /^127\.|^10\.|^192\.168\.|^169\.254\./.test(lowerHost)
    ) {
      return '';
    }
    if (!/\.js(\?|$)/i.test(parsed.pathname)) return '';
    return parsed.href;
  } catch {
    return '';
  }
}

export interface ParsedAdsterraSnippet {
  kind: 'banner' | 'native' | 'social' | 'direct' | 'unknown';
  bannerKey?: string;
  bannerHost?: string;
  bannerWidth?: number;
  bannerHeight?: number;
  nativeScriptUrl?: string;
  nativeContainerId?: string;
  socialBarUrl?: string;
  directLinkUrl?: string;
}

export function parseAdsterraSnippet(rawInput: string): ParsedAdsterraSnippet {
  const raw = String(rawInput || '').trim();
  if (!raw) return { kind: 'unknown' };

  // Check if user pasted a direct URL directly
  if (/^https?:\/\/\S+$/i.test(raw) && !/\.js(\?|$)/i.test(raw)) {
    const cleanDirect = sanitizeHttpAdUrl(raw);
    if (cleanDirect) {
      return { kind: 'direct', directLinkUrl: cleanDirect };
    }
  }

  // Extract Banner key + width + height + host from atOptions or invoke.js script tag
  const keyMatch =
    raw.match(/['"]key['"]\s*:\s*['"]([a-zA-Z0-9_-]{8,64})['"]/) ||
    raw.match(/https?:\/\/[^/\s'"]+\/([a-zA-Z0-9_-]{16,64})\/invoke\.js/i) ||
    raw.match(/\/\/[^/\s'"]+\/([a-zA-Z0-9_-]{16,64})\/invoke\.js/i);
  const invokeSrcMatch = raw.match(/(?:https?:)?\/\/([a-zA-Z0-9.-]+)\/([a-zA-Z0-9_-]{8,64})\/invoke\.js/i);

  if (keyMatch && (invokeSrcMatch || /atOptions/i.test(raw))) {
    const key = sanitizeAdsterraKey(keyMatch[1]);
    const host = sanitizeAdsterraHost(invokeSrcMatch?.[1] || 'www.highperformanceformat.com');
    const wMatch = raw.match(/['"]width['"]\s*:\s*(\d{2,4})/);
    const hMatch = raw.match(/['"]height['"]\s*:\s*(\d{2,4})/);
    const width = wMatch ? Math.max(160, Math.min(1200, Number(wMatch[1]))) : 728;
    const height = hMatch ? Math.max(50, Math.min(600, Number(hMatch[1]))) : 90;
    if (key) {
      return {
        kind: 'banner',
        bannerKey: key,
        bannerHost: host,
        bannerWidth: width,
        bannerHeight: height,
      };
    }
  }

  // Extract Native Banner: <script ... src="...invoke.js"></script><div id="container-xxxx"></div>
  const containerMatch = raw.match(/id=["'](container-[a-zA-Z0-9_-]{4,120})["']/i);
  const scriptSrcMatch = raw.match(/src=["']((?:https?:)?\/\/[^"']+\.js(?:\?[^"']*)?)["']/i);
  if (containerMatch && scriptSrcMatch) {
    const nativeScriptUrl = sanitizeAdsterraScriptUrl(scriptSrcMatch[1]);
    const nativeContainerId = sanitizeAdsterraContainerId(containerMatch[1]);
    if (nativeScriptUrl && nativeContainerId) {
      return { kind: 'native', nativeScriptUrl, nativeContainerId };
    }
  }

  // Extract Social Bar / standalone script URL
  if (scriptSrcMatch || /^(?:https?:)?\/\/\S+\.js(?:\?\S*)?$/i.test(raw)) {
    const candidate = scriptSrcMatch ? scriptSrcMatch[1] : raw;
    const scriptUrl = sanitizeAdsterraScriptUrl(candidate);
    if (scriptUrl) {
      return { kind: 'social', socialBarUrl: scriptUrl };
    }
  }

  return { kind: 'unknown' };
}

export function buildAdsterraBannerFrameUrl(config: AdsControlConfig): string {
  const key = sanitizeAdsterraKey(config.adsterraBannerKey);
  if (!key) return '';
  const host = sanitizeAdsterraHost(config.adsterraBannerHost);
  const w = Math.max(160, Math.min(1200, Math.floor(Number(config.adsterraBannerWidth) || 728)));
  const h = Math.max(50, Math.min(600, Math.floor(Number(config.adsterraBannerHeight) || 90)));
  const params = new URLSearchParams({
    key,
    host,
    w: String(w),
    h: String(h),
  });
  return resolveApiUrl(`/api/ads/adsterra-frame?${params.toString()}`);
}

export function hasAdsterraBannerConfig(config: AdsControlConfig): boolean {
  if (!config.adsterraEnabled) return false;
  return Boolean(
    sanitizeAdsterraKey(config.adsterraBannerKey) ||
      (sanitizeAdsterraScriptUrl(config.adsterraNativeScriptUrl) &&
        sanitizeAdsterraContainerId(config.adsterraNativeContainerId)) ||
      sanitizeHttpAdUrl(config.adsterraDirectLinkUrl)
  );
}

export function isAdSensePublisherId(raw: string): boolean {
  return /^(?:ca-)?pub-\d{10,}$/i.test(raw.trim());
}

export function normalizeAdSenseClientId(raw: string): string {
  const trimmed = raw.trim();
  if (!isAdSensePublisherId(trimmed)) return '';
  return /^ca-/i.test(trimmed) ? trimmed : `ca-${trimmed}`;
}

export function hasAdSenseBannerConfig(config: AdsControlConfig): boolean {
  return Boolean(
    isAdSensePublisherId(config.adMobAppId) && config.bannerAdUnitId.trim().length >= 4
  );
}

export function hasNativeAdMobBannerConfig(config: AdsControlConfig): boolean {
  return Boolean(config.adMobAppId.trim() && config.bannerAdUnitId.trim());
}

export function hasWebBannerCreative(config: AdsControlConfig): boolean {
  return Boolean(
    hasAdsterraBannerConfig(config) ||
      sanitizeHttpAdUrl(config.customBannerImageUrl) ||
      sanitizeHttpAdUrl(config.adTagUrl) ||
      hasAdSenseBannerConfig(config)
  );
}

export function hasWebInterstitialCreative(config: AdsControlConfig): boolean {
  return Boolean(
    (config.adsterraEnabled &&
      (sanitizeAdsterraKey(config.adsterraBannerKey) ||
        sanitizeHttpAdUrl(config.adsterraDirectLinkUrl))) ||
      sanitizeHttpAdUrl(config.customInterstitialMediaUrl) ||
      (config.interstitialAdUnitId.trim() &&
        (sanitizeHttpAdUrl(config.customBannerImageUrl) ||
          isAdSensePublisherId(config.adMobAppId)))
  );
}

export function hasAnyNativeBridge(): boolean {
  if (typeof window === 'undefined') return false;
  const bridge = window.AndroidAdMob || window.admob;
  return Boolean(bridge && (bridge.showBanner || bridge.showInterstitial));
}

export function normalizeAdsControlConfig(
  raw: Partial<AdsControlConfig> | null | undefined
): AdsControlConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_ADS_CONTROL_CONFIG };
  }
  const rawW = Math.floor(Number(raw.adsterraBannerWidth));
  const rawH = Math.floor(Number(raw.adsterraBannerHeight));
  return {
    adsEnabled: Boolean(raw.adsEnabled),
    adMobAppId: clampId(raw.adMobAppId, 128),
    bannerAdUnitId: clampId(raw.bannerAdUnitId, 128),
    interstitialAdUnitId: clampId(raw.interstitialAdUnitId, 128),
    showOnHome: Boolean(raw.showOnHome),
    showOnPlayer: Boolean(raw.showOnPlayer),
    showOnSearch: Boolean(raw.showOnSearch),
    customBannerImageUrl: sanitizeHttpAdUrl(raw.customBannerImageUrl),
    customBannerClickUrl: sanitizeHttpAdUrl(raw.customBannerClickUrl),
    customBannerTitle: clampId(raw.customBannerTitle, 80),
    customInterstitialMediaUrl: sanitizeHttpAdUrl(raw.customInterstitialMediaUrl),
    customInterstitialClickUrl: sanitizeHttpAdUrl(raw.customInterstitialClickUrl),
    adTagUrl: sanitizeHttpAdUrl(raw.adTagUrl),
    adsterraEnabled: Boolean(raw.adsterraEnabled),
    adsterraBannerKey: sanitizeAdsterraKey(raw.adsterraBannerKey),
    adsterraBannerHost: sanitizeAdsterraHost(raw.adsterraBannerHost),
    adsterraBannerWidth: Number.isFinite(rawW) && rawW >= 160 && rawW <= 1200 ? rawW : 728,
    adsterraBannerHeight: Number.isFinite(rawH) && rawH >= 50 && rawH <= 600 ? rawH : 90,
    adsterraNativeScriptUrl: sanitizeAdsterraScriptUrl(raw.adsterraNativeScriptUrl),
    adsterraNativeContainerId: sanitizeAdsterraContainerId(raw.adsterraNativeContainerId),
    adsterraDirectLinkUrl: sanitizeHttpAdUrl(raw.adsterraDirectLinkUrl),
    adsterraSocialBarUrl: sanitizeAdsterraScriptUrl(raw.adsterraSocialBarUrl),
  };
}

export function getAdsControlConfig(): AdsControlConfig {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_ADS_CONTROL_CONFIG };
  }
  try {
    const raw = window.localStorage.getItem(ADS_CONTROL_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ADS_CONTROL_CONFIG };
    const parsed = JSON.parse(raw) as Partial<AdsControlConfig>;
    return normalizeAdsControlConfig(parsed);
  } catch {
    return { ...DEFAULT_ADS_CONTROL_CONFIG };
  }
}

function writeLocalAdsConfig(config: AdsControlConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ADS_CONTROL_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
  window.dispatchEvent(new CustomEvent(ADS_CONFIG_EVENT, { detail: config }));
}

export async function saveAdsControlConfig(
  next: AdsControlConfig
): Promise<AdsControlConfig> {
  if (!isCurrentUserDeveloperAdmin()) {
    throw new Error('Only verified developer mshabir3738@gmail.com can update Ads settings.');
  }
  const normalized = normalizeAdsControlConfig(next);
  writeLocalAdsConfig(normalized);
  await saveAdsControlConfigToCloud(normalized);
  return normalized;
}

export async function syncAdsConfigFromCloud(): Promise<AdsControlConfig> {
  const local = getAdsControlConfig();
  const cloud = await fetchAdsControlConfigFromCloud();
  if (!cloud) return local;
  const normalized = normalizeAdsControlConfig(cloud);
  writeLocalAdsConfig(normalized);
  return normalized;
}

export function isPlacementEnabled(
  config: AdsControlConfig,
  placement: AdPlacement
): boolean {
  if (placement === 'home') return config.showOnHome;
  if (placement === 'player') return config.showOnPlayer;
  return config.showOnSearch;
}

export function canShowBannerAd(
  config: AdsControlConfig,
  placement: AdPlacement
): boolean {
  if (isApkAppEnvironment()) return false;
  if (!config.adsEnabled) return false;
  if (!isPlacementEnabled(config, placement)) return false;
  return hasWebBannerCreative(config) || hasNativeAdMobBannerConfig(config);
}

export function canShowInterstitialAd(
  config: AdsControlConfig,
  placement: AdPlacement
): boolean {
  if (isApkAppEnvironment()) return false;
  if (!config.adsEnabled) return false;
  if (!isPlacementEnabled(config, placement)) return false;
  return (
    hasWebInterstitialCreative(config) ||
    Boolean(config.adMobAppId.trim() && config.interstitialAdUnitId.trim())
  );
}

interface AndroidAdMobBridge {
  initialize?: (appId: string) => void;
  showBanner?: (appId: string, unitId: string, placement: string) => void;
  hideBanner?: (placement: string) => void;
  showInterstitial?: (appId: string, unitId: string, placement: string) => void;
}

declare global {
  interface Window {
    AndroidAdMob?: AndroidAdMobBridge;
    admob?: AndroidAdMobBridge;
    adsbygoogle?: Array<Record<string, unknown>>;
  }
}

let lastInterstitialTriggerAt = 0;

export function notifyNativeBannerBridge(
  config: AdsControlConfig,
  placement: AdPlacement
): void {
  if (typeof window === 'undefined') return;
  const bridge = window.AndroidAdMob || window.admob;
  if (isApkAppEnvironment() || !canShowBannerAd(config, placement) || !hasNativeAdMobBannerConfig(config)) {
    bridge?.hideBanner?.(placement);
    return;
  }
  bridge?.initialize?.(config.adMobAppId);
  bridge?.showBanner?.(config.adMobAppId, config.bannerAdUnitId, placement);
}

export function triggerInterstitialAd(placement: AdPlacement): void {
  if (typeof window === 'undefined') return;
  if (isApkAppEnvironment()) return;
  const config = getAdsControlConfig();
  if (!canShowInterstitialAd(config, placement)) return;

  const now = Date.now();
  if (now - lastInterstitialTriggerAt < 45_000) return;
  lastInterstitialTriggerAt = now;

  const bridge = window.AndroidAdMob || window.admob;
  if (bridge?.showInterstitial && config.adMobAppId && config.interstitialAdUnitId) {
    bridge.initialize?.(config.adMobAppId);
    bridge.showInterstitial(config.adMobAppId, config.interstitialAdUnitId, placement);
    return;
  }

  window.dispatchEvent(
    new CustomEvent('burg-admob-interstitial', {
      detail: {
        placement,
        config,
      },
    })
  );
}
