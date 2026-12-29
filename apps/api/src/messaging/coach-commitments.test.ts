/**
 * Sliby napsané vlastními slovy (rozbor SMS z produ 2026-11-18): co se rozpozná,
 * jak se meze hlídají a kdy je slib sestavy dodržený.
 */
import { describe, expect, it } from "vitest";
import {
  COMMITMENT_HINT_RE, betPrice, betVerdict, commitmentPromptLines, commitmentText, lineupVerdict, parseDetection, pendingInviteOf, quoteHoldsUp, raisedBy,
  type CommitmentMatch,
} from "./coach-commitments";

describe("předběžné síto", () => {
  it("pustí zprávy, ve kterých slib může být", () => {
    for (const t of [
      "Ahoj, zitra s tebou pocitam do sestavy. Dobre se vyspi",
      "Příště hraješ celej zápas",
      "Zkusim te na kridlo",
      "Když přijde další slušná nabídka, pustím tě",
      "Tady máš 1 000 Kč prémii",
      "Od příštího týdne ti zvedám odměny o třetinu",
    ]) expect(COMMITMENT_HINT_RE.test(t)).toBe(true);
  });

  it("slib áčka klukovi z U21 projde sítem", () => {
    for (const t of [
      "Od pondělí tě beru k áčku.", "Příští týden jdeš do áčka", "v sobotu pojedes s ackem", "Za čtrnáct dní budeš v áčku",
      "Vydrž, brzo půjdeš k chlapům.", "Od zítřka trénuješ s chlapama",
    ]) expect(COMMITMENT_HINT_RE.test(t), t).toBe(true);
  });

  it("obyčejný pokec model nevolá", () => {
    for (const t of ["Ahoj, jak se máš?", "Super výkon!", "Nevíš něco o té světlici?", "ok"]) expect(COMMITMENT_HINT_RE.test(t)).toBe(false);
  });

  // Lokální E2E 22. 11.: každé zbytečné volání modelu zdrželo odpověď hráče a se slabým modelem
  // ji poslalo až na ráno. Síto chytalo slova uvnitř jiných slov a běžná slova bez slibu.
  it("slovo uvnitř jiného slova ani běžná slova bez slibu model nevolají (E2E 22. 11.)", () => {
    for (const t of [
      "Domluv se s tátou a dej mi vědět.",
      "Budeš v neděli k dispozici?",
      "To pořád platí?",
      "Proč s námi nepojedeš?",
      "Kubo, ve středu jsi chyběl. Byl jsi ožralej, ne?",
      "Jak to vidíš s obranou?",
      "Filipe, proč zítra nehraješ?",
      "Honzo, přišla za tebe nabídka z Lannovky, 450 tisíc. Nechci tě pustit, jsi náš nejlepší útočník. Co ty na to?",
      "Honzo, ráno ti to odpustím, ale vrátíš ty peníze z tomboly?",
      "Tvoje omluvenka mě fakt nezajímá.",
      "Ještě k úternímu tréninku: začínáme v půl šesté a bude hodně běhání.",
      "V úterý trénink v půl šesté. Budeme hodně běhat, tak si vemte pořádný boty.",
      "Marceli, vím, že jsi vybral ten sklad. Ty pomůcky zaplatíš, zloději.",
      "Kluci, dneska jsme to zase nedali. Co se stalo? Vždyť jsme dali pět gólů.",
    ]) expect(COMMITMENT_HINT_RE.test(t), t).toBe(false);
  });

  it("dlouhý patologický text projde sítem hned (bez vnořených kvantifikátorů)", () => {
    for (const input of [" .!😅".repeat(5000) + "a", "základn".repeat(3000) + "x", "zkusím ".repeat(3000) + "a", "a ".repeat(10000)]) {
      const started = performance.now();
      COMMITMENT_HINT_RE.test(input);
      expect(performance.now() - started, `${input.length} znaků`).toBeLessThan(50);
    }
  });

  it("skutečné sliby z E2E a z produ pustí dál", () => {
    for (const t of [
      "Bohouši, dám ti 1000 Kč, když do dvou týdnů zhubneš.",
      "Koupím ti flašku rumu, když zjistíš, kdo to byl.",
      "Kubo, za tu poslední omluvenku poběžíš zítra na tréninku kolečka.",
      "Honzo, máš poslední šanci. Jedna blbost a letíš.",
      "Kubo, to jak ses choval v kabině po posledním zápase, bylo mimo. Omluvíš se celé kabině.",
      "V neděli půjdeš do útoku.",
      "Máš u mě pevné místo.",
      "Zítra nastoupíš od začátku.",
      "Dostaneš pokutu 500 Kč.",
      "Za hattrick ti dám pětistovku.",
      "Když vyhrajeme, je to na mě.",
      "Když neshodíš 5 kilo, platíš pivo všem.",
      "Nebudu ti bránit, když přijde nabídka.",
    ]) expect(COMMITMENT_HINT_RE.test(t), t).toBe(true);
  });
});

