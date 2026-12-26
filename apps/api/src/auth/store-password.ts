/**
 * Uložení nového hesla přihlášeným hráčem nebo správcem. Zároveň zmizí otevřená žádost o nové heslo:
 * odkaz, který už někomu odešel, by jinak ještě dva dny uměl heslo přepsat. Jedna dávka, obojí nebo nic.
 */
export async function storePassword(db: D1Database, userId: string, passwordHash: string): Promise<void> {
  await db.batch([
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(passwordHash, userId),
    db.prepare("DELETE FROM password_resets WHERE user_id = ? AND status IN ('requested', 'sent')").bind(userId),
  ]);
}
