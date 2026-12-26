/**
 * Okresní akce v databázi: ohlášení s pozvánkou do telefonu, odpověď trenéra a vyhodnocení
 * v den akce. Co se na akci stane, vymyslí model (district-event.ts), tady se to jen zapíše:
 * následky hráčům, vztahy trenérů, nálada kabin, reportáž do Zpravodaje všech lig okresu,
 * záznam do Událostí a SMS každému pozvanému klubu.
 */

import type { Bindings } from "../index";
import { logger } from "../lib/logger";
import { pushEnvOf, type OptionalPushKeys } from "../community/phone-push";
import { aiContextFromEnv, generateText } from "../lib/ai-provider";
import { parseModelJson } from "../ai-coach/llm";
import { createRng, cryptoSeed, type Rng } from "../generators/rng";
import { coachRelationStmts } from "../lib/coach-relation";
import { applyIncidentEffects, type PubEffect, type PubIncident } from "../season/pub";
import { applyRelationEvent, getRelation, squadMoraleStmt } from "../community/manager-relations";
import { activeSeasonNumber } from "../transfers/unrest";
import {
  articleSms, buildEventPrompt, buildInvitationPrompt, cleanInvitation, classifyEventReply, effectLabel,
  EVENT_CANCELLED, EVENT_CONFIRMATIONS, EVENT_REPLY_OPTIONS, eventIcon, isEventChoice, pickAttendance, plainInvitation, promptKeys,
  sanitizeEventReport, whenPhrase, type CoachPairInfo, type DistrictEventKind, type EventAttendance, type EventChoice, type EventPlayer,
  type EventReport, type EventScene, type EventTeamInput,
} from "./district-event";
import { doneSteps, runOnce } from "./event-steps";

const M = "district-event";
/** Po tolika nevydařených pokusech o vyhodnocení se akce zruší. */
const MAX_ATTEMPTS = 3;
/** Vyhodnocení, které po takové době neskončilo, někdo utnul uprostřed: dokončí ho hodinový běh. */
const STUCK_AFTER_MS = 60 * 60_000;
export const EVENT_PARTICIPANT_PREFIX = "de-";

type Env = Pick<Bindings, "DB" | "CACHE_KV" | "GEMINI_API_KEY" | "AI" | "AI_GATEWAY_URL"> & OptionalPushKeys;

export interface AnnounceInput {
  district: string;
  title: string;
  place: string;
  description: string;
  /** Herní den akce; bez něj zítřek podle herního data. */
  eventDate?: string;
}

interface InvitedTeam {
  id: string;
  name: string;
  league_id: string | null;
}

/** Lidské kluby okresu (áčka). AI kluby se akcí neúčastní. */
async function humanTeamsOfDistrict(db: D1Database, district: string): Promise<InvitedTeam[]> {
  const rows = await db.prepare(
    `SELECT t.id, t.name, t.league_id FROM teams t JOIN villages v ON v.id = t.village_id
      WHERE v.district = ? AND t.user_id IS NOT NULL AND t.user_id != 'ai'
        AND t.parent_team_id IS NULL AND (t.team_type IS NULL OR t.team_type != 'u21')`,
  ).bind(district).all<InvitedTeam>();
  return rows.results;
}

