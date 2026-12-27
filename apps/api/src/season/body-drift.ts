/**
 * Váha v čase a růst dorostu (postava, část 2).
 * Spec: docs/superpowers/specs/2026-10-08-player-body-drift-design.md
 *
 * Váha se denně hýbe podle toho, co hráč dělal: hospoda přidává, trénink ubírá, zranění přidává
 * a tělo táhne zpátky k přirozené váze podle postavy a věku. Přes léto se posune podle chování,
 * dorost do 18 let roste. Z váhy pak část 1 (generators/physicals.ts) počítá úpravy vlastností.
 */

import { ROLE_DEFS } from "@okresni-masina/shared";
import type { Rng } from "../generators/rng";
import { createRng } from "../generators/rng";
import { BODY_WEIGHT_FACTOR, fitWeight, idealWeight, isBodyType, minFitWeight } from "../generators/physicals";
import { logger } from "../lib/logger";
import { seedFromString } from "../lib/seed";
import { sendSystemSMS } from "../messaging/system-sms";
import { sendFromRole } from "../staff/staff-member";

/** Jakou část rozdílu k přirozené váze tělo za den srovná. */
const NATURAL_PULL = 0.006;
/** Večer v hospodě, násobí se (0,5 + alkohol / 100). */
const PUB_VISIT_KG = 0.08;
const TRAINING_KG = -0.03;
const CONDITIONING_KG = -0.07;
/** Hráč s podváhou, o kterého se klub stará: trénink s posilovnou a jídlem přidá. */
const TRAINING_GAIN_KG = 0.03;
const INJURED_KG = 0.03;
const MIN_WEIGHT = 50;
const MAX_WEIGHT = 140;
/** Od kolika let přirozená váha roste a o kolik za rok. */
const AGE_GAIN_FROM = 28;
const AGE_GAIN_PER_YEAR = 0.005;
const SUMMER_CAP = 3;
/** Nárůst za ~4 týdny, od kterého štáb napíše SMS, a pauza mezi SMS o stejném hráči. */
export const WEIGHT_ALERT_KG = 3;
const WEIGHT_SMS_COOLDOWN_DAYS = 30;

export type TrainingToday = "conditioning" | "other" | null;
export type SummerEvent = "fit" | "rusty" | "injury" | null;
export type WeightSmsCause = "pub" | "idle" | "injury";

