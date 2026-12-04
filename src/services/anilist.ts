import { preloadAniListImages } from '@/src/components/MediaImage';
import { isTvOrLowSpecDevice } from '@/src/utils/tvNavigation';
import type {
  AniListEntryStatus,
  AniListSyncedEntry,
  AniListViewerAccount,
  ContentCategory,
  ContinueWatchingItem,
  Episode,
  LiveAiringEpisode,
  MediaTitle,
  WeeklyScheduleItem,
} from '@/src/types';

const ANILIST_ENDPOINT = 'https://graphql.anilist.co';
export const ANILIST_TOKEN_STORAGE_KEY = 'anilist_token';

export interface AniListMediaRaw {
  id: number;
  idMal?: number | null;
  title: {
    romaji?: string | null;
    english?: string | null;
  };
  coverImage?: {
    extraLarge?: string | null;
    large?: string | null;
  } | null;
  bannerImage?: string | null;
  averageScore?: number | null;
  popularity?: number | null;
  genres?: string[] | null;
  startDate?: {
    year?: number | null;
  } | null;
  description?: string | null;
  episodes?: number | null;
  status?: string | null;
  nextAiringEpisode?: {
    episode?: number | null;
  } | null;
  duration?: number | null;
  format?: string | null;
  countryOfOrigin?: string | null;
  synonyms?: string[] | null;
  tags?: { name: string; rank?: number | null }[] | null;
  streamingEpisodes?:
    | {
        title?: string | null;
        thumbnail?: string | null;
      }[]
    | null;
}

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

const REVERSE_TAG_ALIAS: Record<string, string> = {
  'Time Manipulation': 'Time Travel',
  'Video Games': 'Game',
  'Virtual World': 'Game',
};

const RELEVANT_SUBGENRE_TAGS = new Set(
  Object.values(ANILIST_TAG_MAP).flat()
);

export function resolveAniListGenreOrTag(genre?: string): {
  genreIn?: string[];
  tagIn?: string[];
} {
  const clean = (genre || '').trim();
  if (!clean || clean === 'All') return {};
  if (ANILIST_OFFICIAL_GENRES.has(clean)) {
    return { genreIn: [clean] };
  }
  if (clean === 'Suspense') {
    return { genreIn: ['Thriller', 'Mystery'] };
  }
  const mappedTags = ANILIST_TAG_MAP[clean];
  if (mappedTags && mappedTags.length > 0) {
    return { tagIn: mappedTags };
  }
  return { tagIn: [clean] };
}

const MEDIA_FIELDS = `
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
  popularity
  genres
  tags {
    name
    rank
  }
  countryOfOrigin
  synonyms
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
  streamingEpisodes {
    title
  }
`;

function cleanDescription(raw?: string | null): string {
  if (!raw) return 'No synopsis available for this title.';
  return raw
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function mapFormatToCategory(format?: string | null): ContentCategory {
  if (format === 'MOVIE') return 'Movie';
  if (format === 'TV_SHORT' || format === 'SPECIAL' || format === 'OVA') {
    return 'Tv Show';
  }
  return 'Series';
}

function resolveEpisodeCount(raw: AniListMediaRaw, category: ContentCategory): number {
  if (category === 'Movie') return 1;
  if (raw.status === 'NOT_YET_RELEASED') return 0;
  if (raw.status === 'RELEASING' && raw.nextAiringEpisode?.episode && raw.nextAiringEpisode.episode > 1) {
    const aired = raw.nextAiringEpisode.episode - 1;
    return raw.episodes && raw.episodes > 0 ? Math.min(raw.episodes, aired) : aired;
  }
  if (raw.episodes && raw.episodes > 0) return raw.episodes;
  if (raw.streamingEpisodes && raw.streamingEpisodes.length > 0) {
    return raw.streamingEpisodes.length;
  }
  return 0;
}

function buildEpisodes(raw: AniListMediaRaw, category: ContentCategory): Episode[] {
  const duration = raw.duration && raw.duration > 0 ? raw.duration : category === 'Movie' ? 110 : 24;
  const titleId = `anilist-${raw.id}`;

  if (category === 'Movie') {
    return [
      {
        id: `${titleId}-s1-e1`,
        season: 1,
        number: 1,
        title: raw.title.romaji || raw.title.english || 'Full Feature Presentation',
        durationMinutes: duration,
        synopsis: cleanDescription(raw.description),
        thumbnail: '',
        fileSizeMb: duration * 14,
      },
    ];
  }

  if (raw.status === 'NOT_YET_RELEASED') {
    return [];
  }

  const realTotal = resolveEpisodeCount(raw, category);
  const episodeListCount = realTotal > 0 ? realTotal : 1;

  const streamByEp = new Map<number, { title?: string | null; thumbnail?: string | null }>();
  (raw.streamingEpisodes ?? []).forEach((ep, idx) => {
    if (!ep) return;
    const match = String(ep.title || '').match(/^Episode\s+(\d+)/i);
    const num = match ? parseInt(match[1], 10) : idx + 1;
    if (num > 0 && !streamByEp.has(num)) {
      streamByEp.set(num, ep);
    }
  });

  return Array.from({ length: episodeListCount }, (_, idx) => {
    const epNum = idx + 1;
    const streamed = streamByEp.get(epNum);
    return {
      id: `${titleId}-s1-e${epNum}`,
      season: 1,
      number: epNum,
      title:
        streamed?.title?.replace(/^Episode\s+\d+\s*[-:]\s*/i, '').trim() ||
        `Episode ${epNum}`,
      durationMinutes: duration,
      synopsis: cleanDescription(raw.description),
      thumbnail:
        streamed?.thumbnail && /^https?:\/\//i.test(streamed.thumbnail)
          ? streamed.thumbnail
          : '',
      fileSizeMb: duration * 14,
    };
  });
}

export function mapAniListMedia(
  raw: AniListMediaRaw,
  section: 'trending' | 'top-picks' | 'hero',
  overrideCategory?: ContentCategory
): MediaTitle {
  const category = overrideCategory ?? mapFormatToCategory(raw.format);
  const coverExtraLarge = raw.coverImage?.extraLarge || raw.coverImage?.large || '';
  const poster = coverExtraLarge;
  const backdrop = raw.bannerImage || coverExtraLarge;
  const rating = raw.averageScore ? (raw.averageScore / 10).toFixed(1) : 'N/A';
  const year = raw.startDate?.year || new Date().getFullYear();
  const episodes = buildEpisodes(raw, category);
  const realEpisodes = resolveEpisodeCount(raw, category);

  const baseGenres = raw.genres && raw.genres.length > 0 ? raw.genres : ['Anime'];
  const mergedGenres = [...baseGenres];
  if (Array.isArray(raw.tags)) {
    for (const t of raw.tags) {
      if (!t?.name) continue;
      if ((t.rank ?? 60) < 45) continue;
      if (RELEVANT_SUBGENRE_TAGS.has(t.name)) {
        const displayName = REVERSE_TAG_ALIAS[t.name] || t.name;
        if (!mergedGenres.includes(displayName)) {
          mergedGenres.push(displayName);
        }
      }
    }
  }

  return {
    id: `anilist-${raw.id}`,
    malId: typeof raw.idMal === 'number' && raw.idMal > 0 ? raw.idMal : undefined,
    title: raw.title.romaji || raw.title.english || 'Untitled Anime',
    englishTitle: raw.title.english && raw.title.english !== raw.title.romaji ? raw.title.english : undefined,
    category,
    rating,
    year,
    seasonsCount: 1,
    episodesCount: realEpisodes,
    hasUnknownEpisodeCount: category !== 'Movie' && realEpisodes === 0,
    genres: mergedGenres.slice(0, 8),
    synopsis: cleanDescription(raw.description),
    poster,
    coverExtraLarge: coverExtraLarge || undefined,
    backdrop,
    popularity: typeof raw.popularity === 'number' ? raw.popularity : undefined,
    section,
    episodes,
    countryOfOrigin: raw.countryOfOrigin || undefined,
    synonyms: Array.isArray(raw.synonyms) ? raw.synonyms.filter(Boolean) : undefined,
    isLiveAniList: true,
  };
}

export class AniListAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AniListAuthError';
  }
}

