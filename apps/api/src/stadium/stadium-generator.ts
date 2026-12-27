/**
 * Generátor stadionu — počáteční stav dle velikosti obce.
 * Menší obec = horší zázemí, větší město = lepší facilities.
 */

import {
  STAND_SIDES, STAND_SIDE_LABELS, standSideCosts, standSideGain,
  hasStandSides, readStandLevels, legacyStandsToSides, standsCapacity, standsMaxLevel,
} from "./stands-model";

export interface StadiumConfig {
  capacity: number;
  pitchCondition: number;
  pitchType: "natural" | "hybrid" | "artificial";
  changingRooms: number;
  showers: number;
  refreshments: number;
  lighting: number;
  stands: number;
  parking: number;
  fence: number;
}

/**
 * Základní kapacita hřiště — stejná pro všechny, ať klub stojí kdekoli.
 *
 * Dřív ji určovala velikost obce (80 na samotě až 1200 ve městě). Znamenalo to,
 * že dva kluby se stejně postavenými tribunami měly jinou kapacitu jen podle
 * adresy, a protože se strop v okresním přeboru běžně vyprodá, šel ten rozdíl
 * rovnou do tržeb — a nedal se dohnat, protože upgrady stojí všechny stejně.
 * Kapacita je teď funkce postaveného stadionu, ne místa na mapě.
 *
 * 150 je holé hřiště bez tribuny — lidi stojí kolem plotu. Nízký základ je
 * schválně: při 250 přidala malá tribuna sotva čtvrtinu a stavba nebyla znát,
 * ačkoli na stadionu je vidět na první pohled.
 */
const ZAKLADNI_KAPACITA = 150;

/**
 * Trávník nového klubu, všude stejný. Dřív začínal podle velikosti obce na 20 až 80, takže
 * nováček v okrese s hranicí 80 (Prachatice) platil grémiu pokuty od první kontroly.
 */
export const STARTING_PITCH = 100;

const BASE_BY_SIZE: Record<string, StadiumConfig> = {
  hamlet: {
    capacity: ZAKLADNI_KAPACITA, pitchCondition: STARTING_PITCH, pitchType: "natural",
    changingRooms: 0, showers: 0, refreshments: 0, lighting: 0, stands: 0, parking: 0, fence: 0,
  },
  vesnice: {
    capacity: ZAKLADNI_KAPACITA, pitchCondition: STARTING_PITCH, pitchType: "natural",
    changingRooms: 1, showers: 0, refreshments: 0, lighting: 0, stands: 0, parking: 0, fence: 0,
  },
  obec: {
    capacity: ZAKLADNI_KAPACITA, pitchCondition: STARTING_PITCH, pitchType: "natural",
    changingRooms: 1, showers: 1, refreshments: 0, lighting: 0, stands: 0, parking: 1, fence: 0,
  },
  mestys: {
    capacity: ZAKLADNI_KAPACITA, pitchCondition: STARTING_PITCH, pitchType: "natural",
    changingRooms: 1, showers: 1, refreshments: 1, lighting: 0, stands: 1, parking: 1, fence: 1,
  },
  mesto: {
    capacity: ZAKLADNI_KAPACITA, pitchCondition: STARTING_PITCH, pitchType: "natural",
    changingRooms: 2, showers: 1, refreshments: 1, lighting: 0, stands: 1, parking: 1, fence: 1,
  },
  small_city: {
    capacity: ZAKLADNI_KAPACITA, pitchCondition: STARTING_PITCH, pitchType: "natural",
    changingRooms: 2, showers: 2, refreshments: 1, lighting: 0, stands: 1, parking: 2, fence: 1,
  },
  city: {
    capacity: ZAKLADNI_KAPACITA, pitchCondition: STARTING_PITCH, pitchType: "hybrid",
    changingRooms: 2, showers: 2, refreshments: 2, lighting: 0, stands: 2, parking: 2, fence: 2,
  },
};

/**
 * Bez náhodného rozptylu: dva kluby ve stejné vsi dostávaly kapacitu 120 a 134,
 * což je přesně ta nespravedlnost o velikosti jednoho upgradu zadarmo.
 */
export function generateStadium(villageSize: string): StadiumConfig {
  return { ...(BASE_BY_SIZE[villageSize] ?? BASE_BY_SIZE.obec) };
}

