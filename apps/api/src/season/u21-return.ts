/**
 * Návrat hostů z U21 do áčka. Host je hráč áčka, který za U21 hraje jen na čas (`next_match_return = 1`):
 * mladík poslaný na jeden zápas, nebo starší hráč na výjimku (services/u21-older-players.ts), který má
 * v `u21_return_week` kolo, po kterém se vrátí.
 */

import { logger } from "../lib/logger";

const SEND_HOME_SQL = `UPDATE players SET team_id = parent_club_id, parent_club_id = NULL, next_match_return = 0, u21_return_week = NULL
  WHERE next_match_return = 1 AND parent_club_id IS NOT NULL`;

/**
 * Po odehraném kole U21 pošle domů hosty, kterým skončila doba. Vrací jejich počet.
 * Bezpečné opakovat. Kdo by kvůli chybě zůstal, vrátí se po dalším kole.
 */
export async function returnNextMatchPlayers(db: D1Database, u21CalendarId: string): Promise<number> {
  try {
    const res = await db.prepare(
      `${SEND_HOME_SQL}
          AND team_id IN (SELECT t.id FROM teams t JOIN season_calendar sc ON sc.league_id = t.league_id WHERE sc.id = ?1 AND t.team_type = 'u21')
          AND (u21_return_week IS NULL OR u21_return_week <= (SELECT game_week FROM season_calendar WHERE id = ?1))`
    ).bind(u21CalendarId).run();
    return res.meta.changes;
  } catch (e) {
    logger.error({ module: "u21-return" }, `návrat hostů z U21 po kole ${u21CalendarId}`, e);
    return 0;
  }
}

/**
 * Konec sezóny: hosty klubů dané dospělé soutěže pošle domů bez ohledu na kolo. Musí proběhnout před stárnutím
 * áčka: hráč patří do něj a kdyby zůstal v U21, zestárl by s ní a v létě by se vybíral, jako by z ní vyrostl.
 */
export async function returnAllGuests(db: D1Database, seniorLeagueId: string): Promise<number> {
  const res = await db.prepare(
    `${SEND_HOME_SQL}
        AND team_id IN (SELECT u.id FROM teams u JOIN teams c ON c.id = u.parent_team_id WHERE c.league_id = ? AND u.team_type = 'u21')`
  ).bind(seniorLeagueId).run();
  return res.meta.changes;
}
