import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Film } from 'lucide-react';
import { isTvOrLowSpecDevice } from '@/src/utils/tvNavigation';

const loadedImageUrlCache = new Set<string>();
const failedImageUrlCache = new Set<string>();
const inFlightImagePreloads = new Map<string, Promise<void>>();
// Keep decoded HTMLImageElement instances pinned in memory so scrolling away and returning
// never evicts decoded poster bitmaps from the browser image cache.
const MAX_RETAINED_IMAGES = 360;
const retainedImageCache = new Map<string, HTMLImageElement>();

const LEGACY_FAKE_POSTER_RE =
  /(?:hero_shinobi_eclipse|poster_pirate_voyage|poster_blade_lantern|poster_titan_wall|poster_cursed_shrine|poster_striker_stadium)/i;

function sanitizePosterUrl(raw?: string | null): string {
  const clean = typeof raw === 'string' ? raw.trim() : '';
  if (!clean || LEGACY_FAKE_POSTER_RE.test(clean)) return '';
  return clean;
}

function retainDecodedImage(url: string, img?: HTMLImageElement): void {
  if (!url || typeof window === 'undefined') return;
  loadedImageUrlCache.add(url);
  failedImageUrlCache.delete(url);

  if (retainedImageCache.has(url)) {
    const existing = retainedImageCache.get(url)!;
    retainedImageCache.delete(url);
    retainedImageCache.set(url, existing);
    return;
  }

  let target = img;
  if (!target) {
    target = new Image();
    target.referrerPolicy = 'no-referrer';
    target.decoding = 'async';
    target.src = url;
  }

  if (retainedImageCache.size >= MAX_RETAINED_IMAGES) {
    const oldestKey = retainedImageCache.keys().next().value;
    if (oldestKey) retainedImageCache.delete(oldestKey);
  }
  retainedImageCache.set(url, target);
  if (typeof target.decode === 'function') {
    target.decode().catch(() => {});
  }
}

export function preloadAniListImage(url?: string | null): Promise<void> {
  const safeUrl = sanitizePosterUrl(url);
  if (!safeUrl || typeof window === 'undefined') return Promise.resolve();
  if (loadedImageUrlCache.has(safeUrl) || failedImageUrlCache.has(safeUrl)) {
    return Promise.resolve();
  }
  const existing = inFlightImagePreloads.get(safeUrl);
  if (existing) return existing;

  const promise = new Promise<void>((resolve) => {
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    img.onload = () => {
      retainDecodedImage(safeUrl, img);
      inFlightImagePreloads.delete(safeUrl);
      resolve();
    };
    img.onerror = () => {
      inFlightImagePreloads.delete(safeUrl);
      resolve();
    };
    img.src = safeUrl;
  });

  inFlightImagePreloads.set(safeUrl, promise);
  return promise;
}

export function preloadAniListImages(
  urls: (string | null | undefined)[],
  limit = 48
): void {
  if (typeof window === 'undefined') return;
  const effectiveLimit = isTvOrLowSpecDevice() ? Math.min(limit, 10) : limit;
  let queued = 0;
  for (const rawUrl of urls) {
    const safeUrl = sanitizePosterUrl(rawUrl);
    if (!safeUrl || loadedImageUrlCache.has(safeUrl) || failedImageUrlCache.has(safeUrl)) continue;
    void preloadAniListImage(safeUrl);
    queued += 1;
    if (queued >= effectiveLimit) break;
  }
}

interface MediaImageProps {
  src: string;
  alt: string;
  className?: string;
  fallbackTitle?: string;
  priority?: boolean;
  eager?: boolean;
}

export const MediaImage = memo(function MediaImage({
  src,
  alt,
  className = '',
  fallbackTitle,
  priority = false,
  eager = false,
}: MediaImageProps) {
  const safeSrc = sanitizePosterUrl(src);
  const imgRef = useRef<HTMLImageElement>(null);
  const [hasError, setHasError] = useState(() => Boolean(safeSrc && failedImageUrlCache.has(safeSrc)));
  const [isLoaded, setIsLoaded] = useState(() =>
    Boolean(safeSrc && (loadedImageUrlCache.has(safeSrc) || retainedImageCache.has(safeSrc)))
  );
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    setHasError(Boolean(safeSrc && failedImageUrlCache.has(safeSrc)));
    setIsLoaded(
      Boolean(safeSrc && (loadedImageUrlCache.has(safeSrc) || retainedImageCache.has(safeSrc)))
    );
  }, [safeSrc]);

  useLayoutEffect(() => {
    const el = imgRef.current;
    if (!safeSrc || !el) return;
    if (el.complete && el.naturalWidth > 0) {
      retainDecodedImage(safeSrc, el);
      setIsLoaded(true);
      setHasError(false);
    }
  }, [safeSrc]);

  useEffect(() => {
    if (!safeSrc || !hasError || typeof window === 'undefined') return;
    const handleOnline = () => {
      failedImageUrlCache.delete(safeSrc);
      setHasError(false);
      setIsLoaded(false);
      setRetryNonce((n) => n + 1);
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [safeSrc, hasError]);

  if (hasError || !safeSrc) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#1c1e24] via-[#141519] to-[#09090b] text-zinc-500 p-4 text-center ${className}`}
      >
        <Film className="w-7 h-7 text-[#f47521]/70" strokeWidth={1.75} />
        {fallbackTitle && (
          <span className="text-xs font-semibold text-zinc-400 line-clamp-2 max-w-[14ch]">
            {fallbackTitle}
          </span>
        )}
      </div>
    );
  }

  const lowSpec = isTvOrLowSpecDevice();
  const effectiveSrc =
    retryNonce > 0 ? `${safeSrc}${safeSrc.includes('?') ? '&' : '?'}_r=${retryNonce}` : safeSrc;
  const alreadyCached = isLoaded || loadedImageUrlCache.has(safeSrc) || retainedImageCache.has(safeSrc);

  return (
    <img
      ref={imgRef}
      src={effectiveSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      decoding={alreadyCached ? 'sync' : 'async'}
      loading={priority || eager || alreadyCached ? 'eager' : 'lazy'}
      fetchPriority={priority ? 'high' : lowSpec ? 'low' : 'auto'}
      onLoad={() => {
        retainDecodedImage(safeSrc, imgRef.current ?? undefined);
        setIsLoaded(true);
      }}
      onError={() => {
        if (navigator.onLine !== false && retryNonce === 0) {
          window.setTimeout(() => {
            setRetryNonce(1);
          }, 1200);
          return;
        }
        failedImageUrlCache.add(safeSrc);
        setHasError(true);
      }}
      className={`${className} ${alreadyCached ? '' : 'bg-[#141519]'}`}
    />
  );
});
