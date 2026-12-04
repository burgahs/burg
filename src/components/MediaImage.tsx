import { memo, useEffect, useState } from 'react';
import { Film } from 'lucide-react';
import { isTvOrLowSpecDevice } from '@/src/utils/tvNavigation';

const loadedImageUrlCache = new Set<string>();
const failedImageUrlCache = new Set<string>();
const inFlightImagePreloads = new Map<string, Promise<void>>();

export function preloadAniListImage(url?: string | null): Promise<void> {
  if (!url || typeof window === 'undefined') return Promise.resolve();
  if (loadedImageUrlCache.has(url) || failedImageUrlCache.has(url)) {
    return Promise.resolve();
  }
  const existing = inFlightImagePreloads.get(url);
  if (existing) return existing;

  const promise = new Promise<void>((resolve) => {
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    img.onload = () => {
      loadedImageUrlCache.add(url);
      inFlightImagePreloads.delete(url);
      resolve();
    };
    img.onerror = () => {
      failedImageUrlCache.add(url);
      inFlightImagePreloads.delete(url);
      resolve();
    };
    img.src = url;
  });

  inFlightImagePreloads.set(url, promise);
  return promise;
}

export function preloadAniListImages(
  urls: (string | null | undefined)[],
  limit = 40
): void {
  if (typeof window === 'undefined') return;
  const effectiveLimit = isTvOrLowSpecDevice() ? Math.min(limit, 6) : limit;
  let queued = 0;
  for (const url of urls) {
    if (!url || loadedImageUrlCache.has(url) || failedImageUrlCache.has(url)) continue;
    void preloadAniListImage(url);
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
}

export const MediaImage = memo(function MediaImage({
  src,
  alt,
  className = '',
  fallbackTitle,
  priority = false,
}: MediaImageProps) {
  const [hasError, setHasError] = useState(() => Boolean(src && failedImageUrlCache.has(src)));

  useEffect(() => {
    setHasError(Boolean(src && failedImageUrlCache.has(src)));
  }, [src]);

  if (hasError || !src) {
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

  const isCached = loadedImageUrlCache.has(src);
  const lowSpec = isTvOrLowSpecDevice();

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      decoding="async"
      loading={priority || isCached ? 'eager' : 'lazy'}
      fetchPriority={priority ? 'high' : lowSpec ? 'low' : 'auto'}
      onLoad={() => {
        loadedImageUrlCache.add(src);
      }}
      onError={() => {
        failedImageUrlCache.add(src);
        setHasError(true);
      }}
      className={className}
    />
  );
});
