import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createApp } from '../server.ts';

type VercelRequest = IncomingMessage & {
  url?: string;
  method?: string;
  query?: Record<string, string | string[]>;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
};

type VercelResponse = ServerResponse & {
  status?: (code: number) => VercelResponse;
  json?: (body: unknown) => VercelResponse;
  send?: (body: unknown) => VercelResponse;
};

type AnivexaWorker = {
  fetch: (
    request: globalThis.Request,
    env?: Record<string, unknown>
  ) => Promise<globalThis.Response>;
};

const ANIVEXA_PROVIDERS = new Set([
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

let anivexaWorkerPromise: Promise<AnivexaWorker | null> | null = null;

async function loadAnivexaWorker(): Promise<AnivexaWorker | null> {
  if (!anivexaWorkerPromise) {
    anivexaWorkerPromise = (async () => {
      try {
        const mod = (await import('../anivexa-api/index.js')) as { default?: AnivexaWorker };
        if (mod?.default && typeof mod.default.fetch === 'function') {
          return mod.default;
        }
      } catch {
        // Fallback to cwd-relative path inside Vercel lambda bundle
      }

      try {
        const absUrl = pathToFileURL(path.resolve(process.cwd(), 'anivexa-api/index.js')).href;
        const mod = (await import(/* @vite-ignore */ absUrl)) as { default?: AnivexaWorker };
        if (mod?.default && typeof mod.default.fetch === 'function') {
          return mod.default;
        }
      } catch {
        return null;
      }

      return null;
    })();
  }
  return anivexaWorkerPromise;
}

function isTrustedOrigin(originHeader: string, hostHeader: string): boolean {
  try {
    const parsedOrigin = new URL(originHeader);
    const oHost = parsedOrigin.hostname.toLowerCase();
    const currentHost = hostHeader.split(':')[0].toLowerCase();
    return (
      oHost === currentHost ||
      oHost === 'localhost' ||
      oHost === '127.0.0.1' ||
      oHost.endsWith('.vercel.app') ||
      oHost.endsWith('.run.app') ||
      parsedOrigin.protocol === 'capacitor:' ||
      parsedOrigin.protocol === 'ionic:' ||
      parsedOrigin.protocol === 'app:'
    );
  } catch {
    return false;
  }
}

function applyCorsHeaders(req: VercelRequest, res: VercelResponse, reqPath: string) {
  const originHeader = String(req.headers.origin || '').trim();
  const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim();

  const isCredentialedAuthRoute = /^\/api\/(?:auth\/mal|mal\/login|sync\/mal|sync\/anilist)(?:\/|$)/i.test(
    reqPath
  );

  if (isCredentialedAuthRoute && originHeader) {
    if (isTrustedOrigin(originHeader, hostHeader)) {
      res.setHeader('Access-Control-Allow-Origin', originHeader);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
    }
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }

  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, Range, Accept, Origin, X-Requested-With'
  );
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Content-Length, Content-Range, Accept-Ranges, Content-Type'
  );
}

function isSafeRoutePath(candidate: string): boolean {
  if (!candidate || candidate.includes('..') || candidate.includes('\\')) return false;
  return /^\/(?:api|auth|stream|watch|episodes|map|captcha)(?:\/|$)/i.test(candidate);
}

