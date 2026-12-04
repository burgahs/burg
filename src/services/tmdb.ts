import { preloadAniListImage } from '@/src/components/MediaImage';

const TMDB_BASE_URL = 'https://api.themoviedb.org/3';
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p/w500';
const SHOW_ID_STORAGE_KEY = 'burg_tmdb_tv_ids_v1';
const STILL_STORAGE_KEY = 'burg_tmdb_stills_v1';

const showIdMemoryCache = new Map<string, number | null>();
const showIdInFlight = new Map<string, Promise<number | null>>();
const episodeStillMemoryCache = new Map<string, string | null>();
const episodeStillInFlight = new Map<string, Promise<string | null>>();
let serverTmdbDisabled = false;

function getClientTmdbKey(): string {
  try {
    const raw = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ?.VITE_TMDB_API_KEY;
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed || trimmed === 'MY_TMDB_API_KEY' || trimmed === '[YAHAN APNI TMDB KEY DALO]') {
      return '';
    }
    return trimmed;
  } catch {
    return '';
  }
}

function readJsonCache<T>(key: string): Record<string, T> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Record<string, T>) : {};
  } catch {
    return {};
  }
}

function writeJsonCacheEntry<T>(storageKey: string, entryKey: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    const existing = readJsonCache<T>(storageKey);
    const keys = Object.keys(existing);
    if (keys.length > 400) {
      delete existing[keys[0]];
    }
    existing[entryKey] = value;
    window.localStorage.setItem(storageKey, JSON.stringify(existing));
  } catch {
    // Ignore storage quota errors
  }
}