/** Upgrade costs and effects */
export interface UpgradeOption {
  facility: string;
  label: string;
  currentLevel: number;
  nextLevel: number;
  cost: number;
  effect: string;
  locked?: boolean;
  /** Textové shrnutí — drží se kvůli starším klientům během deploye. */
  lockReason?: string;
  /** Všechny nesplněné podmínky najednou. */
  lockDetail?: LockDetail;
  /** Co s tím — konkrétní návod, ne jen konstatování. */
  lockHint?: string;
  /** Umí tenhle upgrade spolufinancovat obec? */
  villageCanFund?: boolean;
}

export const FACILITY_LABELS: Record<string, string> = {
  changing_rooms: "Šatny",
  showers: "Sprchy",
  refreshments: "Občerstvení",
  lighting: "Osvětlení",
  stands: "Tribuny",
  ...STAND_SIDE_LABELS,
  roof: "Zastřešení tribun",
  ultras_stand: "Sektor kotle",
  toilets: "Sociálky",
  parking: "Parkoviště",
  fence: "Oplocení",
  entrance_gate: "Vstupní brána",
  security: "Pořadatelská služba",
  cage: "Klec nad kotlem",
  vip_box: "VIP lóže",
};

// Stadium = dlouhodobá investice přes více sezón
// Při čistém zisku ~1-2k Kč/týd (16-32k/sezóna):
// L1 = 1-2 sezóny šetření, L2 = 2-4 sezóny, L3 = 4-8 sezón
export const UPGRADE_COSTS: Record<string, number[]> = {
  changing_rooms: [0, 25000, 85000, 220000],
  showers: [0, 18000, 60000, 160000],
  refreshments: [0, 5000, 110000, 280000],
  lighting: [0, 95000, 280000, 600000],
  stands: [0, 55000, 170000, 450000],
  roof: [0, 30000, 90000, 230000],
  ultras_stand: [0, 22000, 70000, 175000],
  toilets: [0, 12000, 40000, 100000],
  parking: [0, 20000, 60000, 150000],
  fence: [0, 15000, 50000, 130000],
  entrance_gate: [0, 12000, 45000, 120000],
  security: [0, 14000, 45000, 115000],
  cage: [0, 26000, 70000, 0],
  // Zhruba jako tribuny: lóže je stavba na tribuně, ne kus vybavení.
  vip_box: [0, 55000, 170000, 450000],
};

// Ceny jednotlivých stran: staré ceny tribun rozdělené podle přírůstku míst.
for (const side of STAND_SIDES) UPGRADE_COSTS[side] = standSideCosts(side, UPGRADE_COSTS.stands);

/**
 * Číselné škály zařízení — kumulativně za úroveň.
 *
 * JEDINÝ ZDROJ. Čte odsud `calculateFacilityEffects` i text v nabídce upgradu,
 * takže nemůže nastat, že tlačítko slibuje +15 % a klub dostane +5 %. Přesně to
 * se dělo: popisky nesly celkovou hodnotu úrovně, hráč je četl jako přírůstek
 * a za parkoviště L3 (150 000 Kč) čekal +15 %, zatímco dostal pětinu.
 */
