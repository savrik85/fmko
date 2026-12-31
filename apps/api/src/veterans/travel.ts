/** Kdo z nominace na zápas opravdu jede: zdravý, puštěný a klub ten den nehraje. */

import type { PlayerPosition } from "@okresni-masina/shared";
import { travellingSquad, type VeteranCandidate } from "./rules";
import { loadPool, type PoolPlayer, type ReleaseState, type SquadRow } from "./store";

export interface NominatedRow {
  squad_id: string;
  player_id: string;
  /** Klub, který o hráči rozhoduje. */
  team_id: string;
  position: PlayerPosition;
  place: number;
  release: ReleaseState;
  decided_by: "coach" | "ai" | null;
  asked_at: string | null;
  mood: number;
  apps: number;
  goals: number;
}

/** Nominace v pořadí vedoucího: 16 hráčů, za nimi náhradníci. */
export async function loadNominated(db: D1Database, squadId: string): Promise<NominatedRow[]> {
  return (await db.prepare("SELECT * FROM veteran_players WHERE squad_id = ? AND place IS NOT NULL ORDER BY place").bind(squadId).all<NominatedRow>()).results;
}

/** Hráči ligy s tím, kdo může jet. Kdo z ligy odešel, zůstane jako prázdné místo, ať za něj jde někdo na stejný post. */
export function withDecisions(pool: readonly PoolPlayer[], nominated: readonly NominatedRow[], busyClubs: ReadonlySet<string> = new Set()): VeteranCandidate[] {
  const known = new Set(pool.map((p) => p.playerId));
  const refused = new Set(nominated.filter((r) => r.release === "refused").map((r) => `${r.player_id}|${r.team_id}`));
  return [
    ...pool.map((p) => ({ ...p, available: p.available && !busyClubs.has(p.clubId) && !refused.has(`${p.playerId}|${p.clubId}`) })),
    ...nominated.filter((r) => !known.has(r.player_id)).map((r) => ({
      playerId: r.player_id, clubId: "", position: r.position, age: 0, rating: 0, available: false,
    })),
  ];
}

/** Kluby ligy, které mají v daný den soutěžní zápas. Jejich hráči zůstávají doma. */
export async function busyClubs(db: D1Database, leagueId: string, day: string): Promise<Set<string>> {
  const rows = await db.prepare(
    `SELECT m.home_team_id AS home, m.away_team_id AS away FROM matches m JOIN season_calendar sc ON sc.id = m.calendar_id
      WHERE sc.league_id = ?1 AND substr(sc.scheduled_at, 1, 10) = ?2
     UNION ALL
     SELECT hc.team_id, ac.team_id FROM cup_matches cm LEFT JOIN cup_teams hc ON hc.id = cm.home_cup_team_id LEFT JOIN cup_teams ac ON ac.id = cm.away_cup_team_id
      WHERE substr(cm.scheduled_at, 1, 10) = ?2
     UNION ALL
     SELECT home_team_id, away_team_id FROM tournament_matches WHERE substr(scheduled_at, 1, 10) = ?2`,
  ).bind(leagueId, day).all<{ home: string | null; away: string | null }>();
  return new Set(rows.results.flatMap((r) => [r.home, r.away]).filter((id): id is string => !!id));
}

/** Kdo jede podle dnešního stavu. Den zápasu může vyřadit ještě kluby, které hrají samy. */
export async function currentTravellers(db: D1Database, squad: SquadRow, busy?: ReadonlySet<string>): Promise<string[]> {
  const [pool, nominated] = await Promise.all([loadPool(db, squad.league_id), loadNominated(db, squad.id)]);
  return travellingSquad(nominated.map((r) => r.player_id), withDecisions(pool, nominated, busy));
}
