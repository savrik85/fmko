/** Rozsazení plesu: stoly po třech až pěti klubech, k sobě ti, mezi kterými něco je. */

import type { CoachPairInfo } from "../events/district-event";
import type { Rng } from "../generators/rng";

const CLUBS_PER_TABLE = 4;
const CLUBS_PER_TABLE_MAX = 5;

/** Jak moc k sobě dva trenéři patří: rivalita i spojenectví přitahuje, bratři nejvíc. */
function pull(pair: CoachPairInfo): number {
  return Math.max(Math.abs(pair.heat), Math.abs(pair.respect)) + (pair.brothers ? 100 : 0);
}

/** Od téhle síly vztahu má smysl je posadit k sobě. */
const PULL_MIN = 30;

export function seatTables(teamIds: string[], pairs: CoachPairInfo[], rng: Rng): string[][] {
  if (!teamIds.length) return [];
  const count = teamIds.length <= CLUBS_PER_TABLE_MAX ? 1 : Math.round(teamIds.length / CLUBS_PER_TABLE);
  const tables = Array.from({ length: count }, (_, i) => ({
    seats: Math.floor(teamIds.length / count) + (i < teamIds.length % count ? 1 : 0), clubs: [] as string[],
  }));
  const free = (table: (typeof tables)[number]) => table.seats - table.clubs.length;

  // Skupiny, které patří k sobě: od nejsilnějšího vztahu, dokud se vejdou k jednomu stolu.
  const groupOf = new Map(rng.shuffle([...teamIds]).map((id) => [id, [id]]));
  for (const pair of [...pairs].filter((p) => pull(p) >= PULL_MIN).sort((a, b) => pull(b) - pull(a))) {
    const a = groupOf.get(pair.teamA);
    const b = groupOf.get(pair.teamB);
    if (!a || !b || a === b || a.length + b.length > tables[0].seats) continue;
    a.push(...b);
    for (const id of b) groupOf.set(id, a);
  }
  // Největší skupiny první, vždycky ke stolu s nejvíc volnými místy. Kam se skupina nevejde celá, rozdělí se.
  for (const group of [...new Set(groupOf.values())].sort((a, b) => b.length - a.length)) {
    for (let rest = group; rest.length > 0;) {
      const table = tables.reduce((top, t) => (free(t) > free(top) ? t : top));
      const seated = rest.slice(0, free(table));
      table.clubs.push(...seated);
      rest = rest.slice(seated.length);
    }
  }
  return tables.map((t) => t.clubs);
}
