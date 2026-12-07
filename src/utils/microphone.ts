const MIC_PERMISSION_STORAGE_KEY = 'burg_mic_permission_v1';

export type MicrophoneAccessOutcome =
  | { granted: true }
  | { granted: false; reason: 'denied' | 'not-found' | 'unsupported' };

export function markMicrophonePermissionGranted(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MIC_PERMISSION_STORAGE_KEY, 'granted');
  } catch {
    // Ignore storage quota / private mode restrictions
  }
}

export function clearRememberedMicrophonePermission(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(MIC_PERMISSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function hasRememberedMicrophonePermission(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(MIC_PERMISSION_STORAGE_KEY) === 'granted';
  } catch {
    return false;
  }
}

/**
 * Checks whether microphone access is already granted (via Permissions API or
 * persisted session state) so repeat visits never keep re-prompting the user.
 * Requests getUserMedia only when the user explicitly initiates voice search
 * and permission has not yet been granted.
 */
export async function ensureMicrophoneAccess(): Promise<MicrophoneAccessOutcome> {
  if (typeof window === 'undefined') {
    return { granted: false, reason: 'unsupported' };
  }

  let permissionState: PermissionState | 'unknown' = 'unknown';
  try {
    const perms = navigator.permissions;
    if (perms && typeof perms.query === 'function') {
      const status = await perms.query({ name: 'microphone' as PermissionName });
      permissionState = status.state;
      if (status.state === 'granted') {
        markMicrophonePermissionGranted();
        return { granted: true };
      }
      if (status.state === 'denied') {
        clearRememberedMicrophonePermission();
        return { granted: false, reason: 'denied' };
      }
    }
  } catch {
    // Permissions API for microphone is unsupported in some browsers/WebViews
  }

  // If previously granted or not explicitly denied, let SpeechRecognition handle
  // the single native permission check on-demand without triggering an extra getUserMedia dialog.
  if (hasRememberedMicrophonePermission() || permissionState !== 'denied') {
    return { granted: true };
  }

  return { granted: false, reason: 'denied' };
}
