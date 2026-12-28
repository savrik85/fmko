/**
 * Druhá půlka následků ligového zápasu: peníze, splátky půjček, pokuty ze sazebníku,
 * reputace, rozvoj trenérů, kondice a morálka.
 *
 * 2026-12-03 utnul Cloudflare všechna rozehraná kola naráz. Pět zápasů mělo výsledek
 * i statistiky, ale domácím chybělo vstupné a hráčům únava, a oprava je odmítla, protože
 * „zápas už statistiky má“. Každý krok si tu nejdřív ověří, jestli už neproběhl, takže jde
 * pustit i opakovaně.
 */

import { logger } from "../lib/logger";
import type { MatchEvent } from "../engine/types";
import { applyU21MatchReputation } from "../season/u21-reputation";
import { applyManagerMatchDevelopment } from "./manager-development";
import { postMatchPlayerStatements, type PostMatchPlayer } from "./post-match-players";

const M = "match-aftermath-finish";

/** Úbytek kondice za odehranou minutu (průměr zápasů kola 3. 12. 2026, skutečný průběh se neukládá). */
const CONDITION_PER_MINUTE = 0.49;
const CONDITION_PER_MINUTE_GK = 0.13;
/** Po noční regeneraci už by únava z doměření neodpovídala, zápas starší než tohle se nechá být. */
const CONDITION_MAX_AGE_HOURS = 8;
/** Transakce, které vznikají až zápasovým vyúčtováním (autobusy a propagace jsou z doby před zápasem). */
const MATCH_DAY_TYPES = "'match_income', 'match_expense', 'match_reward'";

export interface AftermathMatch {
  id: string;
  calendar_id: string | null;
  league_id: string | null;
  home_team_id: string;
  away_team_id: string;
  home_score: number;
  away_score: number;
  attendance: number | null;
  weather: string | null;
  season_number: number | null;
  home_type: string | null;
  simulated_at: string | null;
  scheduled_at: string | null;
  absences: string | null;
}

export interface FinishedAftermath { finances: string[]; condition: number }

export function estimatedConditionDrop(minutes: number, position: string): number {
  const perMinute = position === "GK" ? CONDITION_PER_MINUTE_GK : CONDITION_PER_MINUTE;
  return Math.round(Math.max(0, Math.min(90, minutes)) * perMinute);
}

/** Morálka z gólů, jak ji v průměru mění engine (vlastní gól +3, obdržený −2). */
export function estimatedMoraleDelta(scored: number, conceded: number): number {
  return Math.max(-12, Math.min(12, scored * 3 - conceded * 2));
}

export async function finishMatchAftermath(
  db: D1Database, m: AftermathMatch, events: readonly MatchEvent[],
  idMaps: { home: ReadonlyMap<number, string>; away: ReadonlyMap<number, string> },
): Promise<FinishedAftermath> {
  const finances = m.home_type === "u21" ? await finishU21Side(db, m) : await finishClubSide(db, m, events, idMaps);
  const condition = await finishCondition(db, m)
    .catch((e) => { logger.error({ module: M }, `kondice po zápase ${m.id}`, e); return 0; });
  return { finances, condition };
}

/** U21 má po zápase jen vlastní reputaci. Vyúčtování žádné. */
async function finishU21Side(db: D1Database, m: AftermathMatch): Promise<string[]> {
  await applyU21MatchReputation(db, m.home_team_id, m.away_team_id);
  return [];
}

