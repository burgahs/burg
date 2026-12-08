import {
  fetchAppUpdateConfigFromCloud,
  isCurrentUserDeveloperAdmin,
  saveAppUpdateConfigToCloud,
  type AppUpdateCloudConfig,
} from '@/src/firebase';
import { resolveApiUrl } from '@/src/utils/apiUrl';

export const CURRENT_APP_VERSION = '2.4.1';
export const CURRENT_VERSION_CODE = 241;

export const APP_UPDATE_STORAGE_KEY = 'burg_app_update_config_v1';
export const APP_UPDATE_SKIPPED_KEY = 'burg_skipped_update_version_v1';
export const APP_UPDATE_LAST_CHECKED_KEY = 'burg_update_last_checked_v1';
export const APP_UPDATE_EVENT = 'burg-app-update-config-changed';

export type AppUpdateControlConfig = AppUpdateCloudConfig;

export const DEFAULT_APP_UPDATE_CONFIG: AppUpdateControlConfig = {
  enabled: false,
  latestVersion: CURRENT_APP_VERSION,
  versionCode: CURRENT_VERSION_CODE,
  releaseNotes: 'Performance improvements, smoother playback controls, and stability updates.',
  apkDownloadUrl: '',
  forceUpdate: false,
};

export interface UpdateCheckResult {
  checkedAt: number;
  currentVersion: string;
  currentVersionCode: number;
  latestVersion: string;
  latestVersionCode: number;
  hasUpdate: boolean;
  isSkipped: boolean;
  updateSource: 'release' | 'service-worker' | 'up-to-date';
  releaseNotes: string;
  downloadUrl: string;
  apkSizeBytes: number | null;
  sha256: string | null;
  minAndroid: string;
  forceUpdate: boolean;
  swWaiting: boolean;
  warning?: string | null;
}

export interface UpdateDownloadProgress {
  percent: number;
  loadedBytes: number;
  totalBytes: number | null;
  stage: 'preparing' | 'downloading' | 'verifying' | 'installing';
}

export function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split('.')
      .slice(0, 3)
      .map((part) => {
        const n = Number.parseInt(part.replace(/\D+/g, ''), 10);
        return Number.isFinite(n) ? n : 0;
      });
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i += 1) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

export function sanitizeUpdateDownloadUrl(raw: string): string {
  const trimmed = String(raw || '').trim().slice(0, 500);
  if (!trimmed) return resolveApiUrl('/api/download/apk');
  if (trimmed === '/api/download/apk' || trimmed.startsWith('/api/download/')) {
    return resolveApiUrl(trimmed);
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return parsed.href;
    }
    return resolveApiUrl('/api/download/apk');
  } catch {
    return resolveApiUrl('/api/download/apk');
  }
}

export function normalizeAppUpdateConfig(
  raw: Partial<AppUpdateControlConfig> | null | undefined
): AppUpdateControlConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_APP_UPDATE_CONFIG };
  }
  const rawVer = String(raw.latestVersion ?? '').trim().slice(0, 32);
  const latestVersion = /^\d+\.\d+\.\d+$/.test(rawVer)
    ? rawVer
    : CURRENT_APP_VERSION;
  const rawCode = Number(raw.versionCode);
  const versionCode = Number.isFinite(rawCode)
    ? Math.max(1, Math.min(999999, Math.floor(rawCode)))
    : CURRENT_VERSION_CODE;
  const cleanUrl = String(raw.apkDownloadUrl ?? '').trim().slice(0, 500);

  return {
    enabled: Boolean(raw.enabled),
    latestVersion,
    versionCode,
    releaseNotes: String(raw.releaseNotes ?? '').trim().slice(0, 1000) || DEFAULT_APP_UPDATE_CONFIG.releaseNotes,
    apkDownloadUrl: cleanUrl,
    forceUpdate: Boolean(raw.forceUpdate),
  };
}

export function getLocalAppUpdateConfig(): AppUpdateControlConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_APP_UPDATE_CONFIG };
  try {
    const raw = window.localStorage.getItem(APP_UPDATE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_APP_UPDATE_CONFIG };
    return normalizeAppUpdateConfig(JSON.parse(raw) as Partial<AppUpdateControlConfig>);
  } catch {
    return { ...DEFAULT_APP_UPDATE_CONFIG };
  }
}

function writeLocalAppUpdateConfig(config: AppUpdateControlConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(APP_UPDATE_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore quota errors
  }
  window.dispatchEvent(new CustomEvent(APP_UPDATE_EVENT, { detail: config }));
}

