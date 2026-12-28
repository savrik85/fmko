/**
 * Vybavení U21: osm věcí do zápasu. Buď je zdědí po áčku, když áčko dostane lepší, nebo jí je
 * klub koupí a opraví za polovinu. Trénuje se dál na vybavení klubu, takže nic dalšího U21 nemá.
 * Prodat ani zastavit je nejde.
 */

import {
  CATEGORY_LABELS, REPAIR_THRESHOLD, getLevelDescription, getRepairCost, getUpgradeEffectLabel, getUpgradeOptions,
  type LockDetail, type UpgradeOption,
} from "../equipment/equipment-generator";
import { activeSeasonNumber, matchesPlayed, splitEquipmentRow, type EquipmentRow } from "../equipment/equipment-service";
import { logger } from "../lib/logger";
import { recordTransaction } from "../season/finance-processor";
import type { ServiceError } from "./lineup";

export const U21_GEAR = [
  "balls", "jerseys", "first_aid", "boots_stock", "water_bottles", "goalkeeper_gear", "winter_gear", "sports_drinks",
] as const;

export interface U21GearItem {
  category: string;
  label: string;
  level: number;
  condition: number;
  /** Jak kus vypadá, stejnými slovy jako u áčka. */
  description: string;
  /** Co dělá v zápase. Null, když U21 věc nemá. */
  effect: string | null;
  upgrade: {
    level: number; cost: number; description: string; effect: string;
    locked: boolean; lockReason: string | null; lockDetail: LockDetail | null; lockHint: string | null;
  } | null;
  /** Null, když opravovat není co. */
  repairCost: number | null;
}

const fail = (status: ServiceError["status"], error: string): ServiceError => ({ ok: false, status, error });
const NOT_U21_GEAR = fail(400, "Tohle vybavení U21 nemá.");
const NO_U21 = fail(404, "Klub nemá U21.");
const NO_MONEY = fail(400, "Nedostatek peněz");
const CHANGED = fail(409, "Stav vybavení se mezitím změnil, načti stránku znovu");

/** Kategorie jde do SQL jako název sloupce, proto jen z pevného seznamu. */
const isU21Gear = (category: string): boolean => (U21_GEAR as readonly string[]).includes(category);
const halfPrice = (seniorPrice: number): number => Math.round(seniorPrice / 2);

/** Míče áčka zlepšují i trénink. U21 trénuje na míčích klubu, vlastní jí pomůžou jen v zápase. */
const BALLS_EFFECT = ["", "+1 technika v zápase", "+3 technika v zápase", "+4 technika v zápase"];
const gearEffect = (category: string, level: number): string => (category === "balls" ? BALLS_EFFECT[level] : getUpgradeEffectLabel(category, level));

async function u21TeamOf(db: D1Database, clubId: string): Promise<string | null> {
  const row = await db.prepare("SELECT id FROM teams WHERE parent_team_id = ? AND team_type = 'u21'").bind(clubId).first<{ id: string }>();
  return row?.id ?? null;
}

/** U21 bez řádku vybavení nic nemá. Prázdný řádek vznikne až s prvním kusem. */
const ensureGearRow = (db: D1Database, u21TeamId: string) => db.prepare("INSERT OR IGNORE INTO equipment (id, team_id) VALUES (?, ?)")
  .bind(crypto.randomUUID(), u21TeamId).run();

interface GearState {
  u21TeamId: string;
  budget: number;
  levels: Record<string, number>;
  conditions: Record<string, number>;
  /** Nabídka z ceníku áčka i s jeho zámky, ceny ještě celé. */
  upgrades: Map<string, UpgradeOption>;
}

async function loadGearState(db: D1Database, clubId: string): Promise<GearState | null> {
  const u21TeamId = await u21TeamOf(db, clubId);
  if (!u21TeamId) return null;
  const [row, club, matches, season] = await Promise.all([
    db.prepare("SELECT * FROM equipment WHERE team_id = ?").bind(u21TeamId).first<EquipmentRow>(),
    db.prepare("SELECT budget, reputation FROM teams WHERE id = ?").bind(clubId).first<{ budget: number; reputation: number }>(),
    matchesPlayed(db, clubId, "u21 equipment"),
    activeSeasonNumber(db, "u21 equipment"),
  ]);
  const { levels, conditions } = splitEquipmentRow(row ?? {});
  const options = getUpgradeOptions(levels, club?.reputation ?? 0, matches, season);
  return { u21TeamId, budget: club?.budget ?? 0, levels, conditions, upgrades: new Map(options.map((o) => [o.category, o])) };
}

