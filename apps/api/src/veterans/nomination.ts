/** Nominace: pořadí hráčů od vedoucího, a kde ho není nebo to nestihl, sestaví ji hra. */

import { runOnce } from "../events/event-steps";
import { logger } from "../lib/logger";
import type { Outcome } from "./election";
import { nominationProblem, suggestSquad } from "./rules";
import { loadPool, loadSquads, M, SELECT_SQUAD, type CupRow, type PoolPlayer, type SquadRow } from "./store";
import { loadSquadState } from "./travel";

const refuse = (error: string): Outcome => ({ ok: false, error });

function orderStatements(db: D1Database, squadId: string, ids: readonly string[], pool: readonly PoolPlayer[]): D1PreparedStatement[] {
  return [
    db.prepare("UPDATE veteran_players SET place = NULL WHERE squad_id = ?").bind(squadId),
    ...ids.map((id, i) => {
      const player = pool.find((p) => p.playerId === id)!;
      return db.prepare(
        `INSERT INTO veteran_players (squad_id, player_id, team_id, position, place) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (squad_id, player_id) DO UPDATE SET place = excluded.place, position = excluded.position, called_up = 0`,
      ).bind(squadId, id, player.clubId, player.position, i + 1);
    }),
  ];
}

export async function squadOfCoach(db: D1Database, cupId: string, teamId: string): Promise<SquadRow | null> {
  return db.prepare(`${SELECT_SQUAD} WHERE s.cup_id = ? AND s.coach_team_id = ?`).bind(cupId, teamId).first<SquadRow>();
}

/** Uloží nominaci vedoucího. Měnit ji smí i během soutěže, platí pro další zápas. */
export async function saveNomination(db: D1Database, cup: CupRow, teamId: string, ids: string[], now: Date): Promise<Outcome> {
  if (cup.status !== "nomination" && cup.status !== "playing") return refuse("Nominovat teď nejde.");
  const squad = await squadOfCoach(db, cup.id, teamId);
  if (!squad) return refuse("Výběr nevedeš.");
  const { candidates, nominated } = await loadSquadState(db, squad, null);
  const problem = nominationProblem(ids, candidates, new Set(nominated.filter((r) => r.place !== null).map((r) => r.player_id)));
  if (problem) return refuse(problem);
  await db.batch([
    ...orderStatements(db, squad.id, [...new Set(ids)], candidates),
    db.prepare("UPDATE veteran_squads SET nominated_at = ? WHERE id = ?").bind(now.toISOString(), squad.id),
  ]);
  return { ok: true };
}

/** Po uzávěrce doplní nominace, které nikdo neuložil, a pustí soutěž. Opakovaně nic. */
export async function closeNominations(db: D1Database, cup: CupRow, now: Date): Promise<boolean> {
  if (cup.status !== "nomination" || now.toISOString() < cup.nomination_ends_at) return false;
  const missing = (await loadSquads(db, cup.id)).filter((s) => !s.nominated_at);
  const stmts: D1PreparedStatement[] = [];
  for (const squad of missing) {
    const pool = await loadPool(db, squad.league_id);
    const { squad: chosen, reserves } = suggestSquad(pool);
    stmts.push(...orderStatements(db, squad.id, [...chosen, ...reserves], pool));
  }
  const closed = await runOnce(db, cup.id, "nomination", [
    ...stmts, db.prepare("UPDATE veteran_cups SET status = 'playing' WHERE id = ? AND status = 'nomination'").bind(cup.id),
  ]);
  if (closed) logger.info({ module: M }, `nominace uzavřené, ${missing.length} výběrů sestavila hra`);
  return closed;
}
