/**
 * Systém absencí — profesní, osobní, absurdní, zdravotní, kocovina.
 *
 * Pravděpodobnost a typ absence závisí na:
 * - discipline → celková šance na absenci
 * - morale → osobní důvody (nízká = hledá výmluvy)
 * - patriotism → loajalita k týmu (nízký = snáz chybí)
 * - alcohol → kocovina
 * - age + stamina + injuryProneness → zdravotní
 * - occupation.overtimeRisk → profesní
 */

import {
  ABSURD_EXCUSES, ACCUSED_EXCUSES, COMMUTE_EXCUSES, DEBTS_EXCUSES, FALLEN_STAR_EXCUSES, GLASS_MAN_EXCUSES, HANGOVER_EXCUSES,
  HEALTH_EXCUSES, JOBLESS_EXCUSES, LEGEND_EXCUSES, NO_LICENCE_EXCUSES, PERSONAL_EXCUSES, WORK_FALLBACK_EXCUSES,
  type AbsenceTiming, type ExcuseText,
} from "./absence-texts";
import { isYouthAge, pickYouthExcuse } from "./youth-excuses";
import type { Rng } from "../generators/rng";
import { getOccupationByName, occupationMatchAbsence, pickProfessionalExcuse, type Occupation } from "../generators/occupations";
import { sponsorJobActive } from "../sponsors/player-jobs";
import type { Weather } from "../engine/types";
import { climateFits } from "../season/climate";
import { logger } from "../lib/logger";
import { injuryPronenessOf } from "../injuries/proneness";
import { DLUHY_SANCE_NAVIC, RIDICAK_SANCE_NAVIC } from "../incidents/nastaveni";

export type { AbsenceTiming };

export interface AbsenceResult {
  playerIndex: number;
  category: "professional" | "personal" | "absurd" | "health" | "hangover" | "commute" | "incident" | "situace";
  timing: AbsenceTiming;
  reason: string;
  emoji: string;
  smsText: string;
}

export interface PlayerForAbsence {
  firstName: string;
  lastName: string;
  age: number;
  occupation: string;
  discipline: number;    // 0-100
  patriotism: number;    // 0-100
  alcohol: number;       // 0-100
  temper: number;        // 0-100
  morale: number;        // 0-100
  stamina: number;       // 0-100
  injuryProneness: number; // 0-100
  commuteKm?: number;    // distance to ground — 0 = local
  isCelebrity?: boolean;
  celebrityType?: "legend" | "fallen_star" | "glass_man";
  celebrityTier?: "S" | "A" | "B" | "C";
  transferUnrest?: number; // 0-100 — truc po odmítnutém přestupu
  /** Vliv incidentu v klubu (spec 17a). Ve fázi 3 jen `obvineny`. */
  incident?: { druhy: string[] };
  /** Dělá u firmy, která klub sponzoruje (sponsors/player-jobs.ts): šéf ho na zápas pustí. */
  sponsorJob?: boolean;
}

function nactiJson(raw: unknown, co: string): Record<string, any> {
  if (typeof raw !== "string" || raw === "") return {};
  try {
    return JSON.parse(raw) as Record<string, any>;
  } catch (e) {
    logger.warn({ module: "absence" }, `nečitelný JSON (${co}), hráč dostane výchozí hodnoty`, e);
    return {};
  }
}

/**
 * Jediný převod řádku hráče z DB na vstup `generateAbsences`.
 *
 * Omluvenky se pro jeden zápas losují na šesti místech: SMS den předem a v den zápasu
 * (`season/team-day.ts`), detail hráče (`events/match-absences.ts`), simulace
 * (`multiplayer/match-runner.ts`), náhled sestavy a admin trigger (`routes/game.ts`).
 * Všechna musí dostat stejné vstupy, jinak SMS nesedí se zápasem. Dokud si každé místo
 * skládalo vstup samo, simulace, náhled i trigger zapomínaly na `transferUnrest`, takže
 * hráč s trucem měl v SMS jinou šanci chybět než v zápase.
 *
 * Řádek musí obsahovat `first_name, last_name, age, personality, life_context,
 * physical, commute_km, is_celebrity`.
 *
 * Druhý parametr jsou vlivy incidentů z `incidents/absence-hracu.ts`; všechna
 * místa losu je musí předat stejně.
 */
