export type TvModePreference = 'auto' | 'on' | 'off';

export const TV_MODE_PREF_KEY = 'burg_tv_mode_pref_v1';

const EXPLICIT_TV_UA_REGEX =
  /Android TV|SmartTV|SMART-TV|GoogleTV|BRAVIA|AFT[A-Z0-9]+|AFTT|AFTS|AFTM|AFTB|MiBOX|MiTV|SHIELD|Nexus Player|ADT-|Tizen|Web0S|WebOS|NetCast|Viera|HbbTV|AppleTV|Roku|FireTV|Xbox|PlayStation|CrKey|TV Safari|Silk-Accelerated|LargeScreen|TV Bro|BrowseHere|Puffin TV|Hisense|TCL|Skyworth|PhilipsTV|Panasonic|Insignia|Toshiba/i;

const MOBILE_PHONE_UA_REGEX =
  /Mobi|iPhone|iPod|Android.*Mobile|Windows Phone|BlackBerry|Opera Mini/i;

const ANDROID_BOX_HINT_REGEX =
  /\b(TV|BOX|HDMI|STB|OTT|MBOX|TX3|TX6|X96|H96|MXQ|T95|RK3|AML|S905|S912|MTK|BRAVIA|SHIELD)\b/i;

const LOW_SPEC_CPU_REGEX = /armv7|armv6|armeabi|armhf|i686|i386/i;

let cachedIsTvMode = false;
let cachedIsLowSpec = false;

export function readTvModePreference(): TvModePreference {
  if (typeof window === 'undefined') return 'auto';
  try {
    const params = new URLSearchParams(window.location.search);
    const param = params.get('tv');
    if (param === '1' || param === 'true') return 'on';
    if (param === '0' || param === 'false') return 'off';
    const saved = window.localStorage.getItem(TV_MODE_PREF_KEY);
    if (saved === 'on' || saved === 'off' || saved === 'auto') {
      return saved;
    }
  } catch {
    // Ignore storage/URL access errors
  }
  return 'auto';
}

export function saveTvModePreference(pref: TvModePreference): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TV_MODE_PREF_KEY, pref);
  } catch {
    // Ignore storage quota errors
  }
}

export function detectLowSpecTvDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const cores = typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : 8;
  const mem =
    typeof (navigator as Navigator & { deviceMemory?: number }).deviceMemory === 'number'
      ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory!
      : 4;

  const is32BitCpu =
    LOW_SPEC_CPU_REGEX.test(ua) ||
    LOW_SPEC_CPU_REGEX.test(platform) ||
    (/armv8l/i.test(platform) && !/aarch64|arm64/i.test(ua));

  cachedIsLowSpec = is32BitCpu || cores <= 4 || mem <= 2;
  return cachedIsLowSpec;
}

export function detectSmartTv(preference: TvModePreference = readTvModePreference()): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    cachedIsTvMode = false;
    return false;
  }

  if (preference === 'on') {
    cachedIsTvMode = true;
    detectLowSpecTvDevice();
    return true;
  }
  if (preference === 'off') {
    cachedIsTvMode = false;
    return false;
  }

  const ua = navigator.userAgent || '';
  const winW = window.innerWidth || 0;
  const winH = window.innerHeight || 0;
  const scrW = window.screen?.width || winW;
  const scrH = window.screen?.height || winH;

  const maxW = Math.max(winW, scrW);
  const maxH = Math.max(winH, scrH);
  const isLandscape = winW > winH;
  const isPhone = MOBILE_PHONE_UA_REGEX.test(ua);

  const touchPoints = navigator.maxTouchPoints || 0;
  const noTouch = touchPoints === 0;
  const isBurgApk = /BURG-Android-APK/i.test(ua);
  const isAndroidZeroTouchLandscape =
    /Android/i.test(ua) && noTouch && isLandscape && maxW >= 640 && maxH >= 360;

  // Touch phones stay strictly in standard mobile experience (Android TV boxes often omit touch & can include Mobile in stock WebView UAs)
  if (
    isPhone &&
    !EXPLICIT_TV_UA_REGEX.test(ua) &&
    !(isBurgApk && noTouch) &&
    !isAndroidZeroTouchLandscape
  ) {
    cachedIsTvMode = false;
    return false;
  }

  // Explicit Smart TV / Android TV / Fire TV / Tizen / webOS UA (handles 720p/1080p DPI scaling)
  if (EXPLICIT_TV_UA_REGEX.test(ua) && maxW >= 640 && maxH >= 360) {
    cachedIsTvMode = true;
    detectLowSpecTvDevice();
    return true;
  }

  // Generic Android TV WebView / AOSP Browser / BURG APK running on TV hardware
  const isAndroidNonMobile = /Android/i.test(ua) && !isPhone;
  if (
    (isAndroidNonMobile || (isBurgApk && noTouch) || isAndroidZeroTouchLandscape) &&
    isLandscape &&
    maxW >= 640 &&
    maxH >= 360
  ) {
    const hasCoarseTouchScreen =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(hover: none) and (pointer: coarse)').matches &&
      touchPoints >= 2;
    const hasTvHint = ANDROID_BOX_HINT_REGEX.test(ua) || noTouch;
    if (hasTvHint || (isBurgApk && noTouch) || !hasCoarseTouchScreen) {
      cachedIsTvMode = true;
      detectLowSpecTvDevice();
      return true;
    }
  }

  cachedIsTvMode = false;
  return false;
}

