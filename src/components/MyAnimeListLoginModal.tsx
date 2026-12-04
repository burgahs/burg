import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  Loader2,
  ShieldCheck,
  User,
} from 'lucide-react';
import {
  MAL_SESSION_STORAGE_KEY,
  fetchMalAuthStatus,
  fetchMalAuthUrl,
  fetchMalSessionAndList,
  loginMalWithUsername,
  type MalAuthUrlResponse,
} from '@/src/services/mal';
import type { MalSyncedEntry, MalViewerAccount } from '@/src/types';

interface MyAnimeListLoginModalProps {
  onSuccess: (viewer: MalViewerAccount, entries: MalSyncedEntry[]) => void;
  onSkip: () => void;
}

export function MyAnimeListLoginModal({ onSuccess, onSkip }: MyAnimeListLoginModalProps) {
  const [username, setUsername] = useState('');
  const [isConnecting, setIsConnecting] = useState(false);
  const [isOpeningOAuth, setIsOpeningOAuth] = useState(false);
  const [isLoadingAuthUrl, setIsLoadingAuthUrl] = useState(false);
  const [authInfo, setAuthInfo] = useState<MalAuthUrlResponse | null>(null);
  const [oauthNeedsConfig, setOauthNeedsConfig] = useState(false);
  const [fallbackAuthUrl, setFallbackAuthUrl] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [copiedRedirect, setCopiedRedirect] = useState(false);

  const pollIntervalRef = useRef<number | null>(null);
  const popupWatchTimerRef = useRef<number | null>(null);
  const processedSessionRef = useRef<string | null>(null);
  const activeOAuthStateRef = useRef<string | null>(null);

  const stopOAuthWatchers = () => {
    if (pollIntervalRef.current) {
      window.clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }
    if (popupWatchTimerRef.current) {
      window.clearInterval(popupWatchTimerRef.current);
      popupWatchTimerRef.current = null;
    }
  };

  const loadFreshAuthUrl = (signal?: AbortSignal) => {
    setIsLoadingAuthUrl(true);
    fetchMalAuthUrl(signal)
      .then((info) => {
        if (!signal?.aborted) {
          setAuthInfo(info);
          setIsLoadingAuthUrl(false);
        }
      })
      .catch(() => {
        if (!signal?.aborted) {
          setIsLoadingAuthUrl(false);
        }
      });
  };

  useEffect(() => {
    const controller = new AbortController();
    loadFreshAuthUrl(controller.signal);

    const finalizeOAuthSession = async (sessionToken: string) => {
      if (!sessionToken || processedSessionRef.current === sessionToken) return;
      processedSessionRef.current = sessionToken;
      activeOAuthStateRef.current = null;
      stopOAuthWatchers();

      setIsOpeningOAuth(false);
      setIsConnecting(true);
      setAuthError(null);
      setFallbackAuthUrl(null);
      try {
        window.localStorage.setItem(MAL_SESSION_STORAGE_KEY, sessionToken);
      } catch {
        // Ignore storage errors
      }
      try {
        const { viewer, entries } = await fetchMalSessionAndList(sessionToken);
        onSuccess(
          { ...viewer, sessionToken: viewer.sessionToken || sessionToken },
          entries
        );
      } catch (err) {
        processedSessionRef.current = null;
        setAuthError(
          (err as Error).message || 'Unable to load MyAnimeList profile after login.'
        );
        setIsConnecting(false);
      }
    };

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel('burg_mal_oauth');
      channel.onmessage = (event) => {
        const data = event.data as {
          type?: string;
          sessionToken?: string;
          error?: string;
        } | null;
        if (data?.type === 'MAL_AUTH_SUCCESS' && data.sessionToken) {
          void finalizeOAuthSession(data.sessionToken);
        } else if (data?.type === 'MAL_AUTH_ERROR' && data.error) {
          stopOAuthWatchers();
          setIsOpeningOAuth(false);
          setAuthError(data.error);
        }
      };
    }

    const onWindowMessage = (event: MessageEvent) => {
      const data = event.data as {
        type?: string;
        sessionToken?: string;
        error?: string;
      } | null;
      if (data?.type === 'MAL_AUTH_SUCCESS' && data.sessionToken) {
        void finalizeOAuthSession(data.sessionToken);
      } else if (data?.type === 'MAL_AUTH_ERROR' && data.error) {
        stopOAuthWatchers();
        setIsOpeningOAuth(false);
        setAuthError(data.error);
      }
    };

    const onStorageEvent = (event: StorageEvent) => {
      if (event.key === MAL_SESSION_STORAGE_KEY && event.newValue) {
        void finalizeOAuthSession(event.newValue);
      }
    };

    window.addEventListener('message', onWindowMessage);
    window.addEventListener('storage', onStorageEvent);

    return () => {
      controller.abort();
      stopOAuthWatchers();
      channel?.close();
      window.removeEventListener('message', onWindowMessage);
      window.removeEventListener('storage', onStorageEvent);
    };
  }, [onSuccess]);

  const startPollingOAuthState = (state: string) => {
    activeOAuthStateRef.current = state;
    if (pollIntervalRef.current) {
      window.clearInterval(pollIntervalRef.current);
    }

    const pollOnce = async () => {
      if (activeOAuthStateRef.current !== state || processedSessionRef.current) {
        stopOAuthWatchers();
        return;
      }
      try {
        const statusRes = await fetchMalAuthStatus(state);
        if (activeOAuthStateRef.current !== state || processedSessionRef.current) return;

        if (statusRes.status === 'success' && statusRes.sessionToken) {
          const token = statusRes.sessionToken;
          processedSessionRef.current = token;
          activeOAuthStateRef.current = null;
          stopOAuthWatchers();
          setIsOpeningOAuth(false);
          setIsConnecting(true);
          setAuthError(null);
          try {
            window.localStorage.setItem(MAL_SESSION_STORAGE_KEY, token);
          } catch {
            // Ignore storage errors
          }
          try {
            const { viewer, entries } = await fetchMalSessionAndList(token);
            onSuccess({ ...viewer, sessionToken: viewer.sessionToken || token }, entries);
          } catch (err) {
            processedSessionRef.current = null;
            setAuthError(
              (err as Error).message || 'Unable to load MyAnimeList profile after login.'
            );
            setIsConnecting(false);
          }
        } else if (statusRes.status === 'error') {
          activeOAuthStateRef.current = null;
          stopOAuthWatchers();
          setIsOpeningOAuth(false);
          setAuthError(statusRes.error || 'MyAnimeList login was cancelled or denied.');
        } else if (statusRes.status === 'expired') {
          activeOAuthStateRef.current = null;
          stopOAuthWatchers();
          setIsOpeningOAuth(false);
        }
      } catch {
        // Ignore transient network poll errors
      }
    };

    pollIntervalRef.current = window.setInterval(() => {
      void pollOnce();
    }, 1500);
  };

  const handleUsernameSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = username.trim();
    if (!cleaned) {
      setAuthError('Please enter your MyAnimeList username or profile link.');
      return;
    }

    setIsConnecting(true);
    setAuthError(null);
    setOauthNeedsConfig(false);

    try {
      const { viewer, entries } = await loginMalWithUsername(cleaned);
      if (viewer.sessionToken) {
        try {
          window.localStorage.setItem(MAL_SESSION_STORAGE_KEY, viewer.sessionToken);
        } catch {
          // Ignore storage errors
        }
      }
      onSuccess(viewer, entries);
    } catch (err) {
      setAuthError(
        (err as Error).message || 'Could not find that MyAnimeList user. Check spelling and try again.'
      );
      setIsConnecting(false);
    }
  };

  const handleAuthorizeOAuth = () => {
    setAuthError(null);
    setFallbackAuthUrl(null);

    if (!authInfo?.configured || !authInfo.url) {
      setOauthNeedsConfig(true);
      return;
    }

    setOauthNeedsConfig(false);
    setIsOpeningOAuth(true);

    const launchUrl = authInfo.url;
    const launchedState = authInfo.state || '';
    const windowFeatures = window.innerWidth >= 768 ? 'width=540,height=720' : undefined;
    const authWindow = window.open(launchUrl, 'mal_oauth_popup', windowFeatures);

    if (launchedState) {
      startPollingOAuthState(launchedState);
    }

    loadFreshAuthUrl();

    if (!authWindow) {
      if (window.self === window.top) {
        window.location.assign(launchUrl);
        return;
      }
      setIsOpeningOAuth(false);
      setFallbackAuthUrl(launchUrl);
      return;
    }

    if (popupWatchTimerRef.current) {
      window.clearInterval(popupWatchTimerRef.current);
    }
    popupWatchTimerRef.current = window.setInterval(() => {
      try {
        if (authWindow.closed) {
          if (popupWatchTimerRef.current) {
            window.clearInterval(popupWatchTimerRef.current);
            popupWatchTimerRef.current = null;
          }
          window.setTimeout(() => {
            if (!processedSessionRef.current && activeOAuthStateRef.current === launchedState) {
              activeOAuthStateRef.current = null;
              stopOAuthWatchers();
              setIsOpeningOAuth(false);
            }
          }, 2500);
        }
      } catch {
        // Cross-origin popup close checks may fail while navigating
      }
    }, 600);
  };

  const resolvedRedirectUri =
    authInfo?.redirectUri || `${window.location.origin}/auth/mal/callback`;

  const handleCopyRedirect = async () => {
    try {
      await navigator.clipboard.writeText(resolvedRedirectUri);
      setCopiedRedirect(true);
      window.setTimeout(() => setCopiedRedirect(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div
      id="malLogin"
      role="dialog"
      aria-modal="true"
      aria-label="Sign in with MyAnimeList"
      className="fixed inset-0 z-50 bg-[#000000] text-white overflow-y-auto px-4 py-8 [-webkit-overflow-scrolling:touch]"
    >
      <div className="w-full max-w-[440px] mx-auto min-h-full flex flex-col justify-between py-4">
        <div className="space-y-5">
          <div className="w-16 h-16 rounded-2xl bg-[#162749] border border-[#2e51a2]/60 flex items-center justify-center font-display text-[22px] font-extrabold tracking-tight text-white">
            MAL
          </div>

          <div className="space-y-2">
            <h1 className="font-display text-[30px] font-extrabold leading-[1.1] tracking-tight text-white">
              Sign in with MyAnimeList
            </h1>
            <p className="text-[14px] sm:text-[15px] text-zinc-400 leading-relaxed">
              {authInfo?.configured
                ? 'Authorize directly via myanimelist.net for two-way episode sync, or enter any MAL username to load your Watching and Completed lists.'
                : 'Enter your MyAnimeList username to instantly load your Watching, Completed, and Plan to Watch lists — just like AniList login.'}
            </p>
          </div>

          {authInfo?.configured && (
            <button
              type="button"
              disabled={isConnecting || isOpeningOAuth || isLoadingAuthUrl}
              onClick={handleAuthorizeOAuth}
              className="w-full min-h-[54px] px-5 rounded-full bg-[#2e51a2] hover:bg-[#3a63c4] active:scale-[0.98] text-white font-bold text-base flex items-center justify-center gap-2.5 shadow-lg transition-all cursor-pointer disabled:opacity-70"
            >
              {isOpeningOAuth ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin text-white" />
                  <span>Waiting for myanimelist.net...</span>
                </>
              ) : (
                <>
                  <span>Authorize via myanimelist.net</span>
                  <ExternalLink className="w-4 h-4 text-blue-200" />
                </>
              )}
            </button>
          )}

          {authInfo?.configured && (
            <div className="flex items-center gap-3 py-0.5">
              <div className="h-px flex-1 bg-zinc-800" />
              <span className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">
                or quick username sync
              </span>
              <div className="h-px flex-1 bg-zinc-800" />
            </div>
          )}

          {/* Primary Instant Username Login Form (mirrors AniList Login UX) */}
          <form onSubmit={(e) => void handleUsernameSubmit(e)} className="space-y-3">
            <div>
              <label htmlFor="mal-username-input" className="sr-only">
                MyAnimeList username or profile link
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-zinc-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="mal-username-input"
                  type="text"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="MyAnimeList username (e.g. Xinil)"
                  className="w-full min-h-[50px] pl-11 pr-4 rounded-2xl bg-[#141519] border border-zinc-700/80 focus:border-[#5b8cff] focus:outline-none text-white placeholder:text-zinc-500 text-base"
                />
              </div>
              <p className="text-[11px] text-zinc-500 mt-1.5 px-1">
                Accepts username or{' '}
                <code className="text-zinc-300">myanimelist.net/profile/...</code> URL
              </p>
            </div>

            <button
              type="submit"
              disabled={isConnecting || isOpeningOAuth}
              className={`w-full min-h-[50px] px-5 rounded-full font-bold text-sm sm:text-base flex items-center justify-center gap-2.5 transition-all cursor-pointer active:scale-[0.98] disabled:opacity-70 ${
                authInfo?.configured
                  ? 'bg-[#121318] hover:bg-[#1a1c24] border border-zinc-700/80 text-white'
                  : 'bg-[#2e51a2] hover:bg-[#3a63c4] text-white shadow-lg'
              }`}
            >
              {isConnecting ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>Loading MyAnimeList Library...</span>
                </>
              ) : (
                <span>Login with Username</span>
              )}
            </button>
          </form>

          {authError && (
            <div className="rounded-xl bg-rose-950/40 border border-rose-500/40 p-3 text-xs text-rose-200 leading-relaxed">
              <p className="font-semibold">{authError}</p>
            </div>
          )}

          {!authInfo?.configured && (
            <>
              <div className="flex items-center gap-3 py-0.5">
                <div className="h-px flex-1 bg-zinc-800" />
                <span className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">
                  or
                </span>
                <div className="h-px flex-1 bg-zinc-800" />
              </div>

              <button
                type="button"
                disabled={isConnecting || isOpeningOAuth || isLoadingAuthUrl}
                onClick={handleAuthorizeOAuth}
                className="w-full min-h-[46px] px-5 rounded-full bg-[#121318] hover:bg-[#1a1c24] border border-zinc-700/80 text-zinc-200 font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-70"
              >
                {isOpeningOAuth ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-[#5b8cff]" />
                    <span>Waiting for myanimelist.net...</span>
                  </>
                ) : (
                  <>
                    <span>Authorize via myanimelist.net</span>
                    <ExternalLink className="w-4 h-4 text-[#5b8cff]" />
                  </>
                )}
              </button>
            </>
          )}

          {fallbackAuthUrl && (
            <a
              href={fallbackAuthUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[44px] px-4 rounded-xl bg-[#162749] hover:bg-[#1e3562] border border-[#2e51a2]/60 text-white font-semibold text-xs flex items-center justify-center gap-2 transition-colors"
            >
              <span>Open myanimelist.net Login Window</span>
              <ExternalLink className="w-3.5 h-3.5 text-blue-300" />
            </a>
          )}

          {oauthNeedsConfig && (
            <div className="rounded-2xl bg-[#121622] border border-[#2e51a2]/60 p-4 space-y-2.5 text-xs text-zinc-300 leading-relaxed">
              <p className="font-bold text-white">Optional Official MAL OAuth Setup</p>
              <p className="text-zinc-400">
                Username login above works immediately without any OAuth setup. To enable{' '}
                <span className="text-zinc-200">myanimelist.net</span> private-list write-back too,
                set <code className="text-zinc-200">MAL_CLIENT_ID</code> using this callback URL:
              </p>
              <div className="flex items-center gap-2 bg-[#0b0d14] border border-zinc-800 rounded-xl px-2.5 py-2">
                <code className="text-[11px] text-blue-300 break-all flex-1">
                  {resolvedRedirectUri}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyRedirect()}
                  aria-label="Copy callback URL"
                  className="min-h-[30px] px-2.5 rounded-lg bg-[#162749] hover:bg-[#1e3562] text-white text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  {copiedRedirect ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-400" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          <div className="rounded-2xl bg-[#121318] border border-zinc-800/80 p-4 flex items-start gap-3 text-xs text-zinc-400 leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-[#5b8cff] shrink-0 mt-0.5" />
            <p>
              Username sign-in syncs your public MyAnimeList library &amp; episode progress
              instantly into Continue Watching. Use{' '}
              <span className="text-zinc-200 font-semibold">Authorize via myanimelist.net</span> if
              you also want private list write-back.
            </p>
          </div>
        </div>

        <div className="pt-8 text-center">
          <button
            type="button"
            onClick={onSkip}
            className="min-h-[44px] px-5 inline-flex items-center justify-center gap-1 text-sm font-medium text-zinc-400 hover:text-white transition-colors cursor-pointer"
          >
            <span>Cancel — Back to BURG</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
