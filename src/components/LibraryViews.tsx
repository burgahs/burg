import { useMemo, useState } from 'react';
import {
  BookmarkX,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Star,
  User,
} from 'lucide-react';
import { MediaImage } from '@/src/components/MediaImage';
import { WatchlistStatsBanner } from '@/src/components/WatchlistStatsBanner';
import { triggerHaptic } from '@/src/utils/haptics';
import { isTvModeActive } from '@/src/utils/tvNavigation';
import type { WatchlistStatsSummary } from '@/src/utils/watchlistStats';
import type {
  AniListEntryStatus,
  AniListSyncedEntry,
  AniListViewerAccount,
  GoogleUserAccount,
  MalEntryStatus,
  MalSyncedEntry,
  MalViewerAccount,
  MediaTitle,
} from '@/src/types';

type AniListTabFilter = 'ALL' | 'CURRENT' | 'COMPLETED' | 'PLANNING' | 'PAUSED' | 'LOCAL';
type LibrarySourceTab = 'ANILIST' | 'MAL' | 'SAVED';

const ANILIST_STATUS_LABELS: Record<AniListEntryStatus, string> = {
  CURRENT: 'Watching',
  REPEATING: 'Rewatching',
  COMPLETED: 'Completed',
  PLANNING: 'Plan to Watch',
  PAUSED: 'Paused',
  DROPPED: 'Dropped',
};

const MAL_STATUS_LABELS: Record<MalEntryStatus, string> = {
  watching: 'Watching',
  completed: 'Completed',
  plan_to_watch: 'Plan to Watch',
  on_hold: 'On Hold',
  dropped: 'Dropped',
};

interface MyListViewProps {
  titles: MediaTitle[];
  stats?: WatchlistStatsSummary;
  showStats?: boolean;
  googleUser: GoogleUserAccount | null;
  aniListAccount: AniListViewerAccount | null;
  aniListEntries: AniListSyncedEntry[];
  isSyncingAniList?: boolean;
  malAccount: MalViewerAccount | null;
  malEntries: MalSyncedEntry[];
  isSyncingMal?: boolean;
  onGoogleSignIn: () => void;
  onOpenAniListLogin: () => void;
  onSyncAniList: () => void;
  onDisconnectAniList: () => void;
  onOpenMalLogin: () => void;
  onSyncMal: () => void;
  onDisconnectMal: () => void;
  onSelectTitle: (title: MediaTitle) => void;
  onRemoveFromList: (titleId: string) => void;
  onBrowseHome: () => void;
}