function nextDay(date: string): string {
  const d = new Date(`${date.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Ohlásí akci: pozvánka od pořadatelů do telefonu všem lidským trenérům okresu. */
export async function announceDistrictEvent(env: Env, input: AnnounceInput): Promise<{ eventId: string; invited: number; invitation: string }> {
  const db = env.DB;
  const teams = await humanTeamsOfDistrict(db, input.district);
  if (!teams.length) throw new Error(`V okrese ${input.district} není žádný lidský klub`);

  const gameDate = await db.prepare("SELECT game_date FROM teams WHERE id = ?").bind(teams[0].id)
    .first<{ game_date: string | null }>();
  const today = gameDate?.game_date ?? new Date().toISOString();
  const eventDate = input.eventDate ?? nextDay(today);
  const when = whenPhrase(eventDate, today);
  const season = (await activeSeasonNumber(db)) ?? 1;

  const ai = await aiContextFromEnv(env);
  const generated = await generateText(ai, buildInvitationPrompt(input.title, input.place, input.description, when), { maxTokens: 400, temperature: 0.9, module: M })
    .catch((e) => { logger.warn({ module: M }, "pozvánka od modelu", e); return null; });
  const invitation = cleanInvitation(generated) ?? plainInvitation(input.title, input.place, input.description, when);

  const eventId = crypto.randomUUID();
  const sender = `${input.title}, ${input.place}`;
  const metadata = JSON.stringify({ type: "district_event", eventId, options: EVENT_REPLY_OPTIONS });
  const stmts: D1PreparedStatement[] = [
    db.prepare(
      `INSERT INTO district_events (id, district, title, place, description, invitation, event_date, season_number)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(eventId, input.district, input.title, input.place, input.description, invitation, eventDate, season),
  ];
  const convIds = new Map<string, string>();
  for (const t of teams) {
    const convId = crypto.randomUUID();
    convIds.set(t.id, convId);
    stmts.push(
      db.prepare(
        `INSERT INTO conversations (id, team_id, type, title, participant_id, ai_thread_active, pinned, unread_count, last_message_text, last_message_at, created_at)
         VALUES (?, ?, 'system', ?, ?, 1, 0, 1, ?, strftime('%Y-%m-%dT%H:%M:%SZ','now'), strftime('%Y-%m-%dT%H:%M:%SZ','now'))`,
      ).bind(convId, t.id, sender, `${EVENT_PARTICIPANT_PREFIX}${eventId}`, invitation.slice(0, 100)),
      db.prepare(
        `INSERT INTO messages (id, conversation_id, sender_type, sender_name, body, metadata, sent_at)
         VALUES (?, ?, 'system', ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ','now'))`,
      ).bind(crypto.randomUUID(), convId, sender, invitation, metadata),
      db.prepare("INSERT INTO district_event_teams (event_id, team_id, conv_id) VALUES (?, ?, ?)").bind(eventId, t.id, convId),
    );
  }
  await db.batch(stmts);
  logger.info({ module: M }, `ohlášena akce ${sender} (${input.district}) na ${eventDate}, pozváno ${teams.length} klubů`);

  // Pozvánka dřív ležela jen v Telefonu a 9 z 22 klubů na pouť neodpovědělo: push hned.
  const { createNotification } = await import("../community/notifications");
  const pushEnv = pushEnvOf(db, env);
  for (const t of teams) {
    await createNotification(db, t.id, "event", `${eventIcon("event", input.title)} ${input.title}`,
      `Pozvánka (${input.place}) je v Telefonu. Akce je ${when}, odpovědět můžeš do večera předtím.`,
      `/telefon/${convIds.get(t.id)}`, pushEnv,
    ).catch((e) => logger.warn({ module: M, teamId: t.id }, "upozornění na okresní akci", e));
  }
  return { eventId, invited: teams.length, invitation };
}

/**
 * Večerní připomínka (19:00 v Praze, hodinový běh Telefonu) těm, kdo na pozvánku ještě
 * neodpověděli. Akce se vyhodnotí v noci, takže odejde jen večer před ní. Ples má vlastní.
 */
export async function remindUnansweredDistrictEvents(db: D1Database, env: OptionalPushKeys): Promise<number> {
  interface Unanswered { team_id: string; conv_id: string; title: string; place: string; event_date: string; game_date: string }
  const rows = await db.prepare(
    `SELECT dt.team_id, dt.conv_id, e.title, e.place, e.event_date, t.game_date FROM district_event_teams dt
       JOIN district_events e ON e.id = dt.event_id JOIN teams t ON t.id = dt.team_id
      WHERE e.kind = 'event' AND e.status = 'announced' AND e.attempts = 0 AND dt.choice IS NULL
        AND substr(e.event_date, 1, 10) BETWEEN date(substr(t.game_date, 1, 10)) AND date(substr(t.game_date, 1, 10), '+1 day')`,
  ).all<Unanswered>()
    .catch((e) => { logger.warn({ module: M }, "nezodpovězené pozvánky", e); return { results: [] as Unanswered[] }; });
  const { createNotification } = await import("../community/notifications");
  const pushEnv = pushEnvOf(db, env);
  let sent = 0;
  for (const r of rows.results) {
    await createNotification(db, r.team_id, "event", `${eventIcon("event", r.title)} Dnes naposled: ${r.title}`,
      `Akce (${r.place}) je ${whenPhrase(r.event_date, r.game_date)} a od tebe zatím nic. Odpověz v Telefonu ještě dnes.`, `/telefon/${r.conv_id}`, pushEnv,
    ).then(() => { sent++; })
      .catch((e) => logger.warn({ module: M, teamId: r.team_id }, "připomínka okresní akce", e));
  }
  return sent;
}

async function postSystemMessage(
  db: D1Database, convId: string, sender: string, body: string, unread: boolean, metadata?: Record<string, unknown>,
): Promise<void> {
  await db.batch(systemMessageStmts(db, convId, sender, body, unread, metadata));
}

/** Zpráva od pořadatele jako příkazy do dávky. */
export function systemMessageStmts(
  db: D1Database, convId: string, sender: string, body: string, unread: boolean, metadata?: Record<string, unknown>,
): D1PreparedStatement[] {
  return [
    db.prepare(
      `INSERT INTO messages (id, conversation_id, sender_type, sender_name, body, metadata, sent_at)
       VALUES (?, ?, 'system', ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ','now'))`,
    ).bind(crypto.randomUUID(), convId, sender, body, metadata ? JSON.stringify(metadata) : null),
    db.prepare(
      `UPDATE conversations SET last_message_text = ?, last_message_at = strftime('%Y-%m-%dT%H:%M:%SZ','now'),
         unread_count = unread_count + ? WHERE id = ?`,
    ).bind(body.slice(0, 100), unread ? 1 : 0, convId),
  ];
}

