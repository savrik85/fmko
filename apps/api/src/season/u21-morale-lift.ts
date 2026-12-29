/**
 * Jednorázové srovnání po opravě kabiny U21 (kabina.ts, 29. 12. 2026): klukům, kterým potížisti srazili
 * náladu pod normál, ji vrátí na 50. Kdo má vlastní důvod (zatrhnutý přestup, truc), tomu zůstane.
 */
import { logger } from "../lib/logger";

const NORMAL = 50;
const MORALE = "json_extract(p.life_context, '$.morale')";
/** Truc platí jen do svého konce, prošlý v kontextu hráče zůstává ležet. */
const SULKING = "COALESCE(json_extract(p.life_context, '$.leftOutSulk.until'), '') >= substr(COALESCE(t.game_date, ''), 1, 10)";
const LOW = `(${MORALE} < ${NORMAL} AND json_extract(p.life_context, '$.transferUnrest') IS NULL AND NOT (${SULKING}))`;
const BOYS = "players p JOIN teams t ON t.id = p.team_id AND t.team_type = 'u21' AND (p.status IS NULL OR p.status = 'active')";

export interface LiftedTeam {
  teamId: string;
  team: string;
  human: boolean;
  players: number;
  lifted: number;
  /** Průměrná nálada před srovnáním a po něm. */
  before: number;
  after: number;
}

export async function liftU21Morale(db: D1Database, opts: { dryRun: boolean }): Promise<{ dryRun: boolean; lifted: number; teams: LiftedTeam[] }> {
  const rows = await db.prepare(
    `SELECT t.id AS teamId, t.name AS team, COALESCE(club.user_id, 'ai') != 'ai' AS human, COUNT(*) AS players, SUM(${LOW}) AS lifted,
            ROUND(AVG(${MORALE}), 1) AS before, ROUND(AVG(CASE WHEN ${LOW} THEN ${NORMAL} ELSE ${MORALE} END), 1) AS after
       FROM ${BOYS} LEFT JOIN teams club ON club.id = t.parent_team_id
      GROUP BY t.id HAVING lifted > 0 ORDER BY t.name`,
  ).all<Omit<LiftedTeam, "human"> & { human: number }>();
  const teams = rows.results.map((r) => ({ ...r, human: r.human === 1 }));
  const lifted = teams.reduce((sum, t) => sum + t.lifted, 0);
  if (!opts.dryRun && lifted > 0) {
    await db.prepare(`UPDATE players SET life_context = json_set(life_context, '$.morale', ${NORMAL}) WHERE id IN (SELECT p.id FROM ${BOYS} WHERE ${LOW})`).run();
    logger.info({ module: "u21-morale-lift" }, `nálada vrácena na ${NORMAL}: ${lifted} hráčů ve ${teams.length} U21`);
  }
  return { dryRun: opts.dryRun, lifted, teams };
}