export const SKALY = {
  changing_rooms: { morale: [0, 3, 5, 8], injury: [0, 0, 0.05, 0.10] },
  // Každý stupeň dřív dával stejné +2, ačkoli L3 stojí devětkrát víc než L1.
  showers: { regen: [0, 2, 5, 9] },
  refreshments: { perAttendee: [0, 8, 18, 30] },
  lighting: { attendance: [0, 0, 0.05, 0.10] },
  parking: { attendance: [0, 0.05, 0.10, 0.15] },
  entrance_gate: { attendance: [0, 0.02, 0.05, 0.10] },
  // `oddeleni` je jediný fanouškovský efekt plotu: oddělené sektory znamenají
  // míň kontaktu s hostujícím kotlem. Čte ho `engine/fan-groups.ts` přes
  // `calculateFacilityEffects`, aby čísla nežila na dvou místech.
  fence: { price: [0, 0, 0.10, 0.20], paying: [0.3, 0.65, 1.0, 1.0], oddeleni: [0, 0.05, 0.12, 0.18] },
  roof: { shield: [0, 0.35, 0.65, 1.0] },
  ultras_stand: { advantage: [0, 0.015, 0.03, 0.05], morale: [0, 1, 3, 6] },
  toilets: { satisfaction: [0, 1, 3, 6] },
  /**
   * Pořadatelská služba. Přírůstky rostou (0,18 → 0,20 → 0,22), protože L3 stojí
   * osmkrát víc než L1 — stejné narovnání, jaké dostaly sprchy a sociálky.
   *
   * `riziko` sráží šanci na výtržnost, `zavaznost` je šance, že pořadatelé věc
   * uhasí o stupeň dřív. Obojí čte `engine/fan-groups.ts`; `naklad` se strhává
   * po každém domácím soutěžním zápase.
   */
  security: {
    riziko: [0, 0.18, 0.38, 0.60],
    zavaznost: [0, 0.15, 0.35, 0.55],
    naklad: [0, 150, 400, 800],
    klid: [0, 0, 1, 2],
  },
  /**
   * Klec nad kotlem: mříž a plexi mezi sektorem a hřištěm.
   *
   * Na rozdíl od pořadatelů, kteří srážejí riziko všeho, tahle věc míří na dva
   * konkrétní skutky: přes plexi se na trávník nedostane člověk ani kelímek.
   * Zato kotel za mřížemi zuří a je ho míň slyšet, takže je to opravdová volba,
   * ne bezplatné vylepšení. Dvě úrovně stačí, třetí neexistuje.
   */
  cage: {
    /** O kolik klesne šance na vniknutí a házení. Index = úroveň. */
    vniknutiHazeni: [0, 0.55, 0.85, 0.85],
    /** Kolik heatu kotli přibude za každý domácí zápas za mřížemi. */
    heatZaZapas: [0, 2, 4, 4],
    /** O kolik se ztlumí hlas sektoru kotle. */
    tlumeniHlasu: [0, 0.1, 0.2, 0.2],
  },
  /**
   * VIP lóže na hlavní tribuně. Zabírá místa platícím divákům a každý domácí
   * soutěžní zápas stojí raut a obsluhu. Vrací se přes lidi, které klub na
   * zápas pozve: majitele firem (náklonnost, šance, že pozvání přijmou) a
   * zastupitele obce (přízeň). `sponsorAcceptance` je podíl, 0,05 = 5 p. b.
   * Čte to `calculateFacilityEffects` i `sponsors/favor-math.ts`.
   */
  vip_box: {
    seatsLost: [0, 30, 60, 100],
    matchCost: [0, 1500, 3000, 5000],
    sponsorFavor: [0, 1, 2, 3],
    sponsorAcceptance: [0, 0.05, 0.1, 0.15],
    villageFavor: [0, 1, 2, 3],
  },
} as const;

/**
 * Kapacita, kterou tribuny přidávají k základu — kumulativně za úroveň.
 *
 * Jediný zdroj: `capacityBonus` i text v nabídce upgradu se počítají odsud,
 * takže nemůže nastat, že tlačítko slibuje +190 a klub dostane +100. Se
 * základem 150 vychází L1 = 240, L2 = 440 (tolik měly kluby s velkou tribunou
 * odjakživa) a L3 = 650. Skok z malé tribuny na velkou je 200 míst, aby
 * odpovídal tomu, o kolik je ta stavba na stadionu větší.
 */
export const STANDS_CAPACITY: readonly number[] = [0, 90, 290, 500];

/** O kolik kapacity klub skutečně přijde/získá přechodem mezi úrovněmi. */
export function standsCapacityGain(fromLevel: number, toLevel: number): number {
  const bezpecne = (l: number) => STANDS_CAPACITY[Math.max(0, Math.min(3, l))] ?? 0;
  return bezpecne(toLevel) - bezpecne(fromLevel);
}

/**
 * Co na stadionu přibude — slovem. Čísla v textech schválně nejsou: dopočítá je
 * `popisPrirustku` ze SKAL jako rozdíl proti současné úrovni klubu.
 */
