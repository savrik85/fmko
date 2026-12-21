/**
 * Poslední domácí zápas klubu pro výsledkovou tabuli ve 3D stadionu.
 *
 * Zápas, který si domácí manažer ještě nepustil, se přeskočí: hra mu výsledek ukazuje
 * až v Zápasovém dni a tabule by ho prozradila předem. Kluby vedené AI zápasy
 * neprohlížejí, u nich platí vždycky ten poslední.
 */

import { logger } from "../lib/logger";

export interface LastHomeMatch {
  homeName: string;
  awayName: string;
  homeScore: number;
  awayScore: number;
}

export async function loadLastHomeMatch(db: D1Database, teamId: string): Promise<LastHomeMatch | null> {
  return db.prepare(
    `SELECT homeName, awayName, homeScore, awayScore FROM (
       SELECT ht.name AS homeName, at.name AS awayName, m.home_score AS homeScore, m.away_score AS awayScore, m.simulated_at AS playedAt
         FROM matches m
         JOIN teams ht ON ht.id = m.home_team_id
         JOIN teams at ON at.id = m.away_team_id
        WHERE m.home_team_id = ? AND m.status = 'simulated' AND m.home_score IS NOT NULL AND m.away_score IS NOT NULL
          AND (m.home_seen_at IS NOT NULL OR ht.user_id = 'ai')
       UNION ALL
       SELECT hc.name, ac.name, cm.home_score, cm.away_score, COALESCE(cm.simulated_at, cm.scheduled_at)
         FROM cup_matches cm
         JOIN cup_teams hc ON hc.id = cm.home_cup_team_id
         JOIN cup_teams ac ON ac.id = cm.away_cup_team_id
         JOIN teams ht ON ht.id = hc.team_id
        WHERE hc.team_id = ? AND cm.status = 'simulated' AND cm.home_score IS NOT NULL AND cm.away_score IS NOT NULL
          AND (cm.home_seen_at IS NOT NULL OR ht.user_id = 'ai')
     ) ORDER BY playedAt DESC LIMIT 1`,
  ).bind(teamId, teamId).first<LastHomeMatch>()
    .catch((e) => {
      logger.warn({ module: "last-home-match", teamId }, "poslední domácí zápas na tabuli", e);
      return null;
    });
}
