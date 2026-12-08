import type {
  ContentCategory,
  Episode,
  MalEntryStatus,
  MalSyncedEntry,
  MalViewerAccount,
  MediaTitle,
} from '@/src/types';
import { resolveApiUrl } from '@/src/utils/apiUrl';

export const MAL_SESSION_STORAGE_KEY = 'mal_session_token';

export class MalAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MalAuthError';
  }
}

export interface MalAuthUrlResponse {
  configured: boolean;
  state?: string;
  url?: string;
  redirectUri?: string;
  message?: string;
}

export interface MalAuthStatusResponse {
  status: 'pending' | 'success' | 'error' | 'expired';
  sessionToken?: string;
  viewer?: MalViewerAccount;
  error?: string;
}

interface RawMalListItem {
  node: {
    id: number;
    title: string;
    main_picture?: {
      medium?: string;
      large?: string;
    };
    alternative_titles?: {
      en?: string;
      ja?: string;
    };
    mean?: number;
    num_episodes?: number;
    media_type?: string;
    synopsis?: string;
    genres?: { id: number; name: string }[];
    start_season?: { year?: number; season?: string };
  };
  list_status?: {
    status?: MalEntryStatus;
    score?: number;
    num_episodes_watched?: number;
    updated_at?: string;
  };
}

function mapMalMediaType(mediaType?: string): ContentCategory {
  if (mediaType === 'movie') return 'Movie';
  return 'Series';
}

function mapMalEntryToMediaTitle(item: RawMalListItem): MalSyncedEntry {
  const { node, list_status } = item;
  const category = mapMalMediaType(node.media_type);
  const totalEps =
    category === 'Movie'
      ? 1
      : node.num_episodes && node.num_episodes > 0
        ? node.num_episodes
        : Math.max(12, list_status?.num_episodes_watched || 12);
  const poster = node.main_picture?.large || node.main_picture?.medium || '';
  const synopsis =
    typeof node.synopsis === 'string' && node.synopsis.trim()
      ? node.synopsis.trim()
      : 'Synced from your MyAnimeList library.';
  const titleId = `mal-${node.id}`;

  const episodes: Episode[] = Array.from({ length: totalEps }, (_, idx) => ({
    id: `${titleId}-s1-e${idx + 1}`,
    season: 1,
    number: idx + 1,
    title:
      category === 'Movie'
        ? node.alternative_titles?.en || node.title
        : `Episode ${idx + 1}`,
    durationMinutes: category === 'Movie' ? 110 : 24,
    synopsis,
    thumbnail: '',
  }));

  const media: MediaTitle = {
    id: titleId,
    malId: node.id,
    title: node.title || 'Untitled Anime',
    englishTitle:
      node.alternative_titles?.en && node.alternative_titles.en !== node.title
        ? node.alternative_titles.en
        : undefined,
    category,
    rating: typeof node.mean === 'number' && node.mean > 0 ? node.mean.toFixed(1) : 'N/A',
    year: node.start_season?.year || new Date().getFullYear(),
    seasonsCount: 1,
    episodesCount: category === 'Movie' ? 1 : node.num_episodes || 0,
    hasUnknownEpisodeCount: category !== 'Movie' && (!node.num_episodes || node.num_episodes === 0),
    genres:
      node.genres && node.genres.length > 0
        ? node.genres.map((g) => g.name).slice(0, 4)
        : ['Anime'],
    synopsis,
    poster,
    coverExtraLarge: poster || undefined,
    backdrop: poster,
    section: 'top-picks',
    episodes,
  };

  return {
    malId: node.id,
    status: list_status?.status || 'watching',
    progress: Number(list_status?.num_episodes_watched) || 0,
    score: Number(list_status?.score) || 0,
    updatedAt: list_status?.updated_at || new Date().toISOString(),
    media,
  };
}

export async function fetchMalAuthUrl(signal?: AbortSignal): Promise<MalAuthUrlResponse> {
  const res = await fetch(resolveApiUrl('/api/auth/mal/url'), { signal });
  if (!res.ok) {
    throw new Error(`Unable to start MyAnimeList sign-in (${res.status})`);
  }
  return (await res.json()) as MalAuthUrlResponse;
}

export async function fetchMalAuthStatus(
  state: string,
  signal?: AbortSignal
): Promise<MalAuthStatusResponse> {
  const res = await fetch(resolveApiUrl(`/api/auth/mal/status?state=${encodeURIComponent(state)}`), {
    credentials: 'include',
    signal,
  });
  if (!res.ok) {
    return { status: 'pending' };
  }
  return (await res.json()) as MalAuthStatusResponse;
}

