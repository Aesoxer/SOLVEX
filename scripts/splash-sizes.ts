/**
 * iPhone screens the launch picture (apple-touch-startup-image) is made for: CSS size and pixel ratio.
 * iOS only picks a picture whose media query matches the screen exactly, so each model gets its own file.
 * Used by scripts/make-icons.ts (renders the files) and scripts/build.ts (writes the <link> tags).
 */
export interface Screen {
  w: number;
  h: number;
  dpr: number;
}

export const SCREENS: Screen[] = [
  { w: 440, h: 956, dpr: 3 }, // 16 Pro Max
  { w: 402, h: 874, dpr: 3 }, // 16 Pro
  { w: 430, h: 932, dpr: 3 }, // 16 Plus, 15 Plus, 15 Pro Max, 14 Pro Max
  { w: 393, h: 852, dpr: 3 }, // 16, 15, 15 Pro, 14 Pro
  { w: 428, h: 926, dpr: 3 }, // 14 Plus, 13 Pro Max, 12 Pro Max
  { w: 390, h: 844, dpr: 3 }, // 14, 13, 13 Pro, 12, 12 Pro
  { w: 375, h: 812, dpr: 3 }, // 13 mini, 12 mini, 11 Pro, XS, X
  { w: 414, h: 896, dpr: 3 }, // 11 Pro Max, XS Max
  { w: 414, h: 896, dpr: 2 }, // 11, XR
  { w: 414, h: 736, dpr: 3 }, // 8 Plus, 7 Plus
  { w: 375, h: 667, dpr: 2 }, // SE (2nd, 3rd generation), 8, 7
  { w: 320, h: 568, dpr: 2 }, // SE (1st generation)
];

export const splashName = (s: Screen): string => `${s.w * s.dpr}x${s.h * s.dpr}.png`;
export const splashMedia = (s: Screen): string => `(device-width: ${s.w}px) and (device-height: ${s.h}px) and (-webkit-device-pixel-ratio: ${s.dpr}) and (orientation: portrait)`;
