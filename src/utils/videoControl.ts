export const STOP_ALL_VIDEOS_EVENT = 'burg:stop-all-videos';

/**
 * Returns true if the URL points to an HLS playlist (`.m3u8`) playable natively inside `<video>` via HLS/hls.js.
 */
export function isHlsStreamUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  if (/\/api\/media-proxy\b/i.test(url)) {
    return /\.m3u8(\?|$)/i.test(url);
  }
  if (/\/api\/hls-proxy\b|\/stream\/(?:reanime|hianime|anipm|animeembed|aniembedse)\//i.test(url)) return true;
  const cleanPath = url.trim().split(/[?#]/)[0].toLowerCase();
  return /\.m3u8$/.test(cleanPath) || /[?&]type=hls\b/i.test(url);
}

/**
 * Returns true if the URL points to an embed player webpage (e.g. `/embed/...`)
 * rather than a direct `<video>` media file (`.mp4`, `.m3u8`, `.webm`, `.ogg`, `/api/stream`, `/api/watch`, `/api/hls-proxy`, `/api/media-proxy`, etc.).
 */
export function isEmbedVideoUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (/^(blob:|data:video\/)/i.test(trimmed)) return false;
  if (
    trimmed.includes('/api/stream') ||
    trimmed.includes('/api/watch') ||
    trimmed.includes('/api/hls-proxy') ||
    trimmed.includes('/api/media-proxy') ||
    /\/stream\/(?:reanime|hianime|anipm|animeembed|aniembedse)\//i.test(trimmed)
  ) {
    return false;
  }
  if (isHlsStreamUrl(trimmed)) return false;
  const cleanPath = trimmed.split(/[?#]/)[0].toLowerCase();
  if (/\.(mp4|webm|ogg|ogv|mov|m4v|m3u8|mpd)$/.test(cleanPath)) return false;
  return true;
}

/**
 * Pause every <video> (and <audio>) element in the document while preserving currentTime,
 * unload any active embed <iframe> so cross-origin audio stops immediately,
 * and notify active player state so nothing plays in the background.
 */
export function stopAllVideos(options?: { preservePiP?: boolean }): void {
  const preservePiP = Boolean(options?.preservePiP);
  if (typeof document !== 'undefined') {
    const pipEl = preservePiP ? document.pictureInPictureElement : null;
    const videos = document.querySelectorAll('video');
    videos.forEach((video) => {
      if (pipEl && video === pipEl) return;
      try {
        video.autoplay = false;
        video.pause();
      } catch {
        // Ignore media element pause restrictions
      }
    });

    if (!pipEl) {
      const audios = document.querySelectorAll('audio');
      audios.forEach((audio) => {
        try {
          audio.autoplay = false;
          audio.pause();
        } catch {
          // Ignore audio element pause restrictions
        }
      });

      const embedFrames = document.querySelectorAll('iframe[data-burg-embed="true"]');
      embedFrames.forEach((frame) => {
        try {
          (frame as HTMLIFrameElement).src = 'about:blank';
        } catch {
          // Ignore iframe teardown restrictions
        }
      });
    }
  }

  if (typeof window !== 'undefined' && !(preservePiP && typeof document !== 'undefined' && document.pictureInPictureElement)) {
    window.dispatchEvent(new CustomEvent(STOP_ALL_VIDEOS_EVENT));
  }
}

/**
 * Pause and release any buffered media on component unmount.
 */
export function destroyVideoElement(video: HTMLVideoElement | null): void {
  if (!video) return;
  try {
    video.autoplay = false;
    video.pause();
    video.srcObject = null;
    video.removeAttribute('src');
    video.load();
  } catch {
    // Ignore teardown restrictions
  }
}

/**
 * Unload and clear an active embed <iframe> before destroying it on server switch.
 */
export function destroyEmbedIframe(iframe: HTMLIFrameElement | null): void {
  if (!iframe) return;
  try {
    iframe.src = 'about:blank';
  } catch {
    // Ignore cross-origin iframe teardown restrictions
  }
}