export async function syncAppUpdateConfigFromCloud(): Promise<AppUpdateControlConfig> {
  const local = getLocalAppUpdateConfig();
  const cloud = await fetchAppUpdateConfigFromCloud();
  if (!cloud) return local;
  const normalized = normalizeAppUpdateConfig(cloud);
  writeLocalAppUpdateConfig(normalized);
  return normalized;
}

export async function saveAppUpdateConfig(
  next: AppUpdateControlConfig
): Promise<AppUpdateControlConfig> {
  if (!isCurrentUserDeveloperAdmin()) {
    throw new Error('Only verified developer mshabir3738@gmail.com can manage App Releases.');
  }
  const normalized = normalizeAppUpdateConfig(next);
  writeLocalAppUpdateConfig(normalized);
  await saveAppUpdateConfigToCloud(normalized);
  return normalized;
}

export function getSkippedUpdateVersion(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(APP_UPDATE_SKIPPED_KEY);
  } catch {
    return null;
  }
}

export function setSkippedUpdateVersion(version: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(APP_UPDATE_SKIPPED_KEY, version.trim());
  } catch {
    // Ignore storage errors
  }
}

export function clearSkippedUpdateVersion(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(APP_UPDATE_SKIPPED_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function getLastUpdateCheckedAt(): number | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(APP_UPDATE_LAST_CHECKED_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

async function checkWaitingServiceWorker(autoActivate: boolean): Promise<boolean> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return false;
    await reg.update().catch(() => {});
    if (reg.waiting) {
      if (autoActivate) {
        // Apply web updates quietly in the background without popping up an update prompt
        reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        return false;
      }
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function applyWaitingServiceWorkerUpdate(): Promise<boolean> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg?.waiting) {
      reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      window.setTimeout(() => {
        window.location.reload();
      }, 350);
      return true;
    }
  } catch {
    // Ignore SW skipWaiting failure
  }
  return false;
}

interface ServerUpdateFetchOutcome {
  ok: boolean;
  data: Record<string, unknown> | null;
  errorMessage: string | null;
  staticHostFallback: boolean;
}

async function fetchServerUpdateMetadata(): Promise<ServerUpdateFetchOutcome> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 10000);

  try {
    const res = await fetch(resolveApiUrl('/api/app-update'), {
      cache: 'no-store',
      signal: controller.signal,
    });

    const contentType = (res.headers.get('content-type') || '').toLowerCase();

    if (!res.ok) {
      let apiError = '';
      if (contentType.includes('application/json')) {
        try {
          const errBody = (await res.json()) as { error?: unknown };
          if (typeof errBody?.error === 'string' && errBody.error.trim()) {
            apiError = errBody.error.trim();
          }
        } catch {
          // Ignore malformed error body
        }
      }

      if (res.status === 429) {
        return {
          ok: false,
          data: null,
          errorMessage: 'Too many update checks right now. Please wait a minute and try again.',
          staticHostFallback: false,
        };
      }
      if (res.status === 404) {
        return {
          ok: false,
          data: null,
          errorMessage: 'Update server endpoint was not found on this host.',
          staticHostFallback: true,
        };
      }
      return {
        ok: false,
        data: null,
        errorMessage:
          apiError ||
          (res.status >= 500
            ? `Update server is temporarily unavailable (HTTP ${res.status}).`
            : `Update check failed (HTTP ${res.status}).`),
        staticHostFallback: false,
      };
    }

    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        data: null,
        errorMessage: 'Update server returned a web page instead of release data.',
        staticHostFallback: contentType.includes('text/html'),
      };
    }

    const parsed = (await res.json()) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        ok: false,
        data: null,
        errorMessage: 'Received invalid update metadata from server.',
        staticHostFallback: false,
      };
    }

    return {
      ok: true,
      data: parsed as Record<string, unknown>,
      errorMessage: null,
      staticHostFallback: false,
    };
  } catch (err) {
    const e = err as Error;
    if (e?.name === 'AbortError') {
      return {
        ok: false,
        data: null,
        errorMessage: 'Update check timed out. Check your internet connection and try again.',
        staticHostFallback: false,
      };
    }
    return {
      ok: false,
      data: null,
      errorMessage: 'Could not reach the update server. Check your connection and try again.',
      staticHostFallback: false,
    };
  } finally {
    window.clearTimeout(timeoutId);
  }
}

interface CloudUpdateFetchOutcome {
  ok: boolean;
  config: AppUpdateCloudConfig | null;
  errorMessage: string | null;
}

