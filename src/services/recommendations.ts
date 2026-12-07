import type { ContentCategory, Episode, MediaTitle } from '@/src/types';

export interface RelatedMediaRecommendation extends MediaTitle {
  relationLabel?: string;
  matchScore?: number;
}

const ANILIST_ENDPOINT = 'https://graphql.anilist.co';
const JIKAN_API_BASE = 'https://api.jikan.moe/v4';

const relatedCache = new Map<
  string,
  { expiresAt: number; items: RelatedMediaRecommendation[] }
>();

const RELATION_LABELS: Record<string, string> = {
  SEQUEL: 'Sequel',
  PREQUEL: 'Prequel',
  PARENT: 'Main Story',
  SIDE_STORY: 'Side Story',
  SPIN_OFF: 'Spin-off',
  ALTERNATIVE: 'Alternative',
  SUMMARY: 'Summary',
  COMPILATION: 'Compilation',
  CHARACTER: 'Crossover',
  OTHER: 'Related',
};

const RELATION_WEIGHTS: Record<string, number> = {
  SEQUEL: 120,
  PREQUEL: 115,
  PARENT: 105,
  SIDE_STORY: 95,
  SPIN_OFF: 90,
  ALTERNATIVE: 85,
  SUMMARY: 65,
  COMPILATION: 65,
  CHARACTER: 55,
  OTHER: 50,
};

function cleanSynopsis(raw?: string | null): string {
  if (!raw) return 'Explore similar anime recommended for fans of this title.';
  return raw
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function mapFormatToCategory(format?: string | null): ContentCategory {
  if (format === 'MOVIE') return 'Movie';
  return 'Series';
}

function normalizeTitleTokens(title: string): string[] {
  return String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 3 && !['the', 'and', 'for', 'with', 'season', 'part'].includes(tok));
}

function extractNumericAniListId(target: MediaTitle): number | null {
  const match = String(target.id || '').match(/^(?:anilist-)?(\d+)$/i);
  if (match) return Number(match[1]);
  return null;
}

function buildFallbackEpisodesForTitle(
  id: string,
  count: number,
  poster: string,
  backdrop: string,
  duration = 24
): Episode[] {
  const safeCount = Math.max(1, Math.min(2000, count || 12));
  const list: Episode[] = [];
  for (let ep = 1; ep <= Math.min(safeCount, 50); ep += 1) {
    list.push({
      id: `${id}-s1-e${ep}`,
      season: 1,
      number: ep,
      title: `Episode ${ep}`,
      durationMinutes: duration > 0 ? duration : 24,
      synopsis: '',
      thumbnail: backdrop || poster,
      fileSizeMb: 320,
    });
  }
  return list;
}

interface RawAniListNode {
  id: number;
  idMal?: number | null;
  type?: string | null;
  format?: string | null;
  status?: string | null;
  title?: { romaji?: string | null; english?: string | null } | null;
  coverImage?: { extraLarge?: string | null; large?: string | null } | null;
  bannerImage?: string | null;
  averageScore?: number | null;
  popularity?: number | null;
  genres?: string[] | null;
  startDate?: { year?: number | null } | null;
  description?: string | null;
  episodes?: number | null;
  duration?: number | null;
  countryOfOrigin?: string | null;
  synonyms?: string[] | null;
}

function mapRawNodeToMediaTitle(
  node: RawAniListNode,
  relationLabel?: string
): RelatedMediaRecommendation | null {
  if (!node || !node.id || (node.type && node.type !== 'ANIME')) return null;
  if (node.format === 'MUSIC' || node.status === 'NOT_YET_RELEASED') return null;
  const poster = node.coverImage?.extraLarge || node.coverImage?.large || '';
  if (!poster) return null;
  const backdrop = node.bannerImage || poster;
  const category = mapFormatToCategory(node.format);
  const realEpCount = category === 'Movie' ? 1 : node.episodes && node.episodes > 0 ? node.episodes : 0;
  const id = `anilist-${node.id}`;
  const rating =
    typeof node.averageScore === 'number' && node.averageScore > 0
      ? (node.averageScore / 10).toFixed(1)
      : 'N/A';
  const titleText = node.title?.english || node.title?.romaji || `Anime #${node.id}`;
  const romajiAlt =
    node.title?.romaji && node.title.romaji !== titleText ? node.title.romaji : undefined;
  return {
    id,
    malId: typeof node.idMal === 'number' && node.idMal > 0 ? node.idMal : undefined,
    title: titleText,
    englishTitle: romajiAlt,
    year: node.startDate?.year && node.startDate.year > 1900 ? node.startDate.year : 0,
    rating,
    category,
    seasonsCount: 1,
    episodesCount: realEpCount,
    hasUnknownEpisodeCount: category !== 'Movie' && realEpCount === 0,
    section: 'top-picks',
    genres: (node.genres && node.genres.length > 0 ? node.genres : ['Anime']).slice(0, 4),
    synopsis: cleanSynopsis(node.description),
    poster,
    coverExtraLarge: node.coverImage?.extraLarge || undefined,
    backdrop,
    popularity: typeof node.popularity === 'number' ? node.popularity : undefined,
    countryOfOrigin: node.countryOfOrigin || undefined,
    synonyms: Array.isArray(node.synonyms) ? node.synonyms.filter(Boolean) : undefined,
    episodes: buildFallbackEpisodesForTitle(id, realEpCount || 1, poster, backdrop, node.duration || 24),
    isLiveAniList: true,
    ...(relationLabel ? { relationLabel } : {}),
  };
}

