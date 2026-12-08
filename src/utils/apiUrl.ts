import { isApkAppEnvironment } from '@/src/utils/platform';

export const DEFAULT_VERCEL_API_ORIGIN = 'https://burg-two.vercel.app';

export function normalizeHttpsOrigin(raw?: string | null): string {
  const trimmed = String(raw || '')
    .trim()
    .replace(/\/+$/, '');
  if (!trimmed) return '';
  let normalized = trimmed;
  if (/^http:\/\/(?!localhost\b|127\.0\.0\.1\b|\[::1\]\b)/i.test(normalized)) {
    normalized = normalized.replace(/^http:\/\//i, 'https://');
  }
  return normalized.replace(/\/api$/i, '');
}

export function getVercelApiOrigin(): string {
  const envOrigin =
    typeof import.meta !== 'undefined'
      ? (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL
      : undefined;
  return normalizeHttpsOrigin(envOrigin) || DEFAULT_VERCEL_API_ORIGIN;
}

export function upgradeInsecureAppUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';

  const vercelHost = (() => {
    try {
      return new URL(getVercelApiOrigin()).host.toLowerCase();
    } catch {
      return 'burg-two.vercel.app';
    }
  })();

  if (/^http:\/\/(?:burg-two|burgani)\.vercel\.app(?:[/?#:].*)?$/i.test(trimmed)) {
    return trimmed.replace(/^http:\/\//i, 'https://');
  }

  try {
    const parsed = new URL(trimmed);
    const parsedHost = parsed.host.toLowerCase();
    if (
      parsed.protocol === 'http:' &&
      (parsedHost === vercelHost ||
        parsedHost === 'burg-two.vercel.app' ||
        parsedHost === 'burgani.vercel.app')
    ) {
      parsed.protocol = 'https:';
      return parsed.toString();
    }
  } catch {
    // Relative path or malformed URL; keep untouched
  }
  return trimmed;
}

export function shouldUseAbsoluteVercelApi(): boolean {
  if (typeof window === 'undefined') return false;
  const proto = String(window.location?.protocol || '').toLowerCase();
  const host = String(window.location?.hostname || '').toLowerCase();
  const port = String(window.location?.port || '');

  if (
    proto === 'file:' ||
    proto === 'capacitor:' ||
    proto === 'ionic:' ||
    proto === 'app:' ||
    host === 'appassets.androidplatform.net'
  ) {
    return true;
  }

  if (isApkAppEnvironment()) {
    const isHostedOnBackendOrigin =
      host.endsWith('.vercel.app') ||
      host.endsWith('.run.app') ||
      ((host === 'localhost' || host === '127.0.0.1') && port === '3000');
    if (!isHostedOnBackendOrigin) {
      return true;
    }
  }

  return false;
}

export function resolveApiUrl(pathOrUrl: string): string {
  const cleaned = upgradeInsecureAppUrl(pathOrUrl);
  if (!cleaned) return '';

  if (/^\/(?:api|auth|stream|watch|episodes|map|captcha)(?:\/|\?|$)/i.test(cleaned)) {
    if (shouldUseAbsoluteVercelApi()) {
      return `${getVercelApiOrigin()}${cleaned}`;
    }
    return cleaned;
  }

  return cleaned;
}

export function ensureHttpsOrProxiedStreamUrl(
  rawUrl: string,
  kind: 'hls' | 'sub' | 'media' | 'auto' = 'auto'
): string {
  const cleaned = upgradeInsecureAppUrl(rawUrl);
  if (!cleaned) return '';

  if (cleaned.startsWith('/')) {
    return resolveApiUrl(cleaned);
  }

  if (/^http:\/\/(?!localhost\b|127\.0\.0\.1\b|\[::1\]\b)/i.test(cleaned)) {
    if (kind === 'sub' || /\.(?:vtt|srt|ass|ssa)(?:$|\?)/i.test(cleaned)) {
      return resolveApiUrl(`/api/sub-proxy?url=${encodeURIComponent(cleaned)}`);
    }
    if (kind === 'hls' || /\.m3u8(?:$|\?)/i.test(cleaned)) {
      return resolveApiUrl(`/api/hls-proxy?url=${encodeURIComponent(cleaned)}`);
    }
    return resolveApiUrl(`/api/media-proxy?url=${encodeURIComponent(cleaned)}`);
  }

  return cleaned;
}
