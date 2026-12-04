import { gunzipSync } from 'node:zlib';

const OS_API_V1_BASE = 'https://api.opensubtitles.com/api/v1';
const OS_REST_PUBLIC_BASE = 'https://rest.opensubtitles.org';
const OS_USER_AGENT = 'BURG-Streaming v2.5.0';

export interface OpenSubtitleResult {
  id: string;
  fileId?: number;
  lang: string;
  code: string;
  fileName: string;
  url: string;
  downloads: number;
  source: 'OpenSubtitles';
}

const ISO_LANG_NAMES: Record<string, string> = {
  en: 'English',
  eng: 'English',
  hi: 'Hindi',
  hin: 'Hindi',
  ja: 'Japanese',
  jpn: 'Japanese',
  es: 'Spanish',
  spa: 'Spanish',
  fr: 'French',
  fre: 'French',
  fra: 'French',
  de: 'German',
  ger: 'German',
  deu: 'German',
  pt: 'Portuguese',
  por: 'Portuguese',
  pb: 'Portuguese (BR)',
  'pt-br': 'Portuguese (BR)',
  pob: 'Portuguese (BR)',
  ru: 'Russian',
  rus: 'Russian',
  ar: 'Arabic',
  ara: 'Arabic',
  id: 'Indonesian',
  ind: 'Indonesian',
  ko: 'Korean',
  kor: 'Korean',
  zh: 'Chinese',
  zt: 'Chinese (Traditional)',
  chi: 'Chinese',
  zho: 'Chinese',
  'zh-cn': 'Chinese',
  ea: 'Spanish (LA)',
  bn: 'Bengali',
  ben: 'Bengali',
  ta: 'Tamil',
  tam: 'Tamil',
  te: 'Telugu',
  tel: 'Telugu',
  ur: 'Urdu',
  urd: 'Urdu',
  ms: 'Malay',
  may: 'Malay',
  msa: 'Malay',
  it: 'Italian',
  ita: 'Italian',
  tr: 'Turkish',
  tur: 'Turkish',
  vi: 'Vietnamese',
  vie: 'Vietnamese',
  tl: 'Filipino',
  tgl: 'Filipino',
  th: 'Thai',
  tha: 'Thai',
  pl: 'Polish',
  pol: 'Polish',
  fa: 'Persian',
  per: 'Persian',
};

function normalizeOsLangLabel(codeRaw?: string | null): { label: string; code: string } {
  const c = String(codeRaw || 'en').trim().toLowerCase();
  const label = ISO_LANG_NAMES[c] || c.toUpperCase() || 'English';
  return { label, code: c.slice(0, 3) };
}

