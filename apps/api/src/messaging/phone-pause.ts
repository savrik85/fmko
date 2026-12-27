/**
 * Klub, kde dvě poslední zprávy, se kterými se hráči ozvali sami, nikdo neotevřel: další už
 * nedostane, dokud trenér jednu z nich neotevře nebo sám někomu nenapíše. Platí pro stížnosti
 * (ai-player-spawn.ts) i zprávy „jen tak" (casual-messages.ts). Bez pauzy hráči psali do
 * prázdna, model za to stál peníze a kabina se urážela na trenéra, který telefon neotvírá.
 */
import { logger } from "../lib/logger";

/** Po kolika nepřečtených zprávách za sebou se hráči odmlčí. */
const UNREAD_BEFORE_PAUSE = 2;

export async function isPhoneIgnored(db: D1Database, teamId: string): Promise<boolean> {
  const rows = await db.prepare(
    `SELECT m.read, m.sender_type
       FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE c.team_id = ?
        AND (m.sender_type = 'user'
          OR (m.sender_type = 'player'
            AND json_extract(m.metadata, '$.ai_generated') = 1 AND json_extract(m.metadata, '$.turn') = 0))
      ORDER BY julianday(m.sent_at) DESC
      LIMIT ?`,
  ).bind(teamId, UNREAD_BEFORE_PAUSE).all<{ read: number; sender_type: string }>()
    .catch((e) => { logger.warn({ module: "phone-pause", teamId }, "poslední zprávy hráčů", e); return { results: [] }; });
  return rows.results.length === UNREAD_BEFORE_PAUSE
    && rows.results.every((m) => m.sender_type === "player" && m.read === 0);
}