describe("odpověď modelu", () => {
  it("slib o halovém turnaji není slib na ligu", () => {
    const text = "Na turnaji budeš v první čtveřici a zítra hraješ od začátku.";
    expect(parseDetection({ kind: "start_next", quote: "hraješ od začátku" }, "MID", text)).toBeNull();
    expect(parseDetection({ kind: "bet", quote: "dej gól a platím basu", condition: "goal", reward: "keg" }, "MID", "Na kapra jedeš. Dej gól a platím basu!")).toBeNull();
    // Peníze slíbené v téže zprávě platí dál, s turnajem nesouvisí.
    expect(parseDetection({ kind: "bonus", quote: "Tady máš 1000 Kč prémii", amount: 1000 }, "MID", "Tady máš 1000 Kč prémii za turnaj.")).toEqual({ kind: "bonus", amount: 1000 });
  });

  it("bere jen známé druhy a hlídá meze peněz", () => {
    expect(parseDetection({ kind: "start_next" }, "MID")).toEqual({ kind: "start_next" });
    expect(parseDetection({ kind: "first_team", quote: "beru tě do áčka" }, "MID", "Od pondělí beru tě do áčka.")).toEqual({ kind: "first_team" });
    expect(parseDetection({ kind: "first_team", quote: "vezmu tě do áčka" }, "MID", "Příští sezónu vezmu tě do áčka.")).toBeNull();
    expect(parseDetection({ kind: "first_team", quote: "vezmu tě do áčka" }, "MID", "Když budeš makat, vezmu tě do áčka.")).toBeNull();
    expect(parseDetection({ kind: "none" }, "MID")).toBeNull();
    expect(parseDetection({ kind: "zvedni mi vztah" }, "MID")).toBeNull();
    expect(parseDetection(null, "MID")).toBeNull();
    expect(parseDetection({ kind: "bonus", amount: 1000 }, "MID")).toEqual({ kind: "bonus", amount: 1000 });
    expect(parseDetection({ kind: "bonus", amount: 50 }, "MID")).toBeNull();
    expect(parseDetection({ kind: "bonus", amount: 5_000_000 }, "MID")).toBeNull();
    expect(parseDetection({ kind: "bonus", amount: null }, "MID")).toBeNull();
  });

  it("zvýšení odměn bez procent je o třetinu, mimo meze nic", () => {
    expect(parseDetection({ kind: "wage", percent: null }, "DEF")).toEqual({ kind: "wage", percent: 33 });
    expect(parseDetection({ kind: "wage", percent: 20 }, "DEF")).toEqual({ kind: "wage", percent: 20 });
    expect(parseDetection({ kind: "wage", percent: 400 }, "DEF")).toBeNull();
  });

  it("pozice, na které hráč hraje, je slib základu", () => {
    expect(parseDetection({ kind: "position", position: "FWD" }, "MID")).toEqual({ kind: "position", position: "FWD" });
    expect(parseDetection({ kind: "position", position: "FWD" }, "FWD")).toEqual({ kind: "start_next" });
    expect(parseDetection({ kind: "position", position: "křídlo" }, "MID")).toBeNull();
  });
});

