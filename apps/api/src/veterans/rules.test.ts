/**
 * Liga veteránů: pevná pravidla. Skupiny podle síly, kdo smí do výběru, kdo jde za odmítnutého.
 * Návrh: docs/superpowers/specs/2026-12-31-veterans-league-design.md
 */
import { describe, expect, it } from "vitest";
import {
  groupPrizes, groupSchedule, groupSizes, nominationProblem, splitIntoGroups, splitPrize, squadStrength, suggestSquad, travellingSquad,
  youthTrainingPct, type VeteranCandidate,
} from "./rules";

const POSITIONS = ["GK", "DEF", "DEF", "MID", "MID", "FWD"] as const;

/** Liga o `clubs` klubech, v každém šest veteránů (jeden brankář); lepší klub má vyšší číslo. */
function pool(clubs = 14, over: (c: VeteranCandidate) => Partial<VeteranCandidate> = () => ({})): VeteranCandidate[] {
  const out: VeteranCandidate[] = [];
  for (let club = 0; club < clubs; club++) {
    POSITIONS.forEach((position, i) => {
      const c: VeteranCandidate = { playerId: `p${club}-${i}`, clubId: `c${club}`, position, age: 33 + (i % 4), rating: 40 + club + i, available: true };
      out.push({ ...c, ...over(c) });
    });
  }
  return out;
}

const byId = (all: VeteranCandidate[], ids: string[]) => ids.map((id) => all.find((c) => c.playerId === id)!);
const perClub = (list: VeteranCandidate[]) => Math.max(...Object.values(list.reduce<Record<string, number>>((n, c) => ({ ...n, [c.clubId]: (n[c.clubId] ?? 0) + 1 }), {})));

describe("co z toho mají kluby", () => {
  it("odměna se dělí podle startů, po stovkách a nikdy víc, než kolik jí je", () => {
    const shares = splitPrize(100_000, new Map([["a", 12], ["b", 6], ["c", 3], ["d", 0]]));
    expect([...shares]).toEqual([["a", 57_100], ["b", 28_500], ["c", 14_200]]);
    expect([...shares.values()].reduce((sum, n) => sum + n, 0)).toBeLessThanOrEqual(100_000);
    expect(splitPrize(100_000, new Map())).toEqual(new Map());
    expect(splitPrize(100_000, new Map([["a", 0]]))).toEqual(new Map());
  });

  it("mladí se učí o dvě procenta rychleji za každý start, nejvýš o dvacet", () => {
    expect([0, 1, 6, 10, 14].map(youthTrainingPct)).toEqual([0, 2, 12, 20, 20]);
  });
});

describe("skupiny", () => {
  it("dělí ligy po čtyřech, nikdy méně než tři a víc než pět", () => {
    expect(groupSizes(11)).toEqual([4, 4, 3]);
    expect(groupSizes(12)).toEqual([4, 4, 4]);
    expect(groupSizes(10)).toEqual([4, 3, 3]);
    expect(groupSizes(9)).toEqual([5, 4]);
    expect(groupSizes(5)).toEqual([5]);
    for (let n = 3; n <= 40; n++) {
      const sizes = groupSizes(n);
      expect(sizes.reduce((a, b) => a + b, 0)).toBe(n);
      expect(Math.min(...sizes)).toBeGreaterThanOrEqual(3);
      expect(Math.max(...sizes)).toBeLessThanOrEqual(5);
    }
  });

  it("na soutěž jsou potřeba aspoň tři ligy", () => {
    expect(groupSizes(2)).toEqual([]);
    expect(splitIntoGroups([{ id: "a", strength: 50 }, { id: "b", strength: 40 }])).toEqual([]);
  });

  it("nejsilnější ligy jdou do první skupiny, při shodě rozhodne pevné pořadí", () => {
    const leagues = [35, 60, 59, 54, 34, 58, 55, 52, 49, 54, 34].map((strength, i) => ({ id: `l${String(i).padStart(2, "0")}`, strength }));
    const groups = splitIntoGroups(leagues);
    expect(groups.map((g) => g.length)).toEqual([4, 4, 3]);
    expect(groups[0]).toEqual(["l01", "l02", "l05", "l06"]);
    expect(groups[2]).toEqual(["l00", "l04", "l10"]);
    expect(splitIntoGroups([...leagues].reverse())).toEqual(groups);
  });

  it("každá skupina má odměnu pro prvního a poloviční pro druhého, další skupiny berou jako poslední", () => {
    expect(groupPrizes(1)).toEqual({ winner: 100_000, runnerUp: 50_000 });
    expect(groupPrizes(2)).toEqual({ winner: 70_000, runnerUp: 35_000 });
    expect(groupPrizes(3)).toEqual({ winner: 50_000, runnerUp: 25_000 });
    expect(groupPrizes(4)).toEqual({ winner: 50_000, runnerUp: 25_000 });
  });
});