/** Osm věcí U21 se stavem, nabídkou a cenou opravy. Null = klub nemá U21. */
export async function loadU21Gear(db: D1Database, clubId: string): Promise<U21GearItem[] | null> {
  const state = await loadGearState(db, clubId);
  if (!state) return null;
  return U21_GEAR.map((category) => {
    const level = state.levels[category];
    const condition = state.conditions[`${category}_condition`];
    const next = state.upgrades.get(category);
    return {
      category, label: CATEGORY_LABELS[category], level, condition,
      description: getLevelDescription(category, level),
      effect: level > 0 ? gearEffect(category, level) : null,
      upgrade: next ? {
        level: next.nextLevel, cost: halfPrice(next.cost), description: next.description, effect: gearEffect(category, next.nextLevel),
        locked: next.locked, lockReason: next.lockReason ?? null, lockDetail: next.lockDetail ?? null, lockHint: next.lockHint ?? null,
      } : null,
      repairCost: level > 0 && condition < REPAIR_THRESHOLD ? halfPrice(getRepairCost(category, level, condition)) : null,
    };
  });
}

/** Koupí U21 vlastní kus o úroveň lepší. Platí áčko, odemyká se podle něj. */
export async function buyU21Gear(db: D1Database, clubId: string, category: string): Promise<{ ok: true; cost: number; newLevel: number } | ServiceError> {
  if (!isU21Gear(category)) return NOT_U21_GEAR;
  const state = await loadGearState(db, clubId);
  if (!state) return NO_U21;
  const next = state.upgrades.get(category);
  if (!next) return fail(400, "Lepší už koupit nejde.");
  if (next.locked) return fail(400, next.lockReason ?? "Zamčeno");
  const cost = halfPrice(next.cost);
  if (state.budget < cost) return NO_MONEY;

  await ensureGearRow(db, state.u21TeamId);
  // Podmínka na dosavadní úroveň: ze dvou stejných požadavků projde jeden a jen ten zaplatí.
  const bought = await db.prepare(`UPDATE equipment SET ${category} = ?, ${category}_condition = 100 WHERE team_id = ? AND ${category} = ?`)
    .bind(next.nextLevel, state.u21TeamId, next.currentLevel).run();
  if (bought.meta.changes === 0) return CHANGED;
  await pay(db, clubId, "equipment_upgrade", cost, `Vybavení U21: ${next.label} → úroveň ${next.nextLevel}`);
  return { ok: true, cost, newLevel: next.nextLevel };
}

/** Opraví kus U21 na 100 %. Platí áčko. */
export async function repairU21Gear(db: D1Database, clubId: string, category: string): Promise<{ ok: true; cost: number } | ServiceError> {
  if (!isU21Gear(category)) return NOT_U21_GEAR;
  const state = await loadGearState(db, clubId);
  if (!state) return NO_U21;
  const level = state.levels[category];
  const condition = state.conditions[`${category}_condition`];
  if (level === 0) return fail(400, "Tohle U21 ještě nemá, opravovat není co.");
  if (condition >= REPAIR_THRESHOLD) return fail(400, `Stav je ${condition} %, opravovat není co.`);
  const cost = halfPrice(getRepairCost(category, level, condition));
  if (state.budget < cost) return NO_MONEY;

  const repaired = await db.prepare(`UPDATE equipment SET ${category}_condition = 100 WHERE team_id = ? AND ${category} = ? AND ${category}_condition = ?`)
    .bind(state.u21TeamId, level, condition).run();
  if (repaired.meta.changes === 0) return CHANGED;
  await pay(db, clubId, "equipment_expense", cost, `Oprava vybavení U21: ${CATEGORY_LABELS[category]} (ze stavu ${condition} %)`);
  return { ok: true, cost };
}

/** Kus už U21 má, takže platba projde, i kdyby mezitím jiná srazila klub do minusu. */
const pay = (db: D1Database, clubId: string, type: "equipment_upgrade" | "equipment_expense", cost: number, description: string) =>
  recordTransaction(db, clubId, type, -cost, description, new Date().toISOString(), undefined, { allowNegative: true });

/**
 * Áčko dostalo lepší kus, starý převezme U21 ve stavu, v jakém je. Jen když je lepší než ten její:
 * vyšší úroveň, nebo stejná v lepším stavu. Vrací, jestli si U21 polepšila.
 */
export async function handDownGear(db: D1Database, clubId: string, category: string, old: { level: number; condition: number }): Promise<boolean> {
  if (!isU21Gear(category) || old.level <= 0) return false;
  try {
    const u21TeamId = await u21TeamOf(db, clubId);
    if (!u21TeamId) return false;
    await ensureGearRow(db, u21TeamId);
    const moved = await db.prepare(
      `UPDATE equipment SET ${category} = ?1, ${category}_condition = ?2
        WHERE team_id = ?3 AND (${category} < ?1 OR (${category} = ?1 AND ${category}_condition < ?2))`,
    ).bind(old.level, old.condition, u21TeamId).run();
    return moved.meta.changes > 0;
  } catch (e) {
    // Áčko nový kus má a zaplatilo ho, nákup kvůli tomu nesmí skončit chybou.
    logger.error({ module: "u21-equipment", teamId: clubId }, `starý kus ${category} se k U21 nedostal`, e);
    return false;
  }
}
