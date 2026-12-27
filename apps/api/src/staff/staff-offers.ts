/**
 * Úkol rovnou z SMS: pod odpovědí, ze které úkol plyne, jsou tlačítka s cenou. Nabídka je uložená v odpovědi
 * a platí jen ten herní den a jen z poslední zprávy. Zadává ji `createStaffTask`, takže cena, pravidla i oddech
 * jsou stejné jako na stránce Zaměstnanci. Psaný text úkol nikdy nezadá.
 */
import { STAFF_TASK_DEFS, staffTaskCost, type StaffTaskType } from "@okresni-masina/shared";
import { logger } from "../lib/logger";
import { datePhrase } from "../messaging/attendance-pledge";
import type { ClubStaff } from "./staff-member";
import { createStaffTask, gameDay, type Fail, type NextLeagueMatch } from "./staff-tasks";
import { kc } from "./staff-text";
import { withGender } from "./team-manager-texts";

const M = "staff-offers";
const OPTION_PREFIX = "task:";

export interface StaffOffer { id: string; label: string; text: string }

export const isTaskOption = (id: string | null): id is string => id?.startsWith(OPTION_PREFIX) === true;

function parseOption(id: string): { type: StaffTaskType; playerId: string | null; durationDays: number | null } | null {
  const [, type, playerId, days] = id.split(":");
  return type in STAFF_TASK_DEFS ? { type: type as StaffTaskType, playerId: playerId || null, durationDays: Number(days) || null } : null;
}

/** Tlačítko: `label` s cenou, `text` = SMS, kterou trenér klepnutím pošle. */
export function taskOffer(type: StaffTaskType, label: string, text: string, player?: { id: string }): StaffOffer {
  const durationDays = STAFF_TASK_DEFS[type].durations?.[0] ?? 0;
  return {
    id: `${OPTION_PREFIX}${type}:${player?.id ?? ""}:${durationDays}`,
    label: `${label} (${kc(staffTaskCost(type, durationDays || undefined))})`,
    text,
  };
}

/** Proč teď zaměstnanec další úkol nevezme, nebo null. */
export async function busyReason(db: D1Database, staff: ClubStaff, today: string): Promise<string | null> {
  const row = await db.prepare(
    `SELECT s.task_cooldown_until AS resting, (SELECT t.task_type FROM staff_tasks t WHERE t.staff_id = s.id AND t.status = 'active' LIMIT 1) AS active
       FROM staff_members s WHERE s.id = ?`,
  ).bind(staff.id).first<{ resting: string | null; active: string | null }>();
  if (row?.active) {
    const def = STAFF_TASK_DEFS[row.active as StaffTaskType] as { label: string } | undefined;
    return `Další úkol vezmu, až dokončím tenhle${def ? `: ${def.label}` : ""}.`;
  }
  return row?.resting && row.resting > today ? `Po minulém zápase si potřebuju oddechnout, další úkol vezmu od ${datePhrase(row.resting)}` : null;
}

/** Jde zápasový úkol na příští zápas zadat? Jen jednou na zápas a některé jen doma. */
export async function matchTaskOpen(db: D1Database, staff: ClubStaff, type: StaffTaskType, next: NextLeagueMatch | null): Promise<boolean> {
  if (!next || (STAFF_TASK_DEFS[type].homeOnly && !next.isHome)) return false;
  const used = await db.prepare(
    "SELECT 1 AS used FROM staff_tasks WHERE team_id = ? AND task_type = ? AND target_match_id = ? AND (status IN ('active', 'done') OR last_work_game_date IS NOT NULL) LIMIT 1",
  ).bind(staff.teamId, type, next.id).first<{ used: number }>();
  return !used;
}

async function gameDateOf(db: D1Database, teamId: string): Promise<string> {
  const row = await db.prepare("SELECT game_date FROM teams WHERE id = ?").bind(teamId).first<{ game_date: string | null }>();
  return row?.game_date ?? new Date().toISOString();
}

/** Platné nabídky vlákna: z poslední zprávy zaměstnance, dnešní a jen když může úkol vzít. */
export async function openOffers(db: D1Database, staff: ClubStaff, convId: string): Promise<StaffOffer[]> {
  try {
    const row = await db.prepare("SELECT metadata FROM messages WHERE conversation_id = ? AND sender_type != 'user' ORDER BY julianday(sent_at) DESC, rowid DESC LIMIT 1")
      .bind(convId).first<{ metadata: string | null }>();
    const meta = row?.metadata ? JSON.parse(row.metadata) as { offers?: StaffOffer[]; offeredOn?: string } : null;
    if (!meta?.offers?.length) return [];
    const today = gameDay(await gameDateOf(db, staff.teamId));
    if (meta.offeredOn !== today || (await busyReason(db, staff, today))) return [];
    return meta.offers.filter((o) => STAFF_TASK_DEFS[parseOption(o.id)?.type ?? "massage_prep"].role === staff.role);
  } catch (e) {
    logger.warn({ module: M, teamId: staff.teamId }, `nabídky ve vlákně ${convId}`, e);
    return [];
  }
}

