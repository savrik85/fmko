import { describe, expect, it } from "vitest";
import { createRng } from "../generators/rng";
import { gameExpiry } from "../lib/game-time";
import { nazevIncidentu } from "./katalog";
import { PROBLEMOVY, hrac, stavKlubu } from "./testovaci-stav";
import type { NavrhIncidentu, NavrhStopy } from "./typy";
import {
  BEZ_ZNALOSTI, HLAVICKA_ZNALOSTI, blokZnalosti, deniesOffence, lootLine, radekDoPromptu, radekZnalosti, vyberZnalosti, znalostiIncidentu,
  type RadekZnalostiDb,
} from "./znalosti";

const DNES = "2026-09-16T16:00:00.000Z";
const SVEDEK = hrac({ id: "s", jmeno: "Jan Svědek" });
const KAMARAD = hrac({ id: "k", jmeno: "Karel Kamarád" });

const NAVRH: NavrhIncidentu = {
  kind: "vloupani_sklad", category: "kradez", status: "otevreny", severity: 1,
  culpritType: "hrac", culpritPlayerId: "p", culpritRevealed: false,
  ztraty: [{ typ: "vybaveni", kategorie: "jerseys", uroven: 2, stav: 70, urovniDolu: 2 }],
  text: "Ze skladu zmizelo vybavení: Dresy.",
};

function stopa(over: Partial<NavrhStopy>): NavrhStopy {
  return { zdroj: "svedek", ukazujeNa: "p", podezreli: null, drzitel: "s", sila: 2, bonusPolicie: 0.1, text: "Stopa.", nalezena: false, ...over };
}

describe("kdo co ví při vzniku incidentu", () => {
  const stav = stavKlubu({ kadr: [PROBLEMOVY, SVEDEK, KAMARAD], gameDate: DNES });

  it("celý kádr zná veřejný text na 14 dní, pachatel pravdu na 60", () => {
    const z = znalostiIncidentu(stav, NAVRH, [], createRng(1));
    expect(z.filter((r) => r.role === "kadr").map((r) => r.playerId)).toEqual(["p", "s", "k"]);
    expect(z.find((r) => r.role === "kadr")).toMatchObject({ fact: NAVRH.text, until: gameExpiry(DNES, 14) });
    const pachatel = z.find((r) => r.role === "pachatel");
    expect(pachatel).toMatchObject({ playerId: "p", until: gameExpiry(DNES, 60) });
    expect(pachatel?.fact).toContain(nazevIncidentu("vloupani_sklad"));
  });

  it("závažný incident si kádr pamatuje 45 dní", () => {
    const z = znalostiIncidentu(stav, { ...NAVRH, severity: 3 }, [], createRng(1));
    expect(z.find((r) => r.role === "kadr")?.until).toBe(gameExpiry(DNES, 45));
  });

  it("svědek, kamarád a rival podle stop, s ochotou podle role", () => {
    const z = znalostiIncidentu(stav, NAVRH, [
      stopa({ zdroj: "svedek", drzitel: "s" }),
      stopa({ zdroj: "kamarad", drzitel: "k" }),
      stopa({ zdroj: "rival", drzitel: "s" }),
    ], createRng(1));
    const svedek = z.find((r) => r.role === "svedek");
    expect(svedek).toMatchObject({ playerId: "s", until: DNES });
    expect(svedek?.fact).toContain("Pepa Průšvih");
    expect(svedek?.ochota).toBeGreaterThanOrEqual(40);
    expect(svedek?.ochota).toBeLessThanOrEqual(70);
    const kamarad = z.find((r) => r.role === "kamarad");
    expect(kamarad?.ochota).toBeGreaterThanOrEqual(10);
    expect(kamarad?.ochota).toBeLessThanOrEqual(25);
    const rival = z.find((r) => r.role === "rival");
    expect(rival?.playerId).toBe("s");
    expect(rival?.ochota).toBeGreaterThanOrEqual(60);
  });

  it("dvě stopy stejného držitele a zdroje dají jednu znalost", () => {
    const z = znalostiIncidentu(stav, NAVRH, [stopa({}), stopa({})], createRng(1));
    expect(z.filter((r) => r.role === "svedek")).toHaveLength(1);
  });

  it("stopy bez držitele znalost nedávají, cizí pachatel jen kádr", () => {
    expect(znalostiIncidentu(stav, NAVRH, [stopa({ zdroj: "kamera", drzitel: null, nalezena: true })], createRng(1)).map((r) => r.role))
      .toEqual(["kadr", "kadr", "kadr", "pachatel"]);
    expect(znalostiIncidentu(stav, { ...NAVRH, culpritType: "cizi", culpritPlayerId: null }, [], createRng(1)).map((r) => r.role))
      .toEqual(["kadr", "kadr", "kadr"]);
  });

  it("u životní situace ví kádr veřejný text a dotčený hráč o sobě", () => {
    const situace: NavrhIncidentu = {
      kind: "rozvod", category: "zivotni", status: "probiha", severity: 1,
      culpritType: "nikdo", culpritPlayerId: null, culpritRevealed: false,
      subjectPlayerId: "s", dniTrvani: 28, ztraty: [], text: "Jan Svědek se rozvádí a spí zatím v kabině.",
    };
    const z = znalostiIncidentu(stav, situace, [], createRng(1));
    expect(z.filter((r) => r.role === "kadr")).toHaveLength(3);
    expect(z.find((r) => r.role === "kadr")?.fact).toBe(situace.text);
    const vlastni = z.find((r) => r.role === "pachatel");
    expect(vlastni).toMatchObject({ playerId: "s", until: gameExpiry(DNES, 28) });
    // Vlastní znalost je o hráči samotném, v první osobě a bez cizí věty o něm ve třetí osobě.
    expect(vlastni?.fact).toBe("Tohle se teď děje tobě: Rozvod.");
    expect(vlastni?.fact).not.toContain("Jan Svědek");
    expect(vlastni?.fact).not.toBe(situace.text);
    expect(vlastni?.fact).not.toMatch(/\.\./);
  });
});

