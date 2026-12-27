/** Hala je kreslená šikmo shora: o kolik je vzdálenost do hloubky na obrázku kratší. */
export const DEPTH = 0.56;
export interface Point { x: number; y: number }
export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
export const lerp = (a: number, b: number, s: number) => a + (b - a) * s;
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
/** Jak velký kus cesty k cíli se ujde za `dt`, když se jde rychlostí `rate`; nezávisí na počtu snímků. */
export const easing = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

/** Stálé číslo 0 až 1 z textu: stejný hráč dělá vždycky totéž. */
export function hashOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}
