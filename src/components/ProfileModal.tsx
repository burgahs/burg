import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  Edit3,
  Heart,
  Loader2,
  LogOut,
  Monitor,
  Plus,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { processGalleryAvatarFile } from '@/src/utils/avatarImage';
import type {
  AniListViewerAccount,
  GoogleUserAccount,
  MalViewerAccount,
  ProfileWatchData,
  ViewerProfile,
} from '@/src/types';

interface ProfileModalProps {
  profiles: ViewerProfile[];
  activeProfile: ViewerProfile;
  profileDataById: Record<string, ProfileWatchData>;
  googleUser: GoogleUserAccount | null;
  isSigningInGoogle?: boolean;
  aniListAccount: AniListViewerAccount | null;
  malAccount: MalViewerAccount | null;
  myListCount: number;
  continueCount: number;
  watchedCount: number;
  onSelectProfile: (profileId: string) => void;
  onRenameProfile: (profileId: string, newName: string) => void;
  onUpdateProfileAvatar: (profileId: string, avatarDataUrl: string | null) => void;
  onAddProfile: (name: string) => void;
  onUpdateQuality: (quality: '1080p' | '720p' | 'Auto') => void;
  onToggleAutoplay: () => void;
  onGoogleSignIn: () => void;
  onGoogleSignOut: () => void;
  onOpenAniListLogin: () => void;
  onDisconnectAniList: () => void;
  onOpenMalLogin: () => void;
  onDisconnectMal: () => void;
  onOpenSettings: () => void;
  onOpenDonation?: () => void;
  onClose: () => void;
  onBackToHome?: () => void;
}

function GoogleLogoIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