export function hracProAbsenci(row: Record<string, unknown>, druhy?: readonly string[]): PlayerForAbsence {
  const pers = nactiJson(row.personality, "personality");
  const lc = nactiJson(row.life_context, "life_context");
  const phys = nactiJson(row.physical, "physical");
  return {
    firstName: row.first_name as string,
    lastName: row.last_name as string,
    age: (row.age as number) ?? 25,
    occupation: lc.occupation ?? "",
    discipline: pers.discipline ?? 50,
    patriotism: pers.patriotism ?? 50,
    alcohol: pers.alcohol ?? 30,
    temper: pers.temper ?? 40,
    morale: lc.morale ?? 50,
    stamina: phys.stamina ?? 50,
    injuryProneness: injuryPronenessOf(phys, pers),
    commuteKm: (row.commute_km as number) ?? 0,
    transferUnrest: lc.transferUnrest?.level ?? 0,
    isCelebrity: !!(row.is_celebrity as number),
    celebrityType: pers.celebrityType,
    celebrityTier: pers.celebrityTier,
    ...(druhy && druhy.length > 0 ? { incident: { druhy: [...druhy] } } : {}),
    // Práce u sponzora jen v klubu, kde ji trenér sehnal (po přestupu jinam neplatí).
    ...(sponsorJobActive(lc.sponsorJob, (row.team_id as string | undefined) ?? null) ? { sponsorJob: true } : {}),
  };
}

/** Neprávem obviněný si hledá výmluvy častěji (spec 17a). */
const OBVINENY_SANCE_NAVIC = 0.03;
/** Váha výmluvy „Po obvinění" mezi ostatními kategoriemi (ty mají dohromady kolem 1). */
const OBVINENY_VAHA_VYMLUVY = 0.5;
/** Životní situace (spec 4c): brigády kvůli dluhům, cesta ven bez řidičáku, hledání práce. */
const DLUHY_VAHA_VYMLUVY = 0.5;
const RIDICAK_VAHA_VYMLUVY = 0.6;
const BEZ_PRACE_VAHA_VYMLUVY = 0.4;

/** Sedí výmluva do okresu, počasí, teploty a věku? Co se neví, to se nehádá: výmluva vypadne. */
function excuseFits(e: ExcuseText, age: number, where: string | undefined, weather: Weather | undefined, temperature: number | undefined): boolean {
  if (age < (e.minAge ?? 0) || age > (e.maxAge ?? Infinity)) return false;
  if (e.district && e.district !== where) return false;
  if (e.env === "rural" && (where === undefined || where === "Praha")) return false;
  if (e.weather && (weather === undefined || !e.weather.includes(weather))) return false;
  return climateFits(e.climate, temperature);
}

/**
 * Generate absences for a squad before a match.
 *
 * Pravděpodobnost a typ závisí na charakteru hráče:
 * - discipline → celková šance (nízká = víc absencí)
 * - morale → osobní důvody (nízká = víc výmluv)
 * - patriotism → loajalita (nízký = snáz chybí)
 * - alcohol → kocovina
 * - age + stamina + injuryProneness → zdravotní
 * - occupation → profesní
 */
export interface AbsenceOpts {
  timing?: AbsenceTiming;
  district?: string;
  friendlyMultiplier?: number;
  /**
   * Klubová dodávka (0–0,45) plus profesní řidiči v kádru. Tlumí absence
   * z dojíždění.
   *
   * MUSÍ být stejný ve všech voláních pro tentýž zápas, jinak se rozjede SMS
   * vůči simulaci a hráč dostane omluvenku od někoho, kdo nastoupil. Options
   * objekt tuhle past zmenšuje, neruší ji.
   */
  commuteMod?: number;
  /**
   * Počasí dne zápasu, pro povětrnostní profesní výmluvy.
   *
   * Musí pocházet ze `season-weather.ts` — `resolveWeatherForDate`, když je po
   * ruce termín, jinak `resolveWeatherForMatchKey`, který si ho najde i pro
   * pohár a přátelák. Tedy z téhož zdroje jako předpověď, kterou hráč vidí u
   * zápasu; jinak by omluvenka mluvila o jiném počasí, než jaké se odehrálo.
   */
  weather?: Weather;
  /** Teplota dne zápasu (°C) z téhož zdroje jako `weather`. Bez ní sezónní výmluvy vypadnou. */
  temperature?: number;
  /** Hraje se venku? Bez řidičáku je cesta na venkovní zápas problém (spec 17a). */
  isAway?: boolean;
  /** Má klub dodávku (`team_van` ≥ 1)? Pak se hráč bez řidičáku sveze. */
  maDodavku?: boolean;
}

