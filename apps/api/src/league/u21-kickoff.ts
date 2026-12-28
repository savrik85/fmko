/**
 * Jednorázové přepsání výkopu už naplánovaných kol U21 z 18:00 na 17:00 (12/2026). Nová kola
 * dostávají 17:00 rovnou (`u21KickoffAt` v u21-generator.ts). Kolo se hraje podle dne, takže
 * tohle opravuje jen čas, který hra ukazuje. Volá se z admin endpointu, s `dryRun` jen vypíše plán.
 */

import { logger } from "../lib/logger";
import { u21KickoffAt } from "../lib/match-tick-schedule";

const SAMPLE_SIZE = 5;
const BATCH_SIZE = 80;

export interface KickoffMove { from: string; to: string }

/**
 * Čekající kola lig U21 běžící sezóny. Kola bez zápasů a neodehraná kola ze starých sezón
 * (na produkci 36 z první sezóny) se nikdy nehrají, zůstávají beze změny.
 */
export async function moveU21Kickoffs(db: D1Database, opts: { dryRun: boolean }): Promise<{ rounds: number; sample: KickoffMove[] }> {
  const rows = (await db.prepare(
    `SELECT sc.id, sc.scheduled_at FROM season_calendar sc JOIN leagues l ON l.id = sc.league_id
      WHERE l.league_type = 'u21' AND sc.status = 'scheduled'
        AND sc.season_number = (SELECT MAX(number) FROM seasons WHERE status = 'active')
        AND EXISTS (SELECT 1 FROM matches m WHERE m.calendar_id = sc.id)
      ORDER BY sc.scheduled_at, sc.id`,
  ).all<{ id: string; scheduled_at: string }>()).results;
  const moves = rows.map((r) => ({ id: r.id, from: r.scheduled_at, to: u21KickoffAt(new Date(r.scheduled_at)).toISOString() }))
    .filter((m) => m.from !== m.to);
  const result = { rounds: moves.length, sample: moves.slice(0, SAMPLE_SIZE).map(({ from, to }) => ({ from, to })) };
  if (opts.dryRun) return result;
  for (let i = 0; i < moves.length; i += BATCH_SIZE) {
    await db.batch(moves.slice(i, i + BATCH_SIZE).map((m) => db.prepare(
      "UPDATE season_calendar SET scheduled_at = ? WHERE id = ? AND status = 'scheduled' AND scheduled_at = ?",
    ).bind(m.to, m.id, m.from)));
  }
  logger.info({ module: "u21-kickoff" }, `výkop U21 přepsán u ${moves.length} kol`);
  return result;
}
