import { type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Globe,
  Loader2,
  Mic,
  MicOff,
  Play,
  RefreshCw,
  Search,
  Wand2,
  X,
} from 'lucide-react';
import { RollingDiceIcon, type DiceFace } from '@/src/components/RollingDiceIcon';
import { AdSlotBanner, AdsterraSocialBarLoader } from '@/src/components/AdSlotBanner';
import { AniListLoginModal } from '@/src/components/AniListLoginModal';
import { AnimeRouletteModal } from '@/src/components/AnimeRouletteModal';
import { AnimeCard, AnimeShelf } from '@/src/components/AnimeShelf';
import { AppUpdateModal } from '@/src/components/AppUpdateModal';
import { BottomNav } from '@/src/components/BottomNav';
import { BrowseView } from '@/src/components/BrowseView';
import { DetailView } from '@/src/components/DetailView';
import { DonationModal } from '@/src/components/DonationModal';
import { HeroCarousel } from '@/src/components/HeroCarousel';
import { InterstitialAdOverlay } from '@/src/components/InterstitialAdOverlay';
import { LeftSidebarNav } from '@/src/components/LeftSidebarNav';
import { MyListView } from '@/src/components/LibraryViews';
import { LiveEpisodesShelf } from '@/src/components/LiveEpisodesShelf';
import { MediaImage } from '@/src/components/MediaImage';
import { MyAnimeListLoginModal } from '@/src/components/MyAnimeListLoginModal';
import { NotificationsCenter } from '@/src/components/NotificationsCenter';
import { OfflineIndicator, PWAInstallButton } from '@/src/components/PWAInstallButton';
import { ProfileModal } from '@/src/components/ProfileModal';
import { RecapModal } from '@/src/components/RecapModal';
import { SearchOverlay } from '@/src/components/SearchOverlay';
import { ScheduleView } from '@/src/components/ScheduleView';
import { SeeAllModal } from '@/src/components/SeeAllModal';
import { SettingsView, type SettingsSectionId } from '@/src/components/SettingsView';
import { SplashScreen } from '@/src/components/SplashScreen';
import { TopBar } from '@/src/components/TopBar';
import { VideoPlayerModal } from '@/src/components/VideoPlayerModal';
import { searchAnimeByMood, type MoodSearchRecommendation } from '@/src/services/ai';
import { computeSimilarTitles } from '@/src/services/recommendations';
import { CATALOG, INITIAL_CONTINUE_WATCHING, VIEWER_PROFILES } from '@/src/data/catalog';
import {
  clearGoogleProfileHistory,
  fetchGoogleContinueWatching,
  fetchGoogleProfilesAndData,
  fetchGoogleWatchlistIds,
  isDeveloperGoogleUser,
  signInWithGoogle,
  signOutGoogle,
  subscribeGoogleAuth,
  syncGoogleContinueItem,
  syncGoogleProfileContinueItem,
  syncGoogleProfileWatchedEpisode,
  syncGoogleProfileWatchlistToggle,
  syncGoogleViewerProfile,
  syncGoogleWatchlistToggle,
  unmarkGoogleProfileWatchedEpisode,
} from '@/src/firebase';
import {
  changeAudio,
  changeAutoplay,
  changeQuality,
  getMySettings,
  lockAdminSession,
  prewarmEpisodeStream,
  setSelectedServerId,
  syncAdminServersFromCloud,
} from '@/src/services/servers.js';
import {
  ANILIST_TOKEN_STORAGE_KEY,
  AniListAuthError,
  extractWatchedEpisodeIdsFromAniList,
  fetchAniListCatalogue,
  fetchAniListHomeShelves,
  fetchAniListUserCollection,
  fetchAniListViewerWithToken,
  fetchLiveAiringEpisodes,
  lookupAniListUserByName,
  mergeAniListDetails,
  mergeAniListProgressIntoContinueWatching,
  type AniListHomeShelvesResult,
} from '@/src/services/anilist';
import { syncKitsuJikanWeeklySchedule } from '@/src/services/kitsu';
import {
  MAL_SESSION_STORAGE_KEY,
  MalAuthError,
  extractWatchedEpisodeIdsFromMal,
  fetchMalSessionAndList,
  logoutMalSession,
  mergeMalProgressIntoContinueWatching,
  syncEpisodeToMal,
} from '@/src/services/mal';
import {
  deduplicateMediaTitles,
  resolveAnimeDetailsAnySource,
  searchAllAnimeApis,
} from '@/src/services/search';
import { syncAdsConfigFromCloud } from '@/src/services/ads';
import {
  checkForAppUpdates,
  clearSkippedUpdateVersion,
  setSkippedUpdateVersion,
  type UpdateCheckResult,
} from '@/src/services/appUpdate';
import { syncDonationConfigFromCloud } from '@/src/services/donation';
import {
  applyBackupServerPrefsToStorage,
  parseAndValidateBackup,
  type BackupRestoreMode,
  type BurgBackupPayload,
} from '@/src/utils/backup';
import {
  collectDueEpisodeAlerts,
  dispatchSystemNotification,
  enableAndSyncWebPush,
  ensurePushServiceWorkerRegistration,
  readFiredNotificationKeys,
  readNotificationInbox,
  sendTestBackgroundPush,
  syncExistingWebPushPrefs,
  writeFiredNotificationKeys,
  writeNotificationInbox,
  type AppNotificationItem,
  type PushSyncPreferencesPayload,
} from '@/src/utils/notifications';
import {
  getSuggestedTitle,
  getTitleAutoSuggestions,
  runFuzzySearch,
  scoreTitleMatch,
  type FuzzyScoredTitle,
} from '@/src/utils/fuzzySearch';
import { applyBurgThemeColor, DEFAULT_THEME_COLOR } from '@/src/utils/theme';
import {
  clearRememberedMicrophonePermission,
  ensureMicrophoneAccess,
  markMicrophonePermissionGranted,
} from '@/src/utils/microphone';
import { computeWatchlistStats } from '@/src/utils/watchlistStats';
import {
  detectOsPlatform,
  isApkAppEnvironment,
  isIosStandaloneMode,
  readPlatformUiPreference,
  savePlatformUiPreference,
  shouldShowInstallPrompt,
  type DetectedOsPlatform,
  type PlatformUiPreference,
} from '@/src/utils/platform';
import { DEFAULT_SUBTITLE_SETTINGS } from '@/src/utils/subtitleStyle';
import { triggerHaptic } from '@/src/utils/haptics';
import {
  attachTvNavigation,
  detectLowSpecTvDevice,
  detectSmartTv,
  ensureTvInitialFocus,
  getDirectionFromEvent,
  handleDirectionalOrOkRemoteKey,
  isOkRemoteKey,
  readTvModePreference,
  saveTvModePreference,
  type TvModePreference,
} from '@/src/utils/tvNavigation';
import { stopAllVideos } from '@/src/utils/videoControl';
import type {
  AniListSyncedEntry,
  AniListViewerAccount,
  AppSettings,
  ContentCategory,
  ContinueWatchingItem,
  Episode,
  GoogleUserAccount,
  LiveAiringEpisode,
  LocalAppUser,
  MalSyncedEntry,
  MalViewerAccount,
  MediaTitle,
  NavTab,
  ProfileWatchData,
  ViewerProfile,
  WeeklyScheduleItem,
} from '@/src/types';

const PROFILE_ACCENTS = ['#f47521', '#eab308', '#38bdf8', '#a855f7', '#10b981', '#f43f5e'];

const EMPTY_PROFILE_DATA: ProfileWatchData = {
  continueWatching: [],
  watchedEpisodeIds: [],
  myListIds: [],
};

function sanitizeProfileHandle(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 20);
  return `@${slug || 'viewer'}`;
}

const STORAGE_KEYS = {
  myList: 'burg_my_list_v2',
  continueWatching: 'burg_continue_v2',
  profiles: 'burg_profiles_v1',
  activeProfileId: 'burg_active_profile_v1',
  profileDataById: 'burg_profile_data_v1',
  savedTitles: 'burg_saved_titles_v2',
  aniListAccount: 'burg_anilist_account_v1',
  aniListSkipped: 'burg_anilist_skipped_v1',
  malAccount: 'burg_mal_account_v1',
  localUser: 'burg_app_user_v1',
  settings: 'burg_app_settings_v1',
  cachedCatalogue: 'burg_catalogue_v2',
  cachedShelves: 'burg_home_shelves_v2',
  syncTime: 'burg_sync_time',
  scheduleItems: 'burg_schedule_cache_v1',
  scheduleSyncedAt: 'burg_schedule_synced_at_v1',
  scheduleReminders: 'burg_schedule_reminders_v1',
  watchedEpisodes: 'burg_watched_episodes_v1',
};

const DEFAULT_APP_SETTINGS: AppSettings = {
  playWhenOpened: true,
  openInExternalPlayer: false,
  externalPlayerApp: 'Ask every time',
  miniPlayerEnabled: true,
  showDetailsWhenPaused: true,
  autoSkipIntro: false,
  skipFillerEpisodes: false,
  skipButtonEnabled: true,
  skipButtonLength: '85s',
  watchedThreshold: '80%',
  defaultPlayerQuality: 'Highest',
  bufferSize: 'Automatic',
  playbackSpeed: '1x',
  preferredAudioLanguage: 'Automatic',
  secondChoiceAudio: 'Automatic',
  defaultScreenSize: 'Normal',
  preferDubbedAudio: false,
  showClockAndFinishTime: true,
  holdToChangeSpeed: true,
  holdSpeed: '2x',
  brightnessVolumeGestures: true,
  dragToSeek: true,
  statusBarOverPlayer: true,
  seekSeconds: 10,
  subtitlesEnabled: true,
  subtitleLanguage: 'English',
  subtitleSize: 'Medium',
  subtitleDelaySeconds: 0,
  audioDelaySeconds: 0,
  ...DEFAULT_SUBTITLE_SETTINGS,
  preferredServer: 'Primary (AniList CDN)',
  newEpisodeAlerts: true,
  liveAiringReminders: true,
  defaultAudio: 'SUB',
  normalizeAudio: false,
  windowsKeyboardShortcuts: true,
  iosAirPlayEnabled: true,
  performanceMode: 'auto',
  themeColor: DEFAULT_THEME_COLOR,
  showWatchlistStats: true,
};

function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

const LEGACY_FAKE_POSTER_RE =
  /(?:hero_shinobi_eclipse|poster_pirate_voyage|poster_blade_lantern|poster_titan_wall|poster_cursed_shrine|poster_striker_stadium)/i;

function scrubLegacyPoster(url?: string | null): string {
  const clean = typeof url === 'string' ? url.trim() : '';
  if (!clean || LEGACY_FAKE_POSTER_RE.test(clean)) return '';
  return clean;
}

function readContinueTransferFromUrl(): {
  item: ContinueWatchingItem;
  autoPlay: boolean;
  serverId: string | null;
} | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const titleId = params.get('cwTitle');
    if (!titleId) return null;
    const epNum = Math.max(1, Number(params.get('cwEp')) || 1);
    const seasonNum = Math.max(1, Number(params.get('cwSeason')) || 1);
    const totalEps = Math.max(epNum, Number(params.get('cwTotalEps')) || epNum);
    const totalSecs = Math.max(60, Number(params.get('cwTotal')) || 24 * 60);
    const watchSecs = Math.max(0, Math.min(totalSecs, Number(params.get('cwWatch')) || 0));
    const item: ContinueWatchingItem = {
      titleId,
      episodeId: params.get('cwEpId') || `${titleId}-s${seasonNum}-e${epNum}`,
      season: seasonNum,
      episodeNumber: epNum,
      totalEpisodes: totalEps,
      episodeTitle: params.get('cwEpTitle') || `Episode ${epNum}`,
      seriesTitle: params.get('cwSeries') || 'Continue Watching',
      poster: params.get('cwPoster') || '',
      watchedSeconds: Math.floor(watchSecs),
      totalSeconds: Math.floor(totalSecs),
    };
    return {
      item,
      autoPlay: params.get('cwPlay') === '1',
      serverId: params.get('cwServer'),
    };
  } catch {
    return null;
  }
}

function buildContinueFallbackTitle(item: ContinueWatchingItem): MediaTitle {
  const epCount = Math.max(item.episodeNumber, item.totalEpisodes ?? 12);
  const eps: Episode[] = Array.from({ length: Math.min(epCount, 24) }, (_, idx) => {
    const num = idx + 1;
    return {
      id: num === item.episodeNumber ? item.episodeId : `${item.titleId}-s${item.season}-e${num}`,
      season: item.season || 1,
      number: num,
      title: num === item.episodeNumber ? item.episodeTitle : `Episode ${num}`,
      durationMinutes: Math.max(1, Math.round((item.totalSeconds || 1440) / 60)),
      synopsis: '',
      thumbnail: item.poster,
      fileSizeMb: 320,
    };
  });
  return {
    id: item.titleId,
    title: item.seriesTitle,
    category: 'Series',
    rating: '8.4',
    year: 2024,
    seasonsCount: 1,
    episodesCount: epCount,
    genres: ['Anime'],
    synopsis: '',
    poster: item.poster,
    backdrop: item.poster,
    section: 'trending',
    episodes: eps,
  };
}

const HOME_GENRES = [
  'All',
  'Action',
  'Adventure',
  'Comedy',
  'Cyberpunk',
  'Dark Fantasy',
  'Demons',
  'Drama',
  'Ecchi',
  'Fantasy',
  'Game',
  'Harem',
  'Historical',
  'Horror',
  'Isekai',
  'Josei',
  'Magic',
  'Mahou Shoujo',
  'Martial Arts',
  'Mecha',
  'Military',
  'Music',
  'Mystery',
  'Parody',
  'Psychological',
  'Reincarnation',
  'Romance',
  'Samurai',
  'School',
  'Sci-Fi',
  'Seinen',
  'Shoujo',
  'Shounen',
  'Slice of Life',
  'Space',
  'Sports',
  'Super Power',
  'Supernatural',
  'Suspense',
  'Thriller',
  'Time Travel',
  'Vampire',
] as const;

const HOME_GENRE_ALIASES: Record<string, string[]> = {
  'time travel': ['time travel', 'time manipulation'],
  game: ['game', 'video games', 'virtual world', 'board game'],
  suspense: ['suspense', 'thriller', 'mystery'],
  'super power': ['super power', 'supernatural'],
  harem: ['harem', 'male harem', 'female harem'],
};

function matchesHomeGenre(genres: string[], selected: string): boolean {
  const clean = selected.trim().toLowerCase();
  if (!clean || clean === 'all') return true;
  const targets = HOME_GENRE_ALIASES[clean] ?? [clean];
  return genres.some((g) => {
    const gl = g.toLowerCase();
    return targets.some((t) => gl.includes(t));
  });
}

