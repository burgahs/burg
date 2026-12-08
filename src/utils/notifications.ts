import type { LiveAiringEpisode, WeeklyScheduleItem } from '@/src/types';
import { resolveApiUrl } from '@/src/utils/apiUrl';

export type BrowserNotificationPermission = NotificationPermission | 'unsupported';

export type AppNotificationKind = 'new_episode' | 'airing_soon' | 'airing_now' | 'test';

export interface AppNotificationItem {
  id: string;
  kind: AppNotificationKind;
  title: string;
  body: string;
  mediaId?: string;
  episodeNumber?: number;
  poster?: string;
  createdAt: number;
  read: boolean;
}

const NOTIF_INBOX_STORAGE_KEY = 'burg_notif_inbox_v1';
const FIRED_NOTIF_KEYS_STORAGE_KEY = 'burg_fired_notif_keys_v1';
const MAX_INBOX_ITEMS = 30;
const MAX_FIRED_KEYS = 240;

export function getNotificationPermissionState(): BrowserNotificationPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export function isIosNeedingHomeScreenForNotifications(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!isIos) return false;
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return !isStandalone && !('Notification' in window);
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Notification.permission;
  }
  try {
    const result = await Notification.requestPermission();
    return result;
  } catch {
    return Notification.permission;
  }
}

export interface PushSyncPreferencesPayload {
  newEpisodeAlerts: boolean;
  liveAiringReminders: boolean;
  trackedMediaIds: string[];
  scheduleReminders: Array<{
    key: string;
    mediaId: string;
    title: string;
    episodeNumber: number;
    airingAt: number;
    poster?: string;
  }>;
}

export interface WebPushCapabilityState {
  supported: boolean;
  subscribed: boolean;
  inIframe: boolean;
  iosNeedsHomeScreen: boolean;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function uint8ArrayToBase64Url(bytes: ArrayBuffer): string {
  const arr = new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < arr.length; i += 1) {
    binary += String.fromCharCode(arr[i]);
  }
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function ensurePushServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing) {
      if (existing.active) return existing;
      const readyReg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<ServiceWorkerRegistration | null>((resolve) =>
          window.setTimeout(() => resolve(existing), 900)
        ),
      ]);
      return readyReg || existing;
    }

    const reg = await navigator.serviceWorker.register('/push-sw.js', { scope: '/' });
    const readyReg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<ServiceWorkerRegistration | null>((resolve) =>
        window.setTimeout(() => resolve(reg), 1200)
      ),
    ]);
    return readyReg || reg;
  } catch {
    return null;
  }
}

