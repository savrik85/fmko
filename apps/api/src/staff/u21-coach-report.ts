/**
 * Co trenér U21 píše v pondělí: kdo má na základ áčka, kdo aspoň na lavičku a kdo jen sedí a měl by jít na hostování.
 * Ze stejného výběru odpovídá i v telefonu (staff-answers.ts).
 */
import { skipsTraining } from "@okresni-masina/shared";
import { SENIOR_MIN_AGE } from "../academy/rules";
import { mondayOf, shiftGameDay } from "../lib/game-time";
import { logger } from "../lib/logger";
import { seedFromString } from "../lib/seed";
import { loadU21TeamId } from "../lib/u21-team";
import { PLAYING_TIME, loadPlayingTime } from "../season/playing-time";
import { loadSquadBar, type SquadBar } from "../skills/squad-bar";
import { staffConversationId, staffMessageStmts } from "./staff-conversation";
import { loadStaffInRole } from "./staff-member";
import { STAFF_ROLE_SQL } from "./staff-role";
import { withGender } from "./team-manager-texts";
import { judgedAttendance, loadAttendance } from "./training-attendance";
import { traitsOf, type Traits } from "./u21-coach-traits";
import { reportText } from "./u21-coach-texts";
import { ensureCoachWeek } from "./u21-coach-week";

const M = "u21-coach-report";

/** Kolik jmen z každé skupiny se do SMS vejde. */
const MAX_NAMES = 2;
/** Pod tímhle dílem minut kluk jen sedí. */
const SITTING_SHARE = 0.25;
/** Z míň zápasů se to poznat nedá. */
export const SITTING_MIN_MATCHES = 4;
/** Průměrná známka za poslední měsíc: nad horní hranicí i pod dolní je v U21 každý desátý (měřeno v prosinci 2026). */
const FORM = { great: 7, poor: 5.8, minMatches: 3 } as const;
/** O kom psal, toho připomene až za tolik týdnů. */
const REMIND_AFTER_WEEKS = 4;

export interface ReportPlayer {
  id: string;
  name: string;
  age: number;
  rating: number;
  /** Odehrané minuty za poslední čtyři týdny. */
  minutes: number;
  /** Zápasy U21, ve kterých za tu dobu mohl nastoupit. */
  matches: number;
  /** V čem se áčku vyrovná a co mu na základ chybí nejvíc. */
  traits: Traits;
  /** Góly a forma za poslední čtyři týdny. */
  goals: number;
  form: "great" | "poor" | null;
  /** Na tréninky chodí málo. */
  skipsTraining: boolean;
}

export interface U21Report {
  /** Vešel by se do základní jedenáctky áčka. */
  ready: ReportPlayer[];
  /** Na základ nemá, ale jako střídající by v áčku obstál. */
  bench: ReportPlayer[];
  /** U21 ho nestaví. */
  sitting: ReportPlayer[];
}

export interface U21Outlook extends U21Report {
  /** Všichni, o kterých trenér mluví, od nejlepšího. */
  squad: ReportPlayer[];
  /** Hodnocení, od kterého má hráč na základ a na lavičku áčka. */
  bar: Pick<SquadBar, "eleventh" | "bench">;
}

interface SquadRow { id: string; name: string; age: number; rating: number; position: string; skills: string | null; physical: string | null; firstTeamGuest: number; unavailable: number }
interface FormRow { id: string; goals: number; mark: number | null; played: number }

function parsed(raw: string | null): Record<string, number | undefined> {
  try {
    return JSON.parse(raw ?? "{}") as Record<string, number | undefined>;
  } catch (e) {
    logger.warn({ module: M }, "vlastnosti hráče nejdou přečíst", e);
    return {};
  }
}
/** Výdrž a síla platí z `physical`, stejně jako v hodnocení. */
function skillsOf(row: SquadRow): Record<string, number | undefined> {
  const [skills, physical] = [parsed(row.skills), parsed(row.physical)];
  return { ...skills, stamina: physical.stamina ?? skills.stamina, strength: physical.strength ?? skills.strength };
}

