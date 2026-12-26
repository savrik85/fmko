/**
 * Jak fanoušci berou to, co se kolem klubu děje — katalog a čistá matematika.
 *
 * Každá parta to bere jinak, a v tom je celý vtip: pamětníky urazí přejmenování
 * klubu po sponzorovi, kotel ne. Kotel ocení, že ses v rozhovoru postavil
 * rozhodčímu, pamětníky to zahanbí. Prodej opory vezme jako zradu celý stadion.
 *
 * Bez DB, aby to šlo testovat.
 */

import type { FanGroupKind } from "./fan-groups";

export type ClubEventKind =
  | "prodej_opory" | "prodej_hrace" | "odchod_legendy" | "posila" | "propusteni"
  | "hostovani_pryc" | "navrat_z_hostovani"
  | "zdrazeni_vstupneho" | "zlevneni_vstupneho"
  | "prejmenovani_klubu" | "prejmenovani_stadionu"
  | "vyrazeni_z_poharu" | "postup_v_poharu"
  | "serie_vyher" | "serie_proher"
  | "rozhovor_kritika" | "rozhovor_obhajoba"
  | "vylepseni_kotle"
  | "utek_s_penezi"
  | "hrdina_v_kadru";

/** Jak se parta po události posune. Chybí-li klíč, ta parta to neřeší. */
export interface DopadNaPartu {
  mood: number;
  heat: number;
}

export interface ClubEventDef {
  /** Krátký popis do výpisu „co se dělo". */
  label: string;
  dopad: Partial<Record<FanGroupKind, DopadNaPartu>>;
  /** Která parta se k tomu ozve SMS. Bez klíče nikdo nepíše. */
  pise?: FanGroupKind;
  /**
   * Texty zprávy od vůdce. `{co}` se nahradí detailem z payloadu (jméno hráče,
   * částka), `{klub}` názvem klubu.
   *
   * Stejná pravidla jako u textů výtržností: po `{vudce}` se tu nic neohýbá,
   * protože vůdce je odesílatel, ne podmět ve větě.
   */
  texty?: readonly string[];
  /** Zpráva čeká na odpověď — manažer se může ozvat zpátky. */
  ptaSe?: boolean;
}

/**
 * Síla události 0–1 škáluje dopad. Prodej náhradníka a prodej kapitána
 * nemůže bolet stejně.
 */