export async function getWebPushCapabilityState(): Promise<WebPushCapabilityState> {
  const inIframe =
    typeof window !== 'undefined' &&
    (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();
  const iosNeedsHomeScreen = isIosNeedingHomeScreenForNotifications();
  const supported =
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window;

  if (!supported) {
    return { supported: false, subscribed: false, inIframe, iosNeedsHomeScreen };
  }

  try {
    const reg = await ensurePushServiceWorkerRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    return {
      supported: true,
      subscribed: Boolean(sub),
      inIframe,
      iosNeedsHomeScreen,
    };
  } catch {
    return { supported, subscribed: false, inIframe, iosNeedsHomeScreen };
  }
}

async function fetchServerVapidPublicKey(): Promise<string | null> {
  try {
    const res = await fetch(resolveApiUrl('/api/push/vapid-public-key'), { cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as { publicKey?: unknown };
    return typeof data.publicKey === 'string' && data.publicKey.trim()
      ? data.publicKey.trim()
      : null;
  } catch {
    return null;
  }
}

async function getOrCreateValidPushSubscription(
  reg: ServiceWorkerRegistration,
  serverVapidKey: string
): Promise<PushSubscription | null> {
  try {
    const existing = await reg.pushManager.getSubscription();
    if (existing) {
      const existingAppKey = existing.options?.applicationServerKey;
      const existingB64 = existingAppKey ? uint8ArrayToBase64Url(existingAppKey) : '';
      if (existingB64 === serverVapidKey) {
        return existing;
      }
      await existing.unsubscribe().catch(() => false);
    }

    return await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(serverVapidKey),
    });
  } catch {
    return null;
  }
}

export async function enableAndSyncWebPush(
  prefs: PushSyncPreferencesPayload
): Promise<{ ok: boolean; subscribed: boolean; error?: string }> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return { ok: false, subscribed: false, error: 'Notifications unsupported in this browser' };
  }
  if (Notification.permission === 'default') {
    const perm = await requestBrowserNotificationPermission();
    if (perm !== 'granted') {
      return { ok: false, subscribed: false, error: 'Notification permission not granted' };
    }
  } else if (Notification.permission === 'denied') {
    return { ok: false, subscribed: false, error: 'Notifications blocked in browser settings' };
  }

  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return { ok: false, subscribed: false, error: 'Background push requires PWA / Chrome / Safari' };
  }

  const reg = await ensurePushServiceWorkerRegistration();
  if (!reg) {
    return { ok: false, subscribed: false, error: 'Service Worker unavailable here' };
  }

  const vapidKey = await fetchServerVapidPublicKey();
  if (!vapidKey) {
    return { ok: false, subscribed: false, error: 'Push server key unavailable' };
  }

  const subscription = await getOrCreateValidPushSubscription(reg, vapidKey);
  if (!subscription) {
    return {
      ok: false,
      subscribed: false,
      error: 'Push blocked inside embedded frame — install app or open direct link',
    };
  }

  try {
    const res = await fetch(resolveApiUrl('/api/push/subscribe'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscription: subscription.toJSON(),
        prefs,
      }),
    });
    if (!res.ok) {
      return { ok: false, subscribed: false, error: 'Failed to register device with push server' };
    }
    return { ok: true, subscribed: true };
  } catch {
    return { ok: false, subscribed: false, error: 'Network error registering push' };
  }
}

export async function syncExistingWebPushPrefs(
  prefs: PushSyncPreferencesPayload
): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    Notification.permission !== 'granted' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    return false;
  }

  if (!prefs.newEpisodeAlerts && !prefs.liveAiringReminders) {
    return await disableWebPush();
  }

  const result = await enableAndSyncWebPush(prefs);
  return result.subscribed;
}

export async function disableWebPush(): Promise<boolean> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (!sub) return true;
    await fetch(resolveApiUrl('/api/push/unsubscribe'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
    return true;
  } catch {
    return false;
  }
}

export async function sendTestBackgroundPush(
  prefs: PushSyncPreferencesPayload,
  delayMs = 5000
): Promise<{ ok: boolean; error?: string }> {
  const synced = await enableAndSyncWebPush(prefs);
  if (!synced.ok || !synced.subscribed) {
    return { ok: false, error: synced.error };
  }
  const reg = await ensurePushServiceWorkerRegistration();
  const sub = reg ? await reg.pushManager.getSubscription() : null;
  if (!sub) {
    return { ok: false, error: 'Push subscription unavailable' };
  }
  try {
    const res = await fetch(resolveApiUrl('/api/push/test'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscription: sub.toJSON(),
        delayMs,
      }),
    });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error || 'Push server rejected test notification' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Network error sending mobile push' };
  }
}

