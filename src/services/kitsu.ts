import { preloadAniListImage } from '@/src/components/MediaImage';
import {
  buildAniListWeeklyScheduleResult,
  fetchAniListWatchingMediaIds,
  getCurrentWeekWindow,
  syncAniListWeeklySchedule,
} from '@/src/services/anilist';
import type {
  AniListViewerAccount,
  MalSyncedEntry,
  MediaTitle,
  WeeklyScheduleItem,
} from '@/src/types';
import { resolveApiUrl } from '@/src/utils/apiUrl';

const KITSU_BASE_URL = 'https://kitsu.io/api/edge';
const JIKAN_BASE_URL = 'https://api.jikan.moe/v4';
const ANIME_ID_STORAGE_KEY = 'burg_kitsu_anime_ids_v1';
const THUMB_STORAGE_KEY = 'burg_kitsu_ep_thumbs_v1';

const animeIdMemoryCache = new Map<string, string | null>();
const animeIdInFlight = new Map<string, Promise<string | null>>();
const episodeThumbMemoryCache = new Map<string, string | null>();
const episodeThumbInFlight = new Map<string, Promise<string | null>>();

interface KitsuAnimeRecord {
  id: string;
  attributes?: {
    canonicalTitle?: string;
    titles?: Record<string, string | undefined>;
    episodeCount?: number | null;
  };
}

