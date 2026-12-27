/**
 * Zaměstnanci (realizační tým) — API.
 * GET staff (sloty + efekty), GET market (volní v okrese), POST hire/fire/reassign/course.
 */

import { Hono } from "hono";
import type { Bindings } from "../index";
import { logger } from "../lib/logger";
import { requireTeamOwnership, requireOwnedTeamRead } from "../auth/middleware";
import { recordTransaction, assertPurchaseAllowed } from "../season/finance-processor";
import {
  ROLE_DEFS, STAFF_ATTRIBUTE_LABELS, licenceLabel, staffRequiredLicence, maxScoutsForLicence,
  type StaffRole, type StaffAttributeKey, type LicenceLevel,
} from "@okresni-masina/shared";
import { calculateStaffEffects } from "../staff/staff-effects";
import { STAFF_PARTICIPANT_PREFIX, staffConversationId, staffParticipantId } from "../staff/staff-conversation";
import { loadStaffMember } from "../staff/staff-member";
import { STAFF_ROLE_SQL, staffRoleColumns, staffSlotHolder } from "../staff/staff-role";
import {
  endStaffTasksOnLeave, createStaffTask, cancelStaffTask, loadStaffTaskViews, loadStaffTaskPlayers, findNextLeagueMatch, gameDay,
} from "../staff/staff-tasks";

export const staffRouter = new Hono<{ Bindings: Bindings }>();

// Mutace vyžadují vlastnictví týmu (GET jsou otevřené — middleware je propouští).
staffRouter.use("/teams/:teamId/staff", requireTeamOwnership);
staffRouter.use("/teams/:teamId/staff/*", requireTeamOwnership);

const ATTR_COLUMNS: StaffAttributeKey[] = [
  "coaching", "medicine", "maintenance", "judgement", "communication", "work_rate", "charm",
];

interface StaffRow {
  id: string;
  district: string;
  team_id: string | null;
  role: string | null;
  profession: string;
  first_name: string;
  last_name: string;
  gender: string;
  age: number;
  coaching: number;
  medicine: number;
  maintenance: number;
  judgement: number;
  communication: number;
  work_rate: number;
  charm: number;
  weekly_wage: number;
  signing_fee: number;
  avatar: string;
  description: string | null;
  course_attribute: string | null;
  course_points: number | null;
  course_weeks_remaining: number | null;
  hired_at: string | null;
  listed_until: string | null;
  task_cooldown_until: string | null;
}

function mapStaff(row: StaffRow) {
  let avatar: Record<string, unknown> = {};
  try { avatar = JSON.parse(row.avatar); } catch (e) { logger.warn({ module: "staff" }, "parse avatar", e); }
  return {
    id: row.id,
    district: row.district,
    teamId: row.team_id,
    role: row.role,
    profession: row.profession,
    firstName: row.first_name,
    lastName: row.last_name,
    gender: row.gender,
    age: row.age,
    coaching: row.coaching,
    medicine: row.medicine,
    maintenance: row.maintenance,
    judgement: row.judgement,
    communication: row.communication,
    workRate: row.work_rate,
    charm: row.charm,
    weeklyWage: row.weekly_wage,
    signingFee: row.signing_fee,
    avatar,
    description: row.description,
    courseAttribute: row.course_attribute,
    coursePoints: row.course_points,
    courseWeeksRemaining: row.course_weeks_remaining,
    hiredAt: row.hired_at,
    listedUntil: row.listed_until,
    taskCooldownUntil: row.task_cooldown_until,
  };
}

const STAFF_COLS =
  `id, district, team_id, ${STAFF_ROLE_SQL} AS role, profession, first_name, last_name, gender, age, coaching, medicine, maintenance, judgement, communication, work_rate, charm, weekly_wage, signing_fee, avatar, description, course_attribute, course_points, course_weeks_remaining, hired_at, listed_until, task_cooldown_until`;

/** Jakou licenci trenéra kandidát chce — podle své nejsilnější vlastnosti. */
function requiredLicence(row: StaffRow): LicenceLevel {
  return staffRequiredLicence(Math.max(...ATTR_COLUMNS.map((a) => (row as unknown as Record<string, number>)[a] ?? 0)));
}