export interface DailyBodyInput {
  weight: number;
  /** Přirozená váha, null = chybí výška nebo postava, tělo pak netáhne nikam. */
  natural: number | null;
  pubVisit: boolean;
  alcohol: number;
  training: TrainingToday;
  injured: boolean;
  /** Násobek přírůstku z hospody (vybavení Váha a jídelníček, slib z SMS). Chybí = 1. */
  pubMul?: number;
  /** Násobek tahu k přirozené váze shora (vybavení). Chybí = 1. */
  pullMul?: number;
  /** Kg navíc dolů v den tréninku, když je hráč na plánu hubnutí. Chybí = 0. */
  planLoss?: number;
  /**
   * Péče (vybavení, slib, plán): kam až smí trénink a jídelníček hráče stáhnout, typicky váha
   * bez postihu (`fitWeight`, nejvýš přirozená). Chybí = jen na přirozenou váhu.
   */
  careFloor?: number | null;
  /** Kg každý den z jídelníčku (vybavení úrovně 2 a 3): dolů nad `careFloor`, nahoru pod `careCeiling`. Chybí = 0. */
  dietLoss?: number;
  /**
   * Péče u podváhy: kam až smí trénink, jídelníček a plán nabírání hráče dostat, typicky dolní
   * hranice váhy bez postihu (`minFitWeight`). Chybí = nikam, hráč pod ní nenabírá.
   */
  careCeiling?: number | null;
  /** Kg navíc nahoru v den tréninku, když je hráč na plánu nabírání. Chybí = 0. */
  planGain?: number;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const round1 = (v: number) => Math.round(v * 10) / 10;

/** naturalBase, ze kterého naturalWeight pro daný věk vyjde právě `weight`. */
export function naturalBaseFor(weight: number, age: number): number {
  return weight / (1 + Math.max(0, age - AGE_GAIN_FROM) * AGE_GAIN_PER_YEAR);
}

/**
 * Přirozená váha, ke které tělo táhne. Vlastní `physical.naturalBase` má přednost: stávajícím
 * hráčům ho migrace 0255 nastavila na jejich váhu, aby je tah nikam nehnal. Bez něj ideál
 * podle výšky × postava. Od 28 let mírně roste.
 */
export function naturalWeight(physical: Record<string, unknown>, age: number): number | null {
  const ageMul = 1 + Math.max(0, age - AGE_GAIN_FROM) * AGE_GAIN_PER_YEAR;
  const base = physical.naturalBase;
  if (typeof base === "number" && base > 0) return base * ageMul;
  const height = physical.height;
  if (typeof height !== "number" || !(height > 0) || !isBodyType(physical.bodyType)) return null;
  return idealWeight(height) * BODY_WEIGHT_FACTOR[physical.bodyType] * ageMul;
}

/** Změna váhy za jeden herní den (kg, nezaokrouhlená). */
export function dailyWeightChange(input: DailyBodyInput): number {
  // Podváha s péčí: dokud je hráč pod hranicí, nic ho netáhne dolů (přirozená váha = hranice).
  const ceiling = input.careCeiling ?? null;
  const natural = ceiling !== null && input.natural !== null ? Math.max(input.natural, ceiling) : input.natural;
  const above = natural === null ? 0 : input.weight - natural;
  // Tělo táhne jen shora: kdo je nad přirozenou váhou, vrací se k ní. Kdo shodil pod ni,
  // kila si drží, jinak by tah hubnoucímu hráči na plánu ubíral to, co shodil.
  let change = above > 0 ? -NATURAL_PULL * (input.pullMul ?? 1) * above : 0;
  if (input.pubVisit) change += PUB_VISIT_KG * (0.5 + input.alcohol / 100) * (input.pubMul ?? 1);
  const burn = input.training === "conditioning" ? CONDITIONING_KG : input.training === "other" ? TRAINING_KG : 0;
  const onPlan = input.training !== null && !!input.planLoss;
  // Běžný trénink a jídelníček srazí váhu nejvýš na dno: přirozenou váhu, u hráče, o kterého se
  // klub stará, na váhu bez postihu. Bez dna by dříč bez tahu zespodu hubl donekonečna.
  // Hráč na plánu hubnutí trénuje bez dna, plán je na nadváhu.
  const baseFloor = input.careFloor ?? natural;
  const floor = baseFloor !== null && ceiling !== null ? Math.max(baseFloor, ceiling) : baseFloor;
  const room = floor === null ? null : Math.max(0, input.weight - floor);
  const diet = room === null ? input.dietLoss ?? 0 : Math.min(input.dietLoss ?? 0, room);
  if (onPlan) change += burn - (input.planLoss ?? 0) - diet;
  else change -= room === null ? -burn + diet : Math.min(-burn + diet, room);
  // Podváha s péčí: trénink, jídelníček a plán nabírání přidají, nejvýš k dolní hranici ideálu.
  const headroom = ceiling === null ? 0 : Math.max(0, ceiling - input.weight);
  if (headroom > 0) {
    const gain = (input.dietLoss ?? 0) + (input.training !== null ? TRAINING_GAIN_KG + (input.planGain ?? 0) : 0);
    change += Math.min(gain, headroom);
  }
  if (input.injured) change += INJURED_KG;
  return change;
}

// ── Páky manažera (část 3) ──────────────────────────────────────────────────────

/** Slib z SMS: dokud platí, přírůstek z hospody je čtvrtinový. */
export const PLEDGE_PUB_MUL = 0.25;

/**
 * Plán hubnutí kondičního trenéra: kolik kg navíc hráč shodí v den, kdy trénoval.
 * `trainerStrength` 0–1 (rowEffectiveness / 20), pracovitost 0–100.
 */
export function weightPlanDailyLoss(trainerStrength: number, workRate: number): number {
  const s = Math.max(0, Math.min(1, trainerStrength));
  return (0.10 + 0.15 * s) * (0.75 + workRate / 200);
}

/** Plán nabírání: svaly rostou pomaleji, než jde dolů tuk, proto 0,6 × plán hubnutí. */
export function weightGainDailyAmount(trainerStrength: number, workRate: number): number {
  return 0.6 * weightPlanDailyLoss(trainerStrength, workRate);
}

const NUTRITION_PUB_REDUCTION = [0, 0.2, 0.35, 0.5];
const NUTRITION_PULL_BONUS = [0, 0, 0.25, 0.5];
/** Jídelníček: kg dolů za den u hráče nad váhou bez postihu (×stav). */
const NUTRITION_DIET_LOSS = [0, 0, 0.01, 0.02];

export interface NutritionEffects {
  pubMul: number;
  pullMul: number;
  dietLoss: number;
  /** Klub se o váhu stará: trénink smí hráče stáhnout až na váhu bez postihu. */
  cared: boolean;
}

const NO_NUTRITION: NutritionEffects = { pubMul: 1, pullMul: 1, dietLoss: 0, cared: false };

/** Vybavení „Váha a jídelníček“ podle úrovně a stavu: hospoda, tah shora, jídelníček, péče. */
export function nutritionEffects(level: number, condition: number): NutritionEffects {
  const lvl = Math.max(0, Math.min(3, Math.round(level)));
  const c = Math.max(0, Math.min(100, condition)) / 100;
  return {
    pubMul: 1 - NUTRITION_PUB_REDUCTION[lvl] * c,
    pullMul: 1 + NUTRITION_PULL_BONUS[lvl] * c,
    dietLoss: NUTRITION_DIET_LOSS[lvl] * c,
    cared: lvl > 0 && c > 0,
  };
}

/** Nová váha: na setiny kg, v rozsahu 50–140. */
export function applyDailyWeight(weight: number, change: number): number {
  return round2(Math.max(MIN_WEIGHT, Math.min(MAX_WEIGHT, weight + change)));
}

/** Změna váhy přes léto podle chování a letního příběhu, nejvýš ±3 kg. */
export function summerWeightChange(input: { alcohol: number; age: number; event: SummerEvent }): number {
  let change = 1;
  if (input.alcohol > 60) change += 1;
  if (input.age >= 30) change += 0.5;
  if (input.event === "fit") change -= 2.5;
  else if (input.event === "rusty" || input.event === "injury") change += 1;
  return Math.max(-SUMMER_CAP, Math.min(SUMMER_CAP, change));
}

/** O kolik cm hráč vyroste, když dosáhne věku `newAge`. */
export function youthGrowthCm(rng: Rng, newAge: number): number {
  if (newAge <= 17) return rng.int(2, 4);
  if (newAge === 18) return rng.int(1, 2);
  return 0;
}

/** Váha po růstu se stejným BMI. */
export function grownWeight(weight: number, oldHeightCm: number, newHeightCm: number): number {
  return round2(weight * (newHeightCm / oldHeightCm) ** 2);
}

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso.slice(0, 10)) - Date.parse(fromIso.slice(0, 10))) / 86400000);
}

