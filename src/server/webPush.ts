import crypto from 'node:crypto';
import net from 'node:net';

export interface StoredPushSubscription {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface ScheduleReminderSnapshot {
  key: string;
  mediaId: string;
  title: string;
  episodeNumber: number;
  airingAt: number;
  poster?: string;
}

export interface PushPreferencesPayload {
  newEpisodeAlerts: boolean;
  liveAiringReminders: boolean;
  trackedMediaIds: string[];
  scheduleReminders: ScheduleReminderSnapshot[];
}

export interface PushAiringScheduleEntry {
  mediaId: string;
  numericId: number;
  title: string;
  episodeNumber: number;
  airingAt: number;
  poster?: string;
}

export interface PushDispatchPayload {
  title: string;
  body: string;
  icon?: string;
  badge?: string;
  tag?: string;
  url?: string;
  mediaId?: string;
  episodeNumber?: number;
}

interface PushSubscriberRecord {
  id: string;
  subscription: StoredPushSubscription;
  newEpisodeAlerts: boolean;
  liveAiringReminders: boolean;
  trackedMediaIds: Set<string>;
  scheduleReminders: ScheduleReminderSnapshot[];
  firedKeys: Set<string>;
  updatedAt: number;
}

interface VapidKeyState {
  publicKeyBase64Url: string;
  privateKey: crypto.KeyObject;
  subject: string;
  ephemeral: boolean;
}

let cachedVapidState: VapidKeyState | null = null;

function sanitizeVapidSubject(raw?: string): string {
  const trimmed = String(raw || '').trim();
  if (/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(trimmed)) return trimmed;
  if (/^https:\/\/[^\s]+$/i.test(trimmed)) return trimmed;
  return 'mailto:notifications@burg.stream';
}

export function getVapidKeyState(): VapidKeyState {
  if (cachedVapidState) return cachedVapidState;

  const envPub = String(process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPriv = String(process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = sanitizeVapidSubject(process.env.VAPID_SUBJECT);

  if (envPub && envPriv) {
    try {
      const pubBuf = Buffer.from(envPub, 'base64url');
      if (pubBuf.length === 65 && pubBuf[0] === 0x04) {
        let privateKey: crypto.KeyObject;
        if (envPriv.includes('BEGIN')) {
          privateKey = crypto.createPrivateKey(envPriv);
        } else {
          const privBuf = Buffer.from(envPriv, 'base64url');
          if (privBuf.length !== 32) {
            throw new Error('Invalid VAPID_PRIVATE_KEY length');
          }
          privateKey = crypto.createPrivateKey({
            key: {
              kty: 'EC',
              crv: 'P-256',
              x: pubBuf.subarray(1, 33).toString('base64url'),
              y: pubBuf.subarray(33, 65).toString('base64url'),
              d: privBuf.toString('base64url'),
            },
            format: 'jwk',
          });
        }
        cachedVapidState = {
          publicKeyBase64Url: envPub,
          privateKey,
          subject,
          ephemeral: false,
        };
        return cachedVapidState;
      }
    } catch {
      // Fall back to generated in-memory keypair if env VAPID keys are malformed
    }
  }

  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = privateKey.export({ format: 'jwk' }) as { x: string; y: string };
  const rawPublic = Buffer.concat([
    Buffer.from([0x04]),
    Buffer.from(jwk.x, 'base64url'),
    Buffer.from(jwk.y, 'base64url'),
  ]);
  cachedVapidState = {
    publicKeyBase64Url: rawPublic.toString('base64url'),
    privateKey,
    subject,
    ephemeral: true,
  };
  return cachedVapidState;
}

const ALLOWED_PUSH_HOST_EXACT = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com',
  'updates-autopush.sandbox.push.services.mozilla.com',
  'web.push.apple.com',
  'api.push.apple.com',
  'api.sandbox.push.apple.com',
]);

const ALLOWED_PUSH_HOST_SUFFIXES = [
  '.push.apple.com',
  '.notify.windows.com',
  '.push.services.mozilla.com',
  '.push.samsung.com',
  '.push.opera.com',
  '.googleapis.com',
];

export function validatePushEndpointUrl(rawEndpoint: unknown): URL | null {
  if (typeof rawEndpoint !== 'string') return null;
  const trimmed = rawEndpoint.trim();
  if (!trimmed || trimmed.length > 2048) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || net.isIP(host) !== 0) {
    return null;
  }