function radekDb(over: Partial<RadekZnalostiDb> = {}): RadekZnalostiDb {
  return {
    incident_id: "inc-1", role: "kadr", fact: "Ze skladu zmizelo vybavení: Dresy.", interrogation: null,
    kind: "vloupani_sklad", category: "kradez", severity: 1, game_date: "2026-09-13T16:00:00.000Z", status: "otevreny",
    resolution: null, culprit_revealed: 0, culprit_player_id: "p", pachatel_jmeno: null, pachatel_prijmeni: null,
    ...over,
  };
}

const radek = (over: Partial<RadekZnalostiDb> = {}, hracId = "s") => radekZnalosti(radekDb(over), hracId, DNES);
const ODHALENY = { culprit_revealed: 1, pachatel_jmeno: "Pepa", pachatel_prijmeni: "Průšvih" };

describe("řádek znalosti z DB", () => {
  it("neodhaleného pachatele nepozná, ani když dotaz vrátí jméno", () => {
    expect(radek({ pachatel_jmeno: "Pepa", pachatel_prijmeni: "Průšvih" }).pachatel).toBeNull();
  });

  it("odhalený pachatel se jmenuje a sám o sobě ví, že je to on", () => {
    expect(radek(ODHALENY).pachatel).toBe("Pepa Průšvih");
    expect(radek(ODHALENY, "p").pachatelJeOn).toBe(true);
    expect(radek(ODHALENY, "s").pachatelJeOn).toBe(false);
  });

  it("počítá herní dny od incidentu", () => {
    expect(radek().predDny).toBe(3);
  });
});

describe("výběr znalostí do promptu", () => {
  it("tajná role mimo téma se do promptu nedostane", () => {
    const radky = [radek(), radek({ role: "svedek", fact: "Viděl jsi hráče: Pepa Průšvih." })];
    expect(vyberZnalosti(radky, null).map((r) => r.role)).toEqual(["kadr"]);
    expect(vyberZnalosti(radky, "jiny-incident").map((r) => r.role)).toEqual(["kadr"]);
    expect(vyberZnalosti(radky, "inc-1").map((r) => r.role)).toEqual(["kadr", "svedek"]);
  });

  it("neprávem obviněný si křivdu nese i mimo téma", () => {
    expect(vyberZnalosti([radek({ role: "obvineny" })], null)).toHaveLength(1);
  });

  it("nejvýš tři incidenty, téma první, pak závažnost", () => {
    const radky = ["a", "b", "c", "d"].map((id, n) => radek({ incident_id: id, severity: n + 1 }));
    expect(vyberZnalosti(radky, "a").map((r) => r.incidentId)).toEqual(["a", "d", "c"]);
  });
});