/** Licence trenéra klubu (rezerva spadá pod trenéra áčka). Bez trenéra = bez licence. */
async function loadCoachLicence(db: D1Database, teamId: string): Promise<number> {
  const row = await db.prepare(
    `SELECT m.licence_level FROM teams t
       JOIN managers m ON m.team_id = COALESCE(t.parent_team_id, t.id)
      WHERE t.id = ?`,
  ).bind(teamId).first<{ licence_level: number | null }>()
    .catch((e) => { logger.warn({ module: "staff" }, "load coach licence", e); return null; });
  return row?.licence_level ?? 0;
}

/** Načte aktuální herní datum týmu (fallback = dnešní reálné datum). */
async function loadGameDate(db: D1Database, teamId: string): Promise<string> {
  const row = await db.prepare("SELECT game_date FROM teams WHERE id = ?")
    .bind(teamId).first<{ game_date: string }>()
    .catch((e) => { logger.warn({ module: "staff" }, "load game_date", e); return null; });
  return row?.game_date ?? new Date().toISOString().slice(0, 10);
}

/** Cena/délka/body kurzu podle aktuální hodnoty atributu (dražší pro vyšší hodnoty). */
function computeCourse(current: number): { points: number; weeks: number; cost: number } | null {
  if (current >= 20) return null;
  const points = Math.min(3, 20 - current);
  const weeks = 3 + Math.floor(current / 7); // 3–5 týdnů
  const cost = Math.round((5 + current) * 1400); // ~9–34 k Kč
  return { points, weeks, cost };
}

/** GET /teams/:teamId/staff — najatí zaměstnanci + agregované efekty + nabídky kurzů. */
staffRouter.get("/teams/:teamId/staff", async (c) => {
  const teamId = c.req.param("teamId");
  const rows = await c.env.DB.prepare(`SELECT ${STAFF_COLS} FROM staff_members WHERE team_id = ? ORDER BY hired_at ASC`)
    .bind(teamId).all<StaffRow>()
    .catch((e) => { logger.warn({ module: "staff" }, "load hired staff", e); return { results: [] as StaffRow[] }; });

  const effects = calculateStaffEffects(rows.results);
  const staff = rows.results.map((row) => {
    const m = mapStaff(row);
    // Nabídky kurzů per atribut (pokud právě neběží jiný kurz)
    const courses = row.course_attribute
      ? null
      : ATTR_COLUMNS.map((attr) => {
          const quote = computeCourse((row as unknown as Record<string, number>)[attr]);
          return quote ? { attribute: attr, ...quote } : null;
        }).filter(Boolean);
    return { ...m, courses };
  });

  // Kdo už v telefonu vlákno má, na toho karta vede rovnou. Ostatním ho založí tlačítko „Napsat SMS“.
  const threads = await c.env.DB.prepare("SELECT id, participant_id FROM conversations WHERE team_id = ? AND type = 'system' AND participant_id LIKE ?")
    .bind(teamId, `${STAFF_PARTICIPANT_PREFIX}%`).all<{ id: string; participant_id: string }>()
    .catch((e) => { logger.warn({ module: "staff" }, "vlákna zaměstnanců", e); return { results: [] as Array<{ id: string; participant_id: string }> }; });
  const threadOf = new Map(threads.results.map((t) => [t.participant_id, t.id]));

  const coachLicence = await loadCoachLicence(c.env.DB, teamId);
  const maxScouts = maxScoutsForLicence(coachLicence);

  return c.json({
    staff: staff.map((s) => ({ ...s, conversationId: threadOf.get(staffParticipantId(s.id)) ?? null })),
    effects, coachLicence, maxScouts,
  });
});

/** GET /teams/:teamId/staff/market — volní kandidáti v okrese týmu. */
staffRouter.get("/teams/:teamId/staff/market", async (c) => {
  const teamId = c.req.param("teamId");
  const team = await c.env.DB.prepare(
    "SELECT v.district FROM teams t JOIN villages v ON t.village_id = v.id WHERE t.id = ?"
  ).bind(teamId).first<{ district: string }>()
    .catch((e) => { logger.warn({ module: "staff" }, "load team district", e); return null; });
  if (!team) return c.json({ error: "Tým nenalezen" }, 404);

  const rows = await c.env.DB.prepare(
    `SELECT ${STAFF_COLS} FROM staff_members WHERE district = ? AND team_id IS NULL ORDER BY weekly_wage DESC`
  ).bind(team.district).all<StaffRow>()
    .catch((e) => { logger.warn({ module: "staff" }, "load market", e); return { results: [] as StaffRow[] }; });

  const coachLicence = await loadCoachLicence(c.env.DB, teamId);
  return c.json({
    coachLicence,
    market: rows.results.map((r) => ({ ...mapStaff(r), requiredLicence: requiredLicence(r) })),
  });
});

