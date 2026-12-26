/**
 * Chorály, které si fanoušci vymyslí sami.
 *
 * Hlídá se hlavně to, co je z chorálu vidět na první pohled: ohnutý název
 * a jméno, které se nedá skandovat.
 */
import { describe, it, expect } from "vitest";
import {
  vymysliChoraly, domaciChoral, kdoZpiva, silaPo, PRAH_ZAPOMENUTI,
  type ChantStav, type DomovStav,
} from "./fan-chants";
import {
  COACH_OUT_CHANTS, COACH_PRAISE_CHANTS, COMPLAINTS, DEFIANCE_CHANTS, FAVOURITE_CHANTS, fillChant, HOME_CHANTS,
  calledName, MALA_OBEC, MAX_CHANT_LENGTH, REFEREE_CHANTS, RIVAL_CHANTS, shoutNames, spellOut, WINNING_CHANTS, complaintQuota,
} from "./fan-chant-catalog";

const STAV: ChantStav = {
  oblibenec: null, rival: null, trener: null, kampanProtiTreneru: false,
  serie: 0, nalada: 60, heat: 10, stiznostNaVybaveni: null, klub: "SK Nebahovy",
};
const DOMOV: DomovStav = {
  obec: "Nebahovy", okres: "Prachatice", obyvatel: 319,
  klub: "SK Nebahovy", prezdivkaTymu: null,
};

describe("domácí chorál", () => {
  it("název obce v něm vždycky zazní", () => {
    for (let i = 0; i < 20; i++) {
      const ch = domaciChoral(DOMOV, i / 20);
      expect(ch.text, ch.text).toContain("Nebahovy");
      expect(ch.kind).toBe("domov");
    }
  });

  it("název obce ani okresu se NEOHÝBÁ", () => {
    // „z Nebahovy" ani „celej Prachatice" není čeština a spolehlivě ohnout
    // české místní názvy bez morfologie nejde.
    // První pád je „Nebahovy" a „Prachatice". Cokoliv jiného za tím kmenem
    // je ohnutý tvar: Nebahov, Nebahovech, Prachaticích, od Prachatic.
    const spatne = /Nebahov(?!y\b)|Prachatic(?!e\b)/i;
    for (let i = 0; i < 20; i++) {
      const t = domaciChoral(DOMOV, i / 20).text;
      expect(t, t).not.toMatch(spatne);
    }
  });

  it("malá vesnice a město dostanou jinou zásobu", () => {
    const male = new Set(Array.from({ length: 30 }, (_, i) => domaciChoral(DOMOV, i / 30).text));
    const velke = new Set(Array.from({ length: 30 }, (_, i) =>
      domaciChoral({ ...DOMOV, obec: "Brno", okres: "Brno-město", obyvatel: 382405 }, i / 30).text));
    expect([...male].some((t) => /celá ves|Je nás pár|Nikdo nás nezná/.test(t))).toBe(true);
    expect([...velke].some((t) => /celá ves|Je nás pár|Nikdo nás nezná/.test(t))).toBe(false);
  });

  it("hranice malé obce je ostrá", () => {
    const podHranici = Array.from({ length: 30 }, (_, i) =>
      domaciChoral({ ...DOMOV, obyvatel: MALA_OBEC - 1 }, i / 30).text);
    const nadHranici = Array.from({ length: 30 }, (_, i) =>
      domaciChoral({ ...DOMOV, obyvatel: MALA_OBEC }, i / 30).text);
    expect(podHranici.some((t) => /celá ves|Je nás pár|Nikdo nás nezná/.test(t))).toBe(true);
    expect(nadHranici.some((t) => /celá ves|Je nás pár|Nikdo nás nezná/.test(t))).toBe(false);
  });

  it("bez okresu i bez počtu obyvatel to nespadne", () => {
    const ch = domaciChoral({ ...DOMOV, okres: null, obyvatel: null }, 0.5);
    expect(ch.text).toContain("Nebahovy");
    expect(ch.text).not.toContain("null");
  });

  it("stejný los dá stejný text", () => {
    expect(domaciChoral(DOMOV, 0.37).text).toBe(domaciChoral(DOMOV, 0.37).text);
  });

  it("začíná silný, umí ho celý stadion", () => {
    expect(domaciChoral(DOMOV, 0.5).sila).toBeGreaterThan(PRAH_ZAPOMENUTI);
    expect(kdoZpiva("domov").length).toBeGreaterThan(kdoZpiva("rival").length);
  });
});

