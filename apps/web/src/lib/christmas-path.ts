/** Adresa vánoční stránky a návrat z ní tam, kde hráč ve hře byl. */

const CHRISTMAS_PATH = "/vanoce";
const HOME = "/prehled";

/** Adresa stránky, která si pamatuje, odkud hráč přišel. */
export function christmasHref(from: string): string {
  return `${CHRISTMAS_PATH}?zpet=${encodeURIComponent(from)}`;
}

/** Kam se vrátit po zavření. Jen cesta uvnitř hry, nic cizího z adresy. */
export function christmasReturnPath(value: string | null): string {
  if (!value || !/^\/[a-z0-9]/i.test(value) || value.startsWith(CHRISTMAS_PATH)) return HOME;
  return value;
}
