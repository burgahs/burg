import type { MediaTitle } from '@/src/types';

export interface FuzzyScoredTitle {
  item: MediaTitle;
  score: number;
}

export function levenshtein(a: string, b: string): number {
  const s1 = a.toLowerCase();
  const s2 = b.toLowerCase();
  const m = s1.length;
  const n = s2.length;
  if (!m) return n;
  if (!n) return m;

  const d: number[][] = Array.from({ length: m + 1 }, (_, i) => [i]);
  for (let j = 0; j <= n; j++) {
    d[0][j] = j;
  }

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
    }
  }

  return d[m][n];
}

export interface TitleAutoSuggestion {
  title: string;
  subtitle?: string;
  item?: MediaTitle;
  score: number;
}

const POPULAR_ANIME_SEED_SUGGESTIONS: string[] = [
  'Naruto',
  'Naruto: Shippuden',
  'Neon Genesis Evangelion',
  'Noragami',
  'No Game No Life',
  'Nisekoi',
  'One Piece',
  'One-Punch Man',
  'Attack on Titan',
  'Demon Slayer: Kimetsu no Yaiba',
  'Death Note',
  'Dragon Ball Z',
  'Dragon Ball Super',
  'Jujutsu Kaisen',
  'Bleach',
  'Solo Leveling',
  'Chainsaw Man',
  'Spy x Family',
  'My Hero Academia',
  'Fullmetal Alchemist: Brotherhood',
  'Hunter x Hunter',
  'Tokyo Ghoul',
  'Vinland Saga',
  'Frieren: Beyond Journey’s End',
  'Black Clover',
  'Blue Lock',
  'Steins;Gate',
  'Code Geass',
  'Cowboy Bebop',
  'Mob Psycho 100',
  'Haikyu!!',
  'Re:ZERO -Starting Life in Another World-',
  'Sword Art Online',
  'Mushoku Tensei: Jobless Reincarnation',
  'Overlord',
  'Konosuba',
  'Kaguya-sama: Love is War',
  'Gintama',
  'Fairy Tail',
  'Dr. Stone',
  'Dandadan',
  'Kaiju No. 8',
];

export function fuzzyScore(query: string, title: string): number {
  const q = query.toLowerCase().trim();
  const t = title.toLowerCase().trim();
  if (!q || !t) return 0;
  if (t === q) return 100;
  if (t.startsWith(q)) return 99;

  const tWords = t.split(/[^a-z0-9]+/).filter(Boolean);
  if (tWords.some((tw) => tw.startsWith(q))) return 97;
  if (t.includes(q)) return 94;

  const qWords = q.split(/\s+/).filter(Boolean);
  if (qWords.length === 0 || tWords.length === 0) return 0;

  let bestWordScore = 0;
  let totalWordScore = 0;

  for (const qw of qWords) {
    let qwBest = 0;
    for (const tw of tWords) {
      if (tw === qw) {
        qwBest = 100;
        break;
      }
      if (tw.startsWith(qw)) {
        qwBest = Math.max(qwBest, 96);
        continue;
      }
      if (tw.includes(qw)) {
        qwBest = Math.max(qwBest, 90);
        continue;
      }
      const dist = levenshtein(qw, tw);
      const maxLen = Math.max(qw.length, tw.length);
      let sim = (1 - dist / maxLen) * 100;
      if (qw[0] === tw[0]) sim += 10;
      sim = Math.min(95, sim);
      if (sim > qwBest) qwBest = sim;
    }
    if (qwBest > bestWordScore) bestWordScore = qwBest;
    totalWordScore += qwBest;
  }

  const avgWordScore = totalWordScore / qWords.length;
  const wordMetric =
    qWords.length > 1 ? avgWordScore * 0.7 + bestWordScore * 0.3 : bestWordScore;

  const fullDist = levenshtein(q, t);
  const fullSim = (1 - fullDist / Math.max(q.length, t.length)) * 100;

  return Math.min(100, Math.max(wordMetric, fullSim));
}

function scoreSingleCharMatch(lowerChar: string, item: MediaTitle): number {
  const candidates = [item.title, item.englishTitle, ...(item.synonyms ?? [])].filter(
    Boolean
  ) as string[];
  let best = 0;
  for (const raw of candidates) {
    const t = raw.toLowerCase().trim();
    if (!t) continue;
    if (t.startsWith(lowerChar)) {
      best = Math.max(best, 100);
      continue;
    }
    const words = t.split(/[^a-z0-9]+/).filter(Boolean);
    if (words.some((w) => w.startsWith(lowerChar))) {
      best = Math.max(best, 88);
      continue;
    }
    if (t.includes(lowerChar)) {
      best = Math.max(best, 60);
    }
  }
  return best;
}

