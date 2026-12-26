import { WORK_FALLBACK_EXCUSES } from "./absence-texts";
import { ACCUSED_EXCUSES } from "./absence-texts";
import { describe, expect, it } from "vitest";
import { createRng } from "../generators/rng";
import { generateAbsences, hracProAbsenci, type AbsenceResult, type PlayerForAbsence } from "./absence";

const SQUAD: PlayerForAbsence[] = Array.from({ length: 18 }, (_, i) => ({
  firstName: "Hráč",
  lastName: `Č${i}`,
  age: 22 + (i % 20),
  occupation: i % 3 === 0 ? "Zedník" : i % 3 === 1 ? "Traktorista" : "Účetní",
  discipline: 30 + i * 3,
  patriotism: 50,
  alcohol: 40,
  temper: 45,
  morale: 50,
  stamina: 70,
  injuryProneness: 40,
  commuteKm: i % 12,
}));

/**
 * Absence se pro jeden zápas generují dvakrát — jednou pro SMS hráči, jednou
 * pro simulaci. Když se vstupy rozejdou, hráč dostane omluvenku od někoho,
 * kdo ve skutečnosti nastoupil. Tenhle test je pojistka přesně proti tomu.
 */
describe("determinismus absencí", () => {
  it("stejný seed a stejné options dají identický výsledek", () => {
    const opts = { timing: "match_day" as const, district: "Prachatice", commuteMod: 0.2 };
    expect(generateAbsences(createRng(12345), SQUAD, opts))
      .toEqual(generateAbsences(createRng(12345), SQUAD, opts));
  });

  it("chybějící commuteMod se chová jako nula, ne jako undefined", () => {
    expect(generateAbsences(createRng(777), SQUAD, { timing: "match_day" }))
      .toEqual(generateAbsences(createRng(777), SQUAD, { timing: "match_day", commuteMod: 0 }));
  });

  it("dodávka opravdu ubírá absence z dojíždění", () => {
    // U jednoho seedu se rozdíl projevit nemusí — vliv je malý a musí překlopit
    // práh. Přes stovku seedů ale dodávka absencí nasčítá znatelně míň.
    const celkem = (commuteMod: number) => {
      let n = 0;
      for (let seed = 1; seed <= 200; seed++) {
        n += generateAbsences(createRng(seed), SQUAD, { timing: "match_day", commuteMod }).length;
      }
      return n;
    };
    expect(celkem(0.45)).toBeLessThan(celkem(0));
  });

  it("prázdné options nespadnou a chovají se jako výchozí", () => {
    expect(() => generateAbsences(createRng(1), SQUAD)).not.toThrow();
    expect(generateAbsences(createRng(1), SQUAD)).toEqual(generateAbsences(createRng(1), SQUAD, {}));
  });

  it("dodávka a řidič dohromady nepřekročí strop 0,55", () => {
    // Nad stropem by absence z dojíždění zmizely úplně. Vstup 0,9 se musí
    // chovat stejně jako 0,55, jinak strop neplatí.
    expect(generateAbsences(createRng(4242), SQUAD, { timing: "match_day", commuteMod: 0.9 }))
      .toEqual(generateAbsences(createRng(4242), SQUAD, { timing: "match_day", commuteMod: 0.55 }));
  });
});

describe("hracProAbsenci — jeden převod pro všechna místa", () => {
  const radek = {
    first_name: "Franta", last_name: "Novák", age: 31,
    personality: JSON.stringify({ discipline: 20, patriotism: 30, alcohol: 80, temper: 70, injuryProneness: 60, celebrityType: "legend", celebrityTier: "B" }),
    life_context: JSON.stringify({ occupation: "Zedník", morale: 35, transferUnrest: { level: 55 } }),
    physical: JSON.stringify({ stamina: 64 }),
    commute_km: 7, is_celebrity: 1,
  };

  it("převezme i truc po odmítnutém přestupu", () => {
    // Simulace, náhled sestavy a admin trigger ho dřív nepředávaly, takže hráč
    // s trucem měl v SMS vyšší šanci chybět než ve skutečném zápase.
    expect(hracProAbsenci(radek)).toEqual({
      firstName: "Franta", lastName: "Novák", age: 31, occupation: "Zedník",
      discipline: 20, patriotism: 30, alcohol: 80, temper: 70, morale: 35, stamina: 64,
      injuryProneness: 60, commuteKm: 7, transferUnrest: 55,
      isCelebrity: true, celebrityType: "legend", celebrityTier: "B",
    });
  });

  it("rozbitý JSON nebo chybějící physical dá výchozí hodnoty, ne výjimku", () => {
    const p = hracProAbsenci({ ...radek, personality: "{rozbite", physical: null, life_context: "" });
    expect(p.discipline).toBe(50);
    expect(p.stamina).toBe(50);
    expect(p.transferUnrest).toBe(0);
    expect(p.occupation).toBe("");
  });
});