const UPGRADE_EFFECTS: Record<string, string[]> = {
  changing_rooms: ["", "Vlastní kabina místo hospody naproti", "Lavice, věšáky a masérský stůl", "Šatna jako v krajském přeboru"],
  showers: ["", "Teplá voda, když se bojler rozhoupe", "Bojler, co stačí na celý tým", "Sprchy bez fronty a bez ledové vody"],
  refreshments: ["", "Umožní vlastní provoz občerstvení", "Vyšší pronájem pro externí provozovatele", "Prémiové zázemí, bez výdajů za občerstvení po zápase"],
  lighting: ["", "2 základní osvětlovací stožáry", "4 stožáry", "Profesionální osvětlení"],
  stands: ["", "Kovová tribunka na pár řad", "Krytá tribuna se sedačkami", "Tribuna přes celou délku hřiště"],
  stand_main: ["", "Pár řad lavic u hlavní strany", "Krytá hlavní tribuna se sedačkami", "Hlavní tribuna přes celou délku hřiště"],
  stand_opposite: ["", "Lavičky na protější straně", "Menší tribunka naproti hlavní", "Plná tribuna na protější straně"],
  stand_goal_west: ["", "Stání s ohrádkou za levou brankou", "Tribunka za levou brankou", "Velká tribuna za levou brankou"],
  stand_goal_east: ["", "Stání s ohrádkou za pravou brankou", "Tribunka za pravou brankou", "Velká tribuna za pravou brankou"],
  roof: ["", "V ošklivém počasí odejde míň lidí", "Solidní zastřešení, počasí moc neřeší", "Kompletní střecha, na počasí kašlou"],
  ultras_stand: ["", "Hlasitější kotel", "Bubny a vlajky", "Peklo pro soupeře"],
  toilets: ["", "Kadibudky místo kopřiv", "Slušné záchodky", "Čisté sociálky s teplou vodou"],
  parking: ["", "Zpevněná plocha vedle hřiště", "Vyznačená stání", "Parkoviště i pro autobusy"],
  fence: ["", "Víc lidí zaplatí vstupné", "Platí všichni diváci", "Platí všichni, prémiový stadion"],
  entrance_gate: ["", "Rychlejší odbavení u vstupu", "Dva turnikety", "Elektronické turnikety"],
  security: ["", "Dva hasiči s páskou přes rameno", "Parta v reflexních vestách a s vysílačkou", "Agentura z okresu, kamera nad kotlem a velitel"],
  cage: ["", "Mříž mezi kotlem a hřištěm", "Plexi až do výšky, na trávník se nedostane nic", ""],
  vip_box: ["", "Prosklená kabina pro pár hostů", "Tři kabiny s rautem a obsluhou", "Celá řada lóží pod markýzou"],
};

/**
 * Jak pořadatelská služba vypadá na dané úrovni.
 *
 * `UPGRADE_EFFECTS` říká, co upgrade PŘIDÁ; tohle říká, co klub právě MÁ.
 * Čte to stránka fanoušků, aby nevznikl třetí popis téhož stupně.
 */
export const SECURITY_POPIS: readonly string[] = [
  "Žádná, pořádek si hlídá, kdo zrovna může",
  "Dva hasiči s páskou přes rameno",
  "Parta v reflexních vestách a s vysílačkou",
  "Agentura z okresu s kamerou nad kotlem",
];

/** Procento pro hráče — 0.05 → „5 %". */
function pct(x: number): string {
  return `${Math.round(x * 1000) / 10} %`;
}

/**
 * Co upgrade opravdu přidá, spočítané ze SKAL jako rozdíl proti současné úrovni.
 *
 * Tohle je ta oprava: dřív se do nabídky posílala kumulativní hodnota cílové
 * úrovně, takže klub s parkovištěm L2 četl u L3 „+15 % návštěvnost" a dostal 5.
 */