/**
 * Jako `rng.pick` a spotřebuje stejně jedno losování, ale přeskočí výmluvy, které už v tomhle
 * losu padly (další v pořadí). Los, kdo chybí, se tím neposune: SMS, náhled sestavy i simulace
 * běží na stejném seedu a musí vyjít stejně.
 */
function pickFresh<T extends { text: string }>(rng: Rng, pool: readonly T[], used: ReadonlySet<string>): T {
  const start = Math.floor(rng.random() * pool.length);
  for (let k = 0; k < pool.length; k++) {
    const candidate = pool[(start + k) % pool.length];
    if (!used.has(candidate.text)) return candidate;
  }
  return pool[start];
}

/**
 * Práce u hráče bez známého povolání: věta podle losu, který už rozhodl, že nepřijde. Další los by
 * posunul všechny hráče za ním a změnil, kdo je omluvený.
 */
function workFallbackExcuse(roll: number, used: ReadonlySet<string>): string {
  const pool = WORK_FALLBACK_EXCUSES;
  const start = Math.floor(roll * 1e6) % pool.length;
  for (let k = 0; k < pool.length; k++) {
    const candidate = pool[(start + k) % pool.length];
    if (!used.has(candidate)) return candidate;
  }
  return pool[start];
}

/** Nad tímhle stropem by dodávka s řidiči absence z dojíždění vypnuly úplně. */
const COMMUTE_MOD_CAP = 0.55;

/** Jak velký díl osobních omluvenek mladých je „mladých“ (zbytek: rodina, doktor). */
const YOUTH_EXCUSE_SHARE = 0.65;

