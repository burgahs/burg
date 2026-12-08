import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  Captions,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Crown,
  Database,
  Download,
  ExternalLink,
  HardDrive,
  Heart,
  Info,
  Loader2,
  LogOut,
  MessageSquare,
  Monitor,
  Palette,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Server,
  Share2,
  Sparkles,
  Upload,
  UserCog,
  Volume2,
  X,
} from 'lucide-react';
import { AdminPanelModal } from '@/src/components/AdminPanelModal';
import { PWAInstallButton } from '@/src/components/PWAInstallButton';
import { ServersSettingsView } from '@/src/components/ServersSettingsView';
import { BURG_LOGO_SRC } from '@/src/components/SplashScreen';
import { SubtitleSettingsView } from '@/src/components/SubtitleSettingsView';
import { isCurrentUserDeveloperAdmin, isDeveloperGoogleUser } from '@/src/firebase';
import { resolveApiUrl } from '@/src/utils/apiUrl';
import {
  CURRENT_APP_VERSION,
  DEFAULT_APP_UPDATE_CONFIG,
  applyWaitingServiceWorkerUpdate,
  checkForAppUpdates,
  getLastUpdateCheckedAt,
  getLocalAppUpdateConfig,
  type UpdateCheckResult,
} from '@/src/services/appUpdate';
import {
  MAX_BACKUP_FILE_BYTES,
  copyBackupJsonToClipboard,
  createBackupPayload,
  downloadBackupJsonFile,
  parseAndValidateBackup,
  shareOrCopyBackupJson,
  type BackupRestoreMode,
  type BurgBackupPayload,
  type ParsedBurgBackup,
} from '@/src/utils/backup';
import {
  BURG_THEME_PRESETS,
  DEFAULT_THEME_COLOR,
  getReadableAccentForeground,
  sanitizeThemeHexColor,
} from '@/src/utils/theme';
import { triggerHaptic } from '@/src/utils/haptics';
import {
  ensureTvInitialFocus,
  isBackRemoteKey,
  type TvModePreference,
} from '@/src/utils/tvNavigation';
import {
  getExternalPlayerOptionsForPlatform,
  isInstalledAppEnvironment,
  type DetectedOsPlatform,
  type PlatformUiPreference,
} from '@/src/utils/platform';
import {
  dispatchSystemNotification,
  getNotificationPermissionState,
  getWebPushCapabilityState,
  isIosNeedingHomeScreenForNotifications,
  requestBrowserNotificationPermission,
  type AppNotificationItem,
  type BrowserNotificationPermission,
  type WebPushCapabilityState,
} from '@/src/utils/notifications';
import type {
  AniListViewerAccount,
  AppSettings,
  GoogleUserAccount,
  MalViewerAccount,
  MediaTitle,
  ProfileWatchData,
  ViewerProfile,
  WeeklyScheduleItem,
} from '@/src/types';

export type SettingsSectionId =
  | 'player'
  | 'appearance'
  | 'sub'
  | 'server'
  | 'notif'
  | 'audio'
  | 'account'
  | 'storage'
  | 'backup'
  | 'feedback'
  | 'admin'
  | 'about';

interface SettingsCategory {
  id: SettingsSectionId;
  name: string;
  desc: string;
  icon: typeof PlayCircle;
}

const FEEDBACK_EMAIL = 'zaifiuchiha@gmail.com';

const FEEDBACK_CATEGORIES = [
  'Bug Report',
  'Feature Request',
  'Stream / Subtitle Issue',
  'General Feedback',
] as const;

const BUILTIN_WHATS_NEW_HIGHLIGHTS = [
  'Left sidebar + full Crunchyroll-style TV remote, mouse & keyboard navigation on Desktop & Smart TV',
  '42 expanded anime genres with instant multi-source search across AniList, MAL & Kitsu',
  'Watchlist Stats combined smoothly into My List + custom BURG theme colors',
  'Faster HTTPS source connections, BURG-themed What\'s New updates & direct in-app Feedback',
];

function parseWhatsNewList(notes: string): string[] {
  const lines = String(notes || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^[\s•*\-–—]+/, '').trim())
    .filter(Boolean);
  if (lines.length > 1) return lines;
  const single = lines[0] || '';
  if (!single) return [];
  const split = single
    .split(/\s*;\s*|\s*•\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  return split.length > 1 ? split : [single];
}

const SETTINGS_CATEGORIES: SettingsCategory[] = [
  { id: 'player', name: 'Player', desc: 'Autoplay, Quality, Skip', icon: PlayCircle },
  { id: 'appearance', name: 'Theme & Colors', desc: 'Accent Color, Stats UI', icon: Palette },
  { id: 'sub', name: 'Subtitles', desc: 'Size, Color, Language', icon: Captions },
  { id: 'server', name: 'Servers', desc: 'Enabled, Priority, DNS', icon: Server },
  { id: 'notif', name: 'Notifications', desc: 'New Episodes, Releases', icon: Bell },
  { id: 'audio', name: 'Audio', desc: 'Default SUB / DUB', icon: Volume2 },
  { id: 'account', name: 'Account', desc: 'Google, AniList, MAL', icon: UserCog },
  { id: 'storage', name: 'Storage', desc: 'Cache, Watch History', icon: HardDrive },
  { id: 'backup', name: 'Backup & Restore', desc: 'Export, Import, Sync', icon: Database },
  { id: 'feedback', name: 'Feedback', desc: 'Bugs, Ideas, Support', icon: MessageSquare },
  { id: 'admin', name: 'Admin Panel', desc: 'Add or Delete Servers', icon: Crown },
  { id: 'about', name: 'About & Updates', desc: `v${CURRENT_APP_VERSION}, What's New`, icon: Info },
];

interface SettingsViewProps {
  settings: AppSettings;
  activeProfile: ViewerProfile;
  profiles?: ViewerProfile[];
  profileDataById?: Record<string, ProfileWatchData>;
  savedTitleLookup?: Record<string, MediaTitle>;
  scheduleReminderIds?: string[];
  scheduleItems?: WeeklyScheduleItem[];
  notificationInbox?: AppNotificationItem[];
  unreadNotificationCount?: number;
  watchedCount?: number;
  googleUser: GoogleUserAccount | null;
  isSigningInGoogle?: boolean;
  aniListAccount: AniListViewerAccount | null;
  malAccount: MalViewerAccount | null;
  myListCount: number;
  continueCount: number;
  catalogCount: number;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onResetSettings?: () => void;
  onUpdateQuality: (quality: '1080p' | '720p' | 'Auto') => void;
  onToggleAutoplay: () => void;
  onGoogleSignIn: () => void;
  onGoogleSignOut: () => void;
  onOpenAniListLogin: () => void;
  onDisconnectAniList: () => void;
  onOpenMalLogin: () => void;
  onDisconnectMal: () => void;
  onOpenProfile?: () => void;
  onRefreshFeed: () => void;
  onClearCache?: () => Promise<void> | void;
  onClearHistory: () => void;
  onRemoveScheduleReminder?: (key: string) => void;
  onMarkNotificationsRead?: () => void;
  onClearNotifications?: () => void;
  onRecordTestNotification?: (item: AppNotificationItem) => void;
  onOpenNotificationMedia?: (mediaId: string) => void;
  onOpenNotificationsCenter?: () => void;
  onEnableMobilePush?: () => Promise<{ ok: boolean; subscribed: boolean; error?: string }>;
  onTestBackgroundPush?: () => Promise<{ ok: boolean; error?: string }>;
  onRestoreBackup?: (
    payload: BurgBackupPayload,
    mode: BackupRestoreMode,
    includeSettings: boolean
  ) => void;
  onOpenUpdateModal?: (result: UpdateCheckResult) => void;
  onShowToast?: (msg: string) => void;
  onClose?: () => void;
  isTvMode?: boolean;
  tvModePref?: TvModePreference;
  onChangeTvModePref?: (pref: TvModePreference) => void;
  activePlatform?: DetectedOsPlatform;
  platformPref?: PlatformUiPreference;
  onChangePlatformPref?: (pref: PlatformUiPreference) => void;
  onOpenDonation?: () => void;
  onGoHome?: () => void;
  initialSection?: SettingsSectionId | null;
  onConsumeInitialSection?: () => void;
}

function ToggleSwitch({
  checked,
  label,
  description,
  onToggle,
}: {
  checked: boolean;
  label: string;
  description: string;
  onToggle: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 border-b border-zinc-800/80">
      <div className="min-w-0">
        <p className="text-[13px] font-semibold text-white">{label}</p>
        <p className="text-[11px] text-zinc-400 mt-0.5">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => {
          triggerHaptic('light');
          onToggle();
        }}
        className={`app-press relative w-[42px] h-[24px] rounded-full transition-colors cursor-pointer shrink-0 ${
          checked ? 'bg-[#f47521]' : 'bg-zinc-700'
        }`}
      >
        <span
          className={`absolute top-[3px] w-[18px] h-[18px] rounded-full bg-white transition-[left] duration-150 ${
            checked ? 'left-[21px]' : 'left-[3px]'
          }`}
        />
      </button>
    </div>
  );
}

function OptionCycleRow<T extends string | number>({
  label,
  description,
  value,
  options,
  formatValue,
  onSelect,
}: {
  label: string;
  description?: string;
  value: T;
  options: readonly T[];
  formatValue?: (val: T) => string;
  onSelect: (val: T) => void;
}) {
  const nextValue = () => {
    triggerHaptic('light');
    const idx = options.indexOf(value);
    const next = options[(idx + 1) % options.length];
    onSelect(next);
  };

  return (
    <button
      type="button"
      onClick={nextValue}
      className="app-row-press w-full flex items-center justify-between gap-3 py-2.5 border-b border-zinc-800/80 text-left hover:bg-white/[0.02] transition-colors cursor-pointer"
    >
      <div className="min-w-0">
        <p className="text-[13px] font-semibold text-white">{label}</p>
        {description && <p className="text-[11px] text-zinc-400 mt-0.5">{description}</p>}
      </div>
      <span className="inline-flex items-center gap-1 text-xs font-bold text-[#f47521] shrink-0">
        <span>{formatValue ? formatValue(value) : String(value)}</span>
        <ChevronRight className="w-3.5 h-3.5 text-zinc-500" />
      </span>
    </button>
  );
}

function PlayerToggleCard({
  checked,
  title,
  description,
  onToggle,
}: {
  checked: boolean;
  title: string;
  description: string;
  onToggle: () => void;
}) {
  return (
    <div className="bg-[#151515] rounded-xl px-3.5 py-2.5 mb-2 flex items-center justify-between gap-3">
      <div className="min-w-0">
        <b className="text-[13.5px] font-bold text-white block leading-snug">{title}</b>
        <p className="text-[11.5px] text-[#888888] mt-0.5 leading-snug">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        onClick={() => {
          triggerHaptic('light');
          onToggle();
        }}
        className={`app-press relative w-[42px] h-[24px] rounded-full transition-colors cursor-pointer shrink-0 ${
          checked ? 'bg-[#f47521]' : 'bg-[#333333]'
        }`}
      >
        <span
          className={`absolute top-[3px] w-[18px] h-[18px] rounded-full bg-white transition-[left] duration-150 ${
            checked ? 'left-[21px]' : 'left-[3px]'
          }`}
        />
      </button>
    </div>
  );
}

function PlayerOptionCard<T extends string | number>({
  title,
  description,
  value,
  options,
  formatValue,
  onSelect,
}: {
  title: string;
  description: string;
  value: T;
  options: readonly T[];
  formatValue?: (val: T) => string;
  onSelect: (val: T) => void;
}) {
  const nextValue = () => {
    triggerHaptic('light');
    const idx = options.indexOf(value);
    const next = options[(idx + 1) % options.length];
    onSelect(next);
  };

  return (
    <button
      type="button"
      onClick={nextValue}
      className="app-row-press w-full bg-[#151515] hover:bg-[#1c1c1c] rounded-xl px-3.5 py-2.5 mb-2 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
    >
      <div className="min-w-0">
        <b className="text-[13.5px] font-bold text-white block leading-snug">{title}</b>
        <p className="text-[11.5px] text-[#888888] mt-0.5 leading-snug">{description}</p>
      </div>
      <span className="text-xs font-bold text-white whitespace-nowrap shrink-0">
        {formatValue ? formatValue(value) : String(value)} <span className="text-[#f47521]">›</span>
      </span>
    </button>
  );
}

