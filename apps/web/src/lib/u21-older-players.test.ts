/** Karta výjimky v U21: co klubu řekne a kdy se dá žádat. */
import { describe, expect, it } from "vitest";
import { guestNote, olderPlayersRequest, olderPlayersText, type OlderPlayersView } from "./u21-older-players";

const TODAY = "2026-12-29T16:00:00.000Z";
const candidate = { id: "p1", name: "Karel Vávra", age: 23, position: "MID", rating: 24 };
const view = (over: Partial<OlderPlayersView> = {}): OlderPlayersView => ({
  available: 9, missing: 2, maxPlayers: 2, limitRating: 31, candidates: [candidate], youngInFirstTeam: 5,
  state: "none", decideBy: null, untilWeek: null, players: [], rejectedReason: null, ...over,
});
const text = (over: Partial<OlderPlayersView> = {}) => olderPlayersText(view(over), TODAY);

describe("chybí hráči", () => {
  it("řekne kolik, koho jde poslat hned a že o starší jde požádat", () => {
    expect(text()).toEqual({
      title: "Na příští zápas U21 chybí 2 hráči",
      lines: [
        "Nastoupit jich teď může 9.",
        "Z áčka jde hned poslat 5 hráčů do 21 let.",
        "O starší hráče můžeš požádat vedení soutěže, jednou za sezónu a nejvýš na pět kol.",
      ],
      canAsk: true,
    });
  });

  it("skloňuje podle počtu", () => {
    const titles = [1, 4, 5, 11].map((missing) => text({ missing, available: 11 - missing })?.title);
    expect(titles).toEqual([
      "Na příští zápas U21 chybí 1 hráč", "Na příští zápas U21 chybí 4 hráči",
      "Na příští zápas U21 chybí 5 hráčů", "Na příští zápas U21 chybí 11 hráčů",
    ]);
    expect(text({ missing: 11, available: 0 })?.lines[0]).toBe("Nastoupit teď nemůže nikdo.");
    expect([1, 3].map((young) => text({ youngInFirstTeam: young })?.lines[1]))
      .toEqual(["Z áčka jde hned poslat 1 hráče do 21 let.", "Z áčka jde hned poslat 3 hráče do 21 let."]);
  });

  it("mladé z áčka nenabízí, když tam žádní nejsou", () => {
    expect(text({ youngInFirstTeam: 0 })?.lines).toEqual([
      "Nastoupit jich teď může 9.",
      "O starší hráče můžeš požádat vedení soutěže, jednou za sezónu a nejvýš na pět kol.",
    ]);
  });

  it("řekne, proč o starší požádat nejde", () => {
    const noCandidate = text({ candidates: [] });
    expect([noCandidate?.canAsk, noCandidate?.lines.at(-1)])
      .toEqual([false, "Nikdo starší z áčka jít nemůže. Hodnocení smí mít nejvýš 31, jako nejlepší hráč U21."]);
    const smallFirstTeam = text({ maxPlayers: 0 });
    expect([smallFirstTeam?.canAsk, smallFirstTeam?.lines.at(-1)])
      .toEqual([false, "Starší hráče teď poslat nejde, v áčku jich musí zůstat aspoň 11."]);
    const alreadyUsed = text({ state: "used" });
    expect([alreadyUsed?.canAsk, alreadyUsed?.lines.at(-1)])
      .toEqual([false, "Výjimku pro starší hráče už klub letos měl."]);
  });

  it("bez jediného hráče v U21 hodnocení nezmiňuje", () => {
    expect(text({ candidates: [], limitRating: null })?.lines.at(-1)).toBe("Nikdo starší z áčka jít nemůže.");
  });

  it("po zamítnutí ukáže důvod a žádat jde znovu", () => {
    const rejected = text({ rejectedReason: "Nejdřív pošli své mladé." });
    expect(rejected?.lines[0]).toBe("Poslední žádost neprošla: „Nejdřív pošli své mladé.“");
    expect(rejected?.canAsk).toBe(true);
  });
});

