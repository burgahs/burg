import React, { useCallback, useEffect, useState } from 'react';
import {
  Bookmark,
  Database,
  Download,
  Loader2,
  RefreshCw,
  Share,
  WifiOff,
  X,
} from 'lucide-react';
import { usePWAInstall } from '@/src/hooks/usePWAInstall';
import { resolveApiUrl } from '@/src/utils/apiUrl';
import { isWebBrowserEnvironment } from '@/src/utils/platform';

interface PWAInstallButtonProps {
  variant?: 'banner' | 'compact';
  onFeedback?: (msg: string) => void;
  className?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'banner',
  onFeedback,
  className = '',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  if (isInstalled || !isWebBrowserEnvironment()) {
    return null;
  }

  const handleClick = async () => {
    if (isIOS && !isInstallable) {
      setShowGuideModal(true);
      return;
    }

    if (isInstallable) {
      try {
        const outcome = await install();
        if (outcome === 'accepted') {
          onFeedback?.('Installing BURG App...');
          return;
        }
        if (outcome === 'dismissed') {
          return;
        }
      } catch {
        // Fall through to browser instruction guide
      }
    }

    onFeedback?.('Open your browser menu and tap Add to Home Screen');
    setShowGuideModal(true);
  };

  return (
    <>
      {variant === 'compact' ? (
        <button
          id="installBtnHome"
          type="button"
          onClick={() => void handleClick()}
          aria-label="Install BURG App"
          className={`min-h-[34px] px-3 rounded-[10px] bg-[#f47521] hover:bg-[#ff8638] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-white ${className}`}
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>Install BURG App</span>
        </button>
      ) : (
        <button
          id="installBtn"
          type="button"
          onClick={() => void handleClick()}
          className={`w-full rounded-[10px] bg-[#f47521] hover:bg-[#ff8638] active:scale-[0.99] text-white px-5 py-3 flex items-center justify-center gap-2.5 text-sm font-bold shadow-lg transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-white ${className}`}
        >
          <Download className="w-4 h-4 shrink-0" />
          <span>Install BURG App</span>
        </button>
      )}

      {showGuideModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Install BURG App"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowGuideModal(false);
          }}
          className="fixed inset-0 z-[120] bg-black/75 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-sm rounded-2xl bg-[#141519] border border-zinc-800 p-5 text-white shadow-2xl space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-white">
                {isIOS ? 'Install BURG on iPhone / iPad' : 'Install BURG App'}
              </h3>
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                aria-label="Close"
                className="w-8 h-8 rounded-full bg-zinc-900 hover:bg-zinc-800 flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
                1. Tap the{' '}
                <span className="inline-flex items-center gap-1 font-semibold text-white">
                  <Share className="w-3.5 h-3.5 text-[#f47521]" /> Share
                </span>{' '}
                button in Safari toolbar.
                <br />
                2. Scroll down and tap <strong className="text-white">Add to Home Screen</strong>.
              </p>
            ) : (
              <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
                Open your browser menu (<strong className="text-white">⋮</strong>) and tap{' '}
                <strong className="text-white">Add to Home Screen</strong> or{' '}
                <strong className="text-white">Install App</strong>.
              </p>
            )}

            <button
              type="button"
              onClick={() => setShowGuideModal(false)}
              className="w-full py-2.5 rounded-xl bg-[#f47521] hover:bg-[#ff8638] text-white text-xs sm:text-sm font-bold cursor-pointer transition-colors"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}

interface OfflineIndicatorProps {
  onOpenLibrary?: () => void;
  onOpenBackup?: () => void;
}

