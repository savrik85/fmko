import { describe, expect, it } from "vitest";
import { simulateMatch } from "./simulation";
import { createRng } from "../generators/rng";
import { createPlayer, createTeam } from "./test-helpers/lineup";
import type { TeamSetup } from "./types";

/**
 * Náhradní brankář nestřídá unaveného hráče v poli.
 *
 * Když na lavičce nikdo jiný nezbyl, posílal ho asistent do pole: na testu 31. 12. chodil
 * v Lize veteránů náhradní brankář do hry v každém zápase, protože výběr má jen pět náhradníků.
 */
function tiredTeam(id: number, name: string): TeamSetup {
  const team = createTeam(id, name);
  for (const p of team.lineup) if (p.position !== "GK") p.condition = 20;
  team.subs = [createPlayer(id * 100 + 50, "MID"), createPlayer(id * 100 + 51, "GK")];
  return team;
}

describe("náhradní brankář", () => {
  it("nestřídá unaveného hráče v poli, i když je na lavičce poslední", () => {
    let fieldSubs = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const r = simulateMatch(createRng(seed), { home: tiredTeam(1, "Domácí"), away: tiredTeam(2, "Hosté"), weather: "sunny", isHomeAdvantage: false });
      const injured = r.events.filter((e) => e.type === "injury").map((e) => e.minute);
      const sentOff = r.events.filter((e) => e.type === "card" && e.detail === "red").map((e) => e.minute);
      for (const e of r.events.filter((x) => x.type === "substitution")) {
        if (e.playerId % 100 === 50) fieldSubs++;
        // Za zraněného nebo za vyloučeného brankáře jít smí.
        if (e.playerId % 100 === 51) expect([...injured, ...sentOff], `zápas ${seed}: ${e.description}`).toContain(e.minute);
      }
    }
    expect(fieldSubs).toBeGreaterThan(0);
  });
});
