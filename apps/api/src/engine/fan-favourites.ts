/**
 * Koho má která parta ráda a koho nemůže vystát.
 *
 * Každá parta soudí podle sebe. Kotel chce dříče, co nechá na hřišti kůži —
 * rating ho zajímá až potom. Pamětníci ctí toho, kdo je v klubu nejdéle.
 * Rodiny chtějí slušňáka, kterého můžou dětem ukázat. Štamgasti mají nejradši
 * chlapa, co si po zápase sedne k pípě. A parta z okolí drží svého.
 *
 * Proto tu není jeden žebříček „nejlepší hráč" se čtyřmi popisky, ale čtyři
 * různé váhy nad týmiž vlastnostmi. Kdyby všechny party milovaly toho samého,
 * nemělo by cenu je rozlišovat.
 *
 * Bez DB, aby to šlo testovat.
 */

import type { FanGroupKind } from "./fan-groups";
import { seedFromString } from "../lib/seed";

/** Co o hráči parta ví — všechno už v `players` je, nic se nedopočítává jinde. */
export interface HodnocenyHrac {
  id: string;
  firstName: string;
  lastName: string;
  nickname?: string | null;
  position: string;
  age: number;
  overallRating: number;
  /** 0–100 z `personality`. */
  workRate: number;
  aggression: number;
  discipline: number;
  patriotism: number;
  leadership: number;
  alcohol: number;
  /** Odehrané zápasy za klub — z `experience`. */
  experience: number;
  /** Bydlí v obci klubu? Parta z okolí a pamětníci to řeší. */
  domaci: boolean;
  /** Góly a asistence v sezóně — výkon, který je vidět. */
  goly: number;
  asistence: number;
  /** Kolik zápasů po sobě neodehrál ani minutu. Miláček na lavičce parta neřeší dlouho. */
  zapasuBezMinuty: number;
}

/**
 * Váhy jednotlivých vlastností podle druhu party. Kladná váha = čím víc, tím
 * oblíbenější; záporná = odpuzuje.
 */
type Vahy = Partial<Record<keyof HodnocenyHrac | "mladik" | "veteran", number>>;

const VAHY_OBLIBY: Record<FanGroupKind, Vahy> = {
  // Kotel: kdo se rve o každý míč. Hvězda, co si šetří dres, je jim ukradená.
  kotel: { workRate: 1.0, aggression: 0.7, patriotism: 0.6, goly: 2.2, domaci: 12, overallRating: 0.25, discipline: -0.2 },
  // Štamgasti: chlap od vedle, co dá gól a pak si s nimi dá pivo.
  stamgasti: { goly: 2.5, asistence: 1.2, alcohol: 0.35, leadership: 0.5, domaci: 8, overallRating: 0.3 },
  // Rodiny: slušný kluk, kterého můžou dětem ukázat.
  rodiny: { discipline: 1.1, mladik: 14, goly: 1.4, aggression: -0.8, alcohol: -0.7, overallRating: 0.3 },
  // Pamětníci: kdo tu je nejdéle a je odsud. Výkon až potom.
  pametnici: { experience: 0.5, veteran: 16, patriotism: 1.1, domaci: 14, leadership: 0.6, discipline: 0.4 },
  // Parta z okolí: drží svého, jinak koukají na góly.
  parta_z_okoli: { domaci: 18, goly: 1.8, workRate: 0.6, patriotism: 0.5, overallRating: 0.2 },
};

/** Skóre obliby. Vyšší = oblíbenější; záporné = spíš otloukánek. */
export function skoreObliby(kind: FanGroupKind, h: HodnocenyHrac): number {
  const v = VAHY_OBLIBY[kind] ?? {};
  let s = 0;
  s += (v.workRate ?? 0) * h.workRate / 10;
  s += (v.aggression ?? 0) * h.aggression / 10;
  s += (v.discipline ?? 0) * h.discipline / 10;
  s += (v.patriotism ?? 0) * h.patriotism / 10;
  s += (v.leadership ?? 0) * h.leadership / 10;
  s += (v.alcohol ?? 0) * h.alcohol / 10;
  s += (v.overallRating ?? 0) * h.overallRating / 10;
  s += (v.experience ?? 0) * Math.min(120, h.experience) / 10;
  s += (v.goly ?? 0) * h.goly;
  s += (v.asistence ?? 0) * h.asistence;
  if (h.domaci) s += v.domaci ?? 0;
  if (h.age <= 20) s += v.mladik ?? 0;
  if (h.age >= 32) s += v.veteran ?? 0;

  // Kdo nehraje, na toho se zapomíná — ať je jakkoli šikovný.
  s -= Math.min(6, h.zapasuBezMinuty) * 3;
  return Math.round(s * 10) / 10;
}

