/**
 * Kontrola chorálu od modelu.
 *
 * Tohle je jediná pojistka mezi modelem a stadionem. Chorál, který projde,
 * visí u klubu měsíce a hráč ho vidí pokaždé, takže se radši zahodí i něco
 * použitelného, než by prošel patvar.
 */
import { describe, it, expect } from "vitest";
import {
  zkontrolujChoral, promptChantEditor, promptChoralu, pickExamples, MAX_DELKA_CHORALU, ZADANI_TEMATU, STAVBA_CHORALU,
} from "./fan-chant-inspirace";

describe("co projde", () => {
  it("obyčejný chorál projde", () => {
    const v = zkontrolujChoral("KOLMAN, KOLMAN, ty jsi náš!");
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.text).toBe("KOLMAN, KOLMAN, ty jsi náš!");
  });

  it("obalení uvozovkami a odrážkou se sloupne", () => {
    for (const raw of ['"Jedeme dál, jedeme dál!"', "- Jedeme dál, jedeme dál!", "„Jedeme dál, jedeme dál!“", "1. Jedeme dál, jedeme dál!"]) {
      const v = zkontrolujChoral(raw);
      expect(v.ok, raw).toBe(true);
      if (v.ok) expect(v.text).toBe("Jedeme dál, jedeme dál!");
    }
  });

  it("dvouřádkový chorál se spojí, komentář za ním se zahodí", () => {
    // Model chorály běžně píše na dva řádky a první pak končí čárkou. Brát
    // jen první řádek zahazovalo 39 z 50 hotových odpovědí jako „useknuté".
    const v = zkontrolujChoral("Kdo neskáče, není náš,\nhej hej!");
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.text).toBe("Kdo neskáče, není náš, hej hej!");

    const s = zkontrolujChoral("\n\nHej, hej, jedem!\nDalší nápad: něco jiného");
    expect(s.ok).toBe(true);
    if (s.ok) expect(s.text).toBe("Hej, hej, jedem!");
  });

  it("chybějící mezera za čárkou se doplní", () => {
    const v = zkontrolujChoral("Hej,hej,Buk!");
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.text).toBe("Hej, hej, Buk!");
  });

  it("příjmení na Č, Š nebo Ž se kontroluje taky", () => {
    // `\\b` v JS je jen ASCII, takže před „Š" žádnou hranici nenajde a tahle
    // příjmení dřív kontrolou propadla bez povšimnutí.
    expect(zkontrolujChoral("Kdo nemá rád Šopeka, ať jde domů!", { jmena: ["Petr Šopek"] }).ok).toBe(false);
    expect(zkontrolujChoral("Dík Černému za ten gól!", { jmena: ["Filip Černý"] }).ok).toBe(false);
    expect(zkontrolujChoral("ŠOPEK, ty jsi náš!", { jmena: ["Petr Šopek"] }).ok).toBe(true);
  });
});

describe("co se zahodí", () => {
  it("prázdná odpověď", () => {
    expect(zkontrolujChoral(null).ok).toBe(false);
    expect(zkontrolujChoral("").ok).toBe(false);
    expect(zkontrolujChoral("   ").ok).toBe(false);
  });

  it("moc krátké a moc dlouhé", () => {
    expect(zkontrolujChoral("Hej").ok).toBe(false);
    expect(zkontrolujChoral("A".repeat(MAX_DELKA_CHORALU + 1)).ok).toBe(false);
  });

  it("model místo chorálu komentuje", () => {
    for (const raw of ["Chorál by mohl znít takto: hej hej", "Návrh: Jedeme dál", "Zde je chorál pro váš klub"]) {
      expect(zkontrolujChoral(raw).ok, raw).toBe(false);
    }
  });

  it("kotel nezpívá tabulku", () => {
    expect(zkontrolujChoral("Máme 42 bodů a jedeme dál!").ok).toBe(false);
  });

  it("opakování projde, litanie ne", () => {
    // Skandované opakování je jádro žánru, čtyři věty jsou v pořádku.
    expect(zkontrolujChoral("Kdo je náš? Dvory! Kdo je náš? Dvory!").ok).toBe(true);
    expect(zkontrolujChoral("Jedem. Jedem. Jedem. A zas. A ještě!").ok).toBe(false);
  });

  it("OHNUTÉ PŘÍJMENÍ neprojde, to je ta nejviditelnější chyba", () => {
    const jmena = ["Jan Kolman"];
    for (const spatne of [
      "Kdo nemá rád Kolmana, ať jde domů!",
      "Dík Kolmanovi za ten gól!",
      "S Kolmanem to zvládneme!",
    ]) {
      expect(zkontrolujChoral(spatne, { jmena }).ok, spatne).toBe(false);
    }
    // První pád projde.
    expect(zkontrolujChoral("KOLMAN, ty jsi náš!", { jmena }).ok).toBe(true);
  });

  it("krátká příjmení kontrolu nerozhodí", () => {
    // „Rod“ + „a“ by chytlo i neškodná slova, proto se pod tři znaky nekontroluje.
    expect(zkontrolujChoral("ROD, ROD, hej hej!", { jmena: ["Petr Rod"] }).ok).toBe(true);
  });
});