export async function loginMalWithUsername(
  username: string,
  signal?: AbortSignal
): Promise<{ viewer: MalViewerAccount; entries: MalSyncedEntry[] }> {
  const res = await fetch(resolveApiUrl('/api/mal/login'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    credentials: 'include',
    body: JSON.stringify({ username }),
    signal,
  });

  const json = (await res.json().catch(() => null)) as {
    sessionToken?: string;
    viewer?: MalViewerAccount;
    items?: RawMalListItem[];
    error?: string;
  } | null;

  if (!res.ok || !json?.viewer) {
    throw new Error(json?.error || `Unable to sign in with MyAnimeList (${res.status})`);
  }

  return {
    viewer: {
      ...json.viewer,
      sessionToken: json.sessionToken,
    },
    entries: Array.isArray(json.items) ? json.items.map(mapMalEntryToMediaTitle) : [],
  };
}

export async function fetchMalSessionAndList(
  sessionToken?: string | null,
  signal?: AbortSignal
): Promise<{ viewer: MalViewerAccount; entries: MalSyncedEntry[] }> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (sessionToken) {
    headers.Authorization = `Bearer ${sessionToken}`;
  }
  const res = await fetch(resolveApiUrl('/api/sync/mal/animelist'), {
    headers,
    credentials: 'include',
    signal,
  });

  if (res.status === 401 || res.status === 403) {
    throw new MalAuthError('MyAnimeList session expired or not signed in.');
  }
  if (!res.ok) {
    const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(errBody?.error || `Failed to load MyAnimeList (${res.status})`);
  }

  const json = (await res.json()) as {
    viewer: MalViewerAccount;
    items: RawMalListItem[];
  };

  return {
    viewer: {
      ...json.viewer,
      sessionToken: sessionToken || json.viewer.sessionToken,
    },
    entries: Array.isArray(json.items) ? json.items.map(mapMalEntryToMediaTitle) : [],
  };
}

export async function syncEpisodeToMal(
  malId: number,
  episodeNumber: number,
  completed = false,
  sessionToken?: string | null
): Promise<boolean> {
  if (!Number.isFinite(malId) || malId < 1 || !Number.isFinite(episodeNumber) || episodeNumber < 0) {
    return false;
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (sessionToken) {
    headers.Authorization = `Bearer ${sessionToken}`;
  }
  const res = await fetch(resolveApiUrl('/api/sync/mal/progress'), {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify({ malId, episodeNumber, completed }),
  });
  return res.ok;
}

export async function logoutMalSession(sessionToken?: string | null): Promise<void> {
  const headers: Record<string, string> = {};
  if (sessionToken) {
    headers.Authorization = `Bearer ${sessionToken}`;
  }
  await fetch(resolveApiUrl('/api/auth/mal/logout'), {
    method: 'POST',
    headers,
    credentials: 'include',
  }).catch(() => {});
}

/**
 * Extracts completed episode IDs (`1..entry.progress`) from synced MAL entries
 * so episode badges and progress indicators match MyAnimeList immediately.
 */
export function extractWatchedEpisodeIdsFromMal(entries: MalSyncedEntry[]): string[] {
  const watchedIds: string[] = [];
  for (const entry of entries) {
    const epCap =
      entry.media.episodes.length > 0
        ? entry.media.episodes.length
        : entry.media.episodesCount > 0
          ? entry.media.episodesCount
          : entry.progress;
    const completedCount =
      entry.status === 'completed' && epCap > 0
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
 * Merges active MyAnimeList watching/on_hold entries into Continue Watching cards,
 * preserving existing local resume timestamps when the episode matches or exceeds.
 */
export function mergeMalProgressIntoContinueWatching<
  T extends {
    titleId: string;
    episodeId: string;
    season: number;
    episodeNumber: number;
    totalEpisodes?: number;
    episodeTitle: string;
    seriesTitle: string;
    poster: string;
    watchedSeconds: number;
    totalSeconds: number;
  },
>(entries: MalSyncedEntry[], existingItems: T[]): T[] {
  const activeEntries = entries
    .filter(
      (entry) =>
        entry.status === 'watching' || (entry.status === 'on_hold' && entry.progress > 0)
    )
    .sort((a, b) => {
      const aWatching = a.status === 'watching' ? 1 : 0;
      const bWatching = b.status === 'watching' ? 1 : 0;
      if (aWatching !== bWatching) return bWatching - aWatching;
      return Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || '');
    });

  if (activeEntries.length === 0) {
    return existingItems;
  }

  const existingByTitleId = new Map(existingItems.map((item) => [item.titleId, item]));
  const syncedCards: T[] = [];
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
    const totalSeconds = Math.max(60, (epObj?.durationMinutes || 24) * 60);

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
    } as T);
  }

  const remainingLocal = existingItems.filter((item) => !seenTitleIds.has(item.titleId));
  return [...syncedCards, ...remainingLocal].slice(0, 10);
}