export function popisPrirustku(key: string, from: number, to: number): string {
  const rozdil = (skala: readonly number[]) => (skala[to] ?? 0) - (skala[from] ?? 0);
  switch (key) {
    case "stands":
      return `+${standsCapacityGain(from, to)} kapacita`;
    case "stand_main":
    case "stand_opposite":
    case "stand_goal_west":
    case "stand_goal_east":
      return `+${standSideGain(key, from, to)} míst`;
    case "changing_rooms": {
      const casti = [`+${rozdil(SKALY.changing_rooms.morale)} morálka domácích`];
      const zraneni = rozdil(SKALY.changing_rooms.injury);
      if (zraneni > 0) casti.push(`−${pct(zraneni)} zranění doma`);
      return casti.join(", ");
    }
    case "showers":
      return `+${rozdil(SKALY.showers.regen)} regenerace kondice/den`;
    case "lighting": {
      const a = rozdil(SKALY.lighting.attendance);
      return a > 0 ? `+${pct(a)} návštěvnost` : "";
    }
    case "parking":
      return `+${pct(rozdil(SKALY.parking.attendance))} návštěvnost`;
    case "entrance_gate":
      return `+${pct(rozdil(SKALY.entrance_gate.attendance))} návštěvnost`;
    // Spokojenost ze zázemí platí jen doma a má společný strop (AMENITY_BONUS_CAP).
    // Kolik z toho klub opravdu dostane, dopisuje k nabídce season/amenity-outlook.ts.
    case "toilets":
      return `+${rozdil(SKALY.toilets.satisfaction)} spokojenost po domácím zápase`;
    case "ultras_stand":
      return `+${rozdil(SKALY.ultras_stand.morale)} morálka od kotle`;
    case "security": {
      // Riziko musí být PRVNÍ číslo v řetězci — test „slib v nabídce sedí"
      // bere první výskyt znaménka s číslem a porovnává ho se změřeným efektem.
      const casti = [`−${pct(rozdil(SKALY.security.riziko))} riziko výtržností`];
      const klid = rozdil(SKALY.security.klid);
      if (klid > 0) casti.push(`+${klid} spokojenost po domácím zápase`);
      // Bez znaménka, ať to regex v testu nesebere místo rizika.
      casti.push(`provoz ${SKALY.security.naklad[to]} Kč za domácí zápas`);
      return casti.join(", ");
    }
    case "cage": {
      // Riziko první, ať to sedí testu „slib v nabídce sedí". Daň za klid patří
      // hned za to: kdo si klec postaví, má vědět, že kotel bude zuřit.
      const casti = [`−${pct(rozdil(SKALY.cage.vniknutiHazeni))} riziko vniknutí a házení`];
      casti.push(`kotel naštvanější o ${SKALY.cage.heatZaZapas[to]} za domácí zápas`);
      casti.push(`hlas kotle tlumený o ${pct(SKALY.cage.tlumeniHlasu[to])}`);
      return casti.join(", ");
    }
    case "vip_box": {
      // Ztráta míst jde PRVNÍ: hráč má vidět, co lóže bere, dřív než co dává.
      const v = SKALY.vip_box;
      const casti = [`−${rozdil(v.seatsLost)} míst pro platící diváky`];
      casti.push(`+${rozdil(v.sponsorFavor)} náklonnost pozvaného majitele po zápase`);
      casti.push(`+${pct(rozdil(v.sponsorAcceptance))} šance, že majitel pozvání přijme`);
      casti.push(`+${rozdil(v.villageFavor)} přízeň každého zastupitele na tribuně`);
      // Bez znaménka, ať to regex testů nesebere místo ztráty míst.
      casti.push(`provoz ${v.matchCost[to]} Kč za domácí zápas`);
      return casti.join(", ");
    }
    default:
      return "";
  }
}

// Unlock requirements per level
export interface UnlockReq {
  reputation?: number;
  matchesPlayed?: number;
  season?: number;
}

export const STADIUM_UNLOCK: Record<number, UnlockReq> = {
  1: {},
  2: { reputation: 50, matchesPlayed: 15 },
  3: { reputation: 70, matchesPlayed: 35, season: 3 },
};

/**
 * Cooldown in days per upgrade target level.
 *
 * TODO: zatím NEZAPOJENO — upgrade endpointy cooldown nekontrolují. Jsou to hotové
 * brzdy proti "L3 hned v první sezóně"; zapojení vyžaduje sloupec last_upgrade_at.
 * Zatím tu roli plní klesající výnosy reputace (lib/reputation.ts).
 */
export const STADIUM_COOLDOWN_DAYS: Record<number, number> = {
  1: 21,    // L0→L1: 3 týdny
  2: 56,    // L1→L2: 8 týdnů (půl sezóny)
  3: 112,   // L2→L3: 16 týdnů (celá sezóna)
};

export interface LockDetail {
  reputation?: { need: number; have: number };
  matchesPlayed?: { need: number; have: number };
  season?: { need: number; have: number };
  prerequisite?: string;
}

/** Zařízení, na která obec nabízí spolufinancování (village-processor INVESTMENT_TEMPLATES). */
const VILLAGE_FUNDABLE = new Set(["showers", "stands", "parking"]);