export function generateAbsences(
  rng: Rng,
  squad: PlayerForAbsence[],
  opts: AbsenceOpts = {},
): AbsenceResult[] {
  const { timing = "any", district, friendlyMultiplier } = opts;
  const commuteMod = Math.min(COMMUTE_MOD_CAP, Math.max(0, opts.commuteMod ?? 0));
  const absences: AbsenceResult[] = [];
  // Výmluvy, které už v tomhle losu padly: dva hráči nepošlou do jednoho zápasu stejnou SMS.
  const usedTexts = new Set<string>();
  const fits = (e: ExcuseText, age: number) => excuseFits(e, age, district, opts.weather, opts.temperature);

  for (let i = 0; i < squad.length; i++) {
    const p = squad[i];

    // Celková šance na absenci — cíl: průměrně 1-2 absence na tým (18 hráčů)
    // discipline 100 → ~3%, discipline 0 → ~15%
    // Průměrný hráč (disc=50, pat=50, morale=50) → ~7% → 1.3 absence na tým
    // Multiplier 0.95 kompenzuje navýšení absencí z hospody (zranění z bitek ~3-5 / sezónu) —
    // celkový počet zůstává přibližně stejný.
    const disciplineFactor = (100 - p.discipline) / 100;
    const patriotismFactor = (100 - p.patriotism) / 200;
    const moraleFactor = (100 - p.morale) / 300;
    const commuteFactor = Math.min(0.04, (p.commuteKm ?? 0) * 0.002) * (1 - commuteMod);
    // Práce (směny, přesčasy) a pití. Dřív povolání měnilo jen text výmluvy a alkohol
    // jen druh výmluvy, ne to, jestli hráč přijde. Obě přirážky dělají v průměru kádru
    // +1,5 bodu, proto základ klesl z 0,02 na 0,01 a násobek z 0,95 na 0,88:
    // průměrná absence zůstává kolem 7 %, jen se přesunula k pijákům a směnařům.
    const workFactor = occupationMatchAbsence(p.occupation, { sponsorJob: p.sponsorJob });
    const alcoholFactor = p.alcohol > 70 ? 0.015 : 0;
    let baseChance = (0.01 + disciplineFactor * 0.10 + patriotismFactor * 0.03 + moraleFactor * 0.02 + commuteFactor
      + workFactor + alcoholFactor) * 0.88;

    // Transfer truc — naštvaný hráč si hledá výmluvy častěji
    if ((p.transferUnrest ?? 0) >= 40) baseChance += 0.05;

    // Neprávem obviněný (spec 17a). Jiné vlivy incidentu los nemění.
    const obvineny = p.incident?.druhy.includes("obvineny") ?? false;
    if (obvineny) baseChance += OBVINENY_SANCE_NAVIC;

    const situace = (kind: string) => p.incident?.druhy.includes(kind) ?? false;
    if (situace("dluhy")) baseChance += DLUHY_SANCE_NAVIC;
    // Bez řidičáku doma problém není, a s klubovou dodávkou se sveze i ven.
    const ridicakVadi = situace("zabaveny_ridicak") && !!opts.isAway && !opts.maDodavku;
    if (ridicakVadi) baseChance += RIDICAK_SANCE_NAVIC;

    // ── Celebrity override — much higher absence rates ──
    if (p.isCelebrity) {
      const celebAbsenceRates: Record<string, Record<string, number>> = {
        legend: { S: 0.67, A: 0.60, B: 0.50, C: 0.40 },
        fallen_star: { _: 0.47 },
        glass_man: { _: 0.42 },
      };
      const typeRates = celebAbsenceRates[p.celebrityType ?? "legend"] ?? celebAbsenceRates.legend;
      baseChance = typeRates[p.celebrityTier ?? "_"] ?? typeRates._ ?? 0.45;
    }

    // Přátelák = dobrovolný zápas → výrazně více omluvenek (multiplier zvyšuje šanci)
    if (friendlyMultiplier && friendlyMultiplier > 1) {
      baseChance = Math.min(0.9, baseChance * friendlyMultiplier);
    }

    const roll = rng.random();
    if (roll > baseChance) continue; // Přijde!

    // ── Celebrity-specific excuses ──
    if (p.isCelebrity) {
      const celebResult = generateCelebrityExcuse(rng, p, timing, usedTexts);
      absences.push({ playerIndex: i, ...celebResult });
      usedTexts.add(celebResult.smsText);
      continue;
    }

    // Vyber kategorii výmluvy — váhy závisí na atributech
    const occupation = getOccupationByName(p.occupation);

    const weights: Record<string, number> = {
      // Profesní: vyšší když povolání má vysoký overtimeRisk
      professional: 0.25 + (occupation?.overtimeRisk ?? 0.2) * 0.3,

      // Osobní: vyšší když nízká morálka nebo nízký patriotismus
      personal: 0.30 + (100 - p.morale) / 100 * 0.15 + (isYouthAge(p.age) ? 0.15 : 0),

      // Absurdní: vyšší když nízká disciplína + vyšší alkohol (nespolehlivý typy)
      absurd: 0.08 + (100 - p.discipline) / 100 * 0.08 + p.alcohol / 100 * 0.05,

      // Zdravotní: vyšší u starších, nízká kondice, vysoká injury proneness
      health: 0.05 + (p.age > 35 ? 0.08 : 0) + (p.age > 40 ? 0.08 : 0)
        + (100 - p.stamina) / 100 * 0.06 + p.injuryProneness / 100 * 0.05,

      // Kocovina: závisí hlavně na alcohol atributu
      // (patnáctiletý se z kocoviny neomlouvá)
      hangover: p.age < 16 ? 0 : p.alcohol > 60 ? 0.15 : p.alcohol > 40 ? 0.08 : 0.02,

      // Doprava: vyšší pro dojíždějící hráče (klubová dodávka tlumí)
      commute: ((p.commuteKm ?? 0) > 5 ? 0.10 + (p.commuteKm ?? 0) * 0.005 : 0) * (1 - commuteMod),
    };

    if (obvineny) weights.incident = OBVINENY_VAHA_VYMLUVY;

    // Kdo nemá práci, se na práci nevymluví (spec 4c).
    if (situace("prisel_o_praci")) weights.professional = 0;
    // Šéf u sponzora hráče na zápas pustí: na práci se vymluvit nemůže.
    if (p.sponsorJob) weights.professional = 0;
    const situacniVaha = situace("dluhy") ? DLUHY_VAHA_VYMLUVY
      : ridicakVadi ? RIDICAK_VAHA_VYMLUVY
      : situace("prisel_o_praci") ? BEZ_PRACE_VAHA_VYMLUVY : 0;
    if (situacniVaha > 0) weights.situace = situacniVaha;

    const category = rng.weighted(weights) as AbsenceResult["category"];

    let smsText: string;
    let emoji: string;
    let excuseTiming: AbsenceTiming = timing === "any" ? "day_before" : timing;

    switch (category) {
      case "professional": {
        // Výmluva se vybírá podle počasí, které hráč vidí v předpovědi:
        // ve sněhu odklízí sníh, na slunci zalévá a v dešti čeká až oschne.
        smsText = occupation
          ? pickProfessionalExcuse(rng, occupation, opts, usedTexts)
          : workFallbackExcuse(roll, usedTexts);
        emoji = "\u{1F3D7}";
        excuseTiming = "day_before";
        break;
      }
      case "personal": {
        // Mladí: taneční, prodloužená, diskotéka ve městě okresu, škola (events/youth-excuses.ts)
        const youth = isYouthAge(p.age) && rng.random() < YOUTH_EXCUSE_SHARE
          ? pickYouthExcuse(rng, p.age, timing, district, usedTexts) : null;
        if (youth) {
          smsText = youth.text;
          emoji = youth.emoji;
          excuseTiming = youth.timing;
          break;
        }
        const applicable = PERSONAL_EXCUSES.filter((e) => fits(e, p.age) && (timing === "any" || e.timing === timing));
        const pick = pickFresh(rng, applicable, usedTexts);
        smsText = pick.text;
        emoji = pick.emoji;
        excuseTiming = pick.timing ?? "any";
        break;
      }
      case "absurd": {
        const applicable = ABSURD_EXCUSES.filter((e) => fits(e, p.age) && (timing === "any" || e.timing === timing));
        const pick = pickFresh(rng, applicable, usedTexts);
        smsText = pick.text;
        emoji = pick.emoji;
        excuseTiming = pick.timing ?? "match_day";
        break;
      }
      case "health": {
        const pick = pickFresh(rng, HEALTH_EXCUSES.filter((e) => fits(e, p.age)), usedTexts);
        smsText = pick.text;
        emoji = pick.emoji;
        break;
      }
      case "hangover": {
        const pick = pickFresh(rng, HANGOVER_EXCUSES.filter((e) => fits(e, p.age)), usedTexts);
        smsText = pick.text;
        emoji = pick.emoji;
        break;
      }
      case "commute": {
        const pick = pickFresh(rng, COMMUTE_EXCUSES.filter((e) => fits(e, p.age)), usedTexts);
        smsText = pick.text;
        emoji = pick.emoji;
        break;
      }
      case "incident": {
        const pick = pickFresh(rng, ACCUSED_EXCUSES, usedTexts);
        smsText = pick.text;
        emoji = pick.emoji;
        excuseTiming = "day_before";
        break;
      }
      case "situace": {
        const pool = situace("dluhy") ? DEBTS_EXCUSES : ridicakVadi ? NO_LICENCE_EXCUSES : JOBLESS_EXCUSES;
        const pick = pickFresh(rng, pool, usedTexts);
        smsText = pick.text;
        emoji = pick.emoji;
        excuseTiming = "day_before";
        break;
      }
    }

    const CATEGORY_LABELS: Record<string, string> = {
      professional: "Práce", personal: "Osobní", absurd: "Jiné",
      health: "Zdraví", hangover: "Kocovina", commute: "Doprava", incident: "Po obvinění",
      situace: situace("dluhy") ? "Dluhy" : ridicakVadi ? "Bez řidičáku" : "Bez práce",
    };

    // Skip if timing doesn't match (professional = day_before only, commute/hangover = match_day only)
    if (timing !== "any") {
      const categoryTiming: Record<string, AbsenceTiming> = {
        professional: "day_before", health: "day_before", commute: "match_day", hangover: "match_day",
        incident: "day_before", situace: "day_before",
      };
      const catTiming = categoryTiming[category];
      if (catTiming && catTiming !== timing) continue;
    }

    absences.push({
      playerIndex: i,
      category,
      timing: excuseTiming,
      reason: CATEGORY_LABELS[category] ?? category,
      emoji,
      smsText,
    });
    usedTexts.add(smsText);
  }

  return absences;
}

const CELEBRITY_POOLS = {
  legend: { excuses: LEGEND_EXCUSES, category: "personal", reason: "Celebrita" },
  fallen_star: { excuses: FALLEN_STAR_EXCUSES, category: "hangover", reason: "Alkohol" },
  glass_man: { excuses: GLASS_MAN_EXCUSES, category: "health", reason: "Zranění" },
} as const;

function generateCelebrityExcuse(
  rng: Rng,
  player: PlayerForAbsence,
  timing: AbsenceTiming,
  usedTexts: ReadonlySet<string>,
): Omit<AbsenceResult, "playerIndex"> {
  const { excuses, category, reason } = CELEBRITY_POOLS[player.celebrityType ?? "legend"];
  const when = timing === "any" ? (rng.random() < 0.5 ? "day_before" : "match_day") : timing;
  const { text, emoji } = pickFresh(rng, excuses, usedTexts);
  return { category, timing: when, reason, emoji, smsText: text };
}