describe("odhalený pachatel a vlastní průšvih mimo téma", () => {
  // Petr Hrdlička (prod 21. 11.): krádež dresů se provalila 5. 11., veřejná znalost
  // kádru vypršela po 14 dnech a do promptu šlo „o žádné krádeži nevíš“, takže zapřel.
  const OWN_OFFENCE = {
    role: "pachatel" as const, fact: "Tohle jsi udělal ty: Vloupání do skladu.",
    status: "uzavreny", resolution: "srazka", ...ODHALENY,
  };

  it("odhalený pachatel nese vlastní průšvih i v hovoru o něčem jiném", () => {
    const selected = vyberZnalosti([radek(OWN_OFFENCE, "p")], null);
    expect(selected.map((r) => r.role)).toEqual(["pachatel"]);
    const block = blokZnalosti(selected);
    expect(block).not.toBe(BEZ_ZNALOSTI);
    expect(block).not.toContain("nic nevíš");
    expect(block).toContain("Tohle jsi udělal ty: Vloupání do skladu.");
    expect(block).toContain("Přišlo se na to, že jsi to byl ty.");
    expect(block).toContain("Trenér ti strhává peníze ze mzdy.");
    expect(block).toContain("nezapírej");
  });

  it("kdo se trenérovi přiznal při výslechu, nezapírá, i když incident nebyl označený jako odhalený", () => {
    const selected = vyberZnalosti([radek({ ...OWN_OFFENCE, culprit_revealed: 0, interrogation: "priznal" }, "p")], "other-incident");
    expect(selected).toHaveLength(1);
    expect(blokZnalosti(selected)).toContain("Trenérovi ses k tomu přiznal.");
    expect(blokZnalosti(selected)).toContain("nezapírej");
  });

  it("neodhalený pachatel mimo téma dál nic neprozradí", () => {
    expect(vyberZnalosti([radek({ ...OWN_OFFENCE, culprit_revealed: 0 }, "p")], null)).toEqual([]);
    expect(vyberZnalosti([radek({ ...OWN_OFFENCE, culprit_revealed: 0, interrogation: "zapira" }, "p")], null)).toEqual([]);
  });

  it("hrozba z hospody a životní situace zůstávají jen k tématu", () => {
    expect(vyberZnalosti([radek({ role: "pachatel", status: "hrozi" }, "p")], null)).toEqual([]);
    expect(vyberZnalosti([radek({ role: "pachatel", category: "zivotni", status: "probiha", culprit_revealed: 1 }, "p")], null)).toEqual([]);
  });

  it("vlastní odhalený průšvih má přednost před cizími závažnějšími, strop tří incidentů platí", () => {
    const others = ["a", "b", "c"].map((id) => radek({ incident_id: id, severity: 3 }, "p"));
    const own = radek({ ...OWN_OFFENCE, incident_id: "own", severity: 1 }, "p");
    const selected = vyberZnalosti([...others, own], null);
    expect(new Set(selected.map((r) => r.incidentId)).size).toBe(3);
    expect(selected[0].incidentId).toBe("own");
    // Téma hovoru je pořád první.
    expect(vyberZnalosti([...others, own], "b")[0].incidentId).toBe("b");
  });

  it("s veřejnou znalostí téhož incidentu jsou v promptu obě řádky, pachatelova s pokynem", () => {
    const selected = vyberZnalosti([radek({ ...ODHALENY, status: "uzavreny", resolution: "pokuta" }, "p"), radek({ ...OWN_OFFENCE, resolution: "pokuta" }, "p")], null);
    expect(selected.map((r) => r.role)).toEqual(["kadr", "pachatel"]);
  });

  it("Hrdlička (Kávoviny, E2E 22. 11.): dřív zapíral, teď ví, že to už neplatí, a ví, co vzal", () => {
    const loss = JSON.stringify([{ typ: "vybaveni", kategorie: "jerseys", uroven: 2, stav: 70, urovniDolu: 2 }]);
    const denied = radekDoPromptu({ ...radek({ ...OWN_OFFENCE, loss }, "p"), deniedBefore: true });
    expect(denied).toContain("Vzal jsi: dresy.");
    expect(denied).toContain("Dřív jsi to trenérovi zapíral, to už neplatí: přiznej, že jsi lhal.");
    // Bez zjištěného zapírání pokyn počítá i s tím, co hra v SMS nepoznala.
    const fresh = radekDoPromptu(radek({ ...OWN_OFFENCE, loss }, "p"));
    expect(fresh).toContain("Jestli jsi to trenérovi dřív zapíral, to už neplatí");
    expect(fresh).not.toContain("Dřív jsi to trenérovi zapíral,");
  });

  it("co vzal: hotovost i poháry z vitríny, u poškození nic", () => {
    const cash = JSON.stringify([{ typ: "penize", castka: 31696 }]);
    expect(radekDoPromptu(radek({ ...OWN_OFFENCE, kind: "kasa", loss: cash }, "p"))).toContain(`Vzal jsi: ${(31696).toLocaleString("cs-CZ")} Kč.`);
    const trophies = JSON.stringify([{ typ: "vybaveni", kategorie: "trophy_case", uroven: 2, stav: 80, urovniDolu: 1 }]);
    expect(radekDoPromptu(radek({ ...OWN_OFFENCE, kind: "vitrina", loss: trophies }, "p"))).toContain("Vzal jsi: poháry z vitríny.");
    const broken = JSON.stringify([{ typ: "stadion", zarizeni: "showers", urovni: 1 }]);
    expect(radekDoPromptu(radek({ ...OWN_OFFENCE, category: "poskozeni", kind: "sprchy", loss: broken }, "p"))).not.toContain("Vzal jsi");
  });

  it("zapírání poznáme z jeho SMS", () => {
    for (const t of ["trenere nic sem neukradl diky za vse 🍺", "Jaký dresy proboha… Nic jsem neukradl", "v životě bych dresy nevzal", "Ne, trenére, nebyl jsem to."]) {
      expect(deniesOffence(t), t).toBe(true);
    }
    for (const t of ["Trenére, jo, vzal. Promiň, bylo to blbý...", "Přijdu na trénink.", "Nevím, kdy je zápas."]) {
      expect(deniesOffence(t), t).toBe(false);
    }
  });

  it("vrácený lup a zaplacená škoda mají v promptu výsledek", () => {
    expect(radekDoPromptu(radek({ ...OWN_OFFENCE, resolution: "vratil" }, "p"))).toContain("Lup jsi vrátil.");
    expect(radekDoPromptu(radek({ ...ODHALENY, status: "uzavreny", resolution: "nahradil" }))).toContain("Škodu zaplatil ze svého.");
  });
});