export type Stance = "oblibenec" | "otloukanek";

export interface VolbaParty {
  hrac: HodnocenyHrac;
  stance: Stance;
  score: number;
  duvod: string;
}

/**
 * O kolik musí vyzyvatel překonat stávajícího miláčka, aby se vyměnil.
 *
 * Bez tohohle by se oblíbenec měnil po každém zápase podle toho, kdo zrovna dal
 * gól, a „kotel ho miluje" by neznamenalo nic.
 */
export const NASKOK_NA_VYMENU = 8;

/**
 * Kdo je miláček a kdo otloukánek. Vrací `null` pro stranu, na kterou není
 * dost kandidátů — kádr o pěti lidech otloukánka nepotřebuje.
 */
export function vyberOblibence(
  kind: FanGroupKind,
  kadr: readonly HodnocenyHrac[],
  stavajici: { oblibenec?: { playerId: string; score: number }; otloukanek?: { playerId: string; score: number } } = {},
): { oblibenec: VolbaParty | null; otloukanek: VolbaParty | null } {
  if (kadr.length < 6) return { oblibenec: null, otloukanek: null };

  const ohodnocene = kadr
    .map((h) => ({ hrac: h, score: skoreObliby(kind, h) }))
    .sort((a, b) => b.score - a.score);

  const nejlepsi = ohodnocene[0];
  const nejhorsi = ohodnocene[ohodnocene.length - 1];

  // Otloukánek dává smysl jen tam, kde je co vyčítat — když je nejhorší skóre
  // pořád slušné, parta nikoho nebuká.
  const rozptyl = nejlepsi.score - nejhorsi.score;

  const drz = (
    s: Stance,
    vyzyvatel: { hrac: HodnocenyHrac; score: number },
  ): VolbaParty | null => {
    const stary = s === "oblibenec" ? stavajici.oblibenec : stavajici.otloukanek;
    if (stary && stary.playerId !== vyzyvatel.hrac.id) {
      const staryVKadru = ohodnocene.find((o) => o.hrac.id === stary.playerId);
      if (staryVKadru) {
        const naskok = s === "oblibenec"
          ? vyzyvatel.score - staryVKadru.score
          : staryVKadru.score - vyzyvatel.score;
        if (naskok < NASKOK_NA_VYMENU) {
          return { hrac: staryVKadru.hrac, stance: s, score: staryVKadru.score, duvod: duvodVolby(kind, staryVKadru.hrac, s) };
        }
      }
    }
    return { hrac: vyzyvatel.hrac, stance: s, score: vyzyvatel.score, duvod: duvodVolby(kind, vyzyvatel.hrac, s) };
  };

  return {
    oblibenec: drz("oblibenec", nejlepsi),
    otloukanek: rozptyl >= 12 ? drz("otloukanek", nejhorsi) : null,
  };
}

/**
 * Věty, proč zrovna on. Čtou se u party na stránce Fanoušci i na zdi, kde je píše sám fanoušek,
 * proto mluví jen o hráči a nikdy o partě ve třetí osobě („berou ho“, „jim nesedí“).
 * Každá smí tvrdit jen to, co o hráči opravdu platí, podle toho jsou rozdělené.
 */
