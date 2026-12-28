import { describe, expect, it } from "vitest";
import { pickAutoEleven, type AutoLineupPlayer } from "./auto-lineup";

let counter = 0;
function squad(spec: Record<string, number[]>): AutoLineupPlayer[] {
  return Object.entries(spec).flatMap(([position, ratings]) =>
    ratings.map((rating) => ({ id: `${position}-${counter++}`, position, rating })));
}
const offPosition = (players: AutoLineupPlayer[], picks: { playerId: string; matchPosition: string }[]) =>
  picks.filter((p) => players.find((x) => x.id === p.playerId)!.position !== p.matchPosition);
const slots = (picks: { matchPosition: string }[]) =>
  picks.reduce<Record<string, number>>((acc, p) => ({ ...acc, [p.matchPosition]: (acc[p.matchPosition] ?? 0) + 1 }), {});

describe("automatická jedenáctka", () => {
  it("s úplným kádrem drží oblíbenou formaci a bere nejlepší hráče každé řady", () => {
    const players = squad({ GK: [40, 30], DEF: [50, 48, 46, 44, 20], MID: [55, 52, 50, 48, 22], FWD: [60, 58, 25] });
    const { formation, picks } = pickAutoEleven(players, "4-4-2");
    expect(formation).toBe("4-4-2");
    expect(slots(picks)).toEqual({ GK: 1, DEF: 4, MID: 4, FWD: 2 });
    expect(offPosition(players, picks)).toEqual([]);
    const ids = new Set(picks.map((p) => p.playerId));
    // Slabší hráči každé řady zůstanou na lavičce.
    expect(players.filter((p) => [20, 22, 25, 30].includes(p.rating)).some((p) => ids.has(p.id))).toBe(false);
  });

  it("kádr, který na 4-4-2 nemá záložníky, postaví do formace, kde všichni hrají na svém", () => {
    const players = squad({ GK: [40], DEF: [50, 48, 46, 44, 42], MID: [55, 52, 50], FWD: [60, 58] });
    const { formation, picks } = pickAutoEleven(players, "4-4-2");
    expect(formation).toBe("5-3-2");
    expect(picks).toHaveLength(11);
    expect(offPosition(players, picks)).toEqual([]);
  });

  it("náhradní brankář nejde do pole, dokud je po ruce kdokoli jiný", () => {
    const players = squad({ GK: [45, 44], DEF: [50, 48, 46, 44], MID: [55, 52, 50], FWD: [60, 58, 30] });
    const { picks } = pickAutoEleven(players, "4-4-2");
    const keepers = players.filter((p) => p.position === "GK").map((p) => p.id);
    expect(picks.filter((p) => keepers.includes(p.playerId))).toEqual([{ playerId: keepers[0], matchPosition: "GK" }]);
    expect(offPosition(players, picks)).toEqual([]);
  });

  it("když na řadu nikdo není, doplní ji ze sousední řady, ne přes celé hřiště", () => {
    // Žádný útočník: do útoku jde záložník, ne obránce ani brankář.
    const players = squad({ GK: [40, 39], DEF: [50, 48, 46, 44, 42, 41], MID: [55, 52, 50, 48, 47, 46], FWD: [] });
    const { picks } = pickAutoEleven(players, "4-4-2");
    const off = offPosition(players, picks);
    expect(off.length).toBeGreaterThan(0);
    expect(off.every((p) => p.matchPosition === "FWD" && players.find((x) => x.id === p.playerId)!.position === "MID")).toBe(true);
  });

  it("bez brankáře jde do brány obránce a jedenáctka je úplná", () => {
    const players = squad({ DEF: [50, 48, 46, 44, 42], MID: [55, 52, 50, 48], FWD: [60, 58] });
    const { picks } = pickAutoEleven(players, "4-4-2");
    expect(picks).toHaveLength(11);
    const keeper = picks.find((p) => p.matchPosition === "GK")!;
    expect(players.find((p) => p.id === keeper.playerId)!.position).toBe("DEF");
    expect(offPosition(players, picks)).toHaveLength(1);
  });

  it("s méně než 11 hráči postaví všechny, co má, a nikoho dvakrát", () => {
    const players = squad({ GK: [40], DEF: [50, 48], MID: [55, 52, 50], FWD: [60, 58] });
    const { picks } = pickAutoEleven(players, "4-4-2");
    expect(picks).toHaveLength(8);
    expect(new Set(picks.map((p) => p.playerId)).size).toBe(8);
    expect(offPosition(players, picks)).toEqual([]);
  });

  it("neznámá nebo chybějící oblíbená formace nevadí", () => {
    const players = squad({ GK: [40], DEF: [50, 48, 46, 44], MID: [55, 52, 50, 48], FWD: [60, 58] });
    expect(pickAutoEleven(players, "4-2-3-1").formation).toBe("4-4-2");
    expect(pickAutoEleven(players, null).picks).toHaveLength(11);
    expect(pickAutoEleven([], "4-4-2").picks).toEqual([]);
  });
});