async function fetchCloudUpdateSafely(): Promise<CloudUpdateFetchOutcome> {
  try {
    const config = await Promise.race<AppUpdateCloudConfig | null>([
      fetchAppUpdateConfigFromCloud(),
      new Promise<null>((_resolve, reject) => {
        window.setTimeout(() => reject(new Error('Cloud update check timed out.')), 8000);
      }),
    ]);
    return { ok: true, config, errorMessage: null };
  } catch (err) {
    return {
      ok: false,
      config: null,
      errorMessage: (err as Error)?.message || 'Cloud release channel could not be reached.',
    };
  }
}

export async function checkForAppUpdates(options?: {
  respectSkipped?: boolean;
  silent?: boolean;
}): Promise<UpdateCheckResult> {
  const respectSkipped = options?.respectSkipped ?? false;
  const silent = options?.silent ?? respectSkipped;
  const checkedAt = Date.now();

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    if (!silent) {
      throw new Error('You are currently offline. Connect to Wi-Fi or mobile data and try again.');
    }
    return {
      checkedAt,
      currentVersion: CURRENT_APP_VERSION,
      currentVersionCode: CURRENT_VERSION_CODE,
      latestVersion: CURRENT_APP_VERSION,
      latestVersionCode: CURRENT_VERSION_CODE,
      hasUpdate: false,
      isSkipped: false,
      updateSource: 'up-to-date',
      releaseNotes: DEFAULT_APP_UPDATE_CONFIG.releaseNotes,
      downloadUrl: resolveApiUrl('/api/download/apk'),
      apkSizeBytes: null,
      sha256: null,
      minAndroid: '7.0 (API 24)',
      forceUpdate: false,
      swWaiting: false,
      warning: null,
    };
  }

  const [serverOutcome, cloudOutcome, swWaiting] = await Promise.all([
    fetchServerUpdateMetadata(),
    fetchCloudUpdateSafely(),
    checkWaitingServiceWorker(silent),
  ]);

  const cloudConfig = cloudOutcome.config;
  if (cloudConfig) {
    writeLocalAppUpdateConfig(normalizeAppUpdateConfig(cloudConfig));
  }

  if (!silent && !serverOutcome.ok) {
    const canFallbackToCloud =
      serverOutcome.staticHostFallback && cloudOutcome.ok;
    if (!canFallbackToCloud && !cloudConfig?.enabled) {
      throw new Error(
        serverOutcome.errorMessage ||
          cloudOutcome.errorMessage ||
          'Unable to check for updates right now. Please try again.'
      );
    }
  }

  try {
    window.localStorage.setItem(APP_UPDATE_LAST_CHECKED_KEY, String(checkedAt));
  } catch {
    // Ignore storage errors
  }

  let latestVersion = CURRENT_APP_VERSION;
  let latestVersionCode = CURRENT_VERSION_CODE;
  let releaseNotes = DEFAULT_APP_UPDATE_CONFIG.releaseNotes;
  let downloadUrl = resolveApiUrl('/api/download/apk');
  let apkSizeBytes: number | null = null;
  let sha256: string | null = null;
  let minAndroid = '7.0 (API 24)';
  let forceUpdate = false;

  const serverMeta = serverOutcome.data;
  if (serverMeta && typeof serverMeta === 'object') {
    const srvVer = String(serverMeta.latestVersion || '').trim();
    if (/^\d+\.\d+\.\d+$/.test(srvVer) && compareSemver(srvVer, latestVersion) > 0) {
      latestVersion = srvVer;
    }
    const srvCode = Number(serverMeta.versionCode);
    if (Number.isFinite(srvCode) && srvCode > latestVersionCode) {
      latestVersionCode = Math.floor(srvCode);
    }
    if (typeof serverMeta.releaseNotes === 'string' && serverMeta.releaseNotes.trim()) {
      releaseNotes = serverMeta.releaseNotes.trim();
    }
    if (typeof serverMeta.apkDownloadUrl === 'string' && serverMeta.apkDownloadUrl.trim()) {
      downloadUrl = sanitizeUpdateDownloadUrl(serverMeta.apkDownloadUrl);
    }
    if (typeof serverMeta.apkSizeBytes === 'number' && Number.isFinite(serverMeta.apkSizeBytes)) {
      apkSizeBytes = serverMeta.apkSizeBytes;
    }
    if (typeof serverMeta.sha256 === 'string' && serverMeta.sha256.trim()) {
      sha256 = serverMeta.sha256.trim();
    }
    if (typeof serverMeta.minAndroid === 'string' && serverMeta.minAndroid.trim()) {
      minAndroid = serverMeta.minAndroid.trim();
    }
    if (typeof serverMeta.forceUpdate === 'boolean') {
      forceUpdate = serverMeta.forceUpdate;
    }
  }

  if (cloudConfig && cloudConfig.enabled) {
    const verCmp = compareSemver(cloudConfig.latestVersion, latestVersion);
    if (verCmp > 0 || (verCmp === 0 && cloudConfig.versionCode > latestVersionCode)) {
      latestVersion = cloudConfig.latestVersion;
      latestVersionCode = cloudConfig.versionCode;
      if (cloudConfig.releaseNotes.trim()) {
        releaseNotes = cloudConfig.releaseNotes.trim();
      }
      if (cloudConfig.apkDownloadUrl.trim()) {
        downloadUrl = sanitizeUpdateDownloadUrl(cloudConfig.apkDownloadUrl);
      }
      forceUpdate = cloudConfig.forceUpdate;
    }
  }

  const versionAhead =
    compareSemver(latestVersion, CURRENT_APP_VERSION) > 0 ||
    latestVersionCode > CURRENT_VERSION_CODE;

  // Routine Service Worker updates apply seamlessly and should never trigger automatic launch popups
  const hasUpdate = silent ? versionAhead : versionAhead || swWaiting;
  const skippedVersion = getSkippedUpdateVersion();
  const isSkipped =
    respectSkipped &&
    hasUpdate &&
    !forceUpdate &&
    Boolean(skippedVersion) &&
    skippedVersion === (versionAhead ? latestVersion : `${CURRENT_APP_VERSION}-sw`);

  let warning: string | null = null;
  if (!silent && !serverOutcome.ok && cloudOutcome.ok) {
    warning = 'Checked cloud releases only; local update endpoint is unavailable on this host.';
  }

  return {
    checkedAt,
    currentVersion: CURRENT_APP_VERSION,
    currentVersionCode: CURRENT_VERSION_CODE,
    latestVersion,
    latestVersionCode,
    hasUpdate,
    isSkipped,
    updateSource: versionAhead ? 'release' : !silent && swWaiting ? 'service-worker' : 'up-to-date',
    releaseNotes,
    downloadUrl,
    apkSizeBytes,
    sha256,
    minAndroid,
    forceUpdate,
    swWaiting: !silent && swWaiting,
    warning,
  };
}

