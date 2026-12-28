/** Rozbor U21: nejsilnější jedenáctka a koho je potřeba doplnit. */
import { describe, expect, it } from "vitest";
import type { Reinforcement, TextPart } from "./squad-analysis";
import { squadNeeds, strongestEleven, type U21Player } from "./u21-needs";

const NAMES: Record<string, string> = { GK: "Brankář", DEF: "Obránce", MID: "Záložník", FWD: "Útočník" };
function squadOf(ratings: Record<string, number[]>): U21Player[] {
  return Object.entries(ratings).flatMap(([position, list]) => list.map((rating, i) => ({
    id: `${position}-${i}`, firstName: "Jan", lastName: `${NAMES[position]}${i + 1}`, position, rating, injured: false,
  })));
}
const FULL = { GK: [40, 20], DEF: [50, 48, 46, 44, 21], MID: [55, 52, 51, 49, 22], FWD: [60, 58, 23] };
const injure = (squad: U21Player[], id: string) => squad.map((p) => (p.id === id ? { ...p, injured: true } : p));
const senior = (id: string, position: string, rating: number): U21Player => ({ id, firstName: "Petr", lastName: id, position, rating, injured: false });
const plain = (parts: TextPart[]) => parts.map((p) => (p.kind === "text" ? p.text : p.name)).join("");

const needsOf = (squad: U21Player[], opts: { formation?: string; seniors?: U21Player[]; reinforcements?: Reinforcement[] } = {}) => {
  const eleven = strongestEleven(squad, { formation: opts.formation ?? null, usual: "4-4-2" });
  return squadNeeds(squad, eleven, opts.seniors ?? [], opts.reinforcements ?? []);
};
const signing = (line: Reinforcement["line"], priority: Reinforcement["priority"], text: string): Reinforcement =>
  ({ line, priority, text: [{ kind: "text", text }], attributes: [] });

describe("nejsilnější jedenáctka U21", () => {
  it("postaví nejlepší na jejich místech, po řadách odzadu, a spočítá průměr", () => {
    const eleven = strongestEleven(squadOf(FULL), { formation: null, usual: "4-4-2" });
    expect(eleven.formation).toBe("4-4-2");
    expect(eleven.spots.map((s) => [s.slot, s.player?.id])).toEqual([
      ["GK", "GK-0"], ["DEF", "DEF-0"], ["DEF", "DEF-1"], ["DEF", "DEF-2"], ["DEF", "DEF-3"],
      ["MID", "MID-0"], ["MID", "MID-1"], ["MID", "MID-2"], ["MID", "MID-3"], ["FWD", "FWD-0"], ["FWD", "FWD-1"],
    ]);
    expect(eleven.average).toBe(50);
  });

  it("drží formaci od trenéra", () => {
    const eleven = strongestEleven(squadOf(FULL), { formation: "3-4-3", usual: "4-4-2" });
    expect(eleven.formation).toBe("3-4-3");
    expect(eleven.spots.filter((s) => s.slot === "FWD").map((s) => s.player?.id)).toEqual(["FWD-0", "FWD-1", "FWD-2"]);
  });

  it("zraněný v ní není", () => {
    const eleven = strongestEleven(injure(squadOf(FULL), "FWD-0"), { formation: "4-4-2", usual: null });
    expect(eleven.spots.map((s) => s.player?.id)).not.toContain("FWD-0");
  });

  it("když lidi nejsou, zůstanou místa prázdná", () => {
    const eleven = strongestEleven(squadOf({ GK: [40], DEF: [50, 48], MID: [55, 52], FWD: [60] }), { formation: null, usual: "4-4-2" });
    expect(eleven.spots).toHaveLength(11);
    expect(eleven.spots.filter((s) => !s.player)).toHaveLength(5);
  });

  it("prázdný kádr nespadne", () => {
    const eleven = strongestEleven([], { formation: null, usual: null });
    expect(eleven.average).toBeNull();
    expect(eleven.spots.every((s) => s.player === null)).toBe(true);
  });
});

