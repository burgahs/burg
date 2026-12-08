export interface HiAnimeTitleHint {
  title?: string;
  englishTitle?: string;
  countryOfOrigin?: string;
  category?: string;
}

export interface HiAnimeSubtitleTrack {
  lang: string;
  url: string;
  referer?: string;
}

export interface HiAnimeResolvedExternalStream {
  provider: 'hianime-api';
  apiBase: string;
  animeId: string;
  animeTitle: string;
  episodeId: string;
  serverName: string;
  audioMode: 'sub' | 'dub';
  streamUrl: string;
  referer: string;
  subtitles: HiAnimeSubtitleTrack[];
  intro?: { start: number; end: number };
  outro?: { start: number; end: number };
  hasSub: boolean;
  hasDub: boolean;
  latencyMs: number;
}

interface AniListTitleMeta {
  title: string;
  englishTitle?: string;
  nativeTitle?: string;
  synonyms: string[];
  format?: string;
  year?: number;
  episodes?: number;
}

interface HiAnimeSearchCandidate {
  id: string;
  title: string;
  alternativeTitle?: string;
  jname?: string;
  type?: string;
  episodesCount?: number;
}

interface HiAnimeEpisodeItem {
  id: string;
  episodeNumber: number;
  title?: string;
}

interface HiAnimeServerEntry {
  id?: string | number;
  name: string;
}

interface HiAnimeServersMap {
  sub: HiAnimeServerEntry[];
  dub: HiAnimeServerEntry[];
  raw: HiAnimeServerEntry[];
}

const ANILIST_GRAPHQL_URL = 'https://graphql.anilist.co';
const DEFAULT_HIANIME_API_URL = 'http://127.0.0.1:3030';
const HIANIME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36';

const anilistMetaCache = new Map<string, { expiresAt: number; data: AniListTitleMeta | null }>();
const hiAnimeMatchCache = new Map<string, { expiresAt: number; candidate: HiAnimeSearchCandidate | null }>();
const hiAnimeEpisodesCache = new Map<string, { expiresAt: number; episodes: HiAnimeEpisodeItem[] }>();
const hiAnimeServersCache = new Map<string, { expiresAt: number; servers: HiAnimeServersMap }>();

let externalApiOfflineUntil = 0;

export function getConfiguredHiAnimeApiBase(): string {
  const raw = (process.env.HIANIME_API_URL || DEFAULT_HIANIME_API_URL).trim().replace(/\/+$/, '');
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return DEFAULT_HIANIME_API_URL;
    }
    return parsed.origin + (parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, ''));
  } catch {
    return DEFAULT_HIANIME_API_URL;
  }
}

export function hasExternalHiAnimeApiConfigured(): boolean {
  const raw = (process.env.HIANIME_API_URL || '').trim();
  if (!raw) return false;
  const isServerless = Boolean(
    process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NOW_REGION
  );
  if (isServerless && /localhost|127\.0\.0\.1|\[::1\]/i.test(raw)) {
    return false;
  }
  return true;
}

function isExternalApiCoolingDown(): boolean {
  return !hasExternalHiAnimeApiConfigured() || Date.now() < externalApiOfflineUntil;
}

function markExternalApiOffline(ms = 30_000): void {
  externalApiOfflineUntil = Date.now() + ms;
}

function markExternalApiOnline(): void {
  externalApiOfflineUntil = 0;
}

