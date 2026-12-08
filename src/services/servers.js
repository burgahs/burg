/**
 * @typedef {string} ServerId
 * @typedef {'Fast' | 'Standard'} ServerTag
 * @typedef {{ id: ServerId; name: string; url?: string; watchRoute?: string; probeRoute?: string; audioRoute?: string; link?: string; videoUrl?: string; hindiUrl?: string; hasHindiDub?: boolean; isCustom?: boolean; enabled: boolean; tag: ServerTag; fast: boolean; hd: boolean; languages: ('Sub' | 'Dub' | 'Hindi')[] }} ServerConfig
 * @typedef {'Automatic' | 'Manual'} ServerPriorityMode
 * @typedef {'All languages' | 'Sub only' | 'Dub only'} PreferredServerLanguages
 * @typedef {'automatic' | 'none' | 'google' | 'cloudflare' | 'cloudflare-security' | 'adguard' | 'quad9' | 'dns-sb'} DohProviderId
 * @typedef {{ quality: '1080p' | '720p' | '480p' | '360p'; url: string; lang?: string; audio?: string; label?: string; isHindiDub?: boolean }} StreamSource
 * @typedef {{ lang: string; url: string; source?: string }} StreamSubtitle
 * @typedef {{ id: string; subjectId?: string; label: string; langName?: string; langCode: string; isOriginal?: boolean }} StreamAudioTrack
 * @typedef {{ server: ServerId; dohProvider?: string; sources: StreamSource[]; subtitles: StreamSubtitle[]; audioTracks?: StreamAudioTrack[]; activeAudio?: StreamAudioTrack | null; hasHindiDub?: boolean; audioModeFallback?: 'sub' | 'dub' | null; intro?: { start: number; end: number }; outro?: { start: number; end: number } }} EpisodeStreamResponse
 */

import {
  deleteDeveloperServerFromCloud,
  fetchDeveloperServersFromCloud,
  isCurrentUserDeveloperAdmin,
  saveDeveloperServerToCloud,
} from '@/src/firebase';
import {
  ensureHttpsOrProxiedStreamUrl,
  resolveApiUrl,
  upgradeInsecureAppUrl,
} from '@/src/utils/apiUrl';
import { isEmbedVideoUrl } from '@/src/utils/videoControl';

export const SERVER_SETTINGS_EVENT = 'burg-server-settings-changed';

export const STORAGE_SERVER_KEYS = {
  apiBaseUrl: 'api_base_url',
  customApiServers: 'customApiServers',
  myLinks: 'my_links',
  enabledServers: 'enabledServers',
  serverPriority: 'serverPriority',
  manualOrder: 'manualServerOrder',
  preferredLanguages: 'preferredServerLanguages',
  dohProvider: 'dohProvider',
  selectedServer: 'burg_selected_server',
  removedPresets: 'burg_removed_presets',
};

/**
 * Checks whether the current Firebase session is authenticated as the verified developer (mshabir3738@gmail.com).
 * @returns {boolean}
 */
export function isAdminSessionUnlocked() {
  return isCurrentUserDeveloperAdmin();
}

/**
 * Verifies developer Google authentication (kept compatible with existing signature; passwords never bypass auth).
 * @returns {boolean}
 */
export function unlockAdminSession() {
  return isCurrentUserDeveloperAdmin();
}

/**
 * Notifies UI listeners to refresh admin state (sign out of Google to end developer access).
 */
export function lockAdminSession() {
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(SERVER_SETTINGS_EVENT));
    } catch {
      // Ignore event errors
    }
  }
}

function assertAdminUnlocked() {
  if (!isCurrentUserDeveloperAdmin()) {
    throw new Error('Only the verified developer Google account (mshabir3738@gmail.com) can manage servers.');
  }
}

// ====================================================
// ADD BUILT-IN SERVERS HERE - SINGLE SOURCE OF TRUTH
// ====================================================
/**
 * Central single-source-of-truth server list.
 * Add a server object { id, name, url } here and it appears
 * automatically in both the player (#playerServers) and Settings (#settingServers).
 */
export const SERVERS = [
  {
    id: 'reanime-server',
    name: 'BURG Server 1',
    url: '/stream/reanime/{id}/{lang}/{episode}',
    watchRoute: '/api/watch/reanime',
    probeRoute: '/api/stream/probe/reanime',
    audioRoute: '/api/watch/audio-availability/reanime',
  },
  {
    id: 'hianime-server',
    name: 'BURG Server 2',
    url: '/stream/hianime/{id}/{lang}/{episode}',
    watchRoute: '/api/watch/hianime',
    probeRoute: '/api/stream/probe/hianime',
    audioRoute: '/api/watch/audio-availability/hianime',
  },
  {
    id: 'anipm-server',
    name: 'BURG Server 3',
    url: '/stream/anipm/{id}/{lang}/{episode}',
    watchRoute: '/api/watch/anipm',
    probeRoute: '/api/stream/probe/anipm',
    audioRoute: '/api/watch/audio-availability/anipm',
  },
  {
    id: 'animeembed-server',
    name: 'BURG Server 4',
    url: '/stream/animeembed/{id}/{lang}/{episode}',
    watchRoute: '/api/watch/animeembed',
    probeRoute: '/api/stream/probe/animeembed',
    audioRoute: '/api/watch/audio-availability/animeembed',
  },
  {
    id: 'aniembed-se-server',
    name: 'BURG Server 5',
    url: '/stream/aniembedse/{id}/{lang}/{episode}',
    watchRoute: '/api/watch/aniembedse',
    probeRoute: '/api/stream/probe/aniembedse',
    audioRoute: '/api/watch/audio-availability/aniembedse',
  },
];

const SERVER_ROUTE_SLUGS = {
  'reanime-server': 'reanime',
  reanime: 'reanime',
  server1: 'reanime',
  'server-1': 'reanime',
  'burg server 1': 'reanime',
  'hianime-server': 'hianime',
  hianime: 'hianime',
  server2: 'hianime',
  'server-2': 'hianime',
  'burg server 2': 'hianime',
  'anipm-server': 'anipm',
  anipm: 'anipm',
  server3: 'anipm',
  'server-3': 'anipm',
  'burg server 3': 'anipm',
  'animeembed-server': 'animeembed',
  animeembed: 'animeembed',
  server4: 'animeembed',
  'server-4': 'animeembed',
  'burg server 4': 'animeembed',
  'aniembed-se-server': 'aniembedse',
  'aniembed-se': 'aniembedse',
  aniembedse: 'aniembedse',
  server5: 'aniembedse',
  'server-5': 'aniembedse',
  'burg server 5': 'aniembedse',
};

/**
 * Resolves the short route slug for a built-in server ID.
 * @param {string | null | undefined} serverId
 * @returns {string}
 */
export function getServerRouteSlug(serverId) {
  const clean = String(serverId || '').trim().toLowerCase();
  if (!clean) return '';
  if (SERVER_ROUTE_SLUGS[clean]) return SERVER_ROUTE_SLUGS[clean];
  if (clean.includes('hianime') || clean.includes('server 2')) return 'hianime';
  if (clean.includes('reanime') || clean.includes('server 1')) return 'reanime';
  if (clean.includes('anipm') || clean.includes('server 3')) return 'anipm';
  if (clean.includes('animeembed') || clean.includes('server 4')) return 'animeembed';
  if (clean.includes('aniembed') || clean.includes('server 5')) return 'aniembedse';
  return '';
}

/**
 * @param {string | null | undefined} serverId
 * @returns {string}
 */
export function getServerWatchEndpoint(serverId) {
  const slug = getServerRouteSlug(serverId);
  return resolveApiUrl(slug ? `/api/watch/${slug}` : '/api/watch');
}

/**
 * @param {string | null | undefined} serverId
 * @returns {string}
 */
export function getServerProbeEndpoint(serverId) {
  const slug = getServerRouteSlug(serverId);
  return resolveApiUrl(slug ? `/api/stream/probe/${slug}` : '/api/stream/probe');
}

/**
 * @param {string | null | undefined} serverId
 * @returns {string}
 */
export function getServerAudioEndpoint(serverId) {
  const slug = getServerRouteSlug(serverId);
  return resolveApiUrl(slug ? `/api/watch/audio-availability/${slug}` : '/api/watch/audio-availability');
}

const LEGACY_KEYS = {
  enabledServers: 'burg_enabled_servers',
  serverPriority: 'burg_server_priority',
  preferredLanguages: 'burg_preferred_server_languages',
  dohProvider: 'burg_doh_provider',
};

/**
 * Combined active server list: `[...apiServers, ...myLinks]`.
 * Starts completely empty `[]` until the user adds an API URL or a custom video link.
 * @type {ServerConfig[]}
 */
export let servers = [];

/** @type {{ id: DohProviderId; label: string; description: string }[]} */
export const DOH_OPTIONS = [
  {
    id: 'automatic',
    label: 'Automatic',
    description: "Your network's DNS, switching to secure DNS where supported",
  },
  {
    id: 'none',
    label: 'None',
    description: 'Whatever your network hands out',
  },
  {
    id: 'google',
    label: 'Google',
    description: 'dns.google - no filtering',
  },
  {
    id: 'cloudflare',
    label: 'Cloudflare',
    description: 'cloudflare-dns.com - no filtering',
  },
  {
    id: 'cloudflare-security',
    label: 'Cloudflare Security',
    description: 'security.cloudflare-dns.com - blocks hosts it rates malicious',
  },
  {
    id: 'adguard',
    label: 'AdGuard',
    description: 'dns.adguard-dns.com - blocks ads and trackers',
  },
  {
    id: 'quad9',
    label: 'Quad9',
    description: 'dns.quad9.net - blocks hosts it rates malicious',
  },
  {
    id: 'dns-sb',
    label: 'DNS.SB',
    description: 'doh.dns.sb - no filtering',
  },
];

/** @type {{ id: ServerPriorityMode; label: string; description: string }[]} */
export const PRIORITY_OPTIONS = [
  {
    id: 'Automatic',
    label: 'Automatic',
    description: 'Tries Fast servers first (tag == Fast), then remaining enabled servers',
  },
  {
    id: 'Manual',
    label: 'Manual',
    description: 'Tries enabled servers strictly in your custom manual order',
  },
];

/** @type {{ id: PreferredServerLanguages; label: string; description: string }[]} */
export const LANGUAGE_OPTIONS = [
  {
    id: 'All languages',
    label: 'All languages',
    description: 'Show and try servers carrying Sub or Dub tracks',
  },
  {
    id: 'Sub only',
    label: 'Sub only',
    description: 'Limit picker and auto-fallback to subtitled streams',
  },
  {
    id: 'Dub only',
    label: 'Dub only',
    description: 'Limit picker and auto-fallback to dubbed streams',
  },
];

function notifyServerSettingsChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(SERVER_SETTINGS_EVENT));
  }
}

/**
 * Normalize an API Base URL entered by user (removes trailing slash).
 * @param {string | null | undefined} value
 * @returns {string}
 */
export function normalizeApiBaseUrl(value) {
  if (!value || typeof value !== 'string') return '';
  let cleaned = value.trim().replace(/\/+$/, '');
  if (/^http:\/\/(?!localhost\b|127\.0\.0\.1\b|\[::1\]\b)/i.test(cleaned)) {
    cleaned = cleaned.replace(/^http:\/\//i, 'https://');
  }
  return cleaned;
}

/**
 * Reads saved custom API URL from `localStorage.getItem('api_base_url')`.
 * Empty string means no API configured yet.
 * @returns {string}
 */
export function getApiBaseUrl() {
  if (typeof window === 'undefined') return '';
  try {
    return normalizeApiBaseUrl(window.localStorage.getItem(STORAGE_SERVER_KEYS.apiBaseUrl));
  } catch {
    return '';
  }
}

/**
 * Normalizes raw server objects returned from `${apiUrl}/servers`.
 * @param {any[]} rawList
 * @returns {ServerConfig[]}
 */
function normalizeExternalServersList(rawList) {
  const out = [];
  const seen = new Set();
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id ?? item.serverId ?? item.slug ?? '').trim();
    const name = String(item.name ?? item.label ?? item.serverName ?? id).trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const isFast = Boolean(item.isFast ?? item.fast ?? item.tag === 'Fast');
    const langs =
      Array.isArray(item.languages) && item.languages.length > 0
        ? item.languages
        : ['Sub', 'Dub'];
    const directVideo =
      typeof item.videoUrl === 'string' && item.videoUrl.trim()
        ? item.videoUrl.trim()
        : undefined;
    const hindiUrl =
      typeof item.hindiUrl === 'string' && item.hindiUrl.trim()
        ? item.hindiUrl.trim()
        : undefined;
    out.push({
      id,
      name,
      videoUrl: directVideo,
      hindiUrl,
      hasHindiDub: Boolean(
        item.hasHindiDub ||
          hindiUrl ||
          langs.some((l) => /hindi|^hi$/i.test(String(l).trim()))
      ),
      isCustom: false,
      enabled: item.enabled !== false,
      tag: isFast ? 'Fast' : 'Standard',
      fast: isFast,
      hd: item.hd !== false,
      languages: langs,
    });
  }
  return out;
}

