import { memo, useRef } from 'react';
import { ChevronLeft, ChevronRight, LayoutGrid, Star } from 'lucide-react';
import { MediaImage } from '@/src/components/MediaImage';
import { triggerHaptic } from '@/src/utils/haptics';
import type { MediaTitle } from '@/src/types';

interface AnimeCardProps {
  item: MediaTitle;
  onSelect: (item: MediaTitle) => void;
  layout?: 'row' | 'grid';
  matchScore?: number;
}

export const AnimeCard = memo(function AnimeCard({
  item,
  onSelect,
  layout = 'grid',
  matchScore,
}: AnimeCardProps) {
  const numericRating = parseFloat(item.rating);
  const pct = Number.isFinite(numericRating) ? Math.round(numericRating * 10) : 80;
  const formatType =
    item.category === 'Movie' ? 'MOVIE' : item.episodesCount > 20 ? 'TV' : 'ONA';

  const isRow = layout === 'row';

  return (
    <button
      type="button"
      onClick={() => {
        triggerHaptic('light');
        onSelect(item);
      }}
      className={`app-card-press card-optimize ${
        isRow
          ? 'min-w-[112px] w-[112px] max-w-[112px] sm:min-w-[150px] sm:w-[150px] sm:max-w-[150px] shrink-0 snap-start'
          : 'min-w-0 w-full'
      } text-left group cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521] rounded-xl`}
    >
      <div
        className={`relative w-full overflow-hidden bg-[#141519] ring-1 ring-white/[0.07] group-hover:ring-[#f47521]/60 transition-transform duration-150 md:group-hover:-translate-y-0.5 ${
          isRow ? 'h-[164px] sm:h-[218px] rounded-xl' : 'aspect-[2/3] h-auto rounded-xl'
        }`}
      >
        <MediaImage
          src={item.poster}
          alt={item.title}
          fallbackTitle={item.title}
          eager={isRow}
          className="w-full h-full object-cover transition-transform duration-150 md:group-hover:scale-105"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/75 via-black/25 to-transparent"
        />
      </div>

      <h3 className="text-[13px] sm:text-sm font-semibold leading-snug text-white line-clamp-2 h-[34px] sm:h-[38px] mt-2 group-hover:text-[#f47521] transition-colors">
        {item.title}
      </h3>
      {typeof matchScore === 'number' ? (
        <p className="text-[11px] sm:text-xs text-[#f47521] font-semibold mt-0.5 truncate tabular-nums">
          {matchScore}% Match · {item.episodesCount > 0 ? `${item.episodesCount} EP` : formatType}
        </p>
      ) : (
        <p className="text-[11px] sm:text-xs text-zinc-400 mt-0.5 truncate tabular-nums inline-flex items-center gap-1 max-w-full">
          <span className="inline-flex items-center gap-0.5 text-zinc-200 font-semibold">
            <Star className="w-2.5 h-2.5 text-[#f47521] fill-[#f47521]" />
            {pct}%
          </span>
          <span aria-hidden="true">·</span>
          <span className="truncate">
            {formatType}
            {item.episodesCount > 0
              ? ` · ${item.episodesCount} EP`
              : item.year > 0
                ? ` · ${item.year}`
                : ''}
          </span>
        </p>
      )}
    </button>
  );
});

interface AnimeShelfProps {
  id?: string;
  rowId?: string;
  title: string;
  items: MediaTitle[];
  onSeeAll: () => void;
  onSelectTitle: (item: MediaTitle) => void;
  subtitle?: string;
  rowLimit?: number;
}

export const AnimeShelf = memo(function AnimeShelf({
  id,
  rowId,
  title,
  items,
  onSeeAll,
  onSelectTitle,
  subtitle,
  rowLimit = 15,
}: AnimeShelfProps) {
  const rowRef = useRef<HTMLDivElement>(null);

  if (items.length === 0) return null;

  const rowItems = items.slice(0, rowLimit);
  const scrollRow = (dir: -1 | 1) => {
    const el = rowRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * 520, behavior: 'smooth' });
  };

  return (
    <section aria-labelledby={id} className="space-y-3 shelf-optimize">
      <div className="flex items-center justify-between gap-3 px-0.5">
        <div className="flex items-baseline gap-2.5 min-w-0">
          <h2
            id={id}
            className="font-display text-[20px] sm:text-2xl font-extrabold tracking-tight text-white truncate"
          >
            {title}
          </h2>
          {subtitle && (
            <span className="text-[11px] sm:text-xs font-medium text-zinc-400 tabular-nums shrink-0">
              {subtitle}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="hidden md:flex items-center gap-1">
            <button
              type="button"
              onClick={() => scrollRow(-1)}
              aria-label={`Scroll ${title} left`}
              className="w-8 h-8 rounded-lg bg-[#141519] hover:bg-[#22242c] border border-zinc-800 flex items-center justify-center text-zinc-300 hover:text-white transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => scrollRow(1)}
              aria-label={`Scroll ${title} right`}
              className="w-8 h-8 rounded-lg bg-[#141519] hover:bg-[#22242c] border border-zinc-800 flex items-center justify-center text-zinc-300 hover:text-white transition-colors cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              onSeeAll();
            }}
            className="app-press min-h-[34px] px-2.5 inline-flex items-center gap-0.5 rounded-lg text-xs sm:text-sm font-semibold text-zinc-300 hover:text-white hover:bg-[#18191e] transition-colors cursor-pointer shrink-0 whitespace-nowrap"
          >
            <span>See All</span>
            <ChevronRight className="w-4 h-4 text-[#f47521]" />
          </button>
        </div>
      </div>

      <div
        ref={rowRef}
        id={rowId}
        data-tv-row="true"
        className="flex gap-3 overflow-x-auto overflow-y-hidden no-scrollbar pb-2 snap-x snap-proximity overscroll-x-contain [-webkit-overflow-scrolling:touch] [touch-action:pan-x_pan-y]"
      >
        {rowItems.map((item) => (
          <AnimeCard key={item.id} item={item} onSelect={onSelectTitle} layout="row" />
        ))}

        <button
          type="button"
          onClick={() => {
            triggerHaptic('light');
            onSeeAll();
          }}
          className="app-card-press min-w-[112px] w-[112px] h-[162px] sm:min-w-[150px] sm:w-[150px] sm:h-[215px] shrink-0 rounded-xl bg-[#141519] hover:bg-[#1c1e24] border border-zinc-800/80 flex flex-col items-center justify-center gap-1.5 text-center p-2.5 sm:p-3 transition-colors cursor-pointer snap-start"
        >
          <LayoutGrid className="w-5 h-5 text-[#f47521]" />
          <span className="text-xs font-bold text-white">See All</span>
          <span className="text-[11px] text-zinc-400 tabular-nums">View full list</span>
        </button>
      </div>
    </section>
  );
});
