/** Tým U21 klubu, nebo null, když ho klub nemá. */
export async function loadU21TeamId(db: D1Database, clubId: string): Promise<string | null> {
  const row = await db.prepare("SELECT id FROM teams WHERE parent_team_id = ? AND team_type = 'u21'").bind(clubId).first<{ id: string }>();
  return row?.id ?? null;
}
