import { useState } from 'react';
import {
  BarChart3,
  Bookmark,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Film,
  Play,
  Star,
} from 'lucide-react';
import type { WatchlistStatsSummary } from '@/src/utils/watchlistStats';

interface WatchlistStatsBannerProps {
  stats: WatchlistStatsSummary;
  variant?: 'home' | 'library';
  onOpenLibrary?: () => void;
  onConnectAniList?: () => void;
  isAniListConnected?: boolean;
  isMalConnected?: boolean;
}

export function WatchlistStatsBanner({
  stats,
  variant = 'home',
  onOpenLibrary,
  onConnectAniList,
  isAniListConnected = false,
  isMalConnected = false,
}: WatchlistStatsBannerProps) {
  const [expanded, setExpanded] = useState(false);
  const total = Math.max(stats.totalAnime, 1);
  const watchingPct = Math.round((stats.watchingCount / total) * 100);
  const completedPct = Math.round((stats.completedCount / total) * 100);
  const planningPct = Math.round((stats.planToWatchCount / total) * 100);
  const pausedPct = Math.max(0, 100 - watchingPct - completedPct - planningPct);

  return (
    <section
      aria-label="Anime Watchlist Stats"
      className="rounded-2xl bg-[#111218] border border-white/[0.08] p-3 sm:p-3.5 space-y-2.5"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="w-7 h-7 rounded-xl flex items-center justify-center shrink-0"
            style={{
              backgroundColor: 'rgba(var(--burg-accent-rgb, 244, 117, 33), 0.14)',
              color: 'var(--burg-accent, #f47521)',
            }}
          >
            <BarChart3 className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <h2 className="font-display text-xs sm:text-sm font-bold text-white leading-tight">
              Watchlist Stats
            </h2>
            <p className="text-[11px] text-zinc-400 truncate mt-0.5">
              {stats.sourcesLabel}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {variant === 'home' && stats.totalAnime === 0 && !isAniListConnected && !isMalConnected && onConnectAniList && (
            <button
              type="button"
              onClick={onConnectAniList}
              className="app-press min-h-[32px] px-3 rounded-xl text-xs font-bold cursor-pointer transition-colors"
              style={{
                backgroundColor: 'var(--burg-accent, #f47521)',
                color: 'var(--burg-accent-fg, #000000)',
              }}
            >
              Sync AniList
            </button>
          )}
          {variant === 'home' && onOpenLibrary && (
            <button
              type="button"
              onClick={onOpenLibrary}
              className="app-press min-h-[32px] px-3 rounded-xl bg-[#191b23] hover:bg-[#222531] border border-white/[0.08] text-xs font-semibold text-zinc-200 cursor-pointer transition-colors"
            >
              Open Library
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            aria-label={expanded ? 'Hide watchlist breakdown' : 'Show watchlist breakdown'}
            className="app-press min-h-[32px] px-2.5 rounded-xl bg-[#191b23] hover:bg-[#222531] border border-white/[0.08] inline-flex items-center gap-1.5 text-[11px] font-semibold text-zinc-300 cursor-pointer transition-colors"
          >
            <span>{expanded ? 'Hide Details' : 'Breakdown'}</span>
            {expanded ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="rounded-xl bg-[#0b0c10] border border-white/[0.06] px-3 py-2">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>Total Anime</span>
            <Film className="w-3.5 h-3.5" style={{ color: 'var(--burg-accent, #f47521)' }} />
          </div>
          <p className="text-lg sm:text-xl font-extrabold text-white tabular-nums mt-0.5">
            {stats.totalAnime.toLocaleString()}
          </p>
        </div>

        <div className="rounded-xl bg-[#0b0c10] border border-white/[0.06] px-3 py-2.5">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>Watching</span>
            <Play className="w-3.5 h-3.5 text-sky-400" />
          </div>
          <p className="text-lg sm:text-xl font-extrabold text-white tabular-nums mt-0.5">
            {stats.watchingCount.toLocaleString()}
          </p>
        </div>

        <div className="rounded-xl bg-[#0b0c10] border border-white/[0.06] px-3 py-2.5">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>Completed</span>
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
          </div>
          <p className="text-lg sm:text-xl font-extrabold text-white tabular-nums mt-0.5">
            {stats.completedCount.toLocaleString()}
          </p>
        </div>

        <div className="rounded-xl bg-[#0b0c10] border border-white/[0.06] px-3 py-2.5">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>Eps Watched</span>
            <Clock className="w-3.5 h-3.5 text-[#f47521]" />
          </div>
          <p className="text-lg sm:text-xl font-extrabold text-white tabular-nums mt-0.5">
            {stats.episodesWatched.toLocaleString()}
            <span className="text-[11px] font-semibold text-zinc-400 ml-1.5">
              ({stats.estimatedHoursWatched}h)
            </span>
          </p>
        </div>
      </div>

      {/* Breakdown Bar & Details */}
      {expanded && (
        <div className="pt-1 space-y-2.5 border-t border-white/[0.06]">
          {stats.totalAnime > 0 ? (
            <>
              <div
                aria-label="Watchlist status distribution"
                className="h-2 w-full rounded-full bg-zinc-900 overflow-hidden flex gap-0.5"
              >
                {stats.watchingCount > 0 && (
                  <div
                    style={{ width: `${Math.max(4, watchingPct)}%` }}
                    className="h-full bg-sky-400"
                    title={`Watching: ${stats.watchingCount}`}
                  />
                )}
                {stats.completedCount > 0 && (
                  <div
                    style={{ width: `${Math.max(4, completedPct)}%` }}
                    className="h-full bg-emerald-400"
                    title={`Completed: ${stats.completedCount}`}
                  />
                )}
                {stats.planToWatchCount > 0 && (
                  <div
                    style={{
                      width: `${Math.max(4, planningPct)}%`,
                      backgroundColor: 'var(--burg-accent, #f47521)',
                    }}
                    title={`Plan to Watch: ${stats.planToWatchCount}`}
                  />
                )}
                {stats.pausedOrDroppedCount > 0 && (
                  <div
                    style={{ width: `${Math.max(4, pausedPct)}%` }}
                    className="h-full bg-zinc-500"
                    title={`Paused / Dropped: ${stats.pausedOrDroppedCount}`}
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-300 tabular-nums">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="inline-flex items-center gap-1">
                    <Bookmark className="w-3 h-3 text-[#f47521]" />
                    Plan to Watch: <strong className="text-white">{stats.planToWatchCount}</strong>
                  </span>
                  <span>
                    Paused / Dropped:{' '}
                    <strong className="text-white">{stats.pausedOrDroppedCount}</strong>
                  </span>
                  {stats.meanScore && (
                    <span className="inline-flex items-center gap-1">
                      <Star className="w-3 h-3 text-amber-400 fill-amber-400" />
                      Mean Score: <strong className="text-white">{stats.meanScore}</strong>
                    </span>
                  )}
                </div>

                {stats.topGenres.length > 0 && (
                  <span className="text-zinc-400">
                    Top Genres:{' '}
                    <strong className="text-zinc-200">
                      {stats.topGenres.map((g) => g.genre).join(', ')}
                    </strong>
                  </span>
                )}
              </div>
            </>
          ) : (
            <p className="text-xs text-zinc-400">
              Start watching anime, add titles to My List, or sync AniList / MyAnimeList to track your watch hours and stats here.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
