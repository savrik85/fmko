/**
 * Generický helper pro okresově lokalizované flavor texty.
 *
 * `core` = funguje v každém okrese (bez místních jmen). Volitelné per-okres
 * top-upy se ke `core` PŘIDÁVAJÍ, nikdy ho nenahrazují. Neznámý / budoucí okres
 dostane jen `core` — NIKDY cizí (šumavský/pražský) flavor.
 *
 * Vzor převzat z data/districts/index.ts (injektovaný `pick`, aby fungoval
 * jak s Math.random-based pickRandom, tak se seeded Rng.pick).
 */
export interface DistrictPool<T> {
  core: T[];
  prachatice?: T[];
  praha?: T[];
  budejovice?: T[];
  strakonice?: T[];
  ceskaLipa?: T[];
  decin?: T[];
  pribram?: T[];
}

const POOL_KEY = {
  Prachatice: "prachatice",
  Praha: "praha",
  "České Budějovice": "budejovice",
  Strakonice: "strakonice",
  "Česká Lípa": "ceskaLipa",
  Děčín: "decin",
  Příbram: "pribram",
} as const satisfies Record<string, keyof DistrictPool<unknown>>;

/** Vrátí efektivní pole pro daný okres. Neznámý/undefined okres → jen core. */
export function districtPoolFor<T>(pool: DistrictPool<T>, district?: string): T[] {
  const key = POOL_KEY[district as keyof typeof POOL_KEY];
  const local = key ? pool[key] : undefined;
  return local?.length ? [...pool.core, ...local] : pool.core;
}

/** Sloučí core + top-up daného okresu a vybere jeden přes dodaný pick. */
export function pickDistrictFlavor<T>(
  pool: DistrictPool<T>,
  district: string | undefined,
  pick: (arr: T[]) => T,
): T {
  return pick(districtPoolFor(pool, district));
}
