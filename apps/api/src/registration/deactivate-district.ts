/**
 * Vypnutí okresu, který nikdo nehraje (Děčín, 30. 12. 2026). Smaže jen záznam o otevření
 * (`district_registrations`): okres zmizí z úvodní stránky, mapy i vlastní adresy a chová se jako každý,
 * který se ještě neotevřel. Obce, sponzoři a zmrazená liga zůstanou, takže se dá schválením nové žádosti
 * zase otevřít a první trenér ligu rozjede.
 */
import { logger } from "../lib/logger";

export type DeactivateDistrictResult =
  | { ok: true; district: string; dryRun: boolean; invitationsCancelled: number; accountsReleased: number }
  | { ok: false; status: 404 | 409; reason: string };

const INVITED = "FROM league_requests WHERE district = ? AND status = 'invited'";
/** Účet bez klubu zamčený na vypínaný okres by jinak nesměl založit klub nikde (`districtAccess`). */
const LOCKED_ACCOUNTS = "FROM users WHERE registration_district = ? AND NOT EXISTS (SELECT 1 FROM teams t WHERE t.user_id = users.id)";

export async function deactivateDistrict(db: D1Database, district: string, opts: { dryRun: boolean }): Promise<DeactivateDistrictResult> {
  const state = await db.prepare(
    `SELECT (SELECT 1 FROM district_registrations WHERE district = ?1) AS registered,
            (SELECT COUNT(*) FROM teams t JOIN villages v ON v.id = t.village_id WHERE v.district = ?1 AND t.user_id <> 'ai') AS humans,
            (SELECT COUNT(*) FROM leagues l LEFT JOIN leagues p ON p.id = l.parent_league_id
              WHERE (l.district = ?1 OR p.district = ?1) AND l.status = 'active' AND l.waiting = 0) AS playing`,
  ).bind(district).first<{ registered: number | null; humans: number; playing: number }>();
  if (!state?.registered) return { ok: false, status: 404, reason: "Okres v registracích není." };
  if (state.humans > 0) return { ok: false, status: 409, reason: "V okrese má klub člověk, vypnout nejde." };
  if (state.playing > 0) return { ok: false, status: 409, reason: "Liga okresu ještě hraje, nejdřív ji zmraz (close-waiting-league)." };

  const count = async (from: string) => (await db.prepare(`SELECT COUNT(*) AS n ${from}`).bind(district).first<{ n: number }>())?.n ?? 0;
  const result = {
    ok: true as const, district, dryRun: opts.dryRun,
    invitationsCancelled: await count(INVITED), accountsReleased: await count(LOCKED_ACCOUNTS),
  };
  if (opts.dryRun) return result;
  await db.batch([
    db.prepare("DELETE FROM district_registrations WHERE district = ?").bind(district),
    db.prepare(`UPDATE league_requests SET status = 'pending', activation_hash = NULL, activation_expires_at = NULL WHERE id IN (SELECT id ${INVITED})`).bind(district),
    db.prepare(`UPDATE users SET registration_district = NULL WHERE id IN (SELECT id ${LOCKED_ACCOUNTS})`).bind(district),
  ]);
  logger.info({ module: "registration" }, `okres ${district} vypnutý, zrušené odkazy ${result.invitationsCancelled}, uvolněné účty ${result.accountsReleased}`);
  return result;
}
