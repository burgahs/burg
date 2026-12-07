import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Clock,
  Heart,
  LayoutGrid,
  List,
  Play,
  Share2,
  Star,
} from 'lucide-react';
import { EpisodeThumbnail } from '@/src/components/EpisodeThumbnail';
import { MediaImage } from '@/src/components/MediaImage';
import { mergeAniListDetails } from '@/src/services/anilist';
import { resolveAnimeDetailsAnySource } from '@/src/services/search';
import { loadKitsuThumbnailsForEpisodes } from '@/src/services/kitsu';
import { loadTmdbThumbnailsForEpisodes } from '@/src/services/tmdb';
import { prewarmEpisodeStream } from '@/src/services/servers.js';
import { isFillerEpisode } from '@/src/utils/episodeUtils';
import { triggerHaptic } from '@/src/utils/haptics';
import { isTvModeActive } from '@/src/utils/tvNavigation';
import type { ContinueWatchingItem, Episode, MediaTitle } from '@/src/types';

interface DetailViewProps {
  title: MediaTitle;
  isInMyList: boolean;
  continueItem?: ContinueWatchingItem | null;
  watchedEpisodeIds?: string[];
  skipFillerEpisodes?: boolean;
  defaultAudio?: 'SUB' | 'DUB';
  onChangeDefaultAudio?: (audio: 'SUB' | 'DUB') => void;
  onBack: () => void;
  onToggleMyList: (titleId: string) => void;
  onPlayEpisode: (title: MediaTitle, episode: Episode, initialSeconds?: number) => void;
  onToggleEpisodeWatched?: (title: MediaTitle, episode: Episode) => void;
  onOpenRecap?: (
    title: MediaTitle,
    episode: Episode,
    watchedSeconds?: number,
    totalSeconds?: number
  ) => void;
  onShareEpisode: (title: MediaTitle, episode?: Episode) => void;
}

function formatFinishWindow(durationMinutes: number): string {
  const now = new Date();
  const end = new Date(now.getTime() + durationMinutes * 60 * 1000);
  const fmt = (d: Date) =>
    d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).toLowerCase();
  return `${fmt(now)} — Ends at ${fmt(end)}`;
}

