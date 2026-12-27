/**
 * Týdenní souhrn pokut od kapitána, nebo od vedoucího mužstva, když ho klub má.
 *
 * Hráč na pokutu píše, jen když nesouhlasí (reaction.ts). Aby trenér o ostatních věděl i bez
 * stránky Pokuty, kapitán mu na začátku týdne napíše jednu zprávu za celý minulý týden: kolik
 * se vybralo, kdo platil nejvíc, kdo dluží a komu to vadí. Týden bez placení zprávu nemá.
 *
 * Posílá hodinový běh telefonu (messaging/casual-messages.ts). Částky a jména počítá kód,
 * model je jen napíše po kapitánově a text s jinou částkou nebo cizím jménem se nepoužije.
 * Vedoucí mužstva kapitánovi práci přebírá: píše ze svého vlákna a o kapitánovi mluví jménem.
 */

import type { ChatEnv } from "../messaging/ai-player-chat";
import { pragueHour } from "../lib/match-tick-schedule";
import { logger } from "../lib/logger";
import { isPhoneHour } from "../messaging/phone-hours";
import { staffConversationId, staffMessageStmts } from "../staff/staff-conversation";
import { loadTeamManager, type TeamManager } from "../staff/team-manager";
import { MANAGER_SUMMARY_OPENINGS, withGender } from "../staff/team-manager-texts";
import { captainOf } from "./captain";
import { namesTeammate, type FineStance } from "./reaction";
import { addDays, gameDay, type PlayerFineProfile } from "./store";

const M = "fines-weekly-summary";

/** Od kolika hodin kapitán souhrn posílá. */
const SUMMARY_FROM_HOUR = 9;
/** Pondělí, úterý, středa. Později už souhrn minulého týdne nedává smysl. */
const SUMMARY_DAYS = 3;

export interface WeekFine {
  playerId: string;
  name: string;
  amountCzk: number;
  status: "paid" | "refused";
  stance: FineStance | null;
  fact: string | null;
}

export interface WeekSummary {
  payers: Array<{ playerId: string; name: string; amount: number; count: number; facts: string[] }>;
  total: number;
  debtors: Array<{ playerId: string; name: string; amount: number }>;
  /** Komu pokuta přišla nefér, a komu jen vadí, že jich má moc. */
  objectors: Array<{ playerId: string; name: string }>;
  grumblers: Array<{ playerId: string; name: string }>;
  fund: number;
}

/** Pondělí týdne, do kterého den patří. */
export function mondayOf(day: string): string {
  const weekday = (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(day, -weekday);
}

/** Souhrn týdne, nebo null, když nikdo neplatil ani nedluží. */
export function summarizeWeek(fines: readonly WeekFine[], fund: number): WeekSummary | null {
  if (fines.length === 0) return null;
  const payers = new Map<string, WeekSummary["payers"][number]>();
  const debtors = new Map<string, WeekSummary["debtors"][number]>();
  for (const f of fines) {
    if (f.status === "refused") {
      const d = debtors.get(f.playerId) ?? { playerId: f.playerId, name: f.name, amount: 0 };
      d.amount += f.amountCzk;
      debtors.set(f.playerId, d);
      continue;
    }
    const p = payers.get(f.playerId) ?? { playerId: f.playerId, name: f.name, amount: 0, count: 0, facts: [] };
    p.amount += f.amountCzk;
    p.count++;
    if (f.fact) p.facts.push(f.fact.replace(/\.$/, ""));
    payers.set(f.playerId, p);
  }
  const withStance = (stance: FineStance) => [...new Map(fines.filter((f) => f.stance === stance && !debtors.has(f.playerId))
    .map((f) => [f.playerId, { playerId: f.playerId, name: f.name }])).values()];
  const objectors = withStance("objects");
  const sorted = [...payers.values()].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, "cs"));
  return {
    payers: sorted,
    total: sorted.reduce((s, p) => s + p.amount, 0),
    debtors: [...debtors.values()].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, "cs")),
    objectors,
    grumblers: withStance("grumbles").filter((g) => !objectors.some((o) => o.playerId === g.playerId)),
    fund,
  };
}

const kc = (n: number) => `${n.toLocaleString("cs-CZ").replace(/\u00a0/g, " ")} Kč`;