/** Góly a známky z ligových zápasů za stejné čtyři týdny jako odehrané minuty. */
async function loadForm(db: D1Database, u21TeamId: string, today: string): Promise<Map<string, FormRow>> {
  const rows = await db.prepare(
    `SELECT s.player_id AS id, SUM(COALESCE(s.goals, 0)) AS goals, AVG(s.rating) AS mark, COUNT(*) AS played
       FROM players p JOIN match_player_stats s ON s.player_id = p.id JOIN matches m ON m.id = s.match_id JOIN season_calendar sc ON sc.id = m.calendar_id
      WHERE p.team_id = ? AND s.minutes_played > 0 AND substr(sc.scheduled_at, 1, 10) BETWEEN ? AND ? GROUP BY s.player_id`,
  ).bind(u21TeamId, shiftGameDay(today, -PLAYING_TIME.windowDays), shiftGameDay(today, -1)).all<FormRow>();
  return new Map(rows.results.map((r) => [r.id, r]));
}
function formOf(row: FormRow | undefined): ReportPlayer["form"] {
  if (!row || row.mark === null || row.played < FORM.minMatches) return null;
  return row.mark >= FORM.great ? "great" : row.mark <= FORM.poor ? "poor" : null;
}

/**
 * Na základ a na lavičku mají ti, u kterých to píše i záložka Rozvoj. Na hostování trenér posílá jen
 * hráče, který může hrát a klub ho půjčit smí.
 */
export async function loadU21Outlook(db: D1Database, clubId: string, today: string): Promise<U21Outlook> {
  const u21TeamId = await loadU21TeamId(db, clubId);
  if (!u21TeamId) return { ready: [], bench: [], sitting: [], squad: [], bar: { eleventh: 0, bench: 0 } };
  const [bar, time, form, attendance, rows] = await Promise.all([
    loadSquadBar(db, clubId),
    loadPlayingTime(db, u21TeamId, today),
    loadForm(db, u21TeamId, today),
    loadAttendance(db, u21TeamId),
    db.prepare(
      `SELECT p.id, p.first_name || ' ' || p.last_name AS name, p.age, p.overall_rating AS rating, p.position, p.skills, p.physical, p.next_match_return AS firstTeamGuest,
              p.loan_from_team_id IS NOT NULL OR COALESCE(p.suspended_matches, 0) > 0
                OR EXISTS (SELECT 1 FROM injuries i WHERE i.player_id = p.id AND i.days_remaining > 0)
                OR EXISTS (SELECT 1 FROM transfer_listings l WHERE l.player_id = p.id AND l.status = 'active') AS unavailable
         FROM players p WHERE p.team_id = ? AND p.age BETWEEN ? AND ? AND (p.status IS NULL OR p.status = 'active')
        ORDER BY p.overall_rating DESC, p.id`,
    ).bind(u21TeamId, SENIOR_MIN_AGE, PLAYING_TIME.maxAge).all<SquadRow>(),
  ]);
  // Host z áčka na jeden zápas do áčka už patří.
  const own = rows.results.filter((r) => !r.firstTeamGuest).map((r) => {
    const { minutes = 0, matches = 0, played = 0 } = time.get(r.id) ?? {};
    const player: ReportPlayer = {
      id: r.id, name: r.name, age: r.age, rating: r.rating, minutes, matches, traits: traitsOf(r.position, skillsOf(r), bar.eleventh),
      goals: form.get(r.id)?.goals ?? 0, form: formOf(form.get(r.id)), skipsTraining: skipsTraining(judgedAttendance(attendance.get(r.id))),
    };
    return { player, sits: !r.unavailable && matches >= SITTING_MIN_MATCHES && played < SITTING_SHARE };
  });
  const those = (belongs: (rating: number, sits: boolean) => boolean): ReportPlayer[] => own.filter(({ player, sits }) => belongs(player.rating, sits)).map(({ player }) => player);
  return {
    squad: those(() => true), bar: { eleventh: bar.eleventh, bench: bar.bench },
    ready: those((rating) => rating >= bar.eleventh),
    bench: those((rating) => rating >= bar.bench && rating < bar.eleventh),
    sitting: those((rating, sits) => rating < bar.eleventh && sits),
  };
}

type ReportGroup = keyof U21Report;
const GROUPS = ["ready", "bench", "sitting"] as const satisfies readonly ReportGroup[];
/** Kdo a v jaké skupině v SMS byl. Kdo seděl a teď má na áčko, je novina. */
const mention = (group: ReportGroup, id: string): string => `${group}|${id}`;

/**
 * Výběr do pondělní SMS: z každé skupiny nejvýš dva nejlepší, o kterých trenér v posledních týdnech nepsal
 * (`known`). Každý jen jednou: kdo jen sedí, tomu pomůže hostování spíš než lavička áčka.
 */
