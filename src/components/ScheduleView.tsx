import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellRing,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { MediaImage } from '@/src/components/MediaImage';
import { triggerHaptic } from '@/src/utils/haptics';
import type {
  AniListViewerAccount,
  MediaTitle,
  WeeklyScheduleItem,
} from '@/src/types';

const WEEK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

interface ScheduleViewProps {
  aniListAccount: AniListViewerAccount | null;
  scheduleItems: WeeklyScheduleItem[];
  lastSyncedAt: number | null;
  isSyncing: boolean;
  syncError: string | null;
  syncSourceLabel?: string;
  reminderIds: string[];
  liveAiringRemindersEnabled?: boolean;
  onSyncSchedule: () => void;
  onToggleReminder: (item: WeeklyScheduleItem) => void;
  onSelectTitle: (title: MediaTitle) => void;
}

function getMondayDayIndex(date: Date): number {
  return (date.getDay() + 6) % 7;
}

function formatRelativeSync(timestamp: number | null, nowMs: number): string {
  if (!timestamp) return 'Not synced yet';
  const diffSec = Math.max(0, Math.floor((nowMs - timestamp) / 1000));
  if (diffSec < 60) return 'Synced just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `Synced ${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `Synced ${hrs} hr ago`;
  const days = Math.floor(hrs / 24);
  return `Synced ${days}d ago`;
}

function formatAiringClock(airingAtSec: number, nowDate: Date): string {
  const airDate = new Date(airingAtSec * 1000);
  const startToday = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate()
  ).getTime();
  const startAir = new Date(
    airDate.getFullYear(),
    airDate.getMonth(),
    airDate.getDate()
  ).getTime();
  const dayDiff = Math.round((startAir - startToday) / (24 * 60 * 60 * 1000));

  const dayPrefix =
    dayDiff === 0
      ? 'Today'
      : dayDiff === 1
        ? 'Tomorrow'
        : dayDiff === -1
          ? 'Yesterday'
          : WEEK_DAYS[getMondayDayIndex(airDate)];

  const timeStr = airDate.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });

  return `${dayPrefix} ${timeStr}`;
}

