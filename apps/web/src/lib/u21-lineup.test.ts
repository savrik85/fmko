/** Karta Sestava U21: co z výběru vyjde pro příští zápas a jak se výběr mění. */
import { describe, expect, it } from "vitest";
import { lineupOutlook, lineupSummary, toggleMustPlay, type U21LineupView, type U21SquadMember } from "./u21-lineup";

const RATINGS: Record<string, number[]> = { GK: [40, 20], DEF: [50, 48, 46, 44, 21], MID: [55, 52, 51, 49, 22], FWD: [60, 58, 23] };
const squad: U21SquadMember[] = Object.entries(RATINGS).flatMap(([position, ratings]) => ratings.map((rating, i) => ({
  id: `${position}-${i}`, firstName: "Jan", lastName: `${position}${i}`, age: 18, position, rating, absence: null, recentShare: 0,
})));
const view = (over: Partial<U21LineupView> = {}): U21LineupView => ({
  formation: null, mustPlay: [], priority: "result", usualFormation: null, match: { scheduledAt: "2026-12-30T17:00:00.000Z", opponent: "FK Zbytiny U21" }, squad, ...over,
});

describe("co vyjde pro příští zápas", () => {
  it("vybraný nastoupí na svém místě", () => {
    const out = lineupOutlook(view(), { formation: null, mustPlay: ["DEF-4"], priority: "result" });
    expect(out.formation).toBe("4-4-2");
    expect(out.chosen).toEqual([{ player: squad.find((p) => p.id === "DEF-4"), status: { kind: "starts", slot: "DEF", moved: false } }]);
  });

  it("kdo se na svou řadu nevejde, má uvedené jiné místo", () => {
    const out = lineupOutlook(view(), { formation: "4-5-1", mustPlay: ["FWD-0", "FWD-1"], priority: "result" });
    expect(out.chosen.map((c) => c.status)).toEqual([
      { kind: "starts", slot: "FWD", moved: false }, { kind: "starts", slot: "MID", moved: true },
    ]);
  });

  it("zraněný nehraje a ve výběru zůstává", () => {
    const injured = squad.map((p) => (p.id === "MID-4" ? { ...p, absence: "injury" as const } : p));
    const out = lineupOutlook(view({ squad: injured }), { formation: null, mustPlay: ["MID-4"], priority: "result" });
    expect(out.chosen.map((c) => c.status)).toEqual([{ kind: "out", absence: "injury" }]);
  });

  it("vypíše celou jedenáctku po řadách", () => {
    const { rows } = lineupOutlook(view(), { formation: "4-4-2", mustPlay: ["DEF-4"], priority: "result" });
    expect(rows.map((r) => [r.label, r.players.map((p) => p.player.id)])).toEqual([
      ["Brankář", ["GK-0"]], ["Obrana", ["DEF-0", "DEF-1", "DEF-2", "DEF-4"]], ["Záloha", ["MID-0", "MID-1", "MID-2", "MID-3"]], ["Útok", ["FWD-0", "FWD-1"]],
    ]);
    expect(rows.flatMap((r) => r.players).some((p) => p.chance)).toBe(false);
  });

  it("Šanci všem pustí toho, kdo seděl, a řekne, kdo by na výsledek nehrál", () => {
    const tired = view({ squad: squad.map((p) => (p.id === "DEF-3" ? { ...p, recentShare: 1 } : p)) });
    const defence = (priority: "result" | "chances") => lineupOutlook(tired, { formation: "4-4-2", mustPlay: [], priority }).rows[1].players.map((p) => [p.player.id, p.chance]);
    expect(defence("result")).toEqual([["DEF-0", false], ["DEF-1", false], ["DEF-2", false], ["DEF-3", false]]);
    expect(defence("chances")).toEqual([["DEF-0", false], ["DEF-1", false], ["DEF-2", false], ["DEF-4", true]]);
  });

  it("bez zápasu nic netvrdí", () => {
    const out = lineupOutlook(view({ match: null }), { formation: null, mustPlay: ["DEF-4"], priority: "result" });
    expect(out.formation).toBeNull();
    expect(out.rows).toEqual([]);
    expect(out.chosen.map((c) => c.status)).toEqual([null]);
  });
});

describe("výběr hráčů", () => {
  it("klepnutí hráče přidá a druhé odebere", () => {
    expect(toggleMustPlay(squad, ["DEF-4"], "MID-4")).toEqual(["DEF-4", "MID-4"]);
    expect(toggleMustPlay(squad, ["DEF-4", "MID-4"], "DEF-4")).toEqual(["MID-4"]);
  });

  it("druhý brankář vystřídá prvního", () => {
    expect(toggleMustPlay(squad, ["GK-0", "MID-4"], "GK-1")).toEqual(["MID-4", "GK-1"]);
  });

  it("šestého hráče nepřidá, výměna brankáře při plném výběru projde", () => {
    const full = ["GK-0", "DEF-4", "MID-4", "FWD-2", "DEF-3"];
    expect(toggleMustPlay(squad, full, "MID-3")).toBe(full);
    expect(toggleMustPlay(squad, full, "GK-1")).toEqual(["DEF-4", "MID-4", "FWD-2", "DEF-3", "GK-1"]);
  });
});

describe("shrnutí na zabalené kartě", () => {
  it("bez výběru řekne, že skládá hra a co jde určit", () => {
    expect(lineupSummary(view())).toBe("Skládá ji hra. Můžeš určit, kdo musí hrát.");
  });

  it("vypíše formaci i jména a u koho nemůže, řekne proč", () => {
    const injured = squad.map((p) => (p.id === "MID-4" ? { ...p, absence: "injury" as const } : p));
    expect(lineupSummary(view({ formation: "3-4-3" }))).toBe("Formace 3-4-3.");
    expect(lineupSummary(view({ squad: injured, mustPlay: ["DEF-4", "FWD-2", "MID-4"] }))).toBe("Musí hrát DEF4, FWD2 a MID4 (zranění).");
    expect(lineupSummary(view({ formation: "3-4-3", mustPlay: ["DEF-4"] }))).toBe("Formace 3-4-3. Musí hrát DEF4.");
  });

  it("řekne, že se má hrát na šanci pro všechny", () => {
    expect(lineupSummary(view({ priority: "chances" }))).toBe("Šanci dostanou všichni.");
    expect(lineupSummary(view({ priority: "chances", formation: "3-4-3", mustPlay: ["DEF-4"] }))).toBe("Šanci dostanou všichni. Formace 3-4-3. Musí hrát DEF4.");
  });

  it("dva stejná příjmení odliší křestním jménem", () => {
    const twins = squad.map((p) => (p.id === "DEF-3" ? { ...p, firstName: "Petr", lastName: "DEF4" } : p));
    expect(lineupSummary(view({ squad: twins, mustPlay: ["DEF-4"] }))).toBe("Musí hrát Jan DEF4.");
  });
});