/**
 * Normalizes user-added custom links from `localStorage['my_links']`.
 * @param {any[]} rawList
 * @returns {ServerConfig[]}
 */
const REMOVED_LEGACY_SERVER_REGEX = /moviebox|megaplay/i;

function isRemovedLegacyServer(item) {
  if (!item || typeof item !== 'object') return false;
  return REMOVED_LEGACY_SERVER_REGEX.test(
    `${item.id ?? ''} ${item.name ?? ''} ${item.link ?? item.url ?? item.videoUrl ?? ''}`
  );
}

function normalizeCustomLinksList(rawList) {
  const out = [];
  const seen = new Set();
  for (const item of rawList) {
    if (!item || typeof item !== 'object' || isRemovedLegacyServer(item)) continue;
    const id = String(item.id ?? '').trim();
    const name = String(item.name ?? '').trim();
    const link = String(item.link ?? item.url ?? item.videoUrl ?? '').trim();
    if (!id || !name || !link || seen.has(id)) continue;
    seen.add(id);
    const hasHindiMarker = /\b(hindi|hin|hi-in)\b|[?&](lang|audio)=hi\b/i.test(
      `${name} ${link}`
    );
    out.push({
      id,
      name,
      link,
      hasHindiDub: Boolean(item.hasHindiDub || hasHindiMarker),
      hindiUrl: typeof item.hindiUrl === 'string' ? item.hindiUrl.trim() : undefined,
      isCustom: true,
      enabled: true,
      tag: 'Fast',
      fast: true,
      hd: true,
      languages: hasHindiMarker ? ['Sub', 'Dub', 'Hindi'] : ['Sub', 'Dub'],
    });
  }
  return out;
}

const INITIAL_CUSTOM_LINKS = SERVERS.map((entry) => ({
  id: entry.id,
  name: entry.name,
  link: entry.url,
  isCustom: true,
}));

function getRemovedPresetIds() {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(STORAGE_SERVER_KEYS.removedPresets);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch {
    return new Set();
  }
}

/**
 * Reads user-added custom links (`localStorage['my_links']`) and keeps them synced
 * with the central `SERVERS` array (unless a preset was explicitly deleted).
 * @returns {ServerConfig[]}
 */
export function getCustomLinks() {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_SERVER_KEYS.myLinks);
    if (raw === null) {
      window.localStorage.setItem(
        STORAGE_SERVER_KEYS.myLinks,
        JSON.stringify(INITIAL_CUSTOM_LINKS)
      );
      return normalizeCustomLinksList(INITIAL_CUSTOM_LINKS);
    }
    if (!raw || !raw.trim()) {
      const removed = getRemovedPresetIds();
      const restored = INITIAL_CUSTOM_LINKS.filter((p) => !removed.has(p.id));
      window.localStorage.setItem(STORAGE_SERVER_KEYS.myLinks, JSON.stringify(restored));
      return normalizeCustomLinksList(restored);
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      const removed = getRemovedPresetIds();
      const restored = INITIAL_CUSTOM_LINKS.filter((p) => !removed.has(p.id));
      window.localStorage.setItem(STORAGE_SERVER_KEYS.myLinks, JSON.stringify(restored));
      return normalizeCustomLinksList(restored);
    }

    const sanitizedParsed = parsed.filter((item) => !isRemovedLegacyServer(item));
    let mutated = sanitizedParsed.length !== parsed.length;
    const presetById = new Map(INITIAL_CUSTOM_LINKS.map((p) => [p.id, p]));
    const removedPresets = getRemovedPresetIds();
    const existingIds = new Set(
      sanitizedParsed.filter((item) => item && item.id).map((item) => String(item.id))
    );

    let nextList = sanitizedParsed.map((item) => {
      if (item && item.id && presetById.has(String(item.id))) {
        const preset = presetById.get(String(item.id));
        if (item.name !== preset.name || item.link !== preset.link) {
          mutated = true;
          return { ...item, name: preset.name, link: preset.link };
        }
      }
      return item;
    });
    const addedPresetIds = [];

    for (const preset of INITIAL_CUSTOM_LINKS) {
      if (!existingIds.has(preset.id) && !removedPresets.has(preset.id)) {
        nextList.push(preset);
        existingIds.add(preset.id);
        addedPresetIds.push(preset.id);
        mutated = true;
      }
    }

    // Safety heal: if storage only contained legacy servers or ended up empty unintentionally, restore built-ins unless explicitly removed
    if (nextList.length === 0 && (removedPresets.size === 0 || (parsed.length > 0 && sanitizedParsed.length === 0))) {
      nextList = INITIAL_CUSTOM_LINKS.filter((p) => !removedPresets.has(p.id));
      if (nextList.length === 0) {
        nextList = [...INITIAL_CUSTOM_LINKS];
      }
      mutated = true;
    }

    if (mutated) {
      window.localStorage.setItem(STORAGE_SERVER_KEYS.myLinks, JSON.stringify(nextList));
      if (addedPresetIds.length > 0) {
        try {
          const enabledRaw = window.localStorage.getItem(STORAGE_SERVER_KEYS.enabledServers);
          if (enabledRaw) {
            const enabledParsed = JSON.parse(enabledRaw);
            if (Array.isArray(enabledParsed)) {
              const mergedEnabled = Array.from(new Set([...enabledParsed, ...addedPresetIds]));
              window.localStorage.setItem(
                STORAGE_SERVER_KEYS.enabledServers,
                JSON.stringify(mergedEnabled)
              );
            }
          }
        } catch {
          // Ignore enabledServers migration errors
        }
      }
    }

    return normalizeCustomLinksList(nextList);
  } catch {
    const removed = getRemovedPresetIds();
    const fallback = INITIAL_CUSTOM_LINKS.filter((p) => !removed.has(p.id));
    try {
      window.localStorage.setItem(STORAGE_SERVER_KEYS.myLinks, JSON.stringify(fallback));
    } catch {
      // Ignore storage write errors
    }
    return normalizeCustomLinksList(fallback);
  }
}

/**
 * Reads cached API servers (`localStorage['customApiServers']`) when `api_base_url` is set.
 * @returns {ServerConfig[]}
 */
function getStoredApiServers() {
  const apiBase = getApiBaseUrl();
  if (!apiBase || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_SERVER_KEYS.customApiServers);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? normalizeExternalServersList(parsed) : [];
  } catch {
    return [];
  }
}

function rebuildCombinedServers() {
  const apiServers = getStoredApiServers();
  const myLinks = getCustomLinks();
  const seenIds = new Set();
  const seenRoutes = new Set();
  const combined = [];
  for (const srv of [...apiServers, ...myLinks]) {
    if (!srv || !srv.id || seenIds.has(srv.id)) continue;
    const routeSlug = getServerRouteSlug(srv.id) || getServerRouteSlug(srv.link || srv.videoUrl);
    const normalizedLink = String(srv.link || srv.videoUrl || '').trim().toLowerCase();
    const dedupeKey = routeSlug ? `route:${routeSlug}` : normalizedLink ? `link:${normalizedLink}` : '';
    if (dedupeKey && seenRoutes.has(dedupeKey)) continue;
    seenIds.add(srv.id);
    if (dedupeKey) seenRoutes.add(dedupeKey);
    combined.push(srv);
  }
  servers.splice(0, servers.length, ...combined);
}

/**
 * Adds a custom direct video link (`localStorage['my_links']`), keeps existing API servers,
 * ensures the new link is enabled, and notifies listeners.
 *
 * @param {string} rawName
 * @param {string} rawLink
 * @returns {ServerConfig[]}
 */
export function addCustomLink(rawName, rawLink) {
  assertAdminUnlocked();
  const cleanName = String(rawName || '').trim();
  const cleanLink = String(rawLink || '')
    .trim()
    .replace(/&amp;/gi, '&');
  if (!cleanName || !cleanLink) {
    throw new Error('Please enter both server name and video URL');
  }

  let existingRaw = [];
  try {
    const raw = window.localStorage.getItem(STORAGE_SERVER_KEYS.myLinks);
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) existingRaw = parsed;
  } catch {
    existingRaw = [];
  }

  const newEntry = {
    id: String(Date.now()),
    name: cleanName,
    link: cleanLink,
    isCustom: true,
  };
  const nextRaw = [...existingRaw, newEntry];

  const prevEnabled = getEnabledServerIds();
  try {
    window.localStorage.setItem(STORAGE_SERVER_KEYS.myLinks, JSON.stringify(nextRaw));
  } catch {
    // Ignore storage errors
  }

  rebuildCombinedServers();
  setEnabledServerIds([...prevEnabled, newEntry.id]);
  void saveDeveloperServerToCloud(newEntry).catch(() => {});
  return getServersList();
}

/**
 * Removes a custom direct video link by id from `localStorage['my_links']`.
 * @param {ServerId} linkId
 * @returns {ServerConfig[]}
 */
export function removeCustomLink(linkId) {
  assertAdminUnlocked();
  const targetId = String(linkId);
  let existingRaw = [];
  try {
    const raw = window.localStorage.getItem(STORAGE_SERVER_KEYS.myLinks);
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) existingRaw = parsed;
  } catch {
    existingRaw = [];
  }

  const nextRaw = existingRaw.filter((item) => String(item?.id) !== targetId);
  const prevEnabled = getEnabledServerIds().filter((id) => id !== targetId);
  try {
    window.localStorage.setItem(STORAGE_SERVER_KEYS.myLinks, JSON.stringify(nextRaw));
    if (SERVERS.some((preset) => preset.id === targetId)) {
      const removed = getRemovedPresetIds();
      removed.add(targetId);
      window.localStorage.setItem(
        STORAGE_SERVER_KEYS.removedPresets,
        JSON.stringify(Array.from(removed))
      );
    }
  } catch {
    // Ignore storage errors
  }

  rebuildCombinedServers();
  setEnabledServerIds(prevEnabled);
  void deleteDeveloperServerFromCloud(targetId).catch(() => {});
  return getServersList();
}

/**
 * Syncs custom servers saved in Firestore by mshabir3738@gmail.com into local state.
 * @returns {Promise<ServerConfig[]>}
 */
export async function syncAdminServersFromCloud() {
  if (!isCurrentUserDeveloperAdmin()) {
    return getServersList();
  }
  try {
    const cloudEntries = await fetchDeveloperServersFromCloud();
    if (!cloudEntries || cloudEntries.length === 0) {
      return getServersList();
    }
    let existingRaw = [];
    try {
      const raw = window.localStorage.getItem(STORAGE_SERVER_KEYS.myLinks);
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) existingRaw = parsed;
    } catch {
      existingRaw = [];
    }
    const mergedMap = new Map();
    for (const item of existingRaw) {
      if (item && item.id) mergedMap.set(String(item.id), item);
    }
    for (const entry of cloudEntries) {
      if (entry && entry.id && entry.link) {
        mergedMap.set(String(entry.id), {
          id: String(entry.id),
          name: String(entry.name || 'Custom Server'),
          link: String(entry.link),
          isCustom: true,
        });
      }
    }
    const merged = Array.from(mergedMap.values());
    window.localStorage.setItem(STORAGE_SERVER_KEYS.myLinks, JSON.stringify(merged));
    rebuildCombinedServers();
    const prevEnabled = getEnabledServerIds();
    const nextEnabled = Array.from(
      new Set([...prevEnabled, ...cloudEntries.map((c) => String(c.id))])
    );
    setEnabledServerIds(nextEnabled);
    return getServersList();
  } catch {
    return getServersList();
  }
}

/**
 * Clears ONLY API servers (preserves user's custom `my_links`), optionally clearing `api_base_url`.
 * @param {boolean} [alsoClearApiUrl=false]
 */
function clearApiServersState(alsoClearApiUrl = false) {
  if (typeof window !== 'undefined') {
    try {
      if (alsoClearApiUrl) {
        window.localStorage.removeItem(STORAGE_SERVER_KEYS.apiBaseUrl);
      }
      window.localStorage.removeItem(STORAGE_SERVER_KEYS.customApiServers);
      window.localStorage.removeItem(STORAGE_SERVER_KEYS.selectedServer);
    } catch {
      // Ignore storage errors
    }
  }
  rebuildCombinedServers();
  const remainingIds = servers.map((s) => s.id);
  setEnabledServerIds(remainingIds);
}

/**
 * Save `api_base_url` (or clear if empty).
 * Clears old API servers BEFORE fetching `${cleanUrl}/servers?episode=...`
 * while keeping the user's custom `my_links`.
 * Combined `servers` = `[...apiServers, ...myLinks]`.
 *
 * @param {string} rawUrl
 * @param {string | number} [episodeRef='1']
 * @returns {Promise<{ apiBaseUrl: string; servers: ServerConfig[] }>}
 */