describe("zadání pro model", () => {
  it("nese fakta, zadání tématu, pravidla i skutečné motivy s cizími jmény", () => {
    const p = promptChoralu({ tema: "oblibenec", fakta: ["Miláček kotle se jmenuje Jan Kolman."], obec: "Břevnov", seed: 3 });
    expect(p).toContain("Jan Kolman");
    expect(p).toContain("Klub je z obce Břevnov.");
    expect(p).toContain(ZADANI_TEMATU.oblibenec.slice(0, 30));
    expect(p).toContain(STAVBA_CHORALU[0]);
    expect(p).toContain("PRVNÍM PÁDĚ");
    expect(p).toContain("KOLÁŘ");
  });

  it("neskládá patvary z názvu okresu a neprozradí sponzora", () => {
    // „Hraje se na Prachaticeku“ stálo v zadání od začátku a model to opisoval.
    const p = promptChoralu({ tema: "vzdor", fakta: ["Nálada je na dně."], obec: "Čkyně", seed: 1 });
    expect(p).not.toMatch(/ku, mluv/);
    expect(p).not.toMatch(/Klub se jmenuje (?!podle obce)/);
    expect(p).not.toContain("undefined");
  });

  it("každý klub dostane jiné dvě rekvizity, ne celý seznam", () => {
    const motifs = [1, 2, 3, 4, 5, 6].map((seed) =>
      promptChoralu({ tema: "vyhra", fakta: ["Vyhráli jsme."], seed }).match(/Hodí se třeba: ([^.]+)\./)?.[1]);
    expect(new Set(motifs).size).toBeGreaterThanOrEqual(5);
    for (const m of motifs) expect(m?.split(", ")).toHaveLength(2);
  });

  it("řekne, co se v soutěži už zpívá", () => {
    const p = promptChoralu({ tema: "vyhra", fakta: ["Vyhráli jsme."], seed: 1, taken: ["Jedeme dál!"] });
    expect(p).toContain("NESMÍ se to opakovat ani podobat: Jedeme dál!");
  });

  it("téma s jednou větou si ukázky půjčí, ať model pozná rejstřík", () => {
    const p = promptChoralu({ tema: "vybaveni", fakta: ["Chybí střecha."], povinneSlovo: "střechu", seed: 1 });
    expect(p.split("\n").filter((r) => r.startsWith("- ") && r.endsWith("!")).length).toBeGreaterThanOrEqual(6);
  });

  it("korektor dostane text i situaci", () => {
    const p = promptChantEditor("Jedeme dál!", ["Vyhráli jsme."]);
    expect(p).toContain("„Jedeme dál!“");
    expect(p).toContain("Vyhráli jsme.");
  });

  it("každé téma má své zadání", () => {
    for (const t of Object.keys(ZADANI_TEMATU) as Array<keyof typeof ZADANI_TEMATU>) {
      expect(ZADANI_TEMATU[t].length).toBeGreaterThan(20);
    }
  });
});

