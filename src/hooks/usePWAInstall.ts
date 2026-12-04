import { useEffect, useState } from 'react';
import {
  PWA_INSTALLED_STORAGE_KEY,
  isApkAppEnvironment,
  isInstalledAppEnvironment,
  isStandalonePwaDisplay,
} from '@/src/utils/platform';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __burgDeferredPrompt?: BeforeInstallPromptEvent | null;
  }
}

// Capture beforeinstallprompt globally in case it fires before React mounts any button
let cachedDeferredPrompt: BeforeInstallPromptEvent | null =
  typeof window !== 'undefined' ? window.__burgDeferredPrompt ?? null : null;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    cachedDeferredPrompt = e as BeforeInstallPromptEvent;
    window.__burgDeferredPrompt = cachedDeferredPrompt;
    // If browser fired beforeinstallprompt, the app isn't currently installed in this browser profile
    try {
      window.localStorage.removeItem(PWA_INSTALLED_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  });
}

function persistInstalledFlag(installed: boolean) {
  if (typeof window === 'undefined') return;
  try {
    if (installed) {
      window.localStorage.setItem(PWA_INSTALLED_STORAGE_KEY, '1');
    } else {
      window.localStorage.removeItem(PWA_INSTALLED_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () =>
      cachedDeferredPrompt ??
      (typeof window !== 'undefined' ? window.__burgDeferredPrompt ?? null : null)
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => isInstalledAppEnvironment());
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const syncInstalledState = () => {
      const runningInstalled = isInstalledAppEnvironment();
      if (isStandalonePwaDisplay() || isApkAppEnvironment()) {
        persistInstalledFlag(true);
      }
      setIsInstalled(runningInstalled);
    };
    syncInstalledState();

    // Verify with Chrome/Android getInstalledRelatedApps when available so uninstalls in Chrome restore the option
    const navWithRelated = window.navigator as Navigator & {
      getInstalledRelatedApps?: () => Promise<Array<{ platform?: string; url?: string; id?: string }>>;
    };
    if (typeof navWithRelated.getInstalledRelatedApps === 'function') {
      void navWithRelated
        .getInstalledRelatedApps()
        .then((apps) => {
          if (Array.isArray(apps) && apps.length > 0) {
            persistInstalledFlag(true);
            setIsInstalled(true);
          } else if (!isStandalonePwaDisplay() && !isApkAppEnvironment()) {
            persistInstalledFlag(false);
            setIsInstalled(false);
          }
        })
        .catch(() => {
          // Ignore getInstalledRelatedApps errors
        });
    }

    const ua = window.navigator.userAgent || '';
    const isIOSDevice =
      /iphone|ipad|ipod/i.test(ua) ||
      (/macintosh/i.test(ua) &&
        typeof navigator.maxTouchPoints === 'number' &&
        navigator.maxTouchPoints > 1);
    setIsIOS(isIOSDevice);

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      const promptEvent = e as BeforeInstallPromptEvent;
      cachedDeferredPrompt = promptEvent;
      window.__burgDeferredPrompt = promptEvent;
      setDeferredPrompt(promptEvent);
      if (!isStandalonePwaDisplay() && !isApkAppEnvironment()) {
        persistInstalledFlag(false);
        setIsInstalled(false);
      }
    };

    const handleAppInstalled = () => {
      persistInstalledFlag(true);
      setIsInstalled(true);
      cachedDeferredPrompt = null;
      window.__burgDeferredPrompt = null;
      setDeferredPrompt(null);
    };

    const displayModeQueries = [
      '(display-mode: standalone)',
      '(display-mode: fullscreen)',
      '(display-mode: minimal-ui)',
    ].map((q) => window.matchMedia(q));
    for (const mq of displayModeQueries) {
      mq.addEventListener?.('change', syncInstalledState);
    }

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      for (const mq of displayModeQueries) {
        mq.removeEventListener?.('change', syncInstalledState);
      }
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    const targetPrompt =
      deferredPrompt ?? cachedDeferredPrompt ?? window.__burgDeferredPrompt ?? null;
    if (!targetPrompt) return 'unavailable';
    await targetPrompt.prompt();
    const { outcome } = await targetPrompt.userChoice;
    cachedDeferredPrompt = null;
    window.__burgDeferredPrompt = null;
    setDeferredPrompt(null);
    if (outcome === 'accepted') {
      persistInstalledFlag(true);
      setIsInstalled(true);
      return 'accepted';
    }
    return 'dismissed';
  };

  return {
    isInstallable: Boolean(
      deferredPrompt ??
        cachedDeferredPrompt ??
        (typeof window !== 'undefined' ? window.__burgDeferredPrompt : null)
    ),
    isInstalled,
    isIOS,
    install,
  };
}
