import { isOn } from '../store/settings.ts';

/** Light vibration where the platform allows it (not on iPhone: the setting says so). */
export function haptic(ms = 10): void {
  if (isOn('notify.haptics') && typeof navigator.vibrate === 'function') navigator.vibrate(ms);
}