function cleanQueryTitle(raw: string): string {
  return String(raw || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\s+(season|part|cour)\s*\d+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function decompressSubtitleBufferIfNeeded(buf: Buffer): string {
  // Check GZIP magic bytes 0x1f 0x8b
  if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    try {
      return gunzipSync(buf).toString('utf8');
    } catch {
      // Fallback to raw utf8
    }
  }
  return buf.toString('utf8');
}

class OpenSubtitlesClient {
  private authToken: string | null = null;
  private authTokenExpiresAt = 0;

  private searchCache = new Map<
    string,
    { expiresAt: number; results: OpenSubtitleResult[] }
  >();
  private downloadUrlCache = new Map<string, { expiresAt: number; link: string }>();

  getApiKey(): string {
    return String(process.env.OPENSUBTITLES_API_KEY || '').trim();
  }

  private getCredentials(): { username: string; password: string } | null {
    const username = String(process.env.OPENSUBTITLES_USERNAME || '').trim();
    const password = String(process.env.OPENSUBTITLES_PASSWORD || '').trim();
    if (!username || !password) return null;
    return { username, password };
  }

  private async ensureAuthToken(force = false): Promise<string | null> {
    const apiKey = this.getApiKey();
    const creds = this.getCredentials();
    if (!apiKey || !creds) return null;
    if (!force && this.authToken && this.authTokenExpiresAt > Date.now()) {
      return this.authToken;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const resp = await fetch(`${OS_API_V1_BASE}/login`, {
        method: 'POST',
        headers: {
          'Api-Key': apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': OS_USER_AGENT,
        },
        body: JSON.stringify({
          username: creds.username,
          password: creds.password,
        }),
        signal: controller.signal,
      });
      if (!resp.ok) return null;
      const data = (await resp.json().catch(() => null)) as { token?: string } | null;
      if (data?.token) {
        this.authToken = data.token;
        this.authTokenExpiresAt = Date.now() + 12 * 60 * 60_000;
        return data.token;
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async resolveDownloadLink(fileId: number): Promise<string | null> {
    const apiKey = this.getApiKey();
    if (!apiKey || !Number.isFinite(fileId) || fileId <= 0) return null;

    const cacheKey = String(fileId);
    const cached = this.downloadUrlCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.link;
    }

    const token = await this.ensureAuthToken(false);
    const attemptDownload = async (bearerToken: string | null): Promise<{ status: number; link?: string }> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      try {
        const headers: Record<string, string> = {
          'Api-Key': apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': OS_USER_AGENT,
        };
        if (bearerToken) {
          headers.Authorization = `Bearer ${bearerToken}`;
        }
        const resp = await fetch(`${OS_API_V1_BASE}/download`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ file_id: fileId, sub_format: 'webvtt' }),
          signal: controller.signal,
        });
        if (!resp.ok) return { status: resp.status };
        const json = (await resp.json().catch(() => null)) as { link?: string } | null;
        return { status: resp.status, link: json?.link };
      } catch {
        return { status: 0 };
      } finally {
        clearTimeout(timer);
      }
    };

    let res = await attemptDownload(token);
    if (res.status === 401 && this.getCredentials()) {
      const refreshed = await this.ensureAuthToken(true);
      res = await attemptDownload(refreshed);
    }

    if (res.link) {
      this.downloadUrlCache.set(cacheKey, {
        expiresAt: Date.now() + 90 * 60_000,
        link: res.link,
      });
      return res.link;
    }
    return null;
  }

  private async searchViaApiV1(params: {
    query: string;
    episodeNumber?: number;
    seasonNumber?: number;
    languages?: string;
  }): Promise<OpenSubtitleResult[]> {
    const apiKey = this.getApiKey();
    if (!apiKey) return [];

    const qs = new URLSearchParams({
      query: params.query,
    });
    if (params.episodeNumber && params.episodeNumber > 0) {
      qs.set('episode_number', String(params.episodeNumber));
    }
    if (params.seasonNumber && params.seasonNumber > 0) {
      qs.set('season_number', String(params.seasonNumber));
    }
    if (params.languages) {
      qs.set('languages', params.languages);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(`${OS_API_V1_BASE}/subtitles?${qs.toString()}`, {
        headers: {
          'Api-Key': apiKey,
          Accept: 'application/json',
          'User-Agent': OS_USER_AGENT,
        },
        signal: controller.signal,
      });
      if (!resp.ok) return [];
      const json = (await resp.json().catch(() => null)) as { data?: any[] } | null;
      const rows = Array.isArray(json?.data) ? json.data : [];

      const mapped: OpenSubtitleResult[] = [];
      const seenLangs = new Set<string>();
      for (const row of rows) {
        const attr = row?.attributes;
        const firstFile = Array.isArray(attr?.files) ? attr.files[0] : null;
        const fileId = Number(firstFile?.file_id);
        if (!Number.isFinite(fileId) || fileId <= 0) continue;
        const { label, code } = normalizeOsLangLabel(attr?.language);
        const langKey = label.toLowerCase();
        if (seenLangs.has(langKey)) continue;
        seenLangs.add(langKey);
        mapped.push({
          id: String(row.id || fileId),
          fileId,
          lang: label,
          code,
          fileName: String(firstFile?.file_name || `${params.query}.vtt`),
          url: `/api/opensubtitles/download?fileId=${fileId}`,
          downloads: Number(attr?.download_count) || 0,
          source: 'OpenSubtitles',
        });
      }
      return mapped;
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  private async queryPublicRestEndpoint(endpoint: string): Promise<any[]> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(endpoint, {
        headers: {
          'X-User-Agent': 'TemporaryUserAgent',
          'User-Agent': 'TemporaryUserAgent',
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      if (!resp.ok) return [];
      const rows = (await resp.json().catch(() => null)) as any[] | null;
      return Array.isArray(rows) ? rows : [];
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  private async searchViaPublicRest(params: {
    query: string;
    episodeNumber?: number;
  }): Promise<OpenSubtitleResult[]> {
    const cleanTitle = cleanQueryTitle(params.query).toLowerCase();
    if (!cleanTitle) return [];

    const ep = params.episodeNumber && params.episodeNumber > 0 ? params.episodeNumber : 0;
    const encodedQuery = encodeURIComponent(cleanTitle);
    // NOTE: rest.opensubtitles.org rejects comma-separated sublanguageid values with HTTP 400.
    // Querying without sublanguageid returns all available languages sorted cleanly in one round-trip.
    let rows = await this.queryPublicRestEndpoint(
      ep > 0
        ? `${OS_REST_PUBLIC_BASE}/search/episode-${ep}/query-${encodedQuery}`
        : `${OS_REST_PUBLIC_BASE}/search/query-${encodedQuery}`
    );

    // Fallback for anime movies / OVAs that don't have episode metadata on OpenSubtitles
    if (rows.length === 0 && ep === 1) {
      rows = await this.queryPublicRestEndpoint(
        `${OS_REST_PUBLIC_BASE}/search/query-${encodedQuery}`
      );
    }

    if (rows.length === 0) return [];

    const langRank = (label: string): number => {
      const l = label.toLowerCase();
      if (l === 'english') return 0;
      if (l === 'hindi') return 1;
      if (l === 'japanese') return 2;
      if (l.startsWith('spanish')) return 3;
      if (l === 'indonesian') return 4;
      if (l.startsWith('portuguese')) return 5;
      if (l === 'arabic') return 6;
      return 10;
    };

    // Prefer exact episode/SRT matches sorted by downloads count
    const sorted = [...rows].sort((a, b) => {
      const formatScore = (r: any) =>
        String(r?.SubFormat || '').toLowerCase() === 'srt' ||
        String(r?.SubFormat || '').toLowerCase() === 'vtt'
          ? 0
          : 1;
      const fmtDiff = formatScore(a) - formatScore(b);
      if (fmtDiff !== 0) return fmtDiff;
      return (Number(b?.SubDownloadsCnt) || 0) - (Number(a?.SubDownloadsCnt) || 0);
    });

    const results: OpenSubtitleResult[] = [];
    const seenLangs = new Set<string>();
    for (const row of sorted) {
      const subUrl = String(row?.SubDownloadLink || '').trim();
      if (!subUrl || !subUrl.startsWith('http')) continue;
      const subFmt = String(row?.SubFormat || '').toLowerCase();
      if (subFmt && subFmt !== 'srt' && subFmt !== 'vtt' && subFmt !== 'sub') continue;

      const { label, code } = normalizeOsLangLabel(row?.ISO639 || row?.SubLanguageID);
      const langKey = label.toLowerCase();
      if (seenLangs.has(langKey)) continue;
      seenLangs.add(langKey);

      results.push({
        id: String(row?.IDSubtitleFile || row?.IDSubtitle || results.length),
        lang: label,
        code,
        fileName: String(row?.SubFileName || `${cleanTitle}.srt`),
        url: `/api/sub-proxy?url=${encodeURIComponent(subUrl)}`,
        downloads: Number(row?.SubDownloadsCnt) || 0,
        source: 'OpenSubtitles',
      });
      if (results.length >= 10) break;
    }

    results.sort((a, b) => langRank(a.lang) - langRank(b.lang));
    return results;
  }

  async findForAnimeEpisode(params: {
    titles: string[];
    episodeNumber?: number;
    seasonNumber?: number;
    languages?: string;
  }): Promise<OpenSubtitleResult[]> {
    const ep = params.episodeNumber && params.episodeNumber > 0 ? params.episodeNumber : 1;
    const candidates = Array.from(
      new Set(
        params.titles
          .map((t) => cleanQueryTitle(t))
          .filter((t) => t.length >= 2)
      )
    ).slice(0, 2);
    if (candidates.length === 0) return [];

    const cacheKey = `${candidates[0].toLowerCase()}::ep${ep}::${params.languages || 'all'}`;
    const cached = this.searchCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.results;
    }

    for (const q of candidates) {
      let found: OpenSubtitleResult[] = [];
      if (this.getApiKey()) {
        found = await this.searchViaApiV1({
          query: q,
          episodeNumber: ep,
          seasonNumber: params.seasonNumber ?? 1,
          languages: params.languages || 'en,hi,ja,es',
        });
      }
      if (found.length === 0) {
        found = await this.searchViaPublicRest({
          query: q,
          episodeNumber: ep,
        });
      }
      if (found.length > 0) {
        if (this.searchCache.size > 300) {
          this.searchCache.clear();
        }
        this.searchCache.set(cacheKey, {
          expiresAt: Date.now() + 20 * 60_000,
          results: found,
        });
        return found;
      }
    }

    this.searchCache.set(cacheKey, {
      expiresAt: Date.now() + 30_000,
      results: [],
    });
    return [];
  }
}

export const openSubtitlesClient = new OpenSubtitlesClient();