describe("nedopsaný text", () => {
  it("chorál končící čárkou se zahodí", () => {
    // Přesně tohle model vrátil při stropu 80 tokenů.
    expect(zkontrolujChoral("Hej, hej, Břevnove, my tu budem,").ok).toBe(false);
    expect(zkontrolujChoral("Braníku, my tu budem -").ok).toBe(false);
  });

  it("chorál končící spojkou se zahodí", () => {
    expect(zkontrolujChoral("My tu budem a").ok).toBe(false);
    expect(zkontrolujChoral("My tu budem, ale!").ok).toBe(false);
  });

  it("normální interpunkce projde", () => {
    expect(zkontrolujChoral("My tu budem, hej hej!").ok).toBe(true);
  });
});

describe("model nesmí uhnout od tématu", () => {
  it("stížnost bez té věci se zahodí", () => {
    // Skutečný výstup modelu na zadání „chybí záchody".
    const v = zkontrolujChoral("Hej, Hot Peppers, do toho!", { musiObsahovat: "záchody" });
    expect(v.ok).toBe(false);
    expect(v.ok === false && v.duvod).toContain("záchody");
  });

  it("ohnuté povinné slovo projde, kmen stačí", () => {
    expect(zkontrolujChoral("Chceme víc záchodů, hej hej!", { musiObsahovat: "záchody" }).ok).toBe(true);
    expect(zkontrolujChoral("Hej, Braníku, hej!", { musiObsahovat: "SK Braník" }).ok).toBe(true);
  });

  it("diakritika není podmínka shody", () => {
    expect(zkontrolujChoral("Hej, ZACHODY, hej!", { musiObsahovat: "záchody" }).ok).toBe(true);
  });

  it("víceslovné zadání se hlídá nejdelším slovem", () => {
    expect(zkontrolujChoral("Chceme střechu nad hlavu!", { musiObsahovat: "střechu nad hlavou" }).ok).toBe(true);
    expect(zkontrolujChoral("Hej hej, do toho!", { musiObsahovat: "střechu nad hlavou" }).ok).toBe(false);
  });
});

describe("ukázky", () => {
  const examples = Array.from({ length: 15 }, (_, i) => `v${i}`);

  it("stejný seed dá stejný výběr, jiný seed jiný", () => {
    expect(pickExamples(examples, 7)).toEqual(pickExamples(examples, 7));
    expect(pickExamples(examples, 7)).not.toEqual(pickExamples(examples, 8));
    expect(new Set(pickExamples(examples, -13)).size).toBe(7);
  });

  it("povinné slovo se do zadání dostane", () => {
    const p = promptChoralu({ tema: "vybaveni", fakta: ["Chybí záchody."], povinneSlovo: "záchody", seed: 1 });
    expect(p).toContain("MUSÍ zaznít: záchody");
  });
});

describe("zbytky zadání a useknuté texty", () => {
  it("formátování a anglické úvahy modelu neprojdou", () => {
    // Skutečné texty z produkce, zpívaly se od podzimu do prosince 2026.
    for (const raw of ["Facts allowed:**", "hard times.", "no numbers allowed though", "Formula: jméno třikrát"]) {
      expect(zkontrolujChoral(raw).ok, raw).toBe(false);
    }
  });

  it("chorál bez vykřičníku je useknutý, plachta ho mít nemusí", () => {
    expect(zkontrolujChoral("Vlachovo B", { requireEnding: true }).ok).toBe(false);
    expect(zkontrolujChoral("TADY JSME DOMA").ok).toBe(true);
  });

  it("víceslovná obec se taky nesmí ohnout", () => {
    const nazvyVPrvnimPade = ["Vlachovo Březí"];
    expect(zkontrolujChoral("Jedem z Vlachova Březí!", { nazvyVPrvnimPade }).ok).toBe(false);
    expect(zkontrolujChoral("Vlachovo Březí, hej!", { nazvyVPrvnimPade }).ok).toBe(true);
  });
});

describe("chorál proti soupeři mu nesmí fandit", () => {
  it("povzbuzení směrem k soupeři se zahodí", () => {
    // Skutečný výstup modelu na zadání „proti SK Braník".
    expect(zkontrolujChoral("Hej, SK Braník, do toho!", { tema: "rival" }).ok).toBe(false);
    expect(zkontrolujChoral("SK Braník, jedem!", { tema: "rival" }).ok).toBe(false);
  });

  it("posměch projde", () => {
    expect(zkontrolujChoral("Sbalte si to, Braník, a mažte!", { tema: "rival" }).ok).toBe(true);
  });

  it("u ostatních témat je povzbuzení v pořádku", () => {
    expect(zkontrolujChoral("NOVÁK, do toho!", { tema: "oblibenec" }).ok).toBe(true);
    expect(zkontrolujChoral("Hej, hej, jedem!", { tema: "vyhra" }).ok).toBe(true);
  });
});