export function ProfileModal({
  profiles,
  activeProfile,
  profileDataById,
  googleUser,
  isSigningInGoogle = false,
  aniListAccount,
  malAccount,
  myListCount,
  continueCount,
  watchedCount,
  onSelectProfile,
  onRenameProfile,
  onUpdateProfileAvatar,
  onAddProfile,
  onUpdateQuality,
  onToggleAutoplay,
  onGoogleSignIn,
  onGoogleSignOut,
  onOpenAniListLogin,
  onDisconnectAniList,
  onOpenMalLogin,
  onDisconnectMal,
  onOpenSettings,
  onOpenDonation,
  onClose,
  onBackToHome,
}: ProfileModalProps) {
  const [tvCode, setTvCode] = useState<number | null>(null);
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [editNameValue, setEditNameValue] = useState('');
  const [isAddingProfile, setIsAddingProfile] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');
  const [processingAvatarProfileId, setProcessingAvatarProfileId] = useState<string | null>(null);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const avatarTargetProfileIdRef = useRef<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingProfileId) {
          setEditingProfileId(null);
          return;
        }
        if (isAddingProfile) {
          setIsAddingProfile(false);
          return;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, editingProfileId, isAddingProfile]);

  const handleStartRename = (p: ViewerProfile) => {
    setIsAddingProfile(false);
    setEditingProfileId(p.id);
    setEditNameValue(p.name);
  };

  const handleCommitRename = (e: FormEvent, profileId: string) => {
    e.preventDefault();
    const cleaned = editNameValue.trim();
    if (!cleaned) return;
    onRenameProfile(profileId, cleaned);
    setEditingProfileId(null);
    setEditNameValue('');
  };

  const handleCommitAddProfile = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = newProfileName.trim();
    if (!cleaned) return;
    onAddProfile(cleaned);
    setNewProfileName('');
    setIsAddingProfile(false);
  };

  const handlePickAvatarFromGallery = (profileId: string) => {
    setAvatarError(null);
    avatarTargetProfileIdRef.current = profileId;
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const handleAvatarFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetId = avatarTargetProfileIdRef.current;
    e.target.value = '';
    if (!file || !targetId) return;

    setAvatarError(null);
    setProcessingAvatarProfileId(targetId);
    try {
      const dataUrl = await processGalleryAvatarFile(file);
      onUpdateProfileAvatar(targetId, dataUrl);
    } catch (err) {
      setAvatarError(
        err instanceof Error ? err.message : 'Unable to load that image from gallery.'
      );
    } finally {
      setProcessingAvatarProfileId(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Profile"
      className="fixed inset-0 z-50 bg-[#09090b] text-white h-[100dvh] w-full overflow-y-auto [-webkit-overflow-scrolling:touch] overscroll-contain"
    >
      <div className="w-full max-w-[430px] mx-auto min-h-full bg-[#09090b]">
        {/* Sticky Top Header */}
        <header className="sticky top-0 z-20 bg-[#09090b]/98 border-b border-zinc-800/80 pt-[env(safe-area-inset-top)]">
          <div className="h-14 px-3 flex items-center justify-between">
            <button
              type="button"
              onClick={onBackToHome ?? onClose}
              aria-label="Back to Home"
              className="w-10 h-10 rounded-full hover:bg-zinc-900 active:bg-zinc-800 flex items-center justify-center text-white cursor-pointer transition-colors"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h1 className="font-display text-[17px] font-bold text-white tracking-tight">
              Switch Profile &amp; Accounts
            </h1>
            <div className="w-10 h-10" aria-hidden="true" />
          </div>
        </header>

        <div className="px-4 pt-4 pb-[120px] space-y-5">
          {/* Profile Switcher & Rename Section */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-white">Switch Profile</h2>
                <p className="text-[11px] text-zinc-400">
                  Each profile keeps its own watch history &amp; progress
                </p>
              </div>
              {profiles.length < 6 && !isAddingProfile && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingProfileId(null);
                    setIsAddingProfile(true);
                  }}
                  className="min-h-[34px] px-3 rounded-full bg-[#18191e] hover:bg-[#23252c] border border-zinc-700 text-xs font-semibold text-white inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <Plus className="w-3.5 h-3.5 text-[#f47521]" />
                  <span>Add</span>
                </button>
              )}
            </div>

            {isAddingProfile && (
              <form
                onSubmit={handleCommitAddProfile}
                className="bg-[#141519] border border-[#f47521]/70 rounded-2xl p-3 space-y-2.5"
              >
                <label htmlFor="newProfileNameInput" className="block text-xs font-semibold text-white">
                  New Profile Name
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="newProfileNameInput"
                    type="text"
                    maxLength={30}
                    autoFocus
                    value={newProfileName}
                    onChange={(e) => setNewProfileName(e.target.value)}
                    placeholder="Enter profile name..."
                    className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-[#09090b] border border-zinc-700 focus:border-[#f47521] text-sm text-white placeholder:text-zinc-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="min-h-[38px] px-3.5 rounded-xl bg-[#f47521] hover:bg-[#ff8638] text-black text-xs font-bold cursor-pointer shrink-0"
                  >
                    Create
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsAddingProfile(false);
                      setNewProfileName('');
                    }}
                    aria-label="Cancel add profile"
                    className="w-9 h-9 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </form>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => {
                void handleAvatarFileSelected(e);
              }}
              aria-label="Choose profile photo from gallery"
              className="hidden"
            />

            {avatarError && (
              <div
                role="alert"
                className="rounded-xl bg-red-950/60 border border-red-800/70 px-3 py-2 text-xs text-red-200 flex items-center justify-between gap-2"
              >
                <span>{avatarError}</span>
                <button
                  type="button"
                  onClick={() => setAvatarError(null)}
                  aria-label="Dismiss photo error"
                  className="text-red-300 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="space-y-2">
              {profiles.map((p) => {
                const selected = p.id === activeProfile.id;
                const isEditing = editingProfileId === p.id;
                const isProcessingPhoto = processingAvatarProfileId === p.id;
                const stats = profileDataById[p.id];
                const inProgressLen = stats ? stats.continueWatching.length : selected ? continueCount : 0;
                const watchedLen = stats ? stats.watchedEpisodeIds.length : selected ? watchedCount : 0;
                const myListLen = stats ? stats.myListIds.length : selected ? myListCount : 0;

                return (
                  <div
                    key={p.id}
                    className={`rounded-2xl border p-3 transition-colors ${
                      selected
                        ? 'bg-[#1a1c22] border-[#f47521]'
                        : 'bg-[#121318] border-zinc-800 hover:border-zinc-700'
                    }`}
                  >
                    {isEditing ? (
                      <form
                        onSubmit={(e) => handleCommitRename(e, p.id)}
                        className="flex items-center gap-2"
                      >
                        <input
                          type="text"
                          maxLength={30}
                          autoFocus
                          value={editNameValue}
                          onChange={(e) => setEditNameValue(e.target.value)}
                          aria-label={`Rename ${p.name}`}
                          placeholder="Profile name"
                          className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-[#09090b] border border-zinc-700 focus:border-[#f47521] text-sm text-white focus:outline-none"
                        />
                        <button
                          type="submit"
                          aria-label="Save profile name"
                          className="min-h-[38px] px-3 rounded-xl bg-[#f47521] hover:bg-[#ff8638] text-black text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Save</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingProfileId(null)}
                          aria-label="Cancel rename"
                          className="w-9 h-9 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 flex items-center justify-center cursor-pointer shrink-0"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </form>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectProfile(p.id)}
                          data-tv-autofocus={selected ? 'true' : undefined}
                          className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-[#f47521] rounded-xl"
                        >
                          <div
                            className="w-11 h-11 rounded-full flex items-center justify-center font-display text-base font-extrabold text-white shrink-0 border-2 overflow-hidden"
                            style={{
                              backgroundColor: `${p.accent}26`,
                              borderColor: selected ? p.accent : 'rgba(63,63,70,0.9)',
                              color: p.accent,
                            }}
                          >
                            {p.avatar ? (
                              <img
                                src={p.avatar}
                                alt={p.name}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              (p.name.trim()[0] || 'U').toUpperCase()
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <p className="text-sm font-bold text-white truncate">{p.name}</p>
                              {selected && (
                                <span className="px-2 py-0.5 rounded-full bg-[#f47521]/20 text-[#f47521] text-[10px] font-bold uppercase tracking-wider shrink-0">
                                  Active
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-zinc-400 truncate tabular-nums">
                              {inProgressLen} watching · {watchedLen} watched · {myListLen} saved
                            </p>
                          </div>
                        </button>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={isProcessingPhoto}
                            onClick={() => handlePickAvatarFromGallery(p.id)}
                            aria-label={`Choose gallery photo for ${p.name}`}
                            title="Choose photo from gallery"
                            className="min-h-[36px] px-2.5 rounded-xl bg-[#0f1014] hover:bg-zinc-800 border border-zinc-800 text-zinc-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors disabled:opacity-60"
                          >
                            {isProcessingPhoto ? (
                              <Loader2 className="w-3.5 h-3.5 text-[#f47521] animate-spin" />
                            ) : (
                              <Camera className="w-3.5 h-3.5 text-[#f47521]" />
                            )}
                            <span>Photo</span>
                          </button>

                          {p.avatar && (
                            <button
                              type="button"
                              onClick={() => onUpdateProfileAvatar(p.id, null)}
                              aria-label={`Remove photo for ${p.name}`}
                              title="Remove profile photo"
                              className="w-9 h-9 rounded-xl bg-[#0f1014] hover:bg-red-950/60 border border-zinc-800 hover:border-red-800/70 text-zinc-400 hover:text-red-300 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => handleStartRename(p)}
                            aria-label={`Change name for ${p.name}`}
                            className="min-h-[36px] px-2.5 rounded-xl bg-[#0f1014] hover:bg-zinc-800 border border-zinc-800 text-zinc-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
                          >
                            <Edit3 className="w-3.5 h-3.5 text-[#f47521]" />
                            <span>Rename</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Active Profile Stats Row */}
          <div className="grid grid-cols-3 gap-2 pt-4 border-t border-zinc-800/80 text-center">
            <div>
              <p className="font-mono text-lg font-bold text-white tabular-nums">
                {continueCount}
              </p>
              <p className="text-xs text-zinc-400">In Progress</p>
            </div>
            <div>
              <p className="font-mono text-lg font-bold text-white tabular-nums">
                {watchedCount}
              </p>
              <p className="text-xs text-zinc-400">Watched Eps</p>
            </div>
            <div>
              <p className="font-mono text-lg font-bold text-white tabular-nums">
                {myListCount}
              </p>
              <p className="text-xs text-zinc-400">My List</p>
            </div>
          </div>

          {/* Playback Preferences */}
          <div className="space-y-4 pt-4 border-t border-zinc-800/80">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white">Playback Quality</p>
                <p className="text-xs text-zinc-400">Default resolution for {activeProfile.name}</p>
              </div>
              <div className="inline-flex items-center gap-1 p-1 rounded-full bg-[#121318] border border-zinc-800 shrink-0">
                {(['Auto', '1080p', '720p'] as const).map((q) => {
                  const active = activeProfile.preferredQuality === q;
                  return (
                    <button
                      key={q}
                      type="button"
                      onClick={() => onUpdateQuality(q)}
                      className={`min-h-[34px] px-2.5 rounded-full text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        active ? 'bg-[#f47521] text-white' : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {q}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white">Autoplay Next Episode</p>
                <p className="text-xs text-zinc-400">Queue following episode automatically</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={activeProfile.autoplayNext}
                onClick={onToggleAutoplay}
                className={`min-h-[38px] px-3.5 inline-flex items-center gap-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer shrink-0 ${
                  activeProfile.autoplayNext
                    ? 'bg-[#f47521]/15 border-[#f47521] text-[#f47521]'
                    : 'bg-zinc-900 border-zinc-700 text-zinc-400'
                }`}
              >
                {activeProfile.autoplayNext && <Check className="w-3.5 h-3.5" />}
                <span>{activeProfile.autoplayNext ? 'Enabled' : 'Disabled'}</span>
              </button>
            </div>
          </div>

          {/* Connected Accounts: Google, AniList, MyAnimeList */}
          <div className="pt-4 border-t border-zinc-800/80 space-y-2.5">
            {googleUser ? (
              <div className="flex items-center justify-between gap-3 bg-[#121318] border border-zinc-800 rounded-2xl p-3.5">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center shrink-0 overflow-hidden">
                    {googleUser.photoURL ? (
                      <img
                        src={googleUser.photoURL}
                        alt={googleUser.displayName}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <GoogleLogoIcon />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-bold text-white truncate">
                        {googleUser.displayName}
                      </p>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400 shrink-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                        Google
                      </span>
                    </div>
                    <p className="text-xs text-zinc-400 truncate">{googleUser.email}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onGoogleSignOut}
                  className="min-h-[38px] px-3 inline-flex items-center gap-1.5 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-semibold text-zinc-300 hover:text-white transition-colors cursor-pointer shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={isSigningInGoogle}
                onClick={onGoogleSignIn}
                className="w-full min-h-[54px] px-4 flex items-center justify-between gap-3 rounded-2xl bg-[#121318] hover:bg-[#191b22] border border-zinc-800 hover:border-zinc-700 transition-colors cursor-pointer disabled:opacity-60"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-9 h-9 rounded-xl bg-white flex items-center justify-center shrink-0">
                    {isSigningInGoogle ? (
                      <Loader2 className="w-4 h-4 text-zinc-900 animate-spin" />
                    ) : (
                      <GoogleLogoIcon />
                    )}
                  </span>
                  <div className="text-left min-w-0">
                    <p className="text-sm font-bold text-white truncate">
                      Continue with Google
                    </p>
                    <p className="text-xs text-zinc-400 truncate">
                      Cloud-sync watchlist &amp; progress
                    </p>
                  </div>
                </div>
                <span className="text-xs font-semibold text-[#f47521] shrink-0">
                  Sign In ›
                </span>
              </button>
            )}

            {aniListAccount ? (
              <div className="flex items-center justify-between gap-3 bg-[#121318] border border-zinc-800 rounded-2xl p-3.5">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#1a2a3a] flex items-center justify-center shrink-0 overflow-hidden">
                    {aniListAccount.avatar ? (
                      <img
                        src={aniListAccount.avatar}
                        alt={aniListAccount.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="font-display text-base font-extrabold text-[#00b8ff]">
                        AL
                      </span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-bold text-white truncate">
                        {aniListAccount.name}
                      </p>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400 shrink-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                        AniList
                      </span>
                    </div>
                    <p className="text-xs text-zinc-400 tabular-nums truncate">
                      {aniListAccount.animeCount} anime · {aniListAccount.episodesWatched} eps ·
                      Avg {aniListAccount.meanScore}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onDisconnectAniList}
                  className="min-h-[38px] px-3 inline-flex items-center gap-1.5 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-semibold text-zinc-300 hover:text-white transition-colors cursor-pointer shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Disconnect</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAniListLogin();
                }}
                className="w-full min-h-[54px] px-4 flex items-center justify-between gap-3 rounded-2xl bg-[#121318] hover:bg-[#191b22] border border-zinc-800 hover:border-zinc-700 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-9 h-9 rounded-xl bg-[#1a2a3a] flex items-center justify-center font-display text-sm font-extrabold shrink-0">
                    <span className="text-white">A</span>
                    <span className="text-[#00b8ff] -ml-0.5">L</span>
                  </span>
                  <div className="text-left min-w-0">
                    <p className="text-sm font-bold text-white truncate">
                      Connect with AniList
                    </p>
                    <p className="text-xs text-zinc-400 truncate">
                      Sign in directly on anilist.co
                    </p>
                  </div>
                </div>
                <span className="text-xs font-semibold text-[#f47521] shrink-0">
                  Open ›
                </span>
              </button>
            )}

            {malAccount ? (
              <div className="flex items-center justify-between gap-3 bg-[#121318] border border-zinc-800 rounded-2xl p-3.5">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#162749] flex items-center justify-center shrink-0 overflow-hidden">
                    {malAccount.picture ? (
                      <img
                        src={malAccount.picture}
                        alt={malAccount.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="font-display text-xs font-extrabold text-white">
                        MAL
                      </span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-bold text-white truncate">
                        {malAccount.name}
                      </p>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400 shrink-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                        {malAccount.authMode === 'oauth' ? 'MAL OAuth' : 'MAL'}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-400 tabular-nums truncate">
                      {malAccount.animeCount} anime · {malAccount.episodesWatched} eps ·
                      Avg {malAccount.meanScore}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onDisconnectMal}
                  className="min-h-[38px] px-3 inline-flex items-center gap-1.5 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-semibold text-zinc-300 hover:text-white transition-colors cursor-pointer shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Disconnect</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenMalLogin();
                }}
                className="w-full min-h-[54px] px-4 flex items-center justify-between gap-3 rounded-2xl bg-[#121318] hover:bg-[#191b22] border border-zinc-800 hover:border-zinc-700 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-9 h-9 rounded-xl bg-[#162749] border border-[#2e51a2]/60 flex items-center justify-center font-display text-xs font-extrabold text-white shrink-0">
                    MAL
                  </span>
                  <div className="text-left min-w-0">
                    <p className="text-sm font-bold text-white truncate">
                      Connect with MyAnimeList
                    </p>
                    <p className="text-xs text-zinc-400 truncate">
                      Sync your MAL watchlist &amp; progress
                    </p>
                  </div>
                </div>
                <span className="text-xs font-semibold text-[#5b8cff] shrink-0">
                  Open ›
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setTvCode(Math.floor(1000 + Math.random() * 9000))}
              className="w-full min-h-[48px] px-4 flex items-center justify-between gap-3 rounded-2xl bg-[#121318] hover:bg-[#191b22] border border-zinc-800 hover:border-zinc-700 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <Monitor className="w-4 h-4 text-zinc-300" />
                <span className="text-xs font-semibold text-zinc-200">
                  {tvCode ? `TV Pairing Code: ${tvCode}` : 'Link a TV Device'}
                </span>
              </div>
              <span className="font-mono text-xs font-bold text-[#f47521] tabular-nums">
                {tvCode ? 'Refresh' : 'Get Code'}
              </span>
            </button>

            {onOpenDonation && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenDonation();
                }}
                className="w-full min-h-[48px] px-4 flex items-center justify-between gap-3 rounded-2xl bg-[#f47521]/12 hover:bg-[#f47521]/20 border border-[#f47521]/35 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <Heart className="w-4 h-4 text-[#f47521]" />
                  <span className="text-xs font-semibold text-white">Support &amp; Donate to BURG.</span>
                </div>
                <span className="text-xs font-semibold text-[#f47521]">Donate ›</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSettings();
              }}
              className="w-full min-h-[48px] px-4 flex items-center justify-between gap-3 rounded-2xl bg-[#121318] hover:bg-[#191b22] border border-zinc-800 hover:border-zinc-700 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <Settings className="w-4 h-4 text-[#f47521]" />
                <span className="text-xs font-semibold text-white">All App Settings</span>
              </div>
              <span className="text-xs font-semibold text-[#f47521]">Open ›</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
