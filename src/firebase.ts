import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  query,
  serverTimestamp,
  setDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import type { ContinueWatchingItem, GoogleUserAccount, MediaTitle } from '@/src/types';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

function createFirestoreClient(): Firestore {
  const databaseId = firebaseConfig.firestoreDatabaseId?.trim() || undefined;
  try {
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
        localCache: memoryLocalCache(),
      },
      databaseId
    );
  } catch {
    return databaseId ? getFirestore(app, databaseId) : getFirestore(app);
  }
}

export const db = createFirestoreClient();
export const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export class HandledFirestoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HandledFirestoreError';
  }
}

export function isOfflineFirestoreError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    const msg = String(error || '').toLowerCase();
    return msg.includes('client is offline') || msg.includes('offline');
  }
  const code = 'code' in error ? String((error as { code?: unknown }).code || '').toLowerCase() : '';
  const message =
    error instanceof Error
      ? error.message.toLowerCase()
      : String((error as { message?: unknown }).message || '').toLowerCase();
  return (
    code === 'unavailable' ||
    message.includes('client is offline') ||
    message.includes('failed to get document because the client is offline') ||
    message.includes('network error')
  );
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  if (error instanceof HandledFirestoreError) {
    throw error;
  }
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  const serialized = JSON.stringify(errInfo);
  console.error('Firestore Error: ', serialized);
  throw new HandledFirestoreError(serialized);
}

function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

let connectionProbeStarted = false;

