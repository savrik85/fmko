/**
 * SMS s vedoucím mužstva. Fakta (kdo chybí a proč, dluhy na pokutách, docházka na tréninky) sbírá a skládá
 * kód a na otázky o nich odpoví vždycky sám: model v nich pletl jména (E2E 27. 12.: mezi chybějící počítal
 * i přemluvené). Na ostatní řeči odpoví model, a když nejede nebo mluví mimo, odejde složená odpověď.
 */
import { findUpcomingMatchContext, getAbsentPlayersMap, recordedExcuses, settleAbsences } from "../events/match-absences";
import { namesTeammate } from "../fines/reaction";
import { logger } from "../lib/logger";
import { deadlineIn } from "../lib/time-budget";
import type { ChatEnv } from "../messaging/ai-player-chat";
import { dayPhrase } from "../messaging/attendance-pledge";
import { addressedPlayers, plainWords, type Addressable } from "../messaging/squad-talk";
import { staffMessageStmts } from "./staff-conversation";
import { findNextLeagueMatch, gameDay } from "./staff-tasks";
import { loadTeamManager, reasonWords, type TeamManager } from "./team-manager";
import { withGender } from "./team-manager-texts";

const M = "team-manager-sms";

export type ManagerTopic = "match" | "fines" | "training";

/** Hotové otázky pod vláknem. Odpovídá na ně kód, proto nestojí kredit. */
export const MANAGER_QUESTIONS: ReadonlyArray<{ id: ManagerTopic; label: string; text: string }> = [
  { id: "match", label: "Kdo nepřijde?", text: "Kdo nám nepřijde na zápas a proč?" },
  { id: "fines", label: "Kdo dluží?", text: "Kdo dluží na pokutách a kolik je v kase?" },
  { id: "training", label: "Kdo netrénuje?", text: "Kdo vynechává tréninky?" },
];

export const isManagerTopic = (id: unknown): id is ManagerTopic => MANAGER_QUESTIONS.some((q) => q.id === id);

/** Méně tréninků než tohle o docházce nic neříká. */
const MIN_TRAININGS = 8;
/** Kdo chodí aspoň na tolik tréninků, o tom vedoucí nemluví. */
const GOOD_ATTENDANCE = 0.65;
const MAX_NAMES = 6;

interface SquadPlayer extends Addressable { name: string }

export interface ManagerFacts {
  squad: SquadPlayer[];
  match: {
    day: string; daysUntil: number; pairing: string;
    /** Omluvenky už v kabině jsou (den předem a v den zápasu). */
    open: boolean;
    excused: Array<{ id: string; name: string; reason: string }>;
    persuaded: Array<{ id: string; name: string }>;
    injured: Array<{ id: string; name: string; days: number }>;
    suspended: Array<{ id: string; name: string }>;
  } | null;
  fines: { active: boolean; fund: number; debts: Array<{ id: string; name: string; amount: number }> };
  training: {
    counts: Map<string, { attended: number; total: number }>;
    worst: Array<{ id: string; name: string; attended: number; total: number }>;
    last: Array<{ id: string; name: string; reason: string }>;
  };
}

function parseObject(raw: string | null | undefined, what: string): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === "object" ? v as Record<string, unknown> : {};
  } catch (e) {
    logger.warn({ module: M }, `nečitelné ${what}`, e);
    return {};
  }
}