async function runAniListQuery<T>(
  query: string,
  variables: Record<string, unknown> = {},
  signal?: AbortSignal,
  accessToken?: string
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const response = await fetch(ANILIST_ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify({ query, variables }),
    signal,
  });

  if (!response.ok) {
    if (accessToken && (response.status === 400 || response.status === 401 || response.status === 403)) {
      throw new AniListAuthError(`AniList token rejected (${response.status})`);
    }
    throw new Error(`AniList request failed (${response.status})`);
  }

  const json = (await response.json()) as {
    data?: T;
    errors?: { message: string; status?: number }[];
  };

  if (json.errors?.length) {
    const first = json.errors[0];
    if (
      accessToken &&
      (first.status === 401 ||
        first.status === 403 ||
        /invalid token|unauthorized|unauthenticated/i.test(first.message))
    ) {
      throw new AniListAuthError(first.message);
    }
    throw new Error(first.message);
  }
  if (!json.data) {
    throw new Error('AniList returned empty data');
  }
  return json.data;
}

export interface AniListFeedResult {
  trending: MediaTitle[];
  topPicks: MediaTitle[];
}

const mediaDetailsCache = new Map<number, { data: MediaTitle; expiresAt: number }>();
const mediaDetailsInFlight = new Map<number, Promise<MediaTitle | null>>();
const searchResultCache = new Map<string, { data: MediaTitle[]; expiresAt: number }>();
const searchResultInFlight = new Map<string, Promise<MediaTitle[]>>();
const homeShelvesCache = new Map<string, { data: AniListHomeShelvesResult; expiresAt: number }>();
const homeShelvesInFlight = new Map<string, Promise<AniListHomeShelvesResult>>();
const liveAiringCache: { data: LiveAiringEpisode[] | null; expiresAt: number } = {
  data: null,
  expiresAt: 0,
};
let liveAiringInFlight: Promise<LiveAiringEpisode[]> | null = null;
let cataloguePromiseInFlight: Promise<MediaTitle[]> | null = null;
let cachedCatalogueMemory: MediaTitle[] | null = null;

function warmTitleImages(items: MediaTitle[], limit = 24): void {
  const effectiveLimit = isTvOrLowSpecDevice() ? Math.min(limit, 4) : limit;
  const urls: string[] = [];
  for (const item of items) {
    if (item.coverExtraLarge) urls.push(item.coverExtraLarge);
    if (item.poster && item.poster !== item.coverExtraLarge) urls.push(item.poster);
    if (item.backdrop && item.backdrop !== item.poster) urls.push(item.backdrop);
    if (urls.length >= effectiveLimit * 2) break;
  }
  preloadAniListImages(urls, effectiveLimit);
}

export function extractAniListNumericId(idOrPrefixed: number | string): number | null {
  if (typeof idOrPrefixed === 'number' && Number.isFinite(idOrPrefixed) && idOrPrefixed > 0) {
    return Math.floor(idOrPrefixed);
  }
  const match = String(idOrPrefixed || '').match(/^(?:anilist-)?(\d+)$/i);
  if (!match) return null;
  const num = parseInt(match[1], 10);
  return Number.isFinite(num) && num > 0 ? num : null;
}

