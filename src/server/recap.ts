export type RecapSourceChoice = 'auto' | 'jikan' | 'anilist' | 'mal';
export type ResolvedRecapSource = 'jikan' | 'anilist' | 'mal';

export interface PreviousEpisodeSummary {
  number: number;
  title: string;
  synopsis?: string;
  aired?: string;
  filler?: boolean;
  recap?: boolean;
  source: ResolvedRecapSource;
}

export interface MetadataRecapResult {
  headline: string;
  recap: string;
  keyThreads: string[];
  resumeCue: string;
  sourceUsed: ResolvedRecapSource;
  sourceLabel: string;
  sourceReason: string;
  sourceUrl?: string;
  resolvedMalId?: number;
  availableSources: ResolvedRecapSource[];
  previousEpisodes: PreviousEpisodeSummary[];
  currentEpisodeInfo?: {
    number: number;
    title?: string;
    filler?: boolean;
    recap?: boolean;
  };
}

export interface RecapInput {
  animeId?: string;
  malId?: number;
  animeTitle: string;
  englishTitle?: string;
  episodeNumber: number;
  episodeTitle?: string;
  watchedSeconds?: number;
  totalSeconds?: number;
  synopsis?: string;
  genres?: string[];
  preferredSource?: RecapSourceChoice;
  malClientId?: string;
  malOAuthToken?: string;
}

interface AniListRecapBundle {
  id: number;
  idMal?: number;
  siteUrl: string;
  titleRomaji: string;
  titleEnglish?: string;
  description: string;
  genres: string[];
  episodes?: number;
  format?: string;
  status?: string;
  seasonYear?: number;
  averageScore?: number;
  studios: string[];
  characters: Array<{ name: string; role: string }>;
  prequels: Array<{ title: string; format?: string; episodes?: number }>;
  streamingEpisodes: Array<{ number?: number; title: string }>;
}

interface JikanEpisodeEntry {
  number: number;
  title: string;
  synopsis?: string;
  aired?: string;
  filler?: boolean;
  recap?: boolean;
}

interface JikanRecapBundle {
  malId: number;
  url: string;
  title: string;
  titleEnglish?: string;
  synopsis: string;
  background: string;
  genres: string[];
  themes: string[];
  studios: string[];
  episodesCount?: number;
  score?: number;
  type?: string;
  episodeMap: Map<number, JikanEpisodeEntry>;
}

interface MalOfficialBundle {
  malId: number;
  url: string;
  title: string;
  titleEnglish?: string;
  synopsis: string;
  background: string;
  genres: string[];
  studios: string[];
  relatedPrequels: string[];
  numEpisodes?: number;
  mean?: number;
  mediaType?: string;
  statusText?: string;
}

interface KitsuEpisodeBundle {
  kitsuId: string;
  synopsis: string;
  episodeMap: Map<number, { number: number; title: string; synopsis?: string; aired?: string }>;
}

interface CombinedMetadata {
  anilist: AniListRecapBundle | null;
  jikan: JikanRecapBundle | null;
  malOfficial: MalOfficialBundle | null;
  kitsu: KitsuEpisodeBundle | null;
  resolvedMalId?: number;
}

interface CacheEntry<T> {
  expiresAt: number;
  data: T;
}

const ANILIST_GRAPHQL_URL = 'https://graphql.anilist.co';
const JIKAN_API_BASE = 'https://api.jikan.moe/v4';
const MAL_API_BASE = 'https://api.myanimelist.net/v2';
const KITSU_API_BASE = 'https://kitsu.io/api/edge';
const JIKAN_USER_AGENT = 'Mozilla/5.0 (compatible; BURG/1.0)';

const CACHE_TTL_MS = 30 * 60 * 1000;
const aniListCache = new Map<string, CacheEntry<AniListRecapBundle | null>>();
const jikanSeriesCache = new Map<number, CacheEntry<Omit<JikanRecapBundle, 'episodeMap'> | null>>();
const jikanEpListCache = new Map<string, CacheEntry<JikanEpisodeEntry[]>>();
const jikanEpDetailCache = new Map<string, CacheEntry<JikanEpisodeEntry | null>>();
const malOfficialCache = new Map<number, CacheEntry<MalOfficialBundle | null>>();
const kitsuIdCache = new Map<string, CacheEntry<{ id: string; synopsis: string } | null>>();
const kitsuEpisodesCache = new Map<
  string,
  CacheEntry<Map<number, { number: number; title: string; synopsis?: string; aired?: string }>>
>();

let jikanCooldownUntil = 0;

