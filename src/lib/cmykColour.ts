/** Profile-independent screen conversion; the existing print colour pipeline remains authoritative. */
export type CmykColour = { c: number; m: number; y: number; k: number };
export function clampInk(value: number): number {
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
}
export function cmykToHex(ink: CmykColour): string {
  const black = 1 - clampInk(ink.k) / 100;
  return '#' + [ink.c, ink.m, ink.y].map(v => Math.round(255 * (1 - clampInk(v) / 100) * black).toString(16).padStart(2, '0')).join('').toUpperCase();
}
export function hexToCmyk(hex: string): CmykColour {
  const clean = hex.replace(/^#/, '');
  const full = /^[\da-f]{3}$/i.test(clean) ? clean.split('').map(c => c + c).join('') : clean;
  if (!/^[\da-f]{6}$/i.test(full)) return { c: 0, m: 0, y: 0, k: 0 };
  const [r, g, b] = [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  if (max === 0) return { c: 0, m: 0, y: 0, k: 100 };
  const percent = (v: number) => Math.round(v * 1000) / 10;
  return { c: percent(1 - r / max), m: percent(1 - g / max), y: percent(1 - b / max), k: percent(1 - max) };
}