interface KitsuEpisodeRecord {
  id: string;
  attributes?: {
    number?: number | null;
    relativeNumber?: number | null;
    thumbnail?: {
      original?: string | null;
      large?: string | null;
      medium?: string | null;
      small?: string | null;
    } | null;
  };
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

function writeJsonCacheEntries<T>(storageKey: string, entries: Record<string, T>): void {
  if (typeof window === 'undefined') return;
  try {
    const existing = readJsonCache<T>(storageKey);
    const merged = { ...existing, ...entries };
    const keys = Object.keys(merged);
    if (keys.length > 600) {
      for (const k of keys.slice(0, keys.length - 600)) {
        delete merged[k];
      }
    }
    window.localStorage.setItem(storageKey, JSON.stringify(merged));
  } catch {
    // Ignore storage quota errors
  }
}

function normalizeTitle(value?: string | null): string {
  return (value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function kitsuTitleSimilarity(a: string, b: string): number {
  const na = normalizeTitle(a).replace(/\s+/g, '');
  const nb = normalizeTitle(b).replace(/\s+/g, '');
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

function pickBestKitsuAnime(records: KitsuAnimeRecord[], queries: string[]): KitsuAnimeRecord | null {
  if (!records || records.length === 0) return null;
  const normalizedQueries = queries.map((q) => normalizeTitle(q)).filter(Boolean);

  for (const nq of normalizedQueries) {
    const exactMatch = records.find((rec) => {
      const attrs = rec.attributes;
      if (!attrs) return false;
      const candidates = [
        attrs.canonicalTitle,
        attrs.titles?.en,
        attrs.titles?.en_jp,
        attrs.titles?.en_us,
      ].map((t) => normalizeTitle(t));
      return candidates.some((c) => c === nq);
    });
    if (exactMatch) return exactMatch;
  }

  let bestRecord: KitsuAnimeRecord | null = null;
  let bestScore = 0;
  for (const rec of records) {
    const attrs = rec.attributes;
    if (!attrs) continue;
    const candidates = [
      attrs.canonicalTitle,
      attrs.titles?.en,
      attrs.titles?.en_jp,
      attrs.titles?.en_us,
    ].filter((c): c is string => Boolean(c));
    for (const q of queries) {
      for (const c of candidates) {
        const s = kitsuTitleSimilarity(q, c);
        if (s > bestScore) {
          bestScore = s;
          bestRecord = rec;
        }
      }
    }
  }

  return bestScore >= 0.55 ? bestRecord : null;
}

function extractKitsuThumbUrl(ep?: KitsuEpisodeRecord | null): string | null {
  const thumb = ep?.attributes?.thumbnail;
  if (!thumb) return null;
  const candidate = thumb.original || thumb.large || thumb.medium || thumb.small || '';
  const trimmed = typeof candidate === 'string' ? candidate.trim() : '';
  return trimmed.startsWith('http') ? trimmed : null;
}

/**
 * Search Kitsu anime by name (`https://kitsu.io/api/edge/anime?filter[text]=...`) — no API key required.
 */
export async function searchKitsuAnimeId(
  animeName: string,
  altTitle?: string,
  signal?: AbortSignal
): Promise<string | null> {
  const cleanTitle = animeName.trim();
  if (!cleanTitle) return null;

  const cacheKey = cleanTitle.toLowerCase();
  if (animeIdMemoryCache.has(cacheKey)) {
    return animeIdMemoryCache.get(cacheKey) ?? null;
  }

  const stored = readJsonCache<string>(ANIME_ID_STORAGE_KEY);
  if (typeof stored[cacheKey] === 'string' && stored[cacheKey]) {
    animeIdMemoryCache.set(cacheKey, stored[cacheKey]);
    return stored[cacheKey];
  }

  const existing = animeIdInFlight.get(cacheKey);
  if (existing) return existing;

  const promise = (async (): Promise<string | null> => {
    try {
      const queries = [cleanTitle];
      if (altTitle && altTitle.trim() && altTitle.trim().toLowerCase() !== cacheKey) {
        queries.push(altTitle.trim());
      }

      for (const q of queries) {
        if (signal?.aborted) return null;
        const url = `${KITSU_BASE_URL}/anime?filter[text]=${encodeURIComponent(q)}&page[limit]=5`;
        const res = await fetch(url, {
          signal,
          headers: { Accept: 'application/vnd.api+json, application/json' },
        });
        if (!res.ok) continue;

        const json = (await res.json()) as { data?: KitsuAnimeRecord[] };
        const records = Array.isArray(json.data) ? json.data : [];
        const best = pickBestKitsuAnime(records, queries);
        if (best?.id) {
          animeIdMemoryCache.set(cacheKey, best.id);
          writeJsonCacheEntries(ANIME_ID_STORAGE_KEY, { [cacheKey]: best.id });
          return best.id;
        }
      }

      animeIdMemoryCache.set(cacheKey, null);
      return null;
    } catch {
      return null;
    } finally {
      animeIdInFlight.delete(cacheKey);
    }
  })();

  animeIdInFlight.set(cacheKey, promise);
  return promise;
}

/**
 * Fetch a single episode thumbnail from Kitsu (`epJson.data[0].attributes.thumbnail?.original`).
 */
export async function getKitsuEpisodeThumbnailById(
  kitsuAnimeId: string,
  episodeNumber: number,
  signal?: AbortSignal
): Promise<string | null> {
  if (!kitsuAnimeId) return null;
  const epNum = Math.max(1, Math.floor(episodeNumber || 1));
  const cacheKey = `${kitsuAnimeId}-ep-${epNum}`;

  if (episodeThumbMemoryCache.has(cacheKey)) {
    return episodeThumbMemoryCache.get(cacheKey) ?? null;
  }

  const stored = readJsonCache<string | null>(THUMB_STORAGE_KEY);
  if (Object.prototype.hasOwnProperty.call(stored, cacheKey)) {
    const cachedVal = stored[cacheKey] ?? null;
    episodeThumbMemoryCache.set(cacheKey, cachedVal);
    return cachedVal;
  }

  const existing = episodeThumbInFlight.get(cacheKey);
  if (existing) return existing;

  const promise = (async (): Promise<string | null> => {
    try {
      const epUrl = `${KITSU_BASE_URL}/episodes?filter[mediaId]=${encodeURIComponent(
        kitsuAnimeId
      )}&filter[mediaType]=Anime&filter[number]=${epNum}`;
      const epRes = await fetch(epUrl, {
        signal,
        headers: { Accept: 'application/vnd.api+json, application/json' },
      });
      if (!epRes.ok) {
        return null;
      }
      const epJson = (await epRes.json()) as { data?: KitsuEpisodeRecord[] };
      const thumbUrl = extractKitsuThumbUrl(epJson.data?.[0]);

      episodeThumbMemoryCache.set(cacheKey, thumbUrl);
      writeJsonCacheEntries(THUMB_STORAGE_KEY, { [cacheKey]: thumbUrl });
      if (thumbUrl) {
        void preloadAniListImage(thumbUrl);
      }
      return thumbUrl;
    } catch {
      return null;
    } finally {
      episodeThumbInFlight.delete(cacheKey);
    }
  })();

  episodeThumbInFlight.set(cacheKey, promise);
  return promise;
}

/**
 * Exact helper matching getThumbnail(animeName, episodeNumber) using Kitsu API (no API key).
 */
export async function getThumbnail(
  animeName: string,
  episodeNumber: number,
  altTitle?: string,
  signal?: AbortSignal
): Promise<string | null> {
  const animeId = await searchKitsuAnimeId(animeName, altTitle, signal);
  if (!animeId || signal?.aborted) return null;
  return getKitsuEpisodeThumbnailById(animeId, episodeNumber, signal);
}

/**
 * Batch-load Kitsu episode thumbnails for an episode list using paginated `/anime/{id}/episodes`
 * requests (20 episodes per request) with single-episode fallback, caching everything.
 */
export async function loadKitsuThumbnailsForEpisodes(
  animeName: string,
  episodes: { id: string; number: number }[],
  altTitle?: string,
  signal?: AbortSignal,
  onResolve?: (episodeId: string, thumbUrl: string | null) => void
): Promise<Record<string, string | null>> {
  const result: Record<string, string | null> = {};
  if (episodes.length === 0 || !animeName.trim()) return result;

  const animeId = await searchKitsuAnimeId(animeName, altTitle, signal);
  if (!animeId || signal?.aborted) {
    return result;
  }

  const stored = readJsonCache<string | null>(THUMB_STORAGE_KEY);
  const missing: { id: string; number: number }[] = [];

  for (const ep of episodes.slice(0, 48)) {
    const cacheKey = `${animeId}-ep-${ep.number}`;
    if (episodeThumbMemoryCache.has(cacheKey)) {
      const val = episodeThumbMemoryCache.get(cacheKey) ?? null;
      result[ep.id] = val;
      onResolve?.(ep.id, val);
    } else if (Object.prototype.hasOwnProperty.call(stored, cacheKey)) {
      const val = stored[cacheKey] ?? null;
      episodeThumbMemoryCache.set(cacheKey, val);
      result[ep.id] = val;
      onResolve?.(ep.id, val);
    } else {
      missing.push(ep);
    }
  }

  if (missing.length === 0 || signal?.aborted) {
    return result;
  }

  // Group missing episodes into 20-item pages for efficient Kitsu fetching
  const pageOffsets = Array.from(
    new Set(missing.map((ep) => Math.max(0, Math.floor((ep.number - 1) / 20) * 20)))
  );

  const newlyStored: Record<string, string | null> = {};
  let pageCursor = 0;

  const fetchPageWorker = async () => {
    while (pageCursor < pageOffsets.length && !signal?.aborted) {
      const offset = pageOffsets[pageCursor++];
      try {
        const res = await fetch(
          `${KITSU_BASE_URL}/anime/${encodeURIComponent(
            animeId
          )}/episodes?page[limit]=20&page[offset]=${offset}&sort=number`,
          {
            signal,
            headers: { Accept: 'application/vnd.api+json, application/json' },
          }
        );
        if (!res.ok) continue;
        const json = (await res.json()) as { data?: KitsuEpisodeRecord[] };
        const records = Array.isArray(json.data) ? json.data : [];

        for (const rec of records) {
          const epNum = rec.attributes?.number ?? rec.attributes?.relativeNumber;
          if (typeof epNum !== 'number' || epNum <= 0) continue;
          const thumbUrl = extractKitsuThumbUrl(rec);
          const cacheKey = `${animeId}-ep-${epNum}`;
          episodeThumbMemoryCache.set(cacheKey, thumbUrl);
          newlyStored[cacheKey] = thumbUrl;
          if (thumbUrl) {
            void preloadAniListImage(thumbUrl);
          }

          const matchedTargets = missing.filter((m) => m.number === epNum);
          for (const target of matchedTargets) {
            result[target.id] = thumbUrl;
            onResolve?.(target.id, thumbUrl);
          }
        }
      } catch {
        // Ignore single page errors and let per-episode fallback handle remaining
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(3, pageOffsets.length) }, () => fetchPageWorker())
  );

  if (Object.keys(newlyStored).length > 0) {
    writeJsonCacheEntries(THUMB_STORAGE_KEY, newlyStored);
  }

  // Fallback for any remaining episode whose numbering didn't align cleanly with offset
  const stillMissing = missing.filter((ep) => !(ep.id in result));
  if (stillMissing.length > 0 && !signal?.aborted) {
    let epCursor = 0;
    const epWorker = async () => {
      while (epCursor < stillMissing.length && !signal?.aborted) {
        const ep = stillMissing[epCursor++];
        if (!ep) break;
        const url = await getKitsuEpisodeThumbnailById(animeId, ep.number, signal);
        result[ep.id] = url;
        onResolve?.(ep.id, url);
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(4, stillMissing.length) }, () => epWorker())
    );
  }

  return result;
}

interface KitsuScheduleAnimeRecord {
  id: string;
  attributes?: {
    canonicalTitle?: string;
    titles?: Record<string, string | undefined>;
    synopsis?: string;
    startDate?: string | null;
    nextRelease?: string | null;
    episodeCount?: number | null;
    episodeLength?: number | null;
    averageRating?: string | null;
    userCount?: number | null;
    subtype?: string | null;
    posterImage?: {
      original?: string | null;
      large?: string | null;
      medium?: string | null;
      small?: string | null;
    } | null;
    coverImage?: {
      original?: string | null;
      large?: string | null;
      small?: string | null;
    } | null;
  };
  relationships?: {
    mappings?: {
      data?: Array<{ id: string; type: string }>;
    };
  };
}

interface KitsuMappingIncluded {
  id: string;
  type: string;
  attributes?: {
    externalSite?: string;
    externalId?: string;
  };
}

interface JikanScheduleItem {
  mal_id: number;
  title?: string;
  title_english?: string | null;
  synopsis?: string | null;
  episodes?: number | null;
  duration?: string | null;
  score?: number | null;
  members?: number | null;
  year?: number | null;
  aired?: { from?: string | null } | null;
  type?: string | null;
  genres?: Array<{ name?: string }>;
  images?: {
    jpg?: {
      large_image_url?: string | null;
      image_url?: string | null;
    };
  };
  broadcast?: {
    day?: string | null;
    time?: string | null;
    timezone?: string | null;
  } | null;
}

const JIKAN_WEEKDAY_OFFSET: Record<string, number> = {
  monday: 0,
  mondays: 0,
  tuesday: 1,
  tuesdays: 1,
  wednesday: 2,
  wednesdays: 2,
  thursday: 3,
  thursdays: 3,
  friday: 4,
  fridays: 4,
  saturday: 5,
  saturdays: 5,
  sunday: 6,
  sundays: 6,
};

function computeCurrentWeekJstTimestamp(
  weekdayName: string | null | undefined,
  hhmm: string | null | undefined
): number | null {
  const cleanDay = String(weekdayName || '')
    .trim()
    .toLowerCase();
  const mondayIdx = JIKAN_WEEKDAY_OFFSET[cleanDay];
  if (typeof mondayIdx !== 'number') return null;

  const { startSec } = getCurrentWeekWindow();
  const [hourStr, minStr] = String(hhmm || '23:00').split(':');
  const jstHour = Number.parseInt(hourStr || '23', 10);
  const jstMin = Number.parseInt(minStr || '0', 10);
  const safeHour = Number.isFinite(jstHour) ? Math.min(23, Math.max(0, jstHour)) : 23;
  const safeMin = Number.isFinite(jstMin) ? Math.min(59, Math.max(0, jstMin)) : 0;

  // Compute Monday date in local calendar, then construct exact JST (UTC+9) epoch
  const mondayLocal = new Date(startSec * 1000);
  const targetUtcMs =
    Date.UTC(
      mondayLocal.getFullYear(),
      mondayLocal.getMonth(),
      mondayLocal.getDate() + mondayIdx,
      safeHour - 9,
      safeMin,
      0
    );
  return Math.floor(targetUtcMs / 1000);
}

function buildScheduleEpisodes(
  id: string,
  count: number,
  poster: string,
  synopsis: string,
  durationMinutes = 24
) {
  const total = Math.max(1, Math.min(count, 240));
  return Array.from({ length: total }, (_, idx) => {
    const epNum = idx + 1;
    return {
      id: `${id}-s1-e${epNum}`,
      season: 1,
      number: epNum,
      title: `Episode ${epNum}`,
      durationMinutes,
      synopsis: synopsis || `Episode ${epNum}`,
      thumbnail: poster,
    };
  });
}

function normalizeScheduleKey(title?: string | null): string {
  return String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

type KitsuPageShape = {
  data?: KitsuScheduleAnimeRecord[];
  included?: KitsuMappingIncluded[];
};

function parseKitsuSchedulePages(
  pagePayloads: KitsuPageShape[],
  startSec: number,
  endSec: number
): WeeklyScheduleItem[] {
  const out: WeeklyScheduleItem[] = [];
  const seen = new Set<string>();

  for (const pageData of pagePayloads) {
    const records = Array.isArray(pageData.data) ? pageData.data : [];
    const includedMap = new Map<string, KitsuMappingIncluded>();
    for (const inc of Array.isArray(pageData.included) ? pageData.included : []) {
      includedMap.set(`${inc.type}:${inc.id}`, inc);
    }

    for (const rec of records) {
      const attrs = rec.attributes;
      if (!attrs) continue;
      const title =
        attrs.titles?.en ||
        attrs.titles?.en_us ||
        attrs.canonicalTitle ||
        attrs.titles?.en_jp ||
        '';
      if (!title || seen.has(rec.id)) continue;
      seen.add(rec.id);

      let anilistId: string | undefined;
      let malId: number | undefined;
      for (const ref of rec.relationships?.mappings?.data || []) {
        const mapped = includedMap.get(`${ref.type}:${ref.id}`);
        const site = mapped?.attributes?.externalSite;
        const extId = mapped?.attributes?.externalId;
        if (!site || !extId) continue;
        if (site === 'anilist/anime' && /^\d+$/.test(extId)) {
          anilistId = extId;
        } else if (site === 'myanimelist/anime' && /^\d+$/.test(extId)) {
          malId = Number(extId);
        }
      }

      let airingAtSec: number | null = null;
      if (attrs.nextRelease) {
        const parsedMs = Date.parse(attrs.nextRelease);
        if (Number.isFinite(parsedMs)) {
          let sec = Math.floor(parsedMs / 1000);
          while (sec > endSec) sec -= 7 * 86400;
          while (sec < startSec) sec += 7 * 86400;
          airingAtSec = sec;
        }
      } else if (attrs.startDate) {
        const startDate = new Date(`${attrs.startDate}T14:00:00Z`);
        if (!Number.isNaN(startDate.getTime())) {
          const targetDay = startDate.getDay();
          const mondayLocal = new Date(startSec * 1000);
          const mondayOffset = targetDay === 0 ? 6 : targetDay - 1;
          const projected = new Date(
            mondayLocal.getFullYear(),
            mondayLocal.getMonth(),
            mondayLocal.getDate() + mondayOffset,
            19,
            0,
            0
          );
          airingAtSec = Math.floor(projected.getTime() / 1000);
        }
      }

      if (!airingAtSec) continue;

      const weeksSinceStart = attrs.startDate
        ? Math.max(
            1,
            Math.floor((airingAtSec * 1000 - Date.parse(attrs.startDate)) / (7 * 86400 * 1000)) + 1
          )
        : 1;
      const cappedEp =
        attrs.episodeCount && attrs.episodeCount > 0
          ? Math.min(attrs.episodeCount, weeksSinceStart)
          : Math.min(1200, weeksSinceStart);

      const poster =
        attrs.posterImage?.large ||
        attrs.posterImage?.original ||
        attrs.posterImage?.medium ||
        attrs.posterImage?.small ||
        '';
      const backdrop =
        attrs.coverImage?.original || attrs.coverImage?.large || poster;
      const ratingNum = attrs.averageRating ? Number(attrs.averageRating) / 10 : 0;
      const ratingStr = Number.isFinite(ratingNum) && ratingNum > 0 ? ratingNum.toFixed(1) : 'N/A';
      const resolvedId = anilistId ? `anilist-${anilistId}` : `kitsu-${rec.id}`;
      const durationMin = attrs.episodeLength && attrs.episodeLength > 0 ? attrs.episodeLength : 24;
      const subtype = String(attrs.subtype || '').toUpperCase();
      if (subtype === 'MUSIC') continue;
      const category = subtype === 'MOVIE' ? ('Movie' as const) : ('Series' as const);
      const parsedYear = attrs.startDate ? Number.parseInt(attrs.startDate.slice(0, 4), 10) : 0;

      const media: MediaTitle = {
        id: resolvedId,
        ...(malId ? { malId } : {}),
        title,
        ...(attrs.canonicalTitle && attrs.canonicalTitle !== title
          ? { englishTitle: attrs.canonicalTitle }
          : {}),
        category,
        rating: ratingStr,
        year: Number.isFinite(parsedYear) && parsedYear > 1900 ? parsedYear : 0,
        seasonsCount: 1,
        episodesCount: category === 'Movie' ? 1 : Math.max(cappedEp, attrs.episodeCount || cappedEp),
        genres: ['Anime'],
        synopsis: attrs.synopsis || 'Currently airing seasonal anime tracked via Kitsu.',
        poster,
        backdrop,
        popularity: attrs.userCount || 0,
        section: 'trending',
        episodes: buildScheduleEpisodes(resolvedId, Math.max(1, cappedEp), poster, attrs.synopsis || '', durationMin),
        isLiveAniList: Boolean(anilistId),
      };

      out.push({
        scheduleId: Number(rec.id) || Math.abs(airingAtSec),
        episodeNumber: Math.max(1, cappedEp),
        airingAt: airingAtSec,
        media,
        isSyncedWatching: false,
      });
    }
  }

  return out;
}

function parseJikanScheduleRows(rows: JikanScheduleItem[]): WeeklyScheduleItem[] {
  const out: WeeklyScheduleItem[] = [];

  for (const item of rows) {
    if (!item?.mal_id) continue;
    const typeUpper = String(item.type || '').toUpperCase();
    if (typeUpper === 'MUSIC' || typeUpper === 'PV' || typeUpper === 'CM') continue;

    const airingAtSec = computeCurrentWeekJstTimestamp(
      item.broadcast?.day,
      item.broadcast?.time
    );
    if (!airingAtSec) continue;

    const title = String(item.title_english || item.title || '').trim();
    if (!title) continue;

    const poster =
      item.images?.jpg?.large_image_url || item.images?.jpg?.image_url || '';
    const resolvedId = `mal-${item.mal_id}`;
    const totalEps = item.episodes && item.episodes > 0 ? item.episodes : 0;
    const airedFromMs = item.aired?.from ? Date.parse(item.aired.from) : NaN;
    const weeksSinceStart = Number.isFinite(airedFromMs)
      ? Math.max(1, Math.floor((airingAtSec * 1000 - airedFromMs) / (7 * 86400 * 1000)) + 1)
      : 1;
    const nextEp =
      totalEps > 0 ? Math.min(totalEps, weeksSinceStart) : Math.min(1200, weeksSinceStart);
    const epCount = totalEps > 0 ? totalEps : nextEp;
    const rating =
      typeof item.score === 'number' && item.score > 0 ? item.score.toFixed(1) : 'N/A';
    const genres = Array.isArray(item.genres)
      ? item.genres.map((g) => g.name).filter((n): n is string => Boolean(n))
      : [];
    const category = typeUpper === 'MOVIE' ? ('Movie' as const) : ('Series' as const);
    const parsedYear =
      Number(item.year) ||
      (Number.isFinite(airedFromMs) ? new Date(airedFromMs).getUTCFullYear() : 0);

    const media: MediaTitle = {
      id: resolvedId,
      malId: item.mal_id,
      title,
      ...(item.title && item.title !== title ? { englishTitle: item.title } : {}),
      category,
      rating,
      year: parsedYear > 1900 ? parsedYear : 0,
      seasonsCount: 1,
      episodesCount: category === 'Movie' ? 1 : epCount,
      genres: genres.length > 0 ? genres : ['Anime'],
      synopsis: item.synopsis || 'Weekly airing anime tracked via Jikan.',
      poster,
      backdrop: poster,
      popularity: item.members || 0,
      section: 'trending',
      episodes: buildScheduleEpisodes(resolvedId, Math.max(1, epCount), poster, item.synopsis || '', 24),
    };

    out.push({
      scheduleId: item.mal_id,
      episodeNumber: nextEp,
      airingAt: airingAtSec,
      media,
      isSyncedWatching: false,
    });
  }

  return out;
}

async function fetchKitsuCurrentAiringSchedule(
  signal?: AbortSignal
): Promise<WeeklyScheduleItem[]> {
  const { startSec, endSec } = getCurrentWeekWindow();
  let pagePayloads: KitsuPageShape[] = [];

  try {
    const syncRes = await fetch(resolveApiUrl('/api/sync/kitsu/schedule'), {
      signal,
      headers: { Accept: 'application/json' },
    });
    const contentType = (syncRes.headers.get('content-type') || '').toLowerCase();
    if (syncRes.ok && contentType.includes('json')) {
      const syncJson = (await syncRes.json()) as { pages?: KitsuPageShape[] };
      if (Array.isArray(syncJson.pages) && syncJson.pages.length > 0) {
        pagePayloads = syncJson.pages;
      }
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
  }

  if (pagePayloads.length === 0) {
    const offsets = [0, 20];
    const pages = await Promise.allSettled(
      offsets.map(async (offset) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const onAbort = () => controller.abort();
        signal?.addEventListener('abort', onAbort, { once: true });
        try {
          const res = await fetch(
            `${KITSU_BASE_URL}/anime?filter[status]=current&sort=-userCount&page[limit]=20&page[offset]=${offset}&include=mappings`,
            {
              signal: controller.signal,
              headers: { Accept: 'application/vnd.api+json, application/json' },
            }
          );
          if (!res.ok) return { data: [], included: [] };
          return (await res.json()) as KitsuPageShape;
        } finally {
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
        }
      })
    );
    for (const page of pages) {
      if (page.status === 'fulfilled') pagePayloads.push(page.value);
    }
  }

  return parseKitsuSchedulePages(pagePayloads, startSec, endSec);
}

async function fetchJikanWeeklySchedule(
  signal?: AbortSignal
): Promise<WeeklyScheduleItem[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    let rows: JikanScheduleItem[] = [];
    try {
      const syncRes = await fetch(resolveApiUrl('/api/sync/jikan/schedule'), {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      const contentType = (syncRes.headers.get('content-type') || '').toLowerCase();
      if (syncRes.ok && contentType.includes('json')) {
        const syncJson = (await syncRes.json()) as { data?: JikanScheduleItem[] };
        if (Array.isArray(syncJson.data) && syncJson.data.length > 0) {
          rows = syncJson.data;
        }
      }
    } catch {
      // Fall back to direct Jikan fetch below
    }

    if (rows.length === 0) {
      const res = await fetch(`${JIKAN_BASE_URL}/schedules?sfw=true&limit=25`, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return [];
      const json = (await res.json()) as { data?: JikanScheduleItem[] };
      rows = Array.isArray(json.data) ? json.data : [];
    }

    return parseJikanScheduleRows(rows);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export async function syncKitsuJikanWeeklySchedule(params: {
  aniListAccount?: AniListViewerAccount | null;
  malEntries?: MalSyncedEntry[];
  localWatchingTitleIds?: string[];
  localWatchingTitles?: string[];
  signal?: AbortSignal;
}): Promise<{
  items: WeeklyScheduleItem[];
  watchingMediaIds: number[];
  syncedAt: number;
  sources: string[];
}> {
  const { aniListAccount = null, malEntries = [], localWatchingTitleIds = [], localWatchingTitles = [], signal } = params;
  const { startSec, endSec } = getCurrentWeekWindow();

  let kitsuItems: WeeklyScheduleItem[] = [];
  let jikanItems: WeeklyScheduleItem[] = [];
  let anilistResult: {
    items: WeeklyScheduleItem[];
    watchingMediaIds: number[];
    syncedAt: number;
  } = { items: [], watchingMediaIds: [], syncedAt: Date.now() };

  // Fast single-round-trip unified server-cached schedule sync + optional user watching fetch
  let usedUnifiedSync = false;
  try {
    const unifiedPromise = (async () => {
      const c = new AbortController();
      const t = setTimeout(() => c.abort(), 5000);
      const onAbort = () => c.abort();
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        const res = await fetch(resolveApiUrl('/api/sync/schedule'), {
          headers: { Accept: 'application/json' },
          signal: c.signal,
        });
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (!res.ok || !ct.includes('json')) return null;
        return (await res.json()) as {
          anilistSchedules?: Parameters<typeof buildAniListWeeklyScheduleResult>[0];
          kitsuPages?: KitsuPageShape[];
          jikanRows?: JikanScheduleItem[];
        };
      } catch (err) {
        if (signal?.aborted) throw err;
        return null;
      } finally {
        clearTimeout(t);
        signal?.removeEventListener('abort', onAbort);
      }
    })();

    const [unifiedJson, watchingRaw] = await Promise.all([
      unifiedPromise,
      fetchAniListWatchingMediaIds(aniListAccount, signal),
    ]);

    if (unifiedJson) {
      const aniRaw = Array.isArray(unifiedJson.anilistSchedules) ? unifiedJson.anilistSchedules : [];
      const kitsuPagesRaw = Array.isArray(unifiedJson.kitsuPages) ? unifiedJson.kitsuPages : [];
      const jikanRowsRaw = Array.isArray(unifiedJson.jikanRows) ? unifiedJson.jikanRows : [];

      if (aniRaw.length > 0 || kitsuPagesRaw.length > 0 || jikanRowsRaw.length > 0) {
        usedUnifiedSync = true;
        anilistResult = buildAniListWeeklyScheduleResult(aniRaw, watchingRaw, startSec, endSec);
        kitsuItems = parseKitsuSchedulePages(kitsuPagesRaw, startSec, endSec);
        jikanItems = parseJikanScheduleRows(jikanRowsRaw);
      }
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
  }

  if (!usedUnifiedSync) {
    const [kitsuOutcome, jikanOutcome, anilistOutcome] = await Promise.allSettled([
      fetchKitsuCurrentAiringSchedule(signal),
      fetchJikanWeeklySchedule(signal),
      syncAniListWeeklySchedule(aniListAccount, signal),
    ]);

    kitsuItems = kitsuOutcome.status === 'fulfilled' ? kitsuOutcome.value : [];
    jikanItems = jikanOutcome.status === 'fulfilled' ? jikanOutcome.value : [];
    anilistResult =
      anilistOutcome.status === 'fulfilled'
        ? anilistOutcome.value
        : { items: [] as WeeklyScheduleItem[], watchingMediaIds: [] as number[], syncedAt: Date.now() };
  }

  const sources: string[] = [];
  if (kitsuItems.length > 0) sources.push('Kitsu');
  if (jikanItems.length > 0) sources.push('Jikan');
  if (anilistResult.items.length > 0) sources.push('AniList');

  if (kitsuItems.length === 0 && jikanItems.length === 0 && anilistResult.items.length === 0) {
    throw new Error('Unable to load airing schedule from Kitsu, Jikan, or AniList right now.');
  }

  // Local / MAL / AniList watching lookup sets
  const malWatchingIds = new Set<number>();
  const watchingTitleKeys = new Set<string>();

  for (const entry of malEntries) {
    if (entry.status === 'watching') {
      if (entry.malId) malWatchingIds.add(entry.malId);
      const nk = normalizeScheduleKey(entry.media?.title);
      if (nk) watchingTitleKeys.add(nk);
    }
  }
  const localIdSet = new Set(localWatchingTitleIds.map((id) => String(id).toLowerCase()));
  for (const t of localWatchingTitles) {
    const nk = normalizeScheduleKey(t);
    if (nk) watchingTitleKeys.add(nk);
  }

  const isMarkedWatching = (item: WeeklyScheduleItem): boolean => {
    if (item.isSyncedWatching) return true;
    const rawId = String(item.media.id || '').toLowerCase();
    if (localIdSet.has(rawId)) return true;
    if (item.media.malId && malWatchingIds.has(item.media.malId)) return true;
    const nk1 = normalizeScheduleKey(item.media.title);
    const nk2 = normalizeScheduleKey(item.media.englishTitle);
    return Boolean((nk1 && watchingTitleKeys.has(nk1)) || (nk2 && watchingTitleKeys.has(nk2)));
  };

  // Index AniList public weekly items first (they carry exact airingAt + exact episodeNumber + AniList ID)
  const mergedMap = new Map<string, WeeklyScheduleItem>();
  const titleToKey = new Map<string, string>();

  const registerItem = (item: WeeklyScheduleItem, preferReplace = false) => {
    const normTitle = normalizeScheduleKey(item.media.title);
    const normEng = normalizeScheduleKey(item.media.englishTitle);
    const existingKey =
      (mergedMap.has(String(item.media.id)) ? String(item.media.id) : null) ||
      (normTitle && titleToKey.get(normTitle)) ||
      (normEng && titleToKey.get(normEng)) ||
      String(item.media.id);

    const prev = mergedMap.get(existingKey);
    const enriched: WeeklyScheduleItem = {
      ...item,
      isSyncedWatching: isMarkedWatching(item) || Boolean(prev?.isSyncedWatching),
      media: {
        ...item.media,
        ...(prev?.media?.malId && !item.media.malId ? { malId: prev.media.malId } : {}),
        ...(prev?.media?.poster && !item.media.poster ? { poster: prev.media.poster } : {}),
      },
    };

    if (!prev || preferReplace) {
      mergedMap.set(existingKey, enriched);
    } else {
      mergedMap.set(existingKey, {
        ...prev,
        isSyncedWatching: prev.isSyncedWatching || enriched.isSyncedWatching,
        media: {
          ...prev.media,
          ...(enriched.media.malId && !prev.media.malId ? { malId: enriched.media.malId } : {}),
        },
      });
    }

    if (normTitle) titleToKey.set(normTitle, existingKey);
    if (normEng) titleToKey.set(normEng, existingKey);
  };

  // AniList public provides exact countdown/episode metadata when reachable
  for (const item of anilistResult.items) {
    registerItem(item, true);
  }
  // Merge Jikan broadcast entries (adds MAL IDs and any shows missing from AniList)
  for (const item of jikanItems) {
    registerItem(item, false);
  }
  // Merge Kitsu seasonal airing entries (adds Kitsu mappings & any shows missing from AniList/Jikan)
  for (const item of kitsuItems) {
    registerItem(item, false);
  }

  const finalItems = Array.from(mergedMap.values()).sort((a, b) => {
    if (a.isSyncedWatching !== b.isSyncedWatching) {
      return a.isSyncedWatching ? -1 : 1;
    }
    return a.airingAt - b.airingAt;
  });

  return {
    items: finalItems,
    watchingMediaIds: anilistResult.watchingMediaIds,
    syncedAt: Date.now(),
    sources,
  };
}

