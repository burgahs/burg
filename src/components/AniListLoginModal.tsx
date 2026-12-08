import { useEffect, useRef, useState } from 'react';
import { ChevronRight, ExternalLink, Loader2, ShieldCheck, User } from 'lucide-react';
import {
  ANILIST_TOKEN_STORAGE_KEY,
  fetchAniListUserCollection,
  fetchAniListViewerWithToken,
  lookupAniListUserByName,
} from '@/src/services/anilist';
import type { AniListSyncedEntry, AniListViewerAccount } from '@/src/types';
import { resolveApiUrl } from '@/src/utils/apiUrl';

interface AniListLoginModalProps {
  onSuccess: (
    account: AniListViewerAccount,
    syncedIds: number[],
    entries: AniListSyncedEntry[]
  ) => void;
  onSkip: () => void;
}

function extractAniListUsername(rawInput: string): string {
  const trimmed = rawInput.trim();
  const match = trimmed.match(/anilist\.co\/user\/([^/?#]+)/i);
  if (match?.[1]) return match[1].trim();
  return trimmed.replace(/^@+/, '');
}

export function AniListLoginModal({ onSuccess, onSkip }: AniListLoginModalProps) {
  const [username, setUsername] = useState('');
  const [isConnecting, setIsConnecting] = useState(false);
  const [isOpeningOAuth, setIsOpeningOAuth] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [fallbackAuthUrl, setFallbackAuthUrl] = useState<string | null>(null);
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const processedTokenRef = useRef<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(resolveApiUrl('/api/auth/anilist/url'), { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { configured?: boolean; url?: string } | null) => {
        if (data?.url) {
          setAuthUrl(data.url);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onSkip();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onSkip]);

  // Listen for #access_token from /auth/callback via postMessage, BroadcastChannel, or localStorage
  useEffect(() => {
    const verifyAndComplete = async (token: string) => {
      const cleanToken = token.trim();
      if (!cleanToken || processedTokenRef.current === cleanToken) return;
      processedTokenRef.current = cleanToken;
      setIsOpeningOAuth(true);

      try {
        window.localStorage.setItem(ANILIST_TOKEN_STORAGE_KEY, cleanToken);
      } catch {
        // Ignore storage quota errors
      }
      try {
        const { viewer, syncedIds, entries } = await fetchAniListViewerWithToken(cleanToken);
        setIsOpeningOAuth(false);
        setTokenError(null);
        onSuccess(viewer, syncedIds, entries);
      } catch (err) {
        processedTokenRef.current = null;
        try {
          window.localStorage.removeItem(ANILIST_TOKEN_STORAGE_KEY);
        } catch {
          // Ignore storage errors
        }
        setIsOpeningOAuth(false);
        setTokenError(
          (err as Error).message || 'Invalid AniList token. Please connect again.'
        );
      }
    };

    const handlePayload = (
      data: { type?: string; accessToken?: string; error?: string } | undefined
    ) => {
      if (data?.type === 'ANILIST_IMPLICIT_TOKEN' && data.accessToken) {
        void verifyAndComplete(data.accessToken);
      } else if (data?.type === 'ANILIST_AUTH_ERROR') {
        setIsOpeningOAuth(false);
        setTokenError(data.error || 'AniList sign-in was cancelled.');
      }
    };

    const handleMessage = (event: MessageEvent) => {
      const origin = event.origin;
      if (
        origin !== window.location.origin &&
        !origin.endsWith('.vercel.app') &&
        !origin.endsWith('.run.app') &&
        !origin.includes('localhost')
      ) {
        return;
      }
      handlePayload(
        event.data as { type?: string; accessToken?: string; error?: string } | undefined
      );
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== ANILIST_TOKEN_STORAGE_KEY || !event.newValue) return;
      void verifyAndComplete(event.newValue);
    };

    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel('burg_anilist_oauth');
        channel.onmessage = (event) => {
          handlePayload(
            event.data as { type?: string; accessToken?: string; error?: string } | undefined
          );
        };
      }
    } catch {
      channel = null;
    }

    window.addEventListener('message', handleMessage);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('message', handleMessage);
      window.removeEventListener('storage', handleStorage);
      if (channel) {
        try {
          channel.close();
        } catch {
          // Ignore channel close errors
        }
      }
    };
  }, [onSuccess]);

  const handleUsernameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = extractAniListUsername(username);
    if (!cleanName) {
      setTokenError('Please enter your AniList username.');
      return;
    }

    setTokenError(null);
    setFallbackAuthUrl(null);
    setIsConnecting(true);

    try {
      try {
        window.localStorage.removeItem(ANILIST_TOKEN_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
      const { viewer, syncedIds } = await lookupAniListUserByName(cleanName);
      let entries: AniListSyncedEntry[] = [];
      try {
        entries = await fetchAniListUserCollection(undefined, viewer.id);
      } catch {
        // Viewer lookup succeeded even if collection query fails
      }
      const mergedSyncedIds =
        entries.length > 0 ? entries.map((entry) => entry.mediaId) : syncedIds;
      setIsConnecting(false);
      onSuccess(viewer, mergedSyncedIds, entries);
    } catch (err) {
      setIsConnecting(false);
      setTokenError(
        (err as Error).message || 'Could not find that AniList account. Check your username.'
      );
    }
  };

  const handleContinueWithAniListOAuth = () => {
    if (!authUrl) return;
    setTokenError(null);
    setFallbackAuthUrl(null);
    processedTokenRef.current = null;
    setIsOpeningOAuth(true);

    const authWindow = window.open(
      authUrl,
      'anilist_oauth_popup',
      'width=540,height=700'
    );

    if (!authWindow) {
      if (window.self === window.top) {
        window.location.assign(authUrl);
        return;
      }
      setIsOpeningOAuth(false);
      setFallbackAuthUrl(authUrl);
    }
  };

  return (
    <div
      id="alLogin"
      role="dialog"
      aria-modal="true"
      aria-label="Connect with AniList"
      className="fixed inset-0 z-50 bg-[#000000] text-white overflow-y-auto px-4 py-8 [-webkit-overflow-scrolling:touch]"
    >
      <div className="w-full max-w-[430px] mx-auto min-h-full flex flex-col justify-between py-4">
        <div className="space-y-6">
          <div className="w-16 h-16 rounded-2xl bg-[#1a2a3a] border border-[#00b8ff]/30 flex items-center justify-center font-display text-[26px] font-extrabold tracking-tighter">
            <span className="text-white">A</span>
            <span className="text-[#00b8ff] -ml-1">L</span>
          </div>

          <div className="space-y-2.5">
            <h1 className="font-display text-[32px] font-extrabold leading-[1.1] tracking-tight text-white">
              Sign in with AniList
            </h1>
            <p className="text-[15px] text-zinc-400 leading-relaxed">
              Enter your AniList username to sync your anime list, watch progress, and airing
              schedule immediately—no Client ID needed.
            </p>
          </div>

          <form onSubmit={(e) => void handleUsernameSubmit(e)} className="space-y-3">
            <div className="relative">
              <User className="w-4 h-4 text-zinc-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                autoFocus
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="AniList username (or profile URL)"
                aria-label="AniList username"
                className="w-full min-h-[50px] pl-11 pr-4 rounded-2xl bg-[#141519] border border-zinc-700/80 focus:border-[#00b8ff] focus:outline-none text-white placeholder:text-zinc-500 text-base"
              />
            </div>

            <button
              type="submit"
              disabled={isConnecting || isOpeningOAuth}
              className="w-full min-h-[54px] px-5 rounded-full bg-[#f47521] hover:bg-[#ff8638] active:scale-[0.99] text-white font-bold text-base flex items-center justify-center gap-2.5 shadow-lg transition-[background-color,transform] cursor-pointer disabled:opacity-70"
            >
              {isConnecting ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>Syncing AniList...</span>
                </>
              ) : (
                <>
                  <span>Login with AniList</span>
                  <ChevronRight className="w-5 h-5" />
                </>
              )}
            </button>
          </form>

          {authUrl && (
            <div className="space-y-2.5">
              <div className="flex items-center gap-3 text-xs text-zinc-500">
                <span className="h-px flex-1 bg-zinc-800" />
                <span>or</span>
                <span className="h-px flex-1 bg-zinc-800" />
              </div>

              <button
                type="button"
                disabled={isOpeningOAuth || isConnecting}
                onClick={handleContinueWithAniListOAuth}
                className="w-full min-h-[46px] px-5 rounded-full bg-[#1a2a3a] hover:bg-[#22364a] border border-[#00b8ff]/40 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-70"
              >
                {isOpeningOAuth ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Opening anilist.co...</span>
                  </>
                ) : (
                  <>
                    <span>Authorize via anilist.co</span>
                    <ExternalLink className="w-4 h-4 text-[#00b8ff]" />
                  </>
                )}
              </button>
            </div>
          )}

          {fallbackAuthUrl && (
            <a
              href={fallbackAuthUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[48px] px-5 rounded-full bg-[#1a2a3a] hover:bg-[#22364a] border border-[#00b8ff]/40 text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors"
            >
              <span>Open anilist.co Login Page</span>
              <ExternalLink className="w-4 h-4 text-[#00b8ff]" />
            </a>
          )}

          {tokenError && (
            <p className="text-xs text-red-400 font-medium px-1">{tokenError}</p>
          )}

          <div className="rounded-2xl bg-[#121318] border border-zinc-800/80 p-4 flex items-start gap-3 text-xs text-zinc-400 leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-[#00b8ff] shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <p>
                Every user logs in directly with their own AniList account—no Client ID or
                developer setup required, and BURG never stores your password.
              </p>
              <a
                href="https://anilist.co/login"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[#00b8ff] hover:underline font-semibold"
              >
                <span>Need to check your username on anilist.co?</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>
        </div>

        <div className="pt-8 text-center">
          <button
            type="button"
            onClick={onSkip}
            className="min-h-[44px] px-5 inline-flex items-center justify-center gap-1 text-sm font-medium text-zinc-400 hover:text-white transition-colors cursor-pointer"
          >
            <span>Skip for now — Browse without login</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
