import type { Weather } from "../engine/types";

/**
 * Vlhkost trávníku 0–100 (50 = normál, 0 = vyprahlý na kost, 100 = rozmáčený).
 *
 * Do 2026-08-25 se vyschlý trávník i kaluže odvozovaly z AKTUÁLNÍHO počasí, takže
 * týden veder skončil v momentě, kdy se zatáhlo — hřiště bylo hned zase zelené.
 * Vlhkost je paměť: v suchu klesá, v dešti stoupá a mezi zápasy se pomalu vrací
 * k normálu, jak se půda vyrovná.
 *
 * Není to totéž co `pitch_condition`. Kondice je kvalita trávníku (drny, nerovnosti,
 * vyšlapaná místa) a opravuje se údržbou. Vlhkost je momentální stav půdy a spraví
 * ji déšť nebo zálivka. Rozorané hřiště může být rozmáčené i vyprahlé.
 */

export const MOISTURE_NORMAL = 50;
export const MOISTURE_MIN = 0;
export const MOISTURE_MAX = 100;

/** Jak zápas v daném počasí pohne vlhkostí. */
const MATCH_SHIFT: Record<Weather, number> = {
  rain: 18,
  snow: 12,
  cloudy: 2,
  wind: -6,   // vítr půdu vysušuje
  sunny: -14,
};

/** Kolik vlhkosti přidá zapnuté zavlažování. */
export const IRRIGATION_MOISTURE_GAIN = 10;

function clamp(n: number): number {
  return Math.max(MOISTURE_MIN, Math.min(MOISTURE_MAX, Math.round(n)));
}

/**
 * Co hřiště chrání před rozmáčením (hlášení hráče 2026-11-30: „mám pořád bahno na 100,
 * i když mám nejlepší vybavení“). Dřív vyhřívání tlumilo jen opotřebení trávníku
 * a vlhkost stoupala všem stejně, i na umělé trávě.
 */
export interface MoistureProtection {
  /** Umělá tráva: voda odteče, nerozbahní se ani nevyprahne, drží normál. */
  artificial?: boolean;
  /**
   * Úroveň vyhřívání, které ten den (nebo v zápase) opravdu běželo, 0 = neběželo.
   * Tlumí jen přírůstek vlhkosti z deště a sněhu: 1 = o 33 %, 2 = o 66 %, 3 = vůbec
   * (stejně jako popis vybavení, equipment-generator.ts).
   */
  heatingLevel?: number;
}

/** Kolik přírůstku vlhkosti z nečasu vyhřívání pohltí (0–1). */
export const HEATING_MOISTURE_DAMP: Record<number, number> = { 0: 0, 1: 0.33, 2: 0.66, 3: 1 };

function protectedShift(shift: number, protection: MoistureProtection): number {
  if (shift <= 0) return shift;
  const damp = HEATING_MOISTURE_DAMP[Math.max(0, Math.min(3, protection.heatingLevel ?? 0))] ?? 0;
  return shift * (1 - damp);
}

/**
 * Hřiště s vyhříváním 3 nad normál nezmokne; když je mokré z doby před zapnutím,
 * vyhřívání ho rovnou vysuší na normál.
 */
function applyProtection(next: number, protection: MoistureProtection): number {
  if (protection.artificial) return MOISTURE_NORMAL;
  if ((protection.heatingLevel ?? 0) >= 3 && next > MOISTURE_NORMAL) return MOISTURE_NORMAL;
  return next;
}

/**
 * Vlhkost po odehraném domácím zápase.
 *
 * Zavlažování půdu dotuje, takže na výhni ji udrží kolem normálu místo propadu.
 * Úklid sněhu vlhkost nemění — sníh se shrne, ale co roztálo, zůstalo.
 */
export function moistureAfterMatch(
  current: number,
  weather: Weather | null | undefined,
  opts: { irrigationRan?: boolean } & MoistureProtection = {},
): number {
  const base = protectedShift(weather ? (MATCH_SHIFT[weather] ?? 0) : 0, opts);
  const watered = opts.irrigationRan ? IRRIGATION_MOISTURE_GAIN : 0;
  return applyProtection(clamp(current + base + watered), opts);
}

/**
 * Denní drift zpět k normálu — půda se sama vyrovná, ať byla rozmáčená nebo vyprahlá.
 * Pomalu (2 body/den), aby si hřiště stav pár dní pamatovalo.
 */
export function moistureDailyDrift(current: number, step = 2): number {
  if (current === MOISTURE_NORMAL) return current;
  const dir = current > MOISTURE_NORMAL ? -1 : 1;
  const next = current + dir * step;
  // Nepřestřelit přes normál.
  return clamp(dir > 0 ? Math.min(next, MOISTURE_NORMAL) : Math.max(next, MOISTURE_NORMAL));
}

/**
 * Jak moc je hřiště rozmáčené (0–1) — kolik kaluží se na něm drží.
 * Začíná nad 55, plno je při 100.
 */
export function wetnessFromMoisture(moisture: number | null | undefined): number {
  if (moisture == null) return 0;
  return Math.max(0, Math.min(1, (moisture - 55) / 45));
}

/**
 * Jak moc je hřiště vyprahlé (0–1) — kolik trávy zežloutlo.
 * Začíná pod 45, úplně spálené je při 0.
 */
export function drynessFromMoisture(moisture: number | null | undefined): number {
  if (moisture == null) return 0;
  return Math.max(0, Math.min(1, (45 - moisture) / 45));
}

/**
 * Jak den v daném počasí pohne vlhkostí.
 *
 * Mírnější než `MATCH_SHIFT`: zápas půdu navíc rozdupe, samotný déšť ji jen
 * namočí. Bez tohohle vnímalo hřiště počasí výhradně v zápasový den a šest dní
 * v týdnu se s ním nedělo nic.
 */
const DAILY_SHIFT: Record<Weather, number> = {
  rain: 10,
  snow: 6,
  cloudy: 1,
  wind: -4,
  sunny: -8,
};

/**
 * Vlhkost po jednom dni daného počasí.
 *
 * Kromě posunu od počasí se půda pomalu vrací k normálu, takže se extrémy
 * neutrhnou — týden veder hřiště vyprahne, ale nespadne na nulu a nezůstane
 * tam navěky.
 */
export function moistureDaily(current: number, weather: Weather | null | undefined, protection: MoistureProtection = {}): number {
  if (!weather) return applyProtection(moistureDailyDrift(current), protection);
  const posun = protectedShift(DAILY_SHIFT[weather] ?? 0, protection);
  // Návrat k normálu je úměrný odchylce, ne pevný bod. Při pevném bodu se
  // rozmáčené hřiště zaseklo na stovce na celé týdny — půda se vsakuje tím
  // rychleji, čím je nasycenější.
  const kNormalu = (MOISTURE_NORMAL - current) * 0.12;
  return applyProtection(clamp(current + posun + kNormalu), protection);
}

/**
 * Kolik bodů kondice trávníku ubere mráz za den.
 *
 * Zmrzlý trávník praská a při hraní se z něj odlamují drny. Jen sníh — déšť
 * ani vítr kvalitu drnu samy o sobě neničí, ty řeší vlhkost.
 */
export function pitchFrostDamage(weather: Weather | null | undefined): number {
  return weather === "snow" ? 1 : 0;
}
