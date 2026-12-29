/** Co trenér U21 píše: každé znění musí být celá česká věta bez čísel, ať je v ní jeden hráč, nebo jich je víc. */
import { describe, expect, it } from "vitest";
import { shiftGameDay } from "../lib/game-time";
import type { TrainingType } from "../season/training";
import { withGender } from "./team-manager-texts";
import type { ReportPlayer, U21Outlook } from "./u21-coach-report";
import { helloText, readyText, reportText, sittingText, weekText, type CoachSession } from "./u21-coach-texts";

const [MON, TUE, WED, THU, FRI, SAT, SUN] = Array.from({ length: 7 }, (_, i) => shiftGameDay("2027-01-11", i));
const PICKS = Array.from({ length: 24 }, (_, i) => i);

const STRONG_DEFENDER = { keeper: false, strong: ["stamina", "strength"], weak: "vision" };
const player = (name: string, set: Partial<ReportPlayer> = {}): ReportPlayer => ({
  id: name, name, age: 19, rating: 58, minutes: 95, matches: 6, traits: STRONG_DEFENDER, goals: 0, form: null, skipsTraining: false, ...set,
});
const SIMON = player("Šimon Nový");
const PETR = player("Petr Malý", { rating: 57, minutes: 80, traits: { keeper: false, strong: ["technique"], weak: "strength" } });
const JAN = player("Jan Mladý", { rating: 66, traits: { keeper: false, strong: ["shooting", "speed"], weak: null } });
const KAREL = player("Karel Starý", { rating: 65, minutes: 0, traits: { keeper: false, strong: [], weak: "passing" } });
const KEEPER = player("Pavel Brána", { traits: { keeper: true, strong: ["goalkeeping"], weak: "heading" } });
const many = Array.from({ length: 24 }, (_, i) => player(`Hráč ${"ABCDEFGHIJKLMNOPQRSTUVWX"[i]}`));
const outlook = (set: Partial<U21Outlook>): U21Outlook => ({ squad: [SIMON], ready: [], bench: [], sitting: [], bar: { eleventh: 65, bench: 57 }, ...set });
const session = (day: string, type: TrainingType, movedFrom: number | null = null): CoachSession => ({ day, type, movedFrom });
const PLAN = [session(WED, "conditioning"), session(FRI, "tactics"), session(SAT, "technique"), session(SUN, "match_practice")];

/** Každé znění v obou rodech, bez opakování. */
const every = (write: (pick: number) => string) => [...new Set(PICKS.flatMap((pick) => (["m", "f"] as const).map((gender) => withGender(write(pick), gender))))];
/** Znění, která se liší, v mužském rodě. */
const variants = (write: (pick: number) => string) => new Set(PICKS.map((pick) => withGender(write(pick), "m")));

const NAMES = "(?:Šimon Nový|Petr Malý|Jan Mladý|Karel Starý|Pavel Brána|Hráč [A-X])";
/** Jméno se neskloňuje, takže za předložku nesmí. */
const AFTER_PREPOSITION = new RegExp(`(?<![\\p{L}])(?:s|z|ze|od|do|na|pro|proti|u|k|ke|v|ve|za|bez|kvůli|podle|mezi)\\s+${NAMES}`, "iu");
function expectCzech(texts: readonly string[]): void {
  for (const text of texts) {
    expect(text).not.toMatch(/[{}()–—]|undefined|NaN|null| {2}| [.,:]|,,|\.\./);
    expect(text).not.toMatch(AFTER_PREPOSITION);
    // Trenér mluví o hráčích jako člověk: žádná čísla ani hodnocení.
    expect(text.replaceAll("U21", "")).not.toMatch(/\d|hodnocen|klu[kc]/i);
    for (const line of text.split("\n")) expect(line).toMatch(/^\p{Lu}.*[.]$/u);
    for (const sentence of text.split(/(?<=\.)\s+/u)) expect(sentence, text).toMatch(/^\p{Lu}/u);
  }
}