describe("rozpis skupiny", () => {
  const pairs = (ids: string[]) => groupSchedule(ids).flat().map((m) => `${m.home}-${m.away}`);

  it("ve třech a ve čtyřech hraje každý s každým doma i venku během šesti kol", () => {
    for (const ids of [["a", "b", "c"], ["a", "b", "c", "d"]]) {
      const rounds = groupSchedule(ids);
      expect(rounds).toHaveLength(6);
      const all = pairs(ids);
      expect(new Set(all).size).toBe(all.length);
      expect(all).toHaveLength(ids.length * (ids.length - 1));
    }
  });

  it("v pětičlenné skupině hraje každý s každým jednou během pěti kol", () => {
    const rounds = groupSchedule(["a", "b", "c", "d", "e"]);
    expect(rounds).toHaveLength(5);
    const met = rounds.flat().map((m) => [m.home, m.away].sort().join("-"));
    expect(new Set(met).size).toBe(10);
  });

  it("nikdo nehraje v jednom kole dvakrát ani sám se sebou", () => {
    for (const n of [3, 4, 5]) {
      for (const round of groupSchedule(Array.from({ length: n }, (_, i) => `t${i}`))) {
        const playing = round.flatMap((m) => [m.home, m.away]);
        expect(new Set(playing).size).toBe(playing.length);
      }
    }
  });
});

describe("automatická nominace", () => {
  it("vezme 16 nejlepších, nejvýš dva z klubu a aspoň dva brankáře", () => {
    const all = pool();
    const squad = byId(all, suggestSquad(all).squad);
    expect(squad).toHaveLength(16);
    expect(perClub(squad)).toBeLessThanOrEqual(2);
    expect(squad.filter((c) => c.position === "GK").length).toBeGreaterThanOrEqual(2);
    expect(squad.filter((c) => c.position === "DEF").length).toBeGreaterThanOrEqual(4);
    expect(squad.filter((c) => c.position === "MID").length).toBeGreaterThanOrEqual(4);
    expect(squad.filter((c) => c.position === "FWD").length).toBeGreaterThanOrEqual(2);
    expect(nominationProblem(suggestSquad(all).squad, all)).toBeNull();
  });

  it("náhradníci nejsou v šestnáctce a je mezi nimi někdo na každé místo", () => {
    const all = pool();
    const { squad, reserves } = suggestSquad(all);
    expect(reserves.some((id) => squad.includes(id))).toBe(false);
    expect(new Set(byId(all, reserves).map((c) => c.position))).toEqual(new Set(["GK", "DEF", "MID", "FWD"]));
    expect(reserves.length).toBeGreaterThanOrEqual(6);
  });

  it("nebere nedostupné a mladší 33 let", () => {
    const all = pool(14, (c) => (c.clubId === "c13" ? { available: false } : c.clubId === "c12" ? { age: 32 } : {}));
    const { squad, reserves } = suggestSquad(all);
    expect(byId(all, [...squad, ...reserves]).some((c) => c.clubId === "c13" || c.clubId === "c12")).toBe(false);
  });

  it("když brankáři 33+ chybí, vezme nejstaršího mladšího", () => {
    const all = pool(14, (c) => (c.position === "GK" ? { age: c.clubId === "c3" ? 32 : c.clubId === "c5" ? 31 : 27 } : {}));
    const keepers = byId(all, suggestSquad(all).squad).filter((c) => c.position === "GK");
    expect(keepers.map((c) => c.clubId).sort()).toEqual(["c3", "c5"]);
    expect(nominationProblem(suggestSquad(all).squad, all)).toBeNull();
  });

  it("z malé ligy vybere, kolik jde, a nic nevymýšlí", () => {
    const all = pool(3);
    expect(suggestSquad(all).squad).toHaveLength(6);
  });
});

