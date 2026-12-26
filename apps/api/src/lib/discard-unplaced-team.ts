/**
 * Klub, který se při zakládání nedostal do žádné ligy: místo mezitím zabral někdo jiný, nebo
 * zakládání spadlo. Musí zmizet i s kádrem. Jinak ho hráč při dalším pokusu dostane zpátky
 * jako hotový klub, který nemá ligu ani soupeře.
 */

import { logger } from "./logger";

const M = "discard-unplaced-team";

const UNPLACED = "SELECT id FROM teams WHERE id = ?1 AND league_id IS NULL";
const PLAYERS = `SELECT id FROM players WHERE team_id IN (${UNPLACED})`;

/**
 * Smaže klub bez ligy a všechno, co s ním při zakládání vzniklo. Klubu v lize se nedotkne.
 * Jedna dávka: buď zmizí všechno, nebo nic. Vrací, jestli klub zmizel.
 */
export async function discardUnplacedTeam(db: D1Database, teamId: string): Promise<boolean> {
  const statements = [
    `DELETE FROM relationships WHERE player_a_id IN (${PLAYERS}) OR player_b_id IN (${PLAYERS})`,
    `DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE team_id IN (${UNPLACED}))`,
    ...["player_contracts", "players", "managers", "conversations", "stadiums", "equipment", "transactions", "sponsor_contracts"]
      .map((table) => `DELETE FROM ${table} WHERE team_id IN (${UNPLACED})`),
    "DELETE FROM teams WHERE id = ?1 AND league_id IS NULL",
  ];
  try {
    const results = await db.batch(statements.map((sql) => db.prepare(sql).bind(teamId)));
    return (results[results.length - 1].meta.changes ?? 0) > 0;
  } catch (e) {
    logger.error({ module: M, teamId }, "úklid klubu bez ligy", e);
    return false;
  }
}
