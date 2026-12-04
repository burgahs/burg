import { useCallback, useEffect, useState } from 'react';
import { BookOpen, Loader2, Play, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { MediaImage } from '@/src/components/MediaImage';
import {
  fetchPreviouslyOnRecap,
  type AnimeRecapData,
  type RecapSourceChoice,
} from '@/src/services/ai';

interface RecapModalProps {
  animeId?: string;
  malId?: number;
  animeTitle: string;
  englishTitle?: string;
  poster?: string;
  genres?: string[];
  episodeNumber: number;
  episodeTitle?: string;
  watchedSeconds?: number;
  totalSeconds?: number;
  synopsis?: string;
  onResumeEpisode: () => void;
  onClose: () => void;
}

const SOURCE_OPTIONS: Array<{ id: RecapSourceChoice; label: string }> = [
  { id: 'auto', label: 'Best Match' },
  { id: 'jikan', label: 'Jikan' },
  { id: 'anilist', label: 'AniList' },
  { id: 'mal', label: 'MAL' },
];

function formatTime(secs: number): string {
  const safe = Math.max(0, Math.floor(secs));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function RecapModal({
  animeId,
  malId,
  animeTitle,
  englishTitle,
  poster,
  genres,
  episodeNumber,
  episodeTitle,
  watchedSeconds = 0,
  totalSeconds = 1440,
  synopsis,
  onResumeEpisode,
  onClose,
}: RecapModalProps) {
  const [selectedSource, setSelectedSource] = useState<RecapSourceChoice>('auto');
  const [data, setData] = useState<AnimeRecapData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const loadRecap = useCallback(
    (signal?: AbortSignal) => {
      setIsLoading(true);
      setError(null);
      return fetchPreviouslyOnRecap(
        {
          animeId,
          malId,
          animeTitle,
          englishTitle,
          episodeNumber,
          episodeTitle,
          watchedSeconds,
          totalSeconds,
          synopsis,
          genres,
          preferredSource: selectedSource,
        },
        signal
      )
        .then((res) => {
          if (!signal?.aborted) {
            setData(res);
            setIsLoading(false);
          }
        })
        .catch((err) => {
          if (signal?.aborted || (err as Error).name === 'AbortError') return;
          setError(
            (err as Error).message || 'Could not load recap from AniList, Jikan, or MAL.'
          );
          setIsLoading(false);
        });
    },
    [
      animeId,
      malId,
      animeTitle,
      englishTitle,
      episodeNumber,
      episodeTitle,
      watchedSeconds,
      totalSeconds,
      synopsis,
      genres,
      selectedSource,
    ]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadRecap(controller.signal);
    return () => controller.abort();
  }, [loadRecap, reloadNonce]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const hasProgress = watchedSeconds > 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Previously on ${animeTitle}`}
      className="fixed inset-0 z-[60] bg-black/88 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg max-h-[88dvh] bg-[#121318] border border-zinc-800 rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl flex flex-col"
      >
        <div className="px-5 py-4 border-b border-zinc-800/80 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            {poster ? (
              <div className="w-10 h-13 rounded-lg overflow-hidden bg-zinc-900 shrink-0">
                <MediaImage
                  src={poster}
                  alt={animeTitle}
                  fallbackTitle={animeTitle}
                  className="w-full h-full object-cover"
                />
              </div>
            ) : (
              <span className="w-10 h-10 rounded-xl bg-[#f47521]/15 text-[#f47521] flex items-center justify-center shrink-0">
                <BookOpen className="w-5 h-5" />
              </span>
            )}
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-[#f47521] inline-flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  Spoiler-Safe Recap · Episode {episodeNumber}
                </span>
              </p>
              <h2 className="font-display text-base font-bold text-white truncate">
                {animeTitle}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close recap"
            className="min-h-[40px] min-w-[40px] rounded-full bg-[#1a1b22] hover:bg-[#24262f] flex items-center justify-center text-zinc-300 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Source Switcher (AniList / Jikan / MAL) */}
        <div className="px-5 py-2.5 border-b border-zinc-800/70 bg-[#15161c] flex items-center justify-between gap-2 overflow-x-auto no-scrollbar shrink-0">
          <span className="text-[11px] font-medium text-zinc-400 shrink-0">Source:</span>
          <div className="flex items-center gap-1.5">
            {SOURCE_OPTIONS.map((opt) => {
              const isSelected = selectedSource === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSelectedSource(opt.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isSelected
                      ? 'bg-[#f47521] text-black'
                      : 'bg-[#1f212a] text-zinc-300 hover:text-white hover:bg-[#282b36]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {hasProgress && (
            <div className="flex items-center justify-between text-xs text-zinc-400 border-b border-zinc-800/70 pb-3 tabular-nums">
              <span>Paused in Episode {episodeNumber}</span>
              <span className="font-mono text-zinc-200">
                {formatTime(watchedSeconds)} / {formatTime(totalSeconds)}
              </span>
            </div>
          )}

          {isLoading ? (
            <div className="py-10 text-center space-y-3">
              <Loader2 className="w-7 h-7 text-[#f47521] animate-spin mx-auto" />
              <p className="text-sm font-semibold text-white">
                Syncing &ldquo;Previously on...&rdquo; recap
              </p>
              <p className="text-xs text-zinc-400">
                Checking AniList, Jikan &amp; MyAnimeList for the best Episode {episodeNumber} context
              </p>
            </div>
          ) : error ? (
            <div className="py-6 text-center space-y-3">
              <p className="text-sm font-semibold text-red-400">{error}</p>
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="min-h-[40px] px-4 rounded-full bg-[#1c1e24] hover:bg-[#272932] border border-zinc-700 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Try Again</span>
              </button>
            </div>
          ) : data ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#1d2028] border border-zinc-700/80 text-[11px] font-semibold text-zinc-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#f47521]" />
                  <span>{data.sourceLabel}</span>
                </span>
                {data.sourceReason && (
                  <p className="text-[11px] text-zinc-400 leading-snug">{data.sourceReason}</p>
                )}
              </div>

              <div>
                <h3 className="font-display text-lg font-bold text-white leading-snug">
                  {data.headline}
                </h3>
                <p className="mt-2 text-sm text-zinc-200 leading-relaxed">{data.recap}</p>
              </div>

              {data.previousEpisodes && data.previousEpisodes.length > 0 && (
                <div className="pt-2 border-t border-zinc-800/70 space-y-2">
                  <h4 className="text-xs font-semibold text-zinc-400">
                    Before Episode {episodeNumber}
                  </h4>
                  <div className="space-y-2">
                    {data.previousEpisodes.map((prevEp) => (
                      <div
                        key={prevEp.number}
                        className="rounded-xl bg-[#181a22] border border-zinc-800/90 p-3 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs font-semibold text-white">
                          <span className="truncate">
                            EP {prevEp.number}: {prevEp.title}
                          </span>
                          {(prevEp.filler || prevEp.recap) && (
                            <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[10px] shrink-0">
                              {prevEp.filler ? 'Filler' : 'Recap'}
                            </span>
                          )}
                        </div>
                        {prevEp.synopsis && (
                          <p className="text-xs text-zinc-300 leading-relaxed">{prevEp.synopsis}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {data.keyThreads.length > 0 && (
                <div className="pt-2 border-t border-zinc-800/70 space-y-2">
                  <h4 className="text-xs font-semibold text-zinc-400">
                    Key Things to Remember
                  </h4>
                  <ul className="space-y-1.5">
                    {data.keyThreads.map((thread, idx) => (
                      <li
                        key={idx}
                        className="text-xs sm:text-sm text-zinc-300 leading-relaxed flex items-start gap-2"
                      >
                        <span className="text-[#f47521] font-bold shrink-0">·</span>
                        <span>{thread}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {data.resumeCue && (
                <p className="text-xs text-zinc-400 pt-1 italic">{data.resumeCue}</p>
              )}
            </div>
          ) : null}
        </div>

        <div className="px-5 py-3.5 border-t border-zinc-800/80 bg-[#0d0e12] flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              onClose();
              onResumeEpisode();
            }}
            className="flex-1 min-h-[44px] px-5 rounded-full bg-[#f47521] hover:bg-[#ff8638] text-black font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <Play className="w-4 h-4 fill-current" />
            <span>{hasProgress ? 'Resume Episode' : `Play Episode ${episodeNumber}`}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-full bg-[#1a1b22] hover:bg-[#24262f] border border-zinc-700 text-xs font-semibold text-zinc-200 cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
