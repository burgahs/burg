export type ContentCategory = 'Series' | 'Movie';

export type NavTab = 'home' | 'schedule' | 'mylist' | 'browse' | 'settings';

export interface Episode {
  id: string;
  season: number;
  number: number;
  title: string;
  durationMinutes: number;
  synopsis: string;
  thumbnail: string;
  fileSizeMb?: number;
  hasHindiDub?: boolean;
  hindiUrl?: string;
}

export interface MediaTitle {
  id: string;
  malId?: number;
  title: string;
  englishTitle?: string;
  category: ContentCategory;
  rating: string;
  year: number;
  seasonsCount: number;
  episodesCount: number;
  hasUnknownEpisodeCount?: boolean;
  genres: string[];
  synopsis: string;
  poster: string;
  coverExtraLarge?: string;
  backdrop: string;
  popularity?: number;
  section: 'trending' | 'top-picks' | 'hero';
  episodes: Episode[];
  countryOfOrigin?: string;
  synonyms?: string[];
  isLiveAniList?: boolean;
  hasHindiDub?: boolean;
}

export interface ContinueWatchingItem {
  titleId: string;
  episodeId: string;
  season: number;
  episodeNumber: number;
  totalEpisodes?: number;
  episodeTitle: string;
  seriesTitle: string;
  poster: string;
  watchedSeconds: number;
  totalSeconds: number;
}

export interface ViewerProfile {
  id: string;
  name: string;
  handle: string;
  accent: string;
  avatar?: string | null;
  preferredQuality: '1080p' | '720p' | 'Auto';
  autoplayNext: boolean;
}

export interface ProfileWatchData {
  continueWatching: ContinueWatchingItem[];
  watchedEpisodeIds: string[];
  myListIds: string[];
}

export interface GoogleUserAccount {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string | null;
  emailVerified: boolean;
}

export interface AniListViewerAccount {
  id: number;
  name: string;
  avatar?: string | null;
  animeCount: number;
  episodesWatched: number;
  meanScore: number;
  accessToken?: string;
  sessionToken?: string;
}

export type AniListEntryStatus =
  | 'CURRENT'
  | 'PLANNING'
  | 'COMPLETED'
  | 'PAUSED'
  | 'DROPPED'
  | 'REPEATING';

export interface AniListSyncedEntry {
  entryId: number;
  mediaId: number;
  status: AniListEntryStatus;
  progress: number;
  score: number;
  updatedAt: number;
  media: MediaTitle;
}

export type MalEntryStatus =
  | 'watching'
  | 'completed'
  | 'on_hold'
  | 'dropped'
  | 'plan_to_watch';

export interface MalViewerAccount {
  id: number;
  name: string;
  picture?: string | null;
  animeCount: number;
  episodesWatched: number;
  meanScore: number;
  sessionToken?: string;
  authMode?: 'oauth' | 'public';
}

export interface MalSyncedEntry {
  malId: number;
  status: MalEntryStatus;
  progress: number;
  score: number;
  updatedAt: string;
  media: MediaTitle;
}

export interface LiveAiringEpisode {
  scheduleId: number;
  episodeNumber: number;
  airingAt: number;
  timeUntilAiring: number;
  media: MediaTitle;
}

export interface WeeklyScheduleItem {
  scheduleId: number;
  episodeNumber: number;
  airingAt: number;
  media: MediaTitle;
  isSyncedWatching: boolean;
}

export interface LocalAppUser {
  email: string;
  name: string;
  loginTime: number;
}

export type SubtitleFontFamily =
  | 'Default'
  | 'Trebuchet'
  | 'Inter'
  | 'Levenim'
  | 'Open Sans';

export type SubtitleFontWeight = 'Normal' | 'Bold';

export type SubtitleTextColor = 'White' | 'Black' | 'Yellow' | 'Green' | 'Pink';

export type SubtitleOutlineColor = 'Black' | 'Dark grey' | 'White';

export type ExternalPlayerApp =
  | 'Ask every time'
  | 'VLC'
  | 'MX Player'
  | 'MPV'
  | 'Infuse'
  | 'Outplayer'
  | 'nPlayer'
  | 'PotPlayer'
  | 'MPC-HC';

export interface AppSettings {
  playWhenOpened: boolean;
  openInExternalPlayer: boolean;
  externalPlayerApp: ExternalPlayerApp;
  miniPlayerEnabled: boolean;
  showDetailsWhenPaused: boolean;
  autoSkipIntro: boolean;
  skipFillerEpisodes: boolean;
  skipButtonEnabled: boolean;
  skipButtonLength: '10s' | '30s' | '85s' | '90s';
  watchedThreshold: '50%' | '80%' | '90%' | '100%';
  defaultPlayerQuality: 'Auto' | 'Highest' | '1080p' | '720p' | '480p';
  bufferSize: 'Automatic' | '5s' | '10s' | '20s' | '30s' | '60s';
  playbackSpeed: '0.5x' | '1x' | '1.25x' | '1.5x' | '2x';
  preferredAudioLanguage: 'Automatic' | 'Japanese' | 'English' | 'Hindi';
  secondChoiceAudio: 'Automatic' | 'Japanese' | 'English' | 'Hindi';
  defaultScreenSize: 'Normal' | 'Fit' | 'Zoom' | 'Stretch';
  preferDubbedAudio: boolean;
  showClockAndFinishTime: boolean;
  holdToChangeSpeed: boolean;
  holdSpeed: '1.5x' | '2x' | '3x';
  brightnessVolumeGestures: boolean;
  dragToSeek: boolean;
  statusBarOverPlayer: boolean;
  seekSeconds: 5 | 10 | 15;
  subtitlesEnabled: boolean;
  subtitleLanguage: 'English' | 'Japanese' | 'Hindi' | 'Spanish' | (string & {});
  subtitleSize: 'Small' | 'Medium' | 'Large';
  subtitleDelaySeconds: number;
  audioDelaySeconds: number;
  subtitleFontFamily: SubtitleFontFamily;
  subtitleFontWeight: SubtitleFontWeight;
  subtitleFontSize: number;
  subtitleVerticalPosition: number;
  subtitleOutlineThickness: number;
  subtitleBgOpacity: number;
  subtitleTextColor: SubtitleTextColor;
  subtitleOutlineColor: SubtitleOutlineColor;
  preferredServer: 'Primary (AniList CDN)' | 'Backup Mirror' | 'Fast Edge';
  newEpisodeAlerts: boolean;
  liveAiringReminders: boolean;
  defaultAudio: 'SUB' | 'DUB';
  normalizeAudio: boolean;
  windowsKeyboardShortcuts?: boolean;
  iosAirPlayEnabled?: boolean;
  performanceMode?: 'auto' | 'on' | 'off';
  themeColor?: string;
  showWatchlistStats?: boolean;
}
