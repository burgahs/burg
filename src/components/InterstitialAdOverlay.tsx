import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Megaphone, X } from 'lucide-react';
import { ensureAdSenseScriptLoaded } from '@/src/components/AdSlotBanner';
import {
  buildAdsterraBannerFrameUrl,
  isAdSensePublisherId,
  normalizeAdSenseClientId,
  sanitizeAdsterraKey,
  sanitizeHttpAdUrl,
  type AdPlacement,
  type AdsControlConfig,
} from '@/src/services/ads';
import { isApkAppEnvironment } from '@/src/utils/platform';
import { isBackRemoteKey, isOkRemoteKey } from '@/src/utils/tvNavigation';

interface InterstitialDetail {
  placement: AdPlacement;
  config: AdsControlConfig;
}

function isVideoMediaUrl(url: string): boolean {
  return /\.(mp4|webm|m4v|mov)(\?|$)/i.test(url);
}

export function InterstitialAdOverlay() {
  const [activeAd, setActiveAd] = useState<InterstitialDetail | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(5);
  const [mediaError, setMediaError] = useState(false);
  const adSenseRef = useRef<HTMLModElement | null>(null);

  useEffect(() => {
    const onTrigger = (ev: Event) => {
      if (isApkAppEnvironment()) return;
      const detail = (ev as CustomEvent<InterstitialDetail>).detail;
      if (!detail?.config?.adsEnabled) return;
      const cfg = detail.config;
      const hasCreative = Boolean(
        (cfg.adsterraEnabled &&
          (sanitizeAdsterraKey(cfg.adsterraBannerKey) ||
            sanitizeHttpAdUrl(cfg.adsterraDirectLinkUrl))) ||
          sanitizeHttpAdUrl(cfg.customInterstitialMediaUrl) ||
          sanitizeHttpAdUrl(cfg.customBannerImageUrl) ||
          isAdSensePublisherId(cfg.adMobAppId)
      );
      if (!hasCreative) return;
      setMediaError(false);
      setSecondsLeft(5);
      setActiveAd(detail);
    };
    window.addEventListener('burg-admob-interstitial', onTrigger);
    return () => window.removeEventListener('burg-admob-interstitial', onTrigger);
  }, []);

  useEffect(() => {
    if (!activeAd) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeAd]);

  const handleClose = useCallback(() => {
    setActiveAd(null);
  }, []);

  useEffect(() => {
    if (!activeAd) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isBackRemoteKey(e) || (e.key === 'Escape')) {
        e.preventDefault();
        e.stopPropagation();
        if (secondsLeft <= 0) {
          handleClose();
        }
        return;
      }
      if (isOkRemoteKey(e) && secondsLeft <= 0) {
        const activeTag = document.activeElement?.tagName;
        if (activeTag !== 'A' && activeTag !== 'BUTTON') {
          e.preventDefault();
          e.stopPropagation();
          handleClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [activeAd, secondsLeft, handleClose]);

  const mediaUrl = useMemo(() => {
    if (!activeAd) return '';
    return (
      sanitizeHttpAdUrl(activeAd.config.customInterstitialMediaUrl) ||
      sanitizeHttpAdUrl(activeAd.config.customBannerImageUrl)
    );
  }, [activeAd]);

  const clickUrl = useMemo(() => {
    if (!activeAd) return '';
    return (
      sanitizeHttpAdUrl(activeAd.config.customInterstitialClickUrl) ||
      sanitizeHttpAdUrl(activeAd.config.customBannerClickUrl) ||
      (activeAd.config.adsterraEnabled
        ? sanitizeHttpAdUrl(activeAd.config.adsterraDirectLinkUrl)
        : '')
    );
  }, [activeAd]);

  const adsterraFrameUrl = useMemo(() => {
    if (!activeAd || !activeAd.config.adsterraEnabled) return '';
    return buildAdsterraBannerFrameUrl(activeAd.config);
  }, [activeAd]);

  const adSenseClient = useMemo(() => {
    if (!activeAd) return '';
    return normalizeAdSenseClientId(activeAd.config.adMobAppId);
  }, [activeAd]);

  useEffect(() => {
    if (!activeAd || mediaUrl || !adSenseClient) return;
    ensureAdSenseScriptLoaded(adSenseClient);
    const t = window.setTimeout(() => {
      try {
        window.adsbygoogle = window.adsbygoogle || [];
        window.adsbygoogle.push({});
      } catch {
        // Ignore AdSense push errors
      }
    }, 150);
    return () => window.clearTimeout(t);
  }, [activeAd, mediaUrl, adSenseClient]);

  if (!activeAd || isApkAppEnvironment()) return null;

  const isVideo = Boolean(mediaUrl && isVideoMediaUrl(mediaUrl));
  const titleText = activeAd.config.customBannerTitle || 'Sponsored Partner';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Sponsored Interstitial Ad"
      data-tv-handles-back="true"
      className="fixed inset-0 z-[150] bg-black/95 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-[640px] bg-[#141519] border border-zinc-800 rounded-3xl overflow-hidden shadow-2xl text-white">
        <div className="px-4 py-3 border-b border-zinc-800/80 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="px-2 py-0.5 rounded bg-[#f47521]/20 border border-[#f47521]/40 text-[#f47521] text-[10px] font-bold uppercase tracking-wider shrink-0">
              Sponsored Ad
            </span>
            <span className="text-xs font-semibold text-zinc-200 truncate">
              {titleText}
            </span>
          </div>

          <button
            type="button"
            disabled={secondsLeft > 0}
            data-tv-autofocus="true"
            onClick={handleClose}
            className={`min-h-[36px] px-3.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
              secondsLeft > 0
                ? 'bg-zinc-900 text-zinc-400 border border-zinc-800 cursor-not-allowed'
                : 'bg-[#f47521] hover:bg-[#ff8638] text-black'
            }`}
          >
            {secondsLeft > 0 ? (
              <span className="tabular-nums">Skip in {secondsLeft}s</span>
            ) : (
              <>
                <X className="w-3.5 h-3.5" />
                <span>Skip Ad</span>
              </>
            )}
          </button>
        </div>

        <div className="bg-black flex items-center justify-center min-h-[240px] max-h-[65dvh] overflow-hidden">
          {mediaUrl && !mediaError ? (
            isVideo ? (
              <video
                src={mediaUrl}
                autoPlay
                muted
                playsInline
                controls={false}
                onError={() => setMediaError(true)}
                onEnded={handleClose}
                className="w-full max-h-[60dvh] object-contain"
              />
            ) : (
              <img
                src={mediaUrl}
                alt={titleText}
                referrerPolicy="no-referrer"
                onError={() => setMediaError(true)}
                className="w-full max-h-[60dvh] object-contain"
              />
            )
          ) : adsterraFrameUrl ? (
            <div className="w-full p-4 flex items-center justify-center overflow-x-auto">
              <iframe
                title="Sponsored Adsterra placement"
                src={adsterraFrameUrl}
                sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation"
                referrerPolicy="no-referrer"
                style={{
                  width: `${Math.max(160, Math.min(600, activeAd.config.adsterraBannerWidth || 300))}px`,
                  height: `${Math.max(50, Math.min(300, activeAd.config.adsterraBannerHeight || 250))}px`,
                  maxWidth: '100%',
                }}
                className="border-0 bg-transparent block"
              />
            </div>
          ) : adSenseClient && activeAd.config.interstitialAdUnitId ? (
            <div className="w-full p-4">
              <ins
                ref={adSenseRef}
                className="adsbygoogle"
                style={{ display: 'block', minHeight: '240px' }}
                data-ad-client={adSenseClient}
                data-ad-slot={activeAd.config.interstitialAdUnitId.trim()}
                data-ad-format="auto"
                data-full-width-responsive="true"
              />
            </div>
          ) : (
            <div className="p-8 text-center space-y-2">
              <Megaphone className="w-8 h-8 text-[#f47521] mx-auto" />
              <p className="text-sm font-bold text-white">{titleText}</p>
              <p className="text-xs text-zinc-400">
                Sponsored placement · BURG Streaming
              </p>
            </div>
          )}
        </div>

        {clickUrl && (
          <div className="px-4 py-3 border-t border-zinc-800/80 flex items-center justify-end gap-3 bg-[#0f1014]">
            <a
              href={clickUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[40px] px-4 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
            >
              <span>Learn More</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
