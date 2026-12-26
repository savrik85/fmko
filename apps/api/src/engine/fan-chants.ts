/**
 * Chorály, které si fanoušci vymyslí sami.
 *
 * Chorál není hláška na jedno použití. Vzniká z konkrétního důvodu, zpívá se,
 * dokud ten důvod platí, a pak se na něj zapomene. Proto má sílu, datum vzniku
 * a stav: „zpívá se od podzimu" je něco jiného než „někdo to jednou zakřičel".
 *
 * Tady se rozhoduje, CO se dnes zpívá a proč. Věty jsou v katalogu skutečných motivů
 * (`fan-chant-catalog.ts`), nový text k nim píše model (`fans/fan-chants.ts`).
 *
 * Bez DB, aby to šlo testovat.
 */

import {
  chantOptions, COACH_OUT_CHANTS, COACH_PRAISE_CHANTS, COMPLAINTS, complaintFromReason, DEFIANCE_CHANTS,
  FAVOURITE_CHANTS, HOME_CHANTS, REFEREE_CHANTS, RIVAL_CHANTS, surname, WINNING_CHANTS,
  type ChantFacts, type ChantTemplate, type FavouriteProfile,
} from "./fan-chant-catalog";
import type { FanGroupKind } from "./fan-groups";

/** Na co chorál je. Na jeden druh jeden chorál, jinak by se dělila pozornost. */
export type ChantKind =
  | "domov"
  | "oblibenec" | "rival" | "trener_pro" | "trener_proti" | "vyhra" | "vzdor" | "vybaveni" | "referee";

export interface ChantStav {
  /** Miláček kotle, příjmením. */
  oblibenec: string | null;
  /** Post, váha, věk a povolání miláčka. Bez nich se zpívá jen obecně. */
  favourite?: FavouriteProfile | null;
  /**
   * Nejžhavější rival a teplota. `village` je jeho obec, null když hraje ve stejné obci
   * jako my. `bigger` říká, že je z větší obce.
   */
  rival: { nazev: string; heat: number; village?: string | null; bigger?: boolean } | null;
  trener: string | null;
  /** Běží podpisovka za odvolání trenéra? */
  kampanProtiTreneru: boolean;
  /** Série: kladné výhry po sobě, záporné prohry. */
  serie: number;
  /** Nálada a naštvanost kotle. */
  nalada: number;
  heat: number;
  /** Nejhorší věc na stadionu, na kterou si stěžují. Prázdné = nic nevadí. */
  stiznostNaVybaveni: string | null;
  /** Co nám sudí provedl v posledním zápase, hotovou větou. Null = nic. */
  refereeGrievance?: string | null;
  /** Název klubu do textů. */
  klub: string;
}

export interface NovyChorál {
  kind: ChantKind;
  text: string;
  duvod: string;
  /** Počáteční síla 0–100. Silnější důvod = hlasitější chorál. */
  sila: number;
  /**
   * O kom nebo o čem chorál je, když to v textu zazní: miláček, rival, co chybí
   * na stadionu. Změní-li se, starý chorál se zapomene a vznikne nový i s novou
   * nahrávkou. Bez předmětu (série, vzdor) se mění jen důvod, text zůstává.
   */
  predmet?: string;
}

/**
 * Dá se to jméno vůbec skandovat?
 *
 * Testovací účty mívají trenéra „A A“ a chorál „A JE JEDEN Z NÁS!“ vypadá jako
 * rozbitý text, ne jako vtip. Pod tři znaky se jméno do chorálu nedává.
 */
function skandovatelne(jmeno: string | null): boolean {
  return !!jmeno && surname(jmeno).length >= 3;
}

/** Fakta o klubu ve tvaru, ze kterého katalog vybírá věty. */
export function chantFacts(s: ChantStav): ChantFacts {
  return {
    player: s.oblibenec,
    profile: s.favourite ?? null,
    coach: s.trener,
    rival: s.rival ? (s.rival.village === undefined ? s.rival.nazev : s.rival.village) : null,
    rivalBigger: s.rival?.bigger ?? false,
  };
}

/** Věty z katalogu pro dané téma. Domácí chorál si je bere sám, `ChantStav` o obci neví. */
export function chantTemplates(kind: ChantKind, complaintLabel?: string | null): readonly ChantTemplate[] {
  switch (kind) {
    case "domov": return HOME_CHANTS;
    case "oblibenec": return FAVOURITE_CHANTS;
    case "rival": return RIVAL_CHANTS;
    case "trener_pro": return COACH_PRAISE_CHANTS;
    case "trener_proti": return COACH_OUT_CHANTS;
    case "vyhra": return WINNING_CHANTS;
    case "vzdor": return DEFIANCE_CHANTS;
    case "referee": return REFEREE_CHANTS;
    case "vybaveni": {
      const key = complaintLabel ? complaintFromReason(complaintLabel) : null;
      return key ? COMPLAINTS[key].chants : [];
    }
  }
}

/** Vybere větu podle losu. `rejected` říká, co už v soutěži zní nebo se nehodí. */
export function pickChant(options: readonly string[], roll: number, rejected?: (text: string) => boolean): string | null {
  const free = rejected ? options.filter((o) => !rejected(o)) : options;
  const pool = free.length > 0 ? free : options;
  return pool.length > 0 ? pool[Math.floor(roll * pool.length) % pool.length] : null;
}

