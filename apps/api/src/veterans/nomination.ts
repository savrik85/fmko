/** Nominace: nejlepších šestnáct hráčů každé ligy a pořadí náhradníků, sestavuje ji hra. */

import { runOnce } from "../events/event-steps";
import { logger } from "../lib/logger";
import { suggestSquad } from "./rules";
import { loadPool, loadSquads, M, type CupRow, type PoolPlayer } from "./store";

function orderStatements(db: D1Database, squadId: string, ids: readonly string[], pool: readonly PoolPlayer[]): D1PreparedStatement[] {
  return ids.map((id, i) => {
    const player = pool.find((p) => p.playerId === id)!;
    return db.prepare("INSERT INTO veteran_players (squad_id, player_id, team_id, position, place) VALUES (?, ?, ?, ?, ?)")
      .bind(squadId, id, player.clubId, player.position, i + 1);
  });
}

/** V den nominace sestaví všechny výběry a pustí soutěž. Opakovaně nic. */
export async function closeNominations(db: D1Database, cup: CupRow, now: Date): Promise<boolean> {
  if (cup.status !== "nomination" || now.toISOString() < cup.nomination_ends_at) return false;
  const squads = await loadSquads(db, cup.id);
  const stmts: D1PreparedStatement[] = [];
  for (const squad of squads) {
    const pool = await loadPool(db, squad.league_id);
    const { squad: chosen, reserves } = suggestSquad(pool);
    stmts.push(...orderStatements(db, squad.id, [...chosen, ...reserves], pool));
  }
  const closed = await runOnce(db, cup.id, "nomination", [
    ...stmts, db.prepare("UPDATE veteran_cups SET status = 'playing' WHERE id = ? AND status = 'nomination'").bind(cup.id),
  ]);
  if (closed) logger.info({ module: M }, `nominace zveřejněné, výběrů ${squads.length}`);
  return closed;
}