export function scoreTitleMatch(query: string, item: MediaTitle): number {
  const q = query.toLowerCase().trim();
  if (!q) return 0;
  if (q.length === 1) {
    return scoreSingleCharMatch(q, item);
  }

  const primaryScore = fuzzyScore(q, item.title);
  const englishScore = item.englishTitle ? fuzzyScore(q, item.englishTitle) : 0;
  let synonymScore = 0;
  if (Array.isArray(item.synonyms) && item.synonyms.length > 0) {
    for (const syn of item.synonyms) {
      if (!syn) continue;
      const s = fuzzyScore(q, syn);
      if (s > synonymScore) synonymScore = s;
    }
  }
  const genreMatch =
    q.length >= 3 && item.genres.some((g) => g.toLowerCase().includes(q)) ? 68 : 0;
  const yearMatch = q.length === 4 && String(item.year) === q ? 72 : 0;

  return Math.round(Math.max(primaryScore, englishScore, synonymScore, genreMatch, yearMatch));
}

export function runFuzzySearch(
  pool: MediaTitle[],
  query: string,
  genre = '',
  limit = 250
): FuzzyScoredTitle[] {
  const trimmed = query.trim();
  const normalizedGenre = genre.trim();
  const hasGenreFilter = Boolean(normalizedGenre) && normalizedGenre !== 'All';
  const genreFiltered = !hasGenreFilter
    ? pool
    : pool.filter((item) =>
        item.genres.some((g) => g.toLowerCase().includes(normalizedGenre.toLowerCase()))
      );

  if (!trimmed) {
    return genreFiltered.slice(0, limit).map((item) => ({ item, score: 100 }));
  }

  if (trimmed.length === 1) {
    const lower = trimmed.toLowerCase();
    return genreFiltered
      .map((item) => ({
        item,
        score: scoreSingleCharMatch(lower, item),
      }))
      .filter((entry) => entry.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score || (b.item.popularity ?? 0) - (a.item.popularity ?? 0)
      )
      .slice(0, limit);
  }

  return genreFiltered
    .map((item) => ({
      item,
      score: scoreTitleMatch(trimmed, item),
    }))
    .filter((entry) => entry.score >= 38)
    .sort(
      (a, b) =>
        b.score - a.score || (b.item.popularity ?? 0) - (a.item.popularity ?? 0)
    )
    .slice(0, limit);
}

export function getTitleAutoSuggestions(
  query: string,
  pool: MediaTitle[],
  genre = '',
  limit = 8
): TitleAutoSuggestion[] {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const lower = trimmed.toLowerCase();
  const normalizedGenre = genre.trim();
  const hasGenreFilter = Boolean(normalizedGenre) && normalizedGenre !== 'All';
  const matched = runFuzzySearch(pool, trimmed, genre, limit * 2);
  const suggestions: TitleAutoSuggestion[] = [];
  const seenKeys = new Set<string>();

  for (const entry of matched) {
    const key = entry.item.title.toLowerCase().trim();
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    suggestions.push({
      title: entry.item.title,
      subtitle:
        entry.item.englishTitle &&
        entry.item.englishTitle.toLowerCase() !== key
          ? entry.item.year > 0
            ? `${entry.item.englishTitle} · ${entry.item.year}`
            : entry.item.englishTitle
          : entry.item.year > 0
            ? `${entry.item.category} · ${entry.item.year}`
            : entry.item.category,
      item: entry.item,
      score: entry.score,
    });
    if (suggestions.length >= limit) {
      return suggestions;
    }
  }

  // Fill remaining slots with well-known anime title suggestions matching the typed word/letter
  if (!hasGenreFilter && suggestions.length < limit) {
    const seedMatches = POPULAR_ANIME_SEED_SUGGESTIONS.map((seedTitle) => {
      const sLower = seedTitle.toLowerCase();
      let score = 0;
      if (lower.length === 1) {
        if (sLower.startsWith(lower)) score = 95;
        else if (sLower.split(/[^a-z0-9]+/).some((w) => w.startsWith(lower))) score = 82;
      } else {
        score = Math.round(fuzzyScore(lower, seedTitle));
      }
      return { title: seedTitle, score };
    })
      .filter((entry) => entry.score >= (lower.length === 1 ? 80 : 52))
      .sort((a, b) => b.score - a.score);

    for (const seed of seedMatches) {
      const key = seed.title.toLowerCase().trim();
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      suggestions.push({
        title: seed.title,
        subtitle: 'Suggested title',
        score: seed.score,
      });
      if (suggestions.length >= limit) break;
    }
  }

  return suggestions;
}

export function getSuggestedTitle(query: string, pool: MediaTitle[]): string {
  const trimmed = query.trim();
  if (!trimmed || pool.length === 0) return 'Naruto';

  let bestTitle = 'Naruto';
  let bestScore = 0;

  for (const item of pool) {
    const score = Math.max(
      fuzzyScore(trimmed, item.title),
      item.englishTitle ? fuzzyScore(trimmed, item.englishTitle) : 0
    );
    if (score > bestScore) {
      bestScore = score;
      bestTitle = item.title;
    }
  }

  return bestScore >= 25 ? bestTitle : 'Naruto';
}
