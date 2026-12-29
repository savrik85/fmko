/**
 * Doplněk k posunu kol ze svátků (season/holiday-shift.ts): pohárové zápasy a konce hostování,
 * které padnou do odložených dnů, se posunou o stejný týden. Klub tak nepřijde o kola, na která si hráče půjčil.
 *
 * Posunuté termíny vyjdou až za svátky, takže druhé spuštění už nic nenajde.
 */

import { logger } from "../lib/logger";

const M = "holiday-shift";
const WEEK_MS = 7 * 86_400_000;

interface TermShift { id: string; from: string; to: string }
export interface HolidayExtrasResult { dryRun: boolean; loans: Array<TermShift & { playerId: string }>; cupMatches: TermShift[]; applied: number }

const weekLater = (iso: string) => new Date(Date.parse(iso) + WEEK_MS).toISOString();

/** `from` je první odložený den (YYYY-MM-DD, prosinec); konec okna je 2. 1. včetně. */
export async function shiftHolidayExtras(db: D1Database, opts: { from: string; dryRun: boolean }): Promise<HolidayExtrasResult> {
  const until = `${Number(opts.from.slice(0, 4)) + 1}-01-03`;
  const loanRows = await db.prepare(
    `SELECT la.id, la.player_id, la.until FROM loan_agreements la JOIN players p ON p.id = la.player_id AND p.loan_until = la.until
      WHERE la.status = 'active' AND la.deal_kind = 'loan' AND la.until >= ? AND la.until < ? ORDER BY la.until, la.id`,
  ).bind(opts.from, until).all<{ id: string; player_id: string; until: string }>();
  const cupRows = await db.prepare("SELECT id, scheduled_at FROM cup_matches WHERE status = 'scheduled' AND scheduled_at >= ? AND scheduled_at < ? ORDER BY scheduled_at, id")
    .bind(opts.from, until).all<{ id: string; scheduled_at: string }>();
  const loans = loanRows.results.map((r) => ({ id: r.id, playerId: r.player_id, from: r.until, to: weekLater(r.until) }));
  const cupMatches = cupRows.results.map((r) => ({ id: r.id, from: r.scheduled_at, to: weekLater(r.scheduled_at) }));

  let applied = 0;
  if (!opts.dryRun && loans.length + cupMatches.length > 0) {
    // Jedna dávka = jedna transakce: smlouva a hráč se nikdy nerozejdou.
    const results = await db.batch([
      ...loans.map((l) => db.prepare("UPDATE loan_agreements SET until = ? WHERE id = ? AND status = 'active' AND until = ?").bind(l.to, l.id, l.from)),
      ...cupMatches.map((m) => db.prepare("UPDATE cup_matches SET scheduled_at = ? WHERE id = ? AND status = 'scheduled' AND scheduled_at = ?").bind(m.to, m.id, m.from)),
      ...loans.map((l) => db.prepare("UPDATE players SET loan_until = ? WHERE id = ? AND loan_until = ?").bind(l.to, l.playerId, l.from)),
    ]);
    applied = results.slice(0, loans.length + cupMatches.length).reduce((sum, r) => sum + (r.meta?.changes ?? 0), 0);
    logger.info({ module: M }, `posun ze svátků: hostování ${loans.length}, pohár ${cupMatches.length}, zapsáno ${applied}`);
  }
  return { dryRun: opts.dryRun, loans, cupMatches, applied };
}
