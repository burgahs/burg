import { Bell, Heart, Search, Settings } from 'lucide-react';
import { BURG_LOGO_SRC } from '@/src/components/SplashScreen';
import { triggerHaptic } from '@/src/utils/haptics';
import type { ContentCategory, NavTab, ViewerProfile } from '@/src/types';

interface TopBarProps {
  activeNav: NavTab;
  activeCategory: ContentCategory;
  isDetailOpen: boolean;
  isNotificationsOpen?: boolean;
  unreadNotificationCount?: number;
  profile: ViewerProfile;
  activePlatform?: 'ios' | 'windows' | 'android' | 'other';
  hasLeftSidebar?: boolean;
  onSelectNav: (nav: NavTab) => void;
  onSelectCategory: (cat: ContentCategory) => void;
  onOpenSearch: () => void;
  onOpenNotifications?: () => void;
  onOpenProfile: () => void;
  onOpenDonation?: () => void;
  onGoHome?: () => void;
}

export function TopBar({
  activeNav,
  activeCategory,
  isDetailOpen,
  isNotificationsOpen = false,
  unreadNotificationCount = 0,
  profile,
  activePlatform = 'other',
  hasLeftSidebar = false,
  onSelectNav,
  onSelectCategory,
  onOpenSearch,
  onOpenNotifications,
  onOpenProfile,
  onOpenDonation,
  onGoHome,
}: TopBarProps) {
  const handleDesktopLink = (
    target: 'home' | 'schedule' | 'Series' | 'Movie' | 'mylist' | 'browse'
  ) => {
    if (target === 'home' || target === 'schedule' || target === 'browse') {
      onSelectNav(target);
    } else if (target === 'Series' || target === 'Movie') {
      onSelectNav('home');
      onSelectCategory(target);
    } else {
      onSelectNav(target);
    }
  };

  return (
    <header
      className={`sticky top-0 z-30 w-full bg-[#09090b]/96 transform-gpu border-b border-white/[0.06] pt-[env(safe-area-inset-top,0px)] ${
        hasLeftSidebar ? 'md:hidden' : ''
      }`}
    >
      <div
        data-tv-row="true"
        className="w-full max-w-[430px] md:max-w-7xl mx-auto px-4 py-2 flex items-center justify-between gap-4 md:gap-8"
      >
        {/* Zone 1: Single-line Logo & Wordmark */}
        <button
          type="button"
          onClick={() => {
            triggerHaptic('light');
            if (onGoHome) {
              onGoHome();
            } else {
              onSelectNav('home');
            }
          }}
          className="app-press inline-flex items-center gap-2 font-display text-[20px] sm:text-[22px] md:text-[24px] font-extrabold leading-none tracking-tight text-[#f47521] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#f47521] focus-visible:outline-offset-4 rounded-sm cursor-pointer"
          aria-label="BURG Home"
        >
          <img
            src={BURG_LOGO_SRC}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg object-cover object-top border border-[#f47521]/45 shrink-0 block"
          />
          <span>
            BURG<span className="text-white">.</span>
          </span>
        </button>

        {/* Zone 2: Desktop Single-Line Navigation Links */}
        <nav
          aria-label="Primary Navigation"
          className="hidden md:flex items-center gap-7 text-sm font-semibold"
        >
          <button
            type="button"
            onClick={() => handleDesktopLink('home')}
            className={`py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 ${
              !isDetailOpen && activeNav === 'home' && activeCategory !== 'Movie' && activeCategory !== 'Series'
                ? 'text-white border-[#f47521]'
                : !isDetailOpen && activeNav === 'home'
                  ? 'text-zinc-200 border-transparent hover:text-white'
                  : 'text-zinc-400 border-transparent hover:text-white'
            }`}
          >
            Home
          </button>
          <button
            type="button"
            onClick={() => handleDesktopLink('schedule')}
            className={`py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 ${
              !isDetailOpen && activeNav === 'schedule'
                ? 'text-white border-[#f47521]'
                : 'text-zinc-400 border-transparent hover:text-white'
            }`}
          >
            Schedule
          </button>
          <button
            type="button"
            onClick={() => handleDesktopLink('Series')}
            className={`py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 ${
              !isDetailOpen && activeNav === 'home' && activeCategory === 'Series'
                ? 'text-white border-[#f47521]'
                : 'text-zinc-400 border-transparent hover:text-white'
            }`}
          >
            Series
          </button>
          <button
            type="button"
            onClick={() => handleDesktopLink('Movie')}
            className={`py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 ${
              !isDetailOpen && activeNav === 'home' && activeCategory === 'Movie'
                ? 'text-white border-[#f47521]'
                : 'text-zinc-400 border-transparent hover:text-white'
            }`}
          >
            Movies
          </button>
          <button
            type="button"
            onClick={() => handleDesktopLink('mylist')}
            className={`py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 ${
              !isDetailOpen && activeNav === 'mylist'
                ? 'text-white border-[#f47521]'
                : 'text-zinc-400 border-transparent hover:text-white'
            }`}
          >
            My List
          </button>
          <button
            type="button"
            onClick={() => handleDesktopLink('browse')}
            className={`py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 ${
              !isDetailOpen && activeNav === 'browse'
                ? 'text-white border-[#f47521]'
                : 'text-zinc-400 border-transparent hover:text-white'
            }`}
          >
            Browse
          </button>
        </nav>

        {/* Zone 3: Search, Settings & Profile Controls */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              onOpenSearch();
            }}
            aria-label="Search anime"
            className="app-press group h-[40px] px-2.5 md:px-3 md:min-w-[208px] shrink-0 flex items-center justify-between gap-2.5 rounded-xl bg-[#14151c] hover:bg-[#1c1e27] text-white border border-white/[0.1] hover:border-[#f47521]/70 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521]"
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <Search className="w-[15px] h-[15px] text-[#f47521] shrink-0" strokeWidth={2.3} />
              <span className="hidden md:inline text-xs font-medium text-zinc-300 group-hover:text-white whitespace-nowrap">
                Search anime...
              </span>
            </span>
            <kbd className="hidden md:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono font-semibold text-zinc-400 group-hover:text-zinc-200 bg-black/45 border border-white/10 rounded-md">
              {activePlatform === 'ios' ? '⌘K' : 'Ctrl K'}
            </kbd>
          </button>

          {onOpenNotifications && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                onOpenNotifications();
              }}
              aria-label={
                unreadNotificationCount > 0
                  ? `Notifications (${unreadNotificationCount} unread)`
                  : 'Notifications'
              }
              title="Notifications Center"
              style={
                isNotificationsOpen
                  ? {
                      backgroundColor: 'rgba(var(--burg-accent-rgb, 244, 117, 33), 0.16)',
                      borderColor: 'var(--burg-accent, #f47521)',
                      color: 'var(--burg-accent, #f47521)',
                    }
                  : undefined
              }
              className={`app-press relative w-[40px] h-[40px] shrink-0 flex items-center justify-center rounded-xl border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521] ${
                isNotificationsOpen
                  ? ''
                  : 'bg-[#14151c] hover:bg-[#1c1e27] text-zinc-200 border-white/[0.08] hover:border-white/[0.18]'
              }`}
            >
              <Bell className="w-[17px] h-[17px] shrink-0" strokeWidth={2.1} />
              {unreadNotificationCount > 0 && (
                <span
                  style={{
                    backgroundColor: 'var(--burg-accent, #f47521)',
                    color: 'var(--burg-accent-fg, #000000)',
                  }}
                  className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full text-[10px] font-extrabold leading-none flex items-center justify-center tabular-nums shadow-sm"
                >
                  {unreadNotificationCount > 9 ? '9+' : unreadNotificationCount}
                </span>
              )}
            </button>
          )}

          {onOpenDonation && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                onOpenDonation();
              }}
              aria-label="Support and Donate to BURG"
              title="Support BURG"
              className="app-press w-[40px] h-[40px] shrink-0 flex items-center justify-center rounded-xl border border-white/[0.08] bg-[#14151c] hover:bg-[#1c1e27] hover:border-[#f47521]/50 text-[#f47521] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521]"
            >
              <Heart className="w-[17px] h-[17px] shrink-0" strokeWidth={2.1} />
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              onSelectNav('settings');
            }}
            aria-label="Open Settings"
            className={`app-press hidden md:flex w-[40px] h-[40px] shrink-0 items-center justify-center rounded-xl border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521] ${
              !isDetailOpen && activeNav === 'settings'
                ? 'bg-[#f47521]/15 border-[#f47521] text-[#f47521]'
                : 'bg-[#14151c] hover:bg-[#1c1e27] text-zinc-200 border-white/[0.08]'
            }`}
          >
            <Settings className="w-[18px] h-[18px] shrink-0" strokeWidth={2} />
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              onOpenProfile();
            }}
            aria-label={`Switch or manage profile (${profile.name})`}
            className="app-press h-[40px] px-1.5 md:px-2.5 shrink-0 flex items-center justify-center gap-2 rounded-xl bg-[#15171d] hover:bg-[#1f222a] text-zinc-200 border border-white/[0.08] transition-colors duration-100 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521]"
          >
            {profile.avatar ? (
              <img
                src={profile.avatar}
                alt={profile.name}
                referrerPolicy="no-referrer"
                className="w-[28px] h-[28px] rounded-lg object-cover block shrink-0"
              />
            ) : (
              <span
                className="w-[28px] h-[28px] rounded-lg flex items-center justify-center text-xs font-extrabold text-white shrink-0"
                style={{ backgroundColor: profile.accent }}
              >
                {(profile.name.trim()[0] || 'U').toUpperCase()}
              </span>
            )}
            <span className="hidden sm:inline max-w-[96px] truncate text-xs font-semibold text-white">
              {profile.name}
            </span>
          </button>
        </div>
      </div>
    </header>
  );
}
