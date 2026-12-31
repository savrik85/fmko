/**
 * Novoroční přání (web /novy-rok, API /api/me/new-year/open): ukazuje se jen 1. ledna v Praze, každému účtu jednou.
 * Příští rok stačí změnit NEW_YEAR.
 */

export const NEW_YEAR = 2027;
/** Klíč v christmas_cards.year. Celé datum, ať se nepotká s Vánoci téhož roku, které mají jen letopočet. */
export const NEW_YEAR_CARD = NEW_YEAR * 10_000 + 101;

/** Půlnoc v Praze je v zimě 23:00 UTC předchozího dne. */
const NEW_YEAR_FROM_MS = Date.UTC(NEW_YEAR, 0, 1, -1);
const NEW_YEAR_END_MS = Date.UTC(NEW_YEAR, 0, 2, -1);

/** Je v Praze 1. ledna? */
export function isNewYearsDay(now: Date): boolean {
  return now.getTime() >= NEW_YEAR_FROM_MS && now.getTime() < NEW_YEAR_END_MS;
}