describe("block znalostí v promptu", () => {
  it("nenačtené znalosti nepřidají nic, prázdné řeknou, že nic neví", () => {
    expect(blokZnalosti(undefined)).toBe("");
    expect(blokZnalosti([])).toBe(BEZ_ZNALOSTI);
    expect(BEZ_ZNALOSTI).toContain("nikoho neobviňuj");
  });

  it("veřejný řádek: co se stalo, kdy a že se neví kdo", () => {
    const block = blokZnalosti([radek()]);
    expect(block.startsWith(HLAVICKA_ZNALOSTI)).toBe(true);
    expect(block).toContain("Ze skladu zmizelo vybavení: Dresy. Stalo se to před 3 dny. Kdo to byl, se v klubu neví.");
  });

  it("odhalený pachatel: ostatní vědí kdo, on ví, že na to přišli, a jak to dopadlo", () => {
    const uzavreny = { ...ODHALENY, status: "uzavreny", resolution: "pokuta" };
    expect(radekDoPromptu(radek(uzavreny))).toContain("Udělal to Pepa Průšvih. Trenér mu dal pokutu.");
    expect(radekDoPromptu(radek(uzavreny, "p"))).toContain("Přišlo se na to, že jsi to byl ty. Trenér ti dal pokutu.");
  });

  it("šetření policie je v řádku", () => {
    expect(radekDoPromptu(radek({ status: "policie" }))).toContain("Vyšetřuje to policie.");
  });

  it("pokyn podle uloženého výsledku výslechu", () => {
    expect(radekDoPromptu(radek({ role: "svedek", interrogation: "prozradil" }))).toContain("POKYN: Trenérovi to řekni.");
    expect(radekDoPromptu(radek({ role: "kamarad", interrogation: "kryje" }))).toContain("jméno trenérovi neřekni");
    expect(radekDoPromptu(radek({ role: "svedek", interrogation: null }))).toContain("jméno trenérovi neřekni");
    expect(radekDoPromptu(radek({ role: "pachatel", interrogation: null }, "p"))).toContain("POKYN: Zapírej");
    // Přiznání při výslechu: hráč už nezapírá (dřív „Přiznej se trenérovi“, teď i mimo téma).
    expect(radekDoPromptu(radek({ role: "pachatel", interrogation: "priznal" }, "p"))).toContain("přiznej to a nevykrucuj se");
    expect(radekDoPromptu(radek({ role: "pachatel", culprit_revealed: 1 }, "p"))).toContain("nezapírej");
  });

  it("v bloku není dlouhá pomlčka", () => {
    const vse = blokZnalosti([
      radek(), radek({ role: "svedek" }), radek({ role: "pachatel" }), radek({ status: "uzavreny", resolution: "nevyreseno" }),
    ]);
    expect(vse).not.toContain("—");
  });

  it("hrozba z hospody: hráč to zlehčuje a může slíbit, že nic neudělá", () => {
    const r = radekDoPromptu(radek({ role: "pachatel", status: "hrozi", fact: "V hospodě jsi opilý vykládal, že provedeš tohle: Poháry z vitríny." }, "p"));
    expect(r).toContain("Poháry z vitríny");
    expect(r).toContain("slib, že nic neuděláš");
    expect(r).not.toContain("Zapírej");
  });

  it("řeči, ze kterých nic nebylo: bez „kdo to byl, se neví“", () => {
    const r = radekDoPromptu(radek({ status: "uzavreny", resolution: "nestalo_se", fact: "Franta Novák v hospodě kecal, ale nic neudělal." }));
    expect(r).toContain("Nakonec z toho nic nebylo.");
    expect(r).not.toContain("Kdo to byl");
  });

  it("drb z cizího klubu: co, kdy a jméno odhaleného, bez výsledku", () => {
    const zaklad = { role: "drb" as const, fact: "V hospodě jsi slyšel drb, klub TJ Dvory má průšvih: Vloupání do skladu." };
    const neodhaleny = radekDoPromptu(radek({ ...zaklad, status: "uzavreny", resolution: "pokuta" }));
    expect(neodhaleny).toBe(`- ${zaklad.fact} Stalo se to před 3 dny.`);
    expect(radekDoPromptu(radek({ ...zaklad, ...ODHALENY }))).toContain("Udělal to Pepa Průšvih.");
  });
});

