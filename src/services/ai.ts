import { mapAniListMedia, type AniListMediaRaw } from '@/src/services/anilist';
import type { MediaTitle } from '@/src/types';
import { resolveApiUrl } from '@/src/utils/apiUrl';

export interface MoodSearchRecommendation {
  title: MediaTitle;
  reason: string;
  vibe: string;
}

export interface MoodSearchResult {
  moodSummary: string;
  recommendations: MoodSearchRecommendation[];
}

export type RecapSourceChoice = 'auto' | 'jikan' | 'anilist' | 'mal';
export type ResolvedRecapSource = 'jikan' | 'anilist' | 'mal';

export interface PreviousEpisodeRecapItem {
  number: number;
  title: string;
  synopsis?: string;
  aired?: string;
  filler?: boolean;
  recap?: boolean;
  source: ResolvedRecapSource;
}

export interface AnimeRecapData {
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
  previousEpisodes?: PreviousEpisodeRecapItem[];
  currentEpisodeInfo?: {
    number: number;
    title?: string;
    filler?: boolean;
    recap?: boolean;
  };
}

export interface EpisodeChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
}

const moodSearchClientCache = new Map<string, MoodSearchResult>();
const recapClientCache = new Map<string, AnimeRecapData>();

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const payload = (await res.json().catch(() => null)) as
    | (T & { error?: string })
    | null;
  if (!res.ok) {
    throw new Error(
      payload?.error || `AI request failed (${res.status}). Please try again.`
    );
  }
  if (!payload) {
    throw new Error('Empty response received from server.');
  }
  return payload as T;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  externalSignal?: AbortSignal,
  timeoutMs = 16000
): Promise<Response> {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError' && !externalSignal?.aborted) {
      throw new Error('Request timed out. Tap Try Again to retry.');
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function searchAnimeByMood(
  query: string,
  excludeTitles: string[] = [],
  signal?: AbortSignal
): Promise<MoodSearchResult> {
  const trimmed = query.trim();
  if (!trimmed) {
    throw new Error('Describe the mood or story vibe you want to watch.');
  }

  const cacheKey = `${trimmed.toLowerCase()}::${excludeTitles.slice(0, 5).join('|').toLowerCase()}`;
  const cached = moodSearchClientCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const res = await fetchWithTimeout(
    resolveApiUrl('/api/ai/mood-search'),
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        query: trimmed,
        excludeTitles: excludeTitles.slice(0, 12),
      }),
    },
    signal,
    32000
  );

  const data = await parseJsonOrThrow<{
    moodSummary: string;
    results: Array<{
      title: string;
      reason: string;
      vibe: string;
      media: AniListMediaRaw | null;
    }>;
  }>(res);

  const recommendations: MoodSearchRecommendation[] = [];
  const seenIds = new Set<string>();

  for (const row of data.results || []) {
    if (!row?.media || !row.media.id) continue;
    const mapped = mapAniListMedia(row.media, 'trending');
    if (seenIds.has(mapped.id)) continue;
    seenIds.add(mapped.id);
    recommendations.push({
      title: mapped,
      reason: row.reason || 'Matched to your mood prompt.',
      vibe: row.vibe || 'Curated Match',
    });
  }

  const formatted: MoodSearchResult = {
    moodSummary: data.moodSummary || trimmed,
    recommendations,
  };

  if (moodSearchClientCache.size > 40) moodSearchClientCache.clear();
  moodSearchClientCache.set(cacheKey, formatted);
  return formatted;
}