export async function loadManagerFacts(db: D1Database, teamId: string): Promise<ManagerFacts> {
  const [team, players, schedule, debts] = await Promise.all([
    db.prepare("SELECT game_date, fine_fund_balance, training_attendance, last_training_result FROM teams WHERE id = ?").bind(teamId)
      .first<{ game_date: string | null; fine_fund_balance: number | null; training_attendance: string | null; last_training_result: string | null }>(),
    db.prepare(
      `SELECT p.id, p.first_name, p.last_name, p.nickname, COALESCE(p.suspended_matches, 0) AS suspended,
              (SELECT MAX(i.days_remaining) FROM injuries i WHERE i.player_id = p.id AND i.days_remaining > 0) AS injured_days
         FROM players p WHERE p.team_id = ? AND (p.status IS NULL OR p.status = 'active') ORDER BY p.overall_rating DESC`,
    ).bind(teamId).all<{ id: string; first_name: string; last_name: string; nickname: string | null; suspended: number; injured_days: number | null }>(),
    db.prepare("SELECT status FROM fine_schedules WHERE team_id = ?").bind(teamId).first<{ status: string }>(),
    db.prepare("SELECT player_id, SUM(amount_czk) AS amount FROM fines WHERE team_id = ? AND status = 'refused' AND amount_czk > 0 GROUP BY player_id ORDER BY amount DESC")
      .bind(teamId).all<{ player_id: string; amount: number }>(),
  ]);
  const squad: SquadPlayer[] = players.results.map((p) => ({
    id: p.id, firstName: p.first_name, lastName: p.last_name, nickname: p.nickname, name: `${p.first_name} ${p.last_name}`,
  }));
  const nameOf = new Map(squad.map((p) => [p.id, p.name]));
  const today = gameDay(team?.game_date ?? new Date().toISOString());

  const counts = new Map<string, { attended: number; total: number }>();
  for (const [id, v] of Object.entries(parseObject(team?.training_attendance, "docházka"))) {
    const c = v as { attended?: number; total?: number };
    if (nameOf.has(id)) counts.set(id, { attended: c.attended ?? 0, total: c.total ?? 0 });
  }
  const worst = [...counts].filter(([, c]) => c.total >= MIN_TRAININGS && c.attended / c.total < GOOD_ATTENDANCE)
    .sort(([, a], [, b]) => a.attended / a.total - b.attended / b.total).slice(0, MAX_NAMES)
    .map(([id, c]) => ({ id, name: nameOf.get(id)!, ...c }));
  const lastAttendance = parseObject(team?.last_training_result, "poslední trénink").attendance;
  const last = (Array.isArray(lastAttendance) ? lastAttendance as Array<{ playerId?: string; attended?: boolean; reason?: string }> : [])
    .flatMap((a) => (a.attended === false && a.playerId && nameOf.has(a.playerId) ? [{ id: a.playerId, name: nameOf.get(a.playerId)!, reason: a.reason ?? "" }] : []));

  return {
    squad,
    match: await loadMatchFacts(db, teamId, today, players.results, nameOf),
    fines: {
      active: schedule?.status === "active", fund: team?.fine_fund_balance ?? 0,
      debts: debts.results.flatMap((d) => (nameOf.has(d.player_id) ? [{ id: d.player_id, name: nameOf.get(d.player_id)!, amount: d.amount }] : [])),
    },
    training: { counts, worst, last },
  };
}

/** Obecná „Omluvenka“ (los ji podle textu nenašel) důvod neříká, pak platí, co hráč napsal do kabiny. */
const excuseReason = (a: { reason: string; smsText?: string }): string =>
  (a.reason === "Omluvenka" && a.smsText?.trim() ? `„${a.smsText.trim().replace(/[.!]+$/, "")}“` : a.reason);

async function loadMatchFacts(
  db: D1Database, teamId: string, today: string,
  players: ReadonlyArray<{ id: string; suspended: number; injured_days: number | null }>, nameOf: ReadonlyMap<string, string>,
): Promise<ManagerFacts["match"]> {
  const next = await findNextLeagueMatch(db, teamId, today);
  if (!next) return null;
  const daysUntil = Math.round((Date.parse(next.day) - Date.parse(today)) / 86_400_000);
  const injured = players.filter((p) => (p.injured_days ?? 0) > daysUntil).map((p) => ({ id: p.id, name: nameOf.get(p.id)!, days: p.injured_days! }));
  const suspended = players.filter((p) => p.suspended > 0 && !injured.some((i) => i.id === p.id)).map((p) => ({ id: p.id, name: nameOf.get(p.id)! }));
  const out: NonNullable<ManagerFacts["match"]> = {
    day: next.day, daysUntil, pairing: `${next.homeName} : ${next.awayName}`, open: false, excused: [], persuaded: [], injured, suspended,
  };
  const calendarId = (await db.prepare("SELECT calendar_id FROM matches WHERE id = ?").bind(next.id).first<{ calendar_id: string | null }>())?.calendar_id;
  const recorded = daysUntil <= 1 && calendarId ? await recordedExcuses(db, teamId, calendarId) : null;
  if (!recorded || !calendarId) return out;
  const ctx = await findUpcomingMatchContext(db, teamId);
  const drawn = ctx?.matchKey === calendarId ? await getAbsentPlayersMap(db, teamId, ctx) : new Map();
  const available = players.filter((p) => !p.suspended && !p.injured_days).map((p) => p.id);
  const settled = settleAbsences(drawn, recorded, available);
  const called = await db.prepare(
    `SELECT DISTINCT m.sender_id FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE c.team_id = ? AND c.type = 'squad_group' AND json_extract(m.metadata, '$.calendarId') = ? AND json_extract(m.metadata, '$.byManager') = 1`,
  ).bind(teamId, calendarId).all<{ sender_id: string }>();
  out.open = true;
  out.excused = [...settled].flatMap(([id, a]) => (nameOf.has(id) ? [{ id, name: nameOf.get(id)!, reason: excuseReason(a) }] : []));
  out.persuaded = called.results.flatMap((r) => (nameOf.has(r.sender_id) && !settled.has(r.sender_id) ? [{ id: r.sender_id, name: nameOf.get(r.sender_id)! }] : []));
  return out;
}

