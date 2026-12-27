/**
 * „Jednou a dost“ pro okresní akce a ples. Cloudflare umí běh kdykoli utnout a hra ho pak pustí
 * znovu: krok se proto zapisuje v jedné dávce se svými následky a druhý zápis téhož kroku
 * celou dávku shodí na primárním klíči.
 */

/** Zapíše příkazy právě jednou. false = krok už proběhl a nic se nezměnilo. */
export async function runOnce(db: D1Database, eventId: string, step: string, stmts: D1PreparedStatement[]): Promise<boolean> {
  try {
    await db.batch([
      db.prepare("INSERT INTO district_event_steps (event_id, step) VALUES (?, ?)").bind(eventId, step),
      ...stmts,
    ]);
    return true;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (/UNIQUE constraint failed: district_event_steps/i.test(message)) return false;
    throw e;
  }
}

/** Které kroky akce už proběhly (ať se zbytečně nepočítají znovu). */
export async function doneSteps(db: D1Database, eventId: string): Promise<Set<string>> {
  const rows = await db.prepare("SELECT step FROM district_event_steps WHERE event_id = ?").bind(eventId).all<{ step: string }>();
  return new Set(rows.results.map((r) => r.step));
}