/**
 * Změna proti záznamu nejbližšímu 28 dnům zpět, bere se jen záznam starý `minDays`–`maxDays` dní.
 * Na desetiny kg, null bez vhodného záznamu.
 */
export function weightTrend(
  current: number,
  entries: ReadonlyArray<{ gameDate: string; weight: number }>,
  today: string,
  minDays = 14,
  maxDays = 42,
): number | null {
  let best: { weight: number; distance: number } | null = null;
  for (const e of entries) {
    const age = daysBetween(e.gameDate, today);
    if (age < minDays || age > maxDays) continue;
    const distance = Math.abs(age - 28);
    if (!best || distance < best.distance) best = { weight: e.weight, distance };
  }
  return best ? round1(current - best.weight) : null;
}

/** Má štáb poslat SMS? Nárůst aspoň 3 kg a od poslední takové SMS aspoň 30 dní. */
export function weightAlertDue(input: { gain: number | null; lastSmsAt: string | null; today: string }): boolean {
  if (input.gain === null || input.gain < WEIGHT_ALERT_KG) return false;
  return !input.lastSmsAt || daysBetween(input.lastSmsAt, input.today) >= WEIGHT_SMS_COOLDOWN_DAYS;
}

/** Hlavní příčina přibírání pro text SMS. */
export function weightSmsCause(input: { injured: boolean; pubVisits28d: number }): WeightSmsCause {
  if (input.injured) return "injury";
  if (input.pubVisits28d >= 6) return "pub";
  return "idle";
}