export const CLUB_EVENTS: Record<ClubEventKind, ClubEventDef> = {
  prodej_opory: {
    label: "Prodej opory",
    dopad: {
      kotel: { mood: -18, heat: 22 },
      stamgasti: { mood: -12, heat: 14 },
      pametnici: { mood: -10, heat: 8 },
      parta_z_okoli: { mood: -10, heat: 10 },
      rodiny: { mood: -4, heat: 2 },
    },
    pise: "kotel",
    ptaSe: true,
    texty: [
      "Tak {co} je pryč. Můžeš mi vysvětlit, za co máme příště fandit?",
      "Prodals {co}. V kotli se o tom mluví a není to hezký. Co na to řekneš?",
      "{co} byl důvod, proč tam půlka z nás chodila. Tak co teď?",
      "{co} je pryč a mně volá půl kotle. Co jim mám říct?",
      "Jedna otázka: kdo teď? {co} se nedá nahradit slibem.",
      "Koukám, že {co} už u nás nehraje. Aspoň jste nám to mohli říct dřív než noviny. Proč?",
    ],
  },
  prodej_hrace: {
    label: "Odchod hráče",
    dopad: {
      kotel: { mood: -5, heat: 5 },
      stamgasti: { mood: -4, heat: 3 },
    },
  },
  odchod_legendy: {
    label: "Odchod klubové legendy",
    dopad: {
      pametnici: { mood: -22, heat: 20 },
      stamgasti: { mood: -14, heat: 12 },
      kotel: { mood: -12, heat: 10 },
      parta_z_okoli: { mood: -8, heat: 6 },
      rodiny: { mood: -6, heat: 4 },
    },
    pise: "pametnici",
    ptaSe: true,
    texty: [
      "{co} nám odchází. Chodím sem od mládí a tohle je jeden z těch dnů, co si budu pamatovat. Ne v dobrém.",
      "Takže {co} končí. Doufám, že jste mu aspoň poděkovali. My ano.",
      "{co} se loučí. Chtěli bychom mu připravit rozlučku. Pomůže klub, nebo jsme na to sami?",
      "Ještě včera tu byl {co} a dneska už je z něj historka. Jak se s ním klub rozloučí?",
      "{co} končí a na tribuně jsou z toho chlapi naměkko. Co jste mu dali na cestu?",
    ],
  },
  posila: {
    label: "Posila do kádru",
    dopad: {
      kotel: { mood: 12, heat: -6 },
      stamgasti: { mood: 10, heat: -5 },
      rodiny: { mood: 6, heat: -2 },
      parta_z_okoli: { mood: 8, heat: -4 },
      pametnici: { mood: 5, heat: -2 },
    },
    pise: "kotel",
    texty: [
      "{co}! Tak tohle je konečně nákup, za kterej stojí přijít. Chystáme choreo.",
      "Slyšeli jsme o {co}. Kotel bude příště narvanej.",
      "{co} u nás? Beru zpátky polovinu toho, co jsem o vedení řekl.",
      "{co} přišel, takže píšeme nový chorál. Rým se ještě hledá.",
      "Tak {co} je náš. Kotel ho rád pozná, ať se přijde ukázat.",
    ],
  },
  propusteni: {
    label: "Propuštění hráče",
    dopad: {
      kotel: { mood: -4, heat: 4 },
      stamgasti: { mood: -3, heat: 3 },
    },
  },
  hostovani_pryc: {
    label: "Hráč jde na hostování",
    dopad: {
      kotel: { mood: -4, heat: 3 },
      pametnici: { mood: -3, heat: 2 },
    },
  },
  navrat_z_hostovani: {
    label: "Návrat z hostování",
    dopad: {
      kotel: { mood: 4, heat: -2 },
      stamgasti: { mood: 3, heat: -1 },
    },
  },
  zdrazeni_vstupneho: {
    label: "Zdražení vstupného",
    dopad: {
      stamgasti: { mood: -12, heat: 14 },
      rodiny: { mood: -14, heat: 12 },
      kotel: { mood: -8, heat: 10 },
      parta_z_okoli: { mood: -10, heat: 10 },
      pametnici: { mood: -6, heat: 8 },
    },
    pise: "stamgasti",
    ptaSe: true,
    texty: [
      "Viděl jsem novou cenu vstupenky. {co}. To si u nás v hospodě někdo rozmyslí, jestli vůbec půjde.",
      "Zdražils. {co}. Chlapi u výčepu reptají a já jim nemám co říct.",
      "{co}. Hospodský už nabízí přenos z okna. Zadarmo. Muselo to být?",
      "Kluci se mě ptají, za co je to navíc. {co}. Pomoz mi s odpovědí.",
      "{co}. Já přijdu, ale co ti, co berou děti?",
    ],
  },
  zlevneni_vstupneho: {
    label: "Zlevnění vstupného",
    dopad: {
      stamgasti: { mood: 10, heat: -8 },
      rodiny: { mood: 12, heat: -8 },
      kotel: { mood: 6, heat: -5 },
      parta_z_okoli: { mood: 8, heat: -6 },
      pametnici: { mood: 5, heat: -4 },
    },
    pise: "stamgasti",
    texty: [
      "Vstupné dolů. {co}. To se počítá, díky.",
      "Slyšel jsem o nový ceně. {co}. Přijde nás víc, to ti garantuju.",
      "{co}. Štamgasti připili na pokladníka, to se tu ještě nestalo.",
      "Dobrej tah. {co}. Beru i ty, co fotbal nemusej.",
      "{co}. Co ušetříme na vstupu, necháme u stánku, neboj.",
    ],
  },
  prejmenovani_klubu: {
    label: "Přejmenování klubu po sponzorovi",
    dopad: {
      pametnici: { mood: -25, heat: 28 },
      kotel: { mood: -14, heat: 16 },
      stamgasti: { mood: -8, heat: 8 },
      parta_z_okoli: { mood: -5, heat: 4 },
    },
    pise: "pametnici",
    ptaSe: true,
    texty: [
      "Tak už se nejmenujeme, jak jsme se jmenovali celou dobu. {co}. Na plachtě budeme mít pořád to staré jméno, ať děláte, co chcete.",
      "{co}. Chápu, že peníze jsou potřeba. Ale tohle jméno neslo tři generace.",
      "{co}. Celý život říkám jedno jméno a teď se mám učit nové? Proč?",
      "Vnuk mi to přečetl z telefonu a já mu nevěřil. {co}. To už se nedá vrátit?",
      "{co}. Řekni mi, co z toho klub má, ať to můžu chlapům vysvětlit.",
    ],
  },
  prejmenovani_stadionu: {
    label: "Přejmenování stadionu",
    dopad: {
      pametnici: { mood: -12, heat: 14 },
      kotel: { mood: -6, heat: 6 },
    },
    pise: "pametnici",
    texty: [
      "{co}. Pro nás to zůstane pořád naše hřiště.",
      "{co}. Ať si visí na bráně, co chce, já jdu pořád domů.",
      "Všiml jsem si nové cedule. {co}. Zvykat si budu dlouho.",
      "{co}. Doufám, že za to klub aspoň opraví, co je potřeba.",
      "Tak {co}. Dědové by se divili, ale peníze jsou peníze.",
    ],
  },
  vyrazeni_z_poharu: {
    label: "Vyřazení z poháru",
    dopad: {
      kotel: { mood: -14, heat: 8 },
      stamgasti: { mood: -10, heat: 5 },
      parta_z_okoli: { mood: -10, heat: 5 },
      pametnici: { mood: -6, heat: 2 },
      rodiny: { mood: -5, heat: 1 },
    },
  },
  postup_v_poharu: {
    label: "Postup v poháru",
    dopad: {
      kotel: { mood: 15, heat: -8 },
      stamgasti: { mood: 12, heat: -6 },
      parta_z_okoli: { mood: 12, heat: -6 },
      pametnici: { mood: 8, heat: -4 },
      rodiny: { mood: 8, heat: -3 },
    },
    pise: "kotel",
    texty: [
      "Postup! Na další kolo jedeme v plným počtu, sháníme autobus.",
      "Jsme dál! Bubny nabalený, hlasivky na dovolený, jedem znova.",
      "Postup! Kotel chce lístky na další kolo. Všechny.",
      "Tohle bylo krásný. Řekni klukům, že pro ně máme pivo.",
      "Dál! Kreslí se nová plachta, barvu už nikdo nesundá z koberce.",
    ],
  },
  serie_vyher: {
    label: "Série výher",
    dopad: {
      kotel: { mood: 14, heat: -10 },
      stamgasti: { mood: 10, heat: -7 },
      rodiny: { mood: 8, heat: -4 },
      parta_z_okoli: { mood: 10, heat: -6 },
      pametnici: { mood: 8, heat: -5 },
    },
    pise: "kotel",
    texty: [
      "Tohle je jízda. Kotel bude příště narvanej, přines si špunty do uší.",
      "{co}. Kotel hlásí plno a bubeník prosí o náhradní paličky.",
      "{co}! Klukům řekni, že za tohle mají u nás až do konce sezóny pivo.",
      "{co}. Nechceme to zakřiknout, tak jen: díky.",
      "Takhle nás to baví. {co}. Příště přijdou i ti, co jen nadávali.",
    ],
  },
  serie_proher: {
    label: "Série proher",
    dopad: {
      kotel: { mood: -16, heat: 14 },
      stamgasti: { mood: -12, heat: 10 },
      rodiny: { mood: -8, heat: 4 },
      parta_z_okoli: { mood: -12, heat: 9 },
      pametnici: { mood: -8, heat: 5 },
    },
    pise: "kotel",
    ptaSe: true,
    texty: [
      "{co}. V kotli se mluví o tom, že se přestane fandit. Máš pro nás něco?",
      "Takhle už to dál nejde. Co s tím chceš dělat?",
      "{co}. Přijdem i příště, ale chcem vědět, jestli to někdo řeší.",
      "{co}. Půlka kotle chce zůstat doma. Co jim mám říct?",
      "Zpívat se dá i při prohře, ale ne pořád. {co}. Co se s tím bude dělat?",
      "{co}. Nechceme hlavy, chceme odpověď. Kde je chyba?",
    ],
  },
  rozhovor_kritika: {
    label: "Kritika rozhodčího v rozhovoru",
    // Tady se party rozcházejí nejvíc: kotel má radost, že ses postavil,
    // pamětníci se stydí. Přesně o tom to má být.
    dopad: {
      kotel: { mood: 9, heat: -7 },
      parta_z_okoli: { mood: 6, heat: -4 },
      stamgasti: { mood: 4, heat: -2 },
      pametnici: { mood: -7, heat: 5 },
      rodiny: { mood: -4, heat: 2 },
    },
    pise: "kotel",
    texty: [
      "Četl jsem, cos řekl o sudím. Přesně tak. Konečně někdo.",
      "To o tom sudím sedí do puntíku. Kotel stojí za tebou.",
      "Dobře, že ses ozval. Příště si píšťalku aspoň rozmyslí.",
      "Rozhovor visí v hospodě na nástěnce. Větu o sudím máme podtrženou.",
      "Jestli za to přijde pokuta, vybereme se. Ale řekls to správně.",
    ],
  },
  rozhovor_obhajoba: {
    label: "Zastání se rozhodčího",
    dopad: {
      pametnici: { mood: 8, heat: -6 },
      rodiny: { mood: 5, heat: -3 },
      kotel: { mood: -6, heat: 5 },
      parta_z_okoli: { mood: -4, heat: 3 },
    },
    pise: "pametnici",
    texty: [
      "Zastal ses sudího. To se dnes nevidí a já si toho vážím.",
      "Četl jsem, cos řekl o sudím. Slušnost ještě nevymřela, díky.",
      "Pěkný rozhovor. Za mladých let jsme sudímu po zápase nosili pivo. Takhle to má být.",
      "Mladí v kotli reptají, ale já říkám, že ses zachoval jako chlap.",
      "Po dlouhé době jsem četl rozhovor, za který se klub nemusí stydět.",
    ],
  },
  vylepseni_kotle: {
    label: "Vylepšení sektoru kotle",
    dopad: {
      kotel: { mood: 22, heat: -18 },
      parta_z_okoli: { mood: 10, heat: -6 },
    },
    pise: "kotel",
    texty: [
      "Viděli jsme ten novej sektor. Za tohle ti patří dík, bude to peklo.",
      "Nový sektor je parádní. Slibujeme, že ho budem opotřebovávat jen skákáním.",
      "Kluci si byli sáhnout na zábradlí. Drží. Díky.",
      "Za ten sektor má klub u kotle velký plus.",
      "Tak tohle jsme nečekali. Teď je řada na nás, bude to slyšet.",
    ],
  },
  // Horší než prodej opory: klub nepřišel o hráče kvůli nabídce, přišel o hráče i o peníze
  // najednou, a vypadá to, že si toho nikdo nevšiml včas.
  utek_s_penezi: {
    label: "Útěk s penězi",
    dopad: {
      kotel: { mood: -24, heat: 30 },
      stamgasti: { mood: -16, heat: 20 },
      pametnici: { mood: -14, heat: 12 },
      parta_z_okoli: { mood: -14, heat: 14 },
      rodiny: { mood: -6, heat: 4 },
    },
    pise: "kotel",
    ptaSe: true,
    texty: [
      "{co} zmizel i s klubovejma prachama. Tohle už není smůla, tohle je binec.",
      "Slyšeli jsme, že {co} utekl s kasou. Jak se něco takovýho mohlo stát?",
      "{co} je pryč a s ním i peníze klubu. Co s tím teď uděláš?",
      "{co} zmizel a s ním i prachy. V kotli to vře. Kdo na to dohlížel?",
      "Lidi se mě ptají, jestli klub vůbec někdo hlídá. {co} je pryč i s penězi. Co jim mám říct?",
      "{co} si odnesl víc než kopačky. Dostane to klub zpátky?",
    ],
  },
  // Zrcadlo prodej_opory: stejných pět part, stejná síla, jen obráceně. Dobrá zpráva
  // se nikoho neptá na vysvětlení, proto bez ptaSe.
  hrdina_v_kadru: {
    label: "Hrdina v kádru",
    dopad: {
      kotel: { mood: 18, heat: -22 },
      stamgasti: { mood: 12, heat: -14 },
      pametnici: { mood: 10, heat: -8 },
      parta_z_okoli: { mood: 10, heat: -10 },
      rodiny: { mood: 4, heat: -2 },
    },
    pise: "stamgasti",
    texty: [
      "Slyšels, co dokázal {co}? Na takovýho kluka může bejt klub hrdej.",
      "{co} rozproudil řeči po celé hospodě. Tohle dělá jménu klubu víc než výhra.",
      "{co} si dneska zasloužil pivo zadarmo. Klobouk dolů.",
      "{co} je dneska hlavní téma u výčepu. A pro jednou v dobrém.",
      "Takovejch by mělo bejt v mančaftu víc. {co} si zaslouží, aby se o tom vědělo.",
      "{co} dostal u nás v hospodě potlesk vestoje. Tak ať o tom víš.",
    ],
  },
};

