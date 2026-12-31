/**
 * Statistiky hráčů Ligy veteránů. Zápasy a góly se sčítají po každém zápase, zbytek (asistence, karty, zákroky, známky
 * a čistá konta) se dopočítá z uložených zápasů. Nic navíc se neukládá.
 */

import type { PlayerPosition } from "@okresni-masina/shared";

export interface PlayerLine { assists: number; yellow: number; red: number; saves: number; cleanSheets: number; /** Průměrná známka, null = ještě nehrál. */ avg: number | null }

export interface VeteranPlayerStats extends PlayerLine {
  playerId: string; name: string; clubId: string; club: string; squadId: string; squad: string;
  position: PlayerPosition; age: number; rating: number; apps: number; goals: number;
}

const NO_LINE: PlayerLine = { assists: 0, yellow: 0, red: 0, saves: 0, cleanSheets: 0, avg: null };
const PLAYED = "FROM veteran_matches m JOIN veteran_squads s ON s.id IN (m.home_squad_id, m.away_squad_id)";
const DONE = "m.cup_id = ? AND m.status = 'simulated'";

/** Čísla ze zápasů ročníku podle výběru a hráče. */
export async function loadPlayerLines(db: D1Database, cupId: string): Promise<(squadId: string, playerId: string) => PlayerLine> {
  type Row = { squadId: string; playerId: string } & Partial<PlayerLine>;
  const [events, ratings, keepers] = await db.batch<Row>([
    db.prepare(
      `SELECT s.id AS squadId, vp.player_id AS playerId, SUM(e.value ->> '$.type' = 'assist') AS assists,
              SUM(e.value ->> '$.type' = 'card' AND COALESCE(e.value ->> '$.detail', '') != 'red') AS yellow,
              SUM(e.value ->> '$.type' = 'card' AND COALESCE(e.value ->> '$.detail', '') = 'red') AS red,
              SUM(e.value ->> '$.type' = 'special' AND e.value ->> '$.detail' IN ('save', 'penalty_save')) AS saves
         ${PLAYED} JOIN json_each(m.events) e JOIN veteran_players vp ON vp.squad_id = s.id AND vp.player_id = e.value ->> '$.dbId'
        WHERE ${DONE} AND e.value ->> '$.type' IN ('assist', 'card', 'special') GROUP BY 1, 2`,
    ).bind(cupId),
    // Engine dává známku i náhradníkům, kteří nenastoupili. Kdo hrál, pozná se podle platby za zápas.
    db.prepare(
      `SELECT s.id AS squadId, vp.player_id AS playerId, ROUND(AVG(r.value), 1) AS avg
         ${PLAYED} JOIN json_each(m.player_ratings) r JOIN veteran_players vp ON vp.squad_id = s.id AND vp.player_id = r.key
         JOIN transactions fee ON fee.id = m.id || ':' || r.key
        WHERE ${DONE} GROUP BY 1, 2`,
    ).bind(cupId),
    // Nula patří brankáři ze základu.
    db.prepare(
      `SELECT s.id AS squadId, l.value ->> '$.id' AS playerId, COUNT(*) AS cleanSheets
         ${PLAYED} JOIN json_each(CASE WHEN s.id = m.home_squad_id THEN m.home_lineup_data ELSE m.away_lineup_data END, '$.starters') l
        WHERE ${DONE} AND l.value ->> '$.position' = 'GK' AND CASE WHEN s.id = m.home_squad_id THEN m.away_score ELSE m.home_score END = 0 GROUP BY 1, 2`,
    ).bind(cupId),
  ]);
  const lines = new Map<string, PlayerLine>();
  const key = (squadId: string, playerId: string) => `${squadId}|${playerId}`;
  for (const { squadId, playerId, ...part } of [...events.results, ...ratings.results, ...keepers.results]) {
    lines.set(key(squadId, playerId), { ...NO_LINE, ...lines.get(key(squadId, playerId)), ...part });
  }
  return (squadId, playerId) => lines.get(key(squadId, playerId)) ?? NO_LINE;
}

/** Všichni, kdo v ročníku nastoupili. Žebříčky si z nich skládá stránka. */
export async function loadCupStats(db: D1Database, cupId: string): Promise<VeteranPlayerStats[]> {
  const [lineOf, players] = await Promise.all([
    loadPlayerLines(db, cupId),
    db.prepare(
      `SELECT vp.player_id AS playerId, p.first_name || ' ' || p.last_name AS name, t.id AS clubId, t.name AS club, s.id AS squadId, s.name AS squad,
              vp.position, p.age, p.overall_rating AS rating, vp.apps, vp.goals
         FROM veteran_players vp JOIN veteran_squads s ON s.id = vp.squad_id JOIN players p ON p.id = vp.player_id JOIN teams t ON t.id = vp.team_id
        WHERE s.cup_id = ? AND vp.apps > 0 ORDER BY vp.apps DESC, p.last_name, p.id`,
    ).bind(cupId).all<Omit<VeteranPlayerStats, keyof PlayerLine>>(),
  ]);
  return players.results.map((p) => ({ ...p, ...lineOf(p.squadId, p.playerId) }));
}
