/**
 * Vedoucí mužstva (návrh docs/superpowers/specs/2026-12-27-team-manager-design.md).
 *
 * Den před ligovým zápasem a ráno v den zápasu obvolá omluvené. Přemluvený napíše do kabiny „přijdu“;
 * zápas i sestava se řídí poslední odpovědí hráče (`recordedExcuses`), los omluvenek se nemění.
 * Trenér dostane jednu SMS, kdo přijde a kdo ne. Vše běží v nočním běhu (season/team-day.ts), losuje se
 * ze semínka zápasu a hráče a zapisuje jednou dávkou, takže opakovaný běh nic nezdvojí.
 */
import { ROLE_DEFS } from "@okresni-masina/shared";
import { createRng } from "../generators/rng";
import { logger } from "../lib/logger";
import { seedFromString } from "../lib/seed";
import { absenceEase, lifeOf, pickGroupLine } from "../messaging/attendance-pledge";
import { brokenCzech } from "../messaging/foreign-speech";
import { persuadeChance } from "../messaging/squad-talk";
import { staffConversationId, staffMessageStmts, type StaffContact } from "./staff-conversation";
import { rowEffectiveness, type StaffEffectRow } from "./staff-effects";
import { STAFF_ROLE_SQL } from "./staff-role";
import { CALLED_ANY, CALLED_LINES, HELLO_LINES, REPORT_OPENINGS, withGender } from "./team-manager-texts";

const M = "team-manager";

/** Kdy vedoucí volá: den předem, nebo ráno v den zápasu. */
export type TeamManagerPhase = "day_before" | "match_day";

export interface TeamManager extends StaffContact {
  gender: "m" | "f";
  /** Síla v roli 0–20 (komunikace a pracovitost). */
  strength: number;
}

export interface ExcusedPlayer {
  id: string;
  firstName: string;
  lastName: string;
  nationality: string | null;
  isCelebrity: boolean;
  coachRelationship: number;
  discipline: number;
  /** Druh a důvod omluvenky z losu (events/absence.ts). */
  category: string;
  reason: string;
  smsText: string;
}

/** Vedoucí áčka lidského klubu, nebo null. AI kluby ani U21 ho nemají. */
export async function loadTeamManager(db: D1Database, teamId: string): Promise<TeamManager | null> {
  const row = await db.prepare(
    `SELECT s.id, s.first_name, s.last_name, s.gender, s.avatar, s.communication, s.work_rate
       FROM staff_members s JOIN teams t ON t.id = s.team_id
      WHERE s.team_id = ? AND ${STAFF_ROLE_SQL} = 'team_manager' AND t.user_id != 'ai' AND COALESCE(t.team_type, 'senior') != 'u21'`,
  ).bind(teamId).first<{ id: string; first_name: string; last_name: string; gender: string; avatar: string; communication: number; work_rate: number }>()
    .catch((e) => { logger.warn({ module: M, teamId }, "načtení vedoucího mužstva", e); return null; });
  if (!row) return null;
  return {
    id: row.id, firstName: row.first_name, lastName: row.last_name, avatar: row.avatar,
    roleTitle: ROLE_DEFS.team_manager.label.toLocaleLowerCase("cs"),
    gender: row.gender === "f" ? "f" : "m",
    strength: rowEffectiveness(row as unknown as StaffEffectRow, "team_manager"),
  };
}

/** Jde omluvenka vůbec rozmluvit? Nemoc, incident, dluhy, pohřeb ani celebrita ne. */
export function canManagerPersuade(p: ExcusedPlayer): boolean {
  return !p.isCelebrity && persuadeChance(p.category, p) > 0
    && absenceEase({ reason: p.reason, text: p.smsText }, p) !== null;
}

/** Šance = šance trenéra v kabině × (0,4 + síla/20). Nikdy ne jistota. */
export function managerPersuadeChance(p: ExcusedPlayer, strength: number): number {
  if (!canManagerPersuade(p)) return 0;
  return Math.min(0.9, persuadeChance(p.category, p) * (0.4 + strength / 20));
}