describe("incident v losu omluvenek", () => {
  const OBVINENY = 5;
  const sObvinenym = SQUAD.map((p, i) => (i === OBVINENY ? { ...p, incident: { druhy: ["obvineny"] } } : p));

  it("bez incidentu je výstup beze změny", () => {
    const sPrazdnym = SQUAD.map((p) => ({ ...p, incident: undefined }));
    for (let seed = 1; seed <= 50; seed++) {
      expect(generateAbsences(createRng(seed), sPrazdnym, { timing: "match_day" }))
        .toEqual(generateAbsences(createRng(seed), SQUAD, { timing: "match_day" }));
    }
  });

  it("jiný druh vlivu než obviněný los nemění", () => {
    const sPachatelem = SQUAD.map((p, i) => (i === OBVINENY ? { ...p, incident: { druhy: ["pachatel"] } } : p));
    for (let seed = 1; seed <= 50; seed++) {
      expect(generateAbsences(createRng(seed), sPachatelem, { timing: "day_before" }))
        .toEqual(generateAbsences(createRng(seed), SQUAD, { timing: "day_before" }));
    }
  });

  it("neprávem obviněný chybí častěji a vymlouvá se na obvinění", () => {
    let predtim = 0;
    let potom = 0;
    const vymluvy: AbsenceResult[] = [];
    for (let seed = 1; seed <= 600; seed++) {
      predtim += generateAbsences(createRng(seed), SQUAD, { timing: "day_before" }).filter((a) => a.playerIndex === OBVINENY).length;
      const jeho = generateAbsences(createRng(seed), sObvinenym, { timing: "day_before" }).filter((a) => a.playerIndex === OBVINENY);
      potom += jeho.length;
      vymluvy.push(...jeho.filter((a) => a.category === "incident"));
    }
    expect(potom).toBeGreaterThan(predtim);
    expect(vymluvy.length).toBeGreaterThan(0);
    for (const v of vymluvy) {
      expect(v.reason).toBe("Po obvinění");
      expect(ACCUSED_EXCUSES.map((e) => e.text)).toContain(v.smsText);
    }
  });

  it("výmluva po obvinění je jen den předem, nikdy v den zápasu", () => {
    for (let seed = 1; seed <= 600; seed++) {
      const vDenZapasu = generateAbsences(createRng(seed), sObvinenym, { timing: "match_day" })
        .filter((a) => a.playerIndex === OBVINENY);
      expect(vDenZapasu.every((a) => a.category !== "incident")).toBe(true);
    }
  });

  it("převod řádku: prázdné druhy nepřidají klíč incident", () => {
    const row = {
      first_name: "Jan", last_name: "Kos", age: 25, commute_km: 0, is_celebrity: 0,
      personality: JSON.stringify({ discipline: 40 }), life_context: "{}", physical: "{}",
    };
    expect(hracProAbsenci(row, [])).toEqual(hracProAbsenci(row));
    expect("incident" in hracProAbsenci(row)).toBe(false);
    expect(hracProAbsenci(row, ["obvineny"]).incident).toEqual({ druhy: ["obvineny"] });
  });
});

describe("životní situace v omluvenkách (spec 17a)", () => {
  const hraci = (druhy?: string[]) => [{
    ...hracProAbsenci({
      first_name: "Jan", last_name: "Dlužník", age: 30,
      personality: JSON.stringify({ discipline: 60, patriotism: 60, alcohol: 40, temper: 40 }),
      life_context: JSON.stringify({ morale: 60, occupation: "Zedník" }),
      physical: JSON.stringify({ stamina: 60 }), commute_km: 0, is_celebrity: 0,
    }, druhy),
  }];

  const kolikChybi = (druhy: string[] | undefined, opts: Parameters<typeof generateAbsences>[2] = {}) => {
    let n = 0;
    for (let s = 1; s <= 400; s++) n += generateAbsences(createRng(s), hraci(druhy), { timing: "any", ...opts }).length;
    return n;
  };

  it("dluhy přidají brigády a vlastní výmluvu", () => {
    expect(kolikChybi(["dluhy"])).toBeGreaterThan(kolikChybi(undefined));
    const texty = new Set<string>();
    for (let s = 1; s <= 400; s++) {
      for (const a of generateAbsences(createRng(s), hraci(["dluhy"]), { timing: "any" })) {
        if (a.reason === "Dluhy") texty.add(a.smsText);
      }
    }
    expect(texty.size).toBeGreaterThanOrEqual(3);
  });

  it("kdo přišel o práci, nevymlouvá se na práci", () => {
    for (let s = 1; s <= 400; s++) {
      for (const a of generateAbsences(createRng(s), hraci(["prisel_o_praci"]), { timing: "any" })) {
        expect(a.category).not.toBe("professional");
      }
    }
  });

  it("bez situace se los nemění", () => {
    const bez = generateAbsences(createRng(42), hraci(undefined), { timing: "any" });
    const sVlivem = generateAbsences(createRng(42), hraci(["pachatel"]), { timing: "any" });
    expect(sVlivem).toEqual(bez);
  });

  it("zabavený řidičák vadí jen venku a jen bez dodávky", () => {
    const doma = kolikChybi(["zabaveny_ridicak"], { isAway: false });
    const venkuBezDodavky = kolikChybi(["zabaveny_ridicak"], { isAway: true });
    const venkuSDodavkou = kolikChybi(["zabaveny_ridicak"], { isAway: true, maDodavku: true });
    expect(venkuBezDodavky).toBeGreaterThan(doma);
    expect(venkuSDodavkou).toBe(doma);
  });
});