export function isTvModeActive(): boolean {
  return cachedIsTvMode;
}

export function isTvOrLowSpecDevice(): boolean {
  if (cachedIsTvMode) return true;
  if (cachedIsLowSpec) return true;
  return detectLowSpecTvDevice();
}

type Direction = 'up' | 'down' | 'left' | 'right';

const FOCUSABLE_SELECTOR = [
  'button:not(:disabled)',
  'a[href]',
  'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  '[role="button"]:not([aria-disabled="true"])',
  '[role="tab"]:not([aria-disabled="true"])',
  '[role="switch"]:not([aria-disabled="true"])',
  '[tabindex="0"]',
  '[data-tv-focusable="true"]',
].join(', ');

function isInsideHiddenContainer(el: HTMLElement): boolean {
  let curr: HTMLElement | null = el;
  while (curr && curr !== document.body) {
    if (curr.getAttribute('aria-hidden') === 'true') return true;
    const style = window.getComputedStyle(curr);
    if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') {
      return true;
    }
    if (parseFloat(style.opacity || '1') <= 0.05) {
      return true;
    }
    curr = curr.parentElement;
  }
  return false;
}

function getActiveScopeRoot(): HTMLElement {
  const dialogs = Array.from(
    document.querySelectorAll<HTMLElement>('[aria-modal="true"], [data-tv-modal="true"]')
  ).filter((el) => {
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
  });

  if (dialogs.length > 0) {
    return dialogs[dialogs.length - 1];
  }
  return document.body;
}

function getFocusableElements(scope: HTMLElement): HTMLElement[] {
  const raw = Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  const seen = new Set<HTMLElement>();
  const valid: HTMLElement[] = [];

  for (const el of raw) {
    if (seen.has(el)) continue;
    seen.add(el);
    if (el.tabIndex < 0) continue;
    if ((el as HTMLButtonElement).disabled) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) continue;
    if (isInsideHiddenContainer(el)) continue;
    valid.push(el);
  }
  return valid;
}

export function getDirectionFromEvent(e: KeyboardEvent): Direction | null {
  const key = e.key;
  const code = e.keyCode;
  if (key === 'ArrowUp' || code === 38 || code === 19) return 'up';
  if (key === 'ArrowDown' || code === 40 || code === 20) return 'down';
  if (key === 'ArrowLeft' || code === 37 || code === 21) return 'left';
  if (key === 'ArrowRight' || code === 39 || code === 22) return 'right';
  return null;
}

export function isOkRemoteKey(e: KeyboardEvent): boolean {
  return (
    e.key === 'Enter' ||
    e.key === 'NumpadEnter' ||
    e.key === 'Select' ||
    e.key === 'Accept' ||
    e.key === 'Execute' ||
    e.keyCode === 13 ||
    e.keyCode === 23 ||
    e.keyCode === 66
  );
}

