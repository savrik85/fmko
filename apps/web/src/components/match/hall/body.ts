/** Postava hráče: z výšky, váhy a věku míry, podle kterých se kreslí, jak rychle klusá a jak slaví gól. */
import { clamp, hashOf } from "./math";
import type { HallPerson } from "./types";

export interface Body {
  /** Délka nohou a trupu, poloměr hlavy. */
  leg: number; torso: number; head: number;
  /** Poloviční šířka ramen a pasu; `belly` říká, o kolik břicho přečnívá před pas. */
  shoulders: number; waist: number; belly: number;
  /** Tloušťka rukou a nohou, 1 = normální. */
  limb: number;
  /** 0 = štíhlý nebo normální, 1 = pořádný obr. */
  heavy: number;
  /** Váha v kg: rozhoduje, kdo koho odstrčí. */
  mass: number;
}

const AVERAGE_HEIGHT = 180, AVERAGE_BMI = 23.5;
/** O kolik se rozdíly ve výšce zvětšují, ať je i na mobilu poznat čahoun od prcka. */
const TALL_STRETCH = 1.8;

export const bmiOf = (p: HallPerson) => (p.height && p.weight ? p.weight / (p.height / 100) ** 2 : AVERAGE_BMI);

function measure(person: HallPerson): Body {
  const height = clamp(person.height ?? AVERAGE_HEIGHT, 115, 205), bmi = bmiOf(person);
  const tall = 1 + ((height - AVERAGE_HEIGHT) / AVERAGE_HEIGHT) * TALL_STRETCH;
  const bulk = clamp((bmi - AVERAGE_BMI) / 9, -0.6, 1.35), athletic = person.build === "athletic";
  return {
    leg: 4.3 * tall ** 1.25, torso: 4.3 * tall ** 0.9, head: 1.55 + Math.max(0, bulk) * 0.14,
    shoulders: 1.75 * (1 + bulk * 0.24) + (athletic ? 0.28 : 0), waist: 1.5 * (1 + bulk * (bulk > 0 ? 0.62 : 0.55)) - (athletic ? 0.12 : 0),
    belly: clamp((bmi - 25) / 9.5, 0, 1.15) * 2.5, limb: 1 + bulk * (bulk > 0 ? 0.42 : 0.5), heavy: clamp(bulk, 0, 1), mass: person.weight ?? 76,
  };
}

const measured = new WeakMap<HallPerson, Body>();
export function bodyOf(person: HallPerson): Body {
  const known = measured.get(person);
  if (known) return known;
  const body = measure(person);
  measured.set(person, body);
  return body;
}

/** Jak rychle hráč klusá do postavení. Obr a veterán dobíhají pozdě, na výsledek to vliv nemá. */
export function paceOf(person: HallPerson): number {
  const { heavy } = bodyOf(person), age = person.age ?? 27;
  return clamp(1.04 - heavy * 0.28 - clamp((age - 33) / 100, 0, 0.12), 0.68, 1.04);
}

export type Celebration = "jump" | "plane" | "knees" | "carp" | "dance" | "belly";
const SCORER_PARTY: Celebration[] = ["knees", "carp", "plane", "dance", "jump"], FRIEND_PARTY: Celebration[] = ["jump", "dance", "plane", "jump"];
/** Každý má svoji oslavu a drží se jí. Kdo má břicho, ten s ním zatřese; na zem se vrhá jen střelec. */
export function celebrationOf(person: HallPerson, scorer: boolean): Celebration {
  const luck = hashOf(person.id);
  if (bodyOf(person).belly > 0.95) return scorer && luck < 0.35 ? "carp" : "belly";
  const styles = scorer ? SCORER_PARTY : FRIEND_PARTY;
  return styles[Math.floor(luck * styles.length)];
}