export async function u21Report(db: D1Database, clubId: string, today: string, known: ReadonlySet<string> = new Set()): Promise<U21Report> {
  const { ready, bench, sitting } = await loadU21Outlook(db, clubId, today);
  const sits = new Set(sitting.map((p) => p.id));
  const pick = (group: ReportGroup, players: ReportPlayer[]) => players.filter((p) => !known.has(mention(group, p.id))).slice(0, MAX_NAMES);
  return { ready: pick("ready", ready), bench: pick("bench", bench.filter((p) => !sits.has(p.id))), sitting: pick("sitting", sitting) };
}

/** O kom tenhle trenér v posledních týdnech psal. */
async function recentMentions(db: D1Database, u21TeamId: string, staffId: string, monday: string): Promise<Set<string>> {
  const rows = await db.prepare("SELECT report FROM u21_coach_weeks WHERE team_id = ? AND staff_id = ? AND week_start > ? AND report IS NOT NULL")
    .bind(u21TeamId, staffId, shiftGameDay(monday, -7 * REMIND_AFTER_WEEKS)).all<{ report: string }>();
  return new Set(rows.results.flatMap((r) => {
    // Zprávy z prosince 2026 skupinu „na lavičku“ neznají.
    const saved = JSON.parse(r.report) as Partial<Record<ReportGroup, string[]>>;
    return GROUPS.flatMap((group) => (saved[group] ?? []).map((id) => mention(group, id)));
  }));
}

/** Pondělní SMS jednoho klubu. False = není komu psát, není co nového, nebo už dnes odešla. */
export async function sendU21Report(db: D1Database, clubId: string, today: string): Promise<boolean> {
  const coach = await loadStaffInRole(db, clubId, "u21_coach");
  const u21TeamId = await loadU21TeamId(db, clubId);
  if (!coach || !u21TeamId) return false;
  const monday = mondayOf(today);
  const report = await u21Report(db, clubId, today, await recentMentions(db, u21TeamId, coach.id, monday));
  if (GROUPS.every((group) => report[group].length === 0)) return false;
  const saved = Object.fromEntries(GROUPS.map((group) => [group, report[group].map((p) => p.id)]));

  await ensureCoachWeek(db, u21TeamId, today);
  const text = withGender(reportText(report, seedFromString(`${coach.id}|${monday}`)), coach.gender);
  const conversationId = await staffConversationId(db, clubId, coach);
  try {
    // Značka dne, seznam jmen i zpráva jdou v jedné dávce: buď platí všechno, nebo nic, a podruhé to nejde.
    await db.batch([
      db.prepare("INSERT INTO daily_tick_steps (day, step, done_at) VALUES (?, ?, ?)").bind(today, `staff:u21-report:${clubId}`, new Date().toISOString()),
      db.prepare("UPDATE u21_coach_weeks SET report = ? WHERE team_id = ? AND week_start = ?").bind(JSON.stringify(saved), u21TeamId, monday),
      ...staffMessageStmts(db, conversationId, coach, text, { type: "u21_report", href: "/u21?tab=rozvoj", label: "Rozvoj U21" }),
    ]);
  } catch (e) {
    if (!/UNIQUE constraint/i.test(String(e))) throw e;
    logger.warn({ module: M, teamId: clubId }, "pondělní zpráva trenéra U21 už dnes odešla", e);
    return false;
  }
  return true;
}

/** Pondělní SMS všem lidským klubům s trenérem U21. Když některá neodejde, ostatní ano a běh se zopakuje. */
export async function sendU21Reports(db: D1Database, today: string): Promise<number> {
  const clubs = await db.prepare(
    `SELECT DISTINCT s.team_id AS id FROM staff_members s JOIN teams t ON t.id = s.team_id WHERE ${STAFF_ROLE_SQL} = 'u21_coach' AND t.user_id != 'ai'`,
  ).all<{ id: string }>();
  const failed: string[] = [];
  let sent = 0;
  for (const { id } of clubs.results) {
    try {
      if (await sendU21Report(db, id, today)) sent++;
    } catch (e) {
      failed.push(id);
      logger.error({ module: M, teamId: id }, "pondělní zpráva trenéra U21", e);
    }
  }
  if (failed.length > 0) throw new Error(`zpráva trenéra U21 neodešla: ${failed.join(", ")}`);
  return sent;
}