export function isBackRemoteKey(e: KeyboardEvent): boolean {
  const active = document.activeElement as HTMLElement | null;
  const isTyping =
    active &&
    ((active.tagName === 'INPUT' &&
      (active as HTMLInputElement).type !== 'range' &&
      (active as HTMLInputElement).type !== 'checkbox' &&
      (active as HTMLInputElement).type !== 'radio') ||
      active.tagName === 'TEXTAREA' ||
      active.isContentEditable);

  if (e.key === 'Backspace') {
    return !isTyping;
  }

  return (
    e.key === 'Escape' ||
    e.key === 'GoBack' ||
    e.key === 'BrowserBack' ||
    e.key === 'XF86Back' ||
    e.key === 'Back' ||
    e.key === 'Exit' ||
    e.keyCode === 27 ||
    e.keyCode === 4 ||
    e.keyCode === 461 ||
    e.keyCode === 10009
  );
}

export function isHomeRemoteKey(e: KeyboardEvent): boolean {
  return (
    e.key === 'HomePage' ||
    e.key === 'BrowserHome' ||
    e.key === 'XF86HomePage' ||
    e.key === 'LaunchApplication1' ||
    e.keyCode === 3
  );
}

export function isSearchRemoteKey(e: KeyboardEvent): boolean {
  return (
    e.key === 'Search' ||
    e.key === 'BrowserSearch' ||
    e.key === 'XF86Search' ||
    e.key === 'Find' ||
    e.keyCode === 84
  );
}

export function isGuideRemoteKey(e: KeyboardEvent): boolean {
  return e.key === 'Guide' || e.key === 'TV' || e.keyCode === 172 || e.keyCode === 458;
}

export function isMenuOrInfoRemoteKey(e: KeyboardEvent): boolean {
  return (
    e.key === 'ContextMenu' ||
    e.key === 'Menu' ||
    e.key === 'Info' ||
    e.keyCode === 82 ||
    e.keyCode === 457
  );
}

export function isCaptionsRemoteKey(e: KeyboardEvent): boolean {
  return (
    e.key === 'ClosedCaptionToggle' ||
    e.key === 'Subtitle' ||
    e.keyCode === 175 ||
    e.keyCode === 460
  );
}

export function isAudioTrackRemoteKey(e: KeyboardEvent): boolean {
  return e.key === 'MediaAudioTrack' || e.key === 'AudioTrack' || e.keyCode === 222;
}

export function isChannelUpRemoteKey(e: KeyboardEvent): boolean {
  return (
    e.key === 'ChannelUp' ||
    e.key === 'MediaTrackNext' ||
    e.keyCode === 427 ||
    e.keyCode === 87 ||
    e.keyCode === 176
  );
}

export function isChannelDownRemoteKey(e: KeyboardEvent): boolean {
  return (
    e.key === 'ChannelDown' ||
    e.key === 'MediaTrackPrevious' ||
    e.keyCode === 428 ||
    e.keyCode === 88 ||
    e.keyCode === 177
  );
}

export type RemoteColorKey = 'red' | 'green' | 'yellow' | 'blue';

export function getColorRemoteKey(e: KeyboardEvent): RemoteColorKey | null {
  if (e.key === 'ColorF0Red' || e.keyCode === 403) return 'red';
  if (e.key === 'ColorF1Green' || e.keyCode === 404) return 'green';
  if (e.key === 'ColorF2Yellow' || e.keyCode === 405) return 'yellow';
  if (e.key === 'ColorF3Blue' || e.keyCode === 406) return 'blue';
  return null;
}

export type RemoteMediaAction =
  | 'playPause'
  | 'play'
  | 'pause'
  | 'stop'
  | 'ff'
  | 'rw'
  | 'next'
  | 'prev'
  | 'captions'
  | 'audio'
  | 'mute';

export function getMediaRemoteAction(e: KeyboardEvent): RemoteMediaAction | null {
  const k = e.key;
  const c = e.keyCode;
  if (k === 'MediaPlayPause' || c === 85 || c === 179) return 'playPause';
  if (k === 'MediaPlay' || c === 126 || c === 415) return 'play';
  if (k === 'MediaPause' || c === 127) return 'pause';
  if (k === 'MediaStop' || c === 86 || c === 178 || c === 413) return 'stop';
  if (k === 'MediaFastForward' || c === 90 || c === 228 || c === 417) return 'ff';
  if (k === 'MediaRewind' || c === 89 || c === 227 || c === 412) return 'rw';
  if (isChannelUpRemoteKey(e)) return 'next';
  if (isChannelDownRemoteKey(e)) return 'prev';
  if (isCaptionsRemoteKey(e)) return 'captions';
  if (isAudioTrackRemoteKey(e)) return 'audio';
  if (k === 'AudioVolumeMute' || k === 'VolumeMute' || c === 164) return 'mute';
  return null;
}

