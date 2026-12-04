import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, Check, ChevronRight, Lock, X } from 'lucide-react';
import { isBackRemoteKey } from '@/src/utils/tvNavigation';
import {
  DOH_OPTIONS,
  LANGUAGE_OPTIONS,
  PRIORITY_OPTIONS,
  SERVER_SETTINGS_EVENT,
  changeServer,
  getDnsOverHttpsProvider,
  getEnabledServerIds,
  getManualServerOrder,
  getPreferredServerLanguages,
  getSelectedServerId,
  getServerPriority,
  getServersList,
  setDnsOverHttpsProvider,
  setEnabledServerIds,
  setManualServerOrder,
  setPreferredServerLanguages,
  setSelectedServerId,
  setServerPriority,
  type DohProviderId,
  type PreferredServerLanguages,
  type ServerConfig,
  type ServerId,
  type ServerPriorityMode,
} from '@/src/services/servers.js';

import type { AppSettings } from '@/src/types';

interface ServersSettingsViewProps {
  preferredServer?: AppSettings['preferredServer'];
  isDeveloperAdmin?: boolean;
  onChangePreferredServer?: (mode: AppSettings['preferredServer']) => void;
  onBack: () => void;
}

type ServersBottomSheet = 'enabled' | 'priority' | 'languages' | 'doh' | 'cdn' | null;

const PREFERRED_CDN_OPTIONS: {
  id: AppSettings['preferredServer'];
  description: string;
}[] = [
  {
    id: 'Primary (AniList CDN)',
    description: 'Prefer primary direct HD app streams first',
  },
  {
    id: 'Fast Edge',
    description: 'Prioritize low-latency Fast-tagged streaming nodes',
  },
  {
    id: 'Backup Mirror',
    description: 'Prefer secondary mirror servers first',
  },
];