export async function dispatchSystemNotification(options: {
  title: string;
  body: string;
  tag?: string;
  icon?: string;
  mediaId?: string;
}): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return false;
  }
  if (Notification.permission !== 'granted') {
    return false;
  }
  const icon = options.icon || '/pwa-192x192.png';
  const url = options.mediaId
    ? `/?anime=${encodeURIComponent(options.mediaId)}`
    : '/';

  try {
    const reg = await ensurePushServiceWorkerRegistration();
    if (reg && typeof reg.showNotification === 'function') {
      await reg.showNotification(options.title, {
        body: options.body,
        icon,
        badge: '/pwa-192x192.png',
        tag: options.tag,
        data: { url, mediaId: options.mediaId },
      });
      return true;
    }
  } catch {
    // Fallback to Notification constructor below
  }

  try {
    const notif = new Notification(options.title, {
      body: options.body,
      icon,
      tag: options.tag,
    });
    notif.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore window focus restrictions inside iframes
      }
      notif.close();
    };
    return true;
  } catch {
    return false;
  }
}

export function readNotificationInbox(): AppNotificationItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(NOTIF_INBOX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is AppNotificationItem =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.title === 'string' &&
          typeof item.body === 'string'
      )
      .slice(0, MAX_INBOX_ITEMS);
  } catch {
    return [];
  }
}

export function writeNotificationInbox(items: AppNotificationItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      NOTIF_INBOX_STORAGE_KEY,
      JSON.stringify(items.slice(0, MAX_INBOX_ITEMS))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function readFiredNotificationKeys(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FIRED_NOTIF_KEYS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === 'string').slice(-MAX_FIRED_KEYS)
      : [];
  } catch {
    return [];
  }
}

export function writeFiredNotificationKeys(keys: Iterable<string>): void {
  if (typeof window === 'undefined') return;
  try {
    const arr = Array.from(keys).slice(-MAX_FIRED_KEYS);
    window.localStorage.setItem(FIRED_NOTIF_KEYS_STORAGE_KEY, JSON.stringify(arr));
  } catch {
    // Ignore storage quota errors
  }
}

export function isScheduleReminderMatch(
  reminderIds: string[],
  mediaId: string,
  episodeNumber?: number
): boolean {
  if (reminderIds.length === 0) return false;
  if (typeof episodeNumber === 'number' && reminderIds.includes(`${mediaId}-${episodeNumber}`)) {
    return true;
  }
  return reminderIds.some((key) => key === mediaId || key.startsWith(`${mediaId}-`));
}

export interface PendingEpisodeAlertCandidate {
  dedupKey: string;
  kind: Exclude<AppNotificationKind, 'test'>;
  title: string;
  body: string;
  mediaId: string;
  episodeNumber: number;
  poster?: string;
}