export async function saveApiBaseAndLoadServers(rawUrl, episodeRef = '1') {
  assertAdminUnlocked();
  const cleanUrl = normalizeApiBaseUrl(rawUrl);

  if (!cleanUrl) {
    clearApiServersState(true);
    return { apiBaseUrl: '', servers: getServersList() };
  }

  // Save new API URL and clear old API servers first
  try {
    window.localStorage.setItem(STORAGE_SERVER_KEYS.apiBaseUrl, cleanUrl);
  } catch {
    // Ignore storage errors
  }
  clearApiServersState(false);

  const endpoint = `${cleanUrl}/servers?episode=${encodeURIComponent(String(episodeRef))}`;
  const res = await fetch(endpoint, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (!res.ok) {
    throw new Error(`API returned HTTP ${res.status}`);
  }

  const data = await res.json();
  const rawList = Array.isArray(data)
    ? data
    : Array.isArray(data?.servers)
      ? data.servers
      : Array.isArray(data?.data)
        ? data.data
        : [];

  const normalizedApi = normalizeExternalServersList(rawList);

  try {
    window.localStorage.setItem(
      STORAGE_SERVER_KEYS.customApiServers,
      JSON.stringify(normalizedApi)
    );
  } catch {
    // Ignore storage errors
  }

  rebuildCombinedServers();
  const allIds = servers.map((s) => s.id);
  setEnabledServerIds(allIds);
  return { apiBaseUrl: cleanUrl, servers: getServersList() };
}

/**
 * Refreshes `${apiBase}/servers?episode=...` for the current episode if `api_base_url` is set,
 * always keeping custom `my_links` merged as `[...apiServers, ...myLinks]`.
 *
 * @param {string | number} episodeRef
 * @param {AbortSignal} [signal]
 * @returns {Promise<ServerConfig[]>}
 */
export async function syncDynamicServersFromApi(episodeRef = '1', signal) {
  const cleanUrl = getApiBaseUrl();
  if (!cleanUrl) {
    rebuildCombinedServers();
    return getOrderedEnabledServers();
  }

  try {
    const endpoint = `${cleanUrl}/servers?episode=${encodeURIComponent(String(episodeRef))}`;
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!res.ok) return getOrderedEnabledServers();
    const data = await res.json();
    const rawList = Array.isArray(data)
      ? data
      : Array.isArray(data?.servers)
        ? data.servers
        : Array.isArray(data?.data)
          ? data.data
          : [];
    const normalizedApi = normalizeExternalServersList(rawList);
    const prevDisabledSet = new Set(
      servers.filter((s) => s.enabled === false).map((s) => s.id)
    );
    try {
      window.localStorage.setItem(
        STORAGE_SERVER_KEYS.customApiServers,
        JSON.stringify(normalizedApi)
      );
    } catch {
      // Ignore
    }
    rebuildCombinedServers();
    if (servers.length > 0) {
      const nextEnabled = servers
        .filter((s) => !prevDisabledSet.has(s.id))
        .map((s) => s.id);
      setEnabledServerIds(nextEnabled.length > 0 ? nextEnabled : [servers[0].id]);
    } else {
      try {
        window.localStorage.setItem(STORAGE_SERVER_KEYS.enabledServers, JSON.stringify([]));
      } catch {
        // Ignore
      }
      notifyServerSettingsChanged();
    }
  } catch {
    // Preserve last fetched servers + custom links on transient failure
  }
  return getOrderedEnabledServers();
}

/**
 * @returns {ServerConfig[]}
 */
export function getServersList() {
  getEnabledServerIds();
  return [...servers];
}

/**
 * Sync in-memory `servers[i].enabled` booleans with persisted enabled IDs.
 * @param {ServerId[]} enabledIds
 */
function syncServersEnabledFlag(enabledIds) {
  const set = new Set(enabledIds);
  for (const srv of servers) {
    srv.enabled = set.has(srv.id);
  }
}

/**
 * Normalize raw server identifiers against currently loaded servers (`[...apiServers, ...myLinks]`).
 * @param {string | number | null | undefined} value
 * @returns {ServerId}
 */
export function normalizeServerId(value) {
  if (servers.length === 0) return '';
  const target = value !== null && value !== undefined ? String(value).trim() : '';
  if (target && servers.some((s) => s.id === target)) {
    return target;
  }
  const slug = getServerRouteSlug(target);
  if (slug) {
    const bySlug = servers.find((s) => getServerRouteSlug(s.id) === slug);
    if (bySlug) return bySlug.id;
  }
  return servers[0]?.id ?? '';
}

/**
 * @param {ServerId} serverId
 * @returns {string}
 */
export function getServerShortName(serverId) {
  if (!serverId) return 'Server';
  const found = servers.find((s) => s.id === String(serverId));
  return found ? found.name : String(serverId);
}

/**
 * Reads the currently selected server ID from `localStorage['burg_selected_server']`,
 * falling back to the first enabled server if needed.
 * @returns {ServerId}
 */
export function getSelectedServerId() {
  const ordered = getOrderedEnabledServers();
  if (ordered.length === 0) return '';
  if (typeof window === 'undefined') return ordered[0].id;
  try {
    const raw = window.localStorage.getItem(STORAGE_SERVER_KEYS.selectedServer);
    if (raw && ordered.some((s) => s.id === raw)) {
      return raw;
    }
  } catch {
    // Ignore storage read errors
  }
  return ordered[0].id;
}

/**
 * Saves active server ID cleanly and notifies both Player & Settings listeners when changed.
 * @param {ServerId} serverId
 * @returns {ServerId}
 */
export function setSelectedServerId(serverId) {
  const clean = serverId ? String(serverId) : '';
  if (typeof window !== 'undefined') {
    try {
      const prev = window.localStorage.getItem(STORAGE_SERVER_KEYS.selectedServer) || '';
      if (prev !== clean) {
        if (clean) {
          window.localStorage.setItem(STORAGE_SERVER_KEYS.selectedServer, clean);
        } else {
          window.localStorage.removeItem(STORAGE_SERVER_KEYS.selectedServer);
        }
      }
    } catch {
      // Ignore storage write errors
    }
  }
  const idx = servers.findIndex((s) => s.id === clean);
  if (idx >= 0 && typeof mySettings !== 'undefined') {
    mySettings.server = idx;
    persistMySettings();
  }
  notifyServerSettingsChanged();
  return clean;
}

/**
 * Reads `localStorage.getItem('enabledServers')`, syncs `servers[i].enabled`,
 * and guarantees at least 1 server stays enabled whenever `servers.length > 0`.
 * @returns {ServerId[]}
 */
export function getEnabledServerIds() {
  if (servers.length === 0) {
    return [];
  }
  const fallbackAll = servers.map((s) => s.id);
  if (typeof window === 'undefined') {
    syncServersEnabledFlag(fallbackAll);
    return fallbackAll;
  }
  try {
    const raw =
      window.localStorage.getItem(STORAGE_SERVER_KEYS.enabledServers) ??
      window.localStorage.getItem(LEGACY_KEYS.enabledServers);
    if (!raw) {
      syncServersEnabledFlag(fallbackAll);
      return fallbackAll;
    }
    const parsed = JSON.parse(raw);
    const validSet = new Set(fallbackAll);
    if (Array.isArray(parsed)) {
      const filtered = parsed.filter((id) => typeof id === 'string' && validSet.has(id));
      if (filtered.length > 0) {
        syncServersEnabledFlag(filtered);
        return filtered;
      }
    } else if (parsed && typeof parsed === 'object') {
      const enabledKeys = Object.keys(parsed).filter(
        (id) => validSet.has(id) && Boolean(parsed[id])
      );
      if (enabledKeys.length > 0) {
        syncServersEnabledFlag(enabledKeys);
        return enabledKeys;
      }
    }
  } catch {
    // Ignore storage read errors
  }
  syncServersEnabledFlag(fallbackAll);
  return fallbackAll;
}

/**
 * Persists enabled server IDs under `localStorage['enabledServers']` and updates `servers[i].enabled`.
 * Guarantees at least one server remains ON whenever `servers.length > 0`.
 * @param {ServerId[]} ids
 * @returns {ServerId[]}
 */
export function setEnabledServerIds(ids) {
  if (servers.length === 0) {
    try {
      window.localStorage.setItem(STORAGE_SERVER_KEYS.enabledServers, JSON.stringify([]));
    } catch {
      // Ignore
    }
    notifyServerSettingsChanged();
    return [];
  }
  const validSet = new Set(servers.map((s) => s.id));
  const clean = Array.from(new Set(ids.map(String).filter((id) => validSet.has(id))));
  const safe = clean.length > 0 ? clean : [servers[0].id];
  syncServersEnabledFlag(safe);
  try {
    window.localStorage.setItem(STORAGE_SERVER_KEYS.enabledServers, JSON.stringify(safe));
  } catch {
    // Ignore storage write errors
  }
  notifyServerSettingsChanged();
  return safe;
}

/**
 * Reads `localStorage.getItem('serverPriority')`.
 * @returns {ServerPriorityMode}
 */
export function getServerPriority() {
  if (typeof window === 'undefined') return 'Automatic';
  try {
    const raw =
      window.localStorage.getItem(STORAGE_SERVER_KEYS.serverPriority) ??
      window.localStorage.getItem(LEGACY_KEYS.serverPriority);
    if (raw === 'Automatic' || raw === 'Manual') {
      return raw;
    }
  } catch {
    // Ignore
  }
  return 'Automatic';
}

/**
 * Saves `localStorage.setItem('serverPriority', mode)`.
 * @param {ServerPriorityMode} mode
 */
export function setServerPriority(mode) {
  try {
    window.localStorage.setItem(STORAGE_SERVER_KEYS.serverPriority, mode);
  } catch {
    // Ignore
  }
  notifyServerSettingsChanged();
}

/**
 * Reads custom manual server ordering from `localStorage.getItem('manualServerOrder')`.
 * @returns {ServerId[]}
 */
export function getManualServerOrder() {
  if (servers.length === 0) return [];
  const defaultOrder = servers.map((s) => s.id);
  if (typeof window === 'undefined') return defaultOrder;
  try {
    const raw = window.localStorage.getItem(STORAGE_SERVER_KEYS.manualOrder);
    if (!raw) return defaultOrder;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const validSet = new Set(defaultOrder);
      const uniqueValid = Array.from(
        new Set(parsed.filter((id) => typeof id === 'string' && validSet.has(id)))
      );
      const remaining = defaultOrder.filter((id) => !uniqueValid.includes(id));
      return [...uniqueValid, ...remaining];
    }
  } catch {
    // Ignore
  }
  return defaultOrder;
}

/**
 * Saves custom manual server ordering to `localStorage['manualServerOrder']`.
 * @param {ServerId[]} orderedIds
 */
export function setManualServerOrder(orderedIds) {
  if (servers.length === 0) return [];
  const defaultOrder = servers.map((s) => s.id);
  const validSet = new Set(defaultOrder);
  const uniqueValid = Array.from(
    new Set(orderedIds.filter((id) => typeof id === 'string' && validSet.has(id)))
  );
  const remaining = defaultOrder.filter((id) => !uniqueValid.includes(id));
  const fullOrder = [...uniqueValid, ...remaining];
  try {
    window.localStorage.setItem(STORAGE_SERVER_KEYS.manualOrder, JSON.stringify(fullOrder));
  } catch {
    // Ignore
  }
  notifyServerSettingsChanged();
  return fullOrder;
}

/**
 * @returns {PreferredServerLanguages}
 */
export function getPreferredServerLanguages() {
  if (typeof window === 'undefined') return 'All languages';
  try {
    const raw =
      window.localStorage.getItem(STORAGE_SERVER_KEYS.preferredLanguages) ??
      window.localStorage.getItem(LEGACY_KEYS.preferredLanguages);
    if (raw === 'All languages' || raw === 'Sub only' || raw === 'Dub only') {
      return raw;
    }
  } catch {
    // Ignore
  }
  return 'All languages';
}

/**
 * @param {PreferredServerLanguages} lang
 */
export function setPreferredServerLanguages(lang) {
  try {
    window.localStorage.setItem(STORAGE_SERVER_KEYS.preferredLanguages, lang);
  } catch {
    // Ignore
  }
  notifyServerSettingsChanged();
}

/**
 * Reads `localStorage.getItem('dohProvider')`.
 * @returns {DohProviderId}
 */
export function getDnsOverHttpsProvider() {
  if (typeof window === 'undefined') return 'automatic';
  try {
    const raw =
      window.localStorage.getItem(STORAGE_SERVER_KEYS.dohProvider) ??
      window.localStorage.getItem(LEGACY_KEYS.dohProvider);
    if (raw && DOH_OPTIONS.some((o) => o.id === raw)) {
      return /** @type {DohProviderId} */ (raw);
    }
  } catch {
    // Ignore
  }
  return 'automatic';
}

/**
 * Saves `localStorage.setItem('dohProvider', providerId)`.
 * @param {DohProviderId} providerId
 */