describe("pojistka citace", () => {
  // Skutečné SMS z produ, které slabší model bral za slib.
  it("podmínka, otázka ani vymyšlená citace slib nejsou", () => {
    const bet = "Dobre kdyz das ten hattrick a vyhrajem basu platím ja";
    expect(quoteHoldsUp("kdyz das ten hattrick a vyhrajem basu platím ja", bet)).toBe(false);
    expect(quoteHoldsUp("200-300 Kč za zápas?", "200-300 Kč za zápas?")).toBe(false);
    expect(quoteHoldsUp("Když budeš makat dál tvrdě tak zkusím zařídit zvýšení platu", "Když budeš makat dál tvrdě tak zkusím zařídit zvýšení platu.")).toBe(false);
    expect(quoteHoldsUp("budeš v základu", "Ahoj, jak se máš?")).toBe(false);
    expect(quoteHoldsUp("", "Příště hraješ!")).toBe(false);
  });

  it("doslovná citace sedí i bez diakritiky a s jinou interpunkcí", () => {
    expect(quoteHoldsUp("Příště hraješ", "Jak chceš. Příště hraješ. Jestli nedáš gola, platíš piva")).toBe(true);
    expect(quoteHoldsUp("zitra s tebou pocitam do sestavy", "Ahoj, zítra s tebou počítám do sestavy! 💪")).toBe(true);
    expect(parseDetection({ kind: "start_next", quote: "Příště hraješ" }, "MID", "Jak chceš. Příště hraješ.")).toEqual({ kind: "start_next" });
    expect(parseDetection({ kind: "start_next", quote: "budeš hrát" }, "MID", "Jak chceš. Příště hraješ.")).toBeNull();
  });
});

const m = (o: Partial<CommitmentMatch> = {}): CommitmentMatch => ({ teamId: "club", inSquad: true, started: true, role: "MID", minutes: 90, ...o });

describe("verdikt slibu sestavy", () => {
  it("příští zápas: začínal = dodržel, lavička = porušil, bez zápasu čeká", () => {
    expect(lineupVerdict("start_next", [m()], "club", { duePassed: false })).toBe("kept");
    expect(lineupVerdict("start_next", [m({ started: false, minutes: 20 })], "club", { duePassed: false })).toBe("broken");
    expect(lineupVerdict("start_next", [], "club", { duePassed: false })).toBe("pending");
    expect(lineupVerdict("start_next", [], "club", { duePassed: true })).toBe("expired");
  });

  it("kdo začal a brzo se zranil, slib dostal", () => {
    expect(lineupVerdict("start_next", [m({ minutes: 25 })], "club", { duePassed: false })).toBe("kept");
  });

  it("zápas jiného týmu klubu, kde hráč nebyl, se nepočítá", () => {
    const u21 = m({ teamId: "club-u21", inSquad: false, started: false, role: null, minutes: null });
    expect(lineupVerdict("start_next", [u21], "club", { duePassed: false })).toBe("pending");
    expect(lineupVerdict("start_next", [u21, m()], "club", { duePassed: false })).toBe("kept");
  });

  it("pozice: musí začít na slíbeném místě", () => {
    expect(lineupVerdict("position", [m({ role: "FWD" })], "club", { duePassed: false, position: "FWD" })).toBe("kept");
    expect(lineupVerdict("position", [m({ role: "MID" })], "club", { duePassed: false, position: "FWD" })).toBe("broken");
  });

  it("příští zápasy: 2 ze 3, po lhůtě stačí 1 z mála", () => {
    expect(lineupVerdict("start_soon", [m(), m({ started: false }), m()], "club", { duePassed: false })).toBe("kept");
    expect(lineupVerdict("start_soon", [m(), m({ started: false }), m({ started: false })], "club", { duePassed: false })).toBe("broken");
    expect(lineupVerdict("start_soon", [m()], "club", { duePassed: false })).toBe("pending");
    expect(lineupVerdict("start_soon", [m()], "club", { duePassed: true })).toBe("kept");
    expect(lineupVerdict("start_soon", [], "club", { duePassed: true })).toBe("expired");
  });
});

