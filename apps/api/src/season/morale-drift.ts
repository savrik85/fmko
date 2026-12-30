/**
 * Denní návrat nálady k normálu (krok `morale-drift` denního ticku): nad 55 jde o bod dolů,
 * pod 45 o bod nahoru, mezi tím zůstává. Klub s grilem má obě hranice posunuté výš, pro áčko i pro U21.
 */
import { calculateEffects } from "../equipment/equipment-generator";
import { WAITING_TEAMS_SQL } from "../league/waiting-league";
import { logger } from "../lib/logger";

/** Kluby zavřené čekající ligy stojí i s náladou. */
const PLAYING = `team_id NOT IN (${WAITING_TEAMS_SQL})`;
const MORALE = "json_extract(life_context, '$.morale')";
/** Jeden krok k pásmu 45 až 55 posunutému o `?`. */
const DRIFT_SET = `life_context = json_set(life_context, '$.morale', CASE
  WHEN ${MORALE} > 55 + ?1 THEN ${MORALE} - 1
  WHEN ${MORALE} < 45 + ?1 THEN ${MORALE} + 1
  ELSE ${MORALE} END)`;
/** Týmy klubů s grilem. Gril patří áčku, U21 hraje na stejném hřišti. */
const GRILL_TEAMS = "SELECT id FROM teams WHERE COALESCE(parent_team_id, id) IN (SELECT team_id FROM equipment WHERE club_grill > 0)";

export async function driftMorale(db: D1Database): Promise<void> {
  try {
    await db.prepare(`UPDATE players SET ${DRIFT_SET} WHERE team_id NOT IN (${GRILL_TEAMS}) AND ${PLAYING}`).bind(0).run();
    const grills = await db.prepare(`SELECT team_id, club_grill, club_grill_condition FROM equipment WHERE club_grill > 0 AND ${PLAYING}`)
      .all<{ team_id: string; club_grill: number; club_grill_condition: number }>();
    for (const row of grills.results) {
      const bonus = calculateEffects({ club_grill: row.club_grill }, { club_grill_condition: row.club_grill_condition }).moraleTargetBonus;
      await db.prepare(`UPDATE players SET ${DRIFT_SET} WHERE team_id IN (SELECT id FROM teams WHERE id = ?2 OR parent_team_id = ?2)`).bind(bonus, row.team_id).run()
        .catch((e) => logger.warn({ module: "daily-tick" }, "grill morale drift", e));
    }
  } catch (e) {
    logger.warn({ module: "daily-tick" }, "grill morale drift failed, fallback to plain drift", e);
    await db.prepare(`UPDATE players SET ${DRIFT_SET} WHERE ${PLAYING}`).bind(0).run()
      .catch((e2) => logger.error({ module: "daily-tick" }, "plain morale drift fallback failed", e2));
  }
}