export default function App() {
  const [tvModePref, setTvModePref] = useState<TvModePreference>(() =>
    readTvModePreference()
  );
  const [isTvMode, setIsTvMode] = useState<boolean>(() =>
    detectSmartTv(readTvModePreference())
  );
  const handleChangeTvModePref = useCallback((nextPref: TvModePreference) => {
    saveTvModePreference(nextPref);
    setTvModePref(nextPref);
    setIsTvMode(detectSmartTv(nextPref));
  }, []);

  const [platformPref, setPlatformPref] = useState<PlatformUiPreference>(() =>
    readPlatformUiPreference()
  );
  const activePlatform: DetectedOsPlatform = useMemo(
    () => detectOsPlatform(platformPref),
    [platformPref]
  );
  const handleChangePlatformPref = useCallback((nextPref: PlatformUiPreference) => {
    savePlatformUiPreference(nextPref);
    setPlatformPref(nextPref);
  }, []);

  const [showSplash, setShowSplash] = useState<boolean>(
    () => !readContinueTransferFromUrl()
  );
  const handleSplashComplete = useCallback(() => {
    setShowSplash(false);
  }, []);
  const [activeNav, setActiveNav] = useState<NavTab>('home');
  const [activeCategory, setActiveCategory] = useState<ContentCategory>('Series');
  const [selectedTitle, setSelectedTitle] = useState<MediaTitle | null>(null);
  const [homeSearchQuery, setHomeSearchQuery] = useState('');
  const [homeSearchMode, setHomeSearchMode] = useState<'title' | 'mood'>('title');
  const [homeMoodResults, setHomeMoodResults] = useState<MoodSearchRecommendation[]>([]);
  const [homeMoodSummary, setHomeMoodSummary] = useState('');
  const [homeMoodLoading, setHomeMoodLoading] = useState(false);
  const [homeMoodError, setHomeMoodError] = useState<string | null>(null);
  const [homeMoodSearchedQuery, setHomeMoodSearchedQuery] = useState('');
  const homeMoodAbortRef = useRef<AbortController | null>(null);
  const [notificationsCenterOpen, setNotificationsCenterOpen] = useState(false);
  const [rouletteOpen, setRouletteOpen] = useState(false);
  const [rouletteDiceFace, setRouletteDiceFace] = useState<DiceFace>(5);
  const [isRollingDiceCta, setIsRollingDiceCta] = useState(false);
  const rouletteRollTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (rouletteRollTimerRef.current !== null) {
        window.clearTimeout(rouletteRollTimerRef.current);
      }
    };
  }, []);
  const [recapTarget, setRecapTarget] = useState<{
    title: MediaTitle;
    episode: Episode;
    watchedSeconds: number;
    totalSeconds: number;
    poster?: string;
  } | null>(null);
  const [homeSuggestionsDismissed, setHomeSuggestionsDismissed] = useState(false);
  const [homeActiveSuggestionIdx, setHomeActiveSuggestionIdx] = useState(-1);
  const [selectedGenre, setSelectedGenre] = useState<string>('All');
  const [inlineLiveResults, setInlineLiveResults] = useState<MediaTitle[] | null>(null);
  const [isFilteringInline, setIsFilteringInline] = useState(false);
  const [isWorldwideResult, setIsWorldwideResult] = useState(false);
  const [homeIsListening, setHomeIsListening] = useState(false);
  const [homeMicNotice, setHomeMicNotice] = useState<string | null>(null);
  const homeVoiceRecRef = useRef<{
    start: () => void;
    stop: () => void;
    abort?: () => void;
  } | null>(null);
  const [settingsInitialSection, setSettingsInitialSection] =
    useState<SettingsSectionId | null>(null);

  // Live AniList feed state keyed by ContentCategory (hydrated immediately from localStorage cache)
  const [aniListCache, setAniListCache] = useState<
    Partial<Record<ContentCategory, AniListHomeShelvesResult>>
  >(() => {
    const raw = readStorage<Record<string, AniListHomeShelvesResult>>(
      STORAGE_KEYS.cachedShelves,
      {}
    );
    const cleaned: Partial<Record<ContentCategory, AniListHomeShelvesResult>> = {};
    if (raw?.Series) cleaned.Series = raw.Series;
    if (raw?.Movie) cleaned.Movie = raw.Movie;
    return cleaned;
  });
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(STORAGE_KEYS.syncTime);
    } catch {
      return null;
    }
  });
  const [catalogueItems, setCatalogueItems] = useState<MediaTitle[]>(() =>
    readStorage<MediaTitle[]>(STORAGE_KEYS.cachedCatalogue, []).map((item) => ({
      ...item,
      category: item.category === 'Movie' ? 'Movie' : 'Series',
    }))
  );
  const [catalogueStatus, setCatalogueStatus] = useState<{
    isLoading: boolean;
    loadedPages: number;
    totalPages: number;
  }>({ isLoading: true, loadedPages: 0, totalPages: 10 });
  const [visibleCatalogueCount, setVisibleCatalogueCount] = useState(30);
  const [seeAllSection, setSeeAllSection] = useState<
    | 'Live New Episodes'
    | 'New Episodes'
    | 'Recently Added'
    | 'Trending'
    | 'Popular This Season'
    | 'Top Rated For You'
    | 'Action Favorites'
    | null
  >(null);
  const [liveEpisodes, setLiveEpisodes] = useState<LiveAiringEpisode[]>([]);
  const [isLoadingLiveEpisodes, setIsLoadingLiveEpisodes] = useState(true);
  const [liveUpdatedAt, setLiveUpdatedAt] = useState<Date | null>(null);
  const [liveNonce, setLiveNonce] = useState(0);
  const [isLoadingFeed, setIsLoadingFeed] = useState<boolean>(true);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  // Cache any live AniList titles the user interacts with so My List persists across reloads
  const [savedTitleLookup, setSavedTitleLookup] = useState<Record<string, MediaTitle>>(() => {
    const rawMap = readStorage<Record<string, MediaTitle>>(STORAGE_KEYS.savedTitles, {});
    const cleaned: Record<string, MediaTitle> = {};
    for (const [key, item] of Object.entries(rawMap)) {
      if (!item || typeof item !== 'object') continue;
      cleaned[key] = {
        ...item,
        category: item.category === 'Movie' ? 'Movie' : 'Series',
        poster: scrubLegacyPoster(item.poster),
        coverExtraLarge: item.coverExtraLarge ? scrubLegacyPoster(item.coverExtraLarge) || undefined : undefined,
        backdrop: scrubLegacyPoster(item.backdrop),
      };
    }
    return cleaned;
  });

  const [profiles, setProfiles] = useState<ViewerProfile[]>(() =>
    readStorage<ViewerProfile[]>(STORAGE_KEYS.profiles, VIEWER_PROFILES)
  );
  const [activeProfileId, setActiveProfileId] = useState<string>(() =>
    readStorage<string>(STORAGE_KEYS.activeProfileId, VIEWER_PROFILES[0].id)
  );
  const activeProfileIdRef = useRef<string>(activeProfileId);
  activeProfileIdRef.current = activeProfileId;

  const [profileDataById, setProfileDataById] = useState<Record<string, ProfileWatchData>>(() => {
    const storedProfiles = readStorage<ViewerProfile[]>(STORAGE_KEYS.profiles, VIEWER_PROFILES);
    const initialPid = readStorage<string>(
      STORAGE_KEYS.activeProfileId,
      storedProfiles[0]?.id ?? VIEWER_PROFILES[0].id
    );
    const transfer = readContinueTransferFromUrl();

    let savedProfileMap: Record<string, Partial<ProfileWatchData>> | null = null;
    try {
      const rawMap = window.localStorage.getItem(STORAGE_KEYS.profileDataById);
      if (rawMap) {
        savedProfileMap = JSON.parse(rawMap) as Record<string, Partial<ProfileWatchData>>;
      }
    } catch {
      savedProfileMap = null;
    }

    if (savedProfileMap && typeof savedProfileMap === 'object') {
      const next: Record<string, ProfileWatchData> = {};
      for (const prof of storedProfiles) {
        const rawEntry = savedProfileMap[prof.id];
        next[prof.id] = {
          continueWatching: Array.isArray(rawEntry?.continueWatching)
            ? rawEntry.continueWatching.slice(0, 10).map((cw) => ({
                ...cw,
                poster: scrubLegacyPoster(cw.poster),
              }))
            : [],
          watchedEpisodeIds: Array.isArray(rawEntry?.watchedEpisodeIds)
            ? rawEntry.watchedEpisodeIds
            : [],
          myListIds: Array.isArray(rawEntry?.myListIds) ? rawEntry.myListIds : [],
        };
      }
      if (transfer?.item) {
        const cur = next[initialPid] ?? { ...EMPTY_PROFILE_DATA };
        const deduped = [
          { ...transfer.item, poster: scrubLegacyPoster(transfer.item.poster) },
          ...cur.continueWatching.filter((c) => c.titleId !== transfer.item.titleId),
        ].slice(0, 10);
        next[initialPid] = { ...cur, continueWatching: deduped };
      }
      return next;
    }

    // Migrate existing legacy storage cleanly into the active profile only; secondary profiles start clean
    const legacyMyList = readStorage<string[]>(STORAGE_KEYS.myList, []);
    const legacyWatched = readStorage<string[]>(STORAGE_KEYS.watchedEpisodes, []);
    let rawContinue: string | null = null;
    try {
      rawContinue = window.localStorage.getItem(STORAGE_KEYS.continueWatching);
    } catch {
      rawContinue = null;
    }
    const storedContinue =
      rawContinue !== null
        ? readStorage<ContinueWatchingItem[]>(STORAGE_KEYS.continueWatching, [])
        : INITIAL_CONTINUE_WATCHING;
    const uniqueContinue = new Map<string, ContinueWatchingItem>();
    if (transfer?.item) {
      uniqueContinue.set(transfer.item.titleId, {
        ...transfer.item,
        poster: scrubLegacyPoster(transfer.item.poster),
      });
    }
    for (const item of storedContinue) {
      if (!uniqueContinue.has(item.titleId)) {
        uniqueContinue.set(item.titleId, {
          ...item,
          poster: scrubLegacyPoster(item.poster),
        });
      }
    }

    const migrated: Record<string, ProfileWatchData> = {};
    for (const prof of storedProfiles) {
      if (prof.id === initialPid) {
        migrated[prof.id] = {
          continueWatching: Array.from(uniqueContinue.values()).slice(0, 10),
          watchedEpisodeIds: legacyWatched,
          myListIds: legacyMyList,
        };
      } else {
        migrated[prof.id] = {
          continueWatching: [],
          watchedEpisodeIds: [],
          myListIds: [],
        };
      }
    }
    return migrated;
  });

  const activeProfileData = profileDataById[activeProfileId] ?? EMPTY_PROFILE_DATA;
  const myListIds = activeProfileData.myListIds;
  const watchedEpisodeIds = activeProfileData.watchedEpisodeIds;
  const continueWatching = activeProfileData.continueWatching;

  const setMyListIds = useCallback((updater: SetStateAction<string[]>) => {
    const pid = activeProfileIdRef.current;
    setProfileDataById((prev) => {
      const cur = prev[pid] ?? EMPTY_PROFILE_DATA;
      const nextVal = typeof updater === 'function' ? updater(cur.myListIds) : updater;
      if (nextVal === cur.myListIds) return prev;
      return {
        ...prev,
        [pid]: { ...cur, myListIds: nextVal },
      };
    });
  }, []);

  const setWatchedEpisodeIds = useCallback((updater: SetStateAction<string[]>) => {
    const pid = activeProfileIdRef.current;
    setProfileDataById((prev) => {
      const cur = prev[pid] ?? EMPTY_PROFILE_DATA;
      const nextVal = typeof updater === 'function' ? updater(cur.watchedEpisodeIds) : updater;
      if (nextVal === cur.watchedEpisodeIds) return prev;
      return {
        ...prev,
        [pid]: { ...cur, watchedEpisodeIds: nextVal },
      };
    });
  }, []);

  const setContinueWatching = useCallback((updater: SetStateAction<ContinueWatchingItem[]>) => {
    const pid = activeProfileIdRef.current;
    setProfileDataById((prev) => {
      const cur = prev[pid] ?? EMPTY_PROFILE_DATA;
      const nextVal = typeof updater === 'function' ? updater(cur.continueWatching) : updater;
      if (nextVal === cur.continueWatching) return prev;
      return {
        ...prev,
        [pid]: { ...cur, continueWatching: nextVal },
      };
    });
  }, []);

  const alertedLiveEpKeysRef = useRef<Set<string>>(new Set(readFiredNotificationKeys()));
  const [notificationInbox, setNotificationInbox] = useState<AppNotificationItem[]>(() =>
    readNotificationInbox()
  );
  const selectedTitleRef = useRef<MediaTitle | null>(null);
  const detailReturnStackRef = useRef<
    Array<{
      scrollY: number;
      shelfScrollLefts: Record<string, number>;
      previousTitle: MediaTitle | null;
    }>
  >([]);
  const pendingScrollRestoreRef = useRef<{
    scrollY: number;
    shelfScrollLefts: Record<string, number>;
  } | null>(null);
  const playerReturnScrollYRef = useRef<number | null>(null);
  const handleCloseDetailBackRef = useRef<() => void>(() => {});

  const [searchOpen, setSearchOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [donationModalOpen, setDonationModalOpen] = useState(false);
  const [activeUpdatePrompt, setActiveUpdatePrompt] = useState<UpdateCheckResult | null>(null);
  const launchUpdateCheckedRef = useRef(false);
  const [googleUser, setGoogleUser] = useState<GoogleUserAccount | null>(null);
  const googleUserRef = useRef<GoogleUserAccount | null>(null);
  googleUserRef.current = googleUser;
  const [isSigningInGoogle, setIsSigningInGoogle] = useState(false);
  const lastCloudProgressSyncRef = useRef<{ episodeId: string; ts: number }>({
    episodeId: '',
    ts: 0,
  });
  const tvAutoSyncedRef = useRef(false);
  const [aniListLastSyncedAt, setAniListLastSyncedAt] = useState<string | null>(null);
  const [aniListAccount, setAniListAccount] = useState<AniListViewerAccount | null>(() => {
    const acct = readStorage<AniListViewerAccount | null>(STORAGE_KEYS.aniListAccount, null);
    if (acct?.id) return acct;
    return null;
  });
  const [aniListEntries, setAniListEntries] = useState<AniListSyncedEntry[]>(() => {
    const acct = readStorage<AniListViewerAccount | null>(STORAGE_KEYS.aniListAccount, null);
    if (!acct?.id) return [];
    return readStorage<AniListSyncedEntry[]>(`burg_anilist_collection_${acct.id}`, []);
  });
  const [isSyncingAniList, setIsSyncingAniList] = useState(false);
  const [malAccount, setMalAccount] = useState<MalViewerAccount | null>(() => {
    try {
      const token = window.localStorage.getItem(MAL_SESSION_STORAGE_KEY);
      if (!token) return null;
    } catch {
      return null;
    }
    return readStorage<MalViewerAccount | null>(STORAGE_KEYS.malAccount, null);
  });
  const [malEntries, setMalEntries] = useState<MalSyncedEntry[]>(() => {
    try {
      const token = window.localStorage.getItem(MAL_SESSION_STORAGE_KEY);
      const acct = readStorage<MalViewerAccount | null>(STORAGE_KEYS.malAccount, null);
      if (!token || !acct?.id) return [];
      return readStorage<MalSyncedEntry[]>(`burg_mal_collection_${acct.id}`, []);
    } catch {
      return [];
    }
  });
  const [isSyncingMal, setIsSyncingMal] = useState(false);
  const [malLoginOpen, setMalLoginOpen] = useState(false);
  const [localUser, setLocalUser] = useState<LocalAppUser | null>(() =>
    readStorage<LocalAppUser | null>(STORAGE_KEYS.localUser, null)
  );
  const [appSettings, setAppSettings] = useState<AppSettings>(() => {
    const stored = readStorage<Partial<AppSettings>>(STORAGE_KEYS.settings, {});
    const rawRatio: string | undefined = stored.defaultScreenSize;
    const normalizedRatio: AppSettings['defaultScreenSize'] =
      rawRatio === 'Fill'
        ? 'Zoom'
        : rawRatio === 'Fit' ||
            rawRatio === 'Zoom' ||
            rawRatio === 'Stretch' ||
            rawRatio === 'Normal'
          ? rawRatio
          : 'Normal';
    const rawBuffer: string | undefined = stored.bufferSize;
    const normalizedBuffer: AppSettings['bufferSize'] =
      rawBuffer === 'Small'
        ? '10s'
        : rawBuffer === 'Medium'
          ? '20s'
          : rawBuffer === 'Large'
            ? '60s'
            : rawBuffer === '5s' ||
                rawBuffer === '10s' ||
                rawBuffer === '20s' ||
                rawBuffer === '30s' ||
                rawBuffer === '60s' ||
                rawBuffer === 'Automatic'
              ? rawBuffer
              : 'Automatic';
    return {
      ...DEFAULT_APP_SETTINGS,
      ...stored,
      defaultScreenSize: normalizedRatio,
      bufferSize: normalizedBuffer,
    };
  });
  const [aniListLoginOpen, setAniListLoginOpen] = useState<boolean>(false);
  const [playerState, setPlayerState] = useState<{
    title: MediaTitle;
    episode: Episode;
    initialSeconds: number;
  } | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [scheduleItems, setScheduleItems] = useState<WeeklyScheduleItem[]>(() =>
    readStorage<WeeklyScheduleItem[]>(STORAGE_KEYS.scheduleItems, [])
  );
  const [scheduleSyncedAt, setScheduleSyncedAt] = useState<number | null>(() =>
    readStorage<number | null>(STORAGE_KEYS.scheduleSyncedAt, null)
  );
  const [isSyncingSchedule, setIsSyncingSchedule] = useState(false);
  const [scheduleSyncError, setScheduleSyncError] = useState<string | null>(null);
  const [scheduleSourceLabel, setScheduleSourceLabel] = useState<string>('Kitsu · Jikan');
  const [scheduleReminderIds, setScheduleReminderIds] = useState<string[]>(() =>
    readStorage<string[]>(STORAGE_KEYS.scheduleReminders, [])
  );

  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );

  useEffect(() => {
    const syncTv = () => {
      setIsTvMode(detectSmartTv(tvModePref));
      if (typeof window !== 'undefined') {
        setViewportWidth(window.innerWidth);
      }
    };
    syncTv();
    window.addEventListener('resize', syncTv);
    window.addEventListener('orientationchange', syncTv);
    return () => {
      window.removeEventListener('resize', syncTv);
      window.removeEventListener('orientationchange', syncTv);
    };
  }, [tvModePref]);

  const isStandaloneApp = useMemo(() => isIosStandaloneMode(), []);
  const showLeftSidebar =
    isTvMode ||
    (activePlatform === 'windows' && viewportWidth >= 640) ||
    (activePlatform !== 'ios' && viewportWidth >= 768) ||
    (isStandaloneApp && activePlatform !== 'ios' && viewportWidth >= 768);

  const isLowEndMode = useMemo(() => {
    if (appSettings.performanceMode === 'on') return true;
    if (appSettings.performanceMode === 'off') return false;
    if (typeof navigator === 'undefined') return false;
    const nav = navigator as Navigator & {
      deviceMemory?: number;
      connection?: { saveData?: boolean; effectiveType?: string };
    };
    const saveData = Boolean(nav.connection?.saveData);
    const lowMem = typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 2;
    const lowCpu = typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency <= 4;
    return detectLowSpecTvDevice() || saveData || lowMem || lowCpu;
  }, [appSettings.performanceMode]);

  useEffect(() => {
    document.documentElement.classList.toggle('tv-mode', isTvMode);
    document.documentElement.classList.toggle('low-end-mode', isLowEndMode);
    document.documentElement.classList.toggle('platform-ios', !isTvMode && activePlatform === 'ios');
    document.documentElement.classList.toggle(
      'platform-windows',
      !isTvMode && activePlatform === 'windows'
    );
    return () => {
      document.documentElement.classList.remove(
        'tv-mode',
        'low-end-mode',
        'platform-ios',
        'platform-windows'
      );
    };
  }, [isTvMode, isLowEndMode, activePlatform]);

  const tvBackStateRef = useRef({
    playerOpen: false,
    recapOpen: false,
    rouletteOpen: false,
    notificationsCenterOpen: false,
    seeAllOpen: false,
    searchOpen: false,
    aniListLoginOpen: false,
    malLoginOpen: false,
    profileOpen: false,
    donationModalOpen: false,
    selectedTitleOpen: false,
    activeNav: 'home' as NavTab,
  });
  tvBackStateRef.current = {
    playerOpen: Boolean(playerState),
    recapOpen: Boolean(recapTarget),
    rouletteOpen,
    notificationsCenterOpen,
    seeAllOpen: Boolean(seeAllSection),
    searchOpen,
    aniListLoginOpen,
    malLoginOpen,
    profileOpen,
    donationModalOpen,
    selectedTitleOpen: Boolean(selectedTitle),
    activeNav,
  };
  selectedTitleRef.current = selectedTitle;

  const historyGuardActiveRef = useRef(false);
  const suppressNextPopStateRef = useRef(false);

  const currentNavDepth =
    (activeNav !== 'home' ? 1 : 0) +
    (selectedTitle ? 1 : 0) +
    (searchOpen ? 1 : 0) +
    (notificationsCenterOpen ? 1 : 0) +
    (seeAllSection ? 1 : 0) +
    (profileOpen ? 1 : 0) +
    (donationModalOpen ? 1 : 0) +
    (aniListLoginOpen ? 1 : 0) +
    (malLoginOpen ? 1 : 0) +
    (playerState ? 1 : 0) +
    (rouletteOpen ? 1 : 0) +
    (recapTarget ? 1 : 0);

  const stepBackTopmostLayer = useCallback(
    (fromPopState = false): boolean => {
      const cur = tvBackStateRef.current;
      if (cur.recapOpen) {
        setRecapTarget(null);
        return true;
      }
      if (cur.rouletteOpen) {
        setRouletteOpen(false);
        return true;
      }
      if (cur.playerOpen) {
        const backEvent = new CustomEvent('burg:back-press', { cancelable: true });
        window.dispatchEvent(backEvent);
        if (backEvent.defaultPrevented) {
          // Player closed an internal sub-sheet/recap/chat and stayed open; keep back guard active on APK/browser
          if (fromPopState && typeof window !== 'undefined' && !historyGuardActiveRef.current) {
            try {
              window.history.pushState({ burgBackGuard: true }, '');
              historyGuardActiveRef.current = true;
            } catch {
              // Ignore history errors
            }
          }
          return true;
        }
        stopAllVideos();
        setPlayerState(null);
        if (!cur.selectedTitleOpen && playerReturnScrollYRef.current !== null) {
          const returnY = playerReturnScrollYRef.current;
          playerReturnScrollYRef.current = null;
          window.requestAnimationFrame(() => {
            window.scrollTo({ top: returnY, behavior: 'auto' });
          });
        }
        return true;
      }
      if (cur.selectedTitleOpen) {
        handleCloseDetailBackRef.current();
        return true;
      }
      if (cur.notificationsCenterOpen) {
        setNotificationsCenterOpen(false);
        return true;
      }
      if (cur.seeAllOpen) {
        setSeeAllSection(null);
        return true;
      }
      if (cur.searchOpen) {
        setSearchOpen(false);
        return true;
      }
      if (cur.aniListLoginOpen) {
        setAniListLoginOpen(false);
        return true;
      }
      if (cur.malLoginOpen) {
        setMalLoginOpen(false);
        return true;
      }
      if (cur.profileOpen) {
        setProfileOpen(false);
        return true;
      }
      if (cur.donationModalOpen) {
        setDonationModalOpen(false);
        return true;
      }
      if (cur.activeNav !== 'home') {
        setActiveNav('home');
        return true;
      }
      return false;
    },
    []
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (currentNavDepth > 0 && !historyGuardActiveRef.current) {
      try {
        window.history.pushState({ burgBackGuard: true }, '');
        historyGuardActiveRef.current = true;
      } catch {
        // Ignore history restrictions
      }
    } else if (
      currentNavDepth === 0 &&
      historyGuardActiveRef.current &&
      window.history.state?.burgBackGuard === true
    ) {
      historyGuardActiveRef.current = false;
      suppressNextPopStateRef.current = true;
      try {
        window.history.back();
      } catch {
        suppressNextPopStateRef.current = false;
      }
    }
  }, [currentNavDepth]);

  useEffect(() => {
    return attachTvNavigation({
      allowSpatialOnDesktop: showLeftSidebar,
      handleArrowsAndEnter: false,
      onRemoteWakeup: () => {
        setIsTvMode(true);
      },
      onBack: () => stepBackTopmostLayer(false),
      onHome: () => {
        stopAllVideos();
        detailReturnStackRef.current = [];
        pendingScrollRestoreRef.current = null;
        playerReturnScrollYRef.current = null;
        setPlayerState(null);
        setSeeAllSection(null);
        setSearchOpen(false);
        setProfileOpen(false);
        setDonationModalOpen(false);
        setSelectedTitle(null);
        setActiveNav('home');
      },
      onSearch: () => {
        stopAllVideos();
        setSeeAllSection(null);
        setProfileOpen(false);
        setDonationModalOpen(false);
        setSearchOpen(true);
      },
      onGuide: () => {
        stopAllVideos();
        detailReturnStackRef.current = [];
        pendingScrollRestoreRef.current = null;
        playerReturnScrollYRef.current = null;
        setPlayerState(null);
        setSeeAllSection(null);
        setSearchOpen(false);
        setProfileOpen(false);
        setDonationModalOpen(false);
        setSelectedTitle(null);
        setActiveNav('schedule');
      },
      onInfo: () => {
        setActiveNav('settings');
      },
      onColorKey: (color) => {
        if (color === 'red') {
          stopAllVideos();
          detailReturnStackRef.current = [];
          pendingScrollRestoreRef.current = null;
          playerReturnScrollYRef.current = null;
          setPlayerState(null);
          setSelectedTitle(null);
          setSearchOpen(false);
          setActiveNav('home');
        } else if (color === 'green') {
          stopAllVideos();
          setSearchOpen(true);
        } else if (color === 'yellow') {
          stopAllVideos();
          detailReturnStackRef.current = [];
          pendingScrollRestoreRef.current = null;
          playerReturnScrollYRef.current = null;
          setSelectedTitle(null);
          setSearchOpen(false);
          setActiveNav('mylist');
        } else if (color === 'blue') {
          stopAllVideos();
          setSearchOpen(false);
          setDonationModalOpen(true);
        }
      },
    });
  }, [showLeftSidebar]);

  // Global keyboard shortcut handler listening for Arrow keys & Enter to navigate TV / Desktop UI like a remote control
  useEffect(() => {
    const allowDesktopNav = appSettings.windowsKeyboardShortcuts !== false;
    const onGlobalTvKeyDown = (e: KeyboardEvent) => {
      if (allowDesktopNav && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
        return;
      }

      const isArrowOrEnter =
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'Enter' ||
        e.key === 'NumpadEnter' ||
        isOkRemoteKey(e) ||
        Boolean(getDirectionFromEvent(e));

      if (!isArrowOrEnter) return;

      handleDirectionalOrOkRemoteKey(e, {
        allowSpatialOnDesktop: allowDesktopNav && showLeftSidebar,
        wakeFocusFromBody: isTvMode || (allowDesktopNav && showLeftSidebar),
        onRemoteWakeup: () => {
          setIsTvMode(true);
        },
      });
    };

    window.addEventListener('keydown', onGlobalTvKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onGlobalTvKeyDown, true);
    };
  }, [isTvMode, showLeftSidebar, appSettings.windowsKeyboardShortcuts]);

  useEffect(() => {
    if (!isTvMode || showSplash) return;
    return ensureTvInitialFocus();
  }, [
    isTvMode,
    showSplash,
    activeNav,
    selectedTitle,
    searchOpen,
    seeAllSection,
    profileOpen,
    donationModalOpen,
    aniListLoginOpen,
    malLoginOpen,
    isLoadingFeed,
    continueWatching.length,
  ]);

  const activeProfile = useMemo(() => {
    return profiles.find((p) => p.id === activeProfileId) ?? profiles[0] ?? VIEWER_PROFILES[0];
  }, [profiles, activeProfileId]);
  const activeProfileRef = useRef<ViewerProfile>(activeProfile);
  activeProfileRef.current = activeProfile;

  // Clean up any legacy offline download cache key from older versions
  useEffect(() => {
    try {
      window.localStorage.removeItem('burg_downloads_v2');
    } catch {
      // Ignore storage cleanup errors
    }
  }, []);

  // Subscribe to persistent Firebase Google Auth session & hydrate per-profile Firestore watchlist + progress + history
  useEffect(() => {
    const unsubscribe = subscribeGoogleAuth((user) => {
      setGoogleUser(user);
      if (!user || !user.emailVerified) return;

      fetchGoogleProfilesAndData(user.uid)
        .then(({ profiles: cloudProfiles, dataByProfileId: cloudData }) => {
          if (cloudProfiles.length > 0) {
            setProfiles((prev) => {
              const prevById = new Map<string, ViewerProfile>();
              for (const p of prev) prevById.set(p.id, p);
              const mergedMap = new Map<string, ViewerProfile>();
              for (const p of prev) mergedMap.set(p.id, p);
              for (const cp of cloudProfiles) {
                const prevProfile = prevById.get(cp.id);
                mergedMap.set(cp.id, {
                  ...cp,
                  avatar: cp.avatar ?? prevProfile?.avatar ?? null,
                });
              }
              return Array.from(mergedMap.values());
            });
            setProfileDataById((prev) => {
              const next = { ...prev };
              for (const [pid, cData] of Object.entries(cloudData)) {
                const localData = next[pid] ?? EMPTY_PROFILE_DATA;
                const mergedCwMap = new Map<string, ContinueWatchingItem>();
                for (const item of localData.continueWatching) mergedCwMap.set(item.titleId, item);
                for (const item of cData.continueWatching) {
                  const existing = mergedCwMap.get(item.titleId);
                  if (!existing || item.watchedSeconds > existing.watchedSeconds) {
                    mergedCwMap.set(item.titleId, item);
                  }
                }
                next[pid] = {
                  continueWatching: Array.from(mergedCwMap.values()).slice(0, 10),
                  watchedEpisodeIds: Array.from(
                    new Set([...cData.watchedEpisodeIds, ...localData.watchedEpisodeIds])
                  ),
                  myListIds: Array.from(new Set([...cData.myListIds, ...localData.myListIds])),
                };
              }
              return next;
            });
            return;
          }

          // Only migrate legacy single-profile root docs when no cloud profiles exist yet
          fetchGoogleWatchlistIds(user.uid)
            .then((cloudIds) => {
              if (cloudIds.length > 0) {
                setMyListIds((prev) => Array.from(new Set([...cloudIds, ...prev])));
              }
            })
            .catch(() => {});

          fetchGoogleContinueWatching(user.uid)
            .then((cloudItems) => {
              if (cloudItems.length > 0) {
                setContinueWatching((prev) => {
                  const merged = new Map<string, ContinueWatchingItem>();
                  for (const item of prev) merged.set(item.titleId, item);
                  for (const item of cloudItems) {
                    const existing = merged.get(item.titleId);
                    if (!existing || item.watchedSeconds > existing.watchedSeconds) {
                      merged.set(item.titleId, item);
                    }
                  }
                  return Array.from(merged.values()).slice(0, 10);
                });
              }
            })
            .catch(() => {});
        })
        .catch(() => {});

      if (isDeveloperGoogleUser(user)) {
        void syncAdminServersFromCloud();
      }
    });
    return () => unsubscribe();
  }, [setContinueWatching, setMyListIds]);

  const applySyncedMalProgress = useCallback(
    (entries: MalSyncedEntry[]) => {
      if (entries.length === 0) return;
      setSavedTitleLookup((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const entry of entries) {
          if (!next[entry.media.id]) {
            next[entry.media.id] = entry.media;
            changed = true;
          }
        }
        return changed ? next : prev;
      });

      const syncedWatchedIds = extractWatchedEpisodeIdsFromMal(entries);
      if (syncedWatchedIds.length > 0) {
        setWatchedEpisodeIds((prev) => Array.from(new Set([...prev, ...syncedWatchedIds])));
      }

      setContinueWatching((prev) => {
        const merged = mergeMalProgressIntoContinueWatching(entries, prev);
        const activeGoogle = googleUserRef.current;
        if (activeGoogle?.emailVerified) {
          const syncedTitleIds = new Set(entries.map((e) => e.media.id));
          for (const item of merged.slice(0, 6)) {
            if (syncedTitleIds.has(item.titleId)) {
              void syncGoogleContinueItem(activeGoogle.uid, item).catch(() => {});
            }
          }
        }
        return merged;
      });
    },
    [setContinueWatching, setWatchedEpisodeIds]
  );

  // Verify stored MyAnimeList OAuth 2.0 session on startup if present
  useEffect(() => {
    let storedSession: string | null = null;
    try {
      storedSession = window.localStorage.getItem(MAL_SESSION_STORAGE_KEY);
    } catch {
      storedSession = null;
    }
    if (!storedSession) return;

    const controller = new AbortController();
    setIsSyncingMal(true);
    fetchMalSessionAndList(storedSession, controller.signal)
      .then(({ viewer, entries }) => {
        setMalAccount(viewer);
        setMalEntries(entries);
        applySyncedMalProgress(entries);
        setIsSyncingMal(false);
      })
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return;
        setIsSyncingMal(false);
        if (err instanceof MalAuthError) {
          try {
            window.localStorage.removeItem(MAL_SESSION_STORAGE_KEY);
            window.localStorage.removeItem(STORAGE_KEYS.malAccount);
          } catch {
            // Ignore storage errors
          }
          setMalAccount(null);
          setMalEntries([]);
        }
      });

    return () => controller.abort();
  }, [applySyncedMalProgress]);

  const applySyncedAniListProgress = useCallback(
    (entries: AniListSyncedEntry[]) => {
      if (entries.length > 0) {
        setSavedTitleLookup((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const entry of entries) {
            if (!next[entry.media.id]) {
              next[entry.media.id] = entry.media;
              changed = true;
            }
          }
          return changed ? next : prev;
        });

        const syncedWatchedIds = extractWatchedEpisodeIdsFromAniList(entries);
        if (syncedWatchedIds.length > 0) {
          setWatchedEpisodeIds((prev) => Array.from(new Set([...prev, ...syncedWatchedIds])));
        }

        setContinueWatching((prev) => {
          const merged = mergeAniListProgressIntoContinueWatching(entries, prev);
          const activeGoogle = googleUserRef.current;
          if (activeGoogle?.emailVerified) {
            const syncedTitleIds = new Set(entries.map((e) => e.media.id));
            for (const item of merged.slice(0, 6)) {
              if (syncedTitleIds.has(item.titleId)) {
                void syncGoogleContinueItem(activeGoogle.uid, item).catch(() => {});
              }
            }
          }
          return merged;
        });
      }

      setAniListLastSyncedAt(
        new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        })
      );
    },
    []
  );

  // Parse AniList Implicit Flow #access_token from URL hash, persist in localStorage, verify Viewer & sync progress (auto-personalizing TV Mode on launch)
  useEffect(() => {
    const hash = window.location.hash;
    const isCallbackPath = window.location.pathname.startsWith('/auth/callback');
    let tokenFromHash: string | null = null;
    if (hash && hash.includes('access_token=')) {
      const params = new URLSearchParams(hash.slice(1));
      tokenFromHash = params.get('access_token');
    }

    if (tokenFromHash) {
      try {
        window.localStorage.setItem(ANILIST_TOKEN_STORAGE_KEY, tokenFromHash);
      } catch {
        // Ignore storage errors
      }
      window.history.replaceState(null, '', '/');
    } else if (isCallbackPath) {
      window.history.replaceState(null, '', '/');
    }

    const storedToken =
      tokenFromHash ||
      (() => {
        try {
          return window.localStorage.getItem(ANILIST_TOKEN_STORAGE_KEY);
        } catch {
          return null;
        }
      })();

    const tvDetectedOnLaunch = detectSmartTv(tvModePref);
    if (!storedToken) {
      if (tvDetectedOnLaunch && aniListAccount?.id) {
        tvAutoSyncedRef.current = true;
        const controller = new AbortController();
        setIsSyncingAniList(true);
        fetchAniListUserCollection(undefined, aniListAccount.id, controller.signal)
          .then((entries) => {
            setAniListEntries(entries);
            applySyncedAniListProgress(entries);
            setIsSyncingAniList(false);
            setToastMessage(
              `TV Mode · Synced ${entries.length} AniList titles for @${aniListAccount.name}`
            );
          })
          .catch((err) => {
            if ((err as Error).name !== 'AbortError') {
              setIsSyncingAniList(false);
            }
          });
        return () => controller.abort();
      }
      return;
    }

    if (tvDetectedOnLaunch) {
      tvAutoSyncedRef.current = true;
    }

    const controller = new AbortController();
    setIsSyncingAniList(true);
    fetchAniListViewerWithToken(storedToken, controller.signal)
      .then(({ viewer, entries }) => {
        setAniListAccount(viewer);
        setAniListEntries(entries);
        applySyncedAniListProgress(entries);
        setIsSyncingAniList(false);
        setAniListLoginOpen(false);
        if (tokenFromHash || isCallbackPath) {
          setToastMessage(`Connected AniList account: ${viewer.name}`);
        } else if (tvDetectedOnLaunch) {
          setToastMessage(
            `TV Mode · Synced ${entries.length} AniList titles & progress for @${viewer.name}`
          );
        }
      })
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return;
        setIsSyncingAniList(false);
        if (err instanceof AniListAuthError || tokenFromHash) {
          try {
            window.localStorage.removeItem(ANILIST_TOKEN_STORAGE_KEY);
            window.localStorage.removeItem(STORAGE_KEYS.aniListAccount);
          } catch {
            // Ignore storage errors
          }
          setAniListAccount(null);
          setAniListEntries([]);
          setAniListLoginOpen(true);
          setToastMessage('Invalid or expired AniList token. Please connect again.');
        }
      });

    return () => controller.abort();
    // Run once on app launch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Automatically sync AniList progress whenever TV Mode is activated after initial mount
  useEffect(() => {
    if (!isTvMode || tvAutoSyncedRef.current) return;

    let storedToken: string | null = null;
    try {
      storedToken = window.localStorage.getItem(ANILIST_TOKEN_STORAGE_KEY);
    } catch {
      storedToken = null;
    }
    if (!storedToken && !aniListAccount?.id) return;

    tvAutoSyncedRef.current = true;
    const controller = new AbortController();
    setIsSyncingAniList(true);

    if (storedToken) {
      fetchAniListViewerWithToken(storedToken, controller.signal)
        .then(({ viewer, entries }) => {
          setAniListAccount(viewer);
          setAniListEntries(entries);
          applySyncedAniListProgress(entries);
          setIsSyncingAniList(false);
          setToastMessage(
            `TV Mode · Synced ${entries.length} AniList titles & progress for @${viewer.name}`
          );
        })
        .catch((err) => {
          if ((err as Error).name !== 'AbortError') {
            setIsSyncingAniList(false);
          }
        });
    } else if (aniListAccount?.id) {
      fetchAniListUserCollection(undefined, aniListAccount.id, controller.signal)
        .then((entries) => {
          setAniListEntries(entries);
          applySyncedAniListProgress(entries);
          setIsSyncingAniList(false);
          setToastMessage(
            `TV Mode · Synced ${entries.length} AniList titles for @${aniListAccount.name}`
          );
        })
        .catch((err) => {
          if ((err as Error).name !== 'AbortError') {
            setIsSyncingAniList(false);
          }
        });
    }

    return () => controller.abort();
  }, [isTvMode, aniListAccount?.id, aniListAccount?.name, applySyncedAniListProgress]);

  // Fetch live AniList trending, popular, top-rated & Action shelves and auto-sync every 5 minutes
  useEffect(() => {
    const controller = new AbortController();
    const hasCachedCategory = Boolean(aniListCache[activeCategory]);
    if (!hasCachedCategory) {
      setIsLoadingFeed(true);
    }
    setFeedError(null);

    const syncShelves = () => {
      fetchAniListHomeShelves(activeCategory, controller.signal)
        .then((result) => {
          setAniListCache((prev) => {
            const next = { ...prev, [activeCategory]: result };
            try {
              window.localStorage.setItem(STORAGE_KEYS.cachedShelves, JSON.stringify(next));
            } catch {
              // Ignore storage quota errors
            }
            return next;
          });
          setLastSyncTime(result.syncedAt);
          try {
            window.localStorage.setItem(STORAGE_KEYS.syncTime, result.syncedAt);
          } catch {
            // Ignore storage quota errors
          }
          setFeedError(null);
          setIsLoadingFeed(false);
        })
        .catch((err) => {
          if ((err as Error).name === 'AbortError') return;
          if (!aniListCache[activeCategory]) {
            setFeedError((err as Error).message || 'Unable to reach AniList right now.');
          }
          setIsLoadingFeed(false);
        });
    };

    syncShelves();
    const timer = window.setInterval(syncShelves, 300000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [activeCategory, reloadNonce]);

  // Resolve current category lists exclusively from live/cached AniList
  const liveFeed = aniListCache[activeCategory];

  const heroSlides = useMemo(
    () => (liveFeed && liveFeed.trending.length > 0 ? liveFeed.trending.slice(0, 5) : []),
    [liveFeed]
  );

  const trendingItems = useMemo(
    () => (liveFeed && liveFeed.trending.length > 0 ? liveFeed.trending : []),
    [liveFeed]
  );

  const recentlyAddedFeedItems = useMemo(
    () => (liveFeed && Array.isArray(liveFeed.recentlyAdded) && liveFeed.recentlyAdded.length > 0 ? liveFeed.recentlyAdded : []),
    [liveFeed]
  );

  const popularFeedItems = useMemo(
    () => (liveFeed && liveFeed.popular.length > 0 ? liveFeed.popular : []),
    [liveFeed]
  );

  const topPickItems = useMemo(
    () => (liveFeed && liveFeed.top.length > 0 ? liveFeed.top : []),
    [liveFeed]
  );

  const actionFeedItems = useMemo(
    () => (liveFeed && liveFeed.action.length > 0 ? liveFeed.action : []),
    [liveFeed]
  );

  const localHomeMatches = useMemo<FuzzyScoredTitle[]>(() => {
    const trimmed = homeSearchQuery.trim();
    if (!trimmed && selectedGenre === 'All') return [];
    const localPool = Array.from(
      new Map(
        [...catalogueItems, ...trendingItems, ...topPickItems].map((item) => [item.id, item])
      ).values()
    );
    const limit = trimmed.length >= 1 ? 30 : localPool.length;
    return runFuzzySearch(localPool, trimmed, selectedGenre, limit);
  }, [homeSearchQuery, selectedGenre, catalogueItems, trendingItems, topPickItems]);

  // Fast local-first fuzzy search; automatically falls back to worldwide AniList search when local matches are scarce
  useEffect(() => {
    if (homeSearchMode !== 'title') {
      setInlineLiveResults(null);
      setIsFilteringInline(false);
      setIsWorldwideResult(false);
      return;
    }

    const trimmed = homeSearchQuery.trim();
    const hasQuery = trimmed.length >= 1;
    const hasGenre = selectedGenre !== 'All';

    if (!hasQuery && !hasGenre) {
      setInlineLiveResults(null);
      setIsFilteringInline(false);
      setIsWorldwideResult(false);
      return;
    }

    const strongLocalCount =
      trimmed.length === 1
        ? localHomeMatches.filter((entry) => entry.score >= 85).length
        : localHomeMatches.length;

    if (trimmed.length === 1 && strongLocalCount >= 5) {
      setInlineLiveResults(null);
      setIsFilteringInline(false);
      setIsWorldwideResult(false);
      return;
    }

    if (!trimmed && hasGenre && localHomeMatches.length >= 10) {
      setInlineLiveResults(null);
      setIsFilteringInline(false);
      setIsWorldwideResult(false);
      return;
    }

    const controller = new AbortController();
    setIsFilteringInline(true);
    setIsWorldwideResult(false);

    const timer = window.setTimeout(() => {
      searchAllAnimeApis(trimmed, controller.signal, selectedGenre, (updated) => {
        if (!controller.signal.aborted) {
          setInlineLiveResults(updated.results);
          setIsWorldwideResult(hasQuery);
        }
      })
        .then(({ results: items }) => {
          setInlineLiveResults(items);
          setIsWorldwideResult(hasQuery);
          setIsFilteringInline(false);
        })
        .catch((err) => {
          if ((err as Error).name === 'AbortError') return;
          setInlineLiveResults(null);
          setIsWorldwideResult(false);
          setIsFilteringInline(false);
        });
    }, hasQuery ? 160 : 0);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [homeSearchMode, homeSearchQuery, selectedGenre, localHomeMatches]);

  useEffect(() => {
    applyBurgThemeColor(appSettings.themeColor);
  }, [appSettings.themeColor]);

  const triggerHomeMultiSourceSearch = useCallback(
    async (explicitQuery?: string) => {
      const trimmed = (explicitQuery ?? homeSearchQuery).trim();
      if (!trimmed && selectedGenre === 'All') {
        setSearchOpen(true);
        return;
      }
      setHomeSuggestionsDismissed(true);
      setIsFilteringInline(true);
      setIsWorldwideResult(false);
      try {
        const { results: items } = await searchAllAnimeApis(
          trimmed,
          undefined,
          selectedGenre,
          (updated) => {
            setInlineLiveResults(updated.results);
            setIsWorldwideResult(Boolean(trimmed));
          }
        );
        setInlineLiveResults(items);
        setIsWorldwideResult(Boolean(trimmed));
      } catch {
        // Keep local results if offline
      } finally {
        setIsFilteringInline(false);
      }
    },
    [homeSearchQuery, selectedGenre]
  );

  // Progressive 500-title AniList POPULARITY_DESC catalogue loader (staggered to avoid initial home paint jank)
  useEffect(() => {
    const controller = new AbortController();
    setCatalogueStatus({ isLoading: true, loadedPages: 0, totalPages: 10 });

    const startTimer = window.setTimeout(() => {
      fetchAniListCatalogue((items, loadedPages, totalPages) => {
        setCatalogueItems(items);
        setCatalogueStatus({
          isLoading: loadedPages < totalPages,
          loadedPages,
          totalPages,
        });
      }, controller.signal)
        .then((finalItems) => {
          if (finalItems.length > 0) {
            setCatalogueItems(finalItems);
            try {
              window.localStorage.setItem(
                STORAGE_KEYS.cachedCatalogue,
                JSON.stringify(finalItems)
              );
            } catch {
              // Ignore storage quota errors (localStorage ~5MB limit)
            }
          }
          setCatalogueStatus((prev) => ({ ...prev, isLoading: false }));
        })
        .catch((err) => {
          if ((err as Error).name === 'AbortError') return;
          setCatalogueStatus((prev) => ({ ...prev, isLoading: false }));
        });
    }, 40);

    return () => {
      window.clearTimeout(startTimer);
      controller.abort();
    };
  }, [reloadNonce]);

  // Reset pagination slice when switching tabs or filters
  useEffect(() => {
    setVisibleCatalogueCount(30);
  }, [activeCategory, selectedGenre, homeSearchQuery]);

  // Live AniList airingSchedules feed (auto-refreshes every 3 minutes)
  useEffect(() => {
    const controller = new AbortController();
    setIsLoadingLiveEpisodes(true);

    const loadLive = () => {
      fetchLiveAiringEpisodes(controller.signal)
        .then((items) => {
          setLiveEpisodes(items);
          setLiveUpdatedAt(new Date());
          setIsLoadingLiveEpisodes(false);
        })
        .catch((err) => {
          if ((err as Error).name === 'AbortError') return;
          setIsLoadingLiveEpisodes(false);
        });
    };

    loadLive();
    const timer = window.setInterval(loadLive, 180000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [liveNonce, reloadNonce]);

  // Combined catalog lookup across live AniList feeds, 500-title catalogue, airing schedule, synced AniList/MAL lists, live worldwide results, and persisted saved titles
  const allCatalogTitles = useMemo(() => {
    const combined: MediaTitle[] = [];
    for (const feed of Object.values(aniListCache)) {
      if (!feed) continue;
      combined.push(
        ...feed.trending,
        ...(Array.isArray(feed.recentlyAdded) ? feed.recentlyAdded : []),
        ...feed.popular,
        ...feed.top,
        ...feed.action
      );
    }
    for (const item of catalogueItems) {
      combined.push(item);
    }
    for (const entry of liveEpisodes) {
      combined.push(entry.media);
    }
    for (const sched of scheduleItems) {
      combined.push(sched.media);
    }
    for (const entry of aniListEntries) {
      combined.push(entry.media);
    }
    for (const entry of malEntries) {
      combined.push(entry.media);
    }
    for (const item of Object.values(savedTitleLookup)) {
      combined.push(item);
    }
    for (const item of inlineLiveResults ?? []) {
      combined.push(item);
    }
    return deduplicateMediaTitles(combined, false);
  }, [
    aniListEntries,
    malEntries,
    aniListCache,
    liveEpisodes,
    scheduleItems,
    catalogueItems,
    inlineLiveResults,
    savedTitleLookup,
  ]);

  const rememberTitle = useCallback((title: MediaTitle) => {
    setSavedTitleLookup((prev) => {
      const existing = prev[title.id];
      if (
        existing &&
        existing.title === title.title &&
        existing.poster === title.poster &&
        existing.coverExtraLarge === title.coverExtraLarge &&
        existing.popularity === title.popularity &&
        existing.episodesCount === title.episodesCount
      ) {
        return prev;
      }
      return { ...prev, [title.id]: title };
    });
  }, []);

  useEffect(() => {
    const syncPublicConfigs = () => {
      if (!isApkAppEnvironment()) {
        void syncAdsConfigFromCloud();
      }
      void syncDonationConfigFromCloud();
    };
    syncPublicConfigs();
    window.addEventListener('online', syncPublicConfigs);
    return () => window.removeEventListener('online', syncPublicConfigs);
  }, []);

  // Automatic launch update check (respects Skip for Now unless forceUpdate is enabled; ignores routine web SW refreshes)
  useEffect(() => {
    if (showSplash || launchUpdateCheckedRef.current) return;
    launchUpdateCheckedRef.current = true;
    const timer = window.setTimeout(() => {
      void checkForAppUpdates({ respectSkipped: true, silent: true })
        .then((res) => {
          if (res.hasUpdate && !res.isSkipped && res.updateSource === 'release') {
            setActiveUpdatePrompt(res);
          }
        })
        .catch(() => {});
    }, 350);
    return () => window.clearTimeout(timer);
  }, [showSplash]);

  // Persist per-profile collections cleanly
  useEffect(() => {
    const persist = () => {
      try {
        window.localStorage.setItem(
          STORAGE_KEYS.profileDataById,
          JSON.stringify(profileDataById)
        );
        window.localStorage.setItem(STORAGE_KEYS.myList, JSON.stringify(myListIds));
        window.localStorage.setItem(
          STORAGE_KEYS.continueWatching,
          JSON.stringify(continueWatching)
        );
      } catch {
        // Ignore storage quota errors
      }
    };
    const timer = window.setTimeout(persist, 250);
    window.addEventListener('pagehide', persist);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', persist);
      persist();
    };
  }, [profileDataById, myListIds, continueWatching]);

  // Keep per-profile progress live-synced across same-origin tabs
  useEffect(() => {
    const onStorageSync = (e: StorageEvent) => {
      if (e.key === STORAGE_KEYS.profileDataById && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue) as Record<string, ProfileWatchData>;
          if (parsed && typeof parsed === 'object') {
            setProfileDataById(parsed);
          }
        } catch {
          // Ignore malformed cross-tab data
        }
      }
    };
    window.addEventListener('storage', onStorageSync);
    return () => window.removeEventListener('storage', onStorageSync);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(
          STORAGE_KEYS.savedTitles,
          JSON.stringify(savedTitleLookup)
        );
      } catch {
        // Ignore storage quota errors
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [savedTitleLookup]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(STORAGE_KEYS.profiles, JSON.stringify(profiles));
        window.localStorage.setItem(STORAGE_KEYS.activeProfileId, JSON.stringify(activeProfileId));
      } catch {
        // Ignore storage quota errors
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [profiles, activeProfileId]);

  useEffect(() => {
    try {
      if (aniListAccount) {
        window.localStorage.setItem(STORAGE_KEYS.aniListAccount, JSON.stringify(aniListAccount));
      } else {
        window.localStorage.removeItem(STORAGE_KEYS.aniListAccount);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [aniListAccount]);

  useEffect(() => {
    if (!aniListAccount?.id) return;
    const accountId = aniListAccount.id;
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(
          `burg_anilist_collection_${accountId}`,
          JSON.stringify(aniListEntries)
        );
      } catch {
        // Ignore storage quota errors
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [aniListAccount?.id, aniListEntries]);

  useEffect(() => {
    try {
      if (malAccount) {
        window.localStorage.setItem(STORAGE_KEYS.malAccount, JSON.stringify(malAccount));
      } else {
        window.localStorage.removeItem(STORAGE_KEYS.malAccount);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [malAccount]);

  useEffect(() => {
    if (!malAccount?.id) return;
    const accountId = malAccount.id;
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(
          `burg_mal_collection_${accountId}`,
          JSON.stringify(malEntries)
        );
      } catch {
        // Ignore storage quota errors
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [malAccount?.id, malEntries]);

  useEffect(() => {
    try {
      if (localUser) {
        window.localStorage.setItem(STORAGE_KEYS.localUser, JSON.stringify(localUser));
      } else {
        window.localStorage.removeItem(STORAGE_KEYS.localUser);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [localUser]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(appSettings));
      } catch {
        // Ignore storage quota errors
      }
    }, 200);
    return () => window.clearTimeout(timer);
  }, [appSettings]);

  const playerContextRef = useRef<{ animeId?: string; episodeNumber?: number }>({});
  playerContextRef.current = {
    animeId: playerState?.title.id,
    episodeNumber: playerState?.episode.number,
  };

  useEffect(() => {
    const resolvedQuality =
      appSettings.defaultPlayerQuality === 'Highest'
        ? '1080p'
        : appSettings.defaultPlayerQuality;
    const resolvedAudio: 'sub' | 'dub' =
      appSettings.preferDubbedAudio ||
      appSettings.defaultAudio === 'DUB' ||
      appSettings.preferredAudioLanguage === 'English' ||
      appSettings.preferredAudioLanguage === 'Hindi'
        ? 'dub'
        : 'sub';
    const resolvedAutoplay = Boolean(appSettings.playWhenOpened);

    const current = getMySettings();
    const ctx = {
      ...playerContextRef.current,
      skipDomUpdate: true,
      playbackOptions: {
        autoPlay: resolvedAutoplay,
        autoSkipIntro: appSettings.autoSkipIntro,
        autoplayNext: activeProfile.autoplayNext,
        preferredQuality: resolvedQuality,
        playbackSpeed: appSettings.playbackSpeed,
        subtitlesEnabled: appSettings.subtitlesEnabled,
        subtitleLanguage: appSettings.subtitleLanguage,
        subtitleSize: appSettings.subtitleSize,
        subtitleTextColor: appSettings.subtitleTextColor,
        subtitleBgOpacity: appSettings.subtitleBgOpacity,
        subtitleDelaySeconds: appSettings.subtitleDelaySeconds,
        audioDelaySeconds: appSettings.audioDelaySeconds,
        bufferSize: appSettings.bufferSize,
        subtitleFontSize: appSettings.subtitleFontSize,
      },
    };
    if (current.quality !== resolvedQuality) {
      changeQuality(resolvedQuality, ctx);
    }
    if (current.audio !== resolvedAudio) {
      changeAudio(resolvedAudio, ctx);
    }
    if (current.autoplay !== resolvedAutoplay) {
      changeAutoplay(resolvedAutoplay, ctx);
    }
  }, [
    appSettings.defaultPlayerQuality,
    appSettings.defaultAudio,
    appSettings.preferDubbedAudio,
    appSettings.preferredAudioLanguage,
    appSettings.playWhenOpened,
    appSettings.autoSkipIntro,
    appSettings.playbackSpeed,
    appSettings.subtitlesEnabled,
    appSettings.subtitleLanguage,
    appSettings.subtitleSize,
    appSettings.subtitleTextColor,
    appSettings.subtitleBgOpacity,
    appSettings.subtitleDelaySeconds,
    appSettings.audioDelaySeconds,
    appSettings.bufferSize,
    appSettings.subtitleFontSize,
    activeProfile.autoplayNext,
  ]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(
          STORAGE_KEYS.watchedEpisodes,
          JSON.stringify(watchedEpisodeIds)
        );
      } catch {
        // Ignore storage quota errors
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [watchedEpisodeIds]);

  // Global "/" and Windows/Desktop "Ctrl+K" / "Cmd+K" shortcut to open search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;
      const isSlash = e.key === '/' && !isInput && appSettings.windowsKeyboardShortcuts !== false;
      const isModK =
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'k' &&
        appSettings.windowsKeyboardShortcuts !== false;
      if ((isSlash || isModK) && !searchOpen && !playerState) {
        e.preventDefault();
        stopAllVideos();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchOpen, playerState, appSettings.windowsKeyboardShortcuts]);

  // Global guard: step back one topmost layer on hardware/browser Back (popstate) and stop video playback when hidden
  useEffect(() => {
    const onPopState = () => {
      if (suppressNextPopStateRef.current) {
        suppressNextPopStateRef.current = false;
        return;
      }
      historyGuardActiveRef.current = false;
      const handled = stepBackTopmostLayer(true);
      if (!handled) {
        stopAllVideos();
      }
    };

    const handleBackgroundHide = () => {
      const preservePiP = Boolean(appSettings.miniPlayerEnabled);
      if (!preservePiP && typeof document !== 'undefined' && document.pictureInPictureElement) {
        void document.exitPictureInPicture?.().catch(() => {});
      }
      stopAllVideos({ preservePiP });
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        handleBackgroundHide();
      }
    };

    const onWindowBlur = () => {
      // Touching inside a cross-origin embed <iframe> fires window.blur; never blank embed iframes here.
      window.setTimeout(() => {
        if (document.hidden) {
          handleBackgroundHide();
        }
      }, 50);
    };

    const onPageHide = () => {
      stopAllVideos();
    };

    window.addEventListener('popstate', onPopState);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('popstate', onPopState);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [stepBackTopmostLayer, appSettings.miniPlayerEnabled]);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 2600);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  useEffect(() => {
    writeNotificationInbox(notificationInbox);
  }, [notificationInbox]);

  const unreadNotificationCount = useMemo(
    () => notificationInbox.filter((item) => !item.read).length,
    [notificationInbox]
  );

  // Real-time & scheduled notification engine: checks My List / synced shows AND Schedule reminders on change + every 30s
  useEffect(() => {
    if (!appSettings.newEpisodeAlerts && !appSettings.liveAiringReminders) {
      return;
    }

    const trackedMediaIds = new Set<string>(myListIds);
    for (const cw of continueWatching) trackedMediaIds.add(cw.titleId);
    for (const entry of aniListEntries) trackedMediaIds.add(entry.media.id);
    for (const entry of malEntries) trackedMediaIds.add(entry.media.id);

    const evaluateAlerts = () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const candidates = collectDueEpisodeAlerts({
        newEpisodeAlerts: appSettings.newEpisodeAlerts,
        liveAiringReminders: appSettings.liveAiringReminders,
        nowSec,
        liveEpisodes,
        scheduleItems,
        trackedMediaIds,
        scheduleReminderIds,
        alreadyFiredKeys: alertedLiveEpKeysRef.current,
      });

      if (candidates.length === 0) return;

      for (const cand of candidates) {
        alertedLiveEpKeysRef.current.add(cand.dedupKey);
      }
      writeFiredNotificationKeys(alertedLiveEpKeysRef.current);

      const nowMs = Date.now();
      const newInboxItems: AppNotificationItem[] = candidates.map((cand, idx) => ({
        id: `${cand.dedupKey}-${nowMs}-${idx}`,
        kind: cand.kind,
        title: cand.title,
        body: cand.body,
        mediaId: cand.mediaId,
        episodeNumber: cand.episodeNumber,
        poster: cand.poster,
        createdAt: nowMs,
        read: false,
      }));

      setNotificationInbox((prev) => [...newInboxItems, ...prev].slice(0, 30));

      const primary = candidates[0];
      showToast(
        candidates.length > 1
          ? `${primary.title} (+${candidates.length - 1} more alerts)`
          : primary.title
      );

      for (const cand of candidates.slice(0, 3)) {
        void dispatchSystemNotification({
          title: cand.title,
          body: cand.body,
          tag: cand.dedupKey,
          icon: cand.poster,
          mediaId: cand.mediaId,
        });
      }
    };

    evaluateAlerts();
    const pollTimer = window.setInterval(evaluateAlerts, 30000);
    return () => window.clearInterval(pollTimer);
  }, [
    appSettings.newEpisodeAlerts,
    appSettings.liveAiringReminders,
    liveEpisodes,
    scheduleItems,
    myListIds,
    continueWatching,
    aniListEntries,
    malEntries,
    scheduleReminderIds,
    showToast,
  ]);

  const pushPrefsPayload = useMemo<PushSyncPreferencesPayload>(() => {
    const trackedIds = new Set<string>(myListIds);
    for (const cw of continueWatching) trackedIds.add(cw.titleId);
    for (const entry of aniListEntries) trackedIds.add(entry.media.id);
    for (const entry of malEntries) trackedIds.add(entry.media.id);

    const scheduleByKey = new Map<string, WeeklyScheduleItem>();
    for (const s of scheduleItems) {
      scheduleByKey.set(`${s.media.id}-${s.episodeNumber}`, s);
    }

    const mappedReminders: PushSyncPreferencesPayload['scheduleReminders'] = [];
    for (const key of scheduleReminderIds) {
      const matchedSched = scheduleByKey.get(key);
      if (matchedSched) {
        mappedReminders.push({
          key,
          mediaId: matchedSched.media.id,
          title: matchedSched.media.title,
          episodeNumber: matchedSched.episodeNumber,
          airingAt: matchedSched.airingAt,
          poster: matchedSched.media.poster,
        });
        continue;
      }
      const matchedLive = liveEpisodes.find(
        (ep) => `${ep.media.id}-${ep.episodeNumber}` === key || ep.media.id === key
      );
      if (matchedLive) {
        mappedReminders.push({
          key,
          mediaId: matchedLive.media.id,
          title: matchedLive.media.title,
          episodeNumber: matchedLive.episodeNumber,
          airingAt: matchedLive.airingAt,
          poster: matchedLive.media.poster,
        });
      }
    }

    return {
      newEpisodeAlerts: appSettings.newEpisodeAlerts,
      liveAiringReminders: appSettings.liveAiringReminders,
      trackedMediaIds: Array.from(trackedIds).slice(0, 500),
      scheduleReminders: mappedReminders.slice(0, 200),
    };
  }, [
    appSettings.newEpisodeAlerts,
    appSettings.liveAiringReminders,
    myListIds,
    continueWatching,
    aniListEntries,
    malEntries,
    scheduleReminderIds,
    scheduleItems,
    liveEpisodes,
  ]);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !('Notification' in window) ||
      Notification.permission !== 'granted'
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      void syncExistingWebPushPrefs(pushPrefsPayload);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [pushPrefsPayload]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEYS.scheduleReminders,
        JSON.stringify(scheduleReminderIds)
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [scheduleReminderIds]);

  const handleGoogleSignIn = useCallback(async () => {
    setIsSigningInGoogle(true);
    try {
      const user = await signInWithGoogle();
      setGoogleUser(user);
      showToast(`Signed in with Google as ${user.displayName}`);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user') {
        showToast('Google sign-in cancelled');
      } else if (code === 'auth/unauthorized-domain') {
        showToast('Domain not authorized in Firebase Auth settings');
      } else {
        showToast((err as Error)?.message || 'Google sign-in failed');
      }
    } finally {
      setIsSigningInGoogle(false);
    }
  }, [showToast]);

  const handleGoogleSignOut = useCallback(async () => {
    try {
      await signOutGoogle();
      setGoogleUser(null);
      setLocalUser(null);
      try {
        window.localStorage.removeItem(STORAGE_KEYS.localUser);
      } catch {
        // Ignore storage quota errors
      }
      lockAdminSession();
      showToast('Signed out of Google');
    } catch {
      showToast('Unable to sign out right now');
    }
  }, [showToast]);

  const handleDisconnectMal = useCallback(() => {
    const prevId = malAccount?.id;
    let token: string | null = null;
    try {
      token = window.localStorage.getItem(MAL_SESSION_STORAGE_KEY);
    } catch {
      token = null;
    }
    void logoutMalSession(token);
    setMalAccount(null);
    setMalEntries([]);
    try {
      window.localStorage.removeItem(MAL_SESSION_STORAGE_KEY);
      window.localStorage.removeItem(STORAGE_KEYS.malAccount);
      if (prevId) {
        window.localStorage.removeItem(`burg_mal_collection_${prevId}`);
      }
    } catch {
      // Ignore storage errors
    }
    showToast('Logged out of MyAnimeList');
  }, [malAccount?.id, showToast]);

  const handleSyncMal = useCallback(
    async (silent = false) => {
      let token = malAccount?.sessionToken;
      if (!token) {
        try {
          token = window.localStorage.getItem(MAL_SESSION_STORAGE_KEY) || undefined;
        } catch {
          token = undefined;
        }
      }
      if (!token) {
        setMalLoginOpen(true);
        return;
      }
      setIsSyncingMal(true);
      try {
        const { viewer, entries } = await fetchMalSessionAndList(token);
        setMalAccount(viewer);
        setMalEntries(entries);
        applySyncedMalProgress(entries);
        if (!silent) {
          showToast(`Synced ${entries.length} anime from @${viewer.name} (MAL)`);
        }
      } catch (err) {
        if (err instanceof MalAuthError) {
          handleDisconnectMal();
          setMalLoginOpen(true);
          showToast('MyAnimeList session expired. Please sign in again.');
        } else if (!silent) {
          showToast((err as Error).message || 'Unable to sync MyAnimeList right now.');
        }
      } finally {
        setIsSyncingMal(false);
      }
    },
    [malAccount?.sessionToken, handleDisconnectMal, applySyncedMalProgress, showToast]
  );

  const handleDisconnectAniList = useCallback(() => {
    const prevId = aniListAccount?.id;
    fetch('/api/auth/anilist/logout', { method: 'POST' }).catch(() => {});
    setAniListAccount(null);
    setAniListEntries([]);
    try {
      window.localStorage.removeItem(ANILIST_TOKEN_STORAGE_KEY);
      window.localStorage.removeItem(STORAGE_KEYS.aniListAccount);
      if (prevId) {
        window.localStorage.removeItem(`burg_anilist_collection_${prevId}`);
      }
    } catch {
      // Ignore storage errors
    }
    showToast('Logged out of AniList');
  }, [aniListAccount?.id, showToast]);

  const handleSyncAniList = useCallback(
    async (silent = false) => {
      let token = aniListAccount?.accessToken;
      if (!token) {
        try {
          token = window.localStorage.getItem(ANILIST_TOKEN_STORAGE_KEY) || undefined;
        } catch {
          token = undefined;
        }
      }
      if (!token && !aniListAccount?.id) {
        setAniListLoginOpen(true);
        return;
      }
      setIsSyncingAniList(true);
      try {
        if (token) {
          const { viewer, entries } = await fetchAniListViewerWithToken(token);
          setAniListAccount(viewer);
          setAniListEntries(entries);
          applySyncedAniListProgress(entries);
          if (!silent) {
            showToast(`Synced ${entries.length} anime & progress from @${viewer.name}`);
          }
        } else if (aniListAccount?.id) {
          let activeViewer = aniListAccount;
          if (aniListAccount.name) {
            try {
              const refreshed = await lookupAniListUserByName(aniListAccount.name);
              if (refreshed?.viewer) {
                activeViewer = refreshed.viewer;
                setAniListAccount(refreshed.viewer);
              }
            } catch {
              // Keep existing viewer object if profile lookup fails transiently
            }
          }
          const entries = await fetchAniListUserCollection(undefined, activeViewer.id);
          setAniListEntries(entries);
          applySyncedAniListProgress(entries);
          if (!silent) {
            showToast(`Synced ${entries.length} anime from @${activeViewer.name}`);
          }
        }
      } catch (err) {
        if (err instanceof AniListAuthError) {
          handleDisconnectAniList();
          setAniListLoginOpen(true);
          showToast('AniList session expired. Please log in again.');
        } else {
          // Fallback to public collection query if account id exists
          if (aniListAccount?.id) {
            try {
              const entries = await fetchAniListUserCollection(token, aniListAccount.id);
              setAniListEntries(entries);
              applySyncedAniListProgress(entries);
              if (!silent) {
                showToast(`Synced ${entries.length} anime from @${aniListAccount.name}`);
              }
              return;
            } catch {
              // Ignore fallback error
            }
          }
          if (!silent) {
            showToast((err as Error).message || 'Unable to sync AniList right now.');
          }
        }
      } finally {
        setIsSyncingAniList(false);
      }
    },
    [aniListAccount, applySyncedAniListProgress, handleDisconnectAniList, showToast]
  );

  const handleSyncSchedule = useCallback(
    async (silent = false) => {
      setIsSyncingSchedule(true);
      setScheduleSyncError(null);
      try {
        const localWatchingTitleIds = Array.from(
          new Set([
            ...myListIds,
            ...continueWatching.map((c) => c.titleId),
          ])
        );
        const localWatchingTitles = Array.from(
          new Set([
            ...myListIds
              .map((id) => savedTitleLookup[id]?.title)
              .filter((t): t is string => Boolean(t)),
            ...continueWatching.map((c) => c.seriesTitle).filter(Boolean),
          ])
        );

        const result = await syncKitsuJikanWeeklySchedule({
          aniListAccount,
          malEntries,
          localWatchingTitleIds,
          localWatchingTitles,
        });

        setScheduleItems(result.items);
        setScheduleSyncedAt(result.syncedAt);
        if (result.sources.length > 0) {
          setScheduleSourceLabel(result.sources.join(' · '));
        }

        try {
          window.localStorage.setItem(
            STORAGE_KEYS.scheduleItems,
            JSON.stringify(result.items)
          );
          window.localStorage.setItem(
            STORAGE_KEYS.scheduleSyncedAt,
            JSON.stringify(result.syncedAt)
          );
        } catch {
          // Ignore storage quota errors
        }

        if (!silent) {
          const sourceText = result.sources.length > 0 ? result.sources.join(' · ') : 'Kitsu · Jikan';
          showToast(`Synced ${result.items.length} airing shows (${sourceText})`);
        }
      } catch (err) {
        const msg = (err as Error).message || 'Unable to sync schedule from Kitsu or Jikan.';
        setScheduleSyncError(msg);
        if (!silent) showToast(msg);
      } finally {
        setIsSyncingSchedule(false);
      }
    },
    [aniListAccount, malEntries, myListIds, continueWatching, savedTitleLookup, showToast]
  );

  // Auto-update schedule daily (works without requiring AniList or MAL login)
  useEffect(() => {
    const ONE_DAY_MS = 24 * 60 * 60 * 1000;
    const lastDay = scheduleSyncedAt ? new Date(scheduleSyncedAt).toDateString() : null;
    const todayDay = new Date().toDateString();
    const isStale =
      !scheduleSyncedAt ||
      Date.now() - scheduleSyncedAt >= ONE_DAY_MS ||
      lastDay !== todayDay ||
      scheduleItems.length === 0;

    if (isStale) {
      handleSyncSchedule(true);
    }

    const dailyTimer = window.setInterval(() => {
      handleSyncSchedule(true);
    }, ONE_DAY_MS);

    return () => window.clearInterval(dailyTimer);
  }, [scheduleSyncedAt, scheduleItems.length, handleSyncSchedule]);

  const handleToggleScheduleReminder = useCallback(
    (item: WeeklyScheduleItem) => {
      const key = `${item.media.id}-${item.episodeNumber}`;
      const exists = scheduleReminderIds.includes(key);
      setScheduleReminderIds((prev) =>
        prev.includes(key) ? prev.filter((id) => id !== key) : [...prev, key]
      );
      if (!exists) {
        void enableAndSyncWebPush(pushPrefsPayload);
        if (!appSettings.liveAiringReminders) {
          showToast('Reminder saved — turn ON Live Airing Reminders in Settings for alerts');
          return;
        }
      }
      showToast(
        exists
          ? `Reminder removed for ${item.media.title}`
          : `Reminder set for ${item.media.title} · Episode ${item.episodeNumber}`
      );
    },
    [scheduleReminderIds, appSettings.liveAiringReminders, pushPrefsPayload, showToast]
  );

  const categoryCatalogueItems = useMemo(
    () => catalogueItems.filter((item) => item.category === activeCategory && Boolean(item.poster)),
    [catalogueItems, activeCategory]
  );

  const orderedHomePool = useMemo(() => {
    const combined = [
      ...trendingItems,
      ...recentlyAddedFeedItems,
      ...popularFeedItems,
      ...topPickItems,
      ...actionFeedItems,
      ...categoryCatalogueItems,
    ];
    return deduplicateMediaTitles(combined, true);
  }, [trendingItems, recentlyAddedFeedItems, popularFeedItems, topPickItems, actionFeedItems, categoryCatalogueItems]);

  const newEpisodesItems = useMemo(() => {
    const liveSeries = liveEpisodes
      .map((e) => e.media)
      .filter((m) => m.category === 'Series' && Boolean(m.poster));
    const combined = [...liveSeries, ...orderedHomePool.filter((m) => m.category === 'Series')];
    return deduplicateMediaTitles(combined, true).slice(0, 15);
  }, [liveEpisodes, orderedHomePool]);

  const recentlyAddedShelfItems = useMemo(() => {
    const fallbackNewest = [...orderedHomePool].sort((a, b) => {
      const ay = a.year > 1900 ? a.year : 0;
      const by = b.year > 1900 ? b.year : 0;
      const yDiff = by - ay;
      if (yDiff !== 0) return yDiff;
      const numA = Number.parseInt(String(a.id).replace(/\D+/g, ''), 10) || 0;
      const numB = Number.parseInt(String(b.id).replace(/\D+/g, ''), 10) || 0;
      return numB - numA;
    });
    return deduplicateMediaTitles([...recentlyAddedFeedItems, ...fallbackNewest], true);
  }, [recentlyAddedFeedItems, orderedHomePool]);

  const shelfTrendingItems = useMemo(
    () => (trendingItems.length > 0 ? trendingItems.slice(0, 15) : orderedHomePool.slice(15, 30)),
    [trendingItems, orderedHomePool]
  );

  const popularSeasonItems = useMemo(() => {
    return deduplicateMediaTitles([...popularFeedItems, ...categoryCatalogueItems], true);
  }, [popularFeedItems, categoryCatalogueItems]);

  const topRatedShelfItems = useMemo(() => {
    const poolWithMinPop = orderedHomePool.filter(
      (item) => (item.popularity ?? 0) >= (activeCategory === 'Movie' ? 1200 : 2500)
    );
    const deduped = deduplicateMediaTitles(
      [...topPickItems, ...(poolWithMinPop.length > 0 ? poolWithMinPop : orderedHomePool)],
      true
    );
    return deduped.sort((a, b) => {
      const ra = Number.isFinite(parseFloat(a.rating)) ? parseFloat(a.rating) : 0;
      const rb = Number.isFinite(parseFloat(b.rating)) ? parseFloat(b.rating) : 0;
      if (rb !== ra) return rb - ra;
      return (b.popularity ?? 0) - (a.popularity ?? 0);
    });
  }, [topPickItems, orderedHomePool, activeCategory]);

  const actionShelfItems = useMemo(() => {
    const combined = [
      ...actionFeedItems,
      ...orderedHomePool.filter((item) =>
        item.genres.some((g) => g.toLowerCase().includes('action'))
      ),
    ];
    return deduplicateMediaTitles(combined, true);
  }, [actionFeedItems, orderedHomePool]);

  const seeAllItems = useMemo(() => {
    if (!seeAllSection) return [];
    if (seeAllSection === 'Live New Episodes') {
      return deduplicateMediaTitles(
        liveEpisodes.map((e) => e.media).filter((m) => m.category === 'Series'),
        true
      );
    }
    if (seeAllSection === 'New Episodes') return orderedHomePool.slice(0, 60);
    if (seeAllSection === 'Recently Added') return recentlyAddedShelfItems.slice(0, 80);
    if (seeAllSection === 'Trending') {
      return deduplicateMediaTitles([...trendingItems, ...orderedHomePool], true).slice(0, 90);
    }
    if (seeAllSection === 'Popular This Season') {
      return popularSeasonItems.slice(0, 100);
    }
    if (seeAllSection === 'Top Rated For You') return topRatedShelfItems.slice(0, 80);
    return actionShelfItems;
  }, [
    seeAllSection,
    liveEpisodes,
    orderedHomePool,
    recentlyAddedShelfItems,
    trendingItems,
    popularSeasonItems,
    topRatedShelfItems,
    actionShelfItems,
  ]);

  const isMoodResultsActive =
    homeSearchMode === 'mood' &&
    (homeMoodLoading ||
      homeMoodError !== null ||
      homeMoodResults.length > 0 ||
      homeMoodSearchedQuery.length > 0);

  const isInlineFilterActive =
    homeSearchMode === 'title' &&
    (homeSearchQuery.trim().length > 0 || selectedGenre !== 'All');

  const filteredHomeItems = useMemo<FuzzyScoredTitle[]>(() => {
    const trimmed = homeSearchQuery.trim();
    if (!trimmed && selectedGenre === 'All') return [];

    // Multi-API results (AniList + MAL + Kitsu) merged with local matches & deduplicated
    if (inlineLiveResults && inlineLiveResults.length > 0) {
      const mergedItems = deduplicateMediaTitles([
        ...inlineLiveResults,
        ...localHomeMatches.map((entry) => entry.item),
      ]);

      const genreScoped =
        selectedGenre === 'All'
          ? mergedItems
          : mergedItems.filter((item) => matchesHomeGenre(item.genres, selectedGenre));

      if (trimmed.length >= 1) {
        return genreScoped
          .map((item) => ({
            item,
            score: Math.max(scoreTitleMatch(trimmed, item), trimmed.length === 1 ? 40 : 55),
          }))
          .sort(
            (a, b) =>
              b.score - a.score || (b.item.popularity ?? 0) - (a.item.popularity ?? 0)
          )
          .slice(0, 48);
      }

      return genreScoped.map((item) => ({ item, score: 100 }));
    }

    return localHomeMatches;
  }, [homeSearchQuery, selectedGenre, localHomeMatches, inlineLiveResults]);

  const homeAutoSuggestions = useMemo(() => {
    const trimmed = homeSearchQuery.trim();
    if (!trimmed || homeSuggestionsDismissed) return [];
    const pool = Array.from(
      new Map(
        [...allCatalogTitles, ...(inlineLiveResults ?? [])].map((item) => [item.id, item])
      ).values()
    );
    return getTitleAutoSuggestions(trimmed, pool, selectedGenre, 6);
  }, [
    homeSearchQuery,
    homeSuggestionsDismissed,
    allCatalogTitles,
    inlineLiveResults,
    selectedGenre,
  ]);

  const homeSuggestedTitle = useMemo(() => {
    const trimmed = homeSearchQuery.trim();
    if (trimmed.length < 1 || filteredHomeItems.length > 0) return 'Naruto';
    return getSuggestedTitle(trimmed, allCatalogTitles);
  }, [homeSearchQuery, filteredHomeItems.length, allCatalogTitles]);

  const myListTitles = useMemo(
    () => allCatalogTitles.filter((item) => myListIds.includes(item.id)),
    [allCatalogTitles, myListIds]
  );

  const watchlistStats = useMemo(
    () =>
      computeWatchlistStats({
        aniListEntries,
        malEntries,
        myListIds,
        continueWatching,
        watchedEpisodeIds,
        savedTitleLookup,
        catalogTitles: allCatalogTitles,
      }),
    [
      aniListEntries,
      malEntries,
      myListIds,
      continueWatching,
      watchedEpisodeIds,
      savedTitleLookup,
      allCatalogTitles,
    ]
  );

  const handleOpenTitle = useCallback(
    (title: MediaTitle) => {
      stopAllVideos();
      setPlayerState(null);
      const shelfScrollLefts: Record<string, number> = {};
      if (typeof document !== 'undefined') {
        document.querySelectorAll<HTMLElement>('[data-tv-row][id]').forEach((el) => {
          if (el.id && el.scrollLeft > 0) {
            shelfScrollLefts[el.id] = el.scrollLeft;
          }
        });
      }
      detailReturnStackRef.current.push({
        scrollY: typeof window !== 'undefined' ? window.scrollY : 0,
        shelfScrollLefts,
        previousTitle: selectedTitleRef.current,
      });
      pendingScrollRestoreRef.current = null;
      rememberTitle(title);
      setSelectedTitle(title);
      window.scrollTo({ top: 0, behavior: 'auto' });

      resolveAnimeDetailsAnySource(title)
        .then((details) => {
          if (!details) return;
          const merged = mergeAniListDetails(title, details);
          rememberTitle(merged);
          setSelectedTitle((prev) => (prev && prev.id === title.id ? mergeAniListDetails(prev, details) : prev));
        })
        .catch(() => {});
    },
    [rememberTitle]
  );

  const deepLinkAnimeHandledRef = useRef<string | null>(null);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const animeParam = params.get('anime')?.trim();
    if (!animeParam || deepLinkAnimeHandledRef.current === animeParam) return;
    const found =
      allCatalogTitles.find((t) => t.id === animeParam) ||
      scheduleItems.find((s) => s.media.id === animeParam)?.media ||
      liveEpisodes.find((l) => l.media.id === animeParam)?.media ||
      savedTitleLookup[animeParam];
    if (!found) return;
    deepLinkAnimeHandledRef.current = animeParam;
    try {
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete('anime');
      window.history.replaceState({}, '', cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
    } catch {
      // Ignore history replace errors
    }
    handleOpenTitle(found);
  }, [allCatalogTitles, scheduleItems, liveEpisodes, savedTitleLookup, handleOpenTitle]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    void ensurePushServiceWorkerRegistration();
    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type !== 'BURG_OPEN_NOTIFICATION') return;
      const mediaId = String(event.data?.data?.mediaId || '').trim();
      if (!mediaId) return;
      const found =
        allCatalogTitles.find((t) => t.id === mediaId) ||
        scheduleItems.find((s) => s.media.id === mediaId)?.media ||
        liveEpisodes.find((l) => l.media.id === mediaId)?.media ||
        savedTitleLookup[mediaId];
      if (found) {
        handleOpenTitle(found);
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onSwMessage);
    };
  }, [allCatalogTitles, scheduleItems, liveEpisodes, savedTitleLookup, handleOpenTitle]);

  const handleCloseDetailBack = useCallback(() => {
    stopAllVideos();
    setPlayerState(null);
    const prevEntry = detailReturnStackRef.current.pop();
    if (prevEntry && !prevEntry.previousTitle) {
      pendingScrollRestoreRef.current = {
        scrollY: prevEntry.scrollY,
        shelfScrollLefts: prevEntry.shelfScrollLefts,
      };
    } else {
      pendingScrollRestoreRef.current = null;
    }
    setSelectedTitle(prevEntry?.previousTitle ?? null);
  }, []);
  handleCloseDetailBackRef.current = handleCloseDetailBack;

  useEffect(() => {
    if (selectedTitle || !pendingScrollRestoreRef.current) return;
    const target = pendingScrollRestoreRef.current;
    pendingScrollRestoreRef.current = null;
    const applyRestore = () => {
      window.scrollTo({ top: target.scrollY, behavior: 'auto' });
      for (const [rowId, left] of Object.entries(target.shelfScrollLefts)) {
        const rowEl = document.getElementById(rowId);
        if (rowEl) {
          rowEl.scrollLeft = left;
        }
      }
    };
    const rafId = window.requestAnimationFrame(applyRestore);
    const timerId = window.setTimeout(applyRestore, 60);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
    };
  }, [selectedTitle, activeNav]);

  const handleSelectNav = useCallback((nav: NavTab) => {
    stopAllVideos();
    detailReturnStackRef.current = [];
    pendingScrollRestoreRef.current = null;
    playerReturnScrollYRef.current = null;
    setPlayerState(null);
    setSelectedTitle(null);
    setActiveNav(nav);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const handleGoHome = useCallback(() => {
    stopAllVideos();
    detailReturnStackRef.current = [];
    pendingScrollRestoreRef.current = null;
    playerReturnScrollYRef.current = null;
    setPlayerState(null);
    setSelectedTitle(null);
    setSearchOpen(false);
    setNotificationsCenterOpen(false);
    setProfileOpen(false);
    setDonationModalOpen(false);
    setRouletteOpen(false);
    setSeeAllSection(null);
    setRecapTarget(null);
    setAniListLoginOpen(false);
    setMalLoginOpen(false);
    setHomeSearchQuery('');
    setSelectedGenre('All');
    setHomeMoodResults([]);
    setHomeMoodSummary('');
    setHomeMoodError(null);
    setHomeMoodSearchedQuery('');
    setInlineLiveResults(null);
    setIsWorldwideResult(false);
    setHomeSuggestionsDismissed(true);
    setActiveNav('home');
    setActiveCategory('Series');
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const handleToggleMyList = useCallback(
    (titleId: string) => {
      const target = allCatalogTitles.find((t) => t.id === titleId);
      if (target) rememberTitle(target);
      const exists = myListIds.includes(titleId);
      setMyListIds((prev) =>
        prev.includes(titleId) ? prev.filter((id) => id !== titleId) : [titleId, ...prev]
      );
      if (googleUser?.emailVerified) {
        const cloudTitle: MediaTitle =
          target ?? {
            id: titleId,
            title: titleId,
            category: 'Series',
            rating: '8.0',
            year: new Date().getFullYear(),
            seasonsCount: 1,
            episodesCount: 12,
            genres: ['Anime'],
            synopsis: '',
            poster: '',
            backdrop: '',
            section: 'trending',
            episodes: [],
          };
        void syncGoogleWatchlistToggle(googleUser.uid, cloudTitle, !exists).catch(() => {});
        void syncGoogleProfileWatchlistToggle(
          googleUser.uid,
          activeProfileRef.current,
          cloudTitle,
          !exists
        ).catch(() => {});
      }
      showToast(
        exists
          ? `Removed ${target?.title ?? 'title'} from My List`
          : `Added ${target?.title ?? 'title'} to My List`
      );
    },
    [allCatalogTitles, myListIds, rememberTitle, googleUser, showToast, setMyListIds]
  );

  const handlePlayEpisode = useCallback(
    (title: MediaTitle, episode: Episode, customStartSeconds?: number) => {
      rememberTitle(title);
      const existingProgress = continueWatching.find(
        (c) =>
          c.episodeId === episode.id ||
          (c.titleId === title.id && c.episodeNumber === episode.number)
      );
      const startSeconds =
        typeof customStartSeconds === 'number'
          ? customStartSeconds
          : existingProgress?.watchedSeconds ?? 0;

      const totalSeconds = Math.max(60, (episode.durationMinutes || 24) * 60);
      const nextItem: ContinueWatchingItem = {
        titleId: title.id,
        episodeId: episode.id,
        season: episode.season,
        episodeNumber: episode.number,
        totalEpisodes: title.episodesCount,
        episodeTitle: episode.title,
        seriesTitle: title.title,
        poster: title.poster,
        watchedSeconds: Math.floor(startSeconds),
        totalSeconds: Math.floor(totalSeconds),
      };
      setContinueWatching((prev) => {
        const rest = prev.filter((item) => item.titleId !== title.id);
        return [nextItem, ...rest].slice(0, 10);
      });
      if (googleUser?.emailVerified) {
        lastCloudProgressSyncRef.current = { episodeId: episode.id, ts: Date.now() };
        void syncGoogleContinueItem(googleUser.uid, nextItem).catch(() => {});
        void syncGoogleProfileContinueItem(
          googleUser.uid,
          activeProfileRef.current,
          nextItem
        ).catch(() => {});
      }

      setPlayerState((prev) => {
        if (!prev && !selectedTitleRef.current && typeof window !== 'undefined') {
          playerReturnScrollYRef.current = window.scrollY;
        }
        return {
          title,
          episode,
          initialSeconds: startSeconds,
        };
      });

      const needsVerifiedDetails =
        !title.id.startsWith('anilist-') ||
        !title.malId ||
        Boolean(title.hasUnknownEpisodeCount) ||
        typeof title.popularity !== 'number' ||
        !title.coverExtraLarge ||
        title.episodes.length !== title.episodesCount ||
        title.episodes.every((ep) => /^Episode\s+\d+$/i.test(ep.title.trim()));

      if (needsVerifiedDetails) {
        resolveAnimeDetailsAnySource(title)
          .then((details) => {
            if (!details) return;
            const merged = mergeAniListDetails(title, details);
            rememberTitle(merged);
            setPlayerState((prev) => {
              if (!prev || prev.title.id !== title.id) return prev;
              const updatedTitle = mergeAniListDetails(prev.title, details);
              const updatedEpisode =
                updatedTitle.episodes.find((ep) => ep.number === prev.episode.number) ??
                updatedTitle.episodes[0] ??
                prev.episode;
              return {
                ...prev,
                title: updatedTitle,
                episode: {
                  ...updatedEpisode,
                  id:
                    updatedTitle.episodes.some((ep) => ep.number === prev.episode.number)
                      ? prev.episode.id
                      : updatedEpisode.id,
                },
              };
            });
          })
          .catch(() => {});
      }
    },
    [continueWatching, rememberTitle, googleUser, setContinueWatching]
  );

  const handleProgressUpdate = useCallback(
    (episodeId: string, watchedSeconds: number, totalSeconds: number) => {
      const parent =
        allCatalogTitles.find((t) => t.episodes.some((ep) => ep.id === episodeId)) ??
        CATALOG.find((t) => t.episodes.some((ep) => ep.id === episodeId)) ??
        (playerState?.title.episodes.some((ep) => ep.id === episodeId) ||
        playerState?.episode.id === episodeId
          ? playerState.title
          : undefined);
      const episode =
        parent?.episodes.find((ep) => ep.id === episodeId) ??
        (playerState?.episode.id === episodeId ? playerState.episode : undefined);

      const flooredWatched = Math.floor(watchedSeconds);
      const flooredTotal = Math.max(60, Math.floor(totalSeconds));

      const syncCloudThrottled = (item: ContinueWatchingItem) => {
        if (!googleUser?.emailVerified) return;
        const now = Date.now();
        if (
          lastCloudProgressSyncRef.current.episodeId !== item.episodeId ||
          now - lastCloudProgressSyncRef.current.ts >= 15000
        ) {
          lastCloudProgressSyncRef.current = { episodeId: item.episodeId, ts: now };
          void syncGoogleContinueItem(googleUser.uid, item).catch(() => {});
          void syncGoogleProfileContinueItem(
            googleUser.uid,
            activeProfileRef.current,
            item
          ).catch(() => {});
        }
      };

      if (!parent || !episode) {
        setContinueWatching((prev) => {
          const existing = prev.find((item) => item.episodeId === episodeId);
          if (!existing) return prev;
          if (
            prev[0]?.episodeId === episodeId &&
            prev[0]?.watchedSeconds === flooredWatched &&
            prev[0]?.totalSeconds === flooredTotal
          ) {
            return prev;
          }
          const updated = {
            ...existing,
            watchedSeconds: flooredWatched,
            totalSeconds: flooredTotal,
          };
          syncCloudThrottled(updated);
          return [updated, ...prev.filter((item) => item.titleId !== existing.titleId)].slice(
            0,
            10
          );
        });
        return;
      }

      const updatedItem: ContinueWatchingItem = {
        titleId: parent.id,
        episodeId: episode.id,
        season: episode.season,
        episodeNumber: episode.number,
        totalEpisodes: parent.episodesCount,
        episodeTitle: episode.title,
        seriesTitle: parent.title,
        poster: parent.poster,
        watchedSeconds: flooredWatched,
        totalSeconds: flooredTotal,
      };
      syncCloudThrottled(updatedItem);

      setContinueWatching((prev) => {
        const first = prev[0];
        if (
          first &&
          first.titleId === parent.id &&
          first.episodeId === episode.id &&
          first.watchedSeconds === flooredWatched &&
          first.totalSeconds === flooredTotal
        ) {
          return prev;
        }
        const rest = prev.filter((item) => item.titleId !== parent.id);
        return [updatedItem, ...rest].slice(0, 10);
      });
    },
    [allCatalogTitles, playerState, googleUser, setContinueWatching]
  );

  const handleMarkEpisodeWatched = useCallback(
    (episodeId: string) => {
      if (!episodeId) return;
      setWatchedEpisodeIds((prev) =>
        prev.includes(episodeId) ? prev : [...prev, episodeId]
      );

      if (googleUser?.emailVerified) {
        void syncGoogleProfileWatchedEpisode(
          googleUser.uid,
          activeProfileRef.current,
          episodeId
        ).catch(() => {});
      }

      if (malAccount?.authMode === 'oauth') {
        const activeTitle =
          playerState?.title ??
          allCatalogTitles.find((t) => t.episodes.some((ep) => ep.id === episodeId));
        const activeEp =
          playerState?.episode.id === episodeId
            ? playerState.episode
            : activeTitle?.episodes.find((ep) => ep.id === episodeId);
        const malId = activeTitle?.malId;
        if (malId && activeEp) {
          const totalEps = activeTitle.episodesCount || 0;
          const isCompleted = totalEps > 0 && activeEp.number >= totalEps;
          void syncEpisodeToMal(
            malId,
            activeEp.number,
            isCompleted,
            malAccount.sessionToken
          ).catch(() => {});
        }
      }
    },
    [malAccount, playerState, allCatalogTitles, googleUser, setWatchedEpisodeIds]
  );

  const handleToggleEpisodeWatched = useCallback(
    (episodeId: string, customLabel?: string) => {
      if (!episodeId) return;
      const isAlreadyWatched = watchedEpisodeIds.includes(episodeId);

      if (isAlreadyWatched) {
        setWatchedEpisodeIds((prev) => prev.filter((id) => id !== episodeId));
        if (googleUser?.emailVerified) {
          void unmarkGoogleProfileWatchedEpisode(
            googleUser.uid,
            activeProfileRef.current,
            episodeId
          ).catch(() => {});
        }
        showToast(customLabel ? `Removed ${customLabel} from watched` : 'Removed from watched');
        return;
      }

      handleMarkEpisodeWatched(episodeId);
      showToast(customLabel ? `Marked ${customLabel} as watched` : 'Marked as watched');
    },
    [watchedEpisodeIds, setWatchedEpisodeIds, googleUser, handleMarkEpisodeWatched, showToast]
  );

  const handleShare = useCallback(
    async (title: MediaTitle, episode?: Episode) => {
      const label = episode ? `${title.title} — ${episode.title}` : title.title;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(window.location.href);
        }
      } catch {
        // Clipboard permission denied fallback
      }
      showToast(`Share link ready for ${label}`);
    },
    [showToast]
  );

  const handlePlayContinueItem = useCallback(
    (item: ContinueWatchingItem) => {
      const title =
        allCatalogTitles.find((t) => t.id === item.titleId) ??
        CATALOG.find((t) => t.id === item.titleId) ??
        buildContinueFallbackTitle(item);
      const matchedByNumber = title.episodes.find((ep) => ep.number === item.episodeNumber);
      const episode: Episode =
        matchedByNumber ??
        title.episodes.find((ep) => ep.id === item.episodeId) ?? {
          id: item.episodeId || `${title.id}-s${item.season || 1}-e${item.episodeNumber}`,
          season: item.season || 1,
          number: item.episodeNumber,
          title: item.episodeTitle || `Episode ${item.episodeNumber}`,
          durationMinutes: Math.max(1, Math.round((item.totalSeconds || 1440) / 60)),
          synopsis: '',
          thumbnail: item.poster || title.poster,
          fileSizeMb: 320,
        };
      handlePlayEpisode(title, episode, item.watchedSeconds);
    },
    [allCatalogTitles, handlePlayEpisode]
  );

  const handleOpenContinueRecap = useCallback(
    (item: ContinueWatchingItem) => {
      const title =
        allCatalogTitles.find((t) => t.id === item.titleId) ??
        CATALOG.find((t) => t.id === item.titleId) ??
        buildContinueFallbackTitle(item);
      const matchedByNumber = title.episodes.find((ep) => ep.number === item.episodeNumber);
      const episode: Episode =
        matchedByNumber ??
        title.episodes.find((ep) => ep.id === item.episodeId) ?? {
          id: item.episodeId || `${title.id}-s${item.season || 1}-e${item.episodeNumber}`,
          season: item.season || 1,
          number: item.episodeNumber,
          title: item.episodeTitle || `Episode ${item.episodeNumber}`,
          durationMinutes: Math.max(1, Math.round((item.totalSeconds || 1440) / 60)),
          synopsis: '',
          thumbnail: item.poster || title.poster,
          fileSizeMb: 320,
        };
      setRecapTarget({
        title,
        episode,
        watchedSeconds: item.watchedSeconds || 0,
        totalSeconds: item.totalSeconds || 1440,
        poster: item.poster || title.poster,
      });
    },
    [allCatalogTitles]
  );

  const runHomeMoodSearch = useCallback(
    async (rawMoodQuery?: string) => {
      const q = (rawMoodQuery ?? homeSearchQuery).trim();
      if (!q) {
        setHomeMoodResults([]);
        setHomeMoodSummary('');
        setHomeMoodError(null);
        setHomeMoodSearchedQuery('');
        return;
      }

      homeMoodAbortRef.current?.abort();
      const controller = new AbortController();
      homeMoodAbortRef.current = controller;

      setHomeMoodLoading(true);
      setHomeMoodError(null);
      setHomeMoodSearchedQuery(q);

      const excludeNames = continueWatching.map((c) => c.seriesTitle).slice(0, 10);
      try {
        const res = await searchAnimeByMood(q, excludeNames, controller.signal);
        if (!controller.signal.aborted) {
          setHomeMoodResults(res.recommendations);
          setHomeMoodSummary(res.moodSummary);
          setHomeMoodLoading(false);
        }
      } catch (err) {
        if (controller.signal.aborted || (err as Error).name === 'AbortError') return;
        setHomeMoodError((err as Error).message || 'Mood search failed. Please try again.');
        setHomeMoodResults([]);
        setHomeMoodLoading(false);
      }
    },
    [homeSearchQuery, continueWatching]
  );

  const stopHomeVoiceSearch = useCallback((abort = false) => {
    const rec = homeVoiceRecRef.current;
    homeVoiceRecRef.current = null;
    if (rec) {
      try {
        if (abort && rec.abort) {
          rec.abort();
        } else {
          rec.stop();
        }
      } catch {
        // Ignore recognizer stop errors
      }
    }
    setHomeIsListening(false);
  }, []);

  const handleToggleHomeVoiceSearch = useCallback(async () => {
    if (homeIsListening) {
      stopHomeVoiceSearch();
      setHomeMicNotice(null);
      return;
    }

    setHomeMicNotice(null);
    if (typeof window === 'undefined') return;

    type HomeSpeechRec = {
      continuous: boolean;
      interimResults: boolean;
      lang: string;
      maxAlternatives: number;
      onstart: (() => void) | null;
      onresult: ((e: {
        results: ArrayLike<{ isFinal?: boolean; 0?: { transcript?: string } }>;
      }) => void) | null;
      onerror: ((e: { error?: string }) => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
      abort: () => void;
    };

    const win = window as Window & {
      SpeechRecognition?: new () => HomeSpeechRec;
      webkitSpeechRecognition?: new () => HomeSpeechRec;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      setHomeMicNotice('Voice search is not supported on this browser.');
      showToast('Voice search is not supported on this browser.');
      return;
    }

    const micAccess = await ensureMicrophoneAccess();
    if (!micAccess.granted) {
      const msg =
        micAccess.reason === 'not-found'
          ? 'No microphone found on this device.'
          : 'Microphone access denied. Enable mic permission once in browser settings to use voice search.';
      setHomeMicNotice(msg);
      showToast(msg);
      return;
    }

    stopHomeVoiceSearch(true);

    try {
      const recognition = new SpeechRec();
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = navigator.language || 'en-US';
      recognition.maxAlternatives = 1;
      homeVoiceRecRef.current = recognition;

      let latestTranscript = '';

      recognition.onstart = () => {
        markMicrophonePermissionGranted();
        setHomeIsListening(true);
        setHomeMicNotice('Listening... speak an anime title or mood');
      };

      recognition.onresult = (event) => {
        const resultsList = event.results;
        if (!resultsList) return;
        let combined = '';
        let hasFinal = false;
        for (let i = 0; i < resultsList.length; i += 1) {
          const entry = resultsList[i];
          const text = String(entry?.[0]?.transcript || '').trim();
          if (text) combined = combined ? `${combined} ${text}` : text;
          if (entry?.isFinal) hasFinal = true;
        }
        const cleaned = combined.trim();
        if (cleaned) {
          latestTranscript = cleaned;
          setHomeSearchQuery(cleaned);
          setHomeSuggestionsDismissed(false);
          if (hasFinal) {
            setHomeMicNotice(null);
            if (homeSearchMode === 'mood') {
              void runHomeMoodSearch(cleaned);
            } else {
              void triggerHomeMultiSourceSearch(cleaned);
            }
          }
        }
      };

      recognition.onerror = (event) => {
        const code = event?.error || 'unknown';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          clearRememberedMicrophonePermission();
          setHomeMicNotice('Microphone access denied. Enable mic permission in browser settings.');
        } else if (code === 'no-speech') {
          setHomeMicNotice('No voice detected. Tap the mic and try again.');
        } else if (code !== 'aborted') {
          setHomeMicNotice('Voice capture interrupted. Try again.');
        }
        setHomeIsListening(false);
        homeVoiceRecRef.current = null;
      };

      recognition.onend = () => {
        setHomeIsListening(false);
        homeVoiceRecRef.current = null;
        if (latestTranscript) {
          setHomeMicNotice(null);
        }
      };

      recognition.start();
    } catch {
      setHomeIsListening(false);
      homeVoiceRecRef.current = null;
      setHomeMicNotice('Could not start voice search.');
    }
  }, [
    homeIsListening,
    homeSearchMode,
    runHomeMoodSearch,
    showToast,
    stopHomeVoiceSearch,
    triggerHomeMultiSourceSearch,
  ]);

  useEffect(() => {
    return () => {
      homeMoodAbortRef.current?.abort();
      stopHomeVoiceSearch(true);
    };
  }, [stopHomeVoiceSearch]);

  // Resume transferred Open Tab playback (if URL contained cwPlay=1) and clean query params
  useEffect(() => {
    const transfer = readContinueTransferFromUrl();
    if (!transfer) return;
    if (transfer.serverId) {
      setSelectedServerId(transfer.serverId);
    }
    try {
      const cleanedUrl = new URL(window.location.href);
      for (const key of [
        'cwTitle',
        'cwSeries',
        'cwEpId',
        'cwEp',
        'cwSeason',
        'cwEpTitle',
        'cwTotalEps',
        'cwPoster',
        'cwWatch',
        'cwTotal',
        'cwPlay',
        'cwServer',
      ]) {
        cleanedUrl.searchParams.delete(key);
      }
      window.history.replaceState(null, '', cleanedUrl.pathname + cleanedUrl.search + cleanedUrl.hash);
    } catch {
      // Ignore URL cleanup errors
    }
    if (transfer.autoPlay) {
      handlePlayContinueItem(transfer.item);
    }
    // Run once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleUpdateQuality = useCallback(
    (quality: '1080p' | '720p' | 'Auto') => {
      setProfiles((prev) =>
        prev.map((p) => {
          if (p.id !== activeProfile.id) return p;
          const updated = { ...p, preferredQuality: quality };
          if (googleUser?.emailVerified) {
            void syncGoogleViewerProfile(updated).catch(() => {});
          }
          return updated;
        })
      );
      showToast(`Playback quality set to ${quality}`);
    },
    [activeProfile.id, googleUser, showToast]
  );

  const handleToggleAutoplay = useCallback(() => {
    setProfiles((prev) =>
      prev.map((p) => {
        if (p.id !== activeProfile.id) return p;
        const updated = { ...p, autoplayNext: !p.autoplayNext };
        if (googleUser?.emailVerified) {
          void syncGoogleViewerProfile(updated).catch(() => {});
        }
        return updated;
      })
    );
  }, [activeProfile.id, googleUser]);

  const handleRenameProfile = useCallback(
    (profileId: string, newName: string) => {
      const cleanName = newName.trim().slice(0, 30);
      if (!cleanName) return;
      const newHandle = sanitizeProfileHandle(cleanName);
      setProfiles((prev) =>
        prev.map((p) => {
          if (p.id !== profileId) return p;
          const updated: ViewerProfile = { ...p, name: cleanName, handle: newHandle };
          if (googleUser?.emailVerified) {
            void syncGoogleViewerProfile(updated).catch(() => {});
          }
          return updated;
        })
      );
      showToast(`Renamed profile to ${cleanName}`);
    },
    [googleUser, showToast]
  );

  const handleUpdateProfileAvatar = useCallback(
    (profileId: string, avatarDataUrl: string | null) => {
      setProfiles((prev) =>
        prev.map((p) => {
          if (p.id !== profileId) return p;
          const updated: ViewerProfile = { ...p, avatar: avatarDataUrl };
          if (googleUser?.emailVerified) {
            void syncGoogleViewerProfile(updated).catch(() => {});
          }
          return updated;
        })
      );
      showToast(avatarDataUrl ? 'Profile photo updated from gallery' : 'Profile photo removed');
    },
    [googleUser, showToast]
  );

  const handleAddProfile = useCallback(
    (rawName: string) => {
      const cleanName = rawName.trim().slice(0, 30);
      if (!cleanName) return;
      const newId = `prof_${Date.now().toString(36)}`;
      const accent = PROFILE_ACCENTS[profiles.length % PROFILE_ACCENTS.length];
      const nextProfile: ViewerProfile = {
        id: newId,
        name: cleanName,
        handle: sanitizeProfileHandle(cleanName),
        accent,
        preferredQuality: '1080p',
        autoplayNext: true,
      };
      setProfiles((prev) => [...prev, nextProfile]);
      setProfileDataById((prev) => ({
        ...prev,
        [newId]: {
          continueWatching: [],
          watchedEpisodeIds: [],
          myListIds: [],
        },
      }));
      setActiveProfileId(newId);
      if (googleUser?.emailVerified) {
        void syncGoogleViewerProfile(nextProfile).catch(() => {});
      }
      showToast(`Created & switched to profile ${cleanName}`);
    },
    [profiles.length, googleUser, showToast]
  );

  const handleRestoreBackup = useCallback(
    (payload: BurgBackupPayload, mode: BackupRestoreMode, includeSettings: boolean) => {
      const fallbackProfiles =
        payload.profiles.length > 0 ? payload.profiles.slice(0, 12) : VIEWER_PROFILES;

      let nextProfiles: ViewerProfile[];
      let nextActiveProfileId: string;
      let nextProfileDataById: Record<string, ProfileWatchData>;
      let nextSavedTitles: Record<string, MediaTitle>;
      let nextReminders: string[];

      if (mode === 'replace') {
        nextProfiles = fallbackProfiles;
        nextActiveProfileId =
          nextProfiles.find((p) => p.id === payload.activeProfileId)?.id ?? nextProfiles[0].id;
        nextProfileDataById = { ...payload.profileDataById };
        for (const prof of nextProfiles) {
          if (!nextProfileDataById[prof.id]) {
            nextProfileDataById[prof.id] = { ...EMPTY_PROFILE_DATA };
          }
        }
        nextSavedTitles = { ...payload.savedTitles };
        nextReminders = Array.from(new Set(payload.scheduleReminders)).slice(0, 200);
      } else {
        const mergedProfiles = [...profiles];
        const existingProfileIds = new Set(mergedProfiles.map((p) => p.id));
        for (const p of payload.profiles) {
          if (!existingProfileIds.has(p.id) && mergedProfiles.length < 12) {
            existingProfileIds.add(p.id);
            mergedProfiles.push(p);
          }
        }
        nextProfiles = mergedProfiles;
        nextActiveProfileId = activeProfileIdRef.current;

        nextProfileDataById = { ...profileDataById };
        for (const [pid, incomingData] of Object.entries(payload.profileDataById)) {
          const cur = nextProfileDataById[pid] ?? EMPTY_PROFILE_DATA;
          const mergedMyList = Array.from(
            new Set([...cur.myListIds, ...incomingData.myListIds])
          ).slice(0, 500);
          const mergedWatched = Array.from(
            new Set([...cur.watchedEpisodeIds, ...incomingData.watchedEpisodeIds])
          ).slice(0, 2000);

          const cwMap = new Map<string, ContinueWatchingItem>();
          for (const cw of cur.continueWatching) {
            cwMap.set(cw.titleId, cw);
          }
          for (const cw of incomingData.continueWatching) {
            const existingCw = cwMap.get(cw.titleId);
            if (
              !existingCw ||
              cw.episodeNumber > existingCw.episodeNumber ||
              (cw.episodeNumber === existingCw.episodeNumber &&
                cw.watchedSeconds > existingCw.watchedSeconds)
            ) {
              cwMap.set(cw.titleId, cw);
            }
          }

          nextProfileDataById[pid] = {
            myListIds: mergedMyList,
            watchedEpisodeIds: mergedWatched,
            continueWatching: Array.from(cwMap.values()).slice(0, 20),
          };
        }

        nextSavedTitles = { ...payload.savedTitles, ...savedTitleLookup };
        nextReminders = Array.from(
          new Set([...scheduleReminderIds, ...payload.scheduleReminders])
        ).slice(0, 200);

        // If backup's primary profile ID doesn't exist in current app or differs from
        // activeProfileId, also merge primary backup watchlist into the active profile
        // so restored items appear immediately on screen.
        const primaryIncomingPid =
          payload.activeProfileId || Object.keys(payload.profileDataById)[0];
        if (
          primaryIncomingPid &&
          primaryIncomingPid !== nextActiveProfileId &&
          payload.profileDataById[primaryIncomingPid]
        ) {
          const primaryIncoming = payload.profileDataById[primaryIncomingPid];
          const curActive = nextProfileDataById[nextActiveProfileId] ?? EMPTY_PROFILE_DATA;
          const cwActiveMap = new Map<string, ContinueWatchingItem>();
          for (const cw of curActive.continueWatching) cwActiveMap.set(cw.titleId, cw);
          for (const cw of primaryIncoming.continueWatching) {
            const existingCw = cwActiveMap.get(cw.titleId);
            if (
              !existingCw ||
              cw.episodeNumber > existingCw.episodeNumber ||
              (cw.episodeNumber === existingCw.episodeNumber &&
                cw.watchedSeconds > existingCw.watchedSeconds)
            ) {
              cwActiveMap.set(cw.titleId, cw);
            }
          }
          nextProfileDataById[nextActiveProfileId] = {
            myListIds: Array.from(
              new Set([...curActive.myListIds, ...primaryIncoming.myListIds])
            ).slice(0, 1000),
            watchedEpisodeIds: Array.from(
              new Set([...curActive.watchedEpisodeIds, ...primaryIncoming.watchedEpisodeIds])
            ).slice(0, 10000),
            continueWatching: Array.from(cwActiveMap.values()).slice(0, 40),
          };
        }
      }

      activeProfileIdRef.current = nextActiveProfileId;
      setProfiles(nextProfiles);
      setActiveProfileId(nextActiveProfileId);
      setProfileDataById(nextProfileDataById);
      setSavedTitleLookup(nextSavedTitles);
      setScheduleReminderIds(nextReminders);

      let nextSettingsState = appSettings;
      if (includeSettings) {
        nextSettingsState = {
          ...appSettings,
          ...payload.settings,
        };
        setAppSettings(nextSettingsState);
        applyBackupServerPrefsToStorage(payload.serverPrefs);
      }

      const activeData = nextProfileDataById[nextActiveProfileId] ?? EMPTY_PROFILE_DATA;
      try {
        window.localStorage.setItem(STORAGE_KEYS.profiles, JSON.stringify(nextProfiles));
        window.localStorage.setItem(
          STORAGE_KEYS.activeProfileId,
          JSON.stringify(nextActiveProfileId)
        );
        window.localStorage.setItem(
          STORAGE_KEYS.profileDataById,
          JSON.stringify(nextProfileDataById)
        );
        window.localStorage.setItem(STORAGE_KEYS.myList, JSON.stringify(activeData.myListIds));
        window.localStorage.setItem(
          STORAGE_KEYS.continueWatching,
          JSON.stringify(activeData.continueWatching)
        );
        window.localStorage.setItem(STORAGE_KEYS.savedTitles, JSON.stringify(nextSavedTitles));
        window.localStorage.setItem(
          STORAGE_KEYS.scheduleReminders,
          JSON.stringify(nextReminders)
        );
        if (includeSettings) {
          window.localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(nextSettingsState));
        }
      } catch {
        // Ignore storage quota errors
      }

      if (googleUser?.emailVerified) {
        const uid = googleUser.uid;
        for (const prof of nextProfiles) {
          void syncGoogleViewerProfile(prof).catch(() => {});
          const pData = nextProfileDataById[prof.id];
          if (!pData) continue;
          for (const cw of pData.continueWatching.slice(0, 15)) {
            void syncGoogleProfileContinueItem(uid, prof, cw).catch(() => {});
            if (prof.id === nextActiveProfileId) {
              void syncGoogleContinueItem(uid, cw).catch(() => {});
            }
          }
          for (const titleId of pData.myListIds.slice(0, 50)) {
            const titleObj = nextSavedTitles[titleId] ?? {
              id: titleId,
              title: titleId,
              category: 'Series' as const,
              rating: '8.0',
              year: new Date().getFullYear(),
              seasonsCount: 1,
              episodesCount: 1,
              genres: ['Anime'],
              synopsis: '',
              poster: '',
              backdrop: '',
              section: 'trending' as const,
              episodes: [],
            };
            void syncGoogleProfileWatchlistToggle(uid, prof, titleObj, true).catch(() => {});
            if (prof.id === nextActiveProfileId) {
              void syncGoogleWatchlistToggle(uid, titleObj, true).catch(() => {});
            }
          }
          for (const epId of pData.watchedEpisodeIds.slice(0, 100)) {
            void syncGoogleProfileWatchedEpisode(uid, prof, epId).catch(() => {});
          }
        }
      }

      showToast(
        mode === 'replace'
          ? 'Backup restored (replaced current library)'
          : 'Backup merged into your library'
      );
    },
    [
      profiles,
      profileDataById,
      savedTitleLookup,
      scheduleReminderIds,
      appSettings,
      googleUser,
      showToast,
    ]
  );

  // Consume ?tvPair=CODE URL link automatically on Smart TV / paired browser
  const tvPairHandledRef = useRef<string | null>(null);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let code = '';
    try {
      const params = new URLSearchParams(window.location.search);
      code = String(params.get('tvPair') || '')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 12);
    } catch {
      return;
    }
    if (!code || tvPairHandledRef.current === code) return;
    tvPairHandledRef.current = code;

    let cancelled = false;
    fetch(`/api/tv-link/${encodeURIComponent(code)}`)
      .then((res) => res.json().then((body) => ({ ok: res.ok, body })))
      .then(({ ok, body }) => {
        if (cancelled) return;
        if (!ok || !body?.payload) {
          showToast(body?.error || 'TV pairing code expired or not found');
          return;
        }
        const parsed = parseAndValidateBackup(JSON.stringify(body.payload), appSettings);
        handleRestoreBackup(parsed.payload, 'merge', true);
        try {
          const url = new URL(window.location.href);
          url.searchParams.delete('tvPair');
          window.history.replaceState({}, '', url.pathname + url.search + url.hash);
        } catch {
          // Ignore URL history cleanup failures
        }
        showToast(`Linked with device code ${code}`);
      })
      .catch(() => {
        if (!cancelled) {
          showToast('Unable to apply TV pairing code right now');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [appSettings, handleRestoreBackup, showToast]);

  const combinedMyListCount = useMemo(
    () =>
      new Set([
        ...aniListEntries.map((entry) => entry.media.id),
        ...malEntries.map((entry) => entry.media.id),
        ...myListIds,
      ]).size,
    [aniListEntries, malEntries, myListIds]
  );

  const playerTitleForRelated = playerState?.title ?? null;
  const relatedTitlesForPlayer = useMemo(
    () =>
      playerTitleForRelated
        ? computeSimilarTitles(playerTitleForRelated, allCatalogTitles, 12)
        : [],
    [playerTitleForRelated, allCatalogTitles]
  );

  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100">
      <TopBar
        activeNav={activeNav}
        activeCategory={activeCategory}
        isDetailOpen={Boolean(selectedTitle)}
        isNotificationsOpen={notificationsCenterOpen}
        unreadNotificationCount={unreadNotificationCount}
        profile={activeProfile}
        activePlatform={activePlatform}
        hasLeftSidebar={showLeftSidebar}
        onSelectNav={handleSelectNav}
        onSelectCategory={(cat) => {
          stopAllVideos();
          detailReturnStackRef.current = [];
          pendingScrollRestoreRef.current = null;
          playerReturnScrollYRef.current = null;
          setPlayerState(null);
          setSelectedTitle(null);
          setActiveNav('home');
          setActiveCategory(cat);
        }}
        onOpenSearch={() => {
          stopAllVideos();
          setSearchOpen(true);
        }}
        onOpenNotifications={() => {
          stopAllVideos();
          setNotificationsCenterOpen(true);
        }}
        onOpenProfile={() => {
          stopAllVideos();
          setProfileOpen(true);
        }}
        onOpenDonation={() => {
          stopAllVideos();
          setDonationModalOpen(true);
        }}
        onGoHome={handleGoHome}
      />

      <div className={showLeftSidebar ? 'flex min-h-screen w-full items-start' : 'contents'}>
        {showLeftSidebar && (
          <LeftSidebarNav
            activeNav={activeNav}
            activeCategory={activeCategory}
            isDetailOpen={Boolean(selectedTitle)}
            isSearchOpen={searchOpen}
            isNotificationsOpen={notificationsCenterOpen}
            isDonationOpen={donationModalOpen}
            isTvMode={isTvMode}
            profile={activeProfile}
            myListCount={combinedMyListCount}
            unreadNotificationCount={unreadNotificationCount}
            onSelectNav={handleSelectNav}
            onSelectCategory={(cat) => {
              stopAllVideos();
              detailReturnStackRef.current = [];
              pendingScrollRestoreRef.current = null;
              playerReturnScrollYRef.current = null;
              setPlayerState(null);
              setSelectedTitle(null);
              setSearchOpen(false);
              setNotificationsCenterOpen(false);
              setDonationModalOpen(false);
              setActiveNav('home');
              setActiveCategory(cat);
            }}
            onOpenSearch={() => {
              stopAllVideos();
              setSearchOpen(true);
            }}
            onOpenNotifications={() => {
              stopAllVideos();
              setNotificationsCenterOpen(true);
            }}
            onOpenProfile={() => {
              stopAllVideos();
              setProfileOpen(true);
            }}
            onOpenDonation={() => {
              stopAllVideos();
              setDonationModalOpen(true);
            }}
            onGoHome={handleGoHome}
          />
        )}

      <main className={showLeftSidebar ? 'flex-1 min-w-0 w-full' : ''}>
        {selectedTitle ? (
          <DetailView
            title={selectedTitle}
            isInMyList={myListIds.includes(selectedTitle.id)}
            continueItem={continueWatching.find((c) => c.titleId === selectedTitle.id) ?? null}
            watchedEpisodeIds={watchedEpisodeIds}
            skipFillerEpisodes={appSettings.skipFillerEpisodes}
            defaultAudio={appSettings.defaultAudio}
            onChangeDefaultAudio={(defaultAudio) =>
              setAppSettings((prev) => ({
                ...prev,
                defaultAudio,
                preferDubbedAudio: defaultAudio === 'DUB',
                preferredAudioLanguage: defaultAudio === 'DUB' ? 'English' : 'Japanese',
              }))
            }
            onBack={handleCloseDetailBack}
            onToggleMyList={handleToggleMyList}
            onPlayEpisode={(t, ep, startSecs) => handlePlayEpisode(t, ep, startSecs)}
            onToggleEpisodeWatched={(t, ep) =>
              handleToggleEpisodeWatched(
                ep.id,
                t.category === 'Movie' ? t.title : `${t.title} · Ep ${ep.number}`
              )
            }
            onOpenRecap={(titleObj, episodeObj, watchedSecs, totalSecs) =>
              setRecapTarget({
                title: titleObj,
                episode: episodeObj,
                watchedSeconds: watchedSecs || 0,
                totalSeconds: totalSecs || 1440,
                poster: titleObj.poster,
              })
            }
            onShareEpisode={handleShare}
          />
        ) : activeNav === 'schedule' ? (
          <ScheduleView
            aniListAccount={aniListAccount}
            scheduleItems={scheduleItems}
            lastSyncedAt={scheduleSyncedAt}
            isSyncing={isSyncingSchedule}
            syncError={scheduleSyncError}
            syncSourceLabel={scheduleSourceLabel}
            reminderIds={scheduleReminderIds}
            liveAiringRemindersEnabled={appSettings.liveAiringReminders}
            onSyncSchedule={() => handleSyncSchedule(false)}
            onToggleReminder={handleToggleScheduleReminder}
            onSelectTitle={handleOpenTitle}
          />
        ) : activeNav === 'mylist' ? (
          <MyListView
            titles={myListTitles}
            stats={watchlistStats}
            showStats={appSettings.showWatchlistStats ?? true}
            googleUser={googleUser}
            aniListAccount={aniListAccount}
            aniListEntries={aniListEntries}
            isSyncingAniList={isSyncingAniList}
            malAccount={malAccount}
            malEntries={malEntries}
            isSyncingMal={isSyncingMal}
            onGoogleSignIn={() => void handleGoogleSignIn()}
            onOpenAniListLogin={() => setAniListLoginOpen(true)}
            onSyncAniList={() => void handleSyncAniList(false)}
            onDisconnectAniList={handleDisconnectAniList}
            onOpenMalLogin={() => setMalLoginOpen(true)}
            onSyncMal={() => void handleSyncMal(false)}
            onDisconnectMal={handleDisconnectMal}
            onSelectTitle={handleOpenTitle}
            onRemoveFromList={handleToggleMyList}
            onBrowseHome={() => handleSelectNav('home')}
          />
        ) : activeNav === 'browse' ? (
          <BrowseView
            catalog={allCatalogTitles}
            liveEpisodes={liveEpisodes}
            onSelectTitle={handleOpenTitle}
          />
        ) : activeNav === 'settings' ? (
          <SettingsView
            settings={appSettings}
            activeProfile={activeProfile}
            profiles={profiles}
            profileDataById={profileDataById}
            savedTitleLookup={savedTitleLookup}
            scheduleReminderIds={scheduleReminderIds}
            scheduleItems={scheduleItems}
            notificationInbox={notificationInbox}
            unreadNotificationCount={unreadNotificationCount}
            watchedCount={watchedEpisodeIds.length}
            googleUser={googleUser}
            isSigningInGoogle={isSigningInGoogle}
            aniListAccount={aniListAccount}
            malAccount={malAccount}
            myListCount={myListIds.length}
            continueCount={continueWatching.length}
            catalogCount={allCatalogTitles.length}
            onUpdateSettings={(patch) => {
              setAppSettings((prev) => ({ ...prev, ...patch }));
              showToast('Settings saved');
            }}
            onResetSettings={() => {
              setAppSettings(DEFAULT_APP_SETTINGS);
              showToast('All settings reset to defaults');
            }}
            onUpdateQuality={handleUpdateQuality}
            onToggleAutoplay={handleToggleAutoplay}
            onGoogleSignIn={() => void handleGoogleSignIn()}
            onGoogleSignOut={() => void handleGoogleSignOut()}
            onOpenAniListLogin={() => setAniListLoginOpen(true)}
            onDisconnectAniList={handleDisconnectAniList}
            onOpenMalLogin={() => setMalLoginOpen(true)}
            onDisconnectMal={handleDisconnectMal}
            onOpenProfile={() => setProfileOpen(true)}
            onRefreshFeed={() => {
              setAniListCache({});
              setReloadNonce((n) => n + 1);
              showToast('Syncing live AniList catalog...');
            }}
            onClearCache={async () => {
              try {
                window.localStorage.removeItem(STORAGE_KEYS.cachedCatalogue);
                window.localStorage.removeItem(STORAGE_KEYS.cachedShelves);
                window.localStorage.removeItem(STORAGE_KEYS.syncTime);
                window.localStorage.removeItem(STORAGE_KEYS.scheduleItems);
                window.localStorage.removeItem(STORAGE_KEYS.scheduleSyncedAt);
                const toRemove: string[] = [];
                for (let i = 0; i < window.localStorage.length; i += 1) {
                  const k = window.localStorage.key(i);
                  if (
                    k &&
                    (k.startsWith('burg_search_') ||
                      k.startsWith('burg_kitsu_') ||
                      k.startsWith('burg_poster_') ||
                      k.startsWith('burg_stream_cache_'))
                  ) {
                    toRemove.push(k);
                  }
                }
                toRemove.forEach((k) => window.localStorage.removeItem(k));
              } catch {
                // Ignore storage removal errors
              }
              try {
                if (typeof window !== 'undefined' && 'caches' in window) {
                  const cacheNames = await window.caches.keys();
                  await Promise.all(
                    cacheNames
                      .filter((name) => !name.includes('precache'))
                      .map((name) => window.caches.delete(name))
                  );
                }
              } catch {
                // Ignore CacheStorage errors
              }
              setAniListCache({});
              setCatalogueItems([]);
              setLastSyncTime(null);
              setReloadNonce((n) => n + 1);
              setLiveNonce((n) => n + 1);
              showToast('App cache cleared & syncing fresh catalog');
            }}
            onClearHistory={() => {
              setContinueWatching([]);
              setWatchedEpisodeIds([]);
              if (googleUser?.emailVerified) {
                void clearGoogleProfileHistory(googleUser.uid, activeProfile.id).catch(() => {});
              }
              showToast(`Watch history cleared for ${activeProfile.name}`);
            }}
            onRemoveScheduleReminder={(key) => {
              setScheduleReminderIds((prev) => prev.filter((id) => id !== key));
              showToast('Episode reminder removed');
            }}
            onMarkNotificationsRead={() => {
              setNotificationInbox((prev) => prev.map((n) => ({ ...n, read: true })));
            }}
            onClearNotifications={() => {
              setNotificationInbox([]);
              showToast('Alert history cleared');
            }}
            onRecordTestNotification={(item) => {
              setNotificationInbox((prev) => [item, ...prev].slice(0, 30));
            }}
            onOpenNotificationMedia={(mediaId) => {
              const found =
                allCatalogTitles.find((t) => t.id === mediaId) ||
                scheduleItems.find((s) => s.media.id === mediaId)?.media ||
                liveEpisodes.find((l) => l.media.id === mediaId)?.media ||
                savedTitleLookup[mediaId];
              if (found) {
                handleOpenTitle(found);
              } else {
                handleSelectNav('schedule');
              }
            }}
            onOpenNotificationsCenter={() => setNotificationsCenterOpen(true)}
            onEnableMobilePush={() => enableAndSyncWebPush(pushPrefsPayload)}
            onTestBackgroundPush={() => sendTestBackgroundPush(pushPrefsPayload, 5000)}
            onRestoreBackup={handleRestoreBackup}
            onOpenUpdateModal={(res) => {
              clearSkippedUpdateVersion();
              setActiveUpdatePrompt(res);
            }}
            onShowToast={showToast}
            onClose={() => handleSelectNav('home')}
            isTvMode={isTvMode}
            tvModePref={tvModePref}
            onChangeTvModePref={handleChangeTvModePref}
            activePlatform={activePlatform}
            platformPref={platformPref}
            onChangePlatformPref={handleChangePlatformPref}
            onOpenDonation={() => {
              stopAllVideos();
              setDonationModalOpen(true);
            }}
            onGoHome={handleGoHome}
            initialSection={settingsInitialSection}
            onConsumeInitialSection={() => setSettingsInitialSection(null)}
          />
        ) : (
          <div className="w-full max-w-[430px] md:max-w-7xl mx-auto px-4 md:px-6 pb-24 md:pb-16 space-y-6 md:space-y-9">
            {/* Segmented Category Tabs in dedicated row below header */}
            <div className="mt-3 w-full flex flex-wrap items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label="Content categories"
                data-tv-row="true"
                className="w-full md:w-auto md:min-w-[260px] grid grid-cols-2 p-1 rounded-full bg-[#18191e] border border-zinc-800/80"
              >
                {(['Series', 'Movie'] as ContentCategory[]).map((cat) => {
                  const isActive = activeCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => {
                        triggerHaptic('light');
                        setActiveCategory(cat);
                      }}
                      className={`app-press min-h-[40px] px-4 rounded-full text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521] ${
                        isActive
                          ? 'bg-[#09090b] text-white shadow-sm'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-400">
                <span>
                  {isLoadingFeed
                    ? 'Syncing AniList...'
                    : liveFeed
                      ? lastSyncTime
                        ? `AniList · Synced ${lastSyncTime}`
                        : 'AniList · Live Sync'
                      : 'AniList Catalog'}
                </span>
                {feedError && (
                  <button
                    type="button"
                    onClick={() => {
                      setAniListCache((prev) => {
                        const next = { ...prev };
                        delete next[activeCategory];
                        return next;
                      });
                      setReloadNonce((n) => n + 1);
                    }}
                    className="inline-flex items-center gap-1 text-[#f47521] hover:text-[#ff8638] font-semibold cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry</span>
                  </button>
                )}
                {shouldShowInstallPrompt() && (
                  <PWAInstallButton variant="compact" onFeedback={showToast} />
                )}
              </div>
            </div>

            {/* Inline Search + AI Mood Toggle + Genre Filter Bar */}
            <div className="space-y-3.5">
              <div className="relative">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (homeSearchMode === 'mood') {
                      void runHomeMoodSearch();
                    } else {
                      void triggerHomeMultiSourceSearch();
                    }
                  }}
                  className="relative flex items-center bg-gradient-to-b from-[#171923] to-[#101218] border border-white/[0.12] focus-within:border-[var(--burg-accent,#f47521)] rounded-2xl pl-3 pr-1.5 h-12 gap-2.5 transition-all shadow-[0_6px_24px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.06)]"
                >
                  {homeSearchMode === 'mood' ? (
                    <span className="w-7 h-7 rounded-xl bg-[var(--burg-accent,#f47521)]/15 border border-[var(--burg-accent,#f47521)]/30 text-[var(--burg-accent,#f47521)] flex items-center justify-center shrink-0">
                      <Wand2 className="w-4 h-4 shrink-0" />
                    </span>
                  ) : (
                    <span className="w-7 h-7 rounded-xl bg-[var(--burg-accent,#f47521)]/15 border border-[var(--burg-accent,#f47521)]/25 text-[var(--burg-accent,#f47521)] flex items-center justify-center shrink-0">
                      <Search className="w-4 h-4" strokeWidth={2.3} />
                    </span>
                  )}
                  <input
                    id="searchInput"
                    type="search"
                    value={homeSearchQuery}
                    onChange={(e) => {
                      setHomeSearchQuery(e.target.value);
                      setHomeSuggestionsDismissed(false);
                      setHomeActiveSuggestionIdx(-1);
                    }}
                    onFocus={() => {
                      if (homeSearchMode === 'title' && homeSearchQuery.trim()) {
                        setHomeSuggestionsDismissed(false);
                      }
                    }}
                    onBlur={() => setHomeSuggestionsDismissed(true)}
                    onKeyDown={(e) => {
                      if (homeSearchMode !== 'title') return;
                      if (e.key === 'Escape') {
                        setHomeSuggestionsDismissed(true);
                        return;
                      }
                      if (homeAutoSuggestions.length === 0) return;
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setHomeActiveSuggestionIdx((prev) =>
                          prev < homeAutoSuggestions.length - 1 ? prev + 1 : 0
                        );
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setHomeActiveSuggestionIdx((prev) =>
                          prev > 0 ? prev - 1 : homeAutoSuggestions.length - 1
                        );
                      } else if (e.key === 'Enter' && homeActiveSuggestionIdx >= 0) {
                        e.preventDefault();
                        const chosen = homeAutoSuggestions[homeActiveSuggestionIdx];
                        if (chosen) {
                          setHomeSuggestionsDismissed(true);
                          if (chosen.item) {
                            handleOpenTitle(chosen.item);
                          } else {
                            setHomeSearchQuery(chosen.title);
                          }
                        }
                      }
                    }}
                    placeholder={
                      homeSearchMode === 'mood'
                        ? 'Describe a mood... "Sad romance with a happy ending"'
                        : 'Search Naruto, One Piece...'
                    }
                    aria-label={homeSearchMode === 'mood' ? 'AI Mood search anime' : 'Search anime'}
                    aria-autocomplete={homeSearchMode === 'title' ? 'list' : 'none'}
                    aria-expanded={homeSearchMode === 'title' && homeAutoSuggestions.length > 0}
                    className="w-full min-w-0 bg-transparent text-sm md:text-[15px] text-white placeholder:text-zinc-500 focus:outline-none"
                  />
                  {(isFilteringInline || homeMoodLoading) && (
                    <Loader2 className="w-4 h-4 text-[var(--burg-accent,#f47521)] animate-spin shrink-0" />
                  )}
                  {homeSearchQuery.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setHomeSearchQuery('');
                        setHomeMoodResults([]);
                        setHomeMoodSummary('');
                        setHomeMoodError(null);
                        setHomeMoodSearchedQuery('');
                        setHomeSuggestionsDismissed(false);
                        setHomeActiveSuggestionIdx(-1);
                      }}
                      aria-label="Clear search"
                      className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-full text-zinc-400 hover:text-white cursor-pointer shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleToggleHomeVoiceSearch()}
                    aria-label={homeIsListening ? 'Stop voice search' : 'Voice search with microphone'}
                    aria-pressed={homeIsListening}
                    title={homeIsListening ? 'Stop listening' : 'Search by voice'}
                    className={`app-press min-h-[34px] min-w-[34px] flex items-center justify-center rounded-xl border transition-all cursor-pointer shrink-0 ${
                      homeIsListening
                        ? 'bg-[var(--burg-accent,#f47521)] text-black border-[var(--burg-accent,#f47521)] animate-pulse shadow-[0_0_12px_rgba(244,117,33,0.45)]'
                        : 'bg-[#1a1c24] hover:bg-[#232632] text-zinc-300 hover:text-[var(--burg-accent,#f47521)] border-white/10'
                    }`}
                  >
                    {homeIsListening ? (
                      <MicOff className="w-4 h-4" />
                    ) : (
                      <Mic className="w-4 h-4" />
                    )}
                  </button>

                  {homeSearchMode === 'mood' ? (
                    <button
                      type="submit"
                      disabled={homeMoodLoading || !homeSearchQuery.trim()}
                      className="app-press h-9 px-3.5 rounded-xl bg-gradient-to-b from-[var(--burg-accent,#f47521)] to-[#d85c0b] text-black text-xs font-extrabold tracking-tight whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 shadow-[0_4px_14px_rgba(244,117,33,0.28),inset_0_1px_0_rgba(255,255,255,0.3)] border border-white/15"
                    >
                      Find Mood
                    </button>
                  ) : (
                    <button
                      type="submit"
                      className="app-press h-9 px-3 sm:px-3.5 rounded-xl bg-gradient-to-b from-[var(--burg-accent,#f47521)] to-[#d85c0b] hover:brightness-110 text-black text-xs font-extrabold tracking-tight inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer shadow-[0_4px_14px_rgba(244,117,33,0.28),inset_0_1px_0_rgba(255,255,255,0.3)] border border-white/15"
                    >
                      <Search className="w-3.5 h-3.5 shrink-0" strokeWidth={2.5} />
                      <span className="hidden xs:inline sm:inline">Search</span>
                    </button>
                  )}

                  <div
                    role="group"
                    aria-label="Search mode"
                    className="hidden sm:inline-flex items-center p-0.5 rounded-full bg-[#0f1014] border border-zinc-800 shrink-0"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setHomeSearchMode('title');
                        setHomeMoodError(null);
                      }}
                      className={`h-8 px-3 rounded-full text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                        homeSearchMode === 'title'
                          ? 'bg-white text-black font-bold'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      Title
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setHomeSearchMode('mood');
                        setHomeSuggestionsDismissed(true);
                      }}
                      className={`h-8 px-3 rounded-full text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1 transition-colors cursor-pointer ${
                        homeSearchMode === 'mood'
                          ? 'bg-[#f47521] text-black font-bold'
                          : 'text-zinc-300 hover:text-white'
                      }`}
                    >
                      <Wand2 className="w-3 h-3" />
                      <span>AI Mood</span>
                    </button>
                  </div>
                </form>

                {homeMicNotice && (
                  <p
                    role="status"
                    className="mt-1.5 px-1 text-xs font-medium text-[var(--burg-accent,#f47521)] flex items-center gap-1.5"
                  >
                    <Mic className="w-3.5 h-3.5 shrink-0" />
                    <span>{homeMicNotice}</span>
                  </p>
                )}

                {/* Mobile Title / AI Mood Mode Switcher */}
                <div className="sm:hidden flex items-center justify-between gap-2 mt-2">
                  <div
                    role="group"
                    aria-label="Mobile search mode"
                    className="inline-flex items-center p-0.5 rounded-full bg-[#18191e] border border-zinc-800"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setHomeSearchMode('title');
                        setHomeMoodError(null);
                      }}
                      className={`min-h-[34px] px-3.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                        homeSearchMode === 'title'
                          ? 'bg-white text-black font-bold'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      Title Search
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setHomeSearchMode('mood');
                        setHomeSuggestionsDismissed(true);
                      }}
                      className={`min-h-[34px] px-3.5 rounded-full text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                        homeSearchMode === 'mood'
                          ? 'bg-[#f47521] text-black font-bold'
                          : 'text-zinc-300 hover:text-white'
                      }`}
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      <span>AI Mood Search</span>
                    </button>
                  </div>
                </div>

                {homeSearchMode === 'mood' && (
                  <div className="mt-2.5 flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                    {[
                      'Sad romance with a happy ending',
                      'Dark fantasy with an overpowered main character',
                      'Cozy slice of life with great food',
                      'Psychological thriller that keeps you guessing',
                    ].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setHomeSearchQuery(preset);
                          void runHomeMoodSearch(preset);
                        }}
                        className="min-h-[36px] px-3.5 rounded-full bg-[#141519] hover:bg-[#1e2028] border border-zinc-800 hover:border-[#f47521]/60 text-xs text-zinc-200 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                )}

                {homeSearchMode === 'title' && homeAutoSuggestions.length > 0 && (
                  <div
                    role="listbox"
                    aria-label="Title suggestions"
                    className="absolute left-0 right-0 top-full mt-2 z-30 bg-[#141519] border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden"
                  >
                    <div className="px-3.5 py-2 border-b border-zinc-800/70 flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                        Suggestions for &ldquo;{homeSearchQuery.trim()}&rdquo;
                      </span>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => setHomeSuggestionsDismissed(true)}
                        className="text-[11px] font-semibold text-zinc-500 hover:text-zinc-200 cursor-pointer"
                      >
                        Hide
                      </button>
                    </div>
                    <div className="divide-y divide-zinc-800/50">
                      {homeAutoSuggestions.map((s, idx) => {
                        const isHighlighted = idx === homeActiveSuggestionIdx;
                        return (
                          <div
                            key={`${s.title}-${idx}`}
                            role="option"
                            aria-selected={isHighlighted}
                            className={`flex items-center gap-2.5 px-3 py-2 transition-colors ${
                              isHighlighted ? 'bg-[#1f2027]' : 'hover:bg-[#191a20]'
                            }`}
                          >
                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                setHomeSuggestionsDismissed(true);
                                if (s.item) {
                                  handleOpenTitle(s.item);
                                } else {
                                  setHomeSearchQuery(s.title);
                                }
                              }}
                              className="flex-1 min-w-0 min-h-[40px] flex items-center gap-3 text-left cursor-pointer"
                            >
                              {s.item ? (
                                <MediaImage
                                  src={s.item.poster}
                                  alt=""
                                  fallbackTitle={s.item.title}
                                  className="w-8 h-11 rounded-md object-cover bg-zinc-900 shrink-0"
                                />
                              ) : (
                                <span className="w-8 h-11 rounded-md bg-[#1f2027] flex items-center justify-center shrink-0">
                                  <Search className="w-3.5 h-3.5 text-[#f47521]" />
                                </span>
                              )}
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-semibold text-white truncate">
                                  {s.title}
                                </p>
                                {s.subtitle && (
                                  <p className="text-[11px] text-zinc-400 truncate mt-0.5">
                                    {s.subtitle}
                                  </p>
                                )}
                              </div>
                            </button>
                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                setHomeSearchQuery(s.title);
                                setHomeSuggestionsDismissed(true);
                              }}
                              aria-label={`Fill search with ${s.title}`}
                              className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold text-zinc-400 hover:text-[#f47521] hover:bg-zinc-800/70 flex items-center gap-1 shrink-0 cursor-pointer"
                            >
                              <span>Search</span>
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-2.5 pt-1">
                <h2 className="font-display text-sm md:text-base font-bold text-white">
                  Browse by Genre
                </h2>
                <div
                  id="genreBar"
                  role="group"
                  aria-label="Browse by genre"
                  data-tv-row="true"
                  className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1"
                >
                  {HOME_GENRES.map((genre) => {
                    const isActive = selectedGenre === genre;
                    return (
                      <button
                        key={genre}
                        type="button"
                        onClick={() => {
                          triggerHaptic('light');
                          setHomeSearchMode('title');
                          setSelectedGenre(genre);
                        }}
                        className={`app-press min-h-[40px] px-4 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521] ${
                          isActive
                            ? 'bg-[#f47521] text-white border border-[#f47521]'
                            : 'bg-[#1a1b20] text-zinc-200 border border-zinc-800 hover:border-zinc-600 hover:text-white'
                        }`}
                      >
                        {genre}
                      </button>
                    );
                  })}
                </div>
              </div>

              {(isMoodResultsActive || isInlineFilterActive) && (
                <p id="countText" className="text-xs font-medium text-zinc-400 tabular-nums">
                  {isMoodResultsActive
                    ? homeMoodLoading
                      ? `Matching mood "${homeMoodSearchedQuery}"...`
                      : `${homeMoodResults.length} AI mood picks${homeMoodSummary ? ` · ${homeMoodSummary}` : ''}`
                    : isFilteringInline
                      ? homeSearchQuery.trim().length > 0
                        ? `Searching AniList, MAL, Kitsu & Jikan for "${homeSearchQuery.trim()}"...`
                        : `Loading ${selectedGenre} anime...`
                      : `${filteredHomeItems.length} ${
                          selectedGenre !== 'All' ? `${selectedGenre} ` : ''
                        }${filteredHomeItems.length === 1 ? 'title' : 'titles'} found${
                          isWorldwideResult && homeSearchQuery.trim().length > 0 ? ' · Multi-Source' : ''
                        }`}
                </p>
              )}
            </div>

            {isMoodResultsActive ? (
              <section aria-label="AI mood search results" className="space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm font-bold text-white">
                    Mood Recommendations{homeMoodSummary ? ` · ${homeMoodSummary}` : ''}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setHomeSearchQuery('');
                      setHomeMoodResults([]);
                      setHomeMoodSummary('');
                      setHomeMoodError(null);
                      setHomeMoodSearchedQuery('');
                    }}
                    className="min-h-[36px] px-3.5 rounded-full bg-[#18191e] hover:bg-[#23252d] border border-zinc-800 text-xs font-semibold text-zinc-300 hover:text-white cursor-pointer"
                  >
                    Clear Mood
                  </button>
                </div>

                {homeMoodLoading ? (
                  <div className="bg-[#141519] border border-zinc-800/80 rounded-2xl p-10 text-center space-y-3">
                    <Loader2 className="w-7 h-7 text-[#f47521] mx-auto animate-spin" />
                    <p className="text-base font-semibold text-white">
                      Finding anime for &ldquo;{homeMoodSearchedQuery}&rdquo;...
                    </p>
                    <p className="text-xs text-zinc-400">
                      Matching themes, pacing, and ending vibe across AniList
                    </p>
                  </div>
                ) : homeMoodError ? (
                  <div className="bg-[#141519] border border-red-900/50 rounded-2xl p-8 text-center space-y-3">
                    <p className="text-sm font-semibold text-red-300">{homeMoodError}</p>
                    <button
                      type="button"
                      onClick={() => void runHomeMoodSearch()}
                      className="min-h-[40px] px-5 rounded-full bg-[#f47521] text-black text-xs font-bold cursor-pointer"
                    >
                      Try Again
                    </button>
                  </div>
                ) : homeMoodResults.length === 0 ? (
                  <div className="bg-[#141519] border border-zinc-800/80 rounded-2xl p-8 text-center">
                    <p className="text-sm text-zinc-400">
                      No matching anime found for that prompt. Try describing another tone or trope.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-4 gap-3 md:gap-4">
                    {homeMoodResults.map(({ title: matchedTitle, reason, vibe }) => (
                      <div
                        key={matchedTitle.id}
                        className="flex flex-col bg-[#121318] border border-zinc-800/80 rounded-2xl p-2.5 space-y-2"
                      >
                        <AnimeCard item={matchedTitle} onSelect={handleOpenTitle} />
                        <div className="pt-1 border-t border-zinc-800/70 space-y-1">
                          <p className="text-[11px] font-semibold text-[#f47521] truncate">
                            {vibe}
                          </p>
                          <p className="text-xs text-zinc-300 leading-snug line-clamp-3">
                            {reason}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            ) : isInlineFilterActive ? (
              <section aria-label="Filtered anime results" className="space-y-6">
                {isFilteringInline && filteredHomeItems.length === 0 ? (
                  <div className="bg-[#141519] border border-zinc-800/80 rounded-2xl p-10 text-center space-y-3">
                    <Globe className="w-7 h-7 text-[#f47521] mx-auto animate-pulse" />
                    <p className="text-base font-semibold text-white">
                      {homeSearchQuery.trim().length > 0
                        ? `Searching Worldwide for "${homeSearchQuery.trim()}"...`
                        : `Fetching ${selectedGenre} anime from AniList...`}
                    </p>
                    <p className="text-sm text-zinc-400">
                      Checking the full AniList global anime database
                    </p>
                  </div>
                ) : filteredHomeItems.length === 0 ? (
                  <div className="bg-[#141519] border border-zinc-800/80 rounded-2xl p-10 text-center space-y-2.5">
                    <p className="text-base font-semibold text-white">
                      {homeSearchQuery.trim().length >= 1
                        ? `"${homeSearchQuery.trim()}" not found`
                        : 'No anime matched your search'}
                    </p>
                    {homeSearchQuery.trim().length >= 1 ? (
                      <p className="text-sm text-zinc-400">
                        Did you mean{' '}
                        <button
                          type="button"
                          onClick={() => setHomeSearchQuery(homeSuggestedTitle)}
                          className="text-[#f47521] font-bold hover:underline cursor-pointer"
                        >
                          {homeSuggestedTitle}
                        </button>
                        ?
                      </p>
                    ) : (
                      <p className="text-sm text-zinc-400">
                        Try another genre or clear your filters.
                      </p>
                    )}
                    <div>
                      <button
                        type="button"
                        onClick={() => {
                          setHomeSearchQuery('');
                          setSelectedGenre('All');
                        }}
                        className="mt-2 min-h-[44px] px-5 rounded-full bg-[#f47521] hover:bg-[#ff8638] text-white text-sm font-semibold cursor-pointer transition-colors"
                      >
                        Clear Filters
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    {isFilteringInline && homeSearchQuery.trim().length > 0 && (
                      <div className="flex items-center gap-2.5 text-xs font-medium text-[#f47521] bg-[#141519] border border-zinc-800/80 rounded-xl px-4 py-2.5">
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        <span>
                          Searching worldwide for &ldquo;{homeSearchQuery.trim()}&rdquo;...
                        </span>
                      </div>
                    )}
                    <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2 md:gap-4 grid-optimize">
                      {filteredHomeItems.slice(0, visibleCatalogueCount).map(({ item, score }) => (
                        <AnimeCard
                          key={item.id}
                          item={item}
                          matchScore={homeSearchQuery.trim().length >= 2 ? score : undefined}
                          onSelect={handleOpenTitle}
                        />
                      ))}
                    </div>

                    {homeSearchQuery.trim().length > 0 && (
                      <AdSlotBanner placement="search" />
                    )}

                    {filteredHomeItems.length > visibleCatalogueCount && (
                      <div className="flex justify-center pt-2">
                        <button
                          type="button"
                          onClick={() => setVisibleCatalogueCount((c) => c + 30)}
                          className="min-h-[44px] px-6 rounded-full bg-[#141519] hover:bg-[#1c1e24] border border-zinc-800 text-sm font-semibold text-[#f47521] transition-colors cursor-pointer tabular-nums"
                        >
                          Load More ({filteredHomeItems.length - visibleCatalogueCount} remaining)
                        </button>
                      </div>
                    )}
                  </>
                )}
              </section>
            ) : (
              <>
                {/* Hero Showcase */}
                {isLoadingFeed && !liveFeed ? (
                  <section aria-label="Loading featured spotlight">
                    <div className="rounded-[14px] sm:rounded-2xl bg-[#141519] border border-zinc-800/80 h-[230px] sm:h-[380px] md:h-[460px] p-[12px] sm:p-6 md:p-10 flex flex-col justify-end gap-2.5 sm:gap-3 animate-pulse">
                      <div className="h-3 w-36 sm:h-3.5 sm:w-40 rounded bg-zinc-800" />
                      <div className="h-6 w-56 sm:h-9 sm:w-72 max-w-full rounded bg-zinc-800" />
                      <div className="h-4 w-96 max-w-full rounded bg-zinc-800/70 hidden sm:block" />
                    </div>
                  </section>
                ) : feedError && !liveFeed ? (
                  <section aria-label="Feed load error">
                    <div className="rounded-2xl bg-[#141519] border border-zinc-800/80 p-8 md:p-12 text-center space-y-3">
                      <p className="text-base font-bold text-white">
                        Unable to load live anime from AniList
                      </p>
                      <p className="text-sm text-zinc-400 max-w-md mx-auto">
                        {feedError}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setAniListCache((prev) => {
                            const next = { ...prev };
                            delete next[activeCategory];
                            return next;
                          });
                          setReloadNonce((n) => n + 1);
                        }}
                        className="mt-2 min-h-[44px] px-6 inline-flex items-center gap-2 rounded-full bg-[#f47521] hover:bg-[#ff8638] text-white text-sm font-bold transition-colors cursor-pointer"
                      >
                        <RefreshCw className="w-4 h-4" />
                        <span>Retry AniList</span>
                      </button>
                    </div>
                  </section>
                ) : heroSlides.length > 0 ? (
                  <HeroCarousel
                    slides={heroSlides}
                    myListIds={myListIds}
                    continueWatching={continueWatching}
                    pausedExternally={Boolean(
                      playerState ||
                        searchOpen ||
                        profileOpen ||
                        rouletteOpen ||
                        Boolean(recapTarget) ||
                        Boolean(seeAllSection) ||
                        Boolean(selectedTitle) ||
                        activeNav !== 'home'
                    )}
                    onSelectTitle={handleOpenTitle}
                    onPlayTitle={(slide) => {
                      const firstEp = slide.episodes[0];
                      if (firstEp) {
                        handlePlayEpisode(slide, firstEp);
                      } else {
                        handleOpenTitle(slide);
                      }
                    }}
                    onResumeTitle={(slide, cw) => {
                      const matchedEp =
                        slide.episodes.find((ep) => ep.number === cw.episodeNumber) ??
                        slide.episodes.find((ep) => ep.id === cw.episodeId);
                      if (matchedEp) {
                        handlePlayEpisode(slide, matchedEp, cw.watchedSeconds);
                      } else {
                        handlePlayContinueItem({ ...cw, titleId: slide.id });
                      }
                    }}
                    onToggleMyList={handleToggleMyList}
                  />
                ) : null}

            <AdSlotBanner placement="home" />

            {/* Compact Anime Roulette Rolling-Dice Bar */}
            <section
              aria-label="Anime Roulette"
              className="rounded-xl bg-[#141519] border border-zinc-800/85 px-3.5 py-2 flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <h2 className="font-display text-xs sm:text-sm font-bold text-white tracking-tight truncate">
                  Anime Roulette
                </h2>
                <p className="text-[11px] sm:text-xs text-zinc-400 leading-tight truncate mt-0.5">
                  Can&apos;t decide? Roll for a match from your taste.
                </p>
              </div>
              <button
                type="button"
                aria-label="Roll Anime Roulette dice"
                onClick={() => {
                  const nextFace = (((rouletteDiceFace % 6) + Math.floor(Math.random() * 5) + 1 - 1) % 6 + 1) as DiceFace;
                  setRouletteDiceFace(nextFace);
                  const reduced =
                    typeof window !== 'undefined' &&
                    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
                  if (reduced || isRollingDiceCta) {
                    setRouletteOpen(true);
                    return;
                  }
                  setIsRollingDiceCta(true);
                  if (rouletteRollTimerRef.current !== null) {
                    window.clearTimeout(rouletteRollTimerRef.current);
                  }
                  rouletteRollTimerRef.current = window.setTimeout(() => {
                    rouletteRollTimerRef.current = null;
                    setIsRollingDiceCta(false);
                    setRouletteOpen(true);
                  }, 240);
                }}
                className="group min-h-[44px] min-w-[44px] -my-1 inline-flex items-center justify-center shrink-0 cursor-pointer app-press"
              >
                <span className="h-8 sm:h-9 px-3 rounded-xl bg-[#f47521] group-hover:bg-[#ff8638] text-black font-extrabold text-xs inline-flex items-center justify-center gap-1.5 shadow-md shadow-[#f47521]/20 whitespace-nowrap transition-colors">
                  <RollingDiceIcon
                    face={rouletteDiceFace}
                    rolling={isRollingDiceCta}
                    idleAnimate
                    variant="ivory"
                    className="w-[18px] h-[18px]"
                  />
                  <span>Roll Dice</span>
                </span>
              </button>
            </section>

            {/* Continue Watching (personalized with synced AniList progress, auto-synced on TV Mode launch) */}
            <section id="continueSection" aria-labelledby="continue-heading" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <h2
                    id="continue-heading"
                    className="font-display text-lg md:text-xl font-bold tracking-tight text-white"
                  >
                    Continue Watching
                  </h2>
                  {isTvMode && aniListAccount && (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-400">
                      {isSyncingAniList ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 text-[#f47521] animate-spin" />
                          <span className="text-[#f47521]">Syncing AniList progress...</span>
                        </>
                      ) : (
                        <span>
                          AniList · @{aniListAccount.name}
                          {aniListLastSyncedAt ? ` · Synced ${aniListLastSyncedAt}` : ''}
                        </span>
                      )}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {continueWatching.length > 0 && (
                    <button
                      type="button"
                      onMouseEnter={() => {
                        const first = continueWatching[0];
                        if (!first) return;
                        const parent =
                          allCatalogTitles.find((t) => t.id === first.titleId) ??
                          CATALOG.find((t) => t.id === first.titleId);
                        void prewarmEpisodeStream(
                          first.titleId,
                          first.episodeNumber || 1,
                          appSettings.defaultAudio === 'DUB' ? 'dub' : 'sub',
                          {
                            title: parent?.title || first.seriesTitle,
                            englishTitle: parent?.englishTitle,
                            origin: parent?.countryOfOrigin,
                            category: parent?.category,
                          },
                          appSettings.preferredServer
                        );
                      }}
                      onClick={() => handlePlayContinueItem(continueWatching[0])}
                      className="min-h-[36px] px-3.5 inline-flex items-center gap-1.5 rounded-full bg-[#f47521] hover:bg-[#ff8638] text-black text-xs font-extrabold transition-colors cursor-pointer whitespace-nowrap shadow-sm shadow-[#f47521]/20"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>
                        {continueWatching[0].episodeNumber > 0
                          ? `Quick Resume · Ep ${continueWatching[0].episodeNumber}`
                          : 'Quick Resume'}
                      </span>
                    </button>
                  )}
                  {isTvMode && (
                    <button
                      type="button"
                      disabled={isSyncingAniList}
                      onClick={() => {
                        if (aniListAccount) {
                          void handleSyncAniList(false);
                        } else {
                          setAniListLoginOpen(true);
                        }
                      }}
                      className="min-h-[36px] px-3.5 inline-flex items-center gap-1.5 rounded-full bg-[#18191e] hover:bg-[#23252d] border border-zinc-800 text-xs font-semibold text-zinc-200 hover:text-white transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 text-[#f47521] ${
                          isSyncingAniList ? 'animate-spin' : ''
                        }`}
                      />
                      <span>{aniListAccount ? 'Sync AniList' : 'Connect AniList'}</span>
                    </button>
                  )}
                  {continueWatching.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setContinueWatching([]);
                        showToast('Cleared Continue Watching');
                      }}
                      className="min-h-[36px] px-3 inline-flex items-center gap-1.5 rounded-full text-xs font-semibold text-zinc-400 hover:text-white hover:bg-[#18191e] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <span>Clear All</span>
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {continueWatching.length > 0 ? (
                <div
                  id="continueRow"
                  data-tv-row="true"
                  className="flex md:grid md:grid-cols-2 lg:grid-cols-3 gap-3.5 overflow-x-auto md:overflow-visible no-scrollbar pb-1"
                >
                  {continueWatching.map((item) => {
                    const parentTitle =
                      allCatalogTitles.find((t) => t.id === item.titleId) ??
                      CATALOG.find((t) => t.id === item.titleId);
                    const totalEps = item.totalEpisodes ?? parentTitle?.episodesCount ?? 0;
                    const safeTotalSecs = Math.max(60, Math.round(item.totalSeconds || 1440));
                    const safeWatchedSecs = Math.max(
                      0,
                      Math.min(safeTotalSecs, Math.round(item.watchedSeconds || 0))
                    );
                    const remainingSecs = Math.max(0, safeTotalSecs - safeWatchedSecs);
                    const remainingMins =
                      remainingSecs > 0 ? Math.max(1, Math.ceil(remainingSecs / 60)) : 0;
                    const countdownLabel =
                      remainingSecs <= 0
                        ? 'Finished'
                        : remainingSecs < 60
                          ? `${remainingSecs}s left`
                          : `${remainingMins}m left`;
                    const compactCountdown =
                      remainingSecs <= 0
                        ? 'Done'
                        : remainingSecs < 60
                          ? `${remainingSecs}s`
                          : `${remainingMins}m`;
                    const remainingFraction = Math.max(
                      0,
                      Math.min(1, remainingSecs / safeTotalSecs)
                    );
                    const ringR = 6;
                    const ringC = 2 * Math.PI * ringR;
                    const ringOffset = ringC * (1 - remainingFraction);
                    const pct =
                      safeWatchedSecs > 0 && safeTotalSecs > 0
                        ? Math.min(100, Math.round((safeWatchedSecs / safeTotalSecs) * 100))
                        : totalEps > 0
                          ? Math.min(100, Math.round((item.episodeNumber / totalEps) * 100))
                          : 0;
                    return (
                      <div
                        key={item.titleId}
                        role="button"
                        tabIndex={0}
                        onMouseEnter={() => {
                          void prewarmEpisodeStream(
                            item.titleId,
                            item.episodeNumber || 1,
                            appSettings.defaultAudio === 'DUB' ? 'dub' : 'sub',
                            {
                              title: parentTitle?.title || item.seriesTitle,
                              englishTitle: parentTitle?.englishTitle,
                              origin: parentTitle?.countryOfOrigin,
                              category: parentTitle?.category,
                            },
                            appSettings.preferredServer
                          );
                        }}
                        onFocus={() => {
                          void prewarmEpisodeStream(
                            item.titleId,
                            item.episodeNumber || 1,
                            appSettings.defaultAudio === 'DUB' ? 'dub' : 'sub',
                            {
                              title: parentTitle?.title || item.seriesTitle,
                              englishTitle: parentTitle?.englishTitle,
                              origin: parentTitle?.countryOfOrigin,
                              category: parentTitle?.category,
                            },
                            appSettings.preferredServer
                          );
                        }}
                        onClick={() => handlePlayContinueItem(item)}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handlePlayContinueItem(item);
                          }
                        }}
                        className="min-w-[280px] md:min-w-0 bg-[#141519] hover:bg-[#191b20] border border-zinc-800/80 hover:border-zinc-700 rounded-2xl p-3 flex items-center gap-3.5 text-left transition-colors cursor-pointer group focus-visible:outline-2 focus-visible:outline-[#f47521]"
                      >
                        <div className="relative w-[60px] h-[82px] sm:w-[70px] sm:h-[94px] rounded-xl overflow-hidden bg-[#1c1e24] shrink-0">
                          <MediaImage
                            src={item.poster}
                            alt={item.seriesTitle}
                            fallbackTitle={item.seriesTitle}
                            className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
                          />
                          <span className="absolute inset-0 bg-black/30 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                            <Play className="w-5 h-5 text-white fill-current" />
                          </span>
                          <span
                            className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded-md bg-black/90 flex items-center gap-1 font-mono text-[10px] font-bold text-white tabular-nums"
                            aria-hidden="true"
                          >
                            <svg className="w-3.5 h-3.5 -rotate-90 shrink-0" viewBox="0 0 16 16">
                              <circle
                                cx="8"
                                cy="8"
                                r={ringR}
                                fill="none"
                                stroke="rgba(255,255,255,0.22)"
                                strokeWidth="2"
                              />
                              <circle
                                cx="8"
                                cy="8"
                                r={ringR}
                                fill="none"
                                stroke="#f47521"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeDasharray={ringC}
                                strokeDashoffset={ringOffset}
                              />
                            </svg>
                            <span>{compactCountdown}</span>
                          </span>
                        </div>

                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-bold text-white truncate group-hover:text-[#f47521] transition-colors">
                            {item.seriesTitle}
                          </p>
                          <p className="text-xs text-zinc-400 truncate mt-0.5 tabular-nums">
                            Ep {item.episodeNumber} / {totalEps > 0 ? totalEps : '?'} · {pct}% ·{' '}
                            <span className="text-[#f47521] font-semibold">{countdownLabel}</span>
                          </p>

                          <div
                            className="h-1 bg-zinc-800 rounded-full overflow-hidden mt-2 mb-1.5"
                            aria-hidden="true"
                          >
                            <div
                              className="h-full bg-[#f47521] rounded-full"
                              style={{ width: `${pct}%` }}
                            />
                          </div>

                          <div className="flex flex-col gap-2 font-mono text-[11px] tabular-nums">
                            <span className="text-zinc-400 truncate">
                              {formatClock(safeWatchedSecs)} / {formatClock(safeTotalSecs)}
                            </span>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  triggerHaptic('light');
                                  handlePlayContinueItem(item);
                                }}
                                aria-label={`Quick resume ${item.seriesTitle} episode ${item.episodeNumber}`}
                                className="app-press min-h-[30px] px-2.5 rounded-lg bg-[#f47521] hover:bg-[#ff8638] text-[11px] font-sans font-bold text-black inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                              >
                                <Play className="w-3 h-3 fill-current" />
                                <span>Resume</span>
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  triggerHaptic('light');
                                  handleToggleEpisodeWatched(
                                    item.episodeId,
                                    `${item.seriesTitle} · Ep ${item.episodeNumber}`
                                  );
                                }}
                                aria-pressed={watchedEpisodeIds.includes(item.episodeId)}
                                aria-label={
                                  watchedEpisodeIds.includes(item.episodeId)
                                    ? `Marked ${item.seriesTitle} episode ${item.episodeNumber} as watched`
                                    : `Mark ${item.seriesTitle} episode ${item.episodeNumber} as watched`
                                }
                                className={`app-press min-h-[30px] px-2.5 rounded-lg border text-[11px] font-sans font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                                  watchedEpisodeIds.includes(item.episodeId)
                                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                                    : 'bg-[#1f2129] hover:bg-[#2a2d38] border-zinc-700/80 text-zinc-200 hover:text-white'
                                }`}
                              >
                                <CheckCircle2 className="w-3 h-3 shrink-0" />
                                <span>
                                  {watchedEpisodeIds.includes(item.episodeId)
                                    ? 'Watched'
                                    : 'Mark Watched'}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  triggerHaptic('light');
                                  handleOpenContinueRecap(item);
                                }}
                                aria-label={`Previously on recap for ${item.seriesTitle}`}
                                className="app-press min-h-[30px] px-2.5 rounded-lg bg-[#1f2129] hover:bg-[#2a2d38] border border-zinc-700/80 text-[11px] font-sans font-semibold text-zinc-100 hover:text-[#f47521] inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                              >
                                <BookOpen className="w-3 h-3 text-[#f47521]" />
                                <span>Recap</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="bg-[#141519] border border-zinc-800/80 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs sm:text-sm text-zinc-400">
                    Nothing in Continue Watching yet. Play any episode to resume it here anytime.
                  </p>
                  <button
                    type="button"
                    onClick={() => setSearchOpen(true)}
                    className="min-h-[36px] px-3.5 rounded-full bg-[#1f2027] hover:bg-[#2a2b34] border border-zinc-700 text-xs font-semibold text-white cursor-pointer transition-colors whitespace-nowrap"
                  >
                    Browse Anime
                  </button>
                </div>
              )}
            </section>

            {/* Live New Episodes from AniList airingSchedules (Series only, hidden on Movie tab) */}
            {activeCategory !== 'Movie' && (
              <LiveEpisodesShelf
                episodes={liveEpisodes}
                isLoading={isLoadingLiveEpisodes}
                lastUpdated={liveUpdatedAt}
                showLiveBadges={appSettings.liveAiringReminders}
                onRefresh={() => setLiveNonce((n) => n + 1)}
                onSelectTitle={handleOpenTitle}
                onSeeAll={() => setSeeAllSection('Live New Episodes')}
              />
            )}

            {/* Crunchyroll-Style Anime Shelves */}
            {isLoadingFeed && !liveFeed && orderedHomePool.length === 0 ? (
              <section aria-label="Loading anime shelves" className="space-y-3">
                <div className="h-6 w-40 rounded bg-[#18191e] animate-pulse" />
                <div className="flex gap-3 overflow-x-auto no-scrollbar pb-2">
                  {Array.from({ length: 6 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="min-w-[112px] w-[112px] sm:min-w-[150px] sm:w-[150px] shrink-0 space-y-2 animate-pulse"
                    >
                      <div className="h-[162px] sm:h-[215px] rounded-xl bg-[#141519] border border-zinc-800/60" />
                      <div className="h-3.5 w-3/4 rounded bg-[#18191e]" />
                      <div className="h-3 w-1/2 rounded bg-[#141519]" />
                    </div>
                  ))}
                </div>
              </section>
            ) : (
              <>
                {activeCategory !== 'Movie' && (
                  <AnimeShelf
                    id="new-episodes-heading"
                    rowId="newRow"
                    title="New Episodes"
                    items={newEpisodesItems}
                    rowLimit={isTvMode ? 12 : 15}
                    onSeeAll={() => setSeeAllSection('New Episodes')}
                    onSelectTitle={handleOpenTitle}
                  />
                )}

                <AnimeShelf
                  id="recently-added-heading"
                  rowId="recentRow"
                  title="Recently Added"
                  items={recentlyAddedShelfItems}
                  rowLimit={isTvMode ? 12 : 15}
                  onSeeAll={() => setSeeAllSection('Recently Added')}
                  onSelectTitle={handleOpenTitle}
                />

                <AnimeShelf
                  id="trending-heading"
                  rowId="trendRow"
                  title="Trending"
                  items={shelfTrendingItems}
                  rowLimit={isTvMode ? 12 : 15}
                  onSeeAll={() => setSeeAllSection('Trending')}
                  onSelectTitle={handleOpenTitle}
                />

                <AnimeShelf
                  id="anilist-popular-heading"
                  rowId="anilistRow"
                  title="Popular This Season"
                  subtitle={
                    popularSeasonItems.length > 0 && catalogueStatus.isLoading
                      ? `Page ${catalogueStatus.loadedPages}/${catalogueStatus.totalPages}`
                      : undefined
                  }
                  items={popularSeasonItems}
                  rowLimit={isTvMode ? 12 : 15}
                  onSeeAll={() => setSeeAllSection('Popular This Season')}
                  onSelectTitle={handleOpenTitle}
                />

                <AnimeShelf
                  id="top-rated-heading"
                  rowId="topRow"
                  title="Top Rated For You"
                  items={topRatedShelfItems}
                  rowLimit={isTvMode ? 12 : 15}
                  onSeeAll={() => setSeeAllSection('Top Rated For You')}
                  onSelectTitle={handleOpenTitle}
                />

                <AnimeShelf
                  id="action-heading"
                  rowId="actionRow"
                  title="Action Favorites"
                  items={actionShelfItems}
                  rowLimit={isTvMode ? 12 : 15}
                  onSeeAll={() => setSeeAllSection('Action Favorites')}
                  onSelectTitle={handleOpenTitle}
                />
              </>
            )}
              </>
            )}
          </div>
        )}
      </main>
      </div>

      {!showLeftSidebar && (
        <BottomNav
          activeNav={activeNav}
          myListCount={combinedMyListCount}
          onSelectNav={handleSelectNav}
        />
      )}

      <div className={selectedTitle ? 'hidden' : 'contents'}>
        {seeAllSection && (
          <SeeAllModal
            title={seeAllSection}
            items={seeAllItems}
            activeCategory={activeCategory}
            liveEpisodes={liveEpisodes}
            catalog={allCatalogTitles}
            isHidden={Boolean(selectedTitle)}
            onClose={() => setSeeAllSection(null)}
            onSelectTitle={handleOpenTitle}
          />
        )}

        {searchOpen && (
          <SearchOverlay
            catalog={allCatalogTitles}
            isHidden={Boolean(selectedTitle)}
            onClose={() => setSearchOpen(false)}
            onSelectTitle={handleOpenTitle}
          />
        )}

        {notificationsCenterOpen && (
          <NotificationsCenter
            inbox={notificationInbox}
            unreadCount={unreadNotificationCount}
            scheduleReminderIds={scheduleReminderIds}
            scheduleItems={scheduleItems}
            liveEpisodes={liveEpisodes}
            savedTitleLookup={savedTitleLookup}
            trackedMediaIds={new Set([
              ...myListIds,
              ...continueWatching.map((c) => c.titleId),
              ...aniListEntries.map((e) => e.media.id),
              ...malEntries.map((e) => e.media.id),
            ])}
            newEpisodeAlertsEnabled={appSettings.newEpisodeAlerts}
            liveAiringRemindersEnabled={appSettings.liveAiringReminders}
            isHidden={Boolean(selectedTitle)}
            onClose={() => setNotificationsCenterOpen(false)}
            onOpenMedia={(mediaId) => {
              const found =
                allCatalogTitles.find((t) => t.id === mediaId) ||
                scheduleItems.find((s) => s.media.id === mediaId)?.media ||
                liveEpisodes.find((l) => l.media.id === mediaId)?.media ||
                savedTitleLookup[mediaId];
              if (found) {
                handleOpenTitle(found);
              } else {
                handleSelectNav('schedule');
              }
            }}
            onMarkItemRead={(id) => {
              setNotificationInbox((prev) =>
                prev.map((n) => (n.id === id ? { ...n, read: true } : n))
              );
            }}
            onMarkAllRead={() => {
              setNotificationInbox((prev) => prev.map((n) => ({ ...n, read: true })));
              showToast('All notifications marked as read');
            }}
            onClearAll={() => {
              setNotificationInbox([]);
              showToast('Notifications cleared');
            }}
            onRemoveReminder={(key) => {
              setScheduleReminderIds((prev) => prev.filter((id) => id !== key));
              showToast('Episode reminder removed');
            }}
            onRecordTestNotification={(item) => {
              setNotificationInbox((prev) => [item, ...prev].slice(0, 30));
            }}
            onEnableMobilePush={() => enableAndSyncWebPush(pushPrefsPayload)}
            onOpenNotificationSettings={() => {
              setSettingsInitialSection('notif');
              handleSelectNav('settings');
            }}
            onShowToast={showToast}
          />
        )}
      </div>

      {rouletteOpen && (
        <AnimeRouletteModal
          catalog={allCatalogTitles}
          continueWatching={continueWatching}
          watchedEpisodeIds={watchedEpisodeIds}
          myListIds={myListIds}
          aniListEntries={aniListEntries}
          malEntries={malEntries}
          onWatchNow={(picked) => {
            const ep = picked.episodes[0];
            if (ep) {
              handlePlayEpisode(picked, ep, 0);
            } else {
              handleOpenTitle(picked);
            }
          }}
          onOpenDetails={(picked) => handleOpenTitle(picked)}
          onClose={() => setRouletteOpen(false)}
        />
      )}

      {recapTarget && (
        <RecapModal
          animeId={recapTarget.title.id}
          malId={recapTarget.title.malId}
          animeTitle={recapTarget.title.title}
          englishTitle={recapTarget.title.englishTitle}
          poster={recapTarget.poster || recapTarget.title.poster}
          genres={recapTarget.title.genres}
          episodeNumber={recapTarget.episode.number}
          episodeTitle={recapTarget.episode.title}
          watchedSeconds={recapTarget.watchedSeconds}
          totalSeconds={recapTarget.totalSeconds}
          synopsis={recapTarget.episode.synopsis || recapTarget.title.synopsis}
          onResumeEpisode={() => {
            const target = recapTarget;
            setRecapTarget(null);
            handlePlayEpisode(target.title, target.episode, target.watchedSeconds);
          }}
          onClose={() => setRecapTarget(null)}
        />
      )}

      {aniListLoginOpen && (
        <AniListLoginModal
          onSuccess={(account, _syncedIds, entries) => {
            setAniListAccount(account);
            setAniListEntries(entries);
            applySyncedAniListProgress(entries);
            tvAutoSyncedRef.current = true;
            setAniListLoginOpen(false);
            showToast(`Connected AniList account: @${account.name} (${entries.length} anime)`);
          }}
          onSkip={() => {
            try {
              window.localStorage.setItem(STORAGE_KEYS.aniListSkipped, JSON.stringify(true));
            } catch {
              // Ignore storage quota errors
            }
            setAniListLoginOpen(false);
          }}
        />
      )}

      {malLoginOpen && (
        <MyAnimeListLoginModal
          onSuccess={(viewer, entries) => {
            setMalAccount(viewer);
            setMalEntries(entries);
            applySyncedMalProgress(entries);
            setMalLoginOpen(false);
            showToast(`Connected MyAnimeList: @${viewer.name} (${entries.length} anime)`);
          }}
          onSkip={() => setMalLoginOpen(false)}
        />
      )}

      {profileOpen && (
        <ProfileModal
          profiles={profiles}
          activeProfile={activeProfile}
          profileDataById={profileDataById}
          googleUser={googleUser}
          isSigningInGoogle={isSigningInGoogle}
          aniListAccount={aniListAccount}
          malAccount={malAccount}
          myListCount={myListIds.length}
          continueCount={continueWatching.length}
          watchedCount={watchedEpisodeIds.length}
          onSelectProfile={(id) => {
            activeProfileIdRef.current = id;
            setProfileDataById((prev) =>
              prev[id] ? prev : { ...prev, [id]: { ...EMPTY_PROFILE_DATA } }
            );
            setActiveProfileId(id);
            setProfileOpen(false);
            const next = profiles.find((p) => p.id === id);
            if (next) {
              if (googleUser?.emailVerified) {
                void syncGoogleViewerProfile(next).catch(() => {});
              }
              showToast(`Switched profile to ${next.name}`);
            }
          }}
          onRenameProfile={handleRenameProfile}
          onUpdateProfileAvatar={handleUpdateProfileAvatar}
          onAddProfile={handleAddProfile}
          onUpdateQuality={handleUpdateQuality}
          onToggleAutoplay={handleToggleAutoplay}
          onGoogleSignIn={() => void handleGoogleSignIn()}
          onGoogleSignOut={() => void handleGoogleSignOut()}
          onOpenAniListLogin={() => setAniListLoginOpen(true)}
          onDisconnectAniList={handleDisconnectAniList}
          onOpenMalLogin={() => setMalLoginOpen(true)}
          onDisconnectMal={handleDisconnectMal}
          onOpenSettings={() => handleSelectNav('settings')}
          onOpenDonation={() => {
            stopAllVideos();
            setDonationModalOpen(true);
          }}
          onClose={() => setProfileOpen(false)}
          onBackToHome={() => {
            setProfileOpen(false);
            handleSelectNav('home');
          }}
        />
      )}

      {donationModalOpen && (
        <DonationModal
          isDeveloperAdmin={isDeveloperGoogleUser(googleUser)}
          onOpenAdminPanel={() => {
            setDonationModalOpen(false);
            handleSelectNav('settings');
          }}
          onClose={() => setDonationModalOpen(false)}
          onShowToast={showToast}
        />
      )}

      {playerState && (
        <VideoPlayerModal
          title={playerState.title}
          episode={playerState.episode}
          initialSeconds={playerState.initialSeconds}
          isInMyList={myListIds.includes(playerState.title.id)}
          onToggleMyList={() => handleToggleMyList(playerState.title.id)}
          defaultAudio={appSettings.defaultAudio}
          preferDubbedAudio={appSettings.preferDubbedAudio}
          preferredAudioLanguage={appSettings.preferredAudioLanguage}
          secondChoiceAudio={appSettings.secondChoiceAudio}
          defaultQuality={appSettings.defaultPlayerQuality}
          bufferSize={appSettings.bufferSize}
          subtitleLanguage={appSettings.subtitleLanguage}
          autoSkipIntro={appSettings.autoSkipIntro}
          skipFillerEpisodes={appSettings.skipFillerEpisodes}
          watchedThreshold={appSettings.watchedThreshold}
          watchedEpisodeIds={watchedEpisodeIds}
          onMarkEpisodeWatched={handleMarkEpisodeWatched}
          onToggleEpisodeWatched={(epId) =>
            handleToggleEpisodeWatched(
              epId,
              playerState.title.category === 'Movie'
                ? playerState.title.title
                : `${playerState.title.title} · Ep ${playerState.episode.number}`
            )
          }
          openInExternalPlayer={appSettings.openInExternalPlayer}
          externalPlayerApp={appSettings.externalPlayerApp}
          miniPlayerEnabled={appSettings.miniPlayerEnabled}
          showDetailsWhenPaused={appSettings.showDetailsWhenPaused}
          showClockAndFinishTime={appSettings.showClockAndFinishTime}
          holdToChangeSpeed={appSettings.holdToChangeSpeed}
          holdSpeed={appSettings.holdSpeed}
          brightnessVolumeGestures={appSettings.brightnessVolumeGestures}
          dragToSeek={appSettings.dragToSeek}
          statusBarOverPlayer={appSettings.statusBarOverPlayer}
          normalizeAudio={appSettings.normalizeAudio}
          preferredServer={appSettings.preferredServer}
          relatedTitles={relatedTitlesForPlayer}
          onSelectRelatedTitle={(nextTitle) => {
            const firstEp = nextTitle.episodes[0];
            if (firstEp) {
              handlePlayEpisode(nextTitle, firstEp, 0);
            } else {
              handleOpenTitle(nextTitle);
            }
          }}
          defaultSubtitles={appSettings.subtitlesEnabled}
          subtitleSettings={appSettings}
          onUpdateSubtitleSettings={(patch) =>
            setAppSettings((prev) => ({ ...prev, ...patch }))
          }
          onUpdatePlayerSettings={(patch) =>
            setAppSettings((prev) => ({ ...prev, ...patch }))
          }
          seekSeconds={appSettings.seekSeconds}
          playWhenOpened={appSettings.playWhenOpened}
          defaultSpeed={appSettings.playbackSpeed}
          skipButtonEnabled={appSettings.skipButtonEnabled}
          skipButtonLength={appSettings.skipButtonLength}
          defaultScreenSize={appSettings.defaultScreenSize}
          subtitleDelaySeconds={appSettings.subtitleDelaySeconds}
          audioDelaySeconds={appSettings.audioDelaySeconds}
          autoplayNext={activeProfile.autoplayNext}
          onToggleAutoplay={handleToggleAutoplay}
          onClose={() => {
            stopAllVideos();
            setPlayerState(null);
            if (!selectedTitleRef.current && playerReturnScrollYRef.current !== null) {
              const returnY = playerReturnScrollYRef.current;
              playerReturnScrollYRef.current = null;
              window.requestAnimationFrame(() => {
                window.scrollTo({ top: returnY, behavior: 'auto' });
              });
            }
          }}
          onProgressUpdate={handleProgressUpdate}
          onSelectEpisode={(nextEp) =>
            handlePlayEpisode(playerState.title, nextEp)
          }
          isTvMode={isTvMode}
          activePlatform={activePlatform}
          windowsKeyboardShortcuts={appSettings.windowsKeyboardShortcuts ?? true}
          iosAirPlayEnabled={appSettings.iosAirPlayEnabled ?? true}
        />
      )}

      {/* Non-intrusive Feedback Toast */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-[76px] md:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-full bg-[#1c1e24] border border-zinc-700 text-xs sm:text-sm font-medium text-white shadow-xl whitespace-nowrap"
        >
          {toastMessage}
        </div>
      )}

      {!isApkAppEnvironment() && (
        <>
          <InterstitialAdOverlay />
          <AdsterraSocialBarLoader />
        </>
      )}

      <OfflineIndicator
        onOpenLibrary={() => handleSelectNav('mylist')}
        onOpenBackup={() => {
          setSettingsInitialSection('backup');
          handleSelectNav('settings');
        }}
      />

      {activeUpdatePrompt && !showSplash && (
        <AppUpdateModal
          update={activeUpdatePrompt}
          onSkipForNow={(ver) => {
            setSkippedUpdateVersion(ver);
            setActiveUpdatePrompt(null);
            showToast('Update skipped for now — check anytime in Settings');
          }}
          onClose={() => setActiveUpdatePrompt(null)}
          onShowToast={showToast}
        />
      )}

      {showSplash && <SplashScreen isTvMode={isTvMode} onComplete={handleSplashComplete} />}
    </div>
  );
}