/**
 * Ranks local catalog titles by genuine similarity to `target`:
 * shared genres, shared franchise/title words, matching category, year proximity, and rating.
 */
export function computeSimilarTitles(
  target: MediaTitle,
  pool: MediaTitle[],
  limit = 12
): RelatedMediaRecommendation[] {
  if (!target || !Array.isArray(pool) || pool.length === 0) return [];
  const targetGenres = new Set(
    (target.genres || []).map((g) => String(g).trim().toLowerCase()).filter(Boolean)
  );
  const targetTokens = new Set([
    ...normalizeTitleTokens(target.title),
    ...normalizeTitleTokens(target.englishTitle || ''),
  ]);
  const targetYear = Number(target.year) || new Date().getFullYear();

  const scored: RelatedMediaRecommendation[] = [];
  const seen = new Set<string>([target.id]);

  for (const item of pool) {
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);

    let score = 0;
    const itemGenres = (item.genres || []).map((g) => String(g).trim().toLowerCase());
    let sharedGenres = 0;
    for (const g of itemGenres) {
      if (targetGenres.has(g)) sharedGenres += 1;
    }
    score += sharedGenres * 24;

    const itemTokens = new Set([
      ...normalizeTitleTokens(item.title),
      ...normalizeTitleTokens(item.englishTitle || ''),
    ]);
    let sharedTokens = 0;
    for (const tok of itemTokens) {
      if (targetTokens.has(tok)) sharedTokens += 1;
    }
    score += Math.min(3, sharedTokens) * 30;

    if (item.category === target.category) {
      score += 8;
    }
    if (
      target.countryOfOrigin &&
      item.countryOfOrigin &&
      item.countryOfOrigin === target.countryOfOrigin
    ) {
      score += 5;
    }
    const yearDiff = Math.abs((Number(item.year) || targetYear) - targetYear);
    if (yearDiff <= 2) score += 6;
    else if (yearDiff <= 5) score += 3;

    const numericRating = parseFloat(item.rating);
    if (Number.isFinite(numericRating)) {
      score += Math.min(10, numericRating) * 0.8;
    }

    if (sharedGenres === 0 && sharedTokens === 0) {
      score -= 10;
    }

    scored.push({
      ...item,
      matchScore: Math.round(score),
    });
  }

  scored.sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0));
  return scored.slice(0, limit);
}

const RELATED_QUERY = `
  query ($id: Int, $idMal: Int, $search: String) {
    Media(id: $id, idMal: $idMal, search: $search, type: ANIME) {
      id
      relations {
        edges {
          relationType(version: 2)
          node {
            id
            idMal
            type
            format
            status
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
            countryOfOrigin
            synonyms
            startDate {
              year
            }
            description(asHtml: false)
            episodes
            duration
          }
        }
      }
      recommendations(sort: RATING_DESC, perPage: 16) {
        nodes {
          rating
          mediaRecommendation {
            id
            idMal
            type
            format
            status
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
            countryOfOrigin
            synonyms
            startDate {
              year
            }
            description(asHtml: false)
            episodes
            duration
          }
        }
      }
    }
  }
`;