export function mergeAniListDetails(base: MediaTitle, details: MediaTitle): MediaTitle {
  const targetCount =
    details.episodesCount > 0 ? details.episodesCount : base.episodesCount;

  let mergedEpisodes = details.episodes;
  if (targetCount > 0) {
    const baseByNumber = new Map(base.episodes.map((ep) => [ep.number, ep]));
    const detailByNumber = new Map(details.episodes.map((ep) => [ep.number, ep]));
    mergedEpisodes = Array.from({ length: targetCount }, (_, idx) => {
      const epNum = idx + 1;
      const existing = baseByNumber.get(epNum);
      const fromDetails = detailByNumber.get(epNum) ?? details.episodes[idx];
      const hasGenericExistingTitle =
        !existing?.title || /^Episode\s+\d+$/i.test(existing.title.trim());
      const resolvedThumb =
        (existing?.thumbnail &&
        (existing.thumbnail.includes('image.tmdb.org') ||
          existing.thumbnail.includes('media.kitsu.') ||
          existing.thumbnail.includes('kitsu.'))
          ? existing.thumbnail
          : '') ||
        fromDetails?.thumbnail ||
        '';
      return {
        id: existing?.id ?? fromDetails?.id ?? `${base.id}-s1-e${epNum}`,
        season: existing?.season ?? fromDetails?.season ?? 1,
        number: epNum,
        title:
          (!hasGenericExistingTitle ? existing?.title : undefined) ||
          fromDetails?.title ||
          `Episode ${epNum}`,
        durationMinutes:
          fromDetails?.durationMinutes ?? existing?.durationMinutes ?? 24,
        synopsis:
          details.synopsis && details.synopsis !== 'No synopsis available for this title.'
            ? details.synopsis
            : existing?.synopsis || base.synopsis,
        thumbnail: resolvedThumb,
        fileSizeMb: existing?.fileSizeMb ?? fromDetails?.fileSizeMb ?? 336,
      };
    });
  } else {
    mergedEpisodes = details.episodes.map((ep) => ({
      ...ep,
      synopsis: details.synopsis || ep.synopsis,
    }));
  }

  return {
    ...base,
    malId: details.malId ?? base.malId,
    title: details.title || base.title,
    englishTitle: details.englishTitle ?? base.englishTitle,
    poster: details.poster || base.poster,
    coverExtraLarge: details.coverExtraLarge || base.coverExtraLarge,
    backdrop: details.backdrop || base.backdrop,
    rating: details.rating !== 'N/A' ? details.rating : base.rating,
    popularity: details.popularity ?? base.popularity,
    episodesCount: targetCount,
    hasUnknownEpisodeCount: base.category !== 'Movie' && targetCount === 0,
    synopsis:
      details.synopsis && details.synopsis !== 'No synopsis available for this title.'
        ? details.synopsis
        : base.synopsis,
    episodes: mergedEpisodes,
    countryOfOrigin: details.countryOfOrigin ?? base.countryOfOrigin,
    synonyms: details.synonyms ?? base.synonyms,
    isLiveAniList: true,
  };
}

const DETAIL_MEDIA_FIELDS = `
  id
  idMal
  title {
    romaji
    english
  }
  coverImage {
    large
    extraLarge
  }
  bannerImage
  averageScore
  popularity
  episodes
  status
  nextAiringEpisode {
    episode
  }
  duration
  countryOfOrigin
  synonyms
  format
  genres
  description(asHtml: false)
  streamingEpisodes {
    title
    thumbnail
  }
`;

export async function fetchAniListMediaDetails(
  idOrPrefixed: number | string,
  signal?: AbortSignal
): Promise<MediaTitle | null> {
  const numericId = extractAniListNumericId(idOrPrefixed);
  if (!numericId) return null;

  const cached = mediaDetailsCache.get(numericId);
  if (cached && cached.expiresAt > Date.now()) {
    warmTitleImages([cached.data], 4);
    return cached.data;
  }

  const inFlight = mediaDetailsInFlight.get(numericId);
  if (inFlight) return inFlight;

  const query = `
    query ($id: Int) {
      Media(id: $id, type: ANIME) {
        ${DETAIL_MEDIA_FIELDS}
      }
    }
  `;

  const requestPromise = (async () => {
    try {
      const data = await runAniListQuery<{ Media?: AniListMediaRaw | null }>(
        query,
        { id: numericId },
        signal
      );
      if (!data.Media) return null;

      const normalized: AniListMediaRaw = {
        ...data.Media,
        title: {
          romaji: data.Media.title.english || data.Media.title.romaji,
          english:
            data.Media.title.romaji && data.Media.title.romaji !== data.Media.title.english
              ? data.Media.title.romaji
              : undefined,
        },
      };
      const mapped = mapAniListMedia(normalized, 'trending');
      mediaDetailsCache.set(numericId, {
        data: mapped,
        expiresAt: Date.now() + 15 * 60 * 1000,
      });
      warmTitleImages([mapped], 4);
      return mapped;
    } finally {
      mediaDetailsInFlight.delete(numericId);
    }
  })();

  mediaDetailsInFlight.set(numericId, requestPromise);
  return requestPromise;
}

export async function fetchAniListMediaByMalId(
  malId: number,
  signal?: AbortSignal
): Promise<MediaTitle | null> {
  if (!Number.isFinite(malId) || malId < 1) return null;
  const query = `
    query ($idMal: Int) {
      Media(idMal: $idMal, type: ANIME) {
        ${DETAIL_MEDIA_FIELDS}
      }
    }
  `;
  const data = await runAniListQuery<{ Media?: AniListMediaRaw | null }>(
    query,
    { idMal: Math.floor(malId) },
    signal
  );
  if (!data.Media) return null;
  const normalized: AniListMediaRaw = {
    ...data.Media,
    title: {
      romaji: data.Media.title.english || data.Media.title.romaji,
      english:
        data.Media.title.romaji && data.Media.title.romaji !== data.Media.title.english
          ? data.Media.title.romaji
          : undefined,
    },
  };
  const mapped = mapAniListMedia(normalized, 'trending');
  warmTitleImages([mapped], 4);
  return mapped;
}

export async function fetchAniListMediaByTitle(
  searchTitle: string,
  signal?: AbortSignal
): Promise<MediaTitle | null> {
  const clean = searchTitle.trim();
  if (!clean) return null;
  const query = `
    query ($search: String) {
      Media(search: $search, type: ANIME, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
        ${DETAIL_MEDIA_FIELDS}
      }
    }
  `;
  const data = await runAniListQuery<{ Media?: AniListMediaRaw | null }>(
    query,
    { search: clean },
    signal
  );
  if (!data.Media) return null;
  const normalized: AniListMediaRaw = {
    ...data.Media,
    title: {
      romaji: data.Media.title.english || data.Media.title.romaji,
      english:
        data.Media.title.romaji && data.Media.title.romaji !== data.Media.title.english
          ? data.Media.title.romaji
          : undefined,
    },
  };
  const mapped = mapAniListMedia(normalized, 'trending');
  warmTitleImages([mapped], 4);
  return mapped;
}