const kc = (n: number) => `${n.toLocaleString("cs-CZ").replace(/\u00a0/g, " ")} Kč`;
const days = (n: number) => (n === 1 ? "den" : n < 5 ? `${n} dny` : `${n} dní`);
const lowerFirst = (s: string) => s.charAt(0).toLocaleLowerCase("cs") + s.slice(1);
const capped = (names: string[], max = 4) => (names.length <= max ? names.join(", ") : `${names.slice(0, max).join(", ")} a další (${names.length - max})`);

function matchAnswer(f: ManagerFacts): string {
  const m = f.match;
  if (!m) return "Žádný ligový zápas teď před sebou nemáme.";
  const when = m.daysUntil === 0 ? "Dnes" : m.daysUntil === 1 ? "Zítra" : dayPhrase(m.day).replace(/^v/, "V");
  const head = `${when} hrajeme ${m.pairing}.`;
  const out = [
    ...m.excused.map((p) => `${p.name} (${reasonWords(p.reason)})`),
    ...m.injured.map((p) => `${p.name} (zraněný, ještě asi ${days(p.days)})`),
    ...m.suspended.map((p) => `${p.name} (stopka)`),
  ];
  const lines = [head, out.length > 0 ? `${out.length === 1 ? "Nepřijde" : "Nepřijdou"}: ${out.join(", ")}.` : m.open ? "Nikdo se neomluvil, máme všechny." : "Zatím nechybí nikdo."];
  if (m.persuaded.length > 0) lines.push(`Po telefonu jsem přemluvil{a}: ${m.persuaded.map((p) => p.name).join(", ")}.`);
  if (!m.open) lines.push("Omluvenky kluci posílají až den předem, pak je obvolám.");
  return lines.join("\n");
}

function finesAnswer(f: ManagerFacts): string {
  const { active, debts, fund } = f.fines;
  const inFund = `V kase je ${kc(fund)}.`;
  if (debts.length > 0) return `Na pokutách dluží: ${debts.map((d) => `${d.name} ${kc(d.amount)}`).join(", ")}.\n${inFund}`;
  return active ? `Na pokutách nikdo nic nedluží.\n${inFund}` : `Sazebník pokut teď nemáme a nikdo nic nedluží.\n${inFund}`;
}

function trainingAnswer(f: ManagerFacts): string {
  const { worst, last, counts } = f.training;
  if (counts.size === 0) return "O docházce na tréninky zatím nic zapsaného nemám.";
  const lines = [worst.length > 0
    ? `Nejhorší docházku mají: ${worst.map((w) => `${w.name} (${w.attended} z ${w.total})`).join(", ")}.`
    : "Na tréninky chodí kluci poctivě, nikdo nevyčnívá."];
  if (last.length > 0) lines.push(`Na posledním tréninku chyběli: ${capped(last.map((l) => (l.reason ? `${l.name} (${lowerFirst(l.reason)})` : l.name)))}.`);
  return lines.join("\n");
}

const UNKNOWN_ANSWER = "Tohle nevím, trenére. Můžu vám říct, kdo chybí na zápas, kdo dluží na pokutách a kdo vynechává tréninky.";

/** Odpověď složená z faktů. Bez tématu poctivě řekne, co ví a co ne. */
export function answerTopic(f: ManagerFacts, topic: ManagerTopic | null, manager: Pick<TeamManager, "gender">): string {
  const text = topic === "match" ? matchAnswer(f) : topic === "fines" ? finesAnswer(f) : topic === "training" ? trainingAnswer(f) : UNKNOWN_ANSWER;
  return withGender(text, manager.gender);
}

