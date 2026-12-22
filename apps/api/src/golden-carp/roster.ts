/**
 * O zlatého kapra: kdo do haly patří. Halové číslo a sestavení týmu, bez databáze.
 */

import { legsFactor, type Fours, type HallPlayer } from "./engine";

export const FOUR_SIZE = 4;
export const FOURS = 3;
/** Brankář, tři čtveřice, žolík a jeden náhradník (nejlíp druhý brankář). */
export const ROSTER_SIZE = 1 + FOURS * FOUR_SIZE + 2;

export interface HallCandidate {
  id: string;
  name: string;
  age: number;
  position: string;
  overallRating: number;
  skills: Record<string, number>;
  physical: Record<string, number | string>;
  personality: Record<string, number | string>;
  /** Kolik má sil; chybí = odpočatý. */
  legs?: number;
}

const num = (value: number | string | undefined, fallback: number) => (typeof value === "number" && Number.isFinite(value) ? value : fallback);
const toScale = (x: number) => Math.round(Math.max(1, Math.min(99, x)));

/**
 * Halové číslo hráče z pole: technika, přihrávka, střelba, přehled, tvořivost a zkušenost.
 * Přičítá se, o kolik fotbalovost převyšuje tělo (rychlost, síla, hlavičky, bránění), protože
 * na malé palubovce velké tělo nemá co běhat. Výška nerozhoduje. Váhy jsou naladěné na kádrech
 * z produkce 22. 12. 2026: v průměru 2,8 z osmi nejlepších do haly není v běžné desítce klubu.
 */
export function hallNumber(c: Pick<HallCandidate, "skills" | "physical">): number {
  const s = (key: string) => num(c.skills[key], 40);
  const craft = 0.34 * s("technique") + 0.16 * s("passing") + 0.12 * s("shooting") + 0.12 * s("vision") + 0.12 * s("creativity") + 0.14 * s("experience");
  const strength = num(c.physical.strength, s("strength"));
  const body = (s("speed") + strength + s("heading") + s("defense")) / 4;
  return toScale(craft + 0.4 * (craft - body));
}

/** Síla v brance: v hale rozhoduje chytání, trochu nohy a zkušenost. */
export function keeperNumber(c: Pick<HallCandidate, "skills">): number {
  return toScale(0.84 * num(c.skills.goalkeeping, 1) + 0.08 * num(c.skills.technique, 40) + 0.08 * num(c.skills.experience, 40));
}

/** Halové číslo podle toho, kolik má hráč zrovna sil: unavený technik je horší než odpočatý průměr. */
export const readyNumber = (c: HallCandidate): number => hallNumber(c) * legsFactor(c.legs ?? 100);

/** Příhody dne, které mění výkon jednoho hráče. */
export interface DayEffect { hall?: number; finishing?: number }

export function toHallPlayer(c: HallCandidate, legs: number, asKeeper: boolean, effect: DayEffect = {}): HallPlayer {
  const s = (key: string) => num(c.skills[key], 40);
  return {
    id: c.id, name: c.name,
    hall: toScale((asKeeper ? keeperNumber(c) : hallNumber(c)) + (effect.hall ?? 0)),
    finishing: toScale(0.7 * s("shooting") + 0.3 * s("technique") + (effect.finishing ?? 0)),
    passing: s("passing"), technique: s("technique"), speed: s("speed"),
    strength: num(c.physical.strength, s("strength")), stamina: num(c.physical.stamina, s("stamina")),
    workRate: num(c.personality.workRate, 50), discipline: num(c.personality.discipline, 50),
    injuryProneness: num(c.physical.injuryProneness, num(c.personality.injuryProneness, 50)),
    legs,
  };
}

export interface HallRoster {
  keeper: string;
  fours: Fours<string>;
  /** Jde za prvního, kdo vypadne. */
  joker: string | null;
  spares: string[];
}

/**
 * Sestava bez zásahu trenéra: nejlepší brankář, tři čtveřice podle halového čísla a sil, žolík
 * a druhý brankář (když ho klub nemá, další hráč). Komu lidi chybí, má kratší třetí čtveřici.
 * Null = klub nemá brankáře a osm lidí.
 */
export function suggestRoster(candidates: HallCandidate[]): HallRoster | null {
  const keepers = candidates.filter((c) => c.position === "GK").sort((a, b) => keeperNumber(b) - keeperNumber(a));
  const field = candidates.filter((c) => c.position !== "GK").sort((a, b) => readyNumber(b) - readyNumber(a));
  // Bez gólmana jde do branky ten, kdo v ní umí nejvíc.
  const keeper = keepers[0] ?? [...field].sort((a, b) => keeperNumber(b) - keeperNumber(a))[0];
  if (!keeper) return null;
  const players = field.filter((c) => c.id !== keeper.id);
  if (players.length < 2 * FOUR_SIZE) return null;
  const inFours = FOURS * FOUR_SIZE;
  const rest = [...keepers.slice(1, 2), ...players.slice(inFours + 1)];
  return {
    keeper: keeper.id,
    fours: [0, 1, 2].map((i) => players.slice(i * FOUR_SIZE, (i + 1) * FOUR_SIZE).map((c) => c.id)) as Fours<string>,
    joker: players[inFours]?.id ?? null,
    spares: rest.slice(0, ROSTER_SIZE - inFours - 2).map((c) => c.id),
  };
}