export function setDnsOverHttpsProvider(providerId) {
  try {
    window.localStorage.setItem(STORAGE_SERVER_KEYS.dohProvider, providerId);
  } catch {
    // Ignore
  }
  notifyServerSettingsChanged();
}

/** @type {Map<string, { avgMs: number; failUntil: number }>} */
const clientServerHealth = new Map();

/**
 * @param {string} serverId
 * @param {boolean} ok
 * @param {number} elapsedMs
 */
function recordClientServerHealth(serverId, ok, elapsedMs) {
  if (!serverId) return;
  const prev = clientServerHealth.get(serverId);
  if (ok) {
    const avgMs = prev ? Math.round(prev.avgMs * 0.6 + elapsedMs * 0.4) : elapsedMs;
    clientServerHealth.set(serverId, { avgMs: Math.max(50, avgMs), failUntil: 0 });
  } else {
    clientServerHealth.set(serverId, {
      avgMs: prev?.avgMs ?? 4500,
      failUntil: Date.now() + 45_000,
    });
  }
}

/**
 * @param {ServerConfig} srv
 * @returns {boolean}
 */
function isDirectNativeServer(srv) {
  const id = String(srv?.id || '').toLowerCase();
  const link = String(srv?.link || srv?.videoUrl || '').toLowerCase();
  return (
    id === 'reanime-server' ||
    id === 'hianime-server' ||
    id === 'animeembed-server' ||
    id === 'aniembed-se-server' ||
    link.startsWith('/stream/')
  );
}

/**
 * Returns ONLY servers with `enabled === true`, filtered by language preference
 * and sorted by `serverPriority`:
 * - 'Automatic': tries direct native app streams & `tag === 'Fast'` servers first, then remaining enabled servers.
 * - 'Manual': tries enabled servers in the user's `manualServerOrder`.
 * Returns `[]` if neither API servers nor custom `my_links` exist.
 *
 * @returns {ServerConfig[]}
 */
