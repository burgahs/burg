import {
  fetchAppUpdateConfigFromCloud,
  isCurrentUserDeveloperAdmin,
  saveAppUpdateConfigToCloud,
  type AppUpdateCloudConfig,
} from '@/src/firebase';

export const CURRENT_APP_VERSION = '2.4.0';
export const CURRENT_VERSION_CODE = 240;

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
  if (!trimmed) return '/api/download/apk';
  if (trimmed === '/api/download/apk' || trimmed.startsWith('/api/download/')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return parsed.href;
    }
    return '/api/download/apk';
  } catch {
    return '/api/download/apk';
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

async function checkWaitingServiceWorker(): Promise<boolean> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return false;
    await reg.update().catch(() => {});
    return Boolean(reg.waiting);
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

export async function checkForAppUpdates(options?: {
  respectSkipped?: boolean;
}): Promise<UpdateCheckResult> {
  const respectSkipped = options?.respectSkipped ?? false;
  const checkedAt = Date.now();

  try {
    window.localStorage.setItem(APP_UPDATE_LAST_CHECKED_KEY, String(checkedAt));
  } catch {
    // Ignore storage errors
  }

  const [serverMeta, cloudConfig, swWaiting] = await Promise.all([
    fetch('/api/app-update', { cache: 'no-store' })
      .then(async (res) => (res.ok ? ((await res.json()) as Record<string, unknown>) : null))
      .catch(() => null),
    fetchAppUpdateConfigFromCloud().catch(() => null),
    checkWaitingServiceWorker(),
  ]);

  if (cloudConfig) {
    writeLocalAppUpdateConfig(normalizeAppUpdateConfig(cloudConfig));
  }

  let latestVersion = CURRENT_APP_VERSION;
  let latestVersionCode = CURRENT_VERSION_CODE;
  let releaseNotes = DEFAULT_APP_UPDATE_CONFIG.releaseNotes;
  let downloadUrl = '/api/download/apk';
  let apkSizeBytes: number | null = null;
  let sha256: string | null = null;
  let minAndroid = '7.0 (API 24)';
  let forceUpdate = false;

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

  const hasUpdate = versionAhead || swWaiting;
  const skippedVersion = getSkippedUpdateVersion();
  const isSkipped =
    respectSkipped &&
    hasUpdate &&
    !forceUpdate &&
    Boolean(skippedVersion) &&
    skippedVersion === (versionAhead ? latestVersion : `${CURRENT_APP_VERSION}-sw`);

  return {
    checkedAt,
    currentVersion: CURRENT_APP_VERSION,
    currentVersionCode: CURRENT_VERSION_CODE,
    latestVersion,
    latestVersionCode,
    hasUpdate,
    isSkipped,
    updateSource: versionAhead ? 'release' : swWaiting ? 'service-worker' : 'up-to-date',
    releaseNotes,
    downloadUrl,
    apkSizeBytes,
    sha256,
    minAndroid,
    forceUpdate,
    swWaiting,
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
  if (update.updateSource === 'service-worker' && update.swWaiting) {
    onProgress?.({
      percent: 100,
      loadedBytes: 1,
      totalBytes: 1,
      stage: 'installing',
    });
    const reloaded = await applyWaitingServiceWorkerUpdate();
    if (reloaded) {
      return { mode: 'pwa-reload', filename: `BURG-v${update.latestVersion}` };
    }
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

  const response = await fetch(targetUrl, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`Update download failed (HTTP ${response.status}).`);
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
    throw new Error('Downloaded update package was incomplete or corrupted.');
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
    throw new Error('Update package verification failed (invalid APK archive).');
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