/**
 * Co si dnes vymysleli.
 *
 * Vrací všechny chorály, které z dnešního stavu dávají smysl. Volající je
 * porovná s tím, co se už zpívá, a rozdíl založí. Nevrací nic, když se nic
 * neděje: mlčící kotel je taky výsledek.
 */
export function vymysliChoraly(s: ChantStav, roll: number, rejected?: (text: string) => boolean): NovyChorál[] {
  const out: NovyChorál[] = [];
  const facts = chantFacts(s);
  const add = (chant: Omit<NovyChorál, "text">) => {
    const text = pickChant(chantOptions(chantTemplates(chant.kind, s.stiznostNaVybaveni), facts), roll, rejected);
    if (text) out.push({ ...chant, text });
  };

  if (skandovatelne(s.oblibenec)) {
    add({ kind: "oblibenec", duvod: `${s.oblibenec} je miláček kotle.`, sila: 55, predmet: s.oblibenec! });
  }

  if (s.rival && s.rival.heat >= 45) {
    add({
      kind: "rival",
      duvod: `Rivalita s klubem ${s.rival.nazev} je vyhrocená.`,
      sila: Math.min(90, 40 + s.rival.heat / 2),
      predmet: s.rival.nazev,
    });
  }

  if (s.kampanProtiTreneru && skandovatelne(s.trener)) {
    add({ kind: "trener_proti", duvod: "Kotel veřejně volá po odvolání trenéra.", sila: 80 });
  } else if (s.serie >= 3 && skandovatelne(s.trener)) {
    add({ kind: "trener_pro", duvod: `Tým vyhrál ${s.serie} zápasy po sobě.`, sila: 60 });
  }

  if (s.serie >= 2) add({ kind: "vyhra", duvod: `Série ${s.serie} výher.`, sila: 50 });

  // Vzdor přijde, až když je to fakt zlé. Do té doby se remcá, nezpívá.
  if (s.nalada <= 30 || s.heat >= 60) {
    add({
      kind: "vzdor",
      duvod: s.heat >= 60 ? "Kotel je na vedení naštvaný." : "Nálada je na dně, ale chodí dál.",
      sila: 65,
    });
  }

  if (s.stiznostNaVybaveni) {
    add({
      kind: "vybaveni",
      duvod: `Na stadionu jim vadí: ${s.stiznostNaVybaveni}.`,
      sila: 35,
      predmet: s.stiznostNaVybaveni,
    });
  }

  // Sudího řeší kotel pár dní po zápase. Síla je nízko, ať se na to zase zapomene
  // a nedošlo to až na placenou nahrávku.
  if (s.refereeGrievance) add({ kind: "referee", duvod: s.refereeGrievance, sila: 40 });

  return out;
}

/**
 * Nová síla chorálu po herním dni.
 *
 * Když důvod trvá, chorál sílí (zpívá se, lidi se ho učí). Když pomine,
 * rychle slábne a pod prahem se na něj zapomene.
 */
export const PRAH_ZAPOMENUTI = 15;

export function silaPo(sila: number, duvodTrva: boolean): number {
  const nova = duvodTrva ? sila + 4 : sila - 12;
  return Math.max(0, Math.min(100, nova));
}

/** Jak často se zpívá, slovem. */
export function chantSilaWord(sila: number): string {
  if (sila >= 80) return "zpívá celý kotel";
  if (sila >= 55) return "chytlo se to";
  if (sila >= 30) return "občas se ozve";
  return "dozpívává";
}

/** Která parta chorál drží. Kotel skoro vždycky, ostatní se přidají. */
export function kdoZpiva(kind: ChantKind): FanGroupKind[] {
  // Domácí chorál je o obci, ne o klubu, takže ho zvednou i ti, co na fotbal
  // chodí kvůli tomu, že je to doma.
  if (kind === "domov") return ["kotel", "stamgasti", "rodiny", "pametnici", "parta_z_okoli"];
  if (kind === "vybaveni") return ["kotel", "stamgasti", "rodiny"];
  if (kind === "referee") return ["kotel", "stamgasti", "pametnici", "parta_z_okoli"];
  if (kind === "vyhra") return ["kotel", "stamgasti", "parta_z_okoli", "pametnici"];
  return ["kotel", "parta_z_okoli"];
}

/**
 * Stav pro domácí chorál.
 *
 * Na rozdíl od ostatních druhů nevzniká z dění kolem klubu, ale z toho, kde
 * se hraje. Proto vlastní typ a vlastní funkce.
 */
export interface DomovStav {
  obec: string;
  okres: string | null;
  obyvatel: number | null;
  klub: string;
  prezdivkaTymu: string | null;
}

/**
 * Domácí chorál z katalogu.
 *
 * Název obce zůstává v PRVNÍM PÁDĚ. České místní názvy nejde spolehlivě
 * ohnout (Nebahovy → z Nebahov, Břevnov → z Břevnova, Dvory → ze Dvorů),
 * takže jsou věty postavené tak, aby se ohýbat nemusel.
 */
export function domaciChoral(s: DomovStav, roll: number, rejected?: (text: string) => boolean): NovyChorál {
  const options = chantOptions(HOME_CHANTS, { village: s.obec, population: s.obyvatel });
  return {
    kind: "domov",
    // Obec s názvem přes půl řádku nesedí do žádné věty, tak se aspoň vyvolává.
    text: pickChant(options, roll, rejected) ?? `${s.obec}!`,
    duvod: `Domácí chorál. Hraje se v obci ${s.obec}.`,
    // Domácí chorál umí celý stadion od začátku, proto začíná vysoko.
    sila: 70,
  };
}