export function getOrderedEnabledServers(preferredServerMode) {
  if (servers.length === 0) return [];

  getEnabledServerIds(); // Keeps `servers[i].enabled` synced with localStorage
  const priority = getServerPriority();
  const langFilter = getPreferredServerLanguages();

  let list = servers.filter((s) => s.enabled === true);

  if (langFilter === 'Sub only') {
    const subMatches = list.filter((s) => s.languages.includes('Sub'));
    if (subMatches.length > 0) list = subMatches;
  } else if (langFilter === 'Dub only') {
    const dubMatches = list.filter((s) => s.languages.includes('Dub'));
    if (dubMatches.length > 0) list = dubMatches;
  }

  if (list.length === 0 && servers.length > 0) {
    servers[0].enabled = true;
    list = [servers[0]];
  }

  if (priority === 'Manual') {
    const manualOrder = getManualServerOrder();
    const rank = new Map(manualOrder.map((id, idx) => [id, idx]));
    return [...list].sort(
      (a, b) =>
        (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
        (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER)
    );
  }

  if (preferredServerMode === 'Backup Mirror') {
    const nowMirror = Date.now();
    return [...list].sort((a, b) => {
      const aHealth = clientServerHealth.get(a.id);
      const bHealth = clientServerHealth.get(b.id);
      const aFailed = aHealth && aHealth.failUntil > nowMirror ? 1 : 0;
      const bFailed = bHealth && bHealth.failUntil > nowMirror ? 1 : 0;
      if (aFailed !== bFailed) return aFailed - bFailed;

      const aMirror = /anipm|animeembed|aniembed|backup|mirror|server\s*[345]/i.test(
        `${a.id} ${a.name}`
      )
        ? 1
        : 0;
      const bMirror = /anipm|animeembed|aniembed|backup|mirror|server\s*[345]/i.test(
        `${b.id} ${b.name}`
      )
        ? 1
        : 0;
      if (aMirror !== bMirror) return bMirror - aMirror;
      const aDirect = isDirectNativeServer(a) ? 1 : 0;
      const bDirect = isDirectNativeServer(b) ? 1 : 0;
      return bDirect - aDirect;
    });
  }

  const now = Date.now();
  return [...list].sort((a, b) => {
    const aHealth = clientServerHealth.get(a.id);
    const bHealth = clientServerHealth.get(b.id);
    const aFailed = aHealth && aHealth.failUntil > now ? 1 : 0;
    const bFailed = bHealth && bHealth.failUntil > now ? 1 : 0;
    if (aFailed !== bFailed) return aFailed - bFailed;

    const aDirect = isDirectNativeServer(a) ? 1 : 0;
    const bDirect = isDirectNativeServer(b) ? 1 : 0;
    if (aDirect !== bDirect) return bDirect - aDirect;

    if (preferredServerMode === 'Primary (AniList CDN)') {
      const aPrimary = /reanime|primary|server\s*1/i.test(`${a.id} ${a.name}`) ? 1 : 0;
      const bPrimary = /reanime|primary|server\s*1/i.test(`${b.id} ${b.name}`) ? 1 : 0;
      if (aPrimary !== bPrimary) return bPrimary - aPrimary;
    }

    if (preferredServerMode === 'Fast Edge') {
      const aMs = aHealth?.avgMs ?? 1200;
      const bMs = bHealth?.avgMs ?? 1200;
      if (Math.abs(aMs - bMs) > 180) return aMs - bMs;
    }

    const aFast = a.tag === 'Fast' ? 1 : 0;
    const bFast = b.tag === 'Fast' ? 1 : 0;
    return bFast - aFast;
  });
}

/**
 * Normalize either `{ videoUrl: "https://..." }` or `{ sources: [...] }` response.
 * @param {any} data
 * @param {ServerId} targetId
 * @param {string} doh
 * @returns {EpisodeStreamResponse}
 */
function normalizeStreamPayload(data, targetId, doh) {
  const rawSources = Array.isArray(data?.sources)
    ? data.sources
    : Array.isArray(data?.data?.sources)
      ? data.data.sources
      : [];

  /** @type {StreamSource[]} */
  const sources = [];
  for (const item of rawSources) {
    if (!item || typeof item.url !== 'string' || !item.url) continue;
    const rawQ = String(item.quality ?? '1080p');
    const quality =
      rawQ === '720p' || rawQ === '480p' || rawQ === '360p' ? rawQ : '1080p';
    const normalizedSourceUrl = isEmbedVideoUrl(item.url)
      ? resolveApiUrl(upgradeInsecureAppUrl(item.url))
      : ensureHttpsOrProxiedStreamUrl(item.url, 'auto');
    if (!normalizedSourceUrl) continue;
    sources.push({
      quality,
      url: normalizedSourceUrl,
      ...(typeof item.lang === 'string' ? { lang: item.lang } : {}),
      ...(typeof item.audio === 'string' ? { audio: item.audio } : {}),
      ...(typeof item.label === 'string' ? { label: item.label } : {}),
      ...(item.isHindiDub ? { isHindiDub: true } : {}),
    });
  }

  const singleVideoUrl =
    typeof data?.videoUrl === 'string' && data.videoUrl
      ? data.videoUrl
      : typeof data?.url === 'string' && data.url
        ? data.url
        : typeof data?.data?.videoUrl === 'string' && data.data.videoUrl
          ? data.data.videoUrl
          : '';

  if (sources.length === 0 && singleVideoUrl) {
    const normalizedSingleUrl = isEmbedVideoUrl(singleVideoUrl)
      ? resolveApiUrl(upgradeInsecureAppUrl(singleVideoUrl))
      : ensureHttpsOrProxiedStreamUrl(singleVideoUrl, 'auto');
    if (normalizedSingleUrl) {
      sources.push({ quality: '1080p', url: normalizedSingleUrl });
    }
  }

  if (sources.length === 0) {
    throw new Error('No playable stream sources returned');
  }

  /** @type {StreamAudioTrack[]} */
  const audioTracks = Array.isArray(data?.audioTracks)
    ? data.audioTracks
        .filter((t) => t && typeof t.label === 'string' && t.label.trim().length > 0)
        .map((t) => ({
          id: String(t.id || t.subjectId || t.label),
          ...(typeof t.subjectId === 'string' ? { subjectId: t.subjectId } : {}),
          label: String(t.label),
          ...(typeof t.langName === 'string' ? { langName: t.langName } : {}),
          langCode: String(t.langCode || 'und'),
          ...(typeof t.isOriginal === 'boolean' ? { isOriginal: t.isOriginal } : {}),
        }))
    : [];

  const normalizedSubtitles = Array.isArray(data?.subtitles)
    ? data.subtitles
        .filter((s) => s && typeof s.url === 'string' && s.url.trim().length > 0)
        .map((s) => {
          const rawSource = typeof s.source === 'string' ? s.source.trim() : '';
          const cleanSource =
            !rawSource || rawSource.toLowerCase() === 'opensubtitles'
              ? rawSource
              : 'BURG';
          return {
            lang: String(s.lang || s.label || s.language || 'English'),
            url: ensureHttpsOrProxiedStreamUrl(String(s.url), 'sub'),
            ...(cleanSource ? { source: cleanSource } : {}),
          };
        })
    : [];

  const rawIntro = data?.intro ?? data?.data?.intro;
  const intro =
    rawIntro &&
    typeof rawIntro === 'object' &&
    Number.isFinite(Number(rawIntro.start)) &&
    Number.isFinite(Number(rawIntro.end)) &&
    Number(rawIntro.end) > Number(rawIntro.start)
      ? { start: Number(rawIntro.start), end: Number(rawIntro.end) }
      : undefined;

  const rawOutro = data?.outro ?? data?.data?.outro;
  const outro =
    rawOutro &&
    typeof rawOutro === 'object' &&
    Number.isFinite(Number(rawOutro.start)) &&
    Number.isFinite(Number(rawOutro.end)) &&
    Number(rawOutro.end) > Number(rawOutro.start)
      ? { start: Number(rawOutro.start), end: Number(rawOutro.end) }
      : undefined;

  return {
    server: data?.server || targetId,
    dohProvider: data?.dohProvider || doh,
    sources,
    subtitles: normalizedSubtitles,
    ...(audioTracks.length > 0 ? { audioTracks } : {}),
    ...(data?.activeAudio ? { activeAudio: data.activeAudio } : {}),
    ...(typeof data?.hasHindiDub === 'boolean' ? { hasHindiDub: data.hasHindiDub } : {}),
    ...(data?.audioModeFallback ? { audioModeFallback: data.audioModeFallback } : {}),
    ...(intro ? { intro } : {}),
    ...(outro ? { outro } : {}),
  };
}

/**
 * Returns true ONLY when the active episode, title, server config, or stream sources
 * explicitly carry a Hindi dub audio source.
 * @param {ServerConfig | null | undefined} serverRecord
 * @param {StreamSource[] | null | undefined} [streamSources]
 * @param {{ hasHindiDub?: boolean; hindiUrl?: string } | null | undefined} [episode]
 * @param {{ hasHindiDub?: boolean } | null | undefined} [title]
 * @returns {boolean}
 */
export function hasHindiDubSource(serverRecord, streamSources, episode, title) {
  if (episode?.hasHindiDub || (typeof episode?.hindiUrl === 'string' && episode.hindiUrl.trim())) {
    return true;
  }
  if (title?.hasHindiDub) {
    return true;
  }
  const hindiRegex = /\b(hindi|hin|hi-in)\b|[?&](lang|audio)=hi\b/i;
  if (Array.isArray(streamSources)) {
    for (const src of streamSources) {
      if (!src) continue;
      if (src.isHindiDub) return true;
      const meta = `${src.lang || ''} ${src.audio || ''} ${src.label || ''} ${src.url || ''}`;
      if (hindiRegex.test(meta)) return true;
    }
  }
  if (serverRecord) {
    if (serverRecord.hasHindiDub) return true;
    if (typeof serverRecord.hindiUrl === 'string' && serverRecord.hindiUrl.trim()) return true;
    if (
      Array.isArray(serverRecord.languages) &&
      serverRecord.languages.some((l) => /hindi|^hi$/i.test(String(l).trim()))
    ) {
      return true;
    }
    const srvMeta = `${serverRecord.id || ''} ${serverRecord.name || ''} ${serverRecord.link || ''} ${serverRecord.videoUrl || ''}`;
    if (hindiRegex.test(srvMeta)) return true;
  }
  return false;
}

/**
 * Resolves AniPM / AnimeEmbed / Aniembed.se placeholders inside custom URLs.
 * @param {string} rawUrl
 * @param {ServerConfig} serverRecord
 * @param {string} animeId
 * @param {number} episodeNumber
 * @param {'sub' | 'dub'} audioLang
 * @param {number} [startSeconds=0]
 * @returns {string}
 */
const ANILIST_SLUG_FALLBACKS = {
  'naruto-shippuden': '1735',
  'one-piece': '21',
  'demon-slayer': '101922',
  naruto: '20',
  'attack-on-titan': '16498',
  'jujutsu-kaisen': '113415',
  'solo-leveling': '151807',
  'blue-lock': '137822',
  haikyu: '20464',
  haikyuu: '20464',
  'chainsaw-man': '127230',
  dandadan: '171018',
};

/**
 * @typedef {{ autoPlay?: boolean; autoSkipIntro?: boolean; autoplayNext?: boolean; preferredQuality?: string; playbackSpeed?: number | string; subtitlesEnabled?: boolean; subtitleLanguage?: string; subtitleSize?: string; subtitleTextColor?: string; subtitleBgOpacity?: number; subtitleDelaySeconds?: number; audioDelaySeconds?: number; bufferSize?: string; subtitleFontSize?: number; title?: string; englishTitle?: string; origin?: string; category?: string; preferredAudioLanguage?: string; audioTrackId?: string; audioName?: string }} ServerPlaybackOptions
 */

function mapSubtitleLangCode(lang) {
  const normalized = String(lang || 'English').trim().toLowerCase();
  if (normalized.startsWith('ja') || normalized.includes('japan')) return 'ja';
  if (normalized.startsWith('hi') || normalized.includes('hindi')) return 'hi';
  if (normalized.startsWith('es') || normalized.includes('span')) return 'es';
  return 'en';
}

function mapEmbedCaptionSize(playbackOptions) {
  const sizeLabel = String(playbackOptions?.subtitleSize || '').toLowerCase();
  if (sizeLabel === 'small') return 's';
  if (sizeLabel === 'large') return 'l';
  if (sizeLabel === 'extra large' || sizeLabel === 'xl') return 'xl';
  const fontPct = Number(playbackOptions?.subtitleFontSize);
  if (Number.isFinite(fontPct)) {
    if (fontPct <= 85) return 's';
    if (fontPct >= 145) return 'xl';
    if (fontPct >= 120) return 'l';
  }
  return 'm';
}

const NAMED_CAPTION_COLORS = {
  white: 'ffffff',
  black: '000000',
  yellow: 'facc15',
  green: '22c55e',
  pink: 'f472b6',
};

function mapEmbedCaptionColor(playbackOptions) {
  const raw = String(playbackOptions?.subtitleTextColor || '#ffffff').trim();
  const named = NAMED_CAPTION_COLORS[raw.toLowerCase()];
  if (named) return named;
  const cleanedHex = raw.replace(/^#/, '');
  return /^[0-9a-f]{6}$/i.test(cleanedHex) ? cleanedHex.toLowerCase() : 'ffffff';
}

function resolveCustomEmbedUrl(
  rawUrl,
  serverRecord,
  animeId,
  episodeNumber,
  audioLang,
  startSeconds = 0,
  playbackOptions = {}
) {
  const cleanedUrl = String(rawUrl || '')
    .trim()
    .replace(/&amp;/gi, '&');
  const rawAnimeKey = String(animeId || '').trim().toLowerCase();
  const aniMatch = rawAnimeKey.match(/^(?:anilist-)?(\d+)$/i);
  const resolvedId = aniMatch
    ? aniMatch[1]
    : ANILIST_SLUG_FALLBACKS[rawAnimeKey] || '20';
  const resolvedEp = String(Math.max(1, Number(episodeNumber) || 1));
  const resolvedLang = audioLang === 'dub' ? 'dub' : 'sub';
  const resolvedSeconds = String(Math.max(0, Math.floor(Number(startSeconds) || 0)));
  const shouldAutoPlay = playbackOptions.autoPlay !== false;
  const shouldAutoSkip = Boolean(playbackOptions.autoSkipIntro);
  const shouldAutoNext = Boolean(playbackOptions.autoplayNext);
  const resolvedQuality = String(playbackOptions.preferredQuality || '1080p');
  const rawSpeed = parseFloat(String(playbackOptions.playbackSpeed ?? '1'));
  const resolvedSpeed = Number.isFinite(rawSpeed) && rawSpeed > 0 ? String(rawSpeed) : '1';
  const subsOn = playbackOptions.subtitlesEnabled !== false;
  const subLangCode = mapSubtitleLangCode(playbackOptions.subtitleLanguage);
  const captionValue = subsOn ? subLangCode : 'off';
  const captionSize = mapEmbedCaptionSize(playbackOptions);
  const captionColor = mapEmbedCaptionColor(playbackOptions);
  const captionBg = Number(playbackOptions.subtitleBgOpacity) > 0 ? '1' : '0';
  const subDelay = Number(playbackOptions.subtitleDelaySeconds) || 0;
  const audioDelay = Number(playbackOptions.audioDelaySeconds) || 0;

  let workUrl = cleanedUrl;
  if (/\{ANILIST_ID\}|\{EPISODE\}|\{sub\|dub\}|\{0\|1\}|\{SECONDS\}|\{id\}|\{episode\}|\{lang\}|\{start\}|\{t\}|\{autoplay\}|\{autoskip\}|\{autonext\}|\{quality\}|\{speed\}|\{cc\}|\{subLang\}/i.test(workUrl)) {
    workUrl = workUrl
      .replace(/\{ANILIST_ID\}|\{id\}/gi, resolvedId)
      .replace(/\{EPISODE\}|\{episode\}/gi, resolvedEp)
      .replace(/\{sub\|dub\}|\{lang\}/gi, resolvedLang)
      .replace(/\{0\|1\}/gi, shouldAutoPlay ? '1' : '0')
      .replace(/\{autoplay\}/gi, shouldAutoPlay ? 'true' : 'false')
      .replace(/\{autoskip\}/gi, shouldAutoSkip ? '1' : '0')
      .replace(/\{autonext\}/gi, shouldAutoNext ? '1' : '0')
      .replace(/\{quality\}/gi, encodeURIComponent(resolvedQuality))
      .replace(/\{speed\}/gi, resolvedSpeed)
      .replace(/\{cc\}/gi, subsOn ? '1' : '0')
      .replace(/\{subLang\}/gi, subLangCode)
      .replace(/\{SECONDS\}|\{start\}|\{t\}/gi, resolvedSeconds);
  }

  if (/aniembed\.se\/e\//i.test(workUrl)) {
    try {
      const parsed = new URL(workUrl);
      parsed.pathname = `/e/${resolvedId}/${resolvedEp}`;
      parsed.searchParams.set('lang', resolvedLang);
      parsed.searchParams.set('audio', resolvedLang);
      parsed.searchParams.set('autoplay', shouldAutoPlay ? '1' : '0');
      parsed.searchParams.set('autoskip', shouldAutoSkip ? '1' : '0');
      parsed.searchParams.set('autonext', shouldAutoNext ? '1' : '0');
      parsed.searchParams.set('quality', resolvedQuality);
      parsed.searchParams.set('speed', resolvedSpeed);
      parsed.searchParams.set('cc', subsOn ? '1' : '0');
      parsed.searchParams.set('captions', captionValue);
      parsed.searchParams.set('sub_lang', subLangCode);
      parsed.searchParams.set('hide', 'settings,server,audio,speed,captions,next');
      if (subDelay !== 0) parsed.searchParams.set('sub_delay', String(subDelay));
      if (audioDelay !== 0) parsed.searchParams.set('audio_delay', String(audioDelay));
      parsed.searchParams.set('controls', '0');
      parsed.searchParams.set('settings', '0');
      if (Number(resolvedSeconds) > 0 || parsed.searchParams.has('t')) {
        parsed.searchParams.set('t', resolvedSeconds);
      }
      return parsed.toString();
    } catch {
      return `https://aniembed.se/e/${resolvedId}/${resolvedEp}?lang=${resolvedLang}&audio=${resolvedLang}&autoplay=${shouldAutoPlay ? '1' : '0'}&quality=${encodeURIComponent(resolvedQuality)}&speed=${resolvedSpeed}&cc=${subsOn ? '1' : '0'}&captions=${captionValue}&sub_lang=${subLangCode}&hide=settings,server,audio,speed,captions,next&controls=0&settings=0&t=${resolvedSeconds}`;
    }
  }

  if (/animeembed\.com\/embed\/ani\//i.test(workUrl)) {
    try {
      const parsed = new URL(workUrl);
      parsed.pathname = `/embed/ani/${resolvedId}/${resolvedEp}`;
      // animeembed.com rejects unknown params (e.g. quality, audio, subDelay, audioDelay)
      parsed.searchParams.delete('audio');
      parsed.searchParams.delete('quality');
      parsed.searchParams.delete('subDelay');
      parsed.searchParams.delete('audioDelay');
      parsed.searchParams.set('track', resolvedLang);
      parsed.searchParams.set('autoPlay', shouldAutoPlay ? '1' : '0');
      parsed.searchParams.set('autoSkip', shouldAutoSkip ? '1' : '0');
      parsed.searchParams.set('autoNext', shouldAutoNext ? '1' : '0');
      parsed.searchParams.set('speed', resolvedSpeed);
      parsed.searchParams.set('start', resolvedSeconds);
      parsed.searchParams.set('captions', captionValue);
      parsed.searchParams.set('captionSize', captionSize);
      parsed.searchParams.set('captionColor', captionColor);
      parsed.searchParams.set('captionBg', captionBg);
      parsed.searchParams.set('hide', 'settings,server,audio,speed,captions,next,title');
      if (!parsed.searchParams.has('muted')) parsed.searchParams.set('muted', '0');
      parsed.searchParams.set('accent', 'f47521');
      return parsed.toString();
    } catch {
      return `https://animeembed.com/embed/ani/${resolvedId}/${resolvedEp}?track=${resolvedLang}&autoPlay=${shouldAutoPlay ? '1' : '0'}&muted=0&autoSkip=${shouldAutoSkip ? '1' : '0'}&autoNext=${shouldAutoNext ? '1' : '0'}&speed=${resolvedSpeed}&start=${resolvedSeconds}&captions=${captionValue}&captionSize=${captionSize}&captionColor=${captionColor}&captionBg=${captionBg}&hide=settings,server,audio,speed,captions,next,title&accent=f47521`;
    }
  }

  if (/ani\.pm\/embed\//i.test(workUrl)) {
    try {
      const parsed = new URL(`https://ani.pm/embed/ani/${resolvedId}/${resolvedEp}/${resolvedLang}`);
      parsed.searchParams.set('autoplay', shouldAutoPlay ? '1' : '0');
      parsed.searchParams.set('autonext', shouldAutoNext ? '1' : '0');
      parsed.searchParams.set('autoskip', shouldAutoSkip ? '1' : '0');
      parsed.searchParams.append('set', 'autoNext');
      parsed.searchParams.append('set', 'autoSkip');
      parsed.searchParams.set(
        'subtitles',
        subsOn ? String(playbackOptions.subtitleLanguage || 'English') : 'off'
      );
      parsed.searchParams.set('accent', 'f47521');
      parsed.searchParams.set('api', '1');
      if (Number(resolvedSeconds) > 0) {
        parsed.searchParams.set('start', resolvedSeconds);
      }
      return parsed.toString();
    } catch {
      return `https://ani.pm/embed/ani/${resolvedId}/${resolvedEp}/${resolvedLang}?autoplay=${shouldAutoPlay ? '1' : '0'}&autonext=${shouldAutoNext ? '1' : '0'}&autoskip=${shouldAutoSkip ? '1' : '0'}&set=autoNext&set=autoSkip&subtitles=${subsOn ? encodeURIComponent(String(playbackOptions.subtitleLanguage || 'English')) : 'off'}&accent=f47521&api=1`;
    }
  }

  // Generic custom URLs: always append unified ?quality=...&audio=...&autoplay=...
  if (isEmbedVideoUrl(workUrl) || /^https?:\/\//i.test(workUrl)) {
    try {
      const parsed = new URL(workUrl);
      parsed.searchParams.set('quality', resolvedQuality);
      parsed.searchParams.set('audio', resolvedLang);
      parsed.searchParams.set('autoplay', shouldAutoPlay ? 'true' : 'false');
      parsed.searchParams.set('cc', subsOn ? '1' : '0');
      parsed.searchParams.set('captions', captionValue);
      parsed.searchParams.set('subLang', subLangCode);
      parsed.searchParams.set('speed', resolvedSpeed);
      parsed.searchParams.set('controls', '0');
      parsed.searchParams.set('settings', '0');
      return parsed.toString();
    } catch {
      const sep = workUrl.includes('?') ? '&' : '?';
      return `${workUrl}${sep}quality=${encodeURIComponent(resolvedQuality)}&audio=${resolvedLang}&autoplay=${shouldAutoPlay ? 'true' : 'false'}`;
    }
  }

  return workUrl;
}

/**
 * Per-server iframe permission presets (no sandbox attribute on embed iframes).
 */
export const SERVER_IFRAME_CONFIGS = {
  anipm: {
    type: /** @type {'anipm'} */ ('anipm'),
    allow: 'autoplay; fullscreen; picture-in-picture; encrypted-media; screen-wake-lock',
    allowFullScreen: true,
    referrerPolicy: /** @type {'strict-origin-when-cross-origin'} */ ('strict-origin-when-cross-origin'),
  },
  animeembed: {
    type: /** @type {'animeembed'} */ ('animeembed'),
    allow: 'autoplay; fullscreen; picture-in-picture',
    allowFullScreen: true,
    referrerPolicy: /** @type {'strict-origin-when-cross-origin'} */ ('strict-origin-when-cross-origin'),
  },
  aniembedse: {
    type: /** @type {'aniembedse'} */ ('aniembedse'),
    allow: 'autoplay; fullscreen; picture-in-picture; encrypted-media',
    allowFullScreen: true,
    referrerPolicy: /** @type {'strict-origin-when-cross-origin'} */ ('strict-origin-when-cross-origin'),
  },
  custom: {
    type: /** @type {'custom'} */ ('custom'),
    allow: 'autoplay; fullscreen; encrypted-media',
    allowFullScreen: true,
    referrerPolicy: /** @type {'origin'} */ ('origin'),
  },
};

/**
 * Determines whether a server record or stream URL belongs to AniPM.
 * @param {ServerConfig | ServerId | null | undefined} serverOrId
 * @param {string | null | undefined} [streamUrl]
 * @returns {boolean}
 */
export function isAniPmServer(serverOrId, streamUrl) {
  if (typeof streamUrl === 'string' && /\/stream\/anipm\b|ani\.pm/i.test(streamUrl)) {
    return true;
  }
  if (!serverOrId) return false;
  if (typeof serverOrId === 'string') {
    return /anipm|ani\.pm/i.test(serverOrId);
  }
  const idMatch = typeof serverOrId.id === 'string' && /anipm|ani\.pm/i.test(serverOrId.id);
  const nameMatch = typeof serverOrId.name === 'string' && /ani\.?pm/i.test(serverOrId.name);
  const linkMatch =
    typeof serverOrId.link === 'string' && /\/stream\/anipm\b|ani\.pm/i.test(serverOrId.link);
  const videoMatch =
    typeof serverOrId.videoUrl === 'string' && /\/stream\/anipm\b|ani\.pm/i.test(serverOrId.videoUrl);
  return Boolean(idMatch || nameMatch || linkMatch || videoMatch);
}

/**
 * Determines whether a server record or stream URL belongs to AnimeEmbed.
 * @param {ServerConfig | ServerId | null | undefined} serverOrId
 * @param {string | null | undefined} [streamUrl]
 * @returns {boolean}
 */
export function isAnimeEmbedServer(serverOrId, streamUrl) {
  if (typeof streamUrl === 'string' && /animeembed\.com/i.test(streamUrl)) {
    return true;
  }
  if (!serverOrId) return false;
  if (typeof serverOrId === 'string') {
    return /animeembed/i.test(serverOrId);
  }
  const idMatch = typeof serverOrId.id === 'string' && /animeembed/i.test(serverOrId.id);
  const nameMatch = typeof serverOrId.name === 'string' && /animeembed/i.test(serverOrId.name);
  const linkMatch =
    typeof serverOrId.link === 'string' && /animeembed\.com/i.test(serverOrId.link);
  const videoMatch =
    typeof serverOrId.videoUrl === 'string' && /animeembed\.com/i.test(serverOrId.videoUrl);
  return Boolean(idMatch || nameMatch || linkMatch || videoMatch);
}

/**
 * Determines whether a server record or stream URL belongs to AniEmbed.se.
 * @param {ServerConfig | ServerId | null | undefined} serverOrId
 * @param {string | null | undefined} [streamUrl]
 * @returns {boolean}
 */
export function isAniembedSeServer(serverOrId, streamUrl) {
  if (typeof streamUrl === 'string' && /aniembed\.se|\/stream\/aniembedse\b/i.test(streamUrl)) {
    return true;
  }
  if (!serverOrId) return false;
  if (typeof serverOrId === 'string') {
    return /aniembed[-.]?se|aniembedse/i.test(serverOrId);
  }
  const idMatch =
    typeof serverOrId.id === 'string' && /aniembed[-.]?se|aniembedse/i.test(serverOrId.id);
  const nameMatch =
    typeof serverOrId.name === 'string' && /aniembed[-.]?se|aniembedse/i.test(serverOrId.name);
  const linkMatch =
    typeof serverOrId.link === 'string' && /aniembed\.se|\/stream\/aniembedse\b/i.test(serverOrId.link);
  const videoMatch =
    typeof serverOrId.videoUrl === 'string' &&
    /aniembed\.se|\/stream\/aniembedse\b/i.test(serverOrId.videoUrl);
  return Boolean(idMatch || nameMatch || linkMatch || videoMatch);
}

/**
 * Determines whether a server record or stream URL belongs to HiAnime (`/stream/hianime/...`).
 * @param {ServerConfig | ServerId | null | undefined} serverOrId
 * @param {string | null | undefined} [streamUrl]
 * @returns {boolean}
 */
export function isHiAnimeServer(serverOrId, streamUrl) {
  if (typeof streamUrl === 'string' && /\/stream\/hianime\b|hianime/i.test(streamUrl)) {
    return true;
  }
  if (!serverOrId) return false;
  if (typeof serverOrId === 'string') {
    return /hianime/i.test(serverOrId);
  }
  const idMatch = typeof serverOrId.id === 'string' && /hianime/i.test(serverOrId.id);
  const nameMatch = typeof serverOrId.name === 'string' && /hi\s*anime/i.test(serverOrId.name);
  const linkMatch =
    typeof serverOrId.link === 'string' && /\/stream\/hianime\b|hianime/i.test(serverOrId.link);
  const videoMatch =
    typeof serverOrId.videoUrl === 'string' &&
    /\/stream\/hianime\b|hianime/i.test(serverOrId.videoUrl);
  return Boolean(idMatch || nameMatch || linkMatch || videoMatch);
}

/**
 * Fetches real subtitles shared from any working provider (including OpenSubtitles auto-fallback)
 * for a given anime episode.
 * @param {string} animeId
 * @param {number} episodeNumber
 * @param {{ title?: string; englishTitle?: string; origin?: string; subLang?: string; openSubtitlesOnly?: boolean }} [hints]
 * @param {AbortSignal} [signal]
 * @returns {Promise<StreamSubtitle[]>}
 */
export async function getSharedSubtitles(animeId, episodeNumber, hints = {}, signal) {
  try {
    const rawKey = String(animeId || '').trim().toLowerCase();
    const aniMatch = rawKey.match(/^(?:anilist-)?(\d+)$/i);
    const resolvedId = aniMatch
      ? aniMatch[1]
      : ANILIST_SLUG_FALLBACKS[rawKey] || String(animeId || '').trim();
    const ep = Math.max(1, Number(episodeNumber) || 1);
    const params = new URLSearchParams({
      episode: String(ep),
    });
    if (resolvedId) params.set('animeId', resolvedId);
    if (hints.title) params.set('title', hints.title);
    if (hints.englishTitle) params.set('englishTitle', hints.englishTitle);
    if (hints.origin) params.set('origin', hints.origin);
    if (hints.subLang) params.set('subLang', hints.subLang);
    if (hints.openSubtitlesOnly) params.set('openSubtitlesOnly', '1');

    if (resolvedId || hints.title || hints.englishTitle) {
      const res = await fetch(resolveApiUrl(`/api/subtitles/shared?${params.toString()}`), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal,
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.subtitles) && data.subtitles.length > 0) {
          return data.subtitles.map((sub) => ({
            ...sub,
            url: ensureHttpsOrProxiedStreamUrl(String(sub?.url || ''), 'sub'),
          }));
        }
      }
    }

    const qTitle = String(hints.englishTitle || hints.title || '').trim();
    if (!qTitle) return [];
    const osParams = new URLSearchParams({
      q: qTitle,
      episode: String(ep),
    });
    const osRes = await fetch(resolveApiUrl(`/api/opensubtitles/search?${osParams.toString()}`), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!osRes.ok) return [];
    const osData = await osRes.json();
    return Array.isArray(osData?.subtitles)
      ? osData.subtitles.map((sub) => ({
          ...sub,
          url: ensureHttpsOrProxiedStreamUrl(String(sub?.url || ''), 'sub'),
        }))
      : [];
  } catch {
    return [];
  }
}