/**
 * Odpověď trenéra na pozvánku (tlačítko nebo volný text). Do vyhodnocení se dá
 * rozmyslet, platí poslední odpověď.
 */
export async function handleDistrictEventReply(db: D1Database, convId: string, teamId: string, text: string, optionId: string | null, now: Date = new Date()): Promise<void> {
  const row = await db.prepare(
    `SELECT e.id, e.kind, e.title, e.place, e.status FROM district_event_teams dt JOIN district_events e ON e.id = dt.event_id
      WHERE dt.conv_id = ? AND dt.team_id = ?`,
  ).bind(convId, teamId).first<{ id: string; kind: DistrictEventKind; title: string; place: string; status: string }>();
  if (!row) return;
  if (row.kind === "ball") {
    const { handleBallReply } = await import("../ball/invite");
    await handleBallReply(db, { eventId: row.id, teamId, convId, text, optionId }, now);
    return;
  }
  const sender = `${row.title}, ${row.place}`;
  if (row.status !== "announced") {
    await postSystemMessage(db, convId, sender, "Akce už proběhla.", true);
    return;
  }
  const choice: EventChoice = isEventChoice(optionId) ? optionId : classifyEventReply(text);
  await db.prepare(
    "UPDATE district_event_teams SET choice = ?, chosen_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE event_id = ? AND team_id = ?",
  ).bind(choice, row.id, teamId).run();
  await postSystemMessage(db, convId, sender, EVENT_CONFIRMATIONS[choice], true);
}

interface EventRow {
  id: string;
  district: string;
  title: string;
  place: string;
  description: string;
  event_date: string;
  season_number: number;
  attempts: number;
  report: string | null;
}

/** Co se uloží hned po odpovědi modelu, ať jde utnuté vyhodnocení dokončit ze stejných scén. */
interface StoredOutcome {
  attendance: { coaches: EventAttendance["coaches"]; players: string[] };
  report: EventReport | null;
}

interface PlayerRow {
  id: string;
  team_id: string;
  first_name: string;
  last_name: string;
  age: number;
  position: string;
  alcohol: number | null;
  temper: number | null;
  discipline: number | null;
  leadership: number | null;
}

/** Hráči klubů, kteří můžou přijít: aktivní, nezranění, bez stopky. */
async function availablePlayers(db: D1Database, teamIds: string[]): Promise<PlayerRow[]> {
  if (!teamIds.length) return [];
  const rows = await db.prepare(
    `SELECT p.id, p.team_id, p.first_name, p.last_name, p.age, p.position,
            json_extract(p.personality, '$.alcohol') AS alcohol, json_extract(p.personality, '$.temper') AS temper,
            json_extract(p.personality, '$.discipline') AS discipline, json_extract(p.personality, '$.leadership') AS leadership
       FROM players p
      WHERE p.team_id IN (SELECT value FROM json_each(?)) AND (p.status IS NULL OR p.status = 'active')
        AND COALESCE(p.suspended_matches, 0) = 0
        AND NOT EXISTS (SELECT 1 FROM injuries i WHERE i.player_id = p.id AND i.days_remaining > 0)`,
  ).bind(JSON.stringify(teamIds)).all<PlayerRow>();
  return rows.results;
}

/** Pozvané kluby pro výběr účasti: trenér, jeho volba a hráči, kteří můžou přijít. */
export async function loadEventTeams(db: D1Database, clubs: Array<{ team_id: string; name: string; coach: string | null; choice: string | null }>): Promise<EventTeamInput[]> {
  const players = await availablePlayers(db, clubs.map((c) => c.team_id));
  return clubs.map((c) => ({
    teamId: c.team_id, teamName: c.name, coachName: (c.coach ?? "Trenér").split(" ").slice(-1)[0],
    choice: isEventChoice(c.choice) ? c.choice : null,
    squad: players.filter((p) => p.team_id === c.team_id).map((p): EventPlayer => ({
      id: p.id, teamId: p.team_id, teamName: c.name, firstName: p.first_name, lastName: p.last_name,
      age: p.age, position: p.position, alcohol: p.alcohol ?? 50, temper: p.temper ?? 50, discipline: p.discipline ?? 50, leadership: p.leadership ?? 50,
    })),
  }));
}

