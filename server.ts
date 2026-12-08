import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import { buildUniversalApk } from './src/server/apkBuilder.ts';
import {
  classifyGeminiError,
  runMoodSearchWithGemini,
  runSpoilerFreeEpisodeChat,
} from './src/server/gemini.ts';
import {
  fetchMetadataBackedRecap,
  type RecapSourceChoice,
} from './src/server/recap.ts';
import {
  decompressSubtitleBufferIfNeeded,
  openSubtitlesClient,
} from './src/server/opensubtitles.ts';
import {
  checkExternalHiAnimeAudioAvailability,
  resolveExternalHiAnimeStream,
} from './src/server/hianime.ts';
import {
  checkAnimeEmbedAudioAvailability,
  resolveAnimeEmbedStream,
} from './src/server/animeembed.ts';
import {
  checkAniembedSeAudioAvailability,
  resolveAniembedSeStream,
} from './src/server/aniembedse.ts';
import {
  checkAniPmAudioAvailability,
  resolveAniPmStream,
} from './src/server/anipm.ts';
import {
  dispatchDueBackgroundPushes,
  getActivePushSubscriberCount,
  getVapidKeyState,
  removePushSubscriber,
  sendWebPushNotification,
  upsertPushSubscriber,
  validatePushEndpointUrl,
  validatePushSubscriptionInput,
  type PushAiringScheduleEntry,
} from './src/server/webPush.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const RAW_ENV_ANILIST_ID = (
  process.env.ANILIST_CLIENT_ID ||
  process.env.VITE_ANILIST_CLIENT_ID ||
  ''
).trim();
const ANILIST_CLIENT_ID =
  RAW_ENV_ANILIST_ID && RAW_ENV_ANILIST_ID !== 'MY_ANILIST_CLIENT_ID'
    ? RAW_ENV_ANILIST_ID
    : '57191';
const ANILIST_AUTH_URL = 'https://anilist.co/api/v2/oauth/authorize';
const ANILIST_GRAPHQL_URL = 'https://graphql.anilist.co';

const MAL_AUTH_URL = 'https://myanimelist.net/v1/oauth2/authorize';
const MAL_TOKEN_URL = 'https://myanimelist.net/v1/oauth2/token';
const MAL_API_BASE = 'https://api.myanimelist.net/v2';
const MAL_TOKEN_SIGNING_KEY =
  (process.env.SESSION_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');

function getMalClientConfig() {
  const rawId = (process.env.MAL_CLIENT_ID || process.env.VITE_MAL_CLIENT_ID || '').trim();
  const clientId = rawId && rawId !== 'MY_MAL_CLIENT_ID' ? rawId : '';
  const rawSecret = (process.env.MAL_CLIENT_SECRET || '').trim();
  const clientSecret = rawSecret && rawSecret !== 'MY_MAL_CLIENT_SECRET' ? rawSecret : '';
  return { clientId, clientSecret };
}

function getAppBaseUrl(req: Request): string {
  const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
    .split(',')[0]
    .trim();
  const hostHeader = String(req.headers['x-forwarded-host'] || req.get('host') || '')
    .split(',')[0]
    .trim();
  if (hostHeader && !/^localhost(?::|$)|^127\.0\.0\.1(?::|$)/i.test(hostHeader)) {
    const scheme = /(?:burg-two|burgani)\.vercel\.app$/i.test(hostHeader) || /\.vercel\.app$/i.test(hostHeader)
      ? 'https'
      : rawProto || 'https';
    return `${scheme}://${hostHeader}`;
  }
  const envBase = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (envBase) {
    return /^http:\/\/(?!localhost\b|127\.0\.0\.1\b)/i.test(envBase)
      ? envBase.replace(/^http:\/\//i, 'https://')
      : envBase;
  }
  const vercelProd = (process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  if (vercelProd) {
    return `https://${vercelProd}`;
  }
  return hostHeader ? `${rawProto}://${hostHeader}` : `http://localhost:${PORT}`;
}

export interface MalViewerProfile {
  id: number;
  name: string;
  picture?: string | null;
  animeCount: number;
  episodesWatched: number;
  meanScore: number;
  authMode?: 'oauth' | 'public';
}

interface MalSession {
  mode: 'oauth' | 'public';
  accessToken?: string;
  refreshToken?: string;
  expiresAt: number;
  viewer: MalViewerProfile;
  cachedItems?: unknown[];
  cachedAt?: number;
}

const malPkceStore = new Map<
  string,
  { codeVerifier: string; redirectUri: string; createdAt: number }
>();
const malAuthAttemptStore = new Map<
  string,
  {
    status: 'pending' | 'success' | 'error';
    sessionToken?: string;
    viewer?: MalViewerProfile;
    error?: string;
    createdAt: number;
  }
>();
const malSessionStore = new Map<string, MalSession>();

export interface AniListViewerSession {
  accessToken: string;
  viewer: {
    id: number;
    name: string;
    avatar?: string | null;
    animeCount: number;
    episodesWatched: number;
    meanScore: number;
  };
  syncedIds: number[];
}

const sessionStore = new Map<string, AniListViewerSession>();

function parseCookies(cookieHeader?: string): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) result[key] = decodeURIComponent(val);
  }
  return result;
}

function getSessionFromRequest(req: Request): { sessionId: string; session: AniListViewerSession } | null {
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    const found = sessionStore.get(token);
    if (found) return { sessionId: token, session: found };
  }
  const cookies = parseCookies(req.headers.cookie);
  const sid = cookies['burg_anilist_sid'];
  if (sid) {
    const found = sessionStore.get(sid);
    if (found) return { sessionId: sid, session: found };
  }
  return null;
}

function isTrustedPostOrigin(req: Request): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const expectedHosts = new Set<string>();
    const fwdHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase();
    const host = String(req.get('host') || '').split(',')[0].trim().toLowerCase();
    if (fwdHost) expectedHosts.add(fwdHost);
    if (host) expectedHosts.add(host);
    const appEnv = (process.env.APP_URL || '').trim();
    if (appEnv) {
      expectedHosts.add(new URL(appEnv).host.toLowerCase());
    }
    return expectedHosts.has(originHost);
  } catch {
    return false;
  }
}

