/** Co trenér U21 píše: každé znění musí být celá česká věta, ať je v ní jeden kluk, nebo jich je víc. */
import { describe, expect, it } from "vitest";
import { shiftGameDay } from "../lib/game-time";
import type { TrainingType } from "../season/training";
import { withGender } from "./team-manager-texts";
import type { ReportPlayer, U21Outlook } from "./u21-coach-report";
import { helloText, readyText, reportText, sittingText, weekText, type CoachSession } from "./u21-coach-texts";

const [MON, TUE, WED, THU, FRI, SAT, SUN] = Array.from({ length: 7 }, (_, i) => shiftGameDay("2027-01-11", i));
const PICKS = Array.from({ length: 24 }, (_, i) => i);

const player = (name: string, set: Partial<ReportPlayer> = {}): ReportPlayer => ({ id: name, name, age: 19, rating: 58, minutes: 95, matches: 6, ...set });
const [SIMON, PETR, JAN, KAREL] = [player("Šimon Nový"), player("Petr Malý", { rating: 57, minutes: 80 }), player("Jan Mladý", { rating: 66 }), player("Karel Starý", { rating: 65, minutes: 0 })];
const many = Array.from({ length: 8 }, (_, i) => player(`Kluk ${"ABCDEFGH"[i]}`));
const outlook = (set: Partial<U21Outlook>): U21Outlook => ({ squad: [SIMON], ready: [], bench: [], sitting: [], bar: { eleventh: 65, bench: 57 }, ...set });
const session = (day: string, type: TrainingType, movedFrom: number | null = null): CoachSession => ({ day, type, movedFrom });
const PLAN = [session(WED, "conditioning"), session(FRI, "tactics"), session(SAT, "technique"), session(SUN, "match_practice")];

/** Každé znění v obou rodech, bez opakování. */
const every = (write: (pick: number) => string) => [...new Set(PICKS.flatMap((pick) => (["m", "f"] as const).map((gender) => withGender(write(pick), gender))))];
/** Znění, která se liší, v mužském rodě. */
const variants = (write: (pick: number) => string) => new Set(PICKS.map((pick) => withGender(write(pick), "m")));

const NAMES = "(?:Šimon Nový|Petr Malý|Jan Mladý|Karel Starý|Kluk [A-H])";
/** Jméno se neskloňuje, takže za předložku nesmí. */
const AFTER_PREPOSITION = new RegExp(`(?<![\\p{L}])(?:s|z|ze|od|do|na|pro|proti|u|k|ke|v|ve|za|bez|kvůli|podle|mezi)\\s+${NAMES}`, "iu");
function expectCzech(texts: readonly string[]): void {
  for (const text of texts) {
    expect(text).not.toMatch(/[{}()–—]|undefined|NaN|null| {2}| [.,:]|,,|\.\./);
    expect(text).not.toMatch(AFTER_PREPOSITION);
    for (const line of text.split("\n")) expect(line).toMatch(/^\p{Lu}.*[.]$/u);
    for (const sentence of text.split(/(?<=\.)\s+/u)) expect(sentence, text).toMatch(/^\p{Lu}/u);
  }
}

