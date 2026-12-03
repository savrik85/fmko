/**
 * Kdo je v rozhovoru s hráčem na tahu. Po zprávě trenéra je na tahu hráč (`awaiting = 'player'`)
 * a nejdřív si ji čte (`reading`). „Píše…“ telefon ukáže, až když hráč odpověď opravdu píše
 * (`startTyping`). Dřív svítilo i u zprávy, kterou si hráč jen přečetl a nechal bez odpovědi.
 */
import { logger } from "../lib/logger";

const M = "player-turn";

/**
 * Předá tah hráči. Vrací true jen tomu, kdo vlákno opravdu přepnul: odpověď smí generovat
 * jediný, jinak by na dvě rychlé zprávy přišly dvě.
 */
export async function claimPlayerTurn(db: D1Database, convId: string): Promise<boolean> {
  const res = await db.prepare(
    `UPDATE conversations
        SET ai_thread_state = json_set(ai_thread_state, '$.awaiting', 'player', '$.reading', 1,
                                       '$.awaiting_since', strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      WHERE id = ? AND ai_thread_active = 1 AND json_extract(ai_thread_state, '$.awaiting') = 'coach'`,
  ).bind(convId).run();
  return (res.meta?.changes ?? 0) > 0;
}

/** Hráč zprávu dočetl a píše odpověď. Odteď telefon ukazuje „píše…“ a odpověď musí přijít. */
export async function startTyping(db: D1Database, convId: string): Promise<void> {
  await db.prepare(
    "UPDATE conversations SET ai_thread_state = json_remove(ai_thread_state, '$.reading') WHERE id = ? AND ai_thread_active = 1",
  ).bind(convId).run()
    .catch((e) => { logger.warn({ module: M }, `hráč začal psát ${convId}`, e); });
}

/** Stav pro telefon: „player“ = hráč píše, „reading“ = zprávu si teprve čte. */
export function visibleAwaiting(
  state: { awaiting: "coach" | "player" | "done"; reading?: unknown },
): "coach" | "player" | "done" | "reading" {
  return state.awaiting === "player" && state.reading ? "reading" : state.awaiting;
}