function deduplicateTitles(items: MediaTitle[]): MediaTitle[] {
  const map = new Map<string, MediaTitle>();
  for (const item of items) {
    if (!map.has(item.id)) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}

export async function fetchAniListByCategory(
  category: ContentCategory,
  signal?: AbortSignal
): Promise<AniListFeedResult> {
  const formats =
    category === 'Movie'
      ? ['MOVIE']
      : category === 'Tv Show'
        ? ['TV_SHORT', 'SPECIAL', 'OVA']
        : ['TV', 'ONA'];

  const query = `
    query ($formats: [MediaFormat]) {
      trending: Page(page: 1, perPage: 20) {
        media(sort: TRENDING_DESC, type: ANIME, format_in: $formats, isAdult: false) {
          ${MEDIA_FIELDS}
        }
      }
      topPicks: Page(page: 1, perPage: 10) {
        media(sort: SCORE_DESC, type: ANIME, format_in: $formats, isAdult: false) {
          ${MEDIA_FIELDS}
        }
      }
    }
  `;

  const data = await runAniListQuery<{
    trending: { media: AniListMediaRaw[] };
    topPicks: { media: AniListMediaRaw[] };
  }>(query, { formats }, signal);

  const trendingList = deduplicateTitles(
    data.trending.media.map((m, index) =>
      mapAniListMedia(m, index === 0 ? 'hero' : 'trending', category)
    )
  );

  const seenIds = new Set(trendingList.map((t) => t.id));
  const topPicksList = deduplicateTitles(
    data.topPicks.media
      .map((m) => mapAniListMedia(m, 'top-picks', category))
      .filter((item) => !seenIds.has(item.id))
  );

  return {
    trending: trendingList,
    topPicks: topPicksList,
  };
}

const CATALOGUE_FIELDS = `
  id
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

function deduplicateByIdAndTitle(items: MediaTitle[]): MediaTitle[] {
  const seenIds = new Set<string>();
  const seenTitles = new Set<string>();
  const result: MediaTitle[] = [];
  for (const item of items) {
    const key = item.title.toLowerCase().trim();
    if (seenIds.has(item.id) || seenTitles.has(key)) continue;
    seenIds.add(item.id);
    seenTitles.add(key);
    result.push(item);
  }
  return result;
}

export async function searchAniList(
  searchTerm: string,
  signal?: AbortSignal,
  genre?: string
): Promise<MediaTitle[]> {
  const hasSearch = searchTerm.trim().length > 0;
  const hasGenre = Boolean(genre && genre !== 'All');
  const cacheKey = `${searchTerm.trim().toLowerCase()}::${hasGenre ? genre : 'All'}`;
  const cached = searchResultCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    warmTitleImages(cached.data, 20);
    return cached.data;
  }

  const existingInFlight = searchResultInFlight.get(cacheKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const { genreIn, tagIn } = resolveAniListGenreOrTag(genre);

  const query = `
    query ($search: String, $genres: [String], $tags: [String], $sort: [MediaSort]) {
      Page(page: 1, perPage: 50) {
        media(search: $search, genre_in: $genres, tag_in: $tags, sort: $sort, type: ANIME, isAdult: false) {
          ${CATALOGUE_FIELDS}
        }
      }
    }
  `;

  const variables: Record<string, unknown> = {
    sort: hasSearch ? ['POPULARITY_DESC'] : ['TRENDING_DESC'],
  };
  if (hasSearch) variables.search = searchTerm.trim();
  if (genreIn && genreIn.length > 0) variables.genres = genreIn;
  if (tagIn && tagIn.length > 0) variables.tags = tagIn;

  const reqPromise = (async () => {
    const data = await runAniListQuery<{
      Page: { media: (AniListMediaRaw & { seasonYear?: number | null })[] };
    }>(query, variables, signal);

    const mapped = deduplicateByIdAndTitle(
      data.Page.media.map((m) => {
        const normalizedRaw: AniListMediaRaw = {
          ...m,
          startDate: { year: m.startDate?.year ?? m.seasonYear ?? 2024 },
          title: {
            romaji: m.title.english || m.title.romaji,
            english: m.title.romaji && m.title.romaji !== m.title.english ? m.title.romaji : undefined,
          },
        };
        const titleItem = mapAniListMedia(normalizedRaw, 'trending');
        if (hasGenre && genre && !titleItem.genres.some((g) => g.toLowerCase() === genre.toLowerCase())) {
          titleItem.genres = [genre, ...titleItem.genres].slice(0, 8);
        }
        return titleItem;
      })
    );

    searchResultCache.set(cacheKey, {
      data: mapped,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });
    warmTitleImages(mapped, 20);
    return mapped;
  })().finally(() => {
    searchResultInFlight.delete(cacheKey);
  });

  searchResultInFlight.set(cacheKey, reqPromise);
  return reqPromise;
}

export async function fetchAniListCatalogue(
  onProgress: (items: MediaTitle[], loadedPages: number, totalPages: number) => void,
  signal?: AbortSignal
): Promise<MediaTitle[]> {
  if (cachedCatalogueMemory && cachedCatalogueMemory.length > 0) {
    onProgress(cachedCatalogueMemory, 10, 10);
    warmTitleImages(cachedCatalogueMemory, 30);
    return cachedCatalogueMemory;
  }

  if (cataloguePromiseInFlight) {
    return cataloguePromiseInFlight;
  }

  const query = `
    query ($page: Int, $perPage: Int) {
      Page(page: $page, perPage: $perPage) {
        pageInfo {
          hasNextPage
        }
        media(type: ANIME, sort: POPULARITY_DESC, isAdult: false) {
          ${CATALOGUE_FIELDS}
        }
      }
    }
  `;

  const lowSpec = isTvOrLowSpecDevice();
  const totalPages = lowSpec ? 5 : 10;

  cataloguePromiseInFlight = (async () => {
    let accumulated: MediaTitle[] = [];
    const batchSize = lowSpec ? 1 : 2;
    try {
      for (let startPage = 1; startPage <= totalPages; startPage += batchSize) {
        if (signal?.aborted) break;
        const pageNumbers = Array.from(
          { length: Math.min(batchSize, totalPages - startPage + 1) },
          (_, idx) => startPage + idx
        );
        const batchResults = await Promise.all(
          pageNumbers.map(async (page) => {
            try {
              const data = await runAniListQuery<{
                Page: {
                  pageInfo: { hasNextPage: boolean };
                  media: (AniListMediaRaw & { seasonYear?: number | null })[];
                };
              }>(query, { page, perPage: 50 }, signal);
              return { page, data, error: null as Error | null };
            } catch (err) {
              return { page, data: null, error: err as Error };
            }
          })
        );

        let shouldStop = false;
        for (const res of batchResults) {
          if (res.error) {
            if (res.error.name === 'AbortError') {
              shouldStop = true;
              break;
            }
            if (res.page === 1 && accumulated.length === 0) {
              throw res.error;
            }
            continue;
          }
          if (!res.data) continue;
          const mapped = res.data.Page.media.map((m) => {
            const rawWithYear: AniListMediaRaw = {
              ...m,
              startDate: { year: m.startDate?.year ?? m.seasonYear ?? 2024 },
              title: {
                romaji: m.title.english || m.title.romaji,
                english: m.title.romaji && m.title.romaji !== m.title.english ? m.title.romaji : undefined,
              },
            };
            return mapAniListMedia(rawWithYear, 'top-picks');
          });
          accumulated = deduplicateByIdAndTitle([...accumulated, ...mapped]);
          if (res.page <= (lowSpec ? 1 : 2)) {
            warmTitleImages(mapped, lowSpec ? 6 : 25);
          }
          onProgress(accumulated, res.page, totalPages);
          if (!res.data.Page.pageInfo.hasNextPage) {
            shouldStop = true;
          }
        }

        if (shouldStop) break;
        if (lowSpec) {
          await new Promise((r) => window.setTimeout(r, 60));
        }
      }

      if (accumulated.length > 0) {
        cachedCatalogueMemory = accumulated;
      }
      return accumulated;
    } finally {
      cataloguePromiseInFlight = null;
    }
  })();

  return cataloguePromiseInFlight;
}

interface AiringScheduleRaw {
  id: number;
  airingAt: number;
  timeUntilAiring: number;
  episode: number;
  media?: (AniListMediaRaw & {
    isAdult?: boolean | null;
    seasonYear?: number | null;
  }) | null;
}

export async function fetchLiveAiringEpisodes(
  signal?: AbortSignal
): Promise<LiveAiringEpisode[]> {
  if (liveAiringCache.data && liveAiringCache.expiresAt > Date.now()) {
    warmTitleImages(liveAiringCache.data.map((e) => e.media), 15);
    return liveAiringCache.data;
  }

  if (liveAiringInFlight) {
    return liveAiringInFlight;
  }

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
            ${CATALOGUE_FIELDS}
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
            ${CATALOGUE_FIELDS}
          }
        }
      }
    }
  `;

  liveAiringInFlight = (async () => {
    const data = await runAniListQuery<{
      recentlyAired: { airingSchedules: AiringScheduleRaw[] };
      airingSoon: { airingSchedules: AiringScheduleRaw[] };
    }>(query, { now: nowSeconds }, signal);

    const merged = [
      ...(data.recentlyAired?.airingSchedules ?? []),
      ...(data.airingSoon?.airingSchedules ?? []),
    ];

    const seenMediaIds = new Set<number>();
    const results: LiveAiringEpisode[] = [];

    for (const sched of merged) {
      const m = sched.media;
      if (!m || m.isAdult) continue;
      if (seenMediaIds.has(m.id)) continue;
      seenMediaIds.add(m.id);

      const airedCount =
        m.episodes && m.episodes > 0
          ? m.episodes
          : sched.timeUntilAiring <= 0
            ? sched.episode
            : Math.max(1, sched.episode - 1);

      const normalizedRaw: AniListMediaRaw = {
        ...m,
        episodes: airedCount,
        startDate: { year: m.startDate?.year ?? m.seasonYear ?? new Date().getFullYear() },
        title: {
          romaji: m.title.english || m.title.romaji,
          english: m.title.romaji && m.title.romaji !== m.title.english ? m.title.romaji : undefined,
        },
      };

      results.push({
        scheduleId: sched.id,
        episodeNumber: sched.episode,
        airingAt: sched.airingAt,
        timeUntilAiring: sched.timeUntilAiring,
        media: mapAniListMedia(normalizedRaw, 'trending'),
      });
    }

    liveAiringCache.data = results;
    liveAiringCache.expiresAt = Date.now() + 3 * 60 * 1000;
    warmTitleImages(results.map((e) => e.media), 15);
    return results;
  })().finally(() => {
    liveAiringInFlight = null;
  });

  return liveAiringInFlight;
}

