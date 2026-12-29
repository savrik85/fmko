/** Týdenní rozvrh trenéra U21: uložení a první den v roli. */
import { mondayOf, shiftGameDay } from "../lib/game-time";
import { seedFromString } from "../lib/seed";
import { dateOf, loadU21TrainingWeek, type CoachedU21Week } from "../season/u21-training";
import { staffConversationId } from "./staff-conversation";
import { loadStaffInRole, sendAsStaff } from "./staff-member";
import { withGender } from "./team-manager-texts";
import { helloText, type CoachSession } from "./u21-coach-texts";

const HELLO = "u21_coach_hello";

/** Týden, do kterého `day` patří, s druhy od trenéra. Co vybral, se uloží a do neděle se nemění. Bez trenéra se neuloží nic. */
export async function ensureCoachWeek(db: D1Database, u21TeamId: string, day: string): Promise<CoachedU21Week> {
  const week = await loadU21TrainingWeek(db, u21TeamId, day);
  if (week.coach) {
    await db.prepare(
      `INSERT INTO u21_coach_weeks (team_id, week_start, staff_id, focus) VALUES (?, ?, ?, ?)
         ON CONFLICT (team_id, week_start) DO UPDATE SET
           report = CASE WHEN staff_id = excluded.staff_id THEN report END, staff_id = excluded.staff_id, focus = excluded.focus
         WHERE staff_id <> excluded.staff_id OR focus <> excluded.focus`,
    ).bind(u21TeamId, week.monday, week.coach.staffId, JSON.stringify(Object.fromEntries(week.sessions.map((s) => [s.weekday, s.type])))).run();
  }
  return week;
}

/** Tréninky týdne s daty, jak o nich trenér mluví. */
export const sessionsOf = (week: CoachedU21Week): CoachSession[] =>
  week.sessions.map((s) => ({ day: dateOf(week.monday, s.weekday), type: s.type, movedFrom: s.movedFrom }));

/** První den v roli: rozvrhne tréninky a jednou se představí. Dnešní trénink už proběhl ráno, plánuje se od zítřka. */
export async function startU21Coach(db: D1Database, clubId: string): Promise<void> {
  const team = await db.prepare("SELECT id, game_date FROM teams WHERE parent_team_id = ? AND team_type = 'u21'")
    .bind(clubId).first<{ id: string; game_date: string | null }>();
  if (!team) return;
  const today = shiftGameDay(team.game_date ?? new Date().toISOString(), 0);
  const tomorrow = shiftGameDay(today, 1);
  let upcoming = sessionsOf(await ensureCoachWeek(db, team.id, tomorrow)).filter((s) => s.day >= tomorrow);
  if (upcoming.length === 0) upcoming = sessionsOf(await ensureCoachWeek(db, team.id, shiftGameDay(mondayOf(tomorrow), 7)));

  const coach = await loadStaffInRole(db, clubId, "u21_coach");
  if (!coach) return;
  const convId = await staffConversationId(db, clubId, coach);
  const greeted = await db.prepare("SELECT 1 FROM messages WHERE conversation_id = ? AND json_extract(metadata, '$.type') = ? LIMIT 1").bind(convId, HELLO).first();
  if (greeted) return;
  const hello = helloText({ name: `${coach.firstName} ${coach.lastName}`, today, upcoming, pick: seedFromString(coach.id) });
  await sendAsStaff(db, coach, withGender(hello, coach.gender), { type: HELLO });
}