describe("lup po uzavřené krádeži (Turek a poháry, 23.–24. 10.)", () => {
  it("zůstal u pachatele: ví to a sám vrácení neslibuje", () => {
    const line = lootLine({ kategorie: "kradez", stav: "uzavreny", vysledek: "srazka", recovered: false });
    expect(line).toContain("máš pořád u sebe");
    // Model pokyn „sám od sebe neslibuj“ přehlížel (Procházka, E2E 22. 11.): teď výslovně a s dopadem.
    expect(line).toContain("Vrácení trenérovi sám nenabízej ani neslibuj, dokud tě o to výslovně nepožádá.");
    expect(line).toContain("Co mu slíbíš, hra zapíše a bere vážně.");
  });

  it("vrátil ho později, nebo se incident vyřešil jinak: nic nebo „vrátil jsi“", () => {
    expect(lootLine({ kategorie: "kradez", stav: "uzavreny", vysledek: "srazka", recovered: true })).toContain("jsi pak klubu vrátil");
    expect(lootLine({ kategorie: "kradez", stav: "uzavreny", vysledek: "vratil", recovered: true })).toBe("");
    expect(lootLine({ kategorie: "kradez", stav: "otevreny", vysledek: null, recovered: false })).toBe("");
    expect(lootLine({ kategorie: "poskozeni", stav: "uzavreny", vysledek: "pokuta", recovered: false })).toBe("");
    // Předal ho policii nebo vyhodil: vrácení hra nezapíše, prompt ho nenabízí.
    expect(lootLine({ kategorie: "kradez", stav: "uzavreny", vysledek: "policie", recovered: false })).toBe("");
    expect(lootLine({ kategorie: "kradez", stav: "uzavreny", vysledek: "vyhodit", recovered: false })).toBe("");
  });

  it("jde do řádku pachatele i se srážkou", () => {
    const db: RadekZnalostiDb = {
      incident_id: "vit", role: "pachatel", fact: "Vybral jsi vitrínu s poháry.", interrogation: null, kind: "vitrina", category: "kradez",
      severity: 2, game_date: "2026-10-23T16:00:00.000Z", status: "uzavreny", resolution: "srazka", culprit_revealed: 1,
      culprit_player_id: "turek", recovered: 0, pachatel_jmeno: "Radek", pachatel_prijmeni: "Turek",
    };
    const line = radekDoPromptu(radekZnalosti(db, "turek", "2026-10-24T16:00:00.000Z"));
    expect(line).toContain("Trenér ti strhává peníze ze mzdy. Co jsi vzal, máš pořád u sebe");
  });
});

