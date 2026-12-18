/**
 * Základní kurz v Trenérské škole zdarma, jeden z možných dárků od Ježíška (gifts.ts).
 * Platí jednou a nevyprší, trenér si vybere kurz i chvíli, kdy na něj půjde (coach/courses.ts).
 */

const UNUSED = "kind = 'course' AND opened_at IS NOT NULL AND used_at IS NULL";

export async function hasCourseVoucher(db: D1Database, teamId: string): Promise<boolean> {
  const row = await db.prepare(`SELECT 1 AS found FROM christmas_gifts WHERE team_id = ? AND ${UNUSED} LIMIT 1`)
    .bind(teamId).first<{ found: number }>();
  return row !== null;
}

/** Použije dárek. False = mezitím ho použil jiný požadavek. */
export async function redeemCourseVoucher(db: D1Database, teamId: string, now: Date): Promise<boolean> {
  const used = await db.prepare(
    `UPDATE christmas_gifts SET used_at = ?1
      WHERE team_id = ?2 AND year = (SELECT MIN(year) FROM christmas_gifts WHERE team_id = ?2 AND ${UNUSED}) AND ${UNUSED}`,
  ).bind(now.toISOString(), teamId).run();
  return used.meta.changes > 0;
}
