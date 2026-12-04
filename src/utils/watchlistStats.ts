import type {
  AniListSyncedEntry,
  ContinueWatchingItem,
  MalSyncedEntry,
  MediaTitle,
} from '@/src/types';

export type WatchlistBucket =
  | 'watching'
  | 'completed'
  | 'planning'
  | 'paused'
  | 'dropped';

export interface WatchlistStatsSummary {
  totalAnime: number;
  watchingCount: number;
  completedCount: number;
  planToWatchCount: number;
  pausedOrDroppedCount: number;
  episodesWatched: number;
  estimatedHoursWatched: number;
  meanScore: string | null;
  topGenres: Array<{ genre: string; count: number }>;
  sourcesLabel: string;
}

function normalizeTitleKey(raw?: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function extractTitleIdFromEpisodeId(epId: string): string {
  const match = epId.match(/^(.+?)-(?:s\d+-e\d+|ep-\d+|e\d+)$/i);
  if (match && match[1]) return match[1];
  const lastDash = epId.lastIndexOf('-');
  return lastDash > 0 ? epId.slice(0, lastDash) : epId;
}

export function computeWatchlistStats(params: {
  aniListEntries: AniListSyncedEntry[];
  malEntries: MalSyncedEntry[];
  myListIds: string[];
  continueWatching: ContinueWatchingItem[];
  watchedEpisodeIds: string[];
  savedTitleLookup: Record<string, MediaTitle>;
  catalogTitles: MediaTitle[];
}): WatchlistStatsSummary {
  const catalogById = new Map<string, MediaTitle>();
  for (const t of params.catalogTitles) {
    catalogById.set(t.id, t);
  }
  for (const [id, t] of Object.entries(params.savedTitleLookup)) {
    if (!catalogById.has(id)) {
      catalogById.set(id, t);
    }
  }

  interface MergedRecord {
    bucket: WatchlistBucket;
    episodesWatched: number;
    score: number;
    genres: string[];
  }

  const recordsByKey = new Map<string, MergedRecord>();

  const resolveKey = (media: {
    id: string;
    malId?: number;
    title?: string;
    englishTitle?: string;
  }): string => {
    if (media.malId && media.malId > 0) return `mal:${media.malId}`;
    const malMatch = media.id.match(/^mal-(\d+)$/i);
    if (malMatch) return `mal:${malMatch[1]}`;
    const titleKey = normalizeTitleKey(media.englishTitle || media.title);
    if (titleKey) return `t:${titleKey}`;
    return `id:${media.id}`;
  };

  const upsert = (
    key: string,
    bucket: WatchlistBucket,
    episodes: number,
    score: number,
    genres: string[]
  ) => {
    const existing = recordsByKey.get(key);
    if (!existing) {
      recordsByKey.set(key, {
        bucket,
        episodesWatched: Math.max(0, episodes),
        score: score > 0 ? score : 0,
        genres: genres.filter((g) => g && g !== 'Anime'),
      });
      return;
    }

    const priority: Record<WatchlistBucket, number> = {
      watching: 5,
      completed: 4,
      paused: 3,
      planning: 2,
      dropped: 1,
    };
    const nextBucket =
      priority[bucket] > priority[existing.bucket] ? bucket : existing.bucket;

    recordsByKey.set(key, {
      bucket: nextBucket,
      episodesWatched: Math.max(existing.episodesWatched, Math.max(0, episodes)),
      score: existing.score > 0 ? existing.score : score > 0 ? score : 0,
      genres: existing.genres.length > 0 ? existing.genres : genres.filter((g) => g && g !== 'Anime'),
    });
  };

  // 1. AniList synced entries
  for (const entry of params.aniListEntries) {
    let bucket: WatchlistBucket = 'planning';
    if (entry.status === 'CURRENT' || entry.status === 'REPEATING') bucket = 'watching';
    else if (entry.status === 'COMPLETED') bucket = 'completed';
    else if (entry.status === 'PAUSED') bucket = 'paused';
    else if (entry.status === 'DROPPED') bucket = 'dropped';

    const normalizedScore =
      entry.score > 10 ? entry.score / 10 : entry.score;
    upsert(
      resolveKey(entry.media),
      bucket,
      entry.progress || 0,
      normalizedScore,
      entry.media.genres || []
    );
  }

  // 2. MyAnimeList synced entries
  for (const entry of params.malEntries) {
    let bucket: WatchlistBucket = 'planning';
    if (entry.status === 'watching') bucket = 'watching';
    else if (entry.status === 'completed') bucket = 'completed';
    else if (entry.status === 'on_hold') bucket = 'paused';
    else if (entry.status === 'dropped') bucket = 'dropped';

    upsert(
      resolveKey(entry.media),
      bucket,
      entry.progress || 0,
      entry.score || 0,
      entry.media.genres || []
    );
  }

  // 3. Local watched episode counts grouped by title
  const localWatchedCountByTitle = new Map<string, number>();
  for (const epId of params.watchedEpisodeIds) {
    const titleId = extractTitleIdFromEpisodeId(epId);
    localWatchedCountByTitle.set(
      titleId,
      (localWatchedCountByTitle.get(titleId) || 0) + 1
    );
  }

  // 4. Local Continue Watching
  for (const cw of params.continueWatching) {
    const meta = catalogById.get(cw.titleId);
    const localCount = localWatchedCountByTitle.get(cw.titleId) || 0;
    const estProgress = Math.max(
      localCount,
      cw.watchedSeconds >= (cw.totalSeconds || 1440) * 0.8
        ? cw.episodeNumber
        : Math.max(0, cw.episodeNumber - 1)
    );
    const isFinished =
      Boolean(cw.totalEpisodes && cw.totalEpisodes > 0 && estProgress >= cw.totalEpisodes);

    upsert(
      resolveKey({
        id: cw.titleId,
        malId: meta?.malId,
        title: meta?.title || cw.seriesTitle,
        englishTitle: meta?.englishTitle,
      }),
      isFinished ? 'completed' : 'watching',
      estProgress,
      0,
      meta?.genres || []
    );
  }

  // 5. Local My List
  for (const tid of params.myListIds) {
    const meta = catalogById.get(tid);
    const localCount = localWatchedCountByTitle.get(tid) || 0;
    const isFinished = Boolean(
      meta && meta.episodesCount > 0 && localCount >= meta.episodesCount
    );
    const bucket: WatchlistBucket =
      isFinished ? 'completed' : localCount > 0 ? 'watching' : 'planning';

    upsert(
      resolveKey({
        id: tid,
        malId: meta?.malId,
        title: meta?.title,
        englishTitle: meta?.englishTitle,
      }),
      bucket,
      localCount,
      0,
      meta?.genres || []
    );
  }

  // 6. Watched episodes for shows not in My List or Continue Watching
  for (const [tid, count] of localWatchedCountByTitle.entries()) {
    const meta = catalogById.get(tid);
    const key = resolveKey({
      id: tid,
      malId: meta?.malId,
      title: meta?.title,
      englishTitle: meta?.englishTitle,
    });
    if (!recordsByKey.has(key)) {
      const isFinished = Boolean(
        meta && meta.episodesCount > 0 && count >= meta.episodesCount
      );
      upsert(
        key,
        isFinished ? 'completed' : 'watching',
        count,
        0,
        meta?.genres || []
      );
    }
  }

  let watchingCount = 0;
  let completedCount = 0;
  let planToWatchCount = 0;
  let pausedOrDroppedCount = 0;
  let episodesWatched = 0;
  let scoreSum = 0;
  let scoredCount = 0;
  const genreCounts = new Map<string, number>();

  for (const rec of recordsByKey.values()) {
    if (rec.bucket === 'watching') watchingCount += 1;
    else if (rec.bucket === 'completed') completedCount += 1;
    else if (rec.bucket === 'planning') planToWatchCount += 1;
    else pausedOrDroppedCount += 1;

    episodesWatched += rec.episodesWatched;
    if (rec.score > 0) {
      scoreSum += rec.score;
      scoredCount += 1;
    }
    for (const g of rec.genres) {
      genreCounts.set(g, (genreCounts.get(g) || 0) + 1);
    }
  }

  const topGenres = Array.from(genreCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([genre, count]) => ({ genre, count }));

  const activeSources: string[] = [];
  if (params.aniListEntries.length > 0) activeSources.push('AniList');
  if (params.malEntries.length > 0) activeSources.push('MyAnimeList');
  if (
    params.myListIds.length > 0 ||
    params.continueWatching.length > 0 ||
    params.watchedEpisodeIds.length > 0
  ) {
    activeSources.push('Local');
  }

  return {
    totalAnime: recordsByKey.size,
    watchingCount,
    completedCount,
    planToWatchCount,
    pausedOrDroppedCount,
    episodesWatched,
    estimatedHoursWatched: Math.round(((episodesWatched * 24) / 60) * 10) / 10,
    meanScore: scoredCount > 0 ? (scoreSum / scoredCount).toFixed(1) : null,
    topGenres,
    sourcesLabel: activeSources.length > 0 ? activeSources.join(' · ') : 'Watchlist Ready',
  };
}
