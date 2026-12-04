import { useCallback, useEffect, useRef, useState } from 'react';

export const BURG_LOGO_SRC =
  '/assets/aistudio/IMG_7574d827-1379-4669-aeec-86feb4761aa3_473a861f.jpg';

interface SplashScreenProps {
  onComplete: () => void;
  isTvMode?: boolean;
}

export function SplashScreen({ onComplete, isTvMode = false }: SplashScreenProps) {
  const [exiting, setExiting] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const completedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const dismiss = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;
    setExiting(true);
    window.setTimeout(() => {
      onCompleteRef.current();
    }, isTvMode ? 120 : 260);
  }, [isTvMode]);

  useEffect(() => {
    const autoTimer = window.setTimeout(dismiss, isTvMode ? 450 : 950);
    return () => {
      window.clearTimeout(autoTimer);
    };
  }, [dismiss, isTvMode]);

  return (
    <div
      role="status"
      aria-label="Opening BURG"
      onClick={dismiss}
      className={`fixed inset-0 z-[100] bg-[#09090b] flex flex-col items-center justify-center overflow-hidden select-none transition-all duration-300 ease-out ${
        exiting ? 'opacity-0 scale-[1.03] pointer-events-none' : 'opacity-100 scale-100'
      }`}
    >
      {/* Warm theatrical radial backdrop */}
      <div
        aria-hidden="true"
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 50% 42%, rgba(244, 117, 33, 0.24) 0%, rgba(244, 117, 33, 0.06) 34%, rgba(9, 9, 11, 0) 68%)',
        }}
      />

      {/* Centered Logo & Brand Reveal */}
      <div className="relative z-10 flex flex-col items-center px-6 text-center">
        <div className="animate-burg-splash-logo relative w-32 h-32 sm:w-40 sm:h-40 rounded-[28px] overflow-hidden bg-[#141519] border border-[#f47521]/55 shadow-[0_24px_64px_-12px_rgba(244,117,33,0.48)]">
          {imgFailed ? (
            <div className="w-full h-full flex items-center justify-center bg-[#18191e] font-display text-5xl font-extrabold text-[#f47521]">
              B.
            </div>
          ) : (
            <img
              src={BURG_LOGO_SRC}
              alt="BURG mascot logo"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover object-top block"
            />
          )}
          <div
            aria-hidden="true"
            className="animate-burg-splash-sheen absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none"
          />
        </div>

        <h1 className="animate-burg-splash-wordmark mt-5 font-display text-4xl sm:text-5xl font-extrabold tracking-tight leading-none text-[#f47521]">
          BURG<span className="text-white">.</span>
        </h1>

        <p className="animate-burg-splash-sub mt-2.5 text-[11px] sm:text-xs font-semibold uppercase tracking-[0.22em] text-zinc-400">
          Curated Anime &amp; Series
        </p>

        <div
          aria-hidden="true"
          className="mt-6 w-28 h-[2.5px] rounded-full bg-zinc-800/90 overflow-hidden"
        >
          <div className="animate-burg-splash-bar h-full w-full rounded-full bg-[#f47521]" />
        </div>
      </div>
    </div>
  );
}
