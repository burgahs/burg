import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Battery,
  BookOpen,
  Captions,
  Cast,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  FastForward,
  List,
  Loader2,
  Maximize2,
  MessageSquareText,
  Minimize2,
  MoreVertical,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Server,
  Settings,
  SkipBack,
  SkipForward,
  Sun,
  ThumbsDown,
  ThumbsUp,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AdSlotBanner } from '@/src/components/AdSlotBanner';
import { EpisodeThumbnail } from '@/src/components/EpisodeThumbnail';
import { MediaImage } from '@/src/components/MediaImage';
import { RecapModal } from '@/src/components/RecapModal';
import { SpoilerFreeChatPanel } from '@/src/components/SpoilerFreeChatPanel';
import { SubtitleSettingsView } from '@/src/components/SubtitleSettingsView';
import { triggerInterstitialAd } from '@/src/services/ads';
import { loadKitsuThumbnailsForEpisodes } from '@/src/services/kitsu';
import {
  fetchRelatedAnimeRecommendations,
  type RelatedMediaRecommendation,
} from '@/src/services/recommendations';
import { loadTmdbThumbnailsForEpisodes } from '@/src/services/tmdb';
import {
  SERVER_SETTINGS_EVENT,
  changeAudio,
  changeAutoplay,
  changeQuality,
  changeServer,
  fetchEpisodeAudioAvailability,
  getApiBaseUrl,
  getEpisodeVideo,
  getOrderedEnabledServers,
  getPreferredServerLanguages,
  getServerIframeConfig,
  getServerPriority,
  getServerShortName,
  getSharedSubtitles,
  hasHindiDubSource,
  isAniPmServer,
  normalizeServerId,
  prefetchEpisodeVideo,
  setSelectedServerId,
  syncDynamicServersFromApi,
  type ServerConfig,
  type ServerId,
  type StreamAudioTrack,
  type StreamSource,
  type StreamSubtitle,
} from '@/src/services/servers.js';
import {
  buildExternalPlayerUrl,
  getNextPlayableEpisode,
  isFillerEpisode,
  parseWatchedThresholdPercent,
} from '@/src/utils/episodeUtils';
import {
  DEFAULT_SUBTITLE_SETTINGS,
  buildCueCssRule,
  getSubtitlePositionStyle,
  getSubtitleTextStyle,
  parseWebVttCues,
  type ParsedSubtitleCue,
  type SubtitleStyleSettings,
} from '@/src/utils/subtitleStyle';
import {
  STOP_ALL_VIDEOS_EVENT,
  destroyEmbedIframe,
  destroyVideoElement,
  isEmbedVideoUrl,
  isHlsStreamUrl,
  stopAllVideos,
} from '@/src/utils/videoControl';
import { triggerHaptic } from '@/src/utils/haptics';
import { ensureHttpsOrProxiedStreamUrl } from '@/src/utils/apiUrl';
import {
  ensureTvInitialFocus,
  getColorRemoteKey,
  getMediaRemoteAction,
  isBackRemoteKey,
  isMenuOrInfoRemoteKey,
  isOkRemoteKey,
  isTvModeActive,
  isTvOrLowSpecDevice,
} from '@/src/utils/tvNavigation';
import {
  getExternalPlayerChoicesForSheet,
  isAirPlayAvailable,
  type DetectedOsPlatform,
} from '@/src/utils/platform';
import type { AppSettings, Episode, MediaTitle } from '@/src/types';

interface VideoPlayerModalProps {
  title: MediaTitle;
  episode: Episode;
  initialSeconds: number;
  isInMyList?: boolean;
  onToggleMyList?: () => void;
  defaultAudio?: 'SUB' | 'DUB' | 'Japanese (Sub)' | 'English (Dub)';
  preferDubbedAudio?: boolean;
  preferredAudioLanguage?: 'Automatic' | 'Japanese' | 'English' | 'Hindi';
  secondChoiceAudio?: 'Automatic' | 'Japanese' | 'English' | 'Hindi';
  defaultQuality?: 'Auto' | 'Highest' | '1080p' | '720p' | '480p';
  bufferSize?: AppSettings['bufferSize'];
  subtitleLanguage?: AppSettings['subtitleLanguage'];
  autoSkipIntro?: boolean;
  skipFillerEpisodes?: boolean;
  watchedThreshold?: AppSettings['watchedThreshold'];
  watchedEpisodeIds?: string[];
  onMarkEpisodeWatched?: (episodeId: string) => void;
  onToggleEpisodeWatched?: (episodeId: string) => void;
  openInExternalPlayer?: boolean;
  externalPlayerApp?: AppSettings['externalPlayerApp'];
  miniPlayerEnabled?: boolean;
  showDetailsWhenPaused?: boolean;
  showClockAndFinishTime?: boolean;
  holdToChangeSpeed?: boolean;
  holdSpeed?: AppSettings['holdSpeed'];
  brightnessVolumeGestures?: boolean;
  dragToSeek?: boolean;
  statusBarOverPlayer?: boolean;
  normalizeAudio?: boolean;
  preferredServer?: AppSettings['preferredServer'];
  relatedTitles?: MediaTitle[];
  onSelectRelatedTitle?: (title: MediaTitle) => void;
  defaultSubtitles?: boolean;
  subtitleSettings?: SubtitleStyleSettings &
    Partial<Pick<AppSettings, 'subtitlesEnabled' | 'subtitleLanguage' | 'subtitleSize'>>;
  onUpdateSubtitleSettings?: (patch: Partial<AppSettings>) => void;
  onUpdatePlayerSettings?: (patch: Partial<AppSettings>) => void;
  seekSeconds?: 5 | 10 | 15;
  playWhenOpened?: boolean;
  defaultSpeed?: '0.5x' | '1x' | '1.25x' | '1.5x' | '2x';
  skipButtonEnabled?: boolean;
  skipButtonLength?: '10s' | '30s' | '85s' | '90s';
  defaultScreenSize?: 'Normal' | 'Fit' | 'Zoom' | 'Stretch' | 'Fill';
  subtitleDelaySeconds?: number;
  audioDelaySeconds?: number;
  autoplayNext?: boolean;
  onToggleAutoplay?: () => void;
  onClose: () => void;
  onProgressUpdate: (episodeId: string, watchedSeconds: number, totalSeconds: number) => void;
  onSelectEpisode: (episode: Episode) => void;
  isTvMode?: boolean;
  activePlatform?: DetectedOsPlatform;
  windowsKeyboardShortcuts?: boolean;
  iosAirPlayEnabled?: boolean;
}

const EPISODES_PER_PAGE = 25;
const SELECTED_SERVER_STORAGE_KEY = 'burg_selected_server';

type QualityOption = 'Auto' | '1080p' | '720p' | '480p' | '360p';
type AudioTrackLabel = 'Sub (Japanese)' | 'Dub (English)' | 'Dub (Hindi)' | string;
type ScreenRatioOption = 'Normal' | 'Fit' | 'Zoom' | 'Stretch';

function isSameOriginMediaUrl(url?: string | null): boolean {
  if (!url) return false;
  if (url.startsWith('/') || url.startsWith('blob:')) return true;
  if (typeof window !== 'undefined') {
    try {
      return new URL(url, window.location.origin).origin === window.location.origin;
    } catch {
      return false;
    }
  }
  return false;
}

function extractErrorDebugInfo(
  err: unknown,
  fallbackUrl?: string
): { status?: string | number; url?: string } | null {
  if (!err || typeof err !== 'object') {
    return fallbackUrl ? { url: fallbackUrl } : null;
  }
  const e = err as {
    httpStatus?: number | string;
    status?: number | string;
    failedUrl?: string;
    url?: string;
  };
  const status = e.httpStatus ?? e.status;
  const url = e.failedUrl || e.url || fallbackUrl;
  if (status === undefined && !url) return null;
  return {
    ...(status !== undefined && status !== '' ? { status } : {}),
    ...(url ? { url } : {}),
  };
}

function findCueTextAtTime(cues: ParsedSubtitleCue[], t: number): string {
  if (cues.length === 0) return '';
  let lo = 0;
  let hi = cues.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start <= t) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (idx < 0) return '';
  const activeLines: string[] = [];
  const seenNormalized = new Set<string>();
  for (let i = Math.max(0, idx - 24); i <= Math.min(cues.length - 1, idx + 4); i += 1) {
    const cue = cues[i];
    if (t >= cue.start && t <= cue.end && cue.text) {
      const norm = cue.text.replace(/\s+/g, ' ').trim();
      if (!seenNormalized.has(norm)) {
        seenNormalized.add(norm);
        activeLines.push(cue.text);
      }
    }
  }
  return activeLines.join('\n');
}