describe("kontrola nominace vedoucího", () => {
  const all = pool();
  const good = suggestSquad(all).squad;

  it("chce aspoň 16 různých hráčů a nejvýš 8 náhradníků", () => {
    expect(nominationProblem(good.slice(0, 15), all)).toBe("Vyber 16 hráčů, chybí ještě 1.");
    expect(nominationProblem([...good.slice(0, 15), good[0]], all)).toBe("Vyber 16 hráčů, chybí ještě 1.");
    expect(nominationProblem([...good, ...suggestSquad(all).reserves], all)).toBeNull();
    expect(nominationProblem([...good, ...all.filter((c) => !good.includes(c.playerId)).slice(0, 9).map((c) => c.playerId)], all)).toBe("Náhradníků může být nejvýš 8.");
  });

  it("dva hráči z klubu platí i s náhradníky a dva brankáři musí být v šestnáctce", () => {
    const full = byId(all, good).find((c, _, list) => list.filter((x) => x.clubId === c.clubId).length === 2)!;
    const third = all.find((c) => c.clubId === full.clubId && !good.includes(c.playerId))!;
    expect(nominationProblem([...good, third.playerId], all)).toBe("Z jednoho klubu můžou být nejvýš dva hráči, i s náhradníky.");
    const keeper = good.find((id) => all.find((c) => c.playerId === id)!.position === "GK")!;
    const spare = suggestSquad(all).reserves.find((id) => all.find((c) => c.playerId === id)!.position !== "GK")!;
    expect(nominationProblem([...good.filter((id) => id !== keeper), spare, keeper], all)).toBe("Ve výběru musí být aspoň dva brankáři.");
  });

  it("nepustí třetího hráče z klubu, mladšího ani cizího", () => {
    const outfield = good.filter((id) => all.find((c) => c.playerId === id)!.position !== "GK");
    const crowded = [...good.filter((id) => id !== outfield[0] && id !== outfield[1] && id !== outfield[2]), "p0-1", "p0-2", "p0-3"];
    expect(nominationProblem(crowded, all)).toBe("Z jednoho klubu můžou být nejvýš dva hráči, i s náhradníky.");
    expect(nominationProblem([...good.slice(0, 15), "nobody"], all)).toBe("Některý hráč už v lize není. Vyber jiného.");
    const younger = all.map((c) => (c.playerId === outfield[0] ? { ...c, age: 32 } : c));
    expect(nominationProblem(good, younger)).toBe("Do výběru můžou hráči od 33 let.");
  });

  it("kdo v nominaci už je, v ní může zůstat, i když by ho dnes vybrat nešlo", () => {
    // Mladší brankář jel za zraněné a ti se mezitím uzdravili.
    const league = all.map((c) => (c.playerId === "p0-0" ? { ...c, age: 25 } : c));
    const keeper = good.find((id) => all.find((c) => c.playerId === id)!.position === "GK")!;
    const ids = good.map((id) => (id === keeper ? "p0-0" : id));
    expect(nominationProblem(ids, league)).toBe("Do výběru můžou hráči od 33 let.");
    expect(nominationProblem(ids, league, new Set(["p0-0"]))).toBeNull();
  });

  it("chce dva brankáře", () => {
    const keepers = good.filter((id) => all.find((c) => c.playerId === id)!.position === "GK");
    const used = byId(all, good).map((c) => c.clubId);
    const free = all.find((c) => c.position === "MID" && used.filter((id) => id === c.clubId).length === 0)!;
    expect(nominationProblem([...good.filter((id) => id !== keepers[0]), free.playerId], all)).toBe("Ve výběru musí být aspoň dva brankáři.");
  });
});