describe("nezodpovězená otázka", () => {
  it("chorál končící otazníkem se zahodí", () => {
    // Skutečné výstupy modelu na téma „domov".
    expect(zkontrolujChoral("Spůle, Spůle, kde my jsme?").ok).toBe(false);
    expect(zkontrolujChoral("Tvrzice, kde jsme doma?").ok).toBe(false);
  });

  it("otázka s odpovědí projde", () => {
    expect(zkontrolujChoral("Kdo je náš? Kratušín!").ok).toBe(true);
    expect(zkontrolujChoral("Prachatice? Tady jsme doma: Buk!").ok).toBe(true);
  });
});

describe("názvy obcí jen v prvním pádě", () => {
  it("ohnutá obec se zahodí i když je česky správně", () => {
    // „z Dvorů" je spisovné, ale u méně běžných jmen si model patvar vymyslí
    // a ověřit to nejde, takže se drží první pád jako u šablon.
    const v = zkontrolujChoral("Kdo není z Dvorů, ten s námi není!", { nazvyVPrvnimPade: ["Dvory"] });
    expect(v.ok).toBe(false);
    expect(v.ok === false && v.duvod).toContain("Dvory");
  });

  it("první pád projde", () => {
    expect(zkontrolujChoral("Dvory, Dvory, jedno srdce!", { nazvyVPrvnimPade: ["Dvory"] }).ok).toBe(true);
    expect(zkontrolujChoral("Ó ó ó, Lipovice, ó ó ó!", { nazvyVPrvnimPade: ["Lipovice"] }).ok).toBe(true);
  });

  it("diakritika a velikost písmen nevadí", () => {
    expect(zkontrolujChoral("KRATUŠÍN, do toho!", { nazvyVPrvnimPade: ["Kratušín"] }).ok).toBe(true);
  });

  it("dvouznakový název se nekontroluje, chytal by půlku slovníku", () => {
    expect(zkontrolujChoral("Aš, Aš, jedno srdce!", { nazvyVPrvnimPade: ["Aš"] }).ok).toBe(true);
  });

  it("nesouvisející slovo se stejným začátkem neprojde jako shoda", () => {
    // „Buku" je ohnuté, musí spadnout.
    expect(zkontrolujChoral("Hej, Buku, hej!", { nazvyVPrvnimPade: ["Buk"] }).ok).toBe(false);
    expect(zkontrolujChoral("Hej, Buk, hej!", { nazvyVPrvnimPade: ["Buk"] }).ok).toBe(true);
  });
});

describe("anglicky se v okresním přeboru nezpívá", () => {
  it("anglické heslo se zahodí", () => {
    // Skutečný výstup modelu, dostaly ho rovnou dva kluby.
    const v = zkontrolujChoral("Duplex Břevnov sucks!");
    expect(v.ok).toBe(false);
    expect(v.ok === false && v.duvod).toContain("anglicky");
    expect(zkontrolujChoral("BŘEVNOV FOREVER").ok).toBe(false);
    expect(zkontrolujChoral("WE ARE THE BEST").ok).toBe(false);
  });

  it("zavedené výpůjčky českých kotlů projdou", () => {
    // „ultras", „boys" a „hooligans" jsou v českých kotlích doma.
    expect(zkontrolujChoral("BŘEVNOV BOYS, hej hej!").ok).toBe(true);
    expect(zkontrolujChoral("ULTRAS BŘEVNOV").ok).toBe(true);
  });

  it("česká slova se stejným začátkem to nerozhodí", () => {
    // „lovec" začíná na „love", „nikdy" nemá s „never" nic společného.
    expect(zkontrolujChoral("Náš lovec gólů, hej!").ok).toBe(true);
    expect(zkontrolujChoral("Nikdy se nevzdáme!").ok).toBe(true);
  });
});
