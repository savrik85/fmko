/**
 * Role zaměstnance v databázi. `staff_members.role` má CHECK s výčtem dvanácti rolí, novější role
 * proto leží ve sloupci `extra_role` (migrace 0361) a `role` je u nich NULL. Kdo potřebuje
 * skutečnou roli, čte STAFF_ROLE_SQL a zapisuje přes staffRoleColumns.
 */
import type { StaffRole } from "@okresni-masina/shared";
import { loadU21TeamId } from "../lib/u21-team";

/** Role mimo CHECK sloupce `role`. */
const EXTRA_ROLES: readonly StaffRole[] = ["team_manager", "u21_coach"];

/** Skutečná role v SELECTu, například `SELECT ${STAFF_ROLE_SQL} AS role`. */
export const STAFF_ROLE_SQL = "COALESCE(extra_role, role)";

export interface StaffRoleColumns { role: StaffRole | null; extraRole: StaffRole | null }

/** Do kterého ze dvou sloupců role patří; druhý se vždycky vyprázdní. */
export function staffRoleColumns(role: StaffRole): StaffRoleColumns {
  return EXTRA_ROLES.includes(role) ? { role: null, extraRole: role } : { role, extraRole: null };
}

/** Role, kterou AI klub neobsazuje: vedoucí mužstva pracuje s kabinou a ta u AI klubu není. */
export function isHumanClubRole(role: StaffRole): boolean {
  return role === "team_manager";
}

/** Proč klub roli nemá pro koho obsadit, nebo null: trenér U21 bez týmu U21 nemá co dělat. */
export async function roleWithoutWork(db: D1Database, teamId: string, role: StaffRole): Promise<string | null> {
  return role === "u21_coach" && !(await loadU21TeamId(db, teamId)) ? "Klub nemá tým U21." : null;
}

/** Kdo v klubu drží danou roli (kromě `exceptStaffId`), nebo null. */
export async function staffSlotHolder(db: D1Database, teamId: string, role: StaffRole, exceptStaffId = ""): Promise<string | null> {
  const row = await db.prepare(`SELECT id FROM staff_members WHERE team_id = ? AND ${STAFF_ROLE_SQL} = ? AND id != ?`)
    .bind(teamId, role, exceptStaffId).first<{ id: string }>();
  return row?.id ?? null;
}
