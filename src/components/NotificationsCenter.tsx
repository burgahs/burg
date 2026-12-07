import { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  BellRing,
  CalendarClock,
  CheckCheck,
  ChevronRight,
  Clock,
  Loader2,
  Radio,
  Settings,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { MediaImage } from '@/src/components/MediaImage';
import { triggerHaptic } from '@/src/utils/haptics';
import {
  dispatchSystemNotification,
  getNotificationPermissionState,
  getWebPushCapabilityState,
  isIosNeedingHomeScreenForNotifications,
  requestBrowserNotificationPermission,
  type AppNotificationItem,
  type BrowserNotificationPermission,
  type WebPushCapabilityState,
} from '@/src/utils/notifications';
import type { LiveAiringEpisode, MediaTitle, WeeklyScheduleItem } from '@/src/types';

type NotificationFilterTab = 'all' | 'episodes' | 'reminders' | 'upcoming';

interface NotificationsCenterProps {
  inbox: AppNotificationItem[];
  unreadCount: number;
  scheduleReminderIds: string[];
  scheduleItems: WeeklyScheduleItem[];
  liveEpisodes: LiveAiringEpisode[];
  savedTitleLookup: Record<string, MediaTitle>;
  trackedMediaIds: Set<string>;
  newEpisodeAlertsEnabled: boolean;
  liveAiringRemindersEnabled: boolean;
  isHidden?: boolean;
  onClose: () => void;
  onOpenMedia: (mediaId: string) => void;
  onMarkItemRead: (id: string) => void;
  onMarkAllRead: () => void;
  onClearAll: () => void;
  onRemoveReminder: (key: string) => void;
  onRecordTestNotification: (item: AppNotificationItem) => void;
  onEnableMobilePush: () => Promise<{ ok: boolean; subscribed: boolean; error?: string }>;
  onOpenNotificationSettings: () => void;
  onShowToast?: (message: string) => void;
}

function formatRelativeTime(timestampMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSec < 60) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(timestampMs).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function formatUpcomingTime(airingAtSec: number): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const diff = airingAtSec - nowSec;
  if (diff <= 0) return 'Aired now';
  const mins = Math.round(diff / 60);
  if (mins < 60) return `In ${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs < 24) return remMins > 0 ? `In ${hrs}h ${remMins}m` : `In ${hrs}h`;
  return new Date(airingAtSec * 1000).toLocaleString([], {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function getNotificationKindLabel(kind: AppNotificationItem['kind']): string {
  switch (kind) {
    case 'new_episode':
      return 'New Episode';
    case 'airing_now':
      return 'Airing Now';
    case 'airing_soon':
      return 'Airing Soon';
    case 'test':
    default:
      return 'BURG Alert';
  }
}

export function NotificationsCenter({
  inbox,
  unreadCount,
  scheduleReminderIds,
  scheduleItems,
  liveEpisodes,
  savedTitleLookup,
  trackedMediaIds,
  newEpisodeAlertsEnabled,
  liveAiringRemindersEnabled,
  isHidden = false,
  onClose,
  onOpenMedia,
  onMarkItemRead,
  onMarkAllRead,
  onClearAll,
  onRemoveReminder,
  onRecordTestNotification,
  onEnableMobilePush,
  onOpenNotificationSettings,
  onShowToast,
}: NotificationsCenterProps) {
  const [activeTab, setActiveTab] = useState<NotificationFilterTab>('all');
  const [permission, setPermission] = useState<BrowserNotificationPermission>(() =>
    getNotificationPermissionState()
  );
  const [pushCap, setPushCap] = useState<WebPushCapabilityState>({
    supported: false,
    subscribed: false,
    inIframe: false,
    iosNeedsHomeScreen: false,
  });
  const [isEnablingPush, setIsEnablingPush] = useState(false);
  const iosNeedsHomeScreen = isIosNeedingHomeScreenForNotifications();

  useEffect(() => {
    setPermission(getNotificationPermissionState());
    void getWebPushCapabilityState().then(setPushCap);
  }, []);

  useEffect(() => {
    if (isHidden) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isHidden, onClose]);

  const episodeInboxItems = useMemo(
    () => inbox.filter((item) => item.kind === 'new_episode'),
    [inbox]
  );
  const reminderInboxItems = useMemo(
    () => inbox.filter((item) => item.kind === 'airing_soon' || item.kind === 'airing_now'),
    [inbox]
  );

  const upcomingFeed = useMemo(() => {
    const nowSec = Math.floor(Date.now() / 1000);
    const scheduleByKey = new Map(
      scheduleItems.map((it) => [`${it.media.id}-${it.episodeNumber}`, it])
    );

    const rows: {
      key: string;
      mediaId: string;
      title: string;
      poster?: string;
      episodeNumber?: number;
      airingAt?: number;
      source: 'reminder' | 'tracked';
      reminderKey?: string;
    }[] = [];

    const seenMediaEp = new Set<string>();

    for (const remKey of scheduleReminderIds) {
      const matchedSched = scheduleByKey.get(remKey);
      const matchedLive = liveEpisodes.find(
        (ep) => `${ep.media.id}-${ep.episodeNumber}` === remKey || ep.media.id === remKey
      );
      if (matchedSched) {
        const uniq = `${matchedSched.media.id}-${matchedSched.episodeNumber}`;
        seenMediaEp.add(uniq);
        rows.push({
          key: `rem-${remKey}`,
          mediaId: matchedSched.media.id,
          title: matchedSched.media.title,
          poster: matchedSched.media.poster,
          episodeNumber: matchedSched.episodeNumber,
          airingAt: matchedSched.airingAt,
          source: 'reminder',
          reminderKey: remKey,
        });
      } else if (matchedLive) {
        const uniq = `${matchedLive.media.id}-${matchedLive.episodeNumber}`;
        seenMediaEp.add(uniq);
        rows.push({
          key: `rem-${remKey}`,
          mediaId: matchedLive.media.id,
          title: matchedLive.media.title,
          poster: matchedLive.media.poster,
          episodeNumber: matchedLive.episodeNumber,
          airingAt: matchedLive.airingAt,
          source: 'reminder',
          reminderKey: remKey,
        });
      } else {
        const sep = remKey.lastIndexOf('-');
        const mediaId = sep > 0 ? remKey.slice(0, sep) : remKey;
        const epNum = sep > 0 ? parseInt(remKey.slice(sep + 1), 10) : undefined;
        const saved = savedTitleLookup[mediaId];
        rows.push({
          key: `rem-${remKey}`,
          mediaId,
          title: saved?.title || 'Scheduled Anime',
          poster: saved?.poster,
          episodeNumber: Number.isFinite(epNum) ? epNum : undefined,
          source: 'reminder',
          reminderKey: remKey,
        });
      }
    }

    // Add upcoming tracked My List / AniList / MAL / Continue Watching episodes airing in next 7 days
    for (const item of scheduleItems) {
      if (!trackedMediaIds.has(item.media.id)) continue;
      if (item.airingAt < nowSec - 1800) continue;
      const uniq = `${item.media.id}-${item.episodeNumber}`;
      if (seenMediaEp.has(uniq)) continue;
      seenMediaEp.add(uniq);
      rows.push({
        key: `tracked-${uniq}`,
        mediaId: item.media.id,
        title: item.media.title,
        poster: item.media.poster,
        episodeNumber: item.episodeNumber,
        airingAt: item.airingAt,
        source: 'tracked',
      });
    }

    for (const live of liveEpisodes) {
      if (!trackedMediaIds.has(live.media.id)) continue;
      if (live.airingAt < nowSec - 1800) continue;
      const uniq = `${live.media.id}-${live.episodeNumber}`;
      if (seenMediaEp.has(uniq)) continue;
      seenMediaEp.add(uniq);
      rows.push({
        key: `tracked-live-${uniq}`,
        mediaId: live.media.id,
        title: live.media.title,
        poster: live.media.poster,
        episodeNumber: live.episodeNumber,
        airingAt: live.airingAt,
        source: 'tracked',
      });
    }

    rows.sort((a, b) => (a.airingAt ?? Number.MAX_SAFE_INTEGER) - (b.airingAt ?? Number.MAX_SAFE_INTEGER));
    return rows;
  }, [scheduleReminderIds, scheduleItems, liveEpisodes, savedTitleLookup, trackedMediaIds]);

  const visibleInboxItems = useMemo(() => {
    if (activeTab === 'episodes') return episodeInboxItems;
    if (activeTab === 'reminders') return reminderInboxItems;
    return inbox;
  }, [activeTab, inbox, episodeInboxItems, reminderInboxItems]);

  const handleEnablePush = async () => {
    triggerHaptic('light');
    setIsEnablingPush(true);
    let perm = getNotificationPermissionState();
    if (perm === 'default') {
      perm = await requestBrowserNotificationPermission();
    }
    setPermission(perm);
    const res = await onEnableMobilePush();
    const updatedCap = await getWebPushCapabilityState();
    setPushCap(updatedCap);
    setIsEnablingPush(false);
    if (res.ok && res.subscribed) {
      onShowToast?.('Device notifications & background push active');
    } else if (perm === 'granted') {
      onShowToast?.('Browser notifications enabled');
    } else if (perm === 'denied') {
      onShowToast?.('Notifications blocked in browser settings');
    } else if (res.error) {
      onShowToast?.(res.error);
    }
  };

  const handleSendTest = async () => {
    triggerHaptic('light');
    const item: AppNotificationItem = {
      id: `test-${Date.now()}`,
      kind: 'test',
      title: 'BURG Notifications Ready',
      body: 'New episodes, airing reminders, and tracked drops appear right here.',
      createdAt: Date.now(),
      read: false,
    };
    onRecordTestNotification(item);

    let sentOs = false;
    let currentPerm = getNotificationPermissionState();
    if (currentPerm === 'default') {
      currentPerm = await requestBrowserNotificationPermission();
      setPermission(currentPerm);
    }
    if (currentPerm === 'granted') {
      sentOs = await dispatchSystemNotification({
        title: item.title,
        body: item.body,
        tag: 'burg-inbox-test',
      });
    }
    onShowToast?.(
      sentOs
        ? 'Test notification sent to inbox & device tray'
        : 'Test notification added to inbox'
    );
  };

  const pushStatusLabel =
    pushCap.subscribed && permission === 'granted'
      ? 'Background Push Active'
      : permission === 'granted'
        ? 'Device Alerts Enabled'
        : permission === 'denied'
          ? 'Blocked in Browser'
          : iosNeedsHomeScreen
            ? 'Install to Home Screen for Push'
            : 'In-App Inbox Active';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="BURG Notifications Center"
      className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-[460px] h-full bg-[#0b0c10] text-zinc-100 border-l border-white/[0.08] flex flex-col shadow-2xl">
        {/* Theme-Synced Header */}
        <div
          className="px-4 sm:px-5 pt-[max(1rem,env(safe-area-inset-top,0px))] pb-3.5 border-b border-white/[0.08] shrink-0"
          style={{
            background:
              'linear-gradient(180deg, rgba(var(--burg-accent-rgb, 244, 117, 33), 0.14) 0%, rgba(11, 12, 16, 0.96) 100%)',
          }}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border"
                style={{
                  backgroundColor: 'rgba(var(--burg-accent-rgb, 244, 117, 33), 0.16)',
                  borderColor: 'rgba(var(--burg-accent-rgb, 244, 117, 33), 0.38)',
                  color: 'var(--burg-accent, #f47521)',
                }}
              >
                <Bell className="w-5 h-5" strokeWidth={2.2} />
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-lg sm:text-xl font-extrabold tracking-tight text-white truncate">
                  Notifications
                </h2>
                <p className="text-xs text-zinc-400 tabular-nums truncate">
                  {unreadCount > 0 ? `${unreadCount} unread · ` : ''}
                  {inbox.length} {inbox.length === 1 ? 'alert' : 'alerts'} · {upcomingFeed.length} upcoming
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  onClose();
                  onOpenNotificationSettings();
                }}
                aria-label="Notification preferences"
                title="Notification Settings"
                className="app-press w-[44px] h-[44px] rounded-xl bg-[#14151c] hover:bg-[#1d1f28] border border-white/[0.08] flex items-center justify-center text-zinc-300 hover:text-white transition-colors cursor-pointer"
              >
                <Settings className="w-[18px] h-[18px]" />
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  onClose();
                }}
                aria-label="Close Notifications Center"
                className="app-press w-[44px] h-[44px] rounded-xl bg-[#14151c] hover:bg-[#1d1f28] border border-white/[0.08] flex items-center justify-center text-zinc-200 hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Filter Tabs */}
          <div
            role="tablist"
            aria-label="Notification categories"
            className="mt-3.5 grid grid-cols-4 gap-1.5 p-1 rounded-xl bg-[#111218] border border-white/[0.07]"
          >
            {(
              [
                { id: 'all', label: 'All', count: inbox.length },
                { id: 'episodes', label: 'Episodes', count: episodeInboxItems.length },
                { id: 'reminders', label: 'Alerts', count: reminderInboxItems.length },
                { id: 'upcoming', label: 'Upcoming', count: upcomingFeed.length },
              ] as const
            ).map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    triggerHaptic('light');
                    setActiveTab(tab.id);
                  }}
                  style={
                    active
                      ? {
                          backgroundColor: 'var(--burg-accent, #f47521)',
                          color: 'var(--burg-accent-fg, #000000)',
                        }
                      : undefined
                  }
                  className={`app-press min-h-[38px] px-2 rounded-lg text-[11px] sm:text-xs font-bold whitespace-nowrap transition-colors cursor-pointer tabular-nums flex items-center justify-center gap-1 ${
                    active
                      ? 'shadow-sm'
                      : 'text-zinc-400 hover:text-white hover:bg-white/[0.04]'
                  }`}
                >
                  <span className="truncate">{tab.label}</span>
                  {tab.count > 0 && (
                    <span className={active ? 'opacity-80' : 'text-zinc-500'}>
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Device Status & Quick Toolbar */}
        <div className="px-4 sm:px-5 py-2.5 border-b border-white/[0.06] bg-[#101116] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="min-w-0 flex items-center gap-2">
            {permission === 'denied' || (!newEpisodeAlertsEnabled && !liveAiringRemindersEnabled) ? (
              <BellOff className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            ) : (
              <BellRing
                className="w-3.5 h-3.5 shrink-0"
                style={{ color: 'var(--burg-accent, #f47521)' }}
              />
            )}
            <span className="text-[11px] font-medium text-zinc-300 truncate">
              {!newEpisodeAlertsEnabled && !liveAiringRemindersEnabled
                ? 'Alerts muted in Settings'
                : pushStatusLabel}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {(permission === 'default' ||
              (permission === 'granted' && pushCap.supported && !pushCap.subscribed)) && (
              <button
                type="button"
                disabled={isEnablingPush}
                onClick={() => void handleEnablePush()}
                style={{
                  backgroundColor: 'rgba(var(--burg-accent-rgb, 244, 117, 33), 0.16)',
                  borderColor: 'rgba(var(--burg-accent-rgb, 244, 117, 33), 0.36)',
                  color: 'var(--burg-accent, #f47521)',
                }}
                className="app-press min-h-[32px] px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
              >
                {isEnablingPush ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Bell className="w-3 h-3" />
                )}
                <span>Enable Push</span>
              </button>
            )}

            {activeTab !== 'upcoming' && inbox.length > 0 && (
              <>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      onMarkAllRead();
                    }}
                    className="app-press min-h-[32px] px-2.5 rounded-lg bg-[#161820] hover:bg-[#1e212b] border border-white/[0.08] text-[11px] font-semibold text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <CheckCheck className="w-3 h-3 text-emerald-400" />
                    <span>Mark read</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    onClearAll();
                  }}
                  aria-label="Clear all notifications"
                  className="app-press min-h-[32px] px-2.5 rounded-lg bg-[#161820] hover:bg-[#1e212b] border border-white/[0.08] text-[11px] font-semibold text-zinc-400 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Clear</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-2.5 [-webkit-overflow-scrolling:touch]">
          {activeTab === 'upcoming' ? (
            upcomingFeed.length === 0 ? (
              <div className="rounded-2xl bg-[#121318] border border-white/[0.07] p-8 text-center space-y-3">
                <CalendarClock
                  className="w-8 h-8 mx-auto"
                  style={{ color: 'var(--burg-accent, #f47521)' }}
                />
                <div className="space-y-1">
                  <p className="text-sm font-bold text-white">No upcoming episode alerts yet</p>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    Add anime to My List or tap the bell on any show in Schedule to track upcoming episode drops.
                  </p>
                </div>
              </div>
            ) : (
              upcomingFeed.map((entry) => (
                <div
                  key={entry.key}
                  className="rounded-2xl bg-[#121318] border border-white/[0.07] p-3 flex items-center gap-3 transition-colors hover:border-white/[0.14]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      onClose();
                      onOpenMedia(entry.mediaId);
                    }}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className="w-12 h-16 rounded-lg overflow-hidden bg-[#1a1c24] border border-white/[0.08] shrink-0">
                      {entry.poster ? (
                        <MediaImage
                          src={entry.poster}
                          alt={entry.title}
                          fallbackTitle={entry.title}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-zinc-500">
                          <Clock className="w-4 h-4" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-white truncate">{entry.title}</p>
                      <p className="text-xs text-zinc-400 mt-0.5 truncate tabular-nums">
                        {entry.source === 'reminder' ? 'Scheduled Reminder' : 'My List Tracked'}
                        {entry.episodeNumber ? ` · Ep ${entry.episodeNumber}` : ''}
                      </p>
                      <p
                        className="text-xs font-semibold mt-1 truncate tabular-nums"
                        style={{ color: 'var(--burg-accent, #f47521)' }}
                      >
                        {entry.airingAt ? formatUpcomingTime(entry.airingAt) : 'Scheduled'}
                      </p>
                    </div>
                  </button>

                  {entry.reminderKey ? (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light');
                        onRemoveReminder(entry.reminderKey!);
                      }}
                      className="app-press min-h-[36px] px-2.5 rounded-lg bg-[#1a1c24] hover:bg-[#242733] border border-white/[0.08] text-xs font-semibold text-zinc-300 hover:text-white shrink-0 cursor-pointer"
                    >
                      Remove
                    </button>
                  ) : (
                    <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
                  )}
                </div>
              ))
            )
          ) : visibleInboxItems.length === 0 ? (
            <div className="rounded-2xl bg-[#121318] border border-white/[0.07] p-8 text-center space-y-3.5">
              <div
                className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center border"
                style={{
                  backgroundColor: 'rgba(var(--burg-accent-rgb, 244, 117, 33), 0.14)',
                  borderColor: 'rgba(var(--burg-accent-rgb, 244, 117, 33), 0.32)',
                  color: 'var(--burg-accent, #f47521)',
                }}
              >
                <Radio className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-bold text-white">
                  {activeTab === 'all'
                    ? 'You are all caught up'
                    : activeTab === 'episodes'
                      ? 'No new episode alerts yet'
                      : 'No reminder alerts yet'}
                </p>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  {upcomingFeed.length > 0
                    ? `You have ${upcomingFeed.length} upcoming tracked or scheduled releases waiting in Upcoming.`
                    : 'Episode drops for My List, Continue Watching, and Schedule reminders will appear here.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleSendTest()}
                  style={{
                    backgroundColor: 'var(--burg-accent, #f47521)',
                    color: 'var(--burg-accent-fg, #000000)',
                  }}
                  className="app-press min-h-[42px] px-4 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Send Test Alert</span>
                </button>
                {upcomingFeed.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setActiveTab('upcoming');
                    }}
                    className="app-press min-h-[42px] px-4 rounded-xl bg-[#1a1c24] hover:bg-[#232632] border border-white/[0.1] text-xs font-semibold text-white cursor-pointer"
                  >
                    View Upcoming ({upcomingFeed.length})
                  </button>
                )}
              </div>
            </div>
          ) : (
            visibleInboxItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  onMarkItemRead(item.id);
                  if (item.mediaId) {
                    onClose();
                    onOpenMedia(item.mediaId);
                  }
                }}
                style={
                  !item.read
                    ? {
                        borderColor: 'rgba(var(--burg-accent-rgb, 244, 117, 33), 0.4)',
                        backgroundColor: 'rgba(var(--burg-accent-rgb, 244, 117, 33), 0.08)',
                      }
                    : undefined
                }
                className={`app-row-press w-full text-left rounded-2xl border p-3 flex items-start gap-3 transition-colors cursor-pointer ${
                  item.read
                    ? 'bg-[#121318] border-white/[0.07] hover:bg-[#171922]'
                    : 'hover:brightness-110'
                }`}
              >
                <div className="w-12 h-16 rounded-lg overflow-hidden bg-[#1a1c24] border border-white/[0.08] shrink-0">
                  {item.poster ? (
                    <MediaImage
                      src={item.poster}
                      alt={item.title}
                      fallbackTitle={item.title}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div
                      className="w-full h-full flex items-center justify-center"
                      style={{ color: 'var(--burg-accent, #f47521)' }}
                    >
                      <Bell className="w-4 h-4" />
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="text-[11px] font-semibold truncate tabular-nums"
                      style={{
                        color: !item.read ? 'var(--burg-accent, #f47521)' : '#a1a1aa',
                      }}
                    >
                      {getNotificationKindLabel(item.kind)} · {formatRelativeTime(item.createdAt)}
                    </span>
                    {!item.read && (
                      <span
                        aria-label="Unread"
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: 'var(--burg-accent, #f47521)' }}
                      />
                    )}
                  </div>

                  <p className="text-sm font-bold text-white leading-snug line-clamp-2">
                    {item.title}
                  </p>
                  <p className="text-xs text-zinc-400 leading-relaxed line-clamp-2">
                    {item.body}
                  </p>
                </div>
              </button>
            ))
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-4 sm:px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] border-t border-white/[0.08] bg-[#0e0f14] flex items-center justify-between gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleSendTest()}
            className="app-press min-h-[44px] px-3.5 rounded-xl bg-[#161820] hover:bg-[#1e212b] border border-white/[0.08] text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles
              className="w-3.5 h-3.5"
              style={{ color: 'var(--burg-accent, #f47521)' }}
            />
            <span>Test Alert</span>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              onClose();
              onOpenNotificationSettings();
            }}
            style={{
              backgroundColor: 'rgba(var(--burg-accent-rgb, 244, 117, 33), 0.14)',
              borderColor: 'rgba(var(--burg-accent-rgb, 244, 117, 33), 0.34)',
              color: 'var(--burg-accent, #f47521)',
            }}
            className="app-press min-h-[44px] px-4 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Manage Preferences</span>
          </button>
        </div>
      </div>
    </div>
  );
}