export const CLUB_EVENT_KINDS = Object.keys(CLUB_EVENTS) as ClubEventKind[];

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/**
 * Dopad události na jednu partu, zeslabený její povahou a silou události.
 *
 * Vášnivá parta to prožívá víc, loajální parta špatné zprávy tlumí — stejná
 * logika jako u nálady po výsledku, jinak by se ty dvě věci chovaly rozdílně.
 */
export function dopadUdalosti(
  kind: ClubEventKind,
  groupKind: FanGroupKind,
  opts: { severity: number; passion: number; loyalty: number },
): DopadNaPartu {
  const zaklad = CLUB_EVENTS[kind]?.dopad[groupKind];
  if (!zaklad) return { mood: 0, heat: 0 };

  const sila = clamp01(opts.severity);
  const vasen = 0.75 + (Math.max(0, Math.min(100, opts.passion)) / 100) * 0.5;
  // Loajalita tlumí jen to špatné — z dobré zprávy má radost každý stejně.
  const tlumeni = zaklad.mood < 0 ? 1 - Math.max(0, Math.min(100, opts.loyalty)) / 250 : 1;

  return {
    mood: Math.round(zaklad.mood * sila * vasen * tlumeni),
    heat: Math.round(zaklad.heat * sila * vasen * tlumeni),
  };
}