/** Vztahy a bratrství mezi trenéry, kteří přišli. */
async function coachPairs(db: D1Database, teamIds: string[]): Promise<CoachPairInfo[]> {
  const { familyLineBetweenTeams } = await import("../community/manager-family");
  const out: CoachPairInfo[] = [];
  for (let i = 0; i < teamIds.length; i++) {
    for (let j = i + 1; j < teamIds.length; j++) {
      const rel = await getRelation(db, teamIds[i], teamIds[j]);
      const family = await familyLineBetweenTeams(db, teamIds[i], teamIds[j])
        .catch((e) => { logger.warn({ module: M }, "bratři mezi trenéry", e); return null; });
      out.push({ teamA: teamIds[i], teamB: teamIds[j], respect: rel.respect, heat: rel.heat, brothers: !!family });
    }
  }
  return out;
}

export interface SceneTarget {
  eventId: string;
  title: string;
  place: string;
  gameDate: string;
  icon: string;
  /** Předpona kroků, když se scény jedné akce zapisují po částech (stoly na plese). */
  step?: string;
}

/**
 * Následky scén do databáze, každý nejvýš jednou. `extra` se zapíše v téže dávce, `sure` jsou
 * následky, které nejsou ze scén. Najednou jen tolik hráčů, kolik se vejde do jednoho dotazu (100).
 */
export async function applyScenes(db: D1Database, target: SceneTarget, scenes: EventScene[], extra: D1PreparedStatement[] = [], sure: PubEffect[] = []): Promise<void> {
  const label = `${target.title}, ${target.place}`;
  const step = target.step ?? "";
  const incidents: PubIncident[] = sure.length ? [{ type: "district_event", playerIds: [], text: label, effects: sure }] : [];
  const stmts: D1PreparedStatement[] = [...extra];
  for (const scene of scenes) {
    const effects: PubEffect[] = [];
    for (const e of scene.effects) {
      if (e.kind === "condition" || e.kind === "morale") {
        effects.push({ playerId: e.playerId, type: e.kind, delta: e.value, label: effectLabel(e) });
      } else if (e.kind === "hangover") {
        effects.push({ playerId: e.playerId, type: "hangover", label: effectLabel(e) });
      } else if (e.kind === "injury") {
        effects.push({ playerId: e.playerId, type: "injury", injuryDays: e.value, label: effectLabel(e), injuryDescription: `Zranění z akce: ${label}` });
      } else if (e.kind === "coach_bond") {
        stmts.push(...coachRelationStmts(db, { playerId: e.playerId, delta: e.value, source: "district_event", description: label, gameDate: target.gameDate }));
      } else if (e.kind === "suspension") {
        stmts.push(db.prepare("UPDATE players SET suspended_matches = COALESCE(suspended_matches, 0) + 1 WHERE id = ?").bind(e.playerId));
      }
    }
    if (effects.length) incidents.push({ type: "district_event", playerIds: [], text: scene.text, effects });
  }
  stmts.push(...await applyIncidentEffects(db, incidents));
  for (const scene of scenes) for (const m of scene.squadMorale) stmts.push(squadMoraleStmt(db, m.teamId, m.delta));
  await runOnce(db, target.eventId, `${step}effects`, stmts);

  // Vztah trenérů se čte a přepisuje celý, do dávky nejde: krok se zabere předem, takže se změní nejvýš jednou.
  for (const [i, r] of scenes.flatMap((s) => s.coachRelations).entries()) {
    if (!await runOnce(db, target.eventId, `${step}relation:${i}`, [])) continue;
    await applyRelationEvent(db, r.teamA, r.teamB, { respect: r.respect, heat: r.heat, icon: target.icon, text: label })
      .catch((e) => logger.warn({ module: M }, "vztah trenérů po akci", e));
  }
}

/** Co se na akci stalo lidem jednoho klubu: scény a následky vlastních hráčů, po hráčích. */
export function teamSummary(scenes: EventScene[], players: Map<string, { name: string; teamId: string }>, teamId: string): { lines: string[]; effects: string[] } {
  const lines = scenes.map((s) => s.text);
  const byPlayer = new Map<string, string[]>();
  for (const s of scenes) {
    for (const e of s.effects) {
      const p = players.get(e.playerId);
      if (!p || p.teamId !== teamId) continue;
      byPlayer.set(p.name, [...(byPlayer.get(p.name) ?? []), effectLabel(e)]);
    }
  }
  const effects = [...byPlayer].map(([name, labels]) => `${name}: ${labels.join(", ")}`);
  return { lines, effects };
}

interface InvitedClub {
  team_id: string;
  choice: string | null;
  conv_id: string;
  name: string;
  league_id: string | null;
  game_date: string | null;
  coach: string | null;
}

async function invitedClubs(db: D1Database, eventId: string): Promise<InvitedClub[]> {
  const rows = await db.prepare(
    `SELECT dt.team_id, dt.choice, dt.conv_id, t.name, t.league_id, t.game_date,
            (SELECT m.name FROM managers m WHERE m.team_id = t.id LIMIT 1) AS coach
       FROM district_event_teams dt JOIN teams t ON t.id = dt.team_id WHERE dt.event_id = ?`,
  ).bind(eventId).all<InvitedClub>();
  return rows.results;
}

