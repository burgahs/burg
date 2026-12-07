import { type FormEvent, useEffect, useState } from 'react';
import {
  Check,
  Crown,
  Download,
  Heart,
  Megaphone,
  Plus,
  Settings,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEVELOPER_ADMIN_EMAIL,
  isCurrentUserDeveloperAdmin,
  isDeveloperGoogleUser,
} from '@/src/firebase';
import {
  ADS_CONFIG_EVENT,
  DEFAULT_ADS_CONTROL_CONFIG,
  getAdsControlConfig,
  parseAdsterraSnippet,
  saveAdsControlConfig,
  syncAdsConfigFromCloud,
  type AdsControlConfig,
} from '@/src/services/ads';
import {
  DEFAULT_DONATION_CONFIG,
  DONATION_CONFIG_EVENT,
  getDonationConfig,
  saveDonationConfig,
  syncDonationConfigFromCloud,
  type DonationConfig,
} from '@/src/services/donation';
import {
  APP_UPDATE_EVENT,
  CURRENT_APP_VERSION,
  DEFAULT_APP_UPDATE_CONFIG,
  getLocalAppUpdateConfig,
  saveAppUpdateConfig,
  syncAppUpdateConfigFromCloud,
  type AppUpdateControlConfig,
} from '@/src/services/appUpdate';
import {
  SERVER_SETTINGS_EVENT,
  addCustomLink,
  getEnabledServerIds,
  getServersList,
  removeCustomLink,
  setEnabledServerIds,
  syncAdminServersFromCloud,
  type ServerConfig,
  type ServerId,
} from '@/src/services/servers.js';
import type { GoogleUserAccount } from '@/src/types';

interface AdminPanelModalProps {
  googleUser?: GoogleUserAccount | null;
  isOpen?: boolean;
  onClose?: () => void;
  hideTriggerButton?: boolean;
  onShowToast?: (msg: string) => void;
}

