/**
 * Důvěra sudích ke komisaři rozhodčích.
 *
 * Patří dvojici sudí a člověk ve funkci, ne jeho klubu, a DO ZÁPASU NEVSTUPUJE.
 * Dřív tresty komisaře zhoršovaly vztah sudích k jeho klubu, takže za výkon
 * funkce platilo přísnějším pískáním mužstvo. Důvěra rozhoduje jen o tom, co si
 * sudí odnese ze školení a jestli na něj vůbec půjde.
 */

import { logger } from "../lib/logger";
import { governingLeagueId } from "../competition/rules";

const M = "referee-trust";

export const TRUST = {
  swap: -10, pause: -15, u21: -25, ban: -40, colleagueBanned: -15,
  u21Returned: 10,
  course: 15, licence: 20, licenceOverdue: -10,
} as const;

export interface TrustView { trust: number; reason: string }

/** Kdo za klub ve funkci jedná. Nový trenér téhož klubu začíná u sudích od nuly. */
export async function commissionerUser(db: D1Database, teamId: string): Promise<string | null> {
  const row = await db.prepare("SELECT user_id FROM teams WHERE id = ?")
    .bind(teamId).first<{ user_id: string | null }>()
    .catch((e) => { logger.warn({ module: M }, `trenér klubu ${teamId}`, e); return null; });
  return row?.user_id && row.user_id !== "ai" ? row.user_id : null;
}

export async function changeTrust(
  db: D1Database, o: { refereeId: string; userId: string; delta: number; reason: string },
): Promise<void> {
  await db.prepare(
    `INSERT INTO referee_commissioner_trust (referee_id, user_id, trust, reason)
     VALUES (?1, ?2, MAX(-100, MIN(100, ?3)), ?4)
     ON CONFLICT(referee_id, user_id) DO UPDATE SET
       trust = MAX(-100, MIN(100, referee_commissioner_trust.trust + ?3)),
       reason = excluded.reason, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now')`
  ).bind(o.refereeId, o.userId, o.delta, o.reason).run()
    .catch((e) => logger.warn({ module: M }, `důvěra sudího ${o.refereeId}`, e));
}

/** Totéž, když volající zná jen klub, který ve funkci jednal. */
export async function changeTrustOfTeam(
  db: D1Database, o: { refereeId: string; teamId: string; delta: number; reason: string },
): Promise<void> {
  const userId = await commissionerUser(db, o.teamId);
  if (userId) await changeTrust(db, { refereeId: o.refereeId, userId, delta: o.delta, reason: o.reason });
}

/** Co si o tomhle člověku sudí myslí. Kdo v mapě není, má nulu. */
export async function trustOf(db: D1Database, userId: string): Promise<Map<string, TrustView>> {
  const rows = await db.prepare(
    "SELECT referee_id, trust, reason FROM referee_commissioner_trust WHERE user_id = ?"
  ).bind(userId).all<{ referee_id: string; trust: number; reason: string }>()
    .catch((e) => { logger.warn({ module: M }, "načtení důvěry", e); return null; });
  return new Map((rows?.results ?? []).map((r) => [r.referee_id, { trust: r.trust, reason: r.reason }]));
}

/**
 * Zlost časem vychladne: bod za odehrané kolo. Kladná důvěra nevyprchává, tu si
 * komisař odpracoval. Počítají se jen kola řídící soutěže okresu, jinak by se
 * v okrese s III. třídou hojilo dvakrát rychleji.
 */
export async function healTrust(db: D1Database, leagueId: string): Promise<void> {
  if (await governingLeagueId(db, leagueId) !== leagueId) return;
  await db.prepare(
    `UPDATE referee_commissioner_trust SET trust = trust + 1
      WHERE trust < 0 AND referee_id IN (
        SELECT r.id FROM referees r JOIN leagues l ON l.district = r.district WHERE l.id = ?)`
  ).bind(leagueId).run()
    .catch((e) => logger.warn({ module: M }, "hojení důvěry", e));
}