function isHardwareTvRemoteKey(e: KeyboardEvent): boolean {
  const c = e.keyCode;
  return (
    c === 3 ||
    c === 4 ||
    (c >= 19 && c <= 23) ||
    c === 66 ||
    c === 82 ||
    c === 84 ||
    (c >= 85 && c <= 90) ||
    c === 126 ||
    c === 127 ||
    c === 172 ||
    c === 175 ||
    c === 176 ||
    c === 177 ||
    c === 178 ||
    c === 179 ||
    c === 222 ||
    c === 227 ||
    c === 228 ||
    (c >= 403 && c <= 406) ||
    c === 412 ||
    c === 413 ||
    c === 415 ||
    c === 417 ||
    c === 427 ||
    c === 428 ||
    c === 457 ||
    c === 458 ||
    c === 460 ||
    c === 461 ||
    c === 10009 ||
    e.key.startsWith('Media') ||
    e.key.startsWith('ColorF') ||
    e.key === 'GoBack' ||
    e.key === 'BrowserBack' ||
    e.key === 'XF86Back' ||
    e.key === 'Select'
  );
}

function scoreCandidate(
  currentRect: DOMRect,
  candRect: DOMRect,
  dir: Direction
): number | null {
  const cx = currentRect.left + currentRect.width / 2;
  const cy = currentRect.top + currentRect.height / 2;
  const tx = candRect.left + candRect.width / 2;
  const ty = candRect.top + candRect.height / 2;

  const dx = tx - cx;
  const dy = ty - cy;

  const EPS = 4;

  if (dir === 'right') {
    if (dx <= EPS) return null;
    const overlapY =
      Math.min(currentRect.bottom, candRect.bottom) - Math.max(currentRect.top, candRect.top);
    const edgeGap = Math.max(0, candRect.left - currentRect.right);
    const primary = overlapY > -12 ? edgeGap : dx;
    const perpPenalty = overlapY > 0 ? Math.abs(dy) * 0.35 : Math.abs(dy) * 3.2;
    return primary + perpPenalty;
  }

  if (dir === 'left') {
    if (dx >= -EPS) return null;
    const overlapY =
      Math.min(currentRect.bottom, candRect.bottom) - Math.max(currentRect.top, candRect.top);
    const edgeGap = Math.max(0, currentRect.left - candRect.right);
    const primary = overlapY > -12 ? edgeGap : Math.abs(dx);
    const perpPenalty = overlapY > 0 ? Math.abs(dy) * 0.35 : Math.abs(dy) * 3.2;
    return primary + perpPenalty;
  }

  if (dir === 'down') {
    if (dy <= EPS) return null;
    const overlapX =
      Math.min(currentRect.right, candRect.right) - Math.max(currentRect.left, candRect.left);
    const edgeGap = Math.max(0, candRect.top - currentRect.bottom);
    const primary = overlapX > 0 ? edgeGap : dy;
    const perpPenalty = overlapX > 0 ? Math.abs(dx) * 0.45 : Math.abs(dx) * 1.8;
    return primary + perpPenalty;
  }

  // up
  if (dy >= -EPS) return null;
  const overlapX =
    Math.min(currentRect.right, candRect.right) - Math.max(currentRect.left, candRect.left);
  const edgeGap = Math.max(0, currentRect.top - candRect.bottom);
  const primary = overlapX > 0 ? edgeGap : Math.abs(dy);
  const perpPenalty = overlapX > 0 ? Math.abs(dx) * 0.45 : Math.abs(dx) * 1.8;
  return primary + perpPenalty;
}

export function focusElementForTv(el: HTMLElement): void {
  try {
    el.focus({ preventScroll: true });
  } catch {
    el.focus();
  }
  try {
    el.scrollIntoView({
      behavior: 'auto',
      block: 'nearest',
      inline: 'center',
    });
  } catch {
    // Fallback for older Android WebViews
    el.scrollIntoView(false);
  }
}

let cancelPendingTvFocus: (() => void) | null = null;

function isInInitialViewport(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  return r.width >= 4 && r.height >= 4 && r.bottom > 0 && r.top < window.innerHeight;
}

