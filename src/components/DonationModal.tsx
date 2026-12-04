import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Coffee,
  Copy,
  CreditCard,
  ExternalLink,
  Heart,
  QrCode,
  Settings,
  Smartphone,
  X,
} from 'lucide-react';
import {
  DONATION_CONFIG_EVENT,
  buildKoFiUrl,
  buildPayPalMeUrl,
  buildUpiPaymentUri,
  getDonationConfig,
  hasConfiguredDonationMethod,
  normalizeKoFiHandle,
  sanitizeHttpPaymentUrl,
  syncDonationConfigFromCloud,
  type DonationConfig,
} from '@/src/services/donation';

interface DonationModalProps {
  isDeveloperAdmin?: boolean;
  onOpenAdminPanel?: () => void;
  onClose: () => void;
  onShowToast?: (msg: string) => void;
}

const INR_PRESETS = [50, 100, 250, 500] as const;
const USD_PRESETS = [3, 5, 10, 25] as const;

export function DonationModal({
  isDeveloperAdmin = false,
  onOpenAdminPanel,
  onClose,
  onShowToast,
}: DonationModalProps) {
  const [config, setConfig] = useState<DonationConfig>(() => getDonationConfig());
  const [currency, setCurrency] = useState<'INR' | 'USD'>(() => getDonationConfig().currency);
  const [selectedAmount, setSelectedAmount] = useState<number>(() =>
    getDonationConfig().currency === 'USD' ? 5 : 100
  );
  const [customAmountInput, setCustomAmountInput] = useState('');
  const [upiQrDataUrl, setUpiQrDataUrl] = useState<string>('');
  const [kofiQrDataUrl, setKofiQrDataUrl] = useState<string>('');
  const [showKofiQr, setShowKofiQr] = useState(false);
  const [copiedUpi, setCopiedUpi] = useState(false);

  useEffect(() => {
    const syncLocal = () => {
      const next = getDonationConfig();
      setConfig(next);
      setCurrency(next.currency);
      setSelectedAmount(next.currency === 'USD' ? 5 : 100);
    };
    window.addEventListener(DONATION_CONFIG_EVENT, syncLocal);
    void syncDonationConfigFromCloud().then((cloudCfg) => {
      setConfig(cloudCfg);
      setCurrency(cloudCfg.currency);
      setSelectedAmount(cloudCfg.currency === 'USD' ? 5 : 100);
    });
    return () => window.removeEventListener(DONATION_CONFIG_EVENT, syncLocal);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const effectiveAmount = useMemo(() => {
    const parsedCustom = Number(customAmountInput.trim());
    if (customAmountInput.trim() && Number.isFinite(parsedCustom) && parsedCustom >= 1) {
      return Math.min(100000, Math.round(parsedCustom * 100) / 100);
    }
    return selectedAmount;
  }, [customAmountInput, selectedAmount]);

  const upiUri = useMemo(
    () =>
      config.upiId
        ? buildUpiPaymentUri(
            config.upiId,
            currency === 'INR' ? effectiveAmount : undefined
          )
        : '',
    [config.upiId, currency, effectiveAmount]
  );

  const paypalUrl = useMemo(
    () => buildPayPalMeUrl(config.paypalUsername, effectiveAmount, currency),
    [config.paypalUsername, effectiveAmount, currency]
  );

  const directCheckoutUrl = useMemo(
    () => sanitizeHttpPaymentUrl(config.paymentLinkUrl),
    [config.paymentLinkUrl]
  );

  const kofiUrl = useMemo(() => {
    if (config.kofiUsername) {
      return buildKoFiUrl(config.kofiUsername, effectiveAmount);
    }
    if (directCheckoutUrl && /ko-fi\.com\//i.test(directCheckoutUrl)) {
      return buildKoFiUrl(directCheckoutUrl, effectiveAmount);
    }
    return '';
  }, [config.kofiUsername, directCheckoutUrl, effectiveAmount]);

  const kofiHandleDisplay = useMemo(() => {
    if (config.kofiUsername) return normalizeKoFiHandle(config.kofiUsername);
    if (directCheckoutUrl && /ko-fi\.com\//i.test(directCheckoutUrl)) {
      return normalizeKoFiHandle(directCheckoutUrl);
    }
    return '';
  }, [config.kofiUsername, directCheckoutUrl]);

  const showSeparateDirectCheckout = useMemo(() => {
    if (!directCheckoutUrl) return false;
    if (/ko-fi\.com\//i.test(directCheckoutUrl) && kofiUrl) return false;
    return true;
  }, [directCheckoutUrl, kofiUrl]);

  const hasMethods = hasConfiguredDonationMethod(config);
  const presets = currency === 'USD' ? USD_PRESETS : INR_PRESETS;
  const currencySymbol = currency === 'USD' ? '$' : '₹';

  useEffect(() => {
    let active = true;
    if (!upiUri) {
      setUpiQrDataUrl('');
      return;
    }
    void QRCode.toDataURL(upiUri, {
      width: 220,
      margin: 2,
      color: { dark: '#09090b', light: '#ffffff' },
    })
      .then((url) => {
        if (active) setUpiQrDataUrl(url);
      })
      .catch(() => {
        if (active) setUpiQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [upiUri]);

  useEffect(() => {
    let active = true;
    if (!kofiUrl || !showKofiQr) {
      setKofiQrDataUrl('');
      return;
    }
    void QRCode.toDataURL(kofiUrl, {
      width: 200,
      margin: 2,
      color: { dark: '#09090b', light: '#ffffff' },
    })
      .then((url) => {
        if (active) setKofiQrDataUrl(url);
      })
      .catch(() => {
        if (active) setKofiQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [kofiUrl, showKofiQr]);

  const handleCopyUpi = async () => {
    if (!config.upiId) return;
    try {
      await navigator.clipboard.writeText(config.upiId);
      setCopiedUpi(true);
      onShowToast?.('UPI ID copied');
      window.setTimeout(() => setCopiedUpi(false), 2000);
    } catch {
      onShowToast?.('Copy manually: ' + config.upiId);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Support and Donate to BURG"
      className="fixed inset-0 z-[105] bg-black/88 flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-[460px] bg-[#09090b] border border-zinc-800 rounded-t-3xl sm:rounded-3xl text-white shadow-2xl overflow-hidden max-h-[92dvh] flex flex-col"
      >
        <header className="px-5 py-4 border-b border-zinc-800/80 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-full bg-[#f47521]/15 border border-[#f47521]/40 flex items-center justify-center text-[#f47521] shrink-0">
              <Heart className="w-4 h-4 fill-current" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-base font-extrabold text-white truncate">
                {config.title || 'Support BURG.'}
              </h2>
              <p className="text-[11px] text-zinc-400 truncate">
                100% direct developer support
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Support modal"
            className="w-9 h-9 rounded-full bg-[#18191e] hover:bg-zinc-800 border border-zinc-800 flex items-center justify-center text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="p-5 space-y-5 overflow-y-auto [-webkit-overflow-scrolling:touch]">
          <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
            {config.message}
          </p>

          {!config.enabled ? (
            <div className="bg-[#141519] border border-zinc-800 rounded-2xl p-4 text-center space-y-2.5">
              <p className="text-xs font-semibold text-zinc-300">
                Donations are currently paused.
              </p>
              {isDeveloperAdmin && onOpenAdminPanel && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAdminPanel();
                  }}
                  className="min-h-[38px] px-4 rounded-full bg-[#f47521] text-black text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>Enable in Admin Panel</span>
                </button>
              )}
            </div>
          ) : !hasMethods ? (
            <div className="bg-[#141519] border border-zinc-800 rounded-2xl p-4 text-center space-y-3">
              <p className="text-xs sm:text-sm font-semibold text-zinc-200">
                No payment method is configured yet.
              </p>
              <p className="text-[11px] text-zinc-400">
                {isDeveloperAdmin
                  ? 'Add your real UPI ID, PayPal.me username, or payment checkout URL in Admin Panel → Donation Control.'
                  : 'Support links will appear here as soon as the developer adds a verified payment method.'}
              </p>
              {isDeveloperAdmin && onOpenAdminPanel && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAdminPanel();
                  }}
                  className="min-h-[40px] px-4 rounded-full bg-[#f47521] hover:bg-[#ff8638] text-black text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>Configure Donation in Admin Panel</span>
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Currency & Amount Selection */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-zinc-300">Choose Amount</span>
                  <div className="inline-flex items-center p-0.5 rounded-full bg-[#141519] border border-zinc-800">
                    {(['INR', 'USD'] as const).map((curr) => (
                      <button
                        key={curr}
                        type="button"
                        onClick={() => {
                          setCurrency(curr);
                          setSelectedAmount(curr === 'USD' ? 5 : 100);
                          setCustomAmountInput('');
                        }}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-bold cursor-pointer transition-colors ${
                          currency === curr
                            ? 'bg-[#f47521] text-black'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {curr === 'INR' ? 'INR ₹' : 'USD $'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-2">
                  {presets.map((amt) => {
                    const active = !customAmountInput.trim() && selectedAmount === amt;
                    return (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => {
                          setSelectedAmount(amt);
                          setCustomAmountInput('');
                        }}
                        className={`min-h-[42px] rounded-xl font-mono text-xs sm:text-sm font-bold border transition-colors cursor-pointer tabular-nums ${
                          active
                            ? 'bg-[#f47521] border-[#f47521] text-black'
                            : 'bg-[#141519] border-zinc-800 text-white hover:border-zinc-700'
                        }`}
                      >
                        {currencySymbol}
                        {amt}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2 bg-[#141519] border border-zinc-800 focus-within:border-[#f47521] rounded-xl px-3 py-2">
                  <span className="font-mono text-sm font-bold text-[#f47521]">
                    {currencySymbol}
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    step="1"
                    value={customAmountInput}
                    onChange={(e) => setCustomAmountInput(e.target.value)}
                    placeholder={`Custom amount (default ${currencySymbol}${selectedAmount})`}
                    aria-label="Custom donation amount"
                    className="flex-1 min-w-0 bg-transparent text-xs sm:text-sm text-white placeholder:text-zinc-500 focus:outline-none tabular-nums"
                  />
                </div>
              </div>

              {/* 1. UPI Instant Pay + Dynamic QR Code */}
              {config.upiId && (
                <div className="bg-[#141519] border border-zinc-800/90 rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <QrCode className="w-4 h-4 text-[#f47521] shrink-0" />
                      <span className="text-xs font-bold text-white truncate">
                        UPI Instant Pay {currency === 'INR' ? `(₹${effectiveAmount})` : ''}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyUpi()}
                      className="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] font-semibold text-zinc-200 inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      {copiedUpi ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-400" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy ID</span>
                        </>
                      )}
                    </button>
                  </div>

                  {upiQrDataUrl && (
                    <div className="flex flex-col items-center gap-2 bg-white rounded-2xl p-3">
                      <img
                        src={upiQrDataUrl}
                        alt={`Scan UPI QR to pay ${config.upiId}`}
                        className="w-40 h-40 object-contain block"
                      />
                      <p className="text-[11px] font-mono font-semibold text-zinc-900 truncate max-w-full">
                        {config.upiId}
                      </p>
                    </div>
                  )}

                  <a
                    href={upiUri}
                    className="w-full min-h-[44px] px-4 rounded-xl bg-[#f47521] hover:bg-[#ff8638] text-black text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <Smartphone className="w-4 h-4" />
                    <span>
                      Open UPI App (GPay / PhonePe / Paytm)
                    </span>
                  </a>
                </div>
              )}

              {/* 2. Ko-fi Direct Support Card */}
              {kofiUrl && (
                <div className="bg-[#141519] border border-zinc-800/90 rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Coffee className="w-4 h-4 text-[#29abe0] shrink-0" />
                      <span className="text-xs font-bold text-white truncate">
                        Ko-fi · ko-fi.com/{kofiHandleDisplay}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowKofiQr((q) => !q)}
                      className="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] font-semibold text-zinc-200 inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <QrCode className="w-3 h-3" />
                      <span>{showKofiQr ? 'Hide QR' : 'Scan QR'}</span>
                    </button>
                  </div>

                  {showKofiQr && kofiQrDataUrl && (
                    <div className="flex flex-col items-center gap-2 bg-white rounded-2xl p-3">
                      <img
                        src={kofiQrDataUrl}
                        alt={`Scan QR to open Ko-fi for ${kofiHandleDisplay}`}
                        className="w-36 h-36 object-contain block"
                      />
                      <p className="text-[11px] font-mono font-semibold text-zinc-900 truncate max-w-full">
                        ko-fi.com/{kofiHandleDisplay}
                      </p>
                    </div>
                  )}

                  <a
                    href={kofiUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full min-h-[44px] px-4 rounded-xl bg-[#29abe0] hover:bg-[#3cb9ec] text-slate-950 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <Coffee className="w-4 h-4" />
                    <span>
                      Buy a Coffee on Ko-fi ({currencySymbol}
                      {effectiveAmount})
                    </span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              )}

              {/* 3. PayPal.me Direct Link */}
              {paypalUrl && (
                <a
                  href={paypalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[48px] px-4 rounded-2xl bg-[#141519] hover:bg-[#1b1d24] border border-zinc-800 hover:border-zinc-700 text-white text-xs sm:text-sm font-bold flex items-center justify-between gap-3 transition-colors"
                >
                  <span className="inline-flex items-center gap-2.5 min-w-0">
                    <CreditCard className="w-4 h-4 text-[#38bdf8] shrink-0" />
                    <span className="truncate">
                      Donate {currencySymbol}
                      {effectiveAmount} via PayPal.me/@{config.paypalUsername}
                    </span>
                  </span>
                  <ExternalLink className="w-4 h-4 text-zinc-400 shrink-0" />
                </a>
              )}

              {/* 4. External Checkout Link (Stripe / Razorpay / BuyMeACoffee) */}
              {showSeparateDirectCheckout && (
                <a
                  href={directCheckoutUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[48px] px-4 rounded-2xl bg-[#141519] hover:bg-[#1b1d24] border border-zinc-800 hover:border-zinc-700 text-white text-xs sm:text-sm font-bold flex items-center justify-between gap-3 transition-colors"
                >
                  <span className="inline-flex items-center gap-2.5 min-w-0">
                    <Heart className="w-4 h-4 text-[#f47521] shrink-0" />
                    <span className="truncate">Open Checkout / Support Page</span>
                  </span>
                  <ExternalLink className="w-4 h-4 text-zinc-400 shrink-0" />
                </a>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
