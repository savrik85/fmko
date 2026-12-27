/**
 * Natočení postavy kolem svislé osy v radiánech: 0 kouká doprava, π/2 na diváka, π doleva a −π/2 od diváka.
 * Úhel běží plynule dál a neskáče zpátky na nulu, ať se dá mezi snímky počítat průměr.
 */
import { clamp } from "./math";

export interface Turning { yaw: number; /** Jak rychle se zrovna otáčí. */ spin: number }

/** Jak prudce se hráč do otočky opře, jak rychle ji zastaví a jaká nejvyšší rychlost otáčení. */
const PULL = 230, DRAG = 26, TOP = 14;
/** O kolik se tělo kreslí víc čelem k divákovi, než jak opravdu stojí: z čistého profilu by nebyl vidět obličej ani dres. */
const CHEAT = 0.87;

/** Kam kouká vůči stranám hřiště: 1 doprava, −1 doleva. Mezi tím jen ve chvíli, kdy se otáčí. */
export const faceOf = (yaw: number) => clamp(Math.cos(yaw) * 2, -1, 1);
/** Natočení, ve kterém se tělo nakreslí. Nohy se k divákovi vytáčejí míň než hrudník, od toho je `share`. */
export const shown = (yaw: number, share = 1) => { const c = Math.cos(yaw); return yaw + CHEAT * share * c * Math.abs(c); };
/** Směr od středu: doprava a k divákovi. */
export const yawOf = (x: number, toward: number) => Math.atan2(toward, x);
/** Rozdíl dvou natočení nejkratší cestou, −π až π. */
export const angleGap = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** Cesta z úhlu do úhlu. Čelem vzad se jde přes diváka, komu utíká míč do hloubky (`away`), ten přes záda. */
function between(from: number, to: number, away: boolean): number {
  const gap = angleGap(from, to);
  if (Math.abs(gap) < 2.6) return gap;
  const way = (Math.cos(from) >= 0 ? 1 : -1) * (away ? -1 : 1);
  return Math.sign(gap) === way ? gap : gap + way * 2 * Math.PI;
}

/** Kus otočky k `goal`: rozjede se, natočí a zase dobrzdí. */
export function rotate(r: Turning, goal: number, step: number, away = false): void {
  const gap = between(r.yaw, goal, away);
  r.spin = clamp(r.spin + (gap * PULL - r.spin * DRAG) * step, -TOP, TOP);
  r.yaw += r.spin * step;
}
