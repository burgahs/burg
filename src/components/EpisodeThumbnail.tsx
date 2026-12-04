import { memo, useEffect, useState } from 'react';

const EP_GRADIENT_PALETTE = [
  {
    bg: 'from-[#9f1239] via-[#4c0519] to-[#111114]',
    accent: 'text-rose-200',
  },
  {
    bg: 'from-[#9a3412] via-[#431407] to-[#111114]',
    accent: 'text-orange-200',
  },
  {
    bg: 'from-[#065f46] via-[#022c22] to-[#111114]',
    accent: 'text-emerald-200',
  },
  {
    bg: 'from-[#1d4ed8] via-[#172554] to-[#111114]',
    accent: 'text-blue-200',
  },
  {
    bg: 'from-[#6d28d9] via-[#2e1065] to-[#111114]',
    accent: 'text-violet-200',
  },
  {
    bg: 'from-[#0f766e] via-[#042f2e] to-[#111114]',
    accent: 'text-teal-200',
  },
  {
    bg: 'from-[#a21caf] via-[#4a044e] to-[#111114]',
    accent: 'text-fuchsia-200',
  },
  {
    bg: 'from-[#a16207] via-[#422006] to-[#111114]',
    accent: 'text-amber-200',
  },
  {
    bg: 'from-[#0369a1] via-[#082f49] to-[#111114]',
    accent: 'text-sky-200',
  },
  {
    bg: 'from-[#4d7c0f] via-[#1a2e05] to-[#111114]',
    accent: 'text-lime-200',
  },
];

interface EpisodeThumbnailProps {
  src?: string | null;
  episodeNumber: number;
  episodeTitle: string;
  className?: string;
}

export const EpisodeThumbnail = memo(function EpisodeThumbnail({
  src,
  episodeNumber,
  episodeTitle,
  className = '',
}: EpisodeThumbnailProps) {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [src]);

  const isValidEpisodeThumb = Boolean(
    src &&
      !hasError &&
      (src.includes('media.kitsu.') ||
        src.includes('kitsu.io') ||
        src.includes('kitsu.app') ||
        src.includes('image.tmdb.org') ||
        src.includes('imgs.crunchyroll.com') ||
        src.includes('static.crunchyroll.com') ||
        src.includes('m.media-amazon.com'))
  );

  if (isValidEpisodeThumb && src) {
    return (
      <img
        src={src}
        alt={episodeTitle}
        loading="lazy"
        decoding="async"
        onError={() => setHasError(true)}
        className={className}
      />
    );
  }

  const palette =
    EP_GRADIENT_PALETTE[(Math.max(1, episodeNumber) - 1) % EP_GRADIENT_PALETTE.length];

  return (
    <div
      role="img"
      aria-label={`Episode ${episodeNumber}: ${episodeTitle}`}
      className={`relative w-full h-full bg-gradient-to-br ${palette.bg} flex items-center justify-center overflow-hidden select-none ${className}`}
    >
      <span
        className={`relative font-display text-sm sm:text-base font-extrabold tracking-tight ${palette.accent}`}
      >
        EP {episodeNumber}
      </span>
    </div>
  );
});