/** Textové shrnutí všech nesplněných podmínek — pro starší klienty a fallback. */
export function describeLock(d: LockDetail): string {
  const parts: string[] = [];
  if (d.reputation) parts.push(`reputace ${d.reputation.need}+ (máš ${d.reputation.have})`);
  if (d.matchesPlayed) parts.push(`${d.matchesPlayed.need}+ odehraných zápasů (máš ${d.matchesPlayed.have})`);
  if (d.season) parts.push(`sezóna ${d.season.need}+ (aktuální ${d.season.have})`);
  if (d.prerequisite) parts.push(d.prerequisite);
  return parts.length > 0 ? `Potřeba: ${parts.join(", ")}` : "Zamčeno";
}

export function getUpgradeOptions(
  stadium: Record<string, number>,
  teamReputation: number = 0,
  matchesPlayed: number = 0,
  currentSeason: number = 1,
  ignoreProgressLocks: boolean = false,
): UpgradeOption[] {
  const options: UpgradeOption[] = [];
  // Je postavená aspoň jedna strana? Starší volání posílají jen `stands`.
  const anyStand = hasStandSides(stadium)
    ? standsMaxLevel(readStandLevels(stadium)) >= 1
    : (stadium.stands ?? 0) >= 1;
  for (const [key, label] of Object.entries(FACILITY_LABELS)) {
    if (key === "stands") continue; // odvozené maximum čtyř stran, staví se po stranách
    const current = stadium[key] ?? 0;
    if (current >= 3) continue;
    const next = current + 1;
    const costs = UPGRADE_COSTS[key];
    const effects = UPGRADE_EFFECTS[key];
    // Lokální vizuální testování může přeskočit časové/progresní podmínky,
    // ale logické návaznosti zařízení (např. střecha potřebuje tribunu) platí dál.
    const req = ignoreProgressLocks ? {} : (STADIUM_UNLOCK[next] ?? {});

    let locked = false;
    // lockDetail nese VŠECHNY nesplněné podmínky. Dřív se lockReason přiřazoval
    // sekvenčně, takže poslední kontrola přepsala předchozí — když chyběla reputace
    // i sezóna, hráč viděl jen sezónu.
    const lockDetail: LockDetail = {};

    if (req.reputation && teamReputation < req.reputation) {
      locked = true;
      lockDetail.reputation = { need: req.reputation, have: teamReputation };
    }
    if (req.matchesPlayed && matchesPlayed < req.matchesPlayed) {
      locked = true;
      lockDetail.matchesPlayed = { need: req.matchesPlayed, have: matchesPlayed };
    }
    if (req.season && currentSeason < req.season) {
      locked = true;
      lockDetail.season = { need: req.season, have: currentSeason };
    }

    // Zastřešení tribun vyžaduje aspoň základní tribuny (co jinak zastřešit?).
    if (key === "roof" && !anyStand) {
      locked = true;
      lockDetail.prerequisite = "Nejdřív postav aspoň základní tribuny";
    }

    // Pořadatel bez plotu nemá co hlídat — lidi se na plochu dostanou odkudkoli.
    if (key === "security" && (stadium.fence ?? 0) < 1) {
      locked = true;
      lockDetail.prerequisite = "Nejdřív postav aspoň provizorní oplocení";
    }

    // Lóže sedí na hlavní tribuně. Bez tribuny ji není kam postavit.
    if (key === "vip_box" && !anyStand) {
      locked = true;
      lockDetail.prerequisite = "Nejdřív postav aspoň základní tribuny";
    }

    // Obec spolufinancuje jen tyhle cíle (viz INVESTMENT_TEMPLATES) — u ostatních
    // nesmíme slibovat, že se zámek dá obejít.
    const villageCanFund = VILLAGE_FUNDABLE.has(key);
    const lockReason = locked ? describeLock(lockDetail) : undefined;
    const lockHint = locked && lockDetail.reputation
      ? (villageCanFund
        ? "Reputaci zvedneš umístěním v lize, postupem v poháru, vyprodaným stadionem nebo sezónními akcemi. Nebo to obejdi, při dost vysoké přízni ti tenhle upgrade spolufinancuje obec."
        : "Reputaci zvedneš umístěním v lize, postupem v poháru, vyprodaným stadionem nebo sezónními akcemi. Přehled najdeš v sekci Reputace.")
      : undefined;

    options.push({
      facility: key,
      label,
      currentLevel: current,
      nextLevel: next,
      cost: costs[next] ?? 99999,
      // Text musí slibovat to, co upgrade opravdu udělá: rozdíl proti současné
      // úrovni, ne celkový bonus té nové. Dřív tlačítko u parkoviště L3 hlásilo
      // "+15 % návštěvnost", zatímco klub s L2 dostal 5.
      effect: [effects[next] ?? "", popisPrirustku(key, current, next)]
        .filter(Boolean).join(", "),
      locked,
      lockReason,
      lockDetail: locked ? lockDetail : undefined,
      lockHint,
      villageCanFund,
    });
  }
  return options;
}