function scrubText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/~![\s\S]*?!~/g, '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\[Written by MAL Rewrite\]/gi, '')
    .replace(/\(Source:\s*[^)]+\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isGenericSynopsis(text: string): boolean {
  const clean = text.trim();
  return (
    !clean ||
    clean.length < 25 ||
    /^(streaming on burg|available to stream|no synopsis|discovered via|synced from)/i.test(clean)
  );
}

function trimToSentences(text: string, maxChars = 460): string {
  const clean = scrubText(text);
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  const sliced = clean.slice(0, maxChars);
  const lastPeriod = Math.max(
    sliced.lastIndexOf('. '),
    sliced.lastIndexOf('! '),
    sliced.lastIndexOf('? ')
  );
  if (lastPeriod >= Math.floor(maxChars * 0.45)) {
    return sliced.slice(0, lastPeriod + 1).trim();
  }
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > 40 ? sliced.slice(0, lastSpace) : sliced).trim()}...`;
}

function formatTime(secs: number): string {
  const safe = Math.max(0, Math.floor(secs));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function parseIdentifiers(animeId?: string, explicitMalId?: number): {
  anilistId?: number;
  malId?: number;
  kitsuId?: string;
} {
  let anilistId: number | undefined;
  let kitsuId: string | undefined;
  let malId: number | undefined =
    typeof explicitMalId === 'number' && Number.isFinite(explicitMalId) && explicitMalId > 0
      ? Math.floor(explicitMalId)
      : undefined;

  const raw = (animeId || '').trim();
  if (raw) {
    const malMatch = raw.match(/^mal-(\d+)$/i);
    const kitsuMatch = raw.match(/^kitsu-(\d+)$/i);
    if (malMatch) {
      malId = malId || Number(malMatch[1]);
    } else if (kitsuMatch) {
      kitsuId = kitsuMatch[1];
    } else {
      const alMatch = raw.match(/^(?:anilist-|al-)?(\d+)$/i);
      if (alMatch) {
        anilistId = Number(alMatch[1]);
      }
    }
  }

  return {
    anilistId: anilistId && anilistId > 0 ? anilistId : undefined,
    malId: malId && malId > 0 ? malId : undefined,
    kitsuId,
  };
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit = {},
  timeoutMs = 3000
): Promise<{ ok: boolean; status: number; timedOut: boolean; data: T | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) {
      return { ok: false, status: res.status, timedOut: false, data: null };
    }
    const json = (await res.json().catch(() => null)) as T | null;
    return { ok: Boolean(json), status: res.status, timedOut: false, data: json };
  } catch (err) {
    const isAbort = (err as Error)?.name === 'AbortError';
    return { ok: false, status: 0, timedOut: isAbort, data: null };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchAniListBundle(params: {
  anilistId?: number;
  malId?: number;
  searchTitle: string;
}): Promise<AniListRecapBundle | null> {
  const cacheKey = params.anilistId
    ? `id:${params.anilistId}`
    : params.malId
      ? `mal:${params.malId}`
      : `q:${params.searchTitle.toLowerCase()}`;

  const cached = aniListCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const fields = `
    id
    idMal
    siteUrl
    title { romaji english }
    description(asHtml: false)
    genres
    episodes
    format
    status
    seasonYear
    averageScore
    studios(isMain: true) {
      nodes { name }
    }
    characters(sort: [ROLE, RELEVANCE], perPage: 6) {
      edges {
        role
        node {
          name { full }
        }
      }
    }
    relations {
      edges {
        relationType
        node {
          id
          idMal
          type
          format
          episodes
          title { romaji english }
        }
      }
    }
    streamingEpisodes {
      title
    }
  `;

  let query = '';
  let variables: Record<string, unknown> = {};
  if (params.anilistId) {
    query = `query ($id: Int) { Media(id: $id, type: ANIME) { ${fields} } }`;
    variables = { id: params.anilistId };
  } else if (params.malId) {
    query = `query ($idMal: Int) { Media(idMal: $idMal, type: ANIME) { ${fields} } }`;
    variables = { idMal: params.malId };
  } else {
    query = `query ($search: String) { Media(search: $search, type: ANIME, isAdult: false, sort: [SEARCH_MATCH, POPULARITY_DESC]) { ${fields} } }`;
    variables = { search: params.searchTitle };
  }

  const res = await fetchJsonWithTimeout<{
    data?: {
      Media?: {
        id?: number;
        idMal?: number | null;
        siteUrl?: string | null;
        title?: { romaji?: string | null; english?: string | null };
        description?: string | null;
        genres?: string[] | null;
        episodes?: number | null;
        format?: string | null;
        status?: string | null;
        seasonYear?: number | null;
        averageScore?: number | null;
        studios?: { nodes?: Array<{ name?: string | null }> };
        characters?: {
          edges?: Array<{ role?: string | null; node?: { name?: { full?: string | null } } }>;
        };
        relations?: {
          edges?: Array<{
            relationType?: string | null;
            node?: {
              type?: string | null;
              format?: string | null;
              episodes?: number | null;
              title?: { romaji?: string | null; english?: string | null };
            };
          }>;
        };
        streamingEpisodes?: Array<{ title?: string | null }>;
      };
    };
  }>(
    ANILIST_GRAPHQL_URL,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ query, variables }),
    },
    2800
  );

  const media = res.data?.data?.Media;
  if (!media || !media.id) {
    if (aniListCache.size > 250) aniListCache.clear();
    aniListCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60 * 1000, data: null });
    return null;
  }

  const streamingEpisodes: Array<{ number?: number; title: string }> = [];
  for (const row of media.streamingEpisodes || []) {
    const rawTitle = String(row?.title || '').trim();
    if (!rawTitle) continue;
    const epMatch = rawTitle.match(/^(?:Episode|Ep\.?)\s*(\d+)\s*(?:[-–:]\s*)?(.*)$/i);
    if (epMatch) {
      streamingEpisodes.push({
        number: Number(epMatch[1]),
        title: (epMatch[2] || rawTitle).trim(),
      });
    } else {
      streamingEpisodes.push({ title: rawTitle });
    }
  }

  const bundle: AniListRecapBundle = {
    id: media.id,
    idMal: media.idMal || undefined,
    siteUrl: media.siteUrl || `https://anilist.co/anime/${media.id}`,
    titleRomaji: String(media.title?.romaji || params.searchTitle).trim(),
    titleEnglish: media.title?.english ? String(media.title.english).trim() : undefined,
    description: scrubText(media.description || ''),
    genres: Array.isArray(media.genres) ? media.genres.filter(Boolean).slice(0, 6) : [],
    episodes: media.episodes || undefined,
    format: media.format || undefined,
    status: media.status || undefined,
    seasonYear: media.seasonYear || undefined,
    averageScore: media.averageScore || undefined,
    studios: (media.studios?.nodes || [])
      .map((s) => String(s?.name || '').trim())
      .filter(Boolean)
      .slice(0, 3),
    characters: (media.characters?.edges || [])
      .map((edge) => ({
        name: String(edge?.node?.name?.full || '').trim(),
        role: String(edge?.role || 'MAIN').trim(),
      }))
      .filter((c) => c.name.length > 0)
      .slice(0, 5),
    prequels: (media.relations?.edges || [])
      .filter(
        (edge) =>
          edge?.relationType === 'PREQUEL' &&
          edge?.node?.type === 'ANIME' &&
          (edge.node.title?.english || edge.node.title?.romaji)
      )
      .map((edge) => ({
        title: String(edge!.node!.title!.english || edge!.node!.title!.romaji).trim(),
        format: edge?.node?.format || undefined,
        episodes: edge?.node?.episodes || undefined,
      }))
      .slice(0, 2),
    streamingEpisodes,
  };

  if (aniListCache.size > 250) aniListCache.clear();
  aniListCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, data: bundle });
  if (bundle.idMal) {
    aniListCache.set(`mal:${bundle.idMal}`, { expiresAt: Date.now() + CACHE_TTL_MS, data: bundle });
  }
  return bundle;
}

