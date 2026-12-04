import type { ExternalPlayerApp } from '@/src/types';

export type PlatformUiPreference = 'auto' | 'ios' | 'windows' | 'mobile';
export type DetectedOsPlatform = 'ios' | 'windows' | 'android' | 'other';

export const PLATFORM_UI_PREF_KEY = 'burg_platform_ui_pref_v1';

export function readPlatformUiPreference(): PlatformUiPreference {
  if (typeof window === 'undefined') return 'auto';
  try {
    const params = new URLSearchParams(window.location.search);
    const param = params.get('platform')?.toLowerCase();
    if (param === 'ios' || param === 'windows' || param === 'mobile' || param === 'auto') {
      return param;
    }
    const saved = window.localStorage.getItem(PLATFORM_UI_PREF_KEY);
    if (saved === 'ios' || saved === 'windows' || saved === 'mobile' || saved === 'auto') {
      return saved;
    }
  } catch {
    // Ignore storage/URL access errors
  }
  return 'auto';
}

export function savePlatformUiPreference(pref: PlatformUiPreference): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PLATFORM_UI_PREF_KEY, pref);
  } catch {
    // Ignore storage errors
  }
}

export function detectOsPlatform(
  preference: PlatformUiPreference = readPlatformUiPreference()
): DetectedOsPlatform {
  if (preference === 'ios') return 'ios';
  if (preference === 'windows') return 'windows';
  if (preference === 'mobile') return 'android';

  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'other';
  }

  const ua = navigator.userAgent || '';
  const navPlatform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
    navigator.platform ||
    '';

  // iPhone, iPad, iPod, and iPadOS 13+ desktop-class Safari (reports MacIntel with touch points)
  const isAppleHandheld = /iPhone|iPad|iPod/i.test(ua);
  const isIpadOs =
    (/Macintosh/i.test(ua) || /Mac/i.test(navPlatform)) &&
    typeof navigator.maxTouchPoints === 'number' &&
    navigator.maxTouchPoints > 1;
  if (isAppleHandheld || isIpadOs) {
    return 'ios';
  }

  // Windows Desktop / Surface / Edge / Chrome / Electron
  if (/Windows NT|Win32|Win64|WOW64|Windows/i.test(ua) || /Windows/i.test(navPlatform)) {
    return 'windows';
  }

  if (/Android/i.test(ua)) {
    return 'android';
  }

  return 'other';
}

export function isIosStandaloneMode(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return Boolean(
    nav.standalone ||
      (typeof window.matchMedia === 'function' &&
        window.matchMedia('(display-mode: standalone)').matches)
  );
}

export function isAirPlayAvailable(videoEl?: HTMLVideoElement | null): boolean {
  if (videoEl) {
    const v = videoEl as HTMLVideoElement & {
      webkitShowPlaybackTargetPicker?: () => void;
    };
    if (typeof v.webkitShowPlaybackTargetPicker === 'function') {
      return true;
    }
  }
  return typeof window !== 'undefined' && 'WebKitPlaybackTargetAvailabilityEvent' in window;
}

export function getExternalPlayerOptionsForPlatform(
  platform: DetectedOsPlatform
): readonly ExternalPlayerApp[] {
  if (platform === 'ios') {
    return ['Ask every time', 'VLC', 'Infuse', 'Outplayer', 'nPlayer'] as const;
  }
  if (platform === 'windows') {
    return ['Ask every time', 'VLC', 'MPV', 'PotPlayer', 'MPC-HC'] as const;
  }
  return ['Ask every time', 'VLC', 'MX Player', 'MPV'] as const;
}

export function getExternalPlayerChoicesForSheet(
  platform: DetectedOsPlatform
): readonly Exclude<ExternalPlayerApp, 'Ask every time'>[] {
  if (platform === 'ios') {
    return ['VLC', 'Infuse', 'Outplayer', 'nPlayer'] as const;
  }
  if (platform === 'windows') {
    return ['VLC', 'MPV', 'PotPlayer', 'MPC-HC'] as const;
  }
  return ['VLC', 'MX Player', 'MPV'] as const;
}

export type DeviceFormFactor = 'phone' | 'tablet' | 'desktop' | 'tv';