describe("co se trénuje", () => {
  const week = (today: string, sessions: CoachSession[], pick = 0) => withGender(weekText({ today, sessions, pick }), "m");

  it("co teprve přijde, je v budoucím čase a zítřek je zítra", () => {
    expect(week(TUE, PLAN)).toBe("Zítra budeme běhat, v pátek projdeme taktiku, v sobotu si dáme techniku a v neděli si zahrajeme mezi sebou.");
    expect(week(TUE, PLAN, 1)).toBe("Zítra hráče proženu, v pátek budeme nacvičovat taktiku, v sobotu bude technika a v neděli si dáme zápas mezi sebou.");
  });

  it("co proběhlo, je v minulém čase, i dnešní ranní trénink", () => {
    expect(week(FRI, PLAN)).toBe("Ve středu jsme běhali a dneska jsme prošli taktiku. Zítra si dáme techniku a v neděli si zahrajeme mezi sebou.");
    expect(week(SUN, PLAN)).toBe("Tenhle týden už máme hotovo. Ve středu jsme běhali, v pátek jsme prošli taktiku, včera jsme si dali techniku a dneska jsme si zahráli mezi sebou.");
    expect(withGender(weekText({ today: WED, sessions: PLAN.slice(0, 1), pick: 1 }), "f")).toBe("Tenhle týden už máme hotovo. Dneska jsem hráče prohnala.");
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
  const said = (set: Partial<U21Outlook>, pick: number) => withGender(readyText(outlook(set), pick), "m");

  it("o jednom řekne, co umí, kam má, co mu na základ chybí a že málo trénuje", () => {
    const bench = [{ ...SIMON, skipsTraining: true }];
    expect(said({ bench }, 0)).toBe("Jednoho bych měl, trenére. Šimon Nový vydrží běhat až do konce a je silný v soubojích. Na lavičku áčka bych ho vzal hned. "
      + "Do základu ještě ne, neví včas, kam s míčem. Na tréninky teď chodí málo, promluvte s ním.");
    expect(said({ bench }, 1)).toBe("Jeden by se našel, trenére. Šimon Nový má výdrž na celý zápas a v souboji odstrčí skoro každého. Jako střídající by vám v áčku pomohl. "
      + "Od začátku bych ho zatím nestavěl, chybí mu přehled. Kdyby víc chodil na tréninky, byl by ještě dál.");
    expect(withGender(readyText(outlook({ bench }), 0), "f")).toContain("Na lavičku áčka bych ho vzala hned.");
    expect(said({ bench: [SIMON] }, 0)).not.toMatch(/trénink/);
  });

  it("základ a lavičku rozliší v každém znění a znění se střídají", () => {
    const texts = ready({ bench: [SIMON] });
    expectCzech(texts);
    for (const text of texts) {
      expect(text).toMatch(/Šimon Nový .*(lavič|stříd).*(základ|[Oo]d začátku)/);
      expect(text).toMatch(/^(Jeden|Jednoho|O jednom) /);
    }
    expect(variants((pick) => readyText(outlook({ bench: [SIMON] }), pick)).size).toBe(12);
  });

  it("na stejnou otázku nezopakuje ani jednu větu, i když se mezi tím ptáte na něco jiného", () => {
    const bench = [{ ...SIMON, skipsTraining: true }];
    const sentences = (text: string) => text.split(/(?<=\.)\s+/u);
    for (let pick = 0; pick < 24; pick++) {
      for (const later of [1, 2]) {
        const [before, after] = [sentences(said({ bench }, pick)), sentences(said({ bench }, pick + later))];
        // Co hráč umí, má dvě znění, ostatní věty se nesmí opakovat ani hned po sobě.
        expect(before.filter((sentence) => after.includes(sentence) && (later === 2 || !sentence.startsWith("Šimon")))).toEqual([]);
        const sat = (at: number) => sentences(withGender(sittingText(outlook({ sitting: [SIMON, KAREL] }), 4, at), "m"));
        expect(sat(pick).filter((sentence) => sat(pick + later).includes(sentence))).toEqual([]);
      }
    }
  });

  it("kdo má na základ, jde první, a o lavičce u něj nemluví", () => {
    const texts = ready({ ready: [JAN], bench: [SIMON] });
    expectCzech(texts);
    for (const text of texts) {
      const [found, starter, substitute, ...rest] = text.split("\n");
      expect(rest).toEqual([]);
      expect(found).toMatch(/^(Dva|O dvou) .*trenére\.$/);
      expect(starter).toMatch(/^Jan Mladý .*(základ|[Oo]d začátku)/);
      expect(starter).not.toMatch(/lavič|stříd/);
      expect(substitute).toMatch(/^Šimon Nový .*(lavič|stříd).*(základ|[Oo]d začátku)/);
    }
    for (const text of ready({ ready: [JAN] })) expect(text).not.toMatch(/lavič|stříd|ještě ne|nestavěl/);
    expect(said({ ready: [JAN] }, 0)).toBe("Jednoho bych měl, trenére. Jan Mladý umí vystřelit a je hodně rychlý. Já bych ho dal rovnou do základu.");
  });

  it("góly a formu řekne slovy, a jen když stojí za řeč", () => {
    const described = (set: Partial<ReportPlayer>) => said({ bench: [{ ...SIMON, ...set }] }, 0);
    expect(described({ goals: 1 })).not.toMatch(/gól/);
    expect(described({ goals: 2 })).toContain("Za poslední měsíc dal dva góly.");
    expect(described({ goals: 5 })).toContain("Za poslední měsíc dal pět gólů.");
    expect(described({ goals: 11 })).toContain("Za poslední měsíc dal spoustu gólů.");
    expect(described({ form: "great" })).toContain("Teď navíc hraje výborně.");
    expect(described({ form: "poor" })).toContain("Poslední dobou se mu ale moc nedaří.");
    for (const goals of [2, 3, 4, 5, 6, 7, 8]) expectCzech(ready({ bench: [{ ...SIMON, goals, form: "poor", skipsTraining: true }] }));
  });

  it("z víc hráčů představí první dva a ostatní jmenuje", () => {
    expect(said({ bench: [SIMON, PETR, KEEPER] }, 0)).toBe("Pár bych jich měl, trenére. Šimon Nový vydrží běhat až do konce, toho bych na lavičku áčka vzal hned. "
      + "Petr Malý má dobrou techniku, vzal bych i jeho. Hodil by se i Pavel Brána. Do základu zatím nikdo z nich.");
    const texts = [...ready({ bench: [SIMON, PETR] }), ...ready({ ready: [JAN, KAREL], bench: [SIMON, PETR] }), ...ready({ bench: many.slice(0, 5) })];
    expectCzech(texts);
    for (const text of ready({ bench: [SIMON, PETR] })) {
      expect(text).toMatch(/^(Dva|O dvou) /);
      expect(text).toMatch(/(nikdo|nikoho|u nikoho) z nich\.$/);
    }
  });

  it("když dva vynikají v tomtéž, u druhého řekne něco jiného", () => {
    const twin = player("Petr Malý");
    for (let pick = 0; pick < 12; pick++) {
      const text = said({ bench: [SIMON, twin] }, pick);
      expect(text.slice(0, text.indexOf("Petr Malý"))).toMatch(/až do konce|celý zápas/);
      expect(text.slice(text.indexOf("Petr Malý"))).toMatch(/soubo/);
    }
  });

  it("brankáře nenabízí na střídání, ale jako druhého do brány", () => {
    const texts = [...ready({ bench: [KEEPER] }), ...ready({ bench: [KEEPER, SIMON] })];
    expectCzech(texts);
    for (const text of texts) expect(text).not.toMatch(/stříd/);
    expect(texts.some((text) => text.includes("ako druhý brankář by vám v áčku pomohl"))).toBe(true);
  });

  it("dlouhý seznam zkrátí na pět jmen a zbytek spočítá slovy", () => {
    const also = (count: number) => said({ bench: many.slice(0, count) }, 0);
    expect(also(7)).toContain("Hodili by se i Hráč C, Hráč D, Hráč E, Hráč F a Hráč G.");
    expect(also(8)).toContain("Hráč G a ještě jeden.");
    expect(also(10)).toContain("Hráč G a další tři.");
    expect(also(12)).toContain("Hráč G a dalších pět.");
    expect(also(22)).toContain("Hráč G a dalších patnáct.");
    expect(also(24)).toContain("Hráč G a víc než patnáct dalších.");
    expectCzech(ready({ ready: [JAN], bench: many }));
  });

  it("když nemá nikdo ani na lavičku, řekne, kdo je nejdál a co mu chybí", () => {
    expect(said({ squad: [PETR, SIMON] }, 0)).toBe("Zatím nikdo, trenére, ani na lavičku. Nejdál je Petr Malý, umí s míčem, jenže v soubojích ho odstrčí.");
    const texts = [...ready({ squad: [PETR, SIMON] }), ...ready({ squad: [KAREL] }), ...ready({ squad: [KEEPER] })];
    expectCzech(texts);
    for (const text of texts) {
      expect(text).toMatch(/ani (na lavičku|jako střídající)/);
      expect(text).not.toContain("Šimon");
    }
    // Kdo v ničem nevyčnívá, tomu si přednost nevymyslí.
    expect(said({ squad: [KAREL] }, 0)).toBe("Zatím nikdo, trenére, ani na lavičku. Nejdál je Karel Starý, jenže přihrávky mu utíkají.");
  });

  it("prázdná U21", () => {
    expect(readyText(outlook({ squad: [] }), 0)).toBe("V U21 teď nikoho nemáme, trenére.");
    expect(sittingText(outlook({ squad: [] }), 4, 0)).toBe("V U21 teď nikoho nemáme, trenére.");
  });
});

describe("kdo málo hraje", () => {
  const sitting = (set: Partial<U21Outlook>) => every((pick) => sittingText(outlook(set), 4, pick));

  it("řekne slovy, jak málo hraje, a poradí hostování", () => {
    const one = sitting({ sitting: [SIMON] });
    expectCzech(one);
    expect(one).toHaveLength(12 + 3);
    for (const text of one) {
      expect(text).toMatch(/Šimon Nový.*hostování/u);
      expect(text).toMatch(/málo|moc nedostává/i);
      expect(text).not.toMatch(/skoro|vůbec|ani jednou/);
    }
    // Dohromady ani jeden celý zápas.
    for (const text of sitting({ sitting: [PETR] })) expect(text).toMatch(/skoro ne/i);
    for (const text of sitting({ sitting: [KAREL] })) expect(text).toMatch(/vůbec ne|ani jednou/i);
    const more = sitting({ sitting: [SIMON, PETR, KAREL] });
    expectCzech(more);
    for (const text of more) expect(text).toMatch(/Šimon Nový a Petr Malý.*\. .*Karel Starý.*\. .*hostování/u);
    expect(sittingText(outlook({ sitting: [SIMON, PETR, KAREL] }), 4, 1)).toBe("Málo teď hrají Šimon Nový a Petr Malý. Karel Starý za poslední měsíc vůbec nenastoupil. Na hostování by na tom byli líp.");
    for (const text of more) expect(text.match(/za poslední měsíc/g) ?? []).not.toHaveLength(2);
    const never = sitting({ sitting: [KAREL, { ...PETR, minutes: 0 }] });
    expectCzech(never);
    for (const text of never) expect(text).toMatch(/Karel Starý a Petr Malý/u);
  });

  it("jeden je v jednotném čísle, víc v množném", () => {
    for (const text of [...sitting({ sitting: [SIMON] }), ...sitting({ sitting: [KAREL] })]) expect(text).not.toMatch(/ jim | je | byli | hráli |hrají|nedostanou|nedostávají|nenastoupili/);
    for (const text of [...sitting({ sitting: [SIMON, PETR] }), ...sitting({ sitting: [KAREL, { ...PETR, minutes: 0 }] })]) {
      expect(text).not.toMatch(/ mu | ho | byl | hrál |hraje|nedostane |nedostává |nenastoupil /);
    }
  });

  it("nad pět hráčů zbytek spočítá", () => {
    for (const text of sitting({ sitting: many.slice(0, 8) })) expect(text).toContain("Hráč A, Hráč B, Hráč C, Hráč D, Hráč E a další tři");
    for (const text of sitting({ sitting: many.slice(0, 6) })) expect(text).toContain("Hráč E a ještě jeden");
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
      expect(first).toMatch(/^Jan Mladý .*(základ|od začátku)/);
      expect(first).not.toMatch(/lavič|stříd/);
      expect(second).toMatch(/^Šimon Nový .*(lavič|stříd).*(základ|[Oo]d začátku)/);
      expect(third).toMatch(/^(?=.*Petr Malý).*[Ss]koro ne.*hostování/);
    }
    expect(variants((pick) => reportText({ ready: [JAN], bench: [SIMON], sitting: [PETR] }, pick)).size).toBe(12);
  });

  it("dva hráči jsou v množném čísle, jeden v jednotném", () => {
    const [first, second] = [player("Hráč A"), player("Hráč B")];
    for (const text of report([JAN, KAREL], [SIMON, PETR], [first, second])) {
      expectCzech([text]);
      expect(text).toMatch(/Jan Mladý .*Karel Starý .*\nŠimon Nový .*Petr Malý .*\n.*Hráč A a Hráč B/u);
    }
    for (const text of report([JAN], [SIMON], [PETR])) expect(text).not.toMatch(/ mají | mohli | pomohli|hrají|nedostanou |nedostávají | jim /);
  });

  it("prázdná skupina v SMS chybí", () => {
    for (const text of report([], [], [KAREL])) {
      expectCzech([text]);
      expect(text).toMatch(/vůbec ne|ani jednou/i);
      expect(text).not.toMatch(/skoro|áčk|lavič|stříd/);
      expect(text.split("\n")).toHaveLength(2);
    }
    for (const text of report([JAN], [], [])) expect(text).not.toMatch(/hostování|lavič|stříd/);
  });
});