/** Důvod omluvenky do závorky za jménem v SMS trenérovi. */
const REASON_WORDS: Record<string, string> = {
  "Osobní": "doma něco má", "Jiné": "výmluva", "Celebrita": "má svůj program", "Po obvinění": "kvůli obvinění", "Omluvenka": "omluvil se",
};
export function reasonWords(reason: string): string {
  return REASON_WORDS[reason] ?? reason.charAt(0).toLocaleLowerCase("cs") + reason.slice(1);
}

const nameOf = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`;

/** Omluvení z losu nočního běhu (`playerIndex` ukazuje do `rows`), bez těch, komu vedoucí nevolá. */
export function excusedFromAbsences(
  rows: ReadonlyArray<Record<string, unknown>>,
  absences: ReadonlyArray<{ playerIndex: number; category: string; reason: string; smsText: string }>,
  leaveOut: ReadonlySet<string>,
): ExcusedPlayer[] {
  return absences.flatMap((a) => {
    const row = rows[a.playerIndex];
    if (!row || leaveOut.has(row.id as string)) return [];
    return [{
      id: row.id as string, firstName: row.first_name as string, lastName: row.last_name as string,
      nationality: (row.nationality as string | null) ?? null, isCelebrity: !!row.is_celebrity,
      coachRelationship: (row.coach_relationship as number | null) ?? 50,
      discipline: Number(lifeOf(row.personality).discipline ?? 50),
      category: a.category, reason: a.reason, smsText: a.smsText,
    }];
  });
}

export interface CallOutcome { persuaded: ExcusedPlayer[]; missing: ExcusedPlayer[] }

/** SMS trenérovi: jména a důvody skládá kód, aby seděly s kabinou. */
export function callReport(
  manager: TeamManager, o: CallOutcome & { phase: TeamManagerPhase; coachRest: readonly string[]; seed: string },
): string {
  const openings = REPORT_OPENINGS[o.phase];
  const lines = [openings[seedFromString(o.seed) % openings.length]];
  if (o.persuaded.length > 0) lines.push(`${o.persuaded.length === 1 ? "Nakonec přijde" : "Nakonec přijdou"}: ${o.persuaded.map(nameOf).join(", ")}.`);
  else lines.push("Přemluvit se nedal nikdo.");
  if (o.missing.length > 0) lines.push(`${o.missing.length === 1 ? "Nepřijde" : "Nepřijdou"}: ${o.missing.map((p) => `${nameOf(p)} (${reasonWords(p.reason)})`).join(", ")}.`);
  else lines.push(o.phase === "match_day" ? "Z ranních omluvenek nechybí nikdo." : "Z omluvených nikdo nechybí.");
  if (o.coachRest.length === 1) lines.push(`Volno od vás má ${o.coachRest[0]}, tomu jsem nevolal{a}.`);
  if (o.coachRest.length > 1) lines.push(`Volno od vás mají ${o.coachRest.join(", ")}, těm jsem nevolal{a}.`);
  return withGender(lines.join("\n"), manager.gender);
}

/**
 * Obvolá omluvené na zápas. Null = klub vedoucího nemá, nikdo se neomluvil, nebo už pro tuhle fázi volal.
 * `startSecond`: o kolik sekund po „teď“ začínají odpovědi přemluvených (musí být po jejich „nepřijdu“).
 */
export async function callExcusedPlayers(
  db: D1Database,
  o: {
    teamId: string; calendarId: string; convId: string; phase: TeamManagerPhase; excused: readonly ExcusedPlayer[];
    /** Jména těch, kdo se domluvili přímo s trenérem: vedoucí jim nevolá. */
    coachRest: readonly string[];
    startSecond: number; squadSize: number;
  },
): Promise<CallOutcome | null> {
  if (o.excused.length === 0) return null;
  const manager = await loadTeamManager(db, o.teamId);
  if (!manager) return null;
  const reportConvId = await staffConversationId(db, o.teamId, manager);
  const done = await db.prepare(
    `SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE c.team_id = ? AND c.type = 'system' AND json_extract(m.metadata, '$.type') = 'manager_report'
        AND json_extract(m.metadata, '$.calendarId') = ? AND json_extract(m.metadata, '$.phase') = ? LIMIT 1`,
  ).bind(o.teamId, o.calendarId, o.phase).first();
  if (done) return null;

  const persuaded: ExcusedPlayer[] = [];
  const missing: ExcusedPlayer[] = [];
  for (const p of o.excused) {
    const roll = createRng(seedFromString(`manager|${o.phase}|${o.calendarId}|${p.id}`)).random();
    (roll < managerPersuadeChance(p, manager.strength) ? persuaded : missing).push(p);
  }

  const groupLines = (await db.prepare(
    "SELECT body FROM messages WHERE conversation_id = ? AND sender_type = 'player' AND TRIM(COALESCE(body, '')) != ''",
  ).bind(o.convId).all<{ body: string }>()).results.map((r) => r.body);
  const pools = CALLED_LINES[o.phase];
  const gendered = (pool: readonly string[]) => pool.map((t) => withGender(t, manager.gender));
  const stmts: D1PreparedStatement[] = persuaded.map((p, i) => {
    const seed = `${p.id}|${o.calendarId}|${o.phase}`;
    const line = pickGroupLine([gendered(pools[p.category] ?? pools.personal), gendered(CALLED_ANY)], groupLines, seed);
    groupLines.push(line);
    // Značka fáze sem nesmí: `match_day` v kabině znamená, že ranní omluvenky už odešly (team-day.ts).
    return db.prepare(
      `INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, metadata, sent_at)
       VALUES (?, ?, 'player', ?, ?, ?, ?, datetime('now', '+' || ? || ' seconds'))`,
    ).bind(crypto.randomUUID(), o.convId, p.id, nameOf(p), brokenCzech(line, p.nationality, seed),
      JSON.stringify({ type: "attendance", response: "yes", timing: "manager_call", byManager: 1, calendarId: o.calendarId }), o.startSecond + i * 10);
  });
  if (persuaded.length > 0) {
    const left = missing.length + (o.phase === "day_before" ? o.coachRest.length : 0);
    stmts.push(db.prepare("UPDATE conversations SET unread_count = unread_count + ?, last_message_text = ? WHERE id = ?")
      .bind(persuaded.length, o.phase === "day_before" ? `📋 ${left} omluvených z ${o.squadSize}` : `📋 Ranní omluvenky: ${persuaded.length} nakonec ${persuaded.length >= 2 && persuaded.length <= 4 ? "přijdou" : "přijde"}, ${left} chybí`, o.convId));
  }
  stmts.push(...staffMessageStmts(db, reportConvId, manager,
    callReport(manager, { persuaded, missing, phase: o.phase, coachRest: o.coachRest, seed: `${o.teamId}|${o.calendarId}|${o.phase}` }),
    { type: "manager_report", calendarId: o.calendarId, phase: o.phase }));
  await db.batch(stmts);
  logger.info({ module: M, teamId: o.teamId }, `vedoucí (${o.phase}) přemluvil ${persuaded.length} z ${o.excused.length} omluvených na ${o.calendarId}`);
  return { persuaded, missing };
}

/** Po nástupu do role se ozve trenérovi, ať je v telefonu komu psát. Podruhé totéž nepíše. */
export async function greetAsTeamManager(db: D1Database, teamId: string): Promise<void> {
  const manager = await loadTeamManager(db, teamId);
  if (!manager) return;
  const convId = await staffConversationId(db, teamId, manager);
  const greeted = await db.prepare("SELECT 1 FROM messages WHERE conversation_id = ? AND json_extract(metadata, '$.type') = 'manager_hello' LIMIT 1")
    .bind(convId).first();
  if (greeted) return;
  const hello = HELLO_LINES[seedFromString(manager.id) % HELLO_LINES.length];
  const body = `${hello}\nDen před ligou obvolám omluvené a ráno v den zápasu ještě jednou. Pak vám napíšu, kdo přijde a kdo ne. `
    + "Když budete chtít vědět, kdo chybí, kdo dluží na pokutách nebo kdo nechodí na tréninky, napište mi.";
  await db.batch(staffMessageStmts(db, convId, manager, body, { type: "manager_hello" }));
}