describe("automatická jedenáctka s hráči, kteří musí hrát", () => {
  const base = { GK: [40, 30], DEF: [50, 48, 46, 44, 20], MID: [55, 52, 50, 48, 22], FWD: [60, 58, 25] };
  const byRating = (players: AutoLineupPlayer[], ...ratings: number[]) => ratings.map((r) => players.find((p) => p.rating === r)!.id);
  const slotOf = (picks: { playerId: string; matchPosition: string }[], id: string) => picks.find((p) => p.playerId === id)?.matchPosition;

  it("slabší vybraní nastoupí na své pozici a vytlačí nejslabšího z řady", () => {
    const players = squad(base);
    const mustPlay = byRating(players, 20, 22, 25);
    const { picks } = pickAutoEleven(players, "4-4-2", { mustPlay });
    expect(picks).toHaveLength(11);
    expect(mustPlay.map((id) => slotOf(picks, id))).toEqual(["DEF", "MID", "FWD"]);
    expect(offPosition(players, picks)).toEqual([]);
    const ids = new Set(picks.map((p) => p.playerId));
    // Nejlepší ve své řadě hrají dál, vypadne vždy ten nejslabší z původní jedenáctky.
    for (const id of byRating(players, 50, 55, 60)) expect(ids.has(id)).toBe(true);
  });

  it("prázdný výběr dá přesně stejnou jedenáctku jako bez něj", () => {
    const players = squad(base);
    expect(pickAutoEleven(players, "4-3-3", { mustPlay: [], formation: null })).toEqual(pickAutoEleven(players, "4-3-3"));
  });

  it("vybraný brankář vytlačí lepšího brankáře, ne hráče z pole", () => {
    const players = squad(base);
    const [backup] = byRating(players, 30);
    const { picks } = pickAutoEleven(players, "4-4-2", { mustPlay: [backup] });
    expect(slotOf(picks, backup)).toBe("GK");
    expect(picks.filter((p) => players.find((x) => x.id === p.playerId)!.position === "GK")).toHaveLength(1);
  });

  it("bez pevné formace zvolí takovou, do které se vybraní vejdou na své pozice", () => {
    const players = squad({ GK: [40], DEF: [50, 48, 46, 44], MID: [55, 52, 50, 48], FWD: [22, 21, 20] });
    const mustPlay = players.filter((p) => p.position === "FWD").map((p) => p.id);
    const { formation, picks } = pickAutoEleven(players, "4-4-2", { mustPlay });
    expect(formation.endsWith("-3")).toBe(true);
    expect(mustPlay.map((id) => slotOf(picks, id))).toEqual(["FWD", "FWD", "FWD"]);
  });

  it("v pevné formaci jde vybraný navíc do nejbližší řady a všichni vybraní hrají", () => {
    const players = squad({ GK: [40], DEF: [50, 48, 46, 44, 43], MID: [55, 52, 50, 48], FWD: [60, 58, 21, 20, 19] });
    const mustPlay = players.filter((p) => p.position === "FWD").map((p) => p.id);
    const { formation, picks } = pickAutoEleven(players, "4-3-3", { mustPlay, formation: "4-5-1" });
    expect(formation).toBe("4-5-1");
    expect(picks).toHaveLength(11);
    expect(mustPlay.map((id) => slotOf(picks, id)).sort()).toEqual(["FWD", "MID", "MID", "MID", "MID"]);
    // Na svém zůstane nejlepší z nich.
    expect(slotOf(picks, players.find((p) => p.rating === 60)!.id)).toBe("FWD");
  });

  it("pevná formace platí, i když kádr sedí líp do jiné", () => {
    const players = squad({ GK: [40], DEF: [50, 48, 46, 44, 42], MID: [55, 52, 50], FWD: [60, 58] });
    expect(pickAutoEleven(players, "5-3-2", { formation: "4-4-2" }).formation).toBe("4-4-2");
    expect(pickAutoEleven(players, "5-3-2", { formation: "nesmysl" }).formation).toBe("5-3-2");
  });

  it("vybraný, který není k dispozici, nic nezmění", () => {
    const players = squad(base);
    expect(pickAutoEleven(players, "4-4-2", { mustPlay: ["odešel"] })).toEqual(pickAutoEleven(players, "4-4-2"));
  });

  it("s méně než 11 hráči hrají vybraní a brána není prázdná", () => {
    const players = squad({ GK: [40], DEF: [50, 48], MID: [55, 52, 50], FWD: [60, 58, 20] });
    const mustPlay = byRating(players, 20);
    const { picks } = pickAutoEleven(players, "4-4-2", { mustPlay });
    expect(picks).toHaveLength(9);
    expect(slotOf(picks, mustPlay[0])).toBeDefined();
    expect(picks.some((p) => p.matchPosition === "GK")).toBe(true);
  });
});

