export interface AniembedSeSubtitleTrack {
  lang: string;
  url: string;
  referer: string;
}

export interface AniembedSeResolvedStream {
  provider: 'aniembed.se';
  providerId: string;
  anilistId: string;
  showId: string;
  episodeNumber: number;
  audioMode: 'sub' | 'dub';
  streamUrl: string;
  referer: string;
  subtitles: AniembedSeSubtitleTrack[];
  intro?: { start: number; end: number };
  outro?: { start: number; end: number };
  hasSub: boolean;
  hasDub: boolean;
  latencyMs: number;
}

interface AniembedSePageMeta {
  showId: string;
  subProviders: string[];
  dubProviders: string[];
}

const ANIEMBED_SE_ORIGIN = 'https://aniembed.se';
const PP_API_ORIGIN = 'https://pp.animex.one';
const ANIEMBED_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36';

const metaCache = new Map<string, { expiresAt: number; meta: AniembedSePageMeta | null }>();
const inflightMetaMap = new Map<string, Promise<AniembedSePageMeta | null>>();
const streamCache = new Map<
  string,
  { expiresAt: number; stream: AniembedSeResolvedStream | null }
>();
const inflightStreamMap = new Map<string, Promise<AniembedSeResolvedStream | null>>();

function extractProviderIds(block: string): string[] {
  const ids: string[] = [];
  const rx = /\bid\s*:\s*["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(block)) !== null) {
    const val = m[1].trim();
    if (val && !ids.includes(val)) {
      ids.push(val);
    }
  }
  return ids;
}

function parseAniembedSeHtmlMeta(html: string): AniembedSePageMeta | null {
  const idMatch = html.match(/\bid\s*:\s*["']([^"']+)["']\s*,\s*anilistId\s*:/);
  const showId = idMatch?.[1]?.trim() || '';
  if (!showId) return null;

  const subMatch = html.match(/subProviders\s*:\s*\[([^\]]*)\]/);
  const dubMatch = html.match(/dubProviders\s*:\s*\[([^\]]*)\]/);

  const subProviders = subMatch?.[1] ? extractProviderIds(subMatch[1]) : [];
  const dubProviders = dubMatch?.[1] ? extractProviderIds(dubMatch[1]) : [];

  return {
    showId,
    subProviders,
    dubProviders,
  };
}

async function fetchAniembedSeMeta(
  anilistId: string,
  episodeNumber: number,
  audioMode: 'sub' | 'dub'
): Promise<AniembedSePageMeta | null> {
  const cleanId = String(anilistId || '').replace(/^anilist-/i, '').trim();
  if (!/^\d+$/.test(cleanId)) return null;
  const epNum = Math.max(1, Math.floor(episodeNumber) || 1);
  const cacheKey = `${cleanId}:${epNum}`;

  const cached = metaCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.meta;
  }

  const existing = inflightMetaMap.get(cacheKey);
  if (existing) {
    return existing;
  }

  const task = (async (): Promise<AniembedSePageMeta | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const pageUrl = `${ANIEMBED_SE_ORIGIN}/e/${encodeURIComponent(cleanId)}/${epNum}?lang=${audioMode}`;
      const res = await fetch(pageUrl, {
        method: 'GET',
        headers: {
          'User-Agent': ANIEMBED_UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          Referer: `${ANIEMBED_SE_ORIGIN}/`,
        },
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const html = await res.text();
      const meta = parseAniembedSeHtmlMeta(html);
      if (metaCache.size > 250) metaCache.clear();
      metaCache.set(cacheKey, {
        expiresAt: Date.now() + (meta ? 180_000 : 30_000),
        meta,
      });
      return meta;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  })().finally(() => {
    inflightMetaMap.delete(cacheKey);
  });

  inflightMetaMap.set(cacheKey, task);
  return task;
}

