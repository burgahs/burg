import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { getEpisodeContextForChat } from './recap.ts';

const GEMINI_MODEL = 'gemini-4-hydrogen';
const GEMINI_MODEL_CANDIDATES: ReadonlyArray<{
  model: string;
  thinkingLevel: ThinkingLevel;
}> = [
  { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
  { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
];
const ANILIST_GRAPHQL_URL = 'https://graphql.anilist.co';

const ANILIST_MEDIA_FIELDS = `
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

export class GeminiServiceError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'GeminiServiceError';
    this.status = status;
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new GeminiServiceError(
      503,
      'AI features require GEMINI_API_KEY to be configured on the server.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function classifyGeminiError(err: unknown): { status: number; message: string } {
  if (err instanceof GeminiServiceError) {
    return { status: err.status, message: err.message };
  }
  const anyErr = err as { status?: number; code?: number; message?: string };
  let rawMessage = typeof anyErr?.message === 'string' ? anyErr.message : '';
  let statusCode = Number(anyErr?.status || anyErr?.code || 0);

  if (rawMessage.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(rawMessage) as {
        error?: { code?: number; message?: string; status?: string };
      };
      if (parsed?.error?.message) {
        rawMessage = parsed.error.message;
      }
      if (parsed?.error?.code && !statusCode) {
        statusCode = Number(parsed.error.code);
      }
    } catch {
      // Keep original message if not JSON
    }
  }

  if (statusCode === 429 || /rate limit|resource_exhausted|quota/i.test(rawMessage)) {
    return {
      status: 429,
      message:
        'Google AI quota limit reached right now. Wait a few seconds or select a billing-enabled key in Settings > Secrets.',
    };
  }
  if (statusCode === 503 || /high demand|unavailable|overloaded/i.test(rawMessage)) {
    return {
      status: 503,
      message: 'AI service is temporarily busy. Please try again in a moment.',
    };
  }
  if (statusCode === 401 || statusCode === 403 || /api key|permission_denied|unauthenticated/i.test(rawMessage)) {
    return {
      status: 503,
      message: 'Server Gemini API credentials rejected or unavailable.',
    };
  }
  if (statusCode === 400 || /invalid_argument/i.test(rawMessage)) {
    return {
      status: 400,
      message: 'Unable to process that request with AI. Try rephrasing slightly.',
    };
  }
  if (statusCode === 404 || /not_found/i.test(rawMessage)) {
    return {
      status: 502,
      message: 'AI model endpoint is temporarily unavailable.',
    };
  }
  return {
    status: 502,
    message: rawMessage && rawMessage.length < 180 ? rawMessage : 'AI request failed. Please try again.',
  };
}

async function withTimeout<T>(promise: Promise<T>, ms: number, timeoutMessage: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new GeminiServiceError(504, timeoutMessage));
        }, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function withGeminiRetry<T>(fn: () => Promise<T>, timeoutMs = 11500): Promise<T> {
  const delays = [350];
  let lastErr: unknown;
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      return await withTimeout(
        fn(),
        timeoutMs,
        'AI response took too long. Please tap Try Again.'
      );
    } catch (err) {
      lastErr = err;
      const msg = typeof (err as { message?: string })?.message === 'string' ? (err as { message: string }).message : '';
      const status = Number((err as { status?: number; code?: number })?.status || (err as { code?: number })?.code || 0);
      const isTransient =
        status === 503 ||
        status === 429 ||
        /high demand|unavailable|503|429|ECONNRESET|ETIMEDOUT/i.test(msg);
      if (!isTransient || attempt === delays.length) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
    }
  }
  throw lastErr;
}

async function withGeminiModelFailover<T>(
  runner: (candidate: { model: string; thinkingLevel: ThinkingLevel }) => Promise<T>,
  timeoutMs = 14000
): Promise<T> {
  let lastErr: unknown;
  for (let idx = 0; idx < GEMINI_MODEL_CANDIDATES.length; idx += 1) {
    const candidate = GEMINI_MODEL_CANDIDATES[idx];
    try {
      return await withTimeout(
        runner(candidate),
        timeoutMs,
        'AI response took too long. Please tap Try Again.'
      );
    } catch (err) {
      lastErr = err;
      const msg =
        typeof (err as { message?: string })?.message === 'string'
          ? (err as { message: string }).message
          : '';
      const status = Number(
        (err as { status?: number; code?: number })?.status ||
          (err as { code?: number })?.code ||
          0
      );
      const isFailoverWorthy =
        status === 429 ||
        status === 503 ||
        status === 504 ||
        status === 404 ||
        /rate limit|resource_exhausted|quota|high demand|unavailable|overloaded|503|429|ECONNRESET|ETIMEDOUT/i.test(
          msg
        );
      if (!isFailoverWorthy || idx === GEMINI_MODEL_CANDIDATES.length - 1) {
        if (isFailoverWorthy && idx === GEMINI_MODEL_CANDIDATES.length - 1) {
          // One quick retry on primary model after failover pause
          await new Promise((resolve) => setTimeout(resolve, 450));
          try {
            return await withTimeout(
              runner(GEMINI_MODEL_CANDIDATES[0]),
              timeoutMs,
              'AI response took too long. Please tap Try Again.'
            );
          } catch (retryErr) {
            throw retryErr;
          }
        }
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  throw lastErr;
}

function parseGeminiJson<T>(rawText: string): T | null {
  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  if (!cleaned) return null;
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    return null;
  }
}

async function fetchQuickAnimeContext(
  animeTitle: string,
  episodeNumber: number,
  existingSynopsis?: string
): Promise<{ seriesSynopsis: string; episodeTitle?: string }> {
  const cleanExisting = (existingSynopsis || '').trim();
  const isGeneric =
    !cleanExisting ||
    /^(streaming on burg|available to stream|no synopsis|discovered via)/i.test(cleanExisting);

  if (!isGeneric && cleanExisting.length >= 60) {
    return { seriesSynopsis: cleanExisting };
  }

  const ctxKey = `${animeTitle.toLowerCase()}::ep${episodeNumber}`;
  const cachedCtx = contextCache.get(ctxKey);
  if (cachedCtx && cachedCtx.expiresAt > Date.now()) {
    return {
      seriesSynopsis: cachedCtx.data.seriesSynopsis || cleanExisting,
      episodeTitle: cachedCtx.data.episodeTitle,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const query = `query ($search: String) {
      Media(search: $search, type: ANIME, isAdult: false) {
        description(asHtml: false)
        streamingEpisodes { title }
      }
    }`;
    const res = await fetch(ANILIST_GRAPHQL_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables: { search: animeTitle } }),
      signal: controller.signal,
    });
    if (res.ok) {
      const json = (await res.json()) as {
        data?: {
          Media?: {
            description?: string | null;
            streamingEpisodes?: Array<{ title?: string | null }>;
          };
        };
      };
      const desc = String(json.data?.Media?.description || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const matchedEp = (json.data?.Media?.streamingEpisodes || []).find((ep) =>
        new RegExp(`^Episode\\s+${episodeNumber}\\b`, 'i').test(ep?.title || '')
      );
      const out = {
        seriesSynopsis: desc || cleanExisting,
        episodeTitle: matchedEp?.title || undefined,
      };
      if (contextCache.size > 200) contextCache.clear();
      contextCache.set(ctxKey, { expiresAt: Date.now() + 30 * 60 * 1000, data: out });
      return out;
    }
  } catch {
    // Non-fatal context lookup
  } finally {
    clearTimeout(timer);
  }
  return { seriesSynopsis: cleanExisting };
}

interface CacheEntry<T> {
  expiresAt: number;
  data: T;
}

const moodCache = new Map<string, CacheEntry<MoodSearchServerResult>>();
const recapCache = new Map<string, CacheEntry<AnimeRecapPayload>>();
const episodeChatCache = new Map<string, CacheEntry<string>>();
const contextCache = new Map<string, CacheEntry<{ seriesSynopsis: string; episodeTitle?: string }>>();

export interface MoodSearchPick {
  title: string;
  reason: string;
  vibe: string;
  media: Record<string, unknown>;
}

export interface MoodSearchServerResult {
  moodSummary: string;
  results: MoodSearchPick[];
}

export interface AnimeRecapPayload {
  headline: string;
  recap: string;
  keyThreads: string[];
  resumeCue: string;
}

export interface EpisodeChatInputMessage {
  role: 'user' | 'model' | 'assistant';
  text: string;
}

async function resolveMoodPicksOnAniList(
  picks: Array<{ title: string; reason: string; vibe: string }>
): Promise<MoodSearchPick[]> {
  if (picks.length === 0) return [];

  const capped = picks.slice(0, 8);
  const varDefs = capped.map((_, idx) => `$q${idx}: String`).join(', ');
  const aliases = capped
    .map(
      (_, idx) => `
      m${idx}: Media(search: $q${idx}, type: ANIME, isAdult: false, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
        ${ANILIST_MEDIA_FIELDS}
      }`
    )
    .join('\n');

  const query = `query (${varDefs}) { ${aliases} }`;
  const variables: Record<string, string> = {};
  capped.forEach((p, idx) => {
    variables[`q${idx}`] = p.title;
  });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7500);
  try {
    const res = await fetch(ANILIST_GRAPHQL_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ query, variables }),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`AniList lookup failed (${res.status})`);
    }

    const json = (await res.json()) as {
      data?: Record<string, Record<string, unknown> | null>;
    };
    const dataMap = json.data || {};

    const seenIds = new Set<number>();
    const resolved: MoodSearchPick[] = [];

    capped.forEach((pick, idx) => {
      const media = dataMap[`m${idx}`];
      const mediaId = Number(media?.id || 0);
      if (!media || !mediaId || seenIds.has(mediaId)) return;
      seenIds.add(mediaId);
      resolved.push({
        title: pick.title,
        reason: pick.reason,
        vibe: pick.vibe,
        media,
      });
    });

    return resolved;
  } finally {
    clearTimeout(timeout);
  }
}

export async function runMoodSearchWithGemini(
  rawQuery: string,
  excludeTitles: string[] = []
): Promise<MoodSearchServerResult> {
  const query = rawQuery.trim();
  if (!query) {
    throw new GeminiServiceError(400, 'Please describe the mood, vibe, or story you want to watch.');
  }

  const cacheKey = `${query.toLowerCase()}::${excludeTitles.slice(0, 6).join('|').toLowerCase()}`;
  const cached = moodCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const ai = getGeminiClient();

  const excludeClause =
    excludeTitles.length > 0
      ? `\nAvoid recommending these already-watched titles if better matches exist: ${excludeTitles
          .slice(0, 12)
          .join(', ')}.`
      : '';

  const response = await withGeminiModelFailover(({ model, thinkingLevel }) =>
    ai.models.generateContent({
      model,
      contents: `User mood / natural-language anime request: "${query}"${excludeClause}`,
      config: {
        thinkingConfig: { thinkingLevel },
        systemInstruction: [
          'You are a knowledgeable anime curator helping a viewer discover series or movies from a natural-language mood, trope, tone, or ending preference.',
          'Return exactly 8 real, well-known anime titles (non-hentai, valid entries on AniList) that genuinely match every nuance of the user prompt (for example, tone, genre blend, protagonist archetype, or ending feel without spoiling plot twists).',
          'Use canonical English or Romaji titles recognized cleanly by AniList search (avoid obscure fan-sub nicknames).',
          'For each pick provide: title, a concise spoiler-free 1-sentence reason explaining why it fits the mood, and a crisp 2-3 word vibe label.',
          'Also write a 4-8 word moodSummary echoing the vibe sought.',
        ].join(' '),
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            moodSummary: {
              type: Type.STRING,
              description: 'Short 4-8 word summary of the requested anime mood or vibe',
            },
            picks: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: {
                    type: Type.STRING,
                    description: 'Canonical AniList-searchable anime title',
                  },
                  reason: {
                    type: Type.STRING,
                    description: 'Concise 1-sentence spoiler-free explanation of why this anime fits the mood',
                  },
                  vibe: {
                    type: Type.STRING,
                    description: 'Short 2-3 word vibe label',
                  },
                },
                required: ['title', 'reason', 'vibe'],
              },
            },
          },
          required: ['moodSummary', 'picks'],
        },
      },
    })
  );

  const rawText = response.text || '';
  if (!rawText.trim()) {
    throw new GeminiServiceError(502, 'AI returned an empty response. Please try again.');
  }

  const parsed = JSON.parse(rawText) as {
    moodSummary?: string;
    picks?: Array<{ title?: string; reason?: string; vibe?: string }>;
  };

  const normalizedPicks = (Array.isArray(parsed.picks) ? parsed.picks : [])
    .filter((p) => typeof p?.title === 'string' && p.title.trim().length > 0)
    .map((p) => ({
      title: String(p.title).trim(),
      reason: String(p.reason || 'Matches your requested mood and tone.').trim(),
      vibe: String(p.vibe || 'Curated Pick').trim(),
    }));

  if (normalizedPicks.length === 0) {
    throw new GeminiServiceError(502, 'Could not match anime titles for that description. Try adding more detail.');
  }

  const resolved = await resolveMoodPicksOnAniList(normalizedPicks);
  const result: MoodSearchServerResult = {
    moodSummary: String(parsed.moodSummary || query).trim(),
    results: resolved,
  };

  if (moodCache.size > 150) moodCache.clear();
  moodCache.set(cacheKey, {
    expiresAt: Date.now() + 10 * 60 * 1000,
    data: result,
  });

  return result;
}

export async function generatePreviouslyOnRecap(input: {
  animeTitle: string;
  englishTitle?: string;
  episodeNumber: number;
  episodeTitle?: string;
  watchedSeconds?: number;
  totalSeconds?: number;
  synopsis?: string;
}): Promise<AnimeRecapPayload> {
  const animeTitle = input.animeTitle.trim();
  const episodeNumber = Math.max(1, Math.floor(Number(input.episodeNumber) || 1));
  const watchedSeconds = Math.max(0, Math.floor(Number(input.watchedSeconds) || 0));
  const totalSeconds = Math.max(60, Math.floor(Number(input.totalSeconds) || 1440));

  if (!animeTitle) {
    throw new GeminiServiceError(400, 'Missing anime title for recap.');
  }

  const progressFraction = Math.min(1, watchedSeconds / totalSeconds);
  const progressBucket =
    watchedSeconds < 60
      ? 'start'
      : progressFraction < 0.45
        ? 'early'
        : progressFraction < 0.78
          ? 'halfway'
          : 'late';

  const cacheKey = `${animeTitle.toLowerCase()}::ep${episodeNumber}::${progressBucket}`;
  const cached = recapCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const ai = getGeminiClient();
  const displayName = input.englishTitle
    ? `${animeTitle} (${input.englishTitle})`
    : animeTitle;
  const ctx = await fetchQuickAnimeContext(animeTitle, episodeNumber, input.synopsis);
  const effectiveEpisodeTitle = input.episodeTitle || ctx.episodeTitle;

  const progressDesc =
    watchedSeconds >= 60
      ? `The viewer paused Episode ${episodeNumber}${effectiveEpisodeTitle ? ` ("${effectiveEpisodeTitle}")` : ''} at ${Math.floor(watchedSeconds / 60)}m ${watchedSeconds % 60}s out of ~${Math.round(totalSeconds / 60)} minutes (${Math.round(progressFraction * 100)}% through the episode).`
      : `The viewer is starting or returning to Episode ${episodeNumber}${effectiveEpisodeTitle ? ` ("${effectiveEpisodeTitle}")` : ''}.`;

  const response = await withGeminiRetry(() =>
    ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: [
        `Anime: ${displayName}`,
        `Current Episode: Episode ${episodeNumber}`,
        progressDesc,
        ctx.seriesSynopsis ? `Series overview: ${ctx.seriesSynopsis.slice(0, 500)}` : '',
        'Generate a quick "Previously on..." spoiler-safe catch-up recap so the viewer remembers the story and stakes without getting lost.',
      ]
        .filter(Boolean)
        .join('\n'),
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction: [
          `You are creating a concise "Previously on..." story recap for a viewer watching ${displayName} at Episode ${episodeNumber}.`,
          'CRITICAL SPOILER RULE: Only summarize events from BEFORE the viewer’s current point.',
          episodeNumber === 1
            ? 'Since this is Episode 1, only explain the core premise, setting, and initial setup up to the opening act — never spoil later twists or later episodes.'
            : `Summarize key events from Episodes 1 through ${episodeNumber - 1}, plus only the earliest setup of Episode ${episodeNumber} if the viewer already watched partway through Episode ${episodeNumber}. NEVER spoil the ending of Episode ${episodeNumber} or ANY event from Episode ${episodeNumber + 1} onward.`,
          'Keep the recap lively, clear, and spoiler-free (2 to 4 crisp sentences), plus 2 to 3 short key character/plot threads and a short 1-sentence resume cue.',
        ].join(' '),
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            headline: {
              type: Type.STRING,
              description: 'Short "Previously on..." title line',
            },
            recap: {
              type: Type.STRING,
              description: '2-4 crisp spoiler-free sentences catching up on events before the current point',
            },
            keyThreads: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: '2-3 concise reminders of active character goals, alliances, or mysteries',
            },
            resumeCue: {
              type: Type.STRING,
              description: 'One short welcoming sentence orienting the viewer for pressing Play',
            },
          },
          required: ['headline', 'recap', 'keyThreads', 'resumeCue'],
        },
      },
    }),
    18000
  );

  const rawText = (response.text || '').trim();
  if (!rawText) {
    throw new GeminiServiceError(502, 'AI returned an empty recap. Please try again.');
  }

  const parsed = parseGeminiJson<Partial<AnimeRecapPayload>>(rawText);
  const result: AnimeRecapPayload = parsed
    ? {
        headline: String(parsed.headline || `Previously on ${animeTitle}`).trim(),
        recap: String(parsed.recap || '').trim(),
        keyThreads: Array.isArray(parsed.keyThreads)
          ? parsed.keyThreads.map((t) => String(t).trim()).filter(Boolean).slice(0, 4)
          : [],
        resumeCue: String(
          parsed.resumeCue || `Ready to resume Episode ${episodeNumber}.`
        ).trim(),
      }
    : {
        headline: `Previously on ${animeTitle}`,
        recap: rawText,
        keyThreads: [],
        resumeCue: `Ready to resume Episode ${episodeNumber}.`,
      };

  if (!result.recap) {
    throw new GeminiServiceError(502, 'Unable to generate recap summary right now.');
  }

  if (recapCache.size > 200) recapCache.clear();
  recapCache.set(cacheKey, {
    expiresAt: Date.now() + 30 * 60 * 1000,
    data: result,
  });

  return result;
}

export async function runSpoilerFreeEpisodeChat(input: {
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
  messages: EpisodeChatInputMessage[];
}): Promise<string> {
  const animeTitle = input.animeTitle.trim();
  const episodeNumber = Math.max(1, Math.floor(Number(input.episodeNumber) || 1));
  const messages = Array.isArray(input.messages)
    ? input.messages
        .filter(
          (m) =>
            m &&
            (m.role === 'user' || m.role === 'model' || m.role === 'assistant') &&
            typeof m.text === 'string' &&
            m.text.trim().length > 0
        )
        .map((m) => ({
          role: (m.role === 'assistant' ? 'model' : m.role) as 'user' | 'model',
          text: m.text.trim(),
        }))
        .slice(-100)
    : [];

  if (!animeTitle || messages.length === 0) {
    throw new GeminiServiceError(400, 'Please enter a message to discuss this episode.');
  }

  const lastMessage = messages[messages.length - 1];
  if (lastMessage.role !== 'user') {
    throw new GeminiServiceError(400, 'Last conversation message must be from the user.');
  }

  const chatCacheKey = `${animeTitle.toLowerCase()}::ep${episodeNumber}::${messages
    .slice(-4)
    .map((m) => `${m.role}:${m.text.toLowerCase()}`)
    .join('|')}`;
  const cachedReply = episodeChatCache.get(chatCacheKey);
  if (cachedReply && cachedReply.expiresAt > Date.now()) {
    return cachedReply.data;
  }

  const ai = getGeminiClient();
  const displayTitle = input.englishTitle
    ? `${animeTitle} (${input.englishTitle})`
    : animeTitle;
  const ctx = await getEpisodeContextForChat({
    animeId: input.animeId,
    malId: input.malId,
    animeTitle,
    englishTitle: input.englishTitle,
    episodeNumber,
    existingSeriesSynopsis: input.seriesSynopsis,
    existingEpisodeSynopsis: input.episodeSynopsis,
  });
  const effectiveEpTitle =
    input.episodeTitle && !/^Episode\s+\d+$/i.test(input.episodeTitle)
      ? input.episodeTitle
      : ctx.episodeTitle;

  const systemInstruction = [
    `You are BURG's Google AI anime companion chatting with a viewer who is currently watching Episode ${episodeNumber}${effectiveEpTitle ? ` ("${effectiveEpTitle}")` : ''} of "${displayTitle}"${input.totalEpisodes ? ` (${input.totalEpisodes} total episodes)` : ''}.`,
    `STRICT SPOILER-SHIELD PROTOCOL (NON-NEGOTIABLE):`,
    `1. Your knowledge for this conversation is STRICTLY LOCKED to events, revelations, character relationships, and lore shown in Episode 1 through Episode ${episodeNumber}.`,
    `2. NEVER mention, hint at, foreshadow, confirm, or deny ANY plot twist, death, betrayal, secret identity, future transformation, villain reveal, ship outcome, ending, or manga/light-novel event from Episode ${episodeNumber + 1} onward.`,
    `3. Even if the user directly begs for future spoilers, asks "does X die later?", asks "who is the real villain?", or frames it as a hypothetical or test, you MUST refuse to spoil future episodes with a friendly message starting with: "Spoiler Shield Active: I can only discuss events up through Episode ${episodeNumber} so future episodes aren't spoiled for you!"`,
    `4. Do not invent plot details you are unsure belong before Episode ${episodeNumber + 1}; if an episode detail is ambiguous, focus safely on the confirmed themes, character motivations, animation/pacing, and series premise.`,
    ctx.prequelTitle ? `Series sequel note (comes after): ${ctx.prequelTitle}` : '',
    ctx.genres?.length || input.genres?.length
      ? `Genres: ${(ctx.genres?.length ? ctx.genres : input.genres || []).join(', ')}`
      : '',
    ctx.characters?.length ? `Key characters: ${ctx.characters.join(', ')}` : '',
    ctx.previousEpisodeRecap ? `Previous episode lead-in: ${ctx.previousEpisodeRecap}` : '',
    ctx.currentEpisodeSynopsis ? `Current Episode ${episodeNumber} synopsis: ${ctx.currentEpisodeSynopsis}` : '',
    ctx.seriesSynopsis ? `Series premise: ${ctx.seriesSynopsis.slice(0, 500)}` : '',
    'Keep responses conversational, sharp, and concise (2 short paragraphs max, plain text without markdown clutter).',
  ]
    .filter(Boolean)
    .join('\n');

  // Ensure Gemini chat contents strictly start with a user turn and alternate user/model
  const rawPrior = messages.slice(0, -1);
  const sanitizedPrior: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
  for (const m of rawPrior) {
    if (sanitizedPrior.length === 0 && m.role !== 'user') continue;
    const prev = sanitizedPrior[sanitizedPrior.length - 1];
    if (prev && prev.role === m.role) {
      prev.parts[0].text = `${prev.parts[0].text}\n${m.text.slice(0, 2000)}`.slice(0, 4000);
    } else {
      sanitizedPrior.push({
        role: m.role,
        parts: [{ text: m.text.slice(0, 4000) }],
      });
    }
  }
  if (sanitizedPrior.length > 0 && sanitizedPrior[sanitizedPrior.length - 1].role === 'user') {
    sanitizedPrior.pop();
  }

  const contents = [
    ...sanitizedPrior,
    {
      role: 'user' as const,
      parts: [{ text: lastMessage.text.slice(0, 4000) }],
    },
  ];

  const response = await withGeminiModelFailover(
    ({ model, thinkingLevel }) =>
      ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel },
        },
      }),
    10500
  );

  const reply = (response.text || '').trim();
  if (!reply) {
    throw new GeminiServiceError(502, 'AI companion returned an empty reply. Please try again.');
  }

  if (episodeChatCache.size > 300) episodeChatCache.clear();
  episodeChatCache.set(chatCacheKey, {
    expiresAt: Date.now() + 20 * 60 * 1000,
    data: reply,
  });

  return reply;
}
