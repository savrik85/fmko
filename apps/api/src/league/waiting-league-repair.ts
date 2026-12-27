/**
 * Náprava ligy otevřené po čekání (IV. třída Prachatice, 18. 11. až 26. 12. 2026).
 *
 * Zavřená liga měla vypnuté trenéry AI klubů, ale trávník jí chátral a grémium ji za něj
 * každý týden pokutovalo. Dnes se to zavřené lize neděje (`waiting-league.ts`), tohle srovná,
 * co se stihlo pokazit: trávníky zvedne a na přání vrátí pokuty za trávník.
 */

import { refundSanction } from "../competition/discipline";
import { governingLeagueId } from "../competition/rules";
import { logger } from "../lib/logger";
import { raisePitches } from "../stadium/raise-pitch";

const M = "waiting-league-repair";

export interface OpenedLeagueRepair {
  ok: boolean;
  reason?: string;
  dryRun: boolean;
  pitches: Array<{ name: string; before: number; after: number }>;
  fines: Array<{ name: string; count: number; amount: number; budgetBefore: number; budgetAfter: number }>;
  finesTotal: number;
}

export async function repairOpenedLeague(
  db: D1Database, o: { leagueId: string; pitch: number; refundFines: boolean; dryRun: boolean },
): Promise<OpenedLeagueRepair> {
  const result: OpenedLeagueRepair = { ok: true, dryRun: o.dryRun, pitches: [], fines: [], finesTotal: 0 };
  const league = await db.prepare("SELECT waiting FROM leagues WHERE id = ? AND COALESCE(league_type, 'senior') = 'senior'")
    .bind(o.leagueId).first<{ waiting: number }>();
  if (!league) return { ...result, ok: false, reason: "Soutěž nenalezena." };
  if (league.waiting === 1) return { ...result, ok: false, reason: "Soutěž je pořád zavřená." };

  // Lidský klub ligy trávník dostane taky: ničila mu ho dohnaná kola.
  const { results: teams } = await db.prepare("SELECT id FROM teams WHERE league_id = ?").bind(o.leagueId).all<{ id: string }>();
  result.pitches = (await raisePitches(db, { teamIds: teams.map((t) => t.id), pitch: o.pitch, dryRun: o.dryRun })).pitches;

  // Jen pokuty za trávník z doby, kdy klub nehrál. Klub převzatý člověkem začal s novým účtem.
  const fines = o.refundFines ? (await db.prepare(
    `SELECT c.id, c.team_id, c.amount, t.name, t.budget FROM competition_sanctions c JOIN teams t ON t.id = c.team_id
      WHERE c.league_id = ? AND t.league_id = ? AND t.user_id = 'ai' AND c.status = 'issued'
        AND ((c.kind = 'rule' AND c.reason = 'Hřiště pod hranicí soutěže') OR c.kind = 'pitch')
        AND NOT EXISTS (SELECT 1 FROM matches m WHERE m.league_id = t.league_id AND REPLACE(m.simulated_at, ' ', 'T') <= c.created_at)
      ORDER BY t.name, c.game_date`,
  ).bind(await governingLeagueId(db, o.leagueId), o.leagueId)
    .all<{ id: string; team_id: string; amount: number; name: string; budget: number }>()).results : [];
  const byTeam = new Map<string, OpenedLeagueRepair["fines"][number]>();
  for (const f of fines) {
    const row = byTeam.get(f.team_id) ?? { name: f.name, count: 0, amount: 0, budgetBefore: f.budget, budgetAfter: f.budget };
    row.count += 1;
    row.amount += f.amount;
    row.budgetAfter += f.amount;
    byTeam.set(f.team_id, row);
    result.finesTotal += f.amount;
  }
  result.fines = [...byTeam.values()];
  if (o.dryRun) return result;

  const clock = await db.prepare("SELECT MAX(game_date) AS day FROM teams WHERE league_id = ?").bind(o.leagueId).first<{ day: string | null }>();
  for (const f of fines) {
    await refundSanction(db, f.id, clock?.day ?? new Date().toISOString(), "soutěž tehdy ještě nehrála");
  }
  logger.info({ module: M }, `liga ${o.leagueId}: trávníky ${result.pitches.length}, vrácené pokuty ${fines.length} za ${result.finesTotal} Kč`);
  return result;
}