export interface AniListHomeShelvesResult {
  trending: MediaTitle[];
  recentlyAdded: MediaTitle[];
  popular: MediaTitle[];
  top: MediaTitle[];
  action: MediaTitle[];
  syncedAt: string;
}

function normalizeCatalogueMedia(
  m: AniListMediaRaw & { seasonYear?: number | null },
  section: 'trending' | 'top-picks' | 'hero',
  overrideCategory?: ContentCategory
): MediaTitle {
  const normalizedRaw: AniListMediaRaw = {
    ...m,
    startDate: { year: m.startDate?.year ?? m.seasonYear ?? new Date().getFullYear() },
    title: {
      romaji: m.title.english || m.title.romaji,
      english:
        m.title.romaji && m.title.romaji !== m.title.english ? m.title.romaji : undefined,
    },
  };
  return mapAniListMedia(normalizedRaw, section, overrideCategory);
}

export async function fetchAniListHomeShelves(
  category: ContentCategory = 'Series',
  signal?: AbortSignal
): Promise<AniListHomeShelvesResult> {
  const cachedShelf = homeShelvesCache.get(category);
  if (cachedShelf && cachedShelf.expiresAt > Date.now()) {
    warmTitleImages(
      [...cachedShelf.data.trending, ...cachedShelf.data.recentlyAdded, ...cachedShelf.data.popular],
      30
    );
    return cachedShelf.data;
  }

  const pendingShelf = homeShelvesInFlight.get(category);
  if (pendingShelf) {
    return pendingShelf;
  }

  const formats =
    category === 'Movie'
      ? ['MOVIE']
      : category === 'Tv Show'
        ? ['TV_SHORT', 'SPECIAL', 'OVA']
        : ['TV', 'ONA'];

  const query = `
    query ($formats: [MediaFormat]) {
      trending: Page(page: 1, perPage: 20) {
        media(sort: TRENDING_DESC, type: ANIME, format_in: $formats, isAdult: false) {
          ${MEDIA_FIELDS}
        }
      }
      recentlyAdded: Page(page: 1, perPage: 20) {
        media(sort: [START_DATE_DESC, ID_DESC], type: ANIME, format_in: $formats, status_in: [RELEASING, FINISHED], isAdult: false) {
          ${CATALOGUE_FIELDS}
        }
      }
      popular: Page(page: 1, perPage: 20) {
        media(sort: POPULARITY_DESC, type: ANIME, format_in: $formats, isAdult: false) {
          ${CATALOGUE_FIELDS}
        }
      }
      top: Page(page: 1, perPage: 20) {
        media(sort: SCORE_DESC, type: ANIME, format_in: $formats, isAdult: false) {
          ${CATALOGUE_FIELDS}
        }
      }
      action: Page(page: 1, perPage: 20) {
        media(sort: POPULARITY_DESC, type: ANIME, format_in: $formats, genre: "Action", isAdult: false) {
          ${CATALOGUE_FIELDS}
        }
      }
    }
  `;

  const reqPromise = (async () => {
    const data = await runAniListQuery<{
      trending: { media: AniListMediaRaw[] };
      recentlyAdded: { media: (AniListMediaRaw & { seasonYear?: number | null })[] };
      popular: { media: (AniListMediaRaw & { seasonYear?: number | null })[] };
      top: { media: (AniListMediaRaw & { seasonYear?: number | null })[] };
      action: { media: (AniListMediaRaw & { seasonYear?: number | null })[] };
    }>(query, { formats }, signal);

    const trending = deduplicateByIdAndTitle(
      data.trending.media.map((m, idx) =>
        normalizeCatalogueMedia(m, idx === 0 ? 'hero' : 'trending', category)
      )
    );
    const recentlyAdded = deduplicateByIdAndTitle(
      data.recentlyAdded.media.map((m) => normalizeCatalogueMedia(m, 'trending', category))
    );
    const popular = deduplicateByIdAndTitle(
      data.popular.media.map((m) => normalizeCatalogueMedia(m, 'trending', category))
    );
    const top = deduplicateByIdAndTitle(
      data.top.media.map((m) => normalizeCatalogueMedia(m, 'top-picks', category))
    );
    const action = deduplicateByIdAndTitle(
      data.action.media.map((m) => normalizeCatalogueMedia(m, 'trending', category))
    );

    const syncedAt = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });

    const result: AniListHomeShelvesResult = {
      trending,
      recentlyAdded,
      popular,
      top,
      action,
      syncedAt,
    };
    homeShelvesCache.set(category, {
      data: result,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });
    warmTitleImages([...trending, ...recentlyAdded, ...popular, ...top, ...action], 36);
    return result;
  })().finally(() => {
    homeShelvesInFlight.delete(category);
  });

  homeShelvesInFlight.set(category, reqPromise);
  return reqPromise;
}

