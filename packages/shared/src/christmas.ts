/**
 * Vánoční stránka s přáním Ježíškovi (web /vanoce, API /api/me/christmas/*).
 * Ukazuje se od nasazení do konce Štědrého dne v Praze, každému účtu jednou.
 * Příští Vánoce stačí změnit rok a konec: „viděno“ i přání se ukládají podle roku.
 */

export const CHRISTMAS_YEAR = 2026;
/** Půlnoc z 24. na 25. 12. v Praze (CET = UTC+1). */
export const CHRISTMAS_END_MS = Date.UTC(CHRISTMAS_YEAR, 11, 24, 23, 0, 0);
/** Od kdy na Štědrý den nosí Ježíšek klubům dárky: od poledne v Praze, ať na odpoledne, které slibuje stránka, už všechny čekají. */
export const CHRISTMAS_GIFT_FROM_MS = Date.UTC(CHRISTMAS_YEAR, 11, 24, 11, 0, 0);
/** Nejdelší přání, ve znacích. */
export const CHRISTMAS_WISH_MAX = 1_000;

/** Je ještě čas stránku ukázat? */
export function isChristmasOpen(now: Date): boolean {
  return now.getTime() < CHRISTMAS_END_MS;
}

/** Je Štědrý den po poledni, kdy se dárky rozdávají? */
export function isChristmasGiftTime(now: Date): boolean {
  return now.getTime() >= CHRISTMAS_GIFT_FROM_MS && isChristmasOpen(now);
}
