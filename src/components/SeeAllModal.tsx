import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Loader2 } from 'lucide-react';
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

type SeeAllLayerMode = 'overview' | AniListBrowseLayer;

interface SeeAllModalProps {
  title: string;
  items: MediaTitle[];
  activeCategory?: ContentCategory;
  liveEpisodes?: LiveAiringEpisode[];
  catalog?: MediaTitle[];
  isHidden?: boolean;
  onClose: () => void;
  onSelectTitle: (item: MediaTitle) => void;
}

function inferSeeAllConfig(sectionTitle: string): {
  defaultLayer: SeeAllLayerMode;
  genre: string;
  lockSeriesOnly?: boolean;
} {
  const lower = sectionTitle.toLowerCase();
  if (lower.includes('live new episodes')) {
    return { defaultLayer: 'new-episodes', genre: 'All', lockSeriesOnly: true };
  }
  if (lower.includes('new episodes')) {
    return { defaultLayer: 'new-episodes', genre: 'All', lockSeriesOnly: true };
  }
  if (lower.includes('recently added')) {
    return { defaultLayer: 'recently-added', genre: 'All' };
  }
  if (lower.includes('trending')) {
    return { defaultLayer: 'trending', genre: 'All' };
  }
  if (lower.includes('popular')) {
    return { defaultLayer: 'popular', genre: 'All' };
  }
  if (lower.includes('top rated')) {
    return { defaultLayer: 'top-rated', genre: 'All' };
  }
  if (lower.includes('action')) {
    return { defaultLayer: 'overview', genre: 'Action' };
  }
  return { defaultLayer: 'overview', genre: 'All' };
}

const ITEMS_PER_PAGE = 24;

