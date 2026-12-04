import { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import {
  ADS_CONFIG_EVENT,
  buildAdsterraBannerFrameUrl,
  canShowBannerAd,
  getAdsControlConfig,
  hasAdSenseBannerConfig,
  hasAdsterraBannerConfig,
  hasAnyNativeBridge,
  normalizeAdSenseClientId,
  notifyNativeBannerBridge,
  sanitizeAdsterraContainerId,
  sanitizeAdsterraScriptUrl,
  sanitizeHttpAdUrl,
  type AdPlacement,
  type AdsControlConfig,
} from '@/src/services/ads';
import { isApkAppEnvironment } from '@/src/utils/platform';

interface AdSlotBannerProps {
  placement: AdPlacement;
  className?: string;
}

const injectedAdSenseClients = new Set<string>();

export function ensureAdSenseScriptLoaded(clientId: string): void {
  if (typeof document === 'undefined' || !clientId) return;
  if (injectedAdSenseClients.has(clientId)) return;
  const existing = document.querySelector<HTMLScriptElement>(
    `script[data-burg-adsense="${clientId}"]`
  );
  if (existing) {
    injectedAdSenseClients.add(clientId);
    return;
  }
  const script = document.createElement('script');
  script.async = true;
  script.crossOrigin = 'anonymous';
  script.dataset.burgAdsense = clientId;
  script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(clientId)}`;
  document.head.appendChild(script);
  injectedAdSenseClients.add(clientId);
}

export function AdsterraSocialBarLoader() {
  const [config, setConfig] = useState<AdsControlConfig>(() => getAdsControlConfig());

  useEffect(() => {
    const sync = () => setConfig(getAdsControlConfig());
    window.addEventListener(ADS_CONFIG_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(ADS_CONFIG_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const inApk = isApkAppEnvironment();
  const socialUrl = useMemo(
    () =>
      !inApk && config.adsEnabled && config.adsterraEnabled
        ? sanitizeAdsterraScriptUrl(config.adsterraSocialBarUrl)
        : '',
    [inApk, config.adsEnabled, config.adsterraEnabled, config.adsterraSocialBarUrl]
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const prevScripts = document.querySelectorAll<HTMLScriptElement>(
      'script[data-burg-adsterra-social="true"]'
    );
    prevScripts.forEach((node) => {
      if (!socialUrl || node.src !== socialUrl) {
        node.remove();
      }
    });
    if (!socialUrl) return;
    const existing = document.querySelector<HTMLScriptElement>(
      `script[data-burg-adsterra-social="true"][src="${socialUrl}"]`
    );
    if (existing) return;
    const script = document.createElement('script');
    script.async = true;
    script.dataset.burgAdsterraSocial = 'true';
    script.src = socialUrl;
    document.body.appendChild(script);
    return () => {
      script.remove();
    };
  }, [socialUrl]);

  return null;
}

export function AdSlotBanner({ placement, className = '' }: AdSlotBannerProps) {
  const [config, setConfig] = useState<AdsControlConfig>(() => getAdsControlConfig());
  const [imgFailed, setImgFailed] = useState(false);
  const adSenseInsRef = useRef<HTMLModElement | null>(null);
  const adsterraNativeHostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const sync = () => {
      setConfig(getAdsControlConfig());
      setImgFailed(false);
    };
    sync();
    window.addEventListener(ADS_CONFIG_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(ADS_CONFIG_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const inApk = isApkAppEnvironment();
  const enabled = !inApk && canShowBannerAd(config, placement);

  useEffect(() => {
    notifyNativeBannerBridge(config, placement);
  }, [config, placement]);

  const bannerImageUrl = useMemo(
    () => sanitizeHttpAdUrl(config.customBannerImageUrl),
    [config.customBannerImageUrl]
  );
  const bannerClickUrl = useMemo(
    () => sanitizeHttpAdUrl(config.customBannerClickUrl),
    [config.customBannerClickUrl]
  );
  const safeAdTagUrl = useMemo(
    () => sanitizeHttpAdUrl(config.adTagUrl),
    [config.adTagUrl]
  );
  const adsterraFrameUrl = useMemo(
    () => (enabled && config.adsterraEnabled ? buildAdsterraBannerFrameUrl(config) : ''),
    [enabled, config]
  );
  const adsterraNativeUrl = useMemo(
    () =>
      enabled && config.adsterraEnabled
        ? sanitizeAdsterraScriptUrl(config.adsterraNativeScriptUrl)
        : '',
    [enabled, config.adsterraEnabled, config.adsterraNativeScriptUrl]
  );
  const adsterraNativeId = useMemo(
    () =>
      enabled && config.adsterraEnabled
        ? sanitizeAdsterraContainerId(config.adsterraNativeContainerId)
        : '',
    [enabled, config.adsterraEnabled, config.adsterraNativeContainerId]
  );
  const adsterraDirectUrl = useMemo(
    () =>
      enabled && config.adsterraEnabled
        ? sanitizeHttpAdUrl(config.adsterraDirectLinkUrl)
        : '',
    [enabled, config.adsterraEnabled, config.adsterraDirectLinkUrl]
  );
  const adSenseEnabled = useMemo(
    () => enabled && hasAdSenseBannerConfig(config),
    [enabled, config]
  );
  const adSenseClientId = useMemo(
    () => normalizeAdSenseClientId(config.adMobAppId),
    [config.adMobAppId]
  );

  useEffect(() => {
    if (!adSenseEnabled || !adSenseClientId || isApkAppEnvironment()) return;
    ensureAdSenseScriptLoaded(adSenseClientId);
    const timer = window.setTimeout(() => {
      try {
        window.adsbygoogle = window.adsbygoogle || [];
        window.adsbygoogle.push({});
      } catch {
        // AdSense blocked by browser extension or ad slot already filled
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [adSenseEnabled, adSenseClientId, config.bannerAdUnitId, placement]);

  // Inject Adsterra Native Banner script strictly into its container when configured
  useEffect(() => {
    const host = adsterraNativeHostRef.current;
    if (!host || !adsterraNativeUrl || !adsterraNativeId || isApkAppEnvironment()) return;
    host.replaceChildren();
    const zoneDiv = document.createElement('div');
    zoneDiv.id = adsterraNativeId;
    const script = document.createElement('script');
    script.async = true;
    script.setAttribute('data-cfasync', 'false');
    script.src = adsterraNativeUrl;
    host.appendChild(script);
    host.appendChild(zoneDiv);
    return () => {
      host.replaceChildren();
    };
  }, [adsterraNativeUrl, adsterraNativeId, placement]);

  if (inApk || !enabled) {
    return null;
  }

  // 1. Adsterra Banner / Native / Direct Link
  if (config.adsterraEnabled && hasAdsterraBannerConfig(config)) {
    const bannerH = Math.max(50, Math.min(280, Number(config.adsterraBannerHeight) || 90));
    const bannerW = Math.max(160, Math.min(1200, Number(config.adsterraBannerWidth) || 728));

    return (
      <div
        role="region"
        aria-label={`Sponsored ${placement} Adsterra ad`}
        data-ad-placement={placement}
        data-ad-network="adsterra"
        className={`w-full rounded-2xl bg-[#141519] border border-zinc-800/85 overflow-hidden ${className}`}
      >
        <div className="px-3 py-1.5 border-b border-zinc-800/80 flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
          <div className="flex items-center gap-2 min-w-0">
            <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 shrink-0">Ad</span>
            <span className="truncate">
              {config.customBannerTitle || 'Sponsored Partner'}
            </span>
          </div>
          {adsterraDirectUrl && (
            <a
              href={adsterraDirectUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11px] font-bold text-[#f47521] hover:text-[#ff8638] inline-flex items-center gap-1 shrink-0"
            >
              <span>Open Offer</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>

        {adsterraFrameUrl ? (
          <div className="w-full flex items-center justify-center bg-[#0f1014] py-1.5 px-2 overflow-x-auto no-scrollbar">
            <iframe
              title={`Adsterra ${placement} banner`}
              src={adsterraFrameUrl}
              sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation"
              referrerPolicy="no-referrer"
              loading="lazy"
              style={{ width: `${bannerW}px`, height: `${bannerH}px`, maxWidth: '100%' }}
              className="border-0 bg-transparent block shrink-0"
            />
          </div>
        ) : adsterraNativeUrl && adsterraNativeId ? (
          <div
            ref={adsterraNativeHostRef}
            className="w-full p-2.5 min-h-[80px] bg-[#0f1014] text-xs text-zinc-300"
          />
        ) : adsterraDirectUrl ? (
          <a
            href={adsterraDirectUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-between gap-3 px-4 py-3 bg-[#0f1014] hover:bg-[#191b22] transition-colors"
          >
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-bold text-white truncate">
                {config.customBannerTitle || 'Featured Sponsor Offer'}
              </p>
              <p className="text-[11px] text-zinc-400 truncate">
                Support free anime streaming on BURG.
              </p>
            </div>
            <span className="min-h-[34px] px-3 rounded-xl bg-[#f47521] text-black text-xs font-extrabold inline-flex items-center gap-1 shrink-0">
              <span>Visit</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </span>
          </a>
        ) : null}
      </div>
    );
  }

  // 2. Custom Banner Creative (Image + Click-through Link + Headline)
  if (bannerImageUrl && !imgFailed) {
    const content = (
      <div className="relative w-full overflow-hidden rounded-2xl bg-[#141519] border border-zinc-800/90 hover:border-zinc-700 transition-colors">
        <img
          src={bannerImageUrl}
          alt={config.customBannerTitle || `Sponsored ${placement} banner`}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setImgFailed(true)}
          className="w-full max-h-[120px] sm:max-h-[140px] object-cover block"
        />
        <div className="px-3 py-2 flex items-center justify-between gap-2 bg-[#141519]/95 border-t border-zinc-800/80">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 shrink-0">
              Ad
            </span>
            <span className="text-xs font-semibold text-zinc-200 truncate">
              {config.customBannerTitle || 'Sponsored'}
            </span>
          </div>
          {bannerClickUrl && (
            <span className="text-[11px] font-bold text-[#f47521] inline-flex items-center gap-1 shrink-0">
              <span>Visit</span>
              <ExternalLink className="w-3 h-3" />
            </span>
          )}
        </div>
      </div>
    );

    return (
      <div
        role="region"
        aria-label={`Sponsored ${placement} banner`}
        data-ad-placement={placement}
        className={`w-full ${className}`}
      >
        {bannerClickUrl ? (
          <a
            href={bannerClickUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="block rounded-2xl focus-visible:outline-2 focus-visible:outline-[#f47521]"
          >
            {content}
          </a>
        ) : (
          content
        )}
      </div>
    );
  }

  // 3. Google AdSense live <ins> Web Banner
  if (adSenseEnabled && adSenseClientId) {
    return (
      <div
        role="region"
        aria-label={`Sponsored ${placement} banner`}
        data-ad-placement={placement}
        className={`w-full rounded-2xl bg-[#141519] border border-zinc-800/80 p-2 overflow-hidden ${className}`}
      >
        <div className="flex items-center justify-between px-1 pb-1 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
          <span>Sponsored Ad</span>
          <span>Google AdSense</span>
        </div>
        <ins
          ref={adSenseInsRef}
          className="adsbygoogle"
          style={{ display: 'block', minHeight: '64px' }}
          data-ad-client={adSenseClientId}
          data-ad-slot={config.bannerAdUnitId.trim()}
          data-ad-format="auto"
          data-full-width-responsive="true"
        />
      </div>
    );
  }

  // 4. Sandboxed External Ad Tag Frame URL
  if (safeAdTagUrl) {
    return (
      <div
        role="region"
        aria-label={`Sponsored ${placement} banner`}
        data-ad-placement={placement}
        className={`w-full rounded-2xl bg-[#141519] border border-zinc-800/80 overflow-hidden ${className}`}
      >
        <div className="px-3 py-1 border-b border-zinc-800/80 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-zinc-400">
          <span>Ad</span>
          <span>Partner Network</span>
        </div>
        <iframe
          title={`Sponsored ${placement} ad`}
          src={safeAdTagUrl}
          sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          referrerPolicy="no-referrer"
          className="w-full h-[90px] border-0 bg-[#141519] block"
        />
      </div>
    );
  }

  // 5. Native Android AdMob Bridge Container (shown when AdMob IDs exist)
  const nativeBridgeActive = hasAnyNativeBridge();
  return (
    <div
      role="region"
      aria-label={`Sponsored ${placement} banner`}
      data-admob-app-id={config.adMobAppId}
      data-admob-banner-id={config.bannerAdUnitId}
      data-ad-placement={placement}
      className={`w-full rounded-xl bg-[#141519] border border-zinc-800/80 px-3 py-2 flex items-center justify-between gap-3 text-xs text-zinc-400 ${className}`}
    >
      <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300">
        Ad
      </span>
      <div className="flex-1 min-w-0 truncate font-mono text-[11px] text-zinc-400">
        {nativeBridgeActive
          ? `AdMob Active · ${config.bannerAdUnitId}`
          : `AdMob Slot Configured (${config.bannerAdUnitId}) · Connect Adsterra, Banner Image, or AdSense ca-pub ID for web display`}
      </div>
    </div>
  );
}