describe("svědci cizího pachatele a účastníci pařby (Kávoviny 11/2026)", () => {
  const state = stavKlubu({ kadr: [PROBLEMOVY, SVEDEK, KAMARAD], gameDate: DNES });
  const VANDAL: NavrhIncidentu = {
    kind: "vandal", category: "poskozeni", status: "otevreny", severity: 1,
    culpritType: "cizi", culpritPlayerId: null, culpritRevealed: false,
    ztraty: [{ typ: "travnik", pred: 80, po: 50 }], text: "Někdo v noci dělal na hřišti hodiny autem.",
  };

  it("svědek z hospody ví, co viděl, jméno nezná; ostatní mají jen veřejný text", () => {
    const known = znalostiIncidentu(state, VANDAL, [stopa({ ukazujeNa: null, drzitel: "s", sila: 1 })], createRng(1));
    const witness = known.find((r) => r.role === "svedek");
    expect(witness?.playerId).toBe("s");
    expect(witness?.fact).toMatch(/cizí/);
    expect(witness?.fact).not.toContain("Pepa");
    expect(witness?.ochota).toBeGreaterThanOrEqual(60);
    expect(known.filter((r) => r.role !== "kadr")).toHaveLength(1);
  });

  it("svědek si pamatuje totéž, co říká stopa (auto, dva chlapi, nebo hlasy)", () => {
    const clue = stopa({ ukazujeNa: null, drzitel: "s", sila: 1, text: "Jan Svědek cestou z hospody zahlédl na hřišti dva cizí chlapy. Nikoho z nich nepoznal." });
    for (let seed = 1; seed <= 20; seed++) {
      const witness = znalostiIncidentu(state, VANDAL, [clue], createRng(seed)).find((r) => r.role === "svedek");
      expect(witness?.fact).toContain("dva cizí chlapy");
    }
  });

  it("účastník oslavy ví, že u toho v kabině byl, a zná pachatele", () => {
    const drinker = hrac({ id: "s", jmeno: "Jan Svědek", alkohol: 80 });
    const partyState = stavKlubu({ kadr: [PROBLEMOVY, drinker, KAMARAD], gameDate: DNES, hospodaVcera: ["p", "s"] });
    const known = znalostiIncidentu(partyState, { ...NAVRH, kind: "oslava_v_kabine", category: "poskozeni", ztraty: [] }, [stopa({})], createRng(1));
    const witness = known.find((r) => r.role === "svedek");
    expect(witness?.fact).toMatch(/kabin/);
    expect(witness?.fact).toContain("Pepa Průšvih");
  });

  it("pokyn: svědek cizího nikoho z kádru neobviňuje a po prozrazení řekne, co viděl", () => {
    const strangerRow = { role: "svedek" as const, culprit_type: "cizi", culprit_player_id: null };
    expect(radekDoPromptu(radek({ ...strangerRow, interrogation: "prozradil" }))).toContain("Trenérovi řekni, co jsi viděl. Jméno neznáš");
    expect(radekDoPromptu(radek({ ...strangerRow, interrogation: "kryje" }))).toContain("nic určitého nevíš");
    // Svědek hráče-pachatele dostává pořád původní pokyn.
    expect(radekDoPromptu(radek({ role: "svedek", interrogation: "prozradil" }))).toContain("POKYN: Trenérovi to řekni.");
  });
});