describe("co se trénuje", () => {
  const week = (today: string, sessions: CoachSession[], pick = 0) => withGender(weekText({ today, sessions, pick }), "m");

  it("co teprve přijde, je v budoucím čase a zítřek je zítra", () => {
    expect(week(TUE, PLAN)).toBe("Zítra budeme běhat, v pátek projdeme taktiku, v sobotu si dáme techniku a v neděli si zahrajeme mezi sebou.");
    expect(week(TUE, PLAN, 1)).toBe("Zítra kluky proženu, v pátek budeme nacvičovat taktiku, v sobotu bude technika a v neděli si dáme zápas mezi sebou.");
  });

  it("co proběhlo, je v minulém čase, i dnešní ranní trénink", () => {
    expect(week(FRI, PLAN)).toBe("Ve středu jsme běhali a dneska jsme prošli taktiku. Zítra si dáme techniku a v neděli si zahrajeme mezi sebou.");
    expect(week(SUN, PLAN)).toBe("Tenhle týden už máme hotovo. Ve středu jsme běhali, v pátek jsme prošli taktiku, včera jsme si dali techniku a dneska jsme si zahráli mezi sebou.");
    expect(withGender(weekText({ today: WED, sessions: PLAN.slice(0, 1), pick: 1 }), "f")).toBe("Tenhle týden už máme hotovo. Dneska jsem kluky prohnala.");
  });

  it("stejný trénink ve víc dnech řekne jednou a opakování po minulém přizná", () => {
    const twice = [session(TUE, "conditioning"), session(WED, "tactics"), session(THU, "conditioning")];
    expect(week(MON, twice)).toBe("Zítra a ve čtvrtek budeme běhat a ve středu projdeme taktiku.");
    expect(week(TUE, twice)).toBe("Dneska jsme běhali. Zítra projdeme taktiku a ve čtvrtek budeme zase běhat.");
  });

  it("trénink přesunutý kvůli zápasu vysvětlí", () => {
    expect(week(MON, [session(WED, "tactics", 2)])).toBe("Ve středu projdeme taktiku. Úterní trénink jsem kvůli zápasu hodil na středu, bude kratší.");
    expect(week(FRI, [session(WED, "tactics", 2)])).toBe("Tenhle týden už máme hotovo. Ve středu jsme prošli taktiku. Úterní trénink jsem kvůli zápasu hodil na středu, byl kratší.");
    expect(week(MON, [session(WED, "tactics", 2), session(FRI, "technique", 4)]))
      .toBe("Ve středu projdeme taktiku a v pátek si dáme techniku. Úterní trénink jsem kvůli zápasu hodil na středu a čtvrteční na pátek, oba budou kratší.");
    expect(week(THU, [session(WED, "tactics", 2), session(FRI, "technique", 4)])).toContain("oba jsou kratší.");
  });

  it("bez tréninků řekne, kde se nastavují", () => {
    for (const text of every((pick) => weekText({ today: MON, sessions: [], pick }))) expect(text).toContain("na stránce Trénink");
  });

  it("každé znění každého druhu tréninku je česky, minulé, příští i opakované", () => {
    const types: TrainingType[] = ["conditioning", "technique", "tactics", "match_practice"];
    for (const type of types) {
      for (const today of [MON, WED, SUN]) {
        expectCzech(every((pick) => weekText({ today, sessions: [session(TUE, type), session(THU, type, 5)], pick })));
      }
    }
    expectCzech(every((pick) => weekText({ today: MON, sessions: [], pick })));
  });
});

describe("první SMS", () => {
  const hello = (upcoming: CoachSession[], today = TUE) => every((pick) => helloText({ name: "Petr Turek", today, upcoming, pick }));

  it("řekne, co se bude trénovat, co si bere na sebe, co zůstává na trenérovi áčka a kdy se ozve", () => {
    const texts = hello(PLAN);
    expectCzech(texts);
    expect(texts).toHaveLength(3);
    for (const text of texts) {
      expect(text).toContain("\nZítra budeme běhat, v pátek projdeme taktiku, v sobotu si dáme techniku a v neděli si zahrajeme mezi sebou.\n");
      expect(text).toMatch(/U21/);
      expect(text).toMatch(/kapitána/);
      expect(text).toMatch(/[Ff]ormac/);
      expect(text).toMatch(/v pondělí/);
    }
    expect(texts[0]).toMatch(/^Dobrý den, trenére, tady Petr Turek\. Od dneška mám na starosti U21\./);
  });

  it("když tenhle týden už nic není, začne příští", () => {
    for (const text of hello([session(shiftGameDay(TUE, 7), "tactics")], FRI)) expect(text).toContain("\nZačneme až příští týden. V úterý projdeme taktiku.\n");
    // V neděli je pondělí zítra, ne až příští týden.
    for (const text of hello([session(shiftGameDay(MON, 7), "tactics")], SUN)) expect(text).toContain("\nZítra projdeme taktiku.\n");
  });

  it("bez tréninků pošle trenéra na stránku Trénink", () => {
    expectCzech(hello([]));
    for (const text of hello([])) expect(text).toContain("na stránce Trénink");
  });
});