describe("žádost", () => {
  it("čeká a řekne, do kdy", () => {
    const waiting = { state: "waiting", decideBy: "2027-01-01", players: [{ id: "p1", name: "Karel Vávra" }] } as const;
    expect(text({ ...waiting, players: [...waiting.players] })).toEqual({
      title: "Výjimka pro starší hráče čeká na rozhodnutí",
      lines: ["Rozhodne se do pátku. Když se nikdo nevyjádří, žádost platí.", "Z áčka jde hned poslat 5 hráčů do 21 let."],
      canAsk: false,
    });
  });

  it("zůstane vidět, i když se mezitím někdo uzdravil", () => {
    expect(text({ state: "waiting", decideBy: "2026-12-29", missing: 0, available: 11 })?.lines)
      .toEqual(["Rozhodne se dnes. Když se nikdo nevyjádří, žádost platí."]);
  });
});

describe("výjimka běží", () => {
  it("řekne, kdy se hráči vrátí a jak je stáhnout dřív", () => {
    const running = { state: "running", untilWeek: 14, missing: 0, available: 12 } as const;
    expect(text({ ...running, players: [{ id: "a", name: "A" }, { id: "b", name: "B" }] })).toEqual({
      title: "Výjimka pro starší hráče platí do 14. kola",
      lines: ["Potom se sami vrátí do áčka. Dřív je vrátíš tlačítkem Povolat do áčka."],
      canAsk: false,
    });
    expect(text({ ...running, players: [{ id: "a", name: "A" }] })?.lines)
      .toEqual(["Potom se sám vrátí do áčka. Dřív ho vrátíš tlačítkem Povolat do áčka."]);
  });

  it("když i tak někdo chybí, řekne kolik až za větou o návratu, ať je jasné, kdo se vrací", () => {
    expect(text({ state: "running", untilWeek: 14, missing: 1, available: 10, players: [{ id: "a", name: "A" }] })?.lines)
      .toEqual([
        "Potom se sám vrátí do áčka. Dřív ho vrátíš tlačítkem Povolat do áčka.",
        "Na příští zápas přesto chybí 1 hráč.", "Z áčka jde hned poslat 5 hráčů do 21 let.",
      ]);
  });
});

it("karta není vidět, když nikdo nechybí a nic neběží", () => {
  expect(text({ missing: 0, available: 14 })).toBeNull();
  expect(text({ missing: 0, available: 14, state: "used" })).toBeNull();
  expect(text({ missing: 0, available: 14, rejectedReason: "Nejdřív pošli své mladé." })).toBeNull();
});

describe("host z áčka v kádru U21", () => {
  it("na výjimce ukáže kolo návratu, na jeden zápas ten nejbližší", () => {
    expect(guestNote({ next_match_return: 1, u21_return_week: 14 }))
      .toEqual({ short: "↩ po 14. kole", full: "Do áčka se vrátí po 14. kole." });
    expect(guestNote({ next_match_return: 1, u21_return_week: null }))
      .toEqual({ short: "↩ do áčka", full: "Po nejbližším zápase se vrátí do áčka." });
    expect(guestNote({ next_match_return: 0, u21_return_week: null })).toBeNull();
  });
});

describe("žádost na stole funkcionáře", () => {
  const request = (available: number, wanted: number, youngInFirstTeam: number) => olderPlayersRequest({ available, youngInFirstTeam, players: Array(wanted).fill(candidate) });

  it("řekne, kolik hráčů klub má, kolik jich chce a koho může poslat sám", () => {
    expect(request(8, 3, 5)).toEqual([
      "Na příští zápas U21 má klub 8 hráčů a žádá o 3 starší z áčka.", "Bez výjimky může z áčka poslat 5 hráčů do 21 let.",
    ]);
    expect(request(10, 1, 0)).toEqual([
      "Na příští zápas U21 má klub 10 hráčů a žádá o 1 staršího z áčka.", "Volného hráče do 21 let v áčku nemá.",
    ]);
  });

  it("skloňuje i malé počty", () => {
    expect([1, 3, 0].map((available) => request(available, 2, 1)[0])).toEqual([
      "Na příští zápas U21 má klub 1 hráče a žádá o 2 starší z áčka.", "Na příští zápas U21 má klub 3 hráče a žádá o 2 starší z áčka.",
      "Na příští zápas U21 nemá klub nikoho a žádá o 2 starší z áčka.",
    ]);
    expect(request(8, 3, 1)[1]).toBe("Bez výjimky může z áčka poslat 1 hráče do 21 let.");
  });
});