async function testConnection() {
  if (typeof window !== 'undefined' && isBrowserOffline()) {
    if (!connectionProbeStarted) {
      connectionProbeStarted = true;
      window.addEventListener(
        'online',
        () => {
          void testConnection();
        },
        { once: true }
      );
    }
    return;
  }

  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

if (typeof window !== 'undefined') {
  void getRedirectResult(auth)
    .then((credential) => {
      if (credential?.user) {
        void ensureUserRootDocuments(credential.user).catch(() => {});
      }
    })
    .catch(() => {});
}

function sanitizeFirestoreId(raw: string): string {
  const clean = String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return clean || 'item';
}

function clampText(raw: string | null | undefined, maxLen: number): string {
  return String(raw ?? '').trim().slice(0, maxLen);
}

export const DEVELOPER_ADMIN_EMAIL = 'mshabir3738@gmail.com';

export function isDeveloperEmail(email?: string | null): boolean {
  return String(email || '').trim().toLowerCase() === DEVELOPER_ADMIN_EMAIL;
}

export function isDeveloperGoogleUser(user: GoogleUserAccount | null | undefined): boolean {
  return Boolean(user && user.emailVerified && isDeveloperEmail(user.email));
}

export function isCurrentUserDeveloperAdmin(): boolean {
  const user = auth.currentUser;
  return Boolean(user && user.emailVerified && isDeveloperEmail(user.email));
}

export function mapFirebaseUser(user: User | null): GoogleUserAccount | null {
  if (!user) return null;
  return {
    uid: user.uid,
    email: user.email || '',
    displayName: user.displayName || user.email?.split('@')[0] || 'Google User',
    photoURL: user.photoURL || null,
    emailVerified: Boolean(user.emailVerified),
  };
}

const ensuredRootUserUids = new Set<string>();
const inFlightRootUserEnsures = new Map<string, Promise<boolean>>();
const syncedProfileFingerprints = new Map<string, string>();
const inFlightProfileEnsures = new Map<string, Promise<boolean>>();

export async function ensureUserRootDocuments(user: User): Promise<boolean> {
  if (!user.emailVerified) return false;
  const uid = sanitizeFirestoreId(user.uid);
  if (ensuredRootUserUids.has(uid)) {
    return true;
  }
  if (isBrowserOffline()) {
    return false;
  }

  const existingPromise = inFlightRootUserEnsures.get(uid);
  if (existingPromise) {
    return existingPromise;
  }

  const promise = (async (): Promise<boolean> => {
    const userDocRef = doc(db, 'users', uid);
    const privateDocRef = doc(db, 'users', uid, 'private', 'info');
    const safeName =
      clampText(user.displayName || user.email?.split('@')[0] || 'Google User', 120) ||
      'Google User';
    const safePhoto = clampText(user.photoURL, 600);
    const safeEmail = clampText(user.email, 254);

    try {
      const snap = await getDoc(userDocRef);
      if (!snap.exists()) {
        const payload: Record<string, unknown> = {
          uid,
          displayName: safeName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (safePhoto) payload.photoURL = safePhoto;
        await setDoc(userDocRef, payload);
      } else {
        const patch: Record<string, unknown> = {
          displayName: safeName,
          updatedAt: serverTimestamp(),
        };
        if (safePhoto) patch.photoURL = safePhoto;
        await setDoc(userDocRef, patch, { merge: true });
      }
    } catch (error) {
      if (isOfflineFirestoreError(error)) {
        return false;
      }
      handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
    }

    if (safeEmail.length >= 3) {
      try {
        await setDoc(privateDocRef, {
          uid,
          email: safeEmail,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        if (isOfflineFirestoreError(error)) {
          return false;
        }
        handleFirestoreError(error, OperationType.WRITE, `users/${uid}/private/info`);
      }
    }

    ensuredRootUserUids.add(uid);
    return true;
  })().finally(() => {
    inFlightRootUserEnsures.delete(uid);
  });

  inFlightRootUserEnsures.set(uid, promise);
  return promise;
}

export async function signInWithGoogle(): Promise<GoogleUserAccount> {
  try {
    const credential = await signInWithPopup(auth, googleProvider);
    const mapped = mapFirebaseUser(credential.user);
    if (!mapped) {
      throw new Error('Google sign-in returned no user.');
    }
    await ensureUserRootDocuments(credential.user).catch(() => {});
    return mapped;
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    const isStandaloneOrTop =
      typeof window !== 'undefined' && window.self === window.top;
    if (
      isStandaloneOrTop &&
      (code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment')
    ) {
      await signInWithRedirect(auth, googleProvider);
    }
    throw err;
  }
}

export async function signOutGoogle(): Promise<void> {
  ensuredRootUserUids.clear();
  syncedProfileFingerprints.clear();
  await signOut(auth);
}

export function subscribeGoogleAuth(
  callback: (user: GoogleUserAccount | null, rawUser: User | null) => void
): () => void {
  return onAuthStateChanged(auth, (raw) => {
    if (!raw) {
      ensuredRootUserUids.clear();
      syncedProfileFingerprints.clear();
    }
    callback(mapFirebaseUser(raw), raw);
  });
}

export async function fetchGoogleWatchlistIds(uid: string): Promise<string[]> {
  if (isBrowserOffline()) return [];
  const safeUid = sanitizeFirestoreId(uid);
  const colPath = `users/${safeUid}/watchlist`;
  try {
    const q = query(collection(db, colPath), where('uid', '==', safeUid));
    const snap = await getDocs(q);
    return snap.docs.map((d) => String(d.data().titleId || d.id));
  } catch (error) {
    if (isOfflineFirestoreError(error)) return [];
    handleFirestoreError(error, OperationType.LIST, colPath);
  }
}

export async function syncGoogleWatchlistToggle(
  uid: string,
  title: MediaTitle,
  shouldSave: boolean
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || user.uid !== uid || isBrowserOffline()) return;
  const safeUid = sanitizeFirestoreId(uid);
  const safeTitleId = sanitizeFirestoreId(title.id);
  const docPath = `users/${safeUid}/watchlist/${safeTitleId}`;
  try {
    const rootReady = await ensureUserRootDocuments(user);
    if (!rootReady) return;
    if (shouldSave) {
      const payload: Record<string, unknown> = {
        uid: safeUid,
        titleId: safeTitleId,
        title: clampText(title.title || 'Untitled Anime', 200) || 'Untitled Anime',
        category:
          title.category === 'Movie' || title.category === 'Tv Show' ? title.category : 'Series',
        addedAt: serverTimestamp(),
      };
      const safePoster = clampText(title.poster, 600);
      if (safePoster) payload.poster = safePoster;
      await setDoc(doc(db, 'users', safeUid, 'watchlist', safeTitleId), payload);
    } else {
      await deleteDoc(doc(db, 'users', safeUid, 'watchlist', safeTitleId));
    }
  } catch (error) {
    if (isOfflineFirestoreError(error)) return;
    handleFirestoreError(error, shouldSave ? OperationType.WRITE : OperationType.DELETE, docPath);
  }
}

export async function fetchGoogleContinueWatching(uid: string): Promise<ContinueWatchingItem[]> {
  if (isBrowserOffline()) return [];
  const safeUid = sanitizeFirestoreId(uid);
  const colPath = `users/${safeUid}/progress`;
  try {
    const q = query(collection(db, colPath), where('uid', '==', safeUid));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        titleId: String(data.titleId || d.id),
        episodeId: String(data.episodeId || `${d.id}-s1-e1`),
        season: Number(data.season) || 1,
        episodeNumber: Number(data.episodeNumber) || 1,
        totalEpisodes: typeof data.totalEpisodes === 'number' ? data.totalEpisodes : undefined,
        episodeTitle: String(data.episodeTitle || 'Episode'),
        seriesTitle: String(data.seriesTitle || 'Anime'),
        poster: String(data.poster || ''),
        watchedSeconds: Number(data.watchedSeconds) || 0,
        totalSeconds: Number(data.totalSeconds) || 1440,
      };
    });
  } catch (error) {
    if (isOfflineFirestoreError(error)) return [];
    handleFirestoreError(error, OperationType.LIST, colPath);
  }
}

export async function syncGoogleContinueItem(
  uid: string,
  item: ContinueWatchingItem
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || user.uid !== uid || isBrowserOffline()) return;
  const safeUid = sanitizeFirestoreId(uid);
  const safeTitleId = sanitizeFirestoreId(item.titleId);
  const docPath = `users/${safeUid}/progress/${safeTitleId}`;
  try {
    const rootReady = await ensureUserRootDocuments(user);
    if (!rootReady) return;
    const payload: Record<string, unknown> = {
      uid: safeUid,
      titleId: safeTitleId,
      episodeId: clampText(item.episodeId || `${safeTitleId}-s1-e1`, 128) || `${safeTitleId}-s1-e1`,
      season: Math.max(1, Math.min(200, Math.floor(item.season || 1))),
      episodeNumber: Math.max(1, Math.min(5000, Math.floor(item.episodeNumber || 1))),
      watchedSeconds: Math.max(0, Math.min(86400, Math.floor(item.watchedSeconds || 0))),
      totalSeconds: Math.max(1, Math.min(86400, Math.floor(item.totalSeconds || 1440))),
      updatedAt: serverTimestamp(),
    };
    if (typeof item.totalEpisodes === 'number') {
      payload.totalEpisodes = Math.max(0, Math.min(5000, Math.floor(item.totalEpisodes)));
    }
    const epTitle = clampText(item.episodeTitle, 200);
    if (epTitle) payload.episodeTitle = epTitle;
    const sTitle = clampText(item.seriesTitle, 200);
    if (sTitle) payload.seriesTitle = sTitle;
    const poster = clampText(item.poster, 600);
    if (poster) payload.poster = poster;

    await setDoc(doc(db, 'users', safeUid, 'progress', safeTitleId), payload);
  } catch (error) {
    if (isOfflineFirestoreError(error)) return;
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

async function ensureDeveloperConfigRoot(user: User): Promise<void> {
  if (!user.emailVerified || !isDeveloperEmail(user.email)) return;
  const safeUid = sanitizeFirestoreId(user.uid);
  const rootPath = 'developerConfig/admin';
  try {
    await setDoc(doc(db, 'developerConfig', 'admin'), {
      uid: safeUid,
      adminEmail: DEVELOPER_ADMIN_EMAIL,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, rootPath);
  }
}

export async function fetchDeveloperServersFromCloud(): Promise<
  Array<{ id: string; name: string; link: string }>
> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !isDeveloperEmail(user.email) || isBrowserOffline()) {
    return [];
  }
  const safeUid = sanitizeFirestoreId(user.uid);
  const colPath = 'developerConfig/admin/servers';
  try {
    const q = query(collection(db, colPath), where('uid', '==', safeUid));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        name: String(data.name || 'Custom Server'),
        link: String(data.link || ''),
      };
    });
  } catch (error) {
    if (isOfflineFirestoreError(error)) return [];
    handleFirestoreError(error, OperationType.LIST, colPath);
  }
}

