/** Výběr ligy: seskupení po okresech a dvojice áčka/U21. */
import { describe, expect, it } from "vitest";
import {
  clubNameInLeague, counterpartLeagueId, findLeague, groupByDistrict, leagueIdFor, leagueTitle, movementBar, ownLeagueId,
  type LeagueOption, type OwnLeagues,
} from "./league-options";

const league = (id: string, name: string, district: string, u21: string | null = `${id}-u21`): LeagueOption =>
  ({ id, name, district, level: "okresni_prebor", team_count: 14, u21_league_id: u21 });

const LEAGUES = [
  league("pt1", "Schwan liga", "Prachatice"),
  league("pt3", "III. třída Prachatice", "Prachatice"),
  league("pha", "Kofola liga", "Praha"),
  league("st", "Okresní přebor Strakonice", "Strakonice"),
  league("cl", "Okresní přebor Česká Lípa", "Česká Lípa", null),
];

describe("výběr ligy", () => {
  it("vlastní okres je první, ostatní podle české abecedy (ch je až za h)", () => {
    expect(groupByDistrict(LEAGUES, "senior", "Strakonice").map((g) => g.district))
      .toEqual(["Strakonice", "Česká Lípa", "Praha", "Prachatice"]);
  });

  it("uvnitř okresu drží pořadí z API", () => {
    expect(groupByDistrict(LEAGUES, "senior", "Prachatice")[0].leagues.map((l) => l.id)).toEqual(["pt1", "pt3"]);
  });

  it("v U21 nenabízí ligu, která U21 nemá", () => {
    expect(groupByDistrict(LEAGUES, "u21", null).map((g) => g.district)).toEqual(["Praha", "Prachatice", "Strakonice"]);
    expect(leagueIdFor(LEAGUES[4], "u21")).toBeNull();
  });

  it("podle id pozná áčka i U21", () => {
    expect(findLeague(LEAGUES, "pt3")).toEqual({ league: LEAGUES[1], squad: "senior" });
    expect(findLeague(LEAGUES, "pt3-u21")).toEqual({ league: LEAGUES[1], squad: "u21" });
    expect(findLeague(LEAGUES, "neznama")).toBeNull();
    expect(findLeague(LEAGUES, null)).toBeNull();
  });

  it("U21 se jmenuje podle své ligy áček", () => {
    expect(leagueTitle({ league: LEAGUES[0], squad: "senior" })).toBe("Schwan liga");
    expect(leagueTitle({ league: LEAGUES[0], squad: "u21" })).toBe("Schwan liga U21");
  });

  it("příponu U21 u klubu schová jen v lize U21", () => {
    expect(clubNameInLeague("AC Jitona Spůle U21", "u21")).toBe("AC Jitona Spůle");
    expect(clubNameInLeague("AC Jitona Spůle U21", "senior")).toBe("AC Jitona Spůle U21");
  });
});

describe("vlastní liga áčka a U21", () => {
  const same: OwnLeagues = { leagueId: "pt1", u21TeamId: "club-u21", u21LeagueId: "pt1-u21" };
  /** Áčko hraje přebor, U21 sestoupila do III. třídy. */
  const mixed: OwnLeagues = { leagueId: "pt1", u21TeamId: "club-u21", u21LeagueId: "pt3-u21" };
  const none: OwnLeagues = { leagueId: "cl", u21TeamId: null, u21LeagueId: null };
  const target = (leagueId: string, own: OwnLeagues) => counterpartLeagueId(findLeague(LEAGUES, leagueId)!, own);

  it("tlačítko vede z vlastní ligy na vlastní ligu druhého týmu, i když hraje jinou soutěž", () => {
    expect(target("pt1", same)).toBe("pt1-u21");
    expect(target("pt1-u21", same)).toBe("pt1");
    expect(target("pt1", mixed)).toBe("pt3-u21");
    expect(target("pt3-u21", mixed)).toBe("pt1");
  });

  it("z cizí ligy vede na její dvojici", () => {
    expect(target("st", mixed)).toBe("st-u21");
    expect(target("st-u21", mixed)).toBe("st");
    expect(target("pt3", mixed)).toBe("pt3-u21");
    expect(target("pt1-u21", mixed)).toBe("pt1");
  });

  it("liga bez U21 tlačítko nemá", () => {
    expect(target("cl", none)).toBeNull();
  });

  it("jako moje se označí liga týmu, na který se hráč dívá", () => {
    expect(ownLeagueId(mixed, "senior")).toBe("pt1");
    expect(ownLeagueId(mixed, "u21")).toBe("pt3-u21");
    expect(ownLeagueId(none, "u21")).toBeNull();
  });
});

describe("proužky v tabulce", () => {
  const bars = (movement: { promotion: boolean; relegation: boolean }) =>
    Array.from({ length: 14 }, (_, i) => movementBar(i + 1, 14, movement));

  it("první dva postupují a poslední dva sestupují", () => {
    expect(bars({ promotion: true, relegation: true })).toEqual(["up", "up", ...Array(10).fill(undefined), "down", "down"]);
  });

  it("liga ukáže jen to, co v ní jde", () => {
    expect(bars({ promotion: false, relegation: true })).toEqual([...Array(12).fill(undefined), "down", "down"]);
    expect(bars({ promotion: true, relegation: false })).toEqual(["up", "up", ...Array(12).fill(undefined)]);
    expect(bars({ promotion: false, relegation: false })).toEqual(Array(14).fill(undefined));
  });
});