describe("jedenáctka, která dá šanci všem", () => {
  const byRating = (players: AutoLineupPlayer[], ...ratings: number[]) => ratings.map((r) => players.find((p) => p.rating === r)!.id);
  const base = () => squad({ GK: [40], DEF: [50, 48, 46, 44], MID: [55, 52, 51, 49], FWD: [85, 60, 45] });

  it("kdo hrál, pustí toho, kdo seděl, ale o hodně lepší hráč hraje dál", () => {
    const players = base();
    const [star, regular, bench] = byRating(players, 85, 60, 45);
    const recentShare = { [star]: 1, [regular]: 1, [bench]: 0 };
    const ids = pickAutoEleven(players, "4-4-2", { formation: "4-4-2", priority: "chances", recentShare }).picks.map((p) => p.playerId);
    expect(ids).toContain(star);
    expect(ids).toContain(bench);
    expect(ids).not.toContain(regular);
  });

  it("odečítá se podle toho, kolik kdo odehrál", () => {
    const players = base();
    const [regular, bench] = byRating(players, 60, 45);
    const starts = (share: number) => pickAutoEleven(players, "4-4-2", { formation: "4-4-2", priority: "chances", recentShare: { [regular]: share } })
      .picks.some((p) => p.playerId === bench);
    // 60 − 30 × 0,49 je pořád víc než 45, s 0,51 už ne.
    expect([starts(0.49), starts(0.51)]).toEqual([false, true]);
  });

  it("i na cizí pozici jde dřív ten, kdo seděl", () => {
    // Chybí útočník: do útoku jde jeden ze dvou záložníků navíc.
    const players = squad({ GK: [40], DEF: [50, 48, 46, 44], MID: [55, 54, 53, 52, 47, 41], FWD: [60] });
    const [played, sat] = byRating(players, 47, 41);
    const recentShare = Object.fromEntries(byRating(players, 55, 54, 53, 52).map((id) => [id, 0]));
    const forward = pickAutoEleven(players, "4-4-2", { formation: "4-4-2", priority: "chances", recentShare: { ...recentShare, [played]: 1 } })
      .picks.filter((p) => p.matchPosition === "FWD").map((p) => p.playerId);
    expect(forward).toContain(sat);
  });

  it("hráč, který musí hrát, hraje, i když už odehrál všechno", () => {
    const players = base();
    const [regular, bench] = byRating(players, 60, 45);
    const ids = pickAutoEleven(players, "4-4-2", {
      formation: "4-4-2", mustPlay: [regular], priority: "chances", recentShare: { [regular]: 1, [bench]: 0 },
    }).picks.map((p) => p.playerId);
    expect(ids).toContain(regular);
  });

  it("na výsledek nebo bez odehraných minut vyjde stejná jedenáctka jako dřív", () => {
    const players = base();
    const recentShare = Object.fromEntries(players.map((p) => [p.id, 1 - p.rating / 100]));
    const today = pickAutoEleven(players, "4-4-2");
    expect(pickAutoEleven(players, "4-4-2", { priority: "result", recentShare })).toEqual(today);
    expect(pickAutoEleven(players, "4-4-2", { recentShare })).toEqual(today);
    expect(pickAutoEleven(players, "4-4-2", { priority: "chances" })).toEqual(today);
  });

  it("formaci dál vybírá skutečná síla hráčů, ne odečtené body", () => {
    // 4-4-2 má v součtu o deset bodů víc než oblíbená 5-3-2, čtvrtý záložník ale odehrál všechno.
    const players = squad({ GK: [40], DEF: [50, 50, 50, 50, 40], MID: [50, 50, 50, 49], FWD: [50, 50] });
    const [regular] = byRating(players, 49);
    expect(pickAutoEleven(players, "5-3-2").formation).toBe("4-4-2");
    expect(pickAutoEleven(players, "5-3-2", { priority: "chances", recentShare: { [regular]: 1 } }).formation).toBe("4-4-2");
  });
});
