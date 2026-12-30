/**
 * Stěhování klubu do jiné obce okresu, správcem na přání trenéra
 * (POST /admin/teams/:teamId/relocate).
 *
 * Obec klubu (`teams.village_id`) čte většina hry při každém použití: dotace, vstupné, diváci,
 * dorost, derby, sněm. Přepsat se proto musí jen to, co drží vlastní kopii: název (club-rename.ts),
 * U21, dojíždění hráčů, vztahy s radnicí a rozjednané věci se starou obcí.
 */

import { haversineKm } from "../season/fanbase-helpers";
import { ensureVillageOfficials } from "../villages/officials-store";
import { clubNameError, clubNameTaken, NAME_TAKEN_ERROR, renameClub } from "./club-rename";
import { logger } from "./logger";

const M = "club-relocate";

export interface RelocateOptions {
  teamId: string;
  villageId: string;
  newName: string;
  /** Jen zkontroluje a vrátí, co by se stalo. */
  dryRun?: boolean;
}

export type RelocateResult =
  | { ok: false; status: 400 | 404 | 409; error: string }
  | { ok: true; moved: boolean; oldName: string; newName: string; from: string; to: string; commuters: number };

interface ClubRow {
  name: string;
  league_id: string | null;
  parent_team_id: string | null;
  team_type: string | null;
  stadium_name: string | null;
  village_id: string;
  village: string;
  district: string;
  lat: number;
  lng: number;
}

export async function relocateClub(db: D1Database, opts: RelocateOptions): Promise<RelocateResult> {
  const { teamId, villageId } = opts;
  const newName = opts.newName.trim();
  const club = await db.prepare(
    `SELECT t.name, t.league_id, t.parent_team_id, t.team_type, t.stadium_name, t.village_id,
            v.name AS village, v.district, v.lat, v.lng
       FROM teams t JOIN villages v ON v.id = t.village_id WHERE t.id = ?`,
  ).bind(teamId).first<ClubRow>();
  if (!club) return { ok: false, status: 404, error: "Klub nenalezen" };
  if (club.parent_team_id || club.team_type === "u21") return { ok: false, status: 400, error: "U21 se stěhuje jen se svým áčkem" };

  const target = await db.prepare("SELECT name, district, lat, lng, registration_locked FROM villages WHERE id = ?")
    .bind(villageId).first<{ name: string; district: string; lat: number; lng: number; registration_locked: number }>();
  if (!target) return { ok: false, status: 404, error: "Obec nenalezena" };
  if (villageId === club.village_id) return { ok: false, status: 409, error: `Klub už v obci ${target.name} je` };
  // Liga patří okresu, klub z jiného okresu by v ní neměl co dělat.
  if (target.district !== club.district) return { ok: false, status: 400, error: `Klub se může stěhovat jen v okrese ${club.district}` };
  if (target.registration_locked) return { ok: false, status: 400, error: `V obci ${target.name} už je klubů dost` };

  const nameError = clubNameError(newName, target.name);
  if (nameError) return { ok: false, status: 400, error: nameError };
  const renames = newName !== club.name;
  if (renames && await clubNameTaken(db, teamId, newName)) return { ok: false, status: 409, error: NAME_TAKEN_ERROR };

  const teams = "(SELECT id FROM teams WHERE id = ?1 OR (parent_team_id = ?1 AND team_type = 'u21'))";
  const commuters = (await db.prepare(`SELECT COUNT(*) AS n FROM players WHERE team_id IN ${teams} AND residence = ?2`)
    .bind(teamId, club.village).first<{ n: number }>())?.n ?? 0;
  const summary = { oldName: club.name, newName, from: club.village, to: target.name, commuters };
  if (opts.dryRun) return { ok: true, moved: false, ...summary };

  // Název jde první: je podmíněný starým názvem, takže souběžné přejmenování stěhování zastaví.
  // Kdyby spadl zápis za ním, stačí stěhování pustit znovu, název už bude sedět.
  if (renames) {
    const outcome = await renameClub(db, { teamId, oldName: club.name, newName, chosenByManager: true });
    if (outcome === "name_taken") return { ok: false, status: 409, error: NAME_TAKEN_ERROR };
    if (outcome === "name_changed") return { ok: false, status: 409, error: "Název se mezitím změnil, zkus to znovu" };
  }

  const km = Math.max(1, Math.round(haversineKm(club.lat, club.lng, target.lat, target.lng)));
  const now = new Date().toISOString();
  await db.batch([
    db.prepare(`UPDATE teams SET village_id = ?2 WHERE id IN ${teams}`).bind(teamId, villageId),
    db.prepare("UPDATE teams SET stadium_name = ? WHERE id = ? AND stadium_name = ?")
      .bind(`Sportovní areál ${target.name}`, teamId, `Sportovní areál ${club.village}`),
    // Kdo bydlel ve staré obci, nově dojíždí. Kdo bydlí v nové, má to na hřiště pěšky.
    db.prepare(`UPDATE players SET commute_km = ?3 WHERE team_id IN ${teams} AND residence = ?2`).bind(teamId, club.village, km),
    db.prepare(`UPDATE players SET commute_km = 0 WHERE team_id IN ${teams} AND residence = ?2`).bind(teamId, target.name),
    // Radnice nové obce klub nezná, začíná se od nuly jako u nově založeného klubu.
    db.prepare(`DELETE FROM village_team_favor WHERE team_id IN ${teams}`).bind(teamId),
    db.prepare("INSERT INTO village_team_favor (id, village_id, team_id, official_id, favor, trust, updated_at) VALUES (?, ?, ?, NULL, 50, 50, ?)")
      .bind(crypto.randomUUID(), villageId, teamId, now),
    // Rozjednané věci se starou obcí končí bez postihu (propadlá petice by jinak ubrala přízeň nové).
    db.prepare(`UPDATE village_petitions SET status = 'expired' WHERE status = 'active' AND team_id IN ${teams}`).bind(teamId),
    db.prepare(`UPDATE village_investments SET status = 'expired' WHERE status = 'offered' AND team_id IN ${teams}`).bind(teamId),
    db.prepare(`UPDATE village_pub_encounters SET status = 'expired' WHERE status = 'active' AND team_id IN ${teams}`).bind(teamId),
    db.prepare("INSERT INTO news (id, league_id, type, headline, body, created_at) VALUES (?, ?, 'rename', ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))")
      .bind(crypto.randomUUID(), club.league_id, `${club.name} se stěhuje do obce ${target.name}`,
        `Klub ${club.name} opouští obec ${club.village} a nově hraje v obci ${target.name}.${renames ? ` Jmenuje se ${newName}.` : ""}`),
  ]);
  await ensureVillageOfficials(db, villageId)
    .catch((e) => logger.warn({ module: M, teamId }, `zastupitelstvo obce ${target.name}`, e));
  logger.info({ module: M, teamId }, `${club.name} (${club.village}) přestěhován do obce ${target.name} jako ${newName}`);
  return { ok: true, moved: true, ...summary };
}
