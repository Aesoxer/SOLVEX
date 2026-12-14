export type Platform = 'ios' | 'android' | 'desktop';

export interface PlatformInfo {
  platform: Platform;
  /** opened from the Home Screen / installed, not in a browser tab */
  standalone: boolean;
  touch: boolean;
  label: string;
}

export function detectPlatform(): PlatformInfo {
  const ua = navigator.userAgent;
  const iPadOs = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  const platform: Platform = /iPhone|iPad|iPod/.test(ua) || iPadOs ? 'ios' : /Android/.test(ua) ? 'android' : 'desktop';
  const standalone = (navigator as unknown as { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone)').matches;
  return { platform, standalone, touch: navigator.maxTouchPoints > 0, label: platform === 'ios' ? 'iPhone / iPad' : platform === 'android' ? 'Android' : 'компьютер' };
}

export const PLATFORM: PlatformInfo = detectPlatform();