function formatCountdown(diffSec: number): string {
  if (diffSec <= 0 && diffSec >= -1800) {
    return 'Live now';
  }
  if (diffSec < -1800) {
    const agoMins = Math.floor(Math.abs(diffSec) / 60);
    if (agoMins < 60) return `${agoMins}m ago`;
    const hrs = Math.floor(agoMins / 60);
    const remMins = agoMins % 60;
    if (hrs < 24) return remMins > 0 ? `${hrs}h ${remMins}m ago` : `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
  }

  const totalMins = Math.max(1, Math.ceil(diffSec / 60));
  if (totalMins < 60) return `in ${totalMins}m`;
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs < 24) return mins > 0 ? `in ${hrs}h ${mins}m` : `in ${hrs}h`;
  const days = Math.floor(hrs / 24);
  const remHrs = hrs % 24;
  return remHrs > 0 ? `in ${days}d ${remHrs}h` : `in ${days}d`;
}

function getAiringStatus(diffSec: number): 'Airing' | 'Aired' | 'Upcoming' {
  if (diffSec <= 0 && diffSec >= -1800) return 'Airing';
  if (diffSec < -1800) return 'Aired';
  return 'Upcoming';
}

export function ScheduleView({
  aniListAccount,
  scheduleItems,
  lastSyncedAt,
  isSyncing,
  syncError,
  syncSourceLabel = 'Kitsu · Jikan',
  reminderIds,
  liveAiringRemindersEnabled = true,
  onSyncSchedule,
  onToggleReminder,
  onSelectTitle,
}: ScheduleViewProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const todayIdx = useMemo(() => getMondayDayIndex(new Date(nowMs)), [nowMs]);
  const [selectedDayIdx, setSelectedDayIdx] = useState<number>(() =>
    getMondayDayIndex(new Date())
  );
  const [syncedOnlyFilter, setSyncedOnlyFilter] = useState(false);

  // Pull-to-refresh + horizontal day swipe refs/state (no per-pixel React re-renders)
  const touchStartRef = useRef<{ x: number; y: number; atTop: boolean } | null>(null);
  const pullDistanceRef = useRef(0);
  const pullBannerRef = useRef<HTMLDivElement>(null);
  const pullRafRef = useRef<number | null>(null);
  const [pullUiState, setPullUiState] = useState<'idle' | 'pulling' | 'ready'>('idle');

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => {
      window.clearInterval(timer);
      if (pullRafRef.current !== null) {
        window.cancelAnimationFrame(pullRafRef.current);
      }
    };
  }, []);

  const nowDate = useMemo(() => new Date(nowMs), [nowMs]);
  const nowSec = Math.floor(nowMs / 1000);

  const dayItems = useMemo(() => {
    return scheduleItems.filter((item) => {
      const idx = getMondayDayIndex(new Date(item.airingAt * 1000));
      if (idx !== selectedDayIdx) return false;
      if (syncedOnlyFilter && !item.isSyncedWatching) return false;
      return true;
    });
  }, [scheduleItems, selectedDayIdx, syncedOnlyFilter]);

  const syncedInDayCount = useMemo(
    () =>
      scheduleItems.filter(
        (item) =>
          item.isSyncedWatching &&
          getMondayDayIndex(new Date(item.airingAt * 1000)) === selectedDayIdx
      ).length,
    [scheduleItems, selectedDayIdx]
  );

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    if (!touch) return;
    touchStartRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      atTop: window.scrollY <= 4,
    };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!touchStartRef.current) return;
    const touch = e.touches[0];
    if (!touch) return;
    const dx = touch.clientX - touchStartRef.current.x;
    const dy = touch.clientY - touchStartRef.current.y;

    if (
      touchStartRef.current.atTop &&
      dy > 10 &&
      Math.abs(dy) > Math.abs(dx) * 1.4
    ) {
      const nextDist = Math.min(76, Math.round(dy * 0.45));
      pullDistanceRef.current = nextDist;
      const nextState = nextDist >= 50 ? 'ready' : nextDist > 8 ? 'pulling' : 'idle';
      if (nextState !== pullUiState) {
        setPullUiState(nextState);
      }
      if (pullRafRef.current === null) {
        pullRafRef.current = window.requestAnimationFrame(() => {
          pullRafRef.current = null;
          if (pullBannerRef.current) {
            pullBannerRef.current.style.height = `${Math.min(48, pullDistanceRef.current)}px`;
          }
        });
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!touchStartRef.current) return;
    const touch = e.changedTouches[0];
    const start = touchStartRef.current;
    touchStartRef.current = null;

    const currentPull = pullDistanceRef.current;
    pullDistanceRef.current = 0;
    if (pullUiState !== 'idle') {
      setPullUiState('idle');
    }

    if (currentPull >= 50 && !isSyncing) {
      onSyncSchedule();
      return;
    }

    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) {
        setSelectedDayIdx((prev) => Math.min(6, prev + 1));
      } else {
        setSelectedDayIdx((prev) => Math.max(0, prev - 1));
      }
    }
  };

  return (
    <section
      aria-label="Airing Schedule"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className="min-h-screen bg-[#111111] text-white"
    >
      <div className="w-full max-w-[430px] mx-auto px-3.5 pt-4 pb-24 space-y-4">
        {/* Pull to refresh feedback indicator */}
        {pullUiState !== 'idle' && (
          <div
            ref={pullBannerRef}
            style={{ height: `${Math.min(48, pullDistanceRef.current)}px` }}
            className="flex items-center justify-center gap-2 text-xs font-semibold text-[#F47521] overflow-hidden"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${pullUiState === 'ready' ? 'animate-spin' : ''}`}
            />
            <span>
              {pullUiState === 'ready'
                ? 'Release to sync schedule'
                : 'Pull to refresh'}
            </span>
          </div>
        )}

        {/* Top Header: Schedule Title + Sync Button + Last Synced */}
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-display text-[26px] font-extrabold tracking-tight text-white leading-none">
              Schedule
            </h1>
            <p className="mt-1.5 text-xs text-zinc-400 flex items-center gap-1.5 tabular-nums">
              <Clock className="w-3.5 h-3.5 text-[#F47521] shrink-0" />
              <span className="truncate">
                {formatRelativeSync(lastSyncedAt, nowMs)}
                {aniListAccount ? ` · @${aniListAccount.name}` : ` · ${syncSourceLabel}`}
              </span>
            </p>
          </div>

          <button
            type="button"
            disabled={isSyncing}
            onClick={() => {
              triggerHaptic('light');
              onSyncSchedule();
            }}
            className="app-press shrink-0 min-h-[38px] px-3.5 rounded-full bg-[#F47521] hover:bg-[#ff8638] disabled:opacity-70 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-md transition-[background-color,transform] cursor-pointer"
          >
            {isSyncing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>
              {isSyncing ? 'Syncing...' : 'Sync Schedule'}
            </span>
          </button>
        </header>

        {/* Week Day Tabs: Mon Tue Wed Thu Fri Sat Sun (Today highlighted orange) */}
        <div
          role="tablist"
          aria-label="Days of the week"
          data-tv-row="true"
          className="grid grid-cols-7 gap-1 bg-[#19191c] p-1 rounded-2xl border border-zinc-800/80"
        >
          {WEEK_DAYS.map((day, idx) => {
            const isSelected = idx === selectedDayIdx;
            const isToday = idx === todayIdx;
            return (
              <button
                key={day}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => {
                  triggerHaptic('light');
                  setSelectedDayIdx(idx);
                }}
                className={`app-press relative py-2 rounded-xl text-[11px] font-bold transition-colors cursor-pointer flex flex-col items-center justify-center ${
                  isSelected
                    ? 'bg-[#F47521] text-white shadow-sm'
                    : isToday
                      ? 'bg-[#F47521]/15 text-[#F47521] border border-[#F47521]/45'
                      : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <span>{day}</span>
                {isToday && (
                  <span
                    className={`w-1 h-1 rounded-full mt-0.5 ${
                      isSelected ? 'bg-white' : 'bg-[#F47521]'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Content Body (Always synced via Kitsu / Jikan without requiring login) */}
        <div className="space-y-3">
            {/* Day Summary + Synced Only filter */}
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-zinc-400 font-medium tabular-nums">
                {WEEK_DAYS[selectedDayIdx]}
                {selectedDayIdx === todayIdx ? ' (Today)' : ''} ·{' '}
                <span className="text-white font-semibold">{dayItems.length}</span>{' '}
                shows
                {syncedInDayCount > 0 ? (
                  <span className="text-[#F47521] font-semibold">
                    {' '}
                    · {syncedInDayCount} synced
                  </span>
                ) : null}
              </span>

              <button
                type="button"
                onClick={() => setSyncedOnlyFilter((v) => !v)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${
                  syncedOnlyFilter
                    ? 'bg-[#F47521]/20 text-[#F47521] border-[#F47521]/50'
                    : 'bg-[#1A1A1A] text-zinc-400 border-zinc-800 hover:text-zinc-200'
                }`}
              >
                {syncedOnlyFilter ? 'Watching Only ✓' : 'Watching Only'}
              </button>
            </div>

            {!liveAiringRemindersEnabled && reminderIds.length > 0 && (
              <div className="rounded-2xl bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-[11px] text-amber-200 flex items-center gap-2">
                <Bell className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>
                  {reminderIds.length} schedule reminder{reminderIds.length === 1 ? '' : 's'} saved — enable Live Airing Reminders in Settings → Notifications to receive pop-up alerts.
                </span>
              </div>
            )}

            {syncError && (
              <div className="rounded-2xl bg-rose-950/40 border border-rose-800/60 p-3 flex items-center justify-between gap-2 text-xs text-rose-200">
                <span className="truncate">{syncError}</span>
                <button
                  type="button"
                  onClick={onSyncSchedule}
                  className="font-bold text-[#F47521] shrink-0 cursor-pointer"
                >
                  Retry
                </button>
              </div>
            )}

            {isSyncing && scheduleItems.length === 0 ? (
              <div className="space-y-2.5">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-[106px] rounded-2xl bg-[#1A1A1A] animate-pulse border border-zinc-800/60"
                  />
                ))}
              </div>
            ) : dayItems.length === 0 ? (
              <div className="bg-[#1A1A1A] border border-zinc-800/80 rounded-[20px] p-6 text-center space-y-2.5">
                <p className="text-sm font-bold text-white">
                  {syncedOnlyFilter
                    ? `No Watching anime airing on ${WEEK_DAYS[selectedDayIdx]}`
                    : `No episodes scheduled for ${WEEK_DAYS[selectedDayIdx]}`}
                </p>
                <p className="text-xs text-zinc-400">
                  Swipe left or right to switch days, or pull down to refresh from Kitsu &amp; Jikan.
                </p>
                {syncedOnlyFilter && (
                  <button
                    type="button"
                    onClick={() => setSyncedOnlyFilter(false)}
                    className="mt-1 px-4 py-2 rounded-full bg-[#F47521] text-white text-xs font-bold cursor-pointer"
                  >
                    Show All Airing
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {dayItems.map((item) => {
                  const diffSec = item.airingAt - nowSec;
                  const status = getAiringStatus(diffSec);
                  const reminderKey = `${item.media.id}-${item.episodeNumber}`;
                  const hasReminder = reminderIds.includes(reminderKey);

                  return (
                    <article
                      key={item.scheduleId}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        triggerHaptic('light');
                        onSelectTitle(item.media);
                      }}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (
                          e.key === 'Enter' ||
                          e.key === ' ' ||
                          e.key === 'NumpadEnter' ||
                          e.key === 'Select' ||
                          e.keyCode === 23 ||
                          e.keyCode === 13 ||
                          e.keyCode === 66
                        ) {
                          e.preventDefault();
                          onSelectTitle(item.media);
                        }
                      }}
                      className={`app-row-press rounded-2xl p-2.5 flex items-center gap-3 border transition-colors cursor-pointer ${
                        item.isSyncedWatching
                          ? 'bg-[#1c1a17] border-[#F47521]/35 hover:border-[#F47521]/60'
                          : 'bg-[#1A1A1A] border-zinc-800/80 hover:border-zinc-700'
                      }`}
                    >
                      {/* Poster Left */}
                      <div className="relative w-[62px] h-[92px] rounded-xl overflow-hidden bg-zinc-900 shrink-0">
                        <MediaImage
                          src={item.media.poster}
                          alt={item.media.title}
                          fallbackTitle={item.media.title}
                          className="w-full h-full object-cover"
                        />
                        {item.isSyncedWatching && (
                          <span
                            title="Synced with your AniList Watching list"
                            className="absolute top-1 left-1 w-5 h-5 rounded-full bg-[#F47521] text-white flex items-center justify-center shadow"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          </span>
                        )}
                      </div>

                      {/* Middle Meta */}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-1.5">
                          <h3 className="text-[13.5px] font-bold text-white truncate">
                            {item.media.title}
                          </h3>
                          {item.isSyncedWatching && (
                            <CheckCircle2
                              aria-label="Synced show"
                              className="w-3.5 h-3.5 text-[#F47521] shrink-0"
                            />
                          )}
                        </div>

                        <p className="text-xs font-semibold text-zinc-300 tabular-nums">
                          Episode {item.episodeNumber}
                        </p>

                        <p className="text-[11px] text-zinc-400 tabular-nums flex items-center gap-1.5 flex-wrap">
                          <span className="text-zinc-200 font-medium">
                            {formatAiringClock(item.airingAt, nowDate)}
                          </span>
                          <span>·</span>
                          <span
                            className={
                              status === 'Airing' || status === 'Upcoming'
                                ? 'text-[#F47521] font-semibold'
                                : 'text-zinc-400'
                            }
                          >
                            {formatCountdown(diffSec)}
                          </span>
                        </p>

                        <div className="pt-0.5 flex items-center gap-1.5">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              status === 'Airing'
                                ? 'bg-[#F47521]/20 text-[#F47521] border-[#F47521]/45'
                                : status === 'Upcoming'
                                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                  : 'bg-zinc-800 text-zinc-400 border-zinc-700'
                            }`}
                          >
                            {status}
                          </span>
                          {item.isSyncedWatching && (
                            <span className="text-[10px] font-bold text-[#F47521]">
                              Synced
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Right Bell Reminder Button */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleReminder(item);
                        }}
                        aria-label={
                          hasReminder
                            ? `Remove reminder for ${item.media.title}`
                            : `Set reminder for ${item.media.title}`
                        }
                        className={`w-10 h-10 rounded-full flex items-center justify-center border shrink-0 transition-colors cursor-pointer ${
                          hasReminder
                            ? 'bg-[#F47521]/20 text-[#F47521] border-[#F47521]/55'
                            : 'bg-zinc-900 text-zinc-400 hover:text-white border-zinc-800'
                        }`}
                      >
                        {hasReminder ? (
                          <BellRing className="w-[18px] h-[18px]" />
                        ) : (
                          <Bell className="w-[18px] h-[18px]" />
                        )}
                      </button>
                    </article>
                  );
                })}
              </div>
            )}
        </div>
      </div>
    </section>
  );
}