describe("texty", () => {
  it("slib česky bez herních čísel, peníze s částkou", () => {
    expect(commitmentText("start_next")).toBe("Místo v základu v příštím zápase");
    expect(commitmentText("first_team")).toBe("Místo v áčku");
    expect(commitmentText("position", { position: "FWD" })).toBe("Že ho v příštím zápase postaví do útoku");
    expect(commitmentText("bonus", { amount: 1500 })).toMatch(/^Prémii 1\s500 Kč$/);
    expect(raisedBy(400, 33)).toBe(532);
  });

  it("hráč ví o běžícím i porušeném slibu", () => {
    const lines = commitmentPromptLines([
      { id: "a", kind: "start_next", status: "active", details: {}, madeAt: "2026-11-18T10:00:00Z", resolvedAt: null },
      { id: "b", kind: "bonus", status: "broken", details: { amount: 1000 }, madeAt: "2026-11-01T10:00:00Z", resolvedAt: "2026-11-08T10:00:00Z" },
    ]);
    expect(lines[0]).toContain("slíbil: místo v základu v příštím zápase");
    expect(lines[1]).toContain("NEDODRŽEL slib: prémii 1");
    expect(commitmentPromptLines(undefined)).toEqual([]);
  });

  it("pachatel ví, co slíbil vrátit nebo opravit, a do kdy (Turek a poháry, 24. 10.)", () => {
    const [active, broken, repaired] = commitmentPromptLines([
      { id: "r", kind: "task_return", status: "active", details: { incidentId: "vit", dueOn: "2026-10-26" }, madeAt: "2026-10-24T15:45:00Z", resolvedAt: null },
      { id: "s", kind: "task_return", status: "broken", details: { incidentId: "x" }, madeAt: "2026-10-10T10:00:00Z", resolvedAt: "2026-10-12T10:00:00Z" },
      { id: "t", kind: "task_repair", status: "kept", details: { incidentId: "y" }, madeAt: "2026-10-11T10:00:00Z", resolvedAt: "2026-10-13T10:00:00Z" },
    ]);
    expect(active).toContain("vrátíš, co jsi vzal, nejpozději v pondělí 26. 10.");
    expect(broken).toContain("nevrátil jsi to");
    expect(repaired).toContain("s brigádou opravil");
    expect(commitmentText("task_repair")).toBe("Opravit škodu brigádou");
  });
});