describe("kdo na zápas opravdu jede", () => {
  const all = pool();
  const { squad, reserves } = suggestSquad(all);
  const order = [...squad, ...reserves];
  const find = (id: string) => all.find((c) => c.playerId === id)!;
  const without = (...ids: string[]) => all.map((c) => (ids.includes(c.playerId) ? { ...c, available: false } : c));

  it("když všichni můžou, jede přesně nominovaná šestnáctka", () => {
    expect(travellingSquad(order, all)).toEqual(squad);
  });

  it("za brankáře jde brankář, za hráče první náhradník na stejném místě", () => {
    const keeper = squad.find((id) => find(id).position === "GK")!;
    const defender = squad.find((id) => find(id).position === "DEF")!;
    for (const out of [keeper, defender]) {
      const travelling = travellingSquad(order, without(out));
      const called = travelling.filter((id) => !squad.includes(id));
      expect(called).toHaveLength(1);
      expect(find(called[0]).position).toBe(find(out).position);
      expect(called[0]).toBe(reserves.find((id) => find(id).position === find(out).position));
    }
  });

  it("kdo se vrátí, dostane svoje místo zpátky", () => {
    const out = squad[5];
    expect(travellingSquad(order, without(out))).not.toContain(out);
    expect(travellingSquad(order, all)).toContain(out);
  });

  it("nikdy nejedou tři z jednoho klubu, ani když hráč mezitím přestoupí v lize", () => {
    const [a, b, c] = squad.filter((id) => find(id).position !== "GK");
    const moved = all.map((x) => ([a, b, c].includes(x.playerId) ? { ...x, clubId: "c-new" } : x));
    const travelling = travellingSquad(order, moved);
    expect(travelling).toHaveLength(16);
    expect(perClub(byId(moved, travelling))).toBeLessThanOrEqual(2);
  });

  it("když dojdou náhradníci, vezme nejlepší volné z ligy", () => {
    const travelling = travellingSquad(squad, without(...squad.slice(0, 6)));
    expect(travelling).toHaveLength(16);
    expect(travelling.some((id) => squad.slice(0, 6).includes(id))).toBe(false);
  });

  it("volný brankář od 33 let má přednost před lepším mladším", () => {
    const league = pool(14, (c) => (c.position !== "GK" ? {} : c.clubId === "c0" ? { age: 34, rating: 40 } : c.clubId === "c1" ? { age: 32, rating: 90 } : { age: 25 }));
    const outfield = squad.filter((id) => find(id).position !== "GK");
    const travelling = travellingSquad([...outfield, "p2-0"], league.map((c) => (c.playerId === "p2-0" ? { ...c, available: false } : c)));
    expect(travelling).toContain("p0-0");
    expect(travelling).not.toContain("p1-0");
  });

  it("když starší brankáři nemůžou, jede mladší z klubu, který ještě dva hráče neposlal", () => {
    // Nejstarší mladší brankáři jsou zrovna v klubech, ze kterých už dva hráči jedou.
    const outfield = squad.filter((id) => find(id).position !== "GK");
    const sending = new Set(byId(all, outfield).map((c) => c.clubId).filter((id, i, list) => list.indexOf(id) !== i));
    const league = all.map((c) => (c.position !== "GK" ? c : order.includes(c.playerId) ? { ...c, available: false } : { ...c, age: sending.has(c.clubId) ? 32 : 20 }));
    const keepers = byId(league, travellingSquad(order, league)).filter((c) => c.position === "GK");
    expect(keepers).toHaveLength(2);
    expect(keepers.every((c) => c.age === 20)).toBe(true);
  });

  it("bez brankářů v lize jede aspoň plné pole, prázdná liga nemá koho poslat", () => {
    const noKeepers = all.map((c) => (c.position === "GK" ? { ...c, available: false } : c));
    expect(travellingSquad(order, noKeepers)).toHaveLength(16);
    expect(travellingSquad([], [])).toEqual([]);
  });
});

describe("síla ligy", () => {
  it("je průměr nejlepší jedenáctky, ne celé ligy, a prázdná liga má nulu", () => {
    const weakBench = pool(14, (c) => (Number(c.clubId.slice(1)) < 5 ? { rating: 5 } : {}));
    expect(squadStrength(pool())).toBeCloseTo(squadStrength(weakBench), 5);
    expect(squadStrength([])).toBe(0);
  });
});