function isInsideNavigationChrome(el: HTMLElement): boolean {
  return Boolean(el.closest('header') || el.closest('[data-tv-sidebar="true"]'));
}

function findPrimaryTvStartTarget(scope: HTMLElement): {
  el: HTMLElement | null;
  isIdealHomeTarget: boolean;
} {
  const candidates = getFocusableElements(scope);
  if (candidates.length === 0) {
    return { el: null, isIdealHomeTarget: false };
  }

  // Inside modal/dialog scopes, honor data-tv-autofocus or first visible element
  if (scope !== document.body) {
    const modalTarget =
      candidates.find((c) => c.dataset.tvAutofocus === 'true') ??
      candidates.find((c) => isInInitialViewport(c)) ??
      candidates[0];
    return { el: modalTarget ?? null, isIdealHomeTarget: true };
  }

  // Main TV Home load: prioritize first Continue Watching card or Hero Carousel action button
  const continueRow = document.getElementById('continueRow');
  const continueFirst = continueRow
    ? candidates.find((c) => continueRow.contains(c)) ?? null
    : null;

  const heroSection = document.querySelector<HTMLElement>(
    '[aria-label="Featured spotlight carousel"]'
  );
  const heroPrimaryBtn = heroSection
    ? (candidates.find((c) => heroSection.contains(c) && c.dataset.tvAutofocus === 'true') ??
        candidates.find((c) => heroSection.contains(c) && Boolean(c.closest('[data-tv-row="true"]'))) ??
        candidates.find((c) => heroSection.contains(c)) ??
        null)
    : null;

  const explicitAutofocus =
    candidates.find((c) => c.dataset.tvAutofocus === 'true') ?? heroPrimaryBtn;

  if (explicitAutofocus && isInInitialViewport(explicitAutofocus)) {
    return { el: explicitAutofocus, isIdealHomeTarget: true };
  }

  if (continueFirst && isInInitialViewport(continueFirst)) {
    return { el: continueFirst, isIdealHomeTarget: true };
  }

  if (continueFirst) {
    return { el: continueFirst, isIdealHomeTarget: true };
  }

  if (heroPrimaryBtn) {
    return { el: heroPrimaryBtn, isIdealHomeTarget: true };
  }

  // Fallback for non-home views (Schedule, My List, Settings) or before ideal shelf renders
  const mainContentFirst = candidates.find(
    (c) => !isInsideNavigationChrome(c) && isInInitialViewport(c)
  );
  const viewportFirst = candidates.find((c) => isInInitialViewport(c));
  return {
    el: mainContentFirst ?? viewportFirst ?? candidates[0] ?? null,
    isIdealHomeTarget: false,
  };
}