describe("jméno, které se nedá skandovat", () => {
  it("miláček s příjmením kratším než tři znaky chorál nedostane", () => {
    const s = { ...STAV, oblibenec: "A A" };
    expect(vymysliChoraly(s, 0.5).some((c) => c.kind === "oblibenec")).toBe(false);
    expect(vymysliChoraly({ ...STAV, oblibenec: "Jan Kolman" }, 0.5)
      .some((c) => c.kind === "oblibenec")).toBe(true);
  });

  it("trenér s nesmyslným jménem nedostane ani chválu, ani odvolání", () => {
    const proti = { ...STAV, trener: "A A", kampanProtiTreneru: true };
    expect(vymysliChoraly(proti, 0.5).some((c) => c.kind === "trener_proti")).toBe(false);
    const pro = { ...STAV, trener: "A A", serie: 4 };
    expect(vymysliChoraly(pro, 0.5).some((c) => c.kind === "trener_pro")).toBe(false);
    // Se skutečným jménem projde obojí.
    expect(vymysliChoraly({ ...proti, trener: "Karel Testovič" }, 0.5)
      .some((c) => c.kind === "trener_proti")).toBe(true);
  });
});

describe("miláček podle toho, kdo to je", () => {
  const songs = (favourite: Partial<NonNullable<ChantStav["favourite"]>>) => {
    const s = {
      ...STAV, oblibenec: "Jan Kolman",
      favourite: { position: null, weightKg: null, age: null, job: null, wanted: false, ...favourite },
    };
    return new Set(Array.from({ length: 60 }, (_, i) => vymysliChoraly(s, i / 60)[0].text));
  };

  it("brankář, veterán, kus chlapa a řemeslník mají svoje věty", () => {
    expect(songs({ position: "GK" })).toContain("Kam s tím? Nikam! Chytá KOLMAN!");
    expect(songs({ age: 38 })).toContain("KOLMAN neběhá! KOLMAN ví, kam stoupnout!");
    expect(songs({ weightKg: 101 })).toContain("Je ho kus a je náš: KOLMAN!");
    expect(songs({ job: "Zedník" })).toContain("Přes den zedník, na hřišti král: KOLMAN!");
    expect(songs({ wanted: true })).toContain("KOLMAN zůstane! Slyšíš, výbore? KOLMAN zůstane!");
  });

  it("o mladém štíhlém útočníkovi se nezpívá, že neběhá a chytá", () => {
    for (const text of songs({ position: "FWD", age: 20, weightKg: 72, job: "Fotbalista" })) {
      expect(text).not.toMatch(/neběhá|padesáti|Chytá|Je ho kus|Přes den/);
    }
  });
});

describe("rival", () => {
  const withRival = (rival: ChantStav["rival"]) =>
    Array.from({ length: 30 }, (_, i) => vymysliChoraly({ ...STAV, rival }, i / 30)[0].text);

  it("jmenuje se podle obce, ne podle sponzora", () => {
    const texts = withRival({ nazev: "FK Engel Vimperk", heat: 80, village: "Vimperk", bigger: true });
    expect(texts.some((t) => t.includes("Vimperk"))).toBe(true);
    expect(texts.some((t) => t.includes("Engel"))).toBe(false);
    expect(texts).toContain("Měšťáci, pozor, tady je bahno!");
  });

  it("rival ze stejné obce se nejmenuje a měšťáci to nejsou", () => {
    const texts = withRival({ nazev: "FK Druhý Nebahovy", heat: 80, village: null, bigger: false });
    expect(texts.some((t) => t.includes("Nebahovy") || t.includes("Měšťáci"))).toBe(false);
  });
});

describe("co už v soutěži zní", () => {
  it("se nevybere, dokud je z čeho brát", () => {
    const taken = "Nastartujte traktor, jede se na náves!";
    for (let i = 0; i < 20; i++) {
      const chant = vymysliChoraly({ ...STAV, serie: 2 }, i / 20, (text) => text === taken)[0];
      expect(chant.text).not.toBe(taken);
    }
  });

  it("když je zabrané všechno, radši se zopakuje, než aby se mlčelo", () => {
    expect(vymysliChoraly({ ...STAV, serie: 2 }, 0.3, () => true)).toHaveLength(1);
  });

  it("o stejném nedostatku zpívá nejvýš jeden klub z deseti", () => {
    expect([1, 9, 12, 19, 20, 30].map(complaintQuota)).toEqual([1, 1, 1, 1, 2, 3]);
  });
});