export async function fetchRelatedAnimeRecommendations(
  target: MediaTitle,
  localPool: MediaTitle[],
  signal?: AbortSignal,
  limit = 12
): Promise<RelatedMediaRecommendation[]> {
  const cacheKey = target.id;
  const cached = relatedCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.items;
  }

  const localById = new Map<string, MediaTitle>();
  for (const item of localPool) {
    if (item?.id) localById.set(item.id, item);
  }

  const aniListId = extractNumericAniListId(target);
  const malId =
    target.malId ||
    (() => {
      const m = String(target.id || '').match(/^mal-(\d+)$/i);
      return m ? Number(m[1]) : null;
    })();

  const variables: Record<string, unknown> = {};
  if (aniListId) {
    variables.id = aniListId;
  } else if (malId) {
    variables.idMal = malId;
  } else {
    variables.search = target.englishTitle || target.title;
  }

  const merged = new Map<string, RelatedMediaRecommendation>();
  const addCandidate = (candidate: RelatedMediaRecommendation, weight: number) => {
    if (!candidate || candidate.id === target.id) return;
    const localMatch = localById.get(candidate.id);
    const mergedItem: RelatedMediaRecommendation = localMatch
      ? {
          ...localMatch,
          relationLabel: candidate.relationLabel || undefined,
          matchScore: weight,
        }
      : {
          ...candidate,
          matchScore: weight,
        };
    const existing = merged.get(mergedItem.id);
    if (!existing || (mergedItem.matchScore ?? 0) > (existing.matchScore ?? 0)) {
      merged.set(mergedItem.id, mergedItem);
    }
  };

  try {
    const res = await fetch(ANILIST_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query: RELATED_QUERY, variables }),
      signal,
    });
    if (res.ok) {
      const json = (await res.json()) as {
        data?: {
          Media?: {
            relations?: {
              edges?: Array<{
                relationType?: string | null;
                node?: RawAniListNode | null;
              }> | null;
            } | null;
            recommendations?: {
              nodes?: Array<{
                rating?: number | null;
                mediaRecommendation?: RawAniListNode | null;
              }> | null;
            } | null;
          } | null;
        };
      };

      const media = json.data?.Media;
      const relationEdges = media?.relations?.edges || [];
      for (const edge of relationEdges) {
        if (!edge?.node) continue;
        const relType = String(edge.relationType || 'OTHER').toUpperCase();
        const label = RELATION_LABELS[relType] || 'Related';
        const mapped = mapRawNodeToMediaTitle(edge.node, label);
        if (mapped) {
          addCandidate(mapped, RELATION_WEIGHTS[relType] ?? 50);
        }
      }

      const recNodes = media?.recommendations?.nodes || [];
      recNodes.forEach((rec, idx) => {
        if (!rec?.mediaRecommendation) return;
        const mapped = mapRawNodeToMediaTitle(rec.mediaRecommendation, 'Recommended');
        if (mapped) {
          const score = 75 + Math.max(0, 16 - idx) + Math.min(20, (rec.rating || 0) * 0.25);
          addCandidate(mapped, score);
        }
      });
    }
  } catch {
    // Fall through cleanly to Jikan or local similarity fallback
  }

  // Jikan / MAL recommendation fallback when AniList returned too few items
  if (merged.size < 4 && malId) {
    try {
      const jikanRes = await fetch(`${JIKAN_API_BASE}/anime/${malId}/recommendations`, {
        headers: { Accept: 'application/json' },
        signal,
      });
      if (jikanRes.ok) {
        const jikanJson = (await jikanRes.json()) as {
          data?: Array<{
            entry?: {
              mal_id?: number;
              title?: string;
              images?: { jpg?: { large_image_url?: string; image_url?: string } };
            };
            votes?: number;
          }>;
        };
        const list = Array.isArray(jikanJson.data) ? jikanJson.data.slice(0, 12) : [];
        list.forEach((item, idx) => {
          const entry = item.entry;
          if (!entry?.mal_id || !entry?.title) return;
          const poster =
            entry.images?.jpg?.large_image_url || entry.images?.jpg?.image_url || '';
          if (!poster) return;
          const id = `mal-${entry.mal_id}`;
          addCandidate(
            {
              id,
              malId: entry.mal_id,
              title: entry.title,
              year: target.year,
              rating: '8.0',
              category: target.category,
              seasonsCount: 1,
              episodesCount: 12,
              section: 'top-picks',
              genres: target.genres.slice(0, 3),
              synopsis: 'Recommended by MyAnimeList viewers.',
              poster,
              backdrop: poster,
              episodes: buildFallbackEpisodesForTitle(id, 12, poster, poster),
              relationLabel: 'Recommended',
            },
            70 - idx
          );
        });
      }
    } catch {
      // Ignore Jikan error
    }
  }

  // Blend in top local genre/franchise matches so list is always rich and relevant
  const localSimilar = computeSimilarTitles(target, localPool, limit);
  for (const item of localSimilar) {
    if (!merged.has(item.id)) {
      addCandidate(item, item.matchScore ?? 10);
    }
  }

  const finalResults = Array.from(merged.values())
    .sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0))
    .slice(0, limit);

  if (finalResults.length > 0) {
    relatedCache.set(cacheKey, {
      expiresAt: Date.now() + 15 * 60_000,
      items: finalResults,
    });
  }

  return finalResults;
}