function restoreRequestUrl(req: VercelRequest): URL {
  const rawUrl = String(req.url || '/');
  const urlObj = new URL(rawUrl, 'https://burg-two.vercel.app');

  const burgRoute = urlObj.searchParams.get('__burg_route');
  if (burgRoute && isSafeRoutePath(burgRoute)) {
    urlObj.searchParams.delete('__burg_route');
    if (req.query) delete req.query.__burg_route;
    const cleanPath = burgRoute.replace(/^\/api\/api(\/|$)/i, '/api$1');
    const remainingQs = urlObj.searchParams.toString();
    req.url = remainingQs ? `${cleanPath}?${remainingQs}` : cleanPath;
    return new URL(req.url, 'https://burg-two.vercel.app');
  }

  let decodedPathname = urlObj.pathname;
  try {
    decodedPathname = decodeURIComponent(urlObj.pathname);
  } catch {
    decodedPathname = urlObj.pathname;
  }

  const isPlaceholderCatchAll =
    /^\/api\/(?:\[\.\.\.path\]|index)(?:\/|$)/i.test(decodedPathname) ||
    /^\/api\/?$/i.test(decodedPathname);

  if (isPlaceholderCatchAll) {
    const querySegments =
      req.query?.['...path'] ??
      req.query?.path ??
      urlObj.searchParams.getAll('...path') ??
      urlObj.searchParams.getAll('path');

    let restoredPath = '';
    if (Array.isArray(querySegments) && querySegments.length > 0) {
      const joined = querySegments
        .flatMap((s) => String(s).split('/'))
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => encodeURIComponent(s))
        .join('/');
      if (joined) {
        restoredPath = `/api/${joined}`;
      }
    } else if (typeof querySegments === 'string' && querySegments.trim()) {
      const cleaned = querySegments
        .split('/')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => encodeURIComponent(s))
        .join('/');
      if (cleaned) {
        restoredPath = `/api/${cleaned}`;
      }
    }

    if (!restoredPath) {
      const headerCandidates = [
        req.headers['x-vercel-original-url'],
        req.headers['x-invoke-path'],
        req.headers['x-matched-path'],
      ];
      for (const candidate of headerCandidates) {
        if (typeof candidate !== 'string' || !candidate.trim()) continue;
        let pathOnly = candidate.trim();
        try {
          pathOnly = new URL(pathOnly, 'https://burg-two.vercel.app').pathname;
        } catch {
          pathOnly = pathOnly.split('?')[0];
        }
        let decodedCandidate = pathOnly;
        try {
          decodedCandidate = decodeURIComponent(pathOnly);
        } catch {
          decodedCandidate = pathOnly;
        }
        if (
          isSafeRoutePath(decodedCandidate) &&
          !/^\/api\/(?:\[\.\.\.path\]|index)(?:\/|$)/i.test(decodedCandidate)
        ) {
          restoredPath = decodedCandidate;
          break;
        }
      }
    }

    if (restoredPath) {
      restoredPath = restoredPath.replace(/^\/api\/api(\/|$)/i, '/api$1');
      urlObj.searchParams.delete('path');
      urlObj.searchParams.delete('...path');
      if (req.query) {
        delete req.query.path;
        delete req.query['...path'];
      }
      const remainingQs = urlObj.searchParams.toString();
      req.url = remainingQs ? `${restoredPath}?${remainingQs}` : restoredPath;
      return new URL(req.url, 'https://burg-two.vercel.app');
    }
  }

  return urlObj;
}

function resolveAnivexaWorkerTargetPath(urlObj: URL): string | null {
  const pathname = urlObj.pathname.replace(/\/+$/, '') || '/';
  const rawQueryEp = String(urlObj.searchParams.get('episode') || urlObj.searchParams.get('ep') || '1')
    .trim()
    .replace(/^[^\d]*(\d+).*$/, '$1') || '1';
  const rawQueryAudio = String(urlObj.searchParams.get('audio') || 'sub')
    .trim()
    .toLowerCase()
    .includes('dub')
    ? 'dub'
    : 'sub';

  if (/^\/api\/anivexa$/i.test(pathname)) {
    return '/';
  }
  const anivexaSub = pathname.match(/^\/api\/anivexa(\/.+)$/i);
  if (anivexaSub) {
    return anivexaSub[1];
  }

  const normalizedNoApi = pathname.replace(/^\/api(?=\/|$)/i, '') || '/';

  if (/^\/map\/\d+$/i.test(normalizedNoApi)) {
    return normalizedNoApi;
  }

  if (/^\/episodes\/.+$/i.test(normalizedNoApi)) {
    return normalizedNoApi;
  }

  if (/^\/captcha\/mkissa$/i.test(normalizedNoApi)) {
    return normalizedNoApi;
  }

  const streamReanimeMatch = normalizedNoApi.match(/^\/stream\/reanime\/(\d+)\/(sub|dub)\/(\d+)$/i);
  if (streamReanimeMatch && urlObj.searchParams.get('raw') === '1') {
    return normalizedNoApi;
  }

  // Full 4-segment Anivexa watch path: /api/watch/<provider>/<anilistId>/<sub|dub>/<ep>
  const fullWatchMatch = normalizedNoApi.match(
    /^\/watch\/([a-z0-9_-]+)\/(\d+)\/(sub|dub)\/([a-z0-9_-]+)$/i
  );
  if (fullWatchMatch) {
    const provider = fullWatchMatch[1].toLowerCase();
    if (ANIVEXA_PROVIDERS.has(provider)) {
      const id = fullWatchMatch[2];
      const audio = fullWatchMatch[3].toLowerCase();
      const rawEp = fullWatchMatch[4];
      const normalizedEp = /^\d+$/.test(rawEp) ? `${provider}-${rawEp}` : rawEp;
      return `/watch/${provider}/${id}/${audio}/${normalizedEp}`;
    }
  }

  // 3-segment watch path: /api/watch/<provider>/<anilistId>/<sub|dub>
  const audioWatchMatch = normalizedNoApi.match(/^\/watch\/([a-z0-9_-]+)\/(\d+)\/(sub|dub)$/i);
  if (audioWatchMatch) {
    const provider = audioWatchMatch[1].toLowerCase();
    if (ANIVEXA_PROVIDERS.has(provider)) {
      const id = audioWatchMatch[2];
      const audio = audioWatchMatch[3].toLowerCase();
      return `/watch/${provider}/${id}/${audio}/${provider}-${rawQueryEp}`;
    }
  }

  // 2-segment watch path: /api/watch/<provider>/<anilistId>
  const shortWatchMatch = normalizedNoApi.match(/^\/watch\/([a-z0-9_-]+)\/(\d+)$/i);
  if (shortWatchMatch) {
    const provider = shortWatchMatch[1].toLowerCase();
    if (ANIVEXA_PROVIDERS.has(provider)) {
      const id = shortWatchMatch[2];
      return `/watch/${provider}/${id}/${rawQueryAudio}/${provider}-${rawQueryEp}`;
    }
  }

  return null;
}

