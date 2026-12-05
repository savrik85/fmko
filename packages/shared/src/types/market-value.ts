/**
 * Tržní hodnota hráče (Kč) — JEDINÝ vzorec pro API i web.
 *
 * Tvar (kolik přidá bod hodnocení, věk a pozice) je nafitovaný na skutečných přestupech mezi
 * lidskými kluby, s hodnocením a věkem ze DNE PRODEJE:
 *
 *   ln(cena) = 4,4246 + 0,10893 · hodnocení   (každý bod +11,5 %, dvojnásobek za ~6,4 bodu)
 *   věk od 22 let: 22–25 ×0,98 | 26–29 ×1 | 30–33 ×0,79 | 34+ ×0,29
 *   pozice: ZÁL ×1 | ÚTO ×0,80 | OBR ×0,74 | BRA ×0,32 (brankáři mají nafouknuté hodnocení)
 *
 * Úroveň cen (`MarketLevels`) se každý týden přepočítá z přestupů mezi manažery
 * (apps/api/src/transfers/market-levels.ts). API si ji načte z KV, web ji dostane v /auth/me.
 * Do té doby platí výchozí hodnoty: 75 přestupů mezi manažery od 21. 10. do 4. 12. 2026.
 *
 * Nahoře cenu brzdí skutečné přestupy, ne pevný strop: mladé s hodnocením nad 60 zatím nikdo
 * neprodal a vzorec by u nich uletěl (obránce 20 let s hodnocením 77 za 1,7 milionu). Od dvou
 * třetin nejdražšího přestupu proto cena roste pomaleji a nad něj nejde. Pevný strop
 * 190 000 Kč (do 12/2026) srazil stovku hráčů na stejnou cenu.
 */
export const MARKET_VALUE_MIN = 500;

export interface MarketLevels {
  /** Násobek ceny hráčů do 21 let. */
  young: number;
  /** Násobek ceny hráčů od 22 let. */
  senior: number;
  /** Nejdražší přestup: víc nestojí žádný hráč. */
  topSale: number;
}

export const DEFAULT_MARKET_LEVELS: MarketLevels = { young: 6.3393, senior: 1.4238, topSale: 331_000 };

const LN_BASE = 4.4246;
const PER_RATING_POINT = 0.10893;
/** Od jakého podílu nejdražšího přestupu cena roste pomaleji. */
const SLOWDOWN_FROM = 2 / 3;
/** Kolikanásobek téhle hranice podle vzorce odpovídá nejdražšímu přestupu (nejlepší hráč hry, 12/2026). */
const SLOWDOWN_SPAN = 7.8;

let levels: MarketLevels = DEFAULT_MARKET_LEVELS;

export function currentMarketLevels(): MarketLevels {
  return levels;
}

/** Převezme úroveň cen z API nebo KV. Neúplné nebo nesmyslné hodnoty odmítne (vrátí false). */
export function setMarketLevels(value: unknown): boolean {
  const v = value as Partial<Record<keyof MarketLevels, unknown>> | null | undefined;
  const usable = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
  if (!v || !usable(v.young) || !usable(v.senior) || !usable(v.topSale)) return false;
  levels = { young: v.young, senior: v.senior, topSale: v.topSale };
  return true;
}

function ageFactor(age: number): number {
  if (age <= 21) return levels.young;
  if (age <= 25) return levels.senior * 0.98;
  if (age <= 29) return levels.senior;
  if (age <= 33) return levels.senior * 0.79;
  return levels.senior * 0.29;
}

const POSITION_FACTOR: Record<string, number> = { GK: 0.32, DEF: 0.74, MID: 1, FWD: 0.8 };

const roundPrice = (value: number): number => Math.max(MARKET_VALUE_MIN, Math.round(value / 100) * 100);

function formulaValue(overallRating: number, age: number, position?: string | null): number {
  return Math.exp(LN_BASE + PER_RATING_POINT * overallRating)
    * ageFactor(age)
    * (position ? POSITION_FACTOR[position] ?? 1 : 1);
}

export function marketValue(overallRating: number, age: number, position?: string | null): number {
  const value = formulaValue(overallRating, age, position);
  const slowdown = levels.topSale * SLOWDOWN_FROM;
  if (value <= slowdown) return roundPrice(value);
  const progress = Math.min(1, Math.log(value / slowdown) / Math.log(SLOWDOWN_SPAN));
  return roundPrice(slowdown + (levels.topSale - slowdown) * progress);
}

/**
 * Tentýž vzorec bez brzdy nahoře. Jen pro ocenění budoucího hráče (cizí klub cení klenot
 * podle toho, kým bude): hráč s hodnocením 80+ v datech přestupů není, brzda by ho srazila
 * na cenu průměrného talentu.
 */
export function marketValueUncapped(overallRating: number, age: number, position?: string | null): number {
  return roundPrice(formulaValue(overallRating, age, position));
}

/**
 * Nejvyšší částka, kterou jde v přestupu zadat (nabídka, protinávrh, přihoz, inzerát).
 * Bez stropu ležely v DB nabídky na 1,25·10²⁶ Kč — `Number.isInteger` je propustil.
 */
export const MAX_TRANSFER_AMOUNT = 10_000_000;

/**
 * Tržní cena cizího hráče jako odhad: zaokrouhlená na tisíce, stejně jako jeho dovednosti
 * vidí cizí klub jen zaokrouhlené na pětky. Nabídky a inzeráty počítají s přesnou hodnotou.
 */
export function marketValueEstimate(value: number): number {
  return Math.max(1000, Math.round(value / 1000) * 1000);
}
