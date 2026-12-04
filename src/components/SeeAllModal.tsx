import { useEffect } from 'react';
import { ArrowLeft, Star } from 'lucide-react';
import { MediaImage } from '@/src/components/MediaImage';
import type { MediaTitle } from '@/src/types';

interface SeeAllModalProps {
  title: string;
  items: MediaTitle[];
  onClose: () => void;
  onSelectTitle: (item: MediaTitle) => void;
}

export function SeeAllModal({ title, items, onClose, onSelectTitle }: SeeAllModalProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${title} full catalog`}
      className="fixed inset-0 z-50 bg-[#0b0b0f] text-white overflow-y-auto pb-20 [-webkit-overflow-scrolling:touch]"
    >
      <div className="sticky top-0 z-10 bg-[#0b0b0f]/98 border-b border-zinc-800/80">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-14 flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close list"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full bg-[#141519] hover:bg-[#1c1e24] border border-zinc-800 text-white transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-[#f47521]"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          <h2 className="font-display text-base sm:text-xl font-extrabold tracking-tight text-white truncate tabular-nums">
            {title} · {items.length.toLocaleString()} Anime
          </h2>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-2.5 sm:px-6 pt-4">
        <div
          id="seeAllGrid"
          className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2 md:gap-4 grid-optimize"
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onClose();
                onSelectTitle(item);
              }}
              className="min-w-0 w-full text-left group cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521] rounded-[10px]"
            >
              <div className="relative w-full aspect-[2/3] h-auto rounded-[10px] overflow-hidden bg-[#141519] border border-zinc-800/70">
                <MediaImage
                  src={item.poster}
                  alt={item.title}
                  fallbackTitle={item.title}
                  className="w-full h-full object-cover transition-transform duration-200 md:group-hover:scale-105"
                />
              </div>

              <h3 className="text-[12px] sm:text-sm font-semibold leading-tight text-white line-clamp-2 h-[32px] sm:h-[38px] mt-1.5 group-hover:text-[#f47521] transition-colors">
                {item.title}
              </h3>

              <p className="text-[11px] sm:text-xs font-medium text-[#f47521] mt-0.5 flex items-center gap-1 truncate tabular-nums">
                <Star className="w-3 h-3 text-[#f47521] fill-[#f47521] shrink-0" />
                <span>{item.rating}</span>
                {item.episodesCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">{item.episodesCount} EP</span>
                  </>
                )}
              </p>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