function normalizeTitleText(input: string): string {
  return String(input || '')
    .toLowerCase()
    .replace(/['’`:!?.,\-_/()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function computeTitleScore(candidateText: string, targets: string[]): number {
  const normCand = normalizeTitleText(candidateText);
  if (!normCand) return 0;

  let best = 0;
  for (const target of targets) {
    const normTarget = normalizeTitleText(target);
    if (!normTarget) continue;
    if (normCand === normTarget) return 1.0;

    if (normCand.startsWith(normTarget) || normTarget.startsWith(normCand)) {
      const ratio =
        Math.min(normCand.length, normTarget.length) /
        Math.max(normCand.length, normTarget.length);
      best = Math.max(best, 0.72 + ratio * 0.22);
      continue;
    }

    const candTokens = new Set(normCand.split(' ').filter(Boolean));
    const targetTokens = new Set(normTarget.split(' ').filter(Boolean));
    if (candTokens.size === 0 || targetTokens.size === 0) continue;
    let overlap = 0;
    for (const tok of targetTokens) {
      if (candTokens.has(tok)) overlap += 1;
    }
    const dice = (2 * overlap) / (candTokens.size + targetTokens.size);
    best = Math.max(best, dice);
  }
  return best;
}

async function fetchAniListTitlesForHiAnime(
  anilistId: string,
  hint?: HiAnimeTitleHint
): Promise<AniListTitleMeta | null> {
  const cleanId = String(anilistId || '').replace(/^anilist-/i, '').trim();
  const cached = cleanId ? anilistMetaCache.get(cleanId) : undefined;
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  if (/^\d+$/.test(cleanId)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), hint?.title || hint?.englishTitle ? 1500 : 2800);
    try {
      const query = `
        query ($id: Int) {
          Media(id: $id, type: ANIME) {
            id
            format
            seasonYear
            episodes
            synonyms
            title {
              romaji
              english
              native
            }
          }
        }
      `;
      const res = await fetch(ANILIST_GRAPHQL_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ query, variables: { id: Number(cleanId) } }),
        signal: controller.signal,
      });
      if (res.ok) {
        const json = (await res.json().catch(() => null)) as {
          data?: {
            Media?: {
              format?: string;
              seasonYear?: number;
              episodes?: number;
              synonyms?: string[];
              title?: { romaji?: string; english?: string; native?: string };
            };
          };
        } | null;
        const m = json?.data?.Media;
        if (m?.title) {
          const meta: AniListTitleMeta = {
            title: m.title.romaji || m.title.english || hint?.title || cleanId,
            englishTitle: m.title.english || hint?.englishTitle || undefined,
            nativeTitle: m.title.native || undefined,
            synonyms: Array.isArray(m.synonyms) ? m.synonyms.filter(Boolean) : [],
            format: m.format || undefined,
            year: typeof m.seasonYear === 'number' ? m.seasonYear : undefined,
            episodes: typeof m.episodes === 'number' ? m.episodes : undefined,
          };
          if (anilistMetaCache.size > 300) anilistMetaCache.clear();
          anilistMetaCache.set(cleanId, { expiresAt: Date.now() + 30 * 60_000, data: meta });
          return meta;
        }
      }
    } catch {
      // Fall back to provided hints cleanly
    } finally {
      clearTimeout(timer);
    }
  }

  if (hint?.title || hint?.englishTitle) {
    return {
      title: hint.englishTitle || hint.title || cleanId,
      englishTitle: hint.englishTitle,
      synonyms: [],
      format: hint.category === 'Movie' ? 'MOVIE' : 'TV',
    };
  }
  return null;
}