function createSignedPublicMalToken(username: string): string {
  const payload = Buffer.from(username, 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', MAL_TOKEN_SIGNING_KEY)
    .update(payload)
    .digest('base64url');
  return `malpub:${payload}.${sig}`;
}

function parsePublicMalSessionToken(token?: string | null): string | null {
  if (!token || !token.startsWith('malpub:')) return null;
  const body = token.slice('malpub:'.length);
  const dotIdx = body.indexOf('.');
  if (dotIdx <= 0) return null;
  const payload = body.slice(0, dotIdx);
  const sig = body.slice(dotIdx + 1);
  if (!payload || !sig) return null;
  try {
    const expectedSig = crypto
      .createHmac('sha256', MAL_TOKEN_SIGNING_KEY)
      .update(payload)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    const decoded = Buffer.from(payload, 'base64url').toString('utf8').trim();
    return /^[a-zA-Z0-9_-]{2,32}$/.test(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

function getMalSessionFromRequest(req: Request): { sessionId: string; session: MalSession } | null {
  const auth = req.headers.authorization;
  const bearerToken = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies['burg_mal_sid'] || '';
  const candidateToken = bearerToken || cookieToken;
  if (!candidateToken) return null;

  const found = malSessionStore.get(candidateToken);
  if (found) return { sessionId: candidateToken, session: found };

  const publicUsername = parsePublicMalSessionToken(candidateToken);
  if (publicUsername) {
    const hydrated: MalSession = {
      mode: 'public',
      expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
      viewer: {
        id: 0,
        name: publicUsername,
        picture: null,
        animeCount: 0,
        episodesWatched: 0,
        meanScore: 0,
        authMode: 'public',
      },
    };
    malSessionStore.set(candidateToken, hydrated);
    return { sessionId: candidateToken, session: hydrated };
  }
  return null;
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function mapRawMalViewer(raw: {
  id?: number;
  name?: string;
  picture?: string | null;
  anime_statistics?: {
    num_items?: number;
    num_episodes?: number;
    mean_score?: number;
  };
}): MalViewerProfile {
  return {
    id: Number(raw.id) || 0,
    name: String(raw.name || 'MAL User'),
    picture: raw.picture || null,
    animeCount: Number(raw.anime_statistics?.num_items) || 0,
    episodesWatched: Number(raw.anime_statistics?.num_episodes) || 0,
    meanScore: Number(raw.anime_statistics?.mean_score) || 0,
    authMode: 'oauth',
  };
}

let cachedAppPromise: Promise<express.Express> | null = null;

export async function createApp(): Promise<express.Express> {
  if (cachedAppPromise) {
    return cachedAppPromise;
  }
  cachedAppPromise = buildExpressApp();
  return cachedAppPromise;
}

async function buildExpressApp(): Promise<express.Express> {
  const app = express();
  app.disable('x-powered-by');
  app.use((req: Request, res: Response, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer-when-downgrade');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');

    const reqPath = req.path || req.originalUrl || '';
    const isApiOrStreamRoute = /^\/(?:api|stream|watch|episodes|map|captcha)(?:\/|$)/.test(
      reqPath
    );
    if (isApiOrStreamRoute) {
      const originHeader = String(req.headers.origin || '').trim();
      const isCredentialedAuthRoute = /^\/api\/(?:auth\/mal|mal\/login|sync\/mal|sync\/anilist)/.test(
        reqPath
      );

      if (isCredentialedAuthRoute && originHeader) {
        let trustedOrigin = false;
        try {
          const parsedOrigin = new URL(originHeader);
          const oHost = parsedOrigin.hostname.toLowerCase();
          const currentHost = String(req.headers['x-forwarded-host'] || req.get('host') || '')
            .split(':')[0]
            .toLowerCase();
          if (
            oHost === currentHost ||
            oHost === 'localhost' ||
            oHost === '127.0.0.1' ||
            oHost.endsWith('.vercel.app') ||
            oHost.endsWith('.run.app') ||
            parsedOrigin.protocol === 'capacitor:' ||
            parsedOrigin.protocol === 'ionic:' ||
            parsedOrigin.protocol === 'app:'
          ) {
            trustedOrigin = true;
          }
        } catch {
          trustedOrigin = false;
        }
        if (trustedOrigin) {
          res.setHeader('Access-Control-Allow-Origin', originHeader);
          res.setHeader('Access-Control-Allow-Credentials', 'true');
          res.setHeader('Vary', 'Origin');
        }
      } else {
        res.setHeader('Access-Control-Allow-Origin', '*');
      }

      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, Range, Accept, Origin, X-Requested-With'
      );
      res.setHeader(
        'Access-Control-Expose-Headers',
        'Content-Length, Content-Range, Accept-Ranges, Content-Type'
      );

      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }

    next();
  });
  app.use(express.json({ limit: '512kb' }));

  const createRateLimiter = (maxRequests: number, windowMs: number) => {
    const buckets = new Map<string, { count: number; resetAt: number }>();
    return (req: Request, res: Response, next: () => void) => {
      const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
      const ip = fwd || req.ip || 'unknown';
      const now = Date.now();
      const existing = buckets.get(ip);
      if (!existing || existing.resetAt <= now) {
        if (buckets.size > 4000) buckets.clear();
        buckets.set(ip, { count: 1, resetAt: now + windowMs });
        next();
        return;
      }
      existing.count += 1;
      if (existing.count > maxRequests) {
        res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
        return;
      }
      next();
    };
  };

  app.use('/api/mal/login', createRateLimiter(20, 60_000));
  app.use('/api/download/apk', createRateLimiter(15, 60_000));
  app.use('/api/app-update', createRateLimiter(30, 60_000));
  app.use('/api/push/subscribe', createRateLimiter(40, 60_000));
  app.use('/api/push/test', createRateLimiter(15, 60_000));
  app.use('/api/hls-proxy', createRateLimiter(2400, 60_000));
  app.use('/api/media-proxy', createRateLimiter(1200, 60_000));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.status(200).json({ ok: true });
  });

  app.get('/api/auth/anilist/url', (_req: Request, res: Response) => {
    const appBase = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
    const redirectUri = appBase ? `${appBase}/auth/callback` : '';
    res.json({
      configured: true,
      clientId: ANILIST_CLIENT_ID,
      redirectUri,
      url: `${ANILIST_AUTH_URL}?client_id=${encodeURIComponent(ANILIST_CLIENT_ID)}&response_type=token`,
    });
  });

  const handleCallback = (req: Request, res: Response) => {
    const queryError =
      typeof req.query.error_description === 'string'
        ? req.query.error_description
        : typeof req.query.error === 'string'
          ? req.query.error
          : '';

    if (queryError) {
      const msg = JSON.stringify(queryError);
      res.status(400).send(`
        <html>
          <body style="background:#000;color:#fff;font-family:sans-serif;padding:32px;text-align:center;max-width:430px;margin:0 auto">
            <h2>AniList Sign-In Cancelled</h2>
            <p>${escapeHtmlText(queryError)}</p>
            <script>
              try {
                if (typeof BroadcastChannel !== 'undefined') {
                  var ch = new BroadcastChannel('burg_anilist_oauth');
                  ch.postMessage({ type: 'ANILIST_AUTH_ERROR', error: ${msg} });
                  ch.close();
                }
              } catch (e) {}
              if (window.opener) {
                window.opener.postMessage({ type: 'ANILIST_AUTH_ERROR', error: ${msg} }, window.location.origin);
                setTimeout(function () { window.close(); }, 120);
              }
            </script>
          </body>
        </html>
      `);
      return;
    }

    // Strictly Implicit Flow: capture #access_token from URL hash, notify opener & BroadcastChannel, clear URL
    res.send(`
      <!doctype html>
      <html>
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
          <title>Connecting AniList...</title>
        </head>
        <body style="background:#000;color:#fff;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0 auto;max-width:430px;padding:24px;text-align:center">
          <div>
            <p id="status" style="font-size:15px;font-weight:600;margin:0">Completing AniList login...</p>
          </div>
          <script>
            (function() {
              try {
                var hash = window.location.hash ? window.location.hash.slice(1) : '';
                var params = new URLSearchParams(hash);
                var token = params.get('access_token');
                var err = params.get('error_description') || params.get('error');

                if (token) {
                  try {
                    localStorage.setItem('anilist_token', token);
                  } catch (e) {}
                  try {
                    window.history.replaceState(null, '', '/');
                  } catch (e) {}
                  try {
                    if (typeof BroadcastChannel !== 'undefined') {
                      var ch = new BroadcastChannel('burg_anilist_oauth');
                      ch.postMessage({ type: 'ANILIST_IMPLICIT_TOKEN', accessToken: token });
                      ch.close();
                    }
                  } catch (e) {}
                  if (window.opener) {
                    window.opener.postMessage({ type: 'ANILIST_IMPLICIT_TOKEN', accessToken: token }, window.location.origin);
                    document.getElementById('status').textContent = 'Connected! Returning to BURG...';
                    setTimeout(function () { window.close(); }, 120);
                  } else {
                    window.location.replace('/');
                  }
                } else {
                  var msg = err || 'No access_token found in AniList callback URL.';
                  document.getElementById('status').textContent = msg;
                  try {
                    if (typeof BroadcastChannel !== 'undefined') {
                      var chErr = new BroadcastChannel('burg_anilist_oauth');
                      chErr.postMessage({ type: 'ANILIST_AUTH_ERROR', error: msg });
                      chErr.close();
                    }
                  } catch (e) {}
                  if (window.opener) {
                    window.opener.postMessage({ type: 'ANILIST_AUTH_ERROR', error: msg }, window.location.origin);
                    setTimeout(function () { window.close(); }, 120);
                  }
                }
              } catch (e) {
                var fallbackMsg = (e && e.message) ? e.message : 'AniList callback error.';
                document.getElementById('status').textContent = fallbackMsg;
                if (window.opener) {
                  window.opener.postMessage({ type: 'ANILIST_AUTH_ERROR', error: fallbackMsg }, window.location.origin);
                }
              }
            })();
          </script>
        </body>
      </html>
    `);
  };

  app.get(['/auth/callback', '/auth/callback/'], handleCallback);

  app.get('/api/auth/anilist/me', async (req: Request, res: Response) => {
    const found = getSessionFromRequest(req);
    if (!found) {
      res.json({ authenticated: false });
      return;
    }
    res.json({
      authenticated: true,
      viewer: found.session.viewer,
      syncedIds: found.session.syncedIds,
    });
  });

  app.post('/api/auth/anilist/logout', (req: Request, res: Response) => {
    const found = getSessionFromRequest(req);
    if (found) {
      sessionStore.delete(found.sessionId);
    }
    res.clearCookie('burg_anilist_sid', {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
    });
    res.json({ ok: true });
  });

  const handleAniListWatching = async (req: Request, res: Response) => {
    const found = getSessionFromRequest(req);
    if (!found) {
      res.status(401).json({ error: 'Not authenticated with AniList' });
      return;
    }

    const watchingQuery = `
      query ($userId: Int) {
        MediaListCollection(userId: $userId, type: ANIME, status_in: [CURRENT, REPEATING]) {
          lists {
            entries {
              media {
                id
                title {
                  romaji
                  english
                }
                coverImage {
                  extraLarge
                  large
                }
                bannerImage
                averageScore
                genres
                seasonYear
                startDate {
                  year
                }
                description(asHtml: false)
                episodes
                status
                duration
                format
                nextAiringEpisode {
                  id
                  episode
                  airingAt
                  timeUntilAiring
                }
              }
            }
          }
        }
      }
    `;

    try {
      const gqlRes = await fetch(ANILIST_GRAPHQL_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${found.session.accessToken}`,
        },
        body: JSON.stringify({
          query: watchingQuery,
          variables: { userId: found.session.viewer.id },
        }),
      });

      if (!gqlRes.ok) {
        res.status(gqlRes.status).json({ error: 'Failed to fetch AniList Watching list' });
        return;
      }

      const json = (await gqlRes.json()) as {
        data?: {
          MediaListCollection?: {
            lists?: { entries?: { media?: unknown }[] }[];
          };
        };
      };

      const mediaList: unknown[] = [];
      for (const group of json.data?.MediaListCollection?.lists ?? []) {
        for (const entry of group.entries ?? []) {
          if (entry.media) mediaList.push(entry.media);
        }
      }

      res.json({ media: mediaList });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'AniList sync failed' });
    }
  };

  app.get(['/api/anilist/watching', '/api/sync/anilist/watching'], handleAniListWatching);

  // ====================================================
  // MYANIMELIST (MAL) NORMAL USERNAME LOGIN + OPTIONAL OAUTH 2.0 (PKCE)
  // ====================================================
  function extractMalUsername(rawInput: string): string {
    const trimmed = String(rawInput || '').trim();
    const urlMatch = trimmed.match(/myanimelist\.net\/(?:profile|animelist)\/([a-zA-Z0-9_-]+)/i);
    if (urlMatch?.[1]) return urlMatch[1];
    return trimmed.replace(/^@+/, '');
  }

  function normalizeMalImageUrl(rawUrl?: string | null): string | undefined {
    if (!rawUrl || typeof rawUrl !== 'string') return undefined;
    // Upgrade small MAL list thumbnails (/r/96x136/images/anime/...) to full poster URL
    return rawUrl.replace(/\/r\/\d+x\d+(?=\/images\/)/i, '').split('?')[0];
  }

  function mapPublicMalStatus(code?: number): 'watching' | 'completed' | 'on_hold' | 'dropped' | 'plan_to_watch' {
    if (code === 1) return 'watching';
    if (code === 2) return 'completed';
    if (code === 3) return 'on_hold';
    if (code === 4) return 'dropped';
    return 'plan_to_watch';
  }

  function mapPublicMalMediaType(typeStr?: string): string {
    const norm = String(typeStr || '').trim().toLowerCase();
    if (norm === 'movie') return 'movie';
    if (norm === 'ova') return 'ova';
    if (norm === 'ona') return 'ona';
    if (norm === 'special' || norm === 'tv special') return 'special';
    return 'tv';
  }

  async function fetchPublicMalProfileAndList(username: string): Promise<{
    viewer: MalViewerProfile;
    items: unknown[];
  }> {
    const cleanUser = extractMalUsername(username);
    if (!/^[a-zA-Z0-9_-]{2,32}$/.test(cleanUser)) {
      throw new Error('Enter a valid MyAnimeList username (2–32 letters, numbers, _ or -).');
    }

    let resolvedName = cleanUser;
    let viewerId = 0;
    let picture: string | null = null;
    let animeCount = 0;
    let episodesWatched = 0;
    let meanScore = 0;
    let verifiedExists = false;

    const browserHeaders = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    };

    const jikanTask = (async () => {
      const jikanController = new AbortController();
      const jikanTimer = setTimeout(() => jikanController.abort(), 2500);
      try {
        let userRes = await fetch(
          `https://api.jikan.moe/v4/users/${encodeURIComponent(cleanUser)}/full`,
          { headers: { Accept: 'application/json' }, signal: jikanController.signal }
        );
        if (userRes.status === 429 || userRes.status >= 500) {
          userRes = await fetch(
            `https://api.jikan.moe/v4/users/${encodeURIComponent(cleanUser)}`,
            { headers: { Accept: 'application/json' }, signal: jikanController.signal }
          );
        }
        if (userRes.status === 404) {
          return { notFound: true as const };
        }
        if (userRes.ok) {
          const userJson = (await userRes.json()) as {
            data?: {
              mal_id?: number;
              username?: string;
              images?: { jpg?: { image_url?: string | null }; webp?: { image_url?: string | null } };
              statistics?: {
                anime?: {
                  total_entries?: number;
                  episodes_watched?: number;
                  mean_score?: number;
                };
              };
            };
          };
          if (userJson.data?.username) {
            return { notFound: false as const, userData: userJson.data };
          }
        }
      } catch {
        // Ignore Jikan timeout/network errors
      } finally {
        clearTimeout(jikanTimer);
      }
      return { notFound: false as const, userData: null };
    })();

    const profileHeadTask = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      try {
        const profRes = await fetch(
          `https://myanimelist.net/profile/${encodeURIComponent(cleanUser)}`,
          { method: 'HEAD', headers: browserHeaders, signal: controller.signal }
        );
        return { status: profRes.status, ok: profRes.ok };
      } catch {
        return { status: 0, ok: false };
      } finally {
        clearTimeout(timer);
      }
    })();

    const fetchListPage = async (targetUser: string, offset: number) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3200);
      try {
        return await fetch(
          `https://myanimelist.net/animelist/${encodeURIComponent(targetUser)}/load.json?offset=${offset}&status=7`,
          {
            headers: {
              Accept: 'application/json, text/plain, */*',
              ...browserHeaders,
              Referer: `https://myanimelist.net/animelist/${encodeURIComponent(targetUser)}`,
            },
            signal: controller.signal,
          }
        );
      } finally {
        clearTimeout(timer);
      }
    };

    const [jikanOutcome, headOutcome, firstPageRes] = await Promise.all([
      jikanTask,
      profileHeadTask,
      fetchListPage(cleanUser, 0).catch(() => null),
    ]);

    if (jikanOutcome.notFound || headOutcome.status === 404) {
      throw new Error(`No MyAnimeList user found matching "${cleanUser}".`);
    }

    if (jikanOutcome.userData) {
      const userData = jikanOutcome.userData;
      verifiedExists = true;
      resolvedName = String(userData.username || cleanUser);
      viewerId = Number(userData.mal_id) || 0;
      picture = userData.images?.jpg?.image_url || userData.images?.webp?.image_url || null;
      animeCount = Number(userData.statistics?.anime?.total_entries) || 0;
      episodesWatched = Number(userData.statistics?.anime?.episodes_watched) || 0;
      meanScore = Number(userData.statistics?.anime?.mean_score) || 0;
    } else if (headOutcome.ok) {
      verifiedExists = true;
    }

    const rawEntries: Array<Record<string, unknown>> = [];
    let blockedAsPrivate = false;
    const page0Res =
      firstPageRes && resolvedName === cleanUser
        ? firstPageRes
        : await fetchListPage(resolvedName, 0).catch(() => null);

    let page0Count = 0;
    if (page0Res) {
      if (page0Res.status === 400 || page0Res.status === 403) {
        blockedAsPrivate = true;
      } else if (page0Res.ok) {
        const parsed0 = (await page0Res.json().catch(() => null)) as
          | Array<Record<string, unknown>>
          | { errors?: Array<{ message?: string }> }
          | null;
        if (Array.isArray(parsed0)) {
          verifiedExists = true;
          rawEntries.push(...parsed0);
          page0Count = parsed0.length;
        } else if (parsed0 && typeof parsed0 === 'object' && Array.isArray(parsed0.errors)) {
          blockedAsPrivate = true;
        }
      }
    }

    if (!blockedAsPrivate && page0Count === 300) {
      const extraOffsets = [300, 600, 900];
      const extraPages = await Promise.allSettled(
        extraOffsets.map(async (offset) => {
          const listRes = await fetchListPage(resolvedName, offset);
          if (!listRes.ok) return [] as Array<Record<string, unknown>>;
          const parsed = (await listRes.json().catch(() => null)) as unknown;
          return Array.isArray(parsed) ? (parsed as Array<Record<string, unknown>>) : [];
        })
      );
      for (const outcome of extraPages) {
        if (outcome.status === 'fulfilled' && outcome.value.length > 0) {
          rawEntries.push(...outcome.value);
        }
      }
    }

    if (blockedAsPrivate) {
      throw new Error(
        `Found @${resolvedName}, but their MyAnimeList anime list is private. Set List Visibility to Public on MAL to sync.`
      );
    }

    if (!verifiedExists && rawEntries.length === 0) {
      throw new Error(`No MyAnimeList user found matching "${cleanUser}".`);
    }

    const items = rawEntries
      .filter((entry) => Number(entry.anime_id) > 0)
      .map((entry) => {
        const poster = normalizeMalImageUrl(entry.anime_image_path as string | undefined);
        const rawUpdated = entry.updated_at;
        const updatedIso =
          typeof rawUpdated === 'number' && rawUpdated > 0
            ? new Date(rawUpdated * 1000).toISOString()
            : typeof rawUpdated === 'string' && rawUpdated
              ? rawUpdated
              : new Date().toISOString();
        const genresRaw = Array.isArray(entry.genres)
          ? (entry.genres as Array<{ id?: number; name?: string }>)
              .filter((g) => g && g.name)
              .map((g) => ({ id: Number(g.id) || 0, name: String(g.name) }))
          : [];

        return {
          node: {
            id: Number(entry.anime_id),
            title: String(entry.anime_title || 'Untitled Anime'),
            main_picture: poster ? { large: poster, medium: poster } : undefined,
            alternative_titles: {
              en:
                typeof entry.anime_title_eng === 'string' && entry.anime_title_eng.trim()
                  ? entry.anime_title_eng.trim()
                  : undefined,
            },
            num_episodes: Number(entry.anime_num_episodes) || 0,
            media_type: mapPublicMalMediaType(entry.anime_media_type_string as string | undefined),
            genres: genresRaw,
            start_season:
              Number(entry.anime_start_date_string) > 0
                ? { year: Number(entry.anime_start_date_string) }
                : undefined,
          },
          list_status: {
            status: mapPublicMalStatus(Number(entry.status)),
            score: Number(entry.score) || 0,
            num_episodes_watched: Number(entry.num_watched_episodes) || 0,
            updated_at: updatedIso,
          },
        };
      });

    if (animeCount === 0 && items.length > 0) {
      animeCount = items.length;
    }
    if (episodesWatched === 0 && items.length > 0) {
      episodesWatched = items.reduce(
        (sum, item) => sum + (Number(item.list_status?.num_episodes_watched) || 0),
        0
      );
    }

    const viewer: MalViewerProfile = {
      id: viewerId,
      name: resolvedName,
      picture,
      animeCount,
      episodesWatched,
      meanScore,
      authMode: 'public',
    };

    return { viewer, items };
  }

  app.post('/api/mal/login', async (req: Request, res: Response) => {
    if (!isTrustedPostOrigin(req)) {
      res.status(403).json({ error: 'Untrusted request origin' });
      return;
    }
    const rawUsername = typeof req.body?.username === 'string' ? req.body.username : '';
    try {
      const { viewer, items } = await fetchPublicMalProfileAndList(rawUsername);
      const sessionToken = createSignedPublicMalToken(viewer.name);
      malSessionStore.set(sessionToken, {
        mode: 'public',
        expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
        viewer,
        cachedItems: items,
        cachedAt: Date.now(),
      });

      res.cookie('burg_mal_sid', sessionToken, {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        maxAge: 30 * 24 * 60 * 60 * 1000,
      });

      res.json({ sessionToken, viewer, items });
    } catch (err) {
      res.status(400).json({
        error: (err as Error).message || 'Could not sync that MyAnimeList public profile.',
      });
    }
  });

  app.get('/api/auth/mal/url', (req: Request, res: Response) => {
    const { clientId } = getMalClientConfig();
    const redirectUri = `${getAppBaseUrl(req)}/auth/mal/callback`;

    if (!clientId) {
      res.json({
        configured: false,
        redirectUri,
      });
      return;
    }

    // Prune expired PKCE states (> 15 mins)
    const now = Date.now();
    for (const [key, val] of malPkceStore.entries()) {
      if (now - val.createdAt > 15 * 60 * 1000) {
        malPkceStore.delete(key);
      }
    }
    for (const [key, val] of malAuthAttemptStore.entries()) {
      if (now - val.createdAt > 15 * 60 * 1000) {
        malAuthAttemptStore.delete(key);
      }
    }

    const state = crypto.randomBytes(24).toString('hex');
    // MAL strictly uses PKCE plain challenge (43-128 URL-safe chars)
    const codeVerifier = crypto.randomBytes(48).toString('base64url');
    malPkceStore.set(state, { codeVerifier, redirectUri, createdAt: now });
    malAuthAttemptStore.set(state, { status: 'pending', createdAt: now });

    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      code_challenge: codeVerifier,
      code_challenge_method: 'plain',
      state,
      redirect_uri: redirectUri,
    });

    res.json({
      configured: true,
      state,
      redirectUri,
      url: `${MAL_AUTH_URL}?${params.toString()}`,
    });
  });

  app.get('/api/auth/mal/status', (req: Request, res: Response) => {
    const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
    if (!state) {
      res.json({ status: 'expired' });
      return;
    }
    const attempt = malAuthAttemptStore.get(state);
    if (!attempt) {
      res.json({ status: 'expired' });
      return;
    }
    if (Date.now() - attempt.createdAt > 15 * 60 * 1000) {
      malAuthAttemptStore.delete(state);
      res.json({ status: 'expired' });
      return;
    }
    if (attempt.status === 'pending') {
      res.json({ status: 'pending' });
      return;
    }
    if (attempt.status === 'error') {
      malAuthAttemptStore.delete(state);
      res.json({
        status: 'error',
        error: attempt.error || 'MyAnimeList login failed.',
      });
      return;
    }
    if (attempt.status === 'success' && attempt.sessionToken) {
      malAuthAttemptStore.delete(state);
      res.cookie('burg_mal_sid', attempt.sessionToken, {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });
      res.json({
        status: 'success',
        sessionToken: attempt.sessionToken,
        viewer: attempt.viewer,
      });
      return;
    }
    res.json({ status: 'pending' });
  });

  const handleMalCallback = async (req: Request, res: Response) => {
    const callbackState = typeof req.query.state === 'string' ? req.query.state.trim() : '';

    const renderMalPopupResult = (payload: {
      ok: boolean;
      error?: string;
      sessionToken?: string;
      viewer?: MalViewerProfile;
    }) => {
      if (callbackState) {
        malAuthAttemptStore.set(callbackState, {
          status: payload.ok ? 'success' : 'error',
          sessionToken: payload.sessionToken,
          viewer: payload.viewer,
          error: payload.error,
          createdAt: Date.now(),
        });
      }

      const channelMsg = payload.ok
        ? {
            type: 'MAL_AUTH_SUCCESS',
            sessionToken: payload.sessionToken,
            viewer: payload.viewer,
          }
        : {
            type: 'MAL_AUTH_ERROR',
            error: payload.error || 'MyAnimeList login failed.',
          };
      const serialized = JSON.stringify(channelMsg);
      const heading = payload.ok ? 'Connected MyAnimeList!' : 'MyAnimeList Sign-In Error';
      const detailText = payload.ok
        ? `Signed in as ${payload.viewer?.name || 'MAL User'}. You can return to BURG now.`
        : payload.error || 'Unable to complete MyAnimeList sign-in.';

      res.status(payload.ok ? 200 : 400).send(`
        <!doctype html>
        <html>
          <head>
            <meta charset="utf-8" />
            <meta name="viewport" content="width=device-width, initial-scale=1" />
            <title>${escapeHtmlText(heading)}</title>
          </head>
          <body style="background:#000;color:#fff;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0 auto;max-width:430px;padding:24px;text-align:center">
            <div style="background:#121318;border:1px solid #27272a;border-radius:16px;padding:24px;width:100%">
              <h2 style="font-size:18px;margin:0 0 8px">${escapeHtmlText(heading)}</h2>
              <p style="font-size:14px;color:#a1a1aa;margin:0 0 18px">${escapeHtmlText(detailText)}</p>
              <button type="button" onclick="window.close()" style="background:#2e51a2;color:#fff;border:0;border-radius:9999px;padding:10px 20px;font-size:13px;font-weight:700;cursor:pointer">
                Return to BURG
              </button>
            </div>
            <script>
              (function() {
                var payload = ${serialized};
                try {
                  if (payload.type === 'MAL_AUTH_SUCCESS' && payload.sessionToken) {
                    localStorage.setItem('mal_session_token', payload.sessionToken);
                  }
                } catch (e) {}
                try {
                  if (typeof BroadcastChannel !== 'undefined') {
                    var ch = new BroadcastChannel('burg_mal_oauth');
                    ch.postMessage(payload);
                    ch.close();
                  }
                } catch (e) {}
                try {
                  if (window.opener && !window.opener.closed) {
                    window.opener.postMessage(payload, window.location.origin);
                  }
                } catch (e) {}
                if (payload.type === 'MAL_AUTH_SUCCESS') {
                  setTimeout(function () {
                    try {
                      if (window.opener && !window.opener.closed) {
                        window.close();
                        return;
                      }
                    } catch (e) {}
                    try {
                      window.location.replace('/');
                    } catch (e) {}
                  }, 300);
                }
              })();
            </script>
          </body>
        </html>
      `);
    };

    const queryError =
      typeof req.query.error === 'string'
        ? req.query.error_description
          ? `${req.query.error}: ${String(req.query.error_description)}`
          : req.query.error
        : '';

    if (queryError) {
      renderMalPopupResult({ ok: false, error: queryError });
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    const state = callbackState;
    const pkce = state ? malPkceStore.get(state) : undefined;
    if (state) malPkceStore.delete(state);

    if (!code || !pkce) {
      renderMalPopupResult({
        ok: false,
        error: 'Invalid or expired MyAnimeList authorization state. Please try again.',
      });
      return;
    }

    const { clientId, clientSecret } = getMalClientConfig();
    if (!clientId) {
      renderMalPopupResult({
        ok: false,
        error: 'MAL_CLIENT_ID is not configured on the server.',
      });
      return;
    }

    try {
      const formBody = new URLSearchParams({
        client_id: clientId,
        code,
        code_verifier: pkce.codeVerifier,
        grant_type: 'authorization_code',
        redirect_uri: pkce.redirectUri,
      });
      if (clientSecret) {
        formBody.set('client_secret', clientSecret);
      }

      const tokenRes = await fetch(MAL_TOKEN_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: formBody.toString(),
      });

      const tokenJson = (await tokenRes.json().catch(() => null)) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        error?: string;
        message?: string;
        hint?: string;
      } | null;

      if (!tokenRes.ok || !tokenJson?.access_token) {
        renderMalPopupResult({
          ok: false,
          error:
            tokenJson?.hint ||
            tokenJson?.message ||
            tokenJson?.error ||
            `MAL token exchange failed (${tokenRes.status})`,
        });
        return;
      }

      const meRes = await fetch(`${MAL_API_BASE}/users/@me?fields=anime_statistics`, {
        headers: {
          Authorization: `Bearer ${tokenJson.access_token}`,
          Accept: 'application/json',
        },
      });

      if (!meRes.ok) {
        renderMalPopupResult({
          ok: false,
          error: `Failed to fetch MAL profile (${meRes.status})`,
        });
        return;
      }

      const rawViewer = (await meRes.json()) as Parameters<typeof mapRawMalViewer>[0];
      const viewer = mapRawMalViewer(rawViewer);
      const sessionId = crypto.randomBytes(32).toString('hex');
      const expiresInMs = Math.max(60, Number(tokenJson.expires_in) || 3600) * 1000;

      malSessionStore.set(sessionId, {
        mode: 'oauth',
        accessToken: tokenJson.access_token,
        refreshToken: tokenJson.refresh_token,
        expiresAt: Date.now() + expiresInMs,
        viewer,
      });

      res.cookie('burg_mal_sid', sessionId, {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });

      renderMalPopupResult({ ok: true, sessionToken: sessionId, viewer });
    } catch (err) {
      renderMalPopupResult({
        ok: false,
        error: (err as Error).message || 'MyAnimeList login error.',
      });
    }
  };

  app.get(['/auth/mal/callback', '/auth/mal/callback/'], handleMalCallback);

  app.get('/api/auth/mal/me', (req: Request, res: Response) => {
    const found = getMalSessionFromRequest(req);
    if (!found) {
      res.json({ authenticated: false });
      return;
    }
    res.json({
      authenticated: true,
      viewer: found.session.viewer,
    });
  });

  async function ensureFreshMalOAuthToken(session: MalSession): Promise<string> {
    let activeToken = session.accessToken || '';
    if (Date.now() > session.expiresAt - 60_000 && session.refreshToken) {
      const { clientId, clientSecret } = getMalClientConfig();
      if (clientId) {
        try {
          const refreshForm = new URLSearchParams({
            client_id: clientId,
            grant_type: 'refresh_token',
            refresh_token: session.refreshToken,
          });
          if (clientSecret) refreshForm.set('client_secret', clientSecret);
          const refreshRes = await fetch(MAL_TOKEN_URL, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              Accept: 'application/json',
            },
            body: refreshForm.toString(),
          });
          if (refreshRes.ok) {
            const refreshed = (await refreshRes.json()) as {
              access_token?: string;
              refresh_token?: string;
              expires_in?: number;
            };
            if (refreshed.access_token) {
              activeToken = refreshed.access_token;
              session.accessToken = refreshed.access_token;
              if (refreshed.refresh_token) {
                session.refreshToken = refreshed.refresh_token;
              }
              session.expiresAt =
                Date.now() + Math.max(60, Number(refreshed.expires_in) || 3600) * 1000;
            }
          }
        } catch {
          // Proceed with current token if refresh fails
        }
      }
    }
    return activeToken;
  }

  app.post('/api/auth/mal/logout', (req: Request, res: Response) => {
    if (!isTrustedPostOrigin(req)) {
      res.status(403).json({ error: 'Untrusted request origin' });
      return;
    }
    const found = getMalSessionFromRequest(req);
    if (found) {
      malSessionStore.delete(found.sessionId);
    }
    res.clearCookie('burg_mal_sid', {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
    });
    res.json({ ok: true });
  });

  const handleMalAnimeList = async (req: Request, res: Response) => {
    const found = getMalSessionFromRequest(req);
    if (!found) {
      res.status(401).json({ error: 'Not authenticated with MyAnimeList' });
      return;
    }

    if (found.session.mode === 'public') {
      try {
        if (
          Array.isArray(found.session.cachedItems) &&
          found.session.cachedAt &&
          Date.now() - found.session.cachedAt < 25_000 &&
          found.session.viewer.id > 0
        ) {
          res.json({
            viewer: found.session.viewer,
            items: found.session.cachedItems,
          });
          return;
        }
        const { viewer, items } = await fetchPublicMalProfileAndList(found.session.viewer.name);
        found.session.viewer = viewer;
        found.session.cachedItems = items;
        found.session.cachedAt = Date.now();
        res.json({ viewer, items });
      } catch (err) {
        res.status(502).json({
          error: (err as Error).message || 'Unable to sync MyAnimeList library.',
        });
      }
      return;
    }

    const activeToken = await ensureFreshMalOAuthToken(found.session);

    try {
      const [meRes, listRes] = await Promise.all([
        fetch(`${MAL_API_BASE}/users/@me?fields=anime_statistics`, {
          headers: { Authorization: `Bearer ${activeToken}`, Accept: 'application/json' },
        }),
        fetch(
          `${MAL_API_BASE}/users/@me/animelist?fields=list_status,num_episodes,mean,alternative_titles,main_picture,genres,synopsis,start_season,media_type&limit=200&sort=list_updated_at`,
          {
            headers: { Authorization: `Bearer ${activeToken}`, Accept: 'application/json' },
          }
        ),
      ]);

      if (listRes.status === 401 || listRes.status === 403) {
        malSessionStore.delete(found.sessionId);
        res.status(401).json({ error: 'MyAnimeList session expired' });
        return;
      }

      if (!listRes.ok) {
        res.status(listRes.status).json({ error: 'Failed to load MyAnimeList entries' });
        return;
      }

      if (meRes.ok) {
        const rawMe = (await meRes.json()) as Parameters<typeof mapRawMalViewer>[0];
        found.session.viewer = mapRawMalViewer(rawMe);
      }

      const listJson = (await listRes.json()) as {
        data?: unknown[];
        paging?: { next?: string };
      };
      const allItems: unknown[] = Array.isArray(listJson.data) ? [...listJson.data] : [];
      let nextUrl = typeof listJson.paging?.next === 'string' ? listJson.paging.next : '';
      let pageHops = 0;
      while (nextUrl && pageHops < 3 && allItems.length < 800) {
        pageHops += 1;
        const pageRes = await fetch(nextUrl, {
          headers: { Authorization: `Bearer ${activeToken}`, Accept: 'application/json' },
        }).catch(() => null);
        if (!pageRes || !pageRes.ok) break;
        const pageJson = (await pageRes.json().catch(() => null)) as {
          data?: unknown[];
          paging?: { next?: string };
        } | null;
        if (!pageJson || !Array.isArray(pageJson.data) || pageJson.data.length === 0) break;
        allItems.push(...pageJson.data);
        nextUrl = typeof pageJson.paging?.next === 'string' ? pageJson.paging.next : '';
      }

      res.json({
        viewer: found.session.viewer,
        items: allItems,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'MyAnimeList sync failed' });
    }
  };

  app.get(['/api/mal/animelist', '/api/sync/mal/animelist'], handleMalAnimeList);

  const handleMalProgress = async (req: Request, res: Response) => {
    if (!isTrustedPostOrigin(req)) {
      res.status(403).json({ error: 'Untrusted request origin' });
      return;
    }
    const found = getMalSessionFromRequest(req);
    if (!found) {
      res.status(401).json({ error: 'Not signed in with MyAnimeList' });
      return;
    }
    if (found.session.mode !== 'oauth') {
      res.status(403).json({
        error: 'Updating progress requires signing in via official MyAnimeList OAuth.',
      });
      return;
    }

    const malId = Math.floor(Number(req.body?.malId));
    const episodeNumber = Math.floor(Number(req.body?.episodeNumber));
    const completed = Boolean(req.body?.completed);
    if (!Number.isFinite(malId) || malId < 1 || !Number.isFinite(episodeNumber) || episodeNumber < 0) {
      res.status(400).json({ error: 'Invalid malId or episodeNumber' });
      return;
    }

    const activeToken = await ensureFreshMalOAuthToken(found.session);
    try {
      const form = new URLSearchParams({
        num_watched_episodes: String(episodeNumber),
        status: completed ? 'completed' : 'watching',
      });
      const updateRes = await fetch(
        `${MAL_API_BASE}/anime/${encodeURIComponent(String(malId))}/my_list_status`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${activeToken}`,
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
          },
          body: form.toString(),
        }
      );

      if (updateRes.status === 401 || updateRes.status === 403) {
        malSessionStore.delete(found.sessionId);
        res.status(401).json({ error: 'MyAnimeList OAuth session expired' });
        return;
      }

      if (!updateRes.ok) {
        res.status(updateRes.status).json({ error: 'Failed to update MyAnimeList progress' });
        return;
      }

      const updated = (await updateRes.json()) as {
        status?: string;
        num_episodes_watched?: number;
      };
      res.json({
        ok: true,
        status: updated.status,
        numEpisodesWatched: updated.num_episodes_watched ?? episodeNumber,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'MAL progress update failed' });
    }
  };

  app.post(['/api/mal/progress', '/api/sync/mal/progress'], handleMalProgress);

  // ====================================================
  // UNIVERSAL MULTI-API ANIME SEARCH (AniList + MAL/Jikan + Kitsu)
  // ====================================================
  const multiApiSearchCache = new Map<
    string,
    { expiresAt: number; results: Record<string, unknown>[]; sourcesUsed: string[] }
  >();
  const externalToAniListIdCache = new Map<string, { expiresAt: number; anilistId: string }>();

  const stripHtmlSummary = (raw?: string | null): string => {
    if (!raw || typeof raw !== 'string') return '';
    return raw
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<\/?[^>]+(>|$)/g, '')
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&')
      .replace(/&#039;|&apos;/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
  };

  const normalizeTitleKey = (value?: string | null): string =>
    String(value || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '');

  const upgradeMalPosterUrl = (rawUrl?: string | null): string => {
    const clean = String(rawUrl || '').trim();
    if (!clean) return '';
    return clean.replace(/\/r\/\d+x\d+\//, '/').replace(/\?s=[^&]+/, '');
  };

  const titleDiceSimilarity = (a?: string | null, b?: string | null): number => {
    const na = normalizeTitleKey(a);
    const nb = normalizeTitleKey(b);
    if (!na || !nb) return 0;
    if (na === nb) return 1;
    if (na.includes(nb) || nb.includes(na)) return 0.85;
    if (na.length < 2 || nb.length < 2) return 0;
    const bigrams = new Map<string, number>();
    for (let i = 0; i < na.length - 1; i += 1) {
      const bg = na.slice(i, i + 2);
      bigrams.set(bg, (bigrams.get(bg) || 0) + 1);
    }
    let overlap = 0;
    for (let i = 0; i < nb.length - 1; i += 1) {
      const bg = nb.slice(i, i + 2);
      const c = bigrams.get(bg) || 0;
      if (c > 0) {
        overlap += 1;
        bigrams.set(bg, c - 1);
      }
    }
    return (2 * overlap) / (na.length + nb.length - 2);
  };

  const buildStubEpisodes = (
    titleId: string,
    titleName: string,
    epCount: number,
    isMovie: boolean,
    durationMins: number,
    synopsis: string
  ) => {
    const safeCount = isMovie ? 1 : epCount > 0 ? Math.min(epCount, 200) : 1;
    return Array.from({ length: safeCount }, (_, idx) => ({
      id: `${titleId}-s1-e${idx + 1}`,
      season: 1,
      number: idx + 1,
      title: isMovie ? titleName : `Episode ${idx + 1}`,
      durationMinutes: durationMins || (isMovie ? 105 : 24),
      synopsis: synopsis || 'Streaming on BURG.',
      thumbnail: '',
    }));
  };

  async function resolveExternalAnimeToAniListId(
    rawAnimeId: string,
    titleHint?: { title?: string; englishTitle?: string }
  ): Promise<string> {
    const clean = String(rawAnimeId || '').trim();
    if (!clean) return '';

    const cached = externalToAniListIdCache.get(clean.toLowerCase());
    if (cached && cached.expiresAt > Date.now()) {
      return cached.anilistId;
    }

    const malMatch = clean.match(/^mal-(\d+)$/i);
    if (malMatch) {
      try {
        const malIdNum = Number(malMatch[1]);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3200);
        try {
          const res = await fetch(ANILIST_GRAPHQL_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
              query: `query ($idMal: Int) { Media(idMal: $idMal, type: ANIME) { id } }`,
              variables: { idMal: malIdNum },
            }),
            signal: controller.signal,
          });
          if (res.ok) {
            const json = (await res.json()) as { data?: { Media?: { id?: number } } };
            if (json.data?.Media?.id) {
              const idStr = String(json.data.Media.id);
              externalToAniListIdCache.set(clean.toLowerCase(), {
                expiresAt: Date.now() + 30 * 60_000,
                anilistId: idStr,
              });
              return idStr;
            }
          }
        } finally {
          clearTimeout(timer);
        }
      } catch {
        // Fall through to title lookup
      }
    }

    const searchCandidate = (titleHint?.title || titleHint?.englishTitle || '').trim();
    if (searchCandidate) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3200);
        try {
          const res = await fetch(ANILIST_GRAPHQL_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
              query: `query ($search: String) { Media(search: $search, type: ANIME) { id } }`,
              variables: { search: searchCandidate },
            }),
            signal: controller.signal,
          });
          if (res.ok) {
            const json = (await res.json()) as { data?: { Media?: { id?: number } } };
            if (json.data?.Media?.id) {
              const idStr = String(json.data.Media.id);
              externalToAniListIdCache.set(clean.toLowerCase(), {
                expiresAt: Date.now() + 30 * 60_000,
                anilistId: idStr,
              });
              return idStr;
            }
          }
        } finally {
          clearTimeout(timer);
        }
      } catch {
        // Ignore lookup error
      }
    }

    return '';
  }

  let jikanSearchCooldownUntil = 0;

  const ANILIST_OFFICIAL_GENRES = new Set([
    'Action',
    'Adventure',
    'Comedy',
    'Drama',
    'Ecchi',
    'Fantasy',
    'Horror',
    'Mahou Shoujo',
    'Mecha',
    'Music',
    'Mystery',
    'Psychological',
    'Romance',
    'Sci-Fi',
    'Slice of Life',
    'Sports',
    'Supernatural',
    'Thriller',
  ]);
  const ANILIST_TAG_MAP: Record<string, string[]> = {
    Cyberpunk: ['Cyberpunk'],
    'Dark Fantasy': ['Dark Fantasy'],
    Demons: ['Demons'],
    Game: ['Video Games', 'Virtual World', 'Board Game'],
    Harem: ['Harem', 'Male Harem', 'Female Harem'],
    Historical: ['Historical'],
    Isekai: ['Isekai'],
    Josei: ['Josei'],
    Magic: ['Magic'],
    'Martial Arts': ['Martial Arts'],
    Military: ['Military'],
    Parody: ['Parody'],
    Reincarnation: ['Reincarnation'],
    Samurai: ['Samurai'],
    School: ['School'],
    Seinen: ['Seinen'],
    Shoujo: ['Shoujo'],
    Shounen: ['Shounen'],
    Space: ['Space'],
    'Super Power': ['Super Power'],
    'Time Travel': ['Time Manipulation'],
    Vampire: ['Vampire'],
  };
  const SERVER_REVERSE_TAG_ALIAS: Record<string, string> = {
    'Time Manipulation': 'Time Travel',
    'Video Games': 'Game',
    'Virtual World': 'Game',
  };
  const RELEVANT_SUBGENRE_TAGS = new Set(Object.values(ANILIST_TAG_MAP).flat());

  const perSourceSearchCache = new Map<
    string,
    { expiresAt: number; payload: unknown }
  >();
  const getCachedSourceSearch = <T>(key: string): T | null => {
    const hit = perSourceSearchCache.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.payload as T;
    }
    return null;
  };
  const setCachedSourceSearch = (key: string, payload: unknown, ttlMs = 5 * 60_000) => {
    if (perSourceSearchCache.size > 320) perSourceSearchCache.clear();
    perSourceSearchCache.set(key, { expiresAt: Date.now() + ttlMs, payload });
  };

  const searchAniListServer = async (query: string, genre: string): Promise<Record<string, unknown>[]> => {
    const cleanQuery = query.trim();
    const cleanGenre = (genre || 'All').trim();
    if (!cleanQuery && (!cleanGenre || cleanGenre === 'All')) return [];
    const cacheKey = `anilist:${cleanQuery.toLowerCase()}::${cleanGenre.toLowerCase()}`;
    const cached = getCachedSourceSearch<Record<string, unknown>[]>(cacheKey);
    if (cached) return cached;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2400);
    try {
      const hasSearch = Boolean(cleanQuery);
      const hasGenre = Boolean(cleanGenre && cleanGenre !== 'All');
      const resolvedGenreFilter = (() => {
        if (!hasGenre) return {};
        if (ANILIST_OFFICIAL_GENRES.has(cleanGenre)) return { genreIn: [cleanGenre] };
        if (cleanGenre === 'Suspense') return { genreIn: ['Thriller', 'Mystery'] };
        const mapped = ANILIST_TAG_MAP[cleanGenre];
        return { tagIn: mapped && mapped.length > 0 ? mapped : [cleanGenre] };
      })();
      const hasGenreIn = Boolean(resolvedGenreFilter.genreIn?.length);
      const hasTagIn = Boolean(resolvedGenreFilter.tagIn?.length);
      const varDefs = [
        hasSearch ? '$search: String' : '',
        hasGenreIn ? '$genreIn: [String]' : '',
        hasTagIn ? '$tagIn: [String]' : '',
      ]
        .filter(Boolean)
        .join(', ');
      const gqlQuery = `
        query ${varDefs ? `(${varDefs})` : ''} {
          Page(page: 1, perPage: 50) {
            media(
              type: ANIME
              format_in: [TV, TV_SHORT, MOVIE, OVA, ONA, SPECIAL]
              isAdult: false
              sort: ${hasSearch ? '[SEARCH_MATCH, POPULARITY_DESC]' : '[POPULARITY_DESC, TRENDING_DESC]'}
              ${hasSearch ? 'search: $search' : ''}
              ${hasGenreIn ? 'genre_in: $genreIn' : ''}
              ${hasTagIn ? 'tag_in: $tagIn' : ''}
            ) {
              id
              idMal
              format
              countryOfOrigin
              popularity
              episodes
              status
              nextAiringEpisode {
                episode
              }
              duration
              averageScore
              seasonYear
              startDate {
                year
              }
              genres
              tags {
                name
                rank
              }
              synonyms
              description(asHtml: false)
              title {
                english
                romaji
                native
              }
              coverImage {
                extraLarge
                large
                medium
              }
              bannerImage
            }
          }
        }
      `;
      const aniRes = await fetch(ANILIST_GRAPHQL_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          query: gqlQuery,
          variables: {
            ...(cleanQuery ? { search: cleanQuery } : {}),
            ...(hasGenreIn ? { genreIn: resolvedGenreFilter.genreIn } : {}),
            ...(hasTagIn ? { tagIn: resolvedGenreFilter.tagIn } : {}),
          },
        }),
        signal: controller.signal,
      });
      if (!aniRes.ok) return [];
      const json = (await aniRes.json()) as {
        data?: { Page?: { media?: Array<Record<string, unknown>> } };
      };
      const media = json.data?.Page?.media ?? [];
      const mapped = media.map((m) => {
        const titleObj = (m.title || {}) as {
          english?: string;
          romaji?: string;
          native?: string;
        };
        const coverObj = (m.coverImage || {}) as {
          extraLarge?: string;
          large?: string;
          medium?: string;
        };
        const format = String(m.format || 'TV');
        const category = format === 'MOVIE' ? 'Movie' : 'Series';
        const mainTitle =
          titleObj.english || titleObj.romaji || titleObj.native || 'Untitled Anime';
        const romajiOrNative =
          titleObj.romaji && titleObj.romaji !== mainTitle ? titleObj.romaji : undefined;
        const poster = coverObj.large || coverObj.extraLarge || coverObj.medium || '';
        const coverLargeRes = coverObj.extraLarge || coverObj.large || coverObj.medium || '';
        const backdrop = String(m.bannerImage || coverLargeRes || poster || '');
        const synopsis = stripHtmlSummary(m.description as string | undefined) || 'Streaming on BURG.';
        const totalPlanned = Number(m.episodes) || 0;
        const nextEpObj = (m.nextAiringEpisode || {}) as { episode?: number | null };
        const statusStr = String(m.status || '').toUpperCase();
        const airedFromNext =
          statusStr === 'RELEASING' && Number(nextEpObj.episode) > 1
            ? Number(nextEpObj.episode) - 1
            : 0;
        const epNum =
          category === 'Movie'
            ? 1
            : airedFromNext > 0
              ? totalPlanned > 0
                ? Math.min(totalPlanned, airedFromNext)
                : airedFromNext
              : totalPlanned;
        const durNum = Number(m.duration) || (category === 'Movie' ? 105 : 24);
        const id = `anilist-${m.id}`;
        const baseGenres = Array.isArray(m.genres) ? (m.genres as string[]).slice(0, 4) : [];
        const tagGenres = Array.isArray(m.tags)
          ? (m.tags as Array<{ name?: string; rank?: number }>)
              .filter((t) => t?.name && RELEVANT_SUBGENRE_TAGS.has(t.name) && (t.rank ?? 0) >= 40)
              .map((t) => SERVER_REVERSE_TAG_ALIAS[t.name!] || t.name!)
          : [];
        const mergedGenres = Array.from(new Set([...baseGenres, ...tagGenres])).slice(0, 6);
        const startDateObj = (m.startDate || {}) as { year?: number | null };
        const rawYear = Number(m.seasonYear) || Number(startDateObj.year) || 0;
        const resolvedYear = rawYear > 1900 ? rawYear : 0;

        return {
          id,
          malId: Number(m.idMal) || undefined,
          title: mainTitle,
          englishTitle: romajiOrNative,
          synonyms: Array.isArray(m.synonyms) ? m.synonyms : undefined,
          category,
          countryOfOrigin: m.countryOfOrigin || 'JP',
          rating:
            Number(m.averageScore) > 0 ? (Number(m.averageScore) / 10).toFixed(1) : 'N/A',
          year: resolvedYear,
          seasonsCount: 1,
          episodesCount: epNum,
          hasUnknownEpisodeCount: category !== 'Movie' && epNum === 0,
          genres: mergedGenres.length > 0 ? mergedGenres : ['Anime'],
          synopsis,
          poster,
          coverExtraLarge: coverLargeRes || undefined,
          backdrop,
          popularity: Number(m.popularity) || 0,
          section: 'trending',
          episodes: buildStubEpisodes(
            id,
            mainTitle,
            epNum,
            category === 'Movie',
            durNum,
            synopsis
          ),
        };
      });
      if (mapped.length > 0) setCachedSourceSearch(cacheKey, mapped);
      return mapped;
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  };

  const searchMalPrefixServer = async (query: string): Promise<Record<string, unknown>[]> => {
    if (!query) return [];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1600);
    try {
      const malRes = await fetch(
        `https://myanimelist.net/search/prefix.json?type=anime&keyword=${encodeURIComponent(query)}`,
        {
          headers: {
            Accept: 'application/json',
            'User-Agent': 'Mozilla/5.0 (compatible; BURG/1.0)',
          },
          signal: controller.signal,
        }
      );
      if (!malRes.ok) return [];
      const json = (await malRes.json()) as {
        categories?: Array<{
          type?: string;
          items?: Array<{
            id?: number;
            name?: string;
            image_url?: string;
            thumbnail_url?: string;
            payload?: {
              media_type?: string;
              start_year?: number;
              aired?: string;
              score?: string;
              status?: string;
            };
          }>;
        }>;
      };
      const animeCat = (json.categories || []).find((c) => c.type === 'anime') || json.categories?.[0];
      const rows = Array.isArray(animeCat?.items) ? animeCat.items : [];
      return rows
        .filter((item) => {
          const mediaTypeUpper = String(item.payload?.media_type || 'TV').toUpperCase();
          return (
            Number(item.id) > 0 &&
            Boolean(item.name) &&
            mediaTypeUpper !== 'MUSIC' &&
            mediaTypeUpper !== 'PV' &&
            mediaTypeUpper !== 'CM'
          );
        })
        .map((item) => {
          const malId = Number(item.id);
          const id = `mal-${malId}`;
          const mainTitle = String(item.name || 'Untitled Anime').trim();
          const rawType = String(item.payload?.media_type || 'TV').toLowerCase();
          const category = rawType === 'movie' ? 'Movie' : 'Series';
          const poster = upgradeMalPosterUrl(item.image_url || item.thumbnail_url);
          const scoreNum = Number(item.payload?.score);
          const synopsis = item.payload?.aired
            ? `MyAnimeList · ${item.payload.media_type || 'Anime'} · Aired ${item.payload.aired}`
            : 'Discovered via MyAnimeList.';
          const parsedYear = Number(item.payload?.start_year) || 0;
          return {
            id,
            malId,
            title: mainTitle,
            category,
            countryOfOrigin: 'JP',
            rating: Number.isFinite(scoreNum) && scoreNum > 0 ? scoreNum.toFixed(1) : 'N/A',
            year: parsedYear > 1900 ? parsedYear : 0,
            _yearEstimated: !parsedYear,
            seasonsCount: 1,
            episodesCount: category === 'Movie' ? 1 : 0,
            hasUnknownEpisodeCount: category !== 'Movie',
            genres: ['Anime'],
            synopsis,
            poster,
            coverExtraLarge: poster || undefined,
            backdrop: poster,
            popularity: 5000,
            section: 'top-picks',
            episodes: buildStubEpisodes(
              id,
              mainTitle,
              0,
              category === 'Movie',
              category === 'Movie' ? 105 : 24,
              synopsis
            ),
          };
        });
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  };

  const searchMalJikanServer = async (
    query: string
  ): Promise<{ rows: Record<string, unknown>[]; jikanLive: boolean }> => {
    const cleanQuery = query.trim();
    if (!cleanQuery) return { rows: [], jikanLive: false };
    const cacheKey = `mal:${cleanQuery.toLowerCase()}`;
    const cached = getCachedSourceSearch<{ rows: Record<string, unknown>[]; jikanLive: boolean }>(cacheKey);
    if (cached) return cached;

    const prefixPromise = searchMalPrefixServer(cleanQuery);
    const jikanPromise = (async () => {
      if (Date.now() < jikanSearchCooldownUntil) {
        return { rows: [] as Record<string, unknown>[], ok: false };
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1400);
      try {
        const jikanRes = await fetch(
          `https://api.jikan.moe/v4/anime?q=${encodeURIComponent(cleanQuery)}&limit=25`,
          {
            headers: {
              Accept: 'application/json',
              'User-Agent': 'Mozilla/5.0 (compatible; BURG/1.0)',
            },
            signal: controller.signal,
          }
        );
        if (!jikanRes.ok) {
          if (jikanRes.status >= 500 || jikanRes.status === 429) {
            jikanSearchCooldownUntil = Date.now() + 60_000;
          }
          return { rows: [] as Record<string, unknown>[], ok: false };
        }
        const json = (await jikanRes.json()) as {
          data?: Array<Record<string, unknown>>;
        };
        const rows = Array.isArray(json.data) ? json.data : [];
        const mapped = rows
          .filter((item) => {
            const malId = Number(item.mal_id);
            const ratingStr = String(item.rating || '');
            const typeUpper = String(item.type || 'TV').toUpperCase();
            return (
              malId > 0 &&
              !ratingStr.startsWith('Rx') &&
              typeUpper !== 'MUSIC' &&
              typeUpper !== 'PV' &&
              typeUpper !== 'CM'
            );
          })
          .map((item) => {
            const malId = Number(item.mal_id);
            const id = `mal-${malId}`;
            const images = (item.images || {}) as {
              webp?: { large_image_url?: string; image_url?: string };
              jpg?: { large_image_url?: string; image_url?: string };
            };
            const poster =
              images.webp?.large_image_url ||
              images.jpg?.large_image_url ||
              images.webp?.image_url ||
              images.jpg?.image_url ||
              '';
            const rawType = String(item.type || 'TV').toLowerCase();
            const category = rawType === 'movie' ? 'Movie' : 'Series';
            const mainTitle = String(
              item.title_english || item.title || 'Untitled Anime'
            ).trim();
            const epNum = Number(item.episodes) || 0;
            const synopsis =
              stripHtmlSummary(item.synopsis as string | undefined) ||
              'Discovered via MyAnimeList.';
            const genresRaw = Array.isArray(item.genres)
              ? (item.genres as Array<{ name?: string }>)
                  .map((g) => g.name)
                  .filter((n): n is string => Boolean(n))
                  .slice(0, 4)
              : [];
            const members = Number(item.members) || 0;
            const airedProp = (item.aired as { prop?: { from?: { year?: number } } } | undefined)
              ?.prop?.from?.year;
            const parsedYear = Number(item.year) || Number(airedProp) || 0;

            return {
              id,
              malId,
              title: mainTitle,
              englishTitle:
                typeof item.title === 'string' && item.title !== mainTitle
                  ? item.title
                  : undefined,
              synonyms: Array.isArray(item.title_synonyms)
                ? (item.title_synonyms as string[])
                : undefined,
              category,
              countryOfOrigin: 'JP',
              rating: Number(item.score) > 0 ? Number(item.score).toFixed(1) : 'N/A',
              year: parsedYear > 1900 ? parsedYear : 0,
              _yearEstimated: !(parsedYear > 1900),
              seasonsCount: 1,
              episodesCount: category === 'Movie' ? 1 : epNum,
              hasUnknownEpisodeCount: category !== 'Movie' && epNum === 0,
              genres: genresRaw.length > 0 ? genresRaw : ['Anime'],
              synopsis,
              poster,
              coverExtraLarge: poster || undefined,
              backdrop: poster,
              popularity: members > 0 ? Math.min(members, 900000) : 1000,
              section: 'top-picks',
              episodes: buildStubEpisodes(
                id,
                mainTitle,
                epNum,
                category === 'Movie',
                24,
                synopsis
              ),
            };
          });
        return { rows: mapped, ok: true };
      } catch {
        jikanSearchCooldownUntil = Date.now() + 180_000;
        return { rows: [] as Record<string, unknown>[], ok: false };
      } finally {
        clearTimeout(timer);
      }
    })();

    const [jikanRes, prefixRows] = await Promise.all([jikanPromise, prefixPromise]);
    const jikanRows = jikanRes.rows;
    const bundle =
      jikanRows.length === 0
        ? { rows: prefixRows, jikanLive: jikanRes.ok }
        : (() => {
            const seenIds = new Set(jikanRows.map((r) => Number(r.malId)));
            return {
              rows: [...jikanRows, ...prefixRows.filter((r) => !seenIds.has(Number(r.malId)))],
              jikanLive: true,
            };
          })();
    if (bundle.rows.length > 0) setCachedSourceSearch(cacheKey, bundle);
    return bundle;
  };

  const searchKitsuServer = async (query: string, genre: string): Promise<Record<string, unknown>[]> => {
    const cleanQuery = query.trim();
    const cleanGenre = (genre || 'All').trim();
    if (!cleanQuery && (!cleanGenre || cleanGenre === 'All')) return [];
    const cacheKey = `kitsu:${cleanQuery.toLowerCase()}::${cleanGenre.toLowerCase()}`;
    const cached = getCachedSourceSearch<Record<string, unknown>[]>(cacheKey);
    if (cached) return cached;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2200);
    try {
      const kitsuUrl = cleanQuery
        ? `https://kitsu.io/api/edge/anime?filter[text]=${encodeURIComponent(cleanQuery)}&page[limit]=20&include=categories`
        : `https://kitsu.io/api/edge/anime?filter[categories]=${encodeURIComponent(
            cleanGenre.toLowerCase()
          )}&sort=-userCount&page[limit]=20&include=categories`;
      const kitsuRes = await fetch(kitsuUrl, {
        headers: { Accept: 'application/vnd.api+json' },
        signal: controller.signal,
      });
      if (!kitsuRes.ok) return [];
      const json = (await kitsuRes.json()) as {
        data?: Array<{
          id: string;
          attributes?: {
            canonicalTitle?: string;
            titles?: { en?: string; en_jp?: string; ja_jp?: string };
            abbreviatedTitles?: string[];
            synopsis?: string;
            averageRating?: string;
            userCount?: number;
            startDate?: string;
            subtype?: string;
            episodeCount?: number;
            episodeLength?: number;
            nsfw?: boolean;
            ageRating?: string;
            posterImage?: { large?: string; original?: string; medium?: string };
            coverImage?: { large?: string; original?: string };
          };
          relationships?: {
            categories?: { data?: Array<{ id?: string; type?: string }> };
          };
        }>;
        included?: Array<{
          id?: string;
          type?: string;
          attributes?: { title?: string };
        }>;
      };
      const categoryNameById = new Map<string, string>();
      if (Array.isArray(json.included)) {
        for (const inc of json.included) {
          if (inc?.type === 'categories' && inc.id && inc.attributes?.title) {
            categoryNameById.set(inc.id, inc.attributes.title);
          }
        }
      }
      const rows = Array.isArray(json.data) ? json.data : [];
      const mapped = rows
        .filter((item) => {
          const attr = item?.attributes;
          const subtype = String(attr?.subtype || 'TV').toLowerCase();
          return Boolean(item?.id && attr && !attr.nsfw && attr.ageRating !== 'R18' && subtype !== 'music');
        })
        .map((item) => {
          const attr = item.attributes!;
          const id = `kitsu-${item.id}`;
          const mainTitle =
            attr.titles?.en ||
            attr.canonicalTitle ||
            attr.titles?.en_jp ||
            'Untitled Anime';
          const altTitle =
            attr.titles?.en_jp && attr.titles.en_jp !== mainTitle
              ? attr.titles.en_jp
              : attr.canonicalTitle && attr.canonicalTitle !== mainTitle
                ? attr.canonicalTitle
                : undefined;
          const subtype = String(attr.subtype || 'TV').toLowerCase();
          const category = subtype === 'movie' ? 'Movie' : 'Series';
          const poster =
            attr.posterImage?.large ||
            attr.posterImage?.original ||
            attr.posterImage?.medium ||
            '';
          const backdrop =
            attr.coverImage?.large || attr.coverImage?.original || poster;
          const epNum = Number(attr.episodeCount) || 0;
          const durNum = Number(attr.episodeLength) || (category === 'Movie' ? 100 : 24);
          const synopsis = stripHtmlSummary(attr.synopsis) || 'Discovered via Kitsu.';
          const yearMatch = String(attr.startDate || '').match(/^(\d{4})/);
          const parsedYear = yearMatch ? Number(yearMatch[1]) : 0;
          const scoreNum = Number(attr.averageRating);
          const relCats = item.relationships?.categories?.data || [];
          const genresResolved = relCats
            .map((c) => (c?.id ? categoryNameById.get(c.id) : undefined))
            .filter((g): g is string => Boolean(g))
            .slice(0, 6);

          return {
            id,
            title: mainTitle,
            englishTitle: altTitle,
            synonyms: Array.isArray(attr.abbreviatedTitles)
              ? attr.abbreviatedTitles
              : undefined,
            category,
            countryOfOrigin: 'JP',
            rating: Number.isFinite(scoreNum) && scoreNum > 0 ? (scoreNum / 10).toFixed(1) : 'N/A',
            year: parsedYear > 1900 ? parsedYear : 0,
            _yearEstimated: !(parsedYear > 1900),
            seasonsCount: 1,
            episodesCount: category === 'Movie' ? 1 : epNum,
            hasUnknownEpisodeCount: category !== 'Movie' && epNum === 0,
            genres: genresResolved.length > 0 ? genresResolved : ['Anime'],
            synopsis,
            poster,
            coverExtraLarge: poster || undefined,
            backdrop,
            popularity: Number(attr.userCount) || 500,
            section: 'top-picks',
            episodes: buildStubEpisodes(
              id,
              mainTitle,
              epNum,
              category === 'Movie',
              durNum,
              synopsis
            ),
          };
        });
      if (mapped.length > 0) setCachedSourceSearch(cacheKey, mapped);
      return mapped;
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  };

  const searchAniPmServer = async (query: string): Promise<Record<string, unknown>[]> => {
    const cleanQuery = query.trim();
    if (!cleanQuery) return [];
    const cacheKey = `anipm:${cleanQuery.toLowerCase()}`;
    const cached = getCachedSourceSearch<Record<string, unknown>[]>(cacheKey);
    if (cached) return cached;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1900);
    try {
      const [richRes, partnerRes] = await Promise.allSettled([
        fetch(`https://ani.pm/api/anime/search?q=${encodeURIComponent(cleanQuery)}`, {
          headers: {
            Accept: 'application/json',
            'User-Agent': 'Mozilla/5.0 (compatible; BURG/1.0)',
          },
          signal: controller.signal,
        }),
        fetch(
          `https://ani.pm/api/partner/v1/titles?q=${encodeURIComponent(cleanQuery)}&limit=25`,
          {
            headers: {
              Accept: 'application/json',
              'User-Agent': 'Mozilla/5.0 (compatible; BURG/1.0)',
            },
            signal: controller.signal,
          }
        ),
      ]);

      const rawRows: Array<Record<string, unknown>> = [];
      if (partnerRes.status === 'fulfilled' && partnerRes.value.ok) {
        const pJson = (await partnerRes.value.json().catch(() => null)) as {
          data?: Array<Record<string, unknown>>;
        } | null;
        if (Array.isArray(pJson?.data)) rawRows.push(...pJson.data);
      }
      if (richRes.status === 'fulfilled' && richRes.value.ok) {
        const rJson = (await richRes.value.json().catch(() => null)) as
          | Array<Record<string, unknown>>
          | { items?: Array<Record<string, unknown>>; results?: Array<Record<string, unknown>>; data?: Array<Record<string, unknown>> }
          | null;
        const items = Array.isArray(rJson)
          ? rJson
          : rJson?.items ?? rJson?.results ?? rJson?.data ?? [];
        if (Array.isArray(items)) rawRows.push(...items);
      }

      const mapped = rawRows
        .filter((item) => Boolean(item && (item.title || item.english_title)))
        .map((item) => {
          const rawAniId = item.anilist_id ?? item.anilistId;
          const id =
            rawAniId !== undefined && rawAniId !== null && String(rawAniId).trim()
              ? `anilist-${String(rawAniId).trim()}`
              : `anipm-${String(item.slug || item.id || Date.now())}`;
          const mainTitle = String(item.title || item.english_title || 'Untitled Anime').trim();
          const rawType = String(item.type || 'TV').toLowerCase();
          const category = rawType === 'movie' ? 'Movie' : 'Series';
          const epObj = item.episodes as { total?: number; sub?: number; dub?: number } | number | undefined;
          const epRaw =
            typeof epObj === 'number'
              ? epObj
              : epObj && typeof epObj === 'object'
                ? epObj.total ?? epObj.sub ?? epObj.dub ?? 0
                : Number(item.total_episodes ?? item.episodeCount) || 0;
          const epNum = Number(epRaw) || 0;
          const rawPoster = String(item.poster || '');
          const poster = rawPoster.startsWith('/')
            ? `https://ani.pm${rawPoster}`
            : rawPoster;
          const parsedScore = Number(item.score);
          const rawGenres = Array.isArray(item.genres)
            ? (item.genres as unknown[]).filter((g): g is string => typeof g === 'string' && Boolean(g.trim()))
            : [];
          const parsedYear = Number(item.year) || 0;
          return {
            id,
            malId: Number(item.mal_id ?? item.malId) || undefined,
            title: mainTitle,
            englishTitle:
              typeof item.english_title === 'string' && item.english_title !== mainTitle
                ? item.english_title
                : undefined,
            category,
            countryOfOrigin: 'JP',
            rating: Number.isFinite(parsedScore) && parsedScore > 0 ? parsedScore.toFixed(1) : 'N/A',
            year: parsedYear > 1900 ? parsedYear : 0,
            _yearEstimated: !(parsedYear > 1900),
            seasonsCount: 1,
            episodesCount: category === 'Movie' ? 1 : epNum,
            hasUnknownEpisodeCount: category !== 'Movie' && epNum === 0,
            genres: rawGenres.length > 0 ? rawGenres.slice(0, 6) : ['Anime'],
            synopsis: 'Available to stream on BURG.',
            poster,
            coverExtraLarge: poster || undefined,
            backdrop: poster,
            popularity: 1200,
            section: 'trending',
            episodes: buildStubEpisodes(
              id,
              mainTitle,
              epNum,
              category === 'Movie',
              category === 'Movie' ? 105 : 24,
              'Available to stream on BURG.'
            ),
          };
        });
      if (mapped.length > 0) setCachedSourceSearch(cacheKey, mapped);
      return mapped;
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  };

  // Dedicated per-source search routes for isolated speed & parallel streaming
  app.get('/api/search/anilist', async (req: Request, res: Response) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const genre = typeof req.query.genre === 'string' ? req.query.genre.trim() : 'All';
    if (!query && (!genre || genre === 'All')) {
      res.json({ source: 'AniList', results: [] });
      return;
    }
    const results = await searchAniListServer(query, genre);
    res.setHeader('Cache-Control', 'public, max-age=120');
    res.json({ source: 'AniList', results });
  });

  app.get('/api/search/mal', async (req: Request, res: Response) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!query) {
      res.json({ source: 'MyAnimeList', jikanLive: false, results: [] });
      return;
    }
    const bundle = await searchMalJikanServer(query);
    const cleaned = bundle.rows.map((row) => {
      const copy = { ...row };
      delete copy._yearEstimated;
      return copy;
    });
    res.setHeader('Cache-Control', 'public, max-age=120');
    res.json({
      source: bundle.jikanLive ? 'MyAnimeList · Jikan' : 'MyAnimeList',
      jikanLive: bundle.jikanLive,
      results: cleaned,
    });
  });

  app.get('/api/search/kitsu', async (req: Request, res: Response) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const genre = typeof req.query.genre === 'string' ? req.query.genre.trim() : 'All';
    if (!query && (!genre || genre === 'All')) {
      res.json({ source: 'Kitsu', results: [] });
      return;
    }
    const results = (await searchKitsuServer(query, genre)).map((row) => {
      const copy = { ...row };
      delete copy._yearEstimated;
      return copy;
    });
    res.setHeader('Cache-Control', 'public, max-age=120');
    res.json({ source: 'Kitsu', results });
  });

  app.get('/api/search/anipm', async (req: Request, res: Response) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!query) {
      res.json({ source: 'AniPM', results: [] });
      return;
    }
    const results = (await searchAniPmServer(query)).map((row) => {
      const copy = { ...row };
      delete copy._yearEstimated;
      return copy;
    });
    res.setHeader('Cache-Control', 'public, max-age=120');
    res.json({ source: 'AniPM', results });
  });

  // Dedicated server-cached schedule sync routes (Kitsu & Jikan)
  app.get('/api/sync/kitsu/schedule', async (_req: Request, res: Response) => {
    const cacheKey = 'sync:kitsu:schedule';
    const cached = getCachedSourceSearch<{ pages: Array<{ data: unknown[]; included: unknown[] }> }>(cacheKey);
    if (cached) {
      res.setHeader('Cache-Control', 'public, max-age=180');
      res.json(cached);
      return;
    }
    const offsets = [0, 20];
    const pageResults = await Promise.allSettled(
      offsets.map(async (offset) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3500);
        try {
          const upstream = await fetch(
            `https://kitsu.io/api/edge/anime?filter[status]=current&sort=-userCount&page[limit]=20&page[offset]=${offset}&include=mappings`,
            {
              headers: { Accept: 'application/vnd.api+json, application/json' },
              signal: controller.signal,
            }
          );
          if (!upstream.ok) return { data: [], included: [] };
          const json = (await upstream.json()) as { data?: unknown[]; included?: unknown[] };
          return {
            data: Array.isArray(json.data) ? json.data : [],
            included: Array.isArray(json.included) ? json.included : [],
          };
        } finally {
          clearTimeout(timer);
        }
      })
    );
    const pages = pageResults
      .filter((r): r is PromiseFulfilledResult<{ data: unknown[]; included: unknown[] }> => r.status === 'fulfilled')
      .map((r) => r.value)
      .filter((p) => p.data.length > 0);
    const payload = { source: 'Kitsu', pages };
    if (pages.length > 0) setCachedSourceSearch(cacheKey, payload, 180_000);
    res.setHeader('Cache-Control', 'public, max-age=180');
    res.json(payload);
  });

  app.get('/api/sync/jikan/schedule', async (_req: Request, res: Response) => {
    const cacheKey = 'sync:jikan:schedule';
    const cached = getCachedSourceSearch<{ source: string; data: unknown[] }>(cacheKey);
    if (cached) {
      res.setHeader('Cache-Control', 'public, max-age=180');
      res.json(cached);
      return;
    }
    if (Date.now() < jikanSearchCooldownUntil) {
      res.json({ source: 'Jikan', data: [] });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const upstream = await fetch('https://api.jikan.moe/v4/schedules?sfw=true&limit=25', {
        headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; BURG/1.0)' },
        signal: controller.signal,
      });
      if (!upstream.ok) {
        if (upstream.status >= 500 || upstream.status === 429) {
          jikanSearchCooldownUntil = Date.now() + 60_000;
        }
        res.json({ source: 'Jikan', data: [] });
        return;
      }
      const json = (await upstream.json()) as { data?: unknown[] };
      const rows = Array.isArray(json.data) ? json.data : [];
      const payload = { source: 'Jikan', data: rows };
      if (rows.length > 0) setCachedSourceSearch(cacheKey, payload, 180_000);
      res.setHeader('Cache-Control', 'public, max-age=180');
      res.json(payload);
    } catch {
      res.json({ source: 'Jikan', data: [] });
    } finally {
      clearTimeout(timer);
    }
  });

  // Unified high-speed cached sync endpoints (Edge-cached on Vercel + stale-fallback + in-flight dedupe)
  const syncStaleStore = new Map<string, { freshUntil: number; staleUntil: number; payload: unknown }>();
  const syncInFlight = new Map<string, Promise<unknown>>();

  const LEAN_SYNC_MEDIA_FIELDS = `
    id
    idMal
    title {
      romaji
      english
      native
    }
    coverImage {
      extraLarge
      large
    }
    bannerImage
    averageScore
    popularity
    genres
    tags {
      name
      rank
    }
    seasonYear
    startDate {
      year
    }
    description(asHtml: false)
    episodes
    status
    nextAiringEpisode {
      episode
    }
    duration
    format
    countryOfOrigin
    synonyms
  `;

  async function runServerAniListGraphQL<T>(
    query: string,
    variables: Record<string, unknown> = {},
    timeoutMs = 4500
  ): Promise<T | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const upstream = await fetch(ANILIST_GRAPHQL_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ query, variables }),
        signal: controller.signal,
      });
      if (!upstream.ok) return null;
      const json = (await upstream.json().catch(() => null)) as { data?: T } | null;
      return json?.data ?? null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function runDeduplicatedSync<T>(
    key: string,
    freshTtlMs: number,
    staleTtlMs: number,
    fetcher: () => Promise<T | null>
  ): Promise<T | null> {
    const now = Date.now();
    const cached = syncStaleStore.get(key);
    if (cached && cached.freshUntil > now) {
      return cached.payload as T;
    }

    const pending = syncInFlight.get(key);
    if (pending) {
      return (await pending) as T | null;
    }

    const task = (async () => {
      try {
        const result = await fetcher();
        if (result !== null) {
          if (syncStaleStore.size > 60) syncStaleStore.clear();
          syncStaleStore.set(key, {
            freshUntil: Date.now() + freshTtlMs,
            staleUntil: Date.now() + staleTtlMs,
            payload: result,
          });
          return result;
        }
        if (cached && cached.staleUntil > Date.now()) {
          return cached.payload as T;
        }
        return null;
      } catch {
        if (cached && cached.staleUntil > Date.now()) {
          return cached.payload as T;
        }
        return null;
      } finally {
        syncInFlight.delete(key);
      }
    })();

    syncInFlight.set(key, task);
    return task;
  }

  app.get('/api/sync/home-shelves', async (req: Request, res: Response) => {
    const rawCategory = typeof req.query.category === 'string' ? req.query.category.trim() : 'Series';
    const category = rawCategory === 'Movie' ? 'Movie' : 'Series';
    const formats = category === 'Movie' ? ['MOVIE'] : ['TV', 'ONA'];
    const minTopPop = category === 'Movie' ? 1500 : 3000;

    const payload = await runDeduplicatedSync(
      `sync:home-shelves:v2:${category}`,
      3 * 60_000,
      30 * 60_000,
      async () => {
        const query = `
          query ($formats: [MediaFormat], $minTopPop: Int) {
            trending: Page(page: 1, perPage: 20) {
              media(sort: TRENDING_DESC, type: ANIME, format_in: $formats, status_in: [RELEASING, FINISHED], isAdult: false) {
                ${LEAN_SYNC_MEDIA_FIELDS}
              }
            }
            recentlyAdded: Page(page: 1, perPage: 20) {
              media(sort: [START_DATE_DESC, ID_DESC], type: ANIME, format_in: $formats, status_in: [RELEASING, FINISHED], isAdult: false) {
                ${LEAN_SYNC_MEDIA_FIELDS}
              }
            }
            popular: Page(page: 1, perPage: 20) {
              media(sort: POPULARITY_DESC, type: ANIME, format_in: $formats, status_in: [RELEASING, FINISHED], isAdult: false) {
                ${LEAN_SYNC_MEDIA_FIELDS}
              }
            }
            top: Page(page: 1, perPage: 20) {
              media(sort: SCORE_DESC, type: ANIME, format_in: $formats, status_in: [RELEASING, FINISHED], popularity_greater: $minTopPop, isAdult: false) {
                ${LEAN_SYNC_MEDIA_FIELDS}
              }
            }
            action: Page(page: 1, perPage: 20) {
              media(sort: POPULARITY_DESC, type: ANIME, format_in: $formats, status_in: [RELEASING, FINISHED], genre: "Action", isAdult: false) {
                ${LEAN_SYNC_MEDIA_FIELDS}
              }
            }
          }
        `;
        const data = await runServerAniListGraphQL<{
          trending?: { media?: unknown[] };
          recentlyAdded?: { media?: unknown[] };
          popular?: { media?: unknown[] };
          top?: { media?: unknown[] };
          action?: { media?: unknown[] };
        }>(query, { formats, minTopPop }, 4500);

        if (!data?.trending?.media?.length) return null;
        return {
          source: 'AniList',
          trending: data.trending.media ?? [],
          recentlyAdded: data.recentlyAdded?.media ?? [],
          popular: data.popular?.media ?? [],
          top: data.top?.media ?? [],
          action: data.action?.media ?? [],
        };
      }
    );

    if (!payload) {
      res.status(503).json({ error: 'Home shelves upstream temporarily unavailable' });
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=180, stale-while-revalidate=600');
    res.json(payload);
  });

  app.get('/api/sync/live-episodes', async (_req: Request, res: Response) => {
    const payload = await runDeduplicatedSync(
      'sync:live-episodes',
      2 * 60_000,
      15 * 60_000,
      async () => {
        const nowSeconds = Math.floor(Date.now() / 1000);
        const query = `
          query ($now: Int) {
            recentlyAired: Page(page: 1, perPage: 20) {
              airingSchedules(sort: TIME_DESC, airingAt_lesser: $now) {
                id
                airingAt
                timeUntilAiring
                episode
                media {
                  isAdult
                  ${LEAN_SYNC_MEDIA_FIELDS}
                }
              }
            }
            airingSoon: Page(page: 1, perPage: 10) {
              airingSchedules(sort: TIME, airingAt_greater: $now) {
                id
                airingAt
                timeUntilAiring
                episode
                media {
                  isAdult
                  ${LEAN_SYNC_MEDIA_FIELDS}
                }
              }
            }
          }
        `;
        const data = await runServerAniListGraphQL<{
          recentlyAired?: { airingSchedules?: unknown[] };
          airingSoon?: { airingSchedules?: unknown[] };
        }>(query, { now: nowSeconds }, 4200);
        if (!data) return null;
        return {
          source: 'AniList',
          recentlyAired: data.recentlyAired?.airingSchedules ?? [],
          airingSoon: data.airingSoon?.airingSchedules ?? [],
        };
      }
    );

    if (!payload) {
      res.status(503).json({ error: 'Live episodes upstream temporarily unavailable' });
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=120, stale-while-revalidate=300');
    res.json(payload);
  });

  app.get('/api/sync/catalogue', async (_req: Request, res: Response) => {
    const payload = await runDeduplicatedSync(
      'sync:catalogue:v2:top300',
      15 * 60_000,
      6 * 60 * 60_000,
      async () => {
        const query = `
          query ($page: Int, $perPage: Int) {
            Page(page: $page, perPage: $perPage) {
              media(type: ANIME, format_in: [TV, TV_SHORT, MOVIE, OVA, ONA, SPECIAL], status_in: [RELEASING, FINISHED], sort: POPULARITY_DESC, isAdult: false) {
                ${LEAN_SYNC_MEDIA_FIELDS}
              }
            }
          }
        `;
        const pages = [1, 2, 3, 4, 5, 6];
        const settled = await Promise.allSettled(
          pages.map((page) =>
            runServerAniListGraphQL<{
              Page?: { media?: Array<Record<string, unknown>> };
            }>(query, { page, perPage: 50 }, 4500)
          )
        );
        const deduped: Array<Record<string, unknown>> = [];
        const seenIds = new Set<number>();
        for (const outcome of settled) {
          if (outcome.status !== 'fulfilled' || !outcome.value?.Page?.media) continue;
          for (const entry of outcome.value.Page.media) {
            const numId = Number(entry.id);
            if (!numId || seenIds.has(numId)) continue;
            seenIds.add(numId);
            deduped.push(entry);
          }
        }
        if (deduped.length === 0) return null;
        return {
          source: 'AniList',
          mediaList: deduped,
        };
      }
    );

    if (!payload) {
      res.status(503).json({ error: 'Catalogue upstream temporarily unavailable' });
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=180, s-maxage=600, stale-while-revalidate=3600');
    res.json(payload);
  });

  app.get('/api/sync/schedule', async (_req: Request, res: Response) => {
    const payload = await runDeduplicatedSync(
      'sync:unified:schedule',
      3 * 60_000,
      30 * 60_000,
      async () => {
        const now = new Date();
        const day = now.getDay();
        const diffToMonday = day === 0 ? -6 : 1 - day;
        const monday = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate() + diffToMonday,
          0,
          0,
          0,
          0
        );
        const startSec = Math.floor(monday.getTime() / 1000) - 86400;
        const endSec = startSec + 9 * 86400;

        const scheduleQuery = `
          query ($page: Int, $start: Int, $end: Int) {
            Page(page: $page, perPage: 50) {
              airingSchedules(airingAt_greater: $start, airingAt_lesser: $end, sort: TIME) {
                id
                airingAt
                timeUntilAiring
                episode
                media {
                  isAdult
                  ${LEAN_SYNC_MEDIA_FIELDS}
                }
              }
            }
          }
        `;

        const [aniPagesOutcome, kitsuPagesOutcome, jikanOutcome] = await Promise.allSettled([
          Promise.allSettled([1, 2, 3].map((page) =>
            runServerAniListGraphQL<{
              Page?: { airingSchedules?: unknown[] };
            }>(scheduleQuery, { page, start: startSec, end: endSec }, 3500)
          )),
          Promise.allSettled([0, 20].map(async (offset) => {
            const c = new AbortController();
            const t = setTimeout(() => c.abort(), 3200);
            try {
              const r = await fetch(
                `https://kitsu.io/api/edge/anime?filter[status]=current&sort=-userCount&page[limit]=20&page[offset]=${offset}&include=mappings`,
                {
                  headers: { Accept: 'application/vnd.api+json, application/json' },
                  signal: c.signal,
                }
              );
              if (!r.ok) return { data: [], included: [] };
              const j = (await r.json()) as { data?: unknown[]; included?: unknown[] };
              return {
                data: Array.isArray(j.data) ? j.data : [],
                included: Array.isArray(j.included) ? j.included : [],
              };
            } finally {
              clearTimeout(t);
            }
          })),
          (async () => {
            if (Date.now() < jikanSearchCooldownUntil) return [];
            const c = new AbortController();
            const t = setTimeout(() => c.abort(), 2800);
            try {
              const r = await fetch('https://api.jikan.moe/v4/schedules?sfw=true&limit=25', {
                headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; BURG/1.0)' },
                signal: c.signal,
              });
              if (!r.ok) {
                if (r.status >= 500 || r.status === 429) {
                  jikanSearchCooldownUntil = Date.now() + 60_000;
                }
                return [];
              }
              const j = (await r.json()) as { data?: unknown[] };
              return Array.isArray(j.data) ? j.data : [];
            } catch {
              return [];
            } finally {
              clearTimeout(t);
            }
          })(),
        ]);

        const anilistSchedules: unknown[] = [];
        if (aniPagesOutcome.status === 'fulfilled') {
          for (const p of aniPagesOutcome.value) {
            if (p.status === 'fulfilled' && Array.isArray(p.value?.Page?.airingSchedules)) {
              anilistSchedules.push(...p.value.Page.airingSchedules);
            }
          }
        }

        const kitsuPages: Array<{ data: unknown[]; included: unknown[] }> = [];
        if (kitsuPagesOutcome.status === 'fulfilled') {
          for (const p of kitsuPagesOutcome.value) {
            if (p.status === 'fulfilled' && p.value.data.length > 0) {
              kitsuPages.push(p.value);
            }
          }
        }

        const jikanRows = jikanOutcome.status === 'fulfilled' ? jikanOutcome.value : [];
        if (anilistSchedules.length === 0 && kitsuPages.length === 0 && jikanRows.length === 0) {
          return null;
        }

        return {
          anilistSchedules,
          kitsuPages,
          jikanRows,
        };
      }
    );

    if (!payload) {
      res.status(503).json({ error: 'Schedule upstream temporarily unavailable' });
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=180, stale-while-revalidate=600');
    res.json(payload);
  });

  app.get('/api/anime/search', async (req: Request, res: Response) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const genre = typeof req.query.genre === 'string' ? req.query.genre.trim() : 'All';
    if (!query && (!genre || genre === 'All')) {
      res.json({ results: [], sourcesUsed: [] });
      return;
    }

    const cacheKey = `${query.toLowerCase()}::${genre.toLowerCase()}`;
    const cached = multiApiSearchCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json({ results: cached.results, sourcesUsed: cached.sourcesUsed });
      return;
    }

    const [aniResults, malBundle, kitsuResults, aniPmResults] = await Promise.all([
      searchAniListServer(query, genre),
      searchMalJikanServer(query),
      searchKitsuServer(query, genre),
      searchAniPmServer(query),
    ]);

    const malResults = malBundle.rows;
    const sourcesUsed: string[] = [];
    if (aniResults.length > 0) sourcesUsed.push('AniList');
    if (malResults.length > 0) sourcesUsed.push(malBundle.jikanLive ? 'MyAnimeList · Jikan' : 'MyAnimeList');
    if (kitsuResults.length > 0) sourcesUsed.push('Kitsu');
    if (aniPmResults.length > 0) sourcesUsed.push('AniPM');

    const merged: Record<string, unknown>[] = [];
    const seenById = new Map<string, Record<string, unknown>>();
    const seenByMalId = new Map<number, Record<string, unknown>>();
    const seenByTitleYear = new Map<string, Record<string, unknown>>();
    const seenByTitle = new Map<string, Record<string, unknown>>();

    const enrichExistingItem = (target: Record<string, unknown>, incoming: Record<string, unknown>) => {
      if (!target.malId && incoming.malId) target.malId = incoming.malId;
      if (!target.englishTitle && incoming.englishTitle) target.englishTitle = incoming.englishTitle;
      if (!target.poster && incoming.poster) {
        target.poster = incoming.poster;
        target.coverExtraLarge = incoming.coverExtraLarge || incoming.poster;
        target.backdrop = target.backdrop || incoming.backdrop || incoming.poster;
      }
      if ((target.rating === 'N/A' || !target.rating) && incoming.rating && incoming.rating !== 'N/A') {
        target.rating = incoming.rating;
      }
      if (target._yearEstimated && !incoming._yearEstimated && Number(incoming.year) > 1900) {
        target.year = incoming.year;
        target._yearEstimated = false;
      }
      if (Number(target.episodesCount || 0) === 0 && Number(incoming.episodesCount || 0) > 0) {
        target.episodesCount = incoming.episodesCount;
        target.hasUnknownEpisodeCount = false;
      }
      const existingGenres = Array.isArray(target.genres) ? (target.genres as string[]) : [];
      const incomingGenres = Array.isArray(incoming.genres) ? (incoming.genres as string[]) : [];
      const combinedGenres = Array.from(
        new Set([...existingGenres, ...incomingGenres].filter((g) => g && g !== 'Anime'))
      );
      if (combinedGenres.length > 0) {
        target.genres = combinedGenres.slice(0, 6);
      }
      const existingSyns = Array.isArray(target.synonyms) ? (target.synonyms as string[]) : [];
      const incomingSyns = Array.isArray(incoming.synonyms) ? (incoming.synonyms as string[]) : [];
      if (incomingSyns.length > 0) {
        target.synonyms = Array.from(new Set([...existingSyns, ...incomingSyns]));
      }
    };

    const registerItem = (rawItem: Record<string, unknown>) => {
      const item = { ...rawItem };
      const rawId = String(item.id || '');
      const id = /^\d+$/.test(rawId) ? `anilist-${rawId}` : rawId;
      item.id = id;
      const malId = Number(item.malId);
      const numYear = Number(item.year) || 0;
      const year = numYear > 1900 && !item._yearEstimated ? String(numYear) : '';
      const cat = String(item.category || 'Series');
      const tKey = normalizeTitleKey(String(item.title || ''));
      const engKey = normalizeTitleKey(String(item.englishTitle || ''));
      const tYearKey = tKey && year ? `${tKey}::${year}::${cat}` : '';
      const engYearKey = engKey && year ? `${engKey}::${year}::${cat}` : '';
      const tCatKey = tKey ? `${tKey}::${cat}` : '';
      const engCatKey = engKey ? `${engKey}::${cat}` : '';

      const dup =
        (id ? seenById.get(id) : undefined) ||
        (malId > 0 ? seenByMalId.get(malId) : undefined) ||
        (tYearKey ? seenByTitleYear.get(tYearKey) : undefined) ||
        (engYearKey ? seenByTitleYear.get(engYearKey) : undefined) ||
        (Boolean(item._yearEstimated || !year) && tCatKey ? seenByTitle.get(tCatKey) : undefined) ||
        (Boolean(item._yearEstimated || !year) && engCatKey ? seenByTitle.get(engCatKey) : undefined);

      if (dup) {
        enrichExistingItem(dup, item);
        return;
      }

      if (id) seenById.set(id, item);
      if (malId > 0) seenByMalId.set(malId, item);
      if (tYearKey) seenByTitleYear.set(tYearKey, item);
      if (engYearKey) seenByTitleYear.set(engYearKey, item);
      if (tCatKey && !seenByTitle.has(tCatKey)) seenByTitle.set(tCatKey, item);
      if (engCatKey && !seenByTitle.has(engCatKey)) seenByTitle.set(engCatKey, item);
      merged.push(item);
    };

    // Priority order: AniList -> MyAnimeList/Jikan -> Kitsu -> AniPM
    for (const item of aniResults) registerItem(item);
    for (const item of malResults) registerItem(item);
    for (const item of kitsuResults) registerItem(item);
    for (const item of aniPmResults) registerItem(item);

    for (const item of merged) {
      delete item._yearEstimated;
    }

    const matchesGenreFilter = (item: Record<string, unknown>, requestedGenre: string) => {
      if (!requestedGenre || requestedGenre === 'All') return true;
      const gLower = requestedGenre.toLowerCase();
      const aliases =
        gLower === 'time travel'
          ? ['time travel', 'time manipulation']
          : gLower === 'game'
            ? ['game', 'video games', 'virtual world', 'board game']
            : gLower === 'suspense'
              ? ['suspense', 'thriller', 'mystery']
              : [gLower];
      const genres = Array.isArray(item.genres) ? (item.genres as string[]) : [];
      return genres.some((g) => {
        const lower = g.toLowerCase();
        return aliases.some((alias) => lower.includes(alias));
      });
    };

    const filtered =
      genre && genre !== 'All'
        ? merged.filter((item) => matchesGenreFilter(item, genre))
        : merged;

    if (filtered.length > 0) {
      if (multiApiSearchCache.size > 250) {
        multiApiSearchCache.clear();
      }
      multiApiSearchCache.set(cacheKey, {
        expiresAt: Date.now() + 5 * 60_000,
        results: filtered,
        sourcesUsed,
      });
    }

    res.json({ results: filtered, sourcesUsed });
  });

  const animeDetailsCache = new Map<string, { expiresAt: number; payload: Record<string, unknown> }>();

  app.get('/api/anime/details', async (req: Request, res: Response) => {
    const rawId = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    const rawTitle = typeof req.query.title === 'string' ? req.query.title.trim() : '';
    const rawMalId = Number(req.query.malId || 0);
    const cacheKey = `${rawId.toLowerCase()}::${rawMalId}::${rawTitle.toLowerCase()}`;

    const cached = animeDetailsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }

    const parsedAniIdMatch = rawId.match(/^(?:anilist-)?(\d+)$/i);
    const parsedMalMatch = rawId.match(/^mal-(\d+)$/i);
    const parsedKitsuMatch = rawId.match(/^kitsu-(\d+)$/i);
    let aniListId = parsedAniIdMatch ? Number(parsedAniIdMatch[1]) : 0;
    let malId = rawMalId > 0 ? Math.floor(rawMalId) : parsedMalMatch ? Number(parsedMalMatch[1]) : 0;
    const kitsuIdHint = parsedKitsuMatch ? parsedKitsuMatch[1] : '';

    if (!aniListId && !malId && !kitsuIdHint && !rawTitle) {
      res.status(400).json({ error: 'id, malId, or title is required' });
      return;
    }

    const fetchAniListFull = async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const fields = `
          id
          idMal
          title { romaji english native }
          coverImage { extraLarge large }
          bannerImage
          averageScore
          popularity
          episodes
          status
          nextAiringEpisode { episode }
          duration
          format
          countryOfOrigin
          synonyms
          seasonYear
          startDate { year }
          description(asHtml: false)
          genres
          streamingEpisodes { title thumbnail }
        `;
        let gql = '';
        let variables: Record<string, unknown> = {};
        if (aniListId > 0) {
          gql = `query ($id: Int) { Media(id: $id, type: ANIME) { ${fields} } }`;
          variables = { id: aniListId };
        } else if (malId > 0) {
          gql = `query ($idMal: Int) { Media(idMal: $idMal, type: ANIME) { ${fields} } }`;
          variables = { idMal: malId };
        } else if (rawTitle) {
          gql = `query ($search: String) { Page(page: 1, perPage: 5) { media(search: $search, type: ANIME, isAdult: false, sort: [SEARCH_MATCH, POPULARITY_DESC]) { ${fields} } } }`;
          variables = { search: rawTitle };
        } else {
          return null;
        }
        const r = await fetch(ANILIST_GRAPHQL_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ query: gql, variables }),
          signal: controller.signal,
        });
        if (!r.ok) return null;
        const json = (await r.json()) as {
          data?: { Media?: Record<string, unknown> | null; Page?: { media?: Array<Record<string, unknown>> } };
        };
        if (json.data?.Media) return json.data.Media;
        const candidates = json.data?.Page?.media ?? [];
        if (candidates.length === 0) return null;
        if (!rawTitle) return candidates[0];
        let best: Record<string, unknown> | null = null;
        let bestScore = 0;
        for (const c of candidates) {
          const tObj = (c.title || {}) as { english?: string; romaji?: string; native?: string };
          const score = Math.max(
            titleDiceSimilarity(rawTitle, tObj.english),
            titleDiceSimilarity(rawTitle, tObj.romaji),
            titleDiceSimilarity(rawTitle, tObj.native)
          );
          if (score > bestScore) {
            bestScore = score;
            best = c;
          }
        }
        return bestScore >= 0.55 ? best : null;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    };

    const aniMedia = await fetchAniListFull();
    if (aniMedia && Number(aniMedia.idMal) > 0 && !malId) {
      malId = Number(aniMedia.idMal);
    }
    if (aniMedia && Number(aniMedia.id) > 0 && !aniListId) {
      aniListId = Number(aniMedia.id);
    }

    const aniTitleObj = (aniMedia?.title || {}) as { english?: string; romaji?: string; native?: string };
    const effectiveTitle = String(
      aniTitleObj.english || aniTitleObj.romaji || rawTitle || ''
    ).trim();
    const effectiveAltTitle = String(aniTitleObj.romaji || aniTitleObj.english || '').trim();

    const fetchJikanFullAndEpisodes = async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        let resolvedMalId = malId;
        let animeRow: Record<string, unknown> | null = null;
        if (resolvedMalId > 0) {
          const r = await fetch(`https://api.jikan.moe/v4/anime/${resolvedMalId}`, {
            headers: { Accept: 'application/json', 'User-Agent': 'BURG/1.0' },
            signal: controller.signal,
          });
          if (r.ok) {
            const j = (await r.json()) as { data?: Record<string, unknown> };
            animeRow = j.data || null;
          }
        } else if (effectiveTitle) {
          const r = await fetch(
            `https://api.jikan.moe/v4/anime?q=${encodeURIComponent(effectiveTitle)}&limit=5`,
            {
              headers: { Accept: 'application/json', 'User-Agent': 'BURG/1.0' },
              signal: controller.signal,
            }
          );
          if (r.ok) {
            const j = (await r.json()) as { data?: Array<Record<string, unknown>> };
            let bestScore = 0;
            for (const row of j.data || []) {
              const s = Math.max(
                titleDiceSimilarity(effectiveTitle, String(row.title_english || '')),
                titleDiceSimilarity(effectiveTitle, String(row.title || '')),
                titleDiceSimilarity(effectiveAltTitle, String(row.title || ''))
              );
              if (s > bestScore) {
                bestScore = s;
                animeRow = row;
              }
            }
            if (bestScore < 0.55) animeRow = null;
            if (animeRow && Number(animeRow.mal_id) > 0) {
              resolvedMalId = Number(animeRow.mal_id);
            }
          }
        }

        let jikanEpisodes: Array<{ mal_id?: number; title?: string; aired?: string | null; filler?: boolean }> = [];
        if (resolvedMalId > 0) {
          const epRes = await fetch(
            `https://api.jikan.moe/v4/anime/${resolvedMalId}/episodes?page=1`,
            {
              headers: { Accept: 'application/json', 'User-Agent': 'BURG/1.0' },
              signal: controller.signal,
            }
          );
          if (epRes.ok) {
            const epJson = (await epRes.json()) as {
              data?: Array<{ mal_id?: number; title?: string; aired?: string | null; filler?: boolean }>;
            };
            jikanEpisodes = Array.isArray(epJson.data) ? epJson.data : [];
          }
        }
        return { animeRow, jikanEpisodes };
      } catch {
        return { animeRow: null, jikanEpisodes: [] };
      } finally {
        clearTimeout(timer);
      }
    };

    const fetchKitsuFullAndEpisodes = async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        let kitsuRec: Record<string, unknown> | null = null;
        if (kitsuIdHint) {
          const r = await fetch(`https://kitsu.io/api/edge/anime/${encodeURIComponent(kitsuIdHint)}`, {
            headers: { Accept: 'application/vnd.api+json' },
            signal: controller.signal,
          });
          if (r.ok) {
            const j = (await r.json()) as { data?: Record<string, unknown> };
            kitsuRec = j.data || null;
          }
        } else if (effectiveTitle) {
          const r = await fetch(
            `https://kitsu.io/api/edge/anime?filter[text]=${encodeURIComponent(effectiveTitle)}&page[limit]=6`,
            {
              headers: { Accept: 'application/vnd.api+json' },
              signal: controller.signal,
            }
          );
          if (r.ok) {
            const j = (await r.json()) as { data?: Array<Record<string, unknown>> };
            let bestScore = 0;
            for (const row of j.data || []) {
              const attr = (row.attributes || {}) as {
                canonicalTitle?: string;
                titles?: { en?: string; en_jp?: string };
              };
              const s = Math.max(
                titleDiceSimilarity(effectiveTitle, attr.canonicalTitle),
                titleDiceSimilarity(effectiveTitle, attr.titles?.en),
                titleDiceSimilarity(effectiveTitle, attr.titles?.en_jp),
                titleDiceSimilarity(effectiveAltTitle, attr.titles?.en_jp)
              );
              if (s > bestScore) {
                bestScore = s;
                kitsuRec = row;
              }
            }
            if (bestScore < 0.55) kitsuRec = null;
          }
        }

        const resolvedKitsuId = String(kitsuRec?.id || '');
        let kitsuEpisodes: Array<{ number?: number; canonicalTitle?: string; thumbnail?: string; length?: number }> = [];
        if (resolvedKitsuId) {
          const epRes = await fetch(
            `https://kitsu.io/api/edge/anime/${encodeURIComponent(resolvedKitsuId)}/episodes?page[limit]=20&sort=number`,
            {
              headers: { Accept: 'application/vnd.api+json' },
              signal: controller.signal,
            }
          );
          if (epRes.ok) {
            const epJson = (await epRes.json()) as {
              data?: Array<{
                attributes?: {
                  number?: number;
                  canonicalTitle?: string;
                  titles?: { en_us?: string; en_jp?: string };
                  length?: number;
                  thumbnail?: { large?: string; original?: string; medium?: string };
                };
              }>;
            };
            kitsuEpisodes = (epJson.data || []).map((e) => ({
              number: Number(e.attributes?.number) || 0,
              canonicalTitle:
                e.attributes?.titles?.en_us || e.attributes?.canonicalTitle || e.attributes?.titles?.en_jp,
              thumbnail:
                e.attributes?.thumbnail?.large ||
                e.attributes?.thumbnail?.original ||
                e.attributes?.thumbnail?.medium ||
                '',
              length: Number(e.attributes?.length) || undefined,
            }));
          }
        }
        return { kitsuRec, kitsuEpisodes };
      } catch {
        return { kitsuRec: null, kitsuEpisodes: [] };
      } finally {
        clearTimeout(timer);
      }
    };

    const [jikanData, kitsuData] = await Promise.all([
      fetchJikanFullAndEpisodes(),
      fetchKitsuFullAndEpisodes(),
    ]);

    const jikanRow = jikanData.animeRow as Record<string, unknown> | null;
    const kitsuAttr = ((kitsuData.kitsuRec as { attributes?: Record<string, unknown> } | null)?.attributes ||
      {}) as {
      canonicalTitle?: string;
      titles?: { en?: string; en_jp?: string };
      synopsis?: string;
      averageRating?: string;
      episodeCount?: number | null;
      episodeLength?: number | null;
      subtype?: string;
      startDate?: string;
      posterImage?: { large?: string; original?: string; medium?: string };
      coverImage?: { large?: string; original?: string };
    };

    if (!aniMedia && !jikanRow && !kitsuData.kitsuRec) {
      res.status(404).json({ error: 'Anime details not found across AniList, MAL, or Kitsu' });
      return;
    }

    const format = String(aniMedia?.format || jikanRow?.type || kitsuAttr.subtype || 'TV').toUpperCase();
    const category = format === 'MOVIE' ? 'Movie' : 'Series';

    const mainTitle = String(
      aniTitleObj.english ||
        aniTitleObj.romaji ||
        jikanRow?.title_english ||
        jikanRow?.title ||
        kitsuAttr.titles?.en ||
        kitsuAttr.canonicalTitle ||
        rawTitle ||
        'Untitled Anime'
    ).trim();

    const secondaryTitle = String(
      (aniTitleObj.romaji && aniTitleObj.romaji !== mainTitle ? aniTitleObj.romaji : '') ||
        (jikanRow?.title && String(jikanRow.title) !== mainTitle ? String(jikanRow.title) : '') ||
        (kitsuAttr.titles?.en_jp && kitsuAttr.titles.en_jp !== mainTitle ? kitsuAttr.titles.en_jp : '')
    ).trim();

    const aniCover = (aniMedia?.coverImage || {}) as { extraLarge?: string; large?: string };
    const jikanImages = (jikanRow?.images || {}) as {
      webp?: { large_image_url?: string; image_url?: string };
      jpg?: { large_image_url?: string; image_url?: string };
    };
    const poster = String(
      aniCover.extraLarge ||
        aniCover.large ||
        upgradeMalPosterUrl(
          jikanImages.webp?.large_image_url ||
            jikanImages.jpg?.large_image_url ||
            jikanImages.webp?.image_url ||
            jikanImages.jpg?.image_url
        ) ||
        kitsuAttr.posterImage?.large ||
        kitsuAttr.posterImage?.original ||
        ''
    );
    const backdrop = String(
      aniMedia?.bannerImage || kitsuAttr.coverImage?.large || kitsuAttr.coverImage?.original || poster || ''
    );

    const statusUpper = String(aniMedia?.status || jikanRow?.status || '').toUpperCase();
    const aniPlanned = Number(aniMedia?.episodes) || 0;
    const aniNextEp = Number((aniMedia?.nextAiringEpisode as { episode?: number } | undefined)?.episode) || 0;
    const aniAired = statusUpper === 'RELEASING' && aniNextEp > 1 ? aniNextEp - 1 : 0;
    const jikanTotal = Number(jikanRow?.episodes) || 0;
    const kitsuTotal = Number(kitsuAttr.episodeCount) || 0;
    const streamEpsRaw = Array.isArray(aniMedia?.streamingEpisodes)
      ? (aniMedia?.streamingEpisodes as Array<{ title?: string; thumbnail?: string }>)
      : [];

    const nowMs = Date.now();
    const airedJikanEps = jikanData.jikanEpisodes.filter((e) => {
      if (!e.aired) return true;
      const t = Date.parse(e.aired);
      return Number.isNaN(t) || t <= nowMs;
    });
    const maxAiredFromJikanList = airedJikanEps.reduce(
      (max, ep, idx) => Math.max(max, Number(ep.mal_id) || idx + 1),
      0
    );

    let resolvedEpCount = 1;
    if (category === 'Movie') {
      resolvedEpCount = 1;
    } else if (statusUpper === 'NOT_YET_RELEASED' || /not yet aired/i.test(String(jikanRow?.status || ''))) {
      resolvedEpCount = 0;
    } else if (statusUpper === 'RELEASING' || Boolean(jikanRow?.airing)) {
      const airedCandidate = Math.max(aniAired, maxAiredFromJikanList);
      if (airedCandidate > 0) {
        const cap = aniPlanned || jikanTotal || kitsuTotal || airedCandidate;
        resolvedEpCount = Math.min(cap, airedCandidate);
      } else {
        resolvedEpCount = aniPlanned || jikanTotal || kitsuTotal || streamEpsRaw.length || 1;
      }
    } else {
      resolvedEpCount =
        aniPlanned ||
        jikanTotal ||
        kitsuTotal ||
        maxAiredFromJikanList ||
        streamEpsRaw.length ||
        1;
    }
    resolvedEpCount = Math.max(category === 'Movie' ? 1 : 0, Math.min(resolvedEpCount, 1200));

    const durationMins =
      Number(aniMedia?.duration) ||
      Number(kitsuAttr.episodeLength) ||
      (category === 'Movie' ? 105 : 24);
    const synopsis =
      stripHtmlSummary(aniMedia?.description as string | undefined) ||
      stripHtmlSummary(jikanRow?.synopsis as string | undefined) ||
      stripHtmlSummary(kitsuAttr.synopsis) ||
      'No synopsis available for this title.';

    const streamMap = new Map<number, { title?: string; thumbnail?: string }>();
    streamEpsRaw.forEach((se, idx) => {
      const m = String(se?.title || '').match(/^Episode\s+(\d+)/i);
      const epNum = m ? Number(m[1]) : idx + 1;
      if (epNum > 0 && !streamMap.has(epNum)) {
        streamMap.set(epNum, se);
      }
    });
    const jikanEpMap = new Map<number, { title?: string; filler?: boolean }>();
    jikanData.jikanEpisodes.forEach((je, idx) => {
      const epNum = Number(je.mal_id) || idx + 1;
      if (epNum > 0 && !jikanEpMap.has(epNum)) {
        jikanEpMap.set(epNum, { title: je.title });
      }
    });
    const kitsuEpMap = new Map<number, { title?: string; thumbnail?: string; length?: number }>();
    kitsuData.kitsuEpisodes.forEach((ke) => {
      if (ke.number && ke.number > 0 && !kitsuEpMap.has(ke.number)) {
        kitsuEpMap.set(ke.number, {
          title: ke.canonicalTitle,
          thumbnail: ke.thumbnail,
          length: ke.length,
        });
      }
    });

    const canonicalId = aniListId
      ? `anilist-${aniListId}`
      : malId
        ? `mal-${malId}`
        : rawId || `kitsu-${kitsuData.kitsuRec?.id || Date.now()}`;

    const episodes = Array.from({ length: resolvedEpCount }, (_, idx) => {
      const epNum = idx + 1;
      const se = streamMap.get(epNum);
      const je = jikanEpMap.get(epNum);
      const ke = kitsuEpMap.get(epNum);
      const cleanStreamTitle = se?.title?.replace(/^Episode\s+\d+\s*[-:]\s*/i, '').trim();
      const epTitle =
        category === 'Movie'
          ? mainTitle
          : je?.title?.trim() || ke?.title?.trim() || cleanStreamTitle || `Episode ${epNum}`;
      const epThumb = ke?.thumbnail || se?.thumbnail || '';
      return {
        id: `${canonicalId}-s1-e${epNum}`,
        season: 1,
        number: epNum,
        title: epTitle,
        durationMinutes: ke?.length || durationMins,
        synopsis,
        thumbnail: epThumb,
        fileSizeMb: (ke?.length || durationMins) * 14,
      };
    });

    const scoreNum =
      Number(aniMedia?.averageScore) > 0
        ? (Number(aniMedia?.averageScore) / 10).toFixed(1)
        : Number(jikanRow?.score) > 0
          ? Number(jikanRow?.score).toFixed(1)
          : Number(kitsuAttr.averageRating) > 0
            ? (Number(kitsuAttr.averageRating) / 10).toFixed(1)
            : 'N/A';

    const payload = {
      id: canonicalId,
      malId: malId || undefined,
      title: mainTitle,
      englishTitle: secondaryTitle || undefined,
      category,
      rating: scoreNum,
      year:
        Number(aniMedia?.seasonYear) ||
        Number((aniMedia?.startDate as { year?: number } | undefined)?.year) ||
        Number(jikanRow?.year) ||
        new Date().getFullYear(),
      seasonsCount: 1,
      episodesCount: resolvedEpCount,
      hasUnknownEpisodeCount: false,
      genres: Array.isArray(aniMedia?.genres) && aniMedia.genres.length > 0
        ? (aniMedia.genres as string[]).slice(0, 8)
        : ['Anime'],
      synopsis,
      poster,
      coverExtraLarge: poster || undefined,
      backdrop,
      popularity: Number(aniMedia?.popularity) || Number(jikanRow?.members) || undefined,
      countryOfOrigin: String(aniMedia?.countryOfOrigin || 'JP'),
      synonyms: Array.isArray(aniMedia?.synonyms) ? (aniMedia.synonyms as string[]) : undefined,
      section: 'trending',
      episodes,
      isLiveAniList: Boolean(aniMedia),
    };

    if (animeDetailsCache.size > 300) animeDetailsCache.clear();
    animeDetailsCache.set(cacheKey, {
      expiresAt: Date.now() + 15 * 60_000,
      payload,
    });
    res.json(payload);
  });

  app.get('/api/subtitles.vtt', (req: Request, res: Response) => {
    const ep = Math.max(1, Number(req.query.episode) || 1);
    const rawLang = String(req.query.lang || 'English').trim().toLowerCase();

    const cueBank: Record<string, string[]> = {
      english: [
        `Episode ${ep} — Stay sharp, the signal flares are rising over the eastern ridge.`,
        'We move on my mark. Leave no one behind in the mist.',
        'Remember the oath we swore under the lanterns.',
        'Hold the line! Dawn is less than three minutes away.',
        'Did you hear that? Something is crossing the valley floor.',
        'Keep your guard up—this sector has no blind spots.',
      ],
      japanese: [
        `第${ep}話 — 気を抜くな、東の尾根に狼煙が上がっている。`,
        '合図で動く。霧の中に誰も残すな。',
        '提灯の下で交わした誓いを忘れるな。',
        '持ちこたえろ！夜明けまであと三分もない。',
        '聞こえたか？谷底を何かが渡っている。',
        '油断するな、この区域に死角はない。',
      ],
      hindi: [
        `एपिसोड ${ep} — सतर्क रहो, पूर्वी पहाड़ी के ऊपर संकेत दिख रहे हैं।`,
        'मेरे इशारे पर आगे बढ़ो। धुंध में किसी को पीछे मत छोड़ना।',
        'लालटेन के नीचे ली गई अपनी कसम याद रखो।',
        'डटे रहो! सुबह होने में तीन मिनट से भी कम समय बचा है।',
        'क्या तुमने सुना? घाटी के नीचे से कोई आ रहा है।',
        'सावधान रहना, इस इलाके में हर तरफ नज़र रखो।',
      ],
      spanish: [
        `Episodio ${ep} — Mantente alerta, las bengalas suben sobre la cresta oriental.`,
        'Nos movemos a mi señal. No dejen a nadie atrás en la niebla.',
        'Recuerda el juramento que hicimos bajo los faroles.',
        '¡Mantengan la línea! Falta menos de tres minutos para el amanecer.',
        '¿Escuchaste eso? Algo está cruzando el fondo del valle.',
        'No bajes la guardia; este sector no tiene puntos ciegos.',
      ],
    };

    const lines = cueBank[rawLang] ?? cueBank.english;
    const fmtTime = (secs: number) => {
      const hrs = Math.floor(secs / 3600);
      const mins = Math.floor((secs % 3600) / 60);
      const rem = secs % 60;
      return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}.000`;
    };

    const vttChunks = ['WEBVTT', ''];
    for (let idx = 0; idx < 180; idx += 1) {
      const startSec = idx === 0 ? 0 : idx * 8;
      const endSec = startSec + 7;
      const line = lines[idx % lines.length];
      vttChunks.push(`${fmtTime(startSec)} --> ${fmtTime(endSec)}`, line, '');
    }

    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=120');
    res.send(vttChunks.join('\n'));
  });

  const resolveStreamPayload = async (
    req: Request,
    overrides?: { animeId?: string; episode?: number; server?: string; audio?: 'sub' | 'dub' }
  ) => {
    const animeId =
      overrides?.animeId ??
      (typeof req.query.animeId === 'string' && req.query.animeId.trim().length > 0
        ? req.query.animeId.trim()
        : typeof req.query.episode === 'string' && req.query.episode.trim().length > 0
          ? req.query.episode.trim()
          : 'default');
    const rawEp = overrides?.episode ?? req.query.episode;
    const parsedNum = Number(rawEp);
    const episodeNum = Number.isFinite(parsedNum) && parsedNum > 0
      ? Math.floor(parsedNum)
      : Math.max(1, Number(String(rawEp ?? '').replace(/\D+/g, '')) || 1);
    const rawServer =
      overrides?.server?.trim().toLowerCase() ??
      (typeof req.query.server === 'string' ? req.query.server.trim().toLowerCase() : 'server1');
    const dohProvider =
      typeof req.query.doh === 'string' && req.query.doh.trim().length > 0
        ? req.query.doh.trim().toLowerCase()
        : 'automatic';

    if (!rawServer || rawServer === 'invalid') {
      return { error: `Unknown server: ${rawServer || 'empty'}`, status: 400 as const };
    }

    const DOH_ENDPOINTS: Record<string, string | null> = {
      automatic: 'https://cloudflare-dns.com/dns-query',
      none: null,
      google: 'https://dns.google/resolve',
      cloudflare: 'https://cloudflare-dns.com/dns-query',
      'cloudflare-security': 'https://security.cloudflare-dns.com/dns-query',
      adguard: 'https://dns.adguard-dns.com/resolve',
      quad9: 'https://dns.quad9.net:5053/dns-query',
      'dns-sb': 'https://doh.dns.sb/dns-query',
    };

    const dohUrl = Object.prototype.hasOwnProperty.call(DOH_ENDPOINTS, dohProvider)
      ? DOH_ENDPOINTS[dohProvider]
      : DOH_ENDPOINTS.automatic;

    if (dohUrl) {
      const lastWarmedAt = dohWarmCache.get(dohUrl) ?? 0;
      if (Date.now() - lastWarmedAt > 300_000) {
        dohWarmCache.set(dohUrl, Date.now());
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 700);
        void fetch(`${dohUrl}?name=storage.googleapis.com&type=A`, {
          headers: { Accept: 'application/dns-json' },
          signal: controller.signal,
        })
          .catch(() => {})
          .finally(() => clearTimeout(timeout));
      }
    }

    const normalizedServer =
      rawServer === 'server-1'
        ? 'server1'
        : rawServer === 'server-2'
          ? 'server2'
          : rawServer === 'server-3'
            ? 'server3'
            : rawServer;

    const BUCKET_BASE = 'https://storage.googleapis.com/gtv-videos-bucket/sample';
    const videoCatalog = [
      `${BUCKET_BASE}/ForBiggerBlazes.mp4`,
      `${BUCKET_BASE}/ForBiggerEscapes.mp4`,
      `${BUCKET_BASE}/ForBiggerFun.mp4`,
      `${BUCKET_BASE}/ForBiggerJoy.mp4`,
      `${BUCKET_BASE}/ForBiggerMeltdowns.mp4`,
      `${BUCKET_BASE}/WeAreGoingOnBullrun.mp4`,
      `${BUCKET_BASE}/SubaruOutbackOnStreetAndDirt.mp4`,
      `${BUCKET_BASE}/BigBuckBunny.mp4`,
      `${BUCKET_BASE}/ElephantsDream.mp4`,
      `${BUCKET_BASE}/Sintel.mp4`,
      `${BUCKET_BASE}/TearsOfSteel.mp4`,
    ];

    const subLang =
      typeof req.query.subLang === 'string' && req.query.subLang.trim().length > 0
        ? req.query.subLang.trim()
        : 'English';

    const ANILIST_SLUG_FALLBACKS: Record<string, string> = {
      'naruto-shippuden': '1735',
      'one-piece': '21',
      'demon-slayer': '101922',
      naruto: '20',
      'attack-on-titan': '16498',
      'jujutsu-kaisen': '113415',
      'solo-leveling': '151807',
      'blue-lock': '137822',
      haikyu: '20464',
      haikyuu: '20464',
      'chainsaw-man': '127230',
      dandadan: '171018',
    };

    const titleHintQuery = {
      title: typeof req.query.title === 'string' ? req.query.title.trim() : undefined,
      englishTitle:
        typeof req.query.englishTitle === 'string' ? req.query.englishTitle.trim() : undefined,
      countryOfOrigin:
        typeof req.query.origin === 'string' ? req.query.origin.trim().toUpperCase() : undefined,
      category: typeof req.query.category === 'string' ? req.query.category.trim() : undefined,
    };

    const explicitAnimeParam =
      overrides?.animeId?.trim() ??
      (typeof req.query.animeId === 'string' ? req.query.animeId.trim() : '');
    const aniMatch = explicitAnimeParam.match(/^(?:anilist-)?(\d+)$/i);
    let resolvedAniListId = aniMatch
      ? aniMatch[1]
      : ANILIST_SLUG_FALLBACKS[explicitAnimeParam.toLowerCase()] || '';

    if (!resolvedAniListId && explicitAnimeParam) {
      resolvedAniListId = await resolveExternalAnimeToAniListId(
        explicitAnimeParam,
        titleHintQuery
      );
    }

    const audioMode: 'sub' | 'dub' =
      overrides?.audio ??
      (typeof req.query.audio === 'string' && req.query.audio.toLowerCase().includes('dub')
        ? 'dub'
        : 'sub');

    const requestedAudioTrackId =
      typeof req.query.audioTrackId === 'string' ? req.query.audioTrackId.trim() : '';
    const requestedAudioName =
      typeof req.query.audioName === 'string' ? req.query.audioName.trim() : '';
    const requestedPreferredAudio =
      typeof req.query.preferredAudio === 'string' ? req.query.preferredAudio.trim() : '';

    const isHiAnimeServerRequest =
      normalizedServer === 'hianime-server' ||
      normalizedServer === 'hianime' ||
      normalizedServer === 'server2' ||
      normalizedServer === 'server-2' ||
      normalizedServer === 'burg server 2' ||
      normalizedServer.includes('hianime');

    if (isHiAnimeServerRequest) {
      const targetId = resolvedAniListId || animeId;
      const hiCacheKey = ['hianime-server', targetId, episodeNum, audioMode, dohProvider].join(':');
      const cachedHi = resolvedWatchCache.get(hiCacheKey);
      if (cachedHi && cachedHi.expiresAt > Date.now()) {
        return cachedHi.result;
      }

      const existingHi = inflightWatchResolve.get(hiCacheKey);
      if (existingHi) {
        return existingHi;
      }

      const hiPromise = (async () => {
        try {
          let actualAudioMode: 'sub' | 'dub' = audioMode;
          let dubConfirmedUnavailable = false;
          let extResult = await resolveExternalHiAnimeStream({
            anilistId: targetId,
            episodeNumber: episodeNum,
            audioMode,
            titleHint: titleHintQuery,
          });

          if (!extResult && audioMode === 'dub') {
            // Try Anivexa dub nodes before falling back to sub
            const anivexaDub = /^\d+$/.test(targetId)
              ? await resolveAnivexaHlsStream(targetId, episodeNum, 'dub', [
                  'anikoto',
                  'reanime',
                  'anipm',
                  'anizone',
                  'kaa',
                  'animegg',
                ])
              : null;
            if (anivexaDub) {
              let hiSubs: Array<{ lang: string; url: string; source?: string }> =
                anivexaDub.subtitles.map((s) => ({
                  ...s,
                  source: 'BURG',
                }));
              if (hiSubs.length > 0) {
                recordSharedSubtitles(targetId, episodeNum, hiSubs, 'BURG');
              }
              hiSubs = await ensureOpenSubtitlesAttached({
                anilistId: targetId,
                episodeNum,
                subs: hiSubs,
                preferredLang: subLang,
                titleHint: titleHintQuery,
                skipProvider: anivexaDub.provider,
                openSubtitlesOnly: true,
                nonBlocking: true,
              });
              const verifiedAudioTracks = mergeVerifiedAudioTracks(
                anivexaDub.audioTracks || [],
                true,
                true
              );
              const activeAudioTrack =
                verifiedAudioTracks.find((t) => t.langCode === 'en') ||
                verifiedAudioTracks[0] ||
                null;
              const hiDubResult = {
                status: 200 as const,
                payload: {
                  server: 'hianime-server',
                  provider: 'burg-server-2',
                  latencyMs: anivexaDub.latencyMs,
                  manifestPrewarmed: true,
                  dohProvider,
                  videoUrl: anivexaDub.proxiedUrl,
                  sources: [
                    { quality: '1080p', url: anivexaDub.proxiedUrl },
                    { quality: '720p', url: anivexaDub.proxiedUrl },
                    { quality: '480p', url: anivexaDub.proxiedUrl },
                  ],
                  subtitles: hiSubs,
                  audioTracks: verifiedAudioTracks,
                  activeAudio: activeAudioTrack,
                  hasHindiDub: verifiedAudioTracks.some(
                    (t) => t.langCode === 'hi' || /hindi/i.test(t.label)
                  ),
                  ...(anivexaDub.intro ? { intro: anivexaDub.intro } : {}),
                  ...(anivexaDub.outro ? { outro: anivexaDub.outro } : {}),
                },
              };
              resolvedWatchCache.set(hiCacheKey, {
                expiresAt: Date.now() + 180_000,
                result: hiDubResult,
              });
              return hiDubResult;
            }
          }

          if (extResult) {
            const probe = await verifyAndPrewarmStreamCandidate(
              extResult.streamUrl,
              extResult.referer
            );
            if (probe.ok) {
              const proxiedUrl = buildHlsProxyUrl(extResult.streamUrl, extResult.referer);
              let hiSubs: Array<{ lang: string; url: string; source?: string }> =
                extResult.subtitles.map((s) => ({
                  lang: s.lang,
                  url: buildSubProxyUrl(s.url, s.referer || extResult.referer),
                  source: 'BURG',
                }));
              if (hiSubs.length > 0 && resolvedAniListId) {
                recordSharedSubtitles(resolvedAniListId, episodeNum, hiSubs, 'BURG');
              }
              hiSubs = await ensureOpenSubtitlesAttached({
                anilistId: resolvedAniListId || targetId,
                episodeNum,
                subs: hiSubs,
                preferredLang: subLang,
                titleHint: titleHintQuery,
                openSubtitlesOnly: true,
                nonBlocking: true,
              });
              const subAvail = actualAudioMode === 'sub' ? true : extResult.hasSub;
              const dubAvail = dubConfirmedUnavailable
                ? false
                : actualAudioMode === 'dub'
                  ? true
                  : extResult.hasDub;
              const verifiedAudioTracks = mergeVerifiedAudioTracks(
                probe.audioTracks,
                subAvail,
                dubAvail
              );
              const hasHindiDub = verifiedAudioTracks.some(
                (t) => t.langCode === 'hi' || /hindi/i.test(t.label)
              );
              const activeAudioTrack =
                verifiedAudioTracks.find((t) =>
                  actualAudioMode === 'dub'
                    ? t.langCode === 'en'
                    : t.langCode === 'ja' || t.isOriginal
                ) ||
                verifiedAudioTracks[0] ||
                null;

              const hiResult = {
                status: 200 as const,
                payload: {
                  server: 'hianime-server',
                  provider: 'burg-server-2',
                  latencyMs: extResult.latencyMs,
                  manifestPrewarmed: true,
                  dohProvider,
                  videoUrl: proxiedUrl,
                  sources: [
                    { quality: '1080p', url: proxiedUrl },
                    { quality: '720p', url: proxiedUrl },
                    { quality: '480p', url: proxiedUrl },
                  ],
                  subtitles: hiSubs,
                  audioTracks: verifiedAudioTracks,
                  activeAudio: activeAudioTrack,
                  hasHindiDub,
                  ...(dubConfirmedUnavailable ? { audioModeFallback: 'sub' } : {}),
                  ...(extResult.intro ? { intro: extResult.intro } : {}),
                  ...(extResult.outro ? { outro: extResult.outro } : {}),
                },
              };
              resolvedWatchCache.set(hiCacheKey, {
                expiresAt: Date.now() + 180_000,
                result: hiResult,
              });
              return hiResult;
            }
          }

          // Primary BURG Server 2 native source: anikoto first, then dedicated failover nodes
          const hiPrimaryQueue = ['anikoto'];
          const hiFallbackQueue = ['senshi', 'anizone', 'animenosub', 'animeonsen', 'reanime', 'anipm', 'kaa', 'animegg'];
          actualAudioMode = audioMode;
          dubConfirmedUnavailable = false;
          let builtInResult = /^\d+$/.test(targetId)
            ? (await resolveAnivexaHlsStream(targetId, episodeNum, audioMode, hiPrimaryQueue, { primaryCount: 1 })) ||
              (await resolveAnivexaHlsStream(targetId, episodeNum, audioMode, hiFallbackQueue, { primaryCount: 0 }))
            : null;
          if (!builtInResult && audioMode === 'dub') {
            const subExt = await resolveExternalHiAnimeStream({
              anilistId: targetId,
              episodeNumber: episodeNum,
              audioMode: 'sub',
              titleHint: titleHintQuery,
            });
            if (subExt) {
              const probe = await verifyAndPrewarmStreamCandidate(subExt.streamUrl, subExt.referer);
              if (probe.ok) {
                const proxiedUrl = buildHlsProxyUrl(subExt.streamUrl, subExt.referer);
                let hiSubs: Array<{ lang: string; url: string; source?: string }> =
                  subExt.subtitles.map((s) => ({
                    lang: s.lang,
                    url: buildSubProxyUrl(s.url, s.referer || subExt.referer),
                    source: 'BURG',
                  }));
                hiSubs = await ensureOpenSubtitlesAttached({
                  anilistId: resolvedAniListId || targetId,
                  episodeNum,
                  subs: hiSubs,
                  preferredLang: subLang,
                  titleHint: titleHintQuery,
                  openSubtitlesOnly: true,
                  nonBlocking: true,
                });
                const verifiedAudioTracks = mergeVerifiedAudioTracks(probe.audioTracks, true, false);
                const hiSubExtResult = {
                  status: 200 as const,
                  payload: {
                    server: 'hianime-server',
                    provider: 'burg-server-2',
                    latencyMs: subExt.latencyMs,
                    manifestPrewarmed: true,
                    dohProvider,
                    videoUrl: proxiedUrl,
                    sources: [
                      { quality: '1080p', url: proxiedUrl },
                      { quality: '720p', url: proxiedUrl },
                      { quality: '480p', url: proxiedUrl },
                    ],
                    subtitles: hiSubs,
                    audioTracks: verifiedAudioTracks,
                    activeAudio: verifiedAudioTracks[0] || null,
                    hasHindiDub: false,
                    audioModeFallback: 'sub',
                    ...(subExt.intro ? { intro: subExt.intro } : {}),
                    ...(subExt.outro ? { outro: subExt.outro } : {}),
                  },
                };
                resolvedWatchCache.set(hiCacheKey, {
                  expiresAt: Date.now() + 180_000,
                  result: hiSubExtResult,
                });
                return hiSubExtResult;
              }
            }
          }
          if (!builtInResult && audioMode === 'dub' && /^\d+$/.test(targetId)) {
            dubConfirmedUnavailable = true;
            actualAudioMode = 'sub';
            builtInResult =
              (await resolveAnivexaHlsStream(targetId, episodeNum, 'sub', hiPrimaryQueue, { primaryCount: 1 })) ||
              (await resolveAnivexaHlsStream(targetId, episodeNum, 'sub', hiFallbackQueue, { primaryCount: 0 }));
          }

          if (builtInResult) {
            let hiSubs: Array<{ lang: string; url: string; source?: string }> =
              builtInResult.subtitles.map((s) => ({
                ...s,
                source: 'BURG',
              }));
            if (hiSubs.length > 0) {
              recordSharedSubtitles(targetId, episodeNum, hiSubs, 'BURG');
            }
            const workerPromise = getAnivexaWorker().catch(() => null);
            const otherMode: 'sub' | 'dub' = actualAudioMode === 'sub' ? 'dub' : 'sub';
            const [attachedSubs, otherModeAvailable] = await Promise.all([
              ensureOpenSubtitlesAttached({
                anilistId: targetId,
                episodeNum,
                subs: hiSubs,
                preferredLang: subLang,
                titleHint: titleHintQuery,
                skipProvider: builtInResult.provider,
                openSubtitlesOnly: true,
                nonBlocking: true,
              }),
              dubConfirmedUnavailable
                ? Promise.resolve(false)
                : workerPromise.then((worker) =>
                    worker
                      ? hasAnivexaAudioMode(
                          worker,
                          hiFallbackQueue,
                          targetId,
                          episodeNum,
                          otherMode,
                          1100,
                          true
                        )
                      : actualAudioMode !== 'sub'
                  ),
            ]);
            hiSubs = attachedSubs;
            const subAvailable = actualAudioMode === 'sub' ? true : otherModeAvailable;
            const dubAvailable = actualAudioMode === 'dub' ? true : otherModeAvailable;
            const verifiedAudioTracks = mergeVerifiedAudioTracks(
              builtInResult.audioTracks || [],
              subAvailable,
              dubAvailable
            );
            const hasHindiDub = verifiedAudioTracks.some(
              (t) => t.langCode === 'hi' || /hindi/i.test(t.label)
            );
            const activeAudioTrack =
              verifiedAudioTracks.find((t) =>
                actualAudioMode === 'dub'
                  ? t.langCode === 'en'
                  : t.langCode === 'ja' || t.isOriginal
              ) ||
              verifiedAudioTracks[0] ||
              null;

            const hiBuiltInResult = {
              status: 200 as const,
              payload: {
                server: 'hianime-server',
                provider: 'burg-server-2',
                latencyMs: builtInResult.latencyMs,
                manifestPrewarmed: true,
                dohProvider,
                videoUrl: builtInResult.proxiedUrl,
                sources: [
                  { quality: '1080p', url: builtInResult.proxiedUrl },
                  { quality: '720p', url: builtInResult.proxiedUrl },
                  { quality: '480p', url: builtInResult.proxiedUrl },
                ],
                subtitles: hiSubs,
                audioTracks: verifiedAudioTracks,
                activeAudio: activeAudioTrack,
                hasHindiDub,
                ...(dubConfirmedUnavailable ? { audioModeFallback: 'sub' } : {}),
                ...(builtInResult.intro ? { intro: builtInResult.intro } : {}),
                ...(builtInResult.outro ? { outro: builtInResult.outro } : {}),
              },
            };
            resolvedWatchCache.set(hiCacheKey, {
              expiresAt: Date.now() + 180_000,
              result: hiBuiltInResult,
            });
            return hiBuiltInResult;
          }

          return {
            error: `BURG Server 2 stream unavailable for "${titleHintQuery.title || targetId}" EP ${episodeNum}.`,
            status: 502 as const,
          };
        } catch (err) {
          return {
            error: (err as Error)?.message || 'BURG Server 2 resolution failed',
            status: 502 as const,
          };
        }
      })().finally(() => {
        inflightWatchResolve.delete(hiCacheKey);
      });

      inflightWatchResolve.set(hiCacheKey, hiPromise);
      return hiPromise;
    }

    const isExplicitMultiProbe =
      normalizedServer === 'auto' ||
      normalizedServer === 'automatic' ||
      normalizedServer === 'probe';

    const isAnimeEmbedRequest =
      normalizedServer === 'animeembed-server' ||
      normalizedServer === 'animeembed' ||
      normalizedServer === 'animeembed.com' ||
      normalizedServer === 'server4' ||
      normalizedServer === 'server-4' ||
      normalizedServer === 'burg server 4';

    if (isAnimeEmbedRequest) {
      const targetId = resolvedAniListId || animeId;
      const aeCacheKey = ['animeembed-server', targetId, episodeNum, audioMode, dohProvider].join(':');
      const cachedAe = resolvedWatchCache.get(aeCacheKey);
      if (cachedAe && cachedAe.expiresAt > Date.now()) {
        return cachedAe.result;
      }
      const existingAe = inflightWatchResolve.get(aeCacheKey);
      if (existingAe) {
        return existingAe;
      }

      const aePromise = (async () => {
        try {
          const aeResolved = await resolveAnimeEmbedStream({
            anilistId: targetId,
            episodeNumber: episodeNum,
            audioMode,
          });
          if (aeResolved.stream) {
            const probe = await verifyAndPrewarmStreamCandidate(
              aeResolved.stream.streamUrl,
              aeResolved.stream.referer
            );
            if (probe.ok) {
              const proxiedUrl = buildHlsProxyUrl(
                aeResolved.stream.streamUrl,
                aeResolved.stream.referer
              );
              let aeSubs: Array<{ lang: string; url: string; source?: string }> =
                aeResolved.stream.subtitles.map((s) => ({
                  lang: s.lang,
                  url: buildSubProxyUrl(s.url, s.referer),
                  source: 'BURG',
                }));
              if (aeSubs.length > 0 && resolvedAniListId) {
                recordSharedSubtitles(resolvedAniListId, episodeNum, aeSubs, 'BURG');
              }
              aeSubs = await ensureOpenSubtitlesAttached({
                anilistId: resolvedAniListId || targetId,
                episodeNum,
                subs: aeSubs,
                preferredLang: subLang,
                titleHint: titleHintQuery,
                openSubtitlesOnly: true,
                nonBlocking: true,
              });

              const verifiedAudioTracks = mergeVerifiedAudioTracks(
                probe.audioTracks,
                aeResolved.hasSub,
                aeResolved.hasDub
              );
              const actualMode = aeResolved.stream.audioMode;
              const activeAudioTrack =
                verifiedAudioTracks.find((t) =>
                  actualMode === 'dub' ? t.langCode === 'en' : t.langCode === 'ja' || t.isOriginal
                ) ||
                verifiedAudioTracks[0] ||
                null;

              const aeResult = {
                status: 200 as const,
                payload: {
                  server: 'animeembed-server',
                  provider: 'burg-server-4',
                  latencyMs: aeResolved.stream.latencyMs,
                  manifestPrewarmed: true,
                  dohProvider,
                  videoUrl: proxiedUrl,
                  sources: [
                    { quality: '1080p', url: proxiedUrl },
                    { quality: '720p', url: proxiedUrl },
                    { quality: '480p', url: proxiedUrl },
                  ],
                  subtitles: aeSubs,
                  audioTracks: verifiedAudioTracks,
                  activeAudio: activeAudioTrack,
                  hasHindiDub: verifiedAudioTracks.some(
                    (t) => t.langCode === 'hi' || /hindi/i.test(t.label)
                  ),
                  ...(aeResolved.dubConfirmedUnavailable ? { audioModeFallback: 'sub' } : {}),
                  ...(aeResolved.stream.intro ? { intro: aeResolved.stream.intro } : {}),
                  ...(aeResolved.stream.outro ? { outro: aeResolved.stream.outro } : {}),
                },
              };
              resolvedWatchCache.set(aeCacheKey, {
                expiresAt: Date.now() + 180_000,
                result: aeResult,
              });
              return aeResult;
            }
          }

          // Primary BURG Server 4 native sources: kaa & animegg first, then failover nodes only if both fail
          if (/^\d+$/.test(targetId)) {
            const aePrimaryQueue = ['kaa', 'animegg'];
            const aeFallbackQueue = ['anizone', 'senshi', 'aniwaves', 'reanime', 'anikoto', 'anipm'];
            let fallbackMode: 'sub' | 'dub' = audioMode;
            let dubFallbackUsed = false;
            let anivexaAe =
              (await resolveAnivexaHlsStream(targetId, episodeNum, audioMode, aePrimaryQueue, { primaryCount: 2 })) ||
              (await resolveAnivexaHlsStream(targetId, episodeNum, audioMode, aeFallbackQueue, { primaryCount: 0 }));
            if (!anivexaAe && audioMode === 'dub') {
              dubFallbackUsed = true;
              fallbackMode = 'sub';
              anivexaAe =
                (await resolveAnivexaHlsStream(targetId, episodeNum, 'sub', aePrimaryQueue, { primaryCount: 2 })) ||
                (await resolveAnivexaHlsStream(targetId, episodeNum, 'sub', aeFallbackQueue, { primaryCount: 0 }));
            }
            if (anivexaAe) {
              let aeSubs: Array<{ lang: string; url: string; source?: string }> =
                anivexaAe.subtitles.map((s) => ({
                  ...s,
                  source: 'BURG',
                }));
              if (aeSubs.length > 0) {
                recordSharedSubtitles(targetId, episodeNum, aeSubs, 'BURG');
              }
              aeSubs = await ensureOpenSubtitlesAttached({
                anilistId: targetId,
                episodeNum,
                subs: aeSubs,
                preferredLang: subLang,
                titleHint: titleHintQuery,
                skipProvider: anivexaAe.provider,
                openSubtitlesOnly: true,
                nonBlocking: true,
              });
              const worker = await getAnivexaWorker().catch(() => null);
              const otherMode: 'sub' | 'dub' = fallbackMode === 'sub' ? 'dub' : 'sub';
              const otherModeAvail =
                dubFallbackUsed || !worker
                  ? false
                  : await hasAnivexaAudioMode(
                      worker,
                      [...aePrimaryQueue, ...aeFallbackQueue],
                      targetId,
                      episodeNum,
                      otherMode,
                      1100,
                      true
                    );
              const subAvail = fallbackMode === 'sub' ? true : otherModeAvail;
              const dubAvail = fallbackMode === 'dub' ? true : otherModeAvail;
              const verifiedAudioTracks = mergeVerifiedAudioTracks(
                anivexaAe.audioTracks || [],
                subAvail,
                dubAvail
              );
              const activeAudioTrack =
                verifiedAudioTracks.find((t) =>
                  fallbackMode === 'dub' ? t.langCode === 'en' : t.langCode === 'ja' || t.isOriginal
                ) ||
                verifiedAudioTracks[0] ||
                null;
              const aeFallbackResult = {
                status: 200 as const,
                payload: {
                  server: 'animeembed-server',
                  provider: 'burg-server-4',
                  latencyMs: anivexaAe.latencyMs,
                  manifestPrewarmed: true,
                  dohProvider,
                  videoUrl: anivexaAe.proxiedUrl,
                  sources: [
                    { quality: '1080p', url: anivexaAe.proxiedUrl },
                    { quality: '720p', url: anivexaAe.proxiedUrl },
                    { quality: '480p', url: anivexaAe.proxiedUrl },
                  ],
                  subtitles: aeSubs,
                  audioTracks: verifiedAudioTracks,
                  activeAudio: activeAudioTrack,
                  hasHindiDub: verifiedAudioTracks.some(
                    (t) => t.langCode === 'hi' || /hindi/i.test(t.label)
                  ),
                  ...(dubFallbackUsed ? { audioModeFallback: 'sub' } : {}),
                  ...(anivexaAe.intro ? { intro: anivexaAe.intro } : {}),
                  ...(anivexaAe.outro ? { outro: anivexaAe.outro } : {}),
                },
              };
              resolvedWatchCache.set(aeCacheKey, {
                expiresAt: Date.now() + 180_000,
                result: aeFallbackResult,
              });
              return aeFallbackResult;
            }
          }

          return {
            error: `BURG Server 4 stream unavailable for "${titleHintQuery.title || targetId}" EP ${episodeNum}.`,
            status: 502 as const,
          };
        } catch (err) {
          return {
            error: (err as Error)?.message || 'BURG Server 4 resolution failed',
            status: 502 as const,
          };
        }
      })().finally(() => {
        inflightWatchResolve.delete(aeCacheKey);
      });

      inflightWatchResolve.set(aeCacheKey, aePromise);
      return aePromise;
    }

    const isAniembedSeRequest =
      normalizedServer === 'aniembed-se-server' ||
      normalizedServer === 'aniembed-se' ||
      normalizedServer === 'aniembedse' ||
      normalizedServer === 'aniembed.se' ||
      normalizedServer === 'server5' ||
      normalizedServer === 'server-5' ||
      normalizedServer === 'burg server 5';

    if (isAniembedSeRequest) {
      const targetId = resolvedAniListId || animeId;
      const seCacheKey = ['aniembed-se-server', targetId, episodeNum, audioMode, dohProvider].join(':');
      const cachedSe = resolvedWatchCache.get(seCacheKey);
      if (cachedSe && cachedSe.expiresAt > Date.now()) {
        return cachedSe.result;
      }
      const existingSe = inflightWatchResolve.get(seCacheKey);
      if (existingSe) {
        return existingSe;
      }

      const sePromise = (async () => {
        try {
          const sePrimaryQueue = ['anizone', 'senshi', 'aniwaves'];
          const seBackupQueue = ['anizone', 'senshi', 'aniwaves', 'kaa', 'anikoto', 'reanime', 'anipm'];
          const runPrimarySe = async () => {
            const seResolved = await resolveAniembedSeStream({
              anilistId: targetId,
              episodeNumber: episodeNum,
              audioMode,
            });
            if (!seResolved.stream) return null;
            const probe = await verifyAndPrewarmStreamCandidate(
              seResolved.stream.streamUrl,
              seResolved.stream.referer
            );
            if (!probe.ok) return null;

            const proxiedUrl = buildHlsProxyUrl(
              seResolved.stream.streamUrl,
              seResolved.stream.referer
            );
            let seSubs: Array<{ lang: string; url: string; source?: string }> =
              seResolved.stream.subtitles.map((s) => ({
                lang: s.lang,
                url: buildSubProxyUrl(s.url, s.referer),
                source: 'BURG',
              }));
            if (seSubs.length > 0 && resolvedAniListId) {
              recordSharedSubtitles(resolvedAniListId, episodeNum, seSubs, 'BURG');
            }
            seSubs = await ensureOpenSubtitlesAttached({
              anilistId: resolvedAniListId || targetId,
              episodeNum,
              subs: seSubs,
              preferredLang: subLang,
              titleHint: titleHintQuery,
              openSubtitlesOnly: true,
              nonBlocking: true,
            });

            const verifiedAudioTracks = mergeVerifiedAudioTracks(
              probe.audioTracks,
              seResolved.hasSub,
              seResolved.hasDub
            );
            const actualMode = seResolved.stream.audioMode;
            const activeAudioTrack =
              verifiedAudioTracks.find((t) =>
                actualMode === 'dub' ? t.langCode === 'en' : t.langCode === 'ja' || t.isOriginal
              ) ||
              verifiedAudioTracks[0] ||
              null;

            return {
              status: 200 as const,
              payload: {
                server: 'aniembed-se-server',
                provider: 'burg-server-5',
                latencyMs: seResolved.stream.latencyMs,
                manifestPrewarmed: true,
                dohProvider,
                videoUrl: proxiedUrl,
                sources: [
                  { quality: '1080p', url: proxiedUrl },
                  { quality: '720p', url: proxiedUrl },
                  { quality: '480p', url: proxiedUrl },
                ],
                subtitles: seSubs,
                audioTracks: verifiedAudioTracks,
                activeAudio: activeAudioTrack,
                hasHindiDub: verifiedAudioTracks.some(
                  (t) => t.langCode === 'hi' || /hindi/i.test(t.label)
                ),
                ...(seResolved.dubConfirmedUnavailable ? { audioModeFallback: 'sub' } : {}),
                ...(seResolved.stream.intro ? { intro: seResolved.stream.intro } : {}),
                ...(seResolved.stream.outro ? { outro: seResolved.stream.outro } : {}),
              },
            };
          };

          const runBackupSe = async () => {
            if (!/^\d+$/.test(targetId)) return null;
            let fallbackMode: 'sub' | 'dub' = audioMode;
            let dubFallbackUsed = false;
            let anivexaSe =
              (await resolveAnivexaHlsStream(targetId, episodeNum, audioMode, sePrimaryQueue, { primaryCount: 0 })) ||
              (await resolveAnivexaHlsStream(targetId, episodeNum, audioMode, seBackupQueue, { primaryCount: 0 }));
            if (!anivexaSe && audioMode === 'dub') {
              dubFallbackUsed = true;
              fallbackMode = 'sub';
              anivexaSe =
                (await resolveAnivexaHlsStream(targetId, episodeNum, 'sub', sePrimaryQueue, { primaryCount: 0 })) ||
                (await resolveAnivexaHlsStream(targetId, episodeNum, 'sub', seBackupQueue, { primaryCount: 0 }));
            }
            if (!anivexaSe) return null;

            let seSubs: Array<{ lang: string; url: string; source?: string }> =
              anivexaSe.subtitles.map((s) => ({
                ...s,
                source: 'BURG',
              }));
            if (seSubs.length > 0) {
              recordSharedSubtitles(targetId, episodeNum, seSubs, 'BURG');
            }
            seSubs = await ensureOpenSubtitlesAttached({
              anilistId: targetId,
              episodeNum,
              subs: seSubs,
              preferredLang: subLang,
              titleHint: titleHintQuery,
              openSubtitlesOnly: true,
              nonBlocking: true,
            });
            const worker = await getAnivexaWorker().catch(() => null);
            const otherMode: 'sub' | 'dub' = fallbackMode === 'sub' ? 'dub' : 'sub';
            const otherModeAvail =
              dubFallbackUsed || !worker
                ? false
                : await hasAnivexaAudioMode(
                    worker,
                    seBackupQueue,
                    targetId,
                    episodeNum,
                    otherMode,
                    1100,
                    true
                  );
            const verifiedAudioTracks = mergeVerifiedAudioTracks(
              anivexaSe.audioTracks || [],
              fallbackMode === 'sub' ? true : otherModeAvail,
              fallbackMode === 'dub' ? true : otherModeAvail
            );
            const activeAudioTrack =
              verifiedAudioTracks.find((t) =>
                fallbackMode === 'dub'
                  ? t.langCode === 'en'
                  : t.langCode === 'ja' || t.isOriginal
              ) ||
              verifiedAudioTracks[0] ||
              null;
            return {
              status: 200 as const,
              payload: {
                server: 'aniembed-se-server',
                provider: 'burg-server-5',
                latencyMs: anivexaSe.latencyMs,
                manifestPrewarmed: true,
                dohProvider,
                videoUrl: anivexaSe.proxiedUrl,
                sources: [
                  { quality: '1080p', url: anivexaSe.proxiedUrl },
                  { quality: '720p', url: anivexaSe.proxiedUrl },
                  { quality: '480p', url: anivexaSe.proxiedUrl },
                ],
                subtitles: seSubs,
                audioTracks: verifiedAudioTracks,
                activeAudio: activeAudioTrack,
                hasHindiDub: verifiedAudioTracks.some(
                  (t) => t.langCode === 'hi' || /hindi/i.test(t.label)
                ),
                ...(dubFallbackUsed ? { audioModeFallback: 'sub' } : {}),
                ...(anivexaSe.intro ? { intro: anivexaSe.intro } : {}),
                ...(anivexaSe.outro ? { outro: anivexaSe.outro } : {}),
              },
            };
          };

          // Run primary Aniembed.se extractor to completion before ever trying failover nodes
          const primarySeResult = await Promise.race([
            runPrimarySe().catch(() => null),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 5500)),
          ]);
          const winnerSe = primarySeResult || (await runBackupSe().catch(() => null));

          if (winnerSe) {
            resolvedWatchCache.set(seCacheKey, {
              expiresAt: Date.now() + 180_000,
              result: winnerSe,
            });
            return winnerSe;
          }

          return {
            error: `BURG Server 5 stream unavailable for "${titleHintQuery.title || targetId}" EP ${episodeNum}.`,
            status: 502 as const,
          };
        } catch (err) {
          return {
            error: (err as Error)?.message || 'BURG Server 5 resolution failed',
            status: 502 as const,
          };
        }
      })().finally(() => {
        inflightWatchResolve.delete(seCacheKey);
      });

      inflightWatchResolve.set(seCacheKey, sePromise);
      return sePromise;
    }

    const isAniPmRequest =
      normalizedServer === 'anipm-server' ||
      normalizedServer === 'anipm' ||
      normalizedServer === 'server3' ||
      normalizedServer === 'server-3' ||
      normalizedServer === 'burg server 3';

    if (isAniPmRequest && resolvedAniListId) {
      const pmCacheKey = ['anipm-server', resolvedAniListId, episodeNum, audioMode, dohProvider].join(':');
      const cachedPm = resolvedWatchCache.get(pmCacheKey);
      if (cachedPm && cachedPm.expiresAt > Date.now()) {
        return cachedPm.result;
      }
      const existingPm = inflightWatchResolve.get(pmCacheKey);
      if (existingPm) {
        return existingPm;
      }

      const pmPromise = (async () => {
        try {
          const pmPrimaryProviders = ['anipm'];
          const pmBackupQueue = ['senshi', 'anizone', 'anikoto', 'reanime', 'kaa', 'animegg'];
          const runPrimaryPm = async () => {
            const pmResolved = await resolveAniPmStream({
              anilistId: resolvedAniListId,
              episodeNumber: episodeNum,
              audioMode,
            });
            if (!pmResolved.stream) return null;
            const probe = await verifyAndPrewarmStreamCandidate(
              pmResolved.stream.streamUrl,
              pmResolved.stream.referer
            );
            if (!probe.ok) return null;

            const proxiedUrl = buildHlsProxyUrl(
              pmResolved.stream.streamUrl,
              pmResolved.stream.referer
            );
            let pmSubs: Array<{ lang: string; url: string; source?: string }> =
              pmResolved.stream.subtitles.map((s) => ({
                lang: s.lang,
                url: buildSubProxyUrl(s.url, s.referer),
                source: 'BURG',
              }));
            if (pmSubs.length > 0) {
              recordSharedSubtitles(resolvedAniListId, episodeNum, pmSubs, 'BURG');
            }
            pmSubs = await ensureOpenSubtitlesAttached({
              anilistId: resolvedAniListId,
              episodeNum,
              subs: pmSubs,
              preferredLang: subLang,
              titleHint: titleHintQuery,
              openSubtitlesOnly: true,
              nonBlocking: true,
            });

            const verifiedAudioTracks = mergeVerifiedAudioTracks(
              probe.audioTracks,
              pmResolved.hasSub,
              pmResolved.hasDub
            );
            const actualMode = pmResolved.stream.audioMode;
            const activeAudioTrack =
              verifiedAudioTracks.find((t) =>
                actualMode === 'dub' ? t.langCode === 'en' : t.langCode === 'ja' || t.isOriginal
              ) ||
              verifiedAudioTracks[0] ||
              null;

            return {
              status: 200 as const,
              payload: {
                server: 'anipm-server',
                provider: 'burg-server-3',
                latencyMs: pmResolved.stream.latencyMs,
                manifestPrewarmed: true,
                dohProvider,
                videoUrl: proxiedUrl,
                sources: [
                  { quality: '1080p', url: proxiedUrl },
                  { quality: '720p', url: proxiedUrl },
                  { quality: '480p', url: proxiedUrl },
                ],
                subtitles: pmSubs,
                audioTracks: verifiedAudioTracks,
                activeAudio: activeAudioTrack,
                hasHindiDub: verifiedAudioTracks.some(
                  (t) => t.langCode === 'hi' || /hindi/i.test(t.label)
                ),
                ...(pmResolved.dubConfirmedUnavailable ? { audioModeFallback: 'sub' } : {}),
                ...(pmResolved.stream.intro ? { intro: pmResolved.stream.intro } : {}),
                ...(pmResolved.stream.outro ? { outro: pmResolved.stream.outro } : {}),
              },
            };
          };

          const runAnivexaPmOnly = async () => {
            let fallbackMode: 'sub' | 'dub' = audioMode;
            let fallbackDubUnavailable = false;
            let anivexaPm = await resolveAnivexaHlsStream(
              resolvedAniListId,
              episodeNum,
              audioMode,
              pmPrimaryProviders,
              { primaryCount: 1 }
            );
            if (!anivexaPm && audioMode === 'dub') {
              fallbackDubUnavailable = true;
              fallbackMode = 'sub';
              anivexaPm = await resolveAnivexaHlsStream(
                resolvedAniListId,
                episodeNum,
                'sub',
                pmPrimaryProviders,
                { primaryCount: 1 }
              );
            }
            if (!anivexaPm) return null;

            let pmSubs: Array<{ lang: string; url: string; source?: string }> =
              anivexaPm.subtitles.map((s) => ({
                ...s,
                source: 'BURG',
              }));
            if (pmSubs.length > 0) {
              recordSharedSubtitles(resolvedAniListId, episodeNum, pmSubs, 'BURG');
            }
            pmSubs = await ensureOpenSubtitlesAttached({
              anilistId: resolvedAniListId,
              episodeNum,
              subs: pmSubs,
              preferredLang: subLang,
              titleHint: titleHintQuery,
              openSubtitlesOnly: true,
              nonBlocking: true,
            });
            const worker = await getAnivexaWorker().catch(() => null);
            const otherMode: 'sub' | 'dub' = fallbackMode === 'sub' ? 'dub' : 'sub';
            const otherModeAvail =
              fallbackDubUnavailable || !worker
                ? false
                : await hasAnivexaAudioMode(
                    worker,
                    pmPrimaryProviders,
                    resolvedAniListId,
                    episodeNum,
                    otherMode,
                    1100,
                    true
                  );
            const verifiedAudioTracks = mergeVerifiedAudioTracks(
              anivexaPm.audioTracks || [],
              fallbackMode === 'sub' ? true : otherModeAvail,
              fallbackDubUnavailable ? false : fallbackMode === 'dub' ? true : otherModeAvail
            );
            const activeAudioTrack =
              verifiedAudioTracks.find((t) =>
                fallbackMode === 'dub' ? t.langCode === 'en' : t.langCode === 'ja' || t.isOriginal
              ) ||
              verifiedAudioTracks[0] ||
              null;
            return {
              status: 200 as const,
              payload: {
                server: 'anipm-server',
                provider: 'burg-server-3',
                latencyMs: anivexaPm.latencyMs,
                manifestPrewarmed: true,
                dohProvider,
                videoUrl: anivexaPm.proxiedUrl,
                sources: [
                  { quality: '1080p', url: anivexaPm.proxiedUrl },
                  { quality: '720p', url: anivexaPm.proxiedUrl },
                  { quality: '480p', url: anivexaPm.proxiedUrl },
                ],
                subtitles: pmSubs,
                audioTracks: verifiedAudioTracks,
                activeAudio: activeAudioTrack,
                hasHindiDub: verifiedAudioTracks.some(
                  (t) => t.langCode === 'hi' || /hindi/i.test(t.label)
                ),
                ...(fallbackDubUnavailable ? { audioModeFallback: 'sub' } : {}),
                ...(anivexaPm.intro ? { intro: anivexaPm.intro } : {}),
                ...(anivexaPm.outro ? { outro: anivexaPm.outro } : {}),
              },
            };
          };

          const runBackupPm = async () => {
            let fallbackMode: 'sub' | 'dub' = audioMode;
            let fallbackDubUnavailable = false;
            let anivexaPm = await resolveAnivexaHlsStream(
              resolvedAniListId,
              episodeNum,
              audioMode,
              pmBackupQueue,
              { primaryCount: 0 }
            );
            if (!anivexaPm && audioMode === 'dub') {
              fallbackDubUnavailable = true;
              fallbackMode = 'sub';
              anivexaPm = await resolveAnivexaHlsStream(
                resolvedAniListId,
                episodeNum,
                'sub',
                pmBackupQueue,
                { primaryCount: 0 }
              );
            }
            if (!anivexaPm) return null;

            let pmSubs: Array<{ lang: string; url: string; source?: string }> =
              anivexaPm.subtitles.map((s) => ({
                ...s,
                source: 'BURG',
              }));
            if (pmSubs.length > 0) {
              recordSharedSubtitles(resolvedAniListId, episodeNum, pmSubs, 'BURG');
            }
            pmSubs = await ensureOpenSubtitlesAttached({
              anilistId: resolvedAniListId,
              episodeNum,
              subs: pmSubs,
              preferredLang: subLang,
              titleHint: titleHintQuery,
              openSubtitlesOnly: true,
              nonBlocking: true,
            });
            const worker = await getAnivexaWorker().catch(() => null);
            const otherMode: 'sub' | 'dub' = fallbackMode === 'sub' ? 'dub' : 'sub';
            const otherModeAvail =
              fallbackDubUnavailable || !worker
                ? false
                : await hasAnivexaAudioMode(
                    worker,
                    pmBackupQueue,
                    resolvedAniListId,
                    episodeNum,
                    otherMode,
                    1100,
                    true
                  );
            const verifiedAudioTracks = mergeVerifiedAudioTracks(
              anivexaPm.audioTracks || [],
              fallbackMode === 'sub' ? true : otherModeAvail,
              fallbackDubUnavailable ? false : fallbackMode === 'dub' ? true : otherModeAvail
            );
            const activeAudioTrack =
              verifiedAudioTracks.find((t) =>
                fallbackMode === 'dub' ? t.langCode === 'en' : t.langCode === 'ja' || t.isOriginal
              ) ||
              verifiedAudioTracks[0] ||
              null;
            return {
              status: 200 as const,
              payload: {
                server: 'anipm-server',
                provider: 'burg-server-3',
                latencyMs: anivexaPm.latencyMs,
                manifestPrewarmed: true,
                dohProvider,
                videoUrl: anivexaPm.proxiedUrl,
                sources: [
                  { quality: '1080p', url: anivexaPm.proxiedUrl },
                  { quality: '720p', url: anivexaPm.proxiedUrl },
                  { quality: '480p', url: anivexaPm.proxiedUrl },
                ],
                subtitles: pmSubs,
                audioTracks: verifiedAudioTracks,
                activeAudio: activeAudioTrack,
                hasHindiDub: verifiedAudioTracks.some(
                  (t) => t.langCode === 'hi' || /hindi/i.test(t.label)
                ),
                ...(fallbackDubUnavailable ? { audioModeFallback: 'sub' } : {}),
                ...(anivexaPm.intro ? { intro: anivexaPm.intro } : {}),
                ...(anivexaPm.outro ? { outro: anivexaPm.outro } : {}),
              },
            };
          };

          // Race ONLY the two dedicated Ani.pm extractors first; only fall back if both fail
          const primaryPmResult = await new Promise<Awaited<ReturnType<typeof runPrimaryPm>>>((resolve) => {
            let done = false;
            let pending = 2;
            const timeout = setTimeout(() => {
              if (!done) {
                done = true;
                resolve(null);
              }
            }, 5500);
            const finishOne = (res: Awaited<ReturnType<typeof runPrimaryPm>>) => {
              if (done) return;
              if (res) {
                done = true;
                clearTimeout(timeout);
                resolve(res);
                return;
              }
              pending -= 1;
              if (pending <= 0) {
                done = true;
                clearTimeout(timeout);
                resolve(null);
              }
            };
            void runPrimaryPm().then(finishOne, () => finishOne(null));
            void runAnivexaPmOnly().then(finishOne, () => finishOne(null));
          });

          const winnerPm = primaryPmResult || (await runBackupPm().catch(() => null));

          if (winnerPm) {
            resolvedWatchCache.set(pmCacheKey, {
              expiresAt: Date.now() + 180_000,
              result: winnerPm,
            });
            return winnerPm;
          }

          return {
            error: `BURG Server 3 stream unavailable for "${titleHintQuery.title || resolvedAniListId}" EP ${episodeNum} (${audioMode}).`,
            status: 502 as const,
          };
        } catch (err) {
          return {
            error: (err as Error)?.message || 'BURG Server 3 resolution failed',
            status: 502 as const,
          };
        }
      })().finally(() => {
        inflightWatchResolve.delete(pmCacheKey);
      });

      inflightWatchResolve.set(pmCacheKey, pmPromise);
      return pmPromise;
    }

    const getAnivexaProviderQueueForServer = (srv: string, _mode: 'sub' | 'dub'): string[] => {
      const ALL_ANIVEXA_PROVIDERS = [
        'reanime',
        'anipm',
        'anikoto',
        'anizone',
        'kaa',
        'animegg',
        'senshi',
        'animedunya',
        'animeonsen',
        'aniwaves',
        'animenosub',
        'mkissa',
      ];
      if (srv === 'auto' || srv === 'automatic' || srv === 'probe') {
        return ALL_ANIVEXA_PROVIDERS;
      }
      // Primary node first, followed by healthy BURG failover nodes so every server keeps its own video source
      const primaryWithFailoverMap: Record<string, string[]> = {
        'reanime-server': ['reanime', 'senshi', 'animenosub', 'animeonsen', 'anizone', 'anikoto', 'anipm', 'kaa'],
        reanime: ['reanime', 'senshi', 'animenosub', 'animeonsen', 'anizone', 'anikoto', 'anipm', 'kaa'],
        'server1': ['reanime', 'senshi', 'anizone', 'anikoto', 'anipm', 'kaa'],
        'server-1': ['reanime', 'senshi', 'anizone', 'anikoto', 'anipm', 'kaa'],
        'burg server 1': ['reanime', 'senshi', 'anizone', 'anikoto', 'anipm', 'kaa'],
        'hianime-server': ['anikoto', 'reanime', 'anipm', 'anizone', 'kaa', 'animegg'],
        hianime: ['anikoto', 'reanime', 'anipm', 'anizone', 'kaa', 'animegg'],
        'anipm-server': ['anipm', 'reanime', 'anikoto', 'anizone', 'kaa', 'animegg'],
        anipm: ['anipm', 'reanime', 'anikoto', 'anizone', 'kaa', 'animegg'],
        'animeembed-server': ['kaa', 'animegg', 'reanime', 'anikoto', 'anipm', 'anizone'],
        animeembed: ['kaa', 'animegg', 'reanime', 'anikoto', 'anipm', 'anizone'],
        'aniembed-se-server': ['anizone', 'reanime', 'anipm', 'anikoto', 'kaa', 'animegg'],
        'aniembed-se': ['anizone', 'reanime', 'anipm', 'anikoto', 'kaa', 'animegg'],
        aniembedse: ['anizone', 'reanime', 'anipm', 'anikoto', 'kaa', 'animegg'],
        anizone: ['anizone', 'reanime', 'anipm', 'anikoto', 'kaa', 'animegg'],
        anikoto: ['anikoto', 'reanime', 'anipm', 'anizone', 'kaa', 'animegg'],
      };
      if (primaryWithFailoverMap[srv]) {
        return primaryWithFailoverMap[srv];
      }
      const directKnownProviders = new Set(ALL_ANIVEXA_PROVIDERS);
      if (directKnownProviders.has(srv)) {
        return [srv, ...ALL_ANIVEXA_PROVIDERS.filter((p) => p !== srv).slice(0, 4)];
      }
      return ALL_ANIVEXA_PROVIDERS;
    };

    if (resolvedAniListId) {
      const watchCacheKey = `${resolvedAniListId}:${episodeNum}:${audioMode}:${normalizedServer}:${dohProvider}`;
      const cachedWatch = resolvedWatchCache.get(watchCacheKey);
      if (cachedWatch && cachedWatch.expiresAt > Date.now()) {
        return cachedWatch.result;
      }

      const existingInFlight = inflightWatchResolve.get(watchCacheKey);
      if (existingInFlight) {
        return existingInFlight;
      }

      const resolvePromise = (async () => {
        try {
          const requestedQueue = getAnivexaProviderQueueForServer(normalizedServer, audioMode);
          let actualAudioMode: 'sub' | 'dub' = audioMode;
          let dubConfirmedUnavailable = false;
          let anivexaResult = await resolveAnivexaHlsStream(
            resolvedAniListId,
            episodeNum,
            audioMode,
            requestedQueue
          );

          if (!anivexaResult && audioMode === 'dub') {
            dubConfirmedUnavailable = true;
            actualAudioMode = 'sub';
            const subFallbackQueue = getAnivexaProviderQueueForServer(normalizedServer, 'sub');
            anivexaResult = await resolveAnivexaHlsStream(
              resolvedAniListId,
              episodeNum,
              'sub',
              subFallbackQueue
            );
          }

          if (anivexaResult) {
            let realSubs: Array<{ lang: string; url: string; source?: string }> =
              anivexaResult.subtitles.map((s) => ({
                ...s,
                source: 'BURG',
              }));
            if (realSubs.length > 0) {
              recordSharedSubtitles(resolvedAniListId, episodeNum, realSubs, 'BURG');
            }

            const workerPromise = getAnivexaWorker().catch(() => null);
            const otherMode: 'sub' | 'dub' = actualAudioMode === 'sub' ? 'dub' : 'sub';
            const otherQueue = getAnivexaProviderQueueForServer(normalizedServer, otherMode);

            const [attachedSubs, otherModeAvailable] = await Promise.all([
              ensureOpenSubtitlesAttached({
                anilistId: resolvedAniListId,
                episodeNum,
                subs: realSubs,
                preferredLang: subLang,
                titleHint: titleHintQuery,
                skipProvider: anivexaResult.provider,
                openSubtitlesOnly: true,
                nonBlocking: true,
              }),
              dubConfirmedUnavailable
                ? Promise.resolve(false)
                : workerPromise.then((worker) =>
                    worker
                      ? hasAnivexaAudioMode(
                          worker,
                          otherQueue,
                          resolvedAniListId,
                          episodeNum,
                          otherMode,
                          1100,
                          true
                        )
                      : actualAudioMode === 'sub'
                        ? false
                        : true
                  ),
            ]);

            realSubs = attachedSubs;
            const proxiedSubtitles = realSubs;

            const subAvailable = actualAudioMode === 'sub' ? true : otherModeAvailable;
            const dubAvailable = actualAudioMode === 'dub' ? true : otherModeAvailable;
            const verifiedAudioTracks = mergeVerifiedAudioTracks(
              anivexaResult.audioTracks || [],
              subAvailable,
              dubAvailable
            );
            const hasHindiDub = verifiedAudioTracks.some(
              (t) => t.langCode === 'hi' || /hindi/i.test(t.label)
            );
            const activeAudioTrack =
              verifiedAudioTracks.find((t) =>
                actualAudioMode === 'dub' ? t.langCode === 'en' : t.langCode === 'ja' || t.isOriginal
              ) || verifiedAudioTracks[0] || null;

            const normalizedBurgProvider =
              normalizedServer === 'reanime-server' || normalizedServer === 'reanime'
                ? 'burg-server-1'
                : normalizedServer === 'hianime-server'
                  ? 'burg-server-2'
                  : normalizedServer === 'anipm-server'
                    ? 'burg-server-3'
                    : normalizedServer === 'animeembed-server'
                      ? 'burg-server-4'
                      : normalizedServer === 'aniembed-se-server'
                        ? 'burg-server-5'
                        : 'burg-node';

            const result = {
              status: 200 as const,
              payload: {
                server: normalizedServer,
                provider: normalizedBurgProvider,
                latencyMs: anivexaResult.latencyMs,
                probedProviders: anivexaResult.probedCount,
                manifestPrewarmed: true,
                dohProvider,
                videoUrl: anivexaResult.proxiedUrl,
                sources: [
                  { quality: '1080p', url: anivexaResult.proxiedUrl },
                  { quality: '720p', url: anivexaResult.proxiedUrl },
                  { quality: '480p', url: anivexaResult.proxiedUrl },
                ],
                subtitles: proxiedSubtitles,
                audioTracks: verifiedAudioTracks,
                activeAudio: activeAudioTrack,
                hasHindiDub,
                ...(dubConfirmedUnavailable ? { audioModeFallback: 'sub' } : {}),
                ...(anivexaResult.intro ? { intro: anivexaResult.intro } : {}),
                ...(anivexaResult.outro ? { outro: anivexaResult.outro } : {}),
              },
            };
            resolvedWatchCache.set(watchCacheKey, {
              expiresAt: Date.now() + 180_000,
              result,
            });
            return result;
          }
        } catch {
          // Fall through cleanly if Anivexa extraction fails for this request
        }

        return {
          error: `No native HLS stream available yet for AniList ${resolvedAniListId} EP ${episodeNum} (${audioMode})`,
          status: 502 as const,
        };
      })().finally(() => {
        inflightWatchResolve.delete(watchCacheKey);
      });

      inflightWatchResolve.set(watchCacheKey, resolvePromise);
      return resolvePromise;
    }

    const hashInput = `${animeId}:${normalizedServer}`;
    const hashSeed = Array.from(hashInput).reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
    const primaryUrl = videoCatalog[(episodeNum - 1 + hashSeed) % videoCatalog.length];
    const secondaryUrl = videoCatalog[(episodeNum + 2 + hashSeed) % videoCatalog.length];
    const tertiaryUrl = videoCatalog[(episodeNum + 4 + hashSeed) % videoCatalog.length];

    const harvestedFallbackSubs = await ensureOpenSubtitlesAttached({
      anilistId: resolvedAniListId || animeId,
      episodeNum,
      subs: [],
      preferredLang: subLang,
      titleHint: titleHintQuery,
    }).catch(() => []);

    return {
      status: 200 as const,
      payload: {
        server: normalizedServer,
        dohProvider,
        videoUrl: primaryUrl,
        sources: [
          { quality: '1080p', url: primaryUrl },
          { quality: '720p', url: secondaryUrl },
          { quality: '480p', url: tertiaryUrl },
        ],
        subtitles: harvestedFallbackSubs,
      },
    };
  };

  // ====================================================
  // ANIVEXA-API INTEGRATED ROUTES + PROXIES
  // ====================================================
  const dohWarmCache = new Map<string, number>();
  const resolvedWatchCache = new Map<
    string,
    {
      expiresAt: number;
      result: { status: 200; payload: Record<string, unknown> };
    }
  >();
  const inflightWatchResolve = new Map<
    string,
    Promise<
      | { status: 200; payload: Record<string, unknown> }
      | { error: string; status: 400 | 422 | 502 }
    >
  >();
  const hlsManifestCache = new Map<string, { expiresAt: number; body: string }>();
  const manifestAudioCache = new Map<
    string,
    { expiresAt: number; tracks: ResolvedAudioTrackItem[] }
  >();
  const audioModeAvailabilityCache = new Map<
    string,
    { expiresAt: number; available: boolean }
  >();
  const hlsSegmentCache = new Map<
    string,
    { expiresAt: number; contentType: string; body: Buffer }
  >();
  const inflightHlsProxy = new Map<
    string,
    Promise<{
      status: number;
      contentType: string;
      body: Buffer;
      isPlaylist: boolean;
    }>
  >();
  const providerResultCache = new Map<
    string,
    { expiresAt: number; stream: AnivexaResolvedStream }
  >();
  const inflightProviderFetch = new Map<string, Promise<AnivexaResolvedStream>>();
  const proxyJsonCache = new Map<string, { expiresAt: number; data: unknown }>();
  const failedProviderCache = new Map<string, number>();
  const sharedSubtitleCache = new Map<
    string,
    {
      expiresAt: number;
      subtitles: Array<{ lang: string; url: string; source?: string }>;
    }
  >();

  const isBinaryOrUnsupportedSubtitleUrl = (rawUrl: string): boolean => {
    const clean = String(rawUrl || '').trim();
    if (!clean) return true;
    return (
      /\.(?:sup|idx|mks|pgs)(?:$|\?)/i.test(clean) ||
      /\/(?:thumb|thumbnails?|sprites?|preview)\b|\.bif(?:$|\?)/i.test(clean)
    );
  };

  const inferSubtitleLangLabel = (rawLabel?: string | null, rawUrl?: string | null): string => {
    let label = String(rawLabel || '').trim();
    if (/^(?:undefined|null|unknown|language|und|track\s*\d*|subtitles?|default)$/i.test(label)) {
      label = '';
    }
    const cleanLabel = label.replace(/^Language\s*\(([^)]+)\)\s*/i, '$1 · ').trim();
    const urlStr = String(rawUrl || '');

    const EXACT_CODE_TO_LANG: Record<string, string> = {
      en: 'English',
      eng: 'English',
      'en-us': 'English',
      'en-gb': 'English',
      english: 'English',
      enm: 'English (Honorific)',
      hi: 'Hindi',
      hin: 'Hindi',
      hindi: 'Hindi',
      ja: 'Japanese',
      jp: 'Japanese',
      jpn: 'Japanese',
      japanese: 'Japanese',
      es: 'Spanish',
      spa: 'Spanish',
      'es-la': 'Spanish',
      'es-419': 'Spanish',
      lat: 'Spanish',
      las: 'Spanish',
      spanish: 'Spanish',
      pt: 'Portuguese',
      por: 'Portuguese',
      pob: 'Portuguese',
      'pt-br': 'Portuguese',
      portuguese: 'Portuguese',
      ar: 'Arabic',
      ara: 'Arabic',
      arabic: 'Arabic',
      fr: 'French',
      fre: 'French',
      fra: 'French',
      french: 'French',
      de: 'German',
      ger: 'German',
      deu: 'German',
      german: 'German',
      it: 'Italian',
      ita: 'Italian',
      italian: 'Italian',
      ru: 'Russian',
      rus: 'Russian',
      russian: 'Russian',
      pl: 'Polish',
      pol: 'Polish',
      id: 'Indonesian',
      ind: 'Indonesian',
      ko: 'Korean',
      kor: 'Korean',
      zh: 'Chinese',
      chi: 'Chinese',
      zho: 'Chinese',
      th: 'Thai',
      tha: 'Thai',
      vi: 'Vietnamese',
      vie: 'Vietnamese',
      tr: 'Turkish',
      tur: 'Turkish',
    };

    const URL_CODE_TO_LANG: Array<[RegExp, string]> = [
      [/\b(?:eng|en)\b/i, 'English'],
      [/\benm\b/i, 'English (Honorific)'],
      [/\b(?:hin|hi)\b/i, 'Hindi'],
      [/\b(?:jpn|ja|jp)\b/i, 'Japanese'],
      [/\b(?:spa|es|lat|las)\b/i, 'Spanish'],
      [/\b(?:por|pt|pob|pt-br)\b/i, 'Portuguese'],
      [/\b(?:ara|ar)\b/i, 'Arabic'],
      [/\b(?:fre|fra|fr)\b/i, 'French'],
      [/\b(?:ger|deu|de)\b/i, 'German'],
      [/\b(?:ita|it)\b/i, 'Italian'],
      [/\b(?:rus|ru)\b/i, 'Russian'],
      [/\b(?:pol|pl)\b/i, 'Polish'],
      [/\b(?:ind|id)\b/i, 'Indonesian'],
      [/\b(?:kor|ko)\b/i, 'Korean'],
      [/\b(?:chi|zho|zh)\b/i, 'Chinese'],
      [/\b(?:tha|th)\b/i, 'Thai'],
      [/\b(?:vie|vi)\b/i, 'Vietnamese'],
      [/\b(?:tur|tr)\b/i, 'Turkish'],
    ];

    if (cleanLabel) {
      const lower = cleanLabel.toLowerCase().replace(/_/g, '-');
      if (EXACT_CODE_TO_LANG[lower]) {
        return EXACT_CODE_TO_LANG[lower];
      }
      if (/^enm\b/i.test(cleanLabel)) {
        return cleanLabel.replace(/^enm\s*[·:]?\s*/i, 'English ').trim();
      }
      if (/^eng\b/i.test(cleanLabel)) {
        return cleanLabel.replace(/^eng\b/i, 'English').trim();
      }
      return cleanLabel;
    }

    const fileMatch = urlStr.match(/[/_-]([a-z]{2,3})(?:[/_.-]\d+)?\.(?:ass|ssa|srt|vtt)(?:$|\?)/i);
    if (fileMatch?.[1]) {
      const lowerFileCode = fileMatch[1].toLowerCase();
      if (EXACT_CODE_TO_LANG[lowerFileCode]) return EXACT_CODE_TO_LANG[lowerFileCode];
    }
    for (const [rx, pretty] of URL_CODE_TO_LANG) {
      if (rx.test(urlStr)) return pretty;
    }
    return 'English';
  };

  const getSubtitleTrackRank = (
    rawLang?: string | null,
    rawUrl?: string | null,
    isDefault = false
  ): number => {
    const lang = String(rawLang || '').trim().toLowerCase();
    const url = String(rawUrl || '').toLowerCase();
    const isEnglish =
      lang.startsWith('en') ||
      /\benglish\b/.test(lang) ||
      /[/_-](?:eng|enm)(?:[/_.-]|$)/.test(url);

    if (isEnglish) {
      const isSignsOrEpisodeName =
        /\b(?:signs?|songs?|signs\s*&\s*songs|signs\/songs|forced|episode\s*name|title|op\/ed|karaoke)\b/.test(
          lang
        );
      const isDubtitle = /\bdubtitle\b/.test(lang);
      const isOcr = /\bocr\b/.test(lang);
      const isCc = /\(cc\)|\bcc\b/.test(lang);
      const isHonorific = /\bhonorific\b|\benm\b/.test(lang);
      const isExplicitFull =
        /\b(?:full\s*subtitles?|dialogue|track\s*\d+|mtbb|kaleido|commie|coalgirls|crunchyroll|fff|9volt|simmsy)\b/.test(
          lang
        );
      const isAss = /\.ass(?:$|\?)|\.ssa(?:$|\?)/i.test(url);

      if (isSignsOrEpisodeName) return 60;
      if (isDubtitle) return 45;
      if (isOcr) return 30;
      if (isCc) return 20;
      if (isHonorific) return 15;
      // Full human English subtitle track
      if (isExplicitFull && isAss) return 0;
      if (isExplicitFull) return 1;
      if (isAss && isDefault) return 2;
      if (isAss) return 3;
      return isDefault ? 4 : 6;
    }

    if (lang.startsWith('hi') || /\bhindi\b/.test(lang)) return 100;
    if (lang.startsWith('ja') || /\bjapanese\b/.test(lang)) return 110;
    if (lang.startsWith('es') || /\bspanish\b/.test(lang)) return 120;
    return 140;
  };

  const formatVttTime = (totalSeconds: number): string => {
    const safe = Math.max(0, totalSeconds);
    const hrs = Math.floor(safe / 3600);
    const mins = Math.floor((safe % 3600) / 60);
    const secs = Math.floor(safe % 60);
    const ms = Math.min(999, Math.round((safe - Math.floor(safe)) * 1000));
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
  };

  const parseAssTimestampToSeconds = (raw: string): number | null => {
    const m = String(raw || '')
      .trim()
      .match(/^(\d{1,2}):(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/);
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    const s = Number(m[3]);
    const fracRaw = m[4] || '0';
    const ms =
      fracRaw.length === 1
        ? Number(fracRaw) * 100
        : fracRaw.length === 2
          ? Number(fracRaw) * 10
          : Number(fracRaw.slice(0, 3));
    return h * 3600 + min * 60 + s + ms / 1000;
  };

  const cleanAssDialogueText = (rawText: string): string => {
    // Drop vector drawing runs switched on with \p1..\p9 up to \p0 or end of string
    let s = String(rawText || '').replace(
      /\{[^}]*\\p[1-9][^}]*\}[\s\S]*?(?=\{[^}]*\\p0[^}]*\}|$)/gi,
      ''
    );
    // Strip all remaining ASS override blocks {...}
    s = s.replace(/\{[^}]*\}/g, '');
    // Convert ASS hard/soft breaks and hard spaces
    s = s.replace(/\\N/gi, '\n').replace(/\\n/g, '\n').replace(/\\h/gi, ' ');
    // Strip common HTML font/color tags if embedded
    s = s.replace(/<\/?[^>]+>/g, '');
    // Clean whitespace line by line
    const lines = s
      .split('\n')
      .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
      .filter(Boolean);
    const cleaned = lines.join('\n').trim();
    if (!cleaned) return '';
    // Reject residual vector geometry coordinates (e.g., "m 0 0 l 120 0 120 80...")
    if (/^[mlbscpn\s\d.,-]{10,}$/i.test(cleaned) && !/[a-z]{3,}/i.test(cleaned)) {
      return '';
    }
    return cleaned;
  };

  const convertAssToWebVtt = (assText: string): string => {
    const lines = String(assText || '').replace(/\r\n?/g, '\n').split('\n');
    let inEvents = false;
    let formatCols = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];

    interface RawCue {
      start: number;
      end: number;
      style: string;
      text: string;
    }
    const rawCues: RawCue[] = [];

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith('[')) {
        inEvents = /^\[Events\]$/i.test(line);
        continue;
      }
      if (inEvents && /^Format:/i.test(line)) {
        formatCols = line
          .slice('Format:'.length)
          .split(',')
          .map((c) => c.trim().toLowerCase());
        continue;
      }
      if (!/^Dialogue:/i.test(line)) continue;

      const payload = line.slice('Dialogue:'.length).trimStart();
      const colCount = formatCols.length;
      const parts: string[] = [];
      let cursor = 0;
      for (let i = 0; i < colCount - 1; i += 1) {
        const commaIdx = payload.indexOf(',', cursor);
        if (commaIdx === -1) break;
        parts.push(payload.slice(cursor, commaIdx).trim());
        cursor = commaIdx + 1;
      }
      parts.push(payload.slice(cursor));
      if (parts.length < colCount) continue;

      const startIdx = formatCols.indexOf('start');
      const endIdx = formatCols.indexOf('end');
      const styleIdx = formatCols.indexOf('style');
      const effectIdx = formatCols.indexOf('effect');
      const textIdx = formatCols.indexOf('text');
      if (startIdx < 0 || endIdx < 0 || textIdx < 0) continue;

      const effect = effectIdx >= 0 ? parts[effectIdx].toLowerCase() : '';
      if (effect && /^(?:fx|template|karaoke)\b/.test(effect)) continue;

      const start = parseAssTimestampToSeconds(parts[startIdx]);
      const end = parseAssTimestampToSeconds(parts[endIdx]);
      if (start === null || end === null || end <= start) continue;

      const style = styleIdx >= 0 ? parts[styleIdx].toLowerCase() : '';
      const rawContent = parts[textIdx];
      const isSignsOrFxStyle = /\b(?:op|ed|karaoke|romaji|kanji|signs?|ts|logo|eyecatch|credits|staff)\b/i.test(
        style
      );
      // Skip custom texture/dingbat fonts (e.g. \fnGrain film-grain overlay, Wingdings) & invisible alpha masks on Signs/FX layers
      if (/\\fn(?:grain|wingdings\d*|webdings|symbol|marlett|dingbats)\b/i.test(rawContent)) {
        continue;
      }
      if (isSignsOrFxStyle && /\\1a&h(?:fe|ff)&/i.test(rawContent) && /\\bord|\\4a|\\shad/i.test(rawContent)) {
        continue;
      }
      // Skip explicit drawing tags on tiny/empty lines before cleaning
      if (/\\p[1-9]/.test(rawContent) && !/\\p0/.test(rawContent)) {
        const prefixCheck = cleanAssDialogueText(rawContent);
        if (!prefixCheck) continue;
      }

      const text = cleanAssDialogueText(rawContent);
      if (!text) continue;

      // Reject subsetted-font glyph codes on Signs styles (mixed upper+lower+digits/symbols in a single non-word token)
      if (
        isSignsOrFxStyle &&
        !/\s/.test(text) &&
        text.length >= 6 &&
        /[A-Z]/.test(text) &&
        /[a-z]/.test(text) &&
        (/[0-9]/.test(text) || /^[!@#$%^&*]/.test(text) || /['"`~][A-Za-z0-9]/.test(text))
      ) {
        continue;
      }

      // Drop ultra-short motion-tracked sign/karaoke animation snippets (< 140ms) on OP/ED/Signs styles
      if (isSignsOrFxStyle && end - start < 0.14 && text.length < 18) {
        continue;
      }

      rawCues.push({ start, end, style, text });
    }

    if (rawCues.length === 0) return 'WEBVTT\n\n';

    // Group by identical text and merge overlapping or back-to-back motion-tracked/layered cues
    const byText = new Map<string, Array<{ start: number; end: number; text: string }>>();
    for (const cue of rawCues) {
      const key = cue.text.replace(/\s+/g, ' ').trim();
      let list = byText.get(key);
      if (!list) {
        list = [];
        byText.set(key, list);
      }
      list.push({ start: cue.start, end: cue.end, text: cue.text });
    }

    const mergedCues: Array<{ start: number; end: number; text: string }> = [];
    for (const group of byText.values()) {
      group.sort((a, b) => a.start - b.start || a.end - b.end);
      let current = { ...group[0] };
      for (let i = 1; i < group.length; i += 1) {
        const next = group[i];
        if (next.start <= current.end + 0.14) {
          current.end = Math.max(current.end, next.end);
        } else {
          mergedCues.push(current);
          current = { ...next };
        }
      }
      mergedCues.push(current);
    }

    mergedCues.sort((a, b) => a.start - b.start || a.end - b.end);

    const out: string[] = ['WEBVTT', ''];
    for (let i = 0; i < mergedCues.length; i += 1) {
      const cue = mergedCues[i];
      out.push(String(i + 1));
      out.push(`${formatVttTime(cue.start)} --> ${formatVttTime(cue.end)}`);
      out.push(cue.text);
      out.push('');
    }
    return out.join('\n');
  };

  const recordSharedSubtitles = (
    anilistId: string,
    episodeNum: number,
    subs: Array<{ lang: string; url: string; source?: string }>,
    sourceName?: string
  ) => {
    const cleanId = String(anilistId || '').replace(/^anilist-/i, '').trim();
    if (!cleanId || !Array.isArray(subs) || subs.length === 0) return;
    const realSubs = subs.filter(
      (s) =>
        s?.url &&
        !String(s.url).includes('/api/subtitles.vtt') &&
        !isBinaryOrUnsupportedSubtitleUrl(s.url)
    );
    if (realSubs.length === 0) return;

    const key = `${cleanId}:${episodeNum}`;
    const existing = sharedSubtitleCache.get(key);
    const merged = existing && existing.expiresAt > Date.now() ? [...existing.subtitles] : [];
    const seenUrls = new Set(merged.map((m) => m.url));
    for (const sub of realSubs) {
      if (seenUrls.has(sub.url)) continue;
      seenUrls.add(sub.url);
      merged.push({
        lang: inferSubtitleLangLabel(sub.lang, sub.url),
        url: sub.url,
        ...(sourceName || sub.source ? { source: sub.source || sourceName } : {}),
      });
    }
    merged.sort(
      (a, b) => getSubtitleTrackRank(a.lang, a.url) - getSubtitleTrackRank(b.lang, b.url)
    );
    if (sharedSubtitleCache.size > 400) {
      sharedSubtitleCache.clear();
    }
    sharedSubtitleCache.set(key, {
      expiresAt: Date.now() + 30 * 60_000,
      subtitles: merged,
    });
  };

  const ANIVEXA_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36';
  const FLIX_IMAGE_XOR_KEY = Uint8Array.from([
    157, 42, 241, 71, 179, 142, 92, 112, 166, 25, 228, 59, 216, 98, 15, 197,
  ]);

  let anivexaWorkerPromise: Promise<{
    fetch: (request: globalThis.Request, env?: Record<string, string>) => Promise<globalThis.Response>;
  }> | null = null;
  let anivexaWreqPromise: Promise<{
    wreqFetch: (
      url: string,
      options?: Record<string, unknown>
    ) => Promise<globalThis.Response>;
  } | null> | null = null;

  const getAnivexaWorker = () => {
    if (!anivexaWorkerPromise) {
      anivexaWorkerPromise = (async () => {
        try {
          const mod = await import('./anivexa-api/index.js');
          if (mod?.default) return mod.default;
        } catch {
          // Fallback for Vercel serverless lambda directory layout
        }
        try {
          const absUrl = pathToFileURL(path.resolve(process.cwd(), 'anivexa-api/index.js')).href;
          const mod = await import(/* @vite-ignore */ absUrl);
          return mod?.default || null;
        } catch {
          return null;
        }
      })();
    }
    return anivexaWorkerPromise;
  };

  const getAnivexaWreq = () => {
    if (!anivexaWreqPromise) {
      anivexaWreqPromise = (async () => {
        try {
          return await import('./anivexa-api/core/wreq.js');
        } catch {
          try {
            const absUrl = pathToFileURL(path.resolve(process.cwd(), 'anivexa-api/core/wreq.js')).href;
            return await import(/* @vite-ignore */ absUrl);
          } catch {
            return null;
          }
        }
      })();
    }
    return anivexaWreqPromise;
  };

  if (!process.env.VERCEL && !process.env.AWS_LAMBDA_FUNCTION_NAME && !process.env.NOW_REGION) {
    setTimeout(() => {
      void getAnivexaWorker().catch(() => {});
      void getAnivexaWreq().catch(() => {});
    }, 250);
  }

  const isSafePublicHttpUrl = (rawUrl: string): URL | null => {
    try {
      let cleaned = String(rawUrl || '').trim();
      if (/^http:\/\/(?:burg-two|burgani)\.vercel\.app(?:[/?#:].*)?$/i.test(cleaned)) {
        cleaned = cleaned.replace(/^http:\/\//i, 'https://');
      }
      const parsed = new URL(cleaned);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      if (parsed.username || parsed.password) return null;
      const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
      if (
        !host ||
        !host.includes('.') ||
        /^\d+$/.test(host) ||
        /^(?:0x[0-9a-f]+|0[0-7]+)(?:\.|$)/i.test(host) ||
        host === 'localhost' ||
        host === '0.0.0.0' ||
        host === '::' ||
        host === '[::]' ||
        host === '::1' ||
        host === '[::1]' ||
        host === 'metadata.google.internal' ||
        host.endsWith('.local') ||
        host.endsWith('.localhost') ||
        host.endsWith('.internal') ||
        host.endsWith('.arpa') ||
        /^0\./.test(host) ||
        /^127\./.test(host) ||
        /^10\./.test(host) ||
        /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) ||
        /^169\.254\./.test(host) ||
        /^192\.168\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
        /^\[?::ffff:/i.test(host) ||
        /^\[?fe80:/i.test(host) ||
        /^\[?f[cd][0-9a-f]{2}:/i.test(host)
      ) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  };

  const fetchUpstreamAsset = async (
    targetUrl: URL,
    referer?: string,
    timeoutMs = 10500
  ): Promise<globalThis.Response> => {
    const safeReferer = referer ? isSafePublicHttpUrl(referer) : null;
    const host = targetUrl.hostname.toLowerCase();
    const isOpenSubtitlesHost = host.endsWith('opensubtitles.org');
    const headers: Record<string, string> = {
      'User-Agent': isOpenSubtitlesHost ? 'TemporaryUserAgent' : ANIVEXA_UA,
      Accept: '*/*',
    };
    if (isOpenSubtitlesHost) {
      headers['X-User-Agent'] = 'TemporaryUserAgent';
    }
    if (safeReferer && !isOpenSubtitlesHost) {
      headers.Referer = safeReferer.href;
      headers.Origin = safeReferer.origin;
    }

    const disableWreq = process.env.BURG_DISABLE_WREQ === '1';
    const preferWreq =
      !disableWreq && (host.includes('settlar.io') || host.includes('ani.pm'));

    const assertSafeRedirectTarget = (resp: globalThis.Response) => {
      if (resp.url && !isSafePublicHttpUrl(resp.url)) {
        throw new Error('Blocked unsafe upstream redirect destination');
      }
      return resp;
    };

    const wreqMod = !disableWreq ? await getAnivexaWreq() : null;
    if (preferWreq && wreqMod?.wreqFetch) {
      try {
        return assertSafeRedirectTarget(
          await wreqMod.wreqFetch(targetUrl.href, {
            session: host.includes('settlar') || host.includes('ani.pm') ? 'anipm' : 'hlsproxy',
            timeoutMs: Math.min(timeoutMs, 5000),
            signal: AbortSignal.timeout(Math.min(timeoutMs, 5000)),
            headers,
          })
        );
      } catch (err) {
        if ((err as Error)?.message?.includes('Blocked unsafe')) throw err;
        // Fall through to standard fetch
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const upstream = assertSafeRedirectTarget(
        await fetch(targetUrl.href, {
          headers,
          signal: controller.signal,
        })
      );
      if ((upstream.status === 403 || upstream.status === 503) && wreqMod?.wreqFetch) {
        try {
          return assertSafeRedirectTarget(
            await wreqMod.wreqFetch(targetUrl.href, {
              session: 'hlsproxy',
              timeoutMs: Math.min(timeoutMs, 4500),
              signal: AbortSignal.timeout(Math.min(timeoutMs, 4500)),
              headers,
            })
          );
        } catch (err) {
          if ((err as Error)?.message?.includes('Blocked unsafe')) throw err;
          return upstream;
        }
      }
      return upstream;
    } finally {
      clearTimeout(timer);
    }
  };

  const decryptFlixManifest = (bodyBuffer: Buffer, playlistKey?: string): string | null => {
    const trimmed = bodyBuffer.toString('utf8').trim();
    if (trimmed.startsWith('#EXTM3U')) return trimmed;
    if (!playlistKey) return null;
    try {
      const key = Buffer.from(playlistKey, 'base64');
      const payload = Buffer.from(trimmed, 'base64');
      if (key.length === 0 || payload.length === 0) return null;
      const out = Buffer.alloc(payload.length);
      for (let i = 0; i < payload.length; i += 1) {
        out[i] = payload[i] ^ key[i % key.length];
      }
      const decoded = out.toString('utf8').trim();
      return decoded.startsWith('#EXTM3U') ? decoded : null;
    } catch {
      return null;
    }
  };

  const unwrapFlixImageSegment = (bodyBuffer: Buffer): Buffer => {
    let offset = 0;
    let needsXor = false;
    const isWebp =
      bodyBuffer.length > 12 &&
      bodyBuffer[0] === 0x52 &&
      bodyBuffer[1] === 0x49 &&
      bodyBuffer[2] === 0x46 &&
      bodyBuffer[3] === 0x46 &&
      bodyBuffer[8] === 0x57 &&
      bodyBuffer[9] === 0x45 &&
      bodyBuffer[10] === 0x42 &&
      bodyBuffer[11] === 0x50;
    const isPng =
      bodyBuffer.length > 8 &&
      bodyBuffer[0] === 0x89 &&
      bodyBuffer[1] === 0x50 &&
      bodyBuffer[2] === 0x4e &&
      bodyBuffer[3] === 0x47 &&
      bodyBuffer[4] === 0x0d &&
      bodyBuffer[5] === 0x0a &&
      bodyBuffer[6] === 0x1a &&
      bodyBuffer[7] === 0x0a;

    if (isWebp) {
      offset = 12;
      needsXor = bodyBuffer[offset] !== 0x47;
    } else if (isPng) {
      offset = 8;
      needsXor = bodyBuffer[offset] !== 0x47;
    }
    if (!offset) return bodyBuffer;
    const out = Buffer.from(bodyBuffer.subarray(offset));
    if (needsXor) {
      for (let i = 0; i < out.length; i += 1) {
        out[i] ^= FLIX_IMAGE_XOR_KEY[i % FLIX_IMAGE_XOR_KEY.length];
      }
    }
    return out;
  };

  const buildHlsProxyUrl = (
    targetUrl: string,
    referer?: string,
    pkey?: string,
    unwrap = false,
    prefix = ''
  ): string => {
    const params = new URLSearchParams({ url: targetUrl });
    if (referer) params.set('referer', referer);
    if (pkey) params.set('pkey', pkey);
    if (unwrap) params.set('unwrap', '1');
    if (prefix) params.set('abs', '1');
    return `${prefix}/api/hls-proxy?${params.toString()}`;
  };

  const buildMediaProxyUrl = (targetUrl: string, referer?: string, prefix = ''): string => {
    const params = new URLSearchParams({ url: targetUrl });
    if (referer) params.set('referer', referer);
    return `${prefix}/api/media-proxy?${params.toString()}`;
  };

  const buildSubProxyUrl = (targetUrl: string, referer?: string, prefix = ''): string => {
    const params = new URLSearchParams({ url: targetUrl });
    if (referer) params.set('referer', referer);
    return `${prefix}/api/sub-proxy?${params.toString()}`;
  };

  const rewriteM3u8Manifest = (
    manifestText: string,
    baseUrl: string,
    referer?: string,
    pkey?: string,
    prefix = ''
  ): string => {
    const hasFlixSegments = Boolean(pkey);
    const resolveUri = (rawRef: string) => {
      try {
        return new URL(rawRef.trim(), baseUrl).href;
      } catch {
        return rawRef.trim();
      }
    };

    return manifestText
      .split(/\r?\n/)
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return line;
        if (trimmed.startsWith('#')) {
          return line.replace(/URI="([^"]+)"/gi, (_match, rawUri: string) => {
            const abs = resolveUri(rawUri);
            const isSub = /\.vtt(\?|$)/i.test(abs);
            const proxied = isSub
              ? buildSubProxyUrl(abs, referer, prefix)
              : buildHlsProxyUrl(abs, referer, pkey, false, prefix);
            return `URI="${proxied}"`;
          });
        }
        const absUrl = resolveUri(trimmed);
        const isChildM3u8 = /\.m3u8(\?|$)/i.test(absUrl);
        return buildHlsProxyUrl(
          absUrl,
          referer,
          pkey,
          !isChildM3u8 && hasFlixSegments,
          prefix
        );
      })
      .join('\n');
  };

  interface ResolvedAudioTrackItem {
    id: string;
    subjectId?: string;
    label: string;
    langName?: string;
    langCode: string;
    isOriginal?: boolean;
  }

  interface AnivexaResolvedStream {
    provider: string;
    latencyMs: number;
    probedCount?: number;
    proxiedUrl: string;
    subtitles: Array<{ lang: string; url: string }>;
    audioTracks?: ResolvedAudioTrackItem[];
    intro?: { start: number; end: number };
    outro?: { start: number; end: number };
  }

  interface ProviderHealthMetrics {
    avgLatencyMs: number;
    successCount: number;
    failStreak: number;
    cooldownUntil: number;
  }

  const providerHealthMap = new Map<string, ProviderHealthMetrics>();

  const recordProviderSuccess = (provider: string, latencyMs: number) => {
    const prev = providerHealthMap.get(provider);
    const smoothed = prev
      ? Math.round(prev.avgLatencyMs * 0.6 + latencyMs * 0.4)
      : latencyMs;
    providerHealthMap.set(provider, {
      avgLatencyMs: Math.max(80, smoothed),
      successCount: (prev?.successCount ?? 0) + 1,
      failStreak: 0,
      cooldownUntil: 0,
    });
  };

  const recordProviderFailure = (provider: string) => {
    const prev = providerHealthMap.get(provider);
    const nextStreak = (prev?.failStreak ?? 0) + 1;
    const cooldownMs = nextStreak >= 3 ? 90_000 : 25_000;
    providerHealthMap.set(provider, {
      avgLatencyMs: prev?.avgLatencyMs ?? 3000,
      successCount: prev?.successCount ?? 0,
      failStreak: nextStreak,
      cooldownUntil: Date.now() + cooldownMs,
    });
  };

  const rankProvidersByHealth = (providers: string[]): string[] => {
    const now = Date.now();
    return providers
      .map((name, idx) => {
        const health = providerHealthMap.get(name);
        const coolingDown = Boolean(health && health.cooldownUntil > now);
        const score = coolingDown
          ? 100_000 + idx
          : health && health.successCount > 0
            ? health.avgLatencyMs + health.failStreak * 1500
            : 1800 + idx * 140;
        return { name, score };
      })
      .sort((a, b) => a.score - b.score)
      .map((item) => item.name);
  };

  const cacheHlsSegment = (
    cacheKey: string,
    contentType: string,
    body: Buffer,
    ttlMs = 120_000
  ) => {
    if (body.length === 0 || body.length > 4 * 1024 * 1024) return;
    const maxSegments = process.env.VERCEL ? 24 : 64;
    while (hlsSegmentCache.size >= maxSegments) {
      const oldestKey = hlsSegmentCache.keys().next().value;
      if (!oldestKey) break;
      hlsSegmentCache.delete(oldestKey);
    }
    hlsSegmentCache.set(cacheKey, {
      expiresAt: Date.now() + ttlMs,
      contentType,
      body,
    });
  };

  const sanitizeMediaSegmentContentType = (
    rawType: string | null | undefined,
    urlPath: string,
    bodyOut: Buffer,
    unwrap: boolean
  ): string => {
    if (unwrap) return 'video/mp2t';
    const lower = String(rawType || '').trim().toLowerCase();
    if (bodyOut.length >= 188 && bodyOut[0] === 0x47) {
      return 'video/mp2t';
    }
    if (/\.ts(\?|$)/i.test(urlPath)) {
      return 'video/mp2t';
    }
    if (/\.m4s(\?|$)|\.mp4(\?|$)/i.test(urlPath)) {
      return 'video/mp4';
    }
    if (bodyOut.length === 16 || /\.key(\?|$)|\.bin(\?|$)/i.test(urlPath)) {
      return 'application/octet-stream';
    }
    if (!lower || lower.startsWith('text/') || lower.includes('trolltech')) {
      return bodyOut.length > 64 ? 'video/mp2t' : 'application/octet-stream';
    }
    return String(rawType).trim();
  };

  const prewarmFirstMediaSegments = async (
    childPlain: string,
    childBaseUrl: string,
    referer?: string,
    playlistKey?: string
  ): Promise<void> => {
    const unwrapSegments = Boolean(playlistKey);
    const urlsToWarm: string[] = [];
    let mediaSegCount = 0;
    for (const rawLine of childPlain.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith('#EXT-X-MAP:')) {
        const uriMatch = line.match(/URI="([^"]+)"/i);
        if (uriMatch?.[1]) {
          try {
            urlsToWarm.push(new URL(uriMatch[1].trim(), childBaseUrl).href);
          } catch {
            // Ignore malformed init URI
          }
        }
        continue;
      }
      if (!line.startsWith('#')) {
        try {
          urlsToWarm.push(new URL(line, childBaseUrl).href);
          mediaSegCount += 1;
          if (mediaSegCount >= 2) break;
        } catch {
          // Ignore malformed segment URI
        }
      }
    }

    await Promise.all(
      urlsToWarm.slice(0, 3).map(async (segUrlRaw) => {
        const segParsed = isSafePublicHttpUrl(segUrlRaw);
        if (!segParsed) return;
        const segKey = `${segParsed.href}|${referer || ''}|${playlistKey || ''}|${unwrapSegments ? '1' : '0'}`;
        const existing = hlsSegmentCache.get(segKey);
        if (existing && existing.expiresAt > Date.now()) return;
        try {
          const upstream = await fetchUpstreamAsset(segParsed, referer, 3500);
          if (!upstream.ok) return;
          const rawBuf = Buffer.from(await upstream.arrayBuffer());
          const bodyOut = unwrapSegments ? unwrapFlixImageSegment(rawBuf) : rawBuf;
          const contentType = sanitizeMediaSegmentContentType(
            upstream.headers.get('content-type'),
            segParsed.pathname,
            bodyOut,
            unwrapSegments
          );
          cacheHlsSegment(segKey, contentType, bodyOut, 120_000);
        } catch {
          // Best-effort prewarm of initial segment
        }
      })
    );
  };

  const verifyAndPrewarmChildManifest = async (
    childUrlRaw: string,
    referer?: string,
    playlistKey?: string
  ): Promise<void> => {
    const childParsed = isSafePublicHttpUrl(childUrlRaw);
    if (!childParsed) return;
    const childCacheKey = `${childParsed.href}|${referer || ''}|${playlistKey || ''}`;
    const cachedChild = hlsManifestCache.get(childCacheKey);
    if (cachedChild && cachedChild.expiresAt > Date.now()) return;
    try {
      const upstream = await fetchUpstreamAsset(childParsed, referer, 3000);
      if (!upstream.ok) return;
      const rawBuf = Buffer.from(await upstream.arrayBuffer());
      const decoded = decryptFlixManifest(rawBuf, playlistKey);
      const plain = decoded ?? rawBuf.toString('utf8');
      if (!plain.trim().startsWith('#EXTM3U')) return;
      const finalUrl = upstream.url || childParsed.href;
      const rewritten = rewriteM3u8Manifest(plain, finalUrl, referer, playlistKey);
      if (hlsManifestCache.size > 400) {
        hlsManifestCache.clear();
      }
      hlsManifestCache.set(childCacheKey, {
        expiresAt: Date.now() + 90_000,
        body: rewritten,
      });
      void prewarmFirstMediaSegments(plain, finalUrl, referer, playlistKey);
    } catch {
      // Child variant prewarm is best-effort
    }
  };

  const extractChildManifestUrls = (masterPlain: string, baseUrl: string): string[] => {
    const lines = masterPlain.split(/\r?\n/);
    const urls: string[] = [];
    // First audio URI if external audio group exists
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (line.startsWith('#EXT-X-MEDIA:') && /TYPE=AUDIO/i.test(line)) {
        const uriMatch = line.match(/URI="([^"]+)"/i);
        if (uriMatch?.[1]) {
          try {
            urls.push(new URL(uriMatch[1].trim(), baseUrl).href);
            break;
          } catch {
            // Ignore malformed URI
          }
        }
      }
    }
    // Highest/first video variant playlist
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].trim().startsWith('#EXT-X-STREAM-INF')) {
        const nextLine = (lines[i + 1] || '').trim();
        if (nextLine && !nextLine.startsWith('#')) {
          try {
            urls.push(new URL(nextLine, baseUrl).href);
            break;
          } catch {
            // Ignore malformed URI
          }
        }
      }
    }
    return urls;
  };

  const extractAudioTracksFromM3u8 = (masterPlain: string): ResolvedAudioTrackItem[] => {
    const mapLangMeta = (rawLang: string, rawName: string): ResolvedAudioTrackItem | null => {
      const combined = `${rawLang} ${rawName}`.trim().toLowerCase();
      if (!combined) return null;
      const code = rawLang.trim().toLowerCase().slice(0, 3);
      if (code === 'ja' || code === 'jpn' || /\b(japanese|jpn|nihongo|original)\b/i.test(combined)) {
        return { id: 'sub', label: 'Sub (Japanese)', langName: 'Japanese', langCode: 'ja', isOriginal: true };
      }
      if (code === 'en' || code === 'eng' || /\b(english|eng)\b/i.test(combined)) {
        return { id: 'dub', label: 'Dub (English)', langName: 'English', langCode: 'en', isOriginal: false };
      }
      if (code === 'hi' || code === 'hin' || /\bhindi\b/i.test(combined)) {
        return { id: 'hi', label: 'Dub (Hindi)', langName: 'Hindi', langCode: 'hi', isOriginal: false };
      }
      const EXTRA_LANGS: Array<[RegExp, string, string]> = [
        [/^(es|spa)\b|\bspanish\b|\bespa[nñ]ol\b/i, 'es', 'Spanish'],
        [/^(id|ind)\b|\bindonesian\b/i, 'id', 'Indonesian'],
        [/^(ko|kor)\b|\bkorean\b/i, 'ko', 'Korean'],
        [/^(zh|chi|zho)\b|\bchinese\b|\bmandarin\b/i, 'zh', 'Chinese'],
        [/^(fr|fre|fra)\b|\bfrench\b/i, 'fr', 'French'],
        [/^(de|ger|deu)\b|\bgerman\b/i, 'de', 'German'],
        [/^(pt|por)\b|\bportuguese\b/i, 'pt', 'Portuguese'],
        [/^(ar|ara)\b|\barabic\b/i, 'ar', 'Arabic'],
        [/^(ru|rus)\b|\brussian\b/i, 'ru', 'Russian'],
        [/^(it|ita)\b|\bitalian\b/i, 'it', 'Italian'],
        [/^(th|tha)\b|\bthai\b/i, 'th', 'Thai'],
        [/^(vi|vie)\b|\bvietnamese\b/i, 'vi', 'Vietnamese'],
        [/^(ta|tam)\b|\btamil\b/i, 'ta', 'Tamil'],
        [/^(te|tel)\b|\btelugu\b/i, 'te', 'Telugu'],
      ];
      for (const [rx, c, pretty] of EXTRA_LANGS) {
        if (rx.test(rawLang) || rx.test(combined)) {
          return { id: c, label: `${pretty} Audio`, langName: pretty, langCode: c, isOriginal: false };
        }
      }
      const cleanName = rawName.trim() || rawLang.trim().toUpperCase();
      if (!cleanName || /^audio\s*\d*$/i.test(cleanName)) return null;
      const safeCode = rawLang.trim().toLowerCase().slice(0, 8) || cleanName.toLowerCase().slice(0, 8);
      return {
        id: safeCode,
        label: /audio|dub|sub/i.test(cleanName) ? cleanName : `${cleanName} Audio`,
        langName: cleanName,
        langCode: safeCode,
        isOriginal: false,
      };
    };

    const tracks: ResolvedAudioTrackItem[] = [];
    const seen = new Set<string>();
    for (const rawLine of masterPlain.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line.startsWith('#EXT-X-MEDIA:') || !/TYPE=AUDIO/i.test(line)) continue;
      const langMatch = line.match(/LANGUAGE="([^"]*)"/i);
      const nameMatch = line.match(/NAME="([^"]*)"/i);
      const parsed = mapLangMeta(langMatch?.[1] || '', nameMatch?.[1] || '');
      if (parsed && !seen.has(parsed.label.toLowerCase())) {
        seen.add(parsed.label.toLowerCase());
        tracks.push(parsed);
      }
    }
    return tracks;
  };

  const mergeVerifiedAudioTracks = (
    embeddedTracks: ResolvedAudioTrackItem[],
    subAvailable: boolean,
    dubAvailable: boolean
  ): ResolvedAudioTrackItem[] => {
    const merged: ResolvedAudioTrackItem[] = [];
    const seenKeys = new Set<string>();
    const pushUnique = (item: ResolvedAudioTrackItem) => {
      const key = `${item.langCode.toLowerCase()}::${item.label.toLowerCase()}`;
      if (seenKeys.has(key) || seenKeys.has(item.label.toLowerCase())) return;
      seenKeys.add(key);
      seenKeys.add(item.label.toLowerCase());
      merged.push(item);
    };

    if (subAvailable && !embeddedTracks.some((t) => t.langCode === 'ja' || t.isOriginal)) {
      pushUnique({
        id: 'sub',
        label: 'Sub (Japanese)',
        langName: 'Japanese',
        langCode: 'ja',
        isOriginal: true,
      });
    }
    if (dubAvailable && !embeddedTracks.some((t) => t.langCode === 'en')) {
      pushUnique({
        id: 'dub',
        label: 'Dub (English)',
        langName: 'English',
        langCode: 'en',
        isOriginal: false,
      });
    }
    for (const t of embeddedTracks) {
      pushUnique(t);
    }
    return merged;
  };

  const verifyAndPrewarmStreamCandidate = async (
    rawUrl: string,
    referer?: string,
    playlistKey?: string,
    externalSignal?: AbortSignal
  ): Promise<{ ok: boolean; audioTracks: ResolvedAudioTrackItem[] }> => {
    if (externalSignal?.aborted) return { ok: false, audioTracks: [] };
    const parsed = isSafePublicHttpUrl(rawUrl);
    if (!parsed) return { ok: false, audioTracks: [] };
    const cacheKey = `${parsed.href}|${referer || ''}|${playlistKey || ''}`;
    const existing = hlsManifestCache.get(cacheKey);
    if (existing && existing.expiresAt > Date.now()) {
      const cachedAudio = manifestAudioCache.get(cacheKey);
      return {
        ok: true,
        audioTracks: cachedAudio && cachedAudio.expiresAt > Date.now() ? cachedAudio.tracks : [],
      };
    }

    try {
      const upstream = await fetchUpstreamAsset(parsed, referer, 3000);
      if (externalSignal?.aborted || !upstream.ok) return { ok: false, audioTracks: [] };
      const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
      let detectedAudioTracks: ResolvedAudioTrackItem[] = [];
      if (
        Boolean(playlistKey) ||
        contentType.includes('mpegurl') ||
        contentType.includes('text/') ||
        /\.(?:m3u8|txt)(\?|$)/i.test(parsed.pathname) ||
        parsed.pathname.includes('/v1/object/') ||
        parsed.hostname.includes('settlar.io')
      ) {
        const rawBuf = Buffer.from(await upstream.arrayBuffer());
        const decoded = decryptFlixManifest(rawBuf, playlistKey);
        const plain = decoded ?? rawBuf.toString('utf8');
        if (!plain.trim().startsWith('#EXTM3U')) {
          return { ok: false, audioTracks: [] };
        }
        detectedAudioTracks = extractAudioTracksFromM3u8(plain);
        if (manifestAudioCache.size > 300) manifestAudioCache.clear();
        manifestAudioCache.set(cacheKey, {
          expiresAt: Date.now() + 180_000,
          tracks: detectedAudioTracks,
        });

        const finalUrl = upstream.url || parsed.href;
        const rewritten = rewriteM3u8Manifest(plain, finalUrl, referer, playlistKey);
        if (hlsManifestCache.size > 400) {
          hlsManifestCache.clear();
        }
        hlsManifestCache.set(cacheKey, {
          expiresAt: Date.now() + 90_000,
          body: rewritten,
        });

        // Pre-warm first child video & audio playlists in background so player startup is near-instant
        const childUrls = extractChildManifestUrls(plain, finalUrl);
        for (const childUrl of childUrls) {
          void verifyAndPrewarmChildManifest(childUrl, referer, playlistKey);
        }
      }
      return { ok: true, audioTracks: detectedAudioTracks };
    } catch {
      return { ok: false, audioTracks: [] };
    }
  };

  const fetchSingleAnivexaProvider = async (
    worker: { fetch: (request: globalThis.Request, env?: Record<string, string>) => Promise<globalThis.Response> },
    provider: string,
    anilistId: string,
    episodeNum: number,
    audioMode: 'sub' | 'dub',
    timeoutMs: number,
    externalSignal?: AbortSignal,
    bypassCooldown = false
  ): Promise<AnivexaResolvedStream> => {
    if (externalSignal?.aborted) {
      throw new Error('Aborted');
    }
    const startedAt = Date.now();
    const failKey = `${provider}:${anilistId}:${episodeNum}:${audioMode}`;
    if (!bypassCooldown) {
      const cachedStream = providerResultCache.get(failKey);
      if (cachedStream && cachedStream.expiresAt > Date.now()) {
        return cachedStream.stream;
      }
      const failedUntil = failedProviderCache.get(failKey);
      if (failedUntil && failedUntil > Date.now()) {
        throw new Error('Provider in cooldown');
      }
    }

    let sharedTask = inflightProviderFetch.get(failKey);
    if (!sharedTask) {
      sharedTask = (async (): Promise<AnivexaResolvedStream> => {
        const watchPath = `/watch/${provider}/${anilistId}/${audioMode}/${provider}-${episodeNum}`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        let res: globalThis.Response;
        try {
          res = await Promise.race([
            worker.fetch(new Request(`https://burg.internal${watchPath}`), {
              API_VERSION: '2.3',
            }),
            new Promise<never>((_resolve, reject) => {
              controller.signal.addEventListener(
                'abort',
                () => reject(new Error('Provider timeout')),
                { once: true }
              );
            }),
          ]);
        } catch (err) {
          recordProviderFailure(provider);
          throw err;
        } finally {
          clearTimeout(timer);
        }

        if (!res.ok) {
          failedProviderCache.set(failKey, Date.now() + 45_000);
          recordProviderFailure(provider);
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json().catch(() => null)) as {
          intro?: { start?: number; end?: number } | null;
          outro?: { start?: number; end?: number } | null;
          streams?: Array<{
            url?: string;
            type?: string;
            server?: string;
            audio?: string;
            referer?: string;
            headers?: { Referer?: string; referer?: string };
            playlist_key?: string;
            key?: string;
            intro?: { start?: number; end?: number } | null;
            outro?: { start?: number; end?: number } | null;
            subtitles?: Array<{
              url?: string;
              label?: string;
              language?: string;
              lang?: string;
              srclang?: string;
              default?: boolean;
              format?: string;
              headers?: { Referer?: string };
            }>;
          }>;
        } | null;

        if (!data || !Array.isArray(data.streams)) {
          failedProviderCache.set(failKey, Date.now() + 45_000);
          recordProviderFailure(provider);
          throw new Error('No streams');
        }
        const hlsCandidates = data.streams.filter(
          (s) =>
            s &&
            typeof s.url === 'string' &&
            /^https?:\/\//i.test(s.url) &&
            s.type !== 'embed' &&
            (s.type === 'hls' || s.type === 'mp4' || /\.m3u8(\?|$)/i.test(s.url))
        );
        if (hlsCandidates.length === 0) {
          failedProviderCache.set(failKey, Date.now() + 45_000);
          recordProviderFailure(provider);
          throw new Error('No HLS candidates');
        }

        const orderedCandidates = [
          ...hlsCandidates.filter((s) => !s.playlist_key && !s.key),
          ...hlsCandidates.filter((s) => Boolean(s.playlist_key || s.key)),
        ];

        const getCandMeta = (cand: (typeof orderedCandidates)[number]) => {
          const headerReferer = cand.headers?.Referer || cand.headers?.referer;
          const candReferer =
            typeof cand.referer === 'string' && cand.referer
              ? cand.referer
              : typeof headerReferer === 'string' && headerReferer
                ? headerReferer
                : provider === 'reanime'
                  ? 'https://flixcloud.cc/'
                  : provider === 'anipm'
                    ? 'https://embed.settlar.io/'
                    : provider === 'kaa'
                      ? 'https://krussdomi.com/'
                      : undefined;
          const candPkey =
            typeof cand.playlist_key === 'string' && cand.playlist_key
              ? cand.playlist_key
              : typeof cand.key === 'string' && cand.key
                ? cand.key
                : undefined;
          return { candReferer, candPkey };
        };

        const candRaceController = new AbortController();
        let chosen: (typeof orderedCandidates)[number] | null = null;
        let chosenAudioTracks: ResolvedAudioTrackItem[] = [];
        try {
          const picked = await Promise.any(
            orderedCandidates.slice(0, 2).map(async (candidate) => {
              if (!candidate?.url) throw new Error('Empty URL');
              const { candReferer, candPkey } = getCandMeta(candidate);
              let candidateAudioTracks: ResolvedAudioTrackItem[] = [];
              if (candidate.type === 'hls' || /\.m3u8(\?|$)/i.test(candidate.url) || candPkey) {
                const probe = await verifyAndPrewarmStreamCandidate(
                  candidate.url,
                  candReferer,
                  candPkey,
                  candRaceController.signal
                );
                if (!probe.ok) throw new Error('Manifest check failed');
                candidateAudioTracks = probe.audioTracks;
              } else {
                const mediaTarget = isSafePublicHttpUrl(candidate.url);
                if (!mediaTarget) throw new Error('Unsafe media URL');
                const safeRef = candReferer ? isSafePublicHttpUrl(candReferer) : null;
                const mediaCheck = await fetch(mediaTarget.href, {
                  method: 'GET',
                  headers: {
                    'User-Agent': ANIVEXA_UA,
                    Range: 'bytes=0-63',
                    ...(safeRef ? { Referer: safeRef.href, Origin: safeRef.origin } : {}),
                  },
                  signal: AbortSignal.any
                    ? AbortSignal.any([candRaceController.signal, AbortSignal.timeout(2800)])
                    : AbortSignal.timeout(2800),
                }).catch(() => null);
                const ctype = (mediaCheck?.headers.get('content-type') || '').toLowerCase();
                if (!mediaCheck || !mediaCheck.ok || ctype.includes('text/html')) {
                  throw new Error('Media stream unreachable');
                }
              }
              candRaceController.abort();
              return { candidate, candidateAudioTracks };
            })
          );
          chosen = picked.candidate;
          chosenAudioTracks = picked.candidateAudioTracks;
        } catch {
          chosen = null;
        }

        if (!chosen?.url) {
          failedProviderCache.set(failKey, Date.now() + 30_000);
          recordProviderFailure(provider);
          throw new Error('Upstream stream manifest unreachable');
        }

        const { candReferer: streamReferer, candPkey: playlistKey } = getCandMeta(chosen);
        const isHlsStream =
          chosen.type === 'hls' ||
          /\.m3u8(\?|$)/i.test(chosen.url) ||
          Boolean(playlistKey);
        const proxiedUrl = isHlsStream
          ? buildHlsProxyUrl(chosen.url, streamReferer, playlistKey, false)
          : buildMediaProxyUrl(chosen.url, streamReferer);

        const chosenSubs = Array.isArray(chosen.subtitles) ? chosen.subtitles : [];
        const sameAudioSiblingSubs = hlsCandidates
          .filter((c) => c !== chosen && (!chosen.audio || !c.audio || c.audio === chosen.audio))
          .flatMap((c) => (Array.isArray(c.subtitles) ? c.subtitles : []));
        const allRawSubs = [...chosenSubs, ...sameAudioSiblingSubs];

        const rankedRawSubs: Array<{ lang: string; url: string; rank: number }> = [];
        const seenSubUrls = new Set<string>();
        for (const sub of allRawSubs) {
          const rawKind = String((sub as { kind?: string }).kind || '').trim().toLowerCase();
          if (rawKind === 'thumbnails' || rawKind === 'chapters' || rawKind === 'metadata') {
            continue;
          }
          const subRecord = sub as { url?: string; file?: string; src?: string };
          const rawSubUrl = String(subRecord.url || subRecord.file || subRecord.src || '').trim();
          if (!rawSubUrl || isBinaryOrUnsupportedSubtitleUrl(rawSubUrl) || seenSubUrls.has(rawSubUrl)) {
            continue;
          }
          seenSubUrls.add(rawSubUrl);
          const subReferer = sub.headers?.Referer || streamReferer;
          const rawLabel = String(
            sub.label || sub.language || sub.lang || sub.srclang || ''
          ).trim();
          const langLabel = inferSubtitleLangLabel(rawLabel, rawSubUrl);
          rankedRawSubs.push({
            lang: langLabel,
            url: buildSubProxyUrl(rawSubUrl, subReferer),
            rank: getSubtitleTrackRank(langLabel, rawSubUrl, Boolean(sub.default)),
          });
        }
        rankedRawSubs.sort((a, b) => a.rank - b.rank);
        const usableSubs: Array<{ lang: string; url: string }> = rankedRawSubs.map(({ lang, url }) => ({
          lang,
          url,
        }));

        const rawIntro = chosen.intro ?? data.intro;
        const rawOutro = chosen.outro ?? data.outro;
        const intro =
          rawIntro && Number.isFinite(rawIntro.start) && Number.isFinite(rawIntro.end)
            ? { start: Number(rawIntro.start), end: Number(rawIntro.end) }
            : undefined;
        const outro =
          rawOutro && Number.isFinite(rawOutro.start) && Number.isFinite(rawOutro.end)
            ? { start: Number(rawOutro.start), end: Number(rawOutro.end) }
            : undefined;

        if (usableSubs.length > 0) {
          recordSharedSubtitles(anilistId, episodeNum, usableSubs, provider);
        }

        const elapsedMs = Date.now() - startedAt;
        recordProviderSuccess(provider, elapsedMs);

        const resolvedPayload: AnivexaResolvedStream = {
          provider,
          latencyMs: elapsedMs,
          proxiedUrl,
          subtitles: usableSubs,
          audioTracks: chosenAudioTracks,
          intro,
          outro,
        };
        if (providerResultCache.size > 200) {
          providerResultCache.clear();
        }
        providerResultCache.set(failKey, {
          expiresAt: Date.now() + 90_000,
          stream: resolvedPayload,
        });
        return resolvedPayload;
      })().finally(() => {
        inflightProviderFetch.delete(failKey);
      });

      inflightProviderFetch.set(failKey, sharedTask);
    }

    if (!externalSignal) {
      return sharedTask;
    }
    return Promise.race([
      sharedTask,
      new Promise<never>((_resolve, reject) => {
        if (externalSignal.aborted) {
          reject(new Error('Aborted'));
          return;
        }
        externalSignal.addEventListener('abort', () => reject(new Error('Aborted')), {
          once: true,
        });
      }),
    ]);
  };

  const resolveAnivexaHlsStream = async (
    anilistId: string,
    episodeNum: number,
    audioMode: 'sub' | 'dub',
    providers: string[],
    options?: { primaryCount?: number }
  ): Promise<AnivexaResolvedStream | null> => {
    const worker = await getAnivexaWorker();
    const uniqueProviders = Array.from(new Set(providers));
    if (uniqueProviders.length === 0) return null;

    // Preserve each server's dedicated primary provider(s) strictly BEFORE racing failover nodes
    const requestedPrimaryCount =
      typeof options?.primaryCount === 'number'
        ? Math.max(0, Math.min(uniqueProviders.length, options.primaryCount))
        : 1;
    const primaryProviders = uniqueProviders.slice(0, requestedPrimaryCount);
    const failoverProviders = rankProvidersByHealth(uniqueProviders.slice(requestedPrimaryCount));

    const raceSubset = async (subset: string[], bypassCooldown = false): Promise<AnivexaResolvedStream | null> => {
      if (subset.length === 0) return null;
      const raceController = new AbortController();
      try {
        const winner = await Promise.any(
          subset.map((provider, idx) =>
            fetchSingleAnivexaProvider(
              worker,
              provider,
              anilistId,
              episodeNum,
              audioMode,
              idx < 5 ? 6500 : 5000,
              raceController.signal,
              bypassCooldown
            )
          )
        );
        raceController.abort();
        return {
          ...winner,
          probedCount: uniqueProviders.length,
        };
      } catch {
        raceController.abort();
        return null;
      }
    };

    if (primaryProviders.length > 0) {
      const primaryWinner = await raceSubset(primaryProviders, false);
      if (primaryWinner) return primaryWinner;
    }

    if (failoverProviders.length > 0) {
      const failoverWinner = await raceSubset(failoverProviders, false);
      if (failoverWinner) return failoverWinner;
    }

    // If cooldowns blocked everything, make one fast parallel recovery pass ignoring cooldowns
    const recoveryPrimary = await raceSubset(primaryProviders.slice(0, 2), true);
    if (recoveryPrimary) return recoveryPrimary;

    return raceSubset(failoverProviders.slice(0, 3), true);
  };

  const hasAnivexaAudioMode = async (
    worker: { fetch: (request: globalThis.Request, env?: Record<string, string>) => Promise<globalThis.Response> },
    providers: string[],
    anilistId: string,
    episodeNum: number,
    audioMode: 'sub' | 'dub',
    timeoutMs = 2000,
    nonBlocking = false
  ): Promise<boolean> => {
    const cleanId = String(anilistId || '').replace(/^anilist-/i, '').trim();
    if (!cleanId) return false;
    const availKey = `${cleanId}:${episodeNum}:${audioMode}`;
    const cachedAvail = audioModeAvailabilityCache.get(availKey);
    if (cachedAvail && cachedAvail.expiresAt > Date.now()) {
      return cachedAvail.available;
    }

    const subset = Array.from(new Set(providers)).slice(0, 5);
    for (const prov of subset) {
      const failKey = `${prov}:${cleanId}:${episodeNum}:${audioMode}`;
      const cached = providerResultCache.get(failKey);
      if (cached && cached.expiresAt > Date.now()) {
        if (audioModeAvailabilityCache.size > 300) audioModeAvailabilityCache.clear();
        audioModeAvailabilityCache.set(availKey, { expiresAt: Date.now() + 300_000, available: true });
        return true;
      }
    }

    const probeTask = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        await Promise.any(
          subset.map(async (prov) => {
            const watchPath = `/watch/${prov}/${cleanId}/${audioMode}/${prov}-${episodeNum}`;
            const res = await Promise.race([
              worker.fetch(new Request(`https://burg.internal${watchPath}`), {
                API_VERSION: '2.3',
              }),
              new Promise<never>((_resolve, reject) => {
                controller.signal.addEventListener('abort', () => reject(new Error('Aborted')), {
                  once: true,
                });
              }),
            ]);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = (await res.json().catch(() => null)) as {
              streams?: Array<{ url?: string; type?: string }>;
            } | null;
            const valid = Array.isArray(data?.streams)
              ? data.streams.some(
                  (s) =>
                    s &&
                    typeof s.url === 'string' &&
                    /^https?:\/\//i.test(s.url) &&
                    s.type !== 'embed'
                )
              : false;
            if (!valid) throw new Error('No audio streams');
            return true;
          })
        );
        controller.abort();
        if (audioModeAvailabilityCache.size > 300) audioModeAvailabilityCache.clear();
        audioModeAvailabilityCache.set(availKey, { expiresAt: Date.now() + 300_000, available: true });
        return true;
      } catch {
        controller.abort();
        if (audioModeAvailabilityCache.size > 300) audioModeAvailabilityCache.clear();
        audioModeAvailabilityCache.set(availKey, { expiresAt: Date.now() + 90_000, available: false });
        return false;
      } finally {
        clearTimeout(timer);
      }
    })();

    if (nonBlocking) {
      void probeTask;
      return false;
    }
    return probeTask;
  };

  const hasSubtitleLanguageMatch = (
    subs: Array<{ lang: string; url: string; source?: string }>,
    lang: string
  ): boolean => {
    const cleanTarget = String(lang || '').trim().toLowerCase();
    if (!cleanTarget) return subs.length > 0;
    const prefix = cleanTarget.slice(0, 2);
    return subs.some((s) => {
      if (!s?.url || String(s.url).includes('/api/subtitles.vtt')) return false;
      const l = String(s.lang || '').trim().toLowerCase();
      return l === cleanTarget || l.includes(cleanTarget) || (prefix.length >= 2 && l.startsWith(prefix));
    });
  };

  const mergeSubtitleLists = (
    primary: Array<{ lang: string; url: string; source?: string }>,
    extra: Array<{ lang: string; url: string; source?: string }>
  ): Array<{ lang: string; url: string; source?: string }> => {
    const out: Array<{ lang: string; url: string; source?: string }> = [];
    const seenUrls = new Set<string>();
    for (const item of [...primary, ...extra]) {
      if (!item?.url || String(item.url).includes('/api/subtitles.vtt') || seenUrls.has(item.url)) {
        continue;
      }
      seenUrls.add(item.url);
      out.push(item);
    }
    return out;
  };

  const fetchAniListMetaForSubtitles = async (
    anilistId: string
  ): Promise<{ title?: string; englishTitle?: string } | null> => {
    const idNum = Number.parseInt(anilistId, 10);
    if (!Number.isFinite(idNum) || idNum <= 0) return null;
    try {
      const resp = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          query:
            'query($id:Int){Media(id:$id,type:ANIME){title{romaji english native}}}',
          variables: { id: idNum },
        }),
        signal: AbortSignal.timeout(4500),
      });
      if (!resp.ok) return null;
      const json = (await resp.json()) as {
        data?: { Media?: { title?: { romaji?: string; english?: string; native?: string } } };
      };
      const t = json?.data?.Media?.title;
      if (!t) return null;
      return {
        title: t.romaji || t.native || undefined,
        englishTitle: t.english || undefined,
      };
    } catch {
      return null;
    }
  };

  const harvestSharedSubtitles = async (
    anilistId: string,
    episodeNum: number,
    options?: {
      title?: string;
      englishTitle?: string;
      countryOfOrigin?: string;
      category?: string;
      skipProvider?: string;
      preferredLang?: string;
      openSubtitlesOnly?: boolean;
    }
  ): Promise<Array<{ lang: string; url: string; source?: string }>> => {
    const cleanId = String(anilistId || '').replace(/^anilist-/i, '').trim();
    const cacheKey = cleanId ? `${cleanId}:${episodeNum}` : '';
    const cached = !options?.openSubtitlesOnly && cacheKey ? sharedSubtitleCache.get(cacheKey) : undefined;
    const targetLang = options?.preferredLang || 'English';
    if (cached && cached.expiresAt > Date.now() && cached.subtitles.length > 0) {
      const hasOpenSubtitles = cached.subtitles.some((s) => s.source === 'OpenSubtitles');
      const hasTargetLang = hasSubtitleLanguageMatch(cached.subtitles, targetLang);
      if (hasOpenSubtitles || hasTargetLang) {
        return cached.subtitles;
      }
    }

    const tasks: Promise<Array<{ lang: string; url: string; source?: string }>>[] = [];

    if (!options?.openSubtitlesOnly && /^\d+$/.test(cleanId)) {
      const subProviders = ['anikoto', 'reanime', 'anizone'].filter(
        (p) => p !== options?.skipProvider
      );
      tasks.push(
        getAnivexaWorker()
          .then((worker) =>
            Promise.allSettled(
              subProviders.map((prov) =>
                fetchSingleAnivexaProvider(worker, prov, cleanId, episodeNum, 'sub', 4000).then(
                  (r) => r.subtitles.map((s) => ({ ...s, source: prov }))
                )
              )
            ).then((settled) =>
              settled.flatMap((res) => (res.status === 'fulfilled' ? res.value : []))
            )
          )
          .catch(() => [])
      );
    }

    // Query OpenSubtitles when a source lacks subtitles in the requested language
    tasks.push(
      (async () => {
        const titleList: string[] = [];
        if (options?.englishTitle) titleList.push(options.englishTitle);
        if (options?.title) titleList.push(options.title);
        if (titleList.length === 0 && /^\d+$/.test(cleanId)) {
          const aniMeta = await fetchAniListMetaForSubtitles(cleanId).catch(() => null);
          if (aniMeta?.englishTitle) titleList.push(aniMeta.englishTitle);
          if (aniMeta?.title) titleList.push(aniMeta.title);
        }
        if (titleList.length === 0) return [];
        const osSubs = await openSubtitlesClient.findForAnimeEpisode({
          titles: titleList,
          episodeNumber: episodeNum,
          seasonNumber: 1,
        });
        return osSubs.map((s) => ({
          lang: s.lang,
          url: s.url,
          source: 'OpenSubtitles',
        }));
      })().catch(() => [])
    );

    const collected: Array<{ lang: string; url: string; source?: string }> = [];
    const trackedTasks = tasks.map((task) =>
      task
        .then((items) => {
          if (Array.isArray(items) && items.length > 0) {
            collected.push(...items);
          }
        })
        .catch(() => {})
    );

    await Promise.race([
      Promise.allSettled(trackedTasks),
      new Promise<void>((resolve) =>
        setTimeout(resolve, options?.openSubtitlesOnly ? 2200 : 3800)
      ),
    ]);

    if (collected.length > 0) {
      if (!options?.openSubtitlesOnly && cleanId) {
        recordSharedSubtitles(cleanId, episodeNum, collected);
        return sharedSubtitleCache.get(cacheKey)?.subtitles || mergeSubtitleLists([], collected);
      }
      return mergeSubtitleLists([], collected);
    }
    return cached?.subtitles || [];
  };

  const ensureOpenSubtitlesAttached = async (params: {
    anilistId: string;
    episodeNum: number;
    subs: Array<{ lang: string; url: string; source?: string }>;
    preferredLang?: string;
    titleHint?: {
      title?: string;
      englishTitle?: string;
      countryOfOrigin?: string;
      category?: string;
    };
    skipProvider?: string;
    openSubtitlesOnly?: boolean;
    nonBlocking?: boolean;
  }): Promise<Array<{ lang: string; url: string; source?: string }>> => {
    const realSubs = params.subs.filter(
      (s) => s?.url && !String(s.url).includes('/api/subtitles.vtt')
    );
    const targetLang = params.preferredLang || 'English';
    const hasPreferred = hasSubtitleLanguageMatch(realSubs, targetLang);
    const hasEnglish = hasSubtitleLanguageMatch(realSubs, 'English');

    // Already has usable tracks from THIS source in the requested language
    if (realSubs.length > 0 && (hasPreferred || hasEnglish)) {
      return realSubs;
    }

    const cleanId = String(params.anilistId || '').replace(/^anilist-/i, '').trim();
    const cacheKey = cleanId ? `${cleanId}:${params.episodeNum}` : '';
    const cachedShared = cacheKey ? sharedSubtitleCache.get(cacheKey) : undefined;
    if (cachedShared && cachedShared.expiresAt > Date.now() && cachedShared.subtitles.length > 0) {
      return mergeSubtitleLists(realSubs, cachedShared.subtitles);
    }

    const harvestTask = harvestSharedSubtitles(params.anilistId, params.episodeNum, {
      ...params.titleHint,
      skipProvider: params.skipProvider,
      preferredLang: targetLang,
      openSubtitlesOnly: params.openSubtitlesOnly,
    }).catch(() => []);

    // Only skip blocking if caller explicitly asked for nonBlocking: true
    if (params.nonBlocking === true) {
      void harvestTask;
      return realSubs;
    }

    const harvested = await harvestTask;
    if (harvested.length > 0) {
      return mergeSubtitleLists(realSubs, harvested);
    }

    return realSubs;
  };

  const handleHlsOrGenericProxy = async (req: Request, res: Response, mode: 'hls' | 'generic') => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const referer = typeof req.query.referer === 'string' ? req.query.referer.trim() : '';
    const pkey = typeof req.query.pkey === 'string' ? req.query.pkey.trim() : '';
    const unwrap = req.query.unwrap === '1';

    const targetUrl = isSafePublicHttpUrl(rawUrl);
    if (!targetUrl) {
      res.status(400).json({ error: 'Invalid or disallowed upstream stream URL', status: 400, url: rawUrl });
      return;
    }

    const reqOriginHeader = String(req.headers.origin || '').trim();
    const appOrigin = getAppBaseUrl(req);
    const wantsAbsUrls =
      req.query.abs === '1' ||
      (Boolean(reqOriginHeader) && reqOriginHeader !== appOrigin && /^https?:\/\//i.test(appOrigin));
    const proxyPrefix = wantsAbsUrls ? appOrigin : '';

    const manifestCacheKey = `${mode}|${proxyPrefix}|${targetUrl.href}|${referer}|${pkey}`;
    if (!unwrap) {
      const cachedManifest = hlsManifestCache.get(manifestCacheKey);
      if (cachedManifest && cachedManifest.expiresAt > Date.now()) {
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
        res.send(cachedManifest.body);
        return;
      }
    }

    const segmentCacheKey = `${manifestCacheKey}|${unwrap ? '1' : '0'}`;
    const cachedSegment = hlsSegmentCache.get(segmentCacheKey);
    if (cachedSegment && cachedSegment.expiresAt > Date.now()) {
      res.setHeader('Content-Type', cachedSegment.contentType);
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.send(cachedSegment.body);
      return;
    }

    try {
      let pending = inflightHlsProxy.get(segmentCacheKey);
      if (!pending) {
        pending = (async () => {
          let upstream = await fetchUpstreamAsset(targetUrl, referer);
          if (upstream.status === 502 || upstream.status === 503 || upstream.status === 504) {
            await new Promise((r) => setTimeout(r, 100));
            upstream = await fetchUpstreamAsset(targetUrl, referer);
          }
          if (!upstream.ok) {
            return {
              status: upstream.status,
              contentType: 'text/plain; charset=utf-8',
              body: Buffer.from(`Upstream stream returned HTTP ${upstream.status}`),
              isPlaylist: false,
            };
          }

          const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
          const rawBuffer = Buffer.from(await upstream.arrayBuffer());
          const finalUrl = upstream.url || targetUrl.href;
          const decodedManifest = decryptFlixManifest(rawBuffer, pkey || undefined);
          const headAscii =
            rawBuffer.length > 0 && rawBuffer.length < 2 * 1024 * 1024
              ? rawBuffer.subarray(0, 64).toString('utf8').trimStart()
              : '';
          const looksLikePlaylist =
            decodedManifest !== null ||
            headAscii.startsWith('#EXTM3U') ||
            contentType.includes('mpegurl') ||
            /\.m3u8(\?|$)/i.test(targetUrl.pathname);

          if (looksLikePlaylist) {
            const plainManifest = decodedManifest ?? rawBuffer.toString('utf8');
            if (plainManifest.trim().startsWith('#EXTM3U')) {
              const rewritten = rewriteM3u8Manifest(
                plainManifest,
                finalUrl,
                referer || undefined,
                pkey || undefined,
                proxyPrefix
              );
              if (hlsManifestCache.size > 400) {
                hlsManifestCache.clear();
              }
              hlsManifestCache.set(manifestCacheKey, {
                expiresAt: Date.now() + 90_000,
                body: rewritten,
              });
              return {
                status: 200,
                contentType: 'application/vnd.apple.mpegurl; charset=utf-8',
                body: Buffer.from(rewritten, 'utf8'),
                isPlaylist: true,
              };
            }
          }

          const bodyOut = unwrap ? unwrapFlixImageSegment(rawBuffer) : rawBuffer;
          const resolvedType = sanitizeMediaSegmentContentType(
            upstream.headers.get('content-type'),
            targetUrl.pathname,
            bodyOut,
            unwrap
          );
          cacheHlsSegment(segmentCacheKey, resolvedType, bodyOut, 120_000);
          return {
            status: 200,
            contentType: resolvedType,
            body: bodyOut,
            isPlaylist: false,
          };
        })().finally(() => {
          inflightHlsProxy.delete(segmentCacheKey);
        });
        inflightHlsProxy.set(segmentCacheKey, pending);
      }

      const result = await pending;
      if (result.status !== 200) {
        res.status(result.status).send(result.body.toString('utf8'));
        return;
      }
      res.setHeader('Content-Type', result.contentType);
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader(
        'Cache-Control',
        result.isPlaylist ? 'public, max-age=30, stale-while-revalidate=60' : 'public, max-age=300'
      );
      res.send(result.body);
    } catch (err) {
      res.status(502).send((err as Error).message || 'HLS proxy error');
    }
  };

  app.get('/api/hls-proxy', async (req: Request, res: Response) => {
    await handleHlsOrGenericProxy(req, res, 'hls');
  });

  app.get('/api/proxy', async (req: Request, res: Response) => {
    await handleHlsOrGenericProxy(req, res, 'generic');
  });

  app.get('/api/sub-proxy', async (req: Request, res: Response) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const referer = typeof req.query.referer === 'string' ? req.query.referer.trim() : '';
    const targetUrl = isSafePublicHttpUrl(rawUrl);
    if (!targetUrl) {
      res.status(400).send('Invalid subtitle URL');
      return;
    }
    if (isBinaryOrUnsupportedSubtitleUrl(targetUrl.href)) {
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.send('WEBVTT\n\n');
      return;
    }
    try {
      const upstream = await fetchUpstreamAsset(targetUrl, referer);
      if (!upstream.ok) {
        res.status(upstream.status).send('');
        return;
      }
      const rawBuf = Buffer.from(await upstream.arrayBuffer());
      // Guard against PGS binary (.sup) or corrupt binary payloads
      if (rawBuf.length >= 2 && rawBuf[0] === 0x50 && rawBuf[1] === 0x47) {
        res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.send('WEBVTT\n\n');
        return;
      }
      let text = decompressSubtitleBufferIfNeeded(rawBuf).replace(/^\uFEFF/, '');
      const trimmed = text.trim();
      const isAssOrSsa =
        /\.(?:ass|ssa)(?:$|\?)/i.test(targetUrl.pathname) ||
        /^\[Script Info\]/im.test(trimmed) ||
        /^\[Events\]/im.test(trimmed) ||
        /^Dialogue:\s*\d+,/m.test(trimmed);

      if (isAssOrSsa) {
        text = convertAssToWebVtt(text);
      } else {
        let converted = text
          .replace(/\r\n?/g, '\n')
          // Normalize both start & end SRT timestamps (0:01:23,456 / 00:01:23,45 -> 00:01:23.456)
          .replace(/(\b)(\d):(\d{2}:\d{2})[.,](\d{1,3})/g, (_m, _b, h, rest, frac) =>
            `0${h}:${rest}.${String(frac).padEnd(3, '0')}`
          )
          .replace(/(\d{2}:\d{2}:\d{2})[.,](\d{1,3})/g, (_m, hms, frac) =>
            `${hms}.${String(frac).padEnd(3, '0')}`
          )
          .replace(/\{\\[^}]*\}/g, '');

        // Normalize MPEGTS offset when HLS X-TIMESTAMP-MAP specifies non-zero timeline offset
        const tsMapMatch = converted.match(
          /^X-TIMESTAMP-MAP\s*=.*?\bLOCAL:(\d{2}:\d{2}:\d{2}\.\d{3}).*?\bMPEGTS:(\d+)/im
        );
        if (tsMapMatch) {
          const localSecs = parseAssTimestampToSeconds(tsMapMatch[1]) || 0;
          const mpegtsSecs = Number(tsMapMatch[2]) / 90000;
          const deltaSecs = mpegtsSecs - localSecs;
          // Shift cues only when upstream declared >0.25s MPEGTS drift relative to 0-based HLS player timeline
          if (Number.isFinite(deltaSecs) && Math.abs(deltaSecs) > 0.25 && Math.abs(deltaSecs) < 7200) {
            converted = converted.replace(
              /^(\d{2}:\d{2}:\d{2}\.\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}\.\d{3})(.*)$/gm,
              (_line, sRaw, eRaw, rest) => {
                const sVal = parseAssTimestampToSeconds(sRaw) ?? 0;
                const eVal = parseAssTimestampToSeconds(eRaw) ?? 0;
                return `${formatVttTime(Math.max(0, sVal + deltaSecs))} --> ${formatVttTime(
                  Math.max(0, eVal + deltaSecs)
                )}${rest}`;
              }
            );
          }
          converted = converted.replace(/^X-TIMESTAMP-MAP[^\n]*\n?/gim, '');
        }

        if (!converted.trim().startsWith('WEBVTT')) {
          text = `WEBVTT\n\n${converted}`;
        } else {
          text = converted;
        }
      }
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.send(text);
    } catch {
      res.status(502).send('WEBVTT\n\n');
    }
  });

  app.get('/api/media-proxy', async (req: Request, res: Response) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const rawReferer = typeof req.query.referer === 'string' ? req.query.referer.trim() : '';
    const rawOrigin = typeof req.query.origin === 'string' ? req.query.origin.trim() : '';

    const targetUrl = isSafePublicHttpUrl(rawUrl);
    if (!targetUrl) {
      res.status(400).send('Invalid or disallowed media URL');
      return;
    }
    const safeReferer = rawReferer ? isSafePublicHttpUrl(rawReferer) : null;
    const safeOrigin = rawOrigin ? isSafePublicHttpUrl(rawOrigin) : safeReferer;

    const headers: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Mobile Safari/537.36',
      Accept: '*/*',
    };
    if (safeReferer) headers.Referer = safeReferer.href;
    if (safeOrigin) headers.Origin = safeOrigin.origin;
    if (typeof req.headers.range === 'string' && req.headers.range.trim()) {
      headers.Range = req.headers.range.trim();
    }

    const controller = new AbortController();
    const headerTimeout = setTimeout(() => controller.abort(), 16000);
    const onClientClose = () => {
      controller.abort();
    };
    req.on('close', onClientClose);

    try {
      let upstream = await fetch(targetUrl.href, {
        headers,
        signal: controller.signal,
      });
      clearTimeout(headerTimeout);

      const isServerlessMedia = Boolean(
        process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NOW_REGION
      );
      const disableWreqMedia =
        process.env.BURG_DISABLE_WREQ === '1' ||
        (isServerlessMedia && process.env.BURG_FORCE_WREQ !== '1');
      if (!disableWreqMedia && (upstream.status === 403 || upstream.status === 503) && !controller.signal.aborted) {
        const wreqMod = await getAnivexaWreq();
        if (wreqMod?.wreqFetch) {
          upstream = await wreqMod.wreqFetch(targetUrl.href, {
            session: 'hlsproxy',
            timeoutMs: 4500,
            signal: AbortSignal.timeout(4500),
            headers,
          });
        }
      }

      if (upstream.url && !isSafePublicHttpUrl(upstream.url)) {
        res.status(400).send('Blocked unsafe upstream redirect');
        return;
      }

      if (!upstream.ok && upstream.status !== 206) {
        res.status(upstream.status).send(`Upstream media returned HTTP ${upstream.status}`);
        return;
      }

      res.status(upstream.status);
      const copyHeaders = [
        'content-type',
        'content-length',
        'content-range',
        'accept-ranges',
        'last-modified',
        'etag',
      ];
      for (const h of copyHeaders) {
        const val = upstream.headers.get(h);
        if (val) res.setHeader(h, val);
      }
      if (!upstream.headers.get('accept-ranges')) {
        res.setHeader('Accept-Ranges', 'bytes');
      }
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
      res.setHeader('Cache-Control', 'public, max-age=300');

      if (!upstream.body) {
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(upstream.body as unknown as import('node:stream/web').ReadableStream);
      nodeStream.on('error', () => {
        if (!res.headersSent) {
          res.status(502).end();
        } else {
          res.end();
        }
      });
      res.on('close', () => {
        nodeStream.destroy();
      });
      nodeStream.pipe(res);
    } catch (err) {
      clearTimeout(headerTimeout);
      if (!controller.signal.aborted && !res.headersSent) {
        res.status(502).send((err as Error).message || 'Media proxy error');
      }
    } finally {
      req.off('close', onClientClose);
    }
  });

  app.get('/api/subtitles/shared', async (req: Request, res: Response) => {
    const rawAnimeId = typeof req.query.animeId === 'string' ? req.query.animeId.trim() : '';
    const epNum = Math.max(1, Number(req.query.episode) || 1);
    const title = typeof req.query.title === 'string' ? req.query.title.trim() : undefined;
    const englishTitle =
      typeof req.query.englishTitle === 'string' ? req.query.englishTitle.trim() : undefined;
    const origin =
      typeof req.query.origin === 'string' ? req.query.origin.trim().toUpperCase() : undefined;
    const preferredLang =
      typeof req.query.subLang === 'string' ? req.query.subLang.trim() : undefined;
    const openSubtitlesOnly =
      req.query.openSubtitlesOnly === '1' || req.query.openSubtitlesOnly === 'true';

    if (!rawAnimeId && !title && !englishTitle) {
      res.json({ subtitles: [] });
      return;
    }

    try {
      const subtitles = await harvestSharedSubtitles(rawAnimeId, epNum, {
        title,
        englishTitle,
        countryOfOrigin: origin,
        preferredLang,
        openSubtitlesOnly,
      });
      res.json({ subtitles });
    } catch {
      res.json({ subtitles: [] });
    }
  });

  app.get('/api/opensubtitles/search', async (req: Request, res: Response) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const epNum = Math.max(1, Number(req.query.episode) || 1);
    const seasonNum = Math.max(1, Number(req.query.season) || 1);
    if (!query) {
      res.json({ subtitles: [] });
      return;
    }
    try {
      const subtitles = await openSubtitlesClient.findForAnimeEpisode({
        titles: [query],
        episodeNumber: epNum,
        seasonNumber: seasonNum,
      });
      res.json({ subtitles });
    } catch {
      res.json({ subtitles: [] });
    }
  });

  app.get('/api/opensubtitles/download', async (req: Request, res: Response) => {
    const fileId = Number(req.query.fileId);
    if (!Number.isFinite(fileId) || fileId <= 0) {
      res.status(400).send('Invalid fileId');
      return;
    }
    try {
      const link = await openSubtitlesClient.resolveDownloadLink(fileId);
      if (!link) {
        res.status(404).send('WEBVTT\n\n');
        return;
      }
      const parsed = isSafePublicHttpUrl(link);
      if (!parsed) {
        res.status(400).send('Disallowed download URL');
        return;
      }
      const upstream = await fetchUpstreamAsset(parsed);
      if (!upstream.ok) {
        res.status(upstream.status).send('WEBVTT\n\n');
        return;
      }
      const rawBuf = Buffer.from(await upstream.arrayBuffer());
      let text = decompressSubtitleBufferIfNeeded(rawBuf).replace(/^\uFEFF/, '');
      if (!text.trim().startsWith('WEBVTT')) {
        const converted = text
          .replace(/\r\n/g, '\n')
          .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
        text = `WEBVTT\n\n${converted}`;
      }
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'public, max-age=600');
      res.send(text);
    } catch {
      res.status(502).send('WEBVTT\n\n');
    }
  });

  const delegateToAnivexa = async (req: Request, res: Response, overridePath?: string) => {
    try {
      const worker = await getAnivexaWorker();
      if (!worker) {
        res.status(503).json({ error: 'Anivexa upstream backend is unavailable' });
        return;
      }
      const base = getAppBaseUrl(req);
      const rawFull = req.originalUrl || req.url;
      const queryIdx = rawFull.indexOf('?');
      const querySuffix = queryIdx >= 0 ? rawFull.slice(queryIdx) : '';
      const defaultPath = rawFull.split('?')[0].replace(/^\/api(?=\/|$)/i, '') || '/';
      const targetPath = overridePath ? `${overridePath}${querySuffix}` : `${defaultPath}${querySuffix}`;
      const requestUrl = `${base}${targetPath}`;
      const webReq = new Request(requestUrl, {
        method: req.method === 'HEAD' ? 'GET' : req.method,
        headers: {
          Accept: String(req.headers.accept || 'application/json'),
          'User-Agent': String(req.headers['user-agent'] || ANIVEXA_UA),
        },
      });
      const response = await worker.fetch(webReq, { API_VERSION: '2.3' });
      res.status(response.status);
      response.headers.forEach((value, key) => {
        if (!/^(content-encoding|transfer-encoding|content-length)$/i.test(key)) {
          res.setHeader(key, value);
        }
      });
      if (!res.getHeader('Access-Control-Allow-Origin')) {
        res.setHeader('Access-Control-Allow-Origin', '*');
      }
      const buf = Buffer.from(await response.arrayBuffer());
      res.send(buf);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || 'Anivexa upstream error' });
    }
  };

  app.get(['/map/:anilistId', '/api/map/:anilistId'], (req: Request, res: Response) => {
    void delegateToAnivexa(req, res, `/map/${String(req.params.anilistId || '').trim()}`);
  });

  app.get([/^\/episodes\/.+/, /^\/api\/episodes\/.+/], (req: Request, res: Response) => {
    const stripped = (req.path || '').replace(/^\/api(?=\/|$)/i, '');
    void delegateToAnivexa(req, res, stripped);
  });

  app.get(['/api/anivexa', /^\/api\/anivexa\/.*$/], (req: Request, res: Response) => {
    const stripped = (req.path || '').replace(/^\/api\/anivexa(?=\/|$)/i, '') || '/';
    void delegateToAnivexa(req, res, stripped);
  });

  app.get('/watch/:provider/:anilistId/:audio/:ep', (req: Request, res: Response) => {
    const provider = String(req.params.provider || '').trim().toLowerCase();
    const anilistId = String(req.params.anilistId || '').trim();
    const audio = String(req.params.audio || 'sub').trim().toLowerCase();
    const rawEp = String(req.params.ep || '').trim();
    const normalizedEp = /^\d+$/.test(rawEp) ? `${provider}-${rawEp}` : rawEp;
    void delegateToAnivexa(req, res, `/watch/${provider}/${anilistId}/${audio}/${normalizedEp}`);
  });

  app.get(['/stream/reanime/:id/:audio/:ep', '/api/stream/reanime/:id/:audio/:ep'], async (req: Request, res: Response) => {
    if (req.query.raw === '1') {
      void delegateToAnivexa(req, res);
      return;
    }
    const rawId = String(req.params.id || '').trim();
    const aniMatch = rawId.match(/^(?:anilist-)?(\d+)$/i);
    const id = aniMatch ? aniMatch[1] : rawId;
    const audioMode: 'sub' | 'dub' = String(req.params.audio || 'sub')
      .trim()
      .toLowerCase()
      .includes('dub')
      ? 'dub'
      : 'sub';
    const epNum = Math.max(1, Number.parseInt(String(req.params.ep || '1'), 10) || 1);
    try {
      const resolved = await resolveAnivexaHlsStream(id, epNum, audioMode, ['reanime']);
      if (resolved?.proxiedUrl) {
        res.redirect(302, resolved.proxiedUrl);
        return;
      }
    } catch {
      // Fall back to direct Anivexa delegation below if proxy resolution fails
    }
    void delegateToAnivexa(req, res);
  });

  const handleServerStreamRoute = async (
    req: Request,
    res: Response,
    serverId: 'hianime-server' | 'anipm-server' | 'animeembed-server' | 'aniembed-se-server',
    label: string
  ) => {
    const rawId = String(req.params.id || '').trim();
    const aniMatch = rawId.match(/^(?:anilist-)?(\d+)$/i);
    const id = aniMatch ? aniMatch[1] : rawId;
    const audioMode: 'sub' | 'dub' = String(req.params.audio || 'sub')
      .trim()
      .toLowerCase()
      .includes('dub')
      ? 'dub'
      : 'sub';
    const epNum = Math.max(1, Number.parseInt(String(req.params.ep || '1'), 10) || 1);
    const result = await resolveStreamPayload(req, {
      animeId: id,
      episode: epNum,
      server: serverId,
      audio: audioMode,
    });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    if (req.query.raw === '1') {
      res.json(result.payload);
      return;
    }
    const videoUrl = String((result.payload as { videoUrl?: string })?.videoUrl || '');
    if (!videoUrl) {
      res.status(404).json({ error: `${label} stream not available for this episode` });
      return;
    }
    res.redirect(302, videoUrl);
  };

  app.get(['/stream/hianime/:id/:audio/:ep', '/api/stream/hianime/:id/:audio/:ep'], (req: Request, res: Response) => {
    void handleServerStreamRoute(req, res, 'hianime-server', 'BURG Server 2');
  });

  app.get(['/stream/anipm/:id/:audio/:ep', '/api/stream/anipm/:id/:audio/:ep'], (req: Request, res: Response) => {
    void handleServerStreamRoute(req, res, 'anipm-server', 'BURG Server 3');
  });

  app.get(['/stream/animeembed/:id/:audio/:ep', '/api/stream/animeembed/:id/:audio/:ep'], (req: Request, res: Response) => {
    void handleServerStreamRoute(req, res, 'animeembed-server', 'BURG Server 4');
  });

  app.get(['/stream/aniembedse/:id/:audio/:ep', '/api/stream/aniembedse/:id/:audio/:ep'], (req: Request, res: Response) => {
    void handleServerStreamRoute(req, res, 'aniembed-se-server', 'BURG Server 5');
  });

  app.get(['/captcha/mkissa', '/api/captcha/mkissa'], (req: Request, res: Response) => {
    void delegateToAnivexa(req, res, '/captcha/mkissa');
  });

  app.get('/api/app-update', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const origin = getAppBaseUrl(req);
      const apk = buildUniversalApk(origin);
      const envVersion = (process.env.BURG_LATEST_VERSION || '').trim();
      const latestVersion = /^\d+\.\d+\.\d+$/.test(envVersion) ? envVersion : apk.versionName;
      const envCode = Number.parseInt(String(process.env.BURG_LATEST_VERSION_CODE || ''), 10);
      const versionCode = Number.isFinite(envCode) && envCode > 0 ? envCode : apk.versionCode;
      const releaseNotes =
        (process.env.BURG_RELEASE_NOTES || '').trim() ||
        'Backup & restore archive support, smoother landscape touch controls, and faster episode playback.';
      const forceUpdate = process.env.BURG_FORCE_UPDATE === '1' || process.env.BURG_FORCE_UPDATE === 'true';

      res.json({
        latestVersion,
        versionCode,
        releaseNotes,
        apkDownloadUrl: '/api/download/apk',
        apkSizeBytes: apk.sizeBytes,
        sha256: apk.sha256,
        minAndroid: '7.0 (API 24)',
        forceUpdate,
        publishedAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(500).json({
        error: (err as Error).message || 'Unable to check app updates right now.',
      });
    }
  });

  app.get('/api/download/apk/info', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const origin = getAppBaseUrl(req);
      const apk = buildUniversalApk(origin);
      res.json({
        available: true,
        filename: apk.filename,
        packageName: apk.packageName,
        versionCode: apk.versionCode,
        versionName: apk.versionName,
        sizeBytes: apk.sizeBytes,
        minAndroid: '7.0 (API 24)',
        architectures: ['universal (arm64-v8a, armeabi-v7a, x86_64)'],
        adFree: true,
        sha256: apk.sha256,
        certFingerprintSha256: apk.certFingerprintSha256,
        downloadUrl: '/api/download/apk',
      });
    } catch (err) {
      res.status(500).json({
        available: false,
        error: (err as Error).message || 'Unable to inspect APK package',
      });
    }
  });

  app.get('/api/download/apk', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const origin = getAppBaseUrl(req);
      const apk = buildUniversalApk(origin);
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Disposition', `attachment; filename="${apk.filename}"`);
      res.setHeader('Content-Length', String(apk.sizeBytes));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.status(200).send(apk.buffer);
    } catch (err) {
      res.status(500).json({
        error: (err as Error).message || 'Failed to build Universal APK package.',
      });
    }
  });

  const DEDICATED_SERVER_ROUTE_MAP: Record<string, string> = {
    reanime: 'reanime-server',
    'reanime-server': 'reanime-server',
    server1: 'reanime-server',
    'server-1': 'reanime-server',
    'burg-server-1': 'reanime-server',
    hianime: 'hianime-server',
    'hianime-server': 'hianime-server',
    server2: 'hianime-server',
    'server-2': 'hianime-server',
    'burg-server-2': 'hianime-server',
    anipm: 'anipm-server',
    'anipm-server': 'anipm-server',
    server3: 'anipm-server',
    'server-3': 'anipm-server',
    'burg-server-3': 'anipm-server',
    animeembed: 'animeembed-server',
    'animeembed-server': 'animeembed-server',
    server4: 'animeembed-server',
    'server-4': 'animeembed-server',
    'burg-server-4': 'animeembed-server',
    aniembedse: 'aniembed-se-server',
    'aniembed-se': 'aniembed-se-server',
    'aniembed-se-server': 'aniembed-se-server',
    server5: 'aniembed-se-server',
    'server-5': 'aniembed-se-server',
    'burg-server-5': 'aniembed-se-server',
  };

  const resolveDedicatedServerParam = (rawKey?: string): string | null => {
    const clean = String(rawKey || '').trim().toLowerCase();
    if (!clean || !/^[a-z0-9._-]{1,64}$/i.test(clean)) return null;
    return DEDICATED_SERVER_ROUTE_MAP[clean] || clean;
  };

  app.get('/api/servers', (_req: Request, res: Response) => {
    res.json({
      servers: [
        {
          id: 'reanime-server',
          name: 'BURG Server 1',
          isFast: true,
          tag: 'Primary',
          route: '/stream/reanime/{id}/{lang}/{episode}',
          watchRoute: '/api/watch/reanime',
          probeRoute: '/api/stream/probe/reanime',
          audioRoute: '/api/watch/audio-availability/reanime',
        },
        {
          id: 'hianime-server',
          name: 'BURG Server 2',
          isFast: true,
          tag: 'Fast',
          route: '/stream/hianime/{id}/{lang}/{episode}',
          watchRoute: '/api/watch/hianime',
          probeRoute: '/api/stream/probe/hianime',
          audioRoute: '/api/watch/audio-availability/hianime',
        },
        {
          id: 'anipm-server',
          name: 'BURG Server 3',
          isFast: true,
          tag: 'HD',
          route: '/stream/anipm/{id}/{lang}/{episode}',
          watchRoute: '/api/watch/anipm',
          probeRoute: '/api/stream/probe/anipm',
          audioRoute: '/api/watch/audio-availability/anipm',
        },
        {
          id: 'animeembed-server',
          name: 'BURG Server 4',
          isFast: true,
          tag: 'Mirror',
          route: '/stream/animeembed/{id}/{lang}/{episode}',
          watchRoute: '/api/watch/animeembed',
          probeRoute: '/api/stream/probe/animeembed',
          audioRoute: '/api/watch/audio-availability/animeembed',
        },
        {
          id: 'aniembed-se-server',
          name: 'BURG Server 5',
          isFast: true,
          tag: 'Mirror',
          route: '/stream/aniembedse/{id}/{lang}/{episode}',
          watchRoute: '/api/watch/aniembedse',
          probeRoute: '/api/stream/probe/aniembedse',
          audioRoute: '/api/watch/audio-availability/aniembedse',
        },
      ],
    });
  });

  const handleStreamProbeAndPrewarm = async (
    req: Request,
    res: Response,
    serverOverride?: string
  ) => {
    const animeId =
      typeof req.query.animeId === 'string' ? req.query.animeId.trim().slice(0, 120) : '';
    const rawEpisode = Number(req.query.episode);
    const episodeNum = Number.isFinite(rawEpisode)
      ? Math.min(5000, Math.max(1, Math.floor(rawEpisode)))
      : 1;
    const rawServerCandidate =
      serverOverride ?? (typeof req.query.server === 'string' ? req.query.server : 'auto');
    const serverParam =
      resolveDedicatedServerParam(rawServerCandidate) || 'auto';

    if (!animeId) {
      res.status(400).json({ warmed: false, error: 'Missing animeId parameter' });
      return;
    }

    const startedAt = Date.now();
    const result = await resolveStreamPayload(req, {
      animeId,
      episode: episodeNum,
      server: serverParam,
    });
    if ('error' in result) {
      res.status(result.status).json({
        warmed: false,
        error: result.error,
        latencyMs: Date.now() - startedAt,
      });
      return;
    }

    const payload = result.payload as Record<string, unknown>;
    const includeStream = req.query.includeStream === '1';
    res.json({
      warmed: true,
      server: typeof payload.server === 'string' ? payload.server : serverParam,
      provider: typeof payload.provider === 'string' ? payload.provider : serverParam,
      latencyMs: typeof payload.latencyMs === 'number' ? payload.latencyMs : Date.now() - startedAt,
      probedProviders: typeof payload.probedProviders === 'number' ? payload.probedProviders : 12,
      manifestPrewarmed: true,
      ...(includeStream ? { stream: payload } : {}),
    });
  };

  const handleAudioAvailability = async (
    req: Request,
    res: Response,
    serverOverride?: string
  ) => {
    const rawAnimeId = typeof req.query.animeId === 'string' ? req.query.animeId.trim() : '';
    const episodeNum = Math.max(1, Number(req.query.episode) || 1);
    const serverName = (
      serverOverride ??
      (typeof req.query.server === 'string' ? req.query.server.trim().toLowerCase() : 'auto')
    ).toLowerCase();
    if (!rawAnimeId) {
      res.json({ verified: false, audioTracks: [], hasHindiDub: false });
      return;
    }
    const titleHintQuery = {
      title: typeof req.query.title === 'string' ? req.query.title.trim() : undefined,
      englishTitle:
        typeof req.query.englishTitle === 'string' ? req.query.englishTitle.trim() : undefined,
      countryOfOrigin:
        typeof req.query.origin === 'string' ? req.query.origin.trim().toUpperCase() : undefined,
      category: typeof req.query.category === 'string' ? req.query.category.trim() : undefined,
    };

    const isHiAnime = serverName.includes('hianime');
    const aniMatch = rawAnimeId.match(/^(?:anilist-)?(\d+)$/i);
    let resolvedAniListId = aniMatch ? aniMatch[1] : '';
    if (!resolvedAniListId) {
      resolvedAniListId = await resolveExternalAnimeToAniListId(rawAnimeId, titleHintQuery);
    }

    if (isHiAnime) {
      try {
        const extAvail = await checkExternalHiAnimeAudioAvailability({
          anilistId: resolvedAniListId || rawAnimeId,
          episodeNumber: episodeNum,
          titleHint: titleHintQuery,
        });
        if (extAvail?.verified) {
          const tracks = mergeVerifiedAudioTracks([], extAvail.hasSub, extAvail.hasDub);
          res.setHeader('Cache-Control', 'public, max-age=180');
          res.json({
            verified: tracks.length > 0,
            audioTracks: tracks,
            hasHindiDub: false,
          });
          return;
        }
      } catch {
        // Fall back cleanly to built-in HiAnime availability check
      }
    }

    if (!resolvedAniListId) {
      res.json({ verified: false, audioTracks: [], hasHindiDub: false });
      return;
    }

    if (serverName.includes('animeembed')) {
      try {
        const aeAvail = await checkAnimeEmbedAudioAvailability({
          anilistId: resolvedAniListId,
          episodeNumber: episodeNum,
        });
        if (aeAvail.verified) {
          const tracks = mergeVerifiedAudioTracks([], aeAvail.hasSub, aeAvail.hasDub);
          if (tracks.length > 0) {
            res.setHeader('Cache-Control', 'public, max-age=180');
            res.json({
              verified: true,
              audioTracks: tracks,
              hasHindiDub: false,
            });
            return;
          }
        }
      } catch {
        // Fall through to BURG native provider queue
      }
    }

    if (serverName.includes('aniembedse') || /aniembed[-.]?se/.test(serverName)) {
      try {
        const seAvail = await checkAniembedSeAudioAvailability({
          anilistId: resolvedAniListId,
          episodeNumber: episodeNum,
        });
        if (seAvail.verified) {
          const tracks = mergeVerifiedAudioTracks([], seAvail.hasSub, seAvail.hasDub);
          if (tracks.length > 0) {
            res.setHeader('Cache-Control', 'public, max-age=180');
            res.json({
              verified: true,
              audioTracks: tracks,
              hasHindiDub: false,
            });
            return;
          }
        }
      } catch {
        // Fall through to BURG native provider queue
      }
    }

    if (serverName.includes('anipm')) {
      try {
        const pmAvail = await checkAniPmAudioAvailability({
          anilistId: resolvedAniListId,
          episodeNumber: episodeNum,
        });
        if (pmAvail.verified) {
          const tracks = mergeVerifiedAudioTracks([], pmAvail.hasSub, pmAvail.hasDub);
          res.setHeader('Cache-Control', 'public, max-age=180');
          res.json({
            verified: tracks.length > 0,
            audioTracks: tracks,
            hasHindiDub: false,
          });
          return;
        }
      } catch {
        // Fall back cleanly to generic Anivexa check
      }
    }

    try {
      const worker = await getAnivexaWorker();
      const baseProviders =
        isHiAnime
          ? ['anikoto', 'reanime', 'anipm', 'anizone']
          : serverName.includes('anipm')
            ? ['anipm', 'reanime', 'anikoto', 'anizone']
            : serverName.includes('reanime')
              ? ['reanime', 'anipm', 'anikoto', 'anizone']
              : serverName.includes('animeembed')
                ? ['kaa', 'animegg', 'reanime', 'anipm', 'anikoto']
                : serverName.includes('aniembedse') || /aniembed[-.]?se/.test(serverName)
                  ? ['anizone', 'reanime', 'anipm', 'anikoto']
                  : ['reanime', 'anipm', 'anikoto', 'anizone'];

      const [subOk, dubOk] = await Promise.all([
        hasAnivexaAudioMode(worker, baseProviders, resolvedAniListId, episodeNum, 'sub', 2600),
        hasAnivexaAudioMode(worker, baseProviders, resolvedAniListId, episodeNum, 'dub', 2600),
      ]);
      const tracks = mergeVerifiedAudioTracks([], subOk, dubOk);
      res.setHeader('Cache-Control', 'public, max-age=180');
      res.json({
        verified: tracks.length > 0,
        audioTracks: tracks,
        hasHindiDub: false,
      });
    } catch {
      res.json({ verified: false, audioTracks: [], hasHindiDub: false });
    }
  };

  // Dedicated probe/prewarm & audio-availability routes (registered BEFORE /api/watch/:serverKey)
  app.get('/api/stream/probe', (req: Request, res: Response) => {
    void handleStreamProbeAndPrewarm(req, res);
  });
  app.get('/api/stream/probe/reanime', (req: Request, res: Response) => {
    void handleStreamProbeAndPrewarm(req, res, 'reanime-server');
  });
  app.get('/api/stream/probe/hianime', (req: Request, res: Response) => {
    void handleStreamProbeAndPrewarm(req, res, 'hianime-server');
  });
  app.get('/api/stream/probe/anipm', (req: Request, res: Response) => {
    void handleStreamProbeAndPrewarm(req, res, 'anipm-server');
  });
  app.get('/api/stream/probe/animeembed', (req: Request, res: Response) => {
    void handleStreamProbeAndPrewarm(req, res, 'animeembed-server');
  });
  app.get('/api/stream/probe/aniembedse', (req: Request, res: Response) => {
    void handleStreamProbeAndPrewarm(req, res, 'aniembed-se-server');
  });
  app.get('/api/stream/probe/:serverKey', (req: Request, res: Response) => {
    const resolved = resolveDedicatedServerParam(req.params.serverKey);
    if (!resolved) {
      res.status(400).json({ warmed: false, error: 'Invalid server route key' });
      return;
    }
    void handleStreamProbeAndPrewarm(req, res, resolved);
  });

  app.get('/api/watch/prewarm', (req: Request, res: Response) => {
    void handleStreamProbeAndPrewarm(req, res);
  });
  app.get('/api/watch/prewarm/:serverKey', (req: Request, res: Response) => {
    const resolved = resolveDedicatedServerParam(req.params.serverKey);
    if (!resolved) {
      res.status(400).json({ warmed: false, error: 'Invalid server route key' });
      return;
    }
    void handleStreamProbeAndPrewarm(req, res, resolved);
  });

  app.get('/api/watch/audio-availability', (req: Request, res: Response) => {
    void handleAudioAvailability(req, res);
  });
  app.get('/api/watch/audio-availability/reanime', (req: Request, res: Response) => {
    void handleAudioAvailability(req, res, 'reanime-server');
  });
  app.get('/api/watch/audio-availability/hianime', (req: Request, res: Response) => {
    void handleAudioAvailability(req, res, 'hianime-server');
  });
  app.get('/api/watch/audio-availability/anipm', (req: Request, res: Response) => {
    void handleAudioAvailability(req, res, 'anipm-server');
  });
  app.get('/api/watch/audio-availability/animeembed', (req: Request, res: Response) => {
    void handleAudioAvailability(req, res, 'animeembed-server');
  });
  app.get('/api/watch/audio-availability/aniembedse', (req: Request, res: Response) => {
    void handleAudioAvailability(req, res, 'aniembed-se-server');
  });
  app.get('/api/watch/audio-availability/:serverKey', (req: Request, res: Response) => {
    const resolved = resolveDedicatedServerParam(req.params.serverKey);
    if (!resolved) {
      res.status(400).json({ verified: false, audioTracks: [], hasHindiDub: false });
      return;
    }
    void handleAudioAvailability(req, res, resolved);
  });

  // Dedicated per-server watch routes + backward-compatible /api/watch & /api/stream
  const handleDedicatedWatchRequest = async (
    req: Request,
    res: Response,
    serverOverride?: string
  ) => {
    const result = await resolveStreamPayload(
      req,
      serverOverride ? { server: serverOverride } : undefined
    );
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result.payload);
  };

  const ANIVEXA_DIRECT_PROVIDERS = new Set([
    'mkissa',
    'reanime',
    'anikoto',
    'animegg',
    'animenosub',
    'anizone',
    'aniwaves',
    'senshi',
    'kaa',
    'animedunya',
    'animeonsen',
    'anipm',
  ]);

  const handleMultiSegmentApiWatch = async (
    req: Request,
    res: Response,
    rawProvider: string,
    rawAnilistId: string,
    rawAudio?: string,
    rawEp?: string
  ) => {
    const provider = String(rawProvider || '').trim().toLowerCase();
    const anilistId = String(rawAnilistId || '').trim();
    const audio = String(rawAudio || req.query.audio || 'sub')
      .trim()
      .toLowerCase()
      .includes('dub')
      ? 'dub'
      : 'sub';
    const epFallback = String(req.query.episode || req.query.ep || '1')
      .trim()
      .replace(/^[^\d]*(\d+).*$/, '$1') || '1';
    const epToken = String(rawEp || epFallback).trim();

    if (ANIVEXA_DIRECT_PROVIDERS.has(provider) && /^\d+$/.test(anilistId)) {
      const normalizedEp = /^\d+$/.test(epToken) ? `${provider}-${epToken}` : epToken;
      void delegateToAnivexa(req, res, `/watch/${provider}/${anilistId}/${audio}/${normalizedEp}`);
      return;
    }

    const resolved = resolveDedicatedServerParam(provider);
    if (!resolved) {
      void delegateToAnivexa(
        req,
        res,
        `/watch/${provider}/${anilistId}/${audio}/${epToken}`
      );
      return;
    }

    const epNum = Math.max(
      1,
      Number.parseInt(epToken.replace(/^[^\d]*(\d+).*$/, '$1'), 10) || 1
    );
    const result = await resolveStreamPayload(req, {
      animeId: anilistId,
      episode: epNum,
      audio,
      server: resolved,
    });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result.payload);
  };

  app.get('/api/watch/:provider/:anilistId/:audio/:ep', (req: Request, res: Response) => {
    void handleMultiSegmentApiWatch(
      req,
      res,
      req.params.provider,
      req.params.anilistId,
      req.params.audio,
      req.params.ep
    );
  });
  app.get('/api/watch/:provider/:anilistId/:audio', (req: Request, res: Response) => {
    void handleMultiSegmentApiWatch(
      req,
      res,
      req.params.provider,
      req.params.anilistId,
      req.params.audio
    );
  });
  app.get('/api/watch/:provider/:anilistId', (req: Request, res: Response) => {
    void handleMultiSegmentApiWatch(req, res, req.params.provider, req.params.anilistId);
  });
  app.get('/api/watch/reanime', (req: Request, res: Response) => {
    void handleDedicatedWatchRequest(req, res, 'reanime-server');
  });
  app.get('/api/watch/hianime', (req: Request, res: Response) => {
    void handleDedicatedWatchRequest(req, res, 'hianime-server');
  });
  app.get('/api/watch/anipm', (req: Request, res: Response) => {
    void handleDedicatedWatchRequest(req, res, 'anipm-server');
  });
  app.get('/api/watch/animeembed', (req: Request, res: Response) => {
    void handleDedicatedWatchRequest(req, res, 'animeembed-server');
  });
  app.get('/api/watch/aniembedse', (req: Request, res: Response) => {
    void handleDedicatedWatchRequest(req, res, 'aniembed-se-server');
  });
  app.get('/api/watch/:serverKey', (req: Request, res: Response) => {
    const resolved = resolveDedicatedServerParam(req.params.serverKey);
    if (!resolved) {
      res.status(400).json({ error: 'Invalid server route key' });
      return;
    }
    void handleDedicatedWatchRequest(req, res, resolved);
  });
  app.get('/api/watch', (req: Request, res: Response) => {
    void handleDedicatedWatchRequest(req, res);
  });
  app.get('/api/stream', (req: Request, res: Response) => {
    void handleDedicatedWatchRequest(req, res);
  });

  app.get('/api/tmdb/search/tv', async (req: Request, res: Response) => {
    const rawKey = (process.env.TMDB_API_KEY || process.env.VITE_TMDB_API_KEY || '').trim();
    if (!rawKey || rawKey === 'MY_TMDB_API_KEY' || rawKey === '[YAHAN APNI TMDB KEY DALO]') {
      res.json({ configured: false, results: [] });
      return;
    }
    const query = typeof req.query.query === 'string' ? req.query.query.trim() : '';
    if (!query) {
      res.status(400).json({ error: 'Missing query parameter' });
      return;
    }
    try {
      const upstream = await fetch(
        `https://api.themoviedb.org/3/search/tv?api_key=${encodeURIComponent(rawKey)}&query=${encodeURIComponent(query)}`
      );
      if (!upstream.ok) {
        res.status(upstream.status).json({ configured: true, results: [] });
        return;
      }
      const data = (await upstream.json()) as { results?: unknown[] };
      res.json({ configured: true, results: Array.isArray(data.results) ? data.results : [] });
    } catch {
      res.status(502).json({ configured: true, results: [] });
    }
  });

  app.get(
    '/api/tmdb/tv/:tmdbId/season/:seasonNumber/episode/:episodeNumber',
    async (req: Request, res: Response) => {
      const rawKey = (process.env.TMDB_API_KEY || process.env.VITE_TMDB_API_KEY || '').trim();
      if (!rawKey || rawKey === 'MY_TMDB_API_KEY' || rawKey === '[YAHAN APNI TMDB KEY DALO]') {
        res.json({ configured: false, still_path: null });
        return;
      }
      const { tmdbId, seasonNumber, episodeNumber } = req.params;
      try {
        const upstream = await fetch(
          `https://api.themoviedb.org/3/tv/${encodeURIComponent(tmdbId)}/season/${encodeURIComponent(seasonNumber)}/episode/${encodeURIComponent(episodeNumber)}?api_key=${encodeURIComponent(rawKey)}`
        );
        if (!upstream.ok) {
          res.json({ configured: true, still_path: null });
          return;
        }
        const data = (await upstream.json()) as {
          still_path?: string | null;
          name?: string | null;
          overview?: string | null;
        };
        res.json({
          configured: true,
          still_path: data.still_path ?? null,
          name: data.name ?? null,
          overview: data.overview ?? null,
        });
      } catch {
        res.json({ configured: true, still_path: null });
      }
    }
  );

  app.get('/api/anipm/titles', async (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const limit = Math.min(25, Math.max(1, Number(req.query.limit) || 15));
    if (!q) {
      res.json({ data: [] });
      return;
    }
    const cacheKey = `anipm:titles:${q.toLowerCase()}:${limit}`;
    const cached = proxyJsonCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.setHeader('Cache-Control', 'public, max-age=120');
      res.json(cached.data);
      return;
    }
    try {
      const [partnerRes, richRes] = await Promise.allSettled([
        fetch(`https://ani.pm/api/partner/v1/titles?q=${encodeURIComponent(q)}&limit=${limit}`, {
          headers: { Accept: 'application/json' },
        }),
        fetch(`https://ani.pm/api/anime/search?q=${encodeURIComponent(q)}`, {
          headers: { Accept: 'application/json' },
        }),
      ]);

      const merged: Array<Record<string, unknown>> = [];
      const seen = new Set<string>();
      const pushRow = (row: Record<string, unknown>) => {
        const key = String(row.anilist_id ?? row.anilistId ?? row.slug ?? row.id ?? '').trim();
        if (!key || seen.has(key)) return;
        seen.add(key);
        const poster = typeof row.poster === 'string' && row.poster.startsWith('/')
          ? `https://ani.pm${row.poster}`
          : row.poster;
        merged.push({ ...row, ...(poster ? { poster } : {}) });
      };

      if (partnerRes.status === 'fulfilled' && partnerRes.value.ok) {
        const pJson = (await partnerRes.value.json().catch(() => null)) as {
          data?: Array<Record<string, unknown>>;
        } | null;
        if (Array.isArray(pJson?.data)) {
          for (const row of pJson.data) pushRow(row);
        }
      }
      if (richRes.status === 'fulfilled' && richRes.value.ok) {
        const rJson = (await richRes.value.json().catch(() => null)) as
          | Array<Record<string, unknown>>
          | { items?: Array<Record<string, unknown>>; results?: Array<Record<string, unknown>>; data?: Array<Record<string, unknown>> }
          | null;
        const items = Array.isArray(rJson)
          ? rJson
          : rJson?.items ?? rJson?.results ?? rJson?.data ?? [];
        if (Array.isArray(items)) {
          for (const row of items) pushRow(row);
        }
      }

      const payload = { data: merged.slice(0, Math.max(limit, 25)) };
      if (merged.length > 0) {
        if (proxyJsonCache.size > 300) proxyJsonCache.clear();
        proxyJsonCache.set(cacheKey, { expiresAt: Date.now() + 180_000, data: payload });
      }
      res.setHeader('Cache-Control', 'public, max-age=120');
      res.json(payload);
    } catch {
      res.status(502).json({ data: [] });
    }
  });

  app.get('/api/anipm/series/:anilistId', async (req: Request, res: Response) => {
    const anilistId = String(req.params.anilistId || '').trim();
    if (!anilistId) {
      res.status(400).json({ data: { episodeList: [] } });
      return;
    }
    const cacheKey = `anipm:series:${anilistId}`;
    const cached = proxyJsonCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.setHeader('Cache-Control', 'public, max-age=180');
      res.json(cached.data);
      return;
    }
    try {
      const upstream = await fetch(
        `https://ani.pm/api/partner/v1/series/${encodeURIComponent(anilistId)}`,
        {
          headers: { Accept: 'application/json' },
        }
      );
      const contentType = upstream.headers.get('content-type') || '';
      if (!upstream.ok || !contentType.includes('application/json')) {
        res.status(upstream.ok ? 502 : upstream.status).json({ data: { episodeList: [] } });
        return;
      }
      const json = await upstream.json();
      if (proxyJsonCache.size > 300) proxyJsonCache.clear();
      proxyJsonCache.set(cacheKey, { expiresAt: Date.now() + 180_000, data: json });
      res.setHeader('Cache-Control', 'public, max-age=180');
      res.json(json);
    } catch {
      res.status(502).json({ data: { episodeList: [] } });
    }
  });

  app.post('/api/ai/mood-search', async (req: Request, res: Response) => {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    if (!query || query.length > 2000) {
      res.status(400).json({
        error: 'Describe the mood, genre blend, or story vibe you want (up to 2000 characters).',
      });
      return;
    }
    const excludeTitles = Array.isArray(req.body?.excludeTitles)
      ? req.body.excludeTitles.filter((t: unknown): t is string => typeof t === 'string').slice(0, 12)
      : [];
    try {
      const data = await runMoodSearchWithGemini(query, excludeTitles);
      res.json(data);
    } catch (err) {
      const { status, message } = classifyGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  const handleRecapRequest = async (req: Request, res: Response) => {
    const animeId =
      typeof req.body?.animeId === 'string' ? req.body.animeId.trim() : undefined;
    const rawMalId = Number(req.body?.malId);
    const malId = Number.isFinite(rawMalId) && rawMalId > 0 ? Math.floor(rawMalId) : undefined;
    const animeTitle = typeof req.body?.animeTitle === 'string' ? req.body.animeTitle.trim() : '';
    const englishTitle =
      typeof req.body?.englishTitle === 'string' ? req.body.englishTitle.trim() : undefined;
    const episodeNumber = Math.max(1, Math.floor(Number(req.body?.episodeNumber) || 1));
    const episodeTitle =
      typeof req.body?.episodeTitle === 'string' ? req.body.episodeTitle.trim() : undefined;
    const watchedSeconds = Math.max(0, Math.floor(Number(req.body?.watchedSeconds) || 0));
    const totalSeconds = Math.max(60, Math.floor(Number(req.body?.totalSeconds) || 1440));
    const synopsis =
      typeof req.body?.synopsis === 'string' ? req.body.synopsis.trim() : undefined;
    const genres = Array.isArray(req.body?.genres)
      ? req.body.genres.filter((g: unknown): g is string => typeof g === 'string').slice(0, 6)
      : undefined;
    const rawSource = typeof req.body?.preferredSource === 'string' ? req.body.preferredSource.trim().toLowerCase() : 'auto';
    const preferredSource: RecapSourceChoice =
      rawSource === 'jikan' || rawSource === 'anilist' || rawSource === 'mal'
        ? rawSource
        : 'auto';

    if (!animeTitle || animeTitle.length > 220) {
      res.status(400).json({ error: 'Valid anime title is required for a recap.' });
      return;
    }

    const { clientId: malClientId } = getMalClientConfig();
    let malOAuthToken: string | undefined;
    const foundMal = getMalSessionFromRequest(req);
    if (foundMal?.session.mode === 'oauth') {
      try {
        malOAuthToken = await ensureFreshMalOAuthToken(foundMal.session);
      } catch {
        malOAuthToken = undefined;
      }
    }

    try {
      const recap = await fetchMetadataBackedRecap({
        animeId,
        malId,
        animeTitle,
        englishTitle,
        episodeNumber,
        episodeTitle,
        watchedSeconds,
        totalSeconds,
        synopsis,
        genres,
        preferredSource,
        malClientId: malClientId || undefined,
        malOAuthToken,
      });
      res.json(recap);
    } catch (err) {
      res.status(502).json({
        error: (err as Error).message || 'Could not load recap from AniList, Jikan, or MAL.',
      });
    }
  };

  app.post('/api/recap', handleRecapRequest);
  app.post('/api/ai/recap', handleRecapRequest);

  app.post('/api/ai/episode-chat', async (req: Request, res: Response) => {
    const animeId =
      typeof req.body?.animeId === 'string' ? req.body.animeId.trim() : undefined;
    const rawMalId = Number(req.body?.malId);
    const malId = Number.isFinite(rawMalId) && rawMalId > 0 ? Math.floor(rawMalId) : undefined;
    const genres = Array.isArray(req.body?.genres)
      ? req.body.genres.filter((g: unknown): g is string => typeof g === 'string').slice(0, 6)
      : undefined;
    const animeTitle = typeof req.body?.animeTitle === 'string' ? req.body.animeTitle.trim() : '';
    const englishTitle =
      typeof req.body?.englishTitle === 'string' ? req.body.englishTitle.trim() : undefined;
    const episodeNumber = Math.max(1, Math.floor(Number(req.body?.episodeNumber) || 1));
    const episodeTitle =
      typeof req.body?.episodeTitle === 'string' ? req.body.episodeTitle.trim() : undefined;
    const totalEpisodes =
      typeof req.body?.totalEpisodes === 'number' && req.body.totalEpisodes > 0
        ? Math.floor(req.body.totalEpisodes)
        : undefined;
    const episodeSynopsis =
      typeof req.body?.episodeSynopsis === 'string' ? req.body.episodeSynopsis.trim() : undefined;
    const seriesSynopsis =
      typeof req.body?.seriesSynopsis === 'string' ? req.body.seriesSynopsis.trim() : undefined;
    const rawMessages = Array.isArray(req.body?.messages) ? req.body.messages : [];
    const messages = rawMessages
      .slice(-100)
      .filter(
        (m: unknown): m is { role: 'user' | 'model' | 'assistant'; text: string } =>
          Boolean(m) &&
          typeof m === 'object' &&
          ((m as { role?: unknown }).role === 'user' ||
            (m as { role?: unknown }).role === 'model' ||
            (m as { role?: unknown }).role === 'assistant') &&
          typeof (m as { text?: unknown }).text === 'string' &&
          (m as { text: string }).text.trim().length > 0
      )
      .map((m: { role: 'user' | 'model' | 'assistant'; text: string }) => ({
        role: (m.role === 'assistant' ? 'model' : m.role) as 'user' | 'model',
        text: m.text.trim().slice(0, 4000),
      }));

    if (!animeTitle || animeTitle.length > 220 || messages.length === 0) {
      res.status(400).json({ error: 'Please include a message and anime context.' });
      return;
    }

    try {
      const reply = await runSpoilerFreeEpisodeChat({
        animeId,
        malId,
        genres,
        animeTitle,
        englishTitle,
        episodeNumber,
        episodeTitle,
        totalEpisodes,
        episodeSynopsis,
        seriesSynopsis,
        messages,
      });
      res.json({
        reply,
        source: 'Google AI',
      });
    } catch (err) {
      const { status, message } = classifyGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/ads/adsterra-frame', (req: Request, res: Response) => {
    const rawKey = typeof req.query.key === 'string' ? req.query.key.trim() : '';
    const rawHost = typeof req.query.host === 'string' ? req.query.host.trim().toLowerCase() : 'www.highperformanceformat.com';
    const rawW = Number(req.query.w);
    const rawH = Number(req.query.h);

    if (!/^[a-f0-9]{16,40}$/i.test(rawKey)) {
      res.status(400).send('Invalid Adsterra banner key');
      return;
    }
    const cleanHost = rawHost.replace(/^https?:\/\//i, '').replace(/\/+.*$/, '');
    if (!/^[a-z0-9.-]{4,120}$/.test(cleanHost) || !isSafePublicHttpUrl(`https://${cleanHost}`)) {
      res.status(400).send('Invalid Adsterra host');
      return;
    }

    const width = Number.isFinite(rawW) ? Math.max(160, Math.min(970, Math.round(rawW))) : 728;
    const height = Number.isFinite(rawH) ? Math.max(50, Math.min(600, Math.round(rawH))) : 90;
    const scriptSrc = `https://${cleanHost}/${rawKey}/invoke.js`;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'none'; script-src 'unsafe-inline' https://${cleanHost} https://*.effectivegatecpm.com https://*.topcreativeformat.com https://*.highperformanceformat.com; img-src https: data:; style-src 'unsafe-inline'; connect-src https:; frame-src https:; frame-ancestors 'self';`
    );
    res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <style>
    html,body{margin:0;padding:0;width:100%;height:100%;background:transparent;display:flex;align-items:center;justify-content:center;overflow:hidden;}
  </style>
</head>
<body>
  <script type="text/javascript">
    atOptions = {
      'key' : '${rawKey}',
      'format' : 'iframe',
      'height' : ${height},
      'width' : ${width},
      'params' : {}
    };
  </script>
  <script type="text/javascript" src="${scriptSrc}" async></script>
</body>
</html>`);
  });

  const feedbackRateByIp = new Map<string, number[]>();
  const sanitizeFeedbackText = (val: unknown, maxLen: number): string =>
    String(val ?? '')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
      .trim()
      .slice(0, maxLen);

  app.post('/api/feedback', (req: Request, res: Response) => {
    const clientIp =
      String(req.headers['x-forwarded-for'] || req.ip || 'unknown')
        .split(',')[0]
        .trim() || 'unknown';
    const now = Date.now();
    const recent = (feedbackRateByIp.get(clientIp) || []).filter((ts) => now - ts < 10 * 60_000);
    if (recent.length >= 6) {
      res.status(429).json({ error: 'Too many feedback submissions. Please try again in a few minutes.' });
      return;
    }

    const category = sanitizeFeedbackText(req.body?.category, 60) || 'General Feedback';
    const subject = sanitizeFeedbackText(req.body?.subject, 120) || `[BURG Feedback] ${category}`;
    const message = sanitizeFeedbackText(req.body?.message, 2000);
    const deviceInfo = sanitizeFeedbackText(req.body?.deviceInfo, 240);

    if (message.length < 5) {
      res.status(400).json({ error: 'Please write at least 5 characters for your feedback message.' });
      return;
    }

    recent.push(now);
    if (feedbackRateByIp.size > 500) feedbackRateByIp.clear();
    feedbackRateByIp.set(clientIp, recent);

    const savedAt = new Date(now).toISOString();
    console.info(
      `[BURG Feedback] -> zaifiuchiha@gmail.com | category="${category}" | subject="${subject}" | len=${message.length}${deviceInfo ? ` | env="${deviceInfo}"` : ''}`
    );

    res.json({
      ok: true,
      recipient: 'zaifiuchiha@gmail.com',
      savedAt,
    });
  });

  // ── Smart TV Device Pairing (6-char temporary sync code, 10m TTL) ───────
  interface TvPairingRecord {
    code: string;
    payloadJson: string;
    createdAt: number;
    expiresAt: number;
  }
  const TV_PAIR_TTL_MS = 10 * 60_000;
  const tvPairingStore = new Map<string, TvPairingRecord>();
  const TV_PAIR_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  const pruneExpiredTvPairs = () => {
    const now = Date.now();
    for (const [key, rec] of tvPairingStore.entries()) {
      if (rec.expiresAt <= now) {
        tvPairingStore.delete(key);
      }
    }
  };

  app.post('/api/tv-link', (req: Request, res: Response) => {
    pruneExpiredTvPairs();
    const rawPayload = req.body?.payload;
    if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
      res.status(400).json({ error: 'Invalid TV pairing payload.' });
      return;
    }

    let serialized = '';
    try {
      serialized = JSON.stringify(rawPayload);
    } catch {
      res.status(400).json({ error: 'Unable to serialize pairing payload.' });
      return;
    }

    if (serialized.length > 1_500_000) {
      res.status(413).json({ error: 'Library snapshot is too large for quick pairing. Use Backup (.json).' });
      return;
    }

    let code = '';
    for (let attempt = 0; attempt < 8; attempt += 1) {
      let next = '';
      for (let i = 0; i < 6; i += 1) {
        next += TV_PAIR_CHARS[Math.floor(Math.random() * TV_PAIR_CHARS.length)];
      }
      if (!tvPairingStore.has(next)) {
        code = next;
        break;
      }
    }
    if (!code) {
      res.status(503).json({ error: 'Unable to allocate TV pairing code right now.' });
      return;
    }

    if (tvPairingStore.size >= 200) {
      const oldestKey = tvPairingStore.keys().next().value;
      if (oldestKey) tvPairingStore.delete(oldestKey);
    }

    const now = Date.now();
    const expiresAt = now + TV_PAIR_TTL_MS;
    tvPairingStore.set(code, {
      code,
      payloadJson: serialized,
      createdAt: now,
      expiresAt,
    });

    res.json({
      ok: true,
      code,
      expiresAt,
    });
  });

  app.get('/api/tv-link/:code', (req: Request, res: Response) => {
    pruneExpiredTvPairs();
    const cleanCode = String(req.params.code || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 12);
    if (cleanCode.length < 4) {
      res.status(400).json({ error: 'Enter a valid 6-character TV pairing code.' });
      return;
    }
    const record = tvPairingStore.get(cleanCode);
    if (!record || record.expiresAt <= Date.now()) {
      if (record) tvPairingStore.delete(cleanCode);
      res.status(404).json({ error: 'Pairing code expired or not found. Generate a new code in Settings → Account.' });
      return;
    }
    try {
      const payload = JSON.parse(record.payloadJson);
      res.json({
        ok: true,
        code: record.code,
        expiresAt: record.expiresAt,
        payload,
      });
    } catch {
      res.status(500).json({ error: 'Stored pairing snapshot is corrupted.' });
    }
  });

  // Web Push (background mobile notifications even when app is closed)
  const fetchPushAiringEntries = async (): Promise<PushAiringScheduleEntry[]> => {
    try {
      const payload = await runDeduplicatedSync(
        'sync:live-episodes',
        2 * 60_000,
        15 * 60_000,
        async () => {
          const nowSeconds = Math.floor(Date.now() / 1000);
          const query = `
            query ($now: Int) {
              recentlyAired: Page(page: 1, perPage: 20) {
                airingSchedules(sort: TIME_DESC, airingAt_lesser: $now) {
                  id
                  airingAt
                  timeUntilAiring
                  episode
                  media {
                    isAdult
                    ${LEAN_SYNC_MEDIA_FIELDS}
                  }
                }
              }
              airingSoon: Page(page: 1, perPage: 10) {
                airingSchedules(sort: TIME, airingAt_greater: $now) {
                  id
                  airingAt
                  timeUntilAiring
                  episode
                  media {
                    isAdult
                    ${LEAN_SYNC_MEDIA_FIELDS}
                  }
                }
              }
            }
          `;
          const data = await runServerAniListGraphQL<{
            recentlyAired?: { airingSchedules?: unknown[] };
            airingSoon?: { airingSchedules?: unknown[] };
          }>(query, { now: nowSeconds }, 4200);
          if (!data) return null;
          return {
            source: 'AniList',
            recentlyAired: data.recentlyAired?.airingSchedules ?? [],
            airingSoon: data.airingSoon?.airingSchedules ?? [],
          };
        }
      );
      if (!payload) return [];
      const rows = [
        ...(Array.isArray(payload.recentlyAired) ? payload.recentlyAired : []),
        ...(Array.isArray(payload.airingSoon) ? payload.airingSoon : []),
      ] as Array<{
        airingAt?: number;
        episode?: number;
        media?: {
          id?: number;
          isAdult?: boolean;
          title?: { english?: string | null; romaji?: string | null };
          coverImage?: { extraLarge?: string | null; large?: string | null };
        };
      }>;
      const mapped: PushAiringScheduleEntry[] = [];
      for (const row of rows) {
        const m = row?.media;
        if (!m || m.isAdult || !m.id || !row.episode || !row.airingAt) continue;
        const title = String(m.title?.english || m.title?.romaji || `Anime #${m.id}`);
        const poster = m.coverImage?.extraLarge || m.coverImage?.large || undefined;
        mapped.push({
          mediaId: `anilist-${m.id}`,
          numericId: Number(m.id),
          title,
          episodeNumber: Number(row.episode),
          airingAt: Number(row.airingAt),
          poster: poster || undefined,
        });
      }
      return mapped;
    } catch {
      return [];
    }
  };

  let pushEvalInFlight = false;
  const runPushEvaluationCycle = async () => {
    if (pushEvalInFlight || getActivePushSubscriberCount() === 0) return;
    pushEvalInFlight = true;
    try {
      const airingEntries = await fetchPushAiringEntries();
      await dispatchDueBackgroundPushes(airingEntries);
    } catch {
      // Ignore transient upstream/push cycle errors
    } finally {
      pushEvalInFlight = false;
    }
  };

  if (!isServerlessRuntime) {
    const pushTimer = setInterval(() => {
      void runPushEvaluationCycle();
    }, 60_000);
    pushTimer.unref?.();
  }

  app.get('/api/push/vapid-public-key', (_req: Request, res: Response) => {
    const state = getVapidKeyState();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      publicKey: state.publicKeyBase64Url,
      persistent: !state.ephemeral,
      subscribers: getActivePushSubscriberCount(),
    });
  });

  app.post('/api/push/subscribe', (req: Request, res: Response) => {
    const sub = validatePushSubscriptionInput(req.body?.subscription);
    if (!sub) {
      res.status(400).json({ error: 'Invalid Web Push subscription payload or unsupported endpoint.' });
      return;
    }
    const id = upsertPushSubscriber(sub, req.body?.prefs);
    void runPushEvaluationCycle();
    res.json({
      ok: true,
      id,
      subscribers: getActivePushSubscriberCount(),
    });
  });

  app.post('/api/push/unsubscribe', (req: Request, res: Response) => {
    const url = validatePushEndpointUrl(req.body?.endpoint);
    if (!url) {
      res.status(400).json({ error: 'Invalid push endpoint.' });
      return;
    }
    const removed = removePushSubscriber(url.toString());
    res.json({ ok: true, removed });
  });

  app.post('/api/push/test', async (req: Request, res: Response) => {
    const sub = validatePushSubscriptionInput(req.body?.subscription);
    if (!sub) {
      res.status(400).json({ error: 'Invalid Web Push subscription.' });
      return;
    }
    const rawDelay = Number(req.body?.delayMs);
    const delayMs = Number.isFinite(rawDelay) ? Math.max(0, Math.min(15_000, Math.round(rawDelay))) : 0;
    const payload = {
      title: 'BURG. Mobile Notification',
      body:
        delayMs > 0
          ? 'Background push delivered! Episode alerts will show on top even when the app is closed.'
          : 'Mobile push notifications are active on your device.',
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: `burg-push-test-${Date.now()}`,
      url: '/',
    };

    if (delayMs > 0) {
      const timer = setTimeout(() => {
        void sendWebPushNotification(sub, payload).then((result) => {
          if (result.gone) {
            removePushSubscriber(sub.endpoint);
          }
        });
      }, delayMs);
      timer.unref?.();
      res.json({ ok: true, scheduled: true, delayMs });
      return;
    }

    const result = await sendWebPushNotification(sub, payload);
    if (result.gone) {
      removePushSubscriber(sub.endpoint);
    }
    if (!result.ok) {
      res.status(result.status >= 400 ? result.status : 502).json({
        ok: false,
        error: result.error || 'Push service rejected notification',
      });
      return;
    }
    res.json({ ok: true, status: result.status });
  });

  app.all(/^\/api(?:\/.*)?$/, (req: Request, res: Response) => {
    const stripped = (req.path || '').replace(/^\/api(?=\/|$)/i, '') || '/';
    void delegateToAnivexa(req, res, stripped);
  });

  return app;
}

