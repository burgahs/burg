import { isTvModeActive } from '@/src/utils/tvNavigation';

export function triggerHaptic(style: 'light' | 'medium' = 'light'): void {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
  if (isTvModeActive()) return;
  try {
    if (typeof navigator.vibrate === 'function') {
      navigator.vibrate(style === 'medium' ? 14 : 8);
    }
  } catch {
    // Ignore unsupported or blocked haptic vibration calls
  }
}