function paidPhrase(n: number): string {
  if (n === 1) return "Zaplatil jeden";
  return n < 5 ? `Zaplatili ${n} kluci` : `Zaplatilo ${n} kluků`;
}

/** Fakta souhrnu jednou větou po druhé, jména v 1. pádě. O sobě kapitán píše v první osobě. */
export function summaryFacts(s: WeekSummary, captainId: string): string {
  const out: string[] = [];
  const [top] = s.payers;
  if (!top) {
    out.push("Do kasy nepřišla ani koruna");
  } else if (s.payers.length === 1) {
    out.push(top.playerId === captainId ? `Platil jsem jen já, ${kc(top.amount)}` : `Zaplatil jen ${top.name}, ${kc(top.amount)}`);
  } else {
    out.push(`${paidPhrase(s.payers.length)}, dohromady ${kc(s.total)}`);
    // „Nejvíc“ jen když opravdu někdo vede, u stejných částek by to byla lež.
    if (top.amount > s.payers[1].amount) out.push(`Nejvíc ${top.playerId === captainId ? "já" : top.name}, ${kc(top.amount)}`);
  }
  if (s.debtors.length > 0) {
    out.push(`Dluží: ${s.debtors.map((d) => `${d.playerId === captainId ? "já" : d.name} ${kc(d.amount)}`).join(", ")}`);
  }
  const others = (list: WeekSummary["objectors"]) => list.filter((p) => p.playerId !== captainId).map((p) => p.name);
  const objectors = others(s.objectors);
  const grumblers = others(s.grumblers).slice(0, 4);
  if (objectors.length > 0) out.push(`Nefér to přijde: ${objectors.join(", ")}`);
  if (s.objectors.some((p) => p.playerId === captainId)) out.push("Moje pokuta mi fér nepřijde");
  if (grumblers.length > 0) out.push(`Bručí: ${grumblers.join(", ")}`);
  if (s.grumblers.some((p) => p.playerId === captainId)) out.push("Mně samotnému už jich přijde moc");
  if (s.fund > 0) out.push(`V kase je ${kc(s.fund)}`);
  return `${out.join(". ")}.`;
}

const CAPTAIN_ROLE = "Jsi kapitán a vybíráš pokuty do kasy kabiny.";
const MANAGER_ROLE = "Vybíráš od hráčů pokuty do kasy kabiny.";

export function summaryInstruction(s: WeekSummary, captainId: string, role = CAPTAIN_ROLE): string {
  const isMe = (p: { playerId: string }) => p.playerId === captainId;
  // Hotová věta, ne výčet jmen za dvojtečkou: z něj model skládal nesmysly („Dluží Jan Novotný 40 Kč,
  // že je toho moc“). Stížnost jen jedna, dvě slil do jedné; nefér pokuta má přednost před bručením.
  const complaints = [
    ...s.objectors.map((p) => (isMe(p) ? "Tobě samotnému přišla tvoje pokuta nefér." : `${p.name} říká, že jeho pokuta nebyla fér.`)),
    ...s.grumblers.map((p) => (isMe(p) ? "Ty sám jsi zaplatil, ale vadí ti, kolik těch pokut je." : `${p.name} zaplatil, ale stěžuje si, že těch pokut je moc.`)),
  ].slice(0, 1);
  const debts = s.debtors.map((d) => (isMe(d) ? `Ty sám jsi odmítl zaplatit ${kc(d.amount)}.` : `${d.name} odmítl zaplatit a dluží ${kc(d.amount)}.`));
  const paid = s.payers.length === 0
    ? "Minulý týden nikdo nezaplatil."
    : s.payers.length === 1
      ? `Za minulý týden se vybralo ${kc(s.total)}, ${isMe(s.payers[0]) ? "platil jsi jen ty sám" : `platil jen ${s.payers[0].name}`}.`
      : `Za minulý týden se vybralo ${kc(s.total)}, počet hráčů, kteří platili: ${s.payers.length}.`;
  const parts = [
    s.payers.length > 0 ? `kolik se vybralo (${kc(s.total)})` : "že nikdo nezaplatil",
    ...(debts.length > 0 ? ["kdo dluží a kolik"] : []),
    ...(complaints.length > 0 ? ["kdo si stěžuje a na co"] : []),
    ...(debts.length + complaints.length === 0 ? [`že v kase je teď ${kc(s.fund)} na hospodu s klukama`] : []),
  ];
  // Délka sedí s pravidlem každé SMS (do 200 znaků, ai-player-chat.ts).
  return [
    `${role} Posíláš trenérovi souhrn za minulý týden. Co se stalo:`,
    ...[paid, ...debts, ...complaints].map((line) => `- ${line}`),
    `Napiš to vlastními slovy ${parts.length > 2 ? "ve třech krátkých větách" : "ve dvou krátkých větách"}, dohromady do 200 znaků, každou věc v samostatné větě: ${parts.join("; ")}.`,
    "Nic z toho nevynech, i když jsi podobný souhrn psal minulý týden. Drž se jen těchhle faktů: žádná jiná jména, částky ani důvody. Trenéra o nic nežádej.",
  ].join("\n");
}