describe("výmluvy se v jednom zápase neopakují", () => {
  // Nespolehlivý kádr: skoro každý se omluví, takže by se výmluvy z menších
  // zásobníků (osobní v den zápasu, zdraví) bez hlídání opakovaly.
  const NESPOLEHLIVI: PlayerForAbsence[] = SQUAD.map((p) => ({ ...p, discipline: 0, patriotism: 0, morale: 0, alcohol: 80 }));

  it("v jednom losu nemají dva hráči stejnou SMS", () => {
    for (let seed = 1; seed <= 300; seed++) {
      for (const timing of ["day_before", "match_day"] as const) {
        const texty = generateAbsences(createRng(seed), NESPOLEHLIVI, { timing, district: "Prachatice" }).map((a) => a.smsText);
        expect(new Set(texty).size, `seed ${seed} ${timing}: ${texty.join(" | ")}`).toBe(texty.length);
      }
    }
  });

});

describe("práce u sponzora (F8)", () => {
  const row = (lc: Record<string, unknown>) => ({
    first_name: "Pepa", last_name: "Hasič", age: 30, personality: JSON.stringify({ discipline: 40 }),
    life_context: JSON.stringify({ morale: 50, ...lc }), physical: "{}", commute_km: 0, is_celebrity: 0,
  });

  it("hráč s prací u sponzora chybí u zápasů méně než směnař", () => {
    const shiftWorker = hracProAbsenci(row({ occupation: "Hasič" }));
    const atSponsor = hracProAbsenci(row({
      occupation: "Zedník", sponsorJob: { sponsorId: 1, firm: "Stavby Novák", since: "2026-11-20", previous: "Hasič" },
    }));
    expect(shiftWorker.sponsorJob).toBeUndefined();
    expect(atSponsor.sponsorJob).toBe(true);
    const absences = (p: PlayerForAbsence) => {
      let n = 0;
      for (let seed = 1; seed <= 3000; seed++) n += generateAbsences(createRng(seed), [p], { timing: "match_day" }).length;
      return n;
    };
    expect(absences(atSponsor)).toBeLessThan(absences(shiftWorker));
  });
});

// final3 Chyba 6 (ticky 2. a 4. 12.): v kabině Jitony dvakrát „Musím do práce, nemůžu přijít“.
// Hráč bez povolání dostal vždy tuhle jednu větu. Náhradní věta se vybírá bez losu, takže kdo
// je omluvený, zůstává stejné jako dřív (indexy z kódu před opravou).
describe("výmluva do práce bez povolání", () => {
  const BIG: PlayerForAbsence[] = Array.from({ length: 35 }, (_, i) => ({
    firstName: "Hráč", lastName: `Č${i}`, age: 20 + (i % 18), occupation: i % 4 === 0 ? "Zedník" : "",
    discipline: 5 + (i % 7) * 4, patriotism: 30, alcohol: 30, temper: 50, morale: 40, stamina: 70, injuryProneness: 30, commuteKm: 0,
  }));
  const run = (seed: number) => generateAbsences(createRng(seed), BIG, { timing: "day_before", district: "Prachatice" });

  it("tři hráči bez povolání v jedné kabině: tři různé věty, omluvení stejní", () => {
    const r = run(22);
    expect(r.map((a) => a.playerIndex)).toEqual([9, 23, 31]);
    expect(new Set(r.map((a) => a.smsText)).size).toBe(3);
    for (const a of r) expect(WORK_FALLBACK_EXCUSES).toContain(a.smsText);
  });

  it("los omluvených se nemění", () => {
    expect(run(11).map((a) => a.playerIndex)).toEqual([6, 29]);
    expect(run(44).map((a) => a.playerIndex)).toEqual([2, 9, 11, 17, 27, 30]);
    expect(run(55).map((a) => a.playerIndex)).toEqual([4, 7, 9, 11, 15, 20, 22]);
  });
});