function normalizeTmdbKey(val?: string): string {
  return String(val || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

function tmdbSimilarity(a: string, b: string): number {
  const na = normalizeTmdbKey(a);
  const nb = normalizeTmdbKey(b);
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
}

/**
 * Step 1 & 2: Search TMDB `/search/tv` by anime title and return the TMDB TV ID with a verified title match.
 */
export async function searchTmdbTvId(
  animeTitle: string,
  altTitle?: string,
  signal?: AbortSignal
): Promise<number | null> {
  const cleanTitle = animeTitle.trim();
  if (!cleanTitle) return null;

  const clientKey = getClientTmdbKey();
  if (!clientKey && serverTmdbDisabled) {
    return null;
  }

  const cacheKey = cleanTitle.toLowerCase();
  if (showIdMemoryCache.has(cacheKey)) {
    return showIdMemoryCache.get(cacheKey) ?? null;
  }

  const stored = readJsonCache<number>(SHOW_ID_STORAGE_KEY);
  if (typeof stored[cacheKey] === 'number' && stored[cacheKey] > 0) {
    showIdMemoryCache.set(cacheKey, stored[cacheKey]);
    return stored[cacheKey];
  }

  const existingPromise = showIdInFlight.get(cacheKey);
  if (existingPromise) return existingPromise;

  const promise = (async (): Promise<number | null> => {
    try {
      const queries = [cleanTitle];
      if (altTitle && altTitle.trim() && altTitle.trim().toLowerCase() !== cacheKey) {
        queries.push(altTitle.trim());
      }

      for (const q of queries) {
        if (signal?.aborted) return null;

        const endpoint = clientKey
          ? `${TMDB_BASE_URL}/search/tv?api_key=${encodeURIComponent(clientKey)}&query=${encodeURIComponent(q)}`
          : `/api/tmdb/search/tv?query=${encodeURIComponent(q)}`;

        const res = await fetch(endpoint, { signal });
        if (!res.ok) continue;

        const json = (await res.json()) as {
          configured?: boolean;
          results?: { id?: number; name?: string; original_name?: string }[];
        };

        if (json.configured === false && !clientKey) {
          serverTmdbDisabled = true;
          return null;
        }

        const results = Array.isArray(json.results) ? json.results : [];
        let bestId: number | null = null;
        let bestScore = 0;
        for (const r of results.slice(0, 6)) {
          if (typeof r.id !== 'number' || r.id <= 0) continue;
          const score = Math.max(
            ...queries.flatMap((tq) => [
              tmdbSimilarity(tq, r.name || ''),
              tmdbSimilarity(tq, r.original_name || ''),
            ])
          );
          if (score > bestScore) {
            bestScore = score;
            bestId = r.id;
          }
        }
        if (bestId && bestScore >= 0.55) {
          showIdMemoryCache.set(cacheKey, bestId);
          writeJsonCacheEntry(SHOW_ID_STORAGE_KEY, cacheKey, bestId);
          return bestId;
        }
      }

      showIdMemoryCache.set(cacheKey, null);
      return null;
    } catch {
      return null;
    } finally {
      showIdInFlight.delete(cacheKey);
    }
  })();

  showIdInFlight.set(cacheKey, promise);
  return promise;
}

/**
 * Step 3: Fetch `/tv/{tmdbId}/season/{seasonNumber}/episode/{episodeNumber}`
 * and return `https://image.tmdb.org/t/p/w500{still_path}` or `null` if unavailable.
 */
export async function fetchTmdbEpisodeStill(
  tmdbId: number,
  seasonNumber: number,
  episodeNumber: number,
  signal?: AbortSignal
): Promise<string | null> {
  if (!tmdbId || tmdbId <= 0) return null;

  const season = Math.max(1, Math.floor(seasonNumber || 1));
  const episode = Math.max(1, Math.floor(episodeNumber || 1));
  const cacheKey = `${tmdbId}-s${season}-e${episode}`;

  if (episodeStillMemoryCache.has(cacheKey)) {
    return episodeStillMemoryCache.get(cacheKey) ?? null;
  }

  const stored = readJsonCache<string | null>(STILL_STORAGE_KEY);
  if (Object.prototype.hasOwnProperty.call(stored, cacheKey)) {
    const val = stored[cacheKey] ?? null;
    episodeStillMemoryCache.set(cacheKey, val);
    return val;
  }

  const existingPromise = episodeStillInFlight.get(cacheKey);
  if (existingPromise) return existingPromise;

  const promise = (async (): Promise<string | null> => {
    try {
      const clientKey = getClientTmdbKey();
      const endpoint = clientKey
        ? `${TMDB_BASE_URL}/tv/${tmdbId}/season/${season}/episode/${episode}?api_key=${encodeURIComponent(clientKey)}`
        : `/api/tmdb/tv/${tmdbId}/season/${season}/episode/${episode}`;

      const res = await fetch(endpoint, { signal });
      if (!res.ok) {
        episodeStillMemoryCache.set(cacheKey, null);
        return null;
      }

      const json = (await res.json()) as {
        configured?: boolean;
        still_path?: string | null;
      };

      if (json.configured === false && !clientKey) {
        return null;
      }

      const stillPath = typeof json.still_path === 'string' ? json.still_path.trim() : '';
      const stillUrl = stillPath ? `${TMDB_IMAGE_BASE}${stillPath}` : null;

      episodeStillMemoryCache.set(cacheKey, stillUrl);
      writeJsonCacheEntry(STILL_STORAGE_KEY, cacheKey, stillUrl);
      if (stillUrl) {
        void preloadAniListImage(stillUrl);
      }
      return stillUrl;
    } catch {
      return null;
    } finally {
      episodeStillInFlight.delete(cacheKey);
    }
  })();

  episodeStillInFlight.set(cacheKey, promise);
  return promise;
}

/**
 * Fetch TMDB `still_path` thumbnails for a slice of episodes with bounded concurrency,
 * streaming resolved thumbnails into state as they complete.
 */
export async function loadTmdbThumbnailsForEpisodes(
  animeTitle: string,
  episodes: { id: string; season: number; number: number }[],
  altTitle?: string,
  signal?: AbortSignal,
  onResolve?: (episodeId: string, stillUrl: string | null) => void
): Promise<Record<string, string | null>> {
  const result: Record<string, string | null> = {};
  if (episodes.length === 0) return result;

  const tmdbId = await searchTmdbTvId(animeTitle, altTitle, signal);
  if (!tmdbId || signal?.aborted) {
    return result;
  }

  const queue = episodes.slice(0, 48);
  let cursor = 0;
  const concurrency = 6;

  const worker = async () => {
    while (cursor < queue.length && !signal?.aborted) {
      const ep = queue[cursor++];
      if (!ep) break;
      const url = await fetchTmdbEpisodeStill(tmdbId, ep.season, ep.number, signal);
      result[ep.id] = url;
      onResolve?.(ep.id, url);
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, () => worker()));
  return result;
}