export function DetailView({
  title,
  isInMyList,
  continueItem = null,
  watchedEpisodeIds = [],
  skipFillerEpisodes = false,
  defaultAudio = 'SUB',
  onChangeDefaultAudio,
  onBack,
  onToggleMyList,
  onPlayEpisode,
  onToggleEpisodeWatched,
  onOpenRecap,
  onShareEpisode,
}: DetailViewProps) {
  const [hydratedTitle, setHydratedTitle] = useState<MediaTitle>(title);

  useEffect(() => {
    setHydratedTitle(title);
  }, [title]);

  useEffect(() => {
    const controller = new AbortController();
    resolveAnimeDetailsAnySource(title, controller.signal)
      .then((details) => {
        if (!details || controller.signal.aborted) return;
        setHydratedTitle((prev) =>
          prev.id === title.id ? mergeAniListDetails(prev, details) : prev
        );
      })
      .catch(() => {});
    return () => controller.abort();
  }, [title]);

  const activeTitle = hydratedTitle;
  const safeEpisodes = Array.isArray(activeTitle.episodes) ? activeTitle.episodes : [];
  const safeGenres = Array.isArray(activeTitle.genres) ? activeTitle.genres : [];
  const safeSynopsis = typeof activeTitle.synopsis === 'string' ? activeTitle.synopsis : '';
  const availableSeasons = Array.from(
    new Set(safeEpisodes.map((ep) => ep.season))
  ).sort((a, b) => a - b);
  const [selectedSeason, setSelectedSeason] = useState<number>(availableSeasons[0] ?? 1);
  const [showAllEpisodes, setShowAllEpisodes] = useState(false);
  const [descExpanded, setDescExpanded] = useState(false);
  const [audioTrack, setAudioTrack] = useState<'SUB' | 'DUB'>(defaultAudio);
  useEffect(() => {
    setAudioTrack(defaultAudio);
  }, [defaultAudio]);
  const [epViewMode, setEpViewMode] = useState<'list' | 'grid'>('list');

  const seasonEpisodes = safeEpisodes.filter((ep) => ep.season === selectedSeason);
  const visibleEpisodes = showAllEpisodes ? seasonEpisodes : seasonEpisodes.slice(0, 48);
  const isWatched = (epId: string) => watchedEpisodeIds.includes(epId);

  const primaryEpisode = seasonEpisodes[0] ?? safeEpisodes[0];
  const numericRating = parseFloat(activeTitle.rating);
  const pct = Number.isFinite(numericRating) ? Math.round(numericRating * 10) : 80;
  const finishWindow = useMemo(
    () => formatFinishWindow(primaryEpisode?.durationMinutes ?? 24),
    [primaryEpisode?.durationMinutes]
  );

  // Parallel-probe all available API providers and pre-warm the fastest stream manifest before user hits Play
  useEffect(() => {
    if (!activeTitle?.id || !primaryEpisode?.number) return;
    const timer = window.setTimeout(() => {
      void prewarmEpisodeStream(
        activeTitle.id,
        primaryEpisode.number,
        audioTrack === 'DUB' ? 'dub' : 'sub',
        {
          title: activeTitle.title,
          englishTitle: activeTitle.englishTitle,
          origin: activeTitle.countryOfOrigin,
          category: activeTitle.category,
        }
      );
    }, 20);
    return () => window.clearTimeout(timer);
  }, [
    activeTitle.id,
    activeTitle.title,
    activeTitle.englishTitle,
    activeTitle.countryOfOrigin,
    activeTitle.category,
    primaryEpisode?.number,
    audioTrack,
  ]);

  const warmEpisodeHint = (epNum: number) => {
    if (!activeTitle?.id) return;
    void prewarmEpisodeStream(
      activeTitle.id,
      epNum,
      audioTrack === 'DUB' ? 'dub' : 'sub',
      {
        title: activeTitle.title,
        englishTitle: activeTitle.englishTitle,
        origin: activeTitle.countryOfOrigin,
        category: activeTitle.category,
      }
    );
  };

  const [episodeThumbs, setEpisodeThumbs] = useState<Record<string, string | null>>({});

  useEffect(() => {
    setEpisodeThumbs({});
  }, [activeTitle.id]);

  const episodeSyncSignature = `${activeTitle.id}|${activeTitle.title}|${selectedSeason}|${visibleEpisodes.length}`;

  useEffect(() => {
    if (visibleEpisodes.length === 0 || !activeTitle.title) return;
    const controller = new AbortController();

    (async () => {
      const kitsuResults = await loadKitsuThumbnailsForEpisodes(
        activeTitle.title,
        visibleEpisodes,
        activeTitle.englishTitle,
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
          activeTitle.title,
          missingForTmdb,
          activeTitle.englishTitle,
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
  }, [episodeSyncSignature]);

  return (
    <section className="min-h-screen bg-[#09090b] text-white pb-24 md:pb-16">
      {/* Full-Bleed Anikoto-Style Hero Banner */}
      <div className="relative h-[260px] sm:h-[320px] md:h-[380px] overflow-hidden bg-[#141519]">
        <MediaImage
          src={activeTitle.backdrop || activeTitle.poster}
          alt={activeTitle.title}
          fallbackTitle={activeTitle.title}
          priority
          className="w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-black/35 to-[#09090b]" />

        {/* Top Floating Controls */}
        <div className="absolute top-3 left-3 right-3 sm:top-4 sm:left-6 sm:right-6 z-10 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              onBack();
            }}
            aria-label="Back to browse"
            className="app-press min-h-[40px] px-3.5 inline-flex items-center gap-1.5 rounded-full bg-black/80 hover:bg-black/95 border border-zinc-700/80 text-xs sm:text-sm font-semibold text-white transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521]"
          >
            <ArrowLeft className="w-4 h-4 text-[#f47521]" />
            <span>Back</span>
          </button>

          <div className="inline-flex items-center gap-1.5 bg-black/80 border border-zinc-700/80 px-3 py-1.5 rounded-full text-[11px] sm:text-xs text-zinc-200 tabular-nums">
            <Clock className="w-3 h-3 text-[#f47521]" />
            <span>{finishWindow}</span>
          </div>
        </div>

        {/* Hero Title & Active Episode Overlay */}
        <div className="absolute bottom-4 left-4 right-4 sm:left-6 sm:right-6 max-w-5xl mx-auto z-10 space-y-1.5">
          <h1 className="font-display text-2xl sm:text-4xl font-extrabold leading-tight tracking-tight text-white [text-wrap:balance] line-clamp-2">
            {activeTitle.title}
          </h1>
          <p className="text-sm sm:text-base font-medium text-zinc-200 truncate">
            {primaryEpisode
              ? activeTitle.category === 'Movie'
                ? primaryEpisode.title
                : `Episode ${primaryEpisode.number}: ${primaryEpisode.title}`
              : activeTitle.category}
          </p>
          <p className="text-xs sm:text-sm text-zinc-300 truncate">
            {safeGenres.slice(0, 3).join(' · ')}
            {activeTitle.year ? ` · ${activeTitle.year}` : ''}
          </p>
        </div>
      </div>

      {/* Main Content Container */}
      <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-4 space-y-6">
        {/* Active Episode Heading, Score & Expandable Synopsis */}
        <div className="space-y-2">
          <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
            {primaryEpisode?.title || activeTitle.title}
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-sm text-zinc-300 tabular-nums">
            <span className="inline-flex items-center gap-1 font-semibold text-white">
              <Star className="w-4 h-4 text-[#f47521] fill-[#f47521]" />
              {pct}% score
            </span>
            <span aria-hidden="true" className="text-zinc-600">
              ·
            </span>
            <span>
              {activeTitle.category === 'Movie'
                ? `${primaryEpisode?.durationMinutes ?? 110} min`
                : activeTitle.hasUnknownEpisodeCount || activeTitle.episodesCount === 0
                  ? 'Ongoing / Unknown'
                  : `${activeTitle.episodesCount.toLocaleString()} Episodes`}
            </span>
            {typeof activeTitle.popularity === 'number' && activeTitle.popularity > 0 && (
              <>
                <span aria-hidden="true" className="text-zinc-600">
                  ·
                </span>
                <span>{activeTitle.popularity.toLocaleString()} popularity</span>
              </>
            )}
          </div>

          <div>
            <p
              className={`text-sm sm:text-[15px] leading-relaxed text-zinc-300 ${
                descExpanded ? '' : 'line-clamp-3'
              }`}
            >
              {safeSynopsis}
            </p>
            {safeSynopsis.length > 140 && (
              <div className="flex justify-end mt-1">
                <button
                  type="button"
                  onClick={() => setDescExpanded((v) => !v)}
                  className="text-xs sm:text-sm font-bold text-[#f47521] hover:text-[#ff8638] cursor-pointer py-1"
                >
                  {descExpanded ? 'Less' : 'More'}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Series Card Bar with Circular Avatar + Heart / Share */}
        <div className="flex items-center gap-3 py-3 border-y border-zinc-800/80">
          <div className="w-[52px] h-[52px] rounded-full overflow-hidden bg-[#141519] border border-zinc-700/80 shrink-0">
            <MediaImage
              src={activeTitle.poster}
              alt={activeTitle.title}
              fallbackTitle={activeTitle.title}
              className="w-full h-full object-cover"
            />
          </div>

          <div className="min-w-0 flex-1">
            <p className="text-base font-bold text-white truncate">{activeTitle.title}</p>
            <p className="text-xs text-zinc-400 truncate">
              {activeTitle.category}
              {activeTitle.year > 0 ? ` · ${activeTitle.year}` : ''} ·{' '}
              {activeTitle.isLiveAniList ? 'AniList Live' : 'Catalog'}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">

            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                onToggleMyList(activeTitle.id);
              }}
              aria-label={isInMyList ? 'Remove from My List' : 'Add to My List'}
              className={`app-press min-h-[42px] min-w-[42px] flex items-center justify-center rounded-full border transition-colors cursor-pointer ${
                isInMyList
                  ? 'bg-[#f47521]/15 border-[#f47521] text-[#f47521]'
                  : 'bg-[#141519] border-zinc-800 hover:border-zinc-600 text-zinc-200 hover:text-white'
              }`}
            >
              <Heart className={`w-4 h-4 ${isInMyList ? 'fill-[#f47521]' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                onShareEpisode(activeTitle);
              }}
              aria-label={`Share ${activeTitle.title}`}
              className="app-press min-h-[42px] min-w-[42px] flex items-center justify-center rounded-full bg-[#141519] border border-zinc-800 hover:border-zinc-600 text-zinc-200 hover:text-white transition-colors cursor-pointer"
            >
              <Share2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Action & Track Selector Row */}
        <div className="flex flex-wrap items-center gap-2.5">
          {continueItem ? (
            (() => {
              const resumeEp =
                safeEpisodes.find((ep) => ep.number === continueItem.episodeNumber) ??
                primaryEpisode;
              if (!resumeEp) return null;
              return (
                <>
                  <button
                    type="button"
                    onMouseEnter={() => warmEpisodeHint(resumeEp.number)}
                    onFocus={() => warmEpisodeHint(resumeEp.number)}
                    onClick={() => {
                      triggerHaptic('light');
                      onPlayEpisode(activeTitle, resumeEp, continueItem.watchedSeconds);
                    }}
                    className="app-press min-h-[42px] px-5 inline-flex items-center justify-center gap-2 rounded-full bg-[#f47521] hover:bg-[#ff8638] text-black text-sm font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>
                      {activeTitle.category === 'Movie'
                        ? 'Resume Movie'
                        : `Resume Episode ${resumeEp.number}`}
                    </span>
                  </button>

                  {onOpenRecap && (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light');
                        onOpenRecap(
                          activeTitle,
                          resumeEp,
                          continueItem.watchedSeconds,
                          continueItem.totalSeconds
                        );
                      }}
                      className="app-press min-h-[42px] px-4 inline-flex items-center justify-center gap-1.5 rounded-full border border-[#f47521]/50 bg-[#f47521]/10 hover:bg-[#f47521]/20 text-xs sm:text-sm font-semibold text-[#f47521] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <BookOpen className="w-4 h-4" />
                      <span>Previously on... Recap</span>
                    </button>
                  )}
                </>
              );
            })()
          ) : (
            primaryEpisode && (
              <button
                type="button"
                onMouseEnter={() => warmEpisodeHint(primaryEpisode.number)}
                onFocus={() => warmEpisodeHint(primaryEpisode.number)}
                onClick={() => {
                  triggerHaptic('light');
                  onPlayEpisode(activeTitle, primaryEpisode);
                }}
                className="app-press min-h-[42px] px-5 inline-flex items-center justify-center gap-2 rounded-full bg-[#f47521] hover:bg-[#ff8638] text-black text-sm font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>
                  {activeTitle.category === 'Movie' ? 'Watch Movie' : 'Play Episode 1'}
                </span>
              </button>
            )
          )}

          {(() => {
            const actionEp =
              (continueItem
                ? safeEpisodes.find((ep) => ep.number === continueItem.episodeNumber)
                : undefined) ?? primaryEpisode;
            if (!actionEp || !onToggleEpisodeWatched) return null;
            const actionWatched = isWatched(actionEp.id);
            return (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  onToggleEpisodeWatched(activeTitle, actionEp);
                }}
                aria-pressed={actionWatched}
                className={`app-press min-h-[42px] px-4 inline-flex items-center justify-center gap-1.5 rounded-full border text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  actionWatched
                    ? 'border-emerald-500/70 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                    : 'border-zinc-700 bg-[#141519] hover:border-zinc-500 text-zinc-200 hover:text-white'
                }`}
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {actionWatched
                    ? 'Marked as Watched'
                    : activeTitle.category === 'Movie'
                      ? 'Mark as Watched'
                      : `Mark Ep ${actionEp.number} Watched`}
                </span>
              </button>
            );
          })()}

          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              const next = audioTrack === 'SUB' ? 'DUB' : 'SUB';
              setAudioTrack(next);
              onChangeDefaultAudio?.(next);
            }}
            className="app-press min-h-[40px] px-4 inline-flex items-center gap-1.5 rounded-full border border-zinc-700 bg-[#141519] hover:border-zinc-500 text-xs sm:text-sm font-semibold text-white transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>Audio:</span>
            <span className="text-[#f47521]">{audioTrack}</span>
          </button>

          {availableSeasons.length > 1 && (
            <div
              role="tablist"
              aria-label="Season selector"
              data-tv-row="true"
              className="inline-flex items-center gap-1 p-1 rounded-full bg-[#141519] border border-zinc-800"
            >
              {availableSeasons.map((seasonNum) => {
                const active = selectedSeason === seasonNum;
                return (
                  <button
                    key={seasonNum}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSelectedSeason(seasonNum)}
                    className={`min-h-[34px] px-3.5 rounded-full text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      active ? 'bg-[#f47521] text-black font-bold' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    Season {seasonNum}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Episodes Header & List/Grid Toggle */}
        <div className="space-y-3 pt-1">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-baseline gap-2.5">
              <h3 className="font-display text-xl font-extrabold text-white">
                {activeTitle.category === 'Movie' ? 'Feature Presentation' : 'Episodes'}
              </h3>
              <span className="text-sm text-zinc-400 tabular-nums">
                {seasonEpisodes.length}
              </span>
            </div>

            {seasonEpisodes.length > 0 && (
              <button
                type="button"
                onClick={() => setEpViewMode((m) => (m === 'list' ? 'grid' : 'list'))}
                aria-label={epViewMode === 'list' ? 'Switch to grid view' : 'Switch to list view'}
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg bg-[#141519] hover:bg-[#1c1e24] border border-zinc-800 text-zinc-200 transition-colors cursor-pointer"
              >
                {epViewMode === 'list' ? (
                  <LayoutGrid className="w-4 h-4" />
                ) : (
                  <List className="w-4 h-4" />
                )}
              </button>
            )}
          </div>

          {seasonEpisodes.length === 0 ? (
            <p className="text-sm text-zinc-400 py-4">
              Episodes info not available yet — Coming Soon
            </p>
          ) : (
            <>
              <div
                id="anikEpList"
                className={
                  epViewMode === 'grid'
                    ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3'
                    : 'space-y-2.5'
                }
              >
                {visibleEpisodes.map((ep, idx) => {
                  const watched = isWatched(ep.id);
                  const filler = isFillerEpisode(activeTitle, ep.number, ep.title, ep.synopsis);
                  const isFirst = idx === 0;
                  const epThumb =
                    episodeThumbs[ep.id] ??
                    (ep.thumbnail &&
                    (ep.thumbnail.includes('kitsu.') || ep.thumbnail.includes('image.tmdb.org'))
                      ? ep.thumbnail
                      : null);

                  return (
                    <article
                      key={ep.id}
                      onMouseEnter={() => warmEpisodeHint(ep.number)}
                      className={`app-row-press rounded-[14px] p-2.5 flex items-center gap-3 transition-colors border ${
                        isFirst
                          ? 'bg-[#26262a] border-zinc-700/80'
                          : 'bg-[#1c1c1e] hover:bg-[#232327] border-zinc-800/70'
                      } ${skipFillerEpisodes && filler ? 'opacity-65' : ''}`}
                    >
                      <button
                        type="button"
                        tabIndex={isTvModeActive() ? -1 : 0}
                        onFocus={() => warmEpisodeHint(ep.number)}
                        onClick={() => {
                          triggerHaptic('light');
                          onPlayEpisode(activeTitle, ep);
                        }}
                        aria-label={`Play ${ep.title}`}
                        className="app-press relative w-[132px] sm:w-[144px] h-[76px] rounded-[10px] overflow-hidden bg-[#141519] shrink-0 cursor-pointer group focus-visible:outline-2 focus-visible:outline-[#f47521]"
                      >
                        <EpisodeThumbnail
                          src={epThumb}
                          episodeNumber={ep.number}
                          episodeTitle={ep.title}
                          className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
                        />
                        <span className="absolute inset-0 bg-black/25 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                          <span className="w-8 h-8 rounded-full bg-[#f47521] text-black flex items-center justify-center">
                            <Play className="w-4 h-4 fill-current ml-0.5" />
                          </span>
                        </span>
                        {watched && (
                          <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-emerald-600/90 text-white text-[9px] font-bold leading-none">
                            WATCHED
                          </span>
                        )}
                        <span className="absolute bottom-1 right-1 bg-black/90 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-md tabular-nums leading-none">
                          EP {ep.number}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light');
                          onPlayEpisode(activeTitle, ep);
                        }}
                        className="flex-1 min-w-0 text-left cursor-pointer rounded-lg px-2 py-1.5"
                      >
                        <p className="text-sm sm:text-[15px] font-bold text-white leading-snug line-clamp-2 hover:text-[#f47521] transition-colors">
                          {ep.title}
                        </p>
                        <p className="text-xs text-zinc-400 mt-1 tabular-nums truncate">
                          {isFirst ? 'Up next' : `Episode ${ep.number}`} · {ep.durationMinutes} min
                          {filler ? ' · Filler' : ''}
                        </p>
                      </button>

                      {onToggleEpisodeWatched && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            triggerHaptic('light');
                            onToggleEpisodeWatched(activeTitle, ep);
                          }}
                          aria-pressed={watched}
                          aria-label={
                            watched
                              ? `Unmark Episode ${ep.number} as watched`
                              : `Mark Episode ${ep.number} as watched`
                          }
                          className={`app-press min-h-[36px] px-2.5 sm:px-3 rounded-full border text-[11px] sm:text-xs font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors whitespace-nowrap ${
                            watched
                              ? 'bg-emerald-500/15 border-emerald-500/60 text-emerald-300 hover:bg-emerald-500/25'
                              : 'bg-[#141519] border-zinc-700/80 text-zinc-300 hover:text-white hover:border-zinc-500'
                          }`}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span className="hidden sm:inline">
                            {watched ? 'Watched' : 'Mark Watched'}
                          </span>
                        </button>
                      )}
                    </article>
                  );
                })}
              </div>

              {seasonEpisodes.length > 48 && !showAllEpisodes && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => setShowAllEpisodes(true)}
                    className="min-h-[44px] px-5 rounded-full bg-[#141519] hover:bg-[#1c1e24] border border-zinc-800 text-sm font-semibold text-[#f47521] transition-colors cursor-pointer tabular-nums"
                  >
                    Show all {seasonEpisodes.length.toLocaleString()} episodes
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {/* Bottom Back Button for Mobile Reachability */}
        <div className="pt-2">
          <button
            type="button"
            onClick={onBack}
            className="w-full sm:w-auto min-h-[44px] px-6 rounded-xl bg-[#1c1c1e] hover:bg-[#26262a] border border-zinc-800 text-sm font-semibold text-white transition-colors cursor-pointer"
          >
            ← Back to Catalog
          </button>
        </div>
      </div>
    </section>
  );
}