async function fetchExternalJson<T = unknown>(
  baseUrl: string,
  pathAndQuery: string,
  timeoutMs = 4500
): Promise<T | null> {
  const controller = new AbortController();
  const hasExplicitUrl = Boolean((process.env.HIANIME_API_URL || '').trim());
  const effectiveTimeout = isExternalApiCoolingDown()
    ? 600
    : !hasExplicitUrl && baseUrl === DEFAULT_HIANIME_API_URL
      ? Math.min(timeoutMs, 650)
      : timeoutMs;
  const timer = setTimeout(() => controller.abort(), effectiveTimeout);
  try {
    const res = await fetch(`${baseUrl}${pathAndQuery}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': HIANIME_UA,
      },
      signal: controller.signal,
    });
    markExternalApiOnline();
    if (!res.ok) return null;
    const json = (await res.json().catch(() => null)) as T | null;
    return json;
  } catch (err) {
    const msg = String((err as Error)?.message || '');
    if (
      /ECONNREFUSED|ENOTFOUND|ECONNRESET|fetch failed|aborted|timeout/i.test(msg) ||
      (err as { name?: string })?.name === 'AbortError'
    ) {
      markExternalApiOffline(30_000);
    }
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function extractResponseData<T = unknown>(json: unknown): T | null {
  if (!json || typeof json !== 'object') return null;
  const record = json as Record<string, unknown>;
  if ('success' in record && record.success === false) return null;
  if ('data' in record && record.data !== undefined && record.data !== null) {
    return record.data as T;
  }
  return json as T;
}

function parseSearchCandidates(payload: unknown): HiAnimeSearchCandidate[] {
  const data = extractResponseData<Record<string, unknown> | unknown[]>(payload);
  if (!data) return [];
  const rawList = Array.isArray(data)
    ? data
    : Array.isArray(data.response)
      ? data.response
      : Array.isArray(data.animes)
        ? data.animes
        : Array.isArray(data.results)
          ? data.results
          : [];

  const out: HiAnimeSearchCandidate[] = [];
  for (const row of rawList) {
    if (!row || typeof row !== 'object') continue;
    const item = row as Record<string, unknown>;
    const id = String(item.id || item.slug || '').trim();
    const title = String(item.title || item.name || item.jname || '').trim();
    if (!id || !title) continue;
    const epsObj =
      item.episodes && typeof item.episodes === 'object'
        ? (item.episodes as Record<string, unknown>)
        : null;
    const epsCount = epsObj
      ? Number(epsObj.sub || epsObj.eps || epsObj.dub || 0)
      : Number(item.episodes || 0);
    out.push({
      id,
      title,
      alternativeTitle:
        typeof item.alternativeTitle === 'string' ? item.alternativeTitle : undefined,
      jname: typeof item.jname === 'string' ? item.jname : undefined,
      type: typeof item.type === 'string' ? item.type : undefined,
      episodesCount: Number.isFinite(epsCount) && epsCount > 0 ? epsCount : undefined,
    });
  }
  return out;
}

async function resolveExternalSeries(
  baseUrl: string,
  anilistId: string,
  meta: AniListTitleMeta
): Promise<HiAnimeSearchCandidate | null> {
  const cacheKey = `${baseUrl}:${anilistId || normalizeTitleText(meta.title)}`;
  const cached = hiAnimeMatchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.candidate;
  }

  const queries = Array.from(
    new Set([meta.englishTitle, meta.title, ...meta.synonyms].filter((s): s is string => Boolean(s && s.trim())))
  ).slice(0, 2);

  const collected = new Map<string, HiAnimeSearchCandidate>();
  const queryLists = await Promise.all(
    queries.map(async (q) => {
      if (isExternalApiCoolingDown()) return [] as HiAnimeSearchCandidate[];
      const paths = [
        `/api/v1/search?keyword=${encodeURIComponent(q)}`,
        `/api/v2/hianime/search?q=${encodeURIComponent(q)}`,
      ];
      for (const p of paths) {
        const json = await fetchExternalJson(baseUrl, p, 2400);
        if (json) {
          const items = parseSearchCandidates(json);
          if (items.length > 0) return items;
        }
        if (isExternalApiCoolingDown()) return [] as HiAnimeSearchCandidate[];
      }
      return [] as HiAnimeSearchCandidate[];
    })
  );
  for (const items of queryLists) {
    for (const cand of items) {
      if (!collected.has(cand.id)) {
        collected.set(cand.id, cand);
      }
    }
  }

  const targetList = [meta.title, meta.englishTitle, meta.nativeTitle, ...meta.synonyms].filter(
    (s): s is string => Boolean(s)
  );
  const wantMovie = meta.format === 'MOVIE';

  const scored = [...collected.values()]
    .map((cand) => {
      let score = Math.max(
        computeTitleScore(cand.title, targetList),
        computeTitleScore(cand.alternativeTitle || cand.jname || '', targetList)
      );
      const candType = String(cand.type || '').toUpperCase();
      if (wantMovie && candType.includes('MOVIE')) score += 0.12;
      if (!wantMovie && candType === 'TV') score += 0.08;
      if (wantMovie && candType === 'TV') score -= 0.18;
      if (!wantMovie && candType.includes('MOVIE')) score -= 0.12;
      if (meta.episodes && cand.episodesCount && Math.abs(meta.episodes - cand.episodesCount) <= 1) {
        score += 0.06;
      }
      return { cand, score };
    })
    .sort((a, b) => b.score - a.score);

  const winner = scored[0] && scored[0].score >= 0.55 ? scored[0].cand : null;
  if (hiAnimeMatchCache.size > 300) hiAnimeMatchCache.clear();
  hiAnimeMatchCache.set(cacheKey, {
    expiresAt: Date.now() + (winner ? 30 * 60_000 : 120_000),
    candidate: winner,
  });
  return winner;
}

async function fetchExternalEpisodes(
  baseUrl: string,
  hiAnimeId: string
): Promise<HiAnimeEpisodeItem[]> {
  const cacheKey = `${baseUrl}:${hiAnimeId}`;
  const cached = hiAnimeEpisodesCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.episodes;
  }

  const paths = [
    `/api/v1/episodes/${encodeURIComponent(hiAnimeId)}`,
    `/api/v2/hianime/anime/${encodeURIComponent(hiAnimeId)}/episodes`,
  ];

  let rawList: unknown[] = [];
  for (const p of paths) {
    const json = await fetchExternalJson(baseUrl, p, 4000);
    const data = extractResponseData<Record<string, unknown> | unknown[]>(json);
    if (Array.isArray(data)) {
      rawList = data;
      break;
    }
    if (data && typeof data === 'object') {
      const candidateArr = Array.isArray(data.episodes)
        ? data.episodes
        : Array.isArray(data.response)
          ? data.response
          : null;
      if (candidateArr) {
        rawList = candidateArr;
        break;
      }
    }
    if (isExternalApiCoolingDown()) break;
  }

  const episodes: HiAnimeEpisodeItem[] = [];
  for (const row of rawList) {
    if (!row || typeof row !== 'object') continue;
    const item = row as Record<string, unknown>;
    const id = String(item.id || item.episodeId || '').trim();
    const num = Number(item.episodeNumber ?? item.number ?? item.order ?? 0);
    if (!id || !Number.isFinite(num) || num <= 0) continue;
    episodes.push({
      id,
      episodeNumber: Math.floor(num),
      title: typeof item.title === 'string' ? item.title : undefined,
    });
  }

  if (episodes.length > 0) {
    if (hiAnimeEpisodesCache.size > 300) hiAnimeEpisodesCache.clear();
    hiAnimeEpisodesCache.set(cacheKey, {
      expiresAt: Date.now() + 10 * 60_000,
      episodes,
    });
  }
  return episodes;
}

function parseServerEntries(raw: unknown): HiAnimeServerEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: HiAnimeServerEntry[] = [];
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const item = row as Record<string, unknown>;
    const name = String(item.name || item.serverName || '').trim();
    if (!name) continue;
    out.push({
      id: typeof item.id === 'string' || typeof item.id === 'number' ? item.id : item.serverId as string | number | undefined,
      name,
    });
  }
  return out;
}

async function fetchExternalEpisodeServers(
  baseUrl: string,
  episodeId: string
): Promise<HiAnimeServersMap | null> {
  const cacheKey = `${baseUrl}:${episodeId}`;
  const cached = hiAnimeServersCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.servers;
  }

  const paths = [
    `/api/v1/servers?id=${encodeURIComponent(episodeId)}`,
    `/api/v2/hianime/episode/servers?animeEpisodeId=${encodeURIComponent(episodeId)}`,
  ];

  for (const p of paths) {
    const json = await fetchExternalJson(baseUrl, p, 3500);
    const data = extractResponseData<Record<string, unknown>>(json);
    if (data && typeof data === 'object') {
      const servers: HiAnimeServersMap = {
        sub: parseServerEntries(data.sub),
        dub: parseServerEntries(data.dub),
        raw: parseServerEntries(data.raw),
      };
      if (servers.sub.length > 0 || servers.dub.length > 0 || servers.raw.length > 0) {
        if (hiAnimeServersCache.size > 400) hiAnimeServersCache.clear();
        hiAnimeServersCache.set(cacheKey, {
          expiresAt: Date.now() + 5 * 60_000,
          servers,
        });
        return servers;
      }
    }
    if (isExternalApiCoolingDown()) return null;
  }
  return null;
}

function normalizeServerQueryName(name: string): string {
  const lower = String(name || '').trim().toLowerCase();
  if (!lower) return 'hd-1';
  if (lower.includes('hd-1') || lower === 'hd 1' || lower === 'vidstreaming') return 'hd-1';
  if (lower.includes('hd-2') || lower === 'hd 2' || lower === 'megacloud') return 'hd-2';
  if (lower.includes('hd-3') || lower === 'hd 3') return 'hd-3';
  return lower.replace(/\s+/g, '-');
}

function parseStreamResponsePayload(
  json: unknown
): {
  streamUrl: string;
  referer: string;
  subtitles: HiAnimeSubtitleTrack[];
  intro?: { start: number; end: number };
  outro?: { start: number; end: number };
} | null {
  const data = extractResponseData<Record<string, unknown>>(json);
  if (!data || typeof data !== 'object') return null;

  const linkObj =
    data.link && typeof data.link === 'object' ? (data.link as Record<string, unknown>) : null;
  const sourcesArr = Array.isArray(data.sources) ? data.sources : [];
  const firstSource =
    sourcesArr[0] && typeof sourcesArr[0] === 'object'
      ? (sourcesArr[0] as Record<string, unknown>)
      : null;

  const streamUrl = String(
    linkObj?.file ||
      linkObj?.url ||
      firstSource?.url ||
      firstSource?.file ||
      (typeof data.file === 'string' ? data.file : '') ||
      ''
  ).trim();

  if (!/^https?:\/\//i.test(streamUrl)) return null;

  const headersObj =
    data.headers && typeof data.headers === 'object'
      ? (data.headers as Record<string, unknown>)
      : null;
  const referer = String(
    headersObj?.Referer ||
      headersObj?.referer ||
      data.referer ||
      'https://megacloud.blog/'
  ).trim();

  const rawTracks = Array.isArray(data.tracks)
    ? data.tracks
    : Array.isArray(data.subtitles)
      ? data.subtitles
      : [];
  const subtitles: HiAnimeSubtitleTrack[] = [];
  const seenUrls = new Set<string>();
  for (const row of rawTracks) {
    if (!row || typeof row !== 'object') continue;
    const t = row as Record<string, unknown>;
    const kind = String(t.kind || '').toLowerCase();
    if (kind === 'thumbnails' || kind === 'metadata') continue;
    const subUrl = String(t.file || t.url || '').trim();
    if (!/^https?:\/\//i.test(subUrl) || seenUrls.has(subUrl)) continue;
    seenUrls.add(subUrl);
    const label = String(t.label || t.lang || t.language || 'English').trim();
    subtitles.push({
      lang: label || 'English',
      url: subUrl,
      referer,
    });
  }

  const parseCueRange = (val: unknown): { start: number; end: number } | undefined => {
    if (!val || typeof val !== 'object') return undefined;
    const r = val as Record<string, unknown>;
    const start = Number(r.start);
    const end = Number(r.end);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
      return { start, end };
    }
    return undefined;
  };

  return {
    streamUrl,
    referer,
    subtitles,
    intro: parseCueRange(data.intro),
    outro: parseCueRange(data.outro),
  };
}

export async function resolveExternalHiAnimeStream(params: {
  anilistId: string;
  episodeNumber: number;
  audioMode: 'sub' | 'dub';
  titleHint?: HiAnimeTitleHint;
}): Promise<HiAnimeResolvedExternalStream | null> {
  if (isExternalApiCoolingDown()) return null;

  const startedAt = Date.now();
  const baseUrl = getConfiguredHiAnimeApiBase();
  const meta = await fetchAniListTitlesForHiAnime(params.anilistId, params.titleHint);
  if (!meta) return null;

  const series = await resolveExternalSeries(baseUrl, params.anilistId, meta);
  if (!series) return null;

  const episodes = await fetchExternalEpisodes(baseUrl, series.id);
  const matchedEp =
    episodes.find((ep) => ep.episodeNumber === params.episodeNumber) ||
    (params.episodeNumber === 1 ? episodes[0] : undefined);
  if (!matchedEp) return null;

  const serverMap = await fetchExternalEpisodeServers(baseUrl, matchedEp.id);
  const hasSub = serverMap ? serverMap.sub.length > 0 : params.audioMode === 'sub';
  const hasDub = serverMap ? serverMap.dub.length > 0 : params.audioMode === 'dub';

  const preferredEntries =
    params.audioMode === 'dub'
      ? serverMap?.dub || []
      : serverMap?.sub.length
        ? serverMap.sub
        : serverMap?.raw || [];

  const serverCandidates = Array.from(
    new Set([
      ...preferredEntries.map((entry) => normalizeServerQueryName(entry.name)),
      'hd-1',
      'hd-2',
    ])
  ).slice(0, 3);

  const winner = await Promise.any(
    serverCandidates.map(async (srvName): Promise<HiAnimeResolvedExternalStream> => {
      const streamPaths = [
        `/api/v1/stream?id=${encodeURIComponent(matchedEp.id)}&server=${encodeURIComponent(srvName)}&type=${params.audioMode}`,
        `/api/v2/hianime/episode/sources?animeEpisodeId=${encodeURIComponent(matchedEp.id)}&server=${encodeURIComponent(srvName)}&category=${params.audioMode}`,
      ];
      for (const streamPath of streamPaths) {
        const json = await fetchExternalJson(baseUrl, streamPath, 4000);
        const parsed = parseStreamResponsePayload(json);
        if (parsed) {
          return {
            provider: 'hianime-api',
            apiBase: baseUrl,
            animeId: series.id,
            animeTitle: series.title,
            episodeId: matchedEp.id,
            serverName: srvName,
            audioMode: params.audioMode,
            streamUrl: parsed.streamUrl,
            referer: parsed.referer,
            subtitles: parsed.subtitles,
            intro: parsed.intro,
            outro: parsed.outro,
            hasSub,
            hasDub,
            latencyMs: Date.now() - startedAt,
          };
        }
        if (isExternalApiCoolingDown()) break;
      }
      throw new Error(`HiAnime external server ${srvName} unavailable`);
    })
  ).catch(() => null);

  return winner;
}

export async function checkExternalHiAnimeAudioAvailability(params: {
  anilistId: string;
  episodeNumber: number;
  titleHint?: HiAnimeTitleHint;
}): Promise<{ verified: boolean; hasSub: boolean; hasDub: boolean } | null> {
  if (isExternalApiCoolingDown()) return null;

  const baseUrl = getConfiguredHiAnimeApiBase();
  const meta = await fetchAniListTitlesForHiAnime(params.anilistId, params.titleHint);
  if (!meta) return null;

  const series = await resolveExternalSeries(baseUrl, params.anilistId, meta);
  if (!series) return null;

  const episodes = await fetchExternalEpisodes(baseUrl, series.id);
  const matchedEp =
    episodes.find((ep) => ep.episodeNumber === params.episodeNumber) ||
    (params.episodeNumber === 1 ? episodes[0] : undefined);
  if (!matchedEp) return null;

  const serverMap = await fetchExternalEpisodeServers(baseUrl, matchedEp.id);
  if (!serverMap) return null;

  const hasSub = serverMap.sub.length > 0 || serverMap.raw.length > 0;
  const hasDub = serverMap.dub.length > 0;
  return {
    verified: hasSub || hasDub,
    hasSub,
    hasDub,
  };
}