describe("kdo je zralý na áčko", () => {
  const ready = (set: Partial<U21Outlook>) => every((pick) => readyText(outlook(set), pick));

  it("kdo nemá na základ, ale na lavičku ano, je pojmenovaný jako střídající", () => {
    const texts = ready({ bench: [SIMON] });
    expectCzech(texts);
    expect(variants((pick) => readyText(outlook({ bench: [SIMON] }), pick)).size).toBe(4);
    for (const text of texts) {
      expect(text).toContain("Šimon Nový");
      expect(text).toMatch(/lavič|stříd/);
      expect(text).toMatch(/základ|od začátku/i);
      expect(text).toContain("58");
      expect(text).toContain("65");
    }
    expect(texts).toContain("Do základu zatím nikdo, na to je potřeba hodnocení aspoň 65. Na lavičku by ale klidně mohl Šimon Nový, má 58.");
  });

  it("kdo má na základ, jde první a lavička za ním", () => {
    const texts = ready({ ready: [JAN], bench: [SIMON] });
    expectCzech(texts);
    expect(variants((pick) => readyText(outlook({ ready: [JAN], bench: [SIMON] }), pick)).size).toBe(4);
    for (const text of texts) {
      expect(text.indexOf("Jan Mladý")).toBeGreaterThanOrEqual(0);
      expect(text.indexOf("Jan Mladý")).toBeLessThan(text.indexOf("Šimon Nový"));
      expect(text).toMatch(/základ|od začátku/i);
      expect(text.slice(text.indexOf("Jan Mladý"))).toMatch(/lavič|stříd/);
    }
    for (const text of ready({ ready: [JAN] })) expect(text).not.toMatch(/lavič|stříd/);
    // Kdo má přesně tolik, kolik je potřeba: totéž číslo se nesmí srovnávat samo se sebou.
    for (const text of ready({ ready: [KAREL] })) expect(text).not.toMatch(/65.*65/);
  });

  it("víc kluků je v množném čísle", () => {
    const texts = [...ready({ ready: [JAN, KAREL], bench: [SIMON, PETR] }), ...ready({ bench: [SIMON, PETR] })];
    expectCzech(texts);
    for (const text of texts) {
      expect(text).toContain("Šimon Nový a Petr Malý");
      expect(text).not.toMatch(/ má | mohl | pomohl | stačil | neztratil | obstál /);
    }
  });

  it("dlouhý seznam zkrátí na pět jmen a zbytek spočítá", () => {
    for (const text of ready({ bench: many })) expect(text).toContain("Kluk A, Kluk B, Kluk C, Kluk D, Kluk E a ještě 3 další");
    for (const text of ready({ bench: many.slice(0, 6) })) expect(text).toContain("Kluk E a ještě jeden");
    expectCzech(ready({ bench: many }));
  });

  it("když nemá nikdo ani na lavičku, řekne, kdo je nejblíž a kolik mu chybí", () => {
    const best = player("Petr Malý", { rating: 50 });
    const texts = ready({ squad: [best, SIMON] });
    expectCzech(texts);
    for (const text of texts) {
      expect(text).toContain("Petr Malý");
      expect(text).toContain("50");
      expect(text).toContain("57");
      expect(text).toMatch(/lavič|stříd/);
      expect(text).not.toContain("Šimon");
    }
  });

  it("prázdná U21", () => {
    expect(readyText(outlook({ squad: [] }), 0)).toBe("V U21 teď nikoho nemáme, trenére.");
    expect(sittingText(outlook({ squad: [] }), 4, 0)).toBe("V U21 teď nikoho nemáme, trenére.");
  });
});