export function ServersSettingsView({
  preferredServer = 'Primary (AniList CDN)',
  isDeveloperAdmin = false,
  onChangePreferredServer,
  onBack,
}: ServersSettingsViewProps) {
  const [serverList, setServerList] = useState<ServerConfig[]>(() => getServersList());
  const [enabledIds, setEnabledIds] = useState<ServerId[]>(() => getEnabledServerIds());
  const [serverPriority, setPriorityState] = useState<ServerPriorityMode>(() =>
    getServerPriority()
  );
  const [manualOrder, setManualOrderState] = useState<ServerId[]>(() =>
    getManualServerOrder()
  );
  const [preferredLangs, setPreferredLangsState] = useState<PreferredServerLanguages>(() =>
    getPreferredServerLanguages()
  );
  const [dohId, setDohId] = useState<DohProviderId>(() => getDnsOverHttpsProvider());
  const [selectedServerId, setSelectedServerState] = useState<ServerId>(() =>
    getSelectedServerId()
  );
  const [activeSheet, setActiveSheet] = useState<ServersBottomSheet>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const syncState = () => {
      setServerList(getServersList());
      setEnabledIds(getEnabledServerIds());
      setManualOrderState(getManualServerOrder());
      setSelectedServerState(getSelectedServerId());
    };
    window.addEventListener(SERVER_SETTINGS_EVENT, syncState);
    return () => {
      window.removeEventListener(SERVER_SETTINGS_EVENT, syncState);
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isBackRemoteKey(e)) {
        e.preventDefault();
        e.stopPropagation();
        if (activeSheet) {
          setActiveSheet(null);
        } else {
          onBack();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [activeSheet, onBack]);

  const showNotice = (msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
    }, 3200);
  };

  const handleToggleServer = (id: ServerId) => {
    const isOn = enabledIds.includes(id);
    if (isOn) {
      if (enabledIds.length <= 1) {
        showNotice('At least one server must stay on');
        return;
      }
      const next = setEnabledServerIds(enabledIds.filter((item) => item !== id));
      setEnabledIds(next);
    } else {
      const next = setEnabledServerIds([...enabledIds, id]);
      setEnabledIds(next);
    }
  };

  const handleSelectPriority = (mode: ServerPriorityMode) => {
    setServerPriority(mode);
    setPriorityState(mode);
  };

  const orderedManualServers = useMemo(() => {
    const enabledSet = new Set(enabledIds);
    const rank = new Map(manualOrder.map((id, idx) => [id, idx]));
    return serverList
      .filter((s) => enabledSet.has(s.id))
      .sort(
        (a, b) =>
          (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
          (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER)
      );
  }, [serverList, enabledIds, manualOrder]);

  const handleMoveManualServer = (serverId: ServerId, direction: -1 | 1) => {
    const visibleIds = orderedManualServers.map((s) => s.id);
    const idx = visibleIds.indexOf(serverId);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= visibleIds.length) return;

    const reorderedVisible = [...visibleIds];
    const [moved] = reorderedVisible.splice(idx, 1);
    reorderedVisible.splice(targetIdx, 0, moved);

    const disabledIds = manualOrder.filter((id) => !visibleIds.includes(id));
    const nextFull = setManualServerOrder([...reorderedVisible, ...disabledIds]);
    setManualOrderState(nextFull);
  };

  const handleSelectLanguages = (lang: PreferredServerLanguages) => {
    setPreferredServerLanguages(lang);
    setPreferredLangsState(lang);
  };

  const handleSelectDoh = (provider: DohProviderId) => {
    setDnsOverHttpsProvider(provider);
    setDohId(provider);
    showNotice('DNS setting saved, will apply on next episode');
  };

  const enabledRightLabel =
    serverList.length === 0
      ? '0 servers'
      : enabledIds.length === serverList.length
        ? `All ${serverList.length}`
        : `${enabledIds.length} of ${serverList.length}`;

  const activeDohLabel =
    DOH_OPTIONS.find((opt) => opt.id === dohId)?.label ?? 'Automatic';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Servers settings"
      data-tv-handles-back="true"
      className="fixed inset-0 z-[100] bg-[#09090b] text-white overflow-y-auto"
    >
      <div className="w-full max-w-[430px] md:max-w-2xl mx-auto min-h-full bg-[#09090b] px-4 pt-5 pb-24 flex flex-col">
        {/* Header */}
        <header className="flex items-center gap-2.5 pb-4">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to settings"
            className="w-9 h-9 rounded-full bg-[#141519] border border-zinc-800 hover:bg-[#1c1e24] flex items-center justify-center text-white shrink-0 cursor-pointer transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <h1 className="text-[22px] font-extrabold tracking-tight text-white leading-none">
              BURG Playback Servers
            </h1>
            <p className="text-[11.5px] text-zinc-400 mt-1">
              Built-in streaming nodes synced with the player
            </p>
          </div>
        </header>

        {/* Synced Server Picker (#settingServers) */}
        {serverList.length > 0 && (
          <div className="bg-[#141519] border border-zinc-800/80 rounded-[14px] p-3.5 mb-2.5">
            <h3 className="text-[13.5px] font-semibold text-white leading-snug">
              Active Server
            </h3>
            <p className="text-[11.5px] text-zinc-400 mt-0.5">
              Selected server applies automatically inside the BURG player
            </p>
            <div id="settingServers" className="flex flex-wrap gap-2 mt-2.5">
              {serverList.map((srv) => {
                const isActive = srv.id === selectedServerId;
                return (
                  <button
                    key={srv.id}
                    type="button"
                    onClick={() => {
                      if (!enabledIds.includes(srv.id)) {
                        const nextEnabled = setEnabledServerIds([...enabledIds, srv.id]);
                        setEnabledIds(nextEnabled);
                      }
                      changeServer(srv.id);
                      const nextId = getSelectedServerId();
                      setSelectedServerState(nextId);
                      showNotice(`Active server: ${srv.name}`);
                    }}
                    className={`min-h-[36px] max-w-full px-3.5 py-1.5 rounded-full text-[12px] font-semibold cursor-pointer transition-colors truncate ${
                      isActive
                        ? 'bg-[#f47521] text-black font-bold border border-[#f47521]'
                        : 'bg-[#1c1e24] text-zinc-200 border border-zinc-800 hover:border-zinc-600 hover:text-white'
                    }`}
                  >
                    {srv.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Streaming Nodes Notice */}
        <div className="bg-[#141519] border border-zinc-800/80 rounded-[14px] p-3 mb-2.5 flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-full bg-[#1c1e24] flex items-center justify-center text-[#f47521] shrink-0">
            <Lock className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <p className="text-[13px] font-semibold text-white leading-snug">
              {isDeveloperAdmin ? 'Managed by BURG Developer' : 'BURG Playback Nodes'}
            </p>
            <p className="text-[11.5px] text-zinc-400 mt-0.5 leading-snug">
              {isDeveloperAdmin
                ? 'Add or remove playback nodes anytime from Settings → Admin Panel.'
                : 'Choose and prioritize your preferred built-in streaming servers below.'}
            </p>
          </div>
        </div>

        {/* 4 Settings Cards */}
        <div className="space-y-2">
          {/* Card 1: Enabled servers */}
          <button
            type="button"
            onClick={() => setActiveSheet('enabled')}
            className="w-full bg-[#1A1A1A] hover:bg-[#222222] active:scale-[0.99] rounded-[14px] p-3 flex items-center justify-between gap-2.5 text-left transition-[background-color,transform] cursor-pointer"
          >
            <div className="min-w-0">
              <p className="text-[14px] font-semibold text-white leading-snug">
                Enabled servers
              </p>
              <p className="text-[11.5px] text-[#8A8A8A] mt-0.5 leading-snug">
                Servers switched off are never tried
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[#8A8A8A] whitespace-nowrap shrink-0">
              <span>{enabledRightLabel}</span>
              <ChevronRight className="w-3.5 h-3.5 text-[#8A8A8A]" />
            </span>
          </button>

          {/* Card 2: Server priority */}
          <button
            type="button"
            onClick={() => setActiveSheet('priority')}
            className="w-full bg-[#1A1A1A] hover:bg-[#222222] active:scale-[0.99] rounded-[14px] p-3 flex items-center justify-between gap-2.5 text-left transition-[background-color,transform] cursor-pointer"
          >
            <div className="min-w-0">
              <p className="text-[14px] font-semibold text-white leading-snug">
                Server priority
              </p>
              <p className="text-[11.5px] text-[#8A8A8A] mt-0.5 leading-snug">
                The order sources are tried in
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[#8A8A8A] whitespace-nowrap shrink-0">
              <span>{serverPriority}</span>
              <ChevronRight className="w-3.5 h-3.5 text-[#8A8A8A]" />
            </span>
          </button>

          {/* Card 3: Preferred server languages */}
          <button
            type="button"
            onClick={() => setActiveSheet('languages')}
            className="w-full bg-[#1A1A1A] hover:bg-[#222222] active:scale-[0.99] rounded-[14px] p-3 flex items-center justify-between gap-2.5 text-left transition-[background-color,transform] cursor-pointer"
          >
            <div className="min-w-0">
              <p className="text-[14px] font-semibold text-white leading-snug">
                Preferred server languages
              </p>
              <p className="text-[11.5px] text-[#8A8A8A] mt-0.5 leading-snug">
                Limits the language tags and filters in the server picker
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[#8A8A8A] whitespace-nowrap shrink-0">
              <span>{preferredLangs}</span>
              <ChevronRight className="w-3.5 h-3.5 text-[#8A8A8A]" />
            </span>
          </button>

          {/* Card 4: DNS over HTTPS */}
          <button
            type="button"
            onClick={() => setActiveSheet('doh')}
            className="w-full bg-[#1A1A1A] hover:bg-[#222222] active:scale-[0.99] rounded-[14px] p-3 flex items-center justify-between gap-2.5 text-left transition-[background-color,transform] cursor-pointer"
          >
            <div className="min-w-0">
              <p className="text-[14px] font-semibold text-white leading-snug">
                DNS over HTTPS
              </p>
              <p className="text-[11.5px] text-[#8A8A8A] mt-0.5 leading-snug">
                Useful when your provider blocks a source&apos;s address
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[#8A8A8A] whitespace-nowrap shrink-0">
              <span>{activeDohLabel}</span>
              <ChevronRight className="w-3.5 h-3.5 text-[#8A8A8A]" />
            </span>
          </button>

          {/* Card 5: CDN / Route Preference */}
          <button
            type="button"
            onClick={() => setActiveSheet('cdn')}
            className="w-full bg-[#1A1A1A] hover:bg-[#222222] active:scale-[0.99] rounded-[14px] p-3 flex items-center justify-between gap-2.5 text-left transition-[background-color,transform] cursor-pointer"
          >
            <div className="min-w-0">
              <p className="text-[14px] font-semibold text-white leading-snug">
                Default CDN route
              </p>
              <p className="text-[11.5px] text-[#8A8A8A] mt-0.5 leading-snug">
                Preferred server routing profile for automatic mode
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[#8A8A8A] whitespace-nowrap shrink-0 max-w-[140px]">
              <span className="truncate">{preferredServer}</span>
              <ChevronRight className="w-3.5 h-3.5 text-[#8A8A8A] shrink-0" />
            </span>
          </button>
        </div>
      </div>

      {/* Feedback Toast */}
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-8 left-1/2 -translate-x-1/2 z-[130] px-4 py-2.5 rounded-full bg-[#242424] border border-white/15 text-xs font-semibold text-white shadow-2xl whitespace-nowrap"
        >
          {toastMsg}
        </div>
      )}

      {/* PAGE 2: ENABLED SERVERS BOTTOM SHEET */}
      {activeSheet === 'enabled' && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveSheet(null);
          }}
          className="fixed inset-0 z-[110] max-w-[430px] mx-auto bg-black/75 flex items-end justify-center"
        >
          <div className="w-full max-h-[90dvh] bg-[#121212] border-t border-white/10 rounded-t-[24px] flex flex-col overflow-hidden text-white">
            <div className="px-5 pt-3 pb-3 border-b border-white/10 shrink-0">
              <div className="w-9 h-1 rounded-full bg-[#3A3A3A] mx-auto mb-3" />
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#8A8A8A] block">
                    SERVERS
                  </span>
                  <h2 className="text-[22px] font-extrabold text-white leading-tight mt-0.5">
                    Enabled servers
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSheet(null)}
                  aria-label="Close"
                  className="w-8 h-8 rounded-full bg-[#1F1F1F] hover:bg-[#2A2A2A] flex items-center justify-center text-white cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-[13px] font-semibold text-white mt-3 tabular-nums">
                {enabledIds.length} of {serverList.length} on
              </p>
              <p className="text-[13px] text-[#8A8A8A] mt-1 leading-relaxed">
                A server that is off is never asked for episodes and never offered in the
                player. At least one has to stay on.
              </p>
            </div>

            <div className="flex-1 overflow-y-auto [-webkit-overflow-scrolling:touch] px-5 divide-y divide-white/[0.06]">
              {serverList.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <p className="text-sm font-semibold text-white">No servers available.</p>
                  <p className="text-xs text-[#8A8A8A]">
                    {isDeveloperAdmin
                      ? 'Add a server in Settings → Admin Panel.'
                      : 'No playback servers are currently enabled.'}
                  </p>
                </div>
              ) : (
                serverList.map((srv) => {
                  const checked = enabledIds.includes(srv.id);
                  return (
                    <button
                      key={srv.id}
                      type="button"
                      role="checkbox"
                      aria-checked={checked}
                      onClick={() => handleToggleServer(srv.id)}
                      className="w-full py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-white/[0.02] transition-colors"
                    >
                      <span className="text-[13.5px] font-medium text-white truncate">
                        {srv.name}{' '}
                        <span className="text-[11px] text-zinc-400 font-normal">
                          · {(srv.languages && srv.languages.length > 0 ? srv.languages : ['Sub', 'Dub']).join(' / ')}
                        </span>
                      </span>
                      <div className="flex items-center gap-3 shrink-0">
                        {srv.tag === 'Fast' && (
                          <span className="text-[12px] font-medium text-[#f47521]">
                            Fast
                          </span>
                        )}
                        <span
                          className={`w-[22px] h-[22px] rounded-[6px] flex items-center justify-center transition-colors ${
                            checked
                              ? 'bg-[#f47521] text-black'
                              : 'bg-transparent border-2 border-[#555555]'
                          }`}
                        >
                          {checked && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <div className="px-5 py-4 border-t border-white/10 bg-[#121212] shrink-0">
              <button
                type="button"
                onClick={() => setActiveSheet(null)}
                className="w-full py-3.5 rounded-full bg-white hover:bg-zinc-200 active:scale-[0.99] text-black text-sm font-bold cursor-pointer transition-[background-color,transform]"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PAGE 3: DNS OVER HTTPS BOTTOM SHEET */}
      {activeSheet === 'doh' && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveSheet(null);
          }}
          className="fixed inset-0 z-[110] max-w-[430px] mx-auto bg-black/75 flex items-end justify-center"
        >
          <div className="w-full max-h-[88dvh] bg-[#121212] border-t border-white/10 rounded-t-[24px] flex flex-col overflow-hidden text-white">
            <div className="px-5 pt-3 pb-3 border-b border-white/10 shrink-0">
              <div className="w-9 h-1 rounded-full bg-[#3A3A3A] mx-auto mb-3" />
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-[20px] font-extrabold text-white">DNS over HTTPS</h2>
                <button
                  type="button"
                  onClick={() => setActiveSheet(null)}
                  aria-label="Close"
                  className="w-8 h-8 rounded-full bg-[#1F1F1F] hover:bg-[#2A2A2A] flex items-center justify-center text-white cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-[13px] text-[#8A8A8A] mt-2 leading-relaxed">
                Useful when your provider blocks a source&apos;s address. Your selected
                provider is sent with every stream request on the backend.
              </p>
            </div>

            <div className="flex-1 overflow-y-auto [-webkit-overflow-scrolling:touch] px-5 divide-y divide-white/[0.06]">
              {DOH_OPTIONS.map((opt) => {
                const selected = dohId === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => handleSelectDoh(opt.id)}
                    className="w-full py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-white/[0.02]"
                  >
                    <div className="min-w-0">
                      <p className="text-[13.5px] font-semibold text-white">{opt.label}</p>
                      <p className="text-[11.5px] text-[#8A8A8A] mt-0.5 leading-snug">
                        {opt.description}
                      </p>
                    </div>
                    <span
                      className={`w-[22px] h-[22px] rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
                        selected ? 'border-white' : 'border-[#555555]'
                      }`}
                    >
                      {selected && <span className="w-2.5 h-2.5 rounded-full bg-white" />}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="px-5 py-4 border-t border-white/10 bg-[#121212] shrink-0">
              <button
                type="button"
                onClick={() => setActiveSheet(null)}
                className="w-full py-3.5 rounded-full bg-[#1F1F1F] hover:bg-[#2A2A2A] text-white text-sm font-bold cursor-pointer transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SERVER PRIORITY BOTTOM SHEET */}
      {activeSheet === 'priority' && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveSheet(null);
          }}
          className="fixed inset-0 z-[110] max-w-[430px] mx-auto bg-black/75 flex items-end justify-center"
        >
          <div className="w-full max-h-[88dvh] bg-[#121212] border-t border-white/10 rounded-t-[24px] flex flex-col overflow-hidden text-white">
            <div className="px-5 pt-3 pb-3 border-b border-white/10 shrink-0">
              <div className="w-9 h-1 rounded-full bg-[#3A3A3A] mx-auto mb-3" />
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-[20px] font-extrabold text-white">Server priority</h2>
                <button
                  type="button"
                  onClick={() => setActiveSheet(null)}
                  aria-label="Close"
                  className="w-8 h-8 rounded-full bg-[#1F1F1F] hover:bg-[#2A2A2A] flex items-center justify-center text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-[13px] text-[#8A8A8A] mt-2 leading-relaxed">
                Choose the order enabled sources are tried in when loading an episode.
              </p>
            </div>

            <div className="px-5 divide-y divide-white/[0.06] shrink-0">
              {PRIORITY_OPTIONS.map((opt) => {
                const selected = serverPriority === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => handleSelectPriority(opt.id)}
                    className="w-full py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-white/[0.02]"
                  >
                    <div className="min-w-0">
                      <p className="text-[13.5px] font-semibold text-white">{opt.label}</p>
                      <p className="text-[11.5px] text-[#8A8A8A] mt-0.5 leading-snug">
                        {opt.description}
                      </p>
                    </div>
                    <span
                      className={`w-[20px] h-[20px] rounded-full border-2 flex items-center justify-center shrink-0 ${
                        selected ? 'border-white' : 'border-[#555555]'
                      }`}
                    >
                      {selected && <span className="w-2.5 h-2.5 rounded-full bg-white" />}
                    </span>
                  </button>
                );
              })}
            </div>

            {serverPriority === 'Manual' && (
              <div className="flex-1 overflow-y-auto [-webkit-overflow-scrolling:touch] px-5 pt-2 pb-2 border-t border-white/10">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#8A8A8A] py-2">
                  Manual Try Order ({orderedManualServers.length} enabled)
                </p>
                <div className="divide-y divide-white/[0.06]">
                  {orderedManualServers.length === 0 ? (
                    <p className="py-6 text-center text-xs text-[#8A8A8A]">
                      {isDeveloperAdmin
                        ? 'No servers available. Add a server in Settings → Admin Panel.'
                        : 'No playback servers currently enabled.'}
                    </p>
                  ) : (
                    orderedManualServers.map((srv, idx) => (
                      <div
                        key={srv.id}
                        className="py-2 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex items-center gap-2.5">
                          <span className="text-xs font-mono text-[#8A8A8A] w-5 tabular-nums">
                            {idx + 1}.
                          </span>
                          <span className="text-xs font-medium text-white truncate">
                            {srv.name}{' '}
                            <span className="text-[11px] text-zinc-400 font-normal">
                              · {(srv.languages && srv.languages.length > 0 ? srv.languages : ['Sub', 'Dub']).join(' / ')}
                            </span>
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => handleMoveManualServer(srv.id, -1)}
                            aria-label={`Move ${srv.name} up`}
                            className="w-8 h-8 rounded-lg bg-[#1F1F1F] hover:bg-[#2A2A2A] disabled:opacity-30 flex items-center justify-center text-white cursor-pointer"
                          >
                            <ArrowUp className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === orderedManualServers.length - 1}
                            onClick={() => handleMoveManualServer(srv.id, 1)}
                            aria-label={`Move ${srv.name} down`}
                            className="w-8 h-8 rounded-lg bg-[#1F1F1F] hover:bg-[#2A2A2A] disabled:opacity-30 flex items-center justify-center text-white cursor-pointer"
                          >
                            <ArrowDown className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            <div className="px-5 py-4 border-t border-white/10 shrink-0">
              <button
                type="button"
                onClick={() => setActiveSheet(null)}
                className="w-full py-3.5 rounded-full bg-[#1F1F1F] hover:bg-[#2A2A2A] text-white text-sm font-bold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PREFERRED SERVER LANGUAGES BOTTOM SHEET */}
      {activeSheet === 'languages' && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveSheet(null);
          }}
          className="fixed inset-0 z-[110] max-w-[430px] mx-auto bg-black/75 flex items-end justify-center"
        >
          <div className="w-full bg-[#121212] border-t border-white/10 rounded-t-[24px] flex flex-col overflow-hidden text-white">
            <div className="px-5 pt-3 pb-3 border-b border-white/10">
              <div className="w-9 h-1 rounded-full bg-[#3A3A3A] mx-auto mb-3" />
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-[20px] font-extrabold text-white">
                  Preferred server languages
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveSheet(null)}
                  aria-label="Close"
                  className="w-8 h-8 rounded-full bg-[#1F1F1F] hover:bg-[#2A2A2A] flex items-center justify-center text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-[13px] text-[#8A8A8A] mt-2 leading-relaxed">
                Limits the language tags and filters offered inside the player server picker.
              </p>
            </div>

            <div className="px-5 divide-y divide-white/[0.06]">
              {LANGUAGE_OPTIONS.map((opt) => {
                const selected = preferredLangs === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => handleSelectLanguages(opt.id)}
                    className="w-full py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-white/[0.02]"
                  >
                    <div className="min-w-0">
                      <p className="text-[13.5px] font-semibold text-white">{opt.label}</p>
                      <p className="text-[11.5px] text-[#8A8A8A] mt-0.5 leading-snug">
                        {opt.description}
                      </p>
                    </div>
                    <span
                      className={`w-[22px] h-[22px] rounded-full border-2 flex items-center justify-center shrink-0 ${
                        selected ? 'border-white' : 'border-[#555555]'
                      }`}
                    >
                      {selected && <span className="w-2.5 h-2.5 rounded-full bg-white" />}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="px-5 py-4 border-t border-white/10">
              <button
                type="button"
                onClick={() => setActiveSheet(null)}
                className="w-full py-3.5 rounded-full bg-[#1F1F1F] hover:bg-[#2A2A2A] text-white text-sm font-bold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DEFAULT CDN ROUTE BOTTOM SHEET */}
      {activeSheet === 'cdn' && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveSheet(null);
          }}
          className="fixed inset-0 z-[110] max-w-[430px] mx-auto bg-black/75 flex items-end justify-center"
        >
          <div className="w-full bg-[#121212] border-t border-white/10 rounded-t-[24px] flex flex-col overflow-hidden text-white">
            <div className="px-5 pt-3 pb-3 border-b border-white/10">
              <div className="w-9 h-1 rounded-full bg-[#3A3A3A] mx-auto mb-3" />
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-[20px] font-extrabold text-white">Default CDN route</h2>
                <button
                  type="button"
                  onClick={() => setActiveSheet(null)}
                  aria-label="Close"
                  className="w-8 h-8 rounded-full bg-[#1F1F1F] hover:bg-[#2A2A2A] flex items-center justify-center text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-[13px] text-[#8A8A8A] mt-2 leading-relaxed">
                Applies when Server priority is set to Automatic.
              </p>
            </div>

            <div className="px-5 divide-y divide-white/[0.06]">
              {PREFERRED_CDN_OPTIONS.map((opt) => {
                const selected = preferredServer === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => {
                      onChangePreferredServer?.(opt.id);
                      showNotice(`Default route: ${opt.id}`);
                    }}
                    className="w-full py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-white/[0.02]"
                  >
                    <div className="min-w-0">
                      <p className="text-[13.5px] font-semibold text-white">{opt.id}</p>
                      <p className="text-[11.5px] text-[#8A8A8A] mt-0.5 leading-snug">
                        {opt.description}
                      </p>
                    </div>
                    <span
                      className={`w-[22px] h-[22px] rounded-full border-2 flex items-center justify-center shrink-0 ${
                        selected ? 'border-white' : 'border-[#555555]'
                      }`}
                    >
                      {selected && <span className="w-2.5 h-2.5 rounded-full bg-white" />}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="px-5 py-4 border-t border-white/10">
              <button
                type="button"
                onClick={() => setActiveSheet(null)}
                className="w-full py-3.5 rounded-full bg-[#1F1F1F] hover:bg-[#2A2A2A] text-white text-sm font-bold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