function normalizeTrackUrl(rawUrl: string): string | null {
  const fixed = String(rawUrl || '')
    .trim()
    .replace(/^(https?:)\/{3,}/i, '$1//');
  if (!fixed) return null;
  try {
    const parsed = new URL(fixed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function normalizeSubtitleLangLabel(rawLabel: string, rawCode: string): string {
  const cleanLabel = String(rawLabel || '').trim();
  const cleanCode = String(rawCode || '').trim().toLowerCase();
  if (cleanLabel && !/^[a-z]{2}(-[a-z]{2})?$/i.test(cleanLabel)) {
    return cleanLabel;
  }
  const CODE_MAP: Record<string, string> = {
    en: 'English',
    eng: 'English',
    ja: 'Japanese',
    jpn: 'Japanese',
    es: 'Spanish',
    spa: 'Spanish',
    hi: 'Hindi',
    hin: 'Hindi',
    pt: 'Portuguese',
    por: 'Portuguese',
    fr: 'French',
    de: 'German',
    ar: 'Arabic',
    id: 'Indonesian',
    ko: 'Korean',
    zh: 'Chinese',
    ru: 'Russian',
    it: 'Italian',
  };
  return CODE_MAP[cleanCode] || cleanLabel || 'English';
}

interface PpSourceResponse {
  sources?: Array<{ url?: string; quality?: string; type?: string }>;
  tracks?: Array<{ url?: string; file?: string; lang?: string; label?: string; kind?: string }>;
  chapters?: Array<{ title?: string; start?: number; end?: number }>;
  headers?: Record<string, string>;
}

async function fetchPpProviderSources(
  showId: string,
  episodeNumber: number,
  audioMode: 'sub' | 'dub',
  providerId: string,
  timeoutMs = 3500
): Promise<{
  providerId: string;
  streamUrl: string;
  referer: string;
  subtitles: AniembedSeSubtitleTrack[];
  intro?: { start: number; end: number };
  outro?: { start: number; end: number };
} | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = `${PP_API_ORIGIN}/rest/api/sources?id=${encodeURIComponent(showId)}&epNum=${episodeNumber}&type=${audioMode}&providerId=${encodeURIComponent(providerId)}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': ANIEMBED_UA,
        Accept: 'application/json, text/plain, */*',
        Referer: `${ANIEMBED_SE_ORIGIN}/`,
        Origin: ANIEMBED_SE_ORIGIN,
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as PpSourceResponse | null;
    if (!data || !Array.isArray(data.sources) || data.sources.length === 0) {
      return null;
    }

    const hlsSource =
      data.sources.find(
        (s) =>
          s?.url &&
          (/^https?:\/\//i.test(s.url) &&
            (/mpegurl/i.test(String(s.type || '')) || /\.m3u8(\?|$)/i.test(s.url)))
      ) ||
      data.sources.find((s) => s?.url && /^https?:\/\//i.test(s.url));

    const streamUrl = hlsSource?.url ? normalizeTrackUrl(hlsSource.url) : null;
    if (!streamUrl) return null;

    const headerRef =
      data.headers?.Referer ||
      data.headers?.referer ||
      (providerId === 'zuna' ? 'https://allanime.uns.bio/' : `${ANIEMBED_SE_ORIGIN}/`);
    const safeReferer = normalizeTrackUrl(headerRef) || `${ANIEMBED_SE_ORIGIN}/`;

    const subtitles: AniembedSeSubtitleTrack[] = [];
    const seenSubUrls = new Set<string>();
    if (Array.isArray(data.tracks)) {
      for (const track of data.tracks) {
        const rawKind = String(track?.kind || '').toLowerCase();
        const rawLabel = String(track?.label || '').trim();
        const rawSubUrl = track?.url || track?.file || '';
        if (
          rawKind === 'thumbnails' ||
          /thumbnail|storyboard|thumbs/i.test(`${rawKind} ${rawLabel} ${rawSubUrl}`)
        ) {
          continue;
        }
        const cleanSubUrl = normalizeTrackUrl(rawSubUrl);
        if (!cleanSubUrl || /\.ass(\?|$)/i.test(cleanSubUrl) || seenSubUrls.has(cleanSubUrl)) {
          continue;
        }
        seenSubUrls.add(cleanSubUrl);
        subtitles.push({
          lang: normalizeSubtitleLangLabel(rawLabel, String(track?.lang || '')),
          url: cleanSubUrl,
          referer: safeReferer,
        });
      }
    }

    let intro: { start: number; end: number } | undefined;
    let outro: { start: number; end: number } | undefined;
    if (Array.isArray(data.chapters)) {
      for (const ch of data.chapters) {
        const title = String(ch?.title || '').trim();
        const start = Number(ch?.start);
        const end = Number(ch?.end);
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || start < 0) {
          continue;
        }
        if (/intro|opening|\bop\b/i.test(title) && !intro) {
          intro = { start, end };
        } else if (/outro|ending|\bed\b|credits/i.test(title) && !outro) {
          outro = { start, end };
        }
      }
    }

    return {
      providerId,
      streamUrl,
      referer: safeReferer,
      subtitles,
      intro,
      outro,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveAniembedSeStream(params: {
  anilistId: string;
  episodeNumber: number;
  audioMode: 'sub' | 'dub';
}): Promise<{
  stream: AniembedSeResolvedStream | null;
  dubConfirmedUnavailable: boolean;
  hasSub: boolean;
  hasDub: boolean;
}> {
  const cleanId = String(params.anilistId || '').replace(/^anilist-/i, '').trim();
  const epNum = Math.max(1, Math.floor(params.episodeNumber) || 1);
  if (!/^\d+$/.test(cleanId)) {
    return { stream: null, dubConfirmedUnavailable: false, hasSub: false, hasDub: false };
  }

  const requestedCacheKey = `${cleanId}:${epNum}:${params.audioMode}`;
  const cachedRequested = streamCache.get(requestedCacheKey);
  if (cachedRequested && cachedRequested.expiresAt > Date.now() && cachedRequested.stream) {
    return {
      stream: cachedRequested.stream,
      dubConfirmedUnavailable: false,
      hasSub: cachedRequested.stream.hasSub,
      hasDub: cachedRequested.stream.hasDub,
    };
  }

  const startedAt = Date.now();
  const meta = await fetchAniembedSeMeta(cleanId, epNum, params.audioMode);
  if (!meta) {
    return { stream: null, dubConfirmedUnavailable: false, hasSub: false, hasDub: false };
  }

  const hasSub = meta.subProviders.length > 0;
  const hasDub = meta.dubProviders.length > 0;

  let effectiveMode: 'sub' | 'dub' = params.audioMode;
  let dubConfirmedUnavailable = false;
  if (params.audioMode === 'dub' && !hasDub) {
    dubConfirmedUnavailable = true;
    effectiveMode = 'sub';
  }

  const effectiveCacheKey = `${cleanId}:${epNum}:${effectiveMode}`;
  const existingCached = streamCache.get(effectiveCacheKey);
  if (existingCached && existingCached.expiresAt > Date.now() && existingCached.stream) {
    return {
      stream: existingCached.stream,
      dubConfirmedUnavailable,
      hasSub,
      hasDub,
    };
  }

  const existingInflight = inflightStreamMap.get(effectiveCacheKey);
  if (existingInflight) {
    const awaited = await existingInflight;
    return { stream: awaited, dubConfirmedUnavailable, hasSub, hasDub };
  }

  const task = (async (): Promise<AniembedSeResolvedStream | null> => {
    const availableList = effectiveMode === 'dub' ? meta.dubProviders : meta.subProviders;
    if (availableList.length === 0) return null;

    // Prefer subtitle-rich native HLS providers first, keep nero & others as fast mirrors
    const PREFERRED_ORDER = ['yuki', 'zuna', 'sora', 'nero', 'loli'];
    const ordered = [
      ...PREFERRED_ORDER.filter((id) => availableList.includes(id)),
      ...availableList.filter((id) => !PREFERRED_ORDER.includes(id)),
    ];

    // Query top 3 in parallel first so fastest soft-sub/HLS candidate wins quickly
    const primaryBatch = ordered.slice(0, 3);
    const remainingBatch = ordered.slice(3);

    const probeBatch = async (ids: string[]) => {
      if (ids.length === 0) return null;
      return new Promise<Awaited<ReturnType<typeof fetchPpProviderSources>>>((resolve) => {
        let settledCount = 0;
        let finished = false;
        let firstValid: NonNullable<Awaited<ReturnType<typeof fetchPpProviderSources>>> | null = null;
        let graceTimer: ReturnType<typeof setTimeout> | null = null;

        const finish = (choice: Awaited<ReturnType<typeof fetchPpProviderSources>>) => {
          if (finished) return;
          finished = true;
          if (graceTimer) clearTimeout(graceTimer);
          resolve(choice);
        };

        ids.forEach((pid) => {
          void fetchPpProviderSources(meta.showId, epNum, effectiveMode, pid, 3500)
            .then((res) => {
              if (finished) return;
              settledCount += 1;
              if (res) {
                if (res.subtitles.length > 0) {
                  finish(res);
                  return;
                }
                if (!firstValid) {
                  firstValid = res;
                  graceTimer = setTimeout(() => finish(firstValid), 180);
                }
              }
              if (settledCount >= ids.length) {
                finish(firstValid);
              }
            })
            .catch(() => {
              settledCount += 1;
              if (!finished && settledCount >= ids.length) {
                finish(firstValid);
              }
            });
        });
      });
    };

    const picked =
      (await probeBatch(primaryBatch)) ||
      (remainingBatch.length > 0 ? await probeBatch(remainingBatch) : null);

    if (!picked) {
      if (streamCache.size > 250) streamCache.clear();
      streamCache.set(effectiveCacheKey, { expiresAt: Date.now() + 25_000, stream: null });
      return null;
    }

    const resolved: AniembedSeResolvedStream = {
      provider: 'aniembed.se',
      providerId: picked.providerId,
      anilistId: cleanId,
      showId: meta.showId,
      episodeNumber: epNum,
      audioMode: effectiveMode,
      streamUrl: picked.streamUrl,
      referer: picked.referer,
      subtitles: picked.subtitles,
      intro: picked.intro,
      outro: picked.outro,
      hasSub,
      hasDub,
      latencyMs: Date.now() - startedAt,
    };

    if (streamCache.size > 250) streamCache.clear();
    streamCache.set(effectiveCacheKey, { expiresAt: Date.now() + 120_000, stream: resolved });
    return resolved;
  })().finally(() => {
    inflightStreamMap.delete(effectiveCacheKey);
  });

  inflightStreamMap.set(effectiveCacheKey, task);
  const resolvedStream = await task;
  return {
    stream: resolvedStream,
    dubConfirmedUnavailable,
    hasSub,
    hasDub,
  };
}

export async function checkAniembedSeAudioAvailability(params: {
  anilistId: string;
  episodeNumber: number;
}): Promise<{ verified: boolean; hasSub: boolean; hasDub: boolean }> {
  const meta = await fetchAniembedSeMeta(params.anilistId, params.episodeNumber, 'sub');
  if (!meta) {
    return { verified: false, hasSub: false, hasDub: false };
  }
  const hasSub = meta.subProviders.length > 0;
  const hasDub = meta.dubProviders.length > 0;
  return {
    verified: hasSub || hasDub,
    hasSub,
    hasDub,
  };
}