export interface DeviceUpdatePermissionState {
  storageGranted: boolean;
  notificationsGranted: boolean | null;
  installSourcesConfirmed: boolean;
}

export async function requestDeviceUpdatePermissions(
  userConfirmedInstallSources: boolean
): Promise<DeviceUpdatePermissionState> {
  let storageGranted = true;
  let notificationsGranted: boolean | null = null;

  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    try {
      storageGranted = await navigator.storage.persist();
    } catch {
      storageGranted = true;
    }
  }

  if (typeof window !== 'undefined' && 'Notification' in window) {
    try {
      if (Notification.permission === 'granted') {
        notificationsGranted = true;
      } else if (Notification.permission === 'default') {
        const res = await Notification.requestPermission();
        notificationsGranted = res === 'granted';
      } else {
        notificationsGranted = false;
      }
    } catch {
      notificationsGranted = null;
    }
  }

  return {
    storageGranted,
    notificationsGranted,
    installSourcesConfirmed: userConfirmedInstallSources,
  };
}

export interface DownloadedUpdatePackage {
  mode: 'apk' | 'pwa-reload';
  filename: string;
  blobUrl?: string;
  sizeBytes?: number;
}

export async function downloadAndPrepareUpdatePackage(
  update: UpdateCheckResult,
  onProgress?: (progress: UpdateDownloadProgress) => void
): Promise<DownloadedUpdatePackage> {
  if (update.updateSource === 'service-worker') {
    onProgress?.({
      percent: 100,
      loadedBytes: 1,
      totalBytes: 1,
      stage: 'installing',
    });
    const reloaded = await applyWaitingServiceWorkerUpdate();
    if (!reloaded && typeof window !== 'undefined') {
      window.setTimeout(() => {
        window.location.reload();
      }, 250);
    }
    return { mode: 'pwa-reload', filename: `BURG-v${update.latestVersion}` };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Cannot download update while offline. Reconnect to the internet and retry.');
  }

  onProgress?.({
    percent: 5,
    loadedBytes: 0,
    totalBytes: update.apkSizeBytes,
    stage: 'preparing',
  });

  const targetUrl = sanitizeUpdateDownloadUrl(update.downloadUrl);
  const w = window as unknown as {
    AndroidBridge?: { downloadAndInstallApk?: (url: string, version: string) => void };
    BurgNativeApp?: { installUpdate?: (url: string, version: string) => void };
  };

  if (w.BurgNativeApp?.installUpdate) {
    onProgress?.({
      percent: 100,
      loadedBytes: update.apkSizeBytes ?? 0,
      totalBytes: update.apkSizeBytes,
      stage: 'installing',
    });
    w.BurgNativeApp.installUpdate(targetUrl, update.latestVersion);
    return { mode: 'apk', filename: `BURG-v${update.latestVersion}.apk` };
  }
  if (w.AndroidBridge?.downloadAndInstallApk) {
    onProgress?.({
      percent: 100,
      loadedBytes: update.apkSizeBytes ?? 0,
      totalBytes: update.apkSizeBytes,
      stage: 'installing',
    });
    w.AndroidBridge.downloadAndInstallApk(targetUrl, update.latestVersion);
    return { mode: 'apk', filename: `BURG-v${update.latestVersion}.apk` };
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 45000);

  let response: Response;
  try {
    response = await fetch(targetUrl, {
      cache: 'no-store',
      signal: controller.signal,
    });
  } catch (err) {
    window.clearTimeout(timeoutId);
    const e = err as Error;
    if (e?.name === 'AbortError') {
      throw new Error('Update download timed out. Please check your connection and try again.');
    }
    throw new Error('Network error while downloading update package. Please check your connection.');
  }

  try {
    const contentType = (response.headers.get('content-type') || '').toLowerCase();

    if (!response.ok) {
      let serverMsg = '';
      if (contentType.includes('application/json')) {
        try {
          const errJson = (await response.json()) as { error?: unknown };
          if (typeof errJson?.error === 'string' && errJson.error.trim()) {
            serverMsg = errJson.error.trim();
          }
        } catch {
          // Ignore malformed JSON error response
        }
      }
      if (response.status === 429) {
        throw new Error('Too many download requests. Please wait a minute and try again.');
      }
      if (response.status === 404) {
        throw new Error('Update APK package was not found on the server (HTTP 404).');
      }
      throw new Error(serverMsg || `Update download failed (HTTP ${response.status}).`);
    }

    if (contentType.includes('text/html')) {
      throw new Error('APK download is unavailable on this host (received a web page instead of an APK file).');
    }
    if (contentType.includes('application/json')) {
      let jsonError = '';
      try {
        const body = (await response.json()) as { error?: unknown };
        if (typeof body?.error === 'string' && body.error.trim()) {
          jsonError = body.error.trim();
        }
      } catch {
        // Ignore parse failure
      }
      throw new Error(jsonError || 'Update server did not return an APK file.');
    }

    const headerLen = Number(response.headers.get('content-length') || 0);
    const expectedTotal =
      Number.isFinite(headerLen) && headerLen > 0 ? headerLen : update.apkSizeBytes;

    let blob: Blob;
    if (response.body) {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let loaded = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          loaded += value.byteLength;
          const pct = expectedTotal
            ? Math.min(96, Math.max(8, Math.round((loaded / expectedTotal) * 95)))
            : 50;
          onProgress?.({
            percent: pct,
            loadedBytes: loaded,
            totalBytes: expectedTotal,
            stage: 'downloading',
          });
        }
      }
      blob = new Blob(chunks as BlobPart[], { type: 'application/vnd.android.package-archive' });
    } else {
      blob = await response.blob();
    }

    if (blob.size < 1024) {
      throw new Error('Downloaded update package was incomplete or corrupted. Please retry.');
    }

    onProgress?.({
      percent: 98,
      loadedBytes: blob.size,
      totalBytes: blob.size,
      stage: 'verifying',
    });

    // Verify APK/ZIP header bytes ('PK')
    const headerBytes = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
    if (headerBytes[0] !== 0x50 || headerBytes[1] !== 0x4b) {
      throw new Error('Downloaded file is not a valid Android APK package. Please retry or use Direct Download.');
    }

    const safeVer = update.latestVersion.replace(/[^0-9.]/g, '') || CURRENT_APP_VERSION;
    const filename = `BURG-v${safeVer}.apk`;
    const blobUrl = URL.createObjectURL(blob);

    onProgress?.({
      percent: 100,
      loadedBytes: blob.size,
      totalBytes: blob.size,
      stage: 'installing',
    });

    triggerApkDownloadFromBlobUrl(blobUrl, filename);

    return {
      mode: 'apk',
      filename,
      blobUrl,
      sizeBytes: blob.size,
    };
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export function triggerApkDownloadFromBlobUrl(blobUrl: string, filename: string): void {
  const anchor = document.createElement('a');
  anchor.href = blobUrl;
  anchor.download = filename;
  anchor.rel = 'noopener noreferrer';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}