  if (ALLOWED_PUSH_HOST_EXACT.has(host)) {
    return parsed;
  }

  if (ALLOWED_PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length)) {
    return parsed;
  }

  return null;
}

export function validatePushSubscriptionInput(raw: unknown): StoredPushSubscription | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown } | null;
  };
  const validUrl = validatePushEndpointUrl(candidate.endpoint);
  if (!validUrl) return null;

  const p256dh = typeof candidate.keys?.p256dh === 'string' ? candidate.keys.p256dh.trim() : '';
  const auth = typeof candidate.keys?.auth === 'string' ? candidate.keys.auth.trim() : '';
  if (!p256dh || !auth) return null;

  try {
    const p256dhBuf = Buffer.from(p256dh, 'base64url');
    const authBuf = Buffer.from(auth, 'base64url');
    if (p256dhBuf.length !== 65 || p256dhBuf[0] !== 0x04 || authBuf.length !== 16) {
      return null;
    }
  } catch {
    return null;
  }

  return {
    endpoint: validUrl.toString(),
    keys: { p256dh, auth },
  };
}

function createVapidAuthHeader(audienceOrigin: string, vapid: VapidKeyState): string {
  const headerB64 = Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const payloadB64 = Buffer.from(
    JSON.stringify({
      aud: audienceOrigin,
      exp,
      sub: vapid.subject,
    })
  ).toString('base64url');
  const signingInput = `${headerB64}.${payloadB64}`;
  const signature = crypto.sign('sha256', Buffer.from(signingInput, 'utf8'), {
    key: vapid.privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  const jwt = `${signingInput}.${signature.toString('base64url')}`;
  return `vapid t=${jwt}, k=${vapid.publicKeyBase64Url}`;
}

export function encryptWebPushPayload(
  payloadJson: string,
  keys: { p256dh: string; auth: string }
): Buffer {
  const uaPublic = Buffer.from(keys.p256dh, 'base64url');
  const authSecret = Buffer.from(keys.auth, 'base64url');
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) {
    throw new Error('Invalid subscriber p256dh public key');
  }
  if (authSecret.length !== 16) {
    throw new Error('Invalid subscriber auth secret');
  }

  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const sharedSecret = ecdh.computeSecret(uaPublic);

  const salt = crypto.randomBytes(16);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'utf8'), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, authSecret, keyInfo, 32));

  const cek = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16)
  );
  const nonce = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12)
  );

  const plaintext = Buffer.concat([Buffer.from(payloadJson, 'utf8'), Buffer.from([0x02])]);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);

  const header = Buffer.alloc(16 + 4 + 1 + 65);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);
  asPublic.copy(header, 21);

  return Buffer.concat([header, ciphertext]);
}

export interface SendPushResult {
  ok: boolean;
  status: number;
  gone: boolean;
  error?: string;
}