/** POST /teams/:teamId/staff/:staffId/hire { role } — najme kandidáta na roli (race-safe). */
staffRouter.post("/teams/:teamId/staff/:staffId/hire", async (c) => {
  const teamId = c.req.param("teamId");
  const staffId = c.req.param("staffId");
  const body = await c.req.json<{ role?: string }>().catch((e) => {
    logger.warn({ module: "staff" }, "parse hire body", e);
    return {} as { role?: string };
  });

  // Pravidla náboru (licence, sloty, rozpočet, souběh) v services/staff-hire.ts, sdílí je AI trenér.
  const { hireStaff } = await import("../services/staff-hire");
  const res = await hireStaff(c.env.DB, teamId, staffId, body.role);
  if (!res.ok) return c.json({ error: res.error }, res.status);

  const hired = await c.env.DB.prepare(`SELECT ${STAFF_COLS} FROM staff_members WHERE id = ?`)
    .bind(staffId).first<StaffRow>();
  return c.json({ ok: true, staff: hired ? mapStaff(hired) : null });
});

/** POST /teams/:teamId/staff/:staffId/fire — propuštění (zdarma, zpět do poolu). */
staffRouter.post("/teams/:teamId/staff/:staffId/fire", async (c) => {
  const teamId = c.req.param("teamId");
  const staffId = c.req.param("staffId");

  const gameDate = await loadGameDate(c.env.DB, teamId);
  // Vrátit do poolu na ~2 týdny (listed_until), zrušit případný kurz
  const listedUntil = new Date(new Date(gameDate).getTime() + 14 * 24 * 3600 * 1000).toISOString();

  const res = await c.env.DB.prepare(
    "UPDATE staff_members SET team_id = NULL, role = NULL, extra_role = NULL, hired_at = NULL, listed_until = ?, course_attribute = NULL, course_points = NULL, course_weeks_remaining = NULL WHERE id = ? AND team_id = ?"
  ).bind(listedUntil, staffId, teamId).run()
    .catch((e) => { logger.error({ module: "staff" }, "fire failed", e); return null; });
  if (!res || (res.meta?.changes ?? 0) === 0) return c.json({ error: "Zaměstnanec nenalezen" }, 404);
  await endScoutTask(c.env.DB, teamId, staffId);
  await endStaffTasksOnLeave(c.env.DB, teamId, staffId, gameDate);

  return c.json({ ok: true });
});

/** Odchod skauta (propuštění nebo jiná role) ukončí jeho úkol. Hlášení zůstanou, dokud platí. */
async function endScoutTask(db: D1Database, teamId: string, staffId: string): Promise<void> {
  await db.prepare(
    `UPDATE scout_assignments SET status = 'cancelled', end_reason = 'scout_left', revisit_report_id = NULL,
       closed_at = strftime('%Y-%m-%dT%H:%M:%SZ','now')
     WHERE team_id = ? AND staff_id = ? AND status = 'active'`,
  ).bind(teamId, staffId).run()
    .catch((e) => logger.warn({ module: "staff" }, "ukončení úkolu skauta", e));
}