interface WatchingMediaRaw extends AniListMediaRaw {
  isAdult?: boolean | null;
  seasonYear?: number | null;
  nextAiringEpisode?: {
    id?: number | null;
    episode?: number | null;
    airingAt?: number | null;
    timeUntilAiring?: number | null;
  } | null;
}

export async function lookupAniListUserByName(
  username: string,
  signal?: AbortSignal
): Promise<{ viewer: AniListViewerAccount; syncedIds: number[] }> {
  const cleanName = username.trim();
  const query = `
    query ($name: String) {
      User(name: $name) {
        id
        name
        avatar {
          large
          medium
        }
        statistics {
          anime {
            count
            episodesWatched
            meanScore
          }
        }
      }
      MediaListCollection(userName: $name, type: ANIME, status_in: [CURRENT, REPEATING]) {
        lists {
          entries {
            mediaId
          }
        }
      }
    }
  `;

  const data = await runAniListQuery<{
    User?: {
      id: number;
      name: string;
      avatar?: { large?: string | null; medium?: string | null } | null;
      statistics?: {
        anime?: {
          count?: number | null;
          episodesWatched?: number | null;
          meanScore?: number | null;
        } | null;
      } | null;
    } | null;
    MediaListCollection?: {
      lists?: { entries?: { mediaId: number }[] }[];
    } | null;
  }>(query, { name: cleanName }, signal);

  if (!data.User) {
    throw new Error(`No AniList user found matching "${cleanName}".`);
  }

  const ids = new Set<number>();
  for (const group of data.MediaListCollection?.lists ?? []) {
    for (const entry of group.entries ?? []) {
      if (entry.mediaId) ids.add(entry.mediaId);
    }
  }

  return {
    viewer: {
      id: data.User.id,
      name: data.User.name,
      avatar: data.User.avatar?.large || data.User.avatar?.medium || null,
      animeCount: data.User.statistics?.anime?.count ?? 0,
      episodesWatched: data.User.statistics?.anime?.episodesWatched ?? 0,
      meanScore: data.User.statistics?.anime?.meanScore ?? 0,
    },
    syncedIds: Array.from(ids),
  };
}