export function SeeAllModal({
  title,
  items,
  activeCategory,
  liveEpisodes = [],
  catalog = [],
  isHidden = false,
  onClose,
  onSelectTitle,
}: SeeAllModalProps) {
  const initialConfig = useMemo(() => inferSeeAllConfig(title), [title]);

  const [formatFilter, setFormatFilter] = useState<'All' | ContentCategory>(() => {
    if (initialConfig.lockSeriesOnly) return 'Series';
    if (activeCategory === 'Movie') return 'Movie';
    if (activeCategory === 'Series') return 'Series';
    return 'All';
  });
  const [activeLayer, setActiveLayer] = useState<SeeAllLayerMode>(initialConfig.defaultLayer);
  const [currentPage, setCurrentPage] = useState(1);

  const [showcase, setShowcase] = useState<AniListLayeredShowcaseResult | null>(null);
  const [isLoadingShowcase, setIsLoadingShowcase] = useState(false);
  const [pagedResult, setPagedResult] = useState<AniListPagedResult | null>(null);
  const [isLoadingPage, setIsLoadingPage] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const gridAnchorRef = useRef<HTMLDivElement>(null);

  // Sync defaults if user opens a different section row
  useEffect(() => {
    setActiveLayer(initialConfig.defaultLayer);
    setCurrentPage(1);
    if (initialConfig.lockSeriesOnly) {
      setFormatFilter('Series');
    } else if (activeCategory === 'Movie') {
      setFormatFilter('Movie');
    } else if (activeCategory === 'Series') {
      setFormatFilter('Series');
    } else {
      setFormatFilter('All');
    }
  }, [title, initialConfig, activeCategory]);

  // Never show New Episodes when Movies filter is active
  useEffect(() => {
    if (formatFilter === 'Movie' && activeLayer === 'new-episodes') {
      setActiveLayer('recently-added');
    }
  }, [formatFilter, activeLayer]);

  useEffect(() => {
    setCurrentPage(1);
  }, [activeLayer, formatFilter]);

  useEffect(() => {
    if (isHidden) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isHidden, onClose]);

  const activeGenre = initialConfig.genre;
  const resolvedPageLayer: AniListBrowseLayer =
    activeLayer === 'overview' ? 'popular' : activeLayer;

  // Fetch layered AniList showcase when Overview is selected
  useEffect(() => {
    if (activeLayer !== 'overview') return;
    const controller = new AbortController();
    setIsLoadingShowcase(true);

    fetchAniListLayeredShowcase({
      genre: activeGenre,
      format: formatFilter,
      liveEpisodes,
      signal: controller.signal,
    })
      .then((res) => {
        if (!controller.signal.aborted) {
          setShowcase(res);
          setIsLoadingShowcase(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setIsLoadingShowcase(false);
      });

    return () => controller.abort();
  }, [activeLayer, activeGenre, formatFilter, liveEpisodes]);

  // Fetch multi-page AniList results
  useEffect(() => {
    const controller = new AbortController();
    setIsLoadingPage(true);

    fetchAniListBrowsePage({
      page: currentPage,
      perPage: ITEMS_PER_PAGE,
      genre: activeGenre,
      format: formatFilter,
      layer: resolvedPageLayer,
      liveEpisodes,
      signal: controller.signal,
    })
      .then((res) => {
        if (!controller.signal.aborted) {
          setPagedResult(res);
          setIsLoadingPage(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setPagedResult(null);
          setIsLoadingPage(false);
        }
      });

    return () => controller.abort();
  }, [currentPage, activeGenre, formatFilter, resolvedPageLayer, liveEpisodes]);

  // Local filtered fallback pool combining passed shelf `items` + catalog
  const localPool = useMemo(() => {
    const combined = deduplicateMediaTitles([...items, ...catalog], true).filter((m) => {
      if (formatFilter !== 'All' && m.category !== formatFilter) return false;
      if (activeGenre !== 'All') {
        const gl = activeGenre.toLowerCase();
        if (!m.genres.some((g) => g.toLowerCase().includes(gl))) return false;
      }
      return true;
    });

    if (resolvedPageLayer === 'recently-added') {
      return [...combined].sort((a, b) => (b.year || 0) - (a.year || 0));
    }
    if (resolvedPageLayer === 'top-rated') {
      return [...combined].sort((a, b) => {
        const ra = parseFloat(a.rating) || 0;
        const rb = parseFloat(b.rating) || 0;
        if (rb !== ra) return rb - ra;
        return (b.popularity ?? 0) - (a.popularity ?? 0);
      });
    }
    return combined;
  }, [items, catalog, formatFilter, activeGenre, resolvedPageLayer]);

  // Fast instant items on Page 1 while AniList page settles
  const displayItems = useMemo(() => {
    if (pagedResult && pagedResult.items.length > 0) {
      if (
        currentPage === 1 &&
        activeLayer === initialConfig.defaultLayer &&
        items.length > 0
      ) {
        const filteredSeed = items.filter(
          (m) => formatFilter === 'All' || m.category === formatFilter
        );
        return deduplicateMediaTitles([...filteredSeed.slice(0, 12), ...pagedResult.items], false).slice(
          0,
          ITEMS_PER_PAGE
        );
      }
      return pagedResult.items;
    }

    if (currentPage === 1 && activeLayer === initialConfig.defaultLayer && items.length > 0) {
      const filteredSeed = items.filter(
        (m) => formatFilter === 'All' || m.category === formatFilter
      );
      if (filteredSeed.length > 0) {
        return filteredSeed.slice(0, ITEMS_PER_PAGE);
      }
    }

    const startIdx = (currentPage - 1) * ITEMS_PER_PAGE;
    return localPool.slice(startIdx, startIdx + ITEMS_PER_PAGE);
  }, [pagedResult, currentPage, activeLayer, initialConfig.defaultLayer, items, formatFilter, localPool]);

  const fallbackTotalPages = Math.max(1, Math.ceil(localPool.length / ITEMS_PER_PAGE));
  const effectiveLastPage = pagedResult ? pagedResult.lastPage : fallbackTotalPages;
  const effectiveHasNext = pagedResult
    ? pagedResult.hasNextPage
    : currentPage < fallbackTotalPages;
  const effectiveTotalCount = pagedResult?.total ?? localPool.length;

  const fallbackNewEpisodes = useMemo(() => {
    if (formatFilter === 'Movie') return [];
    const liveSeries = liveEpisodes
      .map((e) => e.media)
      .filter((m) => m.category === 'Series' && Boolean(m.poster));
    return deduplicateMediaTitles(
      [...liveSeries, ...localPool.filter((m) => m.category === 'Series')],
      true
    ).slice(0, 12);
  }, [formatFilter, liveEpisodes, localPool]);

  const layerTabs: { id: SeeAllLayerMode; label: string }[] = [
    { id: 'overview', label: 'All Layers' },
    ...(formatFilter !== 'Movie' ? [{ id: 'new-episodes' as const, label: 'New Episodes' }] : []),
    { id: 'recently-added', label: 'Recently Added' },
    { id: 'trending', label: 'Trending' },
    { id: 'popular', label: 'Most Popular' },
    { id: 'top-rated', label: 'Top Rated' },
  ];

  const handlePageChange = (nextPage: number) => {
    setCurrentPage(nextPage);
    if (gridAnchorRef.current) {
      gridAnchorRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  return (
    <div
      ref={scrollContainerRef}
      role="dialog"
      aria-modal="true"
      aria-label={`${title} full catalog`}
      className="fixed inset-0 z-50 bg-[#0b0b0f] text-white overflow-y-auto pb-20 [-webkit-overflow-scrolling:touch]"
    >
      {/* Sticky Top Header */}
      <div className="sticky top-0 z-10 bg-[#0b0b0f]/98 border-b border-zinc-800/80">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close list"
              className="app-press min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-[#141519] hover:bg-[#1c1e24] border border-zinc-800 text-white transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-[#f47521]"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>

            <div className="min-w-0">
              <h2 className="font-display text-base sm:text-xl font-extrabold tracking-tight text-white truncate">
                {title}
              </h2>
              <p className="text-[11px] sm:text-xs text-zinc-400 tabular-nums truncate">
                Page {currentPage} of {effectiveLastPage.toLocaleString()} ·{' '}
                {effectiveTotalCount.toLocaleString()} AniList titles
              </p>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Filter format"
            className="inline-flex items-center p-1 rounded-full bg-[#15161c] border border-zinc-800/80 shrink-0"
          >
            {(['All', 'Series', 'Movie'] as const).map((cat) => {
              const active = formatFilter === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    triggerHaptic('light');
                    setFormatFilter(cat);
                  }}
                  className={`app-press min-h-[34px] px-3 rounded-full text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    active ? 'bg-[#09090b] text-white' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {cat === 'Movie' ? 'Movies' : cat}
                </button>
              );
            })}
          </div>
        </div>

        {/* Layer Switcher Bar */}
        <div className="max-w-7xl mx-auto px-3 sm:px-6 pb-2.5 flex items-center gap-2 overflow-x-auto no-scrollbar">
          {layerTabs.map((tab) => {
            const active = activeLayer === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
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
                className={`app-press min-h-[38px] px-3.5 rounded-xl border text-xs font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'shadow-sm'
                    : 'bg-[#141519] hover:bg-[#1c1e24] border-zinc-800 text-zinc-300 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-3 sm:px-6 pt-4 space-y-7">
        {/* Layered Shelves Highlight on Page 1 when in All Layers view */}
        {activeLayer === 'overview' && currentPage === 1 && (
          <div className="space-y-6">
            {isLoadingShowcase && !showcase && localPool.length === 0 ? (
              <div className="flex items-center gap-2 text-xs text-zinc-400 py-3">
                <Loader2 className="w-4 h-4 animate-spin text-[#f47521]" />
                <span>Organizing AniList layers...</span>
              </div>
            ) : (
              <>
                {formatFilter !== 'Movie' &&
                  (showcase?.newEpisodes.length || fallbackNewEpisodes.length) > 0 && (
                    <AnimeShelf
                      id="seeall-new-episodes-heading"
                      title="New Episodes"
                      subtitle="Recently Aired & Releasing"
                      items={
                        showcase && showcase.newEpisodes.length > 0
                          ? showcase.newEpisodes
                          : fallbackNewEpisodes
                      }
                      rowLimit={12}
                      onSeeAll={() => setActiveLayer('new-episodes')}
                      onSelectTitle={onSelectTitle}
                    />
                  )}

                {(showcase?.recentlyAdded.length || localPool.length) > 0 && (
                  <AnimeShelf
                    id="seeall-recently-added-heading"
                    title="Recently Added"
                    subtitle="Newest Releases"
                    items={
                      showcase && showcase.recentlyAdded.length > 0
                        ? showcase.recentlyAdded
                        : [...localPool].sort((a, b) => (b.year || 0) - (a.year || 0)).slice(0, 12)
                    }
                    rowLimit={12}
                    onSeeAll={() => setActiveLayer('recently-added')}
                    onSelectTitle={onSelectTitle}
                  />
                )}

                {(showcase?.trending.length || localPool.length) > 0 && (
                  <AnimeShelf
                    id="seeall-trending-heading"
                    title="Trending Now"
                    items={
                      showcase && showcase.trending.length > 0
                        ? showcase.trending
                        : localPool.slice(0, 12)
                    }
                    rowLimit={12}
                    onSeeAll={() => setActiveLayer('trending')}
                    onSelectTitle={onSelectTitle}
                  />
                )}

                {(showcase?.topRated.length || localPool.length) > 0 && (
                  <AnimeShelf
                    id="seeall-top-rated-heading"
                    title="Top Rated"
                    items={
                      showcase && showcase.topRated.length > 0
                        ? showcase.topRated
                        : [...localPool]
                            .sort((a, b) => (parseFloat(b.rating) || 0) - (parseFloat(a.rating) || 0))
                            .slice(0, 12)
                    }
                    rowLimit={12}
                    onSeeAll={() => setActiveLayer('top-rated')}
                    onSelectTitle={onSelectTitle}
                  />
                )}
              </>
            )}
          </div>
        )}

        {/* Paginated Directory Grid */}
        <section ref={gridAnchorRef} className="space-y-4 scroll-mt-28">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-base sm:text-lg font-extrabold text-white">
              {activeLayer === 'overview'
                ? 'Full Directory'
                : activeLayer === 'new-episodes'
                  ? 'New Episodes'
                  : activeLayer === 'recently-added'
                    ? 'Recently Added'
                    : activeLayer === 'trending'
                      ? 'Trending Now'
                      : activeLayer === 'top-rated'
                        ? 'Top Rated'
                        : 'Most Popular'}
              <span className="text-xs font-medium text-zinc-400 ml-2 tabular-nums">
                Page {currentPage}
              </span>
            </h3>

            {isLoadingPage && (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#f47521]">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Loading page {currentPage}...</span>
              </span>
            )}
          </div>

          {isLoadingPage && displayItems.length === 0 ? (
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2 md:gap-4">
              {Array.from({ length: 12 }).map((_, idx) => (
                <div key={idx} className="space-y-2 animate-pulse">
                  <div className="aspect-[2/3] rounded-[10px] bg-[#141519] border border-zinc-800/60" />
                  <div className="h-3.5 w-3/4 rounded bg-[#18191e]" />
                  <div className="h-3 w-1/2 rounded bg-[#141519]" />
                </div>
              ))}
            </div>
          ) : (
            <div
              id="seeAllGrid"
              className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2 md:gap-4 grid-optimize"
            >
              {displayItems.map((item) => (
                <AnimeCard key={item.id} item={item} onSelect={onSelectTitle} />
              ))}
            </div>
          )}

          <CatalogPaginationBar
            currentPage={currentPage}
            lastPage={effectiveLastPage}
            hasNextPage={effectiveHasNext}
            isLoading={isLoadingPage}
            totalLabel={`${effectiveTotalCount.toLocaleString()} titles`}
            onPageChange={handlePageChange}
          />
        </section>
      </div>
    </div>
  );
}
