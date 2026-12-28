/**
 * Střet zájmů funkcionáře: kdy je vztah dvou trenérů tak vyhrocený, že o sobě nesmí rozhodovat.
 * Jedna hranice pro všechny funkce, aby se pokuty, zákazy sázek a případy nerozešly.
 */

/** Od tohohle napětí funkcionář o klubu nerozhoduje sám. */
export const CHAIR_HEAT_LIMIT = 60;

/** Pár se ukládá jen jednou, v libovolném pořadí. Chyba databáze propadne volajícímu. */
export async function hasHeatedRelation(db: D1Database, teamA: string, teamB: string): Promise<boolean> {
  const row = await db.prepare(
    `SELECT heat FROM manager_relations
      WHERE (team_a_id = ? AND team_b_id = ?) OR (team_a_id = ? AND team_b_id = ?)`
  ).bind(teamA, teamB, teamB, teamA).first<{ heat: number }>();
  return (row?.heat ?? 0) >= CHAIR_HEAT_LIMIT;
}
