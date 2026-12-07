import { Bookmark, CalendarDays, Compass, Home, Settings } from 'lucide-react';
import { triggerHaptic } from '@/src/utils/haptics';
import type { NavTab } from '@/src/types';

interface BottomNavProps {
  activeNav: NavTab;
  myListCount: number;
  onSelectNav: (nav: NavTab) => void;
}

export function BottomNav({
  activeNav,
  myListCount,
  onSelectNav,
}: BottomNavProps) {
  const items: {
    id: NavTab;
    label: string;
    icon: typeof Home;
    count?: number;
  }[] = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'schedule', label: 'Schedule', icon: CalendarDays },
    { id: 'mylist', label: 'My List', icon: Bookmark, count: myListCount },
    { id: 'browse', label: 'Browse', icon: Compass },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <nav
      aria-label="Mobile Navigation"
      className="md:hidden fixed bottom-0 left-0 right-0 max-w-[430px] sm:max-w-none mx-auto z-40 min-h-[60px] pt-1 pb-[calc(6px+env(safe-area-inset-bottom,0px))] bg-[#0a0b0f]/98 transform-gpu border-t border-white/[0.08] grid grid-cols-5 items-center px-1.5 shadow-[0_-8px_24px_rgba(0,0,0,0.45)]"
    >
      {items.map((item) => {
        const Icon = item.icon;
        const isActive = activeNav === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              triggerHaptic('light');
              onSelectNav(item.id);
            }}
            className={`app-press relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors duration-75 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521] rounded-xl ${
              isActive ? 'text-[#f47521]' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <span
              className={`w-11 h-7 rounded-xl flex items-center justify-center transition-colors duration-75 ${
                isActive ? 'bg-[#f47521]/16 text-[#f47521]' : 'bg-transparent'
              }`}
            >
              <Icon className="w-[19px] h-[19px]" strokeWidth={isActive ? 2.4 : 1.8} />
            </span>
            <span className="text-[10px] font-semibold tracking-tight whitespace-nowrap tabular-nums">
              {item.label}
              {typeof item.count === 'number' && item.count > 0 ? ` (${item.count})` : ''}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