export function SettingsView({
  settings,
  activeProfile,
  profiles = [activeProfile],
  profileDataById = {},
  savedTitleLookup = {},
  scheduleReminderIds = [],
  scheduleItems = [],
  notificationInbox = [],
  unreadNotificationCount = 0,
  watchedCount = 0,
  googleUser,
  isSigningInGoogle = false,
  aniListAccount,
  malAccount,
  myListCount,
  continueCount,
  catalogCount,
  onUpdateSettings,
  onResetSettings,
  onUpdateQuality,
  onToggleAutoplay,
  onGoogleSignIn,
  onGoogleSignOut,
  onOpenAniListLogin,
  onDisconnectAniList,
  onOpenMalLogin,
  onDisconnectMal,
  onOpenProfile,
  onRefreshFeed,
  onClearCache,
  onClearHistory,
  onRemoveScheduleReminder,
  onMarkNotificationsRead,
  onClearNotifications,
  onRecordTestNotification,
  onOpenNotificationMedia,
  onOpenNotificationsCenter,
  onEnableMobilePush,
  onTestBackgroundPush,
  onRestoreBackup,
  onOpenUpdateModal,
  onShowToast,
  onClose,
  isTvMode = false,
  tvModePref = 'auto',
  onChangeTvModePref,
  activePlatform = 'other',
  platformPref = 'auto',
  onChangePlatformPref,
  onOpenDonation,
  onGoHome,
  initialSection = null,
  onConsumeInitialSection,
}: SettingsViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeSub, setActiveSub] = useState<SettingsSectionId | null>(initialSection);
  const [lastSelected, setLastSelected] = useState<SettingsSectionId>(initialSection ?? 'player');
  const [tvCode, setTvCode] = useState<string | null>(null);
  const [tvCodeExpiresAt, setTvCodeExpiresAt] = useState<number | null>(null);
  const [isGeneratingTvCode, setIsGeneratingTvCode] = useState(false);
  const [tvPairInput, setTvPairInput] = useState('');
  const [isApplyingTvCode, setIsApplyingTvCode] = useState(false);
  const [tvPairStatus, setTvPairStatus] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [notifPermission, setNotifPermission] = useState<BrowserNotificationPermission>(() =>
    getNotificationPermissionState()
  );
  const [isRequestingNotifPerm, setIsRequestingNotifPerm] = useState(false);
  const [pushCapability, setPushCapability] = useState<WebPushCapabilityState>({
    supported: false,
    subscribed: false,
    inIframe: false,
    iosNeedsHomeScreen: false,
  });
  const [isTestingBgPush, setIsTestingBgPush] = useState(false);
  const [storageStats, setStorageStats] = useState<{
    localKb: number;
    quotaUsedMb: number | null;
    quotaTotalMb: number | null;
  }>({ localKb: 0, quotaUsedMb: null, quotaTotalMb: null });
  const [isClearingCache, setIsClearingCache] = useState(false);
  const [confirmResetSettings, setConfirmResetSettings] = useState(false);
  const isAppDownloaded = useMemo(() => isInstalledAppEnvironment(), []);
  const activeAccentHex = sanitizeThemeHexColor(settings.themeColor, DEFAULT_THEME_COLOR);
  const [customHexDraft, setCustomHexDraft] = useState(activeAccentHex);

  useEffect(() => {
    setCustomHexDraft(activeAccentHex);
  }, [activeAccentHex]);

  useEffect(() => {
    if (initialSection) {
      setActiveSub(initialSection);
      setLastSelected(initialSection);
      onConsumeInitialSection?.();
    }
  }, [initialSection, onConsumeInitialSection]);

  useEffect(() => {
    if (activeSub === 'notif') {
      setNotifPermission(getNotificationPermissionState());
      void getWebPushCapabilityState().then(setPushCapability);
      if (unreadNotificationCount > 0) {
        onMarkNotificationsRead?.();
      }
    }
  }, [activeSub, unreadNotificationCount, onMarkNotificationsRead]);

  useEffect(() => {
    if (activeSub !== 'storage') return;
    setConfirmResetSettings(false);
    let localBytes = 0;
    try {
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i) || '';
        const v = window.localStorage.getItem(k) || '';
        localBytes += (k.length + v.length) * 2;
      }
    } catch {
      localBytes = 0;
    }
    const localKb = Math.max(1, Math.round(localBytes / 1024));
    setStorageStats((prev) => ({ ...prev, localKb }));

    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      navigator.storage
        .estimate()
        .then((est) => {
          setStorageStats({
            localKb,
            quotaUsedMb:
              typeof est.usage === 'number'
                ? Math.round((est.usage / (1024 * 1024)) * 10) / 10
                : null,
            quotaTotalMb:
              typeof est.quota === 'number'
                ? Math.round(est.quota / (1024 * 1024))
                : null,
          });
        })
        .catch(() => {});
    }
  }, [activeSub, catalogCount, continueCount, myListCount]);

  // Backup & Restore UI state
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);
  const [showPasteBackup, setShowPasteBackup] = useState(false);
  const [pastedBackupJson, setPastedBackupJson] = useState('');
  const [pendingBackup, setPendingBackup] = useState<ParsedBurgBackup | null>(null);
  const [restoreIncludeSettings, setRestoreIncludeSettings] = useState(true);
  const [backupFeedback, setBackupFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Check for Updates UI state
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [updateCheckResult, setUpdateCheckResult] = useState<UpdateCheckResult | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(() =>
    getLastUpdateCheckedAt()
  );
  const [updateCheckError, setUpdateCheckError] = useState<string | null>(null);
  const cachedUpdateConfig = useMemo(() => getLocalAppUpdateConfig(), [activeSub, updateCheckResult]);

  // Feedback state
  const [feedbackCategory, setFeedbackCategory] = useState<(typeof FEEDBACK_CATEGORIES)[number]>('General Feedback');
  const [feedbackSubject, setFeedbackSubject] = useState('');
  const [feedbackMessage, setFeedbackMessage] = useState('');
  const [feedbackIncludeDevice, setFeedbackIncludeDevice] = useState(true);
  const [isSendingFeedback, setIsSendingFeedback] = useState(false);
  const [feedbackStatus, setFeedbackStatus] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isBackRemoteKey(e)) {
        if (activeSub) {
          e.preventDefault();
          e.stopPropagation();
          setActiveSub(null);
        } else if (e.key === 'Escape' && onClose) {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [activeSub, onClose]);

  useEffect(() => {
    if (!isTvMode) return;
    const timer = window.setTimeout(() => ensureTvInitialFocus(), 35);
    return () => window.clearTimeout(timer);
  }, [isTvMode, activeSub]);

  const isDeveloperAdmin =
    isDeveloperGoogleUser(googleUser) && isCurrentUserDeveloperAdmin();

  useEffect(() => {
    if (!isDeveloperAdmin && activeSub === 'admin') {
      setActiveSub(null);
    }
  }, [isDeveloperAdmin, activeSub]);

  const visibleCategories = useMemo(
    () => SETTINGS_CATEGORIES.filter((cat) => cat.id !== 'admin' || isDeveloperAdmin),
    [isDeveloperAdmin]
  );

  const filteredCategories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return visibleCategories;
    return visibleCategories.filter((cat) => {
      if (cat.name.toLowerCase().includes(q) || cat.desc.toLowerCase().includes(q)) {
        return true;
      }
      if (
        cat.id === 'about' &&
        ['update', 'updates', 'latest', 'version', 'changelog', 'apk'].some(
          (kw) => kw.includes(q) || q.includes(kw)
        )
      ) {
        return true;
      }
      if (
        cat.id === 'backup' &&
        ['backup', 'restore', 'export', 'import', 'json', 'save'].some(
          (kw) => kw.includes(q) || q.includes(kw)
        )
      ) {
        return true;
      }
      if (
        cat.id === 'appearance' &&
        ['theme', 'color', 'colors', 'accent', 'palette', 'stats', 'watchlist'].some(
          (kw) => kw.includes(q) || q.includes(kw)
        )
      ) {
        return true;
      }
      if (
        cat.id === 'feedback' &&
        ['feedback', 'support', 'bug', 'report', 'email', 'contact', 'help', 'zaifiuchiha'].some(
          (kw) => kw.includes(q) || q.includes(kw)
        )
      ) {
        return true;
      }
      return false;
    });
  }, [searchQuery, visibleCategories]);

  const buildCurrentBackupPayload = () =>
    createBackupPayload({
      appVersion: CURRENT_APP_VERSION,
      profiles,
      activeProfileId: activeProfile.id,
      profileDataById,
      savedTitleLookup,
      settings,
      scheduleReminders: scheduleReminderIds,
    });

  const handleExportBackupFile = () => {
    try {
      const payload = buildCurrentBackupPayload();
      const filename = downloadBackupJsonFile(payload);
      setBackupFeedback({
        type: 'success',
        text: `Downloaded ${filename} cleanly.`,
      });
      onShowToast?.(`Saved backup ${filename}`);
    } catch (err) {
      setBackupFeedback({
        type: 'error',
        text: (err as Error)?.message || 'Unable to export backup.',
      });
    }
  };

  const handleShareOrCopyBackup = async () => {
    try {
      const payload = buildCurrentBackupPayload();
      const mode = await shareOrCopyBackupJson(payload);
      const msg =
        mode === 'shared'
          ? 'Shared BURG backup archive.'
          : 'Copied backup JSON to clipboard.';
      setBackupFeedback({ type: 'success', text: msg });
      onShowToast?.(msg);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setBackupFeedback({
        type: 'error',
        text: (err as Error)?.message || 'Share/copy failed. Use Download Backup (.json).',
      });
    }
  };

  const handleCopyBackupJson = async () => {
    try {
      const payload = buildCurrentBackupPayload();
      await copyBackupJsonToClipboard(payload);
      setBackupFeedback({
        type: 'success',
        text: 'Copied full backup JSON to clipboard.',
      });
      onShowToast?.('Copied backup JSON to clipboard');
    } catch (err) {
      setBackupFeedback({
        type: 'error',
        text: (err as Error)?.message || 'Clipboard copy unavailable.',
      });
    }
  };

  const handleBackupFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBackupFeedback(null);
    if (file.size > MAX_BACKUP_FILE_BYTES) {
      setPendingBackup(null);
      setBackupFeedback({
        type: 'error',
        text: 'Backup file exceeds the 12 MB safety limit.',
      });
      return;
    }
    try {
      const text = await file.text();
      const parsed = parseAndValidateBackup(text, settings);
      setPendingBackup(parsed);
      setBackupFeedback({
        type: 'success',
        text: `Loaded backup "${file.name}". Review the preview below and choose Merge or Replace.`,
      });
    } catch (err) {
      setPendingBackup(null);
      setBackupFeedback({
        type: 'error',
        text: (err as Error)?.message || 'Invalid backup file.',
      });
    }
  };

  const handleParsePastedBackup = () => {
    setBackupFeedback(null);
    try {
      const parsed = parseAndValidateBackup(pastedBackupJson, settings);
      setPendingBackup(parsed);
      setBackupFeedback({
        type: 'success',
        text: 'Backup JSON verified. Choose Merge or Replace below.',
      });
    } catch (err) {
      setPendingBackup(null);
      setBackupFeedback({
        type: 'error',
        text: (err as Error)?.message || 'Invalid backup JSON.',
      });
    }
  };

  const handleConfirmRestore = (mode: BackupRestoreMode) => {
    if (!pendingBackup || !onRestoreBackup) return;
    triggerHaptic('medium');
    onRestoreBackup(pendingBackup.payload, mode, restoreIncludeSettings);
    const { myListCount: ml, continueWatchingCount: cw, watchedEpisodesCount: we } =
      pendingBackup.summary;
    const actionLabel = mode === 'replace' ? 'Restored' : 'Merged';
    setBackupFeedback({
      type: 'success',
      text: `${actionLabel} ${ml} My List, ${cw} Continue Watching, and ${we} Watched Episodes cleanly.`,
    });
    setPendingBackup(null);
    setPastedBackupJson('');
    setShowPasteBackup(false);
  };

  const handleRunCheckForUpdates = async () => {
    setIsCheckingUpdate(true);
    setUpdateCheckError(null);
    setUpdateCheckResult(null);
    try {
      const res = await checkForAppUpdates({ respectSkipped: false, silent: false });
      setUpdateCheckResult(res);
      setLastCheckedAt(res.checkedAt);
      if (res.hasUpdate) {
        onShowToast?.(
          res.updateSource === 'service-worker'
            ? 'New web update ready — tap Refresh to apply'
            : `New update available: v${res.latestVersion}`
        );
      } else {
        onShowToast?.('You are on the latest version');
      }
    } catch (err) {
      const msg = (err as Error)?.message || 'Unable to check for updates right now.';
      setUpdateCheckError(msg);
      onShowToast?.(msg);
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  const handleApplyWebUpdate = async () => {
    const applied = await applyWaitingServiceWorkerUpdate();
    if (!applied && typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  const buildFeedbackTextBundle = () => {
    const cleanSubject =
      feedbackSubject.trim() || `[BURG Feedback] ${feedbackCategory}`;
    const deviceSummary = feedbackIncludeDevice
      ? `\n\n---\nApp: BURG v${CURRENT_APP_VERSION}\nPlatform: ${activePlatform}${isTvMode ? ' (Smart TV)' : ''}\nScreen: ${typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : 'unknown'}`
      : '';
    const fullBody = `Category: ${feedbackCategory}\n\n${feedbackMessage.trim()}${deviceSummary}`;
    const mailtoHref = `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(cleanSubject)}&body=${encodeURIComponent(fullBody)}`;
    return { cleanSubject, fullBody, mailtoHref };
  };

  const handleSubmitDirectFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedbackStatus(null);
    const msg = feedbackMessage.trim();
    if (msg.length < 5) {
      setFeedbackStatus({
        type: 'error',
        text: 'Please write at least a short message (5+ characters) before sending.',
      });
      return;
    }
    setIsSendingFeedback(true);
    try {
      const { cleanSubject } = buildFeedbackTextBundle();
      const res = await fetch(resolveApiUrl('/api/feedback'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: feedbackCategory,
          subject: cleanSubject,
          message: msg,
          deviceInfo: feedbackIncludeDevice
            ? `BURG v${CURRENT_APP_VERSION} · ${activePlatform}${isTvMode ? ' (TV)' : ''}`
            : undefined,
        }),
      });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; recipient?: string } | null;
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || `Server returned HTTP ${res.status}`);
      }
      setFeedbackStatus({
        type: 'success',
        text: `Feedback recorded for ${json.recipient || FEEDBACK_EMAIL}. Thank you! You can also open your email app below to send an email copy directly.`,
      });
      setFeedbackSubject('');
      setFeedbackMessage('');
      onShowToast?.('Feedback sent — thank you!');
    } catch (err) {
      setFeedbackStatus({
        type: 'error',
        text: (err as Error)?.message || 'Unable to submit feedback right now. Use "Open Email App" below.',
      });
    } finally {
      setIsSendingFeedback(false);
    }
  };

  const matchesInstallSearch = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return ['install', 'pwa', 'app', 'home', 'screen', 'offline'].some((kw) =>
      kw.includes(q) || q.includes(kw)
    );
  }, [searchQuery]);

  const activeCategoryMeta = visibleCategories.find((c) => c.id === activeSub);

  return (
    <section
      id="burgSettings"
      aria-label="Settings"
      className="min-h-screen bg-[#000000] text-white px-5 pt-5 pb-28 md:pb-16"
    >
      <div className="max-w-3xl mx-auto">
        {/* Header */}
        <div className="flex items-center justify-between gap-4">
          <h1 className="font-display text-[30px] sm:text-[34px] font-extrabold tracking-tight leading-none">
            Settings
          </h1>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close settings"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Search settings */}
        <div className="flex items-center gap-2.5 mt-3.5 pb-2.5 border-b border-zinc-800/80">
          <Search className="w-4 h-4 text-zinc-400 shrink-0" />
          <input
            id="burgSetSearch"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search settings"
            aria-label="Search settings"
            className="w-full bg-transparent text-sm sm:text-base text-white placeholder:text-zinc-500 focus:outline-none"
          />
          {searchQuery.length > 0 && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear settings search"
              className="text-zinc-400 hover:text-white p-1 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* 3-Column Settings Grid */}
        {filteredCategories.length === 0 && (isAppDownloaded || !matchesInstallSearch) ? (
          <div className="mt-8 bg-[#111216] border border-zinc-800/80 rounded-xl p-6 text-center">
            <p className="text-sm font-semibold text-white">No settings matched &ldquo;{searchQuery}&rdquo;</p>
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="mt-3 min-h-[36px] px-4 rounded-full bg-[#f47521] text-white text-xs font-semibold cursor-pointer"
            >
              Clear Search
            </button>
          </div>
        ) : filteredCategories.length > 0 ? (
          <div
            id="burgSetGrid"
            className="grid grid-cols-3 gap-1.5 sm:gap-2.5 mt-4"
          >
            {filteredCategories.map((cat) => {
              const Icon = cat.icon;
              const isHighlighted = activeSub === cat.id || lastSelected === cat.id;
              const showUnreadNotifDot = cat.id === 'notif' && unreadNotificationCount > 0;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setLastSelected(cat.id);
                    setActiveSub(cat.id);
                  }}
                  className={`app-press relative flex flex-col items-center justify-center text-center py-3.5 px-2 rounded-xl transition-colors cursor-pointer active:bg-[#1a1a1a] hover:bg-[#121318] ${
                    isHighlighted ? 'text-white' : 'text-zinc-200'
                  }`}
                >
                  <div className="relative">
                    <Icon
                      className={`w-6 h-6 ${
                        isHighlighted ? 'text-[#f47521]' : 'text-zinc-300'
                      }`}
                      strokeWidth={1.75}
                    />
                    {showUnreadNotifDot && (
                      <span
                        aria-label={`${unreadNotificationCount} unread notifications`}
                        className="absolute -top-1 -right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-[#f47521] text-black text-[9px] font-extrabold flex items-center justify-center leading-none"
                      >
                        {unreadNotificationCount > 9 ? '9+' : unreadNotificationCount}
                      </span>
                    )}
                  </div>
                  <b className="text-[12.5px] sm:text-[13px] font-semibold mt-2 leading-tight block">
                    {cat.name}
                  </b>
                  <span className="text-[10.5px] text-zinc-500 mt-0.5 line-clamp-1 hidden sm:block">
                    {cat.desc}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}

        {!isAppDownloaded && matchesInstallSearch && (
          <PWAInstallButton
            variant="banner"
            onFeedback={onShowToast}
            className="mt-5"
          />
        )}

        {onOpenDonation && (
          <button
            type="button"
            onClick={onOpenDonation}
            className="mt-3 w-full rounded-2xl bg-[#111216] hover:bg-[#191b22] border border-[#f47521]/35 px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#f47521]/15 flex items-center justify-center text-[#f47521] shrink-0">
                <Heart className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-white truncate">Support &amp; Donate to BURG.</p>
                <p className="text-xs text-zinc-400 truncate">
                  UPI QR, PayPal &amp; direct support options
                </p>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-[#f47521] shrink-0" />
          </button>
        )}
      </div>

      {/* Sub-page Modal */}
      {activeSub === 'sub' && (
        <SubtitleSettingsView
          settings={settings}
          onUpdate={(patch) => onUpdateSettings(patch)}
          onBack={() => setActiveSub(null)}
        />
      )}

      {activeSub === 'server' && (
        <ServersSettingsView
          preferredServer={settings.preferredServer}
          isDeveloperAdmin={isDeveloperAdmin}
          onChangePreferredServer={(preferredServer) =>
            onUpdateSettings({ preferredServer })
          }
          onBack={() => setActiveSub(null)}
        />
      )}

      {isDeveloperAdmin && (
        <AdminPanelModal
          googleUser={googleUser}
          isOpen={activeSub === 'admin'}
          onClose={() => setActiveSub(null)}
          hideTriggerButton
          onShowToast={onShowToast}
        />
      )}

      {activeSub &&
        activeSub !== 'sub' &&
        activeSub !== 'server' &&
        activeSub !== 'admin' &&
        activeCategoryMeta && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${activeCategoryMeta.name} settings`}
          data-tv-handles-back="true"
          className="fixed inset-0 z-[100] bg-[#000000] text-white overflow-y-auto px-4 pt-4 pb-24"
        >
          <div className="max-w-2xl mx-auto">
            <div className="flex items-center gap-2.5 pb-3 border-b border-zinc-800/80">
              <button
                type="button"
                onClick={() => setActiveSub(null)}
                aria-label="Back to settings"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full bg-zinc-900 hover:bg-zinc-800 text-white cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div>
                <h2 className="font-display text-[22px] font-extrabold leading-tight">
                  {activeCategoryMeta.name}
                </h2>
                <p className="text-[11px] text-zinc-400">{activeCategoryMeta.desc}</p>
              </div>
            </div>

            <div className="mt-2">
              {activeSub === 'appearance' && (
                <div className="pt-3 space-y-4">
                  <div className="rounded-2xl bg-[#111216] border border-zinc-800 p-4 space-y-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-white">App Accent Color</h3>
                        <p className="text-[11px] text-zinc-400 mt-0.5">
                          Updates buttons, highlights, player accents, and search across BURG.
                        </p>
                      </div>
                      {activeAccentHex !== DEFAULT_THEME_COLOR && (
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light');
                            onUpdateSettings({ themeColor: DEFAULT_THEME_COLOR });
                            onShowToast?.('Reset theme color to BURG Orange');
                          }}
                          className="app-press min-h-[32px] px-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] font-semibold text-zinc-200 inline-flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Reset</span>
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {BURG_THEME_PRESETS.map((preset) => {
                        const isSelected = activeAccentHex === preset.hex;
                        const fg = getReadableAccentForeground(preset.hex);
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              triggerHaptic('light');
                              onUpdateSettings({ themeColor: preset.hex });
                              onShowToast?.(`Theme changed to ${preset.name}`);
                            }}
                            className={`app-press p-2.5 rounded-xl border text-left flex items-center gap-2.5 transition-all cursor-pointer ${
                              isSelected
                                ? 'bg-[#191b22] border-white/50 shadow-sm'
                                : 'bg-[#0b0c10] border-zinc-800 hover:border-zinc-600'
                            }`}
                          >
                            <span
                              className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0 border border-white/15"
                              style={{ backgroundColor: preset.hex, color: fg }}
                            >
                              {isSelected && <Check className="w-3.5 h-3.5 stroke-[2.8]" />}
                            </span>
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-white truncate">{preset.name}</p>
                              <p className="text-[10px] font-mono text-zinc-400 uppercase">
                                {preset.hex}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {/* Custom Color Picker + Hex Input */}
                    <div className="pt-2 border-t border-zinc-800/80 flex flex-wrap items-center justify-between gap-2.5">
                      <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-zinc-200 cursor-pointer">
                        <input
                          type="color"
                          value={activeAccentHex}
                          onChange={(e) => {
                            const next = sanitizeThemeHexColor(e.target.value);
                            setCustomHexDraft(next);
                            onUpdateSettings({ themeColor: next });
                          }}
                          aria-label="Choose custom BURG accent color"
                          className="w-9 h-9 rounded-lg bg-transparent border border-zinc-700 cursor-pointer p-0.5"
                        />
                        <span>Custom Color Picker</span>
                      </label>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const next = sanitizeThemeHexColor(customHexDraft, activeAccentHex);
                          setCustomHexDraft(next);
                          onUpdateSettings({ themeColor: next });
                          onShowToast?.(`Applied custom color ${next.toUpperCase()}`);
                        }}
                        className="flex items-center gap-1.5"
                      >
                        <input
                          type="text"
                          value={customHexDraft}
                          onChange={(e) => setCustomHexDraft(e.target.value)}
                          maxLength={7}
                          placeholder="#f47521"
                          aria-label="Custom hex color code"
                          className="w-24 h-9 px-2.5 rounded-xl bg-[#0b0c10] border border-zinc-700 text-xs font-mono text-white uppercase focus:outline-none focus:border-[#f47521]"
                        />
                        <button
                          type="submit"
                          className="app-press h-9 px-3 rounded-xl text-xs font-bold cursor-pointer"
                          style={{
                            backgroundColor: activeAccentHex,
                            color: getReadableAccentForeground(activeAccentHex),
                          }}
                        >
                          Apply
                        </button>
                      </form>
                    </div>
                  </div>

                  {/* Live Preview */}
                  <div className="rounded-2xl bg-[#111216] border border-zinc-800 p-4 space-y-2.5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                      Live BURG Theme Preview
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-3 bg-[#09090b] border border-white/[0.06] rounded-xl p-3">
                      <span
                        className="font-display text-lg font-extrabold tracking-tight"
                        style={{ color: activeAccentHex }}
                      >
                        BURG<span className="text-white">.</span>
                      </span>
                      <div className="flex items-center gap-2">
                        <span
                          className="px-3 py-1.5 rounded-xl text-xs font-bold"
                          style={{
                            backgroundColor: activeAccentHex,
                            color: getReadableAccentForeground(activeAccentHex),
                          }}
                        >
                          Watch Now
                        </span>
                        <span
                          className="px-3 py-1.5 rounded-xl text-xs font-bold border"
                          style={{
                            borderColor: activeAccentHex,
                            color: activeAccentHex,
                          }}
                        >
                          Search Anime
                        </span>
                      </div>
                    </div>
                  </div>

                  <ToggleSwitch
                    checked={settings.showWatchlistStats ?? true}
                    label="Show Watchlist Stats in My List"
                    description="Display anime progress stats & watch hours summary inside My List"
                    onToggle={() =>
                      onUpdateSettings({
                        showWatchlistStats: !(settings.showWatchlistStats ?? true),
                      })
                    }
                  />
                </div>
              )}

              {activeSub === 'player' && (
                <div className="pt-3">
                  <PlayerToggleCard
                    checked={settings.playWhenOpened}
                    title="Play when an episode opens"
                    description="Off: the player waits for you to press play"
                    onToggle={() =>
                      onUpdateSettings({ playWhenOpened: !settings.playWhenOpened })
                    }
                  />
                  <PlayerToggleCard
                    checked={settings.openInExternalPlayer}
                    title="Open episodes in external player"
                    description="Skip Burg player and open another installed video app"
                    onToggle={() =>
                      onUpdateSettings({
                        openInExternalPlayer: !settings.openInExternalPlayer,
                      })
                    }
                  />
                  <PlayerOptionCard
                    title="External player"
                    description={
                      activePlatform === 'ios'
                        ? 'iOS apps supported: VLC, Infuse, Outplayer, or nPlayer'
                        : activePlatform === 'windows'
                          ? 'Windows desktop apps supported: VLC, MPV, PotPlayer, or MPC-HC'
                          : 'Which app receives an episode sent to another player'
                    }
                    value={settings.externalPlayerApp}
                    options={getExternalPlayerOptionsForPlatform(activePlatform)}
                    onSelect={(externalPlayerApp) =>
                      onUpdateSettings({ externalPlayerApp })
                    }
                  />
                  {activePlatform === 'ios' && (
                    <PlayerToggleCard
                      checked={settings.iosAirPlayEnabled ?? true}
                      title="Apple AirPlay & Safari Native Fullscreen"
                      description="Enable AirPlay target picker and iPhone/iPad inline fullscreen controls"
                      onToggle={() =>
                        onUpdateSettings({
                          iosAirPlayEnabled: !(settings.iosAirPlayEnabled ?? true),
                        })
                      }
                    />
                  )}
                  {activePlatform === 'windows' && (
                    <PlayerToggleCard
                      checked={settings.windowsKeyboardShortcuts ?? true}
                      title="Windows Keyboard Shortcuts & Media Keys"
                      description="Space/K play-pause, Arrows seek/volume, F fullscreen, M mute, C captions"
                      onToggle={() =>
                        onUpdateSettings({
                          windowsKeyboardShortcuts: !(settings.windowsKeyboardShortcuts ?? true),
                        })
                      }
                    />
                  )}
                  <PlayerToggleCard
                    checked={activeProfile.autoplayNext}
                    title="Autoplay next episode"
                    description="Continue automatically after the credits"
                    onToggle={onToggleAutoplay}
                  />
                  <PlayerToggleCard
                    checked={settings.miniPlayerEnabled}
                    title="Keep playing in a mini player"
                    description="Off: leaving the app pauses the episode instead of shrinking it into a floating window"
                    onToggle={() =>
                      onUpdateSettings({
                        miniPlayerEnabled: !settings.miniPlayerEnabled,
                      })
                    }
                  />
                  <PlayerToggleCard
                    checked={settings.showDetailsWhenPaused}
                    title="Show details when paused"
                    description="After 15s paused. Off: pausing leaves the picture alone"
                    onToggle={() =>
                      onUpdateSettings({
                        showDetailsWhenPaused: !settings.showDetailsWhenPaused,
                      })
                    }
                  />
                  <PlayerToggleCard
                    checked={settings.autoSkipIntro}
                    title="Auto-skip intro, recap and outro"
                    description="Use provider or AniSkip timings when available"
                    onToggle={() =>
                      onUpdateSettings({ autoSkipIntro: !settings.autoSkipIntro })
                    }
                  />
                  <PlayerToggleCard
                    checked={settings.skipFillerEpisodes}
                    title="Skip filler episodes"
                    description="Next and auto-play go to the next episode that isn't filler"
                    onToggle={() =>
                      onUpdateSettings({
                        skipFillerEpisodes: !settings.skipFillerEpisodes,
                      })
                    }
                  />
                  <PlayerToggleCard
                    checked={settings.skipButtonEnabled}
                    title="Skip button"
                    description="A one-press jump on the controls when a show has no skip timings"
                    onToggle={() =>
                      onUpdateSettings({
                        skipButtonEnabled: !settings.skipButtonEnabled,
                      })
                    }
                  />
                  <PlayerOptionCard
                    title="Skip button length"
                    description="How far one press jumps"
                    value={settings.skipButtonLength}
                    options={['10s', '30s', '85s', '90s'] as const}
                    onSelect={(skipButtonLength) =>
                      onUpdateSettings({ skipButtonLength })
                    }
                  />
                  <PlayerOptionCard
                    title="Double-tap seek length"
                    description="How far left or right double-tap jumps"
                    value={settings.seekSeconds}
                    options={[5, 10, 15] as const}
                    formatValue={(v) => `${v}s`}
                    onSelect={(seekSeconds) => onUpdateSettings({ seekSeconds })}
                  />
                  <PlayerOptionCard
                    title="Watched at"
                    description="When an episode counts as watched"
                    value={settings.watchedThreshold}
                    options={['50%', '80%', '90%', '100%'] as const}
                    onSelect={(watchedThreshold) =>
                      onUpdateSettings({ watchedThreshold })
                    }
                  />
                  <PlayerOptionCard
                    title="Default quality"
                    description="Picked automatically when an episode starts"
                    value={settings.defaultPlayerQuality}
                    options={['Auto', 'Highest', '1080p', '720p', '480p'] as const}
                    onSelect={(defaultPlayerQuality) => {
                      onUpdateSettings({ defaultPlayerQuality });
                      if (
                        defaultPlayerQuality === 'Auto' ||
                        defaultPlayerQuality === '1080p' ||
                        defaultPlayerQuality === '720p'
                      ) {
                        onUpdateQuality(defaultPlayerQuality);
                      } else if (defaultPlayerQuality === 'Highest') {
                        onUpdateQuality('1080p');
                      }
                    }}
                  />
                  <PlayerOptionCard
                    title="Buffer size"
                    description="How many seconds ahead the player preloads in memory"
                    value={settings.bufferSize}
                    options={['Automatic', '5s', '10s', '20s', '30s', '60s'] as const}
                    onSelect={(bufferSize) => onUpdateSettings({ bufferSize })}
                  />
                  <PlayerOptionCard
                    title="Performance mode"
                    description="Reduce heavy blurs & effects on budget phones or Smart TVs"
                    value={settings.performanceMode ?? 'auto'}
                    options={['auto', 'on', 'off'] as const}
                    formatValue={(mode) =>
                      mode === 'on'
                        ? 'Smooth (Low-End)'
                        : mode === 'off'
                          ? 'Standard (Full)'
                          : 'Auto'
                    }
                    onSelect={(performanceMode) => onUpdateSettings({ performanceMode })}
                  />
                  <PlayerOptionCard
                    title="Playback speed"
                    description="Kept between episodes, and by the player's own slider"
                    value={settings.playbackSpeed}
                    options={['0.5x', '1x', '1.25x', '1.5x', '2x'] as const}
                    onSelect={(playbackSpeed) => onUpdateSettings({ playbackSpeed })}
                  />
                  <PlayerOptionCard
                    title="Preferred audio language"
                    description="Chosen when a stream carries several dubs"
                    value={settings.preferredAudioLanguage}
                    options={['Automatic', 'Japanese', 'English', 'Hindi'] as const}
                    onSelect={(preferredAudioLanguage) =>
                      onUpdateSettings({ preferredAudioLanguage })
                    }
                  />
                  <PlayerOptionCard
                    title="Second choice audio"
                    description="Used when the first choice is not in the stream"
                    value={settings.secondChoiceAudio}
                    options={['Automatic', 'Japanese', 'English'] as const}
                    onSelect={(secondChoiceAudio) =>
                      onUpdateSettings({ secondChoiceAudio })
                    }
                  />
                  <PlayerOptionCard
                    title="Default screen ratio"
                    description="How the picture fits the player (Normal default)"
                    value={settings.defaultScreenSize}
                    options={['Normal', 'Fit', 'Zoom', 'Stretch'] as const}
                    onSelect={(defaultScreenSize) =>
                      onUpdateSettings({ defaultScreenSize })
                    }
                  />
                  <PlayerOptionCard
                    title="Subtitle sync delay"
                    description="Adjust subtitle timing earlier (-) or later (+)"
                    value={settings.subtitleDelaySeconds}
                    options={[-2, -1, -0.5, -0.2, 0, 0.2, 0.5, 1, 2, 5] as const}
                    formatValue={(v) =>
                      v === 0 ? '0.0s (Synced)' : `${v > 0 ? '+' : ''}${v}s`
                    }
                    onSelect={(subtitleDelaySeconds) =>
                      onUpdateSettings({ subtitleDelaySeconds })
                    }
                  />
                  <PlayerOptionCard
                    title="Audio sync delay"
                    description="Sync audio timing with video frames"
                    value={settings.audioDelaySeconds}
                    options={[-1, -0.5, -0.2, 0, 0.2, 0.5, 1, 2] as const}
                    formatValue={(v) =>
                      v === 0 ? '0.0s (Synced)' : `${v > 0 ? '+' : ''}${v}s`
                    }
                    onSelect={(audioDelaySeconds) =>
                      onUpdateSettings({ audioDelaySeconds })
                    }
                  />
                  <PlayerToggleCard
                    checked={settings.preferDubbedAudio}
                    title="Prefer dubbed audio"
                    description="Use dub first when available"
                    onToggle={() => {
                      const next = !settings.preferDubbedAudio;
                      onUpdateSettings({
                        preferDubbedAudio: next,
                        defaultAudio: next ? 'DUB' : 'SUB',
                        preferredAudioLanguage: next ? 'English' : 'Japanese',
                      });
                    }}
                  />
                  <PlayerToggleCard
                    checked={settings.showClockAndFinishTime}
                    title="Clock and finishing time"
                    description="Show the time now and when the episode ends"
                    onToggle={() =>
                      onUpdateSettings({
                        showClockAndFinishTime: !settings.showClockAndFinishTime,
                      })
                    }
                  />
                  <PlayerToggleCard
                    checked={settings.holdToChangeSpeed}
                    title="Hold to change speed"
                    description="Press and hold the picture to play at 2x"
                    onToggle={() =>
                      onUpdateSettings({
                        holdToChangeSpeed: !settings.holdToChangeSpeed,
                      })
                    }
                  />
                  <PlayerOptionCard
                    title="Hold speed"
                    description="Temporary speed while the picture is held"
                    value={settings.holdSpeed}
                    options={['1.5x', '2x', '3x'] as const}
                    onSelect={(holdSpeed) => onUpdateSettings({ holdSpeed })}
                  />
                  <PlayerToggleCard
                    checked={settings.brightnessVolumeGestures}
                    title="Brightness and volume gestures"
                    description="Swipe up and down over the picture"
                    onToggle={() =>
                      onUpdateSettings({
                        brightnessVolumeGestures: !settings.brightnessVolumeGestures,
                      })
                    }
                  />
                  <PlayerToggleCard
                    checked={settings.dragToSeek}
                    title="Drag to seek"
                    description="Swipe left and right to move through the episode"
                    onToggle={() =>
                      onUpdateSettings({ dragToSeek: !settings.dragToSeek })
                    }
                  />
                  <PlayerToggleCard
                    checked={settings.statusBarOverPlayer}
                    title="Status bar over the player"
                    description="Show the clock and battery with the player's controls"
                    onToggle={() =>
                      onUpdateSettings({
                        statusBarOverPlayer: !settings.statusBarOverPlayer,
                      })
                    }
                  />
                </div>
              )}





              {activeSub === 'notif' && (() => {
                const iosNeedsInstall =
                  pushCapability.iosNeedsHomeScreen || isIosNeedingHomeScreenForNotifications();
                const handleAskNotifPerm = async () => {
                  setIsRequestingNotifPerm(true);
                  const pushRes = onEnableMobilePush
                    ? await onEnableMobilePush()
                    : { ok: false, subscribed: false, error: undefined };
                  const result = getNotificationPermissionState();
                  setNotifPermission(result);
                  const updatedCap = await getWebPushCapabilityState();
                  setPushCapability(updatedCap);
                  setIsRequestingNotifPerm(false);
                  if (result === 'granted') {
                    onShowToast?.(
                      updatedCap.subscribed || pushRes.subscribed
                        ? 'Mobile background push & alerts active'
                        : pushRes.error || 'Device notifications enabled'
                    );
                  } else if (result === 'denied') {
                    onShowToast?.('Notifications blocked in browser settings');
                  } else if (result === 'unsupported') {
                    onShowToast?.('In-app alerts active (install PWA on phone for top-bar push)');
                  } else if (pushRes.error) {
                    onShowToast?.(pushRes.error);
                  }
                };

                const handleSendTestAlert = async () => {
                  triggerHaptic('light');
                  const item: AppNotificationItem = {
                    id: `test-${Date.now()}`,
                    kind: 'test',
                    title: 'BURG Notifications Ready',
                    body: 'You will get alerts when tracked anime or scheduled episodes air.',
                    createdAt: Date.now(),
                    read: true,
                  };
                  onRecordTestNotification?.(item);
                  let sentSystem = false;
                  if (notifPermission === 'default') {
                    const perm = await requestBrowserNotificationPermission();
                    setNotifPermission(perm);
                    if (perm === 'granted') {
                      if (onEnableMobilePush) {
                        void onEnableMobilePush().then(() => {
                          void getWebPushCapabilityState().then(setPushCapability);
                        });
                      }
                      sentSystem = await dispatchSystemNotification({
                        title: item.title,
                        body: item.body,
                        tag: 'burg-test-alert',
                      });
                    }
                  } else if (notifPermission === 'granted') {
                    sentSystem = await dispatchSystemNotification({
                      title: item.title,
                      body: item.body,
                      tag: 'burg-test-alert',
                    });
                  }
                  onShowToast?.(
                    sentSystem
                      ? 'Test alert sent to your device & Notification Inbox'
                      : 'Test alert added (in-app notifications working)'
                  );
                };

                const handleTestClosedAppPush = async () => {
                  if (!onTestBackgroundPush) return;
                  triggerHaptic('light');
                  setIsTestingBgPush(true);
                  const res = await onTestBackgroundPush();
                  setNotifPermission(getNotificationPermissionState());
                  const updatedCap = await getWebPushCapabilityState();
                  setPushCapability(updatedCap);
                  setIsTestingBgPush(false);
                  if (res.ok) {
                    onShowToast?.(
                      'Push queued for 5s! Minimize or close BURG now — notification will show on top'
                    );
                  } else {
                    onShowToast?.(
                      res.error || 'Enable notifications or install BURG app to receive closed-app push'
                    );
                  }
                };

                const scheduleItemMap = new Map(
                  scheduleItems.map((it) => [`${it.media.id}-${it.episodeNumber}`, it])
                );

                return (
                  <div className="space-y-3 pt-3">
                    {onOpenNotificationsCenter && (
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light');
                          onOpenNotificationsCenter();
                        }}
                        style={{
                          borderColor: 'rgba(var(--burg-accent-rgb, 244, 117, 33), 0.34)',
                          backgroundColor: 'rgba(var(--burg-accent-rgb, 244, 117, 33), 0.1)',
                        }}
                        className="app-press w-full rounded-2xl border p-3.5 flex items-center justify-between gap-3 text-left transition-colors hover:brightness-110 cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                            style={{
                              backgroundColor: 'var(--burg-accent, #f47521)',
                              color: 'var(--burg-accent-fg, #000000)',
                            }}
                          >
                            <Bell className="w-4 h-4" />
                          </span>
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-white truncate">
                              Open Notifications Center
                            </p>
                            <p className="text-[11px] text-zinc-400 truncate tabular-nums">
                              {unreadNotificationCount > 0
                                ? `${unreadNotificationCount} unread alerts · ${notificationInbox.length} total`
                                : `${notificationInbox.length} alerts & upcoming episode drops`}
                            </p>
                          </div>
                        </div>
                        <ChevronRight
                          className="w-4 h-4 shrink-0"
                          style={{ color: 'var(--burg-accent, #f47521)' }}
                        />
                      </button>
                    )}

                    {/* Device Permission & Mobile Background Push Card */}
                    <div className="rounded-2xl bg-[#111216] border border-zinc-800 p-4 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-bold text-white">Mobile &amp; Device Push</p>
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                                pushCapability.subscribed && notifPermission === 'granted'
                                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                  : notifPermission === 'granted'
                                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                    : notifPermission === 'denied'
                                      ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                                      : notifPermission === 'default'
                                        ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                        : 'bg-zinc-800 text-zinc-300 border border-zinc-700'
                              }`}
                            >
                              {pushCapability.subscribed && notifPermission === 'granted'
                                ? 'Background Push Active'
                                : notifPermission === 'granted'
                                  ? 'Allowed'
                                  : notifPermission === 'denied'
                                    ? 'Blocked in Browser'
                                    : notifPermission === 'default'
                                      ? 'Permission Needed'
                                      : 'In-App Only'}
                            </span>
                          </div>
                          <p className="text-[11px] text-zinc-400 mt-1 leading-relaxed">
                            {pushCapability.subscribed && notifPermission === 'granted'
                              ? 'Top-bar mobile notifications work even when BURG is minimized or closed.'
                              : notifPermission === 'granted'
                                ? 'Device notifications are allowed. Tap below to verify closed-app mobile push.'
                                : notifPermission === 'denied'
                                  ? 'Browser permission is blocked. Open browser Site Settings → Notifications → Allow for mobile top-bar alerts.'
                                  : iosNeedsInstall
                                    ? 'On iPhone/iPad, tap Share → Add to Home Screen first to receive mobile top-bar notifications when closed.'
                                    : pushCapability.inIframe
                                      ? 'You are viewing inside a preview frame. Install the app or open the direct URL on your phone for closed-app mobile push.'
                                      : 'Enable mobile push so new episodes and reminders appear at the top of your phone even when the app is closed.'}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {(notifPermission === 'default' ||
                          (notifPermission === 'granted' &&
                            pushCapability.supported &&
                            !pushCapability.subscribed)) && (
                          <button
                            type="button"
                            disabled={isRequestingNotifPerm}
                            onClick={() => void handleAskNotifPerm()}
                            className="app-press min-h-[38px] px-3.5 rounded-xl bg-[#f47521] hover:bg-[#ff8638] text-black text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                          >
                            {isRequestingNotifPerm ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Bell className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {notifPermission === 'granted'
                                ? 'Connect Background Push'
                                : 'Allow Mobile Notifications'}
                            </span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleSendTestAlert()}
                          className="app-press min-h-[38px] px-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5 text-[#f47521]" />
                          <span>Send Test Now</span>
                        </button>
                        {onTestBackgroundPush && notifPermission !== 'denied' && (
                          <button
                            type="button"
                            disabled={isTestingBgPush}
                            onClick={() => void handleTestClosedAppPush()}
                            className="app-press min-h-[38px] px-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                          >
                            {isTestingBgPush ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#f47521]" />
                            ) : (
                              <Bell className="w-3.5 h-3.5 text-emerald-400" />
                            )}
                            <span>Test Closed-App Push (5s)</span>
                          </button>
                        )}
                      </div>

                      {!isAppDownloaded && (
                        <div className="pt-1 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80">
                          <span className="text-[11px] text-zinc-400">
                            For best background mobile delivery, install BURG to your home screen.
                          </span>
                          <PWAInstallButton />
                        </div>
                      )}
                    </div>

                    {/* Alert Toggles */}
                    <div className="rounded-2xl bg-[#111216] border border-zinc-800 px-3.5">
                      <ToggleSwitch
                        checked={settings.newEpisodeAlerts}
                        label="New Episode Alerts"
                        description="Push notifications when titles in My List, Continue Watching, AniList, or MAL drop a new episode"
                        onToggle={() => {
                          const next = !settings.newEpisodeAlerts;
                          onUpdateSettings({ newEpisodeAlerts: next });
                          if (next) {
                            if (onEnableMobilePush) {
                              void onEnableMobilePush().then(() => {
                                setNotifPermission(getNotificationPermissionState());
                                void getWebPushCapabilityState().then(setPushCapability);
                              });
                            } else if (getNotificationPermissionState() === 'default') {
                              void requestBrowserNotificationPermission().then(setNotifPermission);
                            }
                          }
                        }}
                      />
                      <ToggleSwitch
                        checked={settings.liveAiringReminders}
                        label="Live Airing Reminders & Badges"
                        description="Push reminders 15m before & at air time for Schedule bells + show Home live badges"
                        onToggle={() => {
                          const next = !settings.liveAiringReminders;
                          onUpdateSettings({ liveAiringReminders: next });
                          if (next) {
                            if (onEnableMobilePush) {
                              void onEnableMobilePush().then(() => {
                                setNotifPermission(getNotificationPermissionState());
                                void getWebPushCapabilityState().then(setPushCapability);
                              });
                            } else if (getNotificationPermissionState() === 'default') {
                              void requestBrowserNotificationPermission().then(setNotifPermission);
                            }
                          }
                        }}
                      />
                    </div>

                    {/* Active Scheduled Reminders */}
                    <div className="rounded-2xl bg-[#111216] border border-zinc-800 p-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                          Schedule Reminders ({scheduleReminderIds.length})
                        </p>
                      </div>
                      {scheduleReminderIds.length === 0 ? (
                        <p className="text-xs text-zinc-500">
                          No reminders set yet. Tap the bell icon on any show in Schedule to get notified before it airs.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {scheduleReminderIds.map((remKey) => {
                            const matched = scheduleItemMap.get(remKey);
                            const fallbackSep = remKey.lastIndexOf('-');
                            const mediaId =
                              matched?.media.id ??
                              (fallbackSep > 0 ? remKey.slice(0, fallbackSep) : remKey);
                            const epLabel =
                              matched?.episodeNumber ??
                              (fallbackSep > 0 ? remKey.slice(fallbackSep + 1) : '');
                            const savedObj = savedTitleLookup[mediaId];
                            const labelTitle =
                              matched?.media.title ?? savedObj?.title ?? mediaId;
                            const airTimeLabel = matched
                              ? new Date(matched.airingAt * 1000).toLocaleString([], {
                                  weekday: 'short',
                                  hour: 'numeric',
                                  minute: '2-digit',
                                })
                              : 'Scheduled';
                            return (
                              <div
                                key={remKey}
                                className="flex items-center justify-between gap-2.5 rounded-xl bg-[#0b0c10] border border-zinc-800/80 px-3 py-2"
                              >
                                <button
                                  type="button"
                                  onClick={() => onOpenNotificationMedia?.(mediaId)}
                                  className="min-w-0 text-left flex-1 cursor-pointer"
                                >
                                  <p className="text-xs font-bold text-white truncate">
                                    {labelTitle}
                                  </p>
                                  <p className="text-[11px] text-zinc-400 truncate tabular-nums">
                                    {epLabel ? `Ep ${epLabel} · ` : ''}
                                    {airTimeLabel}
                                  </p>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onRemoveScheduleReminder?.(remKey)}
                                  className="min-h-[30px] px-2.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] font-semibold text-zinc-300 hover:text-white cursor-pointer shrink-0"
                                >
                                  Remove
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Recent Alerts Inbox */}
                    <div className="rounded-2xl bg-[#111216] border border-zinc-800 p-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                          Recent Alerts ({notificationInbox.length})
                        </p>
                        {notificationInbox.length > 0 && (
                          <button
                            type="button"
                            onClick={() => onClearNotifications?.()}
                            className="text-[11px] font-semibold text-zinc-400 hover:text-white cursor-pointer"
                          >
                            Clear All
                          </button>
                        )}
                      </div>
                      {notificationInbox.length === 0 ? (
                        <p className="text-xs text-zinc-500">
                          No recent episode alerts yet. Tap &ldquo;Send Test Notification&rdquo; above to verify alerts on your device.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {notificationInbox.map((alertItem) => (
                            <button
                              key={alertItem.id}
                              type="button"
                              onClick={() => {
                                if (alertItem.mediaId) {
                                  onOpenNotificationMedia?.(alertItem.mediaId);
                                }
                              }}
                              className="w-full text-left rounded-xl bg-[#0b0c10] hover:bg-zinc-900/90 border border-zinc-800/80 px-3 py-2.5 flex items-start justify-between gap-2.5 cursor-pointer transition-colors"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-white truncate">
                                  {alertItem.title}
                                </p>
                                <p className="text-[11px] text-zinc-400 mt-0.5 leading-snug">
                                  {alertItem.body}
                                </p>
                              </div>
                              <span className="text-[10px] text-zinc-500 shrink-0 tabular-nums">
                                {new Date(alertItem.createdAt).toLocaleTimeString([], {
                                  hour: 'numeric',
                                  minute: '2-digit',
                                })}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              {activeSub === 'audio' && (
                <>
                  <OptionCycleRow
                    label="Default Audio Track"
                    description="Preferred spoken language when opening an anime"
                    value={settings.defaultAudio}
                    options={['SUB', 'DUB'] as const}
                    formatValue={(v) => (v === 'SUB' ? 'SUB (Japanese)' : 'DUB (English)')}
                    onSelect={(defaultAudio) =>
                      onUpdateSettings({
                        defaultAudio,
                        preferDubbedAudio: defaultAudio === 'DUB',
                        preferredAudioLanguage: defaultAudio === 'DUB' ? 'English' : 'Japanese',
                      })
                    }
                  />
                  <OptionCycleRow
                    label="Preferred Audio Language"
                    description="Automatically select this spoken track when available on a source"
                    value={settings.preferredAudioLanguage}
                    options={['Automatic', 'Japanese', 'English', 'Hindi'] as const}
                    onSelect={(preferredAudioLanguage) => {
                      const nextIsDub =
                        preferredAudioLanguage === 'English' ||
                        preferredAudioLanguage === 'Hindi';
                      const nextDefaultAudio =
                        preferredAudioLanguage === 'Automatic'
                          ? settings.defaultAudio
                          : nextIsDub
                            ? 'DUB'
                            : 'SUB';
                      onUpdateSettings({
                        preferredAudioLanguage,
                        defaultAudio: nextDefaultAudio,
                        preferDubbedAudio: nextDefaultAudio === 'DUB',
                      });
                    }}
                  />
                  <OptionCycleRow
                    label="Second Choice Audio"
                    description="Fallback audio language when your primary choice is unavailable"
                    value={settings.secondChoiceAudio}
                    options={['Automatic', 'Japanese', 'English', 'Hindi'] as const}
                    onSelect={(secondChoiceAudio) => onUpdateSettings({ secondChoiceAudio })}
                  />
                  <ToggleSwitch
                    checked={settings.normalizeAudio}
                    label="Volume Normalization"
                    description="Keep dialogue and action audio levels balanced"
                    onToggle={() =>
                      onUpdateSettings({ normalizeAudio: !settings.normalizeAudio })
                    }
                  />
                  <div className="py-3 border-b border-zinc-800/80 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-[13px] font-semibold text-white">Audio Sync Delay</p>
                        <p className="text-[11px] text-zinc-400">
                          Delay or advance audio relative to video
                        </p>
                      </div>
                      <span className="text-xs font-bold font-mono text-[#f47521] tabular-nums">
                        {settings.audioDelaySeconds === 0
                          ? '0.0s'
                          : `${settings.audioDelaySeconds > 0 ? '+' : ''}${settings.audioDelaySeconds.toFixed(1)}s`}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-2}
                      max={5}
                      step={0.1}
                      value={settings.audioDelaySeconds}
                      onChange={(e) =>
                        onUpdateSettings({
                          audioDelaySeconds: Math.round(Number(e.target.value) * 10) / 10,
                        })
                      }
                      aria-label="Audio sync delay"
                      className="w-full accent-[#f47521] cursor-pointer"
                    />
                    <div className="grid grid-cols-5 gap-1.5">
                      {([-0.5, -0.2, 0, 0.2, 0.5] as const).map((delta) => (
                        <button
                          key={delta}
                          type="button"
                          onClick={() => {
                            if (delta === 0) {
                              onUpdateSettings({ audioDelaySeconds: 0 });
                            } else {
                              const next = Math.max(
                                -2,
                                Math.min(
                                  5,
                                  Math.round((settings.audioDelaySeconds + delta) * 10) / 10
                                )
                              );
                              onUpdateSettings({ audioDelaySeconds: next });
                            }
                          }}
                          className="py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-[11px] font-semibold text-white cursor-pointer"
                        >
                          {delta === 0 ? 'Reset' : `${delta > 0 ? '+' : ''}${delta}s`}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="py-3 border-b border-zinc-800/80 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-[13px] font-semibold text-white">Subtitle Sync Delay</p>
                        <p className="text-[11px] text-zinc-400">
                          Shift subtitle timing to match audio &amp; video
                        </p>
                      </div>
                      <span className="text-xs font-bold font-mono text-[#f47521] tabular-nums">
                        {settings.subtitleDelaySeconds === 0
                          ? '0.0s'
                          : `${settings.subtitleDelaySeconds > 0 ? '+' : ''}${settings.subtitleDelaySeconds.toFixed(1)}s`}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-10}
                      max={10}
                      step={0.2}
                      value={settings.subtitleDelaySeconds}
                      onChange={(e) =>
                        onUpdateSettings({
                          subtitleDelaySeconds: Math.round(Number(e.target.value) * 10) / 10,
                        })
                      }
                      aria-label="Subtitle sync delay"
                      className="w-full accent-[#f47521] cursor-pointer"
                    />
                    <div className="grid grid-cols-5 gap-1.5">
                      {([-0.5, -0.2, 0, 0.2, 0.5] as const).map((delta) => (
                        <button
                          key={delta}
                          type="button"
                          onClick={() => {
                            if (delta === 0) {
                              onUpdateSettings({ subtitleDelaySeconds: 0 });
                            } else {
                              const next = Math.max(
                                -10,
                                Math.min(
                                  10,
                                  Math.round((settings.subtitleDelaySeconds + delta) * 10) / 10
                                )
                              );
                              onUpdateSettings({ subtitleDelaySeconds: next });
                            }
                          }}
                          className="py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-[11px] font-semibold text-white cursor-pointer"
                        >
                          {delta === 0 ? 'Reset' : `${delta > 0 ? '+' : ''}${delta}s`}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {activeSub === 'account' && (
                <div className="space-y-2.5 pt-3">
                  {onOpenProfile && (
                    <button
                      type="button"
                      onClick={onOpenProfile}
                      className="w-full min-h-[48px] px-3.5 flex items-center justify-between gap-3 rounded-xl bg-[#14151b] hover:bg-[#1b1d26] border border-[#f47521]/40 cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-extrabold text-white shrink-0 overflow-hidden"
                          style={{ backgroundColor: activeProfile.accent }}
                        >
                          {activeProfile.avatar ? (
                            <img
                              src={activeProfile.avatar}
                              alt={activeProfile.name}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            (activeProfile.name.trim()[0] || 'U').toUpperCase()
                          )}
                        </span>
                        <div className="min-w-0 text-left">
                          <p className="text-[13px] font-bold text-white truncate">
                            Active Profile: {activeProfile.name}
                          </p>
                          <p className="text-[11px] text-zinc-400 truncate">
                            Switch profile or change profile names
                          </p>
                        </div>
                      </div>
                      <span className="text-xs font-bold text-[#f47521] shrink-0">Switch ›</span>
                    </button>
                  )}
                  {googleUser ? (
                    <div className="flex items-center justify-between gap-2.5 bg-[#111216] border border-zinc-800 rounded-xl p-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {googleUser.photoURL && (
                          <img
                            src={googleUser.photoURL}
                            alt={googleUser.displayName}
                            referrerPolicy="no-referrer"
                            className="w-8 h-8 rounded-full object-cover shrink-0"
                          />
                        )}
                        <div className="min-w-0">
                          <p className="text-[13px] font-bold text-white truncate">
                            Google: {googleUser.displayName}
                          </p>
                          <p className="text-[11px] text-zinc-400 truncate">{googleUser.email}</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={onGoogleSignOut}
                        className="min-h-[32px] px-3 inline-flex items-center gap-1 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] font-semibold text-zinc-200 cursor-pointer shrink-0"
                      >
                        <LogOut className="w-3 h-3" />
                        <span>Sign Out</span>
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isSigningInGoogle}
                      onClick={onGoogleSignIn}
                      className="w-full min-h-[44px] px-3.5 flex items-center justify-between rounded-xl bg-[#111216] hover:bg-[#191b22] border border-zinc-800 cursor-pointer disabled:opacity-60"
                    >
                      <span className="inline-flex items-center gap-2 text-[13px] font-bold text-white">
                        {isSigningInGoogle && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#f47521]" />}
                        <span>Continue with Google</span>
                      </span>
                      <span className="text-xs font-bold text-[#f47521]">Sign In ›</span>
                    </button>
                  )}

                  {aniListAccount ? (
                    <div className="flex items-center justify-between gap-2.5 bg-[#111216] border border-zinc-800 rounded-xl p-3">
                      <div className="min-w-0">
                        <p className="text-[13px] font-bold text-white truncate">
                          AniList: {aniListAccount.name}
                        </p>
                        <p className="text-[11px] text-zinc-400 tabular-nums">
                          {aniListAccount.animeCount} anime · {aniListAccount.episodesWatched} eps
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={onDisconnectAniList}
                        className="min-h-[32px] px-3 inline-flex items-center gap-1 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] font-semibold text-zinc-200 cursor-pointer shrink-0"
                      >
                        <LogOut className="w-3 h-3" />
                        <span>Disconnect</span>
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSub(null);
                        onOpenAniListLogin();
                      }}
                      className="w-full min-h-[44px] px-3.5 flex items-center justify-between rounded-xl bg-[#111216] hover:bg-[#191b22] border border-zinc-800 cursor-pointer"
                    >
                      <span className="text-[13px] font-bold text-white">
                        Connect AniList Account
                      </span>
                      <span className="text-xs font-bold text-[#f47521]">Open ›</span>
                    </button>
                  )}

                  {malAccount ? (
                    <div className="flex items-center justify-between gap-2.5 bg-[#111216] border border-zinc-800 rounded-xl p-3">
                      <div className="min-w-0">
                        <p className="text-[13px] font-bold text-white truncate">
                          MyAnimeList: {malAccount.name}
                        </p>
                        <p className="text-[11px] text-zinc-400 tabular-nums">
                          {malAccount.animeCount} anime · {malAccount.episodesWatched} eps ·{' '}
                          {malAccount.authMode === 'oauth' ? 'OAuth 2.0' : 'Public Sync'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={onDisconnectMal}
                        className="min-h-[32px] px-3 inline-flex items-center gap-1 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] font-semibold text-zinc-200 cursor-pointer shrink-0"
                      >
                        <LogOut className="w-3 h-3" />
                        <span>Disconnect</span>
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSub(null);
                        onOpenMalLogin();
                      }}
                      className="w-full min-h-[44px] px-3.5 flex items-center justify-between rounded-xl bg-[#111216] hover:bg-[#191b22] border border-zinc-800 cursor-pointer"
                    >
                      <span className="text-[13px] font-bold text-white">
                        Connect MyAnimeList Account
                      </span>
                      <span className="text-xs font-bold text-[#5b8cff]">Open ›</span>
                    </button>
                  )}

                  <div className="rounded-2xl bg-[#111216] border border-zinc-800 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Monitor className="w-4 h-4 text-[#f47521] shrink-0" />
                        <div className="min-w-0">
                          <p className="text-[13px] font-bold text-white">Link a TV or Second Device</p>
                          <p className="text-[11px] text-zinc-400">
                            Sync your profiles, My List, progress, and settings with a 6-character code
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={isGeneratingTvCode}
                        onClick={async () => {
                          setTvPairStatus(null);
                          setIsGeneratingTvCode(true);
                          try {
                            const payload = buildCurrentBackupPayload();
                            const res = await fetch(resolveApiUrl('/api/tv-link'), {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ payload }),
                            });
                            const json = (await res.json().catch(() => null)) as {
                              ok?: boolean;
                              code?: string;
                              expiresAt?: number;
                              error?: string;
                            } | null;
                            if (!res.ok || !json?.ok || !json.code) {
                              throw new Error(json?.error || 'Unable to generate TV pairing code.');
                            }
                            setTvCode(json.code);
                            setTvCodeExpiresAt(json.expiresAt ?? null);
                            setTvPairStatus({
                              type: 'success',
                              text: `Code ${json.code} ready (valid for 10 min). Enter it on your TV or open the pair link.`,
                            });
                            onShowToast?.(`TV Pairing Code: ${json.code}`);
                          } catch (err) {
                            setTvPairStatus({
                              type: 'error',
                              text: (err as Error)?.message || 'Unable to generate pairing code.',
                            });
                          } finally {
                            setIsGeneratingTvCode(false);
                          }
                        }}
                        className="app-press min-h-[38px] px-3.5 rounded-xl bg-[#f47521] hover:bg-[#ff8638] text-black text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        {isGeneratingTvCode ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Monitor className="w-3.5 h-3.5" />
                        )}
                        <span>{tvCode ? 'Generate New Code' : 'Generate Pairing Code'}</span>
                      </button>

                      {tvCode && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(tvCode);
                              onShowToast?.(`Copied TV code ${tvCode}`);
                            }}
                            className="app-press min-h-[38px] px-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-mono font-bold text-[#f47521] inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            <span>{tvCode}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const url =
                                typeof window !== 'undefined'
                                  ? `${window.location.origin}/?tvPair=${encodeURIComponent(tvCode)}`
                                  : `/?tvPair=${encodeURIComponent(tvCode)}`;
                              void navigator.clipboard?.writeText(url);
                              onShowToast?.('Copied instant TV pairing link');
                            }}
                            className="app-press min-h-[38px] px-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Share2 className="w-3.5 h-3.5 text-[#f47521]" />
                            <span>Copy Pair Link</span>
                          </button>
                        </>
                      )}
                    </div>

                    {tvCode && tvCodeExpiresAt && (
                      <p className="text-[11px] font-mono text-zinc-400">
                        Active Code: <span className="text-white font-bold">{tvCode}</span> · Expires at{' '}
                        {new Date(tvCodeExpiresAt).toLocaleTimeString([], {
                          hour: 'numeric',
                          minute: '2-digit',
                        })}
                      </p>
                    )}

                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const clean = tvPairInput
                          .trim()
                          .toUpperCase()
                          .replace(/[^A-Z0-9]/g, '');
                        if (clean.length < 4) {
                          setTvPairStatus({
                            type: 'error',
                            text: 'Enter the 6-character code generated on your phone or PC.',
                          });
                          return;
                        }
                        setTvPairStatus(null);
                        setIsApplyingTvCode(true);
                        try {
                          const res = await fetch(resolveApiUrl(`/api/tv-link/${encodeURIComponent(clean)}`));
                          const json = (await res.json().catch(() => null)) as {
                            ok?: boolean;
                            payload?: unknown;
                            error?: string;
                          } | null;
                          if (!res.ok || !json?.ok || !json.payload) {
                            throw new Error(json?.error || 'Code expired or not found.');
                          }
                          const parsed = parseAndValidateBackup(
                            JSON.stringify(json.payload),
                            settings
                          );
                          onRestoreBackup?.(parsed.payload, 'merge', true);
                          setTvPairInput('');
                          setTvPairStatus({
                            type: 'success',
                            text: `Linked device cleanly (${parsed.summary.myListCount} My List · ${parsed.summary.continueWatchingCount} In Progress).`,
                          });
                        } catch (err) {
                          setTvPairStatus({
                            type: 'error',
                            text: (err as Error)?.message || 'Unable to link with that code.',
                          });
                        } finally {
                          setIsApplyingTvCode(false);
                        }
                      }}
                      className="pt-2 border-t border-zinc-800/80 flex items-center gap-2"
                    >
                      <input
                        type="text"
                        maxLength={12}
                        value={tvPairInput}
                        onChange={(e) => setTvPairInput(e.target.value.toUpperCase())}
                        placeholder="Enter pairing code (e.g. A7K9P2)"
                        aria-label="Enter TV pairing code"
                        className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-[#0b0c10] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white uppercase placeholder:text-zinc-600 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={isApplyingTvCode}
                        className="app-press h-10 px-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 shrink-0"
                      >
                        {isApplyingTvCode && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#f47521]" />}
                        <span>Link Device</span>
                      </button>
                    </form>

                    {tvPairStatus && (
                      <p
                        role="status"
                        className={`text-xs font-semibold ${
                          tvPairStatus.type === 'success' ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {tvPairStatus.text}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {activeSub === 'storage' && (
                <>
                  <div className="flex items-center justify-between gap-3 py-2.5 border-b border-zinc-800/80">
                    <div>
                      <p className="text-[13px] font-semibold text-white">Library &amp; Local Storage</p>
                      <p className="text-[11px] text-zinc-400 mt-0.5 tabular-nums">
                        {myListCount} My List · {continueCount} In Progress · {watchedCount} Watched ·{' '}
                        {storageStats.localKb} KB saved
                        {storageStats.quotaUsedMb !== null
                          ? ` · ${storageStats.quotaUsedMb} MB browser cache`
                          : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-3 py-2.5 border-b border-zinc-800/80">
                    <div>
                      <p className="text-[13px] font-semibold text-white">Catalog Cache</p>
                      <p className="text-[11px] text-zinc-400 mt-0.5">
                        AniList &amp; local poster cache active
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={onRefreshFeed}
                        className="min-h-[32px] px-3 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] font-semibold text-zinc-200 cursor-pointer"
                      >
                        Refresh
                      </button>
                      {onClearCache && (
                        <button
                          type="button"
                          disabled={isClearingCache}
                          onClick={async () => {
                            triggerHaptic('medium');
                            setIsClearingCache(true);
                            try {
                              await onClearCache();
                              setStorageStats((prev) => ({ ...prev, quotaUsedMb: 0 }));
                            } finally {
                              setIsClearingCache(false);
                            }
                          }}
                          className="min-h-[32px] px-3 rounded-full bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 border border-zinc-700 text-[11px] font-semibold text-zinc-200 cursor-pointer"
                        >
                          {isClearingCache ? 'Clearing...' : 'Clear Cache'}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-3 py-2.5 border-b border-zinc-800/80">
                    <div>
                      <p className="text-[13px] font-semibold text-white">Watch History ({activeProfile.name})</p>
                      <p className="text-[11px] text-zinc-400 mt-0.5">
                        Remove Continue Watching &amp; watched episodes for this profile
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={continueCount === 0 && watchedCount === 0}
                      onClick={() => {
                        triggerHaptic('medium');
                        onClearHistory();
                      }}
                      className="app-press min-h-[32px] px-3 rounded-full bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 border border-zinc-700 text-[11px] font-semibold text-zinc-200 cursor-pointer"
                    >
                      Clear History
                    </button>
                  </div>
                  <OptionCycleRow
                    label="Low-end device performance"
                    description="Strips blurs & extra motion for smoother scrolling and playback"
                    value={settings.performanceMode ?? 'auto'}
                    options={['auto', 'on', 'off'] as const}
                    formatValue={(mode) =>
                      mode === 'on'
                        ? 'Smooth (On)'
                        : mode === 'off'
                          ? 'Standard (Off)'
                          : 'Auto'
                    }
                    onSelect={(performanceMode) => onUpdateSettings({ performanceMode })}
                  />
                  {onResetSettings && (
                    <div className="flex items-center justify-between gap-3 py-2.5 border-b border-zinc-800/80">
                      <div>
                        <p className="text-[13px] font-semibold text-white">Reset App Settings</p>
                        <p className="text-[11px] text-zinc-400 mt-0.5">
                          Restore Player, Subtitles, Notifications, Audio &amp; Theme to defaults (keeps library)
                        </p>
                      </div>
                      {confirmResetSettings ? (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('medium');
                              onResetSettings();
                              setConfirmResetSettings(false);
                            }}
                            className="min-h-[32px] px-3 rounded-full bg-rose-600 hover:bg-rose-500 text-[11px] font-bold text-white cursor-pointer"
                          >
                            Confirm Reset
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmResetSettings(false)}
                            className="min-h-[32px] px-2.5 rounded-full bg-zinc-900 border border-zinc-700 text-[11px] font-semibold text-zinc-300 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmResetSettings(true)}
                          className="min-h-[32px] px-3 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] font-semibold text-zinc-200 cursor-pointer shrink-0"
                        >
                          Reset Defaults
                        </button>
                      )}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setBackupFeedback(null);
                      setActiveSub('backup');
                    }}
                    className="w-full mt-3 min-h-[46px] px-3.5 flex items-center justify-between rounded-xl bg-[#14151b] hover:bg-[#1c1e26] border border-[#f47521]/40 text-left cursor-pointer transition-colors"
                  >
                    <span className="inline-flex items-center gap-2 text-[13px] font-bold text-white">
                      <Database className="w-4 h-4 text-[#f47521]" />
                      <span>Backup &amp; Restore Library</span>
                    </span>
                    <span className="text-xs font-bold text-[#f47521]">Open ›</span>
                  </button>
                </>
              )}

              {activeSub === 'backup' && (
                <div className="space-y-4 pt-3">
                  {/* Live library snapshot */}
                  <div className="rounded-2xl bg-[#111216] border border-zinc-800 p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold uppercase tracking-wider text-[#f47521]">
                        Current Library Snapshot
                      </p>
                      <span className="text-[11px] font-mono text-zinc-400">
                        BURG v{CURRENT_APP_VERSION}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                      <div className="rounded-xl bg-[#0b0c10] border border-zinc-800/80 p-2.5">
                        <p className="text-[11px] text-zinc-400">Profiles</p>
                        <p className="text-base font-extrabold text-white tabular-nums">
                          {profiles.length}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#0b0c10] border border-zinc-800/80 p-2.5">
                        <p className="text-[11px] text-zinc-400">My List</p>
                        <p className="text-base font-extrabold text-white tabular-nums">
                          {myListCount}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#0b0c10] border border-zinc-800/80 p-2.5">
                        <p className="text-[11px] text-zinc-400">In Progress</p>
                        <p className="text-base font-extrabold text-white tabular-nums">
                          {continueCount}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#0b0c10] border border-zinc-800/80 p-2.5">
                        <p className="text-[11px] text-zinc-400">Watched Eps</p>
                        <p className="text-base font-extrabold text-white tabular-nums">
                          {watchedCount}
                        </p>
                      </div>
                    </div>
                    <p className="text-[11px] text-zinc-500 pt-1">
                      Includes profiles, watch progress, My List, watched episodes, reminders ({scheduleReminderIds.length}), servers, and player settings. Account tokens &amp; personal credentials are never exported.
                    </p>
                  </div>

                  {/* Export Backup Actions */}
                  <div className="rounded-2xl bg-[#111216] border border-zinc-800 p-4 space-y-3">
                    <div>
                      <h3 className="text-sm font-bold text-white">Create Backup</h3>
                      <p className="text-xs text-zinc-400 mt-0.5">
                        Save a portable <code className="text-zinc-300">.json</code> archive you can restore on any device or browser.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <button
                        type="button"
                        onClick={handleExportBackupFile}
                        className="app-press sm:col-span-2 min-h-[44px] px-4 rounded-xl bg-[#f47521] hover:bg-[#ff8638] text-black text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                      >
                        <Download className="w-4 h-4 shrink-0" />
                        <span>Download Backup (.json)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleShareOrCopyBackup()}
                        className="app-press min-h-[44px] px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs sm:text-sm font-semibold text-white inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                      >
                        <Share2 className="w-4 h-4 shrink-0 text-[#f47521]" />
                        <span>Share</span>
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyBackupJson()}
                      className="app-press w-full min-h-[40px] px-4 rounded-xl bg-[#0b0c10] hover:bg-zinc-900 border border-zinc-800 text-xs font-semibold text-zinc-200 inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                    >
                      <Copy className="w-3.5 h-3.5 text-[#f47521] shrink-0" />
                      <span>Copy Backup JSON to Clipboard</span>
                    </button>
                  </div>

                  {/* Restore Backup Actions */}
                  <div className="rounded-2xl bg-[#111216] border border-zinc-800 p-4 space-y-3">
                    <div>
                      <h3 className="text-sm font-bold text-white">Restore Backup</h3>
                      <p className="text-xs text-zinc-400 mt-0.5">
                        Choose a BURG <code className="text-zinc-300">.json</code> backup file or paste backup data to preview before restoring.
                      </p>
                    </div>

                    <input
                      ref={backupFileInputRef}
                      type="file"
                      accept=".json,application/json"
                      onChange={(e) => void handleBackupFileSelected(e)}
                      className="sr-only"
                      aria-label="Choose BURG backup JSON file"
                    />

                    <div className="flex flex-col sm:flex-row gap-2.5">
                      <button
                        type="button"
                        onClick={() => backupFileInputRef.current?.click()}
                        className="app-press flex-1 min-h-[44px] px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                      >
                        <Upload className="w-4 h-4 text-[#f47521] shrink-0" />
                        <span>Select Backup File (.json)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowPasteBackup((v) => !v);
                          setBackupFeedback(null);
                        }}
                        className="min-h-[44px] px-4 rounded-xl bg-[#0b0c10] hover:bg-zinc-900 border border-zinc-800 text-zinc-300 text-xs font-semibold cursor-pointer"
                      >
                        {showPasteBackup ? 'Hide Paste Box' : 'Paste JSON'}
                      </button>
                    </div>

                    {showPasteBackup && (
                      <div className="space-y-2 pt-1">
                        <textarea
                          rows={4}
                          value={pastedBackupJson}
                          onChange={(e) => setPastedBackupJson(e.target.value)}
                          placeholder='Paste your BURG backup JSON here ({"format":"burg-backup",...})'
                          className="w-full p-3 rounded-xl bg-[#0b0c10] border border-zinc-800 focus:border-[#f47521] text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={handleParsePastedBackup}
                          className="min-h-[38px] px-4 rounded-xl bg-[#f47521]/20 hover:bg-[#f47521]/30 border border-[#f47521]/40 text-xs font-bold text-[#f47521] cursor-pointer"
                        >
                          Verify &amp; Preview Backup
                        </button>
                      </div>
                    )}

                    {backupFeedback && (
                      <div
                        role="status"
                        className={`rounded-xl px-3.5 py-2.5 text-xs font-semibold flex items-start gap-2 ${
                          backupFeedback.type === 'success'
                            ? 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-300'
                            : 'bg-rose-500/10 border border-rose-500/30 text-rose-300'
                        }`}
                      >
                        {backupFeedback.type === 'success' ? (
                          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                        )}
                        <span>{backupFeedback.text}</span>
                      </div>
                    )}

                    {pendingBackup && (
                      <div className="rounded-xl bg-[#0b0c10] border border-[#f47521]/45 p-3.5 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-extrabold text-white">
                            Backup Ready to Restore
                          </p>
                          <span className="text-[11px] font-mono text-zinc-400">
                            {new Date(pendingBackup.summary.exportedAt).toLocaleDateString()} · v
                            {pendingBackup.summary.appVersion}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-xs text-zinc-300">
                          <span>Profiles: {pendingBackup.summary.profilesCount}</span>
                          <span>My List: {pendingBackup.summary.myListCount}</span>
                          <span>In Progress: {pendingBackup.summary.continueWatchingCount}</span>
                          <span>Watched Eps: {pendingBackup.summary.watchedEpisodesCount}</span>
                        </div>

                        {pendingBackup.summary.hasSettings && (
                          <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={restoreIncludeSettings}
                              onChange={(e) => setRestoreIncludeSettings(e.target.checked)}
                              className="w-4 h-4 accent-[#f47521]"
                            />
                            <span>Restore Player, Subtitle &amp; Server Settings too</span>
                          </label>
                        )}

                        <div className="flex flex-col sm:flex-row gap-2">
                          <button
                            type="button"
                            onClick={() => handleConfirmRestore('merge')}
                            className="app-press flex-1 min-h-[42px] px-3 rounded-xl bg-[#f47521] hover:bg-[#ff8638] text-black text-xs font-bold cursor-pointer"
                          >
                            Merge with Current
                          </button>
                          <button
                            type="button"
                            onClick={() => handleConfirmRestore('replace')}
                            className="app-press flex-1 min-h-[42px] px-3 rounded-xl bg-rose-600/90 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
                          >
                            Replace All Data
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeSub === 'feedback' && (() => {
                const { mailtoHref, fullBody, cleanSubject } = buildFeedbackTextBundle();
                return (
                  <div className="space-y-4 pt-3">
                    <div className="rounded-2xl bg-[#111216] border border-zinc-800 p-4 space-y-3">
                      <div className="flex items-center justify-between gap-3 flex-wrap">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <button
                            type="button"
                            onClick={() => (onGoHome ?? onClose)?.()}
                            aria-label="Return to BURG Home"
                            className="shrink-0 rounded-xl cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521]"
                          >
                            <img
                              src={BURG_LOGO_SRC}
                              alt="BURG"
                              referrerPolicy="no-referrer"
                              className="w-10 h-10 rounded-xl object-cover object-top border border-[#f47521]/45 hover:border-[#f47521] transition-colors"
                            />
                          </button>
                          <div className="min-w-0">
                            <p className="text-sm font-extrabold text-white">Send Feedback to BURG</p>
                            <p className="text-xs text-zinc-400 truncate">
                              Direct inbox: <span className="font-mono text-[#f47521]">{FEEDBACK_EMAIL}</span>
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(FEEDBACK_EMAIL);
                            onShowToast?.(`Copied ${FEEDBACK_EMAIL}`);
                          }}
                          className="app-press min-h-[34px] px-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] font-semibold text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5 text-[#f47521]" />
                          <span>Copy Email</span>
                        </button>
                      </div>

                      <div className="space-y-1.5">
                        <p className="text-xs font-semibold text-zinc-300">Category</p>
                        <div data-tv-row="true" className="flex flex-wrap gap-2">
                          {FEEDBACK_CATEGORIES.map((cat) => {
                            const selected = feedbackCategory === cat;
                            return (
                              <button
                                key={cat}
                                type="button"
                                onClick={() => {
                                  triggerHaptic('light');
                                  setFeedbackCategory(cat);
                                }}
                                className={`app-press min-h-[34px] px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                                  selected
                                    ? 'bg-[#f47521] text-black border-[#f47521]'
                                    : 'bg-[#0b0c10] text-zinc-300 border-zinc-800 hover:border-zinc-600'
                                }`}
                              >
                                {cat}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <form onSubmit={(e) => void handleSubmitDirectFeedback(e)} className="space-y-3">
                        <div className="space-y-1">
                          <label htmlFor="feedbackSubject" className="block text-xs font-semibold text-zinc-300">
                            Subject
                          </label>
                          <input
                            id="feedbackSubject"
                            type="text"
                            maxLength={120}
                            value={feedbackSubject}
                            onChange={(e) => setFeedbackSubject(e.target.value)}
                            placeholder={`Short summary (e.g. ${feedbackCategory})`}
                            className="w-full h-10 px-3 rounded-xl bg-[#0b0c10] border border-zinc-800 focus:border-[#f47521] text-xs text-white placeholder:text-zinc-600 focus:outline-none"
                          />
                        </div>

                        <div className="space-y-1">
                          <label htmlFor="feedbackBody" className="block text-xs font-semibold text-zinc-300">
                            Message
                          </label>
                          <textarea
                            id="feedbackBody"
                            rows={5}
                            maxLength={2000}
                            value={feedbackMessage}
                            onChange={(e) => setFeedbackMessage(e.target.value)}
                            placeholder="Tell us what happened, which anime/episode, or what feature you want next..."
                            className="w-full p-3 rounded-xl bg-[#0b0c10] border border-zinc-800 focus:border-[#f47521] text-xs text-white placeholder:text-zinc-600 focus:outline-none leading-relaxed"
                          />
                        </div>

                        <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={feedbackIncludeDevice}
                            onChange={(e) => setFeedbackIncludeDevice(e.target.checked)}
                            className="w-4 h-4 accent-[#f47521]"
                          />
                          <span>
                            Include app version (v{CURRENT_APP_VERSION}) &amp; platform ({activePlatform}) to help fix issues faster
                          </span>
                        </label>

                        {feedbackStatus && (
                          <div
                            role="status"
                            className={`rounded-xl px-3.5 py-2.5 text-xs font-semibold flex items-start gap-2 ${
                              feedbackStatus.type === 'success'
                                ? 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-300'
                                : 'bg-rose-500/10 border border-rose-500/30 text-rose-300'
                            }`}
                          >
                            {feedbackStatus.type === 'success' ? (
                              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                            ) : (
                              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                            )}
                            <span>{feedbackStatus.text}</span>
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                          <button
                            type="submit"
                            disabled={isSendingFeedback}
                            className="app-press min-h-[44px] px-4 rounded-xl bg-[#f47521] hover:bg-[#ff8638] disabled:opacity-60 text-black text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
                          >
                            {isSendingFeedback ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Send className="w-4 h-4" />
                            )}
                            <span>{isSendingFeedback ? 'Sending...' : 'Send Feedback'}</span>
                          </button>

                          <a
                            href={mailtoHref}
                            className="app-press min-h-[44px] px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs sm:text-sm font-bold text-white inline-flex items-center justify-center gap-2"
                          >
                            <ExternalLink className="w-4 h-4 text-[#f47521]" />
                            <span>Open Email App</span>
                          </a>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(
                              `To: ${FEEDBACK_EMAIL}\nSubject: ${cleanSubject}\n\n${fullBody}`
                            );
                            onShowToast?.('Copied full feedback message to clipboard');
                          }}
                          className="app-press w-full min-h-[38px] px-3 rounded-xl bg-[#0b0c10] hover:bg-zinc-900 border border-zinc-800 text-xs font-semibold text-zinc-300 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5 text-[#f47521]" />
                          <span>Copy Formatted Message for Email</span>
                        </button>
                      </form>
                    </div>
                  </div>
                );
              })()}

              {activeSub === 'about' && (
                <>
                  <button
                    type="button"
                    onClick={() => (onGoHome ?? onClose)?.()}
                    aria-label="Return to BURG Home"
                    className="w-full flex items-center gap-3 pb-3 mb-1 border-b border-zinc-800/80 text-left cursor-pointer group focus-visible:outline-2 focus-visible:outline-[#f47521] rounded-lg"
                  >
                    <img
                      src={BURG_LOGO_SRC}
                      alt="BURG logo"
                      referrerPolicy="no-referrer"
                      className="w-12 h-12 rounded-2xl object-cover object-top border border-[#f47521]/45 group-hover:border-[#f47521] shrink-0 transition-colors"
                    />
                    <div className="min-w-0">
                      <p className="font-display text-lg font-extrabold text-[#f47521] leading-tight">
                        BURG<span className="text-white">.</span>
                      </p>
                      <p className="text-xs text-zinc-400">
                        Curated Anime &amp; Series Streaming · Tap logo for Home
                      </p>
                    </div>
                  </button>
                  <div className="flex items-center justify-between py-2.5 border-b border-zinc-800/80 text-[13px]">
                    <span className="font-semibold text-white">App</span>
                    <span className="font-bold text-[#f47521]">BURG.</span>
                  </div>
                  <div className="flex items-center justify-between py-2.5 border-b border-zinc-800/80 text-[13px]">
                    <span className="font-semibold text-white">Version</span>
                    <span className="text-zinc-400 font-mono text-xs">{CURRENT_APP_VERSION}</span>
                  </div>

                  {/* BURG-Themed What's New Changelog Card */}
                  {(() => {
                    const activeVer = updateCheckResult?.hasUpdate
                      ? updateCheckResult.latestVersion
                      : cachedUpdateConfig.enabled
                        ? cachedUpdateConfig.latestVersion
                        : CURRENT_APP_VERSION;
                    const rawNotes = updateCheckResult?.hasUpdate
                      ? updateCheckResult.releaseNotes
                      : cachedUpdateConfig.enabled &&
                          cachedUpdateConfig.releaseNotes !== DEFAULT_APP_UPDATE_CONFIG.releaseNotes
                        ? cachedUpdateConfig.releaseNotes
                        : '';
                    const parsedNotes = rawNotes ? parseWhatsNewList(rawNotes) : [];
                    const highlights =
                      parsedNotes.length > 0 ? parsedNotes : BUILTIN_WHATS_NEW_HIGHLIGHTS;
                    return (
                      <div
                        className="my-3 rounded-2xl border p-4 space-y-2.5"
                        style={{
                          background:
                            'linear-gradient(145deg, rgba(var(--burg-accent-rgb, 244, 117, 33), 0.14), rgba(17, 18, 22, 0.96) 65%)',
                          borderColor: 'rgba(var(--burg-accent-rgb, 244, 117, 33), 0.35)',
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-white">
                            <Sparkles
                              className="w-3.5 h-3.5"
                              style={{ color: 'var(--burg-accent, #f47521)' }}
                            />
                            <span>What&apos;s New in BURG v{activeVer}</span>
                          </span>
                          <span
                            className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold"
                            style={{
                              backgroundColor: 'rgba(var(--burg-accent-rgb, 244, 117, 33), 0.2)',
                              color: 'var(--burg-accent, #f47521)',
                            }}
                          >
                            Release Notes
                          </span>
                        </div>
                        <ul className="space-y-1.5">
                          {highlights.map((item, idx) => (
                            <li
                              key={`${idx}-${item.slice(0, 20)}`}
                              className="flex items-start gap-2 text-xs text-zinc-200 leading-relaxed"
                            >
                              <span
                                className="w-1.5 h-1.5 rounded-full mt-1.5 shrink-0"
                                style={{ backgroundColor: 'var(--burg-accent, #f47521)' }}
                              />
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })()}

                  {/* Check for Updates Card */}
                  <div className="my-3 rounded-2xl bg-[#111216] border border-zinc-800 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-white">App Updates</p>
                        <p className="text-[11px] text-zinc-400 mt-0.5">
                          {lastCheckedAt
                            ? `Last checked ${new Date(lastCheckedAt).toLocaleTimeString([], {
                                hour: 'numeric',
                                minute: '2-digit',
                              })}`
                            : `Installed: BURG v${CURRENT_APP_VERSION}`}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={isCheckingUpdate}
                        onClick={() => void handleRunCheckForUpdates()}
                        className="app-press min-h-[38px] px-3.5 rounded-xl bg-[#f47521] hover:bg-[#ff8638] text-black text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-60"
                      >
                        {isCheckingUpdate ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        <span>{isCheckingUpdate ? 'Checking...' : 'Check for Updates'}</span>
                      </button>
                    </div>

                    {updateCheckError && (
                      <div
                        role="alert"
                        className="rounded-xl bg-rose-500/10 border border-rose-500/35 p-3.5 space-y-2.5"
                      >
                        <div className="flex items-start gap-2.5 text-xs">
                          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <p className="font-bold text-white">Update Check Failed</p>
                            <p className="text-rose-200/90 text-[11px] leading-relaxed mt-0.5">
                              {updateCheckError}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={isCheckingUpdate}
                          onClick={() => void handleRunCheckForUpdates()}
                          className="app-press min-h-[38px] px-3.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Try Again</span>
                        </button>
                      </div>
                    )}

                    {updateCheckResult?.warning && (
                      <div
                        role="status"
                        className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 flex items-start gap-2 text-[11px] text-amber-200"
                      >
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                        <span>{updateCheckResult.warning}</span>
                      </div>
                    )}

                    {updateCheckResult && !updateCheckResult.hasUpdate && (
                      <div
                        role="status"
                        className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-3.5 py-2.5 flex items-center gap-2.5 text-xs"
                      >
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        <div>
                          <p className="font-bold text-white">You are on the latest version</p>
                          <p className="text-emerald-200/80 text-[11px] mt-0.5">
                            BURG v{updateCheckResult.currentVersion} is up to date.
                          </p>
                        </div>
                      </div>
                    )}

                    {updateCheckResult && updateCheckResult.hasUpdate && (
                      <div
                        role="status"
                        className="rounded-xl bg-[#f47521]/10 border border-[#f47521]/40 p-3.5 space-y-2.5"
                      >
                        <div className="flex items-start gap-2">
                          <Sparkles className="w-4 h-4 text-[#f47521] shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <p className="text-xs font-extrabold text-white">
                              {updateCheckResult.updateSource === 'service-worker'
                                ? `Web update ready for v${updateCheckResult.latestVersion}`
                                : `New update available: v${updateCheckResult.latestVersion}`}
                            </p>
                            <ul className="mt-1 space-y-1">
                              {parseWhatsNewList(updateCheckResult.releaseNotes).map((line, i) => (
                                <li key={`${i}-${line.slice(0, 16)}`} className="text-[11px] text-zinc-200 flex items-start gap-1.5">
                                  <span className="w-1 h-1 rounded-full bg-[#f47521] mt-1.5 shrink-0" />
                                  <span>{line}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        </div>
                        {updateCheckResult.updateSource === 'service-worker' ? (
                          <button
                            type="button"
                            onClick={() => void handleApplyWebUpdate()}
                            className="app-press w-full min-h-[40px] px-3.5 rounded-xl bg-[#f47521] hover:bg-[#ff8638] text-black text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>Refresh to Apply Update</span>
                          </button>
                        ) : (
                          onOpenUpdateModal && (
                            <button
                              type="button"
                              onClick={() => onOpenUpdateModal(updateCheckResult)}
                              className="app-press w-full min-h-[40px] px-3.5 rounded-xl bg-[#f47521] hover:bg-[#ff8638] text-black text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Download &amp; Update</span>
                            </button>
                          )
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between py-2.5 border-b border-zinc-800/80 text-[13px]">
                    <span className="font-semibold text-white">Catalog Provider</span>
                    <span className="text-zinc-400 text-xs">AniList GraphQL (Live)</span>
                  </div>
                  <div className="flex items-center justify-between py-2.5 border-b border-zinc-800/80 text-[13px]">
                    <span className="font-semibold text-white">Active Profile</span>
                    <span className="text-zinc-400 text-xs">{activeProfile.name}</span>
                  </div>
                  {onChangePlatformPref && !isTvMode && (
                    <button
                      type="button"
                      onClick={() => {
                        const order: PlatformUiPreference[] = ['auto', 'ios', 'windows', 'mobile'];
                        const next = order[(order.indexOf(platformPref) + 1) % order.length];
                        onChangePlatformPref(next);
                      }}
                      className="w-full flex items-center justify-between py-2.5 border-b border-zinc-800/80 text-[13px] text-left cursor-pointer hover:bg-white/[0.02]"
                    >
                      <div>
                        <span className="font-semibold text-white block">Platform UI &amp; Settings</span>
                        <span className="text-[11px] text-zinc-400">
                          {activePlatform === 'ios'
                            ? 'iOS / iPadOS (Safe areas, AirPlay, Infuse/VLC)'
                            : activePlatform === 'windows'
                              ? 'Windows Desktop (Shortcuts, thin scrollbars, PotPlayer/MPV)'
                              : 'Standard Mobile / Touch layout'}
                        </span>
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs font-bold text-[#f47521] uppercase shrink-0">
                        <span>{platformPref}</span>
                        <ChevronRight className="w-3.5 h-3.5 text-zinc-500" />
                      </span>
                    </button>
                  )}
                  {onChangeTvModePref && (
                    <button
                      type="button"
                      onClick={() => {
                        const order: TvModePreference[] = ['auto', 'on', 'off'];
                        const next = order[(order.indexOf(tvModePref) + 1) % order.length];
                        onChangeTvModePref(next);
                      }}
                      className="w-full flex items-center justify-between py-2.5 border-b border-zinc-800/80 text-[13px] text-left cursor-pointer hover:bg-white/[0.02]"
                    >
                      <div>
                        <span className="font-semibold text-white block">Smart TV Mode</span>
                        <span className="text-[11px] text-zinc-400">
                          {isTvMode
                            ? '10-Foot UI + Remote D-Pad active'
                            : 'Mobile / Desktop layout'}
                        </span>
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs font-bold text-[#f47521] uppercase shrink-0">
                        <span>{tvModePref}</span>
                        <ChevronRight className="w-3.5 h-3.5 text-zinc-500" />
                      </span>
                    </button>
                  )}
                  {onOpenDonation && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSub(null);
                        onOpenDonation();
                      }}
                      className="w-full mt-3 min-h-[44px] px-3.5 flex items-center justify-between rounded-xl bg-[#f47521]/15 hover:bg-[#f47521]/25 border border-[#f47521]/40 text-left cursor-pointer transition-colors"
                    >
                      <span className="inline-flex items-center gap-2 text-[13px] font-bold text-white">
                        <Heart className="w-4 h-4 text-[#f47521]" />
                        <span>Support BURG. (Donate)</span>
                      </span>
                      <span className="text-xs font-bold text-[#f47521]">Open ›</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