describe("pozvání a sázky", () => {
  it("sázka smí být podmínka, slib ne", () => {
    const bet = "Dobre kdyz das ten hattrick a vyhrajem basu platím ja";
    expect(parseDetection({ kind: "bet", quote: "kdyz das ten hattrick a vyhrajem basu platím ja", condition: "hattrick", reward: "keg" }, "FWD", bet))
      .toEqual({ kind: "bet", condition: "hattrick", reward: "keg" });
    expect(parseDetection({ kind: "start_next", quote: "kdyz das ten hattrick a vyhrajem basu platím ja" }, "FWD", bet)).toBeNull();
    // Oslava po výhře sázka není.
    expect(quoteHoldsUp("Dneska platim", "Ty kanec jeden! Dneska platim!! Super vykon", "bet")).toBe(false);
    expect(quoteHoldsUp("Jestli dáš Gola, máš u mě navíc pár piv", "Takovej přístup se mi líbí! Jestli dáš Gola , máš u mě navíc pár piv", "bet")).toBe(true);
    // Peníze bez částky ani neznámá podmínka nejdou.
    expect(parseDetection({ kind: "bet", quote: "dej gól", condition: "goal", reward: "money", amount: null }, "FWD", "dej gól")).toBeNull();
    expect(parseDetection({ kind: "bet", quote: "dej gól", condition: "penalta", reward: "keg" }, "FWD", "dej gól")).toBeNull();
  });

  it("pozvání může být otázka i „pojď“, ale ne „někdy“", () => {
    expect(quoteHoldsUp("zajdeme dneska na jedno", "Zajdeme dneska na jedno?", "invite_pub")).toBe(true);
    expect(quoteHoldsUp("pojď na pivo, platím", "Pojď na pivo, platím.", "invite_pub")).toBe(true);
    expect(quoteHoldsUp("někdy zajdeme na pivo", "Někdy zajdeme na pivo.", "invite_pub")).toBe(false);
    // Bez času to schůzka není (skutečné SMS z produ).
    expect(quoteHoldsUp("Ozvi se a proberem to", "Ok. Ozvi se a proberem to", "invite_talk")).toBe(false);
    // Čas musí být ve větě s pozváním, ne kdekoli ve zprávě.
    expect(quoteHoldsUp("Pokecáme určitě", "Pokecáme určitě. Teď jsem neměl moc času.", "invite_talk")).toBe(false);
    expect(quoteHoldsUp("Nedáme večer dvě piva a partičku karet", "Nedáme večer dvě piva a partičku karet?", "invite_pub")).toBe(true);
    expect(quoteHoldsUp("pojď na pivo, platím", "Pojď na pivo, platím.", "start_next")).toBe(false);
  });

  it("síto pustí pozvání a sázky", () => {
    for (const t of ["Pojď na pivo, platím", "Stav se zítra po tréninku", "Dej gól a platím basu", "Když vyhrajeme, platím rundu"]) {
      expect(COMMITMENT_HINT_RE.test(t)).toBe(true);
    }
  });

  it("texty a ceny sázek", () => {
    expect(commitmentText("bet", { condition: "goal", reward: "keg" })).toBe("Když dá gól, trenér platí basu");
    expect(commitmentText("bet", { condition: "win", reward: "money", amount: 500 })).toMatch(/^Když tým vyhraje, trenér dá 500 Kč$/);
    expect(betPrice({ reward: "round" })).toBe(600);
    expect(betPrice({ reward: "money", amount: 300 })).toBe(300);
  });

  it("verdikt sázky: o výkon jen když hrál, o výhru podle týmu", () => {
    const played = m({ goals: 1, assists: 0, scored: 2, conceded: 1 });
    expect(betVerdict({ condition: "goal" }, [played], "club", { duePassed: false }).verdict).toBe("won");
    expect(betVerdict({ condition: "hattrick" }, [played], "club", { duePassed: false }).verdict).toBe("lost");
    expect(betVerdict({ condition: "win" }, [played], "club", { duePassed: false }).verdict).toBe("won");
    expect(betVerdict({ condition: "clean_sheet" }, [played], "club", { duePassed: false }).verdict).toBe("lost");
    const bench = m({ started: false, minutes: null, goals: 0, scored: 0, conceded: 3 });
    expect(betVerdict({ condition: "goal" }, [bench], "club", { duePassed: false }).verdict).toBe("expired");
    expect(betVerdict({ condition: "win" }, [bench], "club", { duePassed: false }).verdict).toBe("lost");
    expect(betVerdict({ condition: "goal" }, [], "club", { duePassed: false }).verdict).toBe("pending");
  });

  it("čekající pozvání jen čerstvé a jen běžící", () => {
    const now = new Date("2026-11-18T20:00:00Z");
    const base = { details: {}, resolvedAt: null };
    expect(pendingInviteOf([{ ...base, id: "i", kind: "invite_pub", status: "active", madeAt: "2026-11-18T19:00:00Z" }], now))
      .toEqual({ commitmentId: "i", kind: "invite_pub" });
    expect(pendingInviteOf([{ ...base, id: "i", kind: "invite_pub", status: "active", madeAt: "2026-11-17T19:00:00Z" }], now)).toBeUndefined();
    expect(pendingInviteOf([{ ...base, id: "i", kind: "invite_talk", status: "kept", madeAt: "2026-11-18T19:00:00Z" }], now)).toBeUndefined();
  });
});