/** Jak silná je událost podle toho, jak dobrý hráč odchází nebo přichází. */
export function silaPodleHrace(rating: number, jeKapitan = false): number {
  const z = Math.max(0, Math.min(100, rating));
  // Náhradník s ratingem 40 skoro nikoho nezajímá, opora se 75 zamává celým stadionem.
  const zaklad = clamp01((z - 35) / 45);
  return clamp01(jeKapitan ? zaklad + 0.25 : zaklad);
}

/** Jak silná je změna ceny vstupného. 20 % a víc už je plná dávka. */
export function silaZmenyCeny(stara: number, nova: number): number {
  if (stara <= 0) return nova > 0 ? 0.5 : 0;
  return clamp01(Math.abs(nova - stara) / stara / 0.2);
}

// ── Odpověď manažera vůdci ───────────────────────────────────────────────────

export type OdpovedPostoj = "uklidnit" | "postavit_se" | "vyhnout_se";

/**
 * Do jaké polohy manažer odpověděl.
 *
 * Lexikálně, bez modelu — stejný přístup jako `classifyRefereeStance`
 * u pozápasových rozhovorů. Model by tu byl drahý a nespolehlivý u dvou vět.
 */
export function klasifikujOdpoved(text: string): OdpovedPostoj {
  const t = text.toLowerCase();
  if (t.trim().length < 8) return "vyhnout_se";

  const smir = ["chápu", "chapu", "omlouv", "promiň", "prominte", "promiňte", "mrzí", "mrzi",
    "rozumím", "rozumim", "máte pravdu", "mate pravdu", "slibuj", "napravím", "napravim",
    "děkuj", "dekuj", "vážím", "vazim", "sejdeme", "poslouchám", "poslroucham", "poslouchám"];
  const tvrde = ["rozhoduju", "rozhoduji", "moje věc", "moje vec", "nebudu", "nemám co", "nemam co",
    "je to tak", "trpět", "trpet", "vyhazov", "zákaz", "zakaz", "koho zajímá", "koho zajima",
    "kdo tady", "vedu to", "hotovo", "konec debaty", "nediskut"];

  const skoreSmir = smir.filter((w) => t.includes(w)).length;
  const skoreTvrde = tvrde.filter((w) => t.includes(w)).length;

  if (skoreSmir > skoreTvrde) return "uklidnit";
  if (skoreTvrde > skoreSmir) return "postavit_se";
  return "vyhnout_se";
}

