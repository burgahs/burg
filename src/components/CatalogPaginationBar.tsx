import { ChevronLeft, ChevronRight } from 'lucide-react';
import { triggerHaptic } from '@/src/utils/haptics';

interface CatalogPaginationBarProps {
  currentPage: number;
  lastPage: number;
  hasNextPage: boolean;
  isLoading?: boolean;
  totalLabel?: string;
  onPageChange: (page: number) => void;
}

export function CatalogPaginationBar({
  currentPage,
  lastPage,
  hasNextPage,
  isLoading = false,
  totalLabel,
  onPageChange,
}: CatalogPaginationBarProps) {
  const safeLast = Math.max(currentPage, lastPage, hasNextPage ? currentPage + 1 : currentPage);
  if (safeLast <= 1 && !hasNextPage) {
    return null;
  }

  const pageNumbers: (number | 'ellipsis-left' | 'ellipsis-right')[] = [];
  if (safeLast <= 7) {
    for (let i = 1; i <= safeLast; i += 1) pageNumbers.push(i);
  } else {
    pageNumbers.push(1);
    const start = Math.max(2, currentPage - 1);
    const end = Math.min(safeLast - 1, currentPage + 1);
    if (start > 2) pageNumbers.push('ellipsis-left');
    for (let i = start; i <= end; i += 1) pageNumbers.push(i);
    if (end < safeLast - 1) pageNumbers.push('ellipsis-right');
    pageNumbers.push(safeLast);
  }

  return (
    <nav
      aria-label="Catalog pages"
      className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-white/[0.07]"
    >
      <p className="text-xs font-medium text-zinc-400 tabular-nums">
        Page {currentPage} of {safeLast.toLocaleString()}
        {totalLabel ? ` · ${totalLabel}` : ''}
      </p>

      <div className="flex items-center flex-wrap justify-center gap-1.5">
        <button
          type="button"
          disabled={currentPage <= 1 || isLoading}
          onClick={() => {
            triggerHaptic('light');
            onPageChange(currentPage - 1);
          }}
          aria-label="Previous page"
          className="app-press min-h-[44px] min-w-[44px] px-3 rounded-xl bg-[#14151a] hover:bg-[#1d1f28] border border-zinc-800 text-xs font-semibold text-zinc-200 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
          <span className="hidden sm:inline">Prev</span>
        </button>

        {pageNumbers.map((entry) => {
          if (entry === 'ellipsis-left' || entry === 'ellipsis-right') {
            return (
              <span
                key={entry}
                className="px-1.5 text-xs font-semibold text-zinc-500 select-none"
              >
                …
              </span>
            );
          }
          const isCurrent = entry === currentPage;
          return (
            <button
              key={entry}
              type="button"
              disabled={isLoading}
              aria-current={isCurrent ? 'page' : undefined}
              onClick={() => {
                if (entry === currentPage) return;
                triggerHaptic('light');
                onPageChange(entry);
              }}
              style={
                isCurrent
                  ? {
                      backgroundColor: 'var(--burg-accent, #f47521)',
                      color: 'var(--burg-accent-fg, #000000)',
                      borderColor: 'var(--burg-accent, #f47521)',
                    }
                  : undefined
              }
              className={`app-press min-h-[44px] min-w-[44px] px-2.5 rounded-xl border text-xs font-bold tabular-nums transition-colors cursor-pointer disabled:opacity-60 ${
                isCurrent
                  ? 'shadow-sm'
                  : 'bg-[#14151a] hover:bg-[#1d1f28] border-zinc-800 text-zinc-200'
              }`}
            >
              {entry}
            </button>
          );
        })}

        <button
          type="button"
          disabled={(!hasNextPage && currentPage >= safeLast) || isLoading}
          onClick={() => {
            triggerHaptic('light');
            onPageChange(currentPage + 1);
          }}
          aria-label="Next page"
          className="app-press min-h-[44px] min-w-[44px] px-3 rounded-xl bg-[#14151a] hover:bg-[#1d1f28] border border-zinc-800 text-xs font-semibold text-zinc-200 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
        >
          <span className="hidden sm:inline">Next</span>
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </nav>
  );
}
