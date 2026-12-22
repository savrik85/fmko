import { describe, expect, it } from "vitest";
import { crowdLine, describeEvent } from "./commentary";
import { playMatch, type HallEvent, type HallMatchInput, type HallPlayer, type HallTeam, type VenueKey } from "./engine";

const player = (id: string): HallPlayer => ({ id, name: id, hall: 50, keeper: 50, passing: 50, technique: 50, speed: 50, finishing: 50, stamina: 50, workRate: 50, strength: 45, legs: 100, temper: 50, age: 25 }) as unknown as HallPlayer;
const team = (side: string): HallTeam => ({
  keeper: player(`${side}-keeper`), fours: [[1, 2, 3, 4].map((n) => player(`${side}${n}`)), [5, 6, 7, 8].map((n) => player(`${side}${n}`)), [9, 10, 11, 12].map((n) => player(`${side}${n}`))], bench: [],
  plan: { style: "passing", share: 33, timeoutRule: "two_goals", flyingKeeper: false },
}) as unknown as HallTeam;

describe("komentář halového zápasu", () => {
  it("zákrok patří brankáři: jméno v události i ve větě je gólman, ne střelec", () => {
    const saves: HallEvent[] = [];
    for (let i = 0; i < 20; i++) saves.push(...playMatch({ matchId: `s${i}`, venue: "sokol_hall", knockout: false, home: team("h"), away: team("a") } as unknown as HallMatchInput).events.filter((e) => e.type === "save"));
    expect(saves.length).toBeGreaterThan(20);
    for (const [i, e] of saves.entries()) {
      expect(e.playerId).toBe(`${e.side === "home" ? "h" : "a"}-keeper`);
      const text = describeEvent("m", i, e, { player: "Adam Svoboda", helper: null, club: "Klub" }, "sokol_hall").text;
      expect(text).toContain("Adam Svoboda");
      expect(text).not.toMatch(/gólman|pálil|kopačce/i);
      expect(e.shooterId).toMatch(e.side === "home" ? /^a\d/ : /^h\d/);
    }
  });

  it("věta stejné události je pokaždé stejná", () => {
    const cast = { player: "Jan Novák", helper: "Petr Malý", club: "Klub" };
    const goal = { minute: 3, type: "goal", side: "home", playerId: "h1" } as HallEvent;
    expect(describeEvent("m", 4, goal, cast, "sokol_hall").text).toBe(describeEvent("m", 4, goal, cast, "sokol_hall").text);
    expect(describeEvent("m", 4, goal, cast, "sokol_hall").text).toContain("Přihrával Petr Malý.");
  });

  it("u zákroku je vedle brankáře napsaný i střelec", () => {
    const save = { minute: 3, type: "save", side: "home", playerId: "h-keeper", shooterId: "a1" } as HallEvent;
    expect(describeEvent("m", 1, save, { player: "Jan Novák", helper: "Petr Malý", club: "Klub" }, "main_hall").text).toMatch(/Jan Novák.*Střílel Petr Malý\.$/);
  });

  it("žádná věta nemá dlouhou pomlčku a hláška jedné haly se neobjeví v jiné", () => {
    const say = (venue: VenueKey) => Array.from({ length: 400 }, (_, i) => (["goal", "save", "miss", "post", "slip", "timeout", "suspension", "injury", "flying_keeper", "empty_net"] as const)
      .map((type) => describeEvent("m", i, { minute: 1, type, side: "home", playerId: "p" }, { player: "Jan Novák", helper: null, club: "Klub" }, venue).text)).flat();
    const byVenue = Object.fromEntries((["sokol_hall", "school_gym", "bubble", "culture_house", "riding_hall", "main_hall"] as const).map((v) => [v, say(v).join("\n")]));
    for (const text of Object.values(byVenue)) expect(text).not.toMatch(/[–—]/);
    expect(byVenue.riding_hall).toMatch(/Kůň/);
    expect(byVenue.school_gym).not.toMatch(/Kůň|nafukovačky|oponu/);
    expect(byVenue.bubble).not.toMatch(/žebřiny|Kůň/);
  });

  it("v jednom zápase se hláška nevrátí, dokud se nevystřídají ostatní", () => {
    const cast = { player: "Jan Novák", helper: null, club: "Klub" };
    for (const [type, atLeast] of [["goal", 15], ["save", 14], ["miss", 14]] as const) {
      const said = Array.from({ length: atLeast }, (_, i) => describeEvent("m", i, { minute: 1, type, side: "home", playerId: "p" }, cast, "main_hall").text);
      expect(new Set(said).size, type).toBe(atLeast);
    }
  });

  it("tribuna v každé minutě něco říká a pokaždé totéž", () => {
    expect(crowdLine("m", 5, "bubble")).toBe(crowdLine("m", 5, "bubble"));
    expect(new Set(Array.from({ length: 21 }, (_, i) => crowdLine("m", i, "bubble"))).size).toBeGreaterThan(8);
  });
});
