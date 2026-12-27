/**
 * SMS vlákno trenéra se zaměstnancem klubu. Konverzace je klíčovaná `participant_id = st-<id zaměstnance>`,
 * obličej má ze `staff_members.avatar`. Funkce vrací hotové příkazy, ať je volající zapíše jednou dávkou.
 */

/** Předpona `participant_id` konverzace se zaměstnancem (majitelé firem mají `so-`). */
export const STAFF_PARTICIPANT_PREFIX = "st-";

export interface StaffContact { id: string; firstName: string; lastName: string; avatar: string; roleTitle: string }

export const staffParticipantId = (staffId: string): string => `${STAFF_PARTICIPANT_PREFIX}${staffId}`;

export function staffIdOfParticipant(participantId: string | null | undefined): string | null {
  return participantId?.startsWith(STAFF_PARTICIPANT_PREFIX) ? participantId.slice(STAFF_PARTICIPANT_PREFIX.length) : null;
}

const NOW = "strftime('%Y-%m-%dT%H:%M:%SZ','now')";

/** Najde vlákno se zaměstnancem, nebo ho založí. Po změně role vlákno pokračuje, jen se přejmenuje. */
export async function staffConversationId(db: D1Database, teamId: string, staff: StaffContact): Promise<string> {
  const participantId = staffParticipantId(staff.id);
  const title = `${staff.firstName} ${staff.lastName} (${staff.roleTitle})`;
  const existing = await db.prepare("SELECT id, title FROM conversations WHERE team_id = ? AND type = 'system' AND participant_id = ?")
    .bind(teamId, participantId).first<{ id: string; title: string }>();
  if (existing) {
    if (existing.title !== title) await db.prepare("UPDATE conversations SET title = ? WHERE id = ?").bind(title, existing.id).run();
    return existing.id;
  }
  const convId = crypto.randomUUID();
  await db.prepare(
    `INSERT INTO conversations (id, team_id, type, title, participant_id, participant_avatar, pinned, unread_count, last_message_text, last_message_at, created_at)
     VALUES (?, ?, 'system', ?, ?, ?, 0, 0, '', ${NOW}, ${NOW})`,
  ).bind(convId, teamId, title, participantId, staff.avatar).run();
  return convId;
}

/** Zpráva od zaměstnance do jeho vlákna: vložení a posun konverzace. `preview` = text do seznamu zpráv, jinak začátek zprávy. */
export function staffMessageStmts(
  db: D1Database, convId: string, staff: StaffContact, body: string, metadata: Record<string, unknown>, preview = body,
): D1PreparedStatement[] {
  return [
    db.prepare(
      `INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, metadata, sent_at) VALUES (?, ?, 'system', ?, ?, ?, ?, ${NOW})`,
    ).bind(crypto.randomUUID(), convId, staffParticipantId(staff.id), `${staff.firstName} ${staff.lastName}`, body, JSON.stringify(metadata)),
    db.prepare(`UPDATE conversations SET unread_count = unread_count + 1, last_message_text = ?, last_message_at = ${NOW} WHERE id = ?`)
      .bind(preview.slice(0, 100), convId),
  ];
}
