/** Podmínky, podle kterých hlídač (`lib/watchdog.ts`) a přehled administrace poznají skutečnou poruchu fronty. */

/**
 * Zprávy v dead-letter frontě, které pořád něco znamenají. Neúspěšné kolo ligy je vyřízené, jakmile
 * liga nemá neodehrané kolo z doby před selháním: dohrál ho hlídač kola nebo admin (pád 3. 12. 2026
 * svítil v přehledu ještě tři týdny po dohrání).
 */
export const OPEN_QUEUE_FAILURES_SQL = `SELECT COUNT(*) AS n FROM queue_failures f
  WHERE f.resolved = 0 AND (f.message_kind <> 'league_round' OR f.league_id IS NULL OR EXISTS (
    SELECT 1 FROM season_calendar sc WHERE sc.league_id = f.league_id
      AND sc.status IN ('scheduled', 'lineup_locked') AND sc.scheduled_at <= f.created_at
      AND sc.season_number = (SELECT MAX(x.season_number) FROM season_calendar x WHERE x.league_id = f.league_id)))`;

/**
 * Zprávy doručené opakovaně za posledních `days` dní. „busy“ jen čeká, až běžící kolo doběhne,
 * „no-round“ přišla ke kolu, které mezitím odehrál někdo jiný.
 */
export function redeliveredRunsSql(days: number): string {
  return `SELECT COUNT(*) AS n FROM queue_runs WHERE attempts > 1 AND status NOT IN ('busy', 'no-round')
    AND created_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-${days} days')`;
}
