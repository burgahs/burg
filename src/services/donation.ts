import {
  fetchDonationConfigFromCloud,
  isCurrentUserDeveloperAdmin,
  saveDonationConfigToCloud,
  type DonationCloudConfig,
} from '@/src/firebase';

export type DonationConfig = DonationCloudConfig;

export const DONATION_CONFIG_STORAGE_KEY = 'burg_donation_control_v1';
export const DONATION_CONFIG_EVENT = 'burg-donation-config-updated';

export const DEFAULT_DONATION_CONFIG: DonationConfig = {
  enabled: true,
  title: 'Support BURG.',
  message: 'Help keep BURG fast, clean, and online across mobile, desktop, and TV.',
  upiId: '',
  paypalUsername: '',
  kofiUsername: '',
  paymentLinkUrl: '',
  currency: 'INR',
};

function clamp(raw: unknown, maxLen: number): string {
  return String(raw ?? '')
    .trim()
    .slice(0, maxLen);
}

export function normalizePayPalHandle(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/(www\.)?paypal\.me\//i, '')
    .replace(/^@+/, '')
    .replace(/[/?#].*$/, '')
    .slice(0, 80);
}

export function normalizeKoFiHandle(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/(www\.)?ko-fi\.com\//i, '')
    .replace(/^@+/, '')
    .replace(/[/?#].*$/, '')
    .slice(0, 80);
}

export function sanitizeHttpPaymentUrl(raw: string): string {
  const trimmed = raw.trim().slice(0, 500);
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
    return '';
  } catch {
    return '';
  }
}

export function normalizeDonationConfig(
  raw: Partial<DonationConfig> | null | undefined
): DonationConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_DONATION_CONFIG };
  }
  const cleanedLink = sanitizeHttpPaymentUrl(String(raw.paymentLinkUrl ?? ''));
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
    title: clamp(raw.title, 80) || DEFAULT_DONATION_CONFIG.title,
    message: clamp(raw.message, 300) || DEFAULT_DONATION_CONFIG.message,
    upiId: clamp(raw.upiId, 120),
    paypalUsername: normalizePayPalHandle(clamp(raw.paypalUsername, 80)),
    kofiUsername: normalizeKoFiHandle(clamp(raw.kofiUsername, 80)),
    paymentLinkUrl: cleanedLink,
    currency: raw.currency === 'USD' ? 'USD' : 'INR',
  };
}

export function getDonationConfig(): DonationConfig {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_DONATION_CONFIG };
  }
  try {
    const raw = window.localStorage.getItem(DONATION_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_DONATION_CONFIG };
    const parsed = JSON.parse(raw) as Partial<DonationConfig>;
    return normalizeDonationConfig(parsed);
  } catch {
    return { ...DEFAULT_DONATION_CONFIG };
  }
}

function writeLocalDonationConfig(config: DonationConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DONATION_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore quota errors
  }
  window.dispatchEvent(new CustomEvent(DONATION_CONFIG_EVENT, { detail: config }));
}

export async function saveDonationConfig(
  next: DonationConfig
): Promise<DonationConfig> {
  if (!isCurrentUserDeveloperAdmin()) {
    throw new Error('Only verified developer mshabir3738@gmail.com can update Donation settings.');
  }
  const normalized = normalizeDonationConfig(next);
  writeLocalDonationConfig(normalized);
  await saveDonationConfigToCloud(normalized);
  return normalized;
}

export async function syncDonationConfigFromCloud(): Promise<DonationConfig> {
  const local = getDonationConfig();
  const cloud = await fetchDonationConfigFromCloud();
  if (!cloud) return local;
  const normalized = normalizeDonationConfig(cloud);
  writeLocalDonationConfig(normalized);
  return normalized;
}

export function hasConfiguredDonationMethod(config: DonationConfig): boolean {
  return Boolean(
    config.upiId.trim() ||
      normalizePayPalHandle(config.paypalUsername) ||
      normalizeKoFiHandle(config.kofiUsername) ||
      sanitizeHttpPaymentUrl(config.paymentLinkUrl)
  );
}

export function buildUpiPaymentUri(
  upiId: string,
  amount?: number,
  payeeName = 'BURG',
  note = 'Support BURG Streaming'
): string {
  const pa = upiId.trim();
  if (!pa) return '';
  const params = new URLSearchParams({
    pa,
    pn: payeeName,
    cu: 'INR',
    tn: note,
  });
  if (typeof amount === 'number' && Number.isFinite(amount) && amount >= 1) {
    params.set('am', amount.toFixed(2).replace(/\.00$/, ''));
  }
  return `upi://pay?${params.toString()}`;
}

export function buildPayPalMeUrl(
  handle: string,
  amount?: number,
  currency: 'INR' | 'USD' = 'USD'
): string {
  const cleanHandle = normalizePayPalHandle(handle);
  if (!cleanHandle) return '';
  if (typeof amount === 'number' && Number.isFinite(amount) && amount >= 1) {
    const cleanAmt = amount.toFixed(2).replace(/\.00$/, '');
    return `https://paypal.me/${encodeURIComponent(cleanHandle)}/${cleanAmt}${currency}`;
  }
  return `https://paypal.me/${encodeURIComponent(cleanHandle)}`;
}

export function buildKoFiUrl(handle: string, amount?: number): string {
  const cleanHandle = normalizeKoFiHandle(handle);
  if (!cleanHandle) return '';
  const base = `https://ko-fi.com/${encodeURIComponent(cleanHandle)}`;
  if (typeof amount === 'number' && Number.isFinite(amount) && amount >= 1) {
    const cleanAmt = amount.toFixed(2).replace(/\.00$/, '');
    return `${base}?amount=${encodeURIComponent(cleanAmt)}`;
  }
  return base;
}
