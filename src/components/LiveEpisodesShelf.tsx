import { memo } from 'react';
import { ChevronRight, Radio, RefreshCw } from 'lucide-react';
import { MediaImage } from '@/src/components/MediaImage';
import { triggerHaptic } from '@/src/utils/haptics';
import type { LiveAiringEpisode, MediaTitle } from '@/src/types';

interface LiveEpisodesShelfProps {
  episodes: LiveAiringEpisode[];
  isLoading: boolean;
  lastUpdated: Date | null;
  showLiveBadges?: boolean;
  onRefresh: () => void;
  onSelectTitle: (title: MediaTitle) => void;
  onSeeAll: () => void;
}

function formatAiringRelative(airingAtSeconds: number): { label: string; isJustAired: boolean } {
  const diffSeconds = airingAtSeconds - Math.floor(Date.now() / 1000);
  const absMins = Math.round(Math.abs(diffSeconds) / 60);

  if (absMins < 60) {
    if (diffSeconds <= 0) {
      return {
        label: absMins <= 5 ? 'Just aired' : `Aired ${absMins}m ago`,
        isJustAired: true,
      };
    }
    return {
      label: `In ${absMins}m`,
      isJustAired: absMins <= 30,
    };
  }

  const hrs = Math.floor(absMins / 60);
  const mins = absMins % 60;
  if (hrs < 24) {
    if (diffSeconds <= 0) {
      return {
        label: mins > 0 ? `Aired ${hrs}h ${mins}m ago` : `Aired ${hrs}h ago`,
        isJustAired: hrs <= 6,
      };
    }
    return {
      label: mins > 0 ? `In ${hrs}h ${mins}m` : `In ${hrs}h`,
      isJustAired: false,
    };
  }

  const days = Math.floor(hrs / 24);
  return {
    label: diffSeconds <= 0 ? `Aired ${days}d ago` : `In ${days}d`,
    isJustAired: false,
  };
}

export const LiveEpisodesShelf = memo(function LiveEpisodesShelf({
  episodes,
  isLoading,
  lastUpdated,
  showLiveBadges = true,
  onRefresh,
  onSelectTitle,
  onSeeAll,
}: LiveEpisodesShelfProps) {
  if (!isLoading && episodes.length === 0) return null;

  return (
    <section aria-labelledby="live-episodes-heading" className="space-y-2.5 shelf-optimize">
      <div className="flex items-center justify-between gap-3 px-0.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Radio className="w-4 h-4 text-rose-500 shrink-0" />
            <h2
              id="live-episodes-heading"
              className="font-display text-[20px] sm:text-2xl font-extrabold tracking-tight text-white truncate"
            >
              New Episodes · LIVE
            </h2>
          </div>
          <p className="text-xs font-medium text-emerald-400 mt-0.5 tabular-nums">
            Live from AniList
            {lastUpdated
              ? ` · Updated ${lastUpdated.toLocaleTimeString([], {
                  hour: 'numeric',
                  minute: '2-digit',
                })}`
              : ' · Syncing airing schedule...'}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              onRefresh();
            }}
            disabled={isLoading}
            aria-label="Refresh live episodes"
            className="app-press min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg bg-[#141519] hover:bg-[#1c1e24] border border-zinc-800 text-zinc-300 hover:text-white transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-[#f47521]' : ''}`} />
          </button>

          {episodes.length > 0 && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                onSeeAll();
              }}
              className="app-press min-h-[34px] px-2.5 inline-flex items-center gap-0.5 rounded-lg text-xs sm:text-sm font-semibold text-zinc-300 hover:text-white hover:bg-[#18191e] transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>See All</span>
              <ChevronRight className="w-4 h-4 text-[#f47521]" />
            </button>
          )}
        </div>
      </div>

      {isLoading && episodes.length === 0 ? (
        <div
          id="liveNewRow"
          className="flex gap-3 overflow-x-auto no-scrollbar pb-2"
        >
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="min-w-[114px] w-[114px] sm:min-w-[155px] sm:w-[155px] shrink-0 space-y-2 animate-pulse">
              <div className="h-[164px] sm:h-[220px] rounded-xl bg-[#141519] border border-zinc-800/60" />
              <div className="h-3.5 w-3/4 rounded bg-[#18191e]" />
              <div className="h-3 w-1/2 rounded bg-[#141519]" />
            </div>
          ))}
        </div>
      ) : (
        <div
          id="liveNewRow"
          data-tv-row="true"
          className="flex gap-3 overflow-x-auto overflow-y-hidden no-scrollbar pb-2 snap-x snap-proximity overscroll-x-contain [-webkit-overflow-scrolling:touch] [touch-action:pan-x_pan-y]"
        >
          {episodes.map((entry) => {
            const { label, isJustAired } = formatAiringRelative(entry.airingAt);
            return (
              <button
                key={entry.scheduleId}
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  onSelectTitle(entry.media);
                }}
                className="app-card-press card-optimize min-w-[114px] w-[114px] sm:min-w-[155px] sm:w-[155px] shrink-0 snap-start text-left group cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521] rounded-xl"
              >
                <div className="relative h-[164px] sm:h-[220px] rounded-xl overflow-hidden bg-[#141519] border border-zinc-800/70">
                  <MediaImage
                    src={entry.media.poster}
                    alt={entry.media.title}
                    fallbackTitle={entry.media.title}
                    eager
                    className="w-full h-full object-cover transition-transform duration-150 md:group-hover:scale-105"
                  />
                  {showLiveBadges && (
                    <span
                      className={`absolute top-2 left-2 px-2 py-0.5 rounded-full text-[10px] font-extrabold tracking-wide text-white leading-none ${
                        isJustAired ? 'bg-rose-600' : 'bg-zinc-900/90 border border-zinc-700'
                      }`}
                    >
                      {entry.timeUntilAiring <= 0 ? 'NEW EP' : 'SOON'}
                    </span>
                  )}
                </div>

                <h3 className="text-[12px] sm:text-sm font-semibold leading-tight text-white line-clamp-2 h-[32px] sm:h-[34px] mt-1.5 sm:mt-2 group-hover:text-[#f47521] transition-colors">
                  {entry.media.title}
                </h3>

                <p className="text-xs font-bold text-[#f47521] mt-0.5 tabular-nums">
                  Ep {entry.episodeNumber}
                </p>

                {showLiveBadges && (
                  <p className="text-[11px] text-zinc-400 truncate tabular-nums">
                    {label}
                  </p>
                )}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
});
