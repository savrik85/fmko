/**
 * Denní opotřebení vybavení: každá věc ztratí bod. Prádelna ho zpomalí klubu i jeho U21,
 * pere se společně.
 */

import { WAITING_TEAMS_SQL } from "../league/waiting-league";
import { logger } from "../lib/logger";

const MODULE = "equipment-wear";

/**
 * team_van ZÁMĚRNĚ vynechán: jeho kondice ovlivňuje commuteMod, který musí zůstat stejný
 * mezi day_before SMS a match_day simulací (jinak divergence absencí). Dodávku „opotřebí" jen zápas/nákup.
 */
export const WEARING_CATEGORIES = [
  "balls", "jerseys", "training_cones", "first_aid", "boots_stock", "bibs", "goalkeeper_gear", "water_bottles", "tactics_board",
  "gym_corner", "training_wall", "club_grill", "fan_drums", "winter_gear", "video_setup", "laundry", "mower", "coffee_maker",
  "sports_drinks", "raffle", "pa_system", "trophy_case", "area_security", "nutrition",
] as const;

/**
 * Šance na -1 bod za den. Při 50 % trvala cesta ze 100 na dno 190 dní, což je
 * půl roku reálného času — vybavení fakticky nechátralo. Na 100 % je to 95 dní
 * a údržba se stává rozhodnutím: buď platíš správce hřiště a pračku, nebo opravy.
 */
const DAILY_WEAR_CHANCE = 100;

const wearSql = (chance: string) => `UPDATE equipment SET ${WEARING_CATEGORIES.map((category) =>
  `${category}_condition = CASE WHEN ${category} > 0 AND (ABS(RANDOM()) % 100) < ${chance}
     THEN MAX(5, ${category}_condition - 1) ELSE ${category}_condition END`).join(", ")}`;

/** Týmy, kterým pere prádelna klubu: áčko a jeho U21. */
const WASHED_TEAMS = "FROM teams t JOIN equipment club ON club.team_id = COALESCE(t.parent_team_id, t.id) WHERE club.laundry > 0";

/** Zavřená čekající liga nehraje ani netrénuje, vybavení se jí neopotřebuje. */
const IN_USE = `team_id NOT IN (${WAITING_TEAMS_SQL})`;

export async function wearEquipment(db: D1Database): Promise<void> {
  const washed = await db.prepare(`SELECT t.id AS teamId, club.laundry AS laundry, club.laundry_condition AS condition ${WASHED_TEAMS}`)
    .all<{ teamId: string; laundry: number; condition: number }>()
    .catch((e) => { logger.warn({ module: MODULE }, "fetch laundry teams", e); return { results: [] }; });

  await db.prepare(`${wearSql(String(DAILY_WEAR_CHANCE))} WHERE team_id NOT IN (SELECT t.id ${WASHED_TEAMS}) AND ${IN_USE}`).run()
    .catch((e) => logger.warn({ module: MODULE }, "equipment condition degradation", e));

  if (washed.results.length === 0) return;
  const withLaundry = db.prepare(`${wearSql("?1")} WHERE team_id = ?2 AND ${IN_USE}`);
  await db.batch(washed.results.map((team) => withLaundry.bind(
    Math.round(DAILY_WEAR_CHANCE * (1 - team.laundry * (team.condition / 100) * 0.15)), team.teamId,
  ))).catch((e) => logger.warn({ module: MODULE }, "equipment degradation with laundry", e));
}