async function resolveMalIdViaPrefixOrJikan(query: string): Promise<{
  malId?: number;
  prefixEntry?: {
    malId: number;
    name: string;
    url: string;
    mediaType?: string;
    score?: number;
    statusText?: string;
  };
}> {
  const clean = query.trim();
  if (!clean) return {};

  const prefixRes = await fetchJsonWithTimeout<{
    categories?: Array<{
      type?: string;
      items?: Array<{
        id?: number;
        name?: string;
        url?: string;
        payload?: {
          media_type?: string;
          score?: string;
          status?: string;
        };
      }>;
    }>;
  }>(
    `https://myanimelist.net/search/prefix.json?type=anime&keyword=${encodeURIComponent(clean)}`,
    { headers: { Accept: 'application/json', 'User-Agent': JIKAN_USER_AGENT } },
    1800
  );

  const animeCategory = (prefixRes.data?.categories || []).find((c) => c?.type === 'anime');
  const firstMalItem = animeCategory?.items?.find((it) => Number(it?.id) > 0);
  if (firstMalItem?.id) {
    const scoreNum = Number(firstMalItem.payload?.score);
    return {
      malId: Number(firstMalItem.id),
      prefixEntry: {
        malId: Number(firstMalItem.id),
        name: String(firstMalItem.name || clean).trim(),
        url: firstMalItem.url || `https://myanimelist.net/anime/${firstMalItem.id}`,
        mediaType: firstMalItem.payload?.media_type,
        score: Number.isFinite(scoreNum) && scoreNum > 0 ? scoreNum : undefined,
        statusText: firstMalItem.payload?.status,
      },
    };
  }

  if (Date.now() < jikanCooldownUntil) {
    return {};
  }

  const jikanRes = await fetchJsonWithTimeout<{
    data?: Array<{
      mal_id?: number;
      rating?: string;
      title?: string;
      title_english?: string;
    }>;
  }>(
    `${JIKAN_API_BASE}/anime?q=${encodeURIComponent(clean)}&limit=5`,
    { headers: { Accept: 'application/json', 'User-Agent': JIKAN_USER_AGENT } },
    1800
  );
  if (jikanRes.timedOut) {
    jikanCooldownUntil = Date.now() + 2 * 60 * 1000;
  }
  const rows = Array.isArray(jikanRes.data?.data) ? jikanRes.data.data : [];
  const safe = rows.filter(
    (item) => Number(item.mal_id) > 0 && !String(item.rating || '').startsWith('Rx')
  );
  if (safe.length === 0) return {};
  const normQuery = clean.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const exact = safe.find((item) => {
    const t1 = String(item.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    const t2 = String(item.title_english || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    return t1 === normQuery || t2 === normQuery;
  });
  return { malId: Number((exact || safe[0]).mal_id) || undefined };
}

async function fetchJikanWithRetry<T>(url: string, timeoutMs = 1800): Promise<T | null> {
  if (Date.now() < jikanCooldownUntil) {
    return null;
  }
  const first = await fetchJsonWithTimeout<T>(
    url,
    { headers: { Accept: 'application/json', 'User-Agent': JIKAN_USER_AGENT } },
    timeoutMs
  );
  if (first.timedOut || first.status === 0) {
    jikanCooldownUntil = Date.now() + 2 * 60 * 1000;
    return null;
  }
  if (first.status === 429) {
    await new Promise((resolve) => setTimeout(resolve, 420));
    const retry = await fetchJsonWithTimeout<T>(
      url,
      { headers: { Accept: 'application/json', 'User-Agent': JIKAN_USER_AGENT } },
      timeoutMs
    );
    if (retry.timedOut) {
      jikanCooldownUntil = Date.now() + 2 * 60 * 1000;
    }
    return retry.data;
  }
  return first.data;
}

async function fetchJikanSeries(malId: number): Promise<Omit<JikanRecapBundle, 'episodeMap'> | null> {
  const cached = jikanSeriesCache.get(malId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const raw = await fetchJikanWithRetry<{
    data?: {
      mal_id?: number;
      url?: string;
      title?: string;
      title_english?: string;
      synopsis?: string;
      background?: string;
      genres?: Array<{ name?: string }>;
      themes?: Array<{ name?: string }>;
      studios?: Array<{ name?: string }>;
      episodes?: number;
      score?: number;
      type?: string;
    };
  }>(`${JIKAN_API_BASE}/anime/${malId}`);

  const d = raw?.data;
  if (!d || !d.mal_id) {
    return null;
  }

  const series: Omit<JikanRecapBundle, 'episodeMap'> = {
    malId: d.mal_id,
    url: d.url || `https://myanimelist.net/anime/${d.mal_id}`,
    title: String(d.title || '').trim(),
    titleEnglish: d.title_english ? String(d.title_english).trim() : undefined,
    synopsis: scrubText(d.synopsis || ''),
    background: scrubText(d.background || ''),
    genres: (d.genres || []).map((g) => String(g?.name || '').trim()).filter(Boolean),
    themes: (d.themes || []).map((t) => String(t?.name || '').trim()).filter(Boolean),
    studios: (d.studios || []).map((s) => String(s?.name || '').trim()).filter(Boolean),
    episodesCount: d.episodes || undefined,
    score: d.score || undefined,
    type: d.type || undefined,
  };

  if (jikanSeriesCache.size > 250) jikanSeriesCache.clear();
  jikanSeriesCache.set(malId, { expiresAt: Date.now() + CACHE_TTL_MS, data: series });
  return series;
}

async function fetchJikanEpisodeListPage(malId: number, page: number): Promise<JikanEpisodeEntry[]> {
  const key = `${malId}:p${page}`;
  const cached = jikanEpListCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const raw = await fetchJikanWithRetry<{
    data?: Array<{
      mal_id?: number;
      title?: string;
      aired?: string;
      filler?: boolean;
      recap?: boolean;
    }>;
  }>(`${JIKAN_API_BASE}/anime/${malId}/episodes?page=${page}`);

  if (!raw) return [];

  const list: JikanEpisodeEntry[] = (raw?.data || [])
    .filter((ep) => Number(ep?.mal_id) > 0)
    .map((ep) => ({
      number: Number(ep.mal_id),
      title: String(ep.title || `Episode ${ep.mal_id}`).trim(),
      aired: ep.aired ? String(ep.aired).slice(0, 10) : undefined,
      filler: Boolean(ep.filler),
      recap: Boolean(ep.recap),
    }));

  if (jikanEpListCache.size > 300) jikanEpListCache.clear();
  jikanEpListCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, data: list });
  return list;
}

async function fetchJikanSingleEpisode(
  malId: number,
  episodeNumber: number
): Promise<JikanEpisodeEntry | null> {
  if (episodeNumber < 1) return null;
  const key = `${malId}:ep${episodeNumber}`;
  const cached = jikanEpDetailCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const raw = await fetchJikanWithRetry<{
    data?: {
      mal_id?: number;
      title?: string;
      aired?: string;
      filler?: boolean;
      recap?: boolean;
      synopsis?: string;
    };
  }>(`${JIKAN_API_BASE}/anime/${malId}/episodes/${episodeNumber}`);

  const d = raw?.data;
  if (!d) return null;

  const entry: JikanEpisodeEntry = {
    number: Number(d.mal_id || episodeNumber),
    title: String(d.title || `Episode ${episodeNumber}`).trim(),
    synopsis: scrubText(d.synopsis || '') || undefined,
    aired: d.aired ? String(d.aired).slice(0, 10) : undefined,
    filler: Boolean(d.filler),
    recap: Boolean(d.recap),
  };

  if (jikanEpDetailCache.size > 400) jikanEpDetailCache.clear();
  jikanEpDetailCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, data: entry });
  return entry;
}