/** POST /teams/:teamId/staff/:staffId/reassign { role } — přesun na jiný volný slot. */
staffRouter.post("/teams/:teamId/staff/:staffId/reassign", async (c) => {
  const teamId = c.req.param("teamId");
  const staffId = c.req.param("staffId");
  const body = await c.req.json<{ role?: string }>().catch(() => ({} as { role?: string }));
  const role = body.role as StaffRole | undefined;
  if (!role || !(role in ROLE_DEFS)) return c.json({ error: "Neplatná role" }, 400);

  const cur = await c.env.DB.prepare(`SELECT ${STAFF_ROLE_SQL} AS role FROM staff_members WHERE id = ? AND team_id = ?`)
    .bind(staffId, teamId).first<{ role: string }>()
    .catch((e) => { logger.warn({ module: "staff" }, "reassign load", e); return null; });
  if (!cur) return c.json({ error: "Zaměstnanec nenalezen" }, 404);
  if (cur.role === role) return c.json({ ok: true }); // beze změny

  if (role === "skaut") {
    const coachLicence = await loadCoachLicence(c.env.DB, teamId);
    const maxScouts = maxScoutsForLicence(coachLicence);
    const scoutCountRow = await c.env.DB.prepare("SELECT COUNT(*) as count FROM staff_members WHERE team_id = ? AND role = 'skaut' AND id != ?")
      .bind(teamId, staffId).first<{ count: number }>()
      .catch((e) => { logger.warn({ module: "staff" }, "reassign check scout slots", e); return null; });
    const count = scoutCountRow?.count ?? 0;
    if (count >= maxScouts) {
      return c.json({ error: `Máš už plný počet skautů (${maxScouts}). Pro dalšího potřebuješ vyšší trenérskou licenci.` }, 409);
    }
  } else {
    const occupied = await staffSlotHolder(c.env.DB, teamId, role, staffId)
      .catch((e) => { logger.warn({ module: "staff" }, "reassign check slot", e); return null; });
    if (occupied) return c.json({ error: `Slot „${ROLE_DEFS[role].label}" je obsazený.` }, 409);
  }

  const slot = staffRoleColumns(role);
  await c.env.DB.prepare("UPDATE staff_members SET role = ?, extra_role = ? WHERE id = ? AND team_id = ?")
    .bind(slot.role, slot.extraRole, staffId, teamId).run()
    .catch((e) => { logger.error({ module: "staff" }, "reassign failed", e); throw e; });
  if (cur.role === "skaut") await endScoutTask(c.env.DB, teamId, staffId);
  else await endStaffTasksOnLeave(c.env.DB, teamId, staffId, await loadGameDate(c.env.DB, teamId));
  const { introduceStaff } = await import("../services/staff-hire");
  await introduceStaff(c.env.DB, teamId, role);
  return c.json({ ok: true });
});

export type StartCourseResult =
  | { ok: true; course: { attribute: StaffAttributeKey; points: number; weeks: number; cost: number } }
  | { ok: false; status: 400 | 404 | 409; error: string };

/**
 * Pošle zaměstnance na kurz. Kontrola „už je na kurzu“ je součástí zápisu (podmíněný UPDATE)
 * a platí se až po něm: dřív se četlo, pak zapsalo a zaplatilo zvlášť, takže dvojklik
 * (dva souběžné požadavky) zaplatil kurz dvakrát.
 */
export async function startStaffCourse(db: D1Database, teamId: string, staffId: string, rawAttribute: unknown): Promise<StartCourseResult> {
  const attribute = rawAttribute as StaffAttributeKey | undefined;
  if (!attribute || !ATTR_COLUMNS.includes(attribute)) return { ok: false, status: 400, error: "Neplatný atribut" };

  const row = await db.prepare(`SELECT ${STAFF_COLS} FROM staff_members WHERE id = ? AND team_id = ?`)
    .bind(staffId, teamId).first<StaffRow>()
    .catch((e) => { logger.warn({ module: "staff" }, "course load staff", e); return null; });
  if (!row) return { ok: false, status: 404, error: "Zaměstnanec nenalezen" };
  if (row.course_attribute) return { ok: false, status: 409, error: "Zaměstnanec už je na kurzu." };

  const current = (row as unknown as Record<string, number>)[attribute];
  const quote = computeCourse(current);
  if (!quote) return { ok: false, status: 400, error: "Tenhle atribut je už na maximu (20)." };

  const allowed = await assertPurchaseAllowed(db, teamId, quote.cost);
  if (!allowed.ok) return { ok: false, status: 400, error: allowed.reason };

  const gameDate = await loadGameDate(db, teamId);

  // Nárok atomicky: kurz zapíše jen ten požadavek, který zaměstnance zastihl bez kurzu
  // a s hodnotou atributu, ze které se počítala cena
  const claim = await db.prepare(
    `UPDATE staff_members SET course_attribute = ?, course_points = ?, course_weeks_remaining = ?
      WHERE id = ? AND team_id = ? AND course_attribute IS NULL AND ${attribute} = ?`,
  ).bind(attribute, quote.points, quote.weeks, staffId, teamId, current).run()
    .catch((e) => { logger.error({ module: "staff" }, "course start failed", e); throw e; });
  if (claim.meta.changes !== 1) return { ok: false, status: 409, error: "Zaměstnanec už je na kurzu." };

  try {
    await recordTransaction(db, teamId, "course_fee", -quote.cost,
      `Kurz (${STAFF_ATTRIBUTE_LABELS[attribute as StaffAttributeKey] ?? attribute}) pro ${row.first_name} ${row.last_name}`, gameDate, staffId);
  } catch (e) {
    // Platba neprošla (rozpočet mezitím spadl do mínusu): kurz bez zaplacení nesmí zůstat
    logger.error({ module: "staff", teamId, staffId }, "platba kurzu selhala, kurz se ruší", e);
    await db.prepare(
      "UPDATE staff_members SET course_attribute = NULL, course_points = NULL, course_weeks_remaining = NULL WHERE id = ? AND team_id = ? AND course_attribute = ?",
    ).bind(staffId, teamId, attribute).run()
      .catch((e2) => logger.error({ module: "staff", teamId, staffId }, "zrušení nezaplaceného kurzu", e2));
    return { ok: false, status: 409, error: "Kurz se nepodařilo zaplatit." };
  }
  return { ok: true, course: { attribute, ...quote } };
}

