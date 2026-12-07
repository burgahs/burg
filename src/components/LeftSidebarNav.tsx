import {
  Bell,
  Calendar,
  Compass,
  Film,
  Heart,
  Home,
  ListVideo,
  Search,
  Settings,
  Tv,
} from 'lucide-react';
import { BURG_LOGO_SRC } from '@/src/components/SplashScreen';
import type { ContentCategory, NavTab, ViewerProfile } from '@/src/types';

interface LeftSidebarNavProps {
  activeNav: NavTab;
  activeCategory: ContentCategory;
  isDetailOpen: boolean;
  isSearchOpen: boolean;
  isNotificationsOpen?: boolean;
  isDonationOpen: boolean;
  isTvMode: boolean;
  profile: ViewerProfile;
  myListCount: number;
  unreadNotificationCount?: number;
  onSelectNav: (nav: NavTab) => void;
  onSelectCategory: (cat: ContentCategory) => void;
  onOpenSearch: () => void;
  onOpenNotifications?: () => void;
  onOpenProfile: () => void;
  onOpenDonation: () => void;
  onGoHome?: () => void;
}

export function LeftSidebarNav({
  activeNav,
  activeCategory,
  isDetailOpen,
  isSearchOpen,
  isNotificationsOpen = false,
  isDonationOpen,
  isTvMode,
  profile,
  myListCount,
  unreadNotificationCount = 0,
  onSelectNav,
  onSelectCategory,
  onOpenSearch,
  onOpenNotifications,
  onOpenProfile,
  onOpenDonation,
  onGoHome,
}: LeftSidebarNavProps) {
  const isHomeActive =
    !isDetailOpen &&
    !isSearchOpen &&
    !isDonationOpen &&
    activeNav === 'home' &&
    activeCategory !== 'Series' &&
    activeCategory !== 'Movie';
  const isSeriesActive =
    !isDetailOpen && !isSearchOpen && activeNav === 'home' && activeCategory === 'Series';
  const isMoviesActive =
    !isDetailOpen && !isSearchOpen && activeNav === 'home' && activeCategory === 'Movie';
  const isScheduleActive = !isDetailOpen && !isSearchOpen && activeNav === 'schedule';
  const isMyListActive = !isDetailOpen && !isSearchOpen && activeNav === 'mylist';
  const isBrowseActive = !isDetailOpen && !isSearchOpen && activeNav === 'browse';
  const isSettingsActive = !isDetailOpen && !isSearchOpen && activeNav === 'settings';

  const navBtnClass = (active: boolean) =>
    `app-press w-full min-h-[44px] px-3 rounded-xl flex items-center justify-between gap-2.5 text-sm font-semibold whitespace-nowrap transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521] ${
      active
        ? 'bg-[#1a1c24] text-white border border-white/[0.1] shadow-sm'
        : 'text-zinc-400 hover:text-white hover:bg-[#15171e] border border-transparent'
    }`;

  return (
    <aside
      aria-label="Primary Navigation Sidebar"
      data-tv-sidebar="true"
      className={`${
        isTvMode ? 'flex w-[244px]' : 'hidden md:flex w-[228px]'
      } shrink-0 sticky top-0 h-[100dvh] z-30 flex-col justify-between bg-[#0b0c10] border-r border-white/[0.07] px-3 py-4 select-none`}
    >
      <div className="space-y-5 min-h-0 flex flex-col">
        {/* Brand Wordmark */}
        <button
          type="button"
          onClick={() => {
            if (onGoHome) {
              onGoHome();
            } else {
              onSelectNav('home');
            }
          }}
          aria-label="BURG Home"
          className="w-full px-2 py-1.5 inline-flex items-center gap-2.5 font-display text-[22px] font-extrabold leading-none tracking-tight text-[#f47521] whitespace-nowrap cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:outline-[#f47521]"
        >
          <img
            src={BURG_LOGO_SRC}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            className="w-8 h-8 rounded-lg object-cover object-top border border-[#f47521]/45 shrink-0 block"
          />
          <span>
            BURG<span className="text-white">.</span>
          </span>
        </button>

        {/* Primary Left-Rail Navigation */}
        <nav
          aria-label="Primary Navigation"
          className="space-y-4 overflow-y-auto no-scrollbar pr-0.5"
        >
          <div className="space-y-1">
            <p className="px-3 pb-0.5 text-[11px] font-medium text-zinc-500">Discover</p>
            <button
              type="button"
              onClick={() => onSelectNav('home')}
              aria-current={isHomeActive ? 'page' : undefined}
              className={navBtnClass(isHomeActive)}
            >
              <span className="inline-flex items-center gap-3 min-w-0">
                <Home
                  className={`w-[18px] h-[18px] shrink-0 ${
                    isHomeActive ? 'text-[var(--burg-accent,#f47521)]' : 'text-zinc-400'
                  }`}
                />
                <span className="truncate">Home</span>
              </span>
            </button>

            <button
              type="button"
              onClick={onOpenSearch}
              className={`app-press group w-full min-h-[44px] px-3 rounded-xl flex items-center justify-between gap-2.5 text-sm font-bold whitespace-nowrap transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521] border ${
                isSearchOpen
                  ? 'bg-[var(--burg-accent,#f47521)] text-[var(--burg-accent-fg,#000000)] border-[var(--burg-accent,#f47521)] shadow-[0_8px_20px_-8px_var(--burg-accent,#f47521)]'
                  : 'bg-gradient-to-b from-[#181a24] to-[#11131a] hover:from-[#1f2230] hover:to-[#161923] text-white border-white/[0.12] hover:border-[var(--burg-accent,#f47521)] shadow-[0_6px_18px_-10px_rgba(var(--burg-accent-rgb,244,117,33),0.5),inset_0_1px_0_rgba(255,255,255,0.06)]'
              }`}
            >
              <span className="inline-flex items-center gap-2.5 min-w-0">
                <span
                  className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 border transition-transform group-hover:scale-105 ${
                    isSearchOpen
                      ? 'bg-black/15 border-black/15 text-current'
                      : 'bg-[rgba(var(--burg-accent-rgb,244,117,33),0.18)] border-[rgba(var(--burg-accent-rgb,244,117,33),0.32)] text-[var(--burg-accent,#f47521)]'
                  }`}
                >
                  <Search className="w-3.5 h-3.5 shrink-0" strokeWidth={2.5} />
                </span>
                <span className="truncate">Search</span>
              </span>
              {!isTvMode && (
                <kbd
                  className={`px-1.5 py-0.5 text-[10px] font-mono rounded border shrink-0 ${
                    isSearchOpen
                      ? 'bg-black/15 border-black/20 text-current'
                      : 'bg-black/40 border-white/10 text-zinc-400 group-hover:text-zinc-200'
                  }`}
                >
                  Ctrl K
                </kbd>
              )}
            </button>

            <button
              type="button"
              onClick={() => onSelectCategory('Series')}
              aria-current={isSeriesActive ? 'page' : undefined}
              className={navBtnClass(isSeriesActive)}
            >
              <span className="inline-flex items-center gap-3 min-w-0">
                <Tv
                  className={`w-[18px] h-[18px] shrink-0 ${
                    isSeriesActive ? 'text-[var(--burg-accent,#f47521)]' : 'text-zinc-400'
                  }`}
                />
                <span className="truncate">Series</span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => onSelectCategory('Movie')}
              aria-current={isMoviesActive ? 'page' : undefined}
              className={navBtnClass(isMoviesActive)}
            >
              <span className="inline-flex items-center gap-3 min-w-0">
                <Film
                  className={`w-[18px] h-[18px] shrink-0 ${
                    isMoviesActive ? 'text-[var(--burg-accent,#f47521)]' : 'text-zinc-400'
                  }`}
                />
                <span className="truncate">Movies</span>
              </span>
            </button>
          </div>

          <div className="space-y-1 pt-2 border-t border-white/[0.06]">
            <p className="px-3 pb-0.5 text-[11px] font-medium text-zinc-500">Library</p>
            <button
              type="button"
              onClick={() => onSelectNav('mylist')}
              aria-current={isMyListActive ? 'page' : undefined}
              className={navBtnClass(isMyListActive)}
            >
              <span className="inline-flex items-center gap-3 min-w-0">
                <ListVideo
                  className={`w-[18px] h-[18px] shrink-0 ${
                    isMyListActive ? 'text-[var(--burg-accent,#f47521)]' : 'text-zinc-400'
                  }`}
                />
                <span className="truncate">My List</span>
              </span>
              {myListCount > 0 && (
                <span className="text-[11px] font-mono font-semibold text-zinc-400 tabular-nums shrink-0">
                  {myListCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => onSelectNav('browse')}
              aria-current={isBrowseActive ? 'page' : undefined}
              className={navBtnClass(isBrowseActive)}
            >
              <span className="inline-flex items-center gap-3 min-w-0">
                <Compass
                  className={`w-[18px] h-[18px] shrink-0 ${
                    isBrowseActive ? 'text-[var(--burg-accent,#f47521)]' : 'text-zinc-400'
                  }`}
                />
                <span className="truncate">Browse</span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => onSelectNav('schedule')}
              aria-current={isScheduleActive ? 'page' : undefined}
              className={navBtnClass(isScheduleActive)}
            >
              <span className="inline-flex items-center gap-3 min-w-0">
                <Calendar
                  className={`w-[18px] h-[18px] shrink-0 ${
                    isScheduleActive ? 'text-[var(--burg-accent,#f47521)]' : 'text-zinc-400'
                  }`}
                />
                <span className="truncate">Schedule</span>
              </span>
            </button>
          </div>

          <div className="space-y-1 pt-2 border-t border-white/[0.06]">
            <p className="px-3 pb-0.5 text-[11px] font-medium text-zinc-500">App</p>
            {onOpenNotifications && (
              <button
                type="button"
                onClick={onOpenNotifications}
                className={navBtnClass(isNotificationsOpen)}
              >
                <span className="inline-flex items-center gap-3 min-w-0">
                  <Bell
                    className={`w-[18px] h-[18px] shrink-0 ${
                      isNotificationsOpen
                        ? 'text-[var(--burg-accent,#f47521)]'
                        : 'text-zinc-400'
                    }`}
                  />
                  <span className="truncate">Notifications</span>
                </span>
                {unreadNotificationCount > 0 && (
                  <span
                    style={{
                      backgroundColor: 'var(--burg-accent, #f47521)',
                      color: 'var(--burg-accent-fg, #000000)',
                    }}
                    className="min-w-[20px] h-[20px] px-1.5 rounded-full text-[10px] font-extrabold inline-flex items-center justify-center tabular-nums shrink-0"
                  >
                    {unreadNotificationCount > 99 ? '99+' : unreadNotificationCount}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => onSelectNav('settings')}
              aria-current={isSettingsActive ? 'page' : undefined}
              className={navBtnClass(isSettingsActive)}
            >
              <span className="inline-flex items-center gap-3 min-w-0">
                <Settings
                  className={`w-[18px] h-[18px] shrink-0 ${
                    isSettingsActive ? 'text-[var(--burg-accent,#f47521)]' : 'text-zinc-400'
                  }`}
                />
                <span className="truncate">Settings</span>
              </span>
            </button>

            <button
              type="button"
              onClick={onOpenDonation}
              className={navBtnClass(isDonationOpen)}
            >
              <span className="inline-flex items-center gap-3 min-w-0">
                <Heart
                  className={`w-[18px] h-[18px] shrink-0 ${
                    isDonationOpen
                      ? 'text-[var(--burg-accent,#f47521)]'
                      : 'text-[var(--burg-accent,#f47521)]/85'
                  }`}
                />
                <span className="truncate">Support</span>
              </span>
            </button>
          </div>
        </nav>
      </div>

      {/* Bottom Active Profile Switcher */}
      <div className="pt-3 border-t border-white/[0.07]">
        <button
          type="button"
          onClick={onOpenProfile}
          aria-label={`Switch or manage profile (${profile.name})`}
          className="w-full p-2.5 rounded-xl bg-[#14151a] hover:bg-[#1a1c24] active:scale-[0.98] border border-white/[0.08] flex items-center gap-3 text-left transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521]"
        >
          {profile.avatar ? (
            <img
              src={profile.avatar}
              alt={profile.name}
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-lg object-cover shrink-0 block"
            />
          ) : (
            <span
              className="w-9 h-9 rounded-lg flex items-center justify-center text-sm font-extrabold text-white shrink-0"
              style={{ backgroundColor: profile.accent }}
            >
              {(profile.name.trim()[0] || 'U').toUpperCase()}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-white truncate">{profile.name}</p>
            <p className="text-[11px] text-zinc-400 truncate">Accounts &amp; Profile</p>
          </div>
        </button>
      </div>
    </aside>
  );
}
