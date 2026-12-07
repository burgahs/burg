import { wreqFetch } from '../../anivexa-api/core/wreq.js';

export interface AniPmSubtitleTrack {
  lang: string;
  url: string;
  referer: string;
}

export interface AniPmResolvedStream {
  provider: 'anipm';
  anilistId: string;
  episodeNumber: number;
  audioMode: 'sub' | 'dub';
  streamUrl: string;
  referer: string;
  subtitles: AniPmSubtitleTrack[];
  intro?: { start: number; end: number };
  outro?: { start: number; end: number };
  audioLang?: string | null;
  latencyMs: number;
}

interface AniPmEpisodeAvailability {
  number: number;
  sub: boolean;
  dub: boolean;
  subHard?: boolean;
  dubHard?: boolean;
}

interface AniPmPlayerMeta {
  anilistId: number;
  malId?: number;
  episodes: AniPmEpisodeAvailability[];
}

const ANIPM_ORIGIN = 'https://ani.pm';
const SETTLAR_ORIGIN = 'https://embed.settlar.io';
const ANIPM_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36';

const nonceCache = new Map<string, { expiresAt: number; nonce: string; referer: string }>();
const metaCache = new Map<string, { expiresAt: number; meta: AniPmPlayerMeta }>();
const streamCache = new Map<string, { expiresAt: number; stream: AniPmResolvedStream | null }>();
const inflightStreamMap = new Map<string, Promise<AniPmResolvedStream | null>>();
const audioAvailabilityCache = new Map<
  string,
  { expiresAt: number; data: { verified: boolean; hasSub: boolean; hasDub: boolean } }
>();