describe("koho do U21 doplnit", () => {
  it("plný kádr s náhradníky nic nepotřebuje", () => {
    expect(needsOf(squadOf(FULL))).toEqual([]);
  });

  it("řada bez náhradníka", () => {
    const needs = needsOf(squadOf({ ...FULL, FWD: [60, 58] }));
    expect(needs.map((n) => [n.line, n.kind, n.label, plain(n.text)])).toEqual([
      ["FWD", "thin", "Bez náhradníka", "Na 2 místa máš přesně 2 útočníky."],
    ]);
  });

  it("jediný brankář", () => {
    const [need] = needsOf(squadOf({ ...FULL, GK: [40] }));
    expect([need.kind, plain(need.text)]).toEqual(["thin", "Máš jediného brankáře. Když vypadne, chytat bude hráč z pole."]);
  });

  it("jediný hráč v řadě pro jednoho", () => {
    const need = needsOf(squadOf({ ...FULL, FWD: [60] }), { formation: "4-5-1" }).find((n) => n.line === "FWD")!;
    expect([need.label, plain(need.text)]).toEqual(["Bez náhradníka", "Máš jediného útočníka."]);
  });

  it("chybějící lidé jdou první a je vidět, kdo zaskakuje", () => {
    const needs = needsOf(squadOf({ GK: [40], DEF: [50, 48], MID: [55, 52, 51, 49, 22, 21, 20], FWD: [60, 58, 23] }), { formation: "4-4-2" });
    expect(needs.map((n) => [n.line, n.kind, n.label])).toEqual([["DEF", "missing", "Chybí 2 obránci"], ["GK", "thin", "Bez náhradníka"]]);
    expect(plain(needs[0].text)).toBe("Na svém místě tu hrají 2 ze 4. Zaskakují Jan Záložník5 a Jan Záložník6.");
    expect(needs[0].text).toContainEqual({ kind: "player", id: "MID-4", name: "Jan Záložník5" });
  });

  it("prázdné místo a zraněný", () => {
    const needs = needsOf(injure(squadOf({ GK: [40, 20], DEF: [50, 48, 46, 44], MID: [55, 52, 51, 30], FWD: [60] }), "DEF-3"), { formation: "4-4-2" });
    const byLine = Object.fromEntries(needs.map((n) => [n.line, plain(n.text)]));
    expect(byLine.DEF).toBe("Na svém místě tu hrají 3 ze 4. Zaskakuje Jan Brankář2. Zraněný je Jan Obránce4.");
    expect(byLine.FWD).toBe("Na svém místě tu hraje 1 ze 2. Jedno místo zůstane prázdné.");
  });

  it("bez brankáře jde do brány hráč z pole", () => {
    const [need] = needsOf(squadOf({ ...FULL, GK: [] }));
    expect([need.line, need.label, plain(need.text)]).toEqual(["GK", "Chybí brankář", "Žádný brankář v kádru není. V bráně stojí Jan Obránce4."]);
  });

  it("bez brankáře a s málem lidí nikoho nejmenuje", () => {
    const need = needsOf(squadOf({ DEF: [50, 48, 46, 44], MID: [55, 52, 51], FWD: [60] })).find((n) => n.line === "GK")!;
    expect(plain(need.text)).toBe("Žádný brankář v kádru není. Chytat bude hráč z pole.");
  });

  it("zraněný brankář není žádný brankář", () => {
    const [need] = needsOf(injure(squadOf({ ...FULL, GK: [40] }), "GK-0"));
    expect(plain(need.text)).toBe("Zdravý brankář v kádru není. V bráně stojí Jan Obránce4. Zraněný je Jan Brankář1.");
  });

  it("skloňuje počty", () => {
    const needs = needsOf(squadOf({ GK: [40, 20], DEF: [50, 48, 46, 44, 30], MID: [], FWD: [60, 58, 40] }), { formation: "3-5-2" });
    const midfield = needs.find((n) => n.line === "MID")!;
    expect(midfield.label).toBe("Chybí 5 záložníků");
    expect(plain(midfield.text)).toBe("Nikdo tu nehraje na svém místě. Zaskakují Jan Obránce4, Jan Útočník3, Jan Obránce5 a Jan Brankář2. Jedno místo zůstane prázdné.");
    const back = needsOf(squadOf({ ...FULL, DEF: [50, 48, 46, 44] }), { formation: "5-3-2" }).find((n) => n.line === "DEF")!;
    expect(plain(back.text)).toBe("Na svém místě tu hrají 4 z 5. Zaskakuje Jan Záložník4.");
    const few = needsOf(squadOf({ GK: [40], DEF: [50, 48, 46, 44], MID: [], FWD: [60] }), { formation: "4-4-2" }).find((n) => n.line === "MID")!;
    expect(plain(few.text)).toBe("Nikdo tu nehraje na svém místě. 4 místa zůstanou prázdná.");
  });
});