/** Potvrzení zadaného úkolu. O výsledku přijde zpráva po zápase nebo na konci plánu (staff-tasks.ts). */
const ACCEPTED: Record<StaffTaskType, string> = {
  doctor_checkup: "Domluveno, trenére. Před zápasem si kluky projdu, ať jsou zranění míň vážná.",
  doctor_injury_care: "Beru si ho na starost, trenére. Za týden vám napíšu, jak na tom je.",
  massage_prep: "Domluveno, trenére. Ráno v den zápasu si vezmu ty, kdo budou nejunavenější.",
  set_piece_drill: "Domluveno, trenére. Rohy a přímé kopy do zápasu nacvičíme.",
  fitness_prep: "Domluveno, trenére. Rozvrhnu jim zátěž, ať vydrží do konce.",
  pitch_prep: "Domluveno, trenére. Ráno před zápasem trávník posekám, uválím a zaliju.",
  fan_choreo: "Domluveno, trenére. Obvolám lidi a připravíme choreo.",
  bar_program: "Domluveno, trenére. Po zápase rozpálíme gril.",
  psych_session: "Dobře, trenére. Týden se mu budu věnovat a pak vám napíšu.",
  youth_plan: "Plán pro něj připravím, trenére. Za 14 dní vám napíšu, jak to jde.",
  gk_plan: "Vezmu si ho zvlášť, trenére. Za 14 dní vám napíšu, jak to jde.",
  weight_plan: "Jídelníček i běhání mu naplánuju, trenére. Za 14 dní vám napíšu, kolik shodil.",
  weight_gain: "Posilovnu i jídlo mu naplánuju, trenére. Za 14 dní vám napíšu, kolik nabral.",
  sponsor_care: "Dárkový koš už chystám, trenére. Dva týdny budu obcházet firmy a pak vám napíšu.",
};

const EXPIRED = "Tahle nabídka už neplatí, trenére. Zeptejte se mě znovu a uvidíme, co bude potřeba.";

function refusal(fail: Fail, cost: number, busy: string | null): string {
  if (fail.reason === "no_money") return `Na tohle teď v pokladně nemáme, trenére. Stálo by to ${kc(cost)}.`;
  if (fail.reason === "all_fresh") return "Do dnešního zápasu jsou všichni odpočatí, trenére. Masáž nikdo nepotřebuje a nic to nestojí.";
  if (fail.reason && busy) return `Teď to nejde, trenére. ${busy}`;
  return `Nejde to, trenére. ${fail.error}`;
}

/** Zadá úkol z nabídky a vrátí, co na to zaměstnanec napíše. */
export async function takeOffer(db: D1Database, staff: ClubStaff, convId: string, optionId: string): Promise<string> {
  const gameDate = await gameDateOf(db, staff.teamId);
  const task = parseOption(optionId);
  const offered = (await openOffers(db, staff, convId)).some((o) => o.id === optionId);
  if (!task || !offered) {
    const busy = await busyReason(db, staff, gameDay(gameDate));
    return busy ? `Teď to nejde, trenére. ${busy}` : EXPIRED;
  }
  const created = await createStaffTask(db, {
    teamId: staff.teamId, staffId: staff.id, taskType: task.type, playerId: task.playerId, autoPick: STAFF_TASK_DEFS[task.type].target === "players",
    durationDays: task.durationDays, gameDate,
  });
  if (!created.ok) return refusal(created, staffTaskCost(task.type, task.durationDays ?? undefined), created.reason ? await busyReason(db, staff, gameDay(gameDate)) : null);
  const row = await db.prepare("SELECT cost_paid, result_data FROM staff_tasks WHERE id = ?").bind(created.id)
    .first<{ cost_paid: number; result_data: string | null }>()
    .catch((e) => { logger.warn({ module: M }, `zadaný úkol ${created.id}`, e); return null; });
  // V den zápasu masáž i trávník proběhnou hned, pak je známý i výsledek.
  const done = row?.result_data ? (JSON.parse(row.result_data) as { text?: string }).text : undefined;
  const paid = row ? ` Z pokladny na to šlo ${kc(row.cost_paid)}.` : "";
  return withGender(`${done ? `Hotovo, trenére. ${done}` : ACCEPTED[task.type]}${paid}`, staff.gender);
}
