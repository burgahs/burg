export interface AnimeEmbedSubtitleTrack {
  lang: string;
  url: string;
  referer: string;
}

export interface AnimeEmbedResolvedStream {
  provider: 'animeembed';
  anilistId: string;
  episodeNumber: number;
  audioMode: 'sub' | 'dub';
  serverNum: 1 | 2;
  streamUrl: string;
  referer: string;
  subtitles: AnimeEmbedSubtitleTrack[];
  intro?: { start: number; end: number };
  outro?: { start: number; end: number };
  latencyMs: number;
}

const ANIMEEMBED_ORIGIN = 'https://animeembed.com';
const ANIMEEMBED_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36';

const streamCache = new Map<
  string,
  { expiresAt: number; stream: AnimeEmbedResolvedStream | null }
>();
const inflightStreamMap = new Map<string, Promise<AnimeEmbedResolvedStream | null>>();
const audioAvailabilityCache = new Map<
  string,
  { expiresAt: number; data: { verified: boolean; hasSub: boolean; hasDub: boolean } }
>();

function normalizeAnimeEmbedLabel(rawLabel: string): string {
  const clean = String(rawLabel || '').trim();
  if (!clean) return 'English';
  const parenDup = clean.match(/^([^(]+?)\s*\(\s*-\s*(.+)\)$/);
  if (parenDup) {
    const base = parenDup[1].trim();
    const detail = parenDup[2].trim();
    if (detail.toLowerCase().startsWith(base.toLowerCase())) {
      const inner = detail.slice(base.length).trim().replace(/^[(-]\s*/, '').replace(/\)$/, '').trim();
      return inner ? `${base} (${inner})` : base;
    }
    return `${base} (${detail})`;
  }
  return clean;
}

function parseEmbedConfigSession(html: string): string {
  const match = html.match(/<script[^>]*id=["']config["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!match?.[1]) return '';
  try {
    const parsed = JSON.parse(match[1]) as { session?: unknown };
    return typeof parsed?.session === 'string' ? parsed.session.trim() : '';
  } catch {
    return '';
  }
}

async function fetchTextWithTimeout(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<{ ok: boolean; status: number; text: string }> {
  if (externalSignal?.aborted) {
    return { ok: false, status: 0, text: '' };
  }
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    const text = await res.text().catch(() => '');
    return { ok: res.ok, status: res.status, text };
  } catch {
    return { ok: false, status: 0, text: '' };
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

function resolveAbsoluteAnimeEmbedUrl(rawPath: string): string | null {
  const trimmed = String(rawPath || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed, ANIMEEMBED_ORIGIN);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function sanitizeSkipSegment(
  seg: unknown
): { start: number; end: number } | undefined {
  if (!seg || typeof seg !== 'object') return undefined;
  const obj = seg as { start?: unknown; end?: unknown };
  const start = Number(obj.start);
  const end = Number(obj.end);
  if (Number.isFinite(start) && Number.isFinite(end) && end > start && start >= 0) {
    return { start, end };
  }
  return undefined;
}

async function extractAnimeEmbedForMode(
  anilistId: string,
  episodeNumber: number,
  audioMode: 'sub' | 'dub',
  timeoutMs = 2000
): Promise<AnimeEmbedResolvedStream | null> {
  const cleanId = String(anilistId || '').replace(/^anilist-/i, '').trim();
  if (!cleanId) return null;
  const epNum = Math.max(1, Math.floor(episodeNumber) || 1);
  const cacheKey = `${cleanId}:${epNum}:${audioMode}`;

  const cached = streamCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.stream;
  }

  const existing = inflightStreamMap.get(cacheKey);
  if (existing) {
    return existing;
  }

  const task = (async (): Promise<AnimeEmbedResolvedStream | null> => {
    const startedAt = Date.now();
    const embedUrl = `${ANIMEEMBED_ORIGIN}/embed/ani/${encodeURIComponent(cleanId)}/${epNum}?track=${audioMode}&autoPlay=0&muted=0&autoSkip=1&autoNext=0&start=0&accent=f47521`;

    const embedRes = await fetchTextWithTimeout(
      embedUrl,
      {
        'User-Agent': ANIMEEMBED_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        Referer: `${ANIMEEMBED_ORIGIN}/`,
      },
      Math.min(timeoutMs, 1800)
    );
    if (!embedRes.ok || !embedRes.text) {
      if (streamCache.size > 250) streamCache.clear();
      streamCache.set(cacheKey, { expiresAt: Date.now() + 180_000, stream: null });
      return null;
    }

    const session = parseEmbedConfigSession(embedRes.text);
    if (!session) {
      if (streamCache.size > 250) streamCache.clear();
      streamCache.set(cacheKey, { expiresAt: Date.now() + 180_000, stream: null });
      return null;
    }

    const serversToTry: Array<1 | 2> = [1, 2];
    const raceController = new AbortController();
    const resolved = await Promise.any(
      serversToTry.map(async (srvNum): Promise<AnimeEmbedResolvedStream> => {
        const apiUrl = `${ANIMEEMBED_ORIGIN}/internal/source?session=${encodeURIComponent(session)}&server=${srvNum}`;
        const srcRes = await fetchTextWithTimeout(
          apiUrl,
          {
            'User-Agent': ANIMEEMBED_UA,
            Accept: 'application/json, text/plain, */*',
            Referer: embedUrl,
            Origin: ANIMEEMBED_ORIGIN,
          },
          Math.min(timeoutMs, 2000),
          raceController.signal
        );
        if (!srcRes.ok || !srcRes.text) {
          throw new Error(`AnimeEmbed server ${srvNum} unavailable`);
        }

        interface AnimeEmbedSourcePayload {
          source?: string;
          intro?: unknown;
          outro?: unknown;
          tracks?: Array<{ file?: string; url?: string; label?: string; kind?: string }>;
        }
        let payload: AnimeEmbedSourcePayload | null = null;
        try {
          payload = JSON.parse(srcRes.text) as AnimeEmbedSourcePayload;
        } catch {
          payload = null;
        }

        const absStreamUrl = payload?.source ? resolveAbsoluteAnimeEmbedUrl(payload.source) : null;
        if (!absStreamUrl) {
          throw new Error(`AnimeEmbed server ${srvNum} missing source`);
        }

        const subtitles: AnimeEmbedSubtitleTrack[] = [];
        const seenSubUrls = new Set<string>();
        if (Array.isArray(payload?.tracks)) {
          for (const t of payload.tracks) {
            const kind = String(t?.kind || '').toLowerCase();
            const rawLabel = String(t?.label || '').trim();
            if (kind === 'thumbnails' || /thumbnail|storyboard|thumbs/i.test(`${kind} ${rawLabel}`)) {
              continue;
            }
            const rawFile = t?.file || t?.url || '';
            const absSub = resolveAbsoluteAnimeEmbedUrl(rawFile);
            if (!absSub || seenSubUrls.has(absSub)) continue;
            seenSubUrls.add(absSub);
            subtitles.push({
              lang: normalizeAnimeEmbedLabel(rawLabel),
              url: absSub,
              referer: embedUrl,
            });
          }
        }

        const streamResult: AnimeEmbedResolvedStream = {
          provider: 'animeembed',
          anilistId: cleanId,
          episodeNumber: epNum,
          audioMode,
          serverNum: srvNum,
          streamUrl: absStreamUrl,
          referer: embedUrl,
          subtitles,
          intro: sanitizeSkipSegment(payload?.intro),
          outro: sanitizeSkipSegment(payload?.outro),
          latencyMs: Date.now() - startedAt,
        };
        raceController.abort();
        return streamResult;
      })
    ).catch(() => null);

    if (resolved) {
      if (streamCache.size > 250) streamCache.clear();
      streamCache.set(cacheKey, { expiresAt: Date.now() + 120_000, stream: resolved });
      return resolved;
    }

    if (streamCache.size > 250) streamCache.clear();
    streamCache.set(cacheKey, { expiresAt: Date.now() + 45_000, stream: null });
    return null;
  })().finally(() => {
    inflightStreamMap.delete(cacheKey);
  });

  inflightStreamMap.set(cacheKey, task);
  return task;
}

export async function resolveAnimeEmbedStream(params: {
  anilistId: string;
  episodeNumber: number;
  audioMode: 'sub' | 'dub';
}): Promise<{
  stream: AnimeEmbedResolvedStream | null;
  dubConfirmedUnavailable: boolean;
  hasSub: boolean;
  hasDub: boolean;
}> {
  const cleanId = String(params.anilistId || '').replace(/^anilist-/i, '').trim();
  const epNum = Math.max(1, Math.floor(params.episodeNumber) || 1);

  if (!/^\d+$/.test(cleanId)) {
    return { stream: null, dubConfirmedUnavailable: false, hasSub: false, hasDub: false };
  }

  const availKey = `${cleanId}:${epNum}`;
  const cachedAvailBefore = audioAvailabilityCache.get(availKey);
  const initialOtherMode: 'sub' | 'dub' = params.audioMode === 'sub' ? 'dub' : 'sub';
  const concurrentOtherPromise =
    cachedAvailBefore && cachedAvailBefore.expiresAt > Date.now()
      ? Promise.resolve(
          params.audioMode === 'sub' ? cachedAvailBefore.data.hasDub : cachedAvailBefore.data.hasSub
        )
      : extractAnimeEmbedForMode(cleanId, epNum, initialOtherMode, 3000)
          .then((res) => Boolean(res))
          .catch(() => false);

  let stream = await extractAnimeEmbedForMode(cleanId, epNum, params.audioMode);
  let dubConfirmedUnavailable = false;

  if (!stream && params.audioMode === 'dub') {
    dubConfirmedUnavailable = true;
    stream = await extractAnimeEmbedForMode(cleanId, epNum, 'sub');
  }

  if (!stream) {
    return {
      stream: null,
      dubConfirmedUnavailable,
      hasSub: false,
      hasDub: false,
    };
  }

  let otherAvailable = false;
  if (!dubConfirmedUnavailable) {
    const cachedAvail = audioAvailabilityCache.get(availKey);
    if (cachedAvail && cachedAvail.expiresAt > Date.now()) {
      otherAvailable = stream.audioMode === 'sub' ? cachedAvail.data.hasDub : cachedAvail.data.hasSub;
    } else if (stream.audioMode === params.audioMode) {
      // Primary finished; give the concurrent other-mode probe up to 250ms to finish cleanly, else cache in background
      otherAvailable = await Promise.race([
        concurrentOtherPromise,
        new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 80)),
      ]);
      void concurrentOtherPromise.then((actualOther) => {
        const finalSub = stream!.audioMode === 'sub' ? true : actualOther;
        const finalDub = stream!.audioMode === 'dub' ? true : actualOther;
        if (audioAvailabilityCache.size > 250) audioAvailabilityCache.clear();
        audioAvailabilityCache.set(availKey, {
          expiresAt: Date.now() + 180_000,
          data: { verified: finalSub || finalDub, hasSub: finalSub, hasDub: finalDub },
        });
      });
    } else {
      otherAvailable = false;
    }
  }

  const hasSub = stream.audioMode === 'sub' ? true : otherAvailable;
  const hasDub = stream.audioMode === 'dub' ? true : dubConfirmedUnavailable ? false : otherAvailable;

  if (cachedAvailBefore?.expiresAt && cachedAvailBefore.expiresAt > Date.now()) {
    audioAvailabilityCache.set(availKey, {
      expiresAt: Date.now() + 180_000,
      data: { verified: hasSub || hasDub, hasSub, hasDub },
    });
  }

  return {
    stream,
    dubConfirmedUnavailable,
    hasSub,
    hasDub,
  };
}

export async function checkAnimeEmbedAudioAvailability(params: {
  anilistId: string;
  episodeNumber: number;
}): Promise<{ verified: boolean; hasSub: boolean; hasDub: boolean }> {
  const cleanId = String(params.anilistId || '').replace(/^anilist-/i, '').trim();
  const epNum = Math.max(1, Math.floor(params.episodeNumber) || 1);
  if (!/^\d+$/.test(cleanId)) {
    return { verified: false, hasSub: false, hasDub: false };
  }

  const availKey = `${cleanId}:${epNum}`;
  const cached = audioAvailabilityCache.get(availKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const [subStream, dubStream] = await Promise.all([
    extractAnimeEmbedForMode(cleanId, epNum, 'sub', 4500),
    extractAnimeEmbedForMode(cleanId, epNum, 'dub', 4500),
  ]);

  const data = {
    verified: Boolean(subStream || dubStream),
    hasSub: Boolean(subStream),
    hasDub: Boolean(dubStream),
  };

  if (data.verified) {
    if (audioAvailabilityCache.size > 250) audioAvailabilityCache.clear();
    audioAvailabilityCache.set(availKey, {
      expiresAt: Date.now() + 180_000,
      data,
    });
  }

  return data;
}