/** Calculated stadium facility effects for game logic */
export interface StadiumFacilityEffects {
  homeMoraleBonus: number;        // šatny: +morálka domácích hráčů
  homeInjuryReduction: number;    // šatny: snížení závažnosti zranění doma (0.0-0.10)
  conditionRegenBonus: number;    // sprchy: +body regenerace kondice/den
  refreshmentPerAttendee: number; // občerstvení: Kč příjem za diváka (external mode)
  noRefreshmentExpense: boolean;  // občerstvení L3: zruší výdaj za občerstvení
  attendanceBonus: number;        // osvětlení + parkoviště + vstupní brána: % bonus návštěvnosti
  capacityBonus: number;          // tribuny: +kapacita
  ticketPriceBonus: number;       // oplocení L2+: % bonus na cenu vstupného
  fencePayingRatio: number;       // oplocení: podíl diváků, kteří reálně zaplatí
  weatherAttendanceShield: number; // zastřešení: podíl počasového postihu návštěvy, který se zruší (0.0-1.0)
  homeAdvantageBonus: number;     // sektor kotle: + k domácí výhodě v zápase
  homeCrowdMoraleBonus: number;   // sektor kotle: + morálka domácích od kotle
  matchSatisfactionBonus: number; // sociálky + pořadatelská služba: + spokojenost fanoušků po domácím zápase
  securityRiskReduction: number;  // pořadatelská služba: o kolik klesne šance na výtržnost (0.0-1.0)
  cageBlok: number;               // klec: o kolik klesne šance na vniknutí a házení (0.0-1.0)
  cageHeat: number;               // klec: kolik heatu kotli přibude za domácí zápas
  cageTlumeni: number;            // klec: o kolik se ztlumí hlas kotle
  securitySeverityDrop: number;   // pořadatelská služba: šance, že incident stlačí o stupeň (0.0-1.0)
  securityMatchCost: number;      // pořadatelská služba: Kč za domácí soutěžní zápas
  sectorSeparation: number;       // oplocení: o kolik klesne riziko střetu s hostujícím kotlem
  vipBoxCapacityLoss: number;           // VIP lóže: kolik míst pro platící diváky zabere
  vipBoxMatchCost: number;              // VIP lóže: Kč za domácí soutěžní zápas (raut, obsluha)
  vipBoxSponsorFavorBonus: number;      // VIP lóže: + náklonnost pozvaného majitele po zápase
  vipBoxSponsorAcceptanceBonus: number; // VIP lóže: + šance (0–1), že majitel pozvání přijme
  vipBoxVillageFavorBonus: number;      // VIP lóže: + přízeň každého zastupitele, který zápas prosedí
  /**
   * Skutečná úroveň VIP lóže, jak ji používají VŠECHNY efekty výše — 0, pokud
   * tribuny nejsou postavené (stands < 1), i kdyby v DB zůstal vip_box > 0.
   * Tribuny umí zbourat výtržnosti (ROZBITNE v stadium-damage.ts) a lóži tam
   * nechat viset bez podstavce; v 3D pak zmizí (VipBox.tsx), ale bez tohohle
   * pole by dál brala místa, stála peníze a dávala bonusy. Kdokoli mimo tento
   * soubor potřebuje úroveň lóže, čte odsud, ne syrové facilities.vip_box.
   */
  vipBoxEffectiveLevel: number;
}

/** Kapacita přístaveb tribun z řádku stadionu; záporné a nečíselné hodnoty jsou nula. */
function extCapacityOf(facilities: Record<string, number>): number {
  const v = facilities.stand_ext_capacity;
  return typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0;
}