/** Text modelu neodpovídá faktům: jiná částka, chybí součet nebo dlužník, jméno někoho, kdo neplatil. */
export function contradictsSummary(body: string, s: WeekSummary, captainId: string, teammates: readonly string[]): string | null {
  const allowed = new Set([s.total, s.fund, ...s.payers.map((p) => p.amount), ...s.debtors.map((d) => d.amount),
    s.debtors.reduce((sum, d) => sum + d.amount, 0)]);
  const amounts = [...body.matchAll(/(\d[\d\s\u00a0.]*)\s*(?:k[cč]|korun|,-)/giu)].map((m) => Number(m[1].replace(/\D/g, "")));
  const wrong = amounts.find((a) => !allowed.has(a));
  if (wrong !== undefined) return `částka ${wrong} v souhrnu není`;
  if (s.total > 0 && !amounts.includes(s.total)) return "chybí, kolik se vybralo";
  const lastName = (name: string) => name.split(" ").slice(1).join(" ") || name;
  // Příjmení skloňuje („Novákovi“), stačí jeho začátek.
  const missing = s.debtors.find((d) => d.playerId !== captainId && !body.includes(lastName(d.name).slice(0, 4)));
  if (missing) return `chybí dlužník ${missing.name}`;
  const known = [...s.payers.map((p) => p.name), ...s.debtors.map((d) => d.name)];
  return namesTeammate(body, teammates, known);
}

const OPENINGS = [
  "Trenére, pokuty za minulý týden.",
  "Zdravím, posílám, jak to minulý týden vypadalo s pokutama.",
  "Tak mám sečtenou kasu za minulý týden.",
  "Trenére, za kasu pokut, ať máte přehled.",
  "Prošel jsem pokuty z minulýho týdne.",
  "Souhrn z kabiny za minulý týden.",
  "Jen krátce k pokutám z minulýho týdne.",
  "Trenére, kasa za minulý týden je uzavřená.",
] as const;

/**
 * Pošle souhrny klubům, které ho za minulý týden ještě nedostaly (nejvýš `limit` za běh, zbytek
 * vezme další hodina). Týden se zabere předem, takže dva běhy naráz nepošlou totéž dvakrát.
 */
export async function sendWeeklyFineSummaries(db: D1Database, env: ChatEnv | undefined, now = new Date(), limit = 12): Promise<number> {
  const hour = pragueHour(now);
  if (!isPhoneHour(now) || (hour !== null && hour < SUMMARY_FROM_HOUR)) return 0;
  const rows = await db.prepare(
    `SELECT fs.team_id, fs.summary_week, t.game_date, t.fine_fund_balance AS fund
       FROM fine_schedules fs JOIN teams t ON t.id = fs.team_id
      WHERE t.user_id != 'ai' AND t.parent_team_id IS NULL AND t.game_date IS NOT NULL`,
  ).all<{ team_id: string; summary_week: string | null; game_date: string; fund: number | null }>();
  let sent = 0;
  for (const r of rows.results ?? []) {
    if (sent >= limit) break;
    const day = gameDay(r.game_date);
    const monday = mondayOf(day);
    if (day >= addDays(monday, SUMMARY_DAYS) || (r.summary_week ?? "") >= monday) continue;
    try {
      const claim = await db.prepare("UPDATE fine_schedules SET summary_week = ? WHERE team_id = ? AND (summary_week IS NULL OR summary_week < ?)")
        .bind(monday, r.team_id, monday).run();
      if ((claim.meta?.changes ?? 0) === 0) continue;
      const summary = summarizeWeek(await loadWeekFines(db, r.team_id, addDays(monday, -7), monday), r.fund ?? 0);
      if (!summary) continue;
      const manager = await loadTeamManager(db, r.team_id);
      const captain = manager ? null : await captainOf(db, r.team_id);
      if (manager) await sendManagerSummary(db, env, r.team_id, manager, summary, monday);
      else if (captain) await sendSummary(db, env, r.team_id, captain, summary, monday);
      else continue;
      sent++;
    } catch (e) {
      logger.error({ module: M, teamId: r.team_id }, "týdenní souhrn pokut", e);
    }
  }
  return sent;
}