function normalizeSubtitleLanguageName(rawLang: string): string {
  const clean = String(rawLang || '').trim();
  if (!clean) return '';
  const base = clean.replace(/\s*\(.*$/, '').trim();
  const lower = clean.toLowerCase();
  if (lower.startsWith('en') || /\benglish\b/.test(lower)) return 'English';
  if (lower.startsWith('ja') || /\bjapanese\b/.test(lower)) return 'Japanese';
  if (lower.startsWith('hi') || /\bhindi\b/.test(lower)) return 'Hindi';
  if (lower.startsWith('es') || /\bspanish\b/.test(lower)) return 'Spanish';
  if (lower.startsWith('pt') || /\bportuguese\b/.test(lower)) return 'Portuguese';
  if (lower.startsWith('fr') || /\bfrench\b/.test(lower)) return 'French';
  if (lower.startsWith('de') || /\bgerman\b/.test(lower)) return 'German';
  if (lower.startsWith('ar') || /\barabic\b/.test(lower)) return 'Arabic';
  if (lower.startsWith('it') || /\bitalian\b/.test(lower)) return 'Italian';
  if (lower.startsWith('ru') || /\brussian\b/.test(lower)) return 'Russian';
  if (lower.startsWith('id') || /\bindonesian\b/.test(lower)) return 'Indonesian';
  if (lower.startsWith('ko') || /\bkorean\b/.test(lower)) return 'Korean';
  return base || clean;
}

function scoreSubtitleTrackForSelection(sub: StreamSubtitle): number {
  const lang = String(sub.lang || '').toLowerCase();
  const url = String(sub.url || '').toLowerCase();
  const isSignsOrEpisodeName =
    /\b(?:signs?|songs?|signs\s*&\s*songs|signs\/songs|forced|episode\s*name|title|op\/ed|karaoke)\b/.test(
      lang
    );
  const isDubtitle = /\bdubtitle\b/.test(lang);
  const isOcr = /\bocr\b/.test(lang);
  const isCc = /\(cc\)|\bcc\b/.test(lang);
  const isHonorific = /\bhonorific\b|\benm\b/.test(lang);
  const isAss = /\.ass(?:$|\?|%3f|%26)|\.ass\b/i.test(url);

  if (isSignsOrEpisodeName) return 60;
  if (isDubtitle) return 45;
  if (isOcr) return 30;
  if (isCc) return 20;
  if (isHonorific) return 15;
  return isAss ? 0 : 4;
}

function pickBestSubtitleTrackForLanguage(
  subs: StreamSubtitle[],
  preferredLanguage: string
): StreamSubtitle | null {
  if (!Array.isArray(subs) || subs.length === 0) return null;
  const targetNorm = normalizeSubtitleLanguageName(preferredLanguage || 'English').toLowerCase();
  const targetRaw = String(preferredLanguage || 'English').trim().toLowerCase();

  const matching = subs.filter((s) => {
    if (!s?.url) return false;
    const rawLang = String(s.lang || '').trim().toLowerCase();
    const normLang = normalizeSubtitleLanguageName(rawLang).toLowerCase();
    return (
      normLang === targetNorm ||
      rawLang === targetRaw ||
      (targetNorm.length >= 3 && rawLang.startsWith(targetNorm.slice(0, 3)))
    );
  });

  if (matching.length === 0) return null;
  const sorted = [...matching].sort(
    (a, b) => scoreSubtitleTrackForSelection(a) - scoreSubtitleTrackForSelection(b)
  );
  return sorted[0] ?? null;
}

function formatShortAudioBadge(label: string): string {
  const lower = String(label || '').toLowerCase();
  if (lower.includes('hindi')) return 'Hindi';
  if (lower.includes('japanese') || lower === 'sub (japanese)') return 'SUB';
  if (lower === 'dub (english)' || lower === 'english audio') return 'DUB';
  return label.replace(/\s+audio$/i, '').slice(0, 12) || 'Audio';
}

interface HlsResolvedAudioOption {
  id: string;
  subjectId?: string;
  hlsIdx?: number;
  label: string;
  langName: string;
  langCode: string;
  isOriginal: boolean;
}

function mapHlsTrackToAudioOption(
  rawTrack: { name?: string; lang?: string },
  idx: number
): HlsResolvedAudioOption {
  const rawLang = String(rawTrack?.lang || '').trim();
  const rawName = String(rawTrack?.name || '').trim();
  const combined = `${rawLang} ${rawName}`.toLowerCase();
  const code = rawLang.toLowerCase().slice(0, 3);
  if (code === 'ja' || code === 'jpn' || /\b(japanese|jpn|nihongo|original)\b/i.test(combined)) {
    return {
      id: 'sub',
      hlsIdx: idx,
      label: 'Sub (Japanese)',
      langName: 'Japanese',
      langCode: 'ja',
      isOriginal: true,
    };
  }
  if (code === 'en' || code === 'eng' || /\b(english|eng)\b/i.test(combined)) {
    return {
      id: 'dub',
      hlsIdx: idx,
      label: 'Dub (English)',
      langName: 'English',
      langCode: 'en',
      isOriginal: false,
    };
  }
  if (code === 'hi' || code === 'hin' || /\bhindi\b/i.test(combined)) {
    return {
      id: 'hi',
      hlsIdx: idx,
      label: 'Dub (Hindi)',
      langName: 'Hindi',
      langCode: 'hi',
      isOriginal: false,
    };
  }
  const cleanName = rawName || rawLang.toUpperCase() || `Track ${idx + 1}`;
  const label = /audio|dub|sub/i.test(cleanName) ? cleanName : `${cleanName} Audio`;
  return {
    id: `hls-${idx}-${code || cleanName.toLowerCase()}`,
    hlsIdx: idx,
    label,
    langName: cleanName,
    langCode: code || 'und',
    isOriginal: false,
  };
}

function normalizeScreenRatio(value?: string): ScreenRatioOption {
  if (value === 'Fit' || value === 'Zoom' || value === 'Stretch' || value === 'Normal') {
    return value;
  }
  if (value === 'Fill') return 'Zoom';
  return 'Normal';
}

function mapSettingQualityToPlayer(quality?: string): QualityOption {
  if (quality === 'Auto' || quality === '480p' || quality === '720p' || quality === '1080p') {
    return quality;
  }
  if (quality === 'Highest') {
    return '1080p';
  }
  return '1080p';
}

function getBufferProfile(
  bufferSize: AppSettings['bufferSize'],
  lowEnd: boolean
): { maxBufferLength: number; maxMaxBufferLength: number; backBufferLength: number } {
  const raw = String(bufferSize || 'Automatic');
  if (raw === '5s') {
    return { maxBufferLength: 5, maxMaxBufferLength: 10, backBufferLength: 5 };
  }
  if (raw === '10s' || raw === 'Small') {
    return { maxBufferLength: 10, maxMaxBufferLength: 20, backBufferLength: 8 };
  }
  if (raw === '20s' || raw === 'Medium') {
    return {
      maxBufferLength: 20,
      maxMaxBufferLength: 40,
      backBufferLength: lowEnd ? 10 : 14,
    };
  }
  if (raw === '30s') {
    return {
      maxBufferLength: 30,
      maxMaxBufferLength: 60,
      backBufferLength: lowEnd ? 14 : 18,
    };
  }
  if (raw === '60s' || raw === 'Large') {
    return {
      maxBufferLength: 60,
      maxMaxBufferLength: lowEnd ? 75 : 120,
      backBufferLength: lowEnd ? 18 : 30,
    };
  }
  if (typeof navigator !== 'undefined') {
    const conn = (
      navigator as Navigator & { connection?: { effectiveType?: string; saveData?: boolean } }
    ).connection;
    if (conn?.saveData || conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g') {
      return { maxBufferLength: 10, maxMaxBufferLength: 20, backBufferLength: 8 };
    }
    if (conn?.effectiveType === '3g') {
      return { maxBufferLength: 18, maxMaxBufferLength: 36, backBufferLength: 14 };
    }
  }
  return {
    maxBufferLength: lowEnd ? 16 : 28,
    maxMaxBufferLength: lowEnd ? 32 : 56,
    backBufferLength: lowEnd ? 12 : 20,
  };
}

function resolveEffectiveAudioChoice(
  defaultAudio: string,
  preferDubbedAudio: boolean,
  preferredAudioLanguage: string,
  secondChoiceAudio = 'Automatic',
  supportedLanguages?: ('Sub' | 'Dub' | 'Hindi')[],
  hasHindiDub = false
): { lang: 'sub' | 'dub'; label: AudioTrackLabel } {
  const serverLang = getPreferredServerLanguages();
  if (serverLang === 'Dub only') {
    return {
      lang: 'dub',
      label: preferredAudioLanguage === 'Hindi' && hasHindiDub ? 'Dub (Hindi)' : 'Dub (English)',
    };
  }
  if (serverLang === 'Sub only') {
    return { lang: 'sub', label: 'Sub (Japanese)' };
  }

  let primaryLang: 'sub' | 'dub' =
    preferDubbedAudio || defaultAudio.toUpperCase().includes('DUB') ? 'dub' : 'sub';
  let primaryLabel: AudioTrackLabel =
    primaryLang === 'dub' ? 'Dub (English)' : 'Sub (Japanese)';

  if (preferredAudioLanguage === 'Hindi') {
    if (hasHindiDub) {
      primaryLang = 'dub';
      primaryLabel = 'Dub (Hindi)';
    } else {
      primaryLang =
        secondChoiceAudio === 'Japanese'
          ? 'sub'
          : secondChoiceAudio === 'English' ||
              preferDubbedAudio ||
              defaultAudio.toUpperCase().includes('DUB')
            ? 'dub'
            : 'sub';
      primaryLabel = primaryLang === 'dub' ? 'Dub (English)' : 'Sub (Japanese)';
    }
  } else if (preferredAudioLanguage === 'English') {
    primaryLang = 'dub';
    primaryLabel = 'Dub (English)';
  } else if (preferredAudioLanguage === 'Japanese') {
    primaryLang = 'sub';
    primaryLabel = 'Sub (Japanese)';
  }

  if (Array.isArray(supportedLanguages) && supportedLanguages.length > 0) {
    const normalizedSupported = supportedLanguages.map((l) => l.toLowerCase());
    const supportsPrimary =
      normalizedSupported.includes(primaryLang) ||
      (primaryLabel === 'Dub (Hindi)' && normalizedSupported.includes('hindi'));
    if (!supportsPrimary) {
      if (secondChoiceAudio === 'English' && normalizedSupported.includes('dub')) {
        return { lang: 'dub', label: 'Dub (English)' };
      }
      if (secondChoiceAudio === 'Japanese' && normalizedSupported.includes('sub')) {
        return { lang: 'sub', label: 'Sub (Japanese)' };
      }
      return normalizedSupported.includes('sub')
        ? { lang: 'sub', label: 'Sub (Japanese)' }
        : { lang: 'dub', label: 'Dub (English)' };
    }
  }

  return { lang: primaryLang, label: primaryLabel };
}

function readSavedServerId(orderedList?: ServerConfig[]): ServerId {
  const candidates = orderedList && orderedList.length > 0 ? orderedList : getOrderedEnabledServers();
  if (candidates.length === 0) {
    return '';
  }
  try {
    const raw = window.localStorage.getItem(SELECTED_SERVER_STORAGE_KEY);
    if (raw) {
      const normalized = normalizeServerId(raw);
      const matched = candidates.find((s) => s.id === normalized);
      if (
        matched &&
        (!isEmbedVideoUrl(matched.link || matched.videoUrl) || getServerPriority() === 'Manual')
      ) {
        return normalized;
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return candidates[0].id;
}

function saveServerId(serverId: ServerId): void {
  setSelectedServerId(serverId);
}

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getRelativeAgeLabel(year: number): string {
  const currentYear = new Date().getFullYear();
  const diff = currentYear - year;
  if (diff <= 0) return 'This year';
  if (diff === 1) return '1 year ago';
  return `${diff} years ago`;
}

function getPopularityLabel(title: MediaTitle): string {
  if (typeof title.popularity === 'number' && title.popularity > 0) {
    if (title.popularity >= 1000) {
      return `${(title.popularity / 1000).toFixed(1)}K popularity`;
    }
    return `${title.popularity.toLocaleString()} popularity`;
  }
  const score = parseFloat(title.rating);
  const base = Number.isFinite(score) ? score * 0.82 : 6.4;
  return `${Math.max(1.2, base).toFixed(1)}K popularity`;
}

export function VideoPlayerModal({
  title,
  episode,
  initialSeconds,
  isInMyList = false,
  onToggleMyList,
  defaultAudio = 'Japanese (Sub)',
  preferDubbedAudio = false,
  preferredAudioLanguage = 'Automatic',
  secondChoiceAudio = 'Automatic',
  defaultQuality = 'Highest',
  bufferSize = 'Automatic',
  subtitleLanguage = 'English',
  autoSkipIntro = false,
  skipFillerEpisodes = false,
  watchedThreshold = '80%',
  watchedEpisodeIds = [],
  onMarkEpisodeWatched,
  onToggleEpisodeWatched,
  openInExternalPlayer = false,
  externalPlayerApp = 'Ask every time',
  miniPlayerEnabled = true,
  showDetailsWhenPaused = true,
  showClockAndFinishTime = true,
  holdToChangeSpeed = true,
  holdSpeed = '2x',
  brightnessVolumeGestures = true,
  dragToSeek = true,
  statusBarOverPlayer = true,
  normalizeAudio = false,
  preferredServer = 'Primary (AniList CDN)',
  relatedTitles = [],
  onSelectRelatedTitle,
  defaultSubtitles = true,
  subtitleSettings,
  onUpdateSubtitleSettings,
  onUpdatePlayerSettings,
  seekSeconds = 10,
  playWhenOpened = true,
  defaultSpeed = '1x',
  skipButtonEnabled = true,
  skipButtonLength = '85s',
  defaultScreenSize = 'Normal',
  subtitleDelaySeconds = 0,
  audioDelaySeconds = 0,
  autoplayNext = true,
  onToggleAutoplay,
  onClose,
  onProgressUpdate,
  onSelectEpisode,
  isTvMode = isTvModeActive(),
  activePlatform = 'other',
  windowsKeyboardShortcuts = true,
  iosAirPlayEnabled = true,
}: VideoPlayerModalProps) {
  const safeDurationMinutes =
    Number.isFinite(episode.durationMinutes) && episode.durationMinutes > 0
      ? episode.durationMinutes
      : 24;
  const fallbackTotalSeconds = Math.max(60, safeDurationMinutes * 60);
  const safeInitialSeconds =
    Number.isFinite(initialSeconds) && initialSeconds > 0 ? initialSeconds : 0;

  const playerBoxRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const attachEmbedIframeRef = useCallback((node: HTMLIFrameElement | null) => {
    if (node) {
      node.removeAttribute('sandbox');
    }
    iframeRef.current = node;
  }, []);
  const lastTapRef = useRef<number>(0);
  const lastTouchTimeRef = useRef<number>(0);
  const lastDragCompletedAtRef = useRef<number>(0);
  const singleTapTimerRef = useRef<number | null>(null);
  const seekFeedbackTimerRef = useRef<number | null>(null);
  const serverWatchdogTimerRef = useRef<number | null>(null);
  const serverToastTimerRef = useRef<number | null>(null);
  const serverToastFadeTimerRef = useRef<number | null>(null);
  const embedLoadDelayTimerRef = useRef<number | null>(null);
  const embedMaxWaitTimerRef = useRef<number | null>(null);
  const reloadTimerRef = useRef<number | null>(null);
  const holdSpeedTimerRef = useRef<number | null>(null);
  const gestureHudTimerRef = useRef<number | null>(null);
  const pausedDetailsTimerRef = useRef<number | null>(null);
  const prevLoadedServerRef = useRef<ServerId>('');
  const loadedEpisodeKeyRef = useRef<string>('');
  const streamAbortRef = useRef<AbortController | null>(null);
  const loadRequestIdRef = useRef<number>(0);
  const resumeAtSecondsRef = useRef<number>(safeInitialSeconds);
  const shouldPlayOnReadyRef = useRef<boolean>(playWhenOpened && !openInExternalPlayer);
  const lastReportedRef = useRef<{ episodeId: string; seconds: number } | null>(null);
  const prevEpisodeIdRef = useRef<string>(episode.id);
  const autoAdvancedEpisodeRef = useRef<string | null>(null);
  const wasFullscreenBeforePiPRef = useRef<boolean>(false);
  const markedWatchedRef = useRef<Set<string>>(new Set(watchedEpisodeIds));
  const externalPromptedKeyRef = useRef<string>('');
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const audioConnectedVideoRef = useRef<HTMLVideoElement | null>(null);
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const audioDelayNodeRef = useRef<DelayNode | null>(null);
  const appliedAudioDelayRef = useRef<number>(0);
  const sharedSubtitlesByEpisodeRef = useRef<Map<string, StreamSubtitle[]>>(new Map());
  const manualAudioOverrideRef = useRef<string | null>(null);
  const manualServerSelectedRef = useRef<boolean>(false);
  const lastUiSecondRef = useRef<number>(-1);
  const liveSecondsRef = useRef<number>(safeInitialSeconds);
  const lastLiveCueRef = useRef<string>('');
  const totalSecondsRef = useRef<number>(fallbackTotalSeconds);
  const progressFillRef = useRef<HTMLDivElement | null>(null);
  const bufferedFillRef = useRef<HTMLDivElement | null>(null);
  const scrubCommitTimerRef = useRef<number | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const cleanupHls = useCallback(() => {
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
  }, []);
  const cueBaseTimesRef = useRef<WeakMap<TextTrackCue, { start: number; end: number }>>(
    new WeakMap()
  );
  const dragStateRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    mode: 'none' | 'seek' | 'brightness' | 'volume' | 'hold';
    startSeconds: number;
    startBrightness: number;
    startVolume: number;
    moved: boolean;
  }>({
    active: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    mode: 'none',
    startSeconds: 0,
    startBrightness: 1,
    startVolume: 1,
    moved: false,
  });

  const latestProgressRef = useRef<{
    episodeId: string;
    watchedSeconds: number;
    totalSeconds: number;
  }>({
    episodeId: episode.id,
    watchedSeconds: safeInitialSeconds,
    totalSeconds: fallbackTotalSeconds,
  });
  const safeInitialSecondsRef = useRef(safeInitialSeconds);
  safeInitialSecondsRef.current = safeInitialSeconds;
  const onProgressUpdateRef = useRef(onProgressUpdate);
  const onSelectEpisodeRef = useRef(onSelectEpisode);
  const onCloseRef = useRef(onClose);
  const toggleFullscreenRef = useRef<() => void>(() => {});
  const preMuteVolumeRef = useRef<number>(1);

  const flushProgressNow = useCallback(() => {
    const latest = latestProgressRef.current;
    if (!latest.episodeId) return;
    if (latest.watchedSeconds > 0 || safeInitialSecondsRef.current > 0) {
      onProgressUpdateRef.current(
        latest.episodeId,
        latest.watchedSeconds,
        latest.totalSeconds
      );
    }
  }, []);

  onProgressUpdateRef.current = onProgressUpdate;
  onSelectEpisodeRef.current = onSelectEpisode;
  onCloseRef.current = () => {
    flushProgressNow();
    stopAllVideos();
    onClose();
  };

  const rawParsedSpeed = parseFloat(defaultSpeed);
  const parsedInitialSpeed = (
    [0.5, 1, 1.25, 1.5, 2].includes(rawParsedSpeed) ? rawParsedSpeed : 1
  ) as 0.5 | 1 | 1.25 | 1.5 | 2;
  const parsedHoldSpeed = parseFloat(holdSpeed) || 2;
  const skipJumpSeconds = Math.max(10, parseInt(skipButtonLength, 10) || 85);

  const [isPlaying, setIsPlaying] = useState(
    () =>
      (Boolean(getApiBaseUrl()) || getOrderedEnabledServers(preferredServer).length > 0) &&
      playWhenOpened &&
      !openInExternalPlayer
  );
  const [isLoadingEpisode, setIsLoadingEpisode] = useState(
    () => Boolean(getApiBaseUrl()) || getOrderedEnabledServers(preferredServer).length > 0
  );
  const [isBuffering, setIsBuffering] = useState(false);
  const [scrubSeconds, setScrubSeconds] = useState<number | null>(null);
  const [videoReady, setVideoReady] = useState(false);
  const [mediaDurationSeconds, setMediaDurationSeconds] = useState<number | null>(null);
  const [currentSeconds, setCurrentSeconds] = useState(
    Math.min(safeInitialSeconds, Math.max(0, fallbackTotalSeconds - 5))
  );
  const [streamSources, setStreamSources] = useState<StreamSource[]>([]);
  const [streamSubtitles, setStreamSubtitles] = useState<StreamSubtitle[]>([]);
  const [streamIntro, setStreamIntro] = useState<{ start: number; end: number } | null>(null);
  const [streamOutro, setStreamOutro] = useState<{ start: number; end: number } | null>(null);
  const [streamAudioTracks, setStreamAudioTracks] = useState<StreamAudioTrack[]>([]);
  const [audioTracksVerified, setAudioTracksVerified] = useState(false);
  const [hlsAudioTracks, setHlsAudioTracks] = useState<HlsResolvedAudioOption[]>([]);
  const [parsedSubtitleCues, setParsedSubtitleCues] = useState<ParsedSubtitleCue[]>([]);
  const [liveSubtitleCueText, setLiveSubtitleCueText] = useState<string>('');
  const [nativeTrackCueText, setNativeTrackCueText] = useState<string>('');
  const [subtitlesOn, setSubtitlesOn] = useState(defaultSubtitles);
  const [localAutoplay, setLocalAutoplay] = useState(autoplayNext);
  const [playbackSpeed, setPlaybackSpeed] = useState<0.5 | 1 | 1.25 | 1.5 | 2>(
    parsedInitialSpeed
  );
  const [screenSize, setScreenSize] = useState<ScreenRatioOption>(() =>
    normalizeScreenRatio(defaultScreenSize)
  );
  const [subDelay, setSubDelay] = useState<number>(subtitleDelaySeconds);
  const [audioDelay, setAudioDelay] = useState<number>(audioDelaySeconds);
  const [audioFxStatus, setAudioFxStatus] = useState<
    'idle' | 'active' | 'cors-limited' | 'embed' | 'error'
  >('idle');
  const [isHoldSpeedActive, setIsHoldSpeedActive] = useState(false);
  const [brightnessLevel, setBrightnessLevel] = useState<number>(1);
  const [volumeLevel, setVolumeLevel] = useState<number>(1);
  const [dragSeekPreviewSeconds, setDragSeekPreviewSeconds] = useState<number | null>(null);
  const [gestureHud, setGestureHud] = useState<{ label: string; icon: 'sun' | 'vol' } | null>(null);
  const [showPausedDetailsOverlay, setShowPausedDetailsOverlay] = useState(false);
  const [clockNow, setClockNow] = useState<Date>(() => new Date());
  const [batteryState, setBatteryState] = useState<{ level: number; charging: boolean } | null>(
    null
  );
  const [quality, setQuality] = useState<QualityOption>(() =>
    mapSettingQualityToPlayer(defaultQuality)
  );
  const initialHasHindiDub = hasHindiDubSource(null, [], episode, title);
  const initialAudioResolved = resolveEffectiveAudioChoice(
    defaultAudio,
    preferDubbedAudio,
    preferredAudioLanguage,
    secondChoiceAudio,
    undefined,
    initialHasHindiDub
  );
  const [audioTrack, setAudioTrack] = useState<AudioTrackLabel>(initialAudioResolved.label);
  const audioLangRef = useRef<'sub' | 'dub'>(initialAudioResolved.lang);
  audioLangRef.current =
    /japanese|original|chinese|korean|\bsub\b/i.test(audioTrack) && !/\bdub\b/i.test(audioTrack)
      ? 'sub'
      : 'dub';
  const [availableServers, setAvailableServers] = useState<ServerConfig[]>(() =>
    getOrderedEnabledServers(preferredServer)
  );
  const [selectedServer, setSelectedServer] = useState<ServerId>(() =>
    readSavedServerId(getOrderedEnabledServers(preferredServer))
  );
  const [serverToast, setServerToast] = useState<string | null>(null);
  const [serverToastVisible, setServerToastVisible] = useState(false);
  const [embedError, setEmbedError] = useState<string | null>(null);
  const [streamDebugInfo, setStreamDebugInfo] = useState<{
    status?: string | number;
    url?: string;
  } | null>(null);
  const [iframeInstanceKey, setIframeInstanceKey] = useState<number>(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPiP, setIsPiP] = useState(false);

  useEffect(() => {
    const htmlEl = document.documentElement;
    htmlEl.classList.add('burg-player-open');
    const themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const prevTheme = themeMeta?.getAttribute('content') || '#09090b';
    if (themeMeta && !isPiP) {
      themeMeta.setAttribute('content', '#000000');
    }
    return () => {
      htmlEl.classList.remove('burg-player-open');
      if (themeMeta) {
        themeMeta.setAttribute('content', prevTheme);
      }
    };
  }, [isPiP]);
  const [introSkipped, setIntroSkipped] = useState(false);
  const [upNextCancelled, setUpNextCancelled] = useState(false);
  const [upNextCountdown, setUpNextCountdown] = useState(5);
  const [isLandscape, setIsLandscape] = useState(() =>
    typeof window !== 'undefined'
      ? window.innerWidth > window.innerHeight ||
        window.matchMedia('(orientation: landscape)').matches
      : false
  );
  const [portraitOverride, setPortraitOverride] = useState(false);
  const portraitOverrideRef = useRef(false);
  const wasNativeFullscreenRef = useRef(false);
  const exitLandscapeToPortraitRef = useRef<() => Promise<void> | void>(() => {});
  const [reaction, setReaction] = useState<'like' | 'dislike' | null>(null);
  const [moreExpanded, setMoreExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<
    'episodes' | 'watch-order' | 'more-like-this' | 'discussion'
  >('episodes');
  const [showLandscapeChat, setShowLandscapeChat] = useState(false);
  const [recapOpen, setRecapOpen] = useState(false);
  const [activeSheet, setActiveSheet] = useState<
    'settings' | 'audio' | 'server' | 'cast' | 'external' | 'episodes' | null
  >(null);
  const [menuEpisodeId, setMenuEpisodeId] = useState<string | null>(null);
  const [subtitleModalOpen, setSubtitleModalOpen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const controlsVisibleRef = useRef(true);
  controlsVisibleRef.current = controlsVisible;
  const tapInitialControlsVisibleRef = useRef<boolean | null>(null);
  const [interactionNonce, setInteractionNonce] = useState(0);
  const [localMyList, setLocalMyList] = useState(isInMyList);
  const [resolvedRelatedTitles, setResolvedRelatedTitles] = useState<
    RelatedMediaRecommendation[]
  >(() => relatedTitles);
  const [isLoadingRelated, setIsLoadingRelated] = useState(false);

  useEffect(() => {
    setResolvedRelatedTitles(relatedTitles);
    const controller = new AbortController();
    setIsLoadingRelated(true);
    void fetchRelatedAnimeRecommendations(title, relatedTitles, controller.signal)
      .then((items) => {
        if (!controller.signal.aborted && items.length > 0) {
          setResolvedRelatedTitles(items);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoadingRelated(false);
        }
      });
    return () => controller.abort();
  }, [title, relatedTitles]);
  const resolvedSubtitleSettings = useMemo(
    () => ({
      ...DEFAULT_SUBTITLE_SETTINGS,
      ...subtitleSettings,
      subtitlesEnabled: subtitlesOn,
      subtitleLanguage,
    }),
    [subtitleSettings, subtitlesOn, subtitleLanguage]
  );

  const totalSeconds =
    mediaDurationSeconds && mediaDurationSeconds > 0
      ? mediaDurationSeconds
      : fallbackTotalSeconds;
  totalSecondsRef.current = totalSeconds;

  useEffect(() => {
    const syncServerPrefs = () => {
      const ordered = getOrderedEnabledServers(preferredServer);
      setAvailableServers(ordered);
      if (ordered.length === 0) {
        clearServerWatchdog();
        if (streamAbortRef.current) {
          streamAbortRef.current.abort();
        }
        cleanupHls();
        destroyVideoElement(videoRef.current);
        destroyEmbedIframe(iframeRef.current);
        setIframeInstanceKey((k) => k + 1);
        setSelectedServer('');
        setStreamSources([]);
        setStreamSubtitles([]);
        setEmbedError(null);
        setStreamDebugInfo(null);
        setVideoReady(false);
        setIsLoadingEpisode(false);
        setIsPlaying(false);
      }
    };
    syncServerPrefs();
    window.addEventListener(SERVER_SETTINGS_EVENT, syncServerPrefs);
    return () => window.removeEventListener(SERVER_SETTINGS_EVENT, syncServerPrefs);
  }, [activeSheet, preferredServer]);

  useEffect(() => {
    setLocalMyList(isInMyList);
  }, [isInMyList]);

  useEffect(() => {
    setLocalAutoplay(autoplayNext);
  }, [autoplayNext]);

  useEffect(() => {
    setScreenSize(normalizeScreenRatio(defaultScreenSize));
  }, [defaultScreenSize]);

  useEffect(() => {
    if (!miniPlayerEnabled && isPiP) {
      setIsPiP(false);
      setIsPlaying(false);
      if (videoRef.current) {
        videoRef.current.pause();
      }
      if (typeof document !== 'undefined' && document.pictureInPictureElement) {
        void document.exitPictureInPicture?.().catch(() => {});
      }
    }
  }, [miniPlayerEnabled, isPiP]);

  useEffect(() => {
    triggerInterstitialAd('player');
  }, [episode.id]);

  useEffect(() => {
    markedWatchedRef.current = new Set(watchedEpisodeIds);
  }, [watchedEpisodeIds]);

  const [seekFeedback, setSeekFeedback] = useState<{
    side: 'left' | 'right';
    nonce: number;
  } | null>(null);

  const currentIdx = title.episodes.findIndex((ep) => ep.id === episode.id);
  const prevEpisode =
    currentIdx > 0 && title.episodes[currentIdx - 1] ? title.episodes[currentIdx - 1] : null;
  const { episode: nextEpisode, skippedFillersCount } = useMemo(
    () => getNextPlayableEpisode(title, episode.id, skipFillerEpisodes),
    [title, episode.id, skipFillerEpisodes]
  );

  const initialChunk = currentIdx >= 0 ? Math.floor(currentIdx / EPISODES_PER_PAGE) : 0;
  const [activeChunk, setActiveChunk] = useState(initialChunk);

  const activeServerConfig =
    availableServers.find((s) => s.id === selectedServer) ?? availableServers[0];

  const hasHindiDub = useMemo(
    () =>
      hasHindiDubSource(activeServerConfig, streamSources, episode, title) ||
      streamAudioTracks.some((t) => t.langCode === 'hi' || /hindi/i.test(t.label)) ||
      hlsAudioTracks.some((t) => t.langCode === 'hi' || /hindi/i.test(t.label)),
    [activeServerConfig, streamSources, episode, title, streamAudioTracks, hlsAudioTracks]
  );

  const resolvedAudioOptions = useMemo<HlsResolvedAudioOption[]>(() => {
    const out: HlsResolvedAudioOption[] = [];
    const seenLabels = new Set<string>();
    const pushOpt = (opt: HlsResolvedAudioOption) => {
      const key = opt.label.trim().toLowerCase();
      if (!key || seenLabels.has(key)) return;
      seenLabels.add(key);
      out.push(opt);
    };

    if (hlsAudioTracks.length > 0) {
      for (const t of hlsAudioTracks) {
        pushOpt(t);
      }
      if (streamAudioTracks.length > 0) {
        for (const s of streamAudioTracks) {
          pushOpt({
            id: s.id,
            subjectId: s.subjectId,
            label: s.label,
            langName: s.langName || s.label,
            langCode: s.langCode || 'und',
            isOriginal: Boolean(s.isOriginal),
          });
        }
      }
      if (hasHindiDub && !out.some((o) => o.langCode === 'hi' || /hindi/i.test(o.label))) {
        pushOpt({
          id: 'hi',
          label: 'Dub (Hindi)',
          langName: 'Hindi',
          langCode: 'hi',
          isOriginal: false,
        });
      }
      return out;
    }

    if (streamAudioTracks.length > 0) {
      for (const s of streamAudioTracks) {
        pushOpt({
          id: s.id,
          subjectId: s.subjectId,
          label: s.label,
          langName: s.langName || s.label,
          langCode: s.langCode || 'und',
          isOriginal: Boolean(s.isOriginal),
        });
      }
      if (hasHindiDub && !out.some((o) => o.langCode === 'hi' || /hindi/i.test(o.label))) {
        pushOpt({
          id: 'hi',
          label: 'Dub (Hindi)',
          langName: 'Hindi',
          langCode: 'hi',
          isOriginal: false,
        });
      }
      return out;
    }

    pushOpt({
      id: 'sub',
      label: 'Sub (Japanese)',
      langName: 'Japanese',
      langCode: 'ja',
      isOriginal: true,
    });
    if (!audioTracksVerified) {
      pushOpt({
        id: 'dub',
        label: 'Dub (English)',
        langName: 'English',
        langCode: 'en',
        isOriginal: false,
      });
    }
    if (hasHindiDub) {
      pushOpt({
        id: 'hi',
        label: 'Dub (Hindi)',
        langName: 'Hindi',
        langCode: 'hi',
        isOriginal: false,
      });
    }
    return out;
  }, [hlsAudioTracks, streamAudioTracks, hasHindiDub, audioTracksVerified]);

  const availableAudioTracks = useMemo<AudioTrackLabel[]>(
    () => resolvedAudioOptions.map((o) => o.label),
    [resolvedAudioOptions]
  );

  const activeStreamUrl = useMemo(() => {
    if (audioTrack === 'Dub (Hindi)' && hasHindiDub) {
      if (typeof episode.hindiUrl === 'string' && episode.hindiUrl.trim()) {
        return episode.hindiUrl.trim();
      }
      const hindiSource = streamSources.find(
        (src) =>
          src.isHindiDub ||
          /\b(hindi|hin|hi-in)\b|[?&](lang|audio)=hi\b/i.test(
            `${src.lang || ''} ${src.audio || ''} ${src.label || ''} ${src.url || ''}`
          )
      );
      if (hindiSource?.url) return hindiSource.url;
      if (typeof activeServerConfig?.hindiUrl === 'string' && activeServerConfig.hindiUrl.trim()) {
        return activeServerConfig.hindiUrl.trim();
      }
    }
    if (streamSources.length === 0) return '';
    if (quality === 'Auto') {
      return (
        streamSources.find((src) => src.quality === '1080p')?.url ??
        streamSources.find((src) => src.quality === '720p')?.url ??
        streamSources[0]?.url ??
        ''
      );
    }
    const exactMatch = streamSources.find((src) => src.quality === quality);
    return exactMatch?.url ?? streamSources[0]?.url ?? '';
  }, [
    streamSources,
    quality,
    audioTrack,
    hasHindiDub,
    episode.hindiUrl,
    activeServerConfig?.hindiUrl,
  ]);

  const isEmbedStream = isEmbedVideoUrl(activeStreamUrl);
  const isHlsSource = !isEmbedStream && isHlsStreamUrl(activeStreamUrl);
  const usesHlsJs = isHlsSource && Hls.isSupported();
  const activeIframeConfig = useMemo(
    () => getServerIframeConfig(activeServerConfig ?? selectedServer, activeStreamUrl),
    [activeServerConfig, selectedServer, activeStreamUrl]
  );
  const activeIframeTypeRef = useRef(activeIframeConfig.type);
  activeIframeTypeRef.current = activeIframeConfig.type;
  const aniPmQualitiesRef = useRef<number[]>([]);
  const aniPmReadyRef = useRef<boolean>(false);
  const aniPmAppliedQualityRef = useRef<string | null>(null);
  const embedReqIdRef = useRef<number>(0);

  const openSubAttemptKeyRef = useRef<string>('');
  const streamSubtitlesRef = useRef<StreamSubtitle[]>(streamSubtitles);
  streamSubtitlesRef.current = streamSubtitles;

  const activeSubtitleTrackUrl = useMemo(() => {
    const pref = String(subtitleLanguage || 'English');
    if (streamSubtitles.length > 0) {
      const matched = pickBestSubtitleTrackForLanguage(streamSubtitles, pref);
      if (matched?.url) return ensureHttpsOrProxiedStreamUrl(matched.url, 'sub');
    }
    return '';
  }, [streamSubtitles, subtitleLanguage]);

  const playbackOptionsRef = useRef({
    autoPlay: playWhenOpened,
    autoSkipIntro,
    autoplayNext: localAutoplay,
    preferredQuality: quality,
    playbackSpeed,
    bufferSize,
    subtitlesEnabled: subtitlesOn,
    subtitleLanguage,
    subtitleSize: resolvedSubtitleSettings.subtitleSize,
    subtitleTextColor: resolvedSubtitleSettings.subtitleTextColor,
    subtitleBgOpacity: resolvedSubtitleSettings.subtitleBgOpacity,
    subtitleDelaySeconds: subDelay,
    audioDelaySeconds: audioDelay,
    subtitleFontSize: resolvedSubtitleSettings.subtitleFontSize,
    title: title.title,
    englishTitle: title.englishTitle,
    origin: title.countryOfOrigin,
    category: title.category,
    preferredAudioLanguage: preferredAudioLanguage as string | undefined,
    audioTrackId: undefined as string | undefined,
    audioName: undefined as string | undefined,
  });
  playbackOptionsRef.current = {
    ...playbackOptionsRef.current,
    autoPlay: playWhenOpened,
    autoSkipIntro,
    autoplayNext: localAutoplay,
    preferredQuality: quality,
    playbackSpeed,
    bufferSize,
    subtitlesEnabled: subtitlesOn,
    subtitleLanguage,
    subtitleSize: resolvedSubtitleSettings.subtitleSize,
    subtitleTextColor: resolvedSubtitleSettings.subtitleTextColor,
    subtitleBgOpacity: resolvedSubtitleSettings.subtitleBgOpacity,
    subtitleDelaySeconds: subDelay,
    audioDelaySeconds: audioDelay,
    subtitleFontSize: resolvedSubtitleSettings.subtitleFontSize,
    title: title.title,
    englishTitle: title.englishTitle,
    origin: title.countryOfOrigin,
    category: title.category,
    preferredAudioLanguage,
  };

  const postEmbedCommand = useCallback(
    (command: string, value?: unknown) => {
      const win = iframeRef.current?.contentWindow;
      if (!win) return;
      const iframeType = activeIframeTypeRef.current;
      const reqId = `burg-${++embedReqIdRef.current}`;

      if (iframeType === 'anipm') {
        const anipmCmds: Record<string, unknown>[] = [];
        if (command === 'speed') {
          const rate = Number(value);
          if (Number.isFinite(rate) && rate >= 0.25 && rate <= 4) {
            anipmCmds.push({
              ns: 'anipm.player',
              v: 1,
              id: reqId,
              cmd: 'setPlaybackRate',
              args: { rate },
            });
          }
        } else if (command === 'quality') {
          const available = aniPmQualitiesRef.current;
          const requestedStr = String(value || '1080p');
          let targetHeight: number;
          if (requestedStr === 'Highest' || requestedStr === 'Auto') {
            targetHeight = available.length > 0 ? Math.max(...available) : 1080;
          } else {
            const parsed = parseInt(requestedStr, 10) || 1080;
            if (available.length > 0 && !available.includes(parsed)) {
              targetHeight = available.reduce((best, h) =>
                Math.abs(h - parsed) < Math.abs(best - parsed) ? h : best
              , available[0]);
            } else {
              targetHeight = parsed;
            }
          }
          if (available.length === 0 || available.includes(targetHeight)) {
            anipmCmds.push({
              ns: 'anipm.player',
              v: 1,
              id: reqId,
              cmd: 'setQuality',
              args: { height: targetHeight },
            });
          }
        } else if (command === 'subtitle') {
          const cfg =
            typeof value === 'object' && value
              ? (value as { enabled?: boolean; language?: string })
              : { enabled: Boolean(value), language: 'English' };
          const enabled = cfg.enabled !== false;
          const label = String(cfg.language || 'English');
          const lower = label.toLowerCase();
          const language = lower.startsWith('ja')
            ? 'ja'
            : lower.startsWith('hi')
              ? 'hi'
              : lower.startsWith('es')
                ? 'es'
                : 'en';
          anipmCmds.push({
            ns: 'anipm.player',
            v: 1,
            id: reqId,
            cmd: 'setSubtitles',
            args: enabled ? { enabled: true, label, language } : { enabled: false },
          });
        } else if (command === 'audio') {
          const lang = String(value || '').toLowerCase().includes('dub') ? 'dub' : 'sub';
          anipmCmds.push({
            ns: 'anipm.player',
            v: 1,
            id: reqId,
            cmd: 'setLanguage',
            args: { lang },
          });
        } else if (command === 'autoSkip') {
          anipmCmds.push({
            ns: 'anipm.player',
            v: 1,
            id: reqId,
            cmd: 'setAutoSkip',
            args: { on: Boolean(value) },
          });
        } else if (command === 'autoNext') {
          anipmCmds.push({
            ns: 'anipm.player',
            v: 1,
            id: reqId,
            cmd: 'setAutoNext',
            args: { on: Boolean(value) },
          });
        } else if (command === 'seek') {
          anipmCmds.push({
            ns: 'anipm.player',
            v: 1,
            id: reqId,
            cmd: 'seek',
            args: { seconds: Math.max(0, Number(value) || 0) },
          });
        } else if (command === 'play' || command === 'pause') {
          anipmCmds.push({
            ns: 'anipm.player',
            v: 1,
            id: reqId,
            cmd: command,
            args: {},
          });
        } else if (command === 'volume') {
          const vol = Math.max(0, Math.min(1, Number(value) || 0));
          anipmCmds.push({
            ns: 'anipm.player',
            v: 1,
            id: reqId,
            cmd: 'setVolume',
            args: { volume: vol, muted: vol <= 0.001 },
          });
        }
        for (const msg of anipmCmds) {
          try {
            win.postMessage(msg, '*');
          } catch {
            // Ignore cross-origin postMessage restrictions
          }
        }
        return;
      }

      const payloads: Record<string, unknown>[] = [];
      if (iframeType === 'animeembed') {
        if (command === 'seek') {
          payloads.push({
            channel: 'animeembed',
            version: 1,
            requestId: reqId,
            command: 'seek',
            data: { time: Math.max(0, Number(value) || 0) },
          });
        } else if (command === 'play' || command === 'pause') {
          payloads.push({
            channel: 'animeembed',
            version: 1,
            requestId: reqId,
            command,
          });
        } else if (command === 'volume') {
          const vol = Math.max(0, Math.min(1, Number(value) || 0));
          payloads.push(
            {
              channel: 'animeembed',
              version: 1,
              requestId: `${reqId}-v`,
              command: 'setVolume',
              data: { volume: vol },
            },
            {
              channel: 'animeembed',
              version: 1,
              requestId: `${reqId}-m`,
              command: 'setMuted',
              data: { muted: vol <= 0.001 },
            }
          );
        }
      } else {
        if (command === 'speed') {
          payloads.push(
            { type: 'setPlaybackRate', rate: value, speed: value },
            { event: 'playbackRate', value },
            { action: 'speed', playbackRate: value }
          );
        } else if (command === 'quality') {
          payloads.push(
            { type: 'setQuality', quality: value },
            { event: 'quality', value },
            { action: 'quality', quality: value }
          );
        } else if (command === 'seek') {
          payloads.push(
            { type: 'seek', time: value, currentTime: value },
            { event: 'seek', value },
            { action: 'seek', seconds: value }
          );
        } else if (command === 'play' || command === 'pause') {
          payloads.push({ type: command }, { event: command }, { action: command });
        } else if (command === 'volume') {
          const vol = Math.max(0, Math.min(1, Number(value) || 0));
          payloads.push({ type: 'setVolume', volume: vol });
        } else if (command === 'subtitle') {
          payloads.push(
            { type: 'setSubtitle', ...(typeof value === 'object' && value ? value : { value }) },
            { event: 'subtitle', value }
          );
        } else if (command === 'subtitleDelay') {
          payloads.push(
            { type: 'setSubtitleDelay', delay: value, seconds: value },
            { event: 'subtitleDelay', value }
          );
        } else if (command === 'audioDelay') {
          payloads.push(
            { type: 'setAudioDelay', delay: value, seconds: value },
            { event: 'audioDelay', value }
          );
        }
      }
      for (const msg of payloads) {
        try {
          win.postMessage(msg, '*');
        } catch {
          // Ignore cross-origin postMessage restrictions
        }
      }
    },
    []
  );

  latestProgressRef.current = {
    episodeId: episode.id,
    watchedSeconds: currentSeconds,
    totalSeconds,
  };

  const showServerNotice = useCallback((msg: string) => {
    setServerToast(msg);
    setServerToastVisible(false);
    if (serverToastTimerRef.current) {
      window.clearTimeout(serverToastTimerRef.current);
    }
    if (serverToastFadeTimerRef.current) {
      window.clearTimeout(serverToastFadeTimerRef.current);
    }
    serverToastFadeTimerRef.current = window.setTimeout(() => {
      setServerToastVisible(true);
    }, 10);
    serverToastTimerRef.current = window.setTimeout(() => {
      setServerToastVisible(false);
      serverToastFadeTimerRef.current = window.setTimeout(() => {
        setServerToast(null);
      }, 300);
    }, 2000);
  }, []);

  const clearServerWatchdog = useCallback(() => {
    if (serverWatchdogTimerRef.current) {
      window.clearTimeout(serverWatchdogTimerRef.current);
      serverWatchdogTimerRef.current = null;
    }
  }, []);

  const clearEmbedLoadTimers = useCallback(() => {
    if (embedLoadDelayTimerRef.current) {
      window.clearTimeout(embedLoadDelayTimerRef.current);
      embedLoadDelayTimerRef.current = null;
    }
    if (embedMaxWaitTimerRef.current) {
      window.clearTimeout(embedMaxWaitTimerRef.current);
      embedMaxWaitTimerRef.current = null;
    }
  }, []);

  const syncAllSettingsToEmbed = useCallback(
    (includeQuality = false) => {
      const opts = playbackOptionsRef.current;
      postEmbedCommand('speed', opts.playbackSpeed);
      postEmbedCommand('subtitle', {
        enabled: opts.subtitlesEnabled,
        language: opts.subtitleLanguage,
      });
      postEmbedCommand('autoSkip', opts.autoSkipIntro);
      postEmbedCommand('autoNext', opts.autoplayNext);
      if (includeQuality && aniPmQualitiesRef.current.length > 0) {
        postEmbedCommand('quality', opts.preferredQuality);
        aniPmAppliedQualityRef.current = String(opts.preferredQuality);
      }
    },
    [postEmbedCommand]
  );

  const finishEmbedLoadWithDelay = useCallback(() => {
    const activeReqId = loadRequestIdRef.current;
    clearServerWatchdog();
    if (embedMaxWaitTimerRef.current) {
      window.clearTimeout(embedMaxWaitTimerRef.current);
      embedMaxWaitTimerRef.current = null;
    }
    setVideoReady(true);
    if (embedLoadDelayTimerRef.current) {
      window.clearTimeout(embedLoadDelayTimerRef.current);
    }
    // Slight 500ms delay after iframe onLoad so the initial black video frame is masked
    embedLoadDelayTimerRef.current = window.setTimeout(() => {
      embedLoadDelayTimerRef.current = null;
      if (loadRequestIdRef.current !== activeReqId) return;
      setIsLoadingEpisode(false);
      syncAllSettingsToEmbed(true);
    }, 500);
  }, [clearServerWatchdog, syncAllSettingsToEmbed]);

  const loadPlaybackServer = useCallback(
    async (
      serverId: ServerId,
      resumeSeconds: number,
      shouldResumePlay: boolean,
      forceEmbedReload = false
    ) => {
      if (reloadTimerRef.current) {
        window.clearTimeout(reloadTimerRef.current);
        reloadTimerRef.current = null;
      }
      clearServerWatchdog();
      clearEmbedLoadTimers();
      if (streamAbortRef.current) {
        streamAbortRef.current.abort();
      }
      const controller = new AbortController();
      streamAbortRef.current = controller;
      const requestId = ++loadRequestIdRef.current;

      const enabledServers = getOrderedEnabledServers(preferredServer);
      setAvailableServers(enabledServers);
      const targetServer =
        enabledServers.find((s) => s.id === serverId) ?? enabledServers[0];

      const isKnownEmbed = targetServer
        ? isEmbedVideoUrl(targetServer.link || targetServer.videoUrl)
        : false;
      const isSameEmbedServer =
        !forceEmbedReload &&
        Boolean(targetServer) &&
        isKnownEmbed &&
        prevLoadedServerRef.current === targetServer?.id;

      setEmbedError(null);
      setStreamDebugInfo(null);
      openSubAttemptKeyRef.current = '';

      if (!targetServer) {
        cleanupHls();
        destroyVideoElement(videoRef.current);
        destroyEmbedIframe(iframeRef.current);
        setIframeInstanceKey((k) => k + 1);
        prevLoadedServerRef.current = '';
        setSelectedServer('');
        setStreamSources([]);
        setStreamSubtitles([]);
        setStreamIntro(null);
        setStreamOutro(null);
        setVideoReady(false);
        setMediaDurationSeconds(null);
        setIsLoadingEpisode(false);
        setIsPlaying(false);
        return;
      }

      if (!isSameEmbedServer) {
        // Destroy old <video> and old <iframe> completely when switching servers or applying new settings
        aniPmQualitiesRef.current = [];
        aniPmReadyRef.current = false;
        aniPmAppliedQualityRef.current = null;
        cleanupHls();
        destroyVideoElement(videoRef.current);
        destroyEmbedIframe(iframeRef.current);
        setIframeInstanceKey((k) => k + 1);
        setStreamSources([]);
        setStreamSubtitles([]);
        setStreamIntro(null);
        setStreamOutro(null);
        setStreamAudioTracks([]);
        setHlsAudioTracks([]);
        setAudioTracksVerified(false);
        setParsedSubtitleCues([]);
        lastLiveCueRef.current = '';
        setLiveSubtitleCueText('');
        setNativeTrackCueText('');
      } else {
        // Same embed server across episode switches: keep iframe mounted & swap src directly
        aniPmQualitiesRef.current = [];
        aniPmAppliedQualityRef.current = null;
        cleanupHls();
        destroyVideoElement(videoRef.current);
        setStreamIntro(null);
        setStreamOutro(null);
        setParsedSubtitleCues([]);
        lastLiveCueRef.current = '';
        setLiveSubtitleCueText('');
        setNativeTrackCueText('');
      }

      playbackOptionsRef.current.audioTrackId = undefined;
      playbackOptionsRef.current.audioName = undefined;

      prevLoadedServerRef.current = targetServer.id;
      resumeAtSecondsRef.current = Math.max(0, resumeSeconds);
      shouldPlayOnReadyRef.current = shouldResumePlay;
      setSelectedServer(targetServer.id);
      saveServerId(targetServer.id);
      setVideoReady(false);
      setIsBuffering(false);
      setMediaDurationSeconds(null);
      setIsLoadingEpisode(true);

      const triggerFallback = (
        errorReason?: string,
        debugInfo?: { status?: string | number; url?: string } | null
      ) => {
        if (loadRequestIdRef.current !== requestId) return;
        // Never silently hijack a server manually chosen by the user
        if (manualServerSelectedRef.current) {
          clearServerWatchdog();
          clearEmbedLoadTimers();
          setIsLoadingEpisode(false);
          setIsPlaying(false);
          setStreamDebugInfo(debugInfo ?? null);
          setEmbedError(
            errorReason ||
              `${getServerShortName(targetServer.id)} stream is unavailable for this episode. Try another server or retry.`
          );
          return;
        }
        const currentPool = getOrderedEnabledServers(preferredServer);
        const idx = currentPool.findIndex((s) => s.id === targetServer.id);
        const nextServer =
          idx >= 0 && idx + 1 < currentPool.length ? currentPool[idx + 1] : null;
        if (!nextServer) {
          clearServerWatchdog();
          clearEmbedLoadTimers();
          setIsLoadingEpisode(false);
          setIsPlaying(false);
          setStreamDebugInfo(debugInfo ?? null);
          setEmbedError(errorReason || `${getServerShortName(targetServer.id)} failed.`);
          showServerNotice(`${getServerShortName(targetServer.id)} failed. Please retry.`);
          return;
        }
        showServerNotice(
          `${getServerShortName(targetServer.id)} failed, trying ${getServerShortName(nextServer.id)}...`
        );
        void loadPlaybackServer(
          nextServer.id,
          resumeAtSecondsRef.current,
          shouldPlayOnReadyRef.current
        );
      };

      // Watchdog applies to all direct/API streams including AniPM HLS resolution
      if (!isKnownEmbed) {
        serverWatchdogTimerRef.current = window.setTimeout(() => {
          controller.abort();
          triggerFallback('Stream request timed out after 18s', {
            status: 'TIMEOUT',
            url: targetServer.watchRoute || targetServer.id,
          });
        }, 18500);
      }

      try {
        const result = await getEpisodeVideo(
          title.id,
          episode.number,
          targetServer.id,
          controller.signal,
          episode.id,
          audioLangRef.current,
          resumeSeconds,
          playbackOptionsRef.current
        );
        if (controller.signal.aborted || loadRequestIdRef.current !== requestId) {
          return;
        }
        const verifiedTracks = Array.isArray(result.audioTracks) ? result.audioTracks : [];
        setHlsAudioTracks([]);
        setStreamAudioTracks(verifiedTracks);
        setAudioTracksVerified(verifiedTracks.length > 0);

        if (verifiedTracks.length > 0) {
          const matchesCurrent = verifiedTracks.some(
            (t) =>
              t.label.toLowerCase() === audioTrack.toLowerCase() ||
              (playbackOptionsRef.current.audioTrackId &&
                t.id === playbackOptionsRef.current.audioTrackId)
          );
          if (result.audioModeFallback === 'sub') {
            const subItem =
              result.activeAudio ||
              verifiedTracks.find((t) => t.langCode === 'ja' || t.isOriginal) ||
              verifiedTracks[0];
            if (subItem?.label) {
              audioLangRef.current = 'sub';
              setAudioTrack(subItem.label);
              playbackOptionsRef.current.audioTrackId = subItem.id;
              playbackOptionsRef.current.audioName = subItem.label;
              showServerNotice(
                `English Dub not available for EP ${episode.number} · playing ${subItem.label}`
              );
            }
          } else if (!matchesCurrent && result.activeAudio?.label) {
            setAudioTrack(result.activeAudio.label);
            playbackOptionsRef.current.audioTrackId = result.activeAudio.id;
            playbackOptionsRef.current.audioName = result.activeAudio.label;
          }
        }
        if (
          verifiedTracks.length < 2 ||
          result.sources.some((s) => isEmbedVideoUrl(s.url))
        ) {
          void fetchEpisodeAudioAvailability(
            title.id,
            episode.number,
            targetServer.id,
            playbackOptionsRef.current,
            controller.signal
          ).then((avail) => {
            if (controller.signal.aborted || loadRequestIdRef.current !== requestId) return;
            if (avail.verified && avail.audioTracks.length > 0) {
              setStreamAudioTracks((prev) =>
                avail.audioTracks.length >= prev.length ? avail.audioTracks : prev
              );
              setAudioTracksVerified(true);
              const stillAvailable = avail.audioTracks.some(
                (t) => t.label.toLowerCase() === audioTrack.toLowerCase()
              );
              if (!stillAvailable && avail.audioTracks[0]?.label) {
                audioLangRef.current = avail.audioTracks[0].langCode === 'ja' ? 'sub' : 'dub';
                setAudioTrack(avail.audioTracks[0].label);
              }
            }
          });
        }

        const epCacheKey = `${targetServer.id}::${title.id}::${episode.number}`;
        const realSubs = (result.subtitles || []).filter(
          (s) => s?.url && !String(s.url).includes('/api/subtitles.vtt')
        );
        const targetSubLang = String(
          playbackOptionsRef.current.subtitleLanguage || 'English'
        );
        const hasRequestedLang = Boolean(
          pickBestSubtitleTrackForLanguage(realSubs, targetSubLang)
        );
        const mergeSubLists = (
          primary: StreamSubtitle[],
          extra: StreamSubtitle[]
        ): StreamSubtitle[] => {
          const seenUrls = new Set<string>();
          const out: StreamSubtitle[] = [];
          for (const item of [...primary, ...extra]) {
            if (!item?.url || seenUrls.has(item.url)) continue;
            seenUrls.add(item.url);
            out.push(item);
          }
          return out;
        };

        if (realSubs.length > 0 && hasRequestedLang) {
          sharedSubtitlesByEpisodeRef.current.set(epCacheKey, realSubs);
          setStreamSubtitles(result.subtitles);
        } else {
          const cachedShared = sharedSubtitlesByEpisodeRef.current.get(epCacheKey);
          if (
            cachedShared &&
            cachedShared.length > 0 &&
            cachedShared.some((s) =>
              String(s.lang || '').toLowerCase().includes(targetSubLang)
            )
          ) {
            const merged = mergeSubLists(realSubs, cachedShared);
            setStreamSubtitles(merged.length > 0 ? merged : cachedShared);
          } else {
            const initialMerged = mergeSubLists(
              realSubs.length > 0 ? realSubs : result.subtitles || [],
              cachedShared || []
            );
            setStreamSubtitles(initialMerged);
            // If this source had no subtitles in the requested language, query OpenSubtitles only (never mix another video provider's timed captions)
            if (realSubs.length === 0 || !hasRequestedLang) {
              void getSharedSubtitles(
                title.id,
                episode.number,
                {
                  title: title.title,
                  englishTitle: title.englishTitle,
                  origin: title.countryOfOrigin,
                  subLang: playbackOptionsRef.current.subtitleLanguage || 'English',
                  openSubtitlesOnly: true,
                },
                controller.signal
              ).then((harvested) => {
                if (
                  controller.signal.aborted ||
                  loadRequestIdRef.current !== requestId ||
                  harvested.length === 0
                ) {
                  return;
                }
                const merged = mergeSubLists(realSubs, harvested);
                sharedSubtitlesByEpisodeRef.current.set(epCacheKey, merged);
                setStreamSubtitles(merged);
              });
            }
          }
        }

        const validIntro =
          result.intro &&
          Number.isFinite(result.intro.start) &&
          Number.isFinite(result.intro.end) &&
          result.intro.end > result.intro.start + 5
            ? { start: Math.max(0, result.intro.start), end: result.intro.end }
            : null;
        const validOutro =
          result.outro &&
          Number.isFinite(result.outro.start) &&
          Number.isFinite(result.outro.end) &&
          result.outro.end > result.outro.start + 5
            ? { start: Math.max(0, result.outro.start), end: result.outro.end }
            : null;
        setStreamIntro(validIntro);
        setStreamOutro(validOutro);
        setStreamSources(result.sources);
        if (result.sources.some((s) => isEmbedVideoUrl(s.url))) {
          clearServerWatchdog();
          // Safety cap if an embed iframe never fires onLoad
          embedMaxWaitTimerRef.current = window.setTimeout(() => {
            if (loadRequestIdRef.current !== requestId) return;
            setVideoReady(true);
            setIsLoadingEpisode(false);
          }, 5000);
        }
      } catch (err) {
        if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        clearServerWatchdog();
        clearEmbedLoadTimers();
        const errMessage = err instanceof Error ? err.message : String(err || 'Stream failed');
        const debugInfo = extractErrorDebugInfo(err, targetServer.watchRoute);
        triggerFallback(errMessage, debugInfo);
      }
    },
    [
      title.id,
      title.title,
      title.englishTitle,
      title.countryOfOrigin,
      episode.number,
      episode.id,
      preferredServer,
      clearServerWatchdog,
      clearEmbedLoadTimers,
      showServerNotice,
    ]
  );

  const handleReloadCurrent = useCallback(() => {
    const activeTarget = selectedServer || availableServers[0]?.id;
    if (!activeTarget) {
      showServerNotice('No playback servers available. Check Settings → Servers.');
      return;
    }
    if (reloadTimerRef.current) {
      window.clearTimeout(reloadTimerRef.current);
      reloadTimerRef.current = null;
    }
    clearServerWatchdog();
    clearEmbedLoadTimers();
    setEmbedError(null);
    setStreamDebugInfo(null);
    setVideoReady(false);
    setIsLoadingEpisode(true);
    showServerNotice(`Reloading EP ${episode.number}...`);

    const exactTime = videoRef.current?.currentTime ?? currentSeconds;
    const oldSrc = activeStreamUrl;

    if (isEmbedStream && iframeRef.current) {
      // Clear src briefly, then restore/re-mount after 100ms so player refreshes cleanly
      try {
        iframeRef.current.src = '';
      } catch {
        // Ignore cross-origin iframe reset restrictions
      }
      reloadTimerRef.current = window.setTimeout(() => {
        reloadTimerRef.current = null;
        setIframeInstanceKey((k) => k + 1);
        if (oldSrc && iframeRef.current) {
          try {
            iframeRef.current.src = oldSrc;
          } catch {
            // Fall through to full server reload
          }
        }
        embedMaxWaitTimerRef.current = window.setTimeout(() => {
          setVideoReady(true);
          setIsLoadingEpisode(false);
        }, 5000);
      }, 100);
      return;
    }

    prevLoadedServerRef.current = '';
    reloadTimerRef.current = window.setTimeout(() => {
      reloadTimerRef.current = null;
      void loadPlaybackServer(activeTarget, exactTime, true);
    }, 100);
  }, [
    selectedServer,
    availableServers,
    episode.number,
    currentSeconds,
    activeStreamUrl,
    isEmbedStream,
    clearServerWatchdog,
    clearEmbedLoadTimers,
    loadPlaybackServer,
    showServerNotice,
  ]);

  const handleManualServerSwitch = (serverId: ServerId) => {
    setActiveSheet(null);
    const target = availableServers.find((s) => s.id === serverId) ?? availableServers[0];
    if (!target) {
      showServerNotice('No playback servers available. Check Settings → Servers.');
      return;
    }
    if (target.id === selectedServer && !isLoadingEpisode && videoReady && !embedError) {
      return;
    }
    manualServerSelectedRef.current = true;
    const exactTime = videoRef.current?.currentTime ?? currentSeconds;
    changeServer(target.id, {
      animeId: title.id,
      episodeNumber: episode.number,
      startSeconds: exactTime,
      skipDomUpdate: true,
      playbackOptions: playbackOptionsRef.current,
    });
    showServerNotice(`Switched to ${target.name}`);
    void loadPlaybackServer(target.id, exactTime, true, true);
  };

  const applyHlsQualityLevel = useCallback(
    (hlsInstance: Hls | null, targetQuality: QualityOption) => {
      if (!hlsInstance || !Array.isArray(hlsInstance.levels) || hlsInstance.levels.length === 0) {
        return;
      }
      if (targetQuality === 'Auto') {
        hlsInstance.currentLevel = -1;
        hlsInstance.nextLevel = -1;
        hlsInstance.loadLevel = -1;
        return;
      }
      const targetHeight =
        targetQuality === '480p' ? 480 : targetQuality === '720p' ? 720 : 1080;
      let bestIndex = 0;
      let bestDiff = Number.POSITIVE_INFINITY;
      hlsInstance.levels.forEach((lvl, idx) => {
        const h = Number(lvl?.height) || 0;
        const diff = h > 0 ? Math.abs(h - targetHeight) : 9999;
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIndex = idx;
        }
      });
      hlsInstance.currentLevel = bestIndex;
      hlsInstance.nextLevel = bestIndex;
      hlsInstance.loadLevel = bestIndex;
    },
    []
  );

  const applyHlsAudioTrack = useCallback(
    (hlsInstance: Hls | null, lang: 'sub' | 'dub', preferredLabel?: string) => {
      if (
        !hlsInstance ||
        !Array.isArray(hlsInstance.audioTracks) ||
        hlsInstance.audioTracks.length <= 1
      ) {
        return;
      }
      const tracks = hlsInstance.audioTracks;
      let matchIdx = -1;
      if (preferredLabel) {
        const cleanPref = preferredLabel.toLowerCase().replace(/\s+audio$/i, '').trim();
        matchIdx = tracks.findIndex((t, idx) => {
          const mapped = mapHlsTrackToAudioOption(t, idx);
          if (mapped.label.toLowerCase() === preferredLabel.toLowerCase()) return true;
          const meta = `${t?.lang || ''} ${t?.name || ''}`.toLowerCase();
          return cleanPref.length >= 2 && meta.includes(cleanPref);
        });
      }
      if (matchIdx < 0) {
        matchIdx = tracks.findIndex((t) => {
          const meta = `${t?.lang || ''} ${t?.name || ''}`.toLowerCase();
          if (lang === 'dub') {
            return /\b(eng|en|english|dub)\b/.test(meta);
          }
          return /\b(jpn|ja|jp|japanese|native|original|sub)\b/.test(meta);
        });
      }
      if (matchIdx >= 0 && hlsInstance.audioTrack !== matchIdx) {
        hlsInstance.audioTrack = matchIdx;
      }
    },
    []
  );

  const handleQualitySwitch = (nextQuality: QualityOption) => {
    triggerHaptic('light');
    if (nextQuality !== '360p') {
      onUpdatePlayerSettings?.({ defaultPlayerQuality: nextQuality });
    }
    playbackOptionsRef.current.preferredQuality = nextQuality;
    const exactTime = videoRef.current?.currentTime ?? currentSeconds;
    changeQuality(nextQuality, {
      animeId: title.id,
      episodeNumber: episode.number,
      startSeconds: exactTime,
      skipDomUpdate: true,
      playbackOptions: playbackOptionsRef.current,
    });
    setActiveSheet(null);
    if (nextQuality === quality) {
      applyHlsQualityLevel(hlsRef.current, nextQuality);
      return;
    }

    setQuality(nextQuality);

    if (activeIframeTypeRef.current === 'anipm') {
      aniPmAppliedQualityRef.current = nextQuality;
      postEmbedCommand('quality', nextQuality);
      showServerNotice(`Quality set to ${nextQuality}`);
      return;
    }

    if (isEmbedStream) {
      postEmbedCommand('quality', nextQuality);
      showServerNotice(`Quality preference set to ${nextQuality}`);
      return;
    }

    applyHlsQualityLevel(hlsRef.current, nextQuality);

    const nextSource =
      nextQuality === 'Auto'
        ? streamSources.find((s) => s.quality === '1080p') ?? streamSources[0]
        : streamSources.find((s) => s.quality === nextQuality);
    if (nextSource && nextSource.url !== activeStreamUrl) {
      resumeAtSecondsRef.current = exactTime;
      shouldPlayOnReadyRef.current = isPlaying;
      setVideoReady(false);
      setIsLoadingEpisode(true);
    }
    showServerNotice(`Quality switched to ${nextQuality}`);
  };

  const handleVideoLoadedMetadata = () => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    if (Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
      setMediaDurationSeconds(videoEl.duration);
    }
    const maxSeek =
      Number.isFinite(videoEl.duration) && videoEl.duration > 1
        ? Math.max(0, videoEl.duration - 0.5)
        : totalSeconds;
    const targetResume = resumeAtSecondsRef.current;
    if (targetResume > 0.5) {
      const clampedResume = Math.min(targetResume, maxSeek);
      try {
        videoEl.currentTime = clampedResume;
      } catch {
        // Ignore seek error before frame buffer is ready
      }
      setCurrentSeconds(clampedResume);
    }
    videoEl.defaultPlaybackRate = 1;
    videoEl.playbackRate = Number.isFinite(playbackSpeed) ? playbackSpeed : 1;
  };

  const handleVideoCanPlay = () => {
    clearServerWatchdog();
    setVideoReady(true);
    setIsLoadingEpisode(false);
    setIsBuffering(false);
    const videoEl = videoRef.current;
    if (!videoEl) return;
    const targetResume = resumeAtSecondsRef.current;
    if (targetResume > 0.5) {
      const maxSeek =
        Number.isFinite(videoEl.duration) && videoEl.duration > 1
          ? Math.max(0, videoEl.duration - 0.5)
          : totalSeconds;
      const clampedResume = Math.min(targetResume, maxSeek);
      if (Math.abs((videoEl.currentTime || 0) - clampedResume) > 1.5) {
        try {
          videoEl.currentTime = clampedResume;
        } catch {
          // Ignore seek errors on streaming buffers
        }
      }
      setCurrentSeconds(clampedResume);
      resumeAtSecondsRef.current = 0;
    }
    videoEl.defaultPlaybackRate = 1;
    videoEl.playbackRate = Number.isFinite(playbackSpeed) ? playbackSpeed : 1;
    if (shouldPlayOnReadyRef.current) {
      if (audioCtxRef.current?.state === 'suspended') {
        void audioCtxRef.current.resume().catch(() => {});
      }
      videoEl
        .play()
        .then(() => {
          setIsPlaying(true);
        })
        .catch(() => {
          setIsPlaying(false);
        });
    } else {
      videoEl.pause();
      setIsPlaying(false);
    }
  };

  const syncLiveSubtitleForTime = useCallback(
    (mediaTime: number) => {
      if (!subtitlesOn) {
        if (lastLiveCueRef.current !== '') {
          lastLiveCueRef.current = '';
          setLiveSubtitleCueText('');
        }
        return;
      }
      if (parsedSubtitleCues.length === 0) {
        if (lastLiveCueRef.current !== '') {
          lastLiveCueRef.current = '';
          setLiveSubtitleCueText('');
        }
        // Fallback poll active native TextTrack cues in case browser skipped cuechange after seek/stall
        const videoEl = videoRef.current;
        if (videoEl?.textTracks && !isEmbedStream) {
          const texts: string[] = [];
          for (let tIdx = 0; tIdx < videoEl.textTracks.length; tIdx += 1) {
            const tr = videoEl.textTracks[tIdx];
            if (tr.mode === 'disabled' || !tr.activeCues) continue;
            for (let i = 0; i < tr.activeCues.length; i += 1) {
              const cue = tr.activeCues[i] as VTTCue;
              if (cue?.text) texts.push(cue.text);
            }
          }
          const joined = texts.join('\n').trim();
          setNativeTrackCueText((prev) => (prev === joined ? prev : joined));
        }
        return;
      }
      const effectiveAudioDelay = !isEmbedStream ? appliedAudioDelayRef.current : 0;
      const syncedTime = mediaTime - subDelay - effectiveAudioDelay;
      const nextCue = findCueTextAtTime(parsedSubtitleCues, syncedTime);
      if (nextCue !== lastLiveCueRef.current) {
        lastLiveCueRef.current = nextCue;
        setLiveSubtitleCueText(nextCue);
      }
    },
    [subtitlesOn, parsedSubtitleCues, subDelay, isEmbedStream]
  );

  const handleVideoTimeUpdate = () => {
    const videoEl = videoRef.current;
    if (!videoEl || scrubSeconds !== null) return;
    const nextSec = Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : 0;
    liveSecondsRef.current = nextSec;
    syncLiveSubtitleForTime(nextSec);

    const denom = Math.max(1, totalSecondsRef.current);
    const pct = Math.min(100, Math.max(0, (nextSec / denom) * 100));
    if (progressFillRef.current) {
      progressFillRef.current.style.width = `${pct}%`;
    }

    const wholeSec = Math.floor(nextSec);
    if (wholeSec !== lastUiSecondRef.current) {
      lastUiSecondRef.current = wholeSec;
      setCurrentSeconds(nextSec);
    }
  };

  const handleVideoProgress = () => {
    const videoEl = videoRef.current;
    if (!videoEl || !bufferedFillRef.current) return;
    try {
      if (videoEl.buffered && videoEl.buffered.length > 0) {
        const cur = videoEl.currentTime || 0;
        let bufferedEnd = 0;
        for (let i = 0; i < videoEl.buffered.length; i += 1) {
          const start = videoEl.buffered.start(i);
          const end = videoEl.buffered.end(i);
          if (cur >= start - 1 && end > bufferedEnd) {
            bufferedEnd = end;
          }
        }
        if (bufferedEnd === 0) {
          bufferedEnd = videoEl.buffered.end(videoEl.buffered.length - 1);
        }
        const denom = Math.max(1, totalSecondsRef.current);
        const bufPct = Math.min(100, Math.max(0, (bufferedEnd / denom) * 100));
        bufferedFillRef.current.style.width = `${bufPct}%`;
      }
    } catch {
      // Ignore TimeRanges read race condition
    }
  };

  const markCurrentEpisodeWatched = useCallback(() => {
    if (!markedWatchedRef.current.has(episode.id)) {
      markedWatchedRef.current.add(episode.id);
      onMarkEpisodeWatched?.(episode.id);
    }
  }, [episode.id, onMarkEpisodeWatched]);

  const handleVideoEnded = () => {
    markCurrentEpisodeWatched();
    if (localAutoplay && !upNextCancelled && nextEpisode) {
      if (autoAdvancedEpisodeRef.current !== episode.id) {
        autoAdvancedEpisodeRef.current = episode.id;
        onSelectEpisodeRef.current(nextEpisode);
      }
    } else {
      setIsPlaying(false);
    }
  };

  const handleVideoElementError = useCallback(
    (debugOverride?: { status?: string | number; url?: string; reason?: string }) => {
      if (!activeStreamUrl || isEmbedStream) return;
      const videoEl = videoRef.current;
      const mediaErrCode = videoEl?.error?.code;
      const fallbackStatus =
        debugOverride?.status ??
        (mediaErrCode ? `MEDIA_ERR_${mediaErrCode}` : undefined);
      const fallbackUrl = debugOverride?.url || videoEl?.currentSrc || activeStreamUrl;
      const resolvedDebug =
        fallbackStatus !== undefined || fallbackUrl
          ? {
              ...(fallbackStatus !== undefined ? { status: fallbackStatus } : {}),
              ...(fallbackUrl ? { url: fallbackUrl } : {}),
            }
          : null;

      if (manualServerSelectedRef.current) {
        clearServerWatchdog();
        setIsLoadingEpisode(false);
        setIsPlaying(false);
        setStreamDebugInfo(resolvedDebug);
        setEmbedError(
          debugOverride?.reason ||
            `${getServerShortName(selectedServer)} failed to play. Please retry or switch server.`
        );
        return;
      }
      const enabledPool = getOrderedEnabledServers(preferredServer);
      if (enabledPool.length === 0) {
        clearServerWatchdog();
        setIsLoadingEpisode(false);
        setIsPlaying(false);
        setStreamDebugInfo(resolvedDebug);
        return;
      }
      const idx = enabledPool.findIndex((s) => s.id === selectedServer);
      const currentSrv = enabledPool[idx] ?? enabledPool[0];
      const nextSrv = idx >= 0 && idx + 1 < enabledPool.length ? enabledPool[idx + 1] : null;
      clearServerWatchdog();
      if (!nextSrv) {
        setIsLoadingEpisode(false);
        setIsPlaying(false);
        setStreamDebugInfo(resolvedDebug);
        setEmbedError(
          debugOverride?.reason ||
            `${getServerShortName(currentSrv.id)} playback failed. Please retry or switch server.`
        );
        showServerNotice(`${getServerShortName(currentSrv.id)} failed.`);
        return;
      }
      const exactTime = videoEl?.currentTime ?? resumeAtSecondsRef.current;
      showServerNotice(
        `${getServerShortName(currentSrv.id)} failed, trying ${getServerShortName(nextSrv.id)}...`
      );
      void loadPlaybackServer(nextSrv.id, exactTime, shouldPlayOnReadyRef.current);
    },
    [activeStreamUrl, isEmbedStream, preferredServer, selectedServer]
  );

  const handleVideoElementErrorRef = useRef(handleVideoElementError);
  handleVideoElementErrorRef.current = handleVideoElementError;

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!usesHlsJs || !activeStreamUrl || !videoEl) {
      cleanupHls();
      return;
    }

    cleanupHls();
    const lowEndDevice = isTvMode || isTvOrLowSpecDevice();
    const bufProfile = getBufferProfile(bufferSize, lowEndDevice);
    const hls = new Hls({
      enableWorker: true,
      lowLatencyMode: false,
      startLevel: -1,
      startFragPrefetch: true,
      capLevelToPlayerSize: lowEndDevice,
      maxBufferLength: bufProfile.maxBufferLength,
      maxMaxBufferLength: bufProfile.maxMaxBufferLength,
      maxBufferSize: lowEndDevice ? 24 * 1000 * 1000 : 48 * 1000 * 1000,
      maxBufferHole: 0.5,
      backBufferLength: bufProfile.backBufferLength,
      abrEwmaDefaultEstimate: lowEndDevice ? 1200000 : 1800000,
      abrEwmaFastLive: 3,
      abrEwmaSlowLive: 9,
      abrEwmaFastVoD: 3,
      abrEwmaSlowVoD: 9,
      abrBandWidthFactor: 0.9,
      abrBandWidthUpFactor: 0.75,
      nudgeOffset: 0.1,
      nudgeMaxRetry: 5,
      maxFragLookUpTolerance: 0.25,
      manifestLoadingTimeOut: 7000,
      levelLoadingTimeOut: 7000,
      fragLoadingTimeOut: 12000,
      manifestLoadingRetryDelay: 200,
      levelLoadingRetryDelay: 200,
      fragLoadingRetryDelay: 200,
      manifestLoadingMaxRetry: 4,
      levelLoadingMaxRetry: 4,
      fragLoadingMaxRetry: 5,
    });
    hlsRef.current = hls;

    let recoveredMediaError = false;
    let retriedNetworkError = false;

    hls.attachMedia(videoEl);
    hls.on(Hls.Events.MEDIA_ATTACHED, () => {
      hls.loadSource(activeStreamUrl);
    });

    hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
      if (hlsRef.current !== hls) return;
      const mapped = Array.isArray(hls.audioTracks)
        ? hls.audioTracks.map((t, idx) => mapHlsTrackToAudioOption(t, idx))
        : [];
      setHlsAudioTracks(mapped);
      if (mapped.length > 0) {
        setAudioTracksVerified(true);
      }
      applyHlsAudioTrack(hls, audioLangRef.current, audioTrack);
    });

    hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
      if (hlsRef.current !== hls) return;
      hls.subtitleDisplay = false;
      if (Array.isArray(hls.subtitleTracks) && hls.subtitleTracks.length > 0) {
        const pref = String(playbackOptionsRef.current.subtitleLanguage || 'English').toLowerCase();
        const matchIdx = hls.subtitleTracks.findIndex((t) =>
          `${t?.lang || ''} ${t?.name || ''}`.toLowerCase().includes(pref.slice(0, 3))
        );
        hls.subtitleTrack = matchIdx >= 0 ? matchIdx : 0;
      }
    });

    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      if (hlsRef.current !== hls) return;
      clearServerWatchdog();
      hls.subtitleDisplay = false;
      applyHlsQualityLevel(hls, playbackOptionsRef.current.preferredQuality as QualityOption);
      const mapped = Array.isArray(hls.audioTracks)
        ? hls.audioTracks.map((t, idx) => mapHlsTrackToAudioOption(t, idx))
        : [];
      if (mapped.length > 0) {
        setHlsAudioTracks(mapped);
        setAudioTracksVerified(true);
      }
      applyHlsAudioTrack(hls, audioLangRef.current, audioTrack);
      setVideoReady(true);
      setIsLoadingEpisode(false);
      if (Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
        setMediaDurationSeconds(videoEl.duration);
      }
      const targetResume = resumeAtSecondsRef.current;
      if (targetResume > 0.5) {
        try {
          videoEl.currentTime = targetResume;
        } catch {
          // Wait until buffered metadata seeks cleanly
        }
        setCurrentSeconds(targetResume);
      }
      const rate = Number(playbackOptionsRef.current.playbackSpeed);
      videoEl.defaultPlaybackRate = 1;
      videoEl.playbackRate = Number.isFinite(rate) && rate > 0 ? rate : 1;
      if (shouldPlayOnReadyRef.current) {
        videoEl
          .play()
          .then(() => {
            setIsPlaying(true);
          })
          .catch(() => {
            setIsPlaying(false);
          });
      } else {
        videoEl.pause();
        setIsPlaying(false);
      }
    });

    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (hlsRef.current !== hls || !data.fatal) return;
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !retriedNetworkError) {
        retriedNetworkError = true;
        hls.startLoad();
        return;
      }
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recoveredMediaError) {
        recoveredMediaError = true;
        hls.recoverMediaError();
        return;
      }
      const respCode = data.response?.code;
      const failedHlsUrl =
        data.url || data.context?.url || data.frag?.url || activeStreamUrl;
      const reason = `Stream playback error (${data.details || data.type})`;
      cleanupHls();
      handleVideoElementErrorRef.current({
        status: respCode && respCode > 0 ? respCode : data.details || data.type,
        url: failedHlsUrl,
        reason,
      });
    });

    return () => {
      hls.destroy();
      if (hlsRef.current === hls) {
        hlsRef.current = null;
      }
    };
  }, [usesHlsJs, activeStreamUrl, cleanupHls, clearServerWatchdog, applyHlsQualityLevel, applyHlsAudioTrack]);

  // Apply live bufferSize changes to active HLS instance without tearing down stream
  useEffect(() => {
    const hls = hlsRef.current;
    if (!hls) return;
    const bufProfile = getBufferProfile(bufferSize, isTvMode || isTvOrLowSpecDevice());
    hls.config.maxBufferLength = bufProfile.maxBufferLength;
    hls.config.maxMaxBufferLength = bufProfile.maxMaxBufferLength;
    hls.config.backBufferLength = bufProfile.backBufferLength;
    hls.config.startFragPrefetch = true;
  }, [bufferSize, isTvMode]);

  // Apply live multi-audio track switching when audioTrack changes on HLS streams
  useEffect(() => {
    if (!usesHlsJs || !hlsRef.current) return;
    applyHlsAudioTrack(hlsRef.current, audioLangRef.current, audioTrack);
  }, [audioTrack, usesHlsJs, activeStreamUrl, applyHlsAudioTrack]);

  useEffect(() => {
    setSubtitlesOn(defaultSubtitles);
    playbackOptionsRef.current.subtitlesEnabled = defaultSubtitles;
    playbackOptionsRef.current.subtitleLanguage = subtitleLanguage;
    if (activeIframeTypeRef.current === 'anipm' && aniPmReadyRef.current) {
      postEmbedCommand('subtitle', { enabled: defaultSubtitles, language: subtitleLanguage });
    }
  }, [defaultSubtitles, subtitleLanguage, postEmbedCommand]);

  useEffect(() => {
    const mappedQ = mapSettingQualityToPlayer(defaultQuality);
    setQuality(mappedQ);
    playbackOptionsRef.current.preferredQuality = mappedQ;
    applyHlsQualityLevel(hlsRef.current, mappedQ);
    if (activeIframeTypeRef.current === 'anipm' && aniPmReadyRef.current) {
      aniPmAppliedQualityRef.current = mappedQ;
      postEmbedCommand('quality', mappedQ);
    }
  }, [defaultQuality, applyHlsQualityLevel, postEmbedCommand]);

  useEffect(() => {
    setPlaybackSpeed(parsedInitialSpeed);
    playbackOptionsRef.current.playbackSpeed = parsedInitialSpeed;
    if (activeIframeTypeRef.current === 'anipm' && aniPmReadyRef.current) {
      postEmbedCommand('speed', parsedInitialSpeed);
    }
  }, [parsedInitialSpeed, postEmbedCommand]);

  useEffect(() => {
    playbackOptionsRef.current.autoSkipIntro = autoSkipIntro;
    if (activeIframeTypeRef.current === 'anipm' && aniPmReadyRef.current) {
      postEmbedCommand('autoSkip', autoSkipIntro);
    }
  }, [autoSkipIntro, postEmbedCommand]);

  useEffect(() => {
    playbackOptionsRef.current.autoplayNext = autoplayNext;
    if (activeIframeTypeRef.current === 'anipm' && aniPmReadyRef.current) {
      postEmbedCommand('autoNext', autoplayNext);
    }
  }, [autoplayNext, postEmbedCommand]);

  useEffect(() => {
    if (manualAudioOverrideRef.current) {
      return;
    }
    const effective = resolveEffectiveAudioChoice(
      defaultAudio,
      preferDubbedAudio,
      preferredAudioLanguage,
      secondChoiceAudio,
      activeServerConfig?.languages,
      hasHindiDub
    );
    if (audioTracksVerified && resolvedAudioOptions.length > 0) {
      const matchedOpt =
        resolvedAudioOptions.find(
          (o) => o.label.toLowerCase() === effective.label.toLowerCase()
        ) || resolvedAudioOptions[0];
      audioLangRef.current =
        matchedOpt.isOriginal || matchedOpt.langCode === 'ja' ? 'sub' : 'dub';
      setAudioTrack(matchedOpt.label);
      return;
    }
    audioLangRef.current = effective.lang;
    setAudioTrack(effective.label);
  }, [
    defaultAudio,
    preferDubbedAudio,
    preferredAudioLanguage,
    secondChoiceAudio,
    activeServerConfig?.languages,
    hasHindiDub,
    audioTracksVerified,
    resolvedAudioOptions,
  ]);

  // Quietly prefetch only the next episode once the active video has comfortably started
  useEffect(() => {
    if (!videoReady || isLoadingEpisode || isEmbedStream || !selectedServer || !nextEpisode) {
      return;
    }
    const nextEpTimer = window.setTimeout(() => {
      prefetchEpisodeVideo(
        title.id,
        nextEpisode.number,
        selectedServer,
        nextEpisode.id,
        audioLangRef.current,
        playbackOptionsRef.current
      );
    }, 1200);
    return () => {
      window.clearTimeout(nextEpTimer);
    };
  }, [
    videoReady,
    isLoadingEpisode,
    isEmbedStream,
    nextEpisode,
    selectedServer,
    title.id,
  ]);

  // Fetch & parse real WebVTT cues whenever subtitle track URL or language changes,
  // auto-connecting OpenSubtitles if upstream omitted the requested language or returned zero cues
  useEffect(() => {
    if (isEmbedStream || !activeStreamUrl || !subtitlesOn) {
      lastLiveCueRef.current = '';
      setParsedSubtitleCues([]);
      setLiveSubtitleCueText('');
      return;
    }
    const controller = new AbortController();
    const pref = String(subtitleLanguage || 'English').toLowerCase();
    const attemptKey = `${title.id}:${episode.number}:${selectedServer}:${pref}`;

    const tryLoadSubUrl = async (url: string): Promise<ParsedSubtitleCue[]> => {
      if (!url) return [];
      const resolvedUrl = ensureHttpsOrProxiedStreamUrl(url, 'sub');
      const res = await fetch(resolvedUrl, { signal: controller.signal });
      if (!res.ok) return [];
      const vttText = await res.text();
      if (!vttText) return [];
      return parseWebVttCues(vttText);
    };

    void (async () => {
      try {
        if (activeSubtitleTrackUrl) {
          const primaryCues = await tryLoadSubUrl(activeSubtitleTrackUrl);
          if (controller.signal.aborted) return;
          if (primaryCues.length > 0) {
            lastLiveCueRef.current = '';
            setParsedSubtitleCues(primaryCues);
            return;
          }
        }

        // Primary track missing, non-English, or zero cues — fetch real OpenSubtitles once per episode+language
        const currentSubList = streamSubtitlesRef.current;
        const alreadyHasOpenSubtitles =
          openSubAttemptKeyRef.current === attemptKey ||
          (activeSubtitleTrackUrl &&
            currentSubList.some(
              (s) => s.source === 'OpenSubtitles' && ensureHttpsOrProxiedStreamUrl(s.url, 'sub') === activeSubtitleTrackUrl
            ));

        if (!alreadyHasOpenSubtitles) {
          openSubAttemptKeyRef.current = attemptKey;
          const harvested = await getSharedSubtitles(
            title.id,
            episode.number,
            {
              title: title.title,
              englishTitle: title.englishTitle,
              origin: title.countryOfOrigin,
              subLang: subtitleLanguage || 'English',
              openSubtitlesOnly: true,
            },
            controller.signal
          );
          if (controller.signal.aborted) return;
          if (harvested.length > 0) {
            const matched =
              pickBestSubtitleTrackForLanguage(harvested, subtitleLanguage || 'English') ||
              harvested.find(
                (s) => ensureHttpsOrProxiedStreamUrl(s.url, 'sub') !== activeSubtitleTrackUrl
              ) ||
              harvested[0];
            if (matched?.url) {
              const fallbackCues = await tryLoadSubUrl(matched.url);
              if (!controller.signal.aborted && fallbackCues.length > 0) {
                setStreamSubtitles((prev) => {
                  const workingUrls = new Set(harvested.map((h) => h.url));
                  const filteredPrev = prev.filter(
                    (p) =>
                      p.url &&
                      ensureHttpsOrProxiedStreamUrl(p.url, 'sub') !== activeSubtitleTrackUrl &&
                      !workingUrls.has(p.url)
                  );
                  const seen = new Set<string>();
                  const next: StreamSubtitle[] = [];
                  for (const h of [matched, ...harvested, ...filteredPrev]) {
                    if (h?.url && !seen.has(h.url)) {
                      seen.add(h.url);
                      next.push(h);
                    }
                  }
                  return next;
                });
                lastLiveCueRef.current = '';
                setParsedSubtitleCues(fallbackCues);
                return;
              }
            }
          }
        }
        lastLiveCueRef.current = '';
        setParsedSubtitleCues([]);
      } catch {
        if (!controller.signal.aborted) {
          lastLiveCueRef.current = '';
          setParsedSubtitleCues([]);
        }
      }
    })();

    return () => controller.abort();
  }, [
    isEmbedStream,
    activeStreamUrl,
    subtitlesOn,
    activeSubtitleTrackUrl,
    subtitleLanguage,
    selectedServer,
    title.id,
    title.title,
    title.englishTitle,
    title.countryOfOrigin,
    episode.number,
  ]);

  useEffect(() => {
    setSubDelay(subtitleDelaySeconds);
  }, [subtitleDelaySeconds]);

  useEffect(() => {
    setAudioDelay(audioDelaySeconds);
  }, [audioDelaySeconds]);

  // Frame-accurate audio-synced subtitle loop with WebView RAF + 120ms timer + seek listeners
  useEffect(() => {
    const videoEl = videoRef.current;
    const baseTime =
      !isEmbedStream && videoEl && Number.isFinite(videoEl.currentTime)
        ? videoEl.currentTime
        : currentSeconds;
    syncLiveSubtitleForTime(baseTime);

    if (isEmbedStream || !subtitlesOn || !videoEl) {
      return;
    }

    const syncFromVideo = () => {
      if (!videoRef.current) return;
      const cur = Number.isFinite(videoRef.current.currentTime)
        ? videoRef.current.currentTime
        : liveSecondsRef.current;
      liveSecondsRef.current = cur;
      syncLiveSubtitleForTime(cur);
    };

    videoEl.addEventListener('seeked', syncFromVideo);
    videoEl.addEventListener('seeking', syncFromVideo);
    videoEl.addEventListener('loadeddata', syncFromVideo);
    videoEl.addEventListener('playing', syncFromVideo);
    videoEl.addEventListener('pause', syncFromVideo);

    let rafId = 0;
    let intervalId = 0;
    if (isPlaying) {
      const tick = () => {
        syncFromVideo();
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
      // Fallback interval prevents frozen subtitles when Android WebView/tab throttles requestAnimationFrame
      intervalId = window.setInterval(syncFromVideo, 120);
    }

    return () => {
      videoEl.removeEventListener('seeked', syncFromVideo);
      videoEl.removeEventListener('seeking', syncFromVideo);
      videoEl.removeEventListener('loadeddata', syncFromVideo);
      videoEl.removeEventListener('playing', syncFromVideo);
      videoEl.removeEventListener('pause', syncFromVideo);
      if (rafId) window.cancelAnimationFrame(rafId);
      if (intervalId) window.clearInterval(intervalId);
    };
  }, [
    isEmbedStream,
    isPlaying,
    subtitlesOn,
    parsedSubtitleCues,
    subDelay,
    audioDelay,
    currentSeconds,
    syncLiveSubtitleForTime,
  ]);

  // Keep <track> disabled when using parsed VTT cues or off (prevents stale native cue sticking),
  // apply subtitle delay to native TextTrack fallback cues, and sync volume cleanly
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    try {
      videoEl.volume = volumeLevel;
      videoEl.muted = volumeLevel <= 0.001;
    } catch {
      // Ignore volume assignment errors
    }

    const useNativeFallback = subtitlesOn && parsedSubtitleCues.length === 0;
    if (!videoEl.textTracks || videoEl.textTracks.length === 0 || !useNativeFallback) {
      if (videoEl.textTracks) {
        for (let tIdx = 0; tIdx < videoEl.textTracks.length; tIdx += 1) {
          videoEl.textTracks[tIdx].mode = 'disabled';
        }
      }
      setNativeTrackCueText('');
      return;
    }

    const syncAllTracks = () => {
      const tracks = videoEl.textTracks;
      if (!tracks) return;
      const offset = subDelay + appliedAudioDelayRef.current;
      for (let tIdx = 0; tIdx < tracks.length; tIdx += 1) {
        const tr = tracks[tIdx];
        tr.mode = 'hidden';
        if (!tr.cues) continue;
        for (let i = 0; i < tr.cues.length; i += 1) {
          const cue = tr.cues[i];
          let base = cueBaseTimesRef.current.get(cue);
          if (!base) {
            base = { start: cue.startTime, end: cue.endTime };
            cueBaseTimesRef.current.set(cue, base);
          }
          cue.startTime = Math.max(0, base.start + offset);
          cue.endTime = Math.max(cue.startTime + 0.1, base.end + offset);
        }
      }
    };

    const handleCueChange = () => {
      if (!subtitlesOn || parsedSubtitleCues.length > 0 || !videoEl.textTracks) {
        setNativeTrackCueText('');
        return;
      }
      const texts: string[] = [];
      for (let tIdx = 0; tIdx < videoEl.textTracks.length; tIdx += 1) {
        const tr = videoEl.textTracks[tIdx];
        if (tr.mode === 'disabled' || !tr.activeCues || tr.activeCues.length === 0) continue;
        for (let i = 0; i < tr.activeCues.length; i += 1) {
          const cue = tr.activeCues[i] as VTTCue;
          if (cue?.text) texts.push(cue.text);
        }
      }
      setNativeTrackCueText(texts.join('\n').trim());
    };

    syncAllTracks();
    handleCueChange();

    const attachedTracks: TextTrack[] = [];
    for (let tIdx = 0; tIdx < videoEl.textTracks.length; tIdx += 1) {
      const tr = videoEl.textTracks[tIdx];
      tr.addEventListener('cuechange', handleCueChange);
      attachedTracks.push(tr);
    }
    const trackEl = videoEl.querySelector('track');
    const onTrackLoaded = () => {
      syncAllTracks();
      handleCueChange();
    };
    const onAddTrack = (ev: TrackEvent) => {
      if (ev.track) {
        ev.track.mode = subtitlesOn && parsedSubtitleCues.length === 0 ? 'hidden' : 'disabled';
        ev.track.addEventListener('cuechange', handleCueChange);
        attachedTracks.push(ev.track);
      }
      syncAllTracks();
      handleCueChange();
    };
    trackEl?.addEventListener('load', onTrackLoaded);
    videoEl.textTracks.addEventListener('addtrack', onAddTrack);
    return () => {
      trackEl?.removeEventListener('load', onTrackLoaded);
      videoEl.textTracks?.removeEventListener('addtrack', onAddTrack);
      for (const tr of attachedTracks) {
        tr.removeEventListener('cuechange', handleCueChange);
      }
    };
  }, [
    subtitlesOn,
    parsedSubtitleCues.length,
    activeSubtitleTrackUrl,
    videoReady,
    volumeLevel,
    subDelay,
    audioDelay,
  ]);

  // Web Audio DynamicsCompressorNode + DelayNode for Volume Normalization & Audio/Video Sync Delay
  useEffect(() => {
    if (isEmbedStream) {
      appliedAudioDelayRef.current = 0;
      setAudioFxStatus(normalizeAudio || audioDelay !== 0 ? 'embed' : 'idle');
      return;
    }
    const videoEl = videoRef.current;
    if (!videoEl || !videoReady || !activeStreamUrl) {
      setAudioFxStatus('idle');
      return;
    }
    if (audioConnectedVideoRef.current !== videoEl) {
      audioSourceRef.current = null;
    }
    const positiveAudioDelay = Math.max(0, Math.min(5, audioDelay));
    if (!normalizeAudio && positiveAudioDelay === 0 && !audioCtxRef.current) {
      appliedAudioDelayRef.current = 0;
      setAudioFxStatus('idle');
      return;
    }
    if (!isSameOriginMediaUrl(activeStreamUrl)) {
      appliedAudioDelayRef.current = 0;
      setAudioFxStatus(normalizeAudio || audioDelay !== 0 ? 'cors-limited' : 'idle');
      return;
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        appliedAudioDelayRef.current = 0;
        setAudioFxStatus('error');
        return;
      }

      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      if (!audioSourceRef.current) {
        audioSourceRef.current = ctx.createMediaElementSource(videoEl);
        audioConnectedVideoRef.current = videoEl;
      }
      if (!compressorRef.current) {
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -24;
        comp.knee.value = 30;
        comp.ratio.value = 12;
        comp.attack.value = 0.003;
        comp.release.value = 0.25;
        compressorRef.current = comp;
      }
      if (!audioDelayNodeRef.current) {
        audioDelayNodeRef.current = ctx.createDelay(5);
      }

      const source = audioSourceRef.current;
      const comp = compressorRef.current;
      const delayNode = audioDelayNodeRef.current;
      delayNode.delayTime.setTargetAtTime(positiveAudioDelay, ctx.currentTime, 0.02);
      appliedAudioDelayRef.current = positiveAudioDelay;

      source.disconnect();
      comp.disconnect();
      delayNode.disconnect();

      if (normalizeAudio) {
        source.connect(comp);
        comp.connect(delayNode);
      } else {
        source.connect(delayNode);
      }
      delayNode.connect(ctx.destination);
      setAudioFxStatus(normalizeAudio || positiveAudioDelay > 0 ? 'active' : 'idle');
    } catch {
      appliedAudioDelayRef.current = 0;
      setAudioFxStatus(normalizeAudio || audioDelay !== 0 ? 'error' : 'idle');
    }
  }, [normalizeAudio, audioDelay, isEmbedStream, videoReady, activeStreamUrl, usesHlsJs]);

  // Live Clock & Battery Status for Show Clock/Finish Time and Status Bar Over Player
  useEffect(() => {
    if (!showClockAndFinishTime && !statusBarOverPlayer) return;
    setClockNow(new Date());
    const clockTimer = window.setInterval(() => setClockNow(new Date()), 15000);

    let batteryCleanup: (() => void) | undefined;
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<{
        level: number;
        charging: boolean;
        addEventListener: (ev: string, fn: () => void) => void;
        removeEventListener: (ev: string, fn: () => void) => void;
      }>;
    };
    if (statusBarOverPlayer && typeof nav.getBattery === 'function') {
      nav
        .getBattery()
        .then((bat) => {
          const syncBat = () =>
            setBatteryState({
              level: Math.round(bat.level * 100),
              charging: bat.charging,
            });
          syncBat();
          bat.addEventListener('levelchange', syncBat);
          bat.addEventListener('chargingchange', syncBat);
          batteryCleanup = () => {
            bat.removeEventListener('levelchange', syncBat);
            bat.removeEventListener('chargingchange', syncBat);
          };
        })
        .catch(() => {});
    }

    return () => {
      window.clearInterval(clockTimer);
      batteryCleanup?.();
    };
  }, [showClockAndFinishTime, statusBarOverPlayer]);

  // Show Details When Paused (after 15s paused)
  useEffect(() => {
    if (pausedDetailsTimerRef.current) {
      window.clearTimeout(pausedDetailsTimerRef.current);
      pausedDetailsTimerRef.current = null;
    }
    if (isPlaying || isLoadingEpisode || !videoReady || isPiP || !showDetailsWhenPaused) {
      setShowPausedDetailsOverlay(false);
      return;
    }
    pausedDetailsTimerRef.current = window.setTimeout(() => {
      setShowPausedDetailsOverlay(true);
    }, 15000);
    return () => {
      if (pausedDetailsTimerRef.current) {
        window.clearTimeout(pausedDetailsTimerRef.current);
        pausedDetailsTimerRef.current = null;
      }
    };
  }, [isPlaying, isLoadingEpisode, videoReady, isPiP, showDetailsWhenPaused, episode.id]);

  const seekToSeconds = useCallback(
    (target: number) => {
      const clamped = Math.max(0, Math.min(totalSeconds, target));
      resumeAtSecondsRef.current = clamped;
      liveSecondsRef.current = clamped;
      lastUiSecondRef.current = Math.floor(clamped);
      if (progressFillRef.current) {
        const pct = Math.min(100, Math.max(0, (clamped / Math.max(1, totalSeconds)) * 100));
        progressFillRef.current.style.width = `${pct}%`;
      }
      if (videoRef.current && (videoReady || videoRef.current.readyState >= 1)) {
        try {
          videoRef.current.currentTime = clamped;
        } catch {
          // Ignore seek errors before readyState
        }
      }
      if (isEmbedStream) {
        postEmbedCommand('seek', clamped);
      }
      setCurrentSeconds(clamped);
    },
    [totalSeconds, videoReady, isEmbedStream, postEmbedCommand]
  );

  // Open in External Player flow when setting is enabled
  useEffect(() => {
    if (!openInExternalPlayer || !activeStreamUrl || isLoadingEpisode) return;
    const key = `${episode.id}::${activeStreamUrl}`;
    if (externalPromptedKeyRef.current === key) return;
    externalPromptedKeyRef.current = key;
    shouldPlayOnReadyRef.current = false;
    setIsPlaying(false);
    if (videoRef.current) {
      videoRef.current.pause();
    }
    if (externalPlayerApp && externalPlayerApp !== 'Ask every time') {
      try {
        const launchUrl = buildExternalPlayerUrl(
          externalPlayerApp,
          activeStreamUrl,
          `${title.title} - Episode ${episode.number}`,
          activePlatform
        );
        const anchor = document.createElement('a');
        anchor.href = launchUrl;
        anchor.rel = 'noopener noreferrer';
        anchor.style.display = 'none';
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
      } catch {
        // Fallback cleanly to selector sheet below
      }
    }
    setActiveSheet('external');
  }, [
    openInExternalPlayer,
    externalPlayerApp,
    activeStreamUrl,
    isLoadingEpisode,
    episode.id,
    episode.number,
    title.title,
    activePlatform,
  ]);

  useEffect(() => {
    if (
      !autoSkipIntro ||
      !videoReady ||
      isLoadingEpisode ||
      introSkipped
    ) {
      return;
    }
    const introStart = streamIntro ? Math.max(0, streamIntro.start) : 0;
    const introEnd = streamIntro ? streamIntro.end : skipJumpSeconds;
    if (currentSeconds >= introStart && currentSeconds < introEnd - 1) {
      const target = Math.min(totalSeconds, introEnd);
      seekToSeconds(target);
      setIntroSkipped(true);
      showServerNotice(
        streamIntro
          ? 'Auto-skipped intro'
          : `Auto-skipped intro (+${skipJumpSeconds}s)`
      );
    }
  }, [
    autoSkipIntro,
    videoReady,
    isLoadingEpisode,
    introSkipped,
    currentSeconds,
    streamIntro,
    skipJumpSeconds,
    totalSeconds,
    seekToSeconds,
    showServerNotice,
  ]);

  useEffect(() => {
    const epKey = `${title.id}::${episode.number}`;
    if (loadedEpisodeKeyRef.current === epKey) {
      return;
    }
    loadedEpisodeKeyRef.current = epKey;
    manualAudioOverrideRef.current = null;
    autoAdvancedEpisodeRef.current = null;
    lastReportedRef.current = null;
    const startAt = Math.min(safeInitialSeconds, Math.max(0, fallbackTotalSeconds - 5));
    setCurrentSeconds(startAt);
    setScrubSeconds(null);
    setIsBuffering(false);
    setIntroSkipped(false);
    setUpNextCancelled(false);
    setUpNextCountdown(5);
    setControlsVisible(true);

    const apiBase = getApiBaseUrl();
    const initialPool = getOrderedEnabledServers(preferredServer);

    if (!apiBase && initialPool.length === 0) {
      cleanupHls();
      destroyVideoElement(videoRef.current);
      setAvailableServers([]);
      setSelectedServer('');
      setStreamSources([]);
      setStreamSubtitles([]);
      setVideoReady(false);
      setIsLoadingEpisode(false);
      setIsPlaying(false);
      return;
    }

    setIsPlaying(playWhenOpened && !openInExternalPlayer);
    setIsLoadingEpisode(true);
    let cancelled = false;
    const initEpisodePlayback = async () => {
      const orderedPool = apiBase ? await syncDynamicServersFromApi(episode.id) : initialPool;
      if (cancelled) return;
      setAvailableServers(orderedPool);
      if (orderedPool.length === 0) {
        cleanupHls();
        destroyVideoElement(videoRef.current);
        setSelectedServer('');
        setStreamSources([]);
        setStreamSubtitles([]);
        setVideoReady(false);
        setIsLoadingEpisode(false);
        setIsPlaying(false);
        return;
      }
      void loadPlaybackServer(
        readSavedServerId(orderedPool),
        startAt,
        playWhenOpened && !openInExternalPlayer
      );
    };
    void initEpisodePlayback();
    return () => {
      cancelled = true;
      clearServerWatchdog();
      if (streamAbortRef.current) {
        streamAbortRef.current.abort();
      }
    };
  }, [
    title.id,
    episode.id,
    episode.number,
    safeInitialSeconds,
    fallbackTotalSeconds,
    playWhenOpened,
    loadPlaybackServer,
    clearServerWatchdog,
  ]);

  // Track elapsed watch progress for embed iframe servers scaled by BURG playbackSpeed & listen for postMessage time updates
  useEffect(() => {
    if (!isEmbedStream || !videoReady || isLoadingEpisode || Boolean(embedError)) return;
    const rate = Number.isFinite(playbackSpeed) && playbackSpeed > 0 ? playbackSpeed : 1;
    const timer = window.setInterval(() => {
      if (document.hidden || !isPlaying) return;
      const next = Math.min(totalSeconds, liveSecondsRef.current + rate);
      liveSecondsRef.current = next;
      if (progressFillRef.current) {
        const pct = Math.min(100, Math.max(0, (next / Math.max(1, totalSeconds)) * 100));
        progressFillRef.current.style.width = `${pct}%`;
      }
      const wholeSec = Math.floor(next);
      if (wholeSec !== lastUiSecondRef.current) {
        lastUiSecondRef.current = wholeSec;
        setCurrentSeconds(next);
      }
    }, 1000);
    const onEmbedMessage = (event: MessageEvent) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      const obj = msg as {
        ns?: string;
        channel?: string;
        event?: string;
        currentTime?: unknown;
        time?: unknown;
        data?: {
          currentTime?: unknown;
          duration?: unknown;
          paused?: unknown;
          playbackRate?: unknown;
          qualities?: { height?: unknown }[];
        };
      };

      if (obj.ns === 'anipm.player') {
        aniPmReadyRef.current = true;
        if (Array.isArray(obj.data?.qualities)) {
          const heights = obj.data.qualities
            .map((q) => Number(q?.height))
            .filter((h) => Number.isFinite(h) && h > 0);
          if (heights.length > 0) {
            aniPmQualitiesRef.current = heights;
          }
        }
        const ev = obj.event;
        if (ev === 'loaded' || ev === 'ready' || ev === 'play' || ev === 'playing') {
          if (ev === 'play' || ev === 'playing') setIsPlaying(true);
          const wantQ = String(playbackOptionsRef.current.preferredQuality);
          const shouldSetQ =
            aniPmQualitiesRef.current.length > 0 && aniPmAppliedQualityRef.current !== wantQ;
          syncAllSettingsToEmbed(shouldSetQ);
        } else if (ev === 'ratechange' || ev === 'seeked' || ev === 'durationchange') {
          const wantedRate = Number(playbackOptionsRef.current.playbackSpeed) || 1;
          if (
            typeof obj.data?.playbackRate === 'number' &&
            Math.abs(obj.data.playbackRate - wantedRate) > 0.01
          ) {
            postEmbedCommand('speed', wantedRate);
          }
        } else if (ev === 'qualitychange') {
          const wantQ = String(playbackOptionsRef.current.preferredQuality);
          if (aniPmQualitiesRef.current.length > 0 && aniPmAppliedQualityRef.current !== wantQ) {
            postEmbedCommand('quality', wantQ);
            aniPmAppliedQualityRef.current = wantQ;
          }
        } else if (ev === 'pause') {
          setIsPlaying(false);
        } else if (ev === 'ended') {
          markCurrentEpisodeWatched();
          if (localAutoplay && !upNextCancelled && nextEpisode) {
            if (autoAdvancedEpisodeRef.current !== episode.id) {
              autoAdvancedEpisodeRef.current = episode.id;
              onSelectEpisodeRef.current(nextEpisode);
            }
          }
          return;
        }
        const dur = obj.data?.duration;
        if (typeof dur === 'number' && Number.isFinite(dur) && dur > 30) {
          setMediaDurationSeconds(dur);
        }
        if (typeof obj.data?.paused === 'boolean' && ev === 'timeupdate') {
          setIsPlaying(!obj.data.paused);
        }
      }

      if (obj.channel === 'animeembed') {
        if (obj.event === 'play') setIsPlaying(true);
        if (obj.event === 'pause') setIsPlaying(false);
        if (obj.event === 'ended') {
          markCurrentEpisodeWatched();
          if (localAutoplay && !upNextCancelled && nextEpisode) {
            if (autoAdvancedEpisodeRef.current !== episode.id) {
              autoAdvancedEpisodeRef.current = episode.id;
              onSelectEpisodeRef.current(nextEpisode);
            }
          }
          return;
        }
        const dur = obj.data?.duration;
        if (typeof dur === 'number' && Number.isFinite(dur) && dur > 30) {
          setMediaDurationSeconds(dur);
        }
      }
      const candidate =
        typeof obj.data?.currentTime === 'number'
          ? obj.data.currentTime
          : typeof obj.currentTime === 'number'
            ? obj.currentTime
            : typeof obj.time === 'number'
              ? obj.time
              : null;
      if (candidate !== null && Number.isFinite(candidate) && candidate >= 0) {
        setCurrentSeconds(Math.min(totalSeconds, candidate));
      }
    };
    window.addEventListener('message', onEmbedMessage);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('message', onEmbedMessage);
    };
  }, [
    isEmbedStream,
    videoReady,
    isLoadingEpisode,
    embedError,
    totalSeconds,
    playbackSpeed,
    isPlaying,
    localAutoplay,
    upNextCancelled,
    nextEpisode,
    episode.id,
    markCurrentEpisodeWatched,
    postEmbedCommand,
    syncAllSettingsToEmbed,
  ]);

  useEffect(() => {
    const syncServers = () => {
      setAvailableServers(getOrderedEnabledServers(preferredServer));
    };
    window.addEventListener(SERVER_SETTINGS_EVENT, syncServers);
    return () => window.removeEventListener(SERVER_SETTINGS_EVENT, syncServers);
  }, [preferredServer]);

  useEffect(() => {
    if (currentIdx >= 0) {
      setActiveChunk(Math.floor(currentIdx / EPISODES_PER_PAGE));
    }
  }, [currentIdx]);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    videoEl.autoplay = false;
    videoEl.defaultPlaybackRate = 1;
    const effectiveRate = isHoldSpeedActive ? parsedHoldSpeed : playbackSpeed;
    videoEl.playbackRate = Number.isFinite(effectiveRate) && effectiveRate > 0 ? effectiveRate : 1;
    shouldPlayOnReadyRef.current = isPlaying;

    if (!isPlaying) {
      videoEl.pause();
    } else if (!isLoadingEpisode && videoReady && videoEl.currentSrc) {
      if (audioCtxRef.current?.state === 'suspended') {
        void audioCtxRef.current.resume().catch(() => {});
      }
      videoEl.play().catch(() => {
        setIsPlaying(false);
      });
    }
  }, [isPlaying, isLoadingEpisode, videoReady, playbackSpeed, isHoldSpeedActive, parsedHoldSpeed]);

  useEffect(() => {
    if (!isPlaying || isLoadingEpisode || isEmbedStream || activeSheet || subtitleModalOpen) {
      if (holdSpeedTimerRef.current) {
        window.clearTimeout(holdSpeedTimerRef.current);
        holdSpeedTimerRef.current = null;
      }
      setIsHoldSpeedActive(false);
    }
  }, [isPlaying, isLoadingEpisode, isEmbedStream, activeSheet, subtitleModalOpen, episode.id]);

  const remainingSeconds = Math.max(0, totalSeconds - currentSeconds);
  const isUpNextWindow =
    Boolean(nextEpisode) &&
    videoReady &&
    !isLoadingEpisode &&
    !embedError &&
    totalSeconds >= 45 &&
    remainingSeconds <= 30 &&
    !upNextCancelled;

  useEffect(() => {
    if (!isUpNextWindow) {
      setUpNextCountdown(5);
      return;
    }
    if (!isPlaying || isPiP) return;
    const timer = window.setInterval(() => {
      setUpNextCountdown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isUpNextWindow, isPlaying, isPiP]);

  useEffect(() => {
    if (!isUpNextWindow || !isPlaying || isPiP || upNextCountdown > 0 || !nextEpisode) {
      return;
    }
    if (autoAdvancedEpisodeRef.current !== episode.id) {
      autoAdvancedEpisodeRef.current = episode.id;
      onSelectEpisodeRef.current(nextEpisode);
    }
  }, [isUpNextWindow, isPlaying, isPiP, upNextCountdown, nextEpisode, episode.id]);

  useEffect(() => {
    if (prevEpisodeIdRef.current !== episode.id) {
      prevEpisodeIdRef.current = episode.id;
      return;
    }

    const rounded = Math.floor(currentSeconds);
    if (rounded > 0) {
      const last = lastReportedRef.current;
      if (
        !last ||
        last.episodeId !== episode.id ||
        Math.abs(rounded - last.seconds) >= 5
      ) {
        lastReportedRef.current = { episodeId: episode.id, seconds: rounded };
        onProgressUpdateRef.current(episode.id, currentSeconds, totalSeconds);
      }
      const thresholdPct = parseWatchedThresholdPercent(watchedThreshold);
      if (
        totalSeconds > 0 &&
        (currentSeconds / totalSeconds) * 100 >= thresholdPct &&
        !markedWatchedRef.current.has(episode.id)
      ) {
        markedWatchedRef.current.add(episode.id);
        onMarkEpisodeWatched?.(episode.id);
      }
    }
  }, [currentSeconds, totalSeconds, episode.id, watchedThreshold, onMarkEpisodeWatched]);

  const canExitLandscapeToPortrait = useCallback((): boolean => {
    if (isTvMode) return false;
    if (isFullscreen || Boolean(document.fullscreenElement)) return true;
    const isDesktopFineLandscape =
      typeof window !== 'undefined' &&
      window.innerWidth >= 768 &&
      window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    if (isDesktopFineLandscape) return false;
    return !portraitOverrideRef.current && isLandscape;
  }, [isTvMode, isFullscreen, isLandscape]);

  const handleStepBack = useCallback((): boolean => {
    if (recapOpen) {
      setRecapOpen(false);
      return true;
    }
    if (subtitleModalOpen) {
      setSubtitleModalOpen(false);
      return true;
    }
    if (activeSheet) {
      setActiveSheet(null);
      return true;
    }
    if (showLandscapeChat) {
      setShowLandscapeChat(false);
      return true;
    }
    if (canExitLandscapeToPortrait()) {
      void exitLandscapeToPortraitRef.current();
      return true;
    }
    onCloseRef.current();
    return true;
  }, [
    recapOpen,
    subtitleModalOpen,
    activeSheet,
    showLandscapeChat,
    canExitLandscapeToPortrait,
  ]);

  useEffect(() => {
    const onNativeBackEvent = (e: Event) => {
      if (isPiP) return;
      const hasOpenSubLayer =
        recapOpen ||
        subtitleModalOpen ||
        Boolean(activeSheet) ||
        showLandscapeChat ||
        canExitLandscapeToPortrait();
      if (hasOpenSubLayer) {
        e.preventDefault();
      }
      handleStepBack();
    };
    window.addEventListener('burg:back-press', onNativeBackEvent);
    return () => window.removeEventListener('burg:back-press', onNativeBackEvent);
  }, [
    isPiP,
    recapOpen,
    subtitleModalOpen,
    activeSheet,
    showLandscapeChat,
    canExitLandscapeToPortrait,
    handleStepBack,
  ]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const activeSecs = videoRef.current?.currentTime ?? liveSecondsRef.current;
      if (isBackRemoteKey(e)) {
        e.preventDefault();
        e.stopPropagation();
        handleStepBack();
        return;
      }

      const mediaAction = getMediaRemoteAction(e);
      if (mediaAction) {
        e.preventDefault();
        e.stopPropagation();
        if (mediaAction === 'playPause') {
          setIsPlaying((p) => !p);
          setControlsVisible(true);
          setInteractionNonce((n) => n + 1);
        } else if (mediaAction === 'play') {
          setIsPlaying(true);
          setControlsVisible(true);
          setInteractionNonce((n) => n + 1);
        } else if (mediaAction === 'pause') {
          setIsPlaying(false);
          setControlsVisible(true);
          setInteractionNonce((n) => n + 1);
        } else if (mediaAction === 'stop') {
          setIsPlaying(false);
          seekToSeconds(0);
          setControlsVisible(true);
          setInteractionNonce((n) => n + 1);
        } else if (mediaAction === 'ff') {
          seekToSeconds(activeSecs + seekSeconds);
          setInteractionNonce((n) => n + 1);
        } else if (mediaAction === 'rw') {
          seekToSeconds(activeSecs - seekSeconds);
          setInteractionNonce((n) => n + 1);
        } else if (mediaAction === 'next') {
          if (nextEpisode) {
            flushProgressNow();
            onSelectEpisodeRef.current(nextEpisode);
          } else {
            showServerNotice('Already on last episode');
          }
        } else if (mediaAction === 'prev') {
          const prevEp = currentIdx > 0 ? title.episodes[currentIdx - 1] : null;
          if (prevEp) {
            flushProgressNow();
            onSelectEpisodeRef.current(prevEp);
          } else {
            showServerNotice('Already on first episode');
          }
        } else if (mediaAction === 'captions') {
          setSubtitlesOn((prev) => {
            const next = !prev;
            playbackOptionsRef.current.subtitlesEnabled = next;
            onUpdatePlayerSettings?.({ subtitlesEnabled: next });
            postEmbedCommand('subtitle', { enabled: next, language: subtitleLanguage });
            showServerNotice(next ? `Subtitles ON (${subtitleLanguage})` : 'Subtitles OFF');
            return next;
          });
        } else if (mediaAction === 'audio') {
          setControlsVisible(true);
          setActiveSheet('audio');
          setInteractionNonce((n) => n + 1);
        } else if (mediaAction === 'mute' && !isEmbedStream) {
          setVolumeLevel((prev) => {
            const next = prev > 0.01 ? 0 : Math.max(0.2, preMuteVolumeRef.current || 1);
            if (prev > 0.01) preMuteVolumeRef.current = prev;
            if (videoRef.current) {
              videoRef.current.volume = next;
              videoRef.current.muted = next <= 0.001;
            }
            setGestureHud({
              label: next <= 0.001 ? 'Muted' : `Volume ${Math.round(next * 100)}%`,
              icon: 'vol',
            });
            if (gestureHudTimerRef.current) window.clearTimeout(gestureHudTimerRef.current);
            gestureHudTimerRef.current = window.setTimeout(() => setGestureHud(null), 800);
            return next;
          });
        }
        return;
      }

      if (isMenuOrInfoRemoteKey(e)) {
        e.preventDefault();
        e.stopPropagation();
        setControlsVisible(true);
        setActiveSheet((prev) => (prev === 'settings' ? null : 'settings'));
        setInteractionNonce((n) => n + 1);
        return;
      }

      const colorKey = getColorRemoteKey(e);
      if (colorKey) {
        e.preventDefault();
        e.stopPropagation();
        setControlsVisible(true);
        setInteractionNonce((n) => n + 1);
        if (colorKey === 'red') {
          setActiveSheet((prev) => (prev === 'audio' ? null : 'audio'));
        } else if (colorKey === 'green') {
          setSubtitlesOn((prev) => {
            const next = !prev;
            playbackOptionsRef.current.subtitlesEnabled = next;
            onUpdatePlayerSettings?.({ subtitlesEnabled: next });
            postEmbedCommand('subtitle', { enabled: next, language: subtitleLanguage });
            showServerNotice(next ? `Subtitles ON (${subtitleLanguage})` : 'Subtitles OFF');
            return next;
          });
        } else if (colorKey === 'yellow') {
          setActiveSheet((prev) => (prev === 'server' ? null : 'server'));
        } else if (colorKey === 'blue') {
          seekToSeconds(activeSecs + skipJumpSeconds);
          showServerNotice(`Skipped forward ${skipJumpSeconds}s`);
        }
        return;
      }

      if (activeSheet || subtitleModalOpen) {
        return;
      }

      const isHardwareDpad = (e.keyCode >= 19 && e.keyCode <= 23) || e.keyCode === 66;
      if (isTvMode || isHardwareDpad) {
        const activeTag = document.activeElement?.tagName;
        if (!controlsVisible) {
          if (!isEmbedStream && (e.key === 'ArrowLeft' || e.keyCode === 21)) {
            e.preventDefault();
            seekToSeconds(activeSecs - seekSeconds);
            return;
          }
          if (!isEmbedStream && (e.key === 'ArrowRight' || e.keyCode === 22)) {
            e.preventDefault();
            seekToSeconds(activeSecs + seekSeconds);
            return;
          }
          if (isOkRemoteKey(e) || e.key === ' ') {
            e.preventDefault();
            setIsPlaying((p) => {
              const next = !p;
              if (isEmbedStream) postEmbedCommand(next ? 'play' : 'pause');
              return next;
            });
            setControlsVisible(true);
            setInteractionNonce((n) => n + 1);
            window.setTimeout(() => ensureTvInitialFocus(), 35);
            return;
          }
          if (
            e.key === 'ArrowUp' ||
            e.key === 'ArrowDown' ||
            e.keyCode === 19 ||
            e.keyCode === 20 ||
            (isEmbedStream && (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.keyCode === 21 || e.keyCode === 22))
          ) {
            e.preventDefault();
            setControlsVisible(true);
            setInteractionNonce((n) => n + 1);
            window.setTimeout(() => ensureTvInitialFocus(), 35);
            return;
          }
        } else {
          if (
            e.key === 'ArrowUp' ||
            e.key === 'ArrowDown' ||
            e.key === 'ArrowLeft' ||
            e.key === 'ArrowRight' ||
            isHardwareDpad ||
            isOkRemoteKey(e)
          ) {
            setInteractionNonce((n) => n + 1);
          }
          if (e.key === ' ' && activeTag !== 'BUTTON' && activeTag !== 'INPUT') {
            e.preventDefault();
            setIsPlaying((p) => !p);
            setInteractionNonce((n) => n + 1);
          }
        }
        return;
      }

      const targetEl = e.target as HTMLElement | null;
      const isEditable =
        targetEl?.tagName === 'INPUT' ||
        targetEl?.tagName === 'TEXTAREA' ||
        targetEl?.tagName === 'SELECT' ||
        targetEl?.isContentEditable;
      if (isEditable) return;

      if (e.key === ' ') {
        e.preventDefault();
        setIsPlaying((p) => !p);
        setInteractionNonce((n) => n + 1);
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekToSeconds(activeSecs - seekSeconds);
        setInteractionNonce((n) => n + 1);
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        seekToSeconds(activeSecs + seekSeconds);
        setInteractionNonce((n) => n + 1);
        return;
      }

      if (windowsKeyboardShortcuts !== false) {
        const lowerKey = e.key.toLowerCase();
        if (lowerKey === 'k') {
          e.preventDefault();
          setIsPlaying((p) => !p);
          setControlsVisible(true);
          setInteractionNonce((n) => n + 1);
        } else if (lowerKey === 'f') {
          e.preventDefault();
          toggleFullscreenRef.current();
        } else if (e.key === '[' && prevEpisode) {
          e.preventDefault();
          flushProgressNow();
          onSelectEpisodeRef.current(prevEpisode);
        } else if (e.key === ']' && nextEpisode) {
          e.preventDefault();
          flushProgressNow();
          onSelectEpisodeRef.current(nextEpisode);
        } else if (lowerKey === 'm' && !isEmbedStream) {
          e.preventDefault();
          setVolumeLevel((prev) => {
            const next = prev > 0.01 ? 0 : Math.max(0.2, preMuteVolumeRef.current || 1);
            if (prev > 0.01) preMuteVolumeRef.current = prev;
            if (videoRef.current) {
              videoRef.current.volume = next;
              videoRef.current.muted = next <= 0.001;
            }
            setGestureHud({
              label: next <= 0.001 ? 'Muted' : `Volume ${Math.round(next * 100)}%`,
              icon: 'vol',
            });
            if (gestureHudTimerRef.current) window.clearTimeout(gestureHudTimerRef.current);
            gestureHudTimerRef.current = window.setTimeout(() => setGestureHud(null), 800);
            return next;
          });
        } else if (lowerKey === 'c') {
          e.preventDefault();
          setSubtitlesOn((prev) => {
            const next = !prev;
            playbackOptionsRef.current.subtitlesEnabled = next;
            onUpdatePlayerSettings?.({ subtitlesEnabled: next });
            postEmbedCommand('subtitle', { enabled: next, language: subtitleLanguage });
            showServerNotice(next ? `Subtitles ON (${subtitleLanguage})` : 'Subtitles OFF');
            return next;
          });
        } else if (lowerKey === 'd') {
          e.preventDefault();
          if (resolvedAudioOptions.length <= 1) {
            showServerNotice(
              `Only ${resolvedAudioOptions[0]?.label || audioTrack} is available for this episode`
            );
            setInteractionNonce((n) => n + 1);
            return;
          }
          const curIdx = resolvedAudioOptions.findIndex(
            (o) => o.label.toLowerCase() === audioTrack.toLowerCase()
          );
          const chosenOpt = resolvedAudioOptions[(curIdx + 1) % resolvedAudioOptions.length];
          const nextMode: 'sub' | 'dub' =
            chosenOpt.isOriginal || chosenOpt.langCode === 'ja' ? 'sub' : 'dub';
          manualAudioOverrideRef.current = chosenOpt.label;
          audioLangRef.current = nextMode;
          playbackOptionsRef.current.audioTrackId = chosenOpt.subjectId || chosenOpt.id;
          playbackOptionsRef.current.audioName = chosenOpt.label;
          playbackOptionsRef.current.preferredAudioLanguage = chosenOpt.langName || 'Japanese';
          setAudioTrack(chosenOpt.label);
          setEmbedError(null);
          if (
            chosenOpt.langCode === 'hi' ||
            chosenOpt.langCode === 'en' ||
            chosenOpt.langCode === 'ja'
          ) {
            onUpdatePlayerSettings?.({
              defaultAudio: nextMode === 'dub' ? 'DUB' : 'SUB',
              preferDubbedAudio: nextMode === 'dub',
              preferredAudioLanguage:
                chosenOpt.langCode === 'hi'
                  ? 'Hindi'
                  : chosenOpt.langCode === 'en'
                    ? 'English'
                    : 'Japanese',
            });
          }
          if (chosenOpt.hlsIdx !== undefined && hlsRef.current) {
            hlsRef.current.audioTrack = chosenOpt.hlsIdx;
            showServerNotice(`Audio switched to ${chosenOpt.label}`);
          } else {
            const exactTime = videoRef.current?.currentTime ?? liveSecondsRef.current;
            changeAudio(nextMode, {
              animeId: title.id,
              episodeNumber: episode.number,
              startSeconds: exactTime,
              skipDomUpdate: true,
              playbackOptions: playbackOptionsRef.current,
            });
            if (activeIframeTypeRef.current === 'anipm' && aniPmReadyRef.current) {
              postEmbedCommand('audio', nextMode);
              showServerNotice(`Audio switched to ${chosenOpt.label}`);
            } else if (selectedServer) {
              showServerNotice(`Audio switched to ${chosenOpt.label}`);
              void loadPlaybackServer(selectedServer, exactTime, isPlaying, true);
            }
          }
          setInteractionNonce((n) => n + 1);
        } else if (
          (e.key === 'ArrowUp' || e.key === 'ArrowDown') &&
          !isEmbedStream &&
          activePlatform !== 'ios' &&
          !document.activeElement?.closest('[data-tv-row="true"]')
        ) {
          e.preventDefault();
          const delta = e.key === 'ArrowUp' ? 0.1 : -0.1;
          setVolumeLevel((prev) => {
            const next = Math.max(0, Math.min(1, Math.round((prev + delta) * 10) / 10));
            if (next > 0.01) preMuteVolumeRef.current = next;
            if (videoRef.current) {
              videoRef.current.volume = next;
              videoRef.current.muted = next <= 0.001;
            }
            setGestureHud({ label: `Volume ${Math.round(next * 100)}%`, icon: 'vol' });
            if (gestureHudTimerRef.current) window.clearTimeout(gestureHudTimerRef.current);
            gestureHudTimerRef.current = window.setTimeout(() => setGestureHud(null), 800);
            return next;
          });
          setInteractionNonce((n) => n + 1);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    handleStepBack,
    activeSheet,
    subtitleModalOpen,
    seekSeconds,
    seekToSeconds,
    isTvMode,
    controlsVisible,
    isEmbedStream,
    windowsKeyboardShortcuts,
    activePlatform,
    subtitleLanguage,
    onUpdatePlayerSettings,
    postEmbedCommand,
    showServerNotice,
    title.id,
    title.episodes,
    episode.number,
    selectedServer,
    isPlaying,
    loadPlaybackServer,
    prevEpisode,
    nextEpisode,
    currentIdx,
    skipJumpSeconds,
    flushProgressNow,
    resolvedAudioOptions,
    audioTrack,
  ]);

  useEffect(() => {
    if (!isTvMode) return;
    const timer = window.setTimeout(() => ensureTvInitialFocus(), 40);
    return () => window.clearTimeout(timer);
  }, [isTvMode, activeSheet, subtitleModalOpen]);

  useEffect(() => {
    const syncOrientation = () => {
      const landscapeNow =
        window.innerWidth > window.innerHeight ||
        window.matchMedia('(orientation: landscape)').matches;
      setIsLandscape(landscapeNow);
      if (window.innerHeight >= window.innerWidth && portraitOverrideRef.current) {
        portraitOverrideRef.current = false;
        setPortraitOverride(false);
      }
    };
    const onFsChange = () => {
      const webkitFs = Boolean(
        (document as Document & { webkitFullscreenElement?: Element | null })
          .webkitFullscreenElement
      );
      const nativeFs = Boolean(document.fullscreenElement || webkitFs);
      if (nativeFs) {
        wasNativeFullscreenRef.current = true;
      }
      setIsFullscreen(nativeFs);
      if (!nativeFs) {
        const exitedFromNativeFs = wasNativeFullscreenRef.current;
        wasNativeFullscreenRef.current = false;
        const ori = screen.orientation as ScreenOrientation & {
          lock?: (o: string) => Promise<void>;
          unlock?: () => void;
        };
        if (exitedFromNativeFs && window.innerWidth > window.innerHeight) {
          const isDesktopFine = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
          if (!isDesktopFine) {
            portraitOverrideRef.current = true;
            setPortraitOverride(true);
          }
          try {
            void ori?.lock?.('portrait')?.catch?.(() => {});
          } catch {
            // Ignore orientation lock restriction
          }
        }
        try {
          ori?.unlock?.();
        } catch {
          // Ignore orientation restriction
        }
      }
      syncOrientation();
    };
    const onWebkitEndFs = () => {
      const exitedFromNativeFs = wasNativeFullscreenRef.current;
      wasNativeFullscreenRef.current = false;
      setIsFullscreen(false);
      if (exitedFromNativeFs && window.innerWidth > window.innerHeight) {
        const isDesktopFine = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
        if (!isDesktopFine) {
          portraitOverrideRef.current = true;
          setPortraitOverride(true);
        }
      }
      syncOrientation();
    };

    syncOrientation();
    window.addEventListener('resize', syncOrientation);
    window.addEventListener('orientationchange', syncOrientation);
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    document.addEventListener('webkitendfullscreen', onWebkitEndFs, true);
    return () => {
      window.removeEventListener('resize', syncOrientation);
      window.removeEventListener('orientationchange', syncOrientation);
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
      document.removeEventListener('webkitendfullscreen', onWebkitEndFs, true);
      try {
        screen.orientation?.unlock?.();
      } catch {
        // Ignore orientation unlock error on unmount
      }
    };
  }, []);

  useEffect(() => {
    const pausePlayback = () => {
      shouldPlayOnReadyRef.current = false;
      setIsPlaying(false);
      if (videoRef.current) {
        videoRef.current.autoplay = false;
        videoRef.current.pause();
      }
    };

    const handleVisibility = () => {
      if (document.hidden) {
        flushProgressNow();
        stopAllVideos();
      }
    };

    const handlePageHide = () => {
      flushProgressNow();
      stopAllVideos();
    };

    const handleWindowBlur = () => {
      // Touching or clicking inside an embed <iframe> triggers window blur before
      // document.activeElement always settles on mobile; never blank embed iframes on blur.
      window.setTimeout(() => {
        if (document.hidden) {
          flushProgressNow();
          stopAllVideos();
          return;
        }
        if (document.activeElement instanceof HTMLIFrameElement) {
          return;
        }
        if (videoRef.current && !videoRef.current.paused) {
          videoRef.current.pause();
          setIsPlaying(false);
        }
      }, 50);
    };

    const handlePopState = () => {
      flushProgressNow();
    };

    window.addEventListener(STOP_ALL_VIDEOS_EVENT, pausePlayback);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('popstate', handlePopState);

    return () => {
      flushProgressNow();
      if (seekFeedbackTimerRef.current) {
        window.clearTimeout(seekFeedbackTimerRef.current);
      }
      if (singleTapTimerRef.current) {
        window.clearTimeout(singleTapTimerRef.current);
      }
      if (serverToastTimerRef.current) {
        window.clearTimeout(serverToastTimerRef.current);
      }
      if (serverToastFadeTimerRef.current) {
        window.clearTimeout(serverToastFadeTimerRef.current);
      }
      if (reloadTimerRef.current) {
        window.clearTimeout(reloadTimerRef.current);
      }
      if (holdSpeedTimerRef.current) {
        window.clearTimeout(holdSpeedTimerRef.current);
      }
      if (gestureHudTimerRef.current) {
        window.clearTimeout(gestureHudTimerRef.current);
      }
      if (pausedDetailsTimerRef.current) {
        window.clearTimeout(pausedDetailsTimerRef.current);
      }
      if (scrubCommitTimerRef.current) {
        window.clearTimeout(scrubCommitTimerRef.current);
      }
      clearEmbedLoadTimers();
      clearServerWatchdog();
      if (streamAbortRef.current) {
        streamAbortRef.current.abort();
      }
      window.removeEventListener(STOP_ALL_VIDEOS_EVENT, pausePlayback);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('popstate', handlePopState);
      cleanupHls();
      destroyVideoElement(videoRef.current);
      destroyEmbedIframe(iframeRef.current);
    };
  }, [clearServerWatchdog, clearEmbedLoadTimers, flushProgressNow, cleanupHls]);

  useEffect(() => {
    if (!isPlaying) {
      setControlsVisible(true);
    }
  }, [isPlaying]);

  useEffect(() => {
    if (!controlsVisible) return;
    if (!isPlaying || isLoadingEpisode || activeSheet !== null || subtitleModalOpen || isPiP) {
      return;
    }
    const timer = window.setTimeout(() => {
      setControlsVisible(false);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [
    controlsVisible,
    isPlaying,
    isLoadingEpisode,
    activeSheet,
    subtitleModalOpen,
    isPiP,
    interactionNonce,
  ]);

  const bumpControlsActivity = useCallback(() => {
    setInteractionNonce((n) => n + 1);
  }, []);

  const exitLandscapeToPortrait = useCallback(async () => {
    const isDesktopFine =
      typeof window !== 'undefined' &&
      window.innerWidth >= 768 &&
      window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    if (!isDesktopFine) {
      portraitOverrideRef.current = true;
      setPortraitOverride(true);
    }
    wasNativeFullscreenRef.current = false;
    setIsFullscreen(false);
    setShowLandscapeChat(false);
    setActiveSheet(null);
    setSubtitleModalOpen(false);
    setControlsVisible(true);
    bumpControlsActivity();

    const ori = screen.orientation as ScreenOrientation & {
      lock?: (o: string) => Promise<void>;
      unlock?: () => void;
    };
    const iosVideo = videoRef.current as
      | (HTMLVideoElement & {
          webkitExitFullscreen?: () => void;
          webkitDisplayingFullscreen?: boolean;
        })
      | null;

    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      } else if (iosVideo?.webkitDisplayingFullscreen && iosVideo?.webkitExitFullscreen) {
        iosVideo.webkitExitFullscreen();
      }
    } catch {
      // Ignore exit error
    }
    try {
      await ori?.lock?.('portrait');
    } catch {
      // Ignore portrait lock restriction
    }
    try {
      ori?.unlock?.();
    } catch {
      // Ignore unlock error
    }
  }, [bumpControlsActivity]);
  exitLandscapeToPortraitRef.current = exitLandscapeToPortrait;

  const toggleFullscreen = async () => {
    const ori = screen.orientation as ScreenOrientation & {
      lock?: (o: string) => Promise<void>;
      unlock?: () => void;
    };
    const iosVideo = videoRef.current as
      | (HTMLVideoElement & {
          webkitEnterFullscreen?: () => void;
          webkitExitFullscreen?: () => void;
          webkitDisplayingFullscreen?: boolean;
        })
      | null;

    if (!isFullscreen) {
      portraitOverrideRef.current = false;
      setPortraitOverride(false);
      let enteredNative = false;
      const fsTarget = playerBoxRef.current || frameRef.current;
      try {
        if (!document.fullscreenElement && fsTarget?.requestFullscreen) {
          await fsTarget.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
          enteredNative = true;
          wasNativeFullscreenRef.current = true;
        }
      } catch {
        enteredNative = false;
      }
      if (!enteredNative && !isEmbedStream && iosVideo?.webkitEnterFullscreen) {
        try {
          iosVideo.webkitEnterFullscreen();
          enteredNative = true;
          wasNativeFullscreenRef.current = true;
        } catch {
          // Fallback to viewport 100vw x 100dvh landscape mode
        }
      }
      try {
        await ori?.lock?.('landscape');
      } catch {
        // Orientation lock is browser-dependent
      }
      setIsFullscreen(true);
      bumpControlsActivity();
    } else {
      await exitLandscapeToPortrait();
    }
  };
  toggleFullscreenRef.current = toggleFullscreen;

  // Windows & iOS hardware media key / lock-screen / taskbar MediaSession integration
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const artworkUrl = title.coverExtraLarge || title.poster || episode.thumbnail;
    try {
      if (typeof MediaMetadata !== 'undefined') {
        ms.metadata = new MediaMetadata({
          title: `EP ${episode.number} · ${episode.title || title.title}`,
          artist: title.title,
          album: `${title.category} · BURG.`,
          artwork: artworkUrl
            ? [{ src: artworkUrl, sizes: '512x512', type: 'image/jpeg' }]
            : [],
        });
      }
      ms.playbackState = isPlaying ? 'playing' : 'paused';
    } catch {
      // Ignore MediaMetadata browser restrictions
    }

    const prevEpisode =
      currentIdx > 0 && title.episodes[currentIdx - 1] ? title.episodes[currentIdx - 1] : null;
    const setHandler = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null
    ) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Action not supported on this browser
      }
    };

    setHandler('play', () => setIsPlaying(true));
    setHandler('pause', () => setIsPlaying(false));
    setHandler('seekbackward', () =>
      seekToSeconds((videoRef.current?.currentTime ?? liveSecondsRef.current) - seekSeconds)
    );
    setHandler('seekforward', () =>
      seekToSeconds((videoRef.current?.currentTime ?? liveSecondsRef.current) + seekSeconds)
    );
    setHandler(
      'previoustrack',
      prevEpisode ? () => onSelectEpisodeRef.current(prevEpisode) : null
    );
    setHandler(
      'nexttrack',
      nextEpisode ? () => onSelectEpisodeRef.current(nextEpisode) : null
    );

    return () => {
      setHandler('play', null);
      setHandler('pause', null);
      setHandler('seekbackward', null);
      setHandler('seekforward', null);
      setHandler('previoustrack', null);
      setHandler('nexttrack', null);
    };
  }, [
    title,
    episode.number,
    episode.title,
    episode.thumbnail,
    isPlaying,
    currentIdx,
    nextEpisode,
    seekSeconds,
    seekToSeconds,
  ]);

  const togglePiP = async () => {
    if (!miniPlayerEnabled) return;
    const ori = screen.orientation as ScreenOrientation & {
      lock?: (o: string) => Promise<void>;
      unlock?: () => void;
    };

    if (!isPiP) {
      wasFullscreenBeforePiPRef.current = isFullscreen || Boolean(document.fullscreenElement);
      try {
        if (document.fullscreenElement && document.exitFullscreen) {
          await document.exitFullscreen();
        }
      } catch {
        // Ignore fullscreen exit errors
      }
      try {
        ori?.unlock?.();
      } catch {
        // Ignore orientation unlock error
      }
      setIsFullscreen(false);
      setActiveSheet(null);
      setSubtitleModalOpen(false);
      setIsPiP(true);
    } else {
      const shouldRestoreFullscreen = wasFullscreenBeforePiPRef.current;
      setIsPiP(false);
      setControlsVisible(true);
      bumpControlsActivity();
      if (shouldRestoreFullscreen) {
        window.setTimeout(async () => {
          const fsTarget = playerBoxRef.current || frameRef.current;
          try {
            if (!document.fullscreenElement && fsTarget?.requestFullscreen) {
              await fsTarget.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
            }
          } catch {
            // Fallback viewport fullscreen
          }
          try {
            await ori?.lock?.('landscape');
          } catch {
            // Ignore orientation lock restriction
          }
          setIsFullscreen(true);
        }, 40);
      }
    }
  };

  const seekBy = (delta: number, side?: 'left' | 'right') => {
    const baseTime =
      !isEmbedStream && videoRef.current && Number.isFinite(videoRef.current.currentTime)
        ? videoRef.current.currentTime
        : currentSeconds;
    seekToSeconds(baseTime + delta);
    bumpControlsActivity();
    if (side) {
      setSeekFeedback({ side, nonce: Date.now() });
      if (seekFeedbackTimerRef.current) {
        window.clearTimeout(seekFeedbackTimerRef.current);
      }
      seekFeedbackTimerRef.current = window.setTimeout(() => {
        setSeekFeedback(null);
      }, 650);
    }
  };

  const togglePlayPause = () => {
    const nextPlay = !isPlaying;
    shouldPlayOnReadyRef.current = nextPlay;
    setIsPlaying(nextPlay);
    if (isEmbedStream) {
      postEmbedCommand(nextPlay ? 'play' : 'pause');
    } else if (videoRef.current) {
      if (nextPlay) {
        if (audioCtxRef.current?.state === 'suspended') {
          void audioCtxRef.current.resume().catch(() => {});
        }
        if (videoRef.current.currentSrc || videoRef.current.src || usesHlsJs) {
          videoRef.current.play().catch(() => {});
        }
      } else {
        videoRef.current.pause();
      }
    }
    bumpControlsActivity();
  };

  const handleSkipIntro = () => {
    const baseTime =
      !isEmbedStream && videoRef.current && Number.isFinite(videoRef.current.currentTime)
        ? videoRef.current.currentTime
        : liveSecondsRef.current || currentSeconds;
    const inDetectedIntro =
      streamIntro && baseTime >= streamIntro.start - 2 && baseTime < streamIntro.end - 1;
    const inDetectedOutro =
      streamOutro && baseTime >= streamOutro.start - 2 && baseTime < streamOutro.end - 1;
    const target = inDetectedIntro
      ? Math.min(totalSeconds, streamIntro.end)
      : inDetectedOutro
        ? Math.min(totalSeconds, streamOutro.end)
        : baseTime < skipJumpSeconds - 2
          ? Math.min(totalSeconds, skipJumpSeconds)
          : Math.min(totalSeconds, baseTime + skipJumpSeconds);
    seekToSeconds(target);
    setIntroSkipped(true);
    showServerNotice(
      inDetectedIntro
        ? 'Skipped intro'
        : inDetectedOutro
          ? 'Skipped ending'
          : `Skipped +${skipButtonLength}`
    );
    bumpControlsActivity();
  };

  const handleStageSeekByClientX = (clientX: number) => {
    const rect = frameRef.current?.getBoundingClientRect();
    const midX = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
    if (clientX < midX) {
      seekBy(-seekSeconds, 'left');
    } else {
      seekBy(seekSeconds, 'right');
    }
  };

  const handleStageTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (isPiP) return;
    lastTouchTimeRef.current = Date.now();
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('button, a, input, [role="button"], [role="switch"]')) {
      return;
    }
    if (tapInitialControlsVisibleRef.current === null) {
      tapInitialControlsVisibleRef.current = controlsVisibleRef.current;
    }
  };

  const handleStageTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (isPiP) return;
    lastTouchTimeRef.current = Date.now();
    if (e.touches.length > 0) return;
    if (Date.now() - lastDragCompletedAtRef.current < 220) {
      tapInitialControlsVisibleRef.current = null;
      return;
    }
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('button, a, input, [role="button"], [role="switch"]')) {
      tapInitialControlsVisibleRef.current = null;
      return;
    }
    const now = Date.now();
    if (singleTapTimerRef.current) {
      window.clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = null;
    }

    if (now - lastTapRef.current < 240) {
      lastTapRef.current = 0;
      tapInitialControlsVisibleRef.current = null;
      const touch = e.changedTouches[0];
      if (touch) {
        handleStageSeekByClientX(touch.clientX);
      }
      return;
    }

    lastTapRef.current = now;
    const wasVisibleOnStart = tapInitialControlsVisibleRef.current ?? controlsVisibleRef.current;
    singleTapTimerRef.current = window.setTimeout(() => {
      singleTapTimerRef.current = null;
      lastTapRef.current = 0;
      tapInitialControlsVisibleRef.current = null;
      const nextVisible = !wasVisibleOnStart;
      setControlsVisible(nextVisible);
      if (nextVisible) {
        bumpControlsActivity();
      }
    }, 150);
  };

  const handleStageTap = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isPiP) return;
    if (Date.now() - lastTouchTimeRef.current < 900) return;
    if (Date.now() - lastDragCompletedAtRef.current < 220) return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('button, a, input, [role="button"], [role="switch"]')) {
      return;
    }

    if (singleTapTimerRef.current) {
      window.clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = null;
    }

    if (e.detail >= 2) {
      tapInitialControlsVisibleRef.current = null;
      return;
    }

    const wasVisible = tapInitialControlsVisibleRef.current ?? controlsVisibleRef.current;
    singleTapTimerRef.current = window.setTimeout(() => {
      singleTapTimerRef.current = null;
      tapInitialControlsVisibleRef.current = null;
      const nextVisible = !wasVisible;
      setControlsVisible(nextVisible);
      if (nextVisible) {
        bumpControlsActivity();
      }
    }, 150);
  };

  const handleStageDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isPiP || Date.now() - lastTouchTimeRef.current < 900) return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('button, a, input, [role="button"], [role="switch"]')) {
      return;
    }
    if (singleTapTimerRef.current) {
      window.clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = null;
    }
    tapInitialControlsVisibleRef.current = null;
    handleStageSeekByClientX(e.clientX);
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') {
      lastTouchTimeRef.current = Date.now();
    }
    if (isPiP || isEmbedStream || isLoadingEpisode || !isPlaying) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('button, a, input, [role="button"], [role="switch"]')) {
      return;
    }
    if (tapInitialControlsVisibleRef.current === null) {
      tapInitialControlsVisibleRef.current = controlsVisibleRef.current;
    }

    dragStateRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      mode: 'none',
      startSeconds: videoRef.current?.currentTime ?? currentSeconds,
      startBrightness: brightnessLevel,
      startVolume: volumeLevel,
      moved: false,
    };

    if (holdSpeedTimerRef.current) {
      window.clearTimeout(holdSpeedTimerRef.current);
    }
    if (holdToChangeSpeed) {
      holdSpeedTimerRef.current = window.setTimeout(() => {
        if (dragStateRef.current.active && !dragStateRef.current.moved) {
          dragStateRef.current.mode = 'hold';
          setIsHoldSpeedActive(true);
        }
      }, 650);
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st.active || st.pointerId !== e.pointerId || st.mode === 'hold') return;

    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    if (Math.abs(dx) < 8 && Math.abs(dy) < 8 && st.mode === 'none') return;

    st.moved = true;
    if (holdSpeedTimerRef.current) {
      window.clearTimeout(holdSpeedTimerRef.current);
      holdSpeedTimerRef.current = null;
    }

    const rect = frameRef.current?.getBoundingClientRect();
    const width = rect?.width || 360;
    const height = rect?.height || 200;

    if (st.mode === 'none') {
      if (Math.abs(dx) >= Math.abs(dy) && dragToSeek) {
        st.mode = 'seek';
      } else if (Math.abs(dy) > Math.abs(dx) && brightnessVolumeGestures) {
        const isLeftHalf = e.clientX - (rect?.left || 0) < width / 2;
        st.mode = isLeftHalf ? 'brightness' : 'volume';
      }
    }

    if (st.mode === 'seek') {
      const deltaSeconds = Math.round((dx / width) * 120);
      const preview = Math.max(0, Math.min(totalSeconds, st.startSeconds + deltaSeconds));
      setDragSeekPreviewSeconds(preview);
    } else if (st.mode === 'brightness') {
      const nextB = Math.max(0.25, Math.min(1.25, st.startBrightness + (-dy / height) * 1.1));
      setBrightnessLevel(nextB);
      setGestureHud({ label: `Brightness ${Math.round(((nextB - 0.25) / 1.0) * 100)}%`, icon: 'sun' });
    } else if (st.mode === 'volume') {
      if (activePlatform === 'ios') {
        const shouldMute = dy > 28;
        if (videoRef.current) {
          videoRef.current.muted = shouldMute;
        }
        setGestureHud({
          label: shouldMute ? 'Muted (iOS)' : 'Use device volume buttons',
          icon: 'vol',
        });
      } else {
        const nextV = Math.max(0, Math.min(1, st.startVolume + (-dy / height) * 1.2));
        setVolumeLevel(nextV);
        if (videoRef.current) {
          videoRef.current.volume = nextV;
          videoRef.current.muted = nextV <= 0.001;
        }
        setGestureHud({ label: `Volume ${Math.round(nextV * 100)}%`, icon: 'vol' });
      }
    }
  };

  const handleStagePointerEnd = useCallback(() => {
    if (holdSpeedTimerRef.current) {
      window.clearTimeout(holdSpeedTimerRef.current);
      holdSpeedTimerRef.current = null;
    }
    const st = dragStateRef.current;
    if (st.mode === 'seek' && dragSeekPreviewSeconds !== null) {
      seekToSeconds(dragSeekPreviewSeconds);
      bumpControlsActivity();
    }
    if (st.mode === 'brightness' || st.mode === 'volume') {
      if (gestureHudTimerRef.current) window.clearTimeout(gestureHudTimerRef.current);
      gestureHudTimerRef.current = window.setTimeout(() => setGestureHud(null), 800);
    }
    if (st.moved || st.mode === 'hold') {
      lastDragCompletedAtRef.current = Date.now();
    }
    setIsHoldSpeedActive(false);
    setDragSeekPreviewSeconds(null);
    dragStateRef.current.active = false;
    dragStateRef.current.moved = false;
    dragStateRef.current.mode = 'none';
  }, [dragSeekPreviewSeconds, seekToSeconds, bumpControlsActivity]);

  useEffect(() => {
    const onGlobalRelease = () => {
      if (dragStateRef.current.active || isHoldSpeedActive) {
        handleStagePointerEnd();
      }
    };
    window.addEventListener('pointerup', onGlobalRelease);
    window.addEventListener('pointercancel', onGlobalRelease);
    window.addEventListener('blur', onGlobalRelease);
    return () => {
      window.removeEventListener('pointerup', onGlobalRelease);
      window.removeEventListener('pointercancel', onGlobalRelease);
      window.removeEventListener('blur', onGlobalRelease);
    };
  }, [isHoldSpeedActive, handleStagePointerEnd]);

  const handleToggleAutoplaySwitch = () => {
    const nextAuto = !localAutoplay;
    if (onToggleAutoplay) {
      onToggleAutoplay();
    } else {
      setLocalAutoplay(nextAuto);
    }
    const exactTime = videoRef.current?.currentTime ?? currentSeconds;
    playbackOptionsRef.current.autoplayNext = nextAuto;
    postEmbedCommand('autoNext', nextAuto);
    changeAutoplay(playWhenOpened, {
      animeId: title.id,
      episodeNumber: episode.number,
      startSeconds: exactTime,
      skipDomUpdate: true,
      playbackOptions: playbackOptionsRef.current,
    });
    bumpControlsActivity();
  };

  const handleToggleAddList = () => {
    if (onToggleMyList) {
      onToggleMyList();
    }
    setLocalMyList((v) => !v);
  };

  const displayedSeconds = scrubSeconds !== null ? scrubSeconds : currentSeconds;
  const progressPct = Math.min(100, Math.max(0, (displayedSeconds / totalSeconds) * 100));
  const activeSubtitleCueText = useMemo(() => {
    if (!subtitlesOn) return '';
    if (parsedSubtitleCues.length > 0) {
      return liveSubtitleCueText;
    }
    if (!isEmbedStream && nativeTrackCueText) {
      return nativeTrackCueText;
    }
    return '';
  }, [subtitlesOn, isEmbedStream, nativeTrackCueText, parsedSubtitleCues.length, liveSubtitleCueText]);

  const subtitleLanguageOptions = useMemo(() => {
    const base = ['English', 'Japanese', 'Hindi', 'Spanish'];
    const extras: string[] = [];
    for (const s of streamSubtitles) {
      const label = normalizeSubtitleLanguageName(String(s.lang || '').trim());
      if (
        label &&
        !/^unknown$/i.test(label) &&
        !base.some((b) => b.toLowerCase() === label.toLowerCase()) &&
        !extras.some((e) => e.toLowerCase() === label.toLowerCase())
      ) {
        extras.push(label);
      }
    }
    return [...base, ...extras].slice(0, 8);
  }, [streamSubtitles]);
  const cueStyleCss = useMemo(
    () => buildCueCssRule(resolvedSubtitleSettings),
    [resolvedSubtitleSettings]
  );
  const clockTimeText = useMemo(
    () => clockNow.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
    [clockNow]
  );
  const finishTimeText = useMemo(() => {
    const activeSpeed = isHoldSpeedActive ? parsedHoldSpeed : playbackSpeed;
    const msLeft = Math.max(0, (remainingSeconds / Math.max(0.25, activeSpeed)) * 1000);
    const endsAt = new Date(clockNow.getTime() + msLeft);
    return endsAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }, [clockNow, remainingSeconds, playbackSpeed, isHoldSpeedActive, parsedHoldSpeed]);
  const chunkCount = Math.ceil(title.episodes.length / EPISODES_PER_PAGE);
  const visibleEpisodes = useMemo(() => {
    const start = activeChunk * EPISODES_PER_PAGE;
    return title.episodes.slice(start, start + EPISODES_PER_PAGE);
  }, [title.episodes, activeChunk]);

  const [episodeThumbs, setEpisodeThumbs] = useState<Record<string, string | null>>({});

  useEffect(() => {
    setEpisodeThumbs({});
  }, [title.id]);

  const visibleEpisodesKey = useMemo(
    () => visibleEpisodes.map((ep) => ep.id).join('|'),
    [visibleEpisodes]
  );

  useEffect(() => {
    if (visibleEpisodes.length === 0 || !title.title) return;
    const controller = new AbortController();

    (async () => {
      const kitsuResults = await loadKitsuThumbnailsForEpisodes(
        title.title,
        visibleEpisodes,
        title.englishTitle,
        controller.signal,
        (epId, thumbUrl) => {
          if (controller.signal.aborted || !thumbUrl) return;
          setEpisodeThumbs((prev) =>
            prev[epId] === thumbUrl ? prev : { ...prev, [epId]: thumbUrl }
          );
        }
      );

      if (controller.signal.aborted) return;
      const missingForTmdb = visibleEpisodes.filter((ep) => !kitsuResults[ep.id]);
      if (missingForTmdb.length > 0) {
        await loadTmdbThumbnailsForEpisodes(
          title.title,
          missingForTmdb,
          title.englishTitle,
          controller.signal,
          (epId, stillUrl) => {
            if (controller.signal.aborted || !stillUrl) return;
            setEpisodeThumbs((prev) =>
              prev[epId] ? prev : { ...prev, [epId]: stillUrl }
            );
          }
        );
      }
    })().catch(() => {});

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title.id, title.title, title.englishTitle, visibleEpisodesKey]);

  const seasonNumbers = useMemo(() => {
    const set = new Set<number>();
    title.episodes.forEach((ep) => set.add(ep.season));
    return Array.from(set).sort((a, b) => a - b);
  }, [title.episodes]);

  const isLandscapeMode = isTvMode || (!portraitOverride && (isLandscape || isFullscreen));
  const isControlledEmbed = isEmbedStream && activeIframeConfig.type === 'anipm';
  const isGenericEmbed = isEmbedStream && activeIframeConfig.type !== 'anipm';
  const arePlayerControlsShown = isGenericEmbed || controlsVisible;
  const skipIntroWindowStart = streamIntro ? Math.max(0, streamIntro.start - 2) : 0;
  const skipIntroWindowEnd = streamIntro
    ? Math.max(streamIntro.end, skipJumpSeconds)
    : Math.max(skipJumpSeconds + 15, 240);
  const showSkipIntro =
    skipButtonEnabled &&
    Boolean(activeStreamUrl) &&
    !isLoadingEpisode &&
    !embedError &&
    !introSkipped &&
    currentSeconds >= skipIntroWindowStart &&
    currentSeconds < skipIntroWindowEnd &&
    (isLandscapeMode || controlsVisible);
  const relativeAge = getRelativeAgeLabel(title.year);
  const popularityText = getPopularityLabel(title);
  const viewsCount = Math.max(12, episode.number * 4 + 8);
  const likeCount = reaction === 'like' ? 1 : 0;
  const dislikeCount = reaction === 'dislike' ? 1 : 0;

  const sheetOverlay =
    !isPiP && activeSheet ? (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Player options"
        onClick={(e) => {
          e.stopPropagation();
          if (e.target === e.currentTarget) setActiveSheet(null);
        }}
        onTouchEnd={(e) => e.stopPropagation()}
        className={`z-[80] bg-black/80 flex justify-center ${
          isLandscapeMode
            ? 'absolute inset-0 items-center p-3 sm:p-5'
            : isTvMode
              ? 'fixed inset-0 mx-auto max-w-3xl items-center p-5'
              : 'fixed inset-0 mx-auto max-w-[430px] items-end'
        }`}
      >
        <div
          className={`w-full bg-[#121318] border border-white/15 text-white flex flex-col overflow-hidden shadow-2xl ${
            isLandscapeMode
              ? 'max-w-3xl max-h-[calc(100dvh-28px)] rounded-2xl p-4 sm:p-5'
              : isTvMode
                ? 'max-w-3xl max-h-[calc(100dvh-32px)] rounded-2xl p-5'
                : 'max-h-[85dvh] border-b-0 rounded-t-2xl p-4 pb-6'
          }`}
        >
          <div
            data-tv-row="true"
            className={`flex items-center justify-between gap-2 shrink-0 ${
              isLandscapeMode ? 'pb-2.5 border-b border-white/10 mb-3' : 'pb-3'
            }`}
          >
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-white truncate">
                {activeSheet === 'settings'
                  ? 'Playback Settings'
                  : activeSheet === 'audio'
                    ? 'Audio Track'
                    : activeSheet === 'server'
                      ? 'BURG Playback Streams'
                      : activeSheet === 'episodes'
                        ? `Episodes · ${title.title}`
                        : activeSheet === 'external'
                          ? 'External Player'
                          : 'Cast to Device'}
              </h3>
              {isLandscapeMode && (
                <p className="text-[11px] text-zinc-400 truncate mt-0.5">
                  EP {episode.number} · {activeServerConfig?.name || 'Auto'} · {formatShortAudioBadge(audioTrack)}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setActiveSheet(null)}
              aria-label="Close"
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-[#1F1F1F] hover:bg-[#2a2a2a] focus-visible:outline-2 focus-visible:outline-[#f47521] flex items-center justify-center text-white cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] pr-0.5">
            {activeSheet === 'episodes' && (
              <div className="space-y-2.5">
                {chunkCount > 1 && (
                  <div data-tv-row="true" className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                    {Array.from({ length: chunkCount }).map((_, idx) => {
                      const start = idx * EPISODES_PER_PAGE + 1;
                      const end = Math.min(title.episodes.length, (idx + 1) * EPISODES_PER_PAGE);
                      const active = idx === activeChunk;
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setActiveChunk(idx)}
                          className={`px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                            active ? 'bg-white text-black' : 'bg-[#1F1F1F] text-[#AAAAAA]'
                          }`}
                        >
                          {start}–{end}
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className={isLandscapeMode ? 'grid grid-cols-2 gap-2' : 'space-y-2'}>
                  {visibleEpisodes.map((ep) => {
                    const isCurrent = ep.id === episode.id;
                    const isEpWatched =
                      watchedEpisodeIds.includes(ep.id) || markedWatchedRef.current.has(ep.id);
                    return (
                      <button
                        key={ep.id}
                        type="button"
                        data-tv-autofocus={isCurrent ? 'true' : undefined}
                        onClick={() => {
                          setActiveSheet(null);
                          flushProgressNow();
                          onSelectEpisode(ep);
                        }}
                        className={`w-full px-3 py-2 rounded-xl flex items-center justify-between gap-2.5 text-left cursor-pointer border ${
                          isCurrent
                            ? 'bg-[#262626] border-[#f47521] text-white'
                            : 'bg-[#1F1F1F] hover:bg-[#262626] border-transparent text-white'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-[11px] font-bold text-[#f47521]">
                            Episode {ep.number}
                            {isEpWatched ? ' · Watched' : ''}
                          </p>
                          <p className="text-xs sm:text-sm font-semibold truncate">{ep.title}</p>
                        </div>
                        <Play className="w-3.5 h-3.5 shrink-0 text-white" />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {activeSheet === 'audio' && (
              <div className="space-y-2.5">
                <p className="text-[11px] text-zinc-400 px-0.5">
                  {resolvedAudioOptions.length > 1
                    ? `${resolvedAudioOptions.length} audio tracks available on this source for EP ${episode.number}`
                    : `Available audio on this source for EP ${episode.number}`}
                </p>
                <div className={isLandscapeMode ? 'grid grid-cols-2 gap-2' : 'space-y-2'}>
                  {resolvedAudioOptions.map((track) => {
                    const selected =
                      audioTrack.toLowerCase() === track.label.toLowerCase() ||
                      (playbackOptionsRef.current.audioTrackId &&
                        playbackOptionsRef.current.audioTrackId === (track.subjectId || track.id));
                    return (
                      <button
                        key={`${track.id}-${track.label}`}
                        type="button"
                        onClick={() => {
                          const nextMode: 'sub' | 'dub' =
                            track.isOriginal ||
                            track.langCode === 'ja' ||
                            track.langCode === 'zh' ||
                            track.langCode === 'ko'
                              ? 'sub'
                              : 'dub';
                          manualAudioOverrideRef.current = track.label;
                          audioLangRef.current = nextMode;
                          playbackOptionsRef.current.audioTrackId = track.subjectId || track.id;
                          playbackOptionsRef.current.audioName = track.label;
                          setAudioTrack(track.label);
                          setEmbedError(null);
                          const mappedPrefLang =
                            track.langCode === 'hi'
                              ? 'Hindi'
                              : track.langCode === 'en'
                                ? 'English'
                                : track.langCode === 'ja'
                                  ? 'Japanese'
                                  : undefined;
                          if (mappedPrefLang) {
                            onUpdatePlayerSettings?.({
                              defaultAudio: nextMode === 'dub' ? 'DUB' : 'SUB',
                              preferDubbedAudio: nextMode === 'dub',
                              preferredAudioLanguage: mappedPrefLang,
                            });
                          }
                          setActiveSheet(null);

                          if (track.hlsIdx !== undefined && hlsRef.current) {
                            hlsRef.current.audioTrack = track.hlsIdx;
                            showServerNotice(`Audio switched to ${track.label}`);
                            return;
                          }

                          const exactTime = videoRef.current?.currentTime ?? liveSecondsRef.current;
                          changeAudio(nextMode, {
                            animeId: title.id,
                            episodeNumber: episode.number,
                            startSeconds: exactTime,
                            skipDomUpdate: true,
                            playbackOptions: playbackOptionsRef.current,
                          });
                          if (activeIframeTypeRef.current === 'anipm' && aniPmReadyRef.current) {
                            postEmbedCommand('audio', nextMode);
                            showServerNotice(`Audio switched to ${track.label}`);
                          } else if (selectedServer) {
                            showServerNotice(`Audio switched to ${track.label}`);
                            void loadPlaybackServer(selectedServer, exactTime, isPlaying, true);
                          }
                        }}
                        className={`w-full px-3.5 py-2.5 rounded-xl flex items-center justify-between text-xs sm:text-sm font-semibold cursor-pointer ${
                          selected ? 'bg-white text-black' : 'bg-[#1F1F1F] text-white hover:bg-[#2a2a2a]'
                        }`}
                      >
                        <span className="truncate">{track.label}</span>
                        {selected && <Check className="w-4 h-4 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {activeSheet === 'server' && (
              <div className="space-y-2.5">
                <p className="text-[11px] text-zinc-400 px-0.5">
                  All streams play inside BURG. Switch anytime if playback is slow or unavailable.
                </p>

                <div className={isLandscapeMode ? 'grid grid-cols-2 gap-2' : 'space-y-2'}>
                  {availableServers.length === 0 ? (
                    <div className="col-span-full py-5 px-3 rounded-xl bg-[#141519] border border-zinc-800/80 text-center">
                      <p className="text-xs font-semibold text-white">
                        No servers enabled. Enable a server in Settings &rarr; Servers.
                      </p>
                    </div>
                  ) : (
                    availableServers.map((srv) => {
                      const selected = selectedServer === srv.id;
                      const langSummary = (
                        srv.languages && srv.languages.length > 0 ? srv.languages : ['Sub', 'Dub']
                      ).join(' / ');
                      return (
                        <button
                          key={srv.id}
                          type="button"
                          onClick={() => handleManualServerSwitch(srv.id)}
                          className={`w-full px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-3 text-xs sm:text-sm font-semibold cursor-pointer transition-colors ${
                            selected
                              ? 'bg-[#1d1612] border border-[#f47521]/75 text-white'
                              : 'bg-[#141519] hover:bg-[#1c1e24] border border-zinc-800/80 text-white'
                          }`}
                        >
                          <div className="min-w-0 flex-1 text-left">
                            <span className="block truncate font-bold text-white">
                              {srv.name}
                            </span>
                            <span className="block text-[10.5px] font-normal text-zinc-400 mt-0.5 truncate">
                              {srv.hd ? 'HD' : 'SD'} · {langSummary}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {srv.tag === 'Fast' && (
                              <span className="text-[10.5px] font-semibold text-[#f47521] whitespace-nowrap">
                                Fast
                              </span>
                            )}
                            {selected && (
                              <span className="w-5 h-5 rounded-full bg-[#f47521] flex items-center justify-center shrink-0">
                                <Check className="w-3 h-3 text-black" strokeWidth={3} />
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {activeSheet === 'cast' && (
              <div className="space-y-2.5 text-xs text-[#AAAAAA]">
                {iosAirPlayEnabled &&
                (activePlatform === 'ios' || isAirPlayAvailable(videoRef.current)) ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const v = videoRef.current as
                          | (HTMLVideoElement & { webkitShowPlaybackTargetPicker?: () => void })
                          | null;
                        if (!isEmbedStream && v?.webkitShowPlaybackTargetPicker) {
                          v.webkitShowPlaybackTargetPicker();
                        } else {
                          showServerNotice(
                            'Switch to a direct stream server or use iOS Control Center Screen Mirroring for embed players.'
                          );
                        }
                      }}
                      className="w-full p-3 rounded-xl bg-white text-black font-bold flex items-center justify-between cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Cast className="w-4 h-4" />
                        <span>Open Apple AirPlay Picker</span>
                      </span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                    <p className="px-1 leading-relaxed">
                      Stream directly to Apple TV or AirPlay 2 TVs on your Wi-Fi network.
                    </p>
                  </>
                ) : (
                  <>
                    <div className="p-3 rounded-xl bg-[#1F1F1F] text-white flex items-center justify-between">
                      <span className="font-semibold">Searching for nearby TV / Cast devices...</span>
                      <Loader2 className="w-4 h-4 animate-spin text-white" />
                    </div>
                    <p className="px-1">
                      Ensure your device and TV are connected to the same Wi-Fi network.
                    </p>
                  </>
                )}
              </div>
            )}

            {activeSheet === 'external' && (
              <div className="space-y-2.5 text-xs">
                <p className="text-[#AAAAAA] px-0.5 leading-relaxed">
                  Send <span className="text-white font-semibold">{title.title} · EP {episode.number}</span> to an external video app
                  {activePlatform === 'ios'
                    ? ' on iOS/iPadOS'
                    : activePlatform === 'windows'
                      ? ' on Windows'
                      : ''}
                  .
                </p>
                {activeStreamUrl ? (
                  <>
                    {(() => {
                      const choices = getExternalPlayerChoicesForSheet(activePlatform);
                      return (
                        <div className={`grid gap-2 ${choices.length >= 4 ? 'grid-cols-2' : 'grid-cols-3'}`}>
                          {choices.map((appName) => {
                            const isPreferred = externalPlayerApp === appName;
                            const href = buildExternalPlayerUrl(
                              appName,
                              activeStreamUrl,
                              `${title.title} EP ${episode.number}`,
                              activePlatform
                            );
                            return (
                              <a
                                key={appName}
                                href={href}
                                onClick={() => showServerNotice(`Opening in ${appName}...`)}
                                className={`py-2 px-2 rounded-xl text-center font-bold transition-colors ${
                                  isPreferred
                                    ? 'bg-[#f47521] text-black'
                                    : 'bg-[#1F1F1F] hover:bg-[#2a2a2a] text-white'
                                }`}
                              >
                                {appName}
                              </a>
                            );
                          })}
                        </div>
                      );
                    })()}
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard?.writeText(activeStreamUrl);
                          showServerNotice('Stream URL copied to clipboard');
                        } catch {
                          showServerNotice('Copy failed on this browser');
                        }
                      }}
                      className="w-full py-2 px-3 rounded-xl bg-[#1F1F1F] hover:bg-[#2a2a2a] flex items-center justify-between font-semibold text-white cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Copy className="w-4 h-4" />
                        <span>Copy stream URL</span>
                      </span>
                      <span className="text-[11px] text-[#AAAAAA]">Playback Link</span>
                    </button>
                  </>
                ) : (
                  <p className="py-3 text-center text-[#AAAAAA]">
                    Wait for episode stream to resolve first...
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setActiveSheet(null);
                    setIsPlaying(true);
                  }}
                  className="w-full py-2 rounded-full bg-white text-black font-bold cursor-pointer"
                >
                  Play inside BURG instead
                </button>
              </div>
            )}

            {activeSheet === 'settings' && (
              <div className={isLandscapeMode ? 'space-y-3' : 'space-y-3.5'}>
                <div className={isLandscapeMode ? 'grid grid-cols-2 gap-3' : 'space-y-3.5'}>
                  <div className="space-y-1.5">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#AAAAAA]">
                      Quality
                    </span>
                    <div
                      data-tv-row="true"
                      className={`grid gap-1.5 ${
                        streamSources.some((s) => s.quality === '360p')
                          ? 'grid-cols-5'
                          : 'grid-cols-4'
                      }`}
                    >
                      {(streamSources.some((s) => s.quality === '360p')
                        ? (['Auto', '1080p', '720p', '480p', '360p'] as const)
                        : (['Auto', '1080p', '720p', '480p'] as const)
                      ).map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => handleQualitySwitch(q)}
                          className={`app-press rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                            isLandscapeMode ? 'py-1.5' : 'py-2'
                          } ${
                            quality === q
                              ? 'bg-[#f47521] text-black'
                              : 'bg-[#1F1F1F] hover:bg-[#2a2a2a] text-white'
                          }`}
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#AAAAAA]">
                      Playback Speed
                    </span>
                    <div data-tv-row="true" className="grid grid-cols-5 gap-1.5">
                      {([0.5, 1, 1.25, 1.5, 2] as const).map((spd) => (
                        <button
                          key={spd}
                          type="button"
                          onClick={() => {
                            triggerHaptic('light');
                            setPlaybackSpeed(spd);
                            playbackOptionsRef.current.playbackSpeed = spd;
                            onUpdatePlayerSettings?.({
                              playbackSpeed: `${spd}x` as AppSettings['playbackSpeed'],
                            });
                            if (activeIframeTypeRef.current === 'anipm') {
                              postEmbedCommand('speed', spd);
                            } else if (isEmbedStream) {
                              postEmbedCommand('speed', spd);
                              if (selectedServer) {
                                void loadPlaybackServer(selectedServer, currentSeconds, isPlaying, true);
                              }
                            }
                            showServerNotice(`Speed set to ${spd}x`);
                          }}
                          className={`app-press rounded-lg text-[11px] font-bold font-mono cursor-pointer ${
                            isLandscapeMode ? 'py-1.5' : 'py-2'
                          } ${
                            playbackSpeed === spd
                              ? 'bg-white text-black'
                              : 'bg-[#1F1F1F] hover:bg-[#2a2a2a] text-white'
                          }`}
                        >
                          {spd}x
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#AAAAAA]">
                      Screen Ratio
                    </span>
                    <div data-tv-row="true" className="grid grid-cols-4 gap-1.5">
                      {(['Normal', 'Fit', 'Zoom', 'Stretch'] as const).map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => {
                            triggerHaptic('light');
                            setScreenSize(sz);
                            onUpdatePlayerSettings?.({ defaultScreenSize: sz });
                            showServerNotice(`Screen ratio: ${sz}`);
                          }}
                          className={`app-press rounded-lg text-[11px] font-bold cursor-pointer ${
                            isLandscapeMode ? 'py-1.5' : 'py-2'
                          } ${
                            screenSize === sz
                              ? 'bg-white text-black'
                              : 'bg-[#1F1F1F] hover:bg-[#2a2a2a] text-white'
                          }`}
                        >
                          {sz}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#AAAAAA]">
                      Buffer Size
                    </span>
                    <div data-tv-row="true" className="grid grid-cols-3 gap-1.5">
                      {(['Automatic', '5s', '10s', '20s', '30s', '60s'] as const).map((buf) => (
                        <button
                          key={buf}
                          type="button"
                          onClick={() => {
                            triggerHaptic('light');
                            onUpdatePlayerSettings?.({ bufferSize: buf });
                            showServerNotice(`Buffer size: ${buf}`);
                          }}
                          className={`app-press rounded-lg text-[11px] font-bold cursor-pointer truncate px-1 ${
                            isLandscapeMode ? 'py-1.5' : 'py-2'
                          } ${
                            bufferSize === buf
                              ? 'bg-white text-black'
                              : 'bg-[#1F1F1F] hover:bg-[#2a2a2a] text-white'
                          }`}
                        >
                          {buf === 'Automatic' ? 'Auto' : buf}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#AAAAAA]">
                      Subtitle Language
                    </span>
                    <div data-tv-row="true" className="grid grid-cols-4 gap-1.5">
                      {subtitleLanguageOptions.map((langOpt) => (
                        <button
                          key={langOpt}
                          type="button"
                          onClick={() => {
                            setSubtitlesOn(true);
                            playbackOptionsRef.current.subtitlesEnabled = true;
                            playbackOptionsRef.current.subtitleLanguage = langOpt;
                            onUpdatePlayerSettings?.({
                              subtitlesEnabled: true,
                              subtitleLanguage: langOpt,
                            });
                            postEmbedCommand('subtitle', { enabled: true, language: langOpt });
                            if (
                              isEmbedStream &&
                              activeIframeTypeRef.current !== 'anipm' &&
                              selectedServer
                            ) {
                              void loadPlaybackServer(selectedServer, currentSeconds, isPlaying, true);
                            }
                            showServerNotice(`Subtitles: ${langOpt}`);
                          }}
                          className={`rounded-lg text-[11px] font-bold cursor-pointer truncate px-1 ${
                            isLandscapeMode ? 'py-1.5' : 'py-2'
                          } ${
                            subtitleLanguage === langOpt && subtitlesOn
                              ? 'bg-white text-black'
                              : 'bg-[#1F1F1F] hover:bg-[#2a2a2a] text-white'
                          }`}
                        >
                          {langOpt}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#AAAAAA]">
                        Subtitle Sync Delay
                      </span>
                      <span className="text-[10.5px] font-mono font-bold text-[#f47521] tabular-nums">
                        {subDelay === 0 ? '0.0s' : `${subDelay > 0 ? '+' : ''}${subDelay.toFixed(1)}s`}
                      </span>
                    </div>
                    <div data-tv-row="true" className="grid grid-cols-5 gap-1">
                      {([-0.5, -0.1, 0, 0.1, 0.5] as const).map((delta) => (
                        <button
                          key={delta}
                          type="button"
                          onClick={() => {
                            const next =
                              delta === 0
                                ? 0
                                : Math.max(-10, Math.min(10, Math.round((subDelay + delta) * 10) / 10));
                            setSubDelay(next);
                            playbackOptionsRef.current.subtitleDelaySeconds = next;
                            onUpdatePlayerSettings?.({ subtitleDelaySeconds: next });
                            postEmbedCommand('subtitleDelay', next);
                            showServerNotice(
                              next === 0
                                ? 'Subtitle sync reset (0.0s)'
                                : `Subtitle sync: ${next > 0 ? '+' : ''}${next.toFixed(1)}s`
                            );
                          }}
                          className="py-1.5 rounded-lg bg-[#1F1F1F] hover:bg-[#2a2a2a] focus-visible:outline-2 focus-visible:outline-[#f47521] text-[10.5px] font-bold text-white cursor-pointer"
                        >
                          {delta === 0 ? 'Reset' : `${delta > 0 ? '+' : ''}${delta}s`}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[10.5px] font-bold uppercase tracking-wider text-[#AAAAAA]">
                        Audio Sync Delay
                      </span>
                      <span className="text-[10.5px] font-mono font-bold text-[#f47521] tabular-nums">
                        {audioDelay === 0
                          ? '0.0s'
                          : `${audioDelay > 0 ? '+' : ''}${audioDelay.toFixed(1)}s`}
                      </span>
                    </div>
                    <div data-tv-row="true" className="grid grid-cols-5 gap-1">
                      {([-0.5, -0.2, 0, 0.2, 0.5] as const).map((delta) => (
                        <button
                          key={delta}
                          type="button"
                          onClick={() => {
                            const next =
                              delta === 0
                                ? 0
                                : Math.max(0, Math.min(5, Math.round((audioDelay + delta) * 10) / 10));
                            setAudioDelay(next);
                            playbackOptionsRef.current.audioDelaySeconds = next;
                            onUpdatePlayerSettings?.({ audioDelaySeconds: next });
                            postEmbedCommand('audioDelay', next);
                            showServerNotice(
                              next === 0
                                ? 'Audio delay reset (0.0s)'
                                : `Audio delay: +${next.toFixed(1)}s`
                            );
                          }}
                          className="py-1.5 rounded-lg bg-[#1F1F1F] hover:bg-[#2a2a2a] focus-visible:outline-2 focus-visible:outline-[#f47521] text-[10.5px] font-bold text-white cursor-pointer"
                        >
                          {delta === 0 ? 'Reset' : `${delta > 0 ? '+' : ''}${delta}s`}
                        </button>
                      ))}
                    </div>
                    {(audioFxStatus !== 'idle' || audioDelay < 0) && (
                      <p className="text-[10px] leading-tight text-[#AAAAAA]">
                        {audioFxStatus === 'embed'
                          ? 'External embed handles its own audio timing & levels.'
                          : audioFxStatus === 'cors-limited'
                            ? 'Direct external stream restricts browser audio FX.'
                            : audioFxStatus === 'error'
                              ? 'Browser audio FX unavailable for this stream.'
                              : audioDelay < 0
                                ? 'Browser audio can delay forward (0s–+5s); use Subtitle Sync for negative offsets.'
                                : `Audio FX active${normalizeAudio ? ' · Normalized' : ''}${
                                    audioDelay > 0 ? ` · +${audioDelay.toFixed(1)}s` : ''
                                  }`}
                      </p>
                    )}
                  </div>
                </div>

                <div data-tv-row="true" className={isLandscapeMode ? 'grid grid-cols-2 gap-2.5' : 'space-y-2'}>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !subtitlesOn;
                      setSubtitlesOn(next);
                      playbackOptionsRef.current.subtitlesEnabled = next;
                      onUpdatePlayerSettings?.({ subtitlesEnabled: next });
                      postEmbedCommand('subtitle', { enabled: next, language: subtitleLanguage });
                      if (
                        isEmbedStream &&
                        activeIframeTypeRef.current !== 'anipm' &&
                        selectedServer
                      ) {
                        void loadPlaybackServer(selectedServer, currentSeconds, isPlaying, true);
                      }
                    }}
                    className={`w-full px-3 rounded-xl bg-[#1F1F1F] hover:bg-[#2a2a2a] focus-visible:outline-2 focus-visible:outline-[#f47521] flex items-center justify-between text-xs font-semibold text-white cursor-pointer ${
                      isLandscapeMode ? 'py-2.5 min-h-[40px]' : 'py-2.5'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 truncate">
                      <Captions className="w-4 h-4 text-white shrink-0" />
                      <span className="truncate">Subtitles ({subtitleLanguage})</span>
                    </span>
                    <span
                      className={`text-[10.5px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                        subtitlesOn ? 'bg-white text-black' : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      {subtitlesOn ? 'ON' : 'OFF'}
                    </span>
                  </button>

                  {onUpdateSubtitleSettings && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSheet(null);
                        setSubtitleModalOpen(true);
                      }}
                      className={`w-full px-3 rounded-xl bg-[#1F1F1F] hover:bg-[#2a2a2a] focus-visible:outline-2 focus-visible:outline-[#f47521] flex items-center justify-between text-xs font-semibold text-white cursor-pointer ${
                        isLandscapeMode ? 'py-2.5 min-h-[40px]' : 'py-2.5'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2 truncate">
                        <Captions className="w-4 h-4 text-white shrink-0" />
                        <span className="truncate">Subtitle Appearance</span>
                      </span>
                      <ChevronRight className="w-4 h-4 text-[#AAAAAA] shrink-0" />
                    </button>
                  )}

                  {isLandscapeMode && (
                    <>
                      <button
                        type="button"
                        onClick={() => setActiveSheet('server')}
                        className="w-full py-2.5 min-h-[40px] px-3 rounded-xl bg-[#1F1F1F] hover:bg-[#2a2a2a] focus-visible:outline-2 focus-visible:outline-[#f47521] flex items-center justify-between text-xs font-semibold text-white cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-2 truncate">
                          <Server className="w-4 h-4 text-[#f47521] shrink-0" />
                          <span className="truncate">Server · {activeServerConfig?.name || 'Switch'}</span>
                        </span>
                        <ChevronRight className="w-4 h-4 text-[#AAAAAA] shrink-0" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveSheet('audio')}
                        className="w-full py-2.5 min-h-[40px] px-3 rounded-xl bg-[#1F1F1F] hover:bg-[#2a2a2a] focus-visible:outline-2 focus-visible:outline-[#f47521] flex items-center justify-between text-xs font-semibold text-white cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-2 truncate">
                          <Volume2 className="w-4 h-4 text-[#f47521] shrink-0" />
                          <span className="truncate">Audio · {formatShortAudioBadge(audioTrack)}</span>
                        </span>
                        <ChevronRight className="w-4 h-4 text-[#AAAAAA] shrink-0" />
                      </button>
                    </>
                  )}
                </div>

                <div data-tv-row="true" className={`grid gap-2 ${isLandscapeMode ? 'grid-cols-3' : 'grid-cols-2'}`}>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveSheet(null);
                      toggleFullscreen();
                    }}
                    className={`px-3 rounded-xl bg-[#1F1F1F] hover:bg-[#2a2a2a] flex items-center justify-center gap-1.5 text-xs font-semibold text-white cursor-pointer ${
                      isLandscapeMode ? 'py-2' : 'py-2.5'
                    }`}
                  >
                    {isFullscreen ? (
                      <Minimize2 className="w-4 h-4 text-white shrink-0" />
                    ) : (
                      <Maximize2 className="w-4 h-4 text-white shrink-0" />
                    )}
                    <span className="truncate">{isFullscreen ? 'Exit Full' : 'Fullscreen'}</span>
                  </button>
                  {miniPlayerEnabled && (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSheet(null);
                        togglePiP();
                      }}
                      className={`px-3 rounded-xl bg-[#1F1F1F] hover:bg-[#2a2a2a] flex items-center justify-center gap-1.5 text-xs font-semibold text-white cursor-pointer ${
                        isLandscapeMode ? 'py-2' : 'py-2.5'
                      }`}
                    >
                      <PictureInPicture2 className="w-4 h-4 text-white shrink-0" />
                      <span className="truncate">Mini Player</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveSheet('external')}
                    className={`px-3 rounded-xl bg-[#1F1F1F] hover:bg-[#2a2a2a] flex items-center justify-between text-xs font-semibold text-white cursor-pointer ${
                      isLandscapeMode ? 'py-2' : 'col-span-2 py-2.5'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5 truncate">
                      <ExternalLink className="w-4 h-4 text-white shrink-0" />
                      <span className="truncate">External Player</span>
                    </span>
                    <ChevronRight className="w-4 h-4 text-[#AAAAAA] shrink-0" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    ) : null;

  return (
    <div
      ref={playerBoxRef}
      id="playerBox"
      role={isPiP ? 'region' : 'dialog'}
      aria-modal={!isPiP}
      aria-label={isPiP ? `Floating player: ${title.title}` : `Playing ${title.title}`}
      data-tv-handles-back={!isPiP ? 'true' : undefined}
      data-tv-player-handles-keys={
        isTvMode && !activeSheet && !subtitleModalOpen && !recapOpen && !controlsVisible && !isEmbedStream
          ? 'true'
          : undefined
      }
      onFocusCapture={(e) => {
        const focusEl = e.target as HTMLElement | null;
        if (!focusEl?.closest('button, input, a, select, [role="slider"], [role="switch"]')) {
          return;
        }
        if (!controlsVisibleRef.current) setControlsVisible(true);
        bumpControlsActivity();
      }}
      onPointerMove={
        isLandscapeMode && !isPiP
          ? (e) => {
              if (e.pointerType !== 'mouse') return;
              if (Date.now() - lastTouchTimeRef.current < 1000) return;
              if (Math.abs(e.movementX) === 0 && Math.abs(e.movementY) === 0) return;
              if (!controlsVisibleRef.current) setControlsVisible(true);
              bumpControlsActivity();
            }
          : undefined
      }
      className={
        isPiP
          ? `fixed inset-x-0 z-[90] flex justify-end pointer-events-none ${
              isLandscapeMode
                ? 'bottom-4 px-4 max-w-none'
                : 'bottom-[74px] md:bottom-5 max-w-[430px] mx-auto px-3'
            }`
          : 'fixed inset-0 z-[90] w-full h-full bg-[#000000] text-white flex justify-center overflow-hidden'
      }
    >
      <div
        className={
          isPiP
            ? 'pointer-events-auto'
            : `w-full h-full bg-[#000000] flex overflow-hidden ${
                isLandscapeMode
                  ? 'flex-row max-w-none'
                  : 'flex-col max-w-[430px] mx-auto'
              }`
        }
      >
        {/* 1. VIDEO PLAYER: Cropped 260px in Portrait, Full/Split Viewport in Landscape, Compact in PiP */}
        <div
          ref={frameRef}
          onClick={isPiP ? togglePiP : undefined}
          className={`relative bg-[#000000] shrink-0 overflow-hidden select-none [-webkit-tap-highlight-color:transparent] ${
            isPiP
              ? 'w-[200px] aspect-video rounded-2xl border border-white/20 shadow-2xl cursor-pointer group'
              : isLandscapeMode
                ? showLandscapeChat
                  ? 'flex-1 min-w-0 h-full'
                  : 'w-full h-full'
                : 'w-full h-[260px] rounded-xl mb-[18px]'
          }`}
        >
          {/* Poster Fallback + Live Video Element Fed by /api/stream */}
          <style>{cueStyleCss}</style>
          <div
            id="mainVideo"
            onClick={isPiP || isEmbedStream ? undefined : handleStageTap}
            onTouchStart={isPiP || isEmbedStream ? undefined : handleStageTouchStart}
            onTouchEnd={isPiP || isEmbedStream ? undefined : handleStageTouchEnd}
            onDoubleClick={isPiP || isEmbedStream ? undefined : handleStageDoubleClick}
            onPointerDown={handleStagePointerDown}
            onPointerMove={handleStagePointerMove}
            onPointerUp={handleStagePointerEnd}
            onPointerCancel={handleStagePointerEnd}
            onPointerLeave={handleStagePointerEnd}
            onContextMenu={(e) => {
              if (holdToChangeSpeed && !isEmbedStream) e.preventDefault();
            }}
            style={{
              filter: brightnessLevel !== 1 ? `brightness(${brightnessLevel.toFixed(2)})` : undefined,
            }}
            className="absolute inset-0 w-full h-full bg-[#000000] [touch-action:manipulation] [-webkit-tap-highlight-color:transparent]"
          >
            {!(isEmbedStream && activeStreamUrl) && (
              <MediaImage
                src={title.coverExtraLarge || title.poster || episode.thumbnail}
                alt={`${title.title} Episode ${episode.number}`}
                fallbackTitle={title.title}
                priority
                className={`absolute inset-0 w-full h-full object-cover pointer-events-none transition-opacity duration-300 ${
                  activeStreamUrl && videoReady
                    ? 'opacity-0'
                    : isPlaying && !isLoadingEpisode
                      ? 'opacity-100'
                      : 'opacity-100 brightness-75'
                }`}
              />
            )}
            {isEmbedStream ? (
              <div
                className={`w-full h-full overflow-hidden transition-transform duration-200 ${
                  screenSize === 'Zoom'
                    ? 'scale-[1.2]'
                    : screenSize === 'Fit'
                      ? 'scale-[1.06]'
                      : screenSize === 'Stretch'
                        ? 'scale-x-[1.22] scale-y-[1.02]'
                        : 'scale-100'
                }`}
              >
                {activeIframeConfig.type === 'anipm' ? (
                  <iframe
                    id="myPlayer"
                    ref={attachEmbedIframeRef}
                    key={`anipm-${selectedServer}-${iframeInstanceKey}`}
                    data-burg-embed="true"
                    data-server-type="anipm"
                    src={activeStreamUrl}
                    title={`${title.title} Episode ${episode.number}`}
                    frameBorder={0}
                    referrerPolicy={activeIframeConfig.referrerPolicy}
                    allow="autoplay; fullscreen; picture-in-picture; encrypted-media; screen-wake-lock"
                    allowFullScreen
                    onLoad={finishEmbedLoadWithDelay}
                    onError={() => {
                      if (!activeStreamUrl) return;
                      clearServerWatchdog();
                      clearEmbedLoadTimers();
                      setIsLoadingEpisode(false);
                      setStreamDebugInfo({ status: 'IFRAME_LOAD_ERROR', url: activeStreamUrl });
                      setEmbedError('Playback stream failed to load. Please retry.');
                    }}
                    className={`relative z-[30] block w-full border-0 bg-[#000000] ${
                      isPiP
                        ? 'h-full pointer-events-none'
                        : isLandscapeMode
                          ? 'h-full mt-0'
                          : 'h-[316px] -mt-[4px]'
                    }`}
                  />
                ) : (
                  <iframe
                    id="myPlayer"
                    ref={attachEmbedIframeRef}
                    key={`${activeIframeConfig.type}-${selectedServer}-${iframeInstanceKey}`}
                    data-burg-embed="true"
                    data-server-type={activeIframeConfig.type}
                    src={activeStreamUrl}
                    title={`${title.title} Episode ${episode.number}`}
                    frameBorder={0}
                    referrerPolicy={activeIframeConfig.referrerPolicy}
                    allow={activeIframeConfig.allow}
                    allowFullScreen
                    onLoad={finishEmbedLoadWithDelay}
                    onError={() => {
                      if (!activeStreamUrl) return;
                      clearServerWatchdog();
                      clearEmbedLoadTimers();
                      setIsLoadingEpisode(false);
                      setStreamDebugInfo({ status: 'IFRAME_LOAD_ERROR', url: activeStreamUrl });
                      setEmbedError('Playback stream failed to load. Try another stream.');
                    }}
                    className={`relative z-[30] block w-full border-0 bg-[#000000] ${
                      isPiP
                        ? 'h-full pointer-events-none'
                        : isLandscapeMode || isGenericEmbed
                          ? 'h-full mt-0'
                          : 'h-[316px] -mt-[4px]'
                    }`}
                  />
                )}
              </div>
            ) : (
              <video
                id="myPlayer"
                key={`${selectedServer || 'none'}-${usesHlsJs ? 'hls' : 'direct'}`}
                ref={videoRef}
                src={usesHlsJs ? undefined : activeStreamUrl || undefined}
                poster={title.coverExtraLarge || title.poster || episode.thumbnail}
                playsInline
                disablePictureInPicture={!miniPlayerEnabled}
                {...({ 'x-webkit-airplay': iosAirPlayEnabled ? 'allow' : 'deny' } as Record<
                  string,
                  string
                >)}
                preload={
                  bufferSize === '5s' || bufferSize === '10s'
                    ? 'metadata'
                    : 'auto'
                }
                autoPlay={false}
                crossOrigin={isSameOriginMediaUrl(activeStreamUrl) ? 'anonymous' : undefined}
                onLoadedMetadata={handleVideoLoadedMetadata}
                onDurationChange={handleVideoLoadedMetadata}
                onCanPlay={handleVideoCanPlay}
                onLoadedData={handleVideoCanPlay}
                onWaiting={() => setIsBuffering(true)}
                onPlaying={(e) => {
                  const effectiveRate = isHoldSpeedActive ? parsedHoldSpeed : playbackSpeed;
                  e.currentTarget.playbackRate =
                    Number.isFinite(effectiveRate) && effectiveRate > 0 ? effectiveRate : 1;
                  setIsBuffering(false);
                  setIsPlaying(true);
                  if (audioCtxRef.current?.state === 'suspended') {
                    void audioCtxRef.current.resume().catch(() => {});
                  }
                }}
                onPlay={(e) => {
                  const effectiveRate = isHoldSpeedActive ? parsedHoldSpeed : playbackSpeed;
                  e.currentTarget.playbackRate =
                    Number.isFinite(effectiveRate) && effectiveRate > 0 ? effectiveRate : 1;
                  if (audioCtxRef.current?.state === 'suspended') {
                    void audioCtxRef.current.resume().catch(() => {});
                  }
                }}
                onPause={() => setIsBuffering(false)}
                onProgress={handleVideoProgress}
                onTimeUpdate={handleVideoTimeUpdate}
                onEnded={handleVideoEnded}
                onError={() => handleVideoElementError()}
                className={`relative z-[1] w-full h-full transition-transform duration-200 ${
                  screenSize === 'Zoom'
                    ? 'object-cover'
                    : screenSize === 'Stretch'
                      ? 'object-fill'
                      : screenSize === 'Fit'
                        ? 'object-contain scale-[1.04]'
                        : 'object-contain'
                } transition-opacity duration-200 ${
                  activeStreamUrl && videoReady ? 'opacity-100' : 'opacity-0'
                }`}
              >
                {activeSubtitleTrackUrl && (
                  <track
                    key={activeSubtitleTrackUrl}
                    kind="subtitles"
                    label={subtitleLanguage || 'English'}
                    srcLang={(subtitleLanguage || 'en').slice(0, 2).toLowerCase()}
                    src={activeSubtitleTrackUrl}
                    default={subtitlesOn}
                  />
                )}
              </video>
            )}

            {!isEmbedStream && (
              <div
                className={`absolute inset-0 z-[2] bg-gradient-to-b from-black/65 via-black/25 to-black/75 pointer-events-none transition-opacity duration-200 ${
                  isPiP || controlsVisible ? 'opacity-100' : 'opacity-0'
                }`}
              />
            )}
          </div>

          {isPiP ? (
            <>
              <div className="absolute top-1.5 left-1.5 right-1.5 z-40 flex items-center justify-between gap-1">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    togglePiP();
                  }}
                  aria-label="Restore player"
                  className="w-7 h-7 rounded-full bg-black/70 hover:bg-black text-white flex items-center justify-center cursor-pointer"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
                <div className="flex items-center gap-1">
                  {!isEmbedStream && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsPlaying((p) => !p);
                      }}
                      aria-label={isPlaying ? 'Pause' : 'Play'}
                      className="w-7 h-7 rounded-full bg-black/70 hover:bg-black text-white flex items-center justify-center cursor-pointer"
                    >
                      {isPlaying ? (
                        <Pause className="w-3.5 h-3.5 fill-current" />
                      ) : (
                        <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      stopAllVideos();
                      onCloseRef.current();
                    }}
                    aria-label="Close player"
                    className="w-7 h-7 rounded-full bg-black/70 hover:bg-black text-white flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="absolute left-2 right-2 bottom-2 z-20 pointer-events-none">
                {subtitlesOn && !isLoadingEpisode && activeSubtitleCueText && (
                  <p className="text-[9px] text-white/95 font-medium truncate drop-shadow mb-0.5">
                    {activeSubtitleCueText}
                  </p>
                )}
                <p className="text-[11px] font-bold text-white truncate leading-tight">
                  {episode.title}
                </p>
                <p className="text-[9px] text-zinc-300 font-mono tabular-nums">
                  EP {episode.number} · {formatClock(currentSeconds)}
                </p>
              </div>
              <div className="absolute left-0 right-0 bottom-0 z-20 h-[2.5px] bg-white/25">
                <div className="h-full bg-[#f47521]" style={{ width: `${progressPct}%` }} />
              </div>
            </>
          ) : (
            <>
              {/* Subtitles Overlay (live WebVTT cues styled by Subtitle Settings on both Direct & Embed streams) */}
              {subtitlesOn && !isLoadingEpisode && activeSubtitleCueText && (
                <div
                  style={getSubtitlePositionStyle(
                    controlsVisible && !isEmbedStream
                      ? Math.min(
                          resolvedSubtitleSettings.subtitleVerticalPosition,
                          isLandscapeMode ? 76 : 68
                        )
                      : resolvedSubtitleSettings.subtitleVerticalPosition
                  )}
                  className="absolute left-3 right-3 z-[34] flex justify-center px-2 pointer-events-none transition-transform duration-150"
                >
                  <span
                    style={getSubtitleTextStyle(
                      resolvedSubtitleSettings,
                      isLandscapeMode ? 17 : 13
                    )}
                    className="inline-block px-2 py-0.5 rounded-md text-center max-w-[92%] whitespace-pre-line"
                  >
                    {activeSubtitleCueText}
                  </span>
                </div>
              )}

              {/* Hold-Speed Indicator Pill */}
              {isHoldSpeedActive && (
                <div className="absolute top-12 left-1/2 -translate-x-1/2 z-[36] px-3 py-1 rounded-full bg-black/80 border border-white/20 text-white text-xs font-bold pointer-events-none">
                  ▶▶ {holdSpeed} Speed
                </div>
              )}

              {/* Horizontal Drag-to-Seek Scrub Preview */}
              {dragSeekPreviewSeconds !== null && (
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-[36] px-4 py-2 rounded-2xl bg-black/85 border border-white/20 text-white text-xs font-mono font-bold tabular-nums pointer-events-none">
                  {formatClock(dragSeekPreviewSeconds)} / {formatClock(totalSeconds)}
                </div>
              )}

              {/* Brightness / Volume Vertical Swipe HUD */}
              {gestureHud && (
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-[36] px-3.5 py-2 rounded-2xl bg-black/85 border border-white/20 text-white text-xs font-semibold inline-flex items-center gap-2 pointer-events-none">
                  {gestureHud.icon === 'sun' ? (
                    <Sun className="w-4 h-4 text-[#f47521]" />
                  ) : (
                    <Volume2 className="w-4 h-4 text-[#f47521]" />
                  )}
                  <span>{gestureHud.label}</span>
                </div>
              )}

              {/* Paused Details Overlay (hidden while controls are open so it never collides with transport bar) */}
              {showPausedDetailsOverlay && showDetailsWhenPaused && !isPlaying && !arePlayerControlsShown && (
                <div
                  onClick={() => setShowPausedDetailsOverlay(false)}
                  className={`absolute inset-x-3 z-[33] p-3 rounded-xl bg-black/92 border border-white/10 text-white space-y-1 pointer-events-auto cursor-pointer ${
                    isLandscapeMode ? 'bottom-4 max-w-xl mx-auto' : 'bottom-12'
                  }`}
                >
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#f47521]">
                    {title.title} · Episode {episode.number}
                  </p>
                  <p className="text-sm font-bold leading-snug line-clamp-1">{episode.title}</p>
                  {(episode.synopsis || title.synopsis) && (
                    <p className="text-[11px] text-zinc-300 line-clamp-2 leading-relaxed">
                      {episode.synopsis || title.synopsis}
                    </p>
                  )}
                </div>
              )}

              {/* Loading Indicator (z-[31] above iframe so initial frame renders inside BURG player branding) */}
              {isLoadingEpisode && (
                <div
                  id="playerLoad"
                  className="absolute inset-0 z-[31] bg-[#09090b] flex flex-col items-center justify-center gap-2 text-white pointer-events-none"
                >
                  <div className="w-11 h-11 rounded-full border-4 border-zinc-800 border-t-[#f47521] animate-spin" />
                  <p className="text-xs font-bold tracking-tight text-white">
                    BURG<span className="text-[#f47521]">.</span> · Episode {episode.number}
                  </p>
                  <p className="text-[11px] text-zinc-400 font-medium">
                    Loading stream...
                  </p>
                </div>
              )}

              {/* Subtle Mid-Stream Buffering Spinner (never covers frames or pauses playback) */}
              {!isLoadingEpisode && isBuffering && videoReady && !isEmbedStream && (
                <div className="absolute inset-0 z-[29] flex items-center justify-center pointer-events-none">
                  <div className="w-10 h-10 rounded-full border-[3px] border-white/20 border-t-[#f47521] animate-spin bg-black/40" />
                </div>
              )}

              {/* Empty Server Notice Overlay */}
              {!isLoadingEpisode && !activeStreamUrl && !embedError && availableServers.length === 0 && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  onTouchEnd={(e) => e.stopPropagation()}
                  className="absolute inset-0 z-20 bg-[#09090b]/90 flex flex-col items-center justify-center gap-2 px-6 text-center text-white"
                >
                  <p className="text-xs font-semibold text-white">
                    No playback streams enabled. Enable a stream in Settings &rarr; Servers.
                  </p>
                </div>
              )}

              {/* Stream Error Overlay (Native BURG recovery with Retry + quick stream switch) */}
              {!isLoadingEpisode && embedError && (
                <div
                  role="alert"
                  onClick={(e) => e.stopPropagation()}
                  onTouchEnd={(e) => e.stopPropagation()}
                  className="absolute inset-0 z-[38] bg-[#09090b]/96 flex flex-col items-center justify-center gap-3 px-6 text-center text-white"
                >
                  <p className="text-[11px] font-bold tracking-tight text-zinc-400">
                    BURG<span className="text-[#f47521]">.</span> · Stream Unavailable
                  </p>
                  <p className="text-xs sm:text-sm font-medium text-rose-300 max-w-[340px] leading-relaxed">
                    {embedError}
                  </p>
                  {(streamDebugInfo?.status !== undefined || streamDebugInfo?.url) && (
                    <div className="w-full max-w-[360px] rounded-lg bg-black/75 border border-white/10 px-3 py-2 text-left text-[11px] font-mono text-zinc-300 space-y-1 break-all">
                      {streamDebugInfo.status !== undefined && streamDebugInfo.status !== '' && (
                        <p>
                          <span className="text-zinc-500">HTTP Status:</span>{' '}
                          <span className="text-amber-300">{String(streamDebugInfo.status)}</span>
                        </p>
                      )}
                      {streamDebugInfo.url && (
                        <p className="line-clamp-3">
                          <span className="text-zinc-500">Failed URL:</span>{' '}
                          <span className="text-zinc-200">{streamDebugInfo.url}</span>
                        </p>
                      )}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedServer) {
                          void loadPlaybackServer(selectedServer, currentSeconds, true);
                        }
                      }}
                      className="min-h-[38px] px-4 rounded-full bg-[#f47521] text-black text-xs font-bold cursor-pointer hover:bg-[#ff8638] transition-colors"
                    >
                      Retry
                    </button>
                    {availableServers.some((s) => s.id !== selectedServer) && (
                      <button
                        type="button"
                        onClick={() => {
                          const alt = availableServers.find((s) => s.id !== selectedServer);
                          if (!alt) return;
                          manualServerSelectedRef.current = false;
                          showServerNotice(`Switching to ${alt.name}...`);
                          void loadPlaybackServer(alt.id, currentSeconds, true);
                        }}
                        className="min-h-[38px] px-4 rounded-full bg-white text-black text-xs font-bold cursor-pointer hover:bg-zinc-200 transition-colors"
                      >
                        Try Fastest Server
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setActiveSheet('server')}
                      className="min-h-[38px] px-4 rounded-full bg-[#16171d] border border-white/15 text-white text-xs font-semibold cursor-pointer hover:bg-[#20222b] transition-colors"
                    >
                      Switch Stream
                    </button>
                  </div>
                </div>
              )}

              {/* Server Switch / Auto-Fallback Toast (auto-hides in 2s with opacity fade) */}
              {serverToast && (
                <div
                  id="serverToast"
                  role="status"
                  aria-live="polite"
                  className={`fixed top-[60px] left-1/2 -translate-x-1/2 z-[9999] px-4 py-2 rounded-[20px] bg-[#222222] text-white text-xs font-medium shadow-lg whitespace-nowrap pointer-events-none transition-opacity duration-300 ${
                    serverToastVisible ? 'opacity-100' : 'opacity-0'
                  }`}
                >
                  {serverToast}
                </div>
              )}

              {/* Double-Tap Seek Center Circle + Ripple Animation */}
              {seekFeedback && (
                <div
                  key={seekFeedback.nonce}
                  className={`absolute top-1/2 -translate-y-1/2 z-20 pointer-events-none flex items-center justify-center ${
                    seekFeedback.side === 'left'
                      ? 'left-[22%] -translate-x-1/2'
                      : 'right-[22%] translate-x-1/2'
                  }`}
                >
                  <span className="absolute w-24 h-24 rounded-full bg-white/25 animate-ping" />
                  <div className="relative w-16 h-16 rounded-full bg-black/75 border border-white/25 flex items-center justify-center text-white shadow-xl">
                    <span className="font-mono text-xs font-bold tabular-nums tracking-tight">
                      {seekFeedback.side === 'left' ? `« ${seekSeconds}s` : `${seekSeconds}s »`}
                    </span>
                  </div>
                </div>
              )}

              {/* Transparent tap catcher for AniPM embeds so 1-click anywhere hides/shows BURG controls & Skip button */}
              {isControlledEmbed && !isLoadingEpisode && !embedError && (
                <div
                  aria-hidden="true"
                  onClick={handleStageTap}
                  onTouchStart={handleStageTouchStart}
                  onTouchEnd={handleStageTouchEnd}
                  onDoubleClick={handleStageDoubleClick}
                  className="absolute inset-0 z-[32] cursor-pointer [touch-action:manipulation] [-webkit-tap-highlight-color:transparent]"
                />
              )}

              {/* Skip Intro Floating Button (stays cleanly above landscape controls bar) */}
              {showSkipIntro && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerHaptic('light');
                    handleSkipIntro();
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onTouchStart={(e) => e.stopPropagation()}
                  onTouchEnd={(e) => e.stopPropagation()}
                  className={`app-press absolute z-[39] rounded-full bg-white hover:bg-zinc-100 text-black font-bold text-xs px-3.5 py-1.5 shadow-lg inline-flex items-center gap-1.5 transition-[transform,opacity] duration-100 cursor-pointer ${
                    isLandscapeMode
                      ? arePlayerControlsShown
                        ? 'bottom-[98px] sm:bottom-[108px] right-4'
                        : 'bottom-4 right-4'
                      : 'bottom-12 right-3'
                  }`}
                >
                  <FastForward className="w-3.5 h-3.5 fill-current" />
                  <span>Skip Intro · +{skipButtonLength}</span>
                </button>
              )}

              {/* Next Episode Up Next Card (last 30s) */}
              {isUpNextWindow && nextEpisode && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  onTouchEnd={(e) => e.stopPropagation()}
                  className={`absolute z-[39] bg-[#121212]/96 border border-white/15 rounded-2xl shadow-2xl text-white transition-transform w-[224px] p-2.5 ${
                    arePlayerControlsShown
                      ? isLandscapeMode
                        ? 'bottom-[98px] sm:bottom-[108px] right-4'
                        : 'bottom-12 right-3'
                      : 'bottom-3 right-3'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider text-[#AAAAAA]">
                    <span>
                      Up Next{skippedFillersCount > 0 ? ` · Skipped ${skippedFillersCount} filler` : ''}
                    </span>
                    <span className="text-white tabular-nums">{upNextCountdown}s</span>
                  </div>
                  <p className="text-xs font-bold text-white truncate mt-1">
                    EP {nextEpisode.number} · {nextEpisode.title}
                  </p>
                  <div className="flex items-center gap-1.5 mt-2">
                    <button
                      type="button"
                      onClick={() => {
                        flushProgressNow();
                        onSelectEpisode(nextEpisode);
                      }}
                      className="flex-1 py-1.5 px-2.5 rounded-full bg-white text-black text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      <span>Play Now</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setUpNextCancelled(true)}
                      className="py-1.5 px-2.5 rounded-full bg-[#1F1F1F] text-white text-[11px] font-semibold cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* TOP BAR: Shield top source controls & keep BURG Desktop/TV controls accessible */}
              <header
                data-tv-row="true"
                onClick={(e) => {
                  if (!arePlayerControlsShown) return;
                  e.stopPropagation();
                  bumpControlsActivity();
                }}
                onTouchStart={arePlayerControlsShown ? bumpControlsActivity : undefined}
                onTouchEnd={(e) => {
                  if (arePlayerControlsShown) e.stopPropagation();
                }}
                className={`absolute top-0 left-0 right-0 z-[35] flex items-center justify-between gap-2 px-2.5 sm:px-4 pt-2 pb-4 transition-opacity duration-200 ${
                  isGenericEmbed
                    ? 'opacity-100 bg-gradient-to-b from-black/90 via-black/55 to-transparent pointer-events-auto'
                    : controlsVisible
                      ? 'opacity-100 bg-gradient-to-b from-black/85 via-black/45 to-transparent pointer-events-auto'
                      : 'opacity-0 pointer-events-none'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (canExitLandscapeToPortrait()) {
                        void exitLandscapeToPortrait();
                        return;
                      }
                      stopAllVideos();
                      onCloseRef.current();
                    }}
                    aria-label={canExitLandscapeToPortrait() ? 'Exit landscape' : 'Back'}
                    className={`${
                      arePlayerControlsShown ? 'pointer-events-auto' : 'pointer-events-none'
                    } w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-black/65 hover:bg-black/90 focus-visible:outline-2 focus-visible:outline-[#f47521] flex items-center justify-center text-white cursor-pointer shrink-0`}
                  >
                    <ChevronDown className="w-5 h-5" />
                  </button>
                  <div className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/65 border border-white/10 text-xs font-extrabold tracking-tight text-white min-w-0 max-w-[260px] lg:max-w-[420px]">
                    <span className="shrink-0">
                      BURG<span className="text-[#f47521]">.</span>
                    </span>
                    <span aria-hidden="true" className="text-zinc-500 font-normal shrink-0">·</span>
                    <span className="truncate font-semibold text-zinc-100">{title.title}</span>
                    <span aria-hidden="true" className="text-zinc-500 font-normal shrink-0">·</span>
                    <span className="text-[11px] font-bold text-[#f47521] shrink-0">
                      EP {episode.number}
                    </span>
                  </div>
                </div>

                {/* Status Bar Over Player (Clock & Battery + Embed Finish Time) */}
                {(statusBarOverPlayer || (isEmbedStream && showClockAndFinishTime)) &&
                  arePlayerControlsShown && (
                    <div className="pointer-events-none hidden md:inline-flex px-3 py-1 rounded-full bg-black/60 border border-white/10 text-[11px] font-mono text-zinc-200 items-center gap-2 tabular-nums shrink-0">
                      {statusBarOverPlayer && <span>{clockTimeText}</span>}
                      {isEmbedStream && showClockAndFinishTime && (
                        <span className="inline-flex items-center gap-1 text-zinc-300">
                          <Clock className="w-3 h-3 text-[#f47521]" />
                          <span>Ends {finishTimeText}</span>
                        </span>
                      )}
                      {statusBarOverPlayer && batteryState && (
                        <span className="inline-flex items-center gap-1">
                          <Battery className="w-3 h-3 text-emerald-400" />
                          <span>
                            {batteryState.level}%{batteryState.charging ? '+' : ''}
                          </span>
                        </span>
                      )}
                    </div>
                  )}

                <div
                  className={`${
                    arePlayerControlsShown ? 'pointer-events-auto' : 'pointer-events-none'
                  } flex items-center gap-1.5 overflow-x-auto no-scrollbar min-w-0 max-w-[70%] sm:max-w-none shrink ${
                    isEmbedStream ? 'px-1.5 py-1 rounded-full bg-black/80' : ''
                  }`}
                >
                  {(isTvMode || isLandscapeMode) && (
                    <>
                      {(isTvMode || isGenericEmbed) && (
                        <>
                          <button
                            type="button"
                            onClick={() => setActiveSheet('episodes')}
                            aria-label="Episodes list"
                            className="h-8 px-2.5 rounded-full bg-black/65 hover:bg-black/90 focus-visible:outline-2 focus-visible:outline-[#f47521] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                          >
                            <List className="w-3.5 h-3.5" />
                            <span>Episodes</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setActiveSheet('audio')}
                            aria-label="Audio track"
                            className="h-8 px-2.5 rounded-full bg-black/65 hover:bg-black/90 focus-visible:outline-2 focus-visible:outline-[#f47521] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                            <span>{formatShortAudioBadge(audioTrack)}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setActiveSheet('server')}
                            aria-label="Switch server"
                            className="h-8 px-2.5 rounded-full bg-black/65 hover:bg-black/90 focus-visible:outline-2 focus-visible:outline-[#f47521] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                          >
                            <Server className="w-3.5 h-3.5 text-[#f47521]" />
                            <span className="max-w-[92px] truncate">{activeServerConfig?.name || 'Server'}</span>
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (onToggleEpisodeWatched) {
                            onToggleEpisodeWatched(episode.id);
                          } else {
                            markedWatchedRef.current.add(episode.id);
                            onMarkEpisodeWatched?.(episode.id);
                          }
                        }}
                        aria-label={
                          watchedEpisodeIds.includes(episode.id)
                            ? 'Marked as watched'
                            : 'Mark as watched'
                        }
                        className={`h-8 px-2.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-[#f47521] ${
                          watchedEpisodeIds.includes(episode.id)
                            ? 'bg-emerald-500/25 border border-emerald-400/60 text-emerald-200'
                            : 'bg-black/65 hover:bg-black/90 text-white'
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span className="hidden lg:inline">
                          {watchedEpisodeIds.includes(episode.id) ? 'Watched' : 'Mark Watched'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRecapOpen(true)}
                        aria-label="Previously on recap"
                        className="h-8 px-2.5 rounded-full bg-black/65 hover:bg-black/90 focus-visible:outline-2 focus-visible:outline-[#f47521] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        <BookOpen className="w-3.5 h-3.5 text-[#f47521]" />
                        <span>Recap</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowLandscapeChat((v) => !v)}
                        aria-label="Spoiler-free episode chat"
                        className={`h-8 px-2.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-[#f47521] ${
                          showLandscapeChat
                            ? 'bg-[#f47521] text-black font-bold'
                            : 'bg-black/65 hover:bg-black/90 text-white'
                        }`}
                      >
                        <MessageSquareText className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Episode Chat</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={localAutoplay}
                    aria-label="Autoplay toggle"
                    onClick={handleToggleAutoplaySwitch}
                    className={`h-6 w-10 rounded-full px-0.5 flex items-center transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-[#f47521] ${
                      localAutoplay ? 'bg-white justify-end' : 'bg-white/25 justify-start'
                    }`}
                  >
                    <span
                      className={`w-5 h-5 rounded-full flex items-center justify-center ${
                        localAutoplay ? 'bg-black text-white' : 'bg-white text-black'
                      }`}
                    >
                      {localAutoplay ? (
                        <Play className="w-2.5 h-2.5 fill-current ml-0.5" />
                      ) : (
                        <Pause className="w-2.5 h-2.5 fill-current" />
                      )}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const next = !subtitlesOn;
                      setSubtitlesOn(next);
                      playbackOptionsRef.current.subtitlesEnabled = next;
                      onUpdatePlayerSettings?.({ subtitlesEnabled: next });
                      postEmbedCommand('subtitle', { enabled: next, language: subtitleLanguage });
                      if (
                        isEmbedStream &&
                        activeIframeTypeRef.current !== 'anipm' &&
                        selectedServer
                      ) {
                        void loadPlaybackServer(selectedServer, currentSeconds, isPlaying, true);
                      }
                      bumpControlsActivity();
                    }}
                    aria-label="Subtitles CC"
                    className={`w-8 h-8 rounded-full bg-black/60 flex items-center justify-center cursor-pointer transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-[#f47521] ${
                      subtitlesOn ? 'ring-1 ring-white text-white' : 'text-white/75 hover:bg-black/85'
                    }`}
                  >
                    <Captions className="w-[18px] h-[18px]" />
                  </button>

                  {!isEmbedStream && (
                    <button
                      type="button"
                      onClick={() => setActiveSheet('cast')}
                      aria-label="Cast"
                      className="w-8 h-8 rounded-full bg-black/60 text-white/90 hover:bg-black/85 focus-visible:outline-2 focus-visible:outline-[#f47521] flex items-center justify-center cursor-pointer shrink-0"
                    >
                      <Cast className="w-[17px] h-[17px]" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      setActiveSheet((s) => (s === 'settings' ? null : 'settings'))
                    }
                    aria-label="Player settings"
                    className="w-8 h-8 rounded-full bg-black/60 text-white/90 hover:bg-black/85 focus-visible:outline-2 focus-visible:outline-[#f47521] flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <Settings className="w-[18px] h-[18px]" />
                  </button>
                </div>
              </header>

              {/* CENTER PLAY/SEEK CONTROLS (above bottom bar at z-[38], centered safely above landscape controls so all 3 buttons tap cleanly) */}
              {!isEmbedStream &&
                !embedError &&
                !isLoadingEpisode &&
                Boolean(activeStreamUrl) &&
                !(isTvMode && isLandscapeMode) && (
                <div
                  data-tv-row="true"
                  className={`pointer-events-none absolute inset-x-0 -translate-y-1/2 z-[38] flex items-center justify-center gap-8 sm:gap-10 transition-opacity duration-200 ${
                    isLandscapeMode && controlsVisible
                      ? 'top-[40%] sm:top-[44%] md:top-1/2'
                      : 'top-1/2'
                  } ${controlsVisible ? 'opacity-100' : 'opacity-0'}`}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerHaptic('light');
                      seekBy(-seekSeconds, 'left');
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onTouchStart={(e) => e.stopPropagation()}
                    onTouchEnd={(e) => e.stopPropagation()}
                    aria-label={`Skip back ${seekSeconds} seconds`}
                    className={`${
                      controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
                    } app-press relative w-12 h-12 rounded-full bg-black/60 hover:bg-black/80 active:scale-95 focus-visible:outline-2 focus-visible:outline-[#f47521] border border-white/15 flex items-center justify-center text-white cursor-pointer [touch-action:manipulation]`}
                  >
                    <RotateCcw className="w-6 h-6" />
                    <span className="absolute text-[9px] font-bold pt-0.5">{seekSeconds}</span>
                  </button>

                  <button
                    type="button"
                    data-tv-autofocus={!isLandscapeMode ? 'true' : undefined}
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerHaptic('light');
                      togglePlayPause();
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onTouchStart={(e) => e.stopPropagation()}
                    onTouchEnd={(e) => e.stopPropagation()}
                    aria-label={isPlaying ? 'Pause' : 'Play'}
                    className={`${
                      controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
                    } app-press w-14 h-14 rounded-full bg-black/70 hover:bg-black/90 active:scale-95 focus-visible:outline-2 focus-visible:outline-[#f47521] border border-white/25 flex items-center justify-center text-white transition-transform cursor-pointer [touch-action:manipulation]`}
                  >
                    {isPlaying ? (
                      <Pause className="w-7 h-7 fill-current" />
                    ) : (
                      <Play className="w-7 h-7 fill-current ml-0.5" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerHaptic('light');
                      seekBy(seekSeconds, 'right');
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onTouchStart={(e) => e.stopPropagation()}
                    onTouchEnd={(e) => e.stopPropagation()}
                    aria-label={`Skip forward ${seekSeconds} seconds`}
                    className={`${
                      controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
                    } app-press relative w-12 h-12 rounded-full bg-black/60 hover:bg-black/80 active:scale-95 focus-visible:outline-2 focus-visible:outline-[#f47521] border border-white/15 flex items-center justify-center text-white cursor-pointer [touch-action:manipulation]`}
                  >
                    <RotateCw className="w-6 h-6" />
                    <span className="absolute text-[9px] font-bold pt-0.5">{seekSeconds}</span>
                  </button>
                </div>
              )}

              {/* UNIFIED APP BOTTOM CONTROL BAR: outer gradient is pointer-events-none so top fade never steals taps from middle buttons */}
              {!isGenericEmbed && !embedError && (availableServers.length > 0 || Boolean(activeStreamUrl)) && (
              <div
                className={`pointer-events-none absolute left-0 right-0 bottom-0 z-[35] transition-opacity duration-200 ${
                  isLandscapeMode || isEmbedStream
                    ? 'bg-gradient-to-t from-black/95 via-black/75 to-transparent pt-3 sm:pt-5 '
                    : ''
                }${
                  arePlayerControlsShown
                    ? 'opacity-100'
                    : isLandscapeMode || isControlledEmbed
                      ? 'opacity-0'
                      : 'opacity-100'
                }`}
              >
                {isLandscapeMode ? (
                  <div
                    onClick={(e) => {
                      if (!arePlayerControlsShown) return;
                      e.stopPropagation();
                      bumpControlsActivity();
                    }}
                    onTouchStart={arePlayerControlsShown ? bumpControlsActivity : undefined}
                    onTouchEnd={(e) => {
                      if (arePlayerControlsShown) e.stopPropagation();
                    }}
                    className={`px-3 sm:px-6 pb-2 sm:pb-3.5 space-y-1.5 sm:space-y-2 ${
                      arePlayerControlsShown ? 'pointer-events-auto' : 'pointer-events-none'
                    }`}
                  >
                    {/* DESKTOP & TV INTERACTIVE SEEK BAR */}
                    <div
                      data-tv-row="true"
                      className="group/seek relative h-5 flex items-center"
                    >
                      {scrubSeconds !== null && (
                        <div
                          className="pointer-events-none absolute -top-8 px-2.5 py-0.5 rounded-md bg-black/95 border border-[#f47521]/50 font-mono text-[11px] font-bold text-white tabular-nums -translate-x-1/2 shadow-lg"
                          style={{
                            left: `${Math.min(96, Math.max(4, (scrubSeconds / Math.max(1, totalSeconds)) * 100))}%`,
                          }}
                        >
                          {formatClock(scrubSeconds)}
                        </div>
                      )}
                      <div className="relative w-full h-1.5 group-hover/seek:h-2 group-focus-within/seek:h-2.5 group-focus-within/seek:ring-2 group-focus-within/seek:ring-[#f47521]/80 rounded-full bg-white/25 overflow-visible transition-[height] duration-100">
                        <div
                          ref={bufferedFillRef}
                          className="absolute inset-y-0 left-0 rounded-full bg-white/40 pointer-events-none"
                          style={{ width: '0%' }}
                        />
                        <div
                          ref={progressFillRef}
                          className="relative h-full rounded-full bg-[#f47521]"
                          style={{ width: `${progressPct}%` }}
                        >
                          {arePlayerControlsShown && (
                            <span className="absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 w-3.5 h-3.5 group-focus-within/seek:w-4 group-focus-within/seek:h-4 rounded-full bg-white ring-2 ring-[#f47521] shadow transition-transform duration-100" />
                          )}
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={Math.floor(totalSeconds)}
                        step={5}
                        value={Math.floor(displayedSeconds)}
                        disabled={!arePlayerControlsShown}
                        onChange={(e) => {
                          const nextVal = Number(e.target.value);
                          setScrubSeconds(nextVal);
                          bumpControlsActivity();
                          if (scrubCommitTimerRef.current) {
                            window.clearTimeout(scrubCommitTimerRef.current);
                          }
                          scrubCommitTimerRef.current = window.setTimeout(() => {
                            scrubCommitTimerRef.current = null;
                            seekToSeconds(nextVal);
                            setScrubSeconds(null);
                          }, 120);
                        }}
                        onBlur={() => {
                          if (scrubCommitTimerRef.current) {
                            window.clearTimeout(scrubCommitTimerRef.current);
                            scrubCommitTimerRef.current = null;
                          }
                          if (scrubSeconds !== null) {
                            seekToSeconds(scrubSeconds);
                            setScrubSeconds(null);
                          }
                        }}
                        onPointerUp={() => {
                          if (scrubCommitTimerRef.current) {
                            window.clearTimeout(scrubCommitTimerRef.current);
                            scrubCommitTimerRef.current = null;
                          }
                          if (scrubSeconds !== null) {
                            seekToSeconds(scrubSeconds);
                            setScrubSeconds(null);
                          }
                        }}
                        onTouchEnd={() => {
                          if (scrubCommitTimerRef.current) {
                            window.clearTimeout(scrubCommitTimerRef.current);
                            scrubCommitTimerRef.current = null;
                          }
                          if (scrubSeconds !== null) {
                            seekToSeconds(scrubSeconds);
                            setScrubSeconds(null);
                          }
                        }}
                        aria-label="Seek timeline"
                        className={`absolute inset-0 w-full opacity-0 ${
                          arePlayerControlsShown ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'
                        }`}
                      />
                    </div>

                    {/* COMPACT SINGLE-ROW TRANSPORT & QUICK SETTINGS (scrolls horizontally on narrow phones so it never wraps over middle buttons) */}
                    <div
                      data-tv-row="true"
                      className="flex items-center justify-between gap-2 overflow-x-auto no-scrollbar"
                    >
                      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                        <button
                          type="button"
                          data-tv-autofocus="true"
                          onClick={togglePlayPause}
                          aria-label={isPlaying ? 'Pause' : 'Play'}
                          className={`${
                            isTvMode ? 'h-10 w-10' : 'h-8 w-8 sm:h-9 sm:w-9'
                          } rounded-full bg-white text-black hover:bg-zinc-200 focus-visible:outline-2 focus-visible:outline-[#f47521] focus-visible:ring-2 focus-visible:ring-[#f47521]/60 focus-visible:scale-105 transition-transform flex items-center justify-center cursor-pointer shrink-0`}
                        >
                          {isPlaying ? (
                            <Pause className="w-4 h-4 fill-current" />
                          ) : (
                            <Play className="w-4 h-4 fill-current ml-0.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => seekBy(-seekSeconds, 'left')}
                          aria-label={`Rewind ${seekSeconds}s`}
                          className={`${
                            isTvMode ? 'h-10 w-10' : 'h-8 w-8 sm:h-9 sm:w-9'
                          } rounded-full bg-white/10 hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-[#f47521] focus-visible:ring-2 focus-visible:ring-[#f47521]/60 focus-visible:scale-105 transition-transform flex items-center justify-center text-white cursor-pointer shrink-0`}
                        >
                          <RotateCcw className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => seekBy(seekSeconds, 'right')}
                          aria-label={`Forward ${seekSeconds}s`}
                          className={`${
                            isTvMode ? 'h-10 w-10' : 'h-8 w-8 sm:h-9 sm:w-9'
                          } rounded-full bg-white/10 hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-[#f47521] focus-visible:ring-2 focus-visible:ring-[#f47521]/60 focus-visible:scale-105 transition-transform flex items-center justify-center text-white cursor-pointer shrink-0`}
                        >
                          <RotateCw className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={!prevEpisode}
                          onClick={() => {
                            if (!prevEpisode) return;
                            flushProgressNow();
                            onSelectEpisode(prevEpisode);
                          }}
                          aria-label="Previous episode"
                          className={`${
                            isTvMode ? 'h-10 w-10' : 'h-8 w-8 sm:h-9 sm:w-9'
                          } rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-35 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-[#f47521] focus-visible:ring-2 focus-visible:ring-[#f47521]/60 focus-visible:scale-105 transition-transform flex items-center justify-center text-white cursor-pointer shrink-0`}
                        >
                          <SkipBack className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={!nextEpisode}
                          onClick={() => {
                            if (!nextEpisode) return;
                            flushProgressNow();
                            onSelectEpisode(nextEpisode);
                          }}
                          aria-label="Next episode"
                          className={`${
                            isTvMode ? 'h-10 w-10' : 'h-8 w-8 sm:h-9 sm:w-9'
                          } rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-35 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-[#f47521] focus-visible:ring-2 focus-visible:ring-[#f47521]/60 focus-visible:scale-105 transition-transform flex items-center justify-center text-white cursor-pointer shrink-0`}
                        >
                          <SkipForward className="w-4 h-4" />
                        </button>

                        {!isEmbedStream && activePlatform !== 'ios' && (
                          <div className="hidden sm:flex items-center gap-1.5 pl-1 pr-2 h-8 sm:h-9 rounded-full bg-white/10">
                            <button
                              type="button"
                              onClick={() => {
                                setVolumeLevel((prev) => {
                                  const next =
                                    prev > 0.01 ? 0 : Math.max(0.2, preMuteVolumeRef.current || 1);
                                  if (prev > 0.01) preMuteVolumeRef.current = prev;
                                  if (videoRef.current) {
                                    videoRef.current.volume = next;
                                    videoRef.current.muted = next <= 0.001;
                                  }
                                  return next;
                                });
                                bumpControlsActivity();
                              }}
                              aria-label={volumeLevel <= 0.01 ? 'Unmute' : 'Mute'}
                              className="w-7 h-7 rounded-full hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-[#f47521] flex items-center justify-center text-white cursor-pointer"
                            >
                              {volumeLevel <= 0.01 ? (
                                <VolumeX className="w-4 h-4 text-zinc-400" />
                              ) : volumeLevel < 0.5 ? (
                                <Volume1 className="w-4 h-4" />
                              ) : (
                                <Volume2 className="w-4 h-4" />
                              )}
                            </button>
                            <input
                              type="range"
                              min={0}
                              max={100}
                              value={Math.round(volumeLevel * 100)}
                              onChange={(e) => {
                                const next = Math.max(0, Math.min(1, Number(e.target.value) / 100));
                                if (next > 0.01) preMuteVolumeRef.current = next;
                                setVolumeLevel(next);
                                if (videoRef.current) {
                                  videoRef.current.volume = next;
                                  videoRef.current.muted = next <= 0.001;
                                }
                                bumpControlsActivity();
                              }}
                              aria-label="Volume"
                              className="w-16 lg:w-20 accent-[#f47521] cursor-pointer"
                            />
                          </div>
                        )}

                        <span className="font-mono text-[11px] sm:text-xs font-semibold tabular-nums text-white pl-1 shrink-0 whitespace-nowrap">
                          {formatClock(displayedSeconds)}{' '}
                          <span className="text-white/65">/ {formatClock(totalSeconds)}</span>
                        </span>
                        {showClockAndFinishTime && !isEmbedStream && (
                          <span className="hidden lg:inline-flex items-center gap-1 text-[11px] font-mono text-zinc-300 tabular-nums shrink-0 whitespace-nowrap">
                            <Clock className="w-3 h-3 text-[#f47521]" />
                            <span>Ends {finishTimeText}</span>
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-end gap-1.5 shrink-0">
                        {skipButtonEnabled && Boolean(activeStreamUrl) && !isLoadingEpisode && !embedError && (
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light');
                              handleSkipIntro();
                            }}
                            aria-label={`Skip intro +${skipButtonLength}`}
                            className={`${
                              isTvMode ? 'h-10 px-3.5' : 'h-8 px-2.5 sm:h-9 sm:px-3'
                            } rounded-full bg-white text-black hover:bg-zinc-200 focus-visible:outline-2 focus-visible:outline-[#f47521] focus-visible:ring-2 focus-visible:ring-[#f47521]/60 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0`}
                          >
                            <FastForward className="w-3.5 h-3.5 fill-current" />
                            <span>Skip Intro</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setActiveSheet('episodes')}
                          className={`${
                            isTvMode ? 'h-10 px-3.5' : 'h-8 px-2.5 sm:h-9 sm:px-3'
                          } rounded-full bg-white/10 hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-[#f47521] focus-visible:ring-2 focus-visible:ring-[#f47521]/60 focus-visible:scale-105 transition-transform text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0`}
                        >
                          <List className="w-3.5 h-3.5" />
                          <span>Episodes</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const next = !subtitlesOn;
                            setSubtitlesOn(next);
                            playbackOptionsRef.current.subtitlesEnabled = next;
                            onUpdatePlayerSettings?.({ subtitlesEnabled: next });
                            postEmbedCommand('subtitle', { enabled: next, language: subtitleLanguage });
                            showServerNotice(next ? `Subtitles ON (${subtitleLanguage})` : 'Subtitles OFF');
                            bumpControlsActivity();
                          }}
                          className={`${
                            isTvMode ? 'h-10 px-3.5' : 'h-8 px-2.5 sm:h-9 sm:px-3'
                          } rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#f47521] focus-visible:ring-2 focus-visible:ring-[#f47521]/60 focus-visible:scale-105 transition-transform ${
                            subtitlesOn
                              ? 'bg-white text-black font-bold'
                              : 'bg-white/10 hover:bg-white/20 text-white'
                          }`}
                        >
                          <Captions className="w-3.5 h-3.5" />
                          <span className="hidden xl:inline">{subtitlesOn ? subtitleLanguage : 'CC Off'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveSheet('audio')}
                          className={`${
                            isTvMode ? 'h-10 px-3.5' : 'h-8 px-2.5 sm:h-9 sm:px-3'
                          } rounded-full bg-white/10 hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-[#f47521] focus-visible:ring-2 focus-visible:ring-[#f47521]/60 focus-visible:scale-105 transition-transform text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0`}
                        >
                          <Volume2 className="w-3.5 h-3.5 text-[#f47521]" />
                          <span>{formatShortAudioBadge(audioTrack)}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveSheet('server')}
                          className={`${
                            isTvMode ? 'h-10 px-3.5' : 'h-8 px-2.5 sm:h-9 sm:px-3'
                          } rounded-full bg-white/10 hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-[#f47521] focus-visible:ring-2 focus-visible:ring-[#f47521]/60 focus-visible:scale-105 transition-transform text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0`}
                        >
                          <Server className="w-3.5 h-3.5 text-[#f47521]" />
                          <span className="max-w-[100px] truncate">{activeServerConfig?.name || 'Server'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveSheet('settings')}
                          className={`${
                            isTvMode ? 'h-10 px-3.5' : 'h-8 px-2.5 sm:h-9 sm:px-3'
                          } rounded-full bg-white/10 hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-[#f47521] focus-visible:ring-2 focus-visible:ring-[#f47521]/60 focus-visible:scale-105 transition-transform text-xs font-bold text-white cursor-pointer whitespace-nowrap shrink-0`}
                        >
                          {quality} · {playbackSpeed}x
                        </button>
                        {miniPlayerEnabled && !isTvMode && (
                          <button
                            type="button"
                            onClick={togglePiP}
                            aria-label="Picture in Picture"
                            className="h-8 w-8 sm:h-9 sm:w-9 rounded-full bg-white/10 hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-[#f47521] flex items-center justify-center text-white cursor-pointer shrink-0"
                          >
                            <PictureInPicture2 className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={toggleFullscreen}
                          aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                          className={`${
                            isTvMode ? 'h-10 w-10' : 'h-8 w-8 sm:h-9 sm:w-9'
                          } rounded-full bg-white/10 hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-[#f47521] focus-visible:ring-2 focus-visible:ring-[#f47521]/60 focus-visible:scale-105 transition-transform flex items-center justify-center text-white cursor-pointer shrink-0`}
                        >
                          {isFullscreen ? (
                            <Minimize2 className="w-4 h-4" />
                          ) : (
                            <Maximize2 className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    <p className="hidden [@media(hover:hover)_and_(pointer:fine)_and_(min-height:520px)]:block text-[10.5px] font-medium text-zinc-400 tracking-wide">
                      {isTvMode
                        ? 'OK Play/Pause · ◀/▶ Seek · ▲/▼ Move Focus · Menu Settings · Back Close'
                        : 'Space/K Play · ←/→ Seek · ↑/↓ Volume · [ / ] Prev/Next EP · C Subtitles · D Audio · M Mute · F Fullscreen'}
                    </p>
                  </div>
                ) : (
                  <div
                    onClick={(e) => {
                      if (!arePlayerControlsShown) return;
                      e.stopPropagation();
                      bumpControlsActivity();
                    }}
                    onTouchStart={arePlayerControlsShown ? bumpControlsActivity : undefined}
                    onTouchEnd={(e) => {
                      if (arePlayerControlsShown) e.stopPropagation();
                    }}
                    className={arePlayerControlsShown ? 'pointer-events-auto' : 'pointer-events-none'}
                  >
                <div
                  className={`px-3 pb-1.5 flex items-center justify-between gap-2 transition-opacity duration-200 ${
                    arePlayerControlsShown
                      ? 'opacity-100 pointer-events-auto'
                      : 'opacity-0 pointer-events-none'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {isEmbedStream && (
                      <button
                        type="button"
                        onClick={() => {
                          const nextPlay = !isPlaying;
                          setIsPlaying(nextPlay);
                          postEmbedCommand(nextPlay ? 'play' : 'pause');
                        }}
                        aria-label={isPlaying ? 'Pause' : 'Play'}
                        className="w-7 h-7 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-white cursor-pointer shrink-0"
                      >
                        {isPlaying ? (
                          <Pause className="w-3.5 h-3.5 fill-current" />
                        ) : (
                          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                        )}
                      </button>
                    )}
                    <span className="font-mono text-[11px] font-semibold tabular-nums text-white drop-shadow shrink-0">
                      {formatClock(displayedSeconds)}{' '}
                      <span className="text-white/75">/ {formatClock(totalSeconds)}</span>
                    </span>
                    {showClockAndFinishTime && !isEmbedStream && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono text-zinc-300 truncate tabular-nums">
                        <Clock className="w-3 h-3 text-[#f47521] shrink-0" />
                        <span>Ends {finishTimeText}</span>
                      </span>
                    )}
                  </div>

                  <div data-tv-row="true" className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setActiveSheet('settings')}
                      className="px-2 py-0.5 rounded-md bg-white/15 hover:bg-white/25 text-[10px] font-bold text-white cursor-pointer whitespace-nowrap"
                    >
                      {quality} · {playbackSpeed}x
                    </button>
                    {miniPlayerEnabled && (
                      <button
                        type="button"
                        onClick={togglePiP}
                        aria-label="Picture in Picture"
                        className="w-7 h-7 rounded-full hover:bg-white/15 flex items-center justify-center text-white cursor-pointer"
                      >
                        <PictureInPicture2 className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={toggleFullscreen}
                      aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                      className="w-7 h-7 rounded-full hover:bg-white/15 flex items-center justify-center text-white cursor-pointer"
                    >
                      {isFullscreen ? (
                        <Minimize2 className="w-4 h-4" />
                      ) : (
                        <Maximize2 className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Bottom Red Progress Bar + Buffer Track */}
                <div className="relative h-3 flex items-end">
                  <div className="relative w-full h-[3px] bg-white/25 overflow-visible">
                    <div
                      ref={bufferedFillRef}
                      className="absolute inset-y-0 left-0 bg-white/40 pointer-events-none"
                      style={{ width: '0%' }}
                    />
                    <div
                      ref={progressFillRef}
                      className="relative h-full bg-[#f47521]"
                      style={{ width: `${progressPct}%` }}
                    >
                      {arePlayerControlsShown && (
                        <span className="absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 w-2.5 h-2.5 rounded-full bg-[#f47521] shadow" />
                      )}
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.floor(totalSeconds)}
                    value={Math.floor(displayedSeconds)}
                    disabled={!arePlayerControlsShown}
                    onChange={(e) => {
                      const nextVal = Number(e.target.value);
                      setScrubSeconds(nextVal);
                      bumpControlsActivity();
                      if (scrubCommitTimerRef.current) {
                        window.clearTimeout(scrubCommitTimerRef.current);
                      }
                      scrubCommitTimerRef.current = window.setTimeout(() => {
                        scrubCommitTimerRef.current = null;
                        seekToSeconds(nextVal);
                        setScrubSeconds(null);
                      }, 120);
                    }}
                    onPointerUp={() => {
                      if (scrubCommitTimerRef.current) {
                        window.clearTimeout(scrubCommitTimerRef.current);
                        scrubCommitTimerRef.current = null;
                      }
                      if (scrubSeconds !== null) {
                        seekToSeconds(scrubSeconds);
                        setScrubSeconds(null);
                      }
                    }}
                    onTouchEnd={() => {
                      if (scrubCommitTimerRef.current) {
                        window.clearTimeout(scrubCommitTimerRef.current);
                        scrubCommitTimerRef.current = null;
                      }
                      if (scrubSeconds !== null) {
                        seekToSeconds(scrubSeconds);
                        setScrubSeconds(null);
                      }
                    }}
                    aria-label="Seek timeline"
                    className={`absolute inset-0 w-full opacity-0 ${
                      arePlayerControlsShown ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'
                    }`}
                  />
                </div>
                  </div>
                )}
              </div>
              )}

              {isLandscapeMode && sheetOverlay}

              {isLandscapeMode && subtitleModalOpen && onUpdateSubtitleSettings && (
                <SubtitleSettingsView
                  settings={resolvedSubtitleSettings}
                  onUpdate={onUpdateSubtitleSettings}
                  onBack={() => {
                    setSubtitleModalOpen(false);
                    if (isEmbedStream) {
                      postEmbedCommand('subtitle', {
                        enabled: playbackOptionsRef.current.subtitlesEnabled,
                        language: playbackOptionsRef.current.subtitleLanguage,
                      });
                      if (activeIframeTypeRef.current !== 'anipm' && selectedServer) {
                        void loadPlaybackServer(selectedServer, currentSeconds, isPlaying, true);
                      }
                    }
                  }}
                />
              )}
            </>
          )}
        </div>

        {/* Scrollable YouTube-Style Watch Details Below Video (Portrait only, not PiP) */}
        {!isLandscapeMode && !isPiP && (
          <div className="flex-1 overflow-y-auto [-webkit-overflow-scrolling:touch] bg-[#000000]">
            {/* 2. TITLE SECTION */}
            <section className="px-3.5 mt-3 pt-2">
              <h1 className="text-[18px] font-bold text-white leading-snug">
                {episode.title}
              </h1>
              <p className="text-[12px] text-[#AAAAAA] mt-1 leading-relaxed">
                {viewsCount} views · {relativeAge} · #{Math.max(1, (episode.number % 5) + 1)} trending{' '}
                <button
                  type="button"
                  onClick={() => setMoreExpanded((v) => !v)}
                  className="text-white font-semibold ml-1 cursor-pointer"
                >
                  {moreExpanded ? 'less' : '...more'}
                </button>
              </p>
              {moreExpanded && (
                <div className="mt-2 p-3 rounded-xl bg-[#1F1F1F] text-xs text-[#AAAAAA] space-y-1.5">
                  <p className="text-white font-semibold">
                    {title.title} · Episode {episode.number}
                  </p>
                  <p className="leading-relaxed">
                    {episode.synopsis || title.synopsis}
                  </p>
                  <p className="text-[11px] text-white/75 pt-0.5">
                    {title.genres.join(' · ')} · Rating {title.rating}
                  </p>
                </div>
              )}
            </section>

            {/* 3. CHANNEL ROW */}
            <section className="px-3.5 pt-3.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-full overflow-hidden bg-[#1F1F1F] shrink-0">
                  <MediaImage
                    src={title.poster}
                    alt={title.title}
                    fallbackTitle={title.title}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="min-w-0">
                  <p className="text-[14px] font-bold text-white truncate">
                    {title.title}
                  </p>
                  <p className="text-[12px] text-[#AAAAAA] truncate">
                    {popularityText}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleToggleAddList}
                className={`h-9 px-4 rounded-full text-[13px] font-semibold shrink-0 cursor-pointer transition-colors ${
                  localMyList
                    ? 'bg-[#1F1F1F] text-white'
                    : 'bg-white text-black hover:bg-zinc-200'
                }`}
              >
                {localMyList ? 'In list' : 'Add to list'}
              </button>
            </section>

            {/* 4. ACTION ROW: [ Like 0 | Dislike 0 ] [ Audio ] [ Stream ] */}
            <section className="px-3.5 pt-3 flex items-center gap-2 overflow-x-auto no-scrollbar">
              <div className="h-[38px] rounded-full bg-[#16171d] border border-white/[0.08] inline-flex items-center shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    setReaction((r) => (r === 'like' ? null : 'like'))
                  }
                  className={`h-full pl-3.5 pr-2.5 inline-flex items-center gap-1.5 text-[13px] font-medium cursor-pointer ${
                    reaction === 'like' ? 'text-[#f47521]' : 'text-zinc-200'
                  }`}
                >
                  <ThumbsUp className="w-4 h-4" />
                  <span className="tabular-nums">{likeCount}</span>
                </button>
                <span className="w-px h-4 bg-white/12" />
                <button
                  type="button"
                  onClick={() =>
                    setReaction((r) => (r === 'dislike' ? null : 'dislike'))
                  }
                  aria-label={`Dislike ${dislikeCount}`}
                  className={`h-full pl-2.5 pr-3.5 inline-flex items-center gap-1.5 text-[13px] font-medium cursor-pointer ${
                    reaction === 'dislike' ? 'text-white' : 'text-zinc-200'
                  }`}
                >
                  <ThumbsDown className="w-4 h-4" />
                  <span className="tabular-nums">{dislikeCount}</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setActiveSheet('audio')}
                className="h-[38px] px-3.5 rounded-full bg-[#16171d] hover:bg-[#20222b] border border-white/[0.08] text-white text-[13px] font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
              >
                <Volume2 className="w-4 h-4 text-[#f47521]" />
                <span>
                  Audio · {formatShortAudioBadge(audioTrack)}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveSheet('server')}
                className="h-[38px] px-3.5 rounded-full bg-[#16171d] hover:bg-[#20222b] border border-white/[0.08] text-white text-[13px] font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap transition-colors"
              >
                <Server className="w-4 h-4 text-[#f47521] shrink-0" />
                <span>
                  {selectedServer ? `Stream · ${getServerShortName(selectedServer)}` : 'Stream'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setSubtitleModalOpen(true)}
                className={`h-[38px] px-3.5 rounded-full border text-[13px] font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                  subtitlesOn
                    ? 'bg-white border-white text-black'
                    : 'bg-[#16171d] hover:bg-[#20222b] border-white/[0.08] text-white'
                }`}
              >
                <Captions className="w-4 h-4" />
                <span>Subtitles</span>
              </button>

              {miniPlayerEnabled && (
                <button
                  type="button"
                  onClick={togglePiP}
                  className="h-[38px] px-3.5 rounded-full bg-[#16171d] hover:bg-[#20222b] border border-white/[0.08] text-white text-[13px] font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                >
                  <PictureInPicture2 className="w-4 h-4" />
                  <span>Mini</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setActiveSheet('external')}
                className="h-[38px] px-3.5 rounded-full bg-[#16171d] hover:bg-[#20222b] border border-white/[0.08] text-white text-[13px] font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
              >
                <ExternalLink className="w-4 h-4" />
                <span>External</span>
              </button>

              <button
                type="button"
                onClick={handleReloadCurrent}
                className="h-[38px] px-3.5 rounded-full bg-[#16171d] hover:bg-[#20222b] border border-white/[0.08] text-white text-[13px] font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingEpisode ? 'animate-spin' : ''}`} />
                <span>Reload</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (onToggleEpisodeWatched) {
                    onToggleEpisodeWatched(episode.id);
                  } else {
                    markedWatchedRef.current.add(episode.id);
                    onMarkEpisodeWatched?.(episode.id);
                  }
                }}
                aria-pressed={watchedEpisodeIds.includes(episode.id)}
                className={`h-[38px] px-3.5 rounded-full border text-[13px] font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                  watchedEpisodeIds.includes(episode.id)
                    ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300'
                    : 'bg-[#16171d] hover:bg-[#20222b] border-white/[0.08] text-white'
                }`}
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {watchedEpisodeIds.includes(episode.id) ? 'Watched' : 'Mark Watched'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setRecapOpen(true)}
                className="h-[38px] px-3.5 rounded-full bg-[#16171d] hover:bg-[#20222b] border border-white/[0.08] text-white text-[13px] font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
              >
                <BookOpen className="w-4 h-4 text-[#f47521]" />
                <span>Recap</span>
              </button>
            </section>

            <AdSlotBanner placement="player" className="mx-3.5 mt-3 w-auto" />

            {/* 5. TABS ROW: [ Episodes ] [ Watch order ] [ More like this ] [ Episode Chat ] */}
            <section className="px-3.5 mt-3.5 pt-3.5 border-t border-white/[0.06] flex items-center gap-2 overflow-x-auto no-scrollbar">
              {[
                { id: 'episodes', label: 'Episodes' },
                { id: 'watch-order', label: 'Watch order' },
                { id: 'more-like-this', label: 'More like this' },
                { id: 'discussion', label: 'Episode Chat' },
              ].map((tab) => {
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() =>
                      setActiveTab(
                        tab.id as 'episodes' | 'watch-order' | 'more-like-this' | 'discussion'
                      )
                    }
                    className={`h-9 px-3.5 rounded-full text-[13px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors inline-flex items-center gap-1.5 border ${
                      selected
                        ? 'bg-white border-white text-black'
                        : 'bg-[#16171d] border-white/[0.08] text-zinc-200 hover:bg-[#20222b]'
                    }`}
                  >
                    {tab.id === 'discussion' && (
                      <MessageSquareText
                        className={`w-3.5 h-3.5 ${selected ? 'text-black' : 'text-[#f47521]'}`}
                      />
                    )}
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </section>

            {/* 6. TAB BODY */}
            {activeTab === 'episodes' && (
              <section className="px-3.5 pt-3 pb-10 space-y-3">
                {chunkCount > 1 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                    {Array.from({ length: chunkCount }).map((_, idx) => {
                      const start = idx * EPISODES_PER_PAGE + 1;
                      const end = Math.min(
                        title.episodes.length,
                        (idx + 1) * EPISODES_PER_PAGE
                      );
                      const active = idx === activeChunk;
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setActiveChunk(idx)}
                          className={`px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                            active
                              ? 'bg-white text-black'
                              : 'bg-[#1F1F1F] text-[#AAAAAA]'
                          }`}
                        >
                          {start}–{end}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="space-y-3">
                  {visibleEpisodes.map((ep) => {
                    const isCurrent = ep.id === episode.id;
                    const menuOpen = menuEpisodeId === ep.id;
                    const isEpWatched =
                      watchedEpisodeIds.includes(ep.id) || markedWatchedRef.current.has(ep.id);
                    const isEpFiller = isFillerEpisode(title, ep.number, ep.title, ep.synopsis);
                    return (
                      <div
                        key={ep.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          setMenuEpisodeId(null);
                          flushProgressNow();
                          onSelectEpisode(ep);
                        }}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget) return;
                          if (isOkRemoteKey(e.nativeEvent) || e.key === ' ') {
                            e.preventDefault();
                            setMenuEpisodeId(null);
                            flushProgressNow();
                            onSelectEpisode(ep);
                          }
                        }}
                        className={`episode-row-optimize relative flex items-start gap-3 rounded-xl p-1.5 -mx-1.5 transition-colors cursor-pointer ${
                          isCurrent ? 'bg-[#1F1F1F]' : 'hover:bg-[#141414]'
                        } ${skipFillerEpisodes && isEpFiller ? 'opacity-65' : ''}`}
                      >
                        {/* Left 16:9 Thumbnail + Bottom-Right "EP X" Badge */}
                        <div className="relative w-[148px] aspect-video rounded-xl overflow-hidden bg-[#1F1F1F] shrink-0">
                          <EpisodeThumbnail
                            src={
                              episodeThumbs[ep.id] ??
                              (ep.thumbnail &&
                              (ep.thumbnail.includes('kitsu.') ||
                                ep.thumbnail.includes('image.tmdb.org'))
                                ? ep.thumbnail
                                : null)
                            }
                            episodeNumber={ep.number}
                            episodeTitle={ep.title}
                            className="w-full h-full object-cover"
                          />
                          {isEpWatched && (
                            <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-emerald-600/90 text-white text-[9px] font-bold">
                              WATCHED
                            </span>
                          )}
                          <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/85 text-white font-mono text-[10px] font-bold">
                            EP {ep.number}
                          </span>
                        </div>

                        {/* Right Title + Grey Meta */}
                        <div className="flex-1 min-w-0 pt-0.5">
                          <h3 className="text-[14px] font-semibold text-white line-clamp-2 leading-snug">
                            {ep.title}
                          </h3>
                          <p className="text-[12px] text-[#AAAAAA] mt-1">
                            {relativeAge}
                            {isEpFiller ? ' · Filler' : ''}
                          </p>
                        </div>

                        {/* Right 3-Dot Menu */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setMenuEpisodeId((id) => (id === ep.id ? null : ep.id));
                          }}
                          aria-label={`More options for EP ${ep.number}`}
                          className="w-8 h-8 rounded-full hover:bg-white/10 flex items-center justify-center text-[#AAAAAA] shrink-0 cursor-pointer"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>

                        {menuOpen && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="absolute right-2 top-9 z-20 w-44 rounded-xl bg-[#1F1F1F] border border-white/10 shadow-xl py-1 text-xs"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setMenuEpisodeId(null);
                                flushProgressNow();
                                onSelectEpisode(ep);
                              }}
                              className="w-full px-3 py-2 text-left text-white hover:bg-white/10 flex items-center gap-2 cursor-pointer"
                            >
                              <Play className="w-3.5 h-3.5" />
                              <span>Play episode</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setMenuEpisodeId(null);
                                if (onToggleEpisodeWatched) {
                                  onToggleEpisodeWatched(ep.id);
                                } else {
                                  markedWatchedRef.current.add(ep.id);
                                  onMarkEpisodeWatched?.(ep.id);
                                }
                              }}
                              className="w-full px-3 py-2 text-left text-white hover:bg-white/10 flex items-center gap-2 cursor-pointer"
                            >
                              <CheckCircle2
                                className={`w-3.5 h-3.5 ${
                                  isEpWatched ? 'text-emerald-400' : 'text-zinc-300'
                                }`}
                              />
                              <span>
                                {isEpWatched ? 'Marked as Watched' : 'Mark as Watched'}
                              </span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {activeTab === 'watch-order' && (
              <section className="px-3.5 pt-3 pb-10 space-y-2.5">
                {seasonNumbers.map((seasonNum, idx) => {
                  const eps = title.episodes.filter((ep) => ep.season === seasonNum);
                  const isCurrentSeason = episode.season === seasonNum;
                  return (
                    <button
                      key={seasonNum}
                      type="button"
                      onClick={() => {
                        if (eps[0]) {
                          flushProgressNow();
                          onSelectEpisode(eps[0]);
                        }
                      }}
                      className={`w-full p-3.5 rounded-xl flex items-center justify-between text-left cursor-pointer ${
                        isCurrentSeason ? 'bg-white text-black' : 'bg-[#1F1F1F] text-white'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold uppercase tracking-wider opacity-75">
                          Part {idx + 1} · Season {seasonNum}
                        </p>
                        <p className="text-sm font-bold truncate mt-0.5">
                          {title.title} ({eps.length} episodes)
                        </p>
                      </div>
                      <ChevronRight className="w-4 h-4 shrink-0" />
                    </button>
                  );
                })}
              </section>
            )}

            {activeTab === 'more-like-this' && (
              <section className="px-3.5 pt-3 pb-10 space-y-3">
                {resolvedRelatedTitles.length === 0 ? (
                  <p className="text-xs text-[#AAAAAA] py-4 text-center">
                    {isLoadingRelated
                      ? 'Finding related anime...'
                      : 'No related series available right now.'}
                  </p>
                ) : (
                  resolvedRelatedTitles.map((rel) => (
                    <div
                      key={rel.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        stopAllVideos();
                        onSelectRelatedTitle?.(rel);
                      }}
                      onKeyDown={(e) => {
                        if (isOkRemoteKey(e.nativeEvent) || e.key === ' ') {
                          e.preventDefault();
                          stopAllVideos();
                          onSelectRelatedTitle?.(rel);
                        }
                      }}
                      className="flex items-start gap-3 rounded-xl p-1.5 -mx-1.5 hover:bg-[#141414] active:scale-[0.98] transition-all cursor-pointer"
                    >
                      <div className="relative w-[148px] aspect-video rounded-xl overflow-hidden bg-[#1F1F1F] shrink-0">
                        <MediaImage
                          src={rel.backdrop || rel.poster}
                          alt={rel.title}
                          fallbackTitle={rel.title}
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/85 text-white font-mono text-[10px] font-bold">
                          {rel.episodesCount} EP
                        </span>
                      </div>
                      <div className="flex-1 min-w-0 pt-0.5">
                        <h3 className="text-[14px] font-semibold text-white line-clamp-2 leading-snug">
                          {rel.title}
                        </h3>
                        <p className="text-[12px] text-[#AAAAAA] mt-1">
                          {rel.relationLabel ? `${rel.relationLabel} · ` : ''}
                          {rel.rating} ★{rel.year > 0 ? ` · ${rel.year}` : ''}
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </section>
            )}

            {activeTab === 'discussion' && (
              <section className="px-3.5 pt-3 pb-10">
                <SpoilerFreeChatPanel title={title} episode={episode} />
              </section>
            )}
          </div>
        )}

        {/* Docked Side-by-Side Spoiler-Free Episode Discussion Panel (Desktop / Landscape) */}
        {isLandscapeMode && !isPiP && showLandscapeChat && (
          <aside
            aria-label="Spoiler-Free Episode Discussion"
            className="w-[330px] md:w-[370px] lg:w-[400px] h-full bg-[#0b0c10] border-l border-zinc-800/90 p-3 flex flex-col gap-2.5 shrink-0 z-30"
          >
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="min-w-0">
                <p className="text-xs font-bold text-white truncate">
                  {title.title} · EP {episode.number}
                </p>
                <p className="text-[11px] text-zinc-400 truncate">
                  BURG · Spoiler-Free Companion
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowLandscapeChat(false)}
                aria-label="Hide Episode Chat"
                className="min-h-[34px] min-w-[34px] rounded-full bg-[#191b22] hover:bg-[#252730] flex items-center justify-center text-zinc-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto">
              <SpoilerFreeChatPanel title={title} episode={episode} />
            </div>
          </aside>
        )}
      </div>

      {!isLandscapeMode && sheetOverlay}

      {recapOpen && (
        <RecapModal
          animeId={title.id}
          malId={title.malId}
          animeTitle={title.title}
          englishTitle={title.englishTitle}
          poster={title.poster}
          genres={title.genres}
          episodeNumber={episode.number}
          episodeTitle={episode.title}
          watchedSeconds={currentSeconds}
          totalSeconds={totalSeconds}
          synopsis={episode.synopsis || title.synopsis}
          onResumeEpisode={() => {
            setRecapOpen(false);
            setIsPlaying(true);
          }}
          onClose={() => setRecapOpen(false)}
        />
      )}

      {!isLandscapeMode && !isPiP && subtitleModalOpen && onUpdateSubtitleSettings && (
        <SubtitleSettingsView
          settings={resolvedSubtitleSettings}
          onUpdate={onUpdateSubtitleSettings}
          onBack={() => {
            setSubtitleModalOpen(false);
            if (isEmbedStream) {
              postEmbedCommand('subtitle', {
                enabled: playbackOptionsRef.current.subtitlesEnabled,
                language: playbackOptionsRef.current.subtitleLanguage,
              });
              if (activeIframeTypeRef.current !== 'anipm' && selectedServer) {
                void loadPlaybackServer(selectedServer, currentSeconds, isPlaying, true);
              }
            }
          }}
        />
      )}
    </div>
  );
}