/**
 * Vyhodnotí jednu akci: přítomní, scény od modelu, následky, Zpravodaj, Události, SMS.
 * Vrací false, když model nic použitelného nevrátil (zkusí se znovu příští den).
 */
export async function resolveDistrictEvent(env: Env, eventId: string, rng: Rng = createRng(cryptoSeed()), now: Date = new Date()): Promise<{ ok: boolean; scenes: number; reason?: string }> {
  const db = env.DB;
  const claimed = await db.prepare(
    "UPDATE district_events SET status = 'resolving', attempts = attempts + 1, resolving_at = ? WHERE id = ? AND kind = 'event' AND status = 'announced'",
  ).bind(now.toISOString(), eventId).run();
  if (!claimed.meta.changes) return { ok: false, scenes: 0, reason: "akce není ohlášená nebo se už vyhodnocuje" };
  const ev = await db.prepare("SELECT * FROM district_events WHERE id = ?").bind(eventId).first<EventRow>();
  if (!ev) return { ok: false, scenes: 0, reason: "akce nenalezena" };

  const invited = await invitedClubs(db, eventId);
  const teams = await loadEventTeams(db, invited);
  const attendance = pickAttendance(teams, rng);
  const keys = promptKeys(attendance);
  const pairs = await coachPairs(db, attendance.coaches.map((c) => c.teamId));
  const absentTeams = teams.filter((t) => !attendance.coaches.some((c) => c.teamId === t.teamId)).map((t) => t.teamName);
  const nobody = attendance.coaches.length + attendance.players.length === 0;

  const prompt = buildEventPrompt({
    title: ev.title, place: ev.place, description: ev.description, district: ev.district, keys, coachPairs: pairs, absentTeams,
  });
  const ai = await aiContextFromEnv(env);
  const raw = nobody
    ? null
    : await generateText(ai, prompt, { maxTokens: 6000, temperature: 0.95, json: true, module: M })
      .catch((e) => { logger.warn({ module: M }, "scény akce od modelu", e); return null; });
  const report = sanitizeEventReport(parseModelJson(raw), keys);

  if (!report && !nobody) {
    // `ev` se čte až po zvýšení počítadla, attempts tedy už obsahuje i tenhle pokus.
    const failed = ev.attempts >= MAX_ATTEMPTS;
    logger.error({ module: M }, `model nevrátil scény akce ${eventId} (pokus ${ev.attempts}): ${(raw ?? "").slice(0, 300)}`);
    if (failed) await cancelEvent(db, ev, invited);
    else await db.prepare("UPDATE district_events SET status = 'announced' WHERE id = ?").bind(eventId).run();
    return { ok: false, scenes: 0, reason: failed ? "model selhal, akce zrušena" : "model selhal, zkusí se znovu" };
  }

  const outcome: StoredOutcome = { attendance: { coaches: attendance.coaches, players: attendance.players.map((p) => p.id) }, report };
  await db.prepare("UPDATE district_events SET report = ? WHERE id = ?").bind(JSON.stringify(outcome), eventId).run();
  await finishEvent(db, ev, invited, outcome);
  return { ok: true, scenes: report?.scenes.length ?? 0 };
}

/** Akce se třikrát nepovedla: pořadatel se omluví každému pozvanému klubu a vlákno se zavře. */
async function cancelEvent(db: D1Database, ev: EventRow, invited: InvitedClub[]): Promise<void> {
  for (const t of invited) {
    await runOnce(db, ev.id, `apology:${t.team_id}`, [
      ...systemMessageStmts(db, t.conv_id, `${ev.title}, ${ev.place}`, EVENT_CANCELLED, true),
      db.prepare("UPDATE conversations SET ai_thread_active = 0 WHERE id = ?").bind(t.conv_id),
    ]).catch((e) => logger.warn({ module: M, teamId: t.team_id }, "omluva za zrušenou akci", e));
  }
  await db.prepare("UPDATE district_events SET status = 'failed' WHERE id = ?").bind(ev.id).run();
}

