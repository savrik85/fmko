/** Adresa vánoční stránky a novoročního přání a návrat z nich tam, kde hráč ve hře byl. */

const CHRISTMAS_PATH = "/vanoce";
const NEW_YEAR_PATH = "/novy-rok";
const HOME = "/prehled";

/** Adresa stránky, která si pamatuje, odkud hráč přišel. */
export function christmasHref(from: string): string {
  return `${CHRISTMAS_PATH}?zpet=${encodeURIComponent(from)}`;
}

export function newYearHref(from: string): string {
  return `${NEW_YEAR_PATH}?zpet=${encodeURIComponent(from)}`;
}

/** Kam se vrátit po zavření. Jen cesta uvnitř hry, nic cizího z adresy. */
export function christmasReturnPath(value: string | null): string {
  if (!value || !/^\/[a-z0-9]/i.test(value) || value.startsWith(CHRISTMAS_PATH) || value.startsWith(NEW_YEAR_PATH)) return HOME;
  return value;
}
