import type { IncomingMessage, ServerResponse } from 'node:http';

type ProxyReq = IncomingMessage & {
  url?: string;
  method?: string;
  headers: Record<string, string | string[] | undefined>;
};

type ProxyRes = ServerResponse & {
  status?: (code: number) => ProxyRes;
  send?: (body: unknown) => ProxyRes;
};

const BROWSER_UA =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Mobile Safari/537.36';

function setCorsHeaders(res: ProxyRes) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Range, Authorization, Accept, Origin, X-Requested-With'
  );
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Content-Length, Content-Range, Accept-Ranges, Content-Type'
  );
}

function normalizeProxyTarget(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (/^http:\/\/(?:burg-two|burgani)\.vercel\.app(?:[/?#:].*)?$/i.test(trimmed)) {
    return trimmed.replace(/^http:\/\//i, 'https://');
  }
  return trimmed;
}

function isSafePublicHttpUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(normalizeProxyTarget(rawUrl));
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
}

function getProxyBasePrefix(req: ProxyReq): string {
  const fwdProto = String(req.headers['x-forwarded-proto'] || 'https')
    .split(',')[0]
    .trim();
  const fwdHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim();
  const originHeader = String(req.headers.origin || '').trim();
  if (fwdHost && !/^localhost(?::|$)|^127\.0\.0\.1(?::|$)/i.test(fwdHost)) {
    const scheme = fwdProto === 'http' ? 'https' : fwdProto || 'https';
    if (originHeader && originHeader !== `${scheme}://${fwdHost}`) {
      return `${scheme}://${fwdHost}`;
    }
  }
  return '';
}

function buildSelfProxyUrl(prefix: string, targetUrl: string, referer?: string): string {
  const params = new URLSearchParams({ url: targetUrl });
  if (referer) params.set('referer', referer);
  return `${prefix}/api/proxy?${params.toString()}`;
}

function rewritePlaylist(
  manifestText: string,
  baseUrl: string,
  prefix: string,
  referer?: string
): string {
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
        return line.replace(/URI="([^"]+)"/gi, (_m, rawUri: string) => {
          const abs = resolveUri(rawUri);
          return `URI="${buildSelfProxyUrl(prefix, abs, referer)}"`;
        });
      }
      const absUrl = resolveUri(trimmed);
      return buildSelfProxyUrl(prefix, absUrl, referer);
    })
    .join('\n');
}

export default async function handler(req: ProxyReq, res: ProxyRes) {
  setCorsHeaders(res);

  if ((req.method || 'GET').toUpperCase() === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const parsedReqUrl = new URL(String(req.url || '/api/proxy'), 'https://burg.internal');
  const rawTarget = parsedReqUrl.searchParams.get('url') || '';
  const rawReferer = parsedReqUrl.searchParams.get('referer') || '';
  const rawOrigin = parsedReqUrl.searchParams.get('origin') || '';

  const targetUrl = isSafePublicHttpUrl(rawTarget);
  if (!targetUrl) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Invalid or disallowed proxy target URL' }));
    return;
  }

  const safeReferer = rawReferer ? isSafePublicHttpUrl(rawReferer) : null;
  const safeOrigin = rawOrigin ? isSafePublicHttpUrl(rawOrigin) : safeReferer;

  const headers: Record<string, string> = {
    'User-Agent': BROWSER_UA,
    Accept: '*/*',
  };
  if (safeReferer) headers.Referer = safeReferer.href;
  if (safeOrigin) headers.Origin = safeOrigin.origin;
  const rangeHeader = req.headers.range;
  if (typeof rangeHeader === 'string' && rangeHeader.trim()) {
    headers.Range = rangeHeader.trim();
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 18000);

  try {
    const upstream = await fetch(targetUrl.href, {
      method: (req.method || 'GET').toUpperCase() === 'HEAD' ? 'HEAD' : 'GET',
      headers,
      redirect: 'follow',
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (upstream.url && !isSafePublicHttpUrl(upstream.url)) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'Blocked unsafe upstream redirect' }));
      return;
    }

    if (!upstream.ok && upstream.status !== 206) {
      res.statusCode = upstream.status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error: `Upstream returned HTTP ${upstream.status}`,
          status: upstream.status,
          url: targetUrl.href,
        })
      );
      return;
    }

    const rawBuffer =
      (req.method || 'GET').toUpperCase() === 'HEAD'
        ? Buffer.alloc(0)
        : Buffer.from(await upstream.arrayBuffer());
    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    const headAscii =
      rawBuffer.length > 0 && rawBuffer.length < 2 * 1024 * 1024
        ? rawBuffer.subarray(0, 64).toString('utf8').trimStart()
        : '';
    const isM3u8 =
      headAscii.startsWith('#EXTM3U') ||
      contentType.includes('mpegurl') ||
      /\.m3u8(?:\?|$)/i.test(targetUrl.pathname);

    if (isM3u8 && rawBuffer.length > 0) {
      const plain = rawBuffer.toString('utf8');
      if (plain.trim().startsWith('#EXTM3U')) {
        const prefix = getProxyBasePrefix(req);
        const rewritten = rewritePlaylist(
          plain,
          upstream.url || targetUrl.href,
          prefix,
          safeReferer?.href
        );
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
        res.end(rewritten);
        return;
      }
    }

    res.statusCode = upstream.status;
    for (const h of [
      'content-type',
      'content-length',
      'content-range',
      'accept-ranges',
      'last-modified',
      'etag',
    ]) {
      const val = upstream.headers.get(h);
      if (val) res.setHeader(h, val);
    }
    if (!upstream.headers.get('accept-ranges')) {
      res.setHeader('Accept-Ranges', 'bytes');
    }
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.end(rawBuffer);
  } catch (err) {
    clearTimeout(timer);
    if (!res.headersSent) {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error: (err as Error)?.message || 'Upstream proxy error',
          status: 502,
          url: targetUrl.href,
        })
      );
    }
  }
}
