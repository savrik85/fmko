/**
 * Co nám sudí provedl v posledním zápase.
 *
 * Kotel si to pár dní pamatuje: vznikne z toho chorál a občas i plachta. Křivda je jen
 * to, co jde proti nám: naše červená karta nebo penalta pro soupeře.
 */

import { logger } from "../lib/logger";

const M = "fan-referee";

/** Jak dlouho po zápase se o sudím mluví. */
const GRIEVANCE_DAYS = 3;

interface StoredEvent { type?: string; detail?: string; teamId?: number }

/** Důvod hotovou větou, nebo null. `side` je 1 pro domácí a 2 pro hosty, jak to ukládá engine. */
export function grievanceFrom(events: readonly StoredEvent[], side: 1 | 2): string | null {
  const redCard = events.some((e) => e.type === "card" && e.detail === "red" && e.teamId === side);
  const penalty = events.some((e) => e.type === "penalty" && e.teamId !== undefined && e.teamId !== side);
  if (redCard && penalty) return "Sudí nám v posledním zápase vyloučil hráče a ještě pískl penaltu.";
  if (redCard) return "Sudí nám v posledním zápase vyloučil hráče.";
  if (penalty) return "Sudí v posledním zápase pískl penaltu proti nám.";
  return null;
}

export async function refereeGrievance(db: D1Database, teamId: string, now = Date.now()): Promise<string | null> {
  const match = await db.prepare(
    `SELECT home_team_id, events, simulated_at FROM matches
      WHERE (home_team_id = ? OR away_team_id = ?) AND home_score IS NOT NULL
      ORDER BY COALESCE(simulated_at, created_at) DESC LIMIT 1`,
  ).bind(teamId, teamId).first<{ home_team_id: string; events: string | null; simulated_at: string | null }>()
    .catch((e) => { logger.warn({ module: M }, `poslední zápas ${teamId}`, e); return null; });
  if (!match?.events || !match.simulated_at) return null;

  const played = Date.parse(match.simulated_at);
  if (!Number.isFinite(played) || now - played > GRIEVANCE_DAYS * 86_400_000) return null;

  try {
    return grievanceFrom(JSON.parse(match.events) as StoredEvent[], match.home_team_id === teamId ? 1 : 2);
  } catch (e) {
    logger.warn({ module: M }, `události zápasu ${teamId}`, e);
    return null;
  }
}
