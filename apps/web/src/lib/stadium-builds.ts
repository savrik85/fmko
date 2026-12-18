/** Záznam z historie staveb stadionu (api: stadium/build-history.ts). */
export interface StadiumBuild {
  id: string;
  facility: string;
  label: string;
  fromLevel: number | null;
  toLevel: number | null;
  cost: number;
  builtAt: string;
  revertedAt: string | null;
  undo: { available: boolean; until: string; blockedReason: string | null } | null;
}

/** „Osvětlení, úroveň 1“. Starší stavby z plateb ve financích úroveň neznají. */
export function buildTitle(build: StadiumBuild): string {
  return build.toLevel != null ? `${build.label}, úroveň ${build.toLevel}` : build.label;
}