export const OfflineIndicator: React.FC<OfflineIndicatorProps> = ({
  onOpenLibrary,
  onOpenBackup,
}) => {
  const navigatorOnline = useOnlineStatus();
  const [verifiedOnline, setVerifiedOnline] = useState(navigatorOnline);
  const [dismissedToBar, setDismissedToBar] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [retryFeedback, setRetryFeedback] = useState<string | null>(null);

  useEffect(() => {
    setVerifiedOnline(navigatorOnline);
    if (navigatorOnline) {
      setDismissedToBar(false);
      setRetryFeedback(null);
    }
  }, [navigatorOnline]);

  const handleRetryConnection = useCallback(async () => {
    setIsRetrying(true);
    setRetryFeedback(null);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await new Promise((r) => window.setTimeout(r, 350));
      setIsRetrying(false);
      setRetryFeedback('Still no internet connection. Enable Wi-Fi or mobile data and try again.');
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch(resolveApiUrl(`/api/health?t=${Date.now()}`), {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (res.ok) {
        setVerifiedOnline(true);
        setDismissedToBar(false);
        return;
      }
    } catch {
      // Fallback connectivity test failed
    } finally {
      window.clearTimeout(timer);
      setIsRetrying(false);
    }

    if (typeof navigator !== 'undefined' && navigator.onLine) {
      setVerifiedOnline(true);
      setDismissedToBar(false);
      return;
    }

    setRetryFeedback('Still offline — check your Wi-Fi or mobile data connection.');
  }, []);

  if (verifiedOnline) return null;

  if (dismissedToBar) {
    return (
      <div className="fixed bottom-20 md:bottom-4 left-4 right-4 sm:right-auto z-50 flex items-center justify-between gap-3 rounded-2xl bg-[#111218] border border-[#f47521]/45 px-3.5 py-2 text-xs font-semibold text-white shadow-2xl">
        <span className="inline-flex items-center gap-2 min-w-0">
          <WifiOff className="w-4 h-4 text-[#f47521] shrink-0" />
          <span className="truncate">No Internet — Viewing Saved App Data</span>
        </span>
        <button
          type="button"
          onClick={() => {
            setDismissedToBar(false);
            void handleRetryConnection();
          }}
          className="px-2.5 py-1 rounded-lg bg-[#f47521] text-black text-[11px] font-bold shrink-0 cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="No Internet Connection"
      className="fixed inset-0 z-[90] bg-[#09090b]/98 flex items-center justify-center p-4"
    >
      <div className="relative w-full max-w-md rounded-3xl bg-[#111218] border border-white/[0.1] p-6 sm:p-7 text-center shadow-2xl overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-64 h-48 rounded-full blur-3xl opacity-25"
          style={{ backgroundColor: 'var(--burg-accent, #f47521)' }}
        />

        <div className="relative space-y-4">
          <div className="flex items-center justify-center gap-2">
            <span className="font-display text-xl font-extrabold tracking-tight text-[#f47521]">
              BURG<span className="text-white">.</span>
            </span>
          </div>

          <div
            className="w-16 h-16 rounded-2xl mx-auto flex items-center justify-center border"
            style={{
              backgroundColor: 'rgba(var(--burg-accent-rgb, 244, 117, 33), 0.14)',
              borderColor: 'rgba(var(--burg-accent-rgb, 244, 117, 33), 0.38)',
              color: 'var(--burg-accent, #f47521)',
            }}
          >
            <WifiOff className="w-8 h-8" />
          </div>

          <div className="space-y-1.5">
            <h2 className="font-display text-xl sm:text-2xl font-extrabold text-white tracking-tight">
              No Internet Connection
            </h2>
            <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
              BURG couldn&apos;t connect right now. Check your Wi-Fi or mobile data connection to stream anime and sync live episodes.
            </p>
          </div>

          {retryFeedback && (
            <p className="rounded-xl bg-[#0b0c10] border border-white/[0.08] px-3 py-2 text-xs font-medium text-zinc-300">
              {retryFeedback}
            </p>
          )}

          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              disabled={isRetrying}
              onClick={() => void handleRetryConnection()}
              className="app-press w-full min-h-[46px] rounded-xl font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer transition-opacity disabled:opacity-70"
              style={{
                backgroundColor: 'var(--burg-accent, #f47521)',
                color: 'var(--burg-accent-fg, #000000)',
              }}
            >
              {isRetrying ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <RefreshCw className="w-4 h-4" />
              )}
              <span>{isRetrying ? 'Checking Connection...' : 'Try Again'}</span>
            </button>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {onOpenLibrary && (
                <button
                  type="button"
                  onClick={() => {
                    setDismissedToBar(true);
                    onOpenLibrary();
                  }}
                  className="app-press min-h-[42px] px-3 rounded-xl bg-[#181922] hover:bg-[#20222d] border border-white/[0.08] text-xs font-semibold text-zinc-200 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Bookmark className="w-3.5 h-3.5 text-[#f47521]" />
                  <span>Watchlist &amp; Stats</span>
                </button>
              )}

              {onOpenBackup && (
                <button
                  type="button"
                  onClick={() => {
                    setDismissedToBar(true);
                    onOpenBackup();
                  }}
                  className="app-press min-h-[42px] px-3 rounded-xl bg-[#181922] hover:bg-[#20222d] border border-white/[0.08] text-xs font-semibold text-zinc-200 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Database className="w-3.5 h-3.5 text-[#f47521]" />
                  <span>Backup &amp; Restore</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setDismissedToBar(true)}
              className="w-full min-h-[38px] text-xs font-semibold text-zinc-400 hover:text-white cursor-pointer transition-colors"
            >
              Continue with Cached Data
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
