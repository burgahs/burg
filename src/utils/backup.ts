import { STORAGE_SERVER_KEYS } from '@/src/services/servers.js';
import { sanitizeThemeHexColor } from '@/src/utils/theme';
import type {
  AppSettings,
  ContinueWatchingItem,
  MediaTitle,
  ProfileWatchData,
  ViewerProfile,
} from '@/src/types';

export const MAX_BACKUP_FILE_BYTES = 12 * 1024 * 1024;
export const BACKUP_FORMAT_ID = 'burg-backup';
export const BACKUP_SCHEMA_VERSION = 2;

export interface BackupServerPrefs {
  enabledServers?: string[];
  serverPriority?: string;
  manualOrder?: string[];
  preferredLanguages?: string;
  dohProvider?: string;
}

export interface BurgBackupPayload {
  format: typeof BACKUP_FORMAT_ID;
  schemaVersion: number;
  appVersion: string;
  exportedAt: string;
  activeProfileId: string;
  profiles: ViewerProfile[];
  profileDataById: Record<string, ProfileWatchData>;
  savedTitles: Record<string, MediaTitle>;
  settings: Partial<AppSettings>;
  scheduleReminders: string[];
  serverPrefs: BackupServerPrefs;
}

export interface BurgBackupSummary {
  exportedAt: string;
  appVersion: string;
  profilesCount: number;
  myListCount: number;
  continueWatchingCount: number;
  watchedEpisodesCount: number;
  savedTitlesCount: number;
  remindersCount: number;
  hasSettings: boolean;
}

export type BackupRestoreMode = 'merge' | 'replace';

export interface ParsedBurgBackup {
  payload: BurgBackupPayload;
  summary: BurgBackupSummary;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function safeString(raw: unknown, maxLen: number): string {
  return String(raw ?? '')
    .trim()
    .slice(0, maxLen);
}

function sanitizeId(raw: unknown, fallbackPrefix = 'item'): string {
  const cleaned = safeString(raw, 128).replace(/[^a-zA-Z0-9_.\-:]/g, '');
  return cleaned || `${fallbackPrefix}_${Date.now().toString(36)}`;
}

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function sanitizeHttpOrRelativeUrl(raw: unknown, maxLen = 600): string {
  const val = safeString(raw, maxLen);
  if (!val) return '';
  if (val.startsWith('data:image/')) {
    return val.slice(0, 45000);
  }
  try {
    const parsed = new URL(val);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
    return '';
  } catch {
    return '';
  }
}

function sanitizeContinueItem(raw: unknown): ContinueWatchingItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const titleId = sanitizeId(obj.titleId, '');
  const episodeId = safeString(obj.episodeId, 128);
  if (!titleId || !episodeId) return null;
  const totalSeconds = clampInt(obj.totalSeconds, 1, 86400, 1440);
  const watchedSeconds = clampInt(obj.watchedSeconds, 0, totalSeconds, 0);
  return {
    titleId,
    episodeId,
    season: clampInt(obj.season, 1, 200, 1),
    episodeNumber: clampInt(obj.episodeNumber, 1, 5000, 1),
    totalEpisodes:
      typeof obj.totalEpisodes === 'number' && Number.isFinite(obj.totalEpisodes)
        ? clampInt(obj.totalEpisodes, 0, 5000, 12)
        : undefined,
    episodeTitle: safeString(obj.episodeTitle, 200) || `Episode ${clampInt(obj.episodeNumber, 1, 5000, 1)}`,
    seriesTitle: safeString(obj.seriesTitle, 200) || 'Anime',
    poster: sanitizeHttpOrRelativeUrl(obj.poster, 600),
    watchedSeconds,
    totalSeconds,
  };
}