function isSafePublicHttpUrl(rawUrl: string, base?: string): URL | null {
  try {
    const parsed = base ? new URL(rawUrl, base) : new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    if (
      !host ||
      !host.includes('.') ||
      /^\d+$/.test(host) ||
      /^(?:0x[0-9a-f]+|0[0-7]+)(?:\.|$)/i.test(host) ||
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::' ||
      host === '[::]' ||
      host === '::1' ||
      host === '[::1]' ||
      host === 'metadata.google.internal' ||
      host.endsWith('.local') ||
      host.endsWith('.localhost') ||
      host.endsWith('.internal') ||
      host.endsWith('.arpa') ||
      /^0\./.test(host) ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^\[?::ffff:/i.test(host) ||
      /^\[?fe80:/i.test(host) ||
      /^\[?f[cd][0-9a-f]{2}:/i.test(host)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function fetchJsonWithTimeout<T>(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 4500,
  useWreq = false,
  warmUrl?: string
): Promise<{ ok: boolean; status: number; data: T | null }> {
  const safeTarget = isSafePublicHttpUrl(url);
  if (!safeTarget) return { ok: false, status: 400, data: null };

  const isServerless = Boolean(
    process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NOW_REGION
  );
  const wreqAllowed =
    useWreq &&
    process.env.BURG_DISABLE_WREQ !== '1' &&
    (!isServerless || process.env.BURG_FORCE_WREQ === '1');

  const deadline = Date.now() + timeoutMs;

  if (wreqAllowed) {
    const wreqTimeout = Math.min(timeoutMs, 3200);
    try {
      const wreqRes = await Promise.race([
        wreqFetch(safeTarget.href, {
          session: 'anipm',
          browser: 'chrome_149',
          os: 'windows',
          timeoutMs: wreqTimeout,
          signal: AbortSignal.timeout(wreqTimeout),
          ...(warmUrl
            ? {
                warm: [
                  {
                    url: warmUrl,
                    headers: {
                      'User-Agent': ANIPM_UA,
                      Referer: headers.Referer || safeTarget.origin,
                    },
                  },
                ],
              }
            : {}),
          headers,
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('wreq timeout')), wreqTimeout)
        ),
      ]);
      if (wreqRes.url && !isSafePublicHttpUrl(wreqRes.url)) {
        return { ok: false, status: 400, data: null };
      }
      const text = await wreqRes.text().catch(() => '');
      if (wreqRes.ok && text) {
        try {
          return { ok: true, status: wreqRes.status, data: JSON.parse(text) as T };
        } catch {
          // Fall through to standard fetch below
        }
      }
    } catch {
      // Fall through cleanly to native fetch below
    }
  }

  const remainingMs = Math.max(900, deadline - Date.now());
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), remainingMs);
  try {
    const res = await fetch(safeTarget.href, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    if (res.url && !isSafePublicHttpUrl(res.url)) {
      return { ok: false, status: 400, data: null };
    }
    const text = await res.text().catch(() => '');
    if (!res.ok || !text) {
      return { ok: false, status: res.status, data: null };
    }
    try {
      return { ok: true, status: res.status, data: JSON.parse(text) as T };
    } catch {
      return { ok: false, status: res.status, data: null };
    }
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchNonce(
  cleanId: string,
  episodeNumber: number,
  audioMode: 'sub' | 'dub',
  forceRefresh = false
): Promise<{ nonce: string; referer: string } | null> {
  const cached = !forceRefresh ? nonceCache.get(cleanId) : undefined;
  if (cached && cached.expiresAt > Date.now()) {
    return { nonce: cached.nonce, referer: cached.referer };
  }

  const embedUrl = `${ANIPM_ORIGIN}/embed/ani/${encodeURIComponent(cleanId)}/${episodeNumber}/${audioMode}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3200);
  try {
    const res = await fetch(embedUrl, {
      headers: {
        'User-Agent': ANIPM_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        Referer: `${ANIPM_ORIGIN}/`,
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const html = await res.text().catch(() => '');
    const match = html.match(
      /<script[^>]*id=["']anipm-embed-config["'][^>]*>([\s\S]*?)<\/script>/i
    );
    if (!match?.[1]) return null;
    const parsed = JSON.parse(match[1]) as { nonce?: unknown };
    const nonce = typeof parsed?.nonce === 'string' ? parsed.nonce.trim() : '';
    if (!nonce) return null;

    if (nonceCache.size > 250) nonceCache.clear();
    nonceCache.set(cleanId, {
      expiresAt: Date.now() + 180_000,
      nonce,
      referer: embedUrl,
    });
    return { nonce, referer: embedUrl };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchPlayerMeta(
  cleanId: string,
  nonce: string,
  referer: string
): Promise<AniPmPlayerMeta | null> {
  const cached = metaCache.get(cleanId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.meta;
  }

  const metaUrl = `${ANIPM_ORIGIN}/api/partner/v1/player-meta?n=${encodeURIComponent(nonce)}&id=${encodeURIComponent(cleanId)}&adult=1`;
  const res = await fetchJsonWithTimeout<{
    anilistId?: number;
    malId?: number;
    episodes?: Array<{
      number?: number;
      sub?: boolean;
      dub?: boolean;
      subHard?: boolean;
      dubHard?: boolean;
    }>;
  }>(
    metaUrl,
    {
      'User-Agent': ANIPM_UA,
      Accept: 'application/json, text/plain, */*',
      Referer: referer,
      Origin: ANIPM_ORIGIN,
    },
    3200
  );

  if (!res.ok || !res.data || !Array.isArray(res.data.episodes)) {
    return null;
  }

  const normalized: AniPmPlayerMeta = {
    anilistId: Number(res.data.anilistId) || Number(cleanId),
    malId: Number(res.data.malId) || undefined,
    episodes: res.data.episodes
      .filter((ep) => Number.isFinite(Number(ep?.number)))
      .map((ep) => ({
        number: Number(ep.number),
        sub: Boolean(ep.sub),
        dub: Boolean(ep.dub),
        subHard: Boolean(ep.subHard),
        dubHard: Boolean(ep.dubHard),
      })),
  };

  if (metaCache.size > 250) metaCache.clear();
  metaCache.set(cleanId, {
    expiresAt: Date.now() + 300_000,
    meta: normalized,
  });

  return normalized;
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

function normalizeSubtitleLabel(rawLabel: unknown, rawSrclang: unknown): string {
  const label = String(rawLabel || '').trim();
  const code = String(rawSrclang || '').trim().toLowerCase();
  if (label && !/^und$/i.test(label) && !/^subtitle$/i.test(label)) {
    return label;
  }
  if (code.startsWith('en')) return 'English';
  if (code.startsWith('hi')) return 'Hindi';
  if (code.startsWith('es')) return 'Spanish';
  if (code.startsWith('ar')) return 'Arabic';
  if (code.startsWith('fr')) return 'French';
  if (code.startsWith('de')) return 'German';
  if (code.startsWith('pt')) return 'Portuguese';
  if (code.startsWith('ja')) return 'Japanese';
  return label || (code ? code.toUpperCase() : 'English');
}

interface PartnerSessionPayload {
  embedUrl?: string;
  token?: string;
  availability?: {
    sub?: boolean;
    dub?: boolean;
    subHard?: boolean;
    dubHard?: boolean;
  };
  skip?: {
    op?: { start?: number; end?: number } | null;
    ed?: { start?: number; end?: number } | null;
  } | null;
}

interface SettlarSessionPayload {
  source?: string;
  sources?: Array<{ file?: string; url?: string }>;
  subtitles?: Array<{ url?: string; src?: string; file?: string; label?: string; srclang?: string; lang?: string }>;
  tracks?: Array<{ url?: string; src?: string; file?: string; label?: string; srclang?: string; lang?: string }>;
  audioLang?: string;
  audio?: string;
}

async function extractAniPmForMode(
  cleanId: string,
  episodeNumber: number,
  audioMode: 'sub' | 'dub'
): Promise<{
  stream: AniPmResolvedStream | null;
  availability?: { sub: boolean; dub: boolean };
}> {
  const cacheKey = `${cleanId}:${episodeNumber}:${audioMode}`;
  const cached = streamCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    const cachedAvail = audioAvailabilityCache.get(`${cleanId}:${episodeNumber}`);
    return {
      stream: cached.stream,
      availability: cachedAvail
        ? { sub: cachedAvail.data.hasSub, dub: cachedAvail.data.hasDub }
        : undefined,
    };
  }

  const existingInFlight = inflightStreamMap.get(cacheKey);
  if (existingInFlight) {
    const stream = await existingInFlight;
    const cachedAvail = audioAvailabilityCache.get(`${cleanId}:${episodeNumber}`);
    return {
      stream,
      availability: cachedAvail
        ? { sub: cachedAvail.data.hasSub, dub: cachedAvail.data.hasDub }
        : undefined,
    };
  }

  let observedAvailability: { sub: boolean; dub: boolean } | undefined;

  const task = (async (): Promise<AniPmResolvedStream | null> => {
    const startedAt = Date.now();
    let nonceInfo = await fetchNonce(cleanId, episodeNumber, audioMode);
    if (!nonceInfo) return null;

    const requestPartnerSession = async (hardsub: 0 | 1, retryNonce = false) => {
      if (retryNonce) {
        const refreshed = await fetchNonce(cleanId, episodeNumber, audioMode, true);
        if (!refreshed) return null;
        nonceInfo = refreshed;
      }
      const sessUrl = `${ANIPM_ORIGIN}/api/partner/v1/session?n=${encodeURIComponent(
        nonceInfo!.nonce
      )}&id=${encodeURIComponent(cleanId)}&adult=1&ep=${episodeNumber}&lang=${audioMode}&hardsub=${hardsub}`;
      return fetchJsonWithTimeout<PartnerSessionPayload>(
        sessUrl,
        {
          'User-Agent': ANIPM_UA,
          Accept: 'application/json, text/plain, */*',
          Referer: nonceInfo!.referer,
          Origin: ANIPM_ORIGIN,
        },
        3200
      );
    };

    let partnerRes = await requestPartnerSession(0);
    if (!partnerRes || partnerRes.status === 401 || partnerRes.status === 403) {
      partnerRes = await requestPartnerSession(0, true);
    }

    if (partnerRes?.data?.availability) {
      const av = partnerRes.data.availability;
      observedAvailability = {
        sub: Boolean(av.sub || av.subHard),
        dub: Boolean(av.dub || av.dubHard),
      };
      if (audioAvailabilityCache.size > 250) audioAvailabilityCache.clear();
      audioAvailabilityCache.set(`${cleanId}:${episodeNumber}`, {
        expiresAt: Date.now() + 240_000,
        data: {
          verified: observedAvailability.sub || observedAvailability.dub,
          hasSub: observedAvailability.sub,
          hasDub: observedAvailability.dub,
        },
      });
    }

    // Check availability upfront: if this requested audio mode is absent, don't waste Settlar call
    if (
      observedAvailability &&
      ((audioMode === 'dub' && !observedAvailability.dub) ||
        (audioMode === 'sub' && !observedAvailability.sub))
    ) {
      if (streamCache.size > 250) streamCache.clear();
      streamCache.set(cacheKey, { expiresAt: Date.now() + 60_000, stream: null });
      return null;
    }

    // Fallback to hardsub variant if softsub session missing when hardsub is marked available
    if (
      (!partnerRes?.ok || !partnerRes.data?.token) &&
      partnerRes?.data?.availability?.[`${audioMode}Hard` as 'subHard' | 'dubHard']
    ) {
      const hardRes = await requestPartnerSession(1);
      if (hardRes?.ok && hardRes.data?.token) {
        partnerRes = hardRes;
      }
    }

    const sessionData = partnerRes?.data;
    if (!partnerRes?.ok || !sessionData?.token || !sessionData?.embedUrl) {
      if (streamCache.size > 250) streamCache.clear();
      streamCache.set(cacheKey, { expiresAt: Date.now() + 45_000, stream: null });
      return null;
    }

    const safeEmbedUrl = isSafePublicHttpUrl(sessionData.embedUrl);
    if (!safeEmbedUrl) {
      return null;
    }

    const settlarSessionUrl = `${SETTLAR_ORIGIN}/api/embed/session?t=${encodeURIComponent(
      sessionData.token
    )}`;
    const settlarRes = await fetchJsonWithTimeout<SettlarSessionPayload>(
      settlarSessionUrl,
      {
        'User-Agent': ANIPM_UA,
        Accept: 'application/json, text/plain, */*',
        Referer: safeEmbedUrl.href,
        Origin: SETTLAR_ORIGIN,
      },
      4000,
      true,
      `${SETTLAR_ORIGIN}/`
    );

    const payload = settlarRes.data;
    const rawSource =
      payload?.source ||
      payload?.sources?.[0]?.file ||
      payload?.sources?.[0]?.url ||
      '';
    const safeStream = rawSource ? isSafePublicHttpUrl(rawSource, SETTLAR_ORIGIN) : null;
    if (!settlarRes.ok || !safeStream) {
      if (streamCache.size > 250) streamCache.clear();
      streamCache.set(cacheKey, { expiresAt: Date.now() + 45_000, stream: null });
      return null;
    }

    const subtitles: AniPmSubtitleTrack[] = [];
    const seenSubUrls = new Set<string>();
    const rawSubList = Array.isArray(payload?.subtitles)
      ? payload.subtitles
      : Array.isArray(payload?.tracks)
        ? payload.tracks
        : [];
    for (const sub of rawSubList) {
      const rawFile = sub?.url || sub?.src || sub?.file || '';
      const safeSub = rawFile ? isSafePublicHttpUrl(rawFile, ANIPM_ORIGIN) : null;
      if (!safeSub || /\.ass(\?|$)/i.test(safeSub.pathname) || seenSubUrls.has(safeSub.href)) {
        continue;
      }
      seenSubUrls.add(safeSub.href);
      subtitles.push({
        lang: normalizeSubtitleLabel(sub?.label || sub?.lang, sub?.srclang || sub?.lang),
        url: safeSub.href,
        referer: safeEmbedUrl.href,
      });
    }

    const resolved: AniPmResolvedStream = {
      provider: 'anipm',
      anilistId: cleanId,
      episodeNumber,
      audioMode,
      streamUrl: safeStream.href,
      referer: `${safeEmbedUrl.origin}/`,
      subtitles,
      intro: sanitizeSkipSegment(sessionData.skip?.op),
      outro: sanitizeSkipSegment(sessionData.skip?.ed),
      audioLang: payload?.audioLang || payload?.audio || null,
      latencyMs: Date.now() - startedAt,
    };

    if (streamCache.size > 250) streamCache.clear();
    streamCache.set(cacheKey, { expiresAt: Date.now() + 180_000, stream: resolved });
    return resolved;
  })().finally(() => {
    inflightStreamMap.delete(cacheKey);
  });

  inflightStreamMap.set(cacheKey, task);
  const stream = await task;
  const cachedAvail = audioAvailabilityCache.get(`${cleanId}:${episodeNumber}`);
  return {
    stream,
    availability:
      observedAvailability ||
      (cachedAvail ? { sub: cachedAvail.data.hasSub, dub: cachedAvail.data.hasDub } : undefined),
  };
}

export async function checkAniPmAudioAvailability(params: {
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

  const nonceInfo = await fetchNonce(cleanId, epNum, 'sub');
  if (!nonceInfo) {
    return { verified: false, hasSub: false, hasDub: false };
  }

  const meta = await fetchPlayerMeta(cleanId, nonceInfo.nonce, nonceInfo.referer);
  const epEntry = meta?.episodes.find((ep) => ep.number === epNum);
  if (epEntry) {
    const data = {
      verified: Boolean(epEntry.sub || epEntry.dub || epEntry.subHard || epEntry.dubHard),
      hasSub: Boolean(epEntry.sub || epEntry.subHard),
      hasDub: Boolean(epEntry.dub || epEntry.dubHard),
    };
    if (data.verified) {
      if (audioAvailabilityCache.size > 250) audioAvailabilityCache.clear();
      audioAvailabilityCache.set(availKey, {
        expiresAt: Date.now() + 240_000,
        data,
      });
    }
    return data;
  }

  // Fallback check via single partner session call (which returns episode availability)
  const sessRes = await fetchJsonWithTimeout<PartnerSessionPayload>(
    `${ANIPM_ORIGIN}/api/partner/v1/session?n=${encodeURIComponent(
      nonceInfo.nonce
    )}&id=${encodeURIComponent(cleanId)}&adult=1&ep=${epNum}&lang=sub&hardsub=0`,
    {
      'User-Agent': ANIPM_UA,
      Accept: 'application/json, text/plain, */*',
      Referer: nonceInfo.referer,
      Origin: ANIPM_ORIGIN,
    },
    3500
  );

  const av = sessRes.data?.availability;
  if (av) {
    const data = {
      verified: Boolean(av.sub || av.dub || av.subHard || av.dubHard),
      hasSub: Boolean(av.sub || av.subHard),
      hasDub: Boolean(av.dub || av.dubHard),
    };
    if (data.verified) {
      if (audioAvailabilityCache.size > 250) audioAvailabilityCache.clear();
      audioAvailabilityCache.set(availKey, {
        expiresAt: Date.now() + 240_000,
        data,
      });
    }
    return data;
  }

  return { verified: false, hasSub: false, hasDub: false };
}

export async function resolveAniPmStream(params: {
  anilistId: string;
  episodeNumber: number;
  audioMode: 'sub' | 'dub';
}): Promise<{
  stream: AniPmResolvedStream | null;
  dubConfirmedUnavailable: boolean;
  hasSub: boolean;
  hasDub: boolean;
}> {
  const cleanId = String(params.anilistId || '').replace(/^anilist-/i, '').trim();
  const epNum = Math.max(1, Math.floor(params.episodeNumber) || 1);
  if (!/^\d+$/.test(cleanId)) {
    return { stream: null, dubConfirmedUnavailable: false, hasSub: false, hasDub: false };
  }

  const first = await extractAniPmForMode(cleanId, epNum, params.audioMode);
  let stream = first.stream;
  let availability = first.availability;
  let dubConfirmedUnavailable = false;

  if (!stream && params.audioMode === 'dub') {
    dubConfirmedUnavailable = true;
    const subFallback = await extractAniPmForMode(cleanId, epNum, 'sub');
    stream = subFallback.stream;
    availability = subFallback.availability || availability;
  }

  if (!stream) {
    return {
      stream: null,
      dubConfirmedUnavailable,
      hasSub: availability?.sub ?? false,
      hasDub: availability?.dub ?? false,
    };
  }

  if (!availability) {
    void checkAniPmAudioAvailability({ anilistId: cleanId, episodeNumber: epNum }).catch(() => {});
  }

  const hasSub = availability ? availability.sub : stream.audioMode === 'sub';
  const hasDub = dubConfirmedUnavailable
    ? false
    : availability
      ? availability.dub
      : stream.audioMode === 'dub';

  return {
    stream,
    dubConfirmedUnavailable,
    hasSub,
    hasDub,
  };
}