export async function fetchAniListUserCollection(
  accessToken: string | undefined,
  userId: number,
  signal?: AbortSignal
): Promise<AniListSyncedEntry[]> {
  const listQuery = `
    query ($userId: Int) {
      MediaListCollection(userId: $userId, type: ANIME, sort: UPDATED_TIME_DESC) {
        lists {
          entries {
            id
            mediaId
            status
            progress
            score(format: POINT_10)
            updatedAt
            media {
              isAdult
              ${CATALOGUE_FIELDS}
            }
          }
        }
      }
    }
  `;

  const listData = await runAniListQuery<{
    MediaListCollection?: {
      lists?: {
        entries?: {
          id?: number | null;
          mediaId?: number | null;
          status?: AniListEntryStatus | null;
          progress?: number | null;
          score?: number | null;
          updatedAt?: number | null;
          media?: (AniListMediaRaw & {
            isAdult?: boolean | null;
            seasonYear?: number | null;
          }) | null;
        }[];
      }[];
    } | null;
  }>(listQuery, { userId }, signal, accessToken);

  const byMediaId = new Map<number, AniListSyncedEntry>();
  for (const group of listData.MediaListCollection?.lists ?? []) {
    for (const entry of group.entries ?? []) {
      const m = entry.media;
      const mediaId = entry.mediaId ?? m?.id;
      if (!m || !mediaId || m.isAdult) continue;
      if (byMediaId.has(mediaId)) continue;
      const normalized = normalizeCatalogueMedia(m, 'trending');
      byMediaId.set(mediaId, {
        entryId: entry.id ?? mediaId,
        mediaId,
        status: entry.status ?? 'CURRENT',
        progress: entry.progress ?? 0,
        score: entry.score ?? 0,
        updatedAt: entry.updatedAt ?? 0,
        media: normalized,
      });
    }
  }

  const entries = Array.from(byMediaId.values());
  entries.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  warmTitleImages(
    entries.map((e) => e.media),
    24
  );
  return entries;
}

export async function fetchAniListViewerWithToken(
  accessToken: string,
  signal?: AbortSignal
): Promise<{
  viewer: AniListViewerAccount;
  syncedIds: number[];
  entries: AniListSyncedEntry[];
}> {
  const viewerQuery = `
    query {
      Viewer {
        id
        name
        avatar {
          large
          medium
        }
        statistics {
          anime {
            count
            episodesWatched
            meanScore
          }
        }
      }
    }
  `;

  const viewerData = await runAniListQuery<{
    Viewer?: {
      id: number;
      name: string;
      avatar?: { large?: string | null; medium?: string | null } | null;
      statistics?: {
        anime?: {
          count?: number | null;
          episodesWatched?: number | null;
          meanScore?: number | null;
        } | null;
      } | null;
    } | null;
  }>(viewerQuery, {}, signal, accessToken);

  const viewer = viewerData.Viewer;
  if (!viewer) {
    throw new AniListAuthError('Invalid or expired AniList access token.');
  }

  let entries: AniListSyncedEntry[] = [];
  let syncedIds: number[] = [];
  try {
    entries = await fetchAniListUserCollection(accessToken, viewer.id, signal);
    syncedIds = entries.map((e) => e.mediaId);
  } catch {
    // Non-fatal if list query fails
  }

  return {
    viewer: {
      id: viewer.id,
      name: viewer.name,
      avatar: viewer.avatar?.large || viewer.avatar?.medium || null,
      animeCount: viewer.statistics?.anime?.count ?? entries.length,
      episodesWatched: viewer.statistics?.anime?.episodesWatched ?? 0,
      meanScore: viewer.statistics?.anime?.meanScore ?? 0,
      accessToken,
    },
    syncedIds,
    entries,
  };
}

