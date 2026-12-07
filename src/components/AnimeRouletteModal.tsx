import { useCallback, useEffect, useMemo, useState } from 'react';
import { Info, Play, Star, X } from 'lucide-react';
import { MediaImage } from '@/src/components/MediaImage';
import { RollingDiceIcon, type DiceFace } from '@/src/components/RollingDiceIcon';
import type {
  AniListSyncedEntry,
  ContinueWatchingItem,
  MalSyncedEntry,
  MediaTitle,
} from '@/src/types';

interface AnimeRouletteModalProps {
  catalog: MediaTitle[];
  continueWatching: ContinueWatchingItem[];
  watchedEpisodeIds: string[];
  myListIds: string[];
  aniListEntries: AniListSyncedEntry[];
  malEntries: MalSyncedEntry[];
  onWatchNow: (title: MediaTitle) => void;
  onOpenDetails: (title: MediaTitle) => void;
  onClose: () => void;
}

interface RoulettePickResult {
  title: MediaTitle;
  matchedGenres: string[];
  reasonText: string;
}

function parseScore(rating: string): number {
  const n = Number.parseFloat(rating);
  return Number.isFinite(n) ? n : 0;
}

export function AnimeRouletteModal({
  catalog,
  continueWatching,
  watchedEpisodeIds,
  myListIds,
  aniListEntries,
  malEntries,
  onWatchNow,
  onOpenDetails,
  onClose,
}: AnimeRouletteModalProps) {
  const [excludedPickIds, setExcludedPickIds] = useState<string[]>([]);
  const [isSpinning, setIsSpinning] = useState(true);
  const [previewIdx, setPreviewIdx] = useState(0);
  const [diceFace, setDiceFace] = useState<DiceFace>(5);
  const [selectedResult, setSelectedResult] = useState<RoulettePickResult | null>(null);

  const historyProfile = useMemo(() => {
    const watchedTitleIds = new Set<string>();
    const watchedNormalizedNames = new Set<string>();
    const genreScores = new Map<string, number>();

    const bumpGenres = (genres: string[] | undefined, weight: number) => {
      for (const g of genres || []) {
        const clean = g.trim();
        if (!clean || clean === 'Anime') continue;
        genreScores.set(clean, (genreScores.get(clean) || 0) + weight);
      }
    };

    const catalogById = new Map(catalog.map((item) => [item.id, item]));

    for (const cw of continueWatching) {
      watchedTitleIds.add(cw.titleId);
      watchedNormalizedNames.add(cw.seriesTitle.toLowerCase().trim());
      const matched = catalogById.get(cw.titleId);
      if (matched) bumpGenres(matched.genres, 3);
    }

    for (const id of myListIds) {
      const matched = catalogById.get(id);
      if (matched) bumpGenres(matched.genres, 2);
    }

    for (const epId of watchedEpisodeIds) {
      const prefix = epId.replace(/-s\d+-e\d+.*$/, '');
      if (prefix) {
        watchedTitleIds.add(prefix);
        const matched = catalogById.get(prefix);
        if (matched) bumpGenres(matched.genres, 1.5);
      }
    }

    for (const entry of aniListEntries) {
      watchedTitleIds.add(`anilist-${entry.media.id}`);
      watchedNormalizedNames.add(entry.media.title.toLowerCase().trim());
      bumpGenres(entry.media.genres, entry.status === 'COMPLETED' || entry.status === 'CURRENT' ? 2.5 : 1);
    }

    for (const entry of malEntries) {
      watchedTitleIds.add(entry.media.id);
      watchedNormalizedNames.add(entry.media.title.toLowerCase().trim());
      bumpGenres(entry.media.genres, entry.status === 'completed' || entry.status === 'watching' ? 2.5 : 1);
    }

    const topGenres = Array.from(genreScores.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([g]) => g);

    return {
      watchedTitleIds,
      watchedNormalizedNames,
      genreScores,
      topGenres,
    };
  }, [catalog, continueWatching, watchedEpisodeIds, myListIds, aniListEntries, malEntries]);

  const rankedPool = useMemo(() => {
    const excludeSet = new Set(excludedPickIds);
    const unseenHighRated = catalog.filter((item) => {
      if (excludeSet.has(item.id)) return false;
      const score = parseScore(item.rating);
      if (score > 0 && score < 7.2) return false;
      const normName = item.title.toLowerCase().trim();
      if (
        historyProfile.watchedTitleIds.has(item.id) ||
        historyProfile.watchedNormalizedNames.has(normName)
      ) {
        return false;
      }
      return true;
    });

    const sourcePool =
      unseenHighRated.length >= 6
        ? unseenHighRated
        : catalog.filter((item) => !excludeSet.has(item.id) && parseScore(item.rating) >= 7.0);

    const finalPool = sourcePool.length > 0 ? sourcePool : catalog;

    return finalPool
      .map((item) => {
        const ratingScore = parseScore(item.rating);
        const matchedGenres = item.genres.filter((g) => historyProfile.genreScores.has(g));
        const genreAffinity = matchedGenres.reduce(
          (sum, g) => sum + (historyProfile.genreScores.get(g) || 0),
          0
        );
        return {
          title: item,
          matchedGenres,
          weight: ratingScore * 2 + genreAffinity * 1.4,
        };
      })
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 32);
  }, [catalog, excludedPickIds, historyProfile]);

  const rollPick = useCallback(
    (resetExclusions = false) => {
      if (catalog.length === 0) return;
      const pool = resetExclusions
        ? catalog
            .filter((t) => parseScore(t.rating) >= 7.2 || catalog.length < 15)
            .slice(0, 32)
            .map((title) => ({
              title,
              matchedGenres: title.genres.filter((g) => historyProfile.genreScores.has(g)),
            }))
        : rankedPool;

      const safePool = pool.length > 0 ? pool : [{ title: catalog[0], matchedGenres: [] }];
      const topSlice = safePool.slice(0, Math.min(safePool.length, 16));
      const chosen = topSlice[Math.floor(Math.random() * topSlice.length)];

      const reasonText =
        chosen.matchedGenres.length > 0
          ? `Matched to your ${chosen.matchedGenres.slice(0, 2).join(' & ')} watch history`
          : historyProfile.topGenres.length > 0
            ? `Top-rated discovery beyond your usual ${historyProfile.topGenres[0]} picks`
            : 'High-rated crowd favorite ready to stream';

      setSelectedResult({
        title: chosen.title,
        matchedGenres: chosen.matchedGenres,
        reasonText,
      });
    },
    [catalog, rankedPool, historyProfile]
  );

  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      rollPick(rankedPool.length === 0);
      setIsSpinning(false);
      return;
    }

    setIsSpinning(true);
    const interval = window.setInterval(() => {
      setPreviewIdx((i) => (i + 1) % Math.max(1, rankedPool.length));
      setDiceFace((prev) => (((prev % 6) + 1) as DiceFace));
    }, 90);

    const timer = window.setTimeout(() => {
      window.clearInterval(interval);
      setDiceFace((Math.floor(Math.random() * 6) + 1) as DiceFace);
      rollPick(rankedPool.length === 0);
      setIsSpinning(false);
    }, 620);

    return () => {
      window.clearInterval(interval);
      window.clearTimeout(timer);
    };
  }, [excludedPickIds]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const previewTitle =
    isSpinning && rankedPool.length > 0
      ? rankedPool[previewIdx % rankedPool.length]?.title
      : selectedResult?.title;

  const handleSpinAgain = () => {
    if (selectedResult?.title) {
      setExcludedPickIds((prev) =>
        prev.length > 20 ? [selectedResult.title.id] : [...prev, selectedResult.title.id]
      );
    } else {
      setExcludedPickIds((prev) => [...prev]);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Anime Roulette recommendation"
      className="fixed inset-0 z-50 bg-black/88 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg bg-[#121318] border border-zinc-800 rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl"
      >
        <div className="px-5 py-4 border-b border-zinc-800/80 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-[#f47521]/15 border border-[#f47521]/40 flex items-center justify-center text-[#f47521] shrink-0">
              <RollingDiceIcon
                face={diceFace}
                rolling={isSpinning}
                variant="brand"
                className="w-5 h-5"
              />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-base sm:text-lg font-bold text-white truncate">
                Anime Roulette
              </h2>
              <p className="text-xs text-zinc-400 truncate">
                {historyProfile.topGenres.length > 0
                  ? `Tailored from your ${historyProfile.topGenres.slice(0, 2).join(' · ')} taste`
                  : 'High-rated random pick'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Anime Roulette"
            className="min-h-[40px] min-w-[40px] rounded-full bg-[#1a1b22] hover:bg-[#24262f] flex items-center justify-center text-zinc-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {!previewTitle ? (
            <div className="py-10 text-center space-y-2">
              <p className="text-sm font-semibold text-white">Catalog is still loading</p>
              <p className="text-xs text-zinc-400">Try spinning again in a moment.</p>
            </div>
          ) : (
            <div
              className={`flex gap-4 items-start transition-opacity duration-150 ${
                isSpinning ? 'opacity-80' : 'opacity-100'
              }`}
            >
              <div className="w-[104px] sm:w-[120px] aspect-[2/3] rounded-2xl overflow-hidden bg-[#1b1c22] border border-zinc-800 shrink-0">
                <MediaImage
                  src={previewTitle.coverExtraLarge || previewTitle.poster}
                  alt={previewTitle.title}
                  fallbackTitle={previewTitle.title}
                  className="w-full h-full object-cover"
                />
              </div>

              <div className="min-w-0 flex-1 space-y-2">
                {!isSpinning && selectedResult && (
                  <p className="text-xs font-semibold text-[#f47521]">
                    {selectedResult.reasonText}
                  </p>
                )}

                <h3 className="font-display text-lg sm:text-xl font-extrabold text-white leading-snug line-clamp-2">
                  {isSpinning ? 'Rolling your next watch...' : previewTitle.title}
                </h3>

                <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300 tabular-nums">
                  <span className="inline-flex items-center gap-1 font-semibold text-white">
                    <Star className="w-3.5 h-3.5 text-[#f47521] fill-[#f47521]" />
                    {previewTitle.rating}
                  </span>
                  {previewTitle.year > 0 && (
                    <>
                      <span aria-hidden="true" className="text-zinc-600">
                        ·
                      </span>
                      <span>{previewTitle.year}</span>
                    </>
                  )}
                  <span aria-hidden="true" className="text-zinc-600">
                    ·
                  </span>
                  <span>
                    {previewTitle.category === 'Movie'
                      ? 'Movie'
                      : previewTitle.episodesCount > 0
                        ? `${previewTitle.episodesCount} eps`
                        : 'Series'}
                  </span>
                </div>

                <p className="text-xs text-zinc-400 truncate">
                  {previewTitle.genres.slice(0, 3).join(' · ')}
                </p>

                <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed line-clamp-3">
                  {previewTitle.synopsis}
                </p>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={isSpinning || !selectedResult}
              onClick={() => {
                if (!selectedResult) return;
                onClose();
                onWatchNow(selectedResult.title);
              }}
              className="flex-1 min-w-[140px] min-h-[44px] px-4 rounded-full bg-[#f47521] hover:bg-[#ff8638] text-black font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-50"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>Watch Now</span>
            </button>

            <button
              type="button"
              disabled={isSpinning || !selectedResult}
              onClick={() => {
                if (!selectedResult) return;
                onClose();
                onOpenDetails(selectedResult.title);
              }}
              className="min-h-[44px] px-4 rounded-full bg-[#1c1d24] hover:bg-[#262832] border border-zinc-700 text-white font-semibold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
            >
              <Info className="w-4 h-4" />
              <span>Details</span>
            </button>

            <button
              type="button"
              disabled={isSpinning || catalog.length === 0}
              onClick={handleSpinAgain}
              className="group min-h-[44px] px-4 rounded-full bg-[#18191e] hover:bg-[#22242c] border border-zinc-700 text-zinc-200 hover:text-white font-semibold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
            >
              <RollingDiceIcon
                face={diceFace}
                rolling={isSpinning}
                variant="ivory"
                className="w-4 h-4"
              />
              <span>Roll Again</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