/**
 * Returns the exact iframe configuration for the given server and resolved stream URL.
 * @param {ServerConfig | ServerId | null | undefined} serverOrId
 * @param {string | null | undefined} [streamUrl]
 */
export function getServerIframeConfig(serverOrId, streamUrl) {
  if (isAniPmServer(serverOrId, streamUrl)) {
    return SERVER_IFRAME_CONFIGS.anipm;
  }
  if (isAnimeEmbedServer(serverOrId, streamUrl)) {
    return SERVER_IFRAME_CONFIGS.animeembed;
  }
  if (isAniembedSeServer(serverOrId, streamUrl)) {
    return SERVER_IFRAME_CONFIGS.aniembedse;
  }
  return SERVER_IFRAME_CONFIGS.custom;
}

/**
 * Resolve playable video URL / sources for an episode:
 * - For custom `my_links` (`isCustom` + `link`) or servers already carrying `videoUrl`, plays directly.
 * - For API servers, fetches `${apiUrl}/watch?episode=...&server=...` (with `/stream` fallback).
 *
 * @param {string} animeId
 * @param {number} episodeNumber
 * @param {ServerId} [serverId]
 * @param {AbortSignal} [signal]
 * @param {string} [episodeId]
 * @param {'sub' | 'dub'} [audioLang='sub']
 * @param {number} [startSeconds=0]
 * @param {ServerPlaybackOptions} [playbackOptions]
 * @returns {Promise<EpisodeStreamResponse>}
 */