const WEIGHT_SMS_TEXTS: Record<WeightSmsCause, string[]> = {
  pub: [
    "Trenére, {name} za poslední měsíc přibral {kg} kg. V hospodě sedí skoro každý večer a na tréninku pak funí.",
    "{name} je o {kg} kg těžší než před měsícem. Štamgast U Pralesa, to je na něm vidět.",
    "Trenére, {name} nabral za měsíc {kg} kg. Pivo mu chutná víc než běhání, chtělo by to s ním promluvit.",
    "{name} má o {kg} kg víc a v hospodě už má vlastní židli. Jedno s druhým souvisí.",
    "Vážili jsme kádr. {name}: plus {kg} kg za měsíc. Hospodský by mohl vyprávět.",
    "Trenére, {name} přibral {kg} kg. Utopence nepočítá, my jo.",
  ],
  idle: [
    "{name} přibral za měsíc {kg} kg. Na tréninky skoro nechodí a je to na něm vidět.",
    "Trenére, {name} má za poslední měsíc {kg} kg navíc. Kdo netrénuje, ten roste do šířky.",
    "{name} je o {kg} kg těžší. Tréninky vynechává a v souboji už nestíhá.",
    "Trenére, {name} přibral {kg} kg. Bez tréninku se to samo neshodí.",
    "Vážili jsme kádr. {name}: plus {kg} kg za měsíc. Dres si řekl o větší číslo.",
    "{name} má navíc {kg} kg a do kopce to je slyšet. Chtělo by to víc běhat.",
  ],
  injury: [
    "{name} je po zranění o {kg} kg těžší. Až se dá dohromady, chtělo by to s ním zabrat.",
    "Trenére, {name} za měsíc na marodce přibral {kg} kg. Po návratu ho čeká pořádná dřina.",
    "{name} sedí doma se zraněním a nabral {kg} kg. Hlídejte mu to, ať se vrátí v kondici.",
    "Trenére, {name} se nemůže hýbat, ale jíst ano. Za měsíc plus {kg} kg.",
    "{name} na marodce přibral {kg} kg. Až ho doktor pustí, začneme zlehka.",
  ],
};

/** Text SMS od štábu o přibírání. Kila s desetinnou čárkou. */
export function weightSmsText(rng: Rng, cause: WeightSmsCause, name: string, kg: number): string {
  const template = rng.pick(WEIGHT_SMS_TEXTS[cause]);
  return template.replace("{name}", name).replace("{kg}", kg.toFixed(1).replace(".", ","));
}

// ── Orchestrace nad D1 ──────────────────────────────────────────────────────────

const M = "body-drift";