export function AdminPanelModal({
  googleUser,
  isOpen: controlledOpen,
  onClose,
  hideTriggerButton = false,
  onShowToast,
}: AdminPanelModalProps) {
  const isDeveloperAdmin =
    isCurrentUserDeveloperAdmin() &&
    (googleUser === undefined || isDeveloperGoogleUser(googleUser));

  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = typeof controlledOpen === 'boolean';
  const isOpen = isDeveloperAdmin && (isControlled ? controlledOpen : internalOpen);

  const [newServerName, setNewServerName] = useState('');
  const [newServerUrl, setNewServerUrl] = useState('');
  const [formFeedback, setFormFeedback] = useState<{
    type: 'error' | 'success';
    text: string;
  } | null>(null);

  const [serverList, setServerList] = useState<ServerConfig[]>(() => getServersList());
  const [enabledIds, setEnabledIds] = useState<ServerId[]>(() => getEnabledServerIds());

  // Dedicated Ads Control state (strictly OFF and empty by default)
  const [adsConfig, setAdsConfig] = useState<AdsControlConfig>(() => getAdsControlConfig());
  const [adsterraSnippet, setAdsterraSnippet] = useState('');
  const [isSavingAds, setIsSavingAds] = useState(false);
  const [adsFeedback, setAdsFeedback] = useState<{
    type: 'error' | 'success';
    text: string;
  } | null>(null);

  // Dedicated Donation Control state (UPI ID / PayPal / HTTPS link synced to Firestore)
  const [donationConfig, setDonationConfig] = useState<DonationConfig>(() => getDonationConfig());
  const [isSavingDonation, setIsSavingDonation] = useState(false);
  const [donationFeedback, setDonationFeedback] = useState<{
    type: 'error' | 'success';
    text: string;
  } | null>(null);

  // Dedicated App Update Release Control state
  const [updateConfig, setUpdateConfig] = useState<AppUpdateControlConfig>(() =>
    getLocalAppUpdateConfig()
  );
  const [isSavingUpdate, setIsSavingUpdate] = useState(false);
  const [updateFeedback, setUpdateFeedback] = useState<{
    type: 'error' | 'success';
    text: string;
  } | null>(null);

  useEffect(() => {
    const syncServers = () => {
      setServerList(getServersList());
      setEnabledIds(getEnabledServerIds());
    };
    const syncAds = () => {
      setAdsConfig(getAdsControlConfig());
    };
    const syncDonation = () => {
      setDonationConfig(getDonationConfig());
    };
    const syncAppUpdate = () => {
      setUpdateConfig(getLocalAppUpdateConfig());
    };
    window.addEventListener(SERVER_SETTINGS_EVENT, syncServers);
    window.addEventListener(ADS_CONFIG_EVENT, syncAds);
    window.addEventListener(DONATION_CONFIG_EVENT, syncDonation);
    window.addEventListener(APP_UPDATE_EVENT, syncAppUpdate);
    return () => {
      window.removeEventListener(SERVER_SETTINGS_EVENT, syncServers);
      window.removeEventListener(ADS_CONFIG_EVENT, syncAds);
      window.removeEventListener(DONATION_CONFIG_EVENT, syncDonation);
      window.removeEventListener(APP_UPDATE_EVENT, syncAppUpdate);
    };
  }, []);

  useEffect(() => {
    if (!isOpen || !isDeveloperAdmin) return;
    setFormFeedback(null);
    setAdsFeedback(null);
    setDonationFeedback(null);
    setUpdateFeedback(null);
    setServerList(getServersList());
    setEnabledIds(getEnabledServerIds());
    setAdsConfig(getAdsControlConfig());
    setDonationConfig(getDonationConfig());
    setUpdateConfig(getLocalAppUpdateConfig());
    void syncAdminServersFromCloud().then((updated) => {
      setServerList(updated);
      setEnabledIds(getEnabledServerIds());
    });
    void syncAdsConfigFromCloud().then((updatedAds) => {
      setAdsConfig(updatedAds);
    });
    void syncDonationConfigFromCloud().then((updatedDonation) => {
      setDonationConfig(updatedDonation);
    });
    void syncAppUpdateConfigFromCloud().then((updatedRelease) => {
      setUpdateConfig(updatedRelease);
    });
  }, [isOpen, isDeveloperAdmin]);

  const handleCloseAdmin = () => {
    setFormFeedback(null);
    setAdsFeedback(null);
    setDonationFeedback(null);
    if (isControlled) {
      onClose?.();
    } else {
      setInternalOpen(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleCloseAdmin();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen]);

  // Completely hide trigger button and modal DOM unless verified developer Google account is signed in
  if (!isDeveloperAdmin) {
    return null;
  }

  const handleOpenAdmin = () => {
    setFormFeedback(null);
    setAdsFeedback(null);
    setServerList(getServersList());
    setEnabledIds(getEnabledServerIds());
    setAdsConfig(getAdsControlConfig());
    setInternalOpen(true);
  };

  const handleAddServer = (e: FormEvent) => {
    e.preventDefault();
    const cleanName = newServerName.trim();
    const cleanUrl = newServerUrl.trim();
    if (!cleanName || !cleanUrl) {
      setFormFeedback({ type: 'error', text: 'Please fill in both fields.' });
      return;
    }
    try {
      const updated = addCustomLink(cleanName, cleanUrl);
      setServerList(updated);
      setEnabledIds(getEnabledServerIds());
      setNewServerName('');
      setNewServerUrl('');
      setFormFeedback({ type: 'success', text: 'Server added successfully' });
      onShowToast?.('Server added successfully');
    } catch (err) {
      setFormFeedback({
        type: 'error',
        text: (err as Error)?.message || 'Failed to add server',
      });
    }
  };

  const handleDeleteServer = (srv: ServerConfig) => {
    try {
      if (srv.isCustom) {
        const updated = removeCustomLink(srv.id);
        setServerList(updated);
        setEnabledIds(getEnabledServerIds());
        setFormFeedback({ type: 'success', text: `${srv.name} deleted` });
        onShowToast?.(`${srv.name} removed`);
        return;
      }

      const remainingEnabled = enabledIds.filter((id) => id !== srv.id);
      if (remainingEnabled.length === 0) {
        setFormFeedback({
          type: 'error',
          text: 'At least one server must remain active',
        });
        return;
      }
      const nextEnabled = setEnabledServerIds(remainingEnabled);
      setEnabledIds(nextEnabled);
      setFormFeedback({ type: 'success', text: `${srv.name} disabled` });
    } catch (err) {
      setFormFeedback({
        type: 'error',
        text: (err as Error)?.message || 'Action failed',
      });
    }
  };

  const handleSaveAdsControl = async (e: FormEvent) => {
    e.preventDefault();
    setAdsFeedback(null);
    const hasAdsterra = Boolean(
      adsConfig.adsterraEnabled &&
        (adsConfig.adsterraBannerKey.trim() ||
          adsConfig.adsterraNativeScriptUrl.trim() ||
          adsConfig.adsterraDirectLinkUrl.trim() ||
          adsConfig.adsterraSocialBarUrl.trim())
    );
    const hasAdMob = Boolean(
      adsConfig.adMobAppId.trim() &&
        (adsConfig.bannerAdUnitId.trim() || adsConfig.interstitialAdUnitId.trim())
    );
    const hasCustom = Boolean(
      adsConfig.customBannerImageUrl.trim() ||
        adsConfig.customInterstitialMediaUrl.trim() ||
        adsConfig.adTagUrl.trim()
    );
    if (adsConfig.adsEnabled && !hasAdsterra && !hasAdMob && !hasCustom) {
      setAdsFeedback({
        type: 'error',
        text: 'Connect Adsterra, AdMob/AdSense, or a custom partner creative before turning Ads ON.',
      });
      return;
    }
    setIsSavingAds(true);
    try {
      const saved = await saveAdsControlConfig(adsConfig);
      setAdsConfig(saved);
      setAdsFeedback({
        type: 'success',
        text: saved.adsEnabled
          ? 'Ads Control saved & active'
          : 'Ads Control saved (currently OFF)',
      });
      onShowToast?.('Ads Control settings saved');
    } catch (err) {
      setAdsFeedback({
        type: 'error',
        text: (err as Error)?.message || 'Failed to save Ads settings',
      });
    } finally {
      setIsSavingAds(false);
    }
  };

  const handleResetAdsControl = async () => {
    setIsSavingAds(true);
    setAdsFeedback(null);
    try {
      const saved = await saveAdsControlConfig(DEFAULT_ADS_CONTROL_CONFIG);
      setAdsConfig(saved);
      setAdsFeedback({ type: 'success', text: 'Ads Control reset to OFF & cleared' });
      onShowToast?.('Ads Control reset');
    } catch (err) {
      setAdsFeedback({
        type: 'error',
        text: (err as Error)?.message || 'Failed to reset Ads settings',
      });
    } finally {
      setIsSavingAds(false);
    }
  };

  const handleSaveDonationControl = async (e: FormEvent) => {
    e.preventDefault();
    setDonationFeedback(null);
    if (
      donationConfig.enabled &&
      !donationConfig.upiId.trim() &&
      !donationConfig.paypalUsername.trim() &&
      !donationConfig.paymentLinkUrl.trim()
    ) {
      setDonationFeedback({
        type: 'error',
        text: 'Add a UPI ID, PayPal.me username, or payment URL before enabling donations.',
      });
      return;
    }
    setIsSavingDonation(true);
    try {
      const saved = await saveDonationConfig(donationConfig);
      setDonationConfig(saved);
      setDonationFeedback({
        type: 'success',
        text: saved.enabled ? 'Donation settings saved & active' : 'Donation settings saved (hidden)',
      });
      onShowToast?.('Donation settings saved');
    } catch (err) {
      setDonationFeedback({
        type: 'error',
        text: (err as Error)?.message || 'Failed to save Donation settings',
      });
    } finally {
      setIsSavingDonation(false);
    }
  };

  const handleResetDonationControl = async () => {
    setIsSavingDonation(true);
    setDonationFeedback(null);
    try {
      const saved = await saveDonationConfig(DEFAULT_DONATION_CONFIG);
      setDonationConfig(saved);
      setDonationFeedback({ type: 'success', text: 'Donation settings reset' });
      onShowToast?.('Donation settings reset');
    } catch (err) {
      setDonationFeedback({
        type: 'error',
        text: (err as Error)?.message || 'Failed to reset Donation settings',
      });
    } finally {
      setIsSavingDonation(false);
    }
  };

  const handleSaveUpdateControl = async (e: FormEvent) => {
    e.preventDefault();
    setUpdateFeedback(null);
    const cleanVer = updateConfig.latestVersion.trim();
    if (!/^\d+\.\d+\.\d+$/.test(cleanVer)) {
      setUpdateFeedback({
        type: 'error',
        text: 'Enter a valid semantic version like 2.4.1 or 2.5.0.',
      });
      return;
    }
    const cleanUrl = updateConfig.apkDownloadUrl.trim();
    if (cleanUrl && !cleanUrl.startsWith('/api/download/') && !cleanUrl.startsWith('https://')) {
      setUpdateFeedback({
        type: 'error',
        text: 'Download URL must start with https:// or leave blank for built-in Universal APK.',
      });
      return;
    }
    setIsSavingUpdate(true);
    try {
      const saved = await saveAppUpdateConfig({
        ...updateConfig,
        latestVersion: cleanVer,
      });
      setUpdateConfig(saved);
      setUpdateFeedback({
        type: 'success',
        text: saved.enabled
          ? `App update v${saved.latestVersion} published to users`
          : 'App update broadcast saved (currently OFF)',
      });
      onShowToast?.('App update config saved');
    } catch (err) {
      setUpdateFeedback({
        type: 'error',
        text: (err as Error)?.message || 'Failed to save app update config',
      });
    } finally {
      setIsSavingUpdate(false);
    }
  };

  const handleResetUpdateControl = async () => {
    setIsSavingUpdate(true);
    setUpdateFeedback(null);
    try {
      const saved = await saveAppUpdateConfig(DEFAULT_APP_UPDATE_CONFIG);
      setUpdateConfig(saved);
      setUpdateFeedback({
        type: 'success',
        text: `App update broadcast reset to v${CURRENT_APP_VERSION} (OFF)`,
      });
      onShowToast?.('App update config reset');
    } catch (err) {
      setUpdateFeedback({
        type: 'error',
        text: (err as Error)?.message || 'Failed to reset app update config',
      });
    } finally {
      setIsSavingUpdate(false);
    }
  };

  return (
    <>
      {!hideTriggerButton && (
        <button
          type="button"
          onClick={handleOpenAdmin}
          aria-label="Open Admin Panel"
          className="inline-flex items-center gap-1.5 bg-[#141519] hover:bg-[#1f2027] text-white border border-zinc-800 px-3.5 py-2 rounded-full text-xs font-semibold cursor-pointer transition-colors"
        >
          <Settings className="w-3.5 h-3.5 text-[#f47521]" />
          <span>Admin Panel</span>
        </button>
      )}

      {isOpen && (
        <div
          id="adminPanel"
          role="dialog"
          aria-modal="true"
          aria-label="Admin Panel"
          data-tv-handles-back="true"
          className="fixed inset-0 z-[110] bg-[#09090b]/98 text-white overflow-y-auto px-4 py-4"
        >
          <div className="w-full max-w-[460px] mx-auto pb-12">
            <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-zinc-800/90">
              <h2 className="text-lg font-extrabold tracking-tight flex items-center gap-2 text-white">
                <Crown className="w-4 h-4 text-[#f47521]" />
                <span>Admin Panel</span>
              </h2>
              <button
                type="button"
                onClick={handleCloseAdmin}
                aria-label="Close Admin Panel"
                className="w-9 h-9 rounded-full bg-[#18191e] hover:bg-zinc-800 border border-zinc-800 text-white flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-4 bg-[#141519] border border-zinc-800/80 rounded-xl p-3 flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-full bg-[#f47521]/15 flex items-center justify-center text-[#f47521] shrink-0">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-white">Developer Access Verified</p>
                <p className="text-[11px] text-zinc-400 truncate">
                  {googleUser?.email || DEVELOPER_ADMIN_EMAIL} · Google Authenticated
                </p>
              </div>
            </div>

            <div id="adminControls" className="mt-5 space-y-6">
              {/* Dedicated Ads Control Section (Only visible in Developer Admin Panel) */}
              <section
                id="adminAdsControl"
                aria-labelledby="ads-control-heading"
                className="bg-[#141519] border border-zinc-800/90 rounded-2xl p-4 space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Megaphone className="w-4 h-4 text-[#f47521]" />
                    <h3
                      id="ads-control-heading"
                      className="text-sm font-extrabold text-white tracking-tight"
                    >
                      Ads Control
                    </h3>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                      adsConfig.adsEnabled
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                        : 'bg-zinc-800 text-zinc-400 border border-zinc-700/70'
                    }`}
                  >
                    {adsConfig.adsEnabled ? 'ON' : 'OFF'}
                  </span>
                </div>

                <form onSubmit={handleSaveAdsControl} className="space-y-4">
                  {/* 1. Ads ON / OFF - Big Master Switch */}
                  <div className="flex items-center justify-between gap-3 bg-[#0f1014] border border-zinc-800/80 rounded-xl p-3.5">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white">Ads ON / OFF</p>
                      <p className="text-[11px] text-zinc-400">
                        Web-only ads master switch (Android APK is always 100% ad-free)
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={adsConfig.adsEnabled}
                      aria-label="Ads ON / OFF"
                      onClick={() => {
                        setAdsConfig((prev) => ({ ...prev, adsEnabled: !prev.adsEnabled }));
                        setAdsFeedback(null);
                      }}
                      className={`relative w-16 h-9 rounded-full transition-colors cursor-pointer shrink-0 flex items-center px-1 ${
                        adsConfig.adsEnabled
                          ? 'bg-[#f47521]'
                          : 'bg-zinc-800 border border-zinc-700'
                      }`}
                    >
                      <span
                        className={`w-7 h-7 rounded-full bg-white shadow-md transition-transform ${
                          adsConfig.adsEnabled ? 'translate-x-7' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>

                  {/* 2. AdMob App ID / Google AdSense Publisher ID */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="adMobAppIdInput"
                      className="block text-xs font-semibold text-zinc-300"
                    >
                      AdMob App ID or AdSense Publisher ID
                    </label>
                    <input
                      id="adMobAppIdInput"
                      type="text"
                      value={adsConfig.adMobAppId}
                      onChange={(e) => {
                        setAdsConfig((prev) => ({ ...prev, adMobAppId: e.target.value }));
                        setAdsFeedback(null);
                      }}
                      placeholder="ca-app-pub-... (Android) or ca-pub-... (Web/TV)"
                      autoComplete="off"
                      className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                    />
                  </div>

                  {/* 3. Banner Ad ID / AdSense Slot ID */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="bannerAdIdInput"
                      className="block text-xs font-semibold text-zinc-300"
                    >
                      Banner Ad Unit / Slot ID
                    </label>
                    <input
                      id="bannerAdIdInput"
                      type="text"
                      value={adsConfig.bannerAdUnitId}
                      onChange={(e) => {
                        setAdsConfig((prev) => ({ ...prev, bannerAdUnitId: e.target.value }));
                        setAdsFeedback(null);
                      }}
                      placeholder="ca-app-pub-.../123456 or AdSense Slot ID"
                      autoComplete="off"
                      className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                    />
                  </div>

                  {/* 4. Interstitial Ad ID */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="interstitialAdIdInput"
                      className="block text-xs font-semibold text-zinc-300"
                    >
                      Interstitial Ad Unit / Slot ID
                    </label>
                    <input
                      id="interstitialAdIdInput"
                      type="text"
                      value={adsConfig.interstitialAdUnitId}
                      onChange={(e) => {
                        setAdsConfig((prev) => ({
                          ...prev,
                          interstitialAdUnitId: e.target.value,
                        }));
                        setAdsFeedback(null);
                      }}
                      placeholder="ca-app-pub-.../654321 or Interstitial Slot ID"
                      autoComplete="off"
                      className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                    />
                  </div>

                  {/* Direct Sponsor / Web / Windows / TV Banner & Pre-Roll Creatives */}
                  <div className="pt-2 border-t border-zinc-800/80 space-y-3">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                      Web, Windows &amp; TV Sponsor Creatives
                    </p>
                    <div className="space-y-1.5">
                      <label htmlFor="customBannerTitleInput" className="block text-xs font-semibold text-zinc-300">
                        Banner Sponsor Headline
                      </label>
                      <input
                        id="customBannerTitleInput"
                        type="text"
                        value={adsConfig.customBannerTitle}
                        onChange={(e) => {
                          setAdsConfig((prev) => ({ ...prev, customBannerTitle: e.target.value }));
                          setAdsFeedback(null);
                        }}
                        placeholder="e.g. Sponsor Name or Campaign Title"
                        className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs text-white placeholder:text-zinc-600 focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="customBannerImgInput" className="block text-xs font-semibold text-zinc-300">
                        Banner Image URL (HTTPS)
                      </label>
                      <input
                        id="customBannerImgInput"
                        type="url"
                        value={adsConfig.customBannerImageUrl}
                        onChange={(e) => {
                          setAdsConfig((prev) => ({ ...prev, customBannerImageUrl: e.target.value }));
                          setAdsFeedback(null);
                        }}
                        placeholder="https://example.com/banner-728x90.jpg"
                        className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="customBannerClickInput" className="block text-xs font-semibold text-zinc-300">
                        Banner Click URL (HTTPS)
                      </label>
                      <input
                        id="customBannerClickInput"
                        type="url"
                        value={adsConfig.customBannerClickUrl}
                        onChange={(e) => {
                          setAdsConfig((prev) => ({ ...prev, customBannerClickUrl: e.target.value }));
                          setAdsFeedback(null);
                        }}
                        placeholder="https://sponsor-landing-page.com"
                        className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="customInterstitialMediaInput" className="block text-xs font-semibold text-zinc-300">
                        Interstitial / Pre-Roll Video or Image URL (MP4 / JPG / PNG)
                      </label>
                      <input
                        id="customInterstitialMediaInput"
                        type="url"
                        value={adsConfig.customInterstitialMediaUrl}
                        onChange={(e) => {
                          setAdsConfig((prev) => ({ ...prev, customInterstitialMediaUrl: e.target.value }));
                          setAdsFeedback(null);
                        }}
                        placeholder="https://example.com/preroll.mp4 or promo.png"
                        className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="customInterstitialClickInput" className="block text-xs font-semibold text-zinc-300">
                        Interstitial Click URL (HTTPS)
                      </label>
                      <input
                        id="customInterstitialClickInput"
                        type="url"
                        value={adsConfig.customInterstitialClickUrl}
                        onChange={(e) => {
                          setAdsConfig((prev) => ({ ...prev, customInterstitialClickUrl: e.target.value }));
                          setAdsFeedback(null);
                        }}
                        placeholder="https://sponsor-offer.com"
                        className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="adTagUrlInput" className="block text-xs font-semibold text-zinc-300">
                        Partner Ad Frame URL (Optional Safe Iframe)
                      </label>
                      <input
                        id="adTagUrlInput"
                        type="url"
                        value={adsConfig.adTagUrl}
                        onChange={(e) => {
                          setAdsConfig((prev) => ({ ...prev, adTagUrl: e.target.value }));
                          setAdsFeedback(null);
                        }}
                        placeholder="https://ad-network-frame.example/slot"
                        className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Adsterra Ad Network Configuration */}
                  <div className="pt-3 border-t border-zinc-800/80 space-y-3">
                    <div className="flex items-center justify-between gap-3 bg-[#0f1014] border border-zinc-800/80 rounded-xl p-3">
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-white">Connect Adsterra Network</p>
                        <p className="text-[11px] text-zinc-400">
                          Banner, Native Banner, Direct Smartlink &amp; Social Bar (Web-only)
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={adsConfig.adsterraEnabled}
                        aria-label="Enable Adsterra Network"
                        onClick={() => {
                          setAdsConfig((prev) => ({
                            ...prev,
                            adsterraEnabled: !prev.adsterraEnabled,
                          }));
                          setAdsFeedback(null);
                        }}
                        className={`relative w-12 h-6 rounded-full transition-colors cursor-pointer shrink-0 flex items-center px-0.5 ${
                          adsConfig.adsterraEnabled
                            ? 'bg-[#f47521]'
                            : 'bg-zinc-800 border border-zinc-700'
                        }`}
                      >
                        <span
                          className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
                            adsConfig.adsterraEnabled ? 'translate-x-6' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    <div className="space-y-1.5 bg-[#0f1014] border border-zinc-800/80 rounded-xl p-3">
                      <label htmlFor="adsterraSnippetInput" className="block text-xs font-semibold text-zinc-300">
                        Quick Import: Paste Any Adsterra Embed Code or URL
                      </label>
                      <textarea
                        id="adsterraSnippetInput"
                        rows={2}
                        value={adsterraSnippet}
                        onChange={(e) => setAdsterraSnippet(e.target.value)}
                        placeholder="Paste Adsterra atOptions Banner code, Native Banner snippet, Social Bar script, or Direct Link URL..."
                        className="w-full p-2.5 rounded-xl bg-[#141519] border border-zinc-800 focus:border-[#f47521] text-[11px] font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] text-zinc-500">
                          Auto-extracts key, host, dimensions &amp; container ID safely.
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            const parsed = parseAdsterraSnippet(adsterraSnippet);
                            if (parsed.kind === 'unknown') {
                              setAdsFeedback({
                                type: 'error',
                                text: 'Could not recognize Adsterra snippet. Enter fields manually below.',
                              });
                              return;
                            }
                            setAdsConfig((prev) => ({
                              ...prev,
                              adsterraEnabled: true,
                              ...(parsed.bannerKey ? { adsterraBannerKey: parsed.bannerKey } : {}),
                              ...(parsed.bannerHost ? { adsterraBannerHost: parsed.bannerHost } : {}),
                              ...(parsed.bannerWidth ? { adsterraBannerWidth: parsed.bannerWidth } : {}),
                              ...(parsed.bannerHeight ? { adsterraBannerHeight: parsed.bannerHeight } : {}),
                              ...(parsed.nativeScriptUrl
                                ? { adsterraNativeScriptUrl: parsed.nativeScriptUrl }
                                : {}),
                              ...(parsed.nativeContainerId
                                ? { adsterraNativeContainerId: parsed.nativeContainerId }
                                : {}),
                              ...(parsed.socialBarUrl ? { adsterraSocialBarUrl: parsed.socialBarUrl } : {}),
                              ...(parsed.directLinkUrl
                                ? { adsterraDirectLinkUrl: parsed.directLinkUrl }
                                : {}),
                            }));
                            setAdsterraSnippet('');
                            setAdsFeedback({
                              type: 'success',
                              text: `Imported Adsterra ${parsed.kind} placement — click Save Ads Settings to publish.`,
                            });
                          }}
                          className="min-h-[32px] px-3 rounded-lg bg-[#f47521]/20 hover:bg-[#f47521]/30 border border-[#f47521]/40 text-[11px] font-bold text-[#f47521] cursor-pointer shrink-0"
                        >
                          Parse &amp; Fill
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <label htmlFor="adsterraKeyInput" className="block text-xs font-semibold text-zinc-300">
                          Adsterra Banner Key (atOptions.key)
                        </label>
                        <input
                          id="adsterraKeyInput"
                          type="text"
                          value={adsConfig.adsterraBannerKey}
                          onChange={(e) => {
                            setAdsConfig((prev) => ({
                              ...prev,
                              adsterraBannerKey: e.target.value,
                            }));
                            setAdsFeedback(null);
                          }}
                          placeholder="32-char Adsterra zone key"
                          autoComplete="off"
                          className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                        />
                      </div>
                      <div className="space-y-1">
                        <label htmlFor="adsterraHostInput" className="block text-xs font-semibold text-zinc-300">
                          Adsterra Script Host
                        </label>
                        <input
                          id="adsterraHostInput"
                          type="text"
                          value={adsConfig.adsterraBannerHost}
                          onChange={(e) => {
                            setAdsConfig((prev) => ({
                              ...prev,
                              adsterraBannerHost: e.target.value,
                            }));
                            setAdsFeedback(null);
                          }}
                          placeholder="www.highperformanceformat.com"
                          autoComplete="off"
                          className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="space-y-1">
                        <label htmlFor="adsterraWInput" className="block text-[11px] font-semibold text-zinc-400">
                          Width (px)
                        </label>
                        <input
                          id="adsterraWInput"
                          type="number"
                          min={160}
                          max={1200}
                          value={adsConfig.adsterraBannerWidth}
                          onChange={(e) =>
                            setAdsConfig((prev) => ({
                              ...prev,
                              adsterraBannerWidth: Number(e.target.value) || 728,
                            }))
                          }
                          className="w-full p-2 rounded-xl bg-[#0f1014] border border-zinc-800 text-xs font-mono text-white"
                        />
                      </div>
                      <div className="space-y-1">
                        <label htmlFor="adsterraHInput" className="block text-[11px] font-semibold text-zinc-400">
                          Height (px)
                        </label>
                        <input
                          id="adsterraHInput"
                          type="number"
                          min={50}
                          max={600}
                          value={adsConfig.adsterraBannerHeight}
                          onChange={(e) =>
                            setAdsConfig((prev) => ({
                              ...prev,
                              adsterraBannerHeight: Number(e.target.value) || 90,
                            }))
                          }
                          className="w-full p-2 rounded-xl bg-[#0f1014] border border-zinc-800 text-xs font-mono text-white"
                        />
                      </div>
                      <div className="col-span-2 flex items-end gap-1.5">
                        {[
                          { label: '728×90', w: 728, h: 90 },
                          { label: '320×50', w: 320, h: 50 },
                          { label: '300×250', w: 300, h: 250 },
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() =>
                              setAdsConfig((prev) => ({
                                ...prev,
                                adsterraBannerWidth: preset.w,
                                adsterraBannerHeight: preset.h,
                              }))
                            }
                            className={`flex-1 min-h-[34px] rounded-xl text-[11px] font-bold border cursor-pointer ${
                              adsConfig.adsterraBannerWidth === preset.w &&
                              adsConfig.adsterraBannerHeight === preset.h
                                ? 'bg-[#f47521] text-black border-[#f47521]'
                                : 'bg-[#0f1014] text-zinc-300 border-zinc-800 hover:border-zinc-700'
                            }`}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <label htmlFor="adsterraNativeScriptInput" className="block text-xs font-semibold text-zinc-300">
                          Native Banner Script (.js HTTPS)
                        </label>
                        <input
                          id="adsterraNativeScriptInput"
                          type="url"
                          value={adsConfig.adsterraNativeScriptUrl}
                          onChange={(e) => {
                            setAdsConfig((prev) => ({
                              ...prev,
                              adsterraNativeScriptUrl: e.target.value,
                            }));
                            setAdsFeedback(null);
                          }}
                          placeholder="https://pl.../invoke.js"
                          className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                        />
                      </div>
                      <div className="space-y-1">
                        <label htmlFor="adsterraNativeIdInput" className="block text-xs font-semibold text-zinc-300">
                          Native Container ID
                        </label>
                        <input
                          id="adsterraNativeIdInput"
                          type="text"
                          value={adsConfig.adsterraNativeContainerId}
                          onChange={(e) => {
                            setAdsConfig((prev) => ({
                              ...prev,
                              adsterraNativeContainerId: e.target.value,
                            }));
                            setAdsFeedback(null);
                          }}
                          placeholder="container-xxxxxxxxxxxxxxxx"
                          className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <label htmlFor="adsterraDirectInput" className="block text-xs font-semibold text-zinc-300">
                          Adsterra Direct / Smartlink URL
                        </label>
                        <input
                          id="adsterraDirectInput"
                          type="url"
                          value={adsConfig.adsterraDirectLinkUrl}
                          onChange={(e) => {
                            setAdsConfig((prev) => ({
                              ...prev,
                              adsterraDirectLinkUrl: e.target.value,
                            }));
                            setAdsFeedback(null);
                          }}
                          placeholder="https://www.effectivegatecpm.com/..."
                          className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                        />
                      </div>
                      <div className="space-y-1">
                        <label htmlFor="adsterraSocialInput" className="block text-xs font-semibold text-zinc-300">
                          Social Bar Script URL (.js HTTPS, Optional)
                        </label>
                        <input
                          id="adsterraSocialInput"
                          type="url"
                          value={adsConfig.adsterraSocialBarUrl}
                          onChange={(e) => {
                            setAdsConfig((prev) => ({
                              ...prev,
                              adsterraSocialBarUrl: e.target.value,
                            }));
                            setAdsFeedback(null);
                          }}
                          placeholder="https://pl.../social-bar.js"
                          className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  {/* 5. Kahan Ad Dikhana Hai - Home, Player, Search */}
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-zinc-300">
                      Where to Show Ads
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { key: 'showOnHome', label: 'Home' },
                          { key: 'showOnPlayer', label: 'Player' },
                          { key: 'showOnSearch', label: 'Search' },
                        ] as const
                      ).map(({ key, label }) => {
                        const checked = adsConfig[key];
                        return (
                          <div
                            key={key}
                            className="bg-[#0f1014] border border-zinc-800/80 rounded-xl px-2.5 py-2.5 flex flex-col items-center gap-2"
                          >
                            <span className="text-xs font-semibold text-zinc-200">
                              {label}
                            </span>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={checked}
                              aria-label={`Show ads on ${label}`}
                              onClick={() => {
                                setAdsConfig((prev) => ({ ...prev, [key]: !prev[key] }));
                                setAdsFeedback(null);
                              }}
                              className={`relative w-10 h-5 rounded-full transition-colors cursor-pointer flex items-center px-0.5 ${
                                checked ? 'bg-[#f47521]' : 'bg-zinc-800 border border-zinc-700'
                              }`}
                            >
                              <span
                                className={`w-4 h-4 rounded-full bg-white shadow transition-transform ${
                                  checked ? 'translate-x-5' : 'translate-x-0'
                                }`}
                              />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {adsFeedback && (
                    <p
                      className={`text-xs font-semibold ${
                        adsFeedback.type === 'success' ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {adsFeedback.text}
                    </p>
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={isSavingAds}
                      className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#f47521] hover:bg-[#ff8638] text-black text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{isSavingAds ? 'Saving...' : 'Save Ads Settings'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isSavingAds}
                      onClick={handleResetAdsControl}
                      className="min-h-[42px] px-3 rounded-xl bg-[#0f1014] hover:bg-zinc-900 border border-zinc-800 text-xs font-semibold text-zinc-300 cursor-pointer transition-colors disabled:opacity-60"
                    >
                      Reset
                    </button>
                  </div>
                </form>
              </section>

              {/* Dedicated Donation Control Section */}
              <section
                id="adminDonationControl"
                aria-labelledby="donation-control-heading"
                className="bg-[#141519] border border-zinc-800/90 rounded-2xl p-4 space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Heart className="w-4 h-4 text-[#f47521]" />
                    <h3
                      id="donation-control-heading"
                      className="text-sm font-extrabold text-white tracking-tight"
                    >
                      Donation Control
                    </h3>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                      donationConfig.enabled
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                        : 'bg-zinc-800 text-zinc-400 border border-zinc-700/70'
                    }`}
                  >
                    {donationConfig.enabled ? 'ACTIVE' : 'OFF'}
                  </span>
                </div>

                <form onSubmit={handleSaveDonationControl} className="space-y-3.5">
                  <div className="flex items-center justify-between gap-3 bg-[#0f1014] border border-zinc-800/80 rounded-xl p-3.5">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white">Enable Donations</p>
                      <p className="text-[11px] text-zinc-400">
                        Accept UPI QR, PayPal.me &amp; support checkout links
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={donationConfig.enabled}
                      aria-label="Enable Donations"
                      onClick={() => {
                        setDonationConfig((prev) => ({ ...prev, enabled: !prev.enabled }));
                        setDonationFeedback(null);
                      }}
                      className={`relative w-14 h-8 rounded-full transition-colors cursor-pointer shrink-0 flex items-center px-1 ${
                        donationConfig.enabled
                          ? 'bg-[#f47521]'
                          : 'bg-zinc-800 border border-zinc-700'
                      }`}
                    >
                      <span
                        className={`w-6 h-6 rounded-full bg-white shadow-md transition-transform ${
                          donationConfig.enabled ? 'translate-x-6' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label htmlFor="donationTitleInput" className="block text-xs font-semibold text-zinc-300">
                        Title
                      </label>
                      <input
                        id="donationTitleInput"
                        type="text"
                        value={donationConfig.title}
                        onChange={(e) => {
                          setDonationConfig((prev) => ({ ...prev, title: e.target.value }));
                          setDonationFeedback(null);
                        }}
                        placeholder="Support BURG."
                        className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs text-white placeholder:text-zinc-600 focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1">
                      <span className="block text-xs font-semibold text-zinc-300">Default Currency</span>
                      <div className="grid grid-cols-2 gap-1.5">
                        {(['INR', 'USD'] as const).map((curr) => (
                          <button
                            key={curr}
                            type="button"
                            onClick={() => {
                              setDonationConfig((prev) => ({ ...prev, currency: curr }));
                              setDonationFeedback(null);
                            }}
                            className={`h-[38px] rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                              donationConfig.currency === curr
                                ? 'bg-[#f47521] text-black border-[#f47521]'
                                : 'bg-[#0f1014] text-zinc-300 border-zinc-800'
                            }`}
                          >
                            {curr === 'INR' ? '₹ INR' : '$ USD'}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="donationMessageInput" className="block text-xs font-semibold text-zinc-300">
                      Support Message
                    </label>
                    <input
                      id="donationMessageInput"
                      type="text"
                      value={donationConfig.message}
                      onChange={(e) => {
                        setDonationConfig((prev) => ({ ...prev, message: e.target.value }));
                        setDonationFeedback(null);
                      }}
                      placeholder="Help keep fast streams ad-light & servers running smooth."
                      className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs text-white placeholder:text-zinc-600 focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="donationUpiInput" className="block text-xs font-semibold text-zinc-300">
                      UPI ID (Auto-generates live QR &amp; Pay App Link)
                    </label>
                    <input
                      id="donationUpiInput"
                      type="text"
                      value={donationConfig.upiId}
                      onChange={(e) => {
                        setDonationConfig((prev) => ({ ...prev, upiId: e.target.value }));
                        setDonationFeedback(null);
                      }}
                      placeholder="yourname@okaxis"
                      autoComplete="off"
                      className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="donationKofiInput" className="block text-xs font-semibold text-zinc-300">
                      Ko-fi Username or Page (ko-fi.com/yourhandle)
                    </label>
                    <input
                      id="donationKofiInput"
                      type="text"
                      value={donationConfig.kofiUsername}
                      onChange={(e) => {
                        setDonationConfig((prev) => ({ ...prev, kofiUsername: e.target.value }));
                        setDonationFeedback(null);
                      }}
                      placeholder="yourhandle or ko-fi.com/yourhandle"
                      autoComplete="off"
                      className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="donationPaypalInput" className="block text-xs font-semibold text-zinc-300">
                      PayPal.me Username (or URL)
                    </label>
                    <input
                      id="donationPaypalInput"
                      type="text"
                      value={donationConfig.paypalUsername}
                      onChange={(e) => {
                        setDonationConfig((prev) => ({ ...prev, paypalUsername: e.target.value }));
                        setDonationFeedback(null);
                      }}
                      placeholder="yourhandle or paypal.me/yourhandle"
                      autoComplete="off"
                      className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="donationLinkInput" className="block text-xs font-semibold text-zinc-300">
                      Other Checkout URL (Stripe / Razorpay / BuyMeACoffee)
                    </label>
                    <input
                      id="donationLinkInput"
                      type="url"
                      value={donationConfig.paymentLinkUrl}
                      onChange={(e) => {
                        setDonationConfig((prev) => ({ ...prev, paymentLinkUrl: e.target.value }));
                        setDonationFeedback(null);
                      }}
                      placeholder="https://buy.stripe.com/..."
                      autoComplete="off"
                      className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                    />
                  </div>

                  {donationFeedback && (
                    <p
                      className={`text-xs font-semibold ${
                        donationFeedback.type === 'success' ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {donationFeedback.text}
                    </p>
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={isSavingDonation}
                      className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#f47521] hover:bg-[#ff8638] text-black text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{isSavingDonation ? 'Saving...' : 'Save Donation Settings'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isSavingDonation}
                      onClick={handleResetDonationControl}
                      className="min-h-[42px] px-3 rounded-xl bg-[#0f1014] hover:bg-zinc-900 border border-zinc-800 text-xs font-semibold text-zinc-300 cursor-pointer transition-colors disabled:opacity-60"
                    >
                      Reset
                    </button>
                  </div>
                </form>
              </section>

              {/* Dedicated App Update Release Control Section */}
              <section
                id="adminAppUpdateControl"
                aria-labelledby="app-update-control-heading"
                className="bg-[#141519] border border-zinc-800/90 rounded-2xl p-4 space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Download className="w-4 h-4 text-[#f47521]" />
                    <h3
                      id="app-update-control-heading"
                      className="text-sm font-extrabold text-white tracking-tight"
                    >
                      App Update Broadcast
                    </h3>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                      updateConfig.enabled
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                        : 'bg-zinc-800 text-zinc-400 border border-zinc-700/70'
                    }`}
                  >
                    {updateConfig.enabled ? `v${updateConfig.latestVersion}` : 'OFF'}
                  </span>
                </div>

                <form onSubmit={handleSaveUpdateControl} className="space-y-3.5">
                  <div className="flex items-center justify-between gap-3 bg-[#0f1014] border border-zinc-800/80 rounded-xl p-3.5">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white">Broadcast App Update</p>
                      <p className="text-[11px] text-zinc-400">
                        Prompt users on launch &amp; Settings when newer than v{CURRENT_APP_VERSION}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={updateConfig.enabled}
                      aria-label="Broadcast App Update"
                      onClick={() => {
                        setUpdateConfig((prev) => ({ ...prev, enabled: !prev.enabled }));
                        setUpdateFeedback(null);
                      }}
                      className={`relative w-14 h-8 rounded-full transition-colors cursor-pointer shrink-0 flex items-center px-1 ${
                        updateConfig.enabled
                          ? 'bg-[#f47521]'
                          : 'bg-zinc-800 border border-zinc-700'
                      }`}
                    >
                      <span
                        className={`w-6 h-6 rounded-full bg-white shadow-md transition-transform ${
                          updateConfig.enabled ? 'translate-x-6' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label htmlFor="updateVersionInput" className="block text-xs font-semibold text-zinc-300">
                        Target Version
                      </label>
                      <input
                        id="updateVersionInput"
                        type="text"
                        value={updateConfig.latestVersion}
                        onChange={(e) => {
                          setUpdateConfig((prev) => ({ ...prev, latestVersion: e.target.value }));
                          setUpdateFeedback(null);
                        }}
                        placeholder="2.4.1"
                        className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="updateCodeInput" className="block text-xs font-semibold text-zinc-300">
                        Build Code
                      </label>
                      <input
                        id="updateCodeInput"
                        type="number"
                        min={1}
                        max={999999}
                        value={updateConfig.versionCode}
                        onChange={(e) => {
                          setUpdateConfig((prev) => ({
                            ...prev,
                            versionCode: Number(e.target.value) || 240,
                          }));
                          setUpdateFeedback(null);
                        }}
                        placeholder="241"
                        className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="updateNotesInput" className="block text-xs font-semibold text-zinc-300">
                        What&rsquo;s New (Release Notes — one feature per line)
                      </label>
                      <span className="text-[10px] text-zinc-500">Shown in BURG update modal</span>
                    </div>
                    <textarea
                      id="updateNotesInput"
                      rows={3}
                      value={updateConfig.releaseNotes}
                      onChange={(e) => {
                        setUpdateConfig((prev) => ({ ...prev, releaseNotes: e.target.value }));
                        setUpdateFeedback(null);
                      }}
                      placeholder={'- Faster stream switching & stronger source security\n- 40+ anime genres & improved TV remote controls\n- Bug fixes and smoother playback'}
                      className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs text-white placeholder:text-zinc-600 focus:outline-none leading-relaxed"
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="updateApkUrlInput" className="block text-xs font-semibold text-zinc-300">
                      Custom HTTPS APK URL (Optional — leave blank for Universal APK)
                    </label>
                    <input
                      id="updateApkUrlInput"
                      type="text"
                      value={updateConfig.apkDownloadUrl}
                      onChange={(e) => {
                        setUpdateConfig((prev) => ({ ...prev, apkDownloadUrl: e.target.value }));
                        setUpdateFeedback(null);
                      }}
                      placeholder="https://example.com/BURG-v2.4.1.apk"
                      autoComplete="off"
                      className="w-full p-2.5 rounded-xl bg-[#0f1014] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                    />
                  </div>

                  <label className="flex items-center justify-between gap-3 bg-[#0f1014] border border-zinc-800/80 rounded-xl p-3 cursor-pointer">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white">Require Update (Hide Skip for Now)</p>
                      <p className="text-[11px] text-zinc-400">
                        Force update instead of letting users skip on launch
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={updateConfig.forceUpdate}
                      onChange={(e) => {
                        setUpdateConfig((prev) => ({ ...prev, forceUpdate: e.target.checked }));
                        setUpdateFeedback(null);
                      }}
                      className="w-4 h-4 accent-[#f47521]"
                    />
                  </label>

                  {updateFeedback && (
                    <p
                      className={`text-xs font-semibold ${
                        updateFeedback.type === 'success' ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {updateFeedback.text}
                    </p>
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={isSavingUpdate}
                      className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#f47521] hover:bg-[#ff8638] text-black text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{isSavingUpdate ? 'Saving...' : 'Save App Update'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isSavingUpdate}
                      onClick={handleResetUpdateControl}
                      className="min-h-[42px] px-3 rounded-xl bg-[#0f1014] hover:bg-zinc-900 border border-zinc-800 text-xs font-semibold text-zinc-300 cursor-pointer transition-colors disabled:opacity-60"
                    >
                      Reset
                    </button>
                  </div>
                </form>
              </section>

              <form onSubmit={handleAddServer} className="space-y-2.5 pt-2 border-t border-zinc-800/80">
                <h3 className="text-xs font-bold text-white flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5">
                    <Plus className="w-3.5 h-3.5 text-[#f47521]" />
                    <span>Add New Server</span>
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setNewServerName('BURG Server 1');
                        setNewServerUrl('/stream/reanime/{id}/{lang}/{episode}');
                        setFormFeedback(null);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[#141519] hover:bg-[#1f2027] border border-zinc-800 text-[11px] font-semibold text-zinc-200 cursor-pointer"
                    >
                      + BURG Server 1
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNewServerName('BURG Server 2');
                        setNewServerUrl('/stream/hianime/{id}/{lang}/{episode}');
                        setFormFeedback(null);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[#141519] hover:bg-[#1f2027] border border-zinc-800 text-[11px] font-semibold text-zinc-200 cursor-pointer"
                    >
                      + BURG Server 2
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNewServerName('BURG Server 3');
                        setNewServerUrl('/stream/anipm/{id}/{lang}/{episode}');
                        setFormFeedback(null);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[#141519] hover:bg-[#1f2027] border border-zinc-800 text-[11px] font-semibold text-zinc-200 cursor-pointer"
                    >
                      + BURG Server 3
                    </button>
                  </div>
                </h3>
                <input
                  id="newServerName"
                  type="text"
                  value={newServerName}
                  onChange={(e) => {
                    setNewServerName(e.target.value);
                    setFormFeedback(null);
                  }}
                  placeholder="Server name (e.g. Server X)"
                  className="w-full p-2.5 rounded-xl bg-[#141519] border border-zinc-800 focus:border-[#f47521] text-xs text-white placeholder:text-zinc-500 focus:outline-none"
                />
                <input
                  id="newServerUrl"
                  type="text"
                  value={newServerUrl}
                  onChange={(e) => {
                    setNewServerUrl(e.target.value);
                    setFormFeedback(null);
                  }}
                  placeholder="Server URL"
                  className="w-full p-2.5 rounded-xl bg-[#141519] border border-zinc-800 focus:border-[#f47521] text-xs text-white placeholder:text-zinc-500 focus:outline-none"
                />
                {formFeedback && (
                  <p
                    className={`text-xs font-semibold ${
                      formFeedback.type === 'success' ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formFeedback.text}
                  </p>
                )}
                <button
                  type="submit"
                  className="w-full min-h-[42px] p-2.5 rounded-xl bg-[#f47521] hover:bg-[#ff8638] text-black text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Save Server</span>
                </button>
              </form>

              <div>
                <h3 className="text-xs font-bold text-white mb-2 tabular-nums">
                  Servers ({serverList.length})
                </h3>
                <div id="adminServerList" className="space-y-2">
                  {serverList.length === 0 ? (
                    <p className="text-xs text-zinc-400 py-4 text-center bg-[#141519] rounded-xl border border-zinc-800">
                      No servers added yet. Add a new server above.
                    </p>
                  ) : (
                    serverList.map((s) => (
                      <div
                        key={s.id}
                        className="bg-[#141519] border border-zinc-800/80 px-3 py-2.5 rounded-xl flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white truncate">
                            {s.name}
                          </p>
                          <p className="text-[11px] text-zinc-400 truncate">
                            {s.link || s.videoUrl || 'Built-in Server'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteServer(s)}
                          className="min-h-[32px] px-2.5 py-1 rounded-lg bg-rose-600/90 hover:bg-rose-500 text-white text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>{s.isCustom ? 'Delete' : 'Disable'}</span>
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