export const FAVOURITE_REASONS = {
  localHero: [
    "Je odsud a to se počítá dvojnásob.", "Kluk z vesnice, ne z inzerátu.", "Zná tu každý plot i každého psa.",
    "Na zápas chodí pěšky a cestou všechny pozdraví.", "Hraje doma, a je to na něm vidět.", "Vyrostl tady a nezapomněl na to.",
  ],
  kotelWorker: [
    "Nechá tam kůži pokaždé.", "Běhá, i když už to nemá cenu.", "Po zápase ho musí z trávníku odnést.",
    "Prohraný míč bere jako osobní urážku.", "Dres má špinavej dřív než ostatní propocenej.", "Druhou míli běží rychlejc než první.",
  ],
  kotelFighter: [
    "Rve se o každý míč.", "Do souboje jde, i když ví, že to bude bolet.", "Nikomu neuhne, ani většímu.",
    "Když je zle, je první u toho.", "Má srdce a to se natrénovat nedá.", "Hraje, jako by šlo o barák.",
  ],
  regularsScorer: [
    "Dává góly a po zápase se zastaví na jedno.", "Když je potřeba gól, ví, kde má stát.", "Trefí se a nedělá z toho vědu.",
    "Góly dává, řeči nevede.", "Za každý jeho gól už někdo platil rundu.", "Míč do brány a pak na jedno, tak to má být.",
  ],
  regularsNeighbour: [
    "Chlap od vedle, ne hvězda.", "Dá se s ním normálně pokecat.", "Pozdraví, podá ruku a neohrnuje nos.",
    "Nehraje si na nikoho, a to se cení.", "Po prohře přijde a nevymlouvá se.", "S ním by člověk šel i na brigádu.",
  ],
  familiesYoung: [
    "Slušný kluk, děti po něm chtějí podpis.", "Mladej, slušnej a umí poděkovat.", "Kluci z přípravky chtějí být jako on.",
    "Po zápase si s dětmi ještě kopne.", "Pozdraví vždycky jako první.", "Mámy ho dávají za vzor.",
  ],
  familiesGrown: [
    "Nikdy se nepere, děti ho mají rády.", "Vezme malého za ruku a jde s ním na trávník.", "Sprosté slovo od něj člověk neslyší.",
    "Vedle něj můžou stát i ti nejmenší.", "Zamává na tribunu, i když se nedaří.", "Klidnej chlap, takových je málo.",
  ],
  eldersLongServing: [
    "Kolik on už toho za klub odkopal.", "Pamatuje i staré kabiny.", "Zůstal, i když mohl jít jinam.",
    "Věrnost se dnes nenosí, on ji má.", "Bez něj by to tu nebylo ono.", "Tenhle dres už na něm drží sám.",
  ],
  eldersHonest: [
    "Dělá to poctivě, po staru.", "Nahraje dřív, než se začne předvádět.", "Kopačky si čistí sám, to o něčem svědčí.",
    "Hraje jednoduše a s hlavou.", "Takhle se hrávalo dřív.", "Neremcá a dělá, co má.",
  ],
  nearbyFavourite: [
    "Kvůli němu se vyplatí přijet.", "Na něj se dá spolehnout.", "Když má míč, něco se děje.",
    "Dobře se na něj kouká.", "Kvůli němu ta cesta na hřiště rychlejc uteče.", "Stojí za to vstupné sám.",
  ],
} as const satisfies Record<string, readonly string[]>;