/** POST /teams/:teamId/staff/:staffId/course { attribute } — pošle zaměstnance na kurz. */
staffRouter.post("/teams/:teamId/staff/:staffId/course", async (c) => {
  const body = await c.req.json<{ attribute?: string }>().catch((e) => {
    logger.warn({ module: "staff" }, "course body", e);
    return {} as { attribute?: string };
  });
  const res = await startStaffCourse(c.env.DB, c.req.param("teamId"), c.req.param("staffId"), body.attribute);
  if (!res.ok) return c.json({ error: res.error }, res.status);
  return c.json({ ok: true, course: res.course });
});

/**
 * GET /teams/:teamId/staff/tasks — úkoly zaměstnanců (aktivní a nedávno skončené),
 * nejbližší ligový zápas (na ten se chystají zápasové úkoly) a hráči klubu pro výběr.
 */
staffRouter.get("/teams/:teamId/staff/tasks", async (c) => {
  const teamId = c.req.param("teamId");
  // Morálka, nespokojenost a zranění hráčů jsou interní věc klubu: jen pro vlastníka.
  const denied = await requireOwnedTeamRead(c, teamId);
  if (denied) return denied;
  const db = c.env.DB;
  const gameDate = await loadGameDate(db, teamId);
  const today = gameDay(gameDate);
  const [tasks, nextMatch] = await Promise.all([
    loadStaffTaskViews(db, teamId),
    findNextLeagueMatch(db, teamId, today),
  ]);
  const players = await loadStaffTaskPlayers(db, teamId, today, nextMatch?.id ?? null);
  return c.json({ gameDate: today, tasks, nextMatch, players });
});

/** POST /teams/:teamId/staff/:staffId/tasks { taskType, playerId?, playerIds?, autoPick?, durationDays? } — zadá úkol. */
staffRouter.post("/teams/:teamId/staff/:staffId/tasks", async (c) => {
  const teamId = c.req.param("teamId");
  const staffId = c.req.param("staffId");
  const body = await c.req.json<{ taskType?: string; playerId?: string; playerIds?: unknown; autoPick?: boolean; durationDays?: number }>()
    .catch((e) => { logger.warn({ module: "staff" }, "task body", e); return null; });
  if (!body?.taskType) return c.json({ error: "Chybí úkol." }, 400);
  const gameDate = await loadGameDate(c.env.DB, teamId);
  const r = await createStaffTask(c.env.DB, {
    teamId, staffId, taskType: body.taskType, playerId: body.playerId ?? null, playerIds: body.playerIds, autoPick: body.autoPick === true,
    durationDays: typeof body.durationDays === "number" ? body.durationDays : null, gameDate,
  });
  if (!r.ok) return c.json({ error: r.error }, r.status);
  return c.json({ ok: true, id: r.id });
});

/** POST /teams/:teamId/staff/:staffId/conversation — vlákno se zaměstnancem v telefonu, založí se jen poprvé. */
staffRouter.post("/teams/:teamId/staff/:staffId/conversation", async (c) => {
  const teamId = c.req.param("teamId");
  const staff = await loadStaffMember(c.env.DB, teamId, c.req.param("staffId"));
  if (!staff) return c.json({ error: "Zaměstnanec nenalezen." }, 404);
  return c.json({ conversationId: await staffConversationId(c.env.DB, teamId, staff) });
});

/** DELETE /teams/:teamId/staff/tasks/:taskId — zruší úkol (peníze zpět jen, dokud se nezačalo). */
staffRouter.delete("/teams/:teamId/staff/tasks/:taskId", async (c) => {
  const teamId = c.req.param("teamId");
  const gameDate = await loadGameDate(c.env.DB, teamId);
  const r = await cancelStaffTask(c.env.DB, teamId, c.req.param("taskId"), gameDate);
  if (!r.ok) return c.json({ error: r.error }, r.status);
  return c.json({ ok: true, refunded: r.refunded });
});