async function fetchJikanBundle(
  malId: number,
  episodeNumber: number,
  includeCurrentEpDetail: boolean
): Promise<JikanRecapBundle | null> {
  if (Date.now() < jikanCooldownUntil) {
    return null;
  }

  const currentPage = Math.max(1, Math.ceil(episodeNumber / 100));
  const prevPage =
    episodeNumber > 1 ? Math.max(1, Math.ceil((episodeNumber - 1) / 100)) : currentPage;

  const epNumbersToDetail: number[] = [];
  if (episodeNumber > 1) epNumbersToDetail.push(episodeNumber - 1);
  if (episodeNumber > 2) epNumbersToDetail.push(episodeNumber - 2);
  if (includeCurrentEpDetail) epNumbersToDetail.push(episodeNumber);

  const series = await fetchJikanSeries(malId);
  if (!series && Date.now() < jikanCooldownUntil) {
    return null;
  }

  const [currentList, prevList, ...epDetails] = await Promise.all([
    fetchJikanEpisodeListPage(malId, currentPage),
    prevPage !== currentPage ? fetchJikanEpisodeListPage(malId, prevPage) : Promise.resolve([]),
    ...epNumbersToDetail.map((epNum) => fetchJikanSingleEpisode(malId, epNum)),
  ]);

  const episodeMap = new Map<number, JikanEpisodeEntry>();
  for (const item of [...prevList, ...currentList]) {
    episodeMap.set(item.number, item);
  }
  for (const detail of epDetails) {
    if (!detail) continue;
    const existing = episodeMap.get(detail.number);
    episodeMap.set(detail.number, {
      ...(existing || {}),
      ...detail,
      title: detail.title || existing?.title || `Episode ${detail.number}`,
      synopsis: detail.synopsis || existing?.synopsis,
    });
  }

  if (!series && episodeMap.size === 0) return null;

  return {
    malId,
    url: series?.url || `https://myanimelist.net/anime/${malId}`,
    title: series?.title || '',
    titleEnglish: series?.titleEnglish,
    synopsis: series?.synopsis || '',
    background: series?.background || '',
    genres: series?.genres || [],
    themes: series?.themes || [],
    studios: series?.studios || [],
    episodesCount: series?.episodesCount,
    score: series?.score,
    type: series?.type,
    episodeMap,
  };
}

async function fetchKitsuEpisodeBundle(params: {
  kitsuId?: string;
  malId?: number;
  anilistId?: number;
  searchTitle: string;
  episodeNumber: number;
  includeCurrentEp: boolean;
}): Promise<KitsuEpisodeBundle | null> {
  const resolveKey = params.kitsuId
    ? `kitsu:${params.kitsuId}`
    : params.malId
      ? `mal:${params.malId}`
      : params.anilistId
        ? `al:${params.anilistId}`
        : `q:${params.searchTitle.toLowerCase()}`;

  let resolved = kitsuIdCache.get(resolveKey)?.expiresAt! > Date.now()
    ? kitsuIdCache.get(resolveKey)!.data
    : null;

  if (!resolved && !kitsuIdCache.has(resolveKey)) {
    let url = '';
    let isMapping = false;
    if (params.kitsuId) {
      url = `${KITSU_API_BASE}/anime/${params.kitsuId}`;
    } else if (params.malId) {
      url = `${KITSU_API_BASE}/mappings?filter%5BexternalSite%5D=myanimelist%2Fanime&filter%5BexternalId%5D=${params.malId}&include=item`;
      isMapping = true;
    } else if (params.anilistId) {
      url = `${KITSU_API_BASE}/mappings?filter%5BexternalSite%5D=anilist%2Fanime&filter%5BexternalId%5D=${params.anilistId}&include=item`;
      isMapping = true;
    } else if (params.searchTitle) {
      url = `${KITSU_API_BASE}/anime?filter%5Btext%5D=${encodeURIComponent(params.searchTitle)}&page%5Blimit%5D=1`;
    }

    if (url) {
      const res = await fetchJsonWithTimeout<{
        data?:
          | { id?: string; attributes?: { synopsis?: string } }
          | Array<{
              id?: string;
              attributes?: { synopsis?: string };
              relationships?: { item?: { data?: { id?: string; type?: string } } };
            }>;
        included?: Array<{ id?: string; type?: string; attributes?: { synopsis?: string } }>;
      }>(url, { headers: { Accept: 'application/vnd.api+json' } }, 2200);

      if (isMapping && Array.isArray(res.data?.data) && res.data.data[0]) {
        const kitsuItemId = res.data.data[0].relationships?.item?.data?.id;
        const inc = (res.data.included || []).find((i) => i?.id === kitsuItemId);
        if (kitsuItemId) {
          resolved = {
            id: String(kitsuItemId),
            synopsis: scrubText(inc?.attributes?.synopsis || ''),
          };
        }
      } else if (Array.isArray(res.data?.data) && res.data.data[0]?.id) {
        resolved = {
          id: String(res.data.data[0].id),
          synopsis: scrubText(res.data.data[0].attributes?.synopsis || ''),
        };
      } else if (!Array.isArray(res.data?.data) && res.data?.data?.id) {
        resolved = {
          id: String(res.data.data.id),
          synopsis: scrubText(res.data.data.attributes?.synopsis || ''),
        };
      }

      if (kitsuIdCache.size > 250) kitsuIdCache.clear();
      kitsuIdCache.set(resolveKey, {
        expiresAt: Date.now() + (resolved ? CACHE_TTL_MS : 5 * 60 * 1000),
        data: resolved,
      });
    }
  }

  if (!resolved) return null;

  const targetNums = [
    params.episodeNumber > 2 ? params.episodeNumber - 2 : 0,
    params.episodeNumber > 1 ? params.episodeNumber - 1 : 0,
    params.includeCurrentEp ? params.episodeNumber : 0,
  ].filter((n) => n > 0);

  const epMap = new Map<
    number,
    { number: number; title: string; synopsis?: string; aired?: string }
  >();

  if (targetNums.length > 0) {
    const epKey = `${resolved.id}:${targetNums.join(',')}`;
    const cachedEps = kitsuEpisodesCache.get(epKey);
    if (cachedEps && cachedEps.expiresAt > Date.now()) {
      return {
        kitsuId: resolved.id,
        synopsis: resolved.synopsis,
        episodeMap: cachedEps.data,
      };
    }

    const filterParam = encodeURIComponent(targetNums.join(','));
    const epRes = await fetchJsonWithTimeout<{
      data?: Array<{
        attributes?: {
          number?: number;
          canonicalTitle?: string;
          synopsis?: string;
          description?: string;
          airdate?: string;
          titles?: { en_us?: string; en_jp?: string };
        };
      }>;
    }>(
      `${KITSU_API_BASE}/episodes?filter%5BmediaId%5D=${encodeURIComponent(resolved.id)}&filter%5Bnumber%5D=${filterParam}`,
      { headers: { Accept: 'application/vnd.api+json' } },
      2200
    );

    for (const row of epRes.data?.data || []) {
      const attr = row?.attributes;
      const num = Number(attr?.number);
      if (!num || num < 1) continue;
      const title =
        attr?.titles?.en_us ||
        attr?.canonicalTitle ||
        attr?.titles?.en_jp ||
        `Episode ${num}`;
      const epSyn = scrubText(attr?.synopsis || attr?.description || '');
      epMap.set(num, {
        number: num,
        title: String(title).trim(),
        synopsis: epSyn || undefined,
        aired: attr?.airdate ? String(attr.airdate).slice(0, 10) : undefined,
      });
    }

    if (kitsuEpisodesCache.size > 300) kitsuEpisodesCache.clear();
    kitsuEpisodesCache.set(epKey, {
      expiresAt: Date.now() + CACHE_TTL_MS,
      data: epMap,
    });
  }

  return {
    kitsuId: resolved.id,
    synopsis: resolved.synopsis,
    episodeMap: epMap,
  };
}