export const SCAPEGOAT_REASONS = {
  kotelLazy: [
    "Chodí po hřišti a u toho odpočívá.", "Souboj vidí nejradši zpovzdálí.", "Dres má po zápase čistej, to stačí.",
    "Běhá jen k lavičce, když se střídá.", "Zpátky se vrací až na poločas.", "Za míčem se dívá, místo aby šel.",
  ],
  kotelFlat: [
    "Nedává do toho nic navíc.", "Odehraje si svoje a jede domů.", "Chybí v tom srdce.",
    "Po ztrátě rozhodí rukama a stojí.", "Je tam, ale jako by nebyl.", "Zakřičet na něj nepomáhá, zkoušelo se to.",
  ],
  familiesHothead: [
    "Pořád se s někým hádá a děti to vidí.", "Co po něm zazní, to se doma nedá opakovat.", "S rozhodčím mluví tak, že se zacpávají uši.",
    "Každý zápas samá strkanice.", "Vysvětlujte pak dětem, že se to nedělá.", "Zuří dřív, než se vůbec začne.",
  ],
  familiesDistant: [
    "Dětem ani nezamává.", "O podpis si k němu nikdo nechodí.", "Projde kolem dětí, jako by tam nestály.",
    "Úsměv od něj ještě nikdo neviděl.", "Po zápase zmizí dřív, než děti doběhnou.",
  ],
  eldersOutsider: [
    "Přišel odjinud a chová se jako hvězda.", "Ani neví, po kom se jmenuje hřiště.", "Je tu na návštěvě a hraje podle toho.",
    "Cesty domů zná líp než spoluhráče.", "Klub si plete s autobusovou zastávkou.",
  ],
  eldersLocal: [
    "Je odsud, o to víc to mrzí.", "Jeho táta by takhle nehrál.", "Od místního se čeká víc.",
    "Dřív by za tohle šel čistit kabiny.", "Zapomněl, za koho hraje.",
  ],
  regularsGoalless: [
    "Gól od něj letos ještě nikdo neviděl.", "Bránu trefí leda autem na parkovišti.", "Góly slibuje, zatím zůstalo u slibů.",
    "V hospodě se na jeho první gól už ani nesází.", "Nula gólů a tváří se, že je to v pořádku.",
  ],
  regularsMoody: [
    "Občas se trefí, ale jinak o něm člověk neví.", "Jeden gól a pak týdny ticho.", "U baru ho nepotkáte a na hřišti taky ne.",
    "Umí to, jen se mu nechce, a to je horší.", "Pochválit ho jde, ale málokdy.",
  ],
  nearbyDisliked: [
    "Kvůli němu se nikam jezdit nemusí.", "Jak dostane míč, nastane ticho.", "Tohle se dá vidět i doma a zadarmo.",
    "Každý druhý míč končí v potoce.", "Z auta to vypadalo líp.",
  ],
} as const satisfies Record<string, readonly string[]>;

function reasonPool(kind: FanGroupKind, h: HodnocenyHrac, stance: Stance): readonly string[] {
  if (stance === "oblibenec") {
    if (h.domaci && (kind === "parta_z_okoli" || kind === "pametnici")) return FAVOURITE_REASONS.localHero;
    switch (kind) {
      case "kotel": return h.workRate >= 65 ? FAVOURITE_REASONS.kotelWorker : FAVOURITE_REASONS.kotelFighter;
      case "stamgasti": return h.goly >= 3 ? FAVOURITE_REASONS.regularsScorer : FAVOURITE_REASONS.regularsNeighbour;
      case "rodiny": return h.age <= 20 ? FAVOURITE_REASONS.familiesYoung : FAVOURITE_REASONS.familiesGrown;
      case "pametnici": return h.experience >= 60 ? FAVOURITE_REASONS.eldersLongServing : FAVOURITE_REASONS.eldersHonest;
      default: return FAVOURITE_REASONS.nearbyFavourite;
    }
  }
  switch (kind) {
    case "kotel": return h.workRate < 45 ? SCAPEGOAT_REASONS.kotelLazy : SCAPEGOAT_REASONS.kotelFlat;
    case "rodiny": return h.aggression >= 60 ? SCAPEGOAT_REASONS.familiesHothead : SCAPEGOAT_REASONS.familiesDistant;
    case "pametnici": return h.domaci ? SCAPEGOAT_REASONS.eldersLocal : SCAPEGOAT_REASONS.eldersOutsider;
    case "stamgasti": return h.goly === 0 ? SCAPEGOAT_REASONS.regularsGoalless : SCAPEGOAT_REASONS.regularsMoody;
    default: return SCAPEGOAT_REASONS.nearbyDisliked;
  }
}

/** Proč zrovna on. Podle hráče a party, takže se věta mezi dny sama nemění. */
export function duvodVolby(kind: FanGroupKind, h: HodnocenyHrac, stance: Stance): string {
  const pool = reasonPool(kind, h, stance);
  return pool[seedFromString(`${h.id}|${kind}|${stance}`) % pool.length];
}