export interface DopadOdpovedi {
  sentiment: number;
  mood: number;
  heat: number;
  /** Co vůdce odepíše. */
  odpoved: string;
}

/**
 * Jak odpověď dopadne.
 *
 * Není tu „správná" volba. Smířlivost sedí vyjednavači a urazí radikála, tvrdost
 * naopak: kápo respektuje, když si za něčím stojíš. Mlčet je vždycky nejhorší —
 * to je jediné pravidlo, které platí napříč.
 */
export function dopadOdpovedi(
  postoj: OdpovedPostoj,
  opts: { vyjednavani: number; radikalnost: number },
): DopadOdpovedi {
  const ochota = Math.max(0, Math.min(100, opts.vyjednavani)) / 100;
  const radikal = Math.max(0, Math.min(100, opts.radikalnost)) / 100;

  if (postoj === "vyhnout_se") {
    return {
      sentiment: -6,
      mood: -5,
      heat: 6,
      odpoved: "Jasně. Tak nic.",
    };
  }

  if (postoj === "uklidnit") {
    // Vyjednavač to ocení, radikál v tom vidí měkkost.
    const zisk = Math.round(-4 + ochota * 20 - radikal * 8);
    return {
      sentiment: zisk,
      mood: Math.round(zisk * 0.7),
      heat: -Math.round(zisk / 2),
      odpoved: zisk > 0
        ? "Dobře. Beru to a řeknu to klukům."
        : "Hezký slova. My potřebujeme vidět činy.",
    };
  }

  // postavit_se
  const zisk = Math.round(-6 + radikal * 18 - ochota * 6);
  return {
    sentiment: zisk,
    mood: Math.round(zisk * 0.7),
    heat: -Math.round(zisk / 2),
    odpoved: zisk > 0
      ? "Aspoň víme, na čem jsme. To se cení víc než kecy."
      : "Tak takhle ty s náma. Dobře, zapamatujeme si to.",
  };
}