describe("katalog", () => {
  const all = [
    ...HOME_CHANTS, ...FAVOURITE_CHANTS, ...RIVAL_CHANTS, ...COACH_PRAISE_CHANTS, ...COACH_OUT_CHANTS,
    ...WINNING_CHANTS, ...DEFIANCE_CHANTS, ...REFEREE_CHANTS, ...Object.values(COMPLAINTS).flatMap((c) => c.chants),
  ].map((t) => t.text);

  it("nic se v něm neopakuje, končí vykřičníkem a nemá dlouhou pomlčku", () => {
    expect(new Set(all).size).toBe(all.length);
    for (const text of all) expect(text, text).toMatch(/^[^—–]+!$/);
  });

  it("obec ani rival nestojí jako podmět slovesa: Volary jsou množné číslo", () => {
    // „Volary si chce lehnout“, „Prachatice vstává“ ani „Kde je Volary?“ není česky.
    for (const text of all) {
      expect(text, text).not.toMatch(/\{(village|rival)\} \p{Ll}/u);
      expect(text, text).not.toMatch(/(je|hraje|chce|má) \{(village|rival)\}/u);
    }
  });

  it("běžná jména se do délky vejdou", () => {
    const facts = {
      village: "Vlachovo Březí", rival: "České Budějovice", player: "Robert Lewandowski", coach: "Karel Procházka",
      profile: { position: "MID", weightKg: 80, age: 25, job: "Truhlář", wanted: true },
    };
    for (const text of all) expect(fillChant(text, facts).length, text).toBeLessThanOrEqual(MAX_CHANT_LENGTH);
  });

  it("popis nedostatku obsahuje slovo, které se od modelu vyžaduje", () => {
    for (const complaint of Object.values(COMPLAINTS)) {
      expect(complaint.fact.toLowerCase()).toContain(complaint.keyword.slice(0, 5));
    }
  });

  it("příjmení je velkými, zbytek věty zůstane", () => {
    expect(shoutNames("Blažek stojí! blažek neuhne!", ["Petr Blažek"])).toBe("BLAŽEK stojí! BLAŽEK neuhne!");
    expect(shoutNames("Blažkovo gól! Volary!", ["Petr Blažek", ""])).toBe("Blažkovo gól! Volary!");
  });

  it("obci se říká krátce, jako na tribuně", () => {
    expect(calledName("Dobrá Voda u Českých Budějovic")).toBe("Dobrá Voda");
    expect(calledName("Týn nad Vltavou")).toBe("Týn");
    expect(calledName("Černá v Pošumaví")).toBe("Černá");
    for (const same of ["Vlachovo Březí", "Volary", "Nové Hutě", "Ústí"]) expect(calledName(same)).toBe(same);
  });

  it("hláskování drží Ch pohromadě", () => {
    expect(spellOut("Chlumany")).toBe("CH-L-U-M-A-N-Y");
    expect(spellOut("Čkyně")).toBe("Č-K-Y-N-Ě");
  });
});

describe("rozhodčí", () => {
  it("zpívá se o něm jen po křivdě a nikdy tak silně, aby z toho byla placená nahrávka", () => {
    expect(vymysliChoraly(STAV, 0.5).some((c) => c.kind === "referee")).toBe(false);
    const chant = vymysliChoraly({ ...STAV, refereeGrievance: "Sudí nám v posledním zápase vyloučil hráče." }, 0.5)
      .find((c) => c.kind === "referee");
    expect(chant?.duvod).toBe("Sudí nám v posledním zápase vyloučil hráče.");
    let strength = chant!.sila;
    for (let day = 0; day < 4; day++) strength = silaPo(strength, true);
    expect(strength).toBeLessThan(80);
  });
});

describe("síla", () => {
  it("roste, dokud důvod trvá, a pak rychle padá", () => {
    expect(silaPo(50, true)).toBeGreaterThan(50);
    expect(silaPo(50, false)).toBeLessThan(50);
    expect(silaPo(100, true)).toBe(100);
    expect(silaPo(2, false)).toBe(0);
  });
});