describe("kdo z áčka může pomoct", () => {
  const short = squadOf({ ...FULL, DEF: [50, 48, 46] });

  it("na chybějící místo nabídne nejvýš tři, nejlepší první", () => {
    const seniors = [senior("a", "DEF", 30), senior("b", "DEF", 47), senior("c", "DEF", 41), senior("d", "DEF", 20), senior("e", "FWD", 70)];
    const [need] = needsOf(short, { formation: "4-4-2", seniors });
    expect(plain(need.seniors)).toBe("Z áčka jde poslat: Petr b (47), Petr c (41) nebo Petr a (30).");
  });

  it("když tam na tenhle post nikdo není, mlčí", () => {
    const [need] = needsOf(short, { formation: "4-4-2", seniors: [senior("e", "FWD", 70)] });
    expect(need.seniors).toEqual([]);
  });

  it("místo nejslabšího v základu jen toho, kdo je lepší", () => {
    const seniors = [senior("weak", "DEF", 44), senior("good", "DEF", 45)];
    const [need] = needsOf(squadOf(FULL), { seniors, reinforcements: [signing("DEF", "high", "Lepší obránce by přidal nejvíc.")] });
    expect(plain(need.text)).toBe("Lepší obránce by přidal nejvíc.");
    expect(plain(need.seniors)).toBe("Z áčka jde poslat: Petr good (45).");
  });
});

describe("rady asistenta mezi tím, koho doplnit", () => {
  const advice = [signing("MID", "high", "Lepší záložník by přidal nejvíc."), signing("FWD", "medium", "Pomohl by i lepší útočník."), signing("DEF", "low", "Lepší obránce by přidal méně.")];

  it("po chybějících lidech přijdou řady, kde by posila pomohla, ta nejpřínosnější první", () => {
    const needs = needsOf(squadOf({ ...FULL, GK: [40] }), { reinforcements: [signing("FWD", "high", "A."), signing("MID", "medium", "B."), signing("DEF", "low", "C.")] });
    expect(needs.map((n) => [n.line, n.kind, n.label])).toEqual([
      ["GK", "thin", "Bez náhradníka"], ["FWD", "weak", "Posílit"], ["MID", "weak", "Posílit"],
    ]);
  });

  it("řada, kde chybí lidi, se neopakuje", () => {
    const needs = needsOf(squadOf({ ...FULL, FWD: [60, 58] }), { reinforcements: advice });
    expect(needs.filter((n) => n.line === "FWD")).toHaveLength(1);
    expect(plain(needs.find((n) => n.line === "FWD")!.text)).toBe("Na 2 místa máš přesně 2 útočníky. Pomohl by i lepší útočník.");
  });

  it("v textech není dlouhá pomlčka ani díra po údaji", () => {
    const all = [
      needsOf(squadOf({ GK: [], DEF: [50], MID: [55], FWD: [] })), needsOf([]),
      needsOf(squadOf({ ...FULL, GK: [40], FWD: [60, 58] }), { reinforcements: advice }),
    ].flat();
    expect(all.length).toBeGreaterThan(8);
    for (const n of all) expect(`${n.label} ${plain(n.text)}`).not.toMatch(/[–—]|undefined|null|NaN| {2}|\s\./);
  });
});
