/**
 * Zaměstnanec klubu jako člověk na druhém konci telefonu: každý má jedno vlákno (staff-conversation.ts)
 * a všechna jeho hlášení chodí tam. Jen áčka lidských klubů; AI klubům zůstávají obecná vlákna podle role.
 */
import { ROLE_DEFS, staffRoleLabel, type StaffRole } from "@okresni-masina/shared";
import { logger } from "../lib/logger";
import { staffConversationId, staffMessageStmts, type StaffContact } from "./staff-conversation";
import { rowEffectiveness, type StaffEffectRow } from "./staff-effects";
import { sendStaffSystemMessage, type StaffMessageOptions } from "./staff-messages";
import { STAFF_ROLE_SQL } from "./staff-role";
import { lowerFirst } from "./staff-text";

const M = "staff-member";

export interface ClubStaff extends StaffContact {
  teamId: string;
  role: StaffRole;
  gender: "m" | "f";
  /** Síla v roli 0–20. */
  strength: number;
}

interface ClubStaffRow {
  id: string; team_id: string; real_role: StaffRole | null; first_name: string; last_name: string; gender: string; avatar: string;
}

const SELECT_STAFF = `SELECT s.id, s.team_id, ${STAFF_ROLE_SQL} AS real_role, s.first_name, s.last_name, s.gender, s.avatar,
         s.coaching, s.medicine, s.maintenance, s.judgement, s.communication, s.work_rate, s.charm
    FROM staff_members s JOIN teams t ON t.id = s.team_id
   WHERE s.team_id = ? AND t.user_id != 'ai' AND COALESCE(t.team_type, 'senior') != 'u21'`;

function toClubStaff(row: ClubStaffRow | null): ClubStaff | null {
  if (!row?.real_role || !(row.real_role in ROLE_DEFS)) return null;
  return {
    id: row.id, teamId: row.team_id, role: row.real_role, firstName: row.first_name, lastName: row.last_name, avatar: row.avatar,
    roleTitle: lowerFirst(staffRoleLabel(row.real_role, row.gender)),
    gender: row.gender === "f" ? "f" : "m",
    strength: rowEffectiveness(row as unknown as StaffEffectRow, row.real_role),
  };
}

/** Zaměstnanec áčka lidského klubu podle id, nebo null (odešel, AI klub, U21). */
export async function loadStaffMember(db: D1Database, teamId: string, staffId: string): Promise<ClubStaff | null> {
  return toClubStaff(await db.prepare(`${SELECT_STAFF} AND s.id = ?`).bind(teamId, staffId).first<ClubStaffRow>()
    .catch((e) => { logger.warn({ module: M, teamId }, `zaměstnanec ${staffId}`, e); return null; }));
}

/** Kdo roli v klubu drží, nebo null. Skautů může být víc, vrací se první najatý. */
export async function loadStaffInRole(db: D1Database, teamId: string, role: StaffRole): Promise<ClubStaff | null> {
  return toClubStaff(await db.prepare(`${SELECT_STAFF} AND ${STAFF_ROLE_SQL} = ? ORDER BY s.hired_at, s.id LIMIT 1`).bind(teamId, role).first<ClubStaffRow>()
    .catch((e) => { logger.warn({ module: M, teamId }, `zaměstnanec v roli ${role}`, e); return null; }));
}

/** Zpráva do vlákna zaměstnance. Když neodejde, práce, kterou hlásí, platí dál. */
export async function sendAsStaff(
  db: D1Database, staff: ClubStaff, body: string, metadata: Record<string, unknown> = { type: "staff" }, preview?: string,
): Promise<void> {
  try {
    const convId = await staffConversationId(db, staff.teamId, staff);
    await db.batch(staffMessageStmts(db, convId, staff, body, metadata, preview));
  } catch (e) {
    logger.error({ module: M, teamId: staff.teamId }, `zpráva od zaměstnance ${staff.id}`, e);
  }
}

/** Zpráva od toho, kdo má roli na starosti. Bez něj přijde do obecného vlákna `fallback`. */
export async function sendFromRole(
  db: D1Database, teamId: string, role: StaffRole, body: string, fallback: { name: string; title: string }, options: StaffMessageOptions = {},
): Promise<void> {
  const staff = await loadStaffInRole(db, teamId, role);
  if (staff) await sendAsStaff(db, staff, body, options.metadata, options.preview);
  else await sendStaffSystemMessage(db, teamId, fallback.name, fallback.title, body, options);
}

/** Kdo hlásí zranění, když klub lékaře nemá. */
export const NO_DOCTOR = { name: "Zdravotník", title: "Zdravotník" };