export function ensureTvInitialFocus(
  scopeOverride?: HTMLElement,
  options?: { maxWaitMs?: number }
): () => void {
  if (cancelPendingTvFocus) {
    cancelPendingTvFocus();
    cancelPendingTvFocus = null;
  }

  if (!cachedIsTvMode) {
    return () => {};
  }

  const maxWaitMs = options?.maxWaitMs ?? 2600;
  let cleanedUp = false;
  let userInteracted = false;
  let rafId = 0;
  let fallbackTimerId = 0;
  let stopTimerId = 0;
  let observer: MutationObserver | null = null;

  const onUserAction = (ev: Event) => {
    if (ev.type === 'keydown') {
      const ke = ev as KeyboardEvent;
      if (
        !getDirectionFromEvent(ke) &&
        !isOkRemoteKey(ke) &&
        ke.key !== 'Tab'
      ) {
        return;
      }
    }
    userInteracted = true;
    cleanup();
  };

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (rafId) window.cancelAnimationFrame(rafId);
    if (fallbackTimerId) window.clearTimeout(fallbackTimerId);
    if (stopTimerId) window.clearTimeout(stopTimerId);
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    window.removeEventListener('keydown', onUserAction, true);
    window.removeEventListener('pointerdown', onUserAction, true);
    if (cancelPendingTvFocus === cleanup) {
      cancelPendingTvFocus = null;
    }
  };

  cancelPendingTvFocus = cleanup;

  const tryFocusNow = (allowFallback: boolean): boolean => {
    if (cleanedUp || userInteracted || !cachedIsTvMode) return true;

    const scope = scopeOverride ?? getActiveScopeRoot();
    if (!scope || !document.body.contains(scope)) return false;

    const active = document.activeElement as HTMLElement | null;
    const activeValidInScope = Boolean(
      active && active !== document.body && scope.contains(active) && !isInsideHiddenContainer(active)
    );

    const isExpectingHomeShelf =
      scope === document.body &&
      Boolean(
        document.getElementById('continueSection') ||
          document.querySelector('[aria-label="Loading featured spotlight"]') ||
          document.querySelector('[aria-label="Featured spotlight carousel"]')
      );

    // Preserve focus if already inside a modal or on a content element
    if (activeValidInScope) {
      if (scope !== document.body || !isInsideNavigationChrome(active!) || !isExpectingHomeShelf) {
        return true;
      }
    }

    const { el, isIdealHomeTarget } = findPrimaryTvStartTarget(scope);
    if (!el) return false;

    if (isIdealHomeTarget) {
      focusElementForTv(el);
      return true;
    }

    // Hero Carousel or Continue Watching is still mounting asynchronously: wait before settling on fallback
    if (allowFallback || !isExpectingHomeShelf) {
      focusElementForTv(el);
      return true;
    }

    return false;
  };

  if (tryFocusNow(false)) {
    cleanup();
    return cleanup;
  }

  window.addEventListener('keydown', onUserAction, true);
  window.addEventListener('pointerdown', onUserAction, true);

  const scheduleCheck = () => {
    if (cleanedUp || rafId) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      if (tryFocusNow(false)) {
        cleanup();
      }
    });
  };

  const observeTarget = scopeOverride ?? document.body;
  if (typeof MutationObserver !== 'undefined' && observeTarget) {
    observer = new MutationObserver(() => {
      scheduleCheck();
    });
    observer.observe(observeTarget, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-hidden', 'disabled', 'tabindex', 'data-tv-autofocus'],
    });
  }

  fallbackTimerId = window.setTimeout(() => {
    if (cleanedUp || userInteracted) return;
    const scope = scopeOverride ?? getActiveScopeRoot();
    const active = document.activeElement as HTMLElement | null;
    const hasFocus = Boolean(
      active && active !== document.body && scope.contains(active) && !isInsideHiddenContainer(active)
    );
    if (!hasFocus) {
      const { el } = findPrimaryTvStartTarget(scope);
      if (el) {
        focusElementForTv(el);
      }
    }
  }, 450);

  stopTimerId = window.setTimeout(() => {
    if (!cleanedUp && !userInteracted) {
      tryFocusNow(true);
    }
    cleanup();
  }, maxWaitMs);

  return cleanup;
}

export interface DirectionalOrOkRemoteOptions {
  allowSpatialOnDesktop?: boolean;
  wakeFocusFromBody?: boolean;
  onRemoteWakeup?: () => void;
}

