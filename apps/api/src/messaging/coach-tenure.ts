/**
 * Odkdy klub vede současný trenér a které zápasy jsou jeho.
 *
 * Nový trenér převezme klub i s historií zápasů, kádr se mu ale založí nový. Hráči mu pak vyčítali
 * zápasy, které nestavěl: Hejpetr „proti Klukům jsem nebyl ani na lavičce“ za zápas odehraný šest
 * hodin před převzetím, Uhlíř za listopadové kolo, které hra dopočítala až po jeho příchodu
 * (prod 2026-12-29).
 */

import { logger } from "../lib/logger";

/**
 * Kdy klub převzal současný lidský trenér, u dorostu trenér áčka. `null` = nevíme nebo klub vede AI
 * (AI trenér se do databáze zakládá, až když ho někdo otevře, jeho datum o zápasech nic neříká).
 */
export async function loadCoachSince(db: D1Database, clubTeamId: string): Promise<string | null> {
  const row = await db.prepare(
    `SELECT created_at FROM managers
      WHERE user_id <> 'ai' AND team_id = (SELECT COALESCE(parent_team_id, id) FROM teams WHERE id = ?)
      ORDER BY created_at DESC LIMIT 1`,
  ).bind(clubTeamId).first<{ created_at: string | null }>()
    .catch((e) => { logger.warn({ module: "coach-tenure" }, `příchod trenéra ${clubTeamId}`, e); return null; });
  return row?.created_at ?? null;
}

/**
 * SQL podmínka nad `matches m`: hrálo se až pod současným trenérem? Parametr je `loadCoachSince`,
 * `null` pustí všechno. Rozhoduje termín kola, ne čas odehrání: zameškaná kola pozdě založené ligy
 * se dopočítají až po příchodu trenéra. Zápas bez kola (přátelák) má jen čas odehrání.
 */
export const UNDER_COACH_SQL = `COALESCE(julianday(COALESCE(
  (SELECT sc.scheduled_at FROM season_calendar sc WHERE sc.id = m.calendar_id), m.simulated_at)) >= julianday(?), 1)`;