export function detectDeviceFormFactor(isTvMode: boolean): DeviceFormFactor {
  if (isTvMode) return 'tv';
  if (typeof window === 'undefined') return 'desktop';
  const minDim = Math.min(window.innerWidth, window.innerHeight);
  const maxDim = Math.max(window.innerWidth, window.innerHeight);
  const hasTouch =
    typeof navigator !== 'undefined' &&
    (navigator.maxTouchPoints > 0 || 'ontouchstart' in window);
  if (!hasTouch && window.innerWidth >= 900) return 'desktop';
  if (maxDim >= 768 && minDim >= 600) return 'tablet';
  return hasTouch && window.innerWidth < 768 ? 'phone' : 'desktop';
}

const APK_RUNTIME_STORAGE_KEY = 'burg_apk_runtime_v1';
export const PWA_INSTALLED_STORAGE_KEY = 'burg_pwa_installed_v1';

export function isStandalonePwaDisplay(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  if (nav.standalone === true) return true;
  if (typeof document !== 'undefined' && document.referrer?.startsWith('android-app://')) {
    return true;
  }
  if (typeof window.matchMedia === 'function') {
    const installedModes = [
      '(display-mode: standalone)',
      '(display-mode: fullscreen)',
      '(display-mode: minimal-ui)',
      '(display-mode: window-controls-overlay)',
    ];
    if (installedModes.some((q) => window.matchMedia(q).matches)) {
      return true;
    }
  }
  return false;
}

export function isApkAppEnvironment(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;

  try {
    const params = new URLSearchParams(window.location.search);
    const appMode = (params.get('app_mode') || '').trim().toLowerCase();
    const apkFlag = (params.get('apk') || '').trim().toLowerCase();

    if (appMode === 'web' || apkFlag === '0' || apkFlag === 'false') {
      try {
        window.sessionStorage.removeItem(APK_RUNTIME_STORAGE_KEY);
        window.localStorage.removeItem(APK_RUNTIME_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
      return false;
    }

    if (appMode === 'apk' || apkFlag === '1' || apkFlag === 'true') {
      try {
        window.sessionStorage.setItem(APK_RUNTIME_STORAGE_KEY, '1');
        window.localStorage.setItem(APK_RUNTIME_STORAGE_KEY, '1');
      } catch {
        // Ignore storage errors
      }
      return true;
    }
  } catch {
    // Ignore URL parse errors
  }

  const ua = navigator.userAgent || '';
  if (/BURG-Android-APK|Electron/i.test(ua)) return true;

  // Android WebView (inside APK / wrapper apps) carries `; wv)` token
  if (/Android/i.test(ua) && /;\s*wv\)/i.test(ua)) {
    return true;
  }

  // Android TWA or installed standalone referrer
  if (typeof document !== 'undefined' && document.referrer?.startsWith('android-app://')) {
    return true;
  }

  const w = window as unknown as {
    BurgNativeApp?: unknown;
    AndroidBridge?: unknown;
    ReactNativeWebView?: unknown;
    Capacitor?: { isNativePlatform?: () => boolean };
    cordova?: unknown;
  };
  if (
    w.BurgNativeApp ||
    w.AndroidBridge ||
    w.ReactNativeWebView ||
    w.cordova ||
    w.Capacitor?.isNativePlatform?.()
  ) {
    return true;
  }

  try {
    if (
      window.sessionStorage.getItem(APK_RUNTIME_STORAGE_KEY) === '1' ||
      window.localStorage.getItem(APK_RUNTIME_STORAGE_KEY) === '1'
    ) {
      return true;
    }
  } catch {
    // Ignore storage errors
  }

  return false;
}

export function isInstalledAppEnvironment(): boolean {
  if (typeof window === 'undefined') return false;
  if (isApkAppEnvironment() || isStandalonePwaDisplay()) {
    return true;
  }
  try {
    if (window.localStorage.getItem(PWA_INSTALLED_STORAGE_KEY) === '1') {
      return true;
    }
  } catch {
    // Ignore storage errors
  }
  return false;
}

export function isWebBrowserEnvironment(): boolean {
  return !isApkAppEnvironment() && !isStandalonePwaDisplay();
}

export function shouldShowInstallPrompt(): boolean {
  return isWebBrowserEnvironment() && !isInstalledAppEnvironment();
}