/** Zapíše výsledek akce. Každý krok nejvýš jednou, takže se dá pustit znovu po utnutém běhu. */
async function finishEvent(db: D1Database, ev: EventRow, invited: InvitedClub[], outcome: StoredOutcome): Promise<void> {
  const { attendance, report } = outcome;
  const label = `${ev.title}, ${ev.place}`;
  if (report) {
    const gameDate = invited.find((t) => t.game_date)?.game_date ?? ev.event_date;
    await applyScenes(db, { eventId: ev.id, title: ev.title, place: ev.place, gameDate, icon: eventIcon("event", ev.title) }, report.scenes);
  }

  // Zpravodaj všech lig, kde hraje pozvaný klub.
  const leagues = [...new Set(invited.map((t) => t.league_id).filter((l): l is string => !!l))];
  if (report && leagues.length) {
    const body = [report.body, ...report.scenes.map((s) => s.text)].filter(Boolean).join("\n\n");
    await runOnce(db, ev.id, "news", leagues.map((leagueId) => db.prepare(
      `INSERT INTO news (id, league_id, type, headline, body, season_number, created_at)
       VALUES (?, ?, 'district_event', ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ','now'))`,
    ).bind(crypto.randomUUID(), leagueId, report.headline, body, ev.season_number)))
      .catch((e) => logger.warn({ module: M }, "reportáž do Zpravodaje", e));
  }

  // Každému klubu: co se stalo jeho lidem (Události + SMS).
  const people = await attendedPeople(db, attendance.players);
  const done = await doneSteps(db, ev.id);
  for (const t of invited) {
    if (done.has(`sms:${t.team_id}`)) continue;
    const scenes = (report?.scenes ?? []).filter((s) => s.teamIds.includes(t.team_id));
    const came = attendance.coaches.some((c) => c.teamId === t.team_id) || [...people.values()].some((p) => p.teamId === t.team_id);
    const { lines, effects } = teamSummary(scenes, people, t.team_id);
    const sms = scenes.length
      ? `Co se dělo: ${lines.join(" ")}${effects.length ? `\n\nNásledky: ${effects.join("; ")}.` : ""}`
      : came ? "Vaši lidé tam byli, ale drželi se stranou. Nic se nestalo." : "Z vašeho klubu nikdo nepřišel.";
    // Tlačítko pod zprávou vede na kartu akce s avatary a následky (telefon: metadata.type „guide").
    await runOnce(db, ev.id, `sms:${t.team_id}`, [
      ...systemMessageStmts(db, t.conv_id, label, `${sms}\n\nDetail najdeš v Událostech.`, true, { type: "guide", href: "/udalosti", label: "Otevřít Události" }),
      db.prepare("UPDATE conversations SET ai_thread_active = 0 WHERE id = ?").bind(t.conv_id),
    ]).catch((e) => logger.warn({ module: M, teamId: t.team_id }, "SMS po akci", e));
  }

  if (report) {
    await notifyDistrictEventArticle(db, ev.id)
      .catch((e) => logger.warn({ module: M }, "SMS od Zpravodaje o reportáži", e));
  }
  await db.prepare("UPDATE district_events SET status = 'done' WHERE id = ?").bind(ev.id).run();
  logger.info({ module: M }, `akce ${label} vyhodnocena: ${report?.scenes.length ?? 0} scén, ${attendance.coaches.length} trenérů, ${attendance.players.length} hráčů`);
}

async function attendedPeople(db: D1Database, playerIds: string[]): Promise<Map<string, { name: string; teamId: string }>> {
  if (!playerIds.length) return new Map();
  const rows = await db.prepare(
    "SELECT id, team_id, first_name, last_name FROM players WHERE id IN (SELECT value FROM json_each(?))",
  ).bind(JSON.stringify(playerIds)).all<{ id: string; team_id: string; first_name: string; last_name: string }>();
  return new Map(rows.results.map((p) => [p.id, { name: `${p.first_name} ${p.last_name}`, teamId: p.team_id }]));
}

/**
 * Hodinový běh: vyhodnocení, které někdo utnul uprostřed. Se scénami od modelu se jen dopíše
 * zbytek, bez nich se akce zkusí odehrát znovu.
 */
export async function finishStuckDistrictEvents(env: Env, now: Date): Promise<number> {
  const db = env.DB;
  const cutoff = new Date(now.getTime() - STUCK_AFTER_MS).toISOString();
  const stuck = await db.prepare(
    "SELECT * FROM district_events WHERE kind = 'event' AND status = 'resolving' AND COALESCE(resolving_at, '') <= ?",
  ).bind(cutoff).all<EventRow>();
  let done = 0;
  for (const ev of stuck.results) {
    try {
      const claimed = await db.prepare(
        "UPDATE district_events SET status = ?, resolving_at = ? WHERE id = ? AND status = 'resolving' AND COALESCE(resolving_at, '') <= ?",
      ).bind(ev.report ? "resolving" : "announced", now.toISOString(), ev.id, cutoff).run();
      if (!claimed.meta.changes) continue;
      logger.warn({ module: M }, `akce ${ev.id} zůstala rozdělaná, dokončuju ji`);
      if (ev.report) {
        await finishEvent(db, ev, await invitedClubs(db, ev.id), JSON.parse(ev.report) as StoredOutcome);
        done++;
      } else if ((await resolveDistrictEvent(env, ev.id, undefined, now)).ok) done++;
    } catch (e) {
      logger.error({ module: M }, `dokončení akce ${ev.id}`, e);
    }
  }
  return done;
}

const NEWS_DESK = "Redakce Zpravodaje";