export async function getEpisodeVideo(
  animeId,
  episodeNumber,
  serverId,
  signal,
  episodeId,
  audioLang = 'sub',
  startSeconds = 0,
  playbackOptions = {}
) {
  const enabledList = getOrderedEnabledServers();
  if (enabledList.length === 0) {
    throw new Error('No servers available. Add a server in Settings > Admin Panel.');
  }

  const targetId = serverId ? normalizeServerId(serverId) : enabledList[0].id;
  const serverRecord = servers.find((s) => s.id === targetId);

  if (!serverRecord || serverRecord.enabled !== true) {
    throw new Error(`Server "${targetId}" is disabled`);
  }

  const doh = getDnsOverHttpsProvider();
  const prefQuality = String(playbackOptions?.preferredQuality || '1080p');
  const mappedQuality =
    prefQuality === '480p' || prefQuality === '720p' ? prefQuality : '1080p';

  const apiBase = getApiBaseUrl();
  const isBuiltInPresetServer = SERVERS.some((preset) => preset.id === serverRecord.id);
  const rawAnimeKey = String(animeId || '').trim().toLowerCase();
  const aniMatch = rawAnimeKey.match(/^(?:anilist-)?(\d+)$/i);
  const resolvedAniListId = aniMatch
    ? aniMatch[1]
    : ANILIST_SLUG_FALLBACKS[rawAnimeKey] || String(animeId || '').trim();

  // Direct link for explicit admin-added custom links (`my_links`) or external /servers `videoUrl`
  const rawDirectUrl = serverRecord.link || serverRecord.videoUrl;
  const routeSlug = getServerRouteSlug(targetId) || getServerRouteSlug(rawDirectUrl) || getServerRouteSlug(serverRecord.name);
  const isReanimeRouteServer = routeSlug === 'reanime';
  const isHiAnimeRouteServer = routeSlug === 'hianime' || isHiAnimeServer(serverRecord, rawDirectUrl);
  const isAniPmRouteServer = routeSlug === 'anipm' || isAniPmServer(serverRecord, rawDirectUrl);
  const isAnimeEmbedRouteServer = routeSlug === 'animeembed';
  const isAniembedSeRouteServer = routeSlug === 'aniembedse';

  /** @type {Error | null} */
  let lastWatchError = null;
  let lastWatchHttpStatus = null;
  let lastWatchFailedUrl = '';

  if (
    rawDirectUrl &&
    ((!isBuiltInPresetServer &&
      !isReanimeRouteServer &&
      !isHiAnimeRouteServer &&
      !isAniPmRouteServer &&
      !isAnimeEmbedRouteServer &&
      !isAniembedSeRouteServer) ||
      apiBase)
  ) {
    const resolvedUrl = resolveCustomEmbedUrl(
      upgradeInsecureAppUrl(rawDirectUrl),
      serverRecord,
      animeId,
      episodeNumber,
      audioLang,
      startSeconds,
      playbackOptions
    );
    return {
      server: serverRecord.id,
      dohProvider: doh,
      sources: [{ quality: mappedQuality, url: resolveApiUrl(resolvedUrl) }],
      subtitles: [],
    };
  }

  const resolvedApiBase = apiBase || '';
  const dohParam = doh && doh !== 'automatic' ? `&doh=${encodeURIComponent(doh)}` : '';
  const bufferHint = String(playbackOptions?.bufferSize || 'Automatic');
  const titleParams =
    `${playbackOptions?.title ? `&title=${encodeURIComponent(playbackOptions.title)}` : ''}` +
    `${
      playbackOptions?.englishTitle
        ? `&englishTitle=${encodeURIComponent(playbackOptions.englishTitle)}`
        : ''
    }` +
    `${playbackOptions?.origin ? `&origin=${encodeURIComponent(playbackOptions.origin)}` : ''}` +
    `${playbackOptions?.category ? `&category=${encodeURIComponent(playbackOptions.category)}` : ''}`;
  const audioTrackParams =
    `${
      playbackOptions?.preferredAudioLanguage
        ? `&preferredAudio=${encodeURIComponent(playbackOptions.preferredAudioLanguage)}`
        : ''
    }` +
    `${
      playbackOptions?.audioTrackId
        ? `&audioTrackId=${encodeURIComponent(playbackOptions.audioTrackId)}`
        : ''
    }` +
    `${
      playbackOptions?.audioName
        ? `&audioName=${encodeURIComponent(playbackOptions.audioName)}`
        : ''
    }`;
  const settingsParams = `&audio=${encodeURIComponent(audioLang)}&quality=${encodeURIComponent(
    prefQuality
  )}&buffer=${encodeURIComponent(bufferHint)}&subtitles=${
    playbackOptions?.subtitlesEnabled === false ? '0' : '1'
  }&subLang=${encodeURIComponent(
    String(playbackOptions?.subtitleLanguage || 'English')
  )}${startSeconds > 0 ? `&t=${Math.floor(startSeconds)}` : ''}${titleParams}${audioTrackParams}`;

  // Built-in preset servers, Reanime, HiAnime, AniPM, AnimeEmbed, & Aniembed.se routes use BURG's dedicated native endpoints
  if (
    (isBuiltInPresetServer ||
      isReanimeRouteServer ||
      isHiAnimeRouteServer ||
      isAniPmRouteServer ||
      isAnimeEmbedRouteServer ||
      isAniembedSeRouteServer) &&
    !apiBase
  ) {
    const watchServerKey = isHiAnimeRouteServer
      ? 'hianime-server'
      : isAniPmRouteServer
        ? 'anipm-server'
        : isAnimeEmbedRouteServer
          ? 'animeembed-server'
          : isAniembedSeRouteServer
            ? 'aniembed-se-server'
            : isReanimeRouteServer
              ? 'reanime-server'
              : targetId;
    const cacheKey = `${watchServerKey}:${resolvedAniListId}:${episodeNumber}:${audioLang}:${doh}:${prefQuality}`;
    const cachedEntry = episodeStreamCache.get(cacheKey);
    if (cachedEntry && cachedEntry.expiresAt > Date.now()) {
      return cachedEntry.data;
    }

    let strictRejectError = null;
    const watchEndpoint = getServerWatchEndpoint(watchServerKey);
    const nativeWatchUrl = `${watchEndpoint}?animeId=${encodeURIComponent(
      resolvedAniListId
    )}&episode=${encodeURIComponent(String(episodeNumber))}&server=${encodeURIComponent(
      watchServerKey
    )}${dohParam}${settingsParams}`;
    lastWatchFailedUrl = nativeWatchUrl;

    try {
      let pending = inflightEpisodeStream.get(cacheKey);
      if (!pending) {
        pending = (async () => {
          const startedAt = Date.now();
          const nativeController = new AbortController();
          const timeoutId =
            typeof window !== 'undefined'
              ? window.setTimeout(() => nativeController.abort(), 18000)
              : null;
          try {
            const nativeRes = await fetch(nativeWatchUrl, {
              method: 'GET',
              headers: { Accept: 'application/json' },
              keepalive: true,
              signal: nativeController.signal,
            });
            const contentType = (nativeRes.headers.get('content-type') || '').toLowerCase();
            if (!nativeRes.ok) {
              let errBody = null;
              let rawText = '';
              if (contentType.includes('json')) {
                errBody = await nativeRes.json().catch(() => null);
              } else {
                rawText = await nativeRes.text().catch(() => '');
              }
              const isStaticNoBackend = nativeRes.status === 404 && !contentType.includes('json');
              const msg =
                errBody?.error ||
                (isStaticNoBackend
                  ? 'Streaming API backend unreachable on static host'
                  : rawText
                    ? `HTTP ${nativeRes.status}: ${rawText.slice(0, 140).trim()}`
                    : `HTTP ${nativeRes.status}`);
              const err = new Error(msg);
              /** @type {any} */ (err).httpStatus = nativeRes.status;
              /** @type {any} */ (err).status = nativeRes.status;
              /** @type {any} */ (err).failedUrl = nativeWatchUrl;
              /** @type {any} */ (err).url = nativeWatchUrl;
              if (nativeRes.status === 422) {
                /** @type {any} */ (err).isStrictReject = true;
              }
              if (isStaticNoBackend) {
                /** @type {any} */ (err).isStaticNoBackend = true;
              }
              recordClientServerHealth(targetId, false, Date.now() - startedAt);
              throw err;
            }
            if (!contentType.includes('json')) {
              const err = new Error('Streaming API returned non-JSON response');
              /** @type {any} */ (err).httpStatus = nativeRes.status;
              /** @type {any} */ (err).failedUrl = nativeWatchUrl;
              /** @type {any} */ (err).isStaticNoBackend = true;
              recordClientServerHealth(targetId, false, Date.now() - startedAt);
              throw err;
            }
            const nativeJson = await nativeRes.json();
            const normalized = normalizeStreamPayload(nativeJson, targetId, doh);
            recordClientServerHealth(targetId, true, Date.now() - startedAt);
            episodeStreamCache.set(cacheKey, {
              expiresAt: Date.now() + 180_000,
              data: normalized,
            });
            return normalized;
          } catch (err) {
            const wrapped = err instanceof Error ? err : new Error(String(err || 'Stream fetch failed'));
            if (!/** @type {any} */ (wrapped).failedUrl) {
              /** @type {any} */ (wrapped).failedUrl = nativeWatchUrl;
            }
            if (!/** @type {any} */ (wrapped)?.isStrictReject) {
              recordClientServerHealth(targetId, false, Date.now() - startedAt);
            }
            throw wrapped;
          } finally {
            if (timeoutId !== null && typeof window !== 'undefined') {
              window.clearTimeout(timeoutId);
            }
          }
        })().finally(() => {
          inflightEpisodeStream.delete(cacheKey);
        });
        inflightEpisodeStream.set(cacheKey, pending);
      }

      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (signal) {
        return await Promise.race([
          pending,
          new Promise((_, reject) => {
            signal.addEventListener(
              'abort',
              () => reject(new DOMException('Aborted', 'AbortError')),
              { once: true }
            );
          }),
        ]);
      }
      return await pending;
    } catch (err) {
      if (signal?.aborted) {
        throw err;
      }
      if (/** @type {any} */ (err)?.isStrictReject) {
        strictRejectError = err;
      }
      const errObj = err instanceof Error ? err : new Error(String(err || 'Stream request failed'));
      if (/** @type {any} */ (errObj).httpStatus) {
        lastWatchHttpStatus = /** @type {any} */ (errObj).httpStatus;
      }
      if (/** @type {any} */ (errObj).failedUrl) {
        lastWatchFailedUrl = /** @type {any} */ (errObj).failedUrl;
      } else {
        /** @type {any} */ (errObj).failedUrl = nativeWatchUrl;
      }
      lastWatchError = errObj;
      // Preserve real error & metadata for caller below
    }

    if (strictRejectError) {
      throw strictRejectError;
    }

    if (
      rawDirectUrl &&
      !isBuiltInPresetServer &&
      !isHiAnimeRouteServer &&
      !isAniPmRouteServer &&
      !isReanimeRouteServer &&
      !isAnimeEmbedRouteServer &&
      !isAniembedSeRouteServer
    ) {
      const fallbackEmbedUrl = resolveCustomEmbedUrl(
        rawDirectUrl,
        serverRecord,
        animeId,
        episodeNumber,
        audioLang,
        startSeconds,
        playbackOptions
      );
      return {
        server: serverRecord.id,
        dohProvider: doh,
        sources: [{ quality: mappedQuality, url: resolveApiUrl(fallbackEmbedUrl) }],
        subtitles: [],
      };
    }
  }

  if (!resolvedApiBase) {
    if (lastWatchError) {
      throw lastWatchError;
    }
    const fallbackErr = new Error(
      `${serverRecord.name || targetId} stream is unavailable for Episode ${episodeNumber}. Please retry or switch server.`
    );
    if (lastWatchHttpStatus) {
      /** @type {any} */ (fallbackErr).httpStatus = lastWatchHttpStatus;
    }
    if (lastWatchFailedUrl) {
      /** @type {any} */ (fallbackErr).failedUrl = lastWatchFailedUrl;
    }
    throw fallbackErr;
  }

  const epParam = episodeId ? String(episodeId) : String(episodeNumber);

  const watchUrl = `${resolvedApiBase}/watch?episode=${encodeURIComponent(
    epParam
  )}&server=${encodeURIComponent(targetId)}${dohParam}${settingsParams}`;

  const watchRes = await fetch(watchUrl, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  }).catch((networkErr) => {
    const wrapped = networkErr instanceof Error ? networkErr : new Error(String(networkErr));
    /** @type {any} */ (wrapped).failedUrl = watchUrl;
    throw wrapped;
  });

  if (watchRes.ok) {
    const watchJson = await watchRes.json();
    return normalizeStreamPayload(watchJson, targetId, doh);
  }

  // Fallback to `${resolvedApiBase}/stream` if `/watch` isn't implemented on custom API
  if (watchRes.status === 404) {
    const altUrl = `${resolvedApiBase}/stream?animeId=${encodeURIComponent(
      String(animeId)
    )}&episode=${encodeURIComponent(String(episodeNumber))}&server=${encodeURIComponent(
      targetId
    )}${dohParam}${settingsParams}`;
    const altRes = await fetch(altUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    }).catch((networkErr) => {
      const wrapped = networkErr instanceof Error ? networkErr : new Error(String(networkErr));
      /** @type {any} */ (wrapped).failedUrl = altUrl;
      throw wrapped;
    });
    if (!altRes.ok) {
      const altErrJson = await altRes.json().catch(() => null);
      const err = new Error(altErrJson?.error || `API returned HTTP ${altRes.status}`);
      /** @type {any} */ (err).httpStatus = altRes.status;
      /** @type {any} */ (err).status = altRes.status;
      /** @type {any} */ (err).failedUrl = altUrl;
      throw err;
    }
    return normalizeStreamPayload(await altRes.json(), targetId, doh);
  }

  const watchErrJson = await watchRes.json().catch(() => null);
  const err = new Error(watchErrJson?.error || `API returned HTTP ${watchRes.status}`);
  /** @type {any} */ (err).httpStatus = watchRes.status;
  /** @type {any} */ (err).status = watchRes.status;
  /** @type {any} */ (err).failedUrl = watchUrl;
  throw err;
}

/** @type {Map<string, { expiresAt: number; data: EpisodeStreamResponse }>} */
const episodeStreamCache = new Map();
/** @type {Map<string, Promise<EpisodeStreamResponse>>} */
const inflightEpisodeStream = new Map();
/** @type {Map<string, number>} */
const prewarmRequestedAt = new Map();

/**
 * Probes all available API providers in parallel and pre-warms the fastest verified
 * stream + HLS manifests BEFORE the user clicks Play.
 *
 * @param {string} animeId
 * @param {number} episodeNumber
 * @param {'sub' | 'dub'} [audioLang='sub']
 * @param {ServerPlaybackOptions} [playbackOptions]
 * @param {string} [preferredServerMode]
 */
