/**
 * Licence rozhodčích: A smí všechno, B všechno pod přeborem, C jen U21.
 *
 * Licence má jen okres, který má (nebo měl) komisaře rozhodčích. Jinde je sloupec
 * NULL a deleguje se jako dřív. Uděluje ji komisař, hra hlídá podmínku zkušenosti.
 */

import { gameExpiry } from "../lib/game-time";
import { logger } from "../lib/logger";
import { changeTrust, commissionerUser, TRUST } from "./trust";

const M = "referee-licences";

export type Licence = "A" | "B" | "C";
export const LICENCE_MIN_EXPERIENCE: Record<Licence, number> = { A: 70, B: 45, C: 0 };
/** Kolik herních dnů sudí počká na licenci, na kterou má, než ho to naštve. */
export const LICENCE_PATIENCE_DAYS = 14;

const RANK: Record<Licence, number> = { C: 1, B: 2, A: 3 };

interface Licensed { licence: string | null; experience: number }

export function licenceFor(experience: number): Licence {
  if (experience >= LICENCE_MIN_EXPERIENCE.A) return "A";
  return experience >= LICENCE_MIN_EXPERIENCE.B ? "B" : "C";
}

/** Vyšší licence, na kterou sudí má a ještě ji nedostal. */
export function nextLicence(r: Licensed): Licence | null {
  if (!r.licence) return null;
  const deserved = licenceFor(r.experience);
  return RANK[deserved] > (RANK[r.licence as Licence] ?? 0) ? deserved : null;
}

export function requiredLicence(league: { level: string; league_type: string }): Licence {
  if (league.league_type === "u21") return "C";
  return league.level === "okresni_soutez" || league.level === "iv_trida" ? "B" : "A";
}

export function licenceRank(licence: Licence): number { return RANK[licence]; }

/**
 * Kdo z listiny smí zápas pískat. Když nikdo s licencí není, bere se o stupeň
 * níž, zápas nesmí zůstat bez sudího. Okres bez licencí se nefiltruje vůbec.
 */
export function eligibleReferees<T extends Licensed>(pool: T[], required: Licence): T[] {
  if (!pool.some((r) => r.licence)) return pool;
  const rankOf = (r: T) => RANK[(r.licence as Licence | null) ?? licenceFor(r.experience)];
  for (let rank = RANK[required]; rank > 0; rank--) {
    const allowed = pool.filter((r) => rankOf(r) >= rank);
    if (allowed.length > 0) return allowed;
  }
  return pool;
}

/**
 * Doplní licence sudím, kteří ji nemají, podle zkušenosti. Okres je dostane
 * s prvním komisařem a zůstanou mu, i když funkce později osiří.
 * Vrací, jestli okres licence má.
 */
export async function ensureLicences(db: D1Database, district: string): Promise<boolean> {
  try {
    await db.prepare(
      `UPDATE referees
          SET licence = CASE WHEN experience >= ? THEN 'A' WHEN experience >= ? THEN 'B' ELSE 'C' END
        WHERE district = ? AND licence IS NULL
          AND (EXISTS (SELECT 1 FROM referees x WHERE x.district = ? AND x.licence IS NOT NULL)
            OR EXISTS (SELECT 1 FROM competition_officials o JOIN leagues l ON l.id = o.league_id
                        WHERE l.district = ? AND o.role = 'rozhodcich' AND o.status IN ('active','suspended')))`
    ).bind(LICENCE_MIN_EXPERIENCE.A, LICENCE_MIN_EXPERIENCE.B, district, district, district).run();
    const row = await db.prepare("SELECT 1 AS has FROM referees WHERE district = ? AND licence IS NOT NULL LIMIT 1")
      .bind(district).first<{ has: number }>();
    return !!row;
  } catch (e) {
    logger.warn({ module: M }, `doplnění licencí okresu ${district}`, e);
    return false;
  }
}

export type GrantResult = { ok: true; licence: Licence } | { ok: false; reason: string };

export async function grantLicence(
  db: D1Database, o: { refereeId: string; district: string; userId: string },
): Promise<GrantResult> {
  const ref = await db.prepare("SELECT licence, experience FROM referees WHERE id = ? AND district = ? AND status = 'active'")
    .bind(o.refereeId, o.district).first<{ licence: string | null; experience: number }>()
    .catch((e) => { logger.warn({ module: M }, "sudí k licenci", e); return null; });
  if (!ref) return { ok: false, reason: "Takový rozhodčí na listině není." };
  if (!ref.licence) return { ok: false, reason: "V tomhle okrese licence neplatí. Začnou platit, až si grémium zvolí komisaře rozhodčích." };

  const licence = nextLicence(ref);
  if (!licence) return { ok: false, reason: "Na vyšší licenci zatím nemá dost zkušeností." };

  // Podmínka na dosavadní licenci: dvojí kliknutí nesmí přičíst důvěru dvakrát.
  const res = await db.prepare("UPDATE referees SET licence = ?, licence_due_since = NULL WHERE id = ? AND licence = ?")
    .bind(licence, o.refereeId, ref.licence).run()
    .catch((e) => { logger.error({ module: M }, "zápis licence", e); return null; });
  if (!res || (res.meta?.changes ?? 0) === 0) return { ok: false, reason: "Licenci se nepodařilo zapsat." };

  await changeTrust(db, { refereeId: o.refereeId, userId: o.userId, delta: TRUST.licence, reason: `Konečně mám licenci ${licence}.` });
  return { ok: true, licence };
}

/** Kdo na licenci má a komisař ho nechá čekat, tomu ubývá důvěra: každých čtrnáct herních dnů. */
export async function punishOverdueLicences(db: D1Database, gameDate: string): Promise<number> {
  const rows = await db.prepare(
    `SELECT r.id, r.licence_due_since AS since,
            (SELECT o.team_id FROM competition_officials o JOIN leagues l ON l.id = o.league_id
              WHERE l.district = r.district AND o.role = 'rozhodcich' AND o.status = 'active' LIMIT 1) AS team_id
       FROM referees r WHERE r.licence_due_since IS NOT NULL AND r.status = 'active'`
  ).bind().all<{ id: string; since: string; team_id: string | null }>()
    .catch((e) => { logger.warn({ module: M }, "nevyřízené licence", e); return null; });

  let punished = 0;
  for (const r of rows?.results ?? []) {
    // S novou sezónou se herní čas vrací, lhůta pak běží znovu ode dneška.
    const rewound = r.since > gameDate;
    if (!rewound && gameExpiry(r.since, LICENCE_PATIENCE_DAYS) > gameDate) continue;
    const userId = r.team_id ? await commissionerUser(db, r.team_id) : null;
    const res = await db.prepare("UPDATE referees SET licence_due_since = ? WHERE id = ? AND licence_due_since = ?")
      .bind(gameDate, r.id, r.since).run()
      .catch((e) => { logger.warn({ module: M }, "posun lhůty licence", e); return null; });
    if (rewound || !userId || (res?.meta?.changes ?? 0) === 0) continue;
    await changeTrust(db, { refereeId: r.id, userId, delta: TRUST.licenceOverdue, reason: "Na licenci mám a pořád ji nemám." });
    punished++;
  }
  return punished;
}
