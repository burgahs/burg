import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Compass, Globe, Loader2 } from 'lucide-react';
import { AnimeCard, AnimeShelf } from '@/src/components/AnimeShelf';
import { CatalogPaginationBar } from '@/src/components/CatalogPaginationBar';
import {
  fetchAniListBrowsePage,
  fetchAniListLayeredShowcase,
  type AniListBrowseLayer,
  type AniListLayeredShowcaseResult,
  type AniListPagedResult,
} from '@/src/services/anilist';
import { deduplicateMediaTitles } from '@/src/services/search';
import { triggerHaptic } from '@/src/utils/haptics';
import type { ContentCategory, LiveAiringEpisode, MediaTitle } from '@/src/types';

export const BROWSE_GENRES = [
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

type BrowseViewMode = 'overview' | AniListBrowseLayer;

const GENRE_ALIASES: Record<string, string[]> = {
  'time travel': ['time travel', 'time manipulation'],
  game: ['game', 'video games', 'virtual world', 'board game'],
  suspense: ['suspense', 'thriller', 'mystery'],
  'super power': ['super power', 'supernatural'],
  harem: ['harem', 'male harem', 'female harem'],
};

function matchesBrowseGenre(genres: string[], selectedGenre: string): boolean {
  const clean = selectedGenre.trim().toLowerCase();
  if (!clean || clean === 'all') return true;
  const targets = GENRE_ALIASES[clean] ?? [clean];
  return genres.some((g) => {
    const gl = g.toLowerCase();
    return targets.some((t) => gl.includes(t));
  });
}

const ITEMS_PER_PAGE = 24;

interface BrowseViewProps {
  catalog: MediaTitle[];
  liveEpisodes?: LiveAiringEpisode[];
  onSelectTitle: (title: MediaTitle) => void;
}

export function BrowseView({
  catalog,
  liveEpisodes = [],
  onSelectTitle,
}: BrowseViewProps) {
  const [selectedGenre, setSelectedGenre] = useState<string>('All');
  const [categoryFilter, setCategoryFilter] = useState<'All' | ContentCategory>('All');
  const [activeLayer, setActiveLayer] = useState<BrowseViewMode>('overview');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [genresExpanded, setGenresExpanded] = useState(true);

  const [showcase, setShowcase] = useState<AniListLayeredShowcaseResult | null>(null);
  const [isLoadingShowcase, setIsLoadingShowcase] = useState(false);

  const [pagedResult, setPagedResult] = useState<AniListPagedResult | null>(null);
  const [isLoadingPage, setIsLoadingPage] = useState(false);

  const showcaseAbortRef = useRef<AbortController | null>(null);
  const pageAbortRef = useRef<AbortController | null>(null);
  const gridAnchorRef = useRef<HTMLDivElement>(null);

  // Respect Movie-only rule: never allow "New Episodes" when Movies filter is active
  useEffect(() => {
    if (categoryFilter === 'Movie' && activeLayer === 'new-episodes') {
      setActiveLayer('recently-added');
    }
  }, [categoryFilter, activeLayer]);

  // Reset to page 1 when genre, format, or layer changes
  useEffect(() => {
    setCurrentPage(1);
  }, [selectedGenre, categoryFilter, activeLayer]);

  // Fetch multi-layer showcase from AniList when viewing Overview on Page 1
  useEffect(() => {
    showcaseAbortRef.current?.abort();
    if (activeLayer !== 'overview') {
      return;
    }

    const controller = new AbortController();
    showcaseAbortRef.current = controller;
    setIsLoadingShowcase(true);

    fetchAniListLayeredShowcase({
      genre: selectedGenre,
      format: categoryFilter,
      liveEpisodes,
      signal: controller.signal,
    })
      .then((res) => {
        if (!controller.signal.aborted) {
          setShowcase(res);
          setIsLoadingShowcase(false);
        }
      })
      .catch((err) => {
        if ((err as Error).name !== 'AbortError' && !controller.signal.aborted) {
          setIsLoadingShowcase(false);
        }
      });

    return () => controller.abort();
  }, [selectedGenre, categoryFilter, activeLayer, liveEpisodes]);

  // Fetch genuine paginated page from AniList GraphQL
  const resolvedQueryLayer: AniListBrowseLayer =
    activeLayer === 'overview' ? 'popular' : activeLayer;

  useEffect(() => {
    pageAbortRef.current?.abort();
    const controller = new AbortController();
    pageAbortRef.current = controller;
    setIsLoadingPage(true);

    fetchAniListBrowsePage({
      page: currentPage,
      perPage: ITEMS_PER_PAGE,
      genre: selectedGenre,
      format: categoryFilter,
      layer: resolvedQueryLayer,
      liveEpisodes,
      signal: controller.signal,
    })
      .then((res) => {
        if (!controller.signal.aborted) {
          setPagedResult(res);
          setIsLoadingPage(false);
        }
      })
      .catch((err) => {
        if ((err as Error).name !== 'AbortError' && !controller.signal.aborted) {
          setPagedResult(null);
          setIsLoadingPage(false);
        }
      });

    return () => controller.abort();
  }, [currentPage, selectedGenre, categoryFilter, resolvedQueryLayer, liveEpisodes]);

  // Local fallback catalog filtered cleanly when network or initial load is still in flight
  const localMatchedPool = useMemo(() => {
    const matched = catalog.filter((item) => {
      if (categoryFilter !== 'All' && item.category !== categoryFilter) return false;
      return matchesBrowseGenre(item.genres, selectedGenre);
    });
    const deduped = deduplicateMediaTitles(matched, true);

    if (resolvedQueryLayer === 'recently-added') {
      return deduped.sort((a, b) => (b.year || 0) - (a.year || 0));
    }
    if (resolvedQueryLayer === 'top-rated') {
      return deduped.sort((a, b) => {
        const ra = parseFloat(a.rating) || 0;
        const rb = parseFloat(b.rating) || 0;
        if (rb !== ra) return rb - ra;
        return (b.popularity ?? 0) - (a.popularity ?? 0);
      });
    }
    return deduped.sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
  }, [catalog, selectedGenre, categoryFilter, resolvedQueryLayer]);

  const fallbackNewEpisodes = useMemo(() => {
    if (categoryFilter === 'Movie') return [];
    const liveSeries = liveEpisodes
      .map((e) => e.media)
      .filter((m) => {
        if (m.category === 'Movie' || !m.poster) return false;
        return matchesBrowseGenre(m.genres, selectedGenre);
      });
    return deduplicateMediaTitles(
      [...liveSeries, ...localMatchedPool.filter((m) => m.category === 'Series')],
      true
    ).slice(0, 15);
  }, [categoryFilter, liveEpisodes, localMatchedPool, selectedGenre]);

  const fallbackRecentlyAdded = useMemo(
    () => [...localMatchedPool].sort((a, b) => (b.year || 0) - (a.year || 0)).slice(0, 15),
    [localMatchedPool]
  );

  const fallbackTopRated = useMemo(
    () =>
      [...localMatchedPool]
        .sort((a, b) => (parseFloat(b.rating) || 0) - (parseFloat(a.rating) || 0))
        .slice(0, 15),
    [localMatchedPool]
  );

  const layerNewEpisodes =
    showcase && showcase.newEpisodes.length > 0 ? showcase.newEpisodes : fallbackNewEpisodes;
  const layerRecentlyAdded =
    showcase && showcase.recentlyAdded.length > 0
      ? showcase.recentlyAdded
      : fallbackRecentlyAdded;
  const layerTrending =
    showcase && showcase.trending.length > 0 ? showcase.trending : localMatchedPool.slice(0, 15);
  const layerTopRated =
    showcase && showcase.topRated.length > 0 ? showcase.topRated : fallbackTopRated;

  const fallbackTotalPages = Math.max(1, Math.ceil(localMatchedPool.length / ITEMS_PER_PAGE));
  const displayItems = useMemo(() => {
    if (pagedResult && pagedResult.items.length > 0) {
      return pagedResult.items;
    }
    const startIdx = (currentPage - 1) * ITEMS_PER_PAGE;
    return localMatchedPool.slice(startIdx, startIdx + ITEMS_PER_PAGE);
  }, [pagedResult, localMatchedPool, currentPage]);

  const effectiveLastPage = pagedResult ? pagedResult.lastPage : fallbackTotalPages;
  const effectiveHasNext = pagedResult
    ? pagedResult.hasNextPage
    : currentPage < fallbackTotalPages;
  const effectiveTotalCount = pagedResult?.total ?? localMatchedPool.length;

  const layerTabs: { id: BrowseViewMode; label: string }[] = [
    { id: 'overview', label: 'All Layers' },
    ...(categoryFilter !== 'Movie' ? [{ id: 'new-episodes' as const, label: 'New Episodes' }] : []),
    { id: 'recently-added', label: 'Recently Added' },
    { id: 'trending', label: 'Trending' },
    { id: 'popular', label: 'Most Popular' },
    { id: 'top-rated', label: 'Top Rated' },
  ];

  const handlePageChange = (nextPage: number) => {
    setCurrentPage(nextPage);
    if (gridAnchorRef.current) {
      gridAnchorRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const activeLayerTitle =
    activeLayer === 'new-episodes'
      ? 'New Episodes'
      : activeLayer === 'recently-added'
        ? 'Recently Added'
        : activeLayer === 'trending'
          ? 'Trending Now'
          : activeLayer === 'top-rated'
            ? 'Top Rated'
            : activeLayer === 'popular'
              ? 'Most Popular'
              : 'Explore All Anime';

  return (
    <div className="w-full max-w-[430px] md:max-w-7xl mx-auto px-4 md:px-6 pt-4 md:pt-6 pb-24 md:pb-16 space-y-5 md:space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span
            className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border"
            style={{
              backgroundColor: 'rgba(var(--burg-accent-rgb, 244, 117, 33), 0.14)',
              borderColor: 'rgba(var(--burg-accent-rgb, 244, 117, 33), 0.34)',
              color: 'var(--burg-accent, #f47521)',
            }}
          >
            <Compass className="w-5 h-5" />
          </span>
          <div>
            <h1 className="font-display text-xl md:text-2xl font-bold tracking-tight text-white">
              Browse Anime
            </h1>
            <p className="text-xs sm:text-sm text-zinc-400 tabular-nums">
              {selectedGenre === 'All'
                ? `${BROWSE_GENRES.length - 1} genres · ${effectiveTotalCount.toLocaleString()} AniList titles`
                : `${selectedGenre} · ${effectiveTotalCount.toLocaleString()} AniList ${
                    effectiveTotalCount === 1 ? 'title' : 'titles'
                  }`}
            </p>
          </div>
        </div>

        {/* Format Filter: All / Series / Movies */}
        <div
          role="tablist"
          aria-label="Filter by format"
          data-tv-row="true"
          className="inline-flex items-center p-1 rounded-full bg-[#18191e] border border-zinc-800/80"
        >
          {(['All', 'Series', 'Movie'] as const).map((cat) => {
            const active = categoryFilter === cat;
            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  triggerHaptic('light');
                  setCategoryFilter(cat);
                }}
                className={`app-press min-h-[38px] px-3.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521] ${
                  active
                    ? 'bg-[#09090b] text-white shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {cat === 'Movie' ? 'Movies' : cat}
              </button>
            );
          })}
        </div>
      </div>

      {/* All Genres Selector Panel */}
      <section
        aria-label="All anime genres"
        className="rounded-2xl bg-[#121318] border border-zinc-800/85 p-3.5 md:p-4 space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="font-display text-sm md:text-base font-bold text-white truncate">
              All Genres
            </h2>
            {selectedGenre !== 'All' && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setSelectedGenre('All');
                }}
                className="text-xs font-semibold text-[#f47521] hover:text-[#ff8638] cursor-pointer whitespace-nowrap"
              >
                Reset
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setGenresExpanded((v) => !v)}
            className="min-h-[38px] px-2.5 rounded-lg bg-[#1a1b22] hover:bg-[#23252f] border border-zinc-800 text-xs font-semibold text-zinc-300 inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            <span>{genresExpanded ? 'Collapse' : 'Show All'}</span>
            {genresExpanded ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        <div
          data-tv-row="true"
          className={
            genresExpanded
              ? 'flex flex-wrap items-center gap-2'
              : 'flex items-center gap-2 overflow-x-auto no-scrollbar pb-1'
          }
        >
          {BROWSE_GENRES.map((genre) => {
            const active = selectedGenre === genre;
            const label = genre === 'All' ? 'All Genres' : genre;
            return (
              <button
                key={genre}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  triggerHaptic('light');
                  setSelectedGenre(genre);
                }}
                className={`app-press min-h-[40px] px-3.5 rounded-xl text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521] border ${
                  active
                    ? 'bg-[#f47521] text-black font-bold border-[#f47521]'
                    : 'bg-[#1a1b22] text-zinc-200 border-zinc-800 hover:border-zinc-600 hover:text-white'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Layer Distribution Switcher */}
      <div
        role="tablist"
        aria-label="Catalog layers"
        data-tv-row="true"
        className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5"
      >
        {layerTabs.map((tab) => {
          const active = activeLayer === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                triggerHaptic('light');
                setActiveLayer(tab.id);
              }}
              style={
                active
                  ? {
                      backgroundColor: 'var(--burg-accent, #f47521)',
                      color: 'var(--burg-accent-fg, #000000)',
                      borderColor: 'var(--burg-accent, #f47521)',
                    }
                  : undefined
              }
              className={`app-press min-h-[44px] px-4 rounded-xl border text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                active
                  ? 'shadow-sm'
                  : 'bg-[#121318] hover:bg-[#1a1c24] border-zinc-800/90 text-zinc-300 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Layered Overview Shelves (Page 1 only so page 2+ stays focused on paginated grid) */}
      {activeLayer === 'overview' && currentPage === 1 && (
        <div className="space-y-6">
          {isLoadingShowcase && !showcase && localMatchedPool.length === 0 ? (
            <div className="bg-[#141519] border border-zinc-800/80 rounded-2xl p-8 text-center space-y-2.5">
              <Globe className="w-6 h-6 text-[#f47521] mx-auto" />
              <p className="text-sm font-semibold text-white">
                Organizing {selectedGenre === 'All' ? 'AniList' : selectedGenre} layers...
              </p>
            </div>
          ) : (
            <>
              {categoryFilter !== 'Movie' && layerNewEpisodes.length > 0 && (
                <AnimeShelf
                  id="browse-new-episodes-heading"
                  rowId="browseNewRow"
                  title="New Episodes"
                  subtitle="Currently Airing"
                  items={layerNewEpisodes}
                  rowLimit={12}
                  onSeeAll={() => setActiveLayer('new-episodes')}
                  onSelectTitle={onSelectTitle}
                />
              )}

              {layerRecentlyAdded.length > 0 && (
                <AnimeShelf
                  id="browse-recently-added-heading"
                  rowId="browseRecentRow"
                  title="Recently Added"
                  subtitle="Latest Releases"
                  items={layerRecentlyAdded}
                  rowLimit={12}
                  onSeeAll={() => setActiveLayer('recently-added')}
                  onSelectTitle={onSelectTitle}
                />
              )}

              {layerTrending.length > 0 && (
                <AnimeShelf
                  id="browse-trending-heading"
                  rowId="browseTrendRow"
                  title="Trending Now"
                  items={layerTrending}
                  rowLimit={12}
                  onSeeAll={() => setActiveLayer('trending')}
                  onSelectTitle={onSelectTitle}
                />
              )}

              {layerTopRated.length > 0 && (
                <AnimeShelf
                  id="browse-top-rated-heading"
                  rowId="browseTopRow"
                  title="Top Rated"
                  items={layerTopRated}
                  rowLimit={12}
                  onSeeAll={() => setActiveLayer('top-rated')}
                  onSelectTitle={onSelectTitle}
                />
              )}
            </>
          )}
        </div>
      )}

      {/* Paginated AniList Directory */}
      <section ref={gridAnchorRef} aria-label="Paginated anime catalog" className="space-y-4 scroll-mt-20">
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-baseline gap-2.5 min-w-0">
            <h2 className="font-display text-lg sm:text-xl font-extrabold tracking-tight text-white truncate">
              {activeLayerTitle}
              {selectedGenre !== 'All' ? ` · ${selectedGenre}` : ''}
            </h2>
            <span className="text-xs font-medium text-zinc-400 tabular-nums shrink-0">
              Page {currentPage} of {effectiveLastPage.toLocaleString()}
            </span>
          </div>

          {isLoadingPage && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#f47521]">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Loading AniList page...</span>
            </span>
          )}
        </div>

        {isLoadingPage && displayItems.length === 0 ? (
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2 md:gap-4">
            {Array.from({ length: 12 }).map((_, idx) => (
              <div key={idx} className="space-y-2 animate-pulse">
                <div className="aspect-[2/3] rounded-xl bg-[#141519] border border-zinc-800/60" />
                <div className="h-3.5 w-3/4 rounded bg-[#18191e]" />
                <div className="h-3 w-1/2 rounded bg-[#141519]" />
              </div>
            ))}
          </div>
        ) : displayItems.length === 0 ? (
          <div className="bg-[#141519] border border-zinc-800/80 rounded-2xl p-10 text-center space-y-3">
            <p className="text-base font-semibold text-white">
              No {categoryFilter !== 'All' ? `${categoryFilter.toLowerCase()} ` : ''}titles found in{' '}
              {selectedGenre === 'All' ? activeLayerTitle : selectedGenre}
            </p>
            <button
              type="button"
              onClick={() => {
                setSelectedGenre('All');
                setCategoryFilter('All');
                setActiveLayer('overview');
              }}
              className="min-h-[44px] px-5 rounded-xl bg-[#f47521] hover:bg-[#ff8638] text-black text-sm font-bold cursor-pointer transition-colors"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2 md:gap-4 grid-optimize">
              {displayItems.map((item) => (
                <AnimeCard key={item.id} item={item} onSelect={onSelectTitle} />
              ))}
            </div>

            <CatalogPaginationBar
              currentPage={currentPage}
              lastPage={effectiveLastPage}
              hasNextPage={effectiveHasNext}
              isLoading={isLoadingPage}
              totalLabel={`${effectiveTotalCount.toLocaleString()} titles`}
              onPageChange={handlePageChange}
            />
          </>
        )}
      </section>
    </div>
  );
}