/** Peníze, reputace, trenéři a pokuty. Patří áčku, U21 je nemá. Vrací týmy, kterým se doplnilo vyúčtování. */
async function finishClubSide(
  db: D1Database, m: AftermathMatch, events: readonly MatchEvent[],
  idMaps: { home: ReadonlyMap<number, string>; away: ReadonlyMap<number, string> },
): Promise<string[]> {
  const settled: string[] = [];
  const teams = await db.prepare("SELECT id, name, user_id, reputation, game_date FROM teams WHERE id IN (?, ?)")
    .bind(m.home_team_id, m.away_team_id)
    .all<{ id: string; name: string; user_id: string | null; reputation: number | null; game_date: string | null }>();
  const team = new Map(teams.results.map((t) => [t.id, t]));
  const now = new Date().toISOString();
  const outcome = (own: number, opp: number) => (own > opp ? "win" : own < opp ? "loss" : "draw") as "win" | "loss" | "draw";

  try {
    const { processMatchDayFinances, processCashLoanRepayment } = await import("../season/finance-processor");
    const { loadCompetitionContext } = await import("../competition/rules");
    const comp = m.league_id && m.season_number != null ? await loadCompetitionContext(db, m.league_id, m.season_number) : null;
    const weather = (m.weather ?? "cloudy") as Parameters<typeof processMatchDayFinances>[9];
    for (const [teamId, oppId, isHome] of [[m.home_team_id, m.away_team_id, true], [m.away_team_id, m.home_team_id, false]] as const) {
      const booked = await db.prepare(
        `SELECT 1 AS yes FROM transactions WHERE team_id = ? AND reference_id = ? AND type IN (${MATCH_DAY_TYPES}) LIMIT 1`,
      ).bind(teamId, m.id).first<{ yes: number }>();
      if (!booked) {
        const result = isHome ? outcome(m.home_score, m.away_score) : outcome(m.away_score, m.home_score);
        await processMatchDayFinances(db, teamId, m.id, isHome, result, m.attendance ?? 0, now,
          team.get(oppId)?.reputation ?? 50, false, weather, comp);
        settled.push(teamId);
      }
    }
    // Splátka se za zápas strhne nejvýš jednou (hlídá si to sama).
    await processCashLoanRepayment(db, m.home_team_id, m.id, now);
    await processCashLoanRepayment(db, m.away_team_id, m.id, now);
  } catch (e) {
    logger.error({ module: M }, `peníze ze zápasu ${m.id}`, e);
  }

  try {
    const { applyAttendanceReputation, applyStreakReputation } = await import("../season/reputation-sources");
    const { calculateFacilityEffects } = await import("../stadium/stadium-generator");
    const { stadiumFacilityLevels } = await import("../season/finance-processor");
    const stadium = await db.prepare("SELECT * FROM stadiums WHERE team_id = ?").bind(m.home_team_id).first<Record<string, unknown>>();
    const capacity = ((stadium?.capacity as number) ?? 200) + calculateFacilityEffects(stadiumFacilityLevels(stadium)).capacityBonus;
    const season = m.season_number ?? 1;
    const gameDate = team.get(m.home_team_id)?.game_date ?? now;
    await applyAttendanceReputation(db, m.home_team_id, m.id, m.attendance ?? 0, capacity, season, gameDate);
    await applyStreakReputation(db, m.home_team_id, season, gameDate);
    await applyStreakReputation(db, m.away_team_id, season, gameDate);
  } catch (e) {
    logger.warn({ module: M }, `reputace po zápase ${m.id}`, e);
  }

  await applyManagerMatchDevelopment(db, {
    matchId: m.id, homeTeamId: m.home_team_id, awayTeamId: m.away_team_id, homeScore: m.home_score, awayScore: m.away_score,
  }).catch((e) => logger.warn({ module: M }, `rozvoj trenérů po zápase ${m.id}`, e));

  if (m.calendar_id) {
    try {
      const { applyMatchFines } = await import("../fines/detect");
      const side = (n: 1 | 2, teamId: string, oppId: string, idMap: ReadonlyMap<number, string>) => ({
        side: n, teamId, isHuman: (team.get(teamId)?.user_id ?? "ai") !== "ai",
        opponentName: team.get(oppId)?.name ?? "neznámý", idMap,
      });
      await applyMatchFines(db, {
        matchId: m.id, calendarId: m.calendar_id, day: (m.scheduled_at ?? now).slice(0, 10),
        sides: [side(1, m.home_team_id, m.away_team_id, idMaps.home), side(2, m.away_team_id, m.home_team_id, idMaps.away)],
        events, absences: JSON.parse(m.absences ?? "[]"),
      });
    } catch (e) {
      logger.error({ module: M }, `pokuty ze sazebníku ${m.id}`, e);
    }
  }
  return settled;
}

/** Únava a morálka podle odehraných minut a skóre. Přeskočí zápas, který ji už má zapsanou. */
async function finishCondition(db: D1Database, m: AftermathMatch): Promise<number> {
  if (!m.simulated_at || Date.now() - Date.parse(m.simulated_at) > CONDITION_MAX_AGE_HOURS * 3_600_000) return 0;
  // Zápas zapisuje únavu všem najednou. Pár záznamů je z jiného zápasu téhož večera (áčko a U21).
  const logged = await db.prepare(
    `SELECT COUNT(DISTINCT s.player_id) AS played, COUNT(DISTINCT c.player_id) AS tired
       FROM match_player_stats s
       LEFT JOIN condition_log c ON c.player_id = s.player_id AND c.source = 'match' AND c.created_at >= datetime(?)
      WHERE s.match_id = ? AND s.minutes_played > 0`,
  ).bind(m.simulated_at, m.id).first<{ played: number; tired: number }>();
  if (!logged || logged.tired * 2 >= logged.played) return 0;

  const rows = await db.prepare(
    `SELECT s.player_id, s.team_id, s.minutes_played, s.position, COALESCE(json_extract(p.life_context, '$.condition'), 100) AS condition
       FROM match_player_stats s JOIN players p ON p.id = s.player_id WHERE s.match_id = ? AND s.minutes_played > 0`,
  ).bind(m.id).all<{ player_id: string; team_id: string; minutes_played: number; position: string; condition: number }>();
  const played = rows.results.map((r): PostMatchPlayer => {
    const isHome = r.team_id === m.home_team_id;
    return {
      dbId: r.player_id, teamId: r.team_id, conditionBefore: r.condition,
      conditionAfter: Math.max(0, r.condition - estimatedConditionDrop(r.minutes_played, r.position)),
      moraleDelta: isHome ? estimatedMoraleDelta(m.home_score, m.away_score) : estimatedMoraleDelta(m.away_score, m.home_score),
    };
  });
  const stmts = postMatchPlayerStatements(db, played, { source: "match", description: `Zápas (${m.home_score}:${m.away_score})` });
  if (stmts.length > 0) await db.batch(stmts);
  return played.length;
}