describe("kdo málo hraje", () => {
  const sitting = (set: Partial<U21Outlook>) => every((pick) => sittingText(outlook(set), 4, pick));

  it("řekne minuty a poradí hostování", () => {
    const one = sitting({ sitting: [SIMON] });
    expectCzech(one);
    for (const text of one) expect(text).toMatch(/^Šimon Nový odehrál za poslední měsíc jen 95 minut\. .*hostování/u);
    const more = sitting({ sitting: [SIMON, PETR, KAREL] });
    expectCzech(more);
    for (const text of more) expect(text).toMatch(/^Šimon Nový odehrál za poslední měsíc jen 95 minut a Petr Malý 80\. Vůbec nehrál Karel Starý\. .*hostování/u);
    for (const text of sitting({ sitting: [KAREL] })) expect(text).toMatch(/^Karel Starý za poslední měsíc vůbec nehrál\. /u);
    expectCzech(sitting({ sitting: [KAREL, { ...PETR, minutes: 0 }] }));
    for (const text of sitting({ sitting: [KAREL, { ...PETR, minutes: 0 }] })) expect(text).toMatch(/^Karel Starý a Petr Malý za poslední měsíc vůbec nehráli\. /u);
  });

  it("jeden je v jednotném čísle, víc v množném a minuty se skloňují", () => {
    for (const text of sitting({ sitting: [SIMON] })) expect(text).not.toMatch(/ jim | je | byli | hráli | hrají|nedostanou/);
    for (const text of sitting({ sitting: [SIMON, PETR] })) expect(text).not.toMatch(/ mu | ho | byl | hraje|nedostane /);
    const minutes = (n: number) => sittingText(outlook({ sitting: [{ ...SIMON, minutes: n }] }), 4, 0);
    expect(minutes(1)).toContain("jen 1 minutu.");
    expect(minutes(3)).toContain("jen 3 minuty.");
    expect(minutes(5)).toContain("jen 5 minut.");
  });

  it("nad pět kluků zbytek spočítá", () => {
    for (const text of sitting({ sitting: many })) expect(text).toContain("Podobně jsou na tom ještě 3 další.");
    for (const text of sitting({ sitting: many.slice(0, 6) })) expect(text).toContain("Podobně je na tom ještě jeden.");
    expectCzech(sitting({ sitting: many }));
  });

  it("nikdo nesedí, nebo se to ještě nedá říct", () => {
    const nobody = sitting({});
    expectCzech(nobody);
    for (const text of nobody) expect(text).toMatch(/hostování/);
    const early = every((pick) => sittingText(outlook({ squad: [{ ...SIMON, matches: 3 }] }), 4, pick));
    expectCzech(early);
    for (const text of early) expect(text).toMatch(/za pár kol/);
  });
});

describe("pondělní SMS", () => {
  const report = (ready: ReportPlayer[], bench: ReportPlayer[], sitting: ReportPlayer[]) => every((pick) => reportText({ ready, bench, sitting }, pick));

  it("rozliší základ, lavičku a hostování, každé na svém řádku", () => {
    const texts = report([JAN], [SIMON], [PETR]);
    expectCzech(texts);
    for (const text of texts) {
      const [, first, second, third, ...rest] = text.split("\n");
      expect(rest).toEqual([]);
      expect(first).toMatch(/Jan Mladý/);
      expect(first).toMatch(/základ|od začátku/i);
      expect(first).toContain("66");
      expect(second).toMatch(/Šimon Nový/);
      expect(second).toMatch(/lavič|stříd/);
      expect(second).toContain("58");
      expect(third).toMatch(/Petr Malý/);
      expect(third).toMatch(/hostování/);
      expect(third).toContain("80 minut");
    }
    expect(variants((pick) => reportText({ ready: [JAN], bench: [SIMON], sitting: [PETR] }, pick)).size).toBe(12);
  });

  it("dva kluci jsou v množném čísle, jeden v jednotném", () => {
    for (const text of report([JAN, KAREL], [SIMON, PETR], [player("Kluk A"), player("Kluk B")])) {
      expectCzech([text]);
      expect(text).toContain("Jan Mladý a Karel Starý");
      expect(text).not.toMatch(/ má | mohl | hodil |pomohl | hraje|nedostane | mu |vešel/);
    }
    for (const text of report([JAN], [SIMON], [PETR])) expect(text).not.toMatch(/ mají | mohli | hodili | pomohli| hrají|nedostanou | jim |vešli/);
  });

  it("kdo nehrál vůbec, neodehrál ani minutu, a prázdná skupina v SMS chybí", () => {
    for (const text of report([], [], [KAREL])) {
      expectCzech([text]);
      expect(text).toContain("neodehrál ani minutu");
      expect(text).not.toContain("skoro");
      expect(text).not.toMatch(/áčk|lavič|stříd/);
      expect(text.split("\n")).toHaveLength(2);
    }
    for (const text of report([JAN], [], [])) expect(text).not.toMatch(/hostování|lavič|stříd/);
  });
});