/** Co vedoucí ví o jednom hráči, na kterého se trenér zeptal. */
export function playerAnswer(f: ManagerFacts, p: { id: string; name: string }): string {
  const m = f.match;
  const excuse = m?.excused.find((x) => x.id === p.id);
  const injury = m?.injured.find((x) => x.id === p.id);
  const parts = [
    injury ? `zraněný, ještě asi ${days(injury.days)}`
      : m?.suspended.some((x) => x.id === p.id) ? "na příští zápas má stopku"
        : excuse ? `na zápas nepřijde (${reasonWords(excuse.reason)})`
          : m?.open ? "na zápas přijde" : "zatím se neomluvil",
  ];
  const debt = f.fines.debts.find((d) => d.id === p.id);
  if (debt) parts.push(`na pokutách dluží ${kc(debt.amount)}`);
  const c = f.training.counts.get(p.id);
  if (c && c.total >= MIN_TRAININGS) parts.push(`na tréninku byl ${c.attended}krát z ${c.total}`);
  return `${p.name}: ${parts.join(", ")}.`;
}

/** Na co se trenér ptá. Trénink a pokuty mají přednost před obecným „kdo chybí“. */
export function topicOf(text: string): ManagerTopic | null {
  const plain = plainWords(text).join(" ");
  if (/\b(pokut|dluz|dluh|kas[aeuy]\b|sazebnik)/.test(plain)) return "fines";
  if (/\b(trenin|trenink|dochaz)/.test(plain)) return "training";
  if (/\b(chyb|nepri|prijde|prijdou|prijet|omluv|dorazi|zapas|sestav|zranen|stopk|kolik nas)/.test(plain)) return "match";
  return null;
}

/** Odpoví na SMS data bez modelu (známé téma, nebo konkrétní hráč)? Taková SMS nestojí kredit. */
export async function answeredFromData(db: D1Database, teamId: string, text: string, optionId: unknown): Promise<boolean> {
  if (isManagerTopic(optionId) || topicOf(text) !== null) return true;
  const squad = await db.prepare(
    "SELECT id, first_name AS firstName, last_name AS lastName, nickname FROM players WHERE team_id = ? AND (status IS NULL OR status = 'active')",
  ).bind(teamId).all<Addressable>();
  return addressedPlayers(squad.results, text).length > 0;
}

/** Sliby a zařizování: vedoucí jen odpovídá, nic z toho by se nestalo. */
const PROMISE_RE = /(?<!\p{L})(zařídím|domluvím|vyřídím|přemluvím|zajistím|pohlídám|slibuj|zavolám|obvolám)/iu;

/**
 * Proč text modelu nejde poslat, nebo null. Jména a částky jen z faktů.
 * `last` = předchozí odpověď vedoucího: model ji na dotaz mimo svá fakta občas zopakuje.
 */
export function managerReplyProblem(body: string, f: ManagerFacts, last = ""): string | null {
  if (body.trim().length < 3) return "prázdný text";
  if (last && plainWords(body).join(" ") === plainWords(last).join(" ")) return "opakuje minulou odpověď";
  const m = f.match;
  const known = [
    ...(m ? [...m.excused, ...m.injured, ...m.suspended, ...m.persuaded] : []), ...f.fines.debts, ...f.training.worst, ...f.training.last,
  ].map((p) => p.name);
  const stranger = namesTeammate(body, f.squad.map((p) => p.name), known);
  if (stranger) return stranger;
  const amounts = new Set([f.fines.fund, ...f.fines.debts.map((d) => d.amount), f.fines.debts.reduce((s, d) => s + d.amount, 0)]);
  const wrong = [...body.matchAll(/(\d[\d\s\u00a0.]*)\s*(?:k[cč]|korun|,-)/giu)].map((x) => Number(x[1].replace(/\D/g, ""))).find((a) => !amounts.has(a));
  if (wrong !== undefined) return `částka ${wrong} ve faktech není`;
  const promise = body.match(PROMISE_RE);
  return promise ? `slibuje („${promise[1]}“)` : null;
}

/**
 * Text od modelu jménem vedoucího, nebo null (vypnutý model, chyba, `reject`). `task` popíše, co napsat.
 */
