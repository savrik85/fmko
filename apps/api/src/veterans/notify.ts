/** SMS klubům od „Výběru veteránů“: jedno vlákno na klub a ročník, každá zpráva právě jednou. */

import { createNotification } from "../community/notifications";
import { pushEnvOf } from "../community/phone-push";
import { systemMessageStmts } from "../events/district-event-db";
import { runOnce } from "../events/event-steps";
import { logger } from "../lib/logger";
import { CONTACT, M, PARTICIPANT_PREFIX, VETERANS_PATH, type VeteranEnv } from "./store";

export const CUP_LINK = { type: "guide", href: VETERANS_PATH, label: "Otevřít Ligu veteránů" };

export function threadId(cupId: string, teamId: string): string {
  return `${PARTICIPANT_PREFIX}${cupId}-${teamId}`;
}

export interface ClubMessage {
  /** Pojistka proti opakování: stejný krok se témuž klubu podruhé nepošle. */
  step: string;
  body: string;
  metadata?: Record<string, unknown>;
  /** Zápisy, které platí jen spolu se zprávou (ve stejné dávce). */
  also?: D1PreparedStatement[];
  push?: { title: string; body: string };
}

/** Zápis zprávy klubu. Kdo ho dává do vlastní dávky, hlídá opakování sám. */
export function clubMessageStmts(db: D1Database, cupId: string, teamId: string, body: string, metadata: Record<string, unknown> = CUP_LINK): D1PreparedStatement[] {
  const convId = threadId(cupId, teamId);
  return [
    db.prepare(
      `INSERT OR IGNORE INTO conversations (id, team_id, type, title, participant_id, ai_thread_active, pinned, unread_count, last_message_text, last_message_at, created_at)
       VALUES (?, ?, 'system', ?, ?, 1, 0, 0, '', strftime('%Y-%m-%dT%H:%M:%SZ','now'), strftime('%Y-%m-%dT%H:%M:%SZ','now'))`,
    ).bind(convId, teamId, CONTACT, `${PARTICIPANT_PREFIX}${cupId}`),
    ...systemMessageStmts(db, convId, CONTACT, body, true, metadata),
  ];
}

/** Upozornění, které otevře vlákno výběru v Telefonu. */
export async function notifyClub(env: VeteranEnv, cupId: string, teamId: string, push: { title: string; body: string }): Promise<void> {
  await createNotification(env.DB, teamId, "event", push.title, push.body, `/telefon/${threadId(cupId, teamId)}`, pushEnvOf(env.DB, env))
    .catch((e) => logger.warn({ module: M, teamId }, `upozornění „${push.title}“`, e));
}

/** Pošle klubu zprávu. false = už ji dostal dřív. */
export async function messageClub(env: VeteranEnv, cupId: string, teamId: string, message: ClubMessage): Promise<boolean> {
  const fresh = await runOnce(env.DB, cupId, `${message.step}:${teamId}`, [
    ...clubMessageStmts(env.DB, cupId, teamId, message.body, message.metadata), ...(message.also ?? []),
  ]);
  if (fresh && message.push) await notifyClub(env, cupId, teamId, message.push);
  return fresh;
}