export function MyListView({
  titles,
  stats,
  showStats = true,
  googleUser,
  aniListAccount,
  aniListEntries,
  isSyncingAniList = false,
  malAccount,
  malEntries,
  isSyncingMal = false,
  onGoogleSignIn,
  onOpenAniListLogin,
  onSyncAniList,
  onDisconnectAniList,
  onOpenMalLogin,
  onSyncMal,
  onDisconnectMal,
  onSelectTitle,
  onRemoveFromList,
  onBrowseHome,
}: MyListViewProps) {
  const [sourceTab, setSourceTab] = useState<LibrarySourceTab>(() =>
    malAccount && !aniListAccount ? 'MAL' : 'ANILIST'
  );
  const [activeFilter, setActiveFilter] = useState<AniListTabFilter>('ALL');

  const resolvedTab: LibrarySourceTab =
    sourceTab === 'MAL' && !malAccount && aniListAccount
      ? 'ANILIST'
      : sourceTab === 'ANILIST' && !aniListAccount && malAccount
        ? 'MAL'
        : sourceTab;

  const counts = useMemo(() => {
    let watching = 0;
    let completed = 0;
    let planning = 0;
    let paused = 0;
    for (const entry of aniListEntries) {
      if (entry.status === 'CURRENT' || entry.status === 'REPEATING') watching += 1;
      else if (entry.status === 'COMPLETED') completed += 1;
      else if (entry.status === 'PLANNING') planning += 1;
      else if (entry.status === 'PAUSED') paused += 1;
    }
    return {
      all: aniListEntries.length,
      watching,
      completed,
      planning,
      paused,
      local: titles.length,
    };
  }, [aniListEntries, titles.length]);

  const malCounts = useMemo(() => {
    let watching = 0;
    let completed = 0;
    let planning = 0;
    let paused = 0;
    for (const entry of malEntries) {
      if (entry.status === 'watching') watching += 1;
      else if (entry.status === 'completed') completed += 1;
      else if (entry.status === 'plan_to_watch') planning += 1;
      else if (entry.status === 'on_hold') paused += 1;
    }
    return {
      all: malEntries.length,
      watching,
      completed,
      planning,
      paused,
      local: titles.length,
    };
  }, [malEntries, titles.length]);

  const filteredAniListEntries = useMemo(() => {
    if (activeFilter === 'LOCAL') return [];
    if (activeFilter === 'ALL') return aniListEntries;
    if (activeFilter === 'CURRENT') {
      return aniListEntries.filter(
        (e) => e.status === 'CURRENT' || e.status === 'REPEATING'
      );
    }
    return aniListEntries.filter((e) => e.status === activeFilter);
  }, [aniListEntries, activeFilter]);

  const filteredMalEntries = useMemo(() => {
    if (activeFilter === 'LOCAL') return [];
    if (activeFilter === 'ALL') return malEntries;
    if (activeFilter === 'CURRENT') return malEntries.filter((e) => e.status === 'watching');
    if (activeFilter === 'COMPLETED') return malEntries.filter((e) => e.status === 'completed');
    if (activeFilter === 'PLANNING') return malEntries.filter((e) => e.status === 'plan_to_watch');
    if (activeFilter === 'PAUSED') return malEntries.filter((e) => e.status === 'on_hold');
    return malEntries;
  }, [malEntries, activeFilter]);

  const activeCounts = resolvedTab === 'MAL' ? malCounts : counts;
  const filterTabs: { id: AniListTabFilter; label: string; count: number }[] = [
    { id: 'ALL', label: 'All', count: activeCounts.all },
    { id: 'CURRENT', label: 'Watching', count: activeCounts.watching },
    { id: 'COMPLETED', label: 'Completed', count: activeCounts.completed },
    { id: 'PLANNING', label: 'Plan to Watch', count: activeCounts.planning },
    ...(activeCounts.paused > 0
      ? [{ id: 'PAUSED' as const, label: resolvedTab === 'MAL' ? 'On Hold' : 'Paused', count: activeCounts.paused }]
      : []),
    ...(activeCounts.local > 0
      ? [{ id: 'LOCAL' as const, label: 'Saved', count: activeCounts.local }]
      : []),
  ];

  return (
    <section className="max-w-7xl mx-auto px-3.5 md:px-6 pt-5 pb-24 md:pb-16 space-y-5">
      {/* Header Row */}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl md:text-3xl font-extrabold text-white tracking-tight">
            My <span className="text-[#f47521]">Library</span>
          </h1>
          <p className="text-xs sm:text-sm text-zinc-400 mt-0.5">
            {googleUser
              ? `Cloud synced as ${googleUser.displayName}`
              : 'Connect Google, AniList, or MyAnimeList to sync your library'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!googleUser && (
            <button
              type="button"
              onClick={onGoogleSignIn}
              className="min-h-[40px] px-3.5 rounded-xl bg-white hover:bg-zinc-200 text-black text-xs sm:text-sm font-bold cursor-pointer transition-colors"
            >
              Google Sign In
            </button>
          )}
          {!aniListAccount && (
            <button
              type="button"
              onClick={onOpenAniListLogin}
              className="min-h-[40px] px-3.5 rounded-xl bg-[#f47521] hover:bg-[#ff8638] text-white text-xs sm:text-sm font-bold cursor-pointer transition-colors"
            >
              AniList Login
            </button>
          )}
          {!malAccount && (
            <button
              type="button"
              onClick={onOpenMalLogin}
              className="min-h-[40px] px-3.5 rounded-xl bg-[#2e51a2] hover:bg-[#3a63c4] text-white text-xs sm:text-sm font-bold cursor-pointer transition-colors"
            >
              MAL Login
            </button>
          )}
        </div>
      </header>

      {showStats && stats && (
        <WatchlistStatsBanner
          stats={stats}
          variant="library"
          onConnectAniList={onOpenAniListLogin}
          isAniListConnected={Boolean(aniListAccount)}
          isMalConnected={Boolean(malAccount)}
        />
      )}

      {/* Source Switcher: AniList / MyAnimeList / Saved */}
      <div
        role="tablist"
        aria-label="Library Source"
        data-tv-row="true"
        className="inline-flex items-center gap-1 p-1 rounded-full bg-[#141519] border border-zinc-800/90"
      >
        <button
          type="button"
          role="tab"
          aria-selected={resolvedTab === 'ANILIST'}
          onClick={() => {
            triggerHaptic('light');
            setSourceTab('ANILIST');
            setActiveFilter('ALL');
          }}
          className={`app-press min-h-[36px] px-4 rounded-full text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
            resolvedTab === 'ANILIST'
              ? 'bg-[#f47521] text-white'
              : 'text-zinc-400 hover:text-white'
          }`}
        >
          AniList{aniListAccount ? ` (${aniListEntries.length})` : ''}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={resolvedTab === 'MAL'}
          onClick={() => {
            triggerHaptic('light');
            setSourceTab('MAL');
            setActiveFilter('ALL');
          }}
          className={`app-press min-h-[36px] px-4 rounded-full text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
            resolvedTab === 'MAL'
              ? 'bg-[#2e51a2] text-white'
              : 'text-zinc-400 hover:text-white'
          }`}
        >
          MyAnimeList{malAccount ? ` (${malEntries.length})` : ''}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={resolvedTab === 'SAVED'}
          onClick={() => {
            triggerHaptic('light');
            setSourceTab('SAVED');
          }}
          className={`app-press min-h-[36px] px-4 rounded-full text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
            resolvedTab === 'SAVED'
              ? 'bg-zinc-100 text-zinc-950'
              : 'text-zinc-400 hover:text-white'
          }`}
        >
          Saved ({titles.length})
        </button>
      </div>

      {/* Logged-Out Prompt for AniList */}
      {resolvedTab === 'ANILIST' && !aniListAccount && (
        <div className="bg-[#141519] border border-zinc-800/90 rounded-2xl p-6 text-center max-w-xl mx-auto space-y-3.5">
          <div className="w-12 h-12 rounded-2xl bg-[#1a2a3a] border border-[#00b8ff]/30 flex items-center justify-center mx-auto font-display text-lg font-extrabold">
            <span className="text-white">A</span>
            <span className="text-[#00b8ff] -ml-0.5">L</span>
          </div>
          <h2 className="font-display text-lg sm:text-xl font-bold text-white">
            Sync Your AniList Account
          </h2>
          <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed max-w-md mx-auto">
            Log in with AniList to see your personal Watching, Completed, and Plan to Watch lists.
          </p>
          <div className="pt-1">
            <button
              type="button"
              onClick={onOpenAniListLogin}
              className="min-h-[46px] px-6 rounded-xl bg-[#f47521] hover:bg-[#ff8638] active:scale-[0.99] text-white text-sm font-bold cursor-pointer transition-colors"
            >
              Login with AniList
            </button>
          </div>
          <p className="text-[11px] text-zinc-500 flex items-center justify-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#00b8ff] shrink-0" />
            <span>The official anilist.co site opens safely in a popup window.</span>
          </p>
        </div>
      )}

      {/* Logged-Out Prompt for MyAnimeList */}
      {resolvedTab === 'MAL' && !malAccount && (
        <div className="bg-[#141519] border border-zinc-800/90 rounded-2xl p-6 text-center max-w-xl mx-auto space-y-3.5">
          <div className="w-12 h-12 rounded-2xl bg-[#162749] border border-[#2e51a2]/60 flex items-center justify-center mx-auto font-display text-sm font-extrabold text-white">
            MAL
          </div>
          <h2 className="font-display text-lg sm:text-xl font-bold text-white">
            Sync Your MyAnimeList Account
          </h2>
          <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed max-w-md mx-auto">
            Enter your MyAnimeList username (or authorize via myanimelist.net) to see your Watching,
            Completed, and Plan to Watch lists.
          </p>
          <div className="pt-1">
            <button
              type="button"
              onClick={onOpenMalLogin}
              className="min-h-[46px] px-6 rounded-xl bg-[#2e51a2] hover:bg-[#3a63c4] active:scale-[0.99] text-white text-sm font-bold cursor-pointer transition-colors"
            >
              Login with MyAnimeList
            </button>
          </div>
          <p className="text-[11px] text-zinc-500 flex items-center justify-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#5b8cff] shrink-0" />
            <span>Username login works instantly with no Client ID needed.</span>
          </p>
        </div>
      )}

      {/* Logged-In AniList */}
      {resolvedTab === 'ANILIST' && aniListAccount && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-[#141519] border border-zinc-800/90 rounded-2xl p-3.5">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-[50px] h-[50px] rounded-full bg-[#1c1e24] border border-[#f47521]/50 overflow-hidden flex items-center justify-center shrink-0">
                {aniListAccount.avatar ? (
                  <img
                    src={aniListAccount.avatar}
                    alt={aniListAccount.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <User className="w-5 h-5 text-[#f47521]" />
                )}
              </div>
              <div className="min-w-0">
                <p className="text-sm sm:text-base font-bold text-white truncate">
                  {aniListAccount.name}
                </p>
                <p className="text-xs text-zinc-400 tabular-nums mt-0.5 truncate">
                  {aniListAccount.animeCount} anime · {aniListAccount.episodesWatched} episodes · Avg{' '}
                  {aniListAccount.meanScore}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isSyncingAniList}
                onClick={onSyncAniList}
                className="min-h-[36px] px-3 rounded-xl bg-[#f47521] hover:bg-[#ff8638] disabled:opacity-70 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isSyncingAniList ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Sync</span>
              </button>
              <button
                type="button"
                onClick={onDisconnectAniList}
                className="min-h-[36px] px-3 rounded-xl bg-[#1c1e24] hover:bg-zinc-800 border border-zinc-700/80 text-zinc-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Logout</span>
              </button>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="AniList categories"
            data-tv-row="true"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar border-b border-zinc-800/80 pb-1"
          >
            {filterTabs.map((tab) => {
              const selected = activeFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveFilter(tab.id)}
                  className={`px-3 py-2 text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                    selected
                      ? 'text-white border-[#f47521]'
                      : 'text-zinc-400 border-transparent hover:text-zinc-200'
                  }`}
                >
                  {tab.label} ({tab.count})
                </button>
              );
            })}
          </div>

          {activeFilter !== 'LOCAL' && (
            filteredAniListEntries.length === 0 ? (
              <div className="bg-[#141519] border border-zinc-800/80 rounded-2xl p-8 text-center space-y-3">
                <p className="text-sm font-bold text-white">
                  No anime found in this AniList section yet
                </p>
                <button
                  type="button"
                  onClick={onBrowseHome}
                  className="min-h-[40px] px-5 rounded-full bg-[#f47521] hover:bg-[#ff8638] text-white text-xs font-bold cursor-pointer transition-colors"
                >
                  Explore Catalog
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 sm:gap-3 md:gap-4">
                {filteredAniListEntries.map((entry) => {
                  const totalEps = entry.media.episodesCount > 0 ? entry.media.episodesCount : null;
                  const statusLabel = ANILIST_STATUS_LABELS[entry.status] || entry.status;
                  return (
                    <article
                      key={`${entry.entryId}-${entry.mediaId}`}
                      className="app-card-press group bg-[#141519] border border-zinc-800/80 rounded-xl overflow-hidden flex flex-col"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light');
                          onSelectTitle(entry.media);
                        }}
                        className="relative w-full aspect-[2/3] bg-zinc-900 overflow-hidden block cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521]"
                      >
                        <MediaImage
                          src={entry.media.poster}
                          alt={entry.media.title}
                          fallbackTitle={entry.media.title}
                          className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
                        />
                        <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded bg-black/85 text-[10px] font-bold text-white">
                          {statusLabel}
                        </span>
                        {entry.score > 0 && (
                          <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-bold text-[#f47521] inline-flex items-center gap-0.5 tabular-nums">
                            <Star className="w-2.5 h-2.5 fill-[#f47521]" />
                            {entry.score}
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        tabIndex={isTvModeActive() ? -1 : 0}
                        onClick={() => onSelectTitle(entry.media)}
                        className="p-2.5 text-left cursor-pointer flex-1 flex flex-col justify-between"
                      >
                        <h3 className="text-xs sm:text-sm font-bold text-white group-hover:text-[#f47521] transition-colors line-clamp-2 leading-snug">
                          {entry.media.title}
                        </h3>
                        <p className="text-[11px] font-semibold text-[#f47521] mt-1.5 tabular-nums">
                          Ep {entry.progress}
                          {totalEps ? ` / ${totalEps}` : ''}
                        </p>
                      </button>
                    </article>
                  );
                })}
              </div>
            )
          )}
        </div>
      )}

      {/* Logged-In MyAnimeList */}
      {resolvedTab === 'MAL' && malAccount && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-[#141519] border border-zinc-800/90 rounded-2xl p-3.5">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-[50px] h-[50px] rounded-full bg-[#162749] border border-[#2e51a2] overflow-hidden flex items-center justify-center shrink-0">
                {malAccount.picture ? (
                  <img
                    src={malAccount.picture}
                    alt={malAccount.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="font-display text-xs font-extrabold text-white">MAL</span>
                )}
              </div>
              <div className="min-w-0">
                <p className="text-sm sm:text-base font-bold text-white truncate">
                  {malAccount.name}
                </p>
                <p className="text-xs text-zinc-400 tabular-nums mt-0.5 truncate">
                  {malAccount.animeCount} anime · {malAccount.episodesWatched} episodes · Avg{' '}
                  {malAccount.meanScore} ·{' '}
                  <span className="text-[#5b8cff] font-semibold">
                    {malAccount.authMode === 'oauth' ? 'OAuth 2.0' : 'Public Sync'}
                  </span>
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isSyncingMal}
                onClick={onSyncMal}
                className="min-h-[36px] px-3 rounded-xl bg-[#2e51a2] hover:bg-[#3a63c4] disabled:opacity-70 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isSyncingMal ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Sync</span>
              </button>
              <button
                type="button"
                onClick={onDisconnectMal}
                className="min-h-[36px] px-3 rounded-xl bg-[#1c1e24] hover:bg-zinc-800 border border-zinc-700/80 text-zinc-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Logout</span>
              </button>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="MyAnimeList categories"
            data-tv-row="true"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar border-b border-zinc-800/80 pb-1"
          >
            {filterTabs.map((tab) => {
              const selected = activeFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveFilter(tab.id)}
                  className={`px-3 py-2 text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                    selected
                      ? 'text-white border-[#5b8cff]'
                      : 'text-zinc-400 border-transparent hover:text-zinc-200'
                  }`}
                >
                  {tab.label} ({tab.count})
                </button>
              );
            })}
          </div>

          {activeFilter !== 'LOCAL' && (
            filteredMalEntries.length === 0 ? (
              <div className="bg-[#141519] border border-zinc-800/80 rounded-2xl p-8 text-center space-y-3">
                <p className="text-sm font-bold text-white">
                  No anime found in this MyAnimeList section yet
                </p>
                <button
                  type="button"
                  onClick={onBrowseHome}
                  className="min-h-[40px] px-5 rounded-full bg-[#2e51a2] hover:bg-[#3a63c4] text-white text-xs font-bold cursor-pointer transition-colors"
                >
                  Explore Catalog
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 sm:gap-3 md:gap-4">
                {filteredMalEntries.map((entry) => {
                  const totalEps = entry.media.episodesCount > 0 ? entry.media.episodesCount : null;
                  const statusLabel = MAL_STATUS_LABELS[entry.status] || entry.status;
                  return (
                    <article
                      key={`mal-${entry.malId}`}
                      className="group bg-[#141519] border border-zinc-800/80 rounded-xl overflow-hidden flex flex-col"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectTitle(entry.media)}
                        className="relative w-full aspect-[2/3] bg-zinc-900 overflow-hidden block cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521]"
                      >
                        <MediaImage
                          src={entry.media.poster}
                          alt={entry.media.title}
                          fallbackTitle={entry.media.title}
                          className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
                        />
                        <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded bg-black/85 text-[10px] font-bold text-white">
                          {statusLabel}
                        </span>
                        {entry.score > 0 && (
                          <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-bold text-[#5b8cff] inline-flex items-center gap-0.5 tabular-nums">
                            <Star className="w-2.5 h-2.5 fill-[#5b8cff]" />
                            {entry.score}
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        tabIndex={isTvModeActive() ? -1 : 0}
                        onClick={() => onSelectTitle(entry.media)}
                        className="p-2.5 text-left cursor-pointer flex-1 flex flex-col justify-between"
                      >
                        <h3 className="text-xs sm:text-sm font-bold text-white group-hover:text-[#5b8cff] transition-colors line-clamp-2 leading-snug">
                          {entry.media.title}
                        </h3>
                        <p className="text-[11px] font-semibold text-[#5b8cff] mt-1.5 tabular-nums">
                          Ep {entry.progress}
                          {totalEps ? ` / ${totalEps}` : ''}
                        </p>
                      </button>
                    </article>
                  );
                })}
              </div>
            )
          )}
        </div>
      )}

      {/* Local / Google Watchlist */}
      {(resolvedTab === 'SAVED' ||
        activeFilter === 'LOCAL' ||
        (resolvedTab === 'ANILIST' && !aniListAccount) ||
        (resolvedTab === 'MAL' && !malAccount)) && (
        <div className="space-y-3 pt-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base sm:text-lg font-bold text-white">
              {googleUser ? 'Google Account Watchlist' : 'Saved Watchlist'}
            </h2>
            {titles.length > 0 && (
              <span className="font-mono text-xs text-zinc-400 tabular-nums">
                {titles.length} {titles.length === 1 ? 'title' : 'titles'}
              </span>
            )}
          </div>

          {titles.length === 0 ? (
            <div className="bg-[#141519] border border-zinc-800/80 rounded-2xl p-8 text-center max-w-xl mx-auto">
              <h3 className="font-display text-base font-bold text-white">
                No saved titles yet
              </h3>
              <p className="text-xs sm:text-sm text-zinc-400 mt-1.5 leading-relaxed">
                Tap My List on any series, movie, or show to keep it bookmarked here.
              </p>
              <button
                type="button"
                onClick={onBrowseHome}
                className="mt-4 min-h-[40px] px-5 rounded-full bg-[#1f2027] hover:bg-[#2a2b34] border border-zinc-700 text-white text-xs sm:text-sm font-bold transition-colors cursor-pointer"
              >
                Explore Trending
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 sm:gap-3 md:gap-4">
              {titles.map((item) => (
                <article key={item.id} className="group flex flex-col w-full">
                  <div className="relative w-full aspect-[2/3] h-auto rounded-xl overflow-hidden bg-[#141519] border border-zinc-800/80">
                    <button
                      type="button"
                      onClick={() => onSelectTitle(item)}
                      className="w-full h-full block cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521]"
                    >
                      <MediaImage
                        src={item.poster}
                        alt={item.title}
                        fallbackTitle={item.title}
                        className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => onRemoveFromList(item.id)}
                      aria-label={`Remove ${item.title} from My List`}
                      className="absolute top-2.5 right-2.5 min-h-[34px] min-w-[34px] flex items-center justify-center rounded-full bg-black/85 hover:bg-black text-zinc-200 hover:text-red-400 border border-white/10 transition-colors cursor-pointer"
                    >
                      <BookmarkX className="w-4 h-4" />
                    </button>
                  </div>

                  <button
                    type="button"
                    tabIndex={isTvModeActive() ? -1 : 0}
                    onClick={() => onSelectTitle(item)}
                    className="text-left mt-2 cursor-pointer"
                  >
                    <h3 className="text-sm font-semibold text-white group-hover:text-[#f47521] transition-colors truncate">
                      {item.title}
                    </h3>
                    <p className="text-xs text-zinc-400 mt-0.5 flex items-center gap-1.5 tabular-nums truncate">
                      <Star className="w-3 h-3 text-[#f47521] fill-[#f47521] shrink-0" />
                      <span>{item.rating}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.category}</span>
                    </p>
                  </button>
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