async function forwardToAnivexaWorker(
  req: VercelRequest,
  res: VercelResponse,
  workerPath: string,
  urlObj: URL,
  originalReqPath: string
): Promise<boolean> {
  const worker = await loadAnivexaWorker();
  if (!worker) return false;

  const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || 'burg-two.vercel.app')
    .split(',')[0]
    .trim();
  const origin = /^localhost(?::|$)|^127\.0\.0\.1(?::|$)/i.test(hostHeader)
    ? `http://${hostHeader}`
    : `https://${hostHeader}`;

  const qs = urlObj.searchParams.toString();
  const targetUrl = `${origin}${workerPath}${qs ? `?${qs}` : ''}`;

  const headers = new Headers();
  headers.set('Accept', String(req.headers.accept || 'application/json'));
  headers.set(
    'User-Agent',
    String(
      req.headers['user-agent'] ||
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36'
    )
  );
  if (typeof req.headers.range === 'string' && req.headers.range) {
    headers.set('Range', req.headers.range);
  }

  const method = (req.method || 'GET').toUpperCase();
  const webReq = new Request(targetUrl, {
    method: method === 'HEAD' ? 'GET' : method,
    headers,
  });

  const workerRes = await worker.fetch(webReq, {
    API_VERSION: process.env.ANIVEXA_API_VERSION || '2.3',
  });

  res.statusCode = workerRes.status;
  workerRes.headers.forEach((value, key) => {
    if (!/^(content-encoding|transfer-encoding|content-length)$/i.test(key)) {
      res.setHeader(key, value);
    }
  });
  applyCorsHeaders(req, res, originalReqPath);

  if (method === 'HEAD') {
    res.end();
    return true;
  }

  const bodyBuf = Buffer.from(await workerRes.arrayBuffer());
  res.end(bodyBuf);
  return true;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!process.env.VERCEL) {
    process.env.VERCEL = '1';
  }

  let resolvedUrlObj: URL;
  try {
    resolvedUrlObj = restoreRequestUrl(req);
  } catch {
    resolvedUrlObj = new URL('/', 'https://burg-two.vercel.app');
  }

  const reqPath = resolvedUrlObj.pathname || '/';
  applyCorsHeaders(req, res, reqPath);

  if ((req.method || 'GET').toUpperCase() === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  try {
    const anivexaTargetPath = resolveAnivexaWorkerTargetPath(resolvedUrlObj);
    if (anivexaTargetPath) {
      const handled = await forwardToAnivexaWorker(
        req,
        res,
        anivexaTargetPath,
        resolvedUrlObj,
        reqPath
      );
      if (handled) {
        return;
      }
    }

    const app = await createApp();
    return await new Promise<void>((resolve) => {
      res.once('finish', () => resolve());
      res.once('close', () => resolve());
      app(req as unknown as Parameters<typeof app>[0], res as unknown as Parameters<typeof app>[1]);
    });
  } catch (err) {
    if (!res.headersSent) {
      applyCorsHeaders(req, res, reqPath);
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error: (err as Error)?.message || 'Serverless API invocation error',
          path: reqPath,
        })
      );
    }
  }
}