export async function sendWebPushNotification(
  subscription: StoredPushSubscription,
  payload: PushDispatchPayload
): Promise<SendPushResult> {
  const endpointUrl = validatePushEndpointUrl(subscription.endpoint);
  if (!endpointUrl) {
    return { ok: false, status: 400, gone: false, error: 'Invalid push endpoint host' };
  }

  const vapid = getVapidKeyState();
  const encryptedBody = encryptWebPushPayload(JSON.stringify(payload), subscription.keys);
  const authorization = createVapidAuthHeader(endpointUrl.origin, vapid);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);

  try {
    const res = await fetch(endpointUrl.toString(), {
      method: 'POST',
      headers: {
        Authorization: authorization,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(encryptedBody.length),
        TTL: '3600',
        Urgency: 'high',
      },
      body: new Uint8Array(encryptedBody),
      signal: controller.signal,
    });

    if (res.status >= 200 && res.status < 300) {
      return { ok: true, status: res.status, gone: false };
    }
    const gone = res.status === 404 || res.status === 410;
    const errText = await res.text().catch(() => '');
    return {
      ok: false,
      status: res.status,
      gone,
      error: errText ? errText.slice(0, 180) : `Push service responded with HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      gone: false,
      error: (err as Error)?.message || 'Failed to contact push service',
    };
  } finally {
    clearTimeout(timer);
  }
}

const MAX_SUBSCRIBERS = 500;
const subscribers = new Map<string, PushSubscriberRecord>();

function hashEndpoint(endpoint: string): string {
  return crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 24);
}

export function upsertPushSubscriber(
  subscription: StoredPushSubscription,
  rawPrefs?: Partial<PushPreferencesPayload>
): string {
  const id = hashEndpoint(subscription.endpoint);
  const existing = subscribers.get(id);

  if (!existing && subscribers.size >= MAX_SUBSCRIBERS) {
    let oldestId: string | null = null;
    let oldestTime = Infinity;
    for (const [k, rec] of subscribers.entries()) {
      if (rec.updatedAt < oldestTime) {
        oldestTime = rec.updatedAt;
        oldestId = k;
      }
    }
    if (oldestId) subscribers.delete(oldestId);
  }

  const trackedMediaIds = new Set<string>();
  if (Array.isArray(rawPrefs?.trackedMediaIds)) {
    for (const item of rawPrefs.trackedMediaIds) {
      if (typeof item === 'string' && item.trim() && trackedMediaIds.size < 500) {
        trackedMediaIds.add(item.trim().slice(0, 64));
      }
    }
  } else if (existing) {
    for (const item of existing.trackedMediaIds) trackedMediaIds.add(item);
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const scheduleReminders: ScheduleReminderSnapshot[] = [];
  if (Array.isArray(rawPrefs?.scheduleReminders)) {
    for (const rem of rawPrefs.scheduleReminders) {
      if (!rem || typeof rem !== 'object') continue;
      if (typeof rem.key !== 'string' || typeof rem.mediaId !== 'string' || typeof rem.title !== 'string') {
        continue;
      }
      const airingAt = Number(rem.airingAt);
      const episodeNumber = Number(rem.episodeNumber);
      if (!Number.isFinite(airingAt) || airingAt < nowSec - 14_400) continue;
      if (!Number.isFinite(episodeNumber) || episodeNumber <= 0) continue;
      scheduleReminders.push({
        key: rem.key.slice(0, 96),
        mediaId: rem.mediaId.slice(0, 64),
        title: rem.title.slice(0, 140),
        episodeNumber: Math.floor(episodeNumber),
        airingAt: Math.floor(airingAt),
        poster: typeof rem.poster === 'string' && /^https?:\/\//i.test(rem.poster) ? rem.poster : undefined,
      });
      if (scheduleReminders.length >= 200) break;
    }
  } else if (existing) {
    scheduleReminders.push(...existing.scheduleReminders);
  }

  subscribers.set(id, {
    id,
    subscription,
    newEpisodeAlerts:
      typeof rawPrefs?.newEpisodeAlerts === 'boolean'
        ? rawPrefs.newEpisodeAlerts
        : existing?.newEpisodeAlerts ?? true,
    liveAiringReminders:
      typeof rawPrefs?.liveAiringReminders === 'boolean'
        ? rawPrefs.liveAiringReminders
        : existing?.liveAiringReminders ?? true,
    trackedMediaIds,
    scheduleReminders,
    firedKeys: existing?.firedKeys ?? new Set<string>(),
    updatedAt: Date.now(),
  });

  return id;
}

export function removePushSubscriber(endpoint: string): boolean {
  const id = hashEndpoint(endpoint);
  return subscribers.delete(id);
}

export function getActivePushSubscriberCount(): number {
  return subscribers.size;
}

function recordFiredKey(rec: PushSubscriberRecord, key: string): void {
  rec.firedKeys.add(key);
  if (rec.firedKeys.size > 300) {
    const trimmed = Array.from(rec.firedKeys).slice(-240);
    rec.firedKeys = new Set(trimmed);
  }
}

export async function dispatchDueBackgroundPushes(
  airingEntries: PushAiringScheduleEntry[]
): Promise<{ attempted: number; delivered: number }> {
  if (subscribers.size === 0) {
    return { attempted: 0, delivered: 0 };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  let attempted = 0;
  let delivered = 0;

  for (const [subId, rec] of Array.from(subscribers.entries())) {
    // Drop expired schedule snapshots older than 4 hours
    rec.scheduleReminders = rec.scheduleReminders.filter((r) => r.airingAt >= nowSec - 14_400);

    const queue: Array<{ dedupKey: string; payload: PushDispatchPayload }> = [];
    const queuedKeys = new Set<string>();

    const enqueue = (dedupKey: string, payload: PushDispatchPayload) => {
      if (rec.firedKeys.has(dedupKey) || queuedKeys.has(dedupKey)) return;
      queuedKeys.add(dedupKey);
      queue.push({ dedupKey, payload });
    };

    // 1) Scheduled reminders stored per subscriber (works even offline from upstream)
    if (rec.liveAiringReminders && rec.scheduleReminders.length > 0) {
      for (const rem of rec.scheduleReminders) {
        const diffSec = rem.airingAt - nowSec;
        if (diffSec > 0 && diffSec <= 900) {
          const mins = Math.max(1, Math.ceil(diffSec / 60));
          enqueue(`rem-soon:${rem.key}`, {
            title: `${rem.title} airs in ${mins}m`,
            body: `Episode ${rem.episodeNumber} starts airing soon on your schedule.`,
            icon: rem.poster || '/pwa-192x192.png',
            tag: `rem-soon:${rem.key}`,
            url: `/?anime=${encodeURIComponent(rem.mediaId)}`,
            mediaId: rem.mediaId,
            episodeNumber: rem.episodeNumber,
          });
        } else if (diffSec <= 0 && diffSec >= -7200) {
          enqueue(`rem-now:${rem.key}`, {
            title: `${rem.title} · Ep ${rem.episodeNumber} is airing now`,
            body: `Your scheduled reminder for Episode ${rem.episodeNumber} is live now.`,
            icon: rem.poster || '/pwa-192x192.png',
            tag: `rem-now:${rem.key}`,
            url: `/?anime=${encodeURIComponent(rem.mediaId)}`,
            mediaId: rem.mediaId,
            episodeNumber: rem.episodeNumber,
          });
        }
      }
    }

    // 2) Newly aired episodes matching user's tracked library (within recent 2h background window)
    if (rec.newEpisodeAlerts && rec.trackedMediaIds.size > 0 && airingEntries.length > 0) {
      for (const item of airingEntries) {
        const matchesTracked =
          rec.trackedMediaIds.has(item.mediaId) ||
          rec.trackedMediaIds.has(`anilist-${item.numericId}`) ||
          rec.trackedMediaIds.has(String(item.numericId));
        if (!matchesTracked) continue;

        const diffSec = item.airingAt - nowSec;
        if (diffSec <= 0 && diffSec >= -7200) {
          const exactKey = `${item.mediaId}-${item.episodeNumber}`;
          enqueue(`new-ep:${exactKey}`, {
            title: `New episode: ${item.title}`,
            body: `Episode ${item.episodeNumber} is now available to watch on BURG.`,
            icon: item.poster || '/pwa-192x192.png',
            tag: `new-ep:${exactKey}`,
            url: `/?anime=${encodeURIComponent(item.mediaId)}`,
            mediaId: item.mediaId,
            episodeNumber: item.episodeNumber,
          });
        }
      }
    }

    for (const job of queue.slice(0, 3)) {
      attempted += 1;
      const result = await sendWebPushNotification(rec.subscription, job.payload);
      if (result.ok) {
        delivered += 1;
        recordFiredKey(rec, job.dedupKey);
      } else if (result.gone) {
        subscribers.delete(subId);
        break;
      }
    }
  }

  return { attempted, delivered };
}