/**
 * SMS od Redakce Zpravodaje všem lidským klubům lig, kam reportáž z akce vyšla, s tlačítkem
 * rovnou na článek (uživatel 1. 11.: „musí vyjít od zpravodaje SMS“, jinak ji nikdo nenajde).
 * Klub, který SMS k té reportáži už má, se přeskočí, takže jde pustit znovu z adminu.
 */
export async function notifyDistrictEventArticle(db: D1Database, eventId: string): Promise<{ sent: number; skipped: number }> {
  const ev = await db.prepare("SELECT title, place, report, season_number, created_at FROM district_events WHERE id = ? AND status IN ('resolving', 'done')")
    .bind(eventId).first<{ title: string; place: string; report: string | null; season_number: number; created_at: string }>();
  let headline: string | null = null;
  try {
    headline = ev?.report ? (JSON.parse(ev.report) as { report: EventReport | null }).report?.headline ?? null : null;
  } catch (e) {
    logger.warn({ module: M }, `reportáž akce ${eventId} pro SMS`, e);
  }
  if (!ev || !headline) return { sent: 0, skipped: 0 };

  const articles = await db.prepare(
    "SELECT id, league_id FROM news WHERE type = 'district_event' AND headline = ? AND season_number = ? AND created_at >= ?",
  ).bind(headline, ev.season_number, ev.created_at).all<{ id: string; league_id: string }>();
  const newsByLeague = new Map(articles.results.map((a) => [a.league_id, a.id]));
  if (!newsByLeague.size) return { sent: 0, skipped: 0 };

  const leagueIds = [...newsByLeague.keys()];
  const recipients = await db.prepare(
    `SELECT id, league_id FROM teams
      WHERE league_id IN (${leagueIds.map(() => "?").join(",")})
        AND parent_team_id IS NULL AND user_id IS NOT NULL AND user_id != 'ai'`,
  ).bind(...leagueIds).all<{ id: string; league_id: string }>();

  const newsIds = [...newsByLeague.values()];
  const already = await db.prepare(
    `SELECT DISTINCT c.team_id FROM conversations c JOIN messages m ON m.conversation_id = c.id
      WHERE c.type = 'system' AND c.title = ?
        AND json_extract(m.metadata, '$.newsId') IN (${newsIds.map(() => "?").join(",")})`,
  ).bind(NEWS_DESK, ...newsIds).all<{ team_id: string }>();
  const notified = new Set(already.results.map((r) => r.team_id));

  const { sendSystemSMS } = await import("../messaging/system-sms");
  let sent = 0;
  for (const t of recipients.results) {
    if (notified.has(t.id)) continue;
    const sms = articleSms(ev.title, ev.place, headline, newsByLeague.get(t.league_id)!);
    await sendSystemSMS(db, t.id, NEWS_DESK, sms.text, sms.metadata);
    sent++;
  }
  logger.info({ module: M }, `SMS o reportáži z akce ${eventId}: ${sent} klubům, ${notified.size} už ji mělo`);
  return { sent, skipped: notified.size };
}

/** Denní tick: vyhodnotit akce, jejichž den nastal. */
export async function resolveDueDistrictEvents(env: Env, gameDate: string): Promise<number> {
  const due = await env.DB.prepare("SELECT id FROM district_events WHERE kind = 'event' AND status = 'announced' AND event_date <= ?")
    .bind(gameDate).all<{ id: string }>();
  let done = 0;
  for (const e of due.results) {
    const r = await resolveDistrictEvent(env, e.id)
      .catch((err) => { logger.error({ module: M }, `vyhodnocení akce ${e.id}`, err); return { ok: false }; });
    if (r.ok) done++;
  }
  return done;
}

export interface TeamEventPerson {
  kind: "coach" | "player";
  id: string;
  name: string;
  teamName: string;
  /** Z mého klubu. */
  own: boolean;
  avatar: Record<string, unknown> | null;
  /** Následky (u vlastních hráčů) nebo změna vztahu (u cizího trenéra vůči mému). */
  effects: Array<{ label: string; tone: "good" | "bad" | "neutral" }>;
}

export interface TeamEventView {
  id: string;
  kind: DistrictEventKind;
  icon: string;
  title: string;
  place: string;
  eventDate: string;
  status: string;
  myChoice: EventChoice | null;
  headline: string | null;
  scenes: Array<{ text: string; people: TeamEventPerson[] }>;
}

export function parseAvatar(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const a = JSON.parse(raw) as Record<string, unknown>;
    return a && Object.keys(a).length > 2 ? a : null;
  } catch (e) {
    logger.warn({ module: M }, "avatar pro okresní akci", e);
    return null;
  }
}