export function handleDirectionalOrOkRemoteKey(
  e: KeyboardEvent,
  {
    allowSpatialOnDesktop = false,
    wakeFocusFromBody = false,
    onRemoteWakeup,
  }: DirectionalOrOkRemoteOptions = {}
): boolean {
  if (!cachedIsTvMode && isHardwareTvRemoteKey(e)) {
    cachedIsTvMode = true;
    onRemoteWakeup?.();
  }

  const playerBox = document.getElementById('playerBox');
  if (playerBox && playerBox.dataset.tvPlayerHandlesKeys === 'true') {
    return false;
  }

  const active = document.activeElement as HTMLElement | null;
  const isTextInput =
    active &&
    ((active.tagName === 'INPUT' &&
      (active as HTMLInputElement).type !== 'range' &&
      (active as HTMLInputElement).type !== 'checkbox' &&
      (active as HTMLInputElement).type !== 'radio') ||
      active.tagName === 'TEXTAREA' ||
      active.isContentEditable);

  const isSidebarFocused = Boolean(active?.closest('[data-tv-sidebar="true"]'));
  const spatialActive = cachedIsTvMode || allowSpatialOnDesktop || isSidebarFocused;
  if (!spatialActive) return false;

  const isRangeInput =
    active && active.tagName === 'INPUT' && (active as HTMLInputElement).type === 'range';

  // OK / Enter / DPAD_CENTER handling
  if (isOkRemoteKey(e)) {
    if (isTextInput) {
      return false;
    }
    if (active && active !== document.body) {
      const isNativeClickable =
        active.tagName === 'BUTTON' || active.tagName === 'A' || active.tagName === 'INPUT';
      if (
        !isNativeClickable ||
        e.keyCode === 23 ||
        e.keyCode === 66 ||
        e.key === 'Select' ||
        e.key === 'Accept'
      ) {
        e.preventDefault();
        e.stopPropagation();
        active.click();
        return true;
      }
      return false;
    }
    if (wakeFocusFromBody) {
      e.preventDefault();
      e.stopPropagation();
      ensureTvInitialFocus(getActiveScopeRoot());
      return true;
    }
    return false;
  }

  // Directional D-Pad / Arrow key spatial navigation
  const dir = getDirectionFromEvent(e);
  if (!dir) return false;

  if (isRangeInput && (dir === 'left' || dir === 'right')) {
    return false;
  }
  if (isTextInput) {
    if (dir === 'left' || dir === 'right') {
      const inp = active as HTMLInputElement;
      if (inp.value && inp.value.length > 0) {
        return false;
      }
    }
    if (!cachedIsTvMode) return false;
  }

  const isModalOpen = getActiveScopeRoot() !== document.body;
  const isHardwareDpadCode = e.keyCode >= 19 && e.keyCode <= 22;
  const isInsideInteractiveTvZone = Boolean(
    active &&
      active !== document.body &&
      (active.closest('[data-tv-row="true"]') ||
        active.closest('[data-tv-sidebar="true"]') ||
        active.closest('[aria-label="Featured spotlight carousel"]') ||
        active.closest('#burgSetGrid') ||
        active.closest('[role="tablist"]') ||
        active.dataset.tvFocusGroup)
  );
  if (
    !cachedIsTvMode &&
    !wakeFocusFromBody &&
    !isSidebarFocused &&
    !isModalOpen &&
    !isHardwareDpadCode &&
    !isInsideInteractiveTvZone
  ) {
    if (!active || active === document.body) {
      return false;
    }
    if (dir !== 'left' && dir !== 'right') {
      return false;
    }
  }

  const scope = getActiveScopeRoot();
  const candidates = getFocusableElements(scope);
  if (candidates.length === 0) return false;

  if (!active || active === document.body || !scope.contains(active) || isInsideHiddenContainer(active)) {
    e.preventDefault();
    e.stopPropagation();
    ensureTvInitialFocus(scope);
    return true;
  }

  const currentRect = active.getBoundingClientRect();

  // Handle LeftSidebar <-> Main Content transitions cleanly
  const parentSidebar = active.closest<HTMLElement>('[data-tv-sidebar="true"]');
  const sidebarContainer =
    scope === document.body
      ? document.querySelector<HTMLElement>('[data-tv-sidebar="true"]')
      : null;

  let searchPool = candidates;
  if (parentSidebar && (dir === 'up' || dir === 'down')) {
    const sidebarCandidates = candidates.filter((c) => c !== active && parentSidebar.contains(c));
    if (sidebarCandidates.length > 0) {
      searchPool = sidebarCandidates;
    }
  } else if (parentSidebar && dir === 'right') {
    const mainCandidates = candidates.filter((c) => !parentSidebar.contains(c));
    if (mainCandidates.length > 0) {
      searchPool = mainCandidates;
    }
  } else if (!parentSidebar) {
    const parentRow = active.closest<HTMLElement>('[data-tv-row="true"]');
    if (parentRow && (dir === 'left' || dir === 'right')) {
      const rowCandidates = candidates.filter((c) => c !== active && parentRow.contains(c));
      const hasRowMatch = rowCandidates.some(
        (c) => scoreCandidate(currentRect, c.getBoundingClientRect(), dir) !== null
      );
      if (hasRowMatch) {
        searchPool = rowCandidates;
      } else if (dir === 'left' && sidebarContainer) {
        const sidebarCandidates = candidates.filter((c) => sidebarContainer.contains(c));
        if (sidebarCandidates.length > 0) {
          const activeSidebarItem =
            sidebarCandidates.find((c) => c.getAttribute('aria-current') === 'page') ??
            sidebarCandidates[0];
          e.preventDefault();
          e.stopPropagation();
          focusElementForTv(activeSidebarItem);
          return true;
        }
      }
    }
  }

  let bestEl: HTMLElement | null = null;
  let bestScore = Infinity;

  for (const cand of searchPool) {
    if (cand === active) continue;
    const candRect = cand.getBoundingClientRect();
    const score = scoreCandidate(currentRect, candRect, dir);
    if (score !== null && score < bestScore) {
      bestScore = score;
      bestEl = cand;
    }
  }

  // Fallback bridge from Main -> Sidebar on ArrowLeft if no main element exists further left
  if (!bestEl && !parentSidebar && dir === 'left' && sidebarContainer) {
    const sidebarCandidates = candidates.filter((c) => sidebarContainer.contains(c));
    if (sidebarCandidates.length > 0) {
      bestEl =
        sidebarCandidates.find((c) => c.getAttribute('aria-current') === 'page') ??
        sidebarCandidates[0];
    }
  }

  // Fallback bridge from Sidebar -> Main on ArrowRight if main element doesn't match strict Y cone
  if (!bestEl && parentSidebar && dir === 'right') {
    const mainCandidates = candidates.filter((c) => !parentSidebar.contains(c));
    if (mainCandidates.length > 0) {
      bestEl =
        mainCandidates.find((c) => !isInsideNavigationChrome(c) && isInInitialViewport(c)) ??
        mainCandidates[0];
    }
  }

  if (bestEl) {
    e.preventDefault();
    e.stopPropagation();
    focusElementForTv(bestEl);
    return true;
  }

  return false;
}