export function collectDueEpisodeAlerts(params: {
  newEpisodeAlerts: boolean;
  liveAiringReminders: boolean;
  nowSec: number;
  liveEpisodes: LiveAiringEpisode[];
  scheduleItems: WeeklyScheduleItem[];
  trackedMediaIds: Set<string>;
  scheduleReminderIds: string[];
  alreadyFiredKeys: Set<string>;
}): PendingEpisodeAlertCandidate[] {
  const {
    newEpisodeAlerts,
    liveAiringReminders,
    nowSec,
    liveEpisodes,
    scheduleItems,
    trackedMediaIds,
    scheduleReminderIds,
    alreadyFiredKeys,
  } = params;

  const candidates: PendingEpisodeAlertCandidate[] = [];
  const emittedInBatch = new Set<string>();

  const pushCandidate = (cand: PendingEpisodeAlertCandidate) => {
    if (alreadyFiredKeys.has(cand.dedupKey) || emittedInBatch.has(cand.dedupKey)) return;
    emittedInBatch.add(cand.dedupKey);
    candidates.push(cand);
  };

  // 1) Scheduled bell reminders: fire 15 minutes before airing AND when airing starts
  if (liveAiringReminders && scheduleReminderIds.length > 0) {
    for (const item of scheduleItems) {
      const exactKey = `${item.media.id}-${item.episodeNumber}`;
      const isReminded =
        scheduleReminderIds.includes(exactKey) ||
        scheduleReminderIds.includes(item.media.id);
      if (!isReminded) continue;

      const diffSec = item.airingAt - nowSec;
      if (diffSec > 0 && diffSec <= 900) {
        const mins = Math.max(1, Math.ceil(diffSec / 60));
        pushCandidate({
          dedupKey: `rem-soon:${exactKey}`,
          kind: 'airing_soon',
          title: `${item.media.title} airs in ${mins}m`,
          body: `Episode ${item.episodeNumber} starts airing soon on your schedule.`,
          mediaId: item.media.id,
          episodeNumber: item.episodeNumber,
          poster: item.media.poster,
        });
      } else if (diffSec <= 0 && diffSec >= -7200) {
        pushCandidate({
          dedupKey: `rem-now:${exactKey}`,
          kind: 'airing_now',
          title: `${item.media.title} · Ep ${item.episodeNumber} is airing now`,
          body: `Your scheduled reminder for Episode ${item.episodeNumber} is live now.`,
          mediaId: item.media.id,
          episodeNumber: item.episodeNumber,
          poster: item.media.poster,
        });
      }
    }

    for (const entry of liveEpisodes) {
      const exactKey = `${entry.media.id}-${entry.episodeNumber}`;
      const isReminded =
        scheduleReminderIds.includes(exactKey) ||
        scheduleReminderIds.includes(entry.media.id);
      if (!isReminded) continue;

      const diffSec = entry.airingAt - nowSec;
      if (diffSec > 0 && diffSec <= 900) {
        const mins = Math.max(1, Math.ceil(diffSec / 60));
        pushCandidate({
          dedupKey: `rem-soon:${exactKey}`,
          kind: 'airing_soon',
          title: `${entry.media.title} airs in ${mins}m`,
          body: `Episode ${entry.episodeNumber} is about to release.`,
          mediaId: entry.media.id,
          episodeNumber: entry.episodeNumber,
          poster: entry.media.poster,
        });
      } else if (diffSec <= 0 && diffSec >= -7200) {
        pushCandidate({
          dedupKey: `rem-now:${exactKey}`,
          kind: 'airing_now',
          title: `${entry.media.title} · Ep ${entry.episodeNumber} is out`,
          body: `Episode ${entry.episodeNumber} from your reminder list has aired.`,
          mediaId: entry.media.id,
          episodeNumber: entry.episodeNumber,
          poster: entry.media.poster,
        });
      }
    }
  }

  // 2) Tracked My List / Continue Watching / Synced titles releasing a new episode (within recent 48h window)
  if (newEpisodeAlerts && trackedMediaIds.size > 0) {
    const RECENT_WINDOW_SEC = 48 * 3600;
    for (const entry of liveEpisodes) {
      if (!trackedMediaIds.has(entry.media.id)) continue;
      const diffSec = entry.airingAt - nowSec;
      if (diffSec <= 0 && diffSec >= -RECENT_WINDOW_SEC) {
        const exactKey = `${entry.media.id}-${entry.episodeNumber}`;
        pushCandidate({
          dedupKey: `new-ep:${exactKey}`,
          kind: 'new_episode',
          title: `New episode: ${entry.media.title}`,
          body: `Episode ${entry.episodeNumber} is now available to watch.`,
          mediaId: entry.media.id,
          episodeNumber: entry.episodeNumber,
          poster: entry.media.poster,
        });
      }
    }

    for (const item of scheduleItems) {
      if (!trackedMediaIds.has(item.media.id)) continue;
      const diffSec = item.airingAt - nowSec;
      if (diffSec <= 0 && diffSec >= -RECENT_WINDOW_SEC) {
        const exactKey = `${item.media.id}-${item.episodeNumber}`;
        pushCandidate({
          dedupKey: `new-ep:${exactKey}`,
          kind: 'new_episode',
          title: `New episode: ${item.media.title}`,
          body: `Episode ${item.episodeNumber} is now available to watch.`,
          mediaId: item.media.id,
          episodeNumber: item.episodeNumber,
          poster: item.media.poster,
        });
      }
    }
  }

  return candidates;
}