export function calculateFacilityEffects(facilities: Record<string, number>): StadiumFacilityEffects {
  const cr = facilities.changing_rooms ?? 0;
  const sh = facilities.showers ?? 0;
  const re = facilities.refreshments ?? 0;
  const li = facilities.lighting ?? 0;
  const sides = hasStandSides(facilities)
    ? readStandLevels(facilities)
    : legacyStandsToSides(facilities.stands ?? 0);
  const st = standsMaxLevel(sides);
  const pa = facilities.parking ?? 0;
  const fe = facilities.fence ?? 0;
  const ro = facilities.roof ?? 0;
  const ul = facilities.ultras_stand ?? 0;
  const to = facilities.toilets ?? 0;
  const eg = facilities.entrance_gate ?? 0;
  const se = facilities.security ?? 0;
  const ca = facilities.cage ?? 0;
  const vbRaw = Math.max(0, Math.min(3, Math.round(facilities.vip_box ?? 0)));
  // Lóže bez tribun pod sebou nefunguje — nedá se ani postavit (getUpgradeOptions),
  // ale výtržnosti tribuny zboří pod stojící lóží, a ta by pak dál brala místa,
  // stála peníze a dávala bonusy, aniž by v 3D vůbec byla vidět.
  const vb = st >= 1 ? vbRaw : 0;

  return {
    homeMoraleBonus: SKALY.changing_rooms.morale[cr] ?? 0,
    homeInjuryReduction: SKALY.changing_rooms.injury[cr] ?? 0,
    conditionRegenBonus: SKALY.showers.regen[sh] ?? 0,
    refreshmentPerAttendee: SKALY.refreshments.perAttendee[re] ?? 0,
    noRefreshmentExpense: re >= 3,
    attendanceBonus: (SKALY.lighting.attendance[li] ?? 0)
      + (SKALY.parking.attendance[pa] ?? 0)
      + (SKALY.entrance_gate.attendance[eg] ?? 0),
    // Kapacitu mění tribuny (přidávají) a VIP lóže (bere místa platícím).
    // Základ má každý klub stejný. Lóže odečtená tady platí všude, kde se
    // kapacita čte: zápas, pohár, stránka stadionu i rubrika kotle.
    // Přístavby tribun drží součet kapacity ve sloupci `stand_ext_capacity` (extensions-db.ts).
    capacityBonus: standsCapacity(sides) + extCapacityOf(facilities) - SKALY.vip_box.seatsLost[vb],
    ticketPriceBonus: SKALY.fence.price[fe] ?? 0,
    fencePayingRatio: SKALY.fence.paying[fe] ?? 0.3,
    weatherAttendanceShield: SKALY.roof.shield[ro] ?? 0,
    homeAdvantageBonus: SKALY.ultras_stand.advantage[ul] ?? 0,
    homeCrowdMoraleBonus: SKALY.ultras_stand.morale[ul] ?? 0,
    // Klid na stadionu je vidět stejně jako čisté záchodky — rodiny to ocení.
    matchSatisfactionBonus: (SKALY.toilets.satisfaction[to] ?? 0) + (SKALY.security.klid[se] ?? 0),
    securityRiskReduction: SKALY.security.riziko[se] ?? 0,
    cageBlok: SKALY.cage.vniknutiHazeni[ca] ?? 0,
    cageHeat: SKALY.cage.heatZaZapas[ca] ?? 0,
    cageTlumeni: SKALY.cage.tlumeniHlasu[ca] ?? 0,
    securitySeverityDrop: SKALY.security.zavaznost[se] ?? 0,
    securityMatchCost: SKALY.security.naklad[se] ?? 0,
    sectorSeparation: SKALY.fence.oddeleni[fe] ?? 0,
    vipBoxCapacityLoss: SKALY.vip_box.seatsLost[vb],
    vipBoxMatchCost: SKALY.vip_box.matchCost[vb],
    vipBoxSponsorFavorBonus: SKALY.vip_box.sponsorFavor[vb],
    vipBoxSponsorAcceptanceBonus: SKALY.vip_box.sponsorAcceptance[vb],
    vipBoxVillageFavorBonus: SKALY.vip_box.villageFavor[vb],
    vipBoxEffectiveLevel: vb,
  };
}