async function fetchWatchingListRaw(
  account: AniListViewerAccount,
  signal?: AbortSignal
): Promise<WatchingMediaRaw[]> {
  let token = account.accessToken;
  if (!token && typeof window !== 'undefined') {
    try {
      token = window.localStorage.getItem(ANILIST_TOKEN_STORAGE_KEY) || undefined;
    } catch {
      // Ignore storage access errors
    }
  }

  if (!token && account.sessionToken) {
    try {
      const res = await fetch('/api/sync/anilist/watching', {
        headers: {
          Authorization: `Bearer ${account.sessionToken}`,
        },
        signal,
      });
      if (res.ok) {
        const json = (await res.json()) as { media?: WatchingMediaRaw[] };
        if (Array.isArray(json.media)) {
          return json.media;
        }
      }
    } catch {
      // Fallback to GraphQL below
    }
  }

  const query = `
    query ($userId: Int) {
      MediaListCollection(userId: $userId, type: ANIME, status_in: [CURRENT, REPEATING]) {
        lists {
          entries {
            media {
              isAdult
              ${CATALOGUE_FIELDS}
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

  const data = await runAniListQuery<{
    MediaListCollection?: {
      lists?: { entries?: { media?: WatchingMediaRaw | null }[] }[];
    } | null;
  }>(query, { userId: account.id }, signal, token);

  const list: WatchingMediaRaw[] = [];
  for (const group of data.MediaListCollection?.lists ?? []) {
    for (const entry of group.entries ?? []) {
      if (entry.media && !entry.media.isAdult) {
        list.push(entry.media);
      }
    }
  }
  return list;
}

export function getCurrentWeekWindow(): { startSec: number; endSec: number } {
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
  const sundayEnd = new Date(
    monday.getFullYear(),
    monday.getMonth(),
    monday.getDate() + 6,
    23,
    59,
    59,
    999
  );
  return {
    startSec: Math.floor(monday.getTime() / 1000),
    endSec: Math.floor(sundayEnd.getTime() / 1000),
  };
}

export async function syncAniListWeeklySchedule(
  account: AniListViewerAccount | null,
  signal?: AbortSignal
): Promise<{
  items: WeeklyScheduleItem[];
  watchingMediaIds: number[];
  syncedAt: number;
}> {
  const { startSec, endSec } = getCurrentWeekWindow();

  const scheduleQuery = `
    query ($page: Int, $start: Int, $end: Int) {
      Page(page: $page, perPage: 50) {
        pageInfo {
          hasNextPage
        }
        airingSchedules(airingAt_greater: $start, airingAt_lesser: $end, sort: TIME) {
          id
          airingAt
          timeUntilAiring
          episode
          media {
            isAdult
            ${CATALOGUE_FIELDS}
          }
        }
      }
    }
  `;

  const [watchingRaw, schedulePages] = await Promise.all([
    account
      ? fetchWatchingListRaw(account, signal).catch(() => [] as WatchingMediaRaw[])
      : Promise.resolve([] as WatchingMediaRaw[]),
    (async () => {
      const collected: AiringScheduleRaw[] = [];
      for (let page = 1; page <= 4; page++) {
        if (signal?.aborted) break;
        const pageData = await runAniListQuery<{
          Page: {
            pageInfo: { hasNextPage: boolean };
            airingSchedules: AiringScheduleRaw[];
          };
        }>(scheduleQuery, { page, start: startSec, end: endSec }, signal);
        collected.push(...(pageData.Page.airingSchedules ?? []));
        if (!pageData.Page.pageInfo.hasNextPage) break;
      }
      return collected;
    })(),
  ]);

  const watchingIdSet = new Set<number>();
  for (const w of watchingRaw) {
    watchingIdSet.add(w.id);
  }

  const seenKey = new Set<string>();
  const items: WeeklyScheduleItem[] = [];

  for (const sched of schedulePages) {
    const m = sched.media;
    if (!m || m.isAdult) continue;
    const dedupeKey = `${m.id}-${sched.episode}`;
    if (seenKey.has(dedupeKey)) continue;
    seenKey.add(dedupeKey);

    const airedCount =
      m.episodes && m.episodes > 0
        ? m.episodes
        : sched.timeUntilAiring <= 0
          ? sched.episode
          : Math.max(1, sched.episode - 1);

    const normalized = normalizeCatalogueMedia(
      {
        ...m,
        episodes: airedCount,
      },
      'trending'
    );

    items.push({
      scheduleId: sched.id,
      episodeNumber: sched.episode,
      airingAt: sched.airingAt,
      media: normalized,
      isSyncedWatching: watchingIdSet.has(m.id),
    });
  }

  // Ensure any Watching shows with an upcoming episode in this week are included
  for (const w of watchingRaw) {
    const next = w.nextAiringEpisode;
    if (
      !next?.episode ||
      !next.airingAt ||
      next.airingAt < startSec ||
      next.airingAt > endSec
    ) {
      continue;
    }
    const dedupeKey = `${w.id}-${next.episode}`;
    if (seenKey.has(dedupeKey)) continue;
    seenKey.add(dedupeKey);

    const normalized = normalizeCatalogueMedia(
      {
        ...w,
        episodes: w.episodes && w.episodes > 0 ? w.episodes : Math.max(1, next.episode - 1),
      },
      'trending'
    );

    items.push({
      scheduleId: next.id ?? w.id * 1000 + next.episode,
      episodeNumber: next.episode,
      airingAt: next.airingAt,
      media: normalized,
      isSyncedWatching: true,
    });
  }

  items.sort((a, b) => {
    if (a.isSyncedWatching !== b.isSyncedWatching) {
      return a.isSyncedWatching ? -1 : 1;
    }
    return a.airingAt - b.airingAt;
  });

  return {
    items,
    watchingMediaIds: Array.from(watchingIdSet),
    syncedAt: Date.now(),
  };
}

/**
 * Extracts episode IDs already completed on AniList (`1..entry.progress`)
 * so episode lists and player badges immediately reflect synced progress.
 */
export function extractWatchedEpisodeIdsFromAniList(
  entries: AniListSyncedEntry[]
): string[] {
  const watchedIds: string[] = [];
  for (const entry of entries) {
    const epCap =
      entry.media.episodes.length > 0
        ? entry.media.episodes.length
        : entry.media.episodesCount > 0
          ? entry.media.episodesCount
          : entry.progress;
    const completedCount =
      entry.status === 'COMPLETED' && epCap > 0
        ? Math.max(entry.progress, epCap)
        : Math.max(0, entry.progress);
    const bounded = Math.min(completedCount, 1500);
    for (let epNum = 1; epNum <= bounded; epNum++) {
      watchedIds.push(`${entry.media.id}-s1-e${epNum}`);
    }
  }
  return watchedIds;
}

/**
 * Converts active AniList watching/paused entries into Continue Watching cards,
 * preserving local mid-episode resume timestamps when the episode matches.
 */
export function mergeAniListProgressIntoContinueWatching(
  entries: AniListSyncedEntry[],
  existingItems: ContinueWatchingItem[]
): ContinueWatchingItem[] {
  const activeEntries = entries
    .filter(
      (entry) =>
        entry.status === 'CURRENT' ||
        entry.status === 'REPEATING' ||
        (entry.status === 'PAUSED' && entry.progress > 0)
    )
    .sort((a, b) => {
      const aWatching = a.status === 'CURRENT' || a.status === 'REPEATING' ? 1 : 0;
      const bWatching = b.status === 'CURRENT' || b.status === 'REPEATING' ? 1 : 0;
      if (aWatching !== bWatching) return bWatching - aWatching;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });

  if (activeEntries.length === 0) {
    return existingItems;
  }

  const existingByTitleId = new Map(existingItems.map((item) => [item.titleId, item]));
  const syncedCards: ContinueWatchingItem[] = [];
  const seenTitleIds = new Set<string>();

  for (const entry of activeEntries) {
    const title = entry.media;
    if (seenTitleIds.has(title.id)) continue;
    seenTitleIds.add(title.id);

    const totalEps =
      title.episodesCount > 0
        ? title.episodesCount
        : title.episodes.length > 0
          ? title.episodes.length
          : 0;
    const rawNextEp = Math.max(1, (entry.progress || 0) + 1);
    const nextEpNum = totalEps > 0 ? Math.min(totalEps, rawNextEp) : rawNextEp;

    const existingLocal = existingByTitleId.get(title.id);
    if (existingLocal && existingLocal.episodeNumber >= nextEpNum) {
      syncedCards.push({
        ...existingLocal,
        totalEpisodes: totalEps || existingLocal.totalEpisodes,
        poster: title.poster || existingLocal.poster,
        seriesTitle: title.title || existingLocal.seriesTitle,
      });
      continue;
    }

    const epObj = title.episodes.find((ep) => ep.number === nextEpNum);
    const totalSeconds = Math.max(60, ((epObj?.durationMinutes || 24) * 60));

    syncedCards.push({
      titleId: title.id,
      episodeId: epObj?.id || `${title.id}-s1-e${nextEpNum}`,
      season: epObj?.season || 1,
      episodeNumber: nextEpNum,
      totalEpisodes: totalEps || undefined,
      episodeTitle: epObj?.title || `Episode ${nextEpNum}`,
      seriesTitle: title.title,
      poster: title.poster,
      watchedSeconds: 0,
      totalSeconds,
    });
  }

  const remainingLocal = existingItems.filter((item) => !seenTitleIds.has(item.titleId));
  return [...syncedCards, ...remainingLocal].slice(0, 10);
}