export async function saveDeveloperServerToCloud(entry: {
  id: string;
  name: string;
  link: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !isDeveloperEmail(user.email)) {
    throw new Error('Only verified developer mshabir3738@gmail.com can save Admin servers.');
  }
  const safeUid = sanitizeFirestoreId(user.uid);
  const safeServerId = sanitizeFirestoreId(entry.id);
  const safeName = clampText(entry.name, 120);
  const safeLink = clampText(entry.link, 600);
  if (!safeName || !safeLink) return;

  const docPath = `developerConfig/admin/servers/${safeServerId}`;
  try {
    await ensureDeveloperConfigRoot(user);
    await setDoc(doc(db, 'developerConfig', 'admin', 'servers', safeServerId), {
      uid: safeUid,
      id: safeServerId,
      name: safeName,
      link: safeLink,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function deleteDeveloperServerFromCloud(serverId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !isDeveloperEmail(user.email)) {
    throw new Error('Only verified developer mshabir3738@gmail.com can delete Admin servers.');
  }
  const safeServerId = sanitizeFirestoreId(serverId);
  const docPath = `developerConfig/admin/servers/${safeServerId}`;
  try {
    await ensureDeveloperConfigRoot(user);
    await deleteDoc(doc(db, 'developerConfig', 'admin', 'servers', safeServerId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export interface AdsControlCloudConfig {
  adsEnabled: boolean;
  adMobAppId: string;
  bannerAdUnitId: string;
  interstitialAdUnitId: string;
  showOnHome: boolean;
  showOnPlayer: boolean;
  showOnSearch: boolean;
  customBannerImageUrl: string;
  customBannerClickUrl: string;
  customBannerTitle: string;
  customInterstitialMediaUrl: string;
  customInterstitialClickUrl: string;
  adTagUrl: string;
  adsterraEnabled?: boolean;
  adsterraBannerKey?: string;
  adsterraBannerHost?: string;
  adsterraBannerWidth?: number;
  adsterraBannerHeight?: number;
  adsterraNativeScriptUrl?: string;
  adsterraNativeContainerId?: string;
  adsterraDirectLinkUrl?: string;
  adsterraSocialBarUrl?: string;
}

function clampAdDimension(val: unknown, fallback: number, min: number, max: number): number {
  const n = Math.floor(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export async function fetchAdsControlConfigFromCloud(): Promise<AdsControlCloudConfig | null> {
  if (isBrowserOffline()) return null;
  try {
    const snap = await getDoc(doc(db, 'publicConfig', 'ads'));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      adsEnabled: Boolean(data.adsEnabled),
      adMobAppId: clampText(data.adMobAppId, 128),
      bannerAdUnitId: clampText(data.bannerAdUnitId, 128),
      interstitialAdUnitId: clampText(data.interstitialAdUnitId, 128),
      showOnHome: Boolean(data.showOnHome),
      showOnPlayer: Boolean(data.showOnPlayer),
      showOnSearch: Boolean(data.showOnSearch),
      customBannerImageUrl: clampText(data.customBannerImageUrl, 500),
      customBannerClickUrl: clampText(data.customBannerClickUrl, 500),
      customBannerTitle: clampText(data.customBannerTitle, 80),
      customInterstitialMediaUrl: clampText(data.customInterstitialMediaUrl, 500),
      customInterstitialClickUrl: clampText(data.customInterstitialClickUrl, 500),
      adTagUrl: clampText(data.adTagUrl, 500),
      adsterraEnabled: Boolean(data.adsterraEnabled),
      adsterraBannerKey: clampText(data.adsterraBannerKey, 64),
      adsterraBannerHost: clampText(data.adsterraBannerHost, 160),
      adsterraBannerWidth: clampAdDimension(data.adsterraBannerWidth, 728, 160, 1200),
      adsterraBannerHeight: clampAdDimension(data.adsterraBannerHeight, 90, 50, 600),
      adsterraNativeScriptUrl: clampText(data.adsterraNativeScriptUrl, 500),
      adsterraNativeContainerId: clampText(data.adsterraNativeContainerId, 128),
      adsterraDirectLinkUrl: clampText(data.adsterraDirectLinkUrl, 500),
      adsterraSocialBarUrl: clampText(data.adsterraSocialBarUrl, 500),
    };
  } catch {
    return null;
  }
}

export async function saveAdsControlConfigToCloud(
  config: AdsControlCloudConfig
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !isDeveloperEmail(user.email)) {
    throw new Error('Only verified developer mshabir3738@gmail.com can save Ads Control settings.');
  }
  const docPath = 'publicConfig/ads';
  try {
    await setDoc(doc(db, 'publicConfig', 'ads'), {
      configId: 'ads',
      adsEnabled: Boolean(config.adsEnabled),
      adMobAppId: clampText(config.adMobAppId, 128),
      bannerAdUnitId: clampText(config.bannerAdUnitId, 128),
      interstitialAdUnitId: clampText(config.interstitialAdUnitId, 128),
      showOnHome: Boolean(config.showOnHome),
      showOnPlayer: Boolean(config.showOnPlayer),
      showOnSearch: Boolean(config.showOnSearch),
      customBannerImageUrl: clampText(config.customBannerImageUrl, 500),
      customBannerClickUrl: clampText(config.customBannerClickUrl, 500),
      customBannerTitle: clampText(config.customBannerTitle, 80),
      customInterstitialMediaUrl: clampText(config.customInterstitialMediaUrl, 500),
      customInterstitialClickUrl: clampText(config.customInterstitialClickUrl, 500),
      adTagUrl: clampText(config.adTagUrl, 500),
      adsterraEnabled: Boolean(config.adsterraEnabled),
      adsterraBannerKey: clampText(config.adsterraBannerKey, 64),
      adsterraBannerHost: clampText(config.adsterraBannerHost, 160),
      adsterraBannerWidth: clampAdDimension(config.adsterraBannerWidth, 728, 160, 1200),
      adsterraBannerHeight: clampAdDimension(config.adsterraBannerHeight, 90, 50, 600),
      adsterraNativeScriptUrl: clampText(config.adsterraNativeScriptUrl, 500),
      adsterraNativeContainerId: clampText(config.adsterraNativeContainerId, 128),
      adsterraDirectLinkUrl: clampText(config.adsterraDirectLinkUrl, 500),
      adsterraSocialBarUrl: clampText(config.adsterraSocialBarUrl, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export interface DonationCloudConfig {
  enabled: boolean;
  title: string;
  message: string;
  upiId: string;
  paypalUsername: string;
  kofiUsername: string;
  paymentLinkUrl: string;
  currency: 'INR' | 'USD';
}

export async function fetchDonationConfigFromCloud(): Promise<DonationCloudConfig | null> {
  if (isBrowserOffline()) return null;
  try {
    const snap = await getDoc(doc(db, 'publicConfig', 'donation'));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      enabled: Boolean(data.enabled),
      title: clampText(data.title, 80),
      message: clampText(data.message, 300),
      upiId: clampText(data.upiId, 120),
      paypalUsername: clampText(data.paypalUsername, 80),
      kofiUsername: clampText(data.kofiUsername, 80),
      paymentLinkUrl: clampText(data.paymentLinkUrl, 500),
      currency: data.currency === 'USD' ? 'USD' : 'INR',
    };
  } catch {
    return null;
  }
}

export async function saveDonationConfigToCloud(
  config: DonationCloudConfig
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !isDeveloperEmail(user.email)) {
    throw new Error('Only verified developer mshabir3738@gmail.com can save Donation settings.');
  }
  const docPath = 'publicConfig/donation';
  try {
    await setDoc(doc(db, 'publicConfig', 'donation'), {
      configId: 'donation',
      enabled: Boolean(config.enabled),
      title: clampText(config.title, 80),
      message: clampText(config.message, 300),
      upiId: clampText(config.upiId, 120),
      paypalUsername: clampText(config.paypalUsername, 80),
      kofiUsername: clampText(config.kofiUsername, 80),
      paymentLinkUrl: clampText(config.paymentLinkUrl, 500),
      currency: config.currency === 'USD' ? 'USD' : 'INR',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export interface AppUpdateCloudConfig {
  enabled: boolean;
  latestVersion: string;
  versionCode: number;
  releaseNotes: string;
  apkDownloadUrl: string;
  forceUpdate: boolean;
}

export async function fetchAppUpdateConfigFromCloud(): Promise<AppUpdateCloudConfig | null> {
  if (isBrowserOffline()) return null;
  try {
    const snap = await getDoc(doc(db, 'publicConfig', 'appUpdate'));
    if (!snap.exists()) return null;
    const data = snap.data();
    const rawVer = clampText(data.latestVersion, 32);
    const validVer = /^\d+\.\d+\.\d+$/.test(rawVer) ? rawVer : '2.4.0';
    const rawCode = Number(data.versionCode);
    const validCode = Number.isFinite(rawCode) ? Math.max(1, Math.min(999999, Math.floor(rawCode))) : 240;
    return {
      enabled: Boolean(data.enabled),
      latestVersion: validVer,
      versionCode: validCode,
      releaseNotes: clampText(data.releaseNotes, 1000),
      apkDownloadUrl: clampText(data.apkDownloadUrl, 500),
      forceUpdate: Boolean(data.forceUpdate),
    };
  } catch {
    return null;
  }
}

export async function saveAppUpdateConfigToCloud(
  config: AppUpdateCloudConfig
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !isDeveloperEmail(user.email)) {
    throw new Error('Only verified developer mshabir3738@gmail.com can publish App Updates.');
  }
  const cleanVer = clampText(config.latestVersion, 32);
  if (!/^\d+\.\d+\.\d+$/.test(cleanVer)) {
    throw new Error('Version must use semantic format like 2.5.0');
  }
  const cleanCode = Math.max(1, Math.min(999999, Math.floor(Number(config.versionCode) || 240)));
  const docPath = 'publicConfig/appUpdate';
  try {
    await setDoc(doc(db, 'publicConfig', 'appUpdate'), {
      configId: 'appUpdate',
      enabled: Boolean(config.enabled),
      latestVersion: cleanVer,
      versionCode: cleanCode,
      releaseNotes: clampText(config.releaseNotes, 1000),
      apkDownloadUrl: clampText(config.apkDownloadUrl, 500),
      forceUpdate: Boolean(config.forceUpdate),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export interface CloudViewerProfile {
  id: string;
  name: string;
  handle: string;
  accent: string;
  avatar?: string | null;
  preferredQuality: '1080p' | '720p' | 'Auto';
  autoplayNext: boolean;
}

export async function ensureGoogleViewerProfile(
  user: User,
  profile: CloudViewerProfile
): Promise<boolean> {
  if (!user.emailVerified || isBrowserOffline()) return false;
  const safeUid = sanitizeFirestoreId(user.uid);
  const safeProfileId = sanitizeFirestoreId(profile.id).slice(0, 64);
  const safeName = clampText(profile.name || 'Profile', 60) || 'Profile';
  const safeHandle = clampText(profile.handle || '@viewer', 60) || '@viewer';
  const safeAccent = clampText(profile.accent || '#f47521', 32) || '#f47521';
  const safeAvatar = clampText(profile.avatar, 45000);
  const safeQuality =
    profile.preferredQuality === '720p' || profile.preferredQuality === 'Auto'
      ? profile.preferredQuality
      : '1080p';
  const safeAutoplay = Boolean(profile.autoplayNext);

  const cacheKey = `${safeUid}::${safeProfileId}`;
  const fingerprint = JSON.stringify([
    safeName,
    safeHandle,
    safeAccent,
    safeAvatar,
    safeQuality,
    safeAutoplay,
  ]);
  if (syncedProfileFingerprints.get(cacheKey) === fingerprint) {
    return true;
  }

  const inFlight = inFlightProfileEnsures.get(cacheKey);
  if (inFlight) {
    return inFlight;
  }

  const docPath = `users/${safeUid}/viewerProfiles/${safeProfileId}`;
  const promise = (async (): Promise<boolean> => {
    try {
      const rootReady = await ensureUserRootDocuments(user);
      if (!rootReady) return false;
      const payload: Record<string, unknown> = {
        uid: safeUid,
        profileId: safeProfileId,
        name: safeName,
        handle: safeHandle,
        accent: safeAccent,
        preferredQuality: safeQuality,
        autoplayNext: safeAutoplay,
        updatedAt: serverTimestamp(),
      };
      if (safeAvatar) {
        payload.avatar = safeAvatar;
      }
      await setDoc(doc(db, 'users', safeUid, 'viewerProfiles', safeProfileId), payload);
      syncedProfileFingerprints.set(cacheKey, fingerprint);
      return true;
    } catch (error) {
      if (isOfflineFirestoreError(error)) {
        return false;
      }
      handleFirestoreError(error, OperationType.WRITE, docPath);
    }
  })().finally(() => {
    inFlightProfileEnsures.delete(cacheKey);
  });

  inFlightProfileEnsures.set(cacheKey, promise);
  return promise;
}

export async function syncGoogleViewerProfile(profile: CloudViewerProfile): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || isBrowserOffline()) return;
  await ensureGoogleViewerProfile(user, profile);
}

export async function fetchGoogleProfilesAndData(uid: string): Promise<{
  profiles: CloudViewerProfile[];
  dataByProfileId: Record<
    string,
    {
      continueWatching: ContinueWatchingItem[];
      watchedEpisodeIds: string[];
      myListIds: string[];
    }
  >;
}> {
  if (isBrowserOffline()) {
    return { profiles: [], dataByProfileId: {} };
  }
  const safeUid = sanitizeFirestoreId(uid);
  const colPath = `users/${safeUid}/viewerProfiles`;
  try {
    const profilesQ = query(collection(db, colPath), where('uid', '==', safeUid));
    const profilesSnap = await getDocs(profilesQ);
    const profiles: CloudViewerProfile[] = [];
    const dataByProfileId: Record<
      string,
      {
        continueWatching: ContinueWatchingItem[];
        watchedEpisodeIds: string[];
        myListIds: string[];
      }
    > = {};

    for (const d of profilesSnap.docs) {
      const p = d.data();
      const pid = sanitizeFirestoreId(String(p.profileId || d.id)).slice(0, 64);
      const rawAvatar =
        typeof p.avatar === 'string' && p.avatar.trim() ? p.avatar.trim().slice(0, 45000) : null;
      const resolvedProfile: CloudViewerProfile = {
        id: pid,
        name: clampText(p.name, 60) || 'Profile',
        handle: clampText(p.handle, 60) || `@${pid}`,
        accent: clampText(p.accent, 32) || '#f47521',
        avatar: rawAvatar,
        preferredQuality:
          p.preferredQuality === '720p' || p.preferredQuality === 'Auto'
            ? p.preferredQuality
            : '1080p',
        autoplayNext: typeof p.autoplayNext === 'boolean' ? p.autoplayNext : true,
      };
      profiles.push(resolvedProfile);

      ensuredRootUserUids.add(safeUid);
      syncedProfileFingerprints.set(
        `${safeUid}::${pid}`,
        JSON.stringify([
          resolvedProfile.name,
          resolvedProfile.handle,
          resolvedProfile.accent,
          resolvedProfile.avatar ?? '',
          resolvedProfile.preferredQuality,
          resolvedProfile.autoplayNext,
        ])
      );

      const [progressSnap, watchlistSnap, historySnap] = await Promise.all([
        getDocs(
          query(
            collection(db, `users/${safeUid}/viewerProfiles/${pid}/progress`),
            where('uid', '==', safeUid)
          )
        ),
        getDocs(
          query(
            collection(db, `users/${safeUid}/viewerProfiles/${pid}/watchlist`),
            where('uid', '==', safeUid)
          )
        ),
        getDocs(
          query(
            collection(db, `users/${safeUid}/viewerProfiles/${pid}/history`),
            where('uid', '==', safeUid)
          )
        ),
      ]);

      dataByProfileId[pid] = {
        continueWatching: progressSnap.docs.map((itemDoc) => {
          const item = itemDoc.data();
          return {
            titleId: String(item.titleId || itemDoc.id),
            episodeId: String(item.episodeId || `${itemDoc.id}-s1-e1`),
            season: Number(item.season) || 1,
            episodeNumber: Number(item.episodeNumber) || 1,
            totalEpisodes: typeof item.totalEpisodes === 'number' ? item.totalEpisodes : undefined,
            episodeTitle: String(item.episodeTitle || 'Episode'),
            seriesTitle: String(item.seriesTitle || 'Anime'),
            poster: String(item.poster || ''),
            watchedSeconds: Number(item.watchedSeconds) || 0,
            totalSeconds: Number(item.totalSeconds) || 1440,
          };
        }),
        myListIds: watchlistSnap.docs.map((wDoc) => String(wDoc.data().titleId || wDoc.id)),
        watchedEpisodeIds: historySnap.docs.map((hDoc) => String(hDoc.data().episodeId || hDoc.id)),
      };
    }

    return { profiles, dataByProfileId };
  } catch (error) {
    if (isOfflineFirestoreError(error)) {
      return { profiles: [], dataByProfileId: {} };
    }
    handleFirestoreError(error, OperationType.LIST, colPath);
  }
}

export async function syncGoogleProfileContinueItem(
  uid: string,
  profile: CloudViewerProfile,
  item: ContinueWatchingItem
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || user.uid !== uid || isBrowserOffline()) return;
  const safeUid = sanitizeFirestoreId(uid);
  const safePid = sanitizeFirestoreId(profile.id).slice(0, 64);
  const safeTitleId = sanitizeFirestoreId(item.titleId);
  const docPath = `users/${safeUid}/viewerProfiles/${safePid}/progress/${safeTitleId}`;
  try {
    const profileReady = await ensureGoogleViewerProfile(user, profile);
    if (!profileReady) return;
    const payload: Record<string, unknown> = {
      uid: safeUid,
      titleId: safeTitleId,
      episodeId: clampText(item.episodeId || `${safeTitleId}-s1-e1`, 128) || `${safeTitleId}-s1-e1`,
      season: Math.max(1, Math.min(200, Math.floor(item.season || 1))),
      episodeNumber: Math.max(1, Math.min(5000, Math.floor(item.episodeNumber || 1))),
      watchedSeconds: Math.max(0, Math.min(86400, Math.floor(item.watchedSeconds || 0))),
      totalSeconds: Math.max(1, Math.min(86400, Math.floor(item.totalSeconds || 1440))),
      updatedAt: serverTimestamp(),
    };
    if (typeof item.totalEpisodes === 'number') {
      payload.totalEpisodes = Math.max(0, Math.min(5000, Math.floor(item.totalEpisodes)));
    }
    const epTitle = clampText(item.episodeTitle, 200);
    if (epTitle) payload.episodeTitle = epTitle;
    const sTitle = clampText(item.seriesTitle, 200);
    if (sTitle) payload.seriesTitle = sTitle;
    const poster = clampText(item.poster, 600);
    if (poster) payload.poster = poster;

    await setDoc(doc(db, 'users', safeUid, 'viewerProfiles', safePid, 'progress', safeTitleId), payload);
  } catch (error) {
    if (isOfflineFirestoreError(error)) return;
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function syncGoogleProfileWatchlistToggle(
  uid: string,
  profile: CloudViewerProfile,
  title: MediaTitle,
  shouldSave: boolean
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || user.uid !== uid || isBrowserOffline()) return;
  const safeUid = sanitizeFirestoreId(uid);
  const safePid = sanitizeFirestoreId(profile.id).slice(0, 64);
  const safeTitleId = sanitizeFirestoreId(title.id);
  const docPath = `users/${safeUid}/viewerProfiles/${safePid}/watchlist/${safeTitleId}`;
  try {
    const profileReady = await ensureGoogleViewerProfile(user, profile);
    if (!profileReady) return;
    if (shouldSave) {
      const payload: Record<string, unknown> = {
        uid: safeUid,
        titleId: safeTitleId,
        title: clampText(title.title || 'Untitled Anime', 200) || 'Untitled Anime',
        category:
          title.category === 'Movie' || title.category === 'Tv Show' ? title.category : 'Series',
        addedAt: serverTimestamp(),
      };
      const safePoster = clampText(title.poster, 600);
      if (safePoster) payload.poster = safePoster;
      await setDoc(doc(db, 'users', safeUid, 'viewerProfiles', safePid, 'watchlist', safeTitleId), payload);
    } else {
      await deleteDoc(doc(db, 'users', safeUid, 'viewerProfiles', safePid, 'watchlist', safeTitleId));
    }
  } catch (error) {
    if (isOfflineFirestoreError(error)) return;
    handleFirestoreError(error, shouldSave ? OperationType.WRITE : OperationType.DELETE, docPath);
  }
}

export async function syncGoogleProfileWatchedEpisode(
  uid: string,
  profile: CloudViewerProfile,
  episodeId: string
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || user.uid !== uid || isBrowserOffline()) return;
  const safeUid = sanitizeFirestoreId(uid);
  const safePid = sanitizeFirestoreId(profile.id).slice(0, 64);
  const safeEpId = sanitizeFirestoreId(episodeId);
  const docPath = `users/${safeUid}/viewerProfiles/${safePid}/history/${safeEpId}`;
  try {
    const profileReady = await ensureGoogleViewerProfile(user, profile);
    if (!profileReady) return;
    await setDoc(doc(db, 'users', safeUid, 'viewerProfiles', safePid, 'history', safeEpId), {
      uid: safeUid,
      profileId: safePid,
      episodeId: safeEpId,
      watchedAt: serverTimestamp(),
    });
  } catch (error) {
    if (isOfflineFirestoreError(error)) return;
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function unmarkGoogleProfileWatchedEpisode(
  uid: string,
  profile: CloudViewerProfile,
  episodeId: string
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || user.uid !== uid || isBrowserOffline()) return;
  const safeUid = sanitizeFirestoreId(uid);
  const safePid = sanitizeFirestoreId(profile.id).slice(0, 64);
  const safeEpId = sanitizeFirestoreId(episodeId);
  const docPath = `users/${safeUid}/viewerProfiles/${safePid}/history/${safeEpId}`;
  try {
    const profileReady = await ensureGoogleViewerProfile(user, profile);
    if (!profileReady) return;
    await deleteDoc(doc(db, 'users', safeUid, 'viewerProfiles', safePid, 'history', safeEpId));
  } catch (error) {
    if (isOfflineFirestoreError(error)) return;
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function clearGoogleProfileHistory(
  uid: string,
  profileId: string
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || user.uid !== uid || isBrowserOffline()) return;
  const safeUid = sanitizeFirestoreId(uid);
  const safePid = sanitizeFirestoreId(profileId).slice(0, 64);
  try {
    const [progressSnap, historySnap] = await Promise.all([
      getDocs(
        query(
          collection(db, `users/${safeUid}/viewerProfiles/${safePid}/progress`),
          where('uid', '==', safeUid)
        )
      ),
      getDocs(
        query(
          collection(db, `users/${safeUid}/viewerProfiles/${safePid}/history`),
          where('uid', '==', safeUid)
        )
      ),
    ]);
    await Promise.all([
      ...progressSnap.docs.map((d) => deleteDoc(d.ref)),
      ...historySnap.docs.map((d) => deleteDoc(d.ref)),
    ]);
  } catch (error) {
    if (isOfflineFirestoreError(error)) return;
    handleFirestoreError(error, OperationType.DELETE, `users/${safeUid}/viewerProfiles/${safePid}`);
  }
}