function sanitizeSavedTitle(raw: unknown, keyId: string): MediaTitle | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = sanitizeId(obj.id ?? keyId, '');
  const title = safeString(obj.title, 200);
  if (!id || !title) return null;
  const category =
    obj.category === 'Movie' || obj.category === 'Tv Show' ? obj.category : 'Series';
  const genres = Array.isArray(obj.genres)
    ? obj.genres
        .map((g) => safeString(g, 40))
        .filter(Boolean)
        .slice(0, 12)
    : ['Anime'];
  const poster = sanitizeHttpOrRelativeUrl(obj.poster, 600);
  const backdrop = sanitizeHttpOrRelativeUrl(obj.backdrop, 600) || poster;
  const episodes = Array.isArray(obj.episodes)
    ? obj.episodes
        .slice(0, 200)
        .map((ep, idx) => {
          if (!ep || typeof ep !== 'object') return null;
          const epObj = ep as Record<string, unknown>;
          return {
            id: safeString(epObj.id, 128) || `${id}-s1-e${idx + 1}`,
            season: clampInt(epObj.season, 1, 200, 1),
            number: clampInt(epObj.number, 1, 5000, idx + 1),
            title: safeString(epObj.title, 200) || `Episode ${idx + 1}`,
            durationMinutes: clampInt(epObj.durationMinutes, 1, 600, 24),
            synopsis: safeString(epObj.synopsis, 600),
            thumbnail: sanitizeHttpOrRelativeUrl(epObj.thumbnail, 600) || poster,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
    : [];

  return {
    id,
    malId:
      typeof obj.malId === 'number' && Number.isFinite(obj.malId)
        ? clampInt(obj.malId, 1, 99999999, 0) || undefined
        : undefined,
    title,
    englishTitle: safeString(obj.englishTitle, 200) || undefined,
    category,
    rating: safeString(obj.rating, 16) || '8.0',
    year: clampInt(obj.year, 1950, 2100, new Date().getFullYear()),
    seasonsCount: clampInt(obj.seasonsCount, 1, 100, 1),
    episodesCount: clampInt(obj.episodesCount, 0, 5000, Math.max(episodes.length, 1)),
    genres: genres.length > 0 ? genres : ['Anime'],
    synopsis: safeString(obj.synopsis, 1200),
    poster,
    coverExtraLarge: sanitizeHttpOrRelativeUrl(obj.coverExtraLarge, 600) || undefined,
    backdrop,
    popularity:
      typeof obj.popularity === 'number' && Number.isFinite(obj.popularity)
        ? Math.max(0, Math.floor(obj.popularity))
        : undefined,
    section:
      obj.section === 'top-picks' || obj.section === 'hero' ? obj.section : 'trending',
    episodes,
  };
}

function sanitizeSettingsPatch(
  raw: unknown,
  defaultSettings: AppSettings
): Partial<AppSettings> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const patch: Partial<AppSettings> = {};
  const allowedKeys = Object.keys(defaultSettings) as Array<keyof AppSettings>;

  for (const key of allowedKeys) {
    if (!(key in obj) || FORBIDDEN_KEYS.has(String(key))) continue;
    const incomingVal = obj[key as string];
    const defaultVal = defaultSettings[key];

    if (typeof defaultVal === 'boolean') {
      if (typeof incomingVal === 'boolean') {
        (patch as Record<string, unknown>)[key] = incomingVal;
      }
    } else if (typeof defaultVal === 'number') {
      if (typeof incomingVal === 'number' && Number.isFinite(incomingVal)) {
        (patch as Record<string, unknown>)[key] = Math.max(-30, Math.min(120, incomingVal));
      }
      } else if (typeof defaultVal === 'string') {
      if (typeof incomingVal === 'string') {
        if (key === 'themeColor') {
          patch.themeColor = sanitizeThemeHexColor(incomingVal);
        } else {
          const trimmed = incomingVal.trim().slice(0, 80);
          if (trimmed) {
            (patch as Record<string, unknown>)[key] = trimmed;
          }
        }
      }
    }
  }
  if (typeof obj.themeColor === 'string' && !patch.themeColor) {
    patch.themeColor = sanitizeThemeHexColor(obj.themeColor);
  }
  if (typeof obj.showWatchlistStats === 'boolean') {
    patch.showWatchlistStats = obj.showWatchlistStats;
  }
  return patch;
}

export function readBackupServerPrefsFromStorage(): BackupServerPrefs {
  if (typeof window === 'undefined') return {};
  const readJsonArray = (k: string): string[] | undefined => {
    try {
      const raw = window.localStorage.getItem(k);
      if (!raw) return undefined;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.map((v) => safeString(v, 80)).filter(Boolean).slice(0, 30)
        : undefined;
    } catch {
      return undefined;
    }
  };
  const readStr = (k: string): string | undefined => {
    try {
      const v = window.localStorage.getItem(k);
      return v ? safeString(v, 64) : undefined;
    } catch {
      return undefined;
    }
  };
  return {
    enabledServers: readJsonArray(STORAGE_SERVER_KEYS.enabledServers),
    serverPriority: readStr(STORAGE_SERVER_KEYS.serverPriority),
    manualOrder: readJsonArray(STORAGE_SERVER_KEYS.manualOrder),
    preferredLanguages: readStr(STORAGE_SERVER_KEYS.preferredLanguages),
    dohProvider: readStr(STORAGE_SERVER_KEYS.dohProvider),
  };
}

export function applyBackupServerPrefsToStorage(prefs: BackupServerPrefs | undefined): void {
  if (typeof window === 'undefined' || !prefs) return;
  try {
    if (Array.isArray(prefs.enabledServers) && prefs.enabledServers.length > 0) {
      window.localStorage.setItem(
        STORAGE_SERVER_KEYS.enabledServers,
        JSON.stringify(prefs.enabledServers.slice(0, 30))
      );
    }
    if (prefs.serverPriority === 'Automatic' || prefs.serverPriority === 'Manual') {
      window.localStorage.setItem(STORAGE_SERVER_KEYS.serverPriority, prefs.serverPriority);
    }
    if (Array.isArray(prefs.manualOrder)) {
      window.localStorage.setItem(
        STORAGE_SERVER_KEYS.manualOrder,
        JSON.stringify(prefs.manualOrder.slice(0, 30))
      );
    }
    if (
      prefs.preferredLanguages === 'All languages' ||
      prefs.preferredLanguages === 'Sub only' ||
      prefs.preferredLanguages === 'Dub only'
    ) {
      window.localStorage.setItem(
        STORAGE_SERVER_KEYS.preferredLanguages,
        prefs.preferredLanguages
      );
    }
    if (prefs.dohProvider) {
      window.localStorage.setItem(STORAGE_SERVER_KEYS.dohProvider, prefs.dohProvider.slice(0, 40));
    }
    window.dispatchEvent(new Event('burg-server-settings-changed'));
  } catch {
    // Ignore storage quota errors
  }
}

export function createBackupPayload(params: {
  appVersion: string;
  profiles: ViewerProfile[];
  activeProfileId: string;
  profileDataById: Record<string, ProfileWatchData>;
  savedTitleLookup: Record<string, MediaTitle>;
  settings: AppSettings;
  scheduleReminders: string[];
}): BurgBackupPayload {
  const referencedTitleIds = new Set<string>();
  const cleanProfileData: Record<string, ProfileWatchData> = {};

  for (const prof of params.profiles.slice(0, 12)) {
    const pData = params.profileDataById[prof.id];
    const myListIds = Array.isArray(pData?.myListIds)
      ? Array.from(new Set(pData.myListIds.map((id) => safeString(id, 128)).filter(Boolean))).slice(0, 1000)
      : [];
    const continueWatching = Array.isArray(pData?.continueWatching)
      ? pData.continueWatching.slice(0, 40)
      : [];
    const watchedEpisodeIds = Array.isArray(pData?.watchedEpisodeIds)
      ? Array.from(
          new Set(pData.watchedEpisodeIds.map((id) => safeString(id, 128)).filter(Boolean))
        ).slice(0, 10000)
      : [];

    for (const tid of myListIds) referencedTitleIds.add(tid);
    for (const cw of continueWatching) referencedTitleIds.add(cw.titleId);
    for (const epId of watchedEpisodeIds) {
      const m = epId.match(/^(.+?)-(?:s\d+-e\d+|ep-\d+|e\d+)$/i);
      if (m?.[1]) referencedTitleIds.add(m[1]);
    }

    cleanProfileData[prof.id] = {
      continueWatching,
      watchedEpisodeIds,
      myListIds,
    };
  }

  const savedTitles: Record<string, MediaTitle> = {};
  let addedTitles = 0;
  for (const tid of referencedTitleIds) {
    if (addedTitles >= 600) break;
    const item = params.savedTitleLookup[tid];
    if (item) {
      savedTitles[tid] = {
        ...item,
        episodes: item.episodes.slice(0, 100),
      };
      addedTitles += 1;
    }
  }

  return {
    format: BACKUP_FORMAT_ID,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion: params.appVersion,
    exportedAt: new Date().toISOString(),
    activeProfileId: params.activeProfileId,
    profiles: params.profiles.slice(0, 12),
    profileDataById: cleanProfileData,
    savedTitles,
    settings: params.settings,
    scheduleReminders: Array.from(new Set(params.scheduleReminders)).slice(0, 200),
    serverPrefs: readBackupServerPrefsFromStorage(),
  };
}

export function summarizeBackupPayload(payload: BurgBackupPayload): BurgBackupSummary {
  let myListCount = 0;
  let continueWatchingCount = 0;
  let watchedEpisodesCount = 0;

  for (const pData of Object.values(payload.profileDataById)) {
    myListCount += pData.myListIds.length;
    continueWatchingCount += pData.continueWatching.length;
    watchedEpisodesCount += pData.watchedEpisodeIds.length;
  }

  return {
    exportedAt: payload.exportedAt,
    appVersion: payload.appVersion,
    profilesCount: payload.profiles.length,
    myListCount,
    continueWatchingCount,
    watchedEpisodesCount,
    savedTitlesCount: Object.keys(payload.savedTitles).length,
    remindersCount: payload.scheduleReminders.length,
    hasSettings: Object.keys(payload.settings).length > 0,
  };
}

export function parseAndValidateBackup(
  rawText: string,
  defaultSettings: AppSettings
): ParsedBurgBackup {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('Backup data is empty. Select a valid BURG .json backup file.');
  }
  if (new Blob([trimmed]).size > MAX_BACKUP_FILE_BYTES) {
    throw new Error('Backup file exceeds the 8 MB safety limit.');
  }

  let raw: unknown;
  try {
    raw = JSON.parse(trimmed, (key, value) => {
      if (FORBIDDEN_KEYS.has(key)) return undefined;
      return value;
    });
  } catch {
    throw new Error('Invalid JSON file. Please choose a valid BURG backup file.');
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Backup file structure is invalid.');
  }

  const obj = raw as Record<string, unknown>;
  const isRecognizedFormat =
    obj.format === BACKUP_FORMAT_ID ||
    (Array.isArray(obj.profiles) && typeof obj.profileDataById === 'object') ||
    typeof obj.settings === 'object';
  if (!isRecognizedFormat) {
    throw new Error('This file does not look like a BURG backup archive.');
  }

  const profiles: ViewerProfile[] = [];
  const seenProfileIds = new Set<string>();
  if (Array.isArray(obj.profiles)) {
    for (const rawProf of obj.profiles.slice(0, 12)) {
      if (!rawProf || typeof rawProf !== 'object' || Array.isArray(rawProf)) continue;
      const p = rawProf as Record<string, unknown>;
      const id = sanitizeId(p.id, 'prof').slice(0, 64);
      if (seenProfileIds.has(id)) continue;
      seenProfileIds.add(id);
      const name = safeString(p.name, 30) || 'Viewer';
      const handle =
        safeString(p.handle, 40) ||
        `@${name.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'viewer'}`;
      const accent = /^#[0-9a-fA-F]{3,8}$/.test(safeString(p.accent, 16))
        ? safeString(p.accent, 16)
        : '#f47521';
      const rawAvatar =
        typeof p.avatar === 'string' && p.avatar.trim()
          ? sanitizeHttpOrRelativeUrl(p.avatar, 45000) || null
          : null;
      const preferredQuality =
        p.preferredQuality === '720p' || p.preferredQuality === 'Auto'
          ? p.preferredQuality
          : '1080p';
      profiles.push({
        id,
        name,
        handle,
        accent,
        avatar: rawAvatar,
        preferredQuality,
        autoplayNext: typeof p.autoplayNext === 'boolean' ? p.autoplayNext : true,
      });
    }
  }

  const profileDataById: Record<string, ProfileWatchData> = {};
  const rawDataMap =
    obj.profileDataById && typeof obj.profileDataById === 'object' && !Array.isArray(obj.profileDataById)
      ? (obj.profileDataById as Record<string, unknown>)
      : {};

  for (const [rawPid, entry] of Object.entries(rawDataMap)) {
    if (FORBIDDEN_KEYS.has(rawPid)) continue;
    const pid = sanitizeId(rawPid, '').slice(0, 64);
    if (!pid || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const eObj = entry as Record<string, unknown>;

    const continueWatching: ContinueWatchingItem[] = [];
    const seenCwTitles = new Set<string>();
    if (Array.isArray(eObj.continueWatching)) {
      for (const item of eObj.continueWatching.slice(0, 40)) {
        const cleanItem = sanitizeContinueItem(item);
        if (cleanItem && !seenCwTitles.has(cleanItem.titleId)) {
          seenCwTitles.add(cleanItem.titleId);
          continueWatching.push(cleanItem);
        }
      }
    }

    const watchedEpisodeIds = Array.isArray(eObj.watchedEpisodeIds)
      ? Array.from(
          new Set(
            eObj.watchedEpisodeIds
              .map((id) => safeString(id, 128))
              .filter(Boolean)
          )
        ).slice(0, 10000)
      : [];

    const myListIds = Array.isArray(eObj.myListIds)
      ? Array.from(
          new Set(eObj.myListIds.map((id) => safeString(id, 128)).filter(Boolean))
        ).slice(0, 1000)
      : [];

    profileDataById[pid] = {
      continueWatching,
      watchedEpisodeIds,
      myListIds,
    };

    if (!seenProfileIds.has(pid)) {
      seenProfileIds.add(pid);
      profiles.push({
        id: pid,
        name: pid === 'default' ? 'Main' : `Profile ${profiles.length + 1}`,
        handle: `@${pid.toLowerCase().slice(0, 20)}`,
        accent: '#f47521',
        preferredQuality: '1080p',
        autoplayNext: true,
      });
    }
  }

  for (const p of profiles) {
    if (!profileDataById[p.id]) {
      profileDataById[p.id] = {
        continueWatching: [],
        watchedEpisodeIds: [],
        myListIds: [],
      };
    }
  }

  const savedTitles: Record<string, MediaTitle> = {};
  if (obj.savedTitles && typeof obj.savedTitles === 'object' && !Array.isArray(obj.savedTitles)) {
    let count = 0;
    for (const [k, val] of Object.entries(obj.savedTitles as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(k) || count >= 600) continue;
      const clean = sanitizeSavedTitle(val, k);
      if (clean) {
        savedTitles[clean.id] = clean;
        count += 1;
      }
    }
  }

  const scheduleReminders = Array.isArray(obj.scheduleReminders)
    ? Array.from(
        new Set(obj.scheduleReminders.map((r) => safeString(r, 128)).filter(Boolean))
      ).slice(0, 200)
    : [];

  const settings = sanitizeSettingsPatch(obj.settings, defaultSettings);

  const rawServerPrefs =
    obj.serverPrefs && typeof obj.serverPrefs === 'object' && !Array.isArray(obj.serverPrefs)
      ? (obj.serverPrefs as Record<string, unknown>)
      : {};
  const serverPrefs: BackupServerPrefs = {
    enabledServers: Array.isArray(rawServerPrefs.enabledServers)
      ? rawServerPrefs.enabledServers.map((s) => safeString(s, 80)).filter(Boolean).slice(0, 30)
      : undefined,
    serverPriority:
      rawServerPrefs.serverPriority === 'Manual' || rawServerPrefs.serverPriority === 'Automatic'
        ? rawServerPrefs.serverPriority
        : undefined,
    manualOrder: Array.isArray(rawServerPrefs.manualOrder)
      ? rawServerPrefs.manualOrder.map((s) => safeString(s, 80)).filter(Boolean).slice(0, 30)
      : undefined,
    preferredLanguages:
      rawServerPrefs.preferredLanguages === 'Sub only' ||
      rawServerPrefs.preferredLanguages === 'Dub only' ||
      rawServerPrefs.preferredLanguages === 'All languages'
        ? rawServerPrefs.preferredLanguages
        : undefined,
    dohProvider: safeString(rawServerPrefs.dohProvider, 40) || undefined,
  };

  const activeProfileId =
    profiles.find((p) => p.id === safeString(obj.activeProfileId, 64))?.id ??
    profiles[0]?.id ??
    '';

  const payload: BurgBackupPayload = {
    format: BACKUP_FORMAT_ID,
    schemaVersion: clampInt(obj.schemaVersion, 1, 10, BACKUP_SCHEMA_VERSION),
    appVersion: safeString(obj.appVersion, 32) || '2.4.0',
    exportedAt: safeString(obj.exportedAt, 48) || new Date().toISOString(),
    activeProfileId,
    profiles,
    profileDataById,
    savedTitles,
    settings,
    scheduleReminders,
    serverPrefs,
  };

  const summary = summarizeBackupPayload(payload);
  if (
    summary.profilesCount === 0 &&
    summary.myListCount === 0 &&
    summary.continueWatchingCount === 0 &&
    summary.watchedEpisodesCount === 0 &&
    !summary.hasSettings
  ) {
    throw new Error('This backup file contains no restorable BURG library or settings data.');
  }

  return { payload, summary };
}

export function getBackupFilename(): string {
  const datePart = new Date().toISOString().slice(0, 10);
  return `burg-backup-${datePart}.json`;
}

export function downloadBackupJsonFile(payload: BurgBackupPayload): string {
  const filename = getBackupFilename();
  const jsonText = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = blobUrl;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 8000);
  return filename;
}

export async function copyBackupJsonToClipboard(payload: BurgBackupPayload): Promise<void> {
  const jsonText = JSON.stringify(payload, null, 2);
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(jsonText);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = jsonText;
  textarea.setAttribute('readonly', 'true');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(textarea);
  if (!ok) {
    throw new Error('Clipboard access unavailable. Use Download Backup (.json) instead.');
  }
}

export async function shareOrCopyBackupJson(
  payload: BurgBackupPayload
): Promise<'shared' | 'copied'> {
  const jsonText = JSON.stringify(payload, null, 2);
  const filename = getBackupFilename();

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([jsonText], filename, { type: 'application/json' });
      const navWithCanShare = navigator as Navigator & {
        canShare?: (data: ShareData) => boolean;
      };
      if (navWithCanShare.canShare?.({ files: [file] })) {
        await navigator.share({
          title: 'BURG Backup Archive',
          text: 'BURG anime library & settings backup',
          files: [file],
        });
        return 'shared';
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        throw err;
      }
      // Fall through to clipboard copy
    }
  }

  await copyBackupJsonToClipboard(payload);
  return 'copied';
}