export async function writeAsTeamManager(
  env: ChatEnv | undefined, manager: TeamManager, task: string, reject: (body: string) => string | null, deadline = deadlineIn(),
): Promise<string | null> {
  if (!env) return null;
  try {
    const { isAiEnabled } = await import("../lib/ai-provider");
    if (!(await isAiEnabled(env))) return null;
    const { askModelJson } = await import("../messaging/ai-player-chat");
    const out = await askModelJson<{ text?: unknown }>(env, [
      `Jsi ${manager.firstName} ${manager.lastName}, vedoucí mužstva vesnického fotbalového klubu. Jsi ${manager.gender === "f" ? "žena, piš o sobě v ženském rodě" : "muž, piš o sobě v mužském rodě"}.`,
      "Píšeš SMS trenérovi: vykáš mu, oslovuješ ho „trenére“. Věcně, po lidsku, hovorovou češtinou, bez emotikonů a bez dlouhých pomlček.",
      task,
      "Vrať POUZE JSON: {\"text\": \"...\"}",
    ].join("\n"), 260, { deadline });
    const body = typeof out?.text === "string" ? out.text.replace(/\s+/g, " ").trim().slice(0, 400) : "";
    const why = reject(body);
    if (why) {
      logger.warn({ module: M }, `text modelu za vedoucího nejde použít (${why}): ${body}`);
      return null;
    }
    return body;
  } catch (e) {
    logger.warn({ module: M }, "model za vedoucího mužstva", e);
    return null;
  }
}

/** Odpověď na SMS trenéra. `topic` = hotová otázka, jinak rozhodne text. */
export async function replyAsTeamManager(
  db: D1Database, env: ChatEnv, o: { teamId: string; convId: string; text: string; topic: ManagerTopic | null; pace: () => Promise<void> },
): Promise<void> {
  const manager = await loadTeamManager(db, o.teamId);
  if (!manager) return;
  const facts = await loadManagerFacts(db, o.teamId);
  const topic = o.topic ?? topicOf(o.text);
  const asked = o.topic ? [] : addressedPlayers(facts.squad, o.text).slice(0, 3);
  const composed = asked.length > 0 ? asked.map((p) => playerAnswer(facts, p)).join("\n") : answerTopic(facts, topic, manager);
  const written = topic || asked.length > 0 ? null : await writeOffTopic(db, env, o, facts, manager);
  await o.pace();
  await db.batch(staffMessageStmts(db, o.convId, manager, written ?? composed, { type: "manager_reply", ...(written ? { ai_generated: true } : {}) }));
}

/** Řeč mimo data (poděkování, balóny, manželka) od modelu, nebo null. */
async function writeOffTopic(
  db: D1Database, env: ChatEnv, o: { convId: string; text: string }, facts: ManagerFacts, manager: TeamManager,
): Promise<string | null> {
  const { COACH_TEXT_RULE, coachQuote } = await import("../messaging/ai-player-chat");
  const history = (await db.prepare("SELECT sender_type, body FROM messages WHERE conversation_id = ? ORDER BY julianday(sent_at) DESC, rowid DESC LIMIT 6")
    .bind(o.convId).all<{ sender_type: string; body: string }>()).results.reverse();
  const last = history.filter((h) => h.sender_type !== "user").at(-1)?.body;
  const task = [
    COACH_TEXT_RULE,
    "",
    "Co víš (nic jiného nevíš):",
    ...(["match", "fines", "training"] as const).map((t) => `- ${answerTopic(facts, t, manager).replace(/\n/g, " ")}`),
    "- Omluvené na ligu obvoláváš den předem a ráno v den zápasu, jindy ne. Sestavu, tresty a pokuty určuje trenér.",
    "",
    "Poslední zprávy:",
    ...history.map((h) => (h.sender_type === "user" ? `Trenér: ${coachQuote(h.body)}` : `Ty: ${h.body.replace(/\s+/g, " ").slice(0, 300)}`)),
    "",
    `Odpověz na poslední zprávu trenéra: ${coachQuote(o.text)}`,
    "Nejvýš tři krátké věty, jen to, na co se ptá. Jména, důvody, čísla a částky ber jen odtud nahoře.",
    "Když se ptá na něco, co tu není, řekni rovnou, že to nevíš. Nic neslibuj a nic nezařizuj.",
  ].join("\n");
  return writeAsTeamManager(env, manager, task, (body) => managerReplyProblem(body, facts, last));
}
