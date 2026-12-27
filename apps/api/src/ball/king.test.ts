import { describe, expect, it } from "vitest";
import { pickKing, rankCandidates, type KingCandidate } from "./king";

type Scene = Parameters<typeof rankCandidates>[0][number];
const scene = (text: string, players: Array<[string, number]>): Scene => ({
  text, people: players.map(([id]) => ({ kind: "player" as const, id, teamId: id.split("-")[0] })),
  effects: players.filter(([, value]) => value !== 0).map(([playerId, value]) => ({ playerId, kind: "morale" as const, value })),
});
const eligible = (...ids: string[]) => new Map(ids.map((id) => [id, { teamId: id.split("-")[0], name: `Hráč ${id}` }]));

describe("kandidáti na krále plesu", () => {
  it("nejvýš šest, z klubu jeden, nejdřív ti, kteří předvedli nejvíc", () => {
    const scenes = [
      scene("Tančil na stole. A pak spadl.", [["a-1", 8], ["a-2", 2]]), scene("Vyhrál prase.", [["b-1", 5]]), scene("Zpíval.", [["c-1", 4]]),
      scene("Recitoval.", [["d-1", 3]]), scene("Usnul.", [["e-1", -2]]), scene("Tleskal.", [["f-1", 1]]), scene("Seděl.", [["g-1", 0]]),
    ];
    const found = rankCandidates(scenes, eligible("a-1", "a-2", "b-1", "c-1", "d-1", "e-1", "f-1", "g-1"));
    expect(found.map((c) => c.playerId)).toEqual(["a-1", "b-1", "c-1", "d-1", "e-1", "f-1"]);
    expect(found[0]).toMatchObject({ teamId: "a", name: "Hráč a-1", note: "Tančil na stole." });
  });

  it("kdo přišel bez trenéra, nekandiduje; víc scén se sčítá", () => {
    const scenes = [scene("Pil.", [["x-1", 8]]), scene("Tančil.", [["a-1", 3]]), scene("Zpíval.", [["b-1", 2]]), scene("Tančil znovu.", [["b-1", 2]])];
    expect(rankCandidates(scenes, eligible("a-1", "b-1")).map((c) => c.playerId)).toEqual(["b-1", "a-1"]);
  });
});

describe("král plesu", () => {
  const candidates: KingCandidate[] = [
    { playerId: "a-1", teamId: "a", name: "A", note: "", score: 20 }, { playerId: "b-1", teamId: "b", name: "B", note: "", score: 15 }, { playerId: "c-1", teamId: "c", name: "C", note: "", score: 10 },
  ];

  it("rozhodují hlasy, bez hlasů pořadatel vybere toho, kdo předvedl nejvíc", () => {
    expect(pickKing(candidates, ["c-1", "c-1", "a-1"], "ball-s4-south")?.playerId).toBe("c-1");
    expect(pickKing(candidates, [], "ball-s4-south")?.playerId).toBe("a-1");
    expect(pickKing([], ["a-1"], "ball-s4-south")).toBeNull();
  });

  it("shodu rozhodne los, který vyjde pokaždé stejně", () => {
    const votes = ["b-1", "c-1", "b-1", "c-1"];
    const winners = Array.from({ length: 30 }, (_, i) => pickKing(candidates, votes, `ball-${i}`)!.playerId);
    expect(new Set(winners)).toEqual(new Set(["b-1", "c-1"]));
    expect(pickKing([...candidates].reverse(), [...votes].reverse(), "ball-7")!.playerId).toBe(winners[7]);
  });
});