/** Okresní akce klubu pro stránku Události: jen scény, kde byli jeho lidé, s avatary a následky. */
export async function loadTeamDistrictEvents(db: D1Database, teamId: string): Promise<TeamEventView[]> {
  const rows = await db.prepare(
    `SELECT e.id, e.kind, e.title, e.place, e.event_date, e.status, e.report, dt.choice
       FROM district_event_teams dt JOIN district_events e ON e.id = dt.event_id
      WHERE dt.team_id = ? ORDER BY e.event_date DESC, e.created_at DESC LIMIT 10`,
  ).bind(teamId).all<{ id: string; kind: DistrictEventKind; title: string; place: string; event_date: string; status: string; report: string | null; choice: string | null }>();

  const views: TeamEventView[] = [];
  const playerIds = new Set<string>();
  const teamIds = new Set<string>();
  const parsed = rows.results.map((r) => {
    let report: EventReport | null = null;
    // Scény se ukládají už během vyhodnocení, klub je smí vidět až po dokončení.
    try { report = r.report && r.status === "done" ? (JSON.parse(r.report) as { report: EventReport | null }).report : null; } catch (e) { logger.warn({ module: M }, "reportáž akce", e); }
    const scenes = (report?.scenes ?? []).filter((s) => s.teamIds.includes(teamId));
    for (const sc of scenes) for (const p of sc.people ?? []) (p.kind === "player" ? playerIds : teamIds).add(p.id);
    for (const sc of scenes) for (const p of sc.people ?? []) teamIds.add(p.teamId);
    return { r, report, scenes };
  });

  const players = new Map<string, { name: string; avatar: string | null }>();
  if (playerIds.size) {
    const res = await db.prepare("SELECT id, first_name, last_name, avatar FROM players WHERE id IN (SELECT value FROM json_each(?))")
      .bind(JSON.stringify([...playerIds])).all<{ id: string; first_name: string; last_name: string; avatar: string | null }>();
    for (const p of res.results) players.set(p.id, { name: `${p.first_name} ${p.last_name}`, avatar: p.avatar });
  }
  const clubs = new Map<string, { name: string; coach: string; avatar: string | null }>();
  if (teamIds.size) {
    const res = await db.prepare(
      `SELECT t.id, t.name, m.name AS coach, m.avatar FROM teams t LEFT JOIN managers m ON m.team_id = t.id
        WHERE t.id IN (SELECT value FROM json_each(?))`,
    ).bind(JSON.stringify([...teamIds])).all<{ id: string; name: string; coach: string | null; avatar: string | null }>();
    for (const t of res.results) clubs.set(t.id, { name: t.name, coach: t.coach ?? "Trenér", avatar: t.avatar });
  }

  for (const { r, report, scenes } of parsed) {
    views.push({
      id: r.id, kind: r.kind, icon: eventIcon(r.kind, r.title), title: r.title, place: r.place, eventDate: r.event_date, status: r.status,
      myChoice: isEventChoice(r.choice) ? r.choice : null,
      headline: report?.headline ?? null,
      scenes: scenes.map((sc) => ({
        text: sc.text,
        people: (sc.people ?? []).map((p): TeamEventPerson => {
          const club = clubs.get(p.teamId);
          const own = p.teamId === teamId;
          const effects: TeamEventPerson["effects"] = [];
          if (p.kind === "player" && own) {
            for (const e of sc.effects.filter((x) => x.playerId === p.id)) {
              const bad = e.kind === "injury" || e.kind === "suspension" || e.kind === "hangover" || e.value < 0;
              effects.push({ label: effectLabel(e), tone: bad ? "bad" : "good" });
            }
          }
          if (p.kind === "player" && !own && sc.transferHint?.playerId === p.id && sc.transferHint.toTeamId === teamId) {
            effects.push({ label: "by šel k tobě", tone: "good" });
          }
          if (p.kind === "coach" && !own) {
            for (const rel of sc.coachRelations.filter((x) => (x.teamA === teamId && x.teamB === p.id) || (x.teamB === teamId && x.teamA === p.id))) {
              if (rel.respect) effects.push({ label: `respekt ${rel.respect > 0 ? "+" : ""}${rel.respect}`, tone: rel.respect > 0 ? "good" : "bad" });
              if (rel.heat) effects.push({ label: `napětí ${rel.heat > 0 ? "+" : ""}${rel.heat}`, tone: rel.heat > 0 ? "bad" : "good" });
            }
          }
          if (p.kind === "coach" && own) {
            for (const m of sc.squadMorale.filter((x) => x.teamId === teamId)) {
              effects.push({ label: `nálada kabiny ${m.delta > 0 ? "+" : ""}${m.delta}`, tone: m.delta > 0 ? "good" : "bad" });
            }
          }
          return p.kind === "player"
            ? { kind: "player", id: p.id, name: players.get(p.id)?.name ?? "Hráč", teamName: club?.name ?? "", own, avatar: parseAvatar(players.get(p.id)?.avatar ?? null), effects }
            : { kind: "coach", id: p.id, name: `trenér ${club?.coach ?? ""}`.trim(), teamName: club?.name ?? "", own, avatar: parseAvatar(club?.avatar ?? null), effects };
        }),
      })),
    });
  }
  return views;
}