export async function fetchPreviouslyOnRecap(
  params: {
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
  },
  signal?: AbortSignal
): Promise<AnimeRecapData> {
  const watchedSecs = Math.max(0, Math.floor(params.watchedSeconds || 0));
  const totalSecs = Math.max(60, Math.floor(params.totalSeconds || 1440));
  const bucket =
    watchedSecs < 60
      ? 'start'
      : watchedSecs / totalSecs < 0.45
        ? 'early'
        : watchedSecs / totalSecs < 0.78
          ? 'halfway'
          : 'late';
  const sourceKey = params.preferredSource || 'auto';
  const cacheKey = `${params.animeId || params.animeTitle.toLowerCase()}::ep${params.episodeNumber}::${sourceKey}::${bucket}`;
  const cached = recapClientCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const res = await fetchWithTimeout(
    resolveApiUrl('/api/recap'),
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(params),
    },
    signal,
    18000
  );

  const data = await parseJsonOrThrow<AnimeRecapData>(res);

  const malId = data.resolvedMalId || params.malId;
  const needsClientJikan =
    typeof window !== 'undefined' &&
    Boolean(malId) &&
    params.episodeNumber > 1 &&
    (params.preferredSource === 'jikan' ||
      (!data.previousEpisodes?.some((ep) => ep.synopsis) && data.sourceUsed === 'jikan')) &&
    !data.previousEpisodes?.some((ep) => ep.source === 'jikan' && Boolean(ep.synopsis));

  if (needsClientJikan && malId) {
    try {
      const prevNum = params.episodeNumber - 1;
      const jikanRes = await fetchWithTimeout(
        `https://api.jikan.moe/v4/anime/${malId}/episodes/${prevNum}`,
        { headers: { Accept: 'application/json' } },
        signal,
        2400
      );
      if (jikanRes.ok) {
        const jJson = (await jikanRes.json().catch(() => null)) as {
          data?: {
            mal_id?: number;
            title?: string;
            synopsis?: string;
            aired?: string;
            filler?: boolean;
            recap?: boolean;
          };
        } | null;
        const epData = jJson?.data;
        if (epData && (epData.synopsis || epData.title)) {
          const cleanSyn = String(epData.synopsis || '')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          const epEntry: PreviousEpisodeRecapItem = {
            number: Number(epData.mal_id || prevNum),
            title: String(epData.title || `Episode ${prevNum}`).trim(),
            synopsis: cleanSyn || undefined,
            aired: epData.aired ? String(epData.aired).slice(0, 10) : undefined,
            filler: Boolean(epData.filler),
            recap: Boolean(epData.recap),
            source: 'jikan',
          };
          const mergedPrev = [
            ...(data.previousEpisodes || []).filter((p) => p.number !== epEntry.number),
            epEntry,
          ].sort((a, b) => a.number - b.number);
          data.previousEpisodes = mergedPrev;
          if (cleanSyn) {
            data.sourceUsed = 'jikan';
            data.sourceLabel = 'Jikan · MyAnimeList Episodes';
            data.sourceReason = `Synced Episode ${epEntry.number} synopsis directly from Jikan.`;
            data.recap = `Episode ${epEntry.number} ("${epEntry.title}"): ${cleanSyn}`;
            if (!data.availableSources.includes('jikan')) {
              data.availableSources = ['jikan', ...data.availableSources];
            }
          }
        }
      }
    } catch {
      // Keep server-resolved recap if client cannot reach Jikan
    }
  }

  if (recapClientCache.size > 60) recapClientCache.clear();
  recapClientCache.set(cacheKey, data);
  return data;
}

export async function sendEpisodeChatMessage(
  params: {
    animeId?: string;
    malId?: number;
    animeTitle: string;
    englishTitle?: string;
    genres?: string[];
    episodeNumber: number;
    episodeTitle?: string;
    totalEpisodes?: number;
    episodeSynopsis?: string;
    seriesSynopsis?: string;
    messages: Array<{ role: 'user' | 'model'; text: string }>;
  },
  signal?: AbortSignal
): Promise<string> {
  const res = await fetchWithTimeout(
    resolveApiUrl('/api/ai/episode-chat'),
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(params),
    },
    signal,
    32000
  );

  const data = await parseJsonOrThrow<{ reply: string }>(res);
  return data.reply;
}