/** Zaplacené a dlužné pokuty z daného týdne (od pondělí včetně do dalšího pondělí). Prominuté ne. */
async function loadWeekFines(db: D1Database, teamId: string, from: string, before: string): Promise<WeekFine[]> {
  const rows = await db.prepare(
    `SELECT f.player_id, p.first_name || ' ' || p.last_name AS name, f.amount_czk, f.status, f.stance, f.fact
       FROM fines f JOIN players p ON p.id = f.player_id
      WHERE f.team_id = ? AND f.game_date >= ? AND f.game_date < ? AND f.status != 'forgiven' AND f.amount_czk > 0`,
  ).bind(teamId, from, before).all<{
    player_id: string; name: string; amount_czk: number; status: WeekFine["status"]; stance: FineStance | null; fact: string | null;
  }>();
  return (rows.results ?? []).map((r) => ({
    playerId: r.player_id, name: r.name, amountCzk: r.amount_czk, status: r.status, stance: r.stance, fact: r.fact,
  }));
}

async function squadNames(db: D1Database, teamId: string, exceptId = ""): Promise<string[]> {
  const rows = await db.prepare("SELECT first_name || ' ' || last_name AS name FROM players WHERE team_id = ? AND id != ?")
    .bind(teamId, exceptId).all<{ name: string }>();
  return (rows.results ?? []).map((r) => r.name);
}

/** Souhrn od vedoucího mužstva. Není hráč, takže o všech včetně kapitána píše jménem. */
async function sendManagerSummary(
  db: D1Database, env: ChatEnv | undefined, teamId: string, manager: TeamManager, summary: WeekSummary, monday: string,
): Promise<void> {
  const { writeAsTeamManager } = await import("../staff/team-manager-sms");
  const squad = await squadNames(db, teamId);
  const written = await writeAsTeamManager(env, manager, summaryInstruction(summary, "", MANAGER_ROLE),
    (body) => contradictsSummary(body, summary, "", squad));
  // Úvody jdou týden po týdnu dokola, dva týdny po sobě nejsou stejné.
  const week = Math.round(Date.parse(monday) / (7 * 86_400_000));
  const opening = withGender(MANAGER_SUMMARY_OPENINGS[week % MANAGER_SUMMARY_OPENINGS.length], manager.gender);
  const convId = await staffConversationId(db, teamId, manager);
  await db.batch(staffMessageStmts(db, convId, manager, written ?? `${opening} ${summaryFacts(summary, "")}`,
    { type: "fine_summary", week: monday, ...(written ? { ai_generated: true } : {}) }));
}

async function sendSummary(
  db: D1Database, env: ChatEnv | undefined, teamId: string, captain: PlayerFineProfile, summary: WeekSummary, monday: string,
): Promise<void> {
  const teammates = await squadNames(db, teamId, captain.id);
  const facts = summaryFacts(summary, captain.id);
  const { sendEventSms } = await import("../messaging/event-sms");
  await sendEventSms(db, env, {
    clubTeamId: teamId,
    player: { id: captain.id, firstName: captain.firstName, lastName: captain.lastName },
    instruction: summaryInstruction(summary, captain.id),
    fallback: OPENINGS.map((o) => `${o} ${facts}`),
    seed: `souhrn-pokut|${teamId}|${monday}`,
    scenarioId: "fine_summary",
    metadata: { type: "fine_summary", week: monday },
    recurring: true,
    reject: (body) => contradictsSummary(body, summary, captain.id, teammates),
  });
}