async function startServer() {
  const app = await createApp();
  const distDir = path.resolve(__dirname, 'dist');
  const distIndexPath = path.join(distDir, 'index.html');
  const hasBuiltDist = fs.existsSync(distIndexPath);
  const isDev =
    process.env.NODE_ENV === 'development' ||
    (process.env.NODE_ENV !== 'production' && !hasBuiltDist);

  const httpServer = http.createServer(app);
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;
  httpServer.requestTimeout = 60_000;

  if (isDev) {
    const vitePkg = 'vite';
    const { createServer: createViteServer } = await import(/* @vite-ignore */ vitePkg);
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });

    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        let patchedCode = result.code.replace(
          'transport.connect(createHMRHandler(handleMessage));',
          hmrDisabled
            ? '/* HMR disabled via DISABLE_HMR */'
            : 'Promise.resolve(transport.connect(createHMRHandler(handleMessage))).catch(() => {});'
        );
        if (hmrDisabled) {
          patchedCode = patchedCode
            .replace('throw new SendBeforeConnectError("send was called before connect");', 'return;')
            .replace('throw new SendBeforeConnectError("invoke was called before connect");', 'return undefined;');
        }
        res.setHeader('Content-Type', 'application/javascript');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(patchedCode);
      } catch {
        next();
      }
    });

    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get(/.*/, (_req, res) => {
      if (hasBuiltDist || fs.existsSync(distIndexPath)) {
        res.sendFile(distIndexPath);
      } else {
        res.status(503).send('Build output missing. Run npm run build first.');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`BURG server listening on http://0.0.0.0:${PORT} (${isDev ? 'dev' : 'prod'})`);
  });

  httpServer.on('error', (err) => {
    console.error('HTTP server error:', err);
    process.exit(1);
  });
}

const isServerlessRuntime = Boolean(
  process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NOW_REGION
);

if (!isServerlessRuntime) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
