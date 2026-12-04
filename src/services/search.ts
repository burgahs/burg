import {
  fetchAniListMediaByMalId,
  fetchAniListMediaByTitle,
  fetchAniListMediaDetails,
  searchAniList,
} from '@/src/services/anilist';
import type { MediaTitle } from '@/src/types';

export interface MultiApiSearchResponse {
  results: MediaTitle[];
  sourcesUsed: string[];
}

const clientMultiSearchCache = new Map<
  string,
  { expiresAt: number; data: MultiApiSearchResponse }
>();

let jikanDirectCooldownUntil = 0;

function normalizeTitleKey(raw?: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function matchesGenreWithAliases(genres: string[], requestedGenre: string): boolean {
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
  return genres.some((g) => {
    const lower = g.toLowerCase();
    return aliases.some((alias) => lower.includes(alias));
  });
}

function buildStubEpisodes(
  titleId: string,
  titleName: string,
  epCount: number,
  isMovie: boolean,
  durationMins: number,
  synopsis: string
) {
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
}

async function searchJikanDirect(
  query: string,
  externalSignal?: AbortSignal
): Promise<MediaTitle[]> {
  if (!query || Date.now() < jikanDirectCooldownUntil) return [];
  const timeoutController = new AbortController();
  const timer = window.setTimeout(() => timeoutController.abort(), 1400);
  const onExternalAbort = () => timeoutController.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const res = await fetch(
      `https://api.jikan.moe/v4/anime?q=${encodeURIComponent(query)}&limit=25`,
      {
        headers: { Accept: 'application/json' },
        signal: timeoutController.signal,
      }
    );
    if (!res.ok) {
      if (res.status >= 500 || res.status === 429) {
        jikanDirectCooldownUntil = Date.now() + 60_000;
      }
      return [];
    }
    const json = (await res.json()) as { data?: Array<Record<string, unknown>> };
    const rows = Array.isArray(json.data) ? json.data : [];
    return rows
      .filter((item) => {
        const malId = Number(item.mal_id);
        const ratingStr = String(item.rating || '');
        return malId > 0 && !ratingStr.startsWith('Rx');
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
        const category =
          rawType === 'movie'
            ? 'Movie'
            : rawType === 'ova' || rawType === 'ona' || rawType === 'special'
              ? 'Tv Show'
              : 'Series';
        const mainTitle = String(
          item.title_english || item.title || 'Untitled Anime'
        ).trim();
        const epNum = Number(item.episodes) || 0;
        const synopsis =
          String(item.synopsis || '')
            .replace(/<[^>]+>/g, '')
            .trim() || 'Discovered via MyAnimeList (Jikan).';
        const genresRaw = Array.isArray(item.genres)
          ? (item.genres as Array<{ name?: string }>)
              .map((g) => g.name)
              .filter((n): n is string => Boolean(n))
              .slice(0, 4)
          : [];
        const airedProp = (item.aired as { prop?: { from?: { year?: number } } } | undefined)
          ?.prop?.from?.year;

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
          year: Number(item.year) || Number(airedProp) || new Date().getFullYear(),
          seasonsCount: 1,
          episodesCount: category === 'Movie' ? 1 : epNum,
          hasUnknownEpisodeCount: category !== 'Movie' && epNum === 0,
          genres: genresRaw.length > 0 ? genresRaw : ['Anime'],
          synopsis,
          poster,
          coverExtraLarge: poster || undefined,
          backdrop: poster,
          popularity: Math.min(Number(item.members) || 1000, 900000),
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
  } catch (err) {
    if (externalSignal?.aborted) throw err;
    jikanDirectCooldownUntil = Date.now() + 180_000;
    return [];
  } finally {
    window.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

async function searchKitsuDirect(
  query: string,
  signal?: AbortSignal,
  genre = 'All'
): Promise<MediaTitle[]> {
  if (!query && (!genre || genre === 'All')) return [];
  try {
    const url = query
      ? `https://kitsu.io/api/edge/anime?filter[text]=${encodeURIComponent(query)}&page[limit]=20&include=categories`
      : `https://kitsu.io/api/edge/anime?filter[categories]=${encodeURIComponent(
          genre.toLowerCase()
        )}&sort=-userCount&page[limit]=20&include=categories`;
    const res = await fetch(url, {
      headers: { Accept: 'application/vnd.api+json' },
      signal,
    });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      data?: Array<{
        id: string;
        attributes?: {
          canonicalTitle?: string;
          titles?: { en?: string; en_jp?: string };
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
    return rows
      .filter((item) => {
        const attr = item?.attributes;
        if (!item?.id || !attr) return false;
        return !attr.nsfw && attr.ageRating !== 'R18';
      })
      .map((item) => {
        const attr = item.attributes!;
        const id = `kitsu-${item.id}`;
        const mainTitle =
          attr.titles?.en || attr.canonicalTitle || attr.titles?.en_jp || 'Untitled Anime';
        const subtype = String(attr.subtype || 'TV').toLowerCase();
        const category =
          subtype === 'movie'
            ? 'Movie'
            : subtype === 'ova' || subtype === 'ona' || subtype === 'special'
              ? 'Tv Show'
              : 'Series';
        const poster =
          attr.posterImage?.large ||
          attr.posterImage?.original ||
          attr.posterImage?.medium ||
          '';
        const backdrop = attr.coverImage?.large || attr.coverImage?.original || poster;
        const epNum = Number(attr.episodeCount) || 0;
        const durNum = Number(attr.episodeLength) || (category === 'Movie' ? 100 : 24);
        const synopsis = String(attr.synopsis || '').trim() || 'Discovered via Kitsu.';
        const yearMatch = String(attr.startDate || '').match(/^(\d{4})/);
        const scoreNum = Number(attr.averageRating);
        const relCats = item.relationships?.categories?.data || [];
        const resolvedGenres = relCats
          .map((c) => (c?.id ? categoryNameById.get(c.id) : undefined))
          .filter((g): g is string => Boolean(g))
          .slice(0, 6);

        return {
          id,
          title: mainTitle,
          englishTitle: attr.titles?.en_jp || attr.canonicalTitle,
          synonyms: Array.isArray(attr.abbreviatedTitles)
            ? attr.abbreviatedTitles
            : undefined,
          category,
          countryOfOrigin: 'JP',
          rating:
            Number.isFinite(scoreNum) && scoreNum > 0
              ? (scoreNum / 10).toFixed(1)
              : 'N/A',
          year: yearMatch ? Number(yearMatch[1]) : new Date().getFullYear(),
          seasonsCount: 1,
          episodesCount: category === 'Movie' ? 1 : epNum,
          hasUnknownEpisodeCount: category !== 'Movie' && epNum === 0,
          genres: resolvedGenres.length > 0 ? resolvedGenres : ['Anime'],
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
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    return [];
  }
}

function mergeMultiSourceResults(
  lists: MediaTitle[][],
  genre: string
): MediaTitle[] {
  const merged: MediaTitle[] = [];
  const seenById = new Map<string, MediaTitle>();
  const seenByMalId = new Map<number, MediaTitle>();
  const seenByTitleYear = new Map<string, MediaTitle>();

  for (const list of lists) {
    for (const rawItem of list) {
      const tKey = normalizeTitleKey(rawItem.title);
      const tYearKey = tKey ? `${tKey}::${rawItem.year || ''}` : '';
      const dup =
        seenById.get(rawItem.id) ||
        (rawItem.malId && rawItem.malId > 0 ? seenByMalId.get(rawItem.malId) : undefined) ||
        (tYearKey ? seenByTitleYear.get(tYearKey) : undefined);

      if (dup) {
        if (!dup.malId && rawItem.malId) dup.malId = rawItem.malId;
        if (!dup.englishTitle && rawItem.englishTitle) dup.englishTitle = rawItem.englishTitle;
        if ((!dup.rating || dup.rating === 'N/A') && rawItem.rating && rawItem.rating !== 'N/A') {
          dup.rating = rawItem.rating;
        }
        const combinedGenres = Array.from(
          new Set([...dup.genres, ...rawItem.genres].filter((g) => g && g !== 'Anime'))
        );
        if (combinedGenres.length > 0) {
          dup.genres = combinedGenres.slice(0, 6);
        }
        if (rawItem.synonyms?.length) {
          dup.synonyms = Array.from(new Set([...(dup.synonyms || []), ...rawItem.synonyms]));
        }
        continue;
      }

      const item = { ...rawItem };
      seenById.set(item.id, item);
      if (item.malId && item.malId > 0) seenByMalId.set(item.malId, item);
      if (tYearKey) seenByTitleYear.set(tYearKey, item);
      merged.push(item);
    }
  }

  if (genre && genre !== 'All') {
    return merged.filter((item) => matchesGenreWithAliases(item.genres, genre));
  }
  return merged;
}

/**
 * Queries AniList, MyAnimeList/Jikan, Kitsu, and AniPM via their dedicated `/api/search/*`
 * routes in parallel so the fastest source renders immediately without waiting on slower APIs,
 * streaming remaining sources via `onSupplement` cleanly.
 */
export async function searchAllAnimeApis(
  query: string,
  signal?: AbortSignal,
  genre = 'All',
  onSupplement?: (updated: MultiApiSearchResponse) => void
): Promise<MultiApiSearchResponse> {
  const trimmed = query.trim();
  const normalizedGenre = (genre || 'All').trim();
  if (!trimmed && normalizedGenre === 'All') {
    return { results: [], sourcesUsed: [] };
  }

  const cacheKey = `${trimmed.toLowerCase()}::${normalizedGenre.toLowerCase()}`;
  const cached = clientMultiSearchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const fetchDedicatedSource = async (
    endpoint: string,
    defaultSourceLabel: string
  ): Promise<{ ok: boolean; source: string; results: MediaTitle[] }> => {
    try {
      const res = await fetch(endpoint, {
        headers: { Accept: 'application/json' },
        signal,
      });
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok || !contentType.includes('json')) {
        return { ok: false, source: defaultSourceLabel, results: [] };
      }
      const json = (await res.json()) as {
        source?: string;
        results?: MediaTitle[];
      };
      return {
        ok: true,
        source: typeof json.source === 'string' && json.source ? json.source : defaultSourceLabel,
        results: Array.isArray(json.results) ? json.results : [],
      };
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      return { ok: false, source: defaultSourceLabel, results: [] };
    }
  };

  const baseParams = new URLSearchParams();
  if (trimmed) baseParams.set('q', trimmed);
  if (normalizedGenre && normalizedGenre !== 'All') baseParams.set('genre', normalizedGenre);

  const qOnlyParams = new URLSearchParams();
  if (trimmed) qOnlyParams.set('q', trimmed);

  const sourceBuckets: Array<{ ok: boolean; source: string; results: MediaTitle[] }> = [];
  let anyBackendJson = false;

  const sourceJobs: Array<Promise<{ ok: boolean; source: string; results: MediaTitle[] }>> = [
    fetchDedicatedSource(`/api/search/anilist?${baseParams.toString()}`, 'AniList'),
    fetchDedicatedSource(`/api/search/kitsu?${baseParams.toString()}`, 'Kitsu'),
  ];
  if (trimmed) {
    sourceJobs.push(
      fetchDedicatedSource(`/api/search/mal?${qOnlyParams.toString()}`, 'MyAnimeList'),
      fetchDedicatedSource(`/api/search/anipm?${qOnlyParams.toString()}`, 'AniPM')
    );
  }

  const buildSnapshot = (): MultiApiSearchResponse => {
    const merged = mergeMultiSourceResults(
      sourceBuckets.map((b) => b.results),
      normalizedGenre
    );
    const sourcesUsed = Array.from(
      new Set(sourceBuckets.filter((b) => b.results.length > 0).map((b) => b.source))
    );
    return { results: merged, sourcesUsed };
  };

  let allSettledResolve: (() => void) | null = null;
  let fastResolve: (() => void) | null = null;
  let initialReturned = false;
  let completedCount = 0;

  const trackJobs = sourceJobs.map((job) =>
    job
      .then((bucket) => {
        if (bucket.ok) anyBackendJson = true;
        if (bucket.results.length > 0) {
          sourceBuckets.push(bucket);
        }
        if (initialReturned && onSupplement && !signal?.aborted && bucket.results.length > 0) {
          const snapshot = buildSnapshot();
          if (snapshot.results.length > 0) {
            if (clientMultiSearchCache.size > 120) clientMultiSearchCache.clear();
            clientMultiSearchCache.set(cacheKey, {
              expiresAt: Date.now() + 3 * 60_000,
              data: snapshot,
            });
            onSupplement(snapshot);
          }
        }
        if (!initialReturned && onSupplement && bucket.results.length >= 4 && fastResolve) {
          fastResolve();
        }
      })
      .catch(() => {})
      .finally(() => {
        completedCount += 1;
        if (completedCount >= sourceJobs.length && allSettledResolve) {
          allSettledResolve();
        }
      })
  );

  if (onSupplement) {
    await new Promise<void>((resolve) => {
      let graceTimer: ReturnType<typeof setTimeout> | null = null;
      const finish = () => {
        if (graceTimer) clearTimeout(graceTimer);
        signal?.removeEventListener('abort', finish);
        resolve();
      };
      allSettledResolve = finish;
      fastResolve = () => {
        if (!graceTimer) {
          graceTimer = setTimeout(finish, 220);
        }
      };
      if (signal?.aborted) {
        finish();
        return;
      }
      signal?.addEventListener('abort', finish, { once: true });
      if (completedCount >= sourceJobs.length) {
        finish();
      }
    });
  } else {
    await Promise.allSettled(trackJobs);
  }

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  initialReturned = true;
  const currentSnapshot = buildSnapshot();

  if (anyBackendJson && currentSnapshot.results.length >= 4) {
    if (clientMultiSearchCache.size > 120) clientMultiSearchCache.clear();
    clientMultiSearchCache.set(cacheKey, {
      expiresAt: Date.now() + 3 * 60_000,
      data: currentSnapshot,
    });
    return currentSnapshot;
  }

  if (anyBackendJson && currentSnapshot.results.length > 0 && onSupplement) {
    // Wait for remaining dedicated routes to settle if fewer than 4 items landed so far
    await Promise.allSettled(trackJobs);
    const settledSnapshot = buildSnapshot();
    if (settledSnapshot.results.length > 0) {
      if (clientMultiSearchCache.size > 120) clientMultiSearchCache.clear();
      clientMultiSearchCache.set(cacheKey, {
        expiresAt: Date.now() + 3 * 60_000,
        data: settledSnapshot,
      });
      return settledSnapshot;
    }
  }

  // Wait for any pending backend jobs before falling back to direct browser APIs
  await Promise.allSettled(trackJobs);
  const preFallbackSnapshot = buildSnapshot();
  if (preFallbackSnapshot.results.length >= 4) {
    if (clientMultiSearchCache.size > 120) clientMultiSearchCache.clear();
    clientMultiSearchCache.set(cacheKey, {
      expiresAt: Date.now() + 3 * 60_000,
      data: preFallbackSnapshot,
    });
    return preFallbackSnapshot;
  }

  // Fallback / recovery directly from AniList + Jikan (MAL) + Kitsu in parallel
  const [aniRes, jikanRes, kitsuRes] = await Promise.allSettled([
    searchAniList(trimmed, signal, normalizedGenre),
    trimmed ? searchJikanDirect(trimmed, signal) : Promise.resolve([]),
    trimmed || normalizedGenre !== 'All'
      ? searchKitsuDirect(trimmed, signal, normalizedGenre)
      : Promise.resolve([]),
  ]);

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const aniItems = aniRes.status === 'fulfilled' ? aniRes.value : [];
  const jikanItems = jikanRes.status === 'fulfilled' ? jikanRes.value : [];
  const kitsuItems = kitsuRes.status === 'fulfilled' ? kitsuRes.value : [];

  const merged = mergeMultiSourceResults(
    [preFallbackSnapshot.results, aniItems, jikanItems, kitsuItems],
    normalizedGenre
  );

  const sourcesSet = new Set<string>(preFallbackSnapshot.sourcesUsed);
  if (aniItems.length > 0) sourcesSet.add('AniList');
  if (jikanItems.length > 0) sourcesSet.add('MyAnimeList · Jikan');
  if (kitsuItems.length > 0) sourcesSet.add('Kitsu');

  const finalData: MultiApiSearchResponse = {
    results: merged,
    sourcesUsed: Array.from(sourcesSet),
  };

  if (merged.length > 0) {
    if (clientMultiSearchCache.size > 120) clientMultiSearchCache.clear();
    clientMultiSearchCache.set(cacheKey, {
      expiresAt: Date.now() + 3 * 60_000,
      data: finalData,
    });
  }
  return finalData;
}

const resolvedDetailsMemoryCache = new Map<
  string,
  { expiresAt: number; title: MediaTitle }
>();

/**
 * Resolves full multi-source verified details (canonical title, high-res poster,
 * synopsis, exact aired episode count & episode titles) across AniList + MAL/Jikan + Kitsu.
 */
export async function resolveAnimeDetailsAnySource(
  title: MediaTitle,
  signal?: AbortSignal
): Promise<MediaTitle | null> {
  const cacheKey = `${title.id}::${title.malId || 0}::${title.title.toLowerCase()}`;
  const cached = resolvedDetailsMemoryCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.title;
  }

  try {
    const params = new URLSearchParams();
    if (title.id) params.set('id', title.id);
    if (title.malId && title.malId > 0) params.set('malId', String(title.malId));
    const preferredLookupTitle = title.englishTitle || title.title;
    if (preferredLookupTitle) params.set('title', preferredLookupTitle);

    const res = await fetch(`/api/anime/details?${params.toString()}`, {
      headers: { Accept: 'application/json' },
      signal,
    });
    if (res.ok) {
      const serverTitle = (await res.json()) as MediaTitle;
      if (serverTitle && serverTitle.title && Array.isArray(serverTitle.episodes)) {
        resolvedDetailsMemoryCache.set(cacheKey, {
          expiresAt: Date.now() + 10 * 60_000,
          title: serverTitle,
        });
        return serverTitle;
      }
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
  }

  if (title.id.startsWith('anilist-') || /^\d+$/.test(title.id)) {
    return fetchAniListMediaDetails(title.id, signal);
  }

  const malMatch = title.id.match(/^mal-(\d+)$/i);
  const malId = title.malId || (malMatch ? Number(malMatch[1]) : 0);
  if (malId > 0) {
    const byMal = await fetchAniListMediaByMalId(malId, signal).catch(() => null);
    if (byMal) return byMal;
  }

  const lookupTitle = title.englishTitle || title.title;
  if (lookupTitle) {
    return fetchAniListMediaByTitle(lookupTitle, signal).catch(() => null);
  }

  return null;
}