async function fetchMalOfficialBundle(
  malId: number,
  malClientId?: string,
  malOAuthToken?: string,
  prefixFallback?: {
    malId: number;
    name: string;
    url: string;
    mediaType?: string;
    score?: number;
    statusText?: string;
  }
): Promise<MalOfficialBundle | null> {
  const cached = malOfficialCache.get(malId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  if (malOAuthToken || malClientId) {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (malOAuthToken) {
      headers.Authorization = `Bearer ${malOAuthToken}`;
    } else if (malClientId) {
      headers['X-MAL-CLIENT-ID'] = malClientId;
    }

    const res = await fetchJsonWithTimeout<{
      id?: number;
      title?: string;
      alternative_titles?: { en?: string };
      synopsis?: string;
      background?: string;
      genres?: Array<{ name?: string }>;
      studios?: Array<{ name?: string }>;
      related_anime?: Array<{
        relation_type?: string;
        node?: { title?: string };
      }>;
      num_episodes?: number;
      mean?: number;
      media_type?: string;
    }>(
      `${MAL_API_BASE}/anime/${malId}?fields=id,title,alternative_titles,synopsis,background,genres,num_episodes,media_type,mean,studios,related_anime`,
      { headers },
      2800
    );

    const d = res.data;
    if (d && d.id) {
      const bundle: MalOfficialBundle = {
        malId: d.id,
        url: `https://myanimelist.net/anime/${d.id}`,
        title: String(d.title || '').trim(),
        titleEnglish: d.alternative_titles?.en ? String(d.alternative_titles.en).trim() : undefined,
        synopsis: scrubText(d.synopsis || ''),
        background: scrubText(d.background || ''),
        genres: (d.genres || []).map((g) => String(g?.name || '').trim()).filter(Boolean),
        studios: (d.studios || []).map((s) => String(s?.name || '').trim()).filter(Boolean),
        relatedPrequels: (d.related_anime || [])
          .filter((r) => r?.relation_type === 'prequel' && r?.node?.title)
          .map((r) => String(r.node!.title).trim()),
        numEpisodes: d.num_episodes || undefined,
        mean: d.mean || undefined,
        mediaType: d.media_type || undefined,
      };
      if (malOfficialCache.size > 200) malOfficialCache.clear();
      malOfficialCache.set(malId, { expiresAt: Date.now() + CACHE_TTL_MS, data: bundle });
      return bundle;
    }
  }

  if (prefixFallback && prefixFallback.malId === malId) {
    return {
      malId: prefixFallback.malId,
      url: prefixFallback.url,
      title: prefixFallback.name,
      synopsis: '',
      background: '',
      genres: [],
      studios: [],
      relatedPrequels: [],
      mean: prefixFallback.score,
      mediaType: prefixFallback.mediaType,
      statusText: prefixFallback.statusText,
    };
  }

  return null;
}

async function gatherCombinedMetadata(
  input: RecapInput,
  includeCurrentEpDetail: boolean
): Promise<CombinedMetadata> {
  const { anilistId, malId: initialMalId, kitsuId } = parseIdentifiers(
    input.animeId,
    input.malId
  );
  const searchTitle = (input.englishTitle || input.animeTitle || '').trim();

  const [anilist, malLookup] = await Promise.all([
    fetchAniListBundle({
      anilistId,
      malId: initialMalId,
      searchTitle: input.animeTitle.trim() || searchTitle,
    }),
    initialMalId
      ? Promise.resolve({ malId: initialMalId })
      : resolveMalIdViaPrefixOrJikan(input.animeTitle.trim() || searchTitle),
  ]);

  const resolvedMalId = initialMalId || anilist?.idMal || malLookup.malId;

  const [jikan, malOfficial, kitsu] = await Promise.all([
    resolvedMalId
      ? fetchJikanBundle(resolvedMalId, input.episodeNumber, includeCurrentEpDetail)
      : Promise.resolve(null),
    resolvedMalId
      ? fetchMalOfficialBundle(
          resolvedMalId,
          input.malClientId,
          input.malOAuthToken,
          'prefixEntry' in malLookup ? malLookup.prefixEntry : undefined
        )
      : Promise.resolve(null),
    fetchKitsuEpisodeBundle({
      kitsuId,
      malId: resolvedMalId,
      anilistId: anilist?.id || anilistId,
      searchTitle: input.animeTitle.trim() || searchTitle,
      episodeNumber: input.episodeNumber,
      includeCurrentEp: includeCurrentEpDetail,
    }),
  ]);

  return {
    anilist,
    jikan,
    malOfficial,
    kitsu,
    resolvedMalId,
  };
}

function chooseBestSource(
  meta: CombinedMetadata,
  episodeNumber: number,
  preferredSource: RecapSourceChoice = 'auto'
): { source: ResolvedRecapSource; available: ResolvedRecapSource[]; reason: string } {
  const hasJikanPrevEpSynopsis =
    episodeNumber > 1 &&
    Boolean(
      meta.jikan?.episodeMap.get(episodeNumber - 1)?.synopsis ||
        meta.jikan?.episodeMap.get(episodeNumber - 2)?.synopsis
    );
  const hasKitsuPrevEpSynopsis =
    episodeNumber > 1 &&
    Boolean(
      meta.kitsu?.episodeMap.get(episodeNumber - 1)?.synopsis ||
        meta.kitsu?.episodeMap.get(episodeNumber - 2)?.synopsis
    );
  const hasJikanPrevEpTitles =
    episodeNumber > 1 &&
    Boolean(
      meta.jikan?.episodeMap.get(episodeNumber - 1)?.title ||
        meta.jikan?.episodeMap.get(episodeNumber - 2)?.title
    );

  const hasJikanData = Boolean(
    meta.jikan &&
      (hasJikanPrevEpSynopsis ||
        hasJikanPrevEpTitles ||
        !isGenericSynopsis(meta.jikan.synopsis) ||
        meta.jikan.background.length > 0)
  );
  const hasAniListData = Boolean(
    meta.anilist &&
      (!isGenericSynopsis(meta.anilist.description) ||
        meta.anilist.prequels.length > 0 ||
        meta.anilist.characters.length > 0 ||
        meta.anilist.streamingEpisodes.length > 0)
  );
  const hasMalData = Boolean(
    (meta.malOfficial &&
      (!isGenericSynopsis(meta.malOfficial.synopsis) ||
        meta.malOfficial.malId > 0)) ||
      (meta.jikan &&
        (!isGenericSynopsis(meta.jikan.synopsis) || meta.jikan.background.length > 0))
  );

  const available: ResolvedRecapSource[] = [];
  if (hasJikanData || hasKitsuPrevEpSynopsis) available.push('jikan');
  if (hasAniListData) available.push('anilist');
  if (hasMalData || meta.resolvedMalId) available.push('mal');

  if (preferredSource !== 'auto' && available.includes(preferredSource)) {
    const explicitReason =
      preferredSource === 'jikan'
        ? hasJikanPrevEpSynopsis
          ? 'Selected Jikan (MyAnimeList episode-by-episode synopsis database).'
          : 'Selected Jikan · Episode Recap continuity.'
        : preferredSource === 'anilist'
          ? 'Selected AniList (characters, prequel continuity & series overview).'
          : meta.malOfficial?.synopsis
            ? 'Selected MyAnimeList official API metadata.'
            : 'Selected MyAnimeList series synopsis & episode continuity.';
    return { source: preferredSource, available, reason: explicitReason };
  }

  let jikanScore = 0;
  let anilistScore = 0;
  let malScore = 0;

  if (hasJikanData) {
    if (hasJikanPrevEpSynopsis) jikanScore += 130;
    else if (hasJikanPrevEpTitles) jikanScore += 55;
    if (meta.jikan?.synopsis && !isGenericSynopsis(meta.jikan.synopsis)) jikanScore += 25;
    if (meta.jikan?.episodeMap.has(episodeNumber)) jikanScore += 15;
  }

  if (hasAniListData && meta.anilist) {
    if (!isGenericSynopsis(meta.anilist.description)) anilistScore += 55;
    if (episodeNumber === 1) anilistScore += 30;
    if (meta.anilist.prequels.length > 0) anilistScore += 30;
    if (meta.anilist.characters.length > 0) anilistScore += 20;
    if (meta.anilist.streamingEpisodes.length >= episodeNumber) anilistScore += 12;
  }

  if (hasMalData) {
    if (meta.malOfficial?.synopsis && !isGenericSynopsis(meta.malOfficial.synopsis)) {
      malScore += 75;
    } else if (meta.jikan?.synopsis && !isGenericSynopsis(meta.jikan.synopsis)) {
      malScore += 35;
    }
    if ((meta.malOfficial?.background || meta.jikan?.background || '').length > 35) malScore += 22;
    if ((meta.malOfficial?.relatedPrequels.length || 0) > 0) malScore += 15;
  }

  if (jikanScore >= anilistScore && jikanScore >= malScore && hasJikanData) {
    return {
      source: 'jikan',
      available,
      reason: hasJikanPrevEpSynopsis
        ? `Best match for Episode ${episodeNumber}: Jikan has prior-episode synopses from MyAnimeList.`
        : `Best match for Episode ${episodeNumber}: Jikan provides prior episode continuity & filler flags.`,
    };
  }

  if (malScore > anilistScore && hasMalData) {
    return {
      source: 'mal',
      available,
      reason: meta.malOfficial?.synopsis
        ? 'Best match: Official MyAnimeList synopsis & adaptation background.'
        : 'Best match: MyAnimeList canonical synopsis & story background.',
    };
  }

  if (hasAniListData) {
    return {
      source: 'anilist',
      available,
      reason:
        episodeNumber === 1
          ? 'Best match for Episode 1: AniList series premise, main cast & watch-order continuity.'
          : hasKitsuPrevEpSynopsis
            ? `Best match: AniList story cast & watch order paired with prior episode recaps.`
            : 'Best match: AniList story overview, character cast & episode continuity.',
    };
  }

  if (hasMalData) {
    return {
      source: 'mal',
      available,
      reason: 'Matched via MyAnimeList metadata.',
    };
  }

  return {
    source: 'anilist',
    available: available.length > 0 ? available : ['anilist'],
    reason: 'Synced with BURG & AniList catalog metadata.',
  };
}

function collectPreviousEpisodes(
  meta: CombinedMetadata,
  episodeNumber: number,
  source: ResolvedRecapSource
): PreviousEpisodeSummary[] {
  if (episodeNumber <= 1) return [];
  const targets = [episodeNumber - 2, episodeNumber - 1].filter((n) => n >= 1);
  const results: PreviousEpisodeSummary[] = [];

  for (const num of targets) {
    const jikanEp = meta.jikan?.episodeMap.get(num);
    const kitsuEp = meta.kitsu?.episodeMap.get(num);
    const alEp = meta.anilist?.streamingEpisodes.find((e) => e.number === num);
    const title = jikanEp?.title || kitsuEp?.title || alEp?.title;
    const rawSynopsis = jikanEp?.synopsis || kitsuEp?.synopsis;
    if (!title && !rawSynopsis) continue;

    results.push({
      number: num,
      title: title || `Episode ${num}`,
      synopsis: rawSynopsis ? trimToSentences(rawSynopsis, 280) : undefined,
      aired: jikanEp?.aired || kitsuEp?.aired,
      filler: jikanEp?.filler,
      recap: jikanEp?.recap,
      source: jikanEp ? 'jikan' : source,
    });
  }
  return results;
}

export async function fetchMetadataBackedRecap(input: RecapInput): Promise<MetadataRecapResult> {
  const animeTitle = input.animeTitle.trim();
  const episodeNumber = Math.max(1, Math.floor(Number(input.episodeNumber) || 1));
  const watchedSeconds = Math.max(0, Math.floor(Number(input.watchedSeconds) || 0));
  const totalSeconds = Math.max(60, Math.floor(Number(input.totalSeconds) || 1440));

  const meta = await gatherCombinedMetadata(input, false);
  const { source, available, reason } = chooseBestSource(
    meta,
    episodeNumber,
    input.preferredSource || 'auto'
  );

  const displayTitle =
    meta.anilist?.titleEnglish ||
    meta.jikan?.titleEnglish ||
    meta.malOfficial?.titleEnglish ||
    input.englishTitle ||
    animeTitle;

  const previousEpisodes = collectPreviousEpisodes(meta, episodeNumber, source);
  const currentJikanEp = meta.jikan?.episodeMap.get(episodeNumber);
  const currentAniListEp = meta.anilist?.streamingEpisodes.find((e) => e.number === episodeNumber);
  const currentEpTitle =
    currentJikanEp?.title ||
    currentAniListEp?.title ||
    (input.episodeTitle && !/^Episode\s+\d+$/i.test(input.episodeTitle)
      ? input.episodeTitle
      : undefined);

  const seriesPremise =
    source === 'mal'
      ? meta.malOfficial?.synopsis ||
        meta.jikan?.synopsis ||
        meta.anilist?.description ||
        meta.kitsu?.synopsis ||
        ''
      : source === 'jikan'
        ? meta.jikan?.synopsis ||
          meta.anilist?.description ||
          meta.malOfficial?.synopsis ||
          meta.kitsu?.synopsis ||
          ''
        : meta.anilist?.description ||
          meta.jikan?.synopsis ||
          meta.malOfficial?.synopsis ||
          meta.kitsu?.synopsis ||
          '';

  const fallbackPremise = scrubText(input.synopsis || '');
  const cleanPremise = !isGenericSynopsis(seriesPremise)
    ? seriesPremise
    : !isGenericSynopsis(fallbackPremise)
      ? fallbackPremise
      : '';

  const headline =
    episodeNumber === 1
      ? `${displayTitle} · Episode 1 Setup`
      : `Previously on ${displayTitle} (Before Ep ${episodeNumber})`;

  let recapText = '';
  const epsWithSynopses = previousEpisodes.filter((ep) => Boolean(ep.synopsis));

  if (episodeNumber > 1 && epsWithSynopses.length > 0) {
    recapText = epsWithSynopses
      .map((ep) => `Episode ${ep.number} ("${ep.title}"): ${ep.synopsis}`)
      .join(' ');
  } else if (episodeNumber > 1 && previousEpisodes.length > 0 && cleanPremise) {
    const prevChain = previousEpisodes
      .map((ep) => `Ep ${ep.number}${ep.title ? ` ("${ep.title}")` : ''}`)
      .join(' and ');
    recapText = `${trimToSentences(cleanPremise, 300)} Leading into Episode ${episodeNumber}, the previous chapters covered ${prevChain}.`;
  } else if (cleanPremise) {
    const prequelNote =
      episodeNumber === 1 && meta.anilist?.prequels.length
        ? ` Follows directly after "${meta.anilist.prequels[0].title}".`
        : '';
    recapText = `${trimToSentences(cleanPremise, 420)}${prequelNote}`;
  } else if (previousEpisodes.length > 0) {
    recapText = `Before Episode ${episodeNumber}${currentEpTitle ? ` ("${currentEpTitle}")` : ''}, the recent chapters were ${previousEpisodes
      .map((ep) => `Episode ${ep.number}: "${ep.title}"`)
      .join(' -> ')}.`;
  } else {
    recapText = `${displayTitle} — Episode ${episodeNumber}${currentEpTitle ? ` ("${currentEpTitle}")` : ''} is queued up and ready to continue from where you left off.`;
  }

  const keyThreads: string[] = [];

  if (currentEpTitle) {
    const epFlags = [
      currentJikanEp?.filler ? 'MAL Filler' : '',
      currentJikanEp?.recap ? 'MAL Recap Ep' : '',
    ]
      .filter(Boolean)
      .join(' · ');
    keyThreads.push(
      `Up Next — Episode ${episodeNumber}: "${currentEpTitle}"${epFlags ? ` (${epFlags})` : ''}`
    );
  }

  if (meta.anilist?.prequels.length) {
    const pq = meta.anilist.prequels[0];
    keyThreads.push(
      `Watch Order: Continues from ${pq.title}${pq.episodes ? ` (${pq.episodes} eps)` : ''}`
    );
  } else if (meta.malOfficial?.relatedPrequels.length) {
    keyThreads.push(`Watch Order: Follows ${meta.malOfficial.relatedPrequels[0]}`);
  }

  if (meta.anilist?.characters.length) {
    const leads = meta.anilist.characters
      .slice(0, 4)
      .map((c) => c.name)
      .join(', ');
    keyThreads.push(`Key Cast: ${leads}`);
  }

  if (source === 'mal' && meta.malOfficial?.mean) {
    keyThreads.push(
      `MyAnimeList Score: ${meta.malOfficial.mean}/10${
        meta.malOfficial.statusText ? ` · ${meta.malOfficial.statusText}` : ''
      }`
    );
  }

  const backgroundNote = meta.malOfficial?.background || meta.jikan?.background || '';
  if (backgroundNote && source !== 'anilist') {
    keyThreads.push(`Series Context: ${trimToSentences(backgroundNote, 160)}`);
  }

  const combinedGenres =
    meta.anilist?.genres.length
      ? meta.anilist.genres
      : meta.jikan?.genres.length
        ? meta.jikan.genres
        : meta.malOfficial?.genres.length
          ? meta.malOfficial.genres
          : input.genres || [];
  const studios =
    meta.anilist?.studios.length
      ? meta.anilist.studios
      : meta.jikan?.studios.length
        ? meta.jikan.studios
        : meta.malOfficial?.studios || [];
  if (combinedGenres.length > 0 || studios.length > 0) {
    const parts = [
      combinedGenres.slice(0, 3).join(' · '),
      studios.length > 0 ? `Studio: ${studios[0]}` : '',
    ].filter(Boolean);
    if (parts.length > 0) keyThreads.push(parts.join(' · '));
  }

  const resumeCue =
    watchedSeconds >= 10
      ? `Resume Episode ${episodeNumber} at ${formatTime(watchedSeconds)} of ${formatTime(totalSeconds)}.`
      : `Press Play when ready to start Episode ${episodeNumber}${currentEpTitle ? ` ("${currentEpTitle}")` : ''}.`;

  const sourceLabel =
    source === 'jikan'
      ? 'Jikan · MyAnimeList Episodes'
      : source === 'mal'
        ? meta.malOfficial?.synopsis
          ? 'MyAnimeList API'
          : 'MyAnimeList'
        : 'AniList';

  const sourceUrl =
    source === 'anilist'
      ? meta.anilist?.siteUrl
      : meta.jikan?.url ||
        meta.malOfficial?.url ||
        (meta.resolvedMalId ? `https://myanimelist.net/anime/${meta.resolvedMalId}` : undefined);

  return {
    headline,
    recap: recapText,
    keyThreads: keyThreads.slice(0, 4),
    resumeCue,
    sourceUsed: source,
    sourceLabel,
    sourceReason: reason,
    sourceUrl,
    resolvedMalId: meta.resolvedMalId,
    availableSources: available,
    previousEpisodes,
    currentEpisodeInfo: {
      number: episodeNumber,
      title: currentEpTitle,
      filler: currentJikanEp?.filler,
      recap: currentJikanEp?.recap,
    },
  };
}

export async function getEpisodeContextForChat(input: {
  animeId?: string;
  malId?: number;
  animeTitle: string;
  englishTitle?: string;
  episodeNumber: number;
  existingSeriesSynopsis?: string;
  existingEpisodeSynopsis?: string;
}): Promise<{
  seriesSynopsis: string;
  episodeTitle?: string;
  currentEpisodeSynopsis?: string;
  previousEpisodeRecap?: string;
  characters?: string[];
  prequelTitle?: string;
  genres?: string[];
}> {
  const episodeNumber = Math.max(1, Math.floor(Number(input.episodeNumber) || 1));
  try {
    const meta = await gatherCombinedMetadata(
      {
        animeId: input.animeId,
        malId: input.malId,
        animeTitle: input.animeTitle,
        englishTitle: input.englishTitle,
        episodeNumber,
      },
      true
    );

    const seriesRaw =
      meta.anilist?.description ||
      meta.jikan?.synopsis ||
      meta.kitsu?.synopsis ||
      scrubText(input.existingSeriesSynopsis || '');

    const currentJikanEp = meta.jikan?.episodeMap.get(episodeNumber);
    const currentKitsuEp = meta.kitsu?.episodeMap.get(episodeNumber);
    const prevJikanEp =
      episodeNumber > 1 ? meta.jikan?.episodeMap.get(episodeNumber - 1) : undefined;
    const prevKitsuEp =
      episodeNumber > 1 ? meta.kitsu?.episodeMap.get(episodeNumber - 1) : undefined;
    const alEp = meta.anilist?.streamingEpisodes.find((e) => e.number === episodeNumber);

    const currentEpSynopsis =
      currentJikanEp?.synopsis ||
      currentKitsuEp?.synopsis ||
      scrubText(input.existingEpisodeSynopsis || '') ||
      undefined;

    const prevTitle = prevJikanEp?.title || prevKitsuEp?.title;
    const prevSyn = prevJikanEp?.synopsis || prevKitsuEp?.synopsis;

    return {
      seriesSynopsis: trimToSentences(seriesRaw, 650),
      episodeTitle: currentJikanEp?.title || currentKitsuEp?.title || alEp?.title,
      currentEpisodeSynopsis:
        currentEpSynopsis && !isGenericSynopsis(currentEpSynopsis)
          ? trimToSentences(currentEpSynopsis, 450)
          : undefined,
      previousEpisodeRecap: prevSyn
        ? `Ep ${episodeNumber - 1}${prevTitle ? ` ("${prevTitle}")` : ''}: ${trimToSentences(prevSyn, 300)}`
        : prevTitle
          ? `Ep ${episodeNumber - 1}: "${prevTitle}"`
          : undefined,
      characters: meta.anilist?.characters.map((c) => `${c.name} (${c.role})`).slice(0, 5),
      prequelTitle: meta.anilist?.prequels[0]?.title,
      genres: (meta.anilist?.genres.length ? meta.anilist.genres : meta.jikan?.genres)?.slice(0, 4),
    };
  } catch {
    return {
      seriesSynopsis: scrubText(input.existingSeriesSynopsis || ''),
      currentEpisodeSynopsis: scrubText(input.existingEpisodeSynopsis || '') || undefined,
    };
  }
}