function parseJson(raw: unknown, what: string, playerId: string): Record<string, unknown> | null {
  try {
    return raw ? JSON.parse(raw as string) as Record<string, unknown> : {};
  } catch (e) {
    logger.warn({ module: M, playerId }, `parse ${what}`, e);
    return null;
  }
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function shiftDate(isoDay: string, days: number): string {
  const d = new Date(`${isoDay.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

interface DriftPlayerRow {
  id: string; team_id: string; first_name: string; last_name: string; age: number;
  physical: string | null; personality: string | null; life_context: string | null;
}

/**
 * Denní změna váhy hráčů týmů, které denní tick trénuje. Volá se po vygenerování dnešní
 * hospody. V pondělí navíc týdenní záznam do `weight_log`, úklid záznamů starších než rok
 * a SMS od štábu o hráčích, kteří za ~4 týdny přibrali 3 kg a víc.
 */
export async function processDailyBodyDrift(
  db: D1Database,
  opts: { teamIds: readonly string[]; trainedToday: ReadonlyMap<string, "conditioning" | "other">; gameDate: string; isMonday: boolean },
): Promise<{ updated: number; logged: number; sms: number }> {
  const result = { updated: 0, logged: 0, sms: 0 };
  if (opts.teamIds.length === 0) return result;
  const gameDate = opts.gameDate.slice(0, 10);

  if (opts.isMonday) {
    await db.prepare("DELETE FROM weight_log WHERE game_date < ?").bind(shiftDate(gameDate, -365)).run()
      .catch((e) => logger.warn({ module: M }, "prune weight log", e));
  }

  for (const teamIds of chunks(opts.teamIds, 40)) {
    const ph = teamIds.map(() => "?").join(",");
    const players = await db.prepare(
      `SELECT id, team_id, first_name, last_name, age, physical, personality, life_context FROM players
        WHERE team_id IN (${ph}) AND (status IS NULL OR status = 'active')`,
    ).bind(...teamIds).all<DriftPlayerRow>()
      .catch((e) => { logger.warn({ module: M }, "load players", e); return { results: [] as DriftPlayerRow[] }; });

    // Včerejší hospoda: je uzavřená. Dnešní session ještě může přes den přepsat trenér posezením.
    const pubToday = new Set<string>();
    const pubRows = await db.prepare(`SELECT attendees FROM pub_sessions WHERE game_date = ? AND team_id IN (${ph})`)
      .bind(shiftDate(gameDate, -1), ...teamIds).all<{ attendees: string }>()
      .catch((e) => { logger.warn({ module: M }, "load pub sessions", e); return { results: [] as { attendees: string }[] }; });
    for (const r of pubRows.results) {
      try {
        for (const a of JSON.parse(r.attendees) as Array<{ playerId?: string }>) if (a.playerId) pubToday.add(a.playerId);
      } catch (e) {
        logger.warn({ module: M }, "parse pub attendees", e);
      }
    }

    // Podle hráče, ne podle týmu zranění: kdo se zranil u předchozího klubu, je zraněný i teď.
    const injuredRows = await db.prepare(
      `SELECT DISTINCT player_id FROM injuries WHERE days_remaining > 0 AND COALESCE(osobni_volno, 0) = 0
         AND player_id IN (SELECT id FROM players WHERE team_id IN (${ph}))`,
    ).bind(...teamIds).all<{ player_id: string }>()
      .catch((e) => { logger.warn({ module: M }, "load injuries", e); return { results: [] as { player_id: string }[] }; });
    const injured = new Set(injuredRows.results.map((r) => r.player_id));

    // Páky manažera (část 3): vybavení „Váha a jídelníček“ (U21 bere vybavení áčka),
    // plány hubnutí kondičního trenéra a sliby z SMS (life_context.dietPledgeUntil).
    type TeamRow = { id: string; user_id: string | null; parent_user_id: string | null; team_type: string | null; parent_team_id: string | null };
    const teamRows = await db.prepare(
      `SELECT t.id, t.user_id, parent.user_id AS parent_user_id, t.team_type, t.parent_team_id
         FROM teams t LEFT JOIN teams parent ON parent.id = t.parent_team_id
        WHERE t.id IN (${ph})`,
    ).bind(...teamIds).all<TeamRow>()
      .catch((e) => { logger.warn({ module: M }, "load teams for equipment", e); return { results: [] as TeamRow[] }; });
    const ownerOf = new Map(teamRows.results.map((t) => [t.id, t.team_type === "u21" && t.parent_team_id ? t.parent_team_id : t.id]));
    // Postava se mění i hráčům AI klubů, SMS od štábu ale dostane jen člověk (U21 přes áčko).
    const isHumanUser = (u: string | null) => !!u && u !== "ai";
    const smsTeams = new Set(teamRows.results.filter((t) => isHumanUser(t.user_id) || isHumanUser(t.parent_user_id)).map((t) => t.id));
    const owners = [...new Set(teamIds.map((id) => ownerOf.get(id) ?? id))];
    const equipRows = await db.prepare(
      `SELECT team_id, nutrition, nutrition_condition FROM equipment WHERE team_id IN (${owners.map(() => "?").join(",")})`,
    ).bind(...owners).all<{ team_id: string; nutrition: number | null; nutrition_condition: number | null }>()
      .catch((e) => { logger.warn({ module: M }, "load nutrition equipment", e); return { results: [] as { team_id: string; nutrition: number | null; nutrition_condition: number | null }[] }; });
    const nutritionByOwner = new Map(equipRows.results.map((r) => [r.team_id, nutritionEffects(r.nutrition ?? 0, r.nutrition_condition ?? 0)]));
    const { loadWeightPlanStrengths } = await import("../staff/staff-tasks");
    const plans = await loadWeightPlanStrengths(db, teamIds);
    const gainPlans = await loadWeightPlanStrengths(db, teamIds, "weight_gain");

    const updates: D1PreparedStatement[] = [];
    const newWeights = new Map<string, number>();
    for (const p of players.results) {
      const physical = parseJson(p.physical, "physical", p.id);
      const personality = parseJson(p.personality, "personality", p.id);
      const lifeContext = parseJson(p.life_context, "life_context", p.id);
      if (!physical || !personality) continue;
      const weight = physical.weight;
      if (typeof weight !== "number" || !(weight > 0)) continue;
      const alcohol = typeof personality.alcohol === "number" ? personality.alcohol : 30;
      const workRate = typeof personality.workRate === "number" ? personality.workRate : 50;
      const nutrition = nutritionByOwner.get(ownerOf.get(p.team_id) ?? p.team_id) ?? NO_NUTRITION;
      const pledge = typeof lifeContext?.dietPledgeUntil === "string" && lifeContext.dietPledgeUntil >= gameDate;
      const planStrength = plans.get(p.id);
      const natural = naturalWeight(physical, p.age ?? 25);
      // Péče = vybavení, slib nebo plán: trénink a jídelníček smí hráče stáhnout až na váhu bez postihu.
      const fit = fitWeight(physical);
      const minFit = minFitWeight(physical);
      const gainStrength = gainPlans.get(p.id);
      const cared = nutrition.cared || pledge || planStrength !== undefined || gainStrength !== undefined;
      const careCeiling = cared && minFit !== null && weight < minFit ? minFit : null;
      const next = applyDailyWeight(weight, dailyWeightChange({
        pubMul: nutrition.pubMul * (pledge ? PLEDGE_PUB_MUL : 1),
        pullMul: nutrition.pullMul,
        planLoss: planStrength === undefined ? 0 : weightPlanDailyLoss(planStrength, workRate),
        careFloor: cared && natural !== null && fit !== null ? Math.min(natural, fit) : null,
        careCeiling,
        planGain: gainStrength === undefined ? 0 : weightGainDailyAmount(gainStrength, workRate),
        dietLoss: nutrition.dietLoss,
        weight,
        natural,
        pubVisit: pubToday.has(p.id),
        alcohol,
        training: opts.trainedToday.get(p.id) ?? null,
        injured: injured.has(p.id),
      }));
      newWeights.set(p.id, next);
      // Co hráč s podváhou s péčí nabral, přijme tělo za své: posune se i přirozená váha,
      // jinak by ho po skončení péče tah stáhl zpátky (hubnoucí si kila drží taky).
      const raiseNatural = careCeiling !== null && natural !== null && next > natural;
      if (raiseNatural) {
        updates.push(db.prepare("UPDATE players SET physical = json_set(physical, '$.weight', ?, '$.naturalBase', ?) WHERE id = ?")
          .bind(next, round2(naturalBaseFor(next, p.age ?? 25)), p.id));
      } else if (next !== weight) {
        updates.push(db.prepare("UPDATE players SET physical = json_set(physical, '$.weight', ?) WHERE id = ?").bind(next, p.id));
      }
    }
    for (const batch of chunks(updates, 100)) {
      await db.batch(batch).then(() => { result.updated += batch.length; })
        .catch((e) => logger.warn({ module: M }, "update weights", e));
    }

    if (!opts.isMonday) continue;

    const logs: D1PreparedStatement[] = [];
    for (const p of players.results) {
      const w = newWeights.get(p.id);
      if (w === undefined) continue;
      logs.push(db.prepare(
        `INSERT INTO weight_log (player_id, team_id, game_date, weight, source)
         SELECT ?1, ?2, ?3, ?4, 'weekly'
          WHERE NOT EXISTS (SELECT 1 FROM weight_log WHERE player_id = ?1 AND game_date = ?3 AND source = 'weekly')`,
      ).bind(p.id, p.team_id, gameDate, w));
    }
    for (const batch of chunks(logs, 100)) {
      await db.batch(batch).then((rs) => { result.logged += rs.reduce((s, r) => s + (r.meta?.changes ?? 0), 0); })
        .catch((e) => logger.warn({ module: M }, "insert weight log", e));
    }
    const smsPlayers = players.results.filter((p) => smsTeams.has(p.team_id));
    if (smsPlayers.length > 0) {
      result.sms += await sendWeightAlerts(db, smsPlayers, newWeights, injured, gameDate, ph, teamIds);
    }
  }
  return result;
}

async function sendWeightAlerts(
  db: D1Database,
  players: readonly DriftPlayerRow[],
  newWeights: ReadonlyMap<string, number>,
  injured: ReadonlySet<string>,
  gameDate: string,
  ph: string,
  teamIds: readonly string[],
): Promise<number> {
  // Srovnává se s týdenním záznamem ~4 týdny starým. Kdo měl v posledních 35 dnech letní změnu
  // nebo růst, SMS nedostane: nárůst neudělala hospoda ani lenost a text by lhal.
  const history = await db.prepare(
    `SELECT player_id, game_date, weight, source FROM weight_log
      WHERE player_id IN (SELECT id FROM players WHERE team_id IN (${ph})) AND game_date BETWEEN ? AND ?`,
  ).bind(...teamIds, shiftDate(gameDate, -35), gameDate).all<{ player_id: string; game_date: string; weight: number; source: string }>()
    .catch((e) => { logger.warn({ module: M }, "load weight history", e); return { results: [] as { player_id: string; game_date: string; weight: number; source: string }[] }; });
  const byPlayer = new Map<string, { gameDate: string; weight: number }[]>();
  const nonWeekly = new Set<string>();
  for (const h of history.results) {
    if (h.source !== "weekly") { nonWeekly.add(h.player_id); continue; }
    const list = byPlayer.get(h.player_id) ?? [];
    list.push({ gameDate: h.game_date, weight: h.weight });
    byPlayer.set(h.player_id, list);
  }

  let sent = 0;
  for (const p of players) {
    const current = newWeights.get(p.id);
    const entries = byPlayer.get(p.id);
    if (current === undefined || !entries || nonWeekly.has(p.id)) continue;
    const lifeContext = parseJson(p.life_context, "life_context", p.id);
    if (!lifeContext) continue;
    const gain = weightTrend(current, entries, gameDate, 21, 35);
    const lastSmsAt = typeof lifeContext.weightSmsAt === "string" ? lifeContext.weightSmsAt : null;
    if (!weightAlertDue({ gain, lastSmsAt, today: gameDate })) continue;

    const team = await db.prepare("SELECT team_type, parent_team_id FROM teams WHERE id = ?").bind(p.team_id)
      .first<{ team_type: string | null; parent_team_id: string | null }>()
      .catch((e) => { logger.warn({ module: M }, "load team", e); return null; });
    const recipient = team?.team_type === "u21" && team.parent_team_id ? team.parent_team_id : p.team_id;
    const roles = await db.prepare("SELECT role FROM staff_members WHERE team_id = ? AND role IN ('kondicni_trener', 'maser')")
      .bind(recipient).all<{ role: string }>()
      .catch((e) => { logger.warn({ module: M }, "load staff", e); return { results: [] as { role: string }[] }; });
    const hasRole = (r: string) => roles.results.some((x) => x.role === r);
    // „Kapitán týmu“ jako ostatní kapitánské zprávy, ať v telefonu nevznikne druhé vlákno.
    const role = hasRole("kondicni_trener") ? "kondicni_trener" as const : hasRole("maser") ? "maser" as const : null;

    const pubRows = await db.prepare("SELECT attendees FROM pub_sessions WHERE team_id = ? AND game_date > ?")
      .bind(p.team_id, shiftDate(gameDate, -28)).all<{ attendees: string }>()
      .catch((e) => { logger.warn({ module: M }, "load pub history", e); return { results: [] as { attendees: string }[] }; });
    let pubVisits28d = 0;
    for (const r of pubRows.results) {
      try {
        if ((JSON.parse(r.attendees) as Array<{ playerId?: string }>).some((a) => a.playerId === p.id)) pubVisits28d++;
      } catch (e) {
        logger.warn({ module: M }, "parse pub history", e);
      }
    }

    const rng = createRng(seedFromString(`${p.id}:${gameDate}:weight-sms`));
    const text = weightSmsText(rng, weightSmsCause({ injured: injured.has(p.id), pubVisits28d }), `${p.first_name} ${p.last_name}`, gain!);
    if (role) await sendFromRole(db, recipient, role, text, { name: ROLE_DEFS[role].label, title: ROLE_DEFS[role].label });
    else await sendSystemSMS(db, recipient, "Kapitán týmu", text);
    await db.prepare("UPDATE players SET life_context = json_set(COALESCE(life_context, '{}'), '$.weightSmsAt', ?) WHERE id = ?")
      .bind(gameDate, p.id).run()
      .catch((e) => logger.warn({ module: M }, "mark weight sms", e));
    sent++;
  }
  return sent;
}

/**
 * Zápisy změny váhy přes léto pro kádr jednoho týmu (letní souhrn, jednou za sezónu).
 * `updates` jdou do dávky s ostatními letními efekty, `logs` (weight_log) zvlášť: kdyby tabulka
 * na produkci chyběla, nesmí s nimi spadnout fyzický bonus ani letní zranění.
 */
export function summerWeightStatements(
  db: D1Database,
  input: {
    teamId: string;
    gameDate: string;
    players: ReadonlyArray<{ id: string; age: number; alcohol: number; weight: number | null }>;
    events: ReadonlyMap<string, SummerEvent>;
  },
): { updates: D1PreparedStatement[]; logs: D1PreparedStatement[] } {
  const updates: D1PreparedStatement[] = [];
  const logs: D1PreparedStatement[] = [];
  for (const p of input.players) {
    if (p.weight === null || !(p.weight > 0)) continue;
    const next = applyDailyWeight(p.weight, summerWeightChange({ alcohol: p.alcohol, age: p.age, event: input.events.get(p.id) ?? null }));
    updates.push(db.prepare("UPDATE players SET physical = json_set(physical, '$.weight', ?) WHERE id = ?").bind(next, p.id));
    logs.push(db.prepare("INSERT INTO weight_log (player_id, team_id, game_date, weight, source) VALUES (?, ?, ?, ?, 'summer')")
      .bind(p.id, input.teamId, input.gameDate.slice(0, 10), next));
  }
  return { updates, logs };
}

/**
 * Růst dorostu po zestárnutí na konci sezóny. Roste jen hráč se zbývajícím růstem
 * (`physical.growthLeft`, nastavuje generátor): do 17 let o 2–4 cm, v 18 dorovná zbytek.
 * Stávající hráči ho nemají, jejich výška je už dospělá. Váha a přirozená váha se stejným BMI.
 * Historii váhy plní jen lidské týmy (a jejich U21), AI roste bez záznamů.
 * Volá se hned za dospíváním (`dospejMladeHrace`). Vrací počet hráčů, kteří vyrostli.
 */
export async function growYoungPlayers(db: D1Database, teamId: string, gameDate: string): Promise<number> {
  const rows = await db.prepare(
    "SELECT id, age, physical FROM players WHERE team_id = ? AND age <= 18 AND (status IS NULL OR status = 'active')",
  ).bind(teamId).all<{ id: string; age: number; physical: string | null }>()
    .catch((e) => { logger.warn({ module: M, teamId }, "load young players", e); return { results: [] as { id: string; age: number; physical: string | null }[] }; });
  if (rows.results.length === 0) return 0;

  const team = await db.prepare(
    `SELECT t.user_id, parent.user_id AS parent_user_id FROM teams t LEFT JOIN teams parent ON parent.id = t.parent_team_id WHERE t.id = ?`,
  ).bind(teamId).first<{ user_id: string | null; parent_user_id: string | null }>()
    .catch((e) => { logger.warn({ module: M, teamId }, "load team owner", e); return null; });
  const human = !!team && ((!!team.user_id && team.user_id !== "ai") || (!!team.parent_user_id && team.parent_user_id !== "ai"));

  const stmts: D1PreparedStatement[] = [];
  let grown = 0;
  for (const r of rows.results) {
    const physical = parseJson(r.physical, "physical", r.id);
    if (!physical) continue;
    const height = physical.height;
    const left = physical.growthLeft;
    if (typeof height !== "number" || !(height > 0) || typeof left !== "number" || left <= 0) continue;
    const roll = youthGrowthCm(createRng(seedFromString(`${r.id}:growth:${r.age}`)), r.age);
    const cm = r.age >= 18 ? left : Math.min(left, roll);
    if (cm <= 0) continue;
    const newHeight = height + cm;
    const ratio = (newHeight / height) ** 2;
    const next: Record<string, unknown> = { ...physical, height: newHeight };
    if (left - cm > 0) next.growthLeft = left - cm;
    else delete next.growthLeft;
    if (typeof physical.weight === "number" && physical.weight > 0) next.weight = grownWeight(physical.weight, height, newHeight);
    if (typeof physical.naturalBase === "number" && physical.naturalBase > 0) next.naturalBase = round2(physical.naturalBase * ratio);
    stmts.push(db.prepare("UPDATE players SET physical = ? WHERE id = ?").bind(JSON.stringify(next), r.id));
    if (human && typeof next.weight === "number") {
      stmts.push(db.prepare("INSERT INTO weight_log (player_id, team_id, game_date, weight, source) VALUES (?, ?, ?, ?, 'growth')")
        .bind(r.id, teamId, gameDate.slice(0, 10), next.weight));
    }
    grown++;
  }
  for (const batch of chunks(stmts, 100)) {
    await db.batch(batch).catch((e) => logger.warn({ module: M, teamId }, "apply youth growth", e));
  }
  return grown;
}