interface AttachTvNavigationOptions {
  onBack: () => boolean;
  onHome?: () => void;
  onSearch?: () => void;
  onGuide?: () => void;
  onInfo?: () => void;
  onColorKey?: (color: RemoteColorKey) => void;
  onRemoteWakeup?: () => void;
  allowSpatialOnDesktop?: boolean;
  handleArrowsAndEnter?: boolean;
}

export function attachTvNavigation({
  onBack,
  onHome,
  onSearch,
  onGuide,
  onInfo,
  onColorKey,
  onRemoteWakeup,
  allowSpatialOnDesktop = false,
  handleArrowsAndEnter = true,
}: AttachTvNavigationOptions): () => void {
  const handleKeyDown = (e: KeyboardEvent) => {
    if (!cachedIsTvMode && isHardwareTvRemoteKey(e)) {
      cachedIsTvMode = true;
      onRemoteWakeup?.();
    }

    const active = document.activeElement as HTMLElement | null;
    const isTextInput =
      active &&
      ((active.tagName === 'INPUT' &&
        (active as HTMLInputElement).type !== 'range' &&
        (active as HTMLInputElement).type !== 'checkbox' &&
        (active as HTMLInputElement).type !== 'radio') ||
        active.tagName === 'TEXTAREA' ||
        active.isContentEditable);

    // 1. Back / Return / Exit key handling (nested overlays handle Back first)
    if (isBackRemoteKey(e)) {
      if (document.querySelector('[data-tv-handles-back="true"]')) {
        return;
      }
      const handled = onBack();
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }

    // Check if player modal is active — let player handle its own playback/remote keys first
    const playerBox = document.getElementById('playerBox');
    if (playerBox && playerBox.dataset.tvPlayerHandlesKeys === 'true') {
      return;
    }

    // 2. Global Remote Shortcut Keys (Home, Search, Guide, Info/Menu, Color Keys)
    if (!isTextInput) {
      if (isHomeRemoteKey(e) && onHome) {
        e.preventDefault();
        e.stopPropagation();
        onHome();
        return;
      }
      if (isSearchRemoteKey(e) && onSearch) {
        e.preventDefault();
        e.stopPropagation();
        onSearch();
        return;
      }
      if (isGuideRemoteKey(e) && onGuide) {
        e.preventDefault();
        e.stopPropagation();
        onGuide();
        return;
      }
      if (isMenuOrInfoRemoteKey(e) && onInfo) {
        e.preventDefault();
        e.stopPropagation();
        onInfo();
        return;
      }
      const colorKey = getColorRemoteKey(e);
      if (colorKey && onColorKey) {
        e.preventDefault();
        e.stopPropagation();
        onColorKey(colorKey);
        return;
      }
    }

    if (!handleArrowsAndEnter) return;
    handleDirectionalOrOkRemoteKey(e, {
      allowSpatialOnDesktop,
      onRemoteWakeup,
    });
  };

  window.addEventListener('keydown', handleKeyDown, true);
  return () => {
    window.removeEventListener('keydown', handleKeyDown, true);
  };
}
