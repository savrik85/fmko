/** Sestava, kterou výběru nastaví vedoucí: co projde a co ne. */
import { describe, expect, it } from "vitest";
import { lineupProblem, readLineup, type SquadLineup } from "./lineup";

const NOMINATED = new Set(Array.from({ length: 16 }, (_, i) => `p${i}`));
const rows = [["GK", 1], ["DEF", 4], ["MID", 4], ["FWD", 2]] as const;
const starters = rows.flatMap(([matchPosition, count]) => Array.from({ length: count }, () => matchPosition))
  .map((matchPosition, i) => ({ playerId: `p${i}`, matchPosition, posX: 50, posY: 50 })) as SquadLineup["starters"];
const lineup = (over: Partial<SquadLineup> = {}): SquadLineup => ({ formation: "4-4-2", tactic: "balanced", hardness: "normal", starters, ...over });

describe("sestava výběru", () => {
  it("projde jedenáct různých nominovaných hráčů na místech podle rozestavení", () => {
    expect(lineupProblem(lineup(), NOMINATED)).toBeNull();
  });

  it("neznámé rozestavení, taktika nebo tvrdost neprojde", () => {
    const text = "Tohle rozestavení nebo taktiku hra nezná.";
    expect(lineupProblem(lineup({ formation: "1-1-8" }), NOMINATED)).toBe(text);
    expect(lineupProblem(lineup({ tactic: "sneaky" as SquadLineup["tactic"] }), NOMINATED)).toBe(text);
    expect(lineupProblem(lineup({ hardness: "brutal" as SquadLineup["hardness"] }), NOMINATED)).toBe(text);
  });

  it("dvakrát stejný hráč, málo hráčů, cizí hráč a špatná místa neprojdou", () => {
    expect(lineupProblem(lineup({ starters: [...starters.slice(0, 10), starters[0]] }), NOMINATED)).toBe("V základní sestavě musí být 11 různých hráčů.");
    expect(lineupProblem(lineup({ starters: starters.slice(0, 10) }), NOMINATED)).toBe("V základní sestavě musí být 11 různých hráčů.");
    expect(lineupProblem(lineup({ starters: [...starters.slice(0, 10), { ...starters[10], playerId: "stranger" }] }), NOMINATED)).toBe("Do sestavy můžou jen nominovaní hráči.");
    expect(lineupProblem(lineup({ formation: "4-3-3" }), NOMINATED)).toBe("Obsazená místa nesedí s rozestavením.");
  });

  it("poškozený zápis se bere, jako by sestava nebyla", () => {
    expect(readLineup("{")).toBeNull();
    expect(readLineup(null)).toBeNull();
    expect(readLineup(JSON.stringify(lineup()))).toEqual(lineup());
  });
});
