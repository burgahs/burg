import { useEffect, useRef, useState } from 'react';
import { Bookmark, Check, ChevronLeft, ChevronRight, Play, Star } from 'lucide-react';
import { MediaImage } from '@/src/components/MediaImage';
import { prewarmEpisodeStream } from '@/src/services/servers.js';
import { triggerHaptic } from '@/src/utils/haptics';
import { isTvModeActive } from '@/src/utils/tvNavigation';
import type { ContinueWatchingItem, MediaTitle } from '@/src/types';

interface HeroCarouselProps {
  slides: MediaTitle[];
  myListIds: string[];
  continueWatching?: ContinueWatchingItem[];
  pausedExternally?: boolean;
  onSelectTitle: (title: MediaTitle) => void;
  onPlayTitle: (title: MediaTitle) => void;
  onResumeTitle?: (title: MediaTitle, item: ContinueWatchingItem) => void;
  onToggleMyList: (titleId: string) => void;
}

export function HeroCarousel({
  slides,
  myListIds,
  continueWatching = [],
  pausedExternally = false,
  onSelectTitle,
  onPlayTitle,
  onResumeTitle,
  onToggleMyList,
}: HeroCarouselProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const isTouchingRef = useRef(false);
  const touchStartX = useRef<number | null>(null);
  const touchDeltaX = useRef<number>(0);
  const didSwipeRef = useRef(false);

  const firstSlideId = slides[0]?.id ?? '';
  useEffect(() => {
    setActiveIndex(0);
    const firstSlide = slides[0];
    if (!firstSlide?.id || pausedExternally) return;
    const timer = window.setTimeout(() => {
      const epNum = firstSlide.episodes[0]?.number || 1;
      void prewarmEpisodeStream(firstSlide.id, epNum, 'sub', {
        title: firstSlide.title,
        englishTitle: firstSlide.englishTitle,
        origin: firstSlide.countryOfOrigin,
        category: firstSlide.category,
      });
    }, 1000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstSlideId, pausedExternally]);

  const count = slides.length;

  useEffect(() => {
    if (count <= 1 || isPaused || pausedExternally) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const intervalMs = isTvModeActive() ? 12000 : 5500;
    const timer = window.setInterval(() => {
      if (!isTouchingRef.current) {
        setActiveIndex((prev) => (prev + 1) % count);
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [count, isPaused, pausedExternally]);

  if (count === 0) return null;

  const safeIndex = activeIndex % count;

  const goPrev = () => {
    setActiveIndex((prev) => (prev - 1 + count) % count);
  };

  const goNext = () => {
    setActiveIndex((prev) => (prev + 1) % count);
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    isTouchingRef.current = true;
    touchStartX.current = e.touches[0]?.clientX ?? null;
    touchDeltaX.current = 0;
    didSwipeRef.current = false;
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (touchStartX.current === null) return;
    const currentX = e.touches[0]?.clientX ?? touchStartX.current;
    touchDeltaX.current = currentX - touchStartX.current;
  };

  const handleTouchEnd = () => {
    isTouchingRef.current = false;
    if (Math.abs(touchDeltaX.current) > 36) {
      didSwipeRef.current = true;
      if (touchDeltaX.current < 0) {
        goNext();
      } else {
        goPrev();
      }
      window.setTimeout(() => {
        didSwipeRef.current = false;
      }, 220);
    }
    touchStartX.current = null;
    touchDeltaX.current = 0;
  };

  return (
    <section
      aria-label="Featured spotlight carousel"
      aria-roledescription="carousel"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      className="relative rounded-[14px] sm:rounded-[18px] overflow-hidden bg-[#000] border border-zinc-800/80 h-[230px] sm:h-[380px] md:h-[460px] group [touch-action:pan-y]"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
    >
      {/* Sliding Track */}
      <div
        className="flex h-full transition-transform duration-300 ease-[cubic-bezier(.2,.85,.25,1)] will-change-transform"
        style={{ transform: `translate3d(-${safeIndex * 100}%, 0, 0)` }}
      >
        {slides.map((slide, idx) => {
          const inList = myListIds.includes(slide.id);
          const matchedCw = continueWatching.find((c) => c.titleId === slide.id);
          const HeadingTag = idx === 0 ? 'h1' : 'h2';
          const warmNum = matchedCw?.episodeNumber || slide.episodes[0]?.number || 1;
          return (
            <div
              key={slide.id}
              aria-hidden={idx !== safeIndex}
              className="min-w-full w-full h-full relative shrink-0"
            >
              <button
                type="button"
                tabIndex={idx === safeIndex ? 0 : -1}
                onClick={() => {
                  if (!didSwipeRef.current) onSelectTitle(slide);
                }}
                aria-label={`View details for ${slide.title}`}
                className="absolute inset-0 w-full h-full block cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521]"
              >
                <MediaImage
                  src={slide.backdrop || slide.poster}
                  alt={slide.title}
                  fallbackTitle={slide.title}
                  priority={idx === 0}
                  className="w-full h-full object-cover"
                />
              </button>

              {/* Editorial Gradient Scrim */}
              <div className="absolute inset-0 bg-gradient-to-t from-[#09090b] via-[#09090b]/55 to-black/10 pointer-events-none" />
              <div className="hidden md:block absolute inset-0 bg-gradient-to-r from-[#09090b]/88 via-[#09090b]/30 to-transparent pointer-events-none" />

              <div className="absolute bottom-0 left-0 right-0 p-[12px] sm:p-7 md:p-10 flex flex-col md:flex-row md:items-end justify-between gap-2.5 sm:gap-4 pointer-events-none z-10">
                <div className="max-w-xl space-y-1 sm:space-y-2 pr-1">
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs font-medium text-zinc-200 tabular-nums">
                    {slide.year > 0 && (
                      <>
                        <span>{slide.year}</span>
                        <span aria-hidden="true">·</span>
                      </>
                    )}
                    <span>{slide.genres.slice(0, 2).join(', ')}</span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 text-white font-semibold">
                      <Star className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#f47521] fill-[#f47521]" />
                      {slide.rating}
                    </span>
                  </div>

                  <HeadingTag className="font-display text-[19px] sm:text-4xl md:text-5xl font-extrabold leading-[1.1] tracking-tight text-white line-clamp-2 [text-wrap:balance]">
                    {slide.title}
                  </HeadingTag>

                  <p className="hidden sm:block text-sm text-zinc-300 line-clamp-2 leading-relaxed">
                    {slide.synopsis}
                  </p>
                </div>

                <div
                  data-tv-row="true"
                  className="flex items-center gap-2 sm:gap-2.5 pointer-events-auto shrink-0"
                >
                  <button
                    type="button"
                    tabIndex={idx === safeIndex ? 0 : -1}
                    data-tv-autofocus={idx === safeIndex ? 'true' : undefined}
                    onMouseEnter={() => {
                      void prewarmEpisodeStream(slide.id, warmNum, 'sub', {
                        title: slide.title,
                        englishTitle: slide.englishTitle,
                        origin: slide.countryOfOrigin,
                        category: slide.category,
                      });
                    }}
                    onFocus={() => {
                      void prewarmEpisodeStream(slide.id, warmNum, 'sub', {
                        title: slide.title,
                        englishTitle: slide.englishTitle,
                        origin: slide.countryOfOrigin,
                        category: slide.category,
                      });
                    }}
                    onClick={() => {
                      triggerHaptic('light');
                      if (matchedCw && onResumeTitle) {
                        onResumeTitle(slide, matchedCw);
                      } else {
                        onPlayTitle(slide);
                      }
                    }}
                    className="app-press min-h-[36px] sm:min-h-[44px] px-4 sm:px-6 inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-full bg-[#f47521] hover:bg-[#ff8638] text-black text-[12px] sm:text-sm font-extrabold transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-white shadow-sm shadow-black/30"
                  >
                    <Play className="w-3.5 h-3.5 sm:w-4 sm:h-4 fill-current" />
                    <span>
                      {matchedCw
                        ? slide.category === 'Movie'
                          ? 'Quick Resume'
                          : `Quick Resume · Ep ${matchedCw.episodeNumber}`
                        : 'Watch Now'}
                    </span>
                  </button>

                  <button
                    type="button"
                    tabIndex={idx === safeIndex ? 0 : -1}
                    onClick={() => {
                      triggerHaptic('light');
                      onToggleMyList(slide.id);
                    }}
                    aria-label={inList ? 'Remove from My List' : 'Add to My List'}
                    className="app-press min-h-[36px] sm:min-h-[44px] px-3.5 sm:px-4 inline-flex items-center justify-center gap-1.5 rounded-full bg-black/80 hover:bg-black/95 border border-white/20 text-white text-[12px] sm:text-sm font-semibold transition-colors duration-100 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#f47521]"
                  >
                    {inList ? (
                      <>
                        <Check className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#f47521]" />
                        <span>Saved</span>
                      </>
                    ) : (
                      <>
                        <Bookmark className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                        <span>My List</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Desktop Side Arrow Controls */}
      {count > 1 && (
        <>
          <button
            type="button"
            onClick={goPrev}
            aria-label="Previous featured anime"
            className="hidden md:flex absolute left-3 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-black/55 hover:bg-black/80 border border-white/15 text-white items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={goNext}
            aria-label="Next featured anime"
            className="hidden md:flex absolute right-3 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-black/55 hover:bg-black/80 border border-white/15 text-white items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>

          {/* Capsule Progress Dots */}
          <div
            role="tablist"
            aria-label="Featured spotlight slides"
            className="absolute top-3 right-3 sm:top-auto sm:bottom-5 sm:right-8 z-20 flex items-center gap-1.5"
          >
            {slides.map((slide, idx) => {
              const isCurrent = idx === safeIndex;
              return (
                <button
                  key={slide.id}
                  type="button"
                  role="tab"
                  aria-selected={isCurrent}
                  aria-label={`Slide ${idx + 1}: ${slide.title}`}
                  onClick={() => setActiveIndex(idx)}
                  className={`h-1 rounded-full transition-[width,background-color] duration-200 cursor-pointer ${
                    isCurrent
                      ? 'w-5 sm:w-7 bg-[#f47521]'
                      : 'w-3 sm:w-5 bg-white/35 hover:bg-white/60'
                  }`}
                />
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
