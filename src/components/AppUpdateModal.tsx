import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  HardDriveDownload,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { BURG_LOGO_SRC } from '@/src/components/SplashScreen';
import {
  downloadAndPrepareUpdatePackage,
  requestDeviceUpdatePermissions,
  sanitizeUpdateDownloadUrl,
  triggerApkDownloadFromBlobUrl,
  type DownloadedUpdatePackage,
  type UpdateCheckResult,
  type UpdateDownloadProgress,
} from '@/src/services/appUpdate';
import { isBackRemoteKey } from '@/src/utils/tvNavigation';

function parseWhatsNewHighlights(notes: string): string[] {
  const lines = String(notes || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^[\s•*\-–—]+/, '').trim())
    .filter(Boolean);
  if (lines.length > 1) return lines;
  const single = lines[0] || '';
  if (!single) return [];
  const sentenceSplit = single
    .split(/\s*;\s*|\s*•\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  return sentenceSplit.length > 1 ? sentenceSplit : [single];
}

interface AppUpdateModalProps {
  update: UpdateCheckResult;
  onSkipForNow: (version: string) => void;
  onClose: () => void;
  onShowToast?: (msg: string) => void;
}

type UpdateStep = 'prompt' | 'permissions' | 'downloading' | 'ready' | 'error';

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return 'Universal APK';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function AppUpdateModal({
  update,
  onSkipForNow,
  onClose,
  onShowToast,
}: AppUpdateModalProps) {
  const [step, setStep] = useState<UpdateStep>('prompt');
  const [allowInstallSources, setAllowInstallSources] = useState(true);
  const [allowStorageDownload, setAllowStorageDownload] = useState(true);
  const [permissionNote, setPermissionNote] = useState<string | null>(null);
  const [progress, setProgress] = useState<UpdateDownloadProgress>({
    percent: 0,
    loadedBytes: 0,
    totalBytes: update.apkSizeBytes,
    stage: 'preparing',
  });
  const [downloadedPkg, setDownloadedPkg] = useState<DownloadedUpdatePackage | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (downloadedPkg?.blobUrl) {
        window.setTimeout(() => URL.revokeObjectURL(downloadedPkg.blobUrl!), 15000);
      }
    };
  }, [downloadedPkg?.blobUrl]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isBackRemoteKey(e)) {
        e.preventDefault();
        e.stopPropagation();
        if (step !== 'downloading' && !update.forceUpdate) {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [step, update.forceUpdate, onClose]);

  const handleStartPermissionStep = () => {
    setPermissionNote(null);
    setErrorMessage(null);
    if (update.updateSource === 'service-worker' && update.swWaiting) {
      void handleConfirmPermissionsAndDownload(true);
      return;
    }
    setStep('permissions');
  };

  const handleConfirmPermissionsAndDownload = async (skipChecks = false) => {
    if (!skipChecks && (!allowInstallSources || !allowStorageDownload)) {
      setPermissionNote('Please allow storage download and app update install permission to continue.');
      return;
    }

    setPermissionNote(null);
    setErrorMessage(null);
    setStep('downloading');

    try {
      await requestDeviceUpdatePermissions(true);
      const pkg = await downloadAndPrepareUpdatePackage(update, (p) => {
        setProgress(p);
      });
      setDownloadedPkg(pkg);
      if (pkg.mode === 'pwa-reload') {
        onShowToast?.('Applying latest BURG update...');
        return;
      }
      setStep('ready');
      onShowToast?.(`BURG v${update.latestVersion} downloaded — tap APK to install`);
    } catch (err) {
      setErrorMessage((err as Error)?.message || 'Unable to download update right now.');
      setStep('error');
    }
  };

  const skipVersionKey =
    update.updateSource === 'service-worker'
      ? `${update.currentVersion}-sw`
      : update.latestVersion;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="New Update Available"
      data-tv-handles-back="true"
      onClick={(e) => {
        if (e.target === e.currentTarget && step !== 'downloading' && !update.forceUpdate) {
          onClose();
        }
      }}
      className="fixed inset-0 z-[130] bg-black/80 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#111216] border border-zinc-800 shadow-2xl overflow-hidden text-white">
        {/* Top Accent Strip */}
        <div
          className="h-1.5 w-full"
          style={{
            background:
              'linear-gradient(90deg, var(--burg-accent, #f47521), rgba(var(--burg-accent-rgb, 244, 117, 33), 0.35))',
          }}
        />
        {/* Header */}
        <div
          className="px-5 py-4 border-b border-zinc-800/90 flex items-center justify-between gap-3"
          style={{
            background:
              'linear-gradient(180deg, rgba(var(--burg-accent-rgb, 244, 117, 33), 0.12), transparent)',
          }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative shrink-0">
              <img
                src={BURG_LOGO_SRC}
                alt="BURG"
                referrerPolicy="no-referrer"
                className="w-10 h-10 rounded-xl object-cover object-top border"
                style={{ borderColor: 'rgba(var(--burg-accent-rgb, 244, 117, 33), 0.5)' }}
              />
              <span
                className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full flex items-center justify-center border border-[#111216]"
                style={{
                  backgroundColor: 'var(--burg-accent, #f47521)',
                  color: 'var(--burg-accent-fg, #000000)',
                }}
              >
                {step === 'ready' ? (
                  <CheckCircle2 className="w-3 h-3" />
                ) : step === 'permissions' ? (
                  <ShieldCheck className="w-3 h-3" />
                ) : (
                  <Sparkles className="w-3 h-3" />
                )}
              </span>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-display text-xs font-extrabold tracking-tight" style={{ color: 'var(--burg-accent, #f47521)' }}>
                  BURG<span className="text-white">.</span>
                </span>
                <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-white/10 text-zinc-200">
                  Update
                </span>
              </div>
              <h2 className="text-base font-extrabold text-white leading-tight truncate mt-0.5">
                {step === 'permissions'
                  ? 'Allow Update Permissions'
                  : step === 'downloading'
                    ? update.updateSource === 'service-worker'
                      ? 'Applying Web Update...'
                      : 'Downloading Update...'
                    : step === 'ready'
                      ? 'Update Ready to Install'
                      : step === 'error'
                        ? 'Update Could Not Complete'
                        : 'New BURG Update Available'}
              </h2>
              <p className="text-xs text-zinc-400 font-mono tabular-nums mt-0.5">
                v{update.currentVersion} → v{update.latestVersion}
                {update.apkSizeBytes ? ` · ${formatBytes(update.apkSizeBytes)}` : ''}
              </p>
            </div>
          </div>

          {step !== 'downloading' && !update.forceUpdate && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close update dialog"
              className="w-8 h-8 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {step === 'prompt' && (
            <>
              <div
                className="rounded-2xl bg-[#0b0c10] border p-4 space-y-2.5"
                style={{ borderColor: 'rgba(var(--burg-accent-rgb, 244, 117, 33), 0.35)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <p
                    className="text-[11px] font-extrabold uppercase tracking-wider inline-flex items-center gap-1.5"
                    style={{ color: 'var(--burg-accent, #f47521)' }}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>What&rsquo;s New in BURG v{update.latestVersion}</span>
                  </p>
                  <span className="text-[10px] font-mono text-zinc-400">
                    Build #{update.latestVersionCode}
                  </span>
                </div>
                <ul className="space-y-1.5">
                  {parseWhatsNewHighlights(update.releaseNotes).map((point, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-2 text-xs sm:text-[13px] text-zinc-200 leading-relaxed"
                    >
                      <span
                        className="mt-1.5 w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: 'var(--burg-accent, #f47521)' }}
                      />
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={handleStartPermissionStep}
                  className="app-press flex-1 min-h-[44px] px-4 rounded-xl bg-[#f47521] hover:bg-[#ff8638] text-black text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>Download &amp; Update</span>
                </button>
                {!update.forceUpdate && (
                  <button
                    type="button"
                    onClick={() => onSkipForNow(skipVersionKey)}
                    className="app-press min-h-[44px] px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-sm font-semibold cursor-pointer transition-colors"
                  >
                    Skip for Now
                  </button>
                )}
              </div>
            </>
          )}

          {step === 'permissions' && (
            <>
              <p className="text-xs text-zinc-300 leading-relaxed">
                To download and install <strong className="text-white">BURG v{update.latestVersion}</strong>,
                please allow the permissions below on your device:
              </p>

              <div className="space-y-2.5">
                <label className="flex items-start gap-3 p-3 rounded-xl bg-[#0b0c10] border border-zinc-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowStorageDownload}
                    onChange={(e) => {
                      setAllowStorageDownload(e.target.checked);
                      setPermissionNote(null);
                    }}
                    className="mt-0.5 w-4 h-4 accent-[#f47521]"
                  />
                  <div className="text-xs">
                    <p className="font-bold text-white">Storage &amp; File Download Access</p>
                    <p className="text-zinc-400 mt-0.5">
                      Allows saving the verified BURG update package ({formatBytes(update.apkSizeBytes)}) to device storage.
                    </p>
                  </div>
                </label>

                <label className="flex items-start gap-3 p-3 rounded-xl bg-[#0b0c10] border border-zinc-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowInstallSources}
                    onChange={(e) => {
                      setAllowInstallSources(e.target.checked);
                      setPermissionNote(null);
                    }}
                    className="mt-0.5 w-4 h-4 accent-[#f47521]"
                  />
                  <div className="text-xs">
                    <p className="font-bold text-white">Install App Updates Permission</p>
                    <p className="text-zinc-400 mt-0.5">
                      When prompted by Android, enable <strong>Allow from this source</strong> in Package Installer settings so the update installs cleanly.
                    </p>
                  </div>
                </label>
              </div>

              {permissionNote && (
                <p className="text-xs font-semibold text-amber-400">{permissionNote}</p>
              )}

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleConfirmPermissionsAndDownload(false)}
                  className="app-press flex-1 min-h-[44px] px-4 rounded-xl bg-[#f47521] hover:bg-[#ff8638] text-black text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>Allow &amp; Download</span>
                </button>
                {!update.forceUpdate && (
                  <button
                    type="button"
                    onClick={() => setStep('prompt')}
                    className="min-h-[44px] px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-semibold text-zinc-200 cursor-pointer"
                  >
                    Back
                  </button>
                )}
              </div>
            </>
          )}

          {step === 'downloading' && (
            <div className="space-y-3 py-2">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="text-zinc-300 flex items-center gap-1.5">
                  <HardDriveDownload className="w-4 h-4 text-[#f47521] animate-pulse" />
                  <span>
                    {progress.stage === 'verifying'
                      ? 'Verifying APK signature...'
                      : progress.stage === 'installing'
                        ? 'Launching installer...'
                        : 'Downloading update package...'}
                  </span>
                </span>
                <span className="font-mono text-[#f47521] tabular-nums">{progress.percent}%</span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-zinc-800 overflow-hidden">
                <div
                  className="h-full bg-[#f47521] transition-all duration-150"
                  style={{ width: `${Math.max(5, progress.percent)}%` }}
                />
              </div>
              <p className="text-[11px] text-zinc-400 font-mono tabular-nums text-right">
                {formatBytes(progress.loadedBytes)}
                {progress.totalBytes ? ` / ${formatBytes(progress.totalBytes)}` : ''}
              </p>
            </div>
          )}

          {step === 'ready' && (
            <div className="space-y-3.5">
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3.5 text-xs text-emerald-200 space-y-1">
                <p className="font-bold text-white">
                  {downloadedPkg?.filename || `BURG-v${update.latestVersion}.apk`} downloaded!
                </p>
                <p className="leading-relaxed">
                  1. Open the downloaded APK from your browser notifications or Downloads folder.
                  <br />
                  2. If Android asks for permission, tap <strong>Settings → Allow from this source</strong>, then tap <strong>Update / Install</strong>.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                {downloadedPkg?.blobUrl && (
                  <button
                    type="button"
                    onClick={() =>
                      triggerApkDownloadFromBlobUrl(
                        downloadedPkg.blobUrl!,
                        downloadedPkg.filename
                      )
                    }
                    className="app-press flex-1 min-h-[42px] px-4 rounded-xl bg-[#f47521] hover:bg-[#ff8638] text-black text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ExternalLink className="w-4 h-4 shrink-0" />
                    <span>Open / Download Again</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[42px] px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs sm:text-sm font-semibold text-white cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          )}

          {step === 'error' && (
            <div className="space-y-3.5">
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 flex items-start gap-2.5 text-xs text-rose-200">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-bold text-white">What happened</p>
                  <p className="leading-relaxed">
                    {errorMessage || 'Failed to download the update package.'}
                  </p>
                </div>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    void handleConfirmPermissionsAndDownload(update.updateSource === 'service-worker')
                  }
                  className="app-press flex-1 min-h-[42px] px-4 rounded-xl bg-[#f47521] hover:bg-[#ff8638] text-black text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4 shrink-0" />
                  <span>
                    {update.updateSource === 'service-worker' ? 'Retry Refresh' : 'Retry Download'}
                  </span>
                </button>
                {update.updateSource !== 'service-worker' && (
                  <a
                    href={sanitizeUpdateDownloadUrl(update.downloadUrl)}
                    download={`BURG-v${update.latestVersion}.apk`}
                    className="min-h-[42px] px-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    <span>Direct Download</span>
                  </a>
                )}
                {!update.forceUpdate && (
                  <button
                    type="button"
                    onClick={() => onSkipForNow(skipVersionKey)}
                    className="min-h-[42px] px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-semibold text-zinc-200 cursor-pointer"
                  >
                    Skip for Now
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