export async function prewarmEpisodeStream(
  animeId,
  episodeNumber,
  audioLang = 'sub',
  playbackOptions = {},
  preferredServerMode
) {
  try {
    if (!animeId || typeof fetch !== 'function') return null;
    const rawKey = String(animeId || '').trim().toLowerCase();
    const aniMatch = rawKey.match(/^(?:anilist-)?(\d+)$/i);
    const resolvedId = aniMatch
      ? aniMatch[1]
      : ANILIST_SLUG_FALLBACKS[rawKey] || String(animeId || '').trim();
    if (!resolvedId) return null;

    const epNum = Math.max(1, Number(episodeNumber) || 1);
    const ordered = getOrderedEnabledServers(preferredServerMode);
    const topServer = ordered[0];
    const topId = topServer?.id || 'auto';
    const rawDirectUrl = topServer?.link || topServer?.videoUrl;
    const topSlug =
      getServerRouteSlug(topId) ||
      getServerRouteSlug(rawDirectUrl) ||
      getServerRouteSlug(topServer?.name);
    const watchServerKey =
      topSlug === 'hianime'
        ? 'hianime-server'
        : topSlug === 'anipm'
          ? 'anipm-server'
          : topSlug === 'animeembed'
            ? 'animeembed-server'
            : topSlug === 'aniembedse'
              ? 'aniembed-se-server'
              : topSlug === 'reanime'
                ? 'reanime-server'
                : topServer
                  ? topId
                  : 'auto';

    const doh = getDnsOverHttpsProvider();
    const prefQuality = String(playbackOptions?.preferredQuality || '1080p');
    const cacheKey = `${watchServerKey}:${resolvedId}:${epNum}:${audioLang}:${doh}:${prefQuality}`;

    const cachedEntry = episodeStreamCache.get(cacheKey);
    if (cachedEntry && cachedEntry.expiresAt > Date.now()) {
      return cachedEntry.data;
    }

    const existingInflight = inflightEpisodeStream.get(cacheKey);
    if (existingInflight) {
      return await existingInflight.catch(() => null);
    }

    const dedupeKey = `${cacheKey}:probe`;
    const lastWarmedAt = prewarmRequestedAt.get(dedupeKey) ?? 0;
    if (Date.now() - lastWarmedAt < 35_000) {
      return null;
    }
    prewarmRequestedAt.set(dedupeKey, Date.now());
    if (prewarmRequestedAt.size > 150) {
      prewarmRequestedAt.clear();
    }

    const params = new URLSearchParams({
      animeId: resolvedId,
      episode: String(epNum),
      server: watchServerKey,
      audio: audioLang,
      quality: prefQuality,
      includeStream: '1',
    });
    if (doh && doh !== 'automatic') params.set('doh', doh);
    if (playbackOptions?.title) params.set('title', playbackOptions.title);
    if (playbackOptions?.englishTitle) params.set('englishTitle', playbackOptions.englishTitle);
    if (playbackOptions?.origin) params.set('origin', playbackOptions.origin);
    if (playbackOptions?.category) params.set('category', playbackOptions.category);
    if (playbackOptions?.preferredAudioLanguage) {
      params.set('preferredAudio', playbackOptions.preferredAudioLanguage);
    }

    const probeEndpoint = getServerProbeEndpoint(watchServerKey);
    const probePromise = (async () => {
      const controller = new AbortController();
      const timer =
        typeof window !== 'undefined'
          ? window.setTimeout(() => controller.abort(), 9500)
          : null;
      const startedAt = Date.now();
      try {
        const res = await fetch(`${probeEndpoint}?${params.toString()}`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
        if (!res.ok) {
          recordClientServerHealth(topId, false, Date.now() - startedAt);
          throw new Error(`Probe returned HTTP ${res.status}`);
        }
        const json = await res.json().catch(() => null);
        if (!json?.warmed || !json?.stream) {
          throw new Error('Prewarm response missing stream');
        }

        const normalized = normalizeStreamPayload(json.stream, topId, doh);
        const latency =
          typeof json.latencyMs === 'number' ? json.latencyMs : Date.now() - startedAt;
        recordClientServerHealth(topId, true, latency);

        episodeStreamCache.set(cacheKey, {
          expiresAt: Date.now() + 180_000,
          data: normalized,
        });

        const firstUrl = normalized?.sources?.[0]?.url;
        if (firstUrl && firstUrl.includes('/api/hls-proxy')) {
          void fetch(firstUrl, { method: 'GET' }).catch(() => {});
        }
        return normalized;
      } finally {
        if (timer !== null && typeof window !== 'undefined') {
          window.clearTimeout(timer);
        }
      }
    })().finally(() => {
      inflightEpisodeStream.delete(cacheKey);
    });

    inflightEpisodeStream.set(cacheKey, probePromise);
    return await probePromise.catch(() => null);
  } catch {
    return null;
  }
}

/**
 * Quietly warms stream resolution cache + initial HLS manifest for an upcoming episode.
 * @param {string} animeId
 * @param {number} episodeNumber
 * @param {ServerId} [serverId]
 * @param {string} [episodeId]
 * @param {'sub' | 'dub'} [audioLang='sub']
 * @param {ServerPlaybackOptions} [playbackOptions]
 */
export async function prefetchEpisodeVideo(
  animeId,
  episodeNumber,
  serverId,
  episodeId,
  audioLang = 'sub',
  playbackOptions = {}
) {
  try {
    const res = await getEpisodeVideo(
      animeId,
      episodeNumber,
      serverId,
      undefined,
      episodeId,
      audioLang,
      0,
      playbackOptions
    );
    const firstUrl = res?.sources?.[0]?.url;
    if (firstUrl && typeof fetch === 'function' && firstUrl.includes('/api/hls-proxy')) {
      void fetch(firstUrl, { method: 'GET' }).catch(() => {});
    }
  } catch {
    // Background prefetch is strictly best-effort
  }
}

// Hydrate combined `[...apiServers, ...myLinks]` on module load
rebuildCombinedServers();
getEnabledServerIds();

const MY_SETTINGS_STORAGE_KEY = 'burg_my_settings_v1';

/**
 * Single unified playback settings state driving all servers and the active player.
 * @type {{ server: number; quality: string; audio: 'sub' | 'dub'; autoplay: boolean }}
 */
export let mySettings = (() => {
  const defaults = {
    server: 0,
    quality: '1080p',
    audio: /** @type {'sub' | 'dub'} */ ('sub'),
    autoplay: true,
  };
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(MY_SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        server: Number.isInteger(parsed?.server) && parsed.server >= 0 ? parsed.server : 0,
        quality: typeof parsed?.quality === 'string' && parsed.quality ? parsed.quality : '1080p',
        audio: parsed?.audio === 'dub' ? 'dub' : 'sub',
        autoplay: parsed?.autoplay !== false,
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return defaults;
})();

function persistMySettings() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MY_SETTINGS_STORAGE_KEY, JSON.stringify(mySettings));
  } catch {
    // Ignore storage write errors
  }
}

/**
 * @returns {{ server: number; quality: string; audio: 'sub' | 'dub'; autoplay: boolean }}
 */
export function getMySettings() {
  return { ...mySettings };
}

/**
 * Builds and applies the final embed/player URL from `mySettings` to `#myPlayer` if mounted.
 * @param {{ animeId?: string; episodeNumber?: number; startSeconds?: number; skipDomUpdate?: boolean; playbackOptions?: ServerPlaybackOptions }} [context]
 * @returns {string}
 */
export function applyMySettings(context = {}) {
  const activePool = servers.length > 0 ? servers : SERVERS;
  const safeIdx =
    mySettings.server >= 0 && mySettings.server < activePool.length ? mySettings.server : 0;
  const entry = activePool[safeIdx];
  if (!entry) return '';

  const entryId = String(entry.id || '');
  if (entryId && typeof window !== 'undefined') {
    try {
      const prev = window.localStorage.getItem(STORAGE_SERVER_KEYS.selectedServer) || '';
      if (prev !== entryId) {
        window.localStorage.setItem(STORAGE_SERVER_KEYS.selectedServer, entryId);
      }
    } catch {
      // Ignore storage write errors
    }
  }
  persistMySettings();

  const rawBaseUrl = String(
    /** @type {any} */ (entry).link || /** @type {any} */ (entry).videoUrl || /** @type {any} */ (entry).url || ''
  );
  if (!rawBaseUrl) {
    notifyServerSettingsChanged();
    return '';
  }

  const finalUrl = resolveCustomEmbedUrl(
    rawBaseUrl,
    /** @type {ServerConfig} */ (entry),
    context.animeId || '20',
    context.episodeNumber || 1,
    mySettings.audio === 'dub' ? 'dub' : 'sub',
    context.startSeconds || 0,
    {
      autoPlay: mySettings.autoplay,
      preferredQuality: mySettings.quality,
      ...context.playbackOptions,
    }
  );

  if (!context.skipDomUpdate && typeof document !== 'undefined') {
    const playerEl = document.getElementById('myPlayer');
    if (playerEl && playerEl.tagName === 'IFRAME' && finalUrl) {
      const iframeEl = /** @type {HTMLIFrameElement} */ (playerEl);
      if (iframeEl.src !== finalUrl) {
        iframeEl.src = finalUrl;
      }
    }
  }
  notifyServerSettingsChanged();
  return finalUrl;
}

/**
 * Switch active server by index or ServerId via unified settings.
 * @param {number | ServerId} serverIndexOrId
 * @param {{ animeId?: string; episodeNumber?: number; startSeconds?: number; skipDomUpdate?: boolean; playbackOptions?: ServerPlaybackOptions }} [context]
 */
export function changeServer(serverIndexOrId, context = {}) {
  const activePool = servers.length > 0 ? servers : SERVERS;
  if (typeof serverIndexOrId === 'number') {
    mySettings.server = Math.max(0, Math.min(activePool.length - 1, serverIndexOrId));
  } else {
    const idx = activePool.findIndex((s) => String(s.id) === String(serverIndexOrId));
    if (idx >= 0) mySettings.server = idx;
  }
  return applyMySettings(context);
}

/**
 * Update unified playback quality (`1080p`, `720p`, `480p`, `Auto`, `Highest`) and apply to player.
 * @param {string} q
 * @param {{ animeId?: string; episodeNumber?: number; startSeconds?: number; skipDomUpdate?: boolean; playbackOptions?: ServerPlaybackOptions }} [context]
 */
export function changeQuality(q, context = {}) {
  mySettings.quality = String(q || '1080p');
  return applyMySettings(context);
}

/**
 * Update unified audio language (`sub` | `dub`) and apply to player.
 * @param {string} a
 * @param {{ animeId?: string; episodeNumber?: number; startSeconds?: number; skipDomUpdate?: boolean; playbackOptions?: ServerPlaybackOptions }} [context]
 */
export function changeAudio(a, context = {}) {
  mySettings.audio = String(a).toLowerCase().includes('dub') ? 'dub' : 'sub';
  return applyMySettings(context);
}

/**
 * Update unified autoplay state and apply to player.
 * @param {boolean} enabled
 * @param {{ animeId?: string; episodeNumber?: number; startSeconds?: number; skipDomUpdate?: boolean; playbackOptions?: ServerPlaybackOptions }} [context]
 */
export function changeAutoplay(enabled, context = {}) {
  mySettings.autoplay = Boolean(enabled);
  return applyMySettings(context);
}

/** @type {Map<string, { expiresAt: number; data: { verified: boolean; audioTracks: StreamAudioTrack[]; hasHindiDub: boolean } }>} */
const audioAvailabilityClientCache = new Map();

/**
 * Probes which spoken audio tracks actually exist on a specific source & episode.
 * Returns `{ verified: false, audioTracks: [] }` if unavailable without fabricating tracks.
 * @param {string} animeId
 * @param {number} episodeNumber
 * @param {string} [serverId='auto']
 * @param {ServerPlaybackOptions} [playbackOptions]
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ verified: boolean; audioTracks: StreamAudioTrack[]; hasHindiDub: boolean }>}
 */
export async function fetchEpisodeAudioAvailability(
  animeId,
  episodeNumber,
  serverId = 'auto',
  playbackOptions = {},
  signal
) {
  const empty = { verified: false, audioTracks: [], hasHindiDub: false };
  if (!animeId || typeof fetch !== 'function') return empty;
  const cleanId = String(animeId).trim();
  const epNum = Math.max(1, Number(episodeNumber) || 1);
  const srv = String(serverId || 'auto').trim().toLowerCase();
  const cacheKey = `${srv}:${cleanId}:${epNum}`;
  const cached = audioAvailabilityClientCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  try {
    const params = new URLSearchParams({
      animeId: cleanId,
      episode: String(epNum),
      server: srv,
    });
    if (playbackOptions?.title) params.set('title', playbackOptions.title);
    if (playbackOptions?.englishTitle) params.set('englishTitle', playbackOptions.englishTitle);
    if (playbackOptions?.origin) params.set('origin', playbackOptions.origin);
    if (playbackOptions?.category) params.set('category', playbackOptions.category);

    const audioEndpoint = getServerAudioEndpoint(srv);
    const res = await fetch(`${audioEndpoint}?${params.toString()}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!res.ok) return empty;
    const json = await res.json().catch(() => null);
    const tracks = Array.isArray(json?.audioTracks)
      ? json.audioTracks
          .filter((t) => t && typeof t.label === 'string' && t.label.trim().length > 0)
          .map((t) => ({
            id: String(t.id || t.subjectId || t.label),
            ...(typeof t.subjectId === 'string' ? { subjectId: t.subjectId } : {}),
            label: String(t.label),
            ...(typeof t.langName === 'string' ? { langName: t.langName } : {}),
            langCode: String(t.langCode || 'und'),
            ...(typeof t.isOriginal === 'boolean' ? { isOriginal: t.isOriginal } : {}),
          }))
      : [];
    const result = {
      verified: Boolean(json?.verified) && tracks.length > 0,
      audioTracks: tracks,
      hasHindiDub: Boolean(json?.hasHindiDub),
    };
    if (result.verified) {
      if (audioAvailabilityClientCache.size > 150) {
        audioAvailabilityClientCache.clear();
      }
      audioAvailabilityClientCache.set(cacheKey, {
        expiresAt: Date.now() + 180_000,
        data: result,
      });
    }
    return result;
  } catch {
    return empty;
  }
}

