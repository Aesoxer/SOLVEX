/** Number formatting shared by the tools of the «Интерактив» section: a decimal comma and a real minus sign. */

/** 12,5 · 0,333 · −3 (up to `digits` decimals, trailing zeros dropped) */
export const num = (x: number, digits = 3): string => String(Number(x.toFixed(digits))).replace('.', ',').replace('-', '\u2212');

/** Three significant digits with a decimal comma: 0,0000899 · 2,27 · 22,6 · 1312 */
export function sig(x: number, digits = 3): string {
  return String(Number(x.toPrecision(digits))).replace('.', ',').replace('-', '\u2212');
}
