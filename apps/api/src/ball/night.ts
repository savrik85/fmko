/**
 * Okresní ples: večer a ráno po něm. V sobotu dopoledne se zmrazí, kdo přišel a kde seděl, každý
 * stůl pak napíše model ve vlastní zprávě fronty a závěr (peníze, následky, zprávy, reportáž)
 * jde po malých krocích, jedna zpráva = jeden krok.
 *
 * Cloudflare umí běh kdykoli utnout. Každý krok se proto zapíše nejvýš jednou (runOnce, payOnce)
 * a řetěz, který se přetrhne, naváže hodinový běh (tick.ts).
 */

import { parseModelJson } from "../ai-coach/llm";
import { applyScenes, loadEventTeams, notifyDistrictEventArticle, systemMessageStmts, teamSummary } from "../events/district-event-db";
import { eventIcon, pickAttendance, promptKeys, type CoachPairInfo, type EventCoach, type EventPlayer } from "../events/district-event";
import { doneSteps, runOnce } from "../events/event-steps";
import { createRng, cryptoSeed, type Rng } from "../generators/rng";
import { pragueDay } from "../golden-carp/calendar";
import { money, payOnce } from "../golden-carp/store";
import { aiContextFromEnv, generateText } from "../lib/ai-provider";
import { logger } from "../lib/logger";
import { applyReputationDelta } from "../lib/reputation";
import type { MatchQueueMessage } from "../queue/messages";
import { favorDeltaStmts } from "../sponsors/favor";
import { ballTimes } from "./calendar";
import { KING_CANDIDATES_MIN, rankCandidates } from "./king";
import { BIG_GIFT, giftCost, RAFFLE_PER_TICKET, splitRaffle, TICKET_INCOME, ticketsSold } from "./money";
import {
  buildReportPrompt, buildTablePrompt, nightAllowance, plainTableScenes, sanitizeReport, sanitizeTableReport,
  type BallScene, type NightFacts, type PlayerPair, type TableAllowance, type TableGuest, type TableInput,
} from "./scenes";
import { seatTables } from "./seating";
import { openVote } from "./vote";
import { BALL_COMMITTEE, BALL_TITLE, ballClubs, loadBall, loadClubEconomy, loadGuests, M, type BallClub, type BallEnv, type BallRow } from "./store";

export type BallMessage = Extract<MatchQueueMessage, { kind: "district_ball" }>;

/** Od kolika trenérů se koná tombola a volí král. */
const FULL_BALL_COACHES = 3;
/** Po tolika nepovedených pokusech dostane stůl krátkou větu bez následků. */
const TABLE_ATTEMPTS = 4;
/** Výpadek modelu trvá i desítky minut, pokusy se proto rozestupují. */
const RETRY_SECONDS = [60, 600, 1800];
/** V kolika prvních pokusech musí mít každý klub vlastní scénu a stůl aspoň jeden následek. */
const STRICT_ATTEMPTS = 2;
/** Déle se na model nečeká, stůl se zkusí znovu. Bez limitu by zaseknuté volání drželo frontu. */
const MODEL_TIMEOUT_MS = 120_000;
/** Kolik scén se vejde do reportáže. Všechny svoje má klub v Událostech. */
const ARTICLE_SCENES = 10;

/** Jistá nálada pro každého, koho trenér vzal. */
export const SURE_MORALE = 4;
export const COACH_REPUTATION = 3;
export const GUEST_FAVOR = { plain: 4, bigGift: 6, fight: -4 } as const;

interface NightGuest extends TableGuest {
  sponsorId?: number;
  officialId?: string;
  villageId?: string;
}

/** Kdo u stolu sedí. Uloží se před psaním, takže opakovaný pokus popisuje tytéž lidi. */
interface TablePeople {
  coaches: EventCoach[];
  players: EventPlayer[];
  guests: NightGuest[];
  coachPairs: CoachPairInfo[];
  knownPairs: PlayerPair[];
  allowance: TableAllowance;
}

interface BallTable {
  no: number;
  waiting: boolean;
  people: TablePeople;
  scenes: BallScene[];
}

// ── Fronta ──

async function send(env: BallEnv, ball: BallRow, tableNo: number | null, now: Date, delaySeconds = 0): Promise<void> {
  const message: BallMessage = { kind: "district_ball", eventId: ball.id, tableNo, enqueuedAt: new Date().toISOString() };
  if (env.MATCH_QUEUE) await env.MATCH_QUEUE.send(message, delaySeconds ? { delaySeconds } : undefined);
  else await handleBallMessage(env, message, now);
}

/** Jedna zpráva fronty: jeden stůl, nebo jeden krok závěru. */
export async function handleBallMessage(env: BallEnv, message: BallMessage, now: Date): Promise<string> {
  const ball = await loadBall(env.DB, message.eventId);
  if (ball?.status !== "resolving") return "skipped";
  if (message.tableNo !== null) await writeTable(env, ball, message.tableNo, now);
  else if (await settleNextStep(env, ball, now)) await send(env, ball, null, now);
  return "done";
}

/** Hodinová pojistka: co z rozjetého plesu ještě chybí, znovu do fronty. */
export async function resumeNight(env: BallEnv, ball: BallRow, now: Date): Promise<void> {
  const waiting = (await loadTables(env.DB, ball.id)).filter((t) => t.waiting);
  if (!waiting.length) return send(env, ball, null, now);
  for (const table of waiting) await send(env, ball, table.no, now);
}

// ── Kdo přišel a kde seděl ──

/** Zmrazí účast, stoly a prodané lístky. Podruhé nic. */
export async function seatBall(env: BallEnv, ball: BallRow, now: Date, rng: Rng = createRng(cryptoSeed())): Promise<void> {
  const db = env.DB;
  const times = ballTimes(ball.event_date);
  if (now.toISOString() < times.resolveAt) return;

  const clubs = await ballClubs(db, ball.id);
  const came = pickAttendance(await loadEventTeams(db, clubs), rng);
  const coachIds = came.coaches.map((c) => c.teamId);
  const full = coachIds.length >= FULL_BALL_COACHES;
  // Na malém plese sedí u jednoho stolu jen trenéři a jejich kluci.
  const players = full ? came.players : came.players.filter((p) => coachIds.includes(p.teamId));
  const teamIds = [...new Set([...coachIds, ...players.map((p) => p.teamId)])];
  const pairs = await loadCoachPairs(db, coachIds);
  const seats = full ? seatTables(teamIds, pairs, rng) : teamIds.length ? [teamIds] : [];
  const allowances = nightAllowance(seats.length, rng);

  const tables: TablePeople[] = [];
  for (const [i, ids] of seats.entries()) {
    const seated = players.filter((p) => ids.includes(p.teamId));
    tables.push({
      coaches: came.coaches.filter((c) => ids.includes(c.teamId)), players: seated,
      guests: await seatGuests(db, clubs.filter((c) => ids.includes(c.team_id) && coachIds.includes(c.team_id))),
      coachPairs: pairs.filter((p) => ids.includes(p.teamA) && ids.includes(p.teamB)),
      knownPairs: await loadPlayerPairs(db, seated.map((p) => p.id)), allowance: allowances[i],
    });
  }

  const sales: D1PreparedStatement[] = [];
  if (coachIds.length) {
    for (const club of clubs) {
      const economy = await loadClubEconomy(db, club.team_id);
      const tickets = ticketsSold({ averageAttendance: economy.averageAttendance, fanLeader: economy.fanLeader, choice: club.choice });
      const cost = full && club.raffle_gift > 0 && coachIds.includes(club.team_id) ? giftCost(club.raffle_gift, economy.economist) : null;
      sales.push(db.prepare("UPDATE district_event_teams SET tickets = ?, ticket_income = ?, gift_cost = ? WHERE event_id = ? AND team_id = ?")
        .bind(tickets, tickets * TICKET_INCOME, cost, ball.id, club.team_id));
    }
  }

  const fresh = await runOnce(db, ball.id, "seated", [
    db.prepare("UPDATE district_events SET status = 'resolving', resolving_at = ? WHERE id = ?").bind(now.toISOString(), ball.id),
    ...tables.map((people, i) => db.prepare("INSERT INTO district_ball_tables (event_id, table_no, people) VALUES (?, ?, ?)").bind(ball.id, i + 1, JSON.stringify(people))),
    ...sales,
  ]);
  if (!fresh) return;
  logger.info({ module: M }, `ples ${ball.id}: ${coachIds.length} trenérů, ${players.length} hráčů, ${tables.length} stolů`);
  const started = { ...ball, status: "resolving" as const };
  if (!tables.length) return send(env, started, null, now);
  for (const i of tables.keys()) await send(env, started, i + 1, now);
}

/** Pozvaní hosté, kteří pořád ke klubu patří (smlouva mohla mezitím skončit). */
async function seatGuests(db: D1Database, clubs: BallClub[]): Promise<NightGuest[]> {
  const guests: NightGuest[] = [];
  for (const club of clubs) {
    if (!club.guest) continue;
    const { sponsor, mayor } = await loadGuests(db, club.team_id);
    if (club.guest === "sponsor" && sponsor) guests.push({ teamId: club.team_id, kind: "sponsor", name: sponsor.name, company: sponsor.company, sponsorId: sponsor.sponsorId });
    if (club.guest === "mayor" && mayor) guests.push({ teamId: club.team_id, kind: "mayor", name: mayor.name, company: null, officialId: mayor.officialId, villageId: mayor.villageId });
  }
  return guests;
}

/** Vztahy všech trenérů na plese najednou: dvojic jsou stovky. Kdo spolu nic nemá, ve výsledku chybí. */
async function loadCoachPairs(db: D1Database, teamIds: string[]): Promise<CoachPairInfo[]> {
  const ids = JSON.stringify(teamIds);
  const [relations, brothers] = await Promise.all([
    db.prepare(
      `SELECT team_a_id AS teamA, team_b_id AS teamB, respect, heat FROM manager_relations
        WHERE team_a_id IN (SELECT value FROM json_each(?1)) AND team_b_id IN (SELECT value FROM json_each(?1))`,
    ).bind(ids).all<{ teamA: string; teamB: string; respect: number; heat: number }>(),
    db.prepare(
      `SELECT a.id AS teamA, b.id AS teamB FROM manager_family f JOIN teams a ON a.user_id = f.user_a_id JOIN teams b ON b.user_id = f.user_b_id
        WHERE a.id IN (SELECT value FROM json_each(?1)) AND b.id IN (SELECT value FROM json_each(?1))`,
    ).bind(ids).all<{ teamA: string; teamB: string }>(),
  ]);
  const key = (a: string, b: string) => [a, b].sort().join("|");
  const family = new Set(brothers.results.map((b) => key(b.teamA, b.teamB)));
  const pairs = relations.results.map((r) => ({ ...r, brothers: family.delete(key(r.teamA, r.teamB)) }));
  return [...pairs, ...[...family].map((k) => ({ teamA: k.split("|")[0], teamB: k.split("|")[1], respect: 0, heat: 0, brothers: true }))];
}

async function loadPlayerPairs(db: D1Database, playerIds: string[]): Promise<PlayerPair[]> {
  const rows = await db.prepare(
    `SELECT player_a_id AS a, player_b_id AS b, type FROM relationships
      WHERE player_a_id IN (SELECT value FROM json_each(?1)) AND player_b_id IN (SELECT value FROM json_each(?1))`,
  ).bind(JSON.stringify(playerIds)).all<{ a: string; b: string; type: string }>();
  return rows.results.map((r) => ({ a: r.a, b: r.b, kind: r.type === "rivals" ? "rivals" : "friends" }));
}

export async function loadTables(db: D1Database, eventId: string): Promise<BallTable[]> {
  const rows = await db.prepare("SELECT table_no, people, status, report FROM district_ball_tables WHERE event_id = ? ORDER BY table_no")
    .bind(eventId).all<{ table_no: number; people: string; status: string; report: string | null }>();
  return rows.results.map((r) => ({
    no: r.table_no, waiting: r.status === "waiting", people: JSON.parse(r.people) as TablePeople, scenes: r.report ? JSON.parse(r.report) as BallScene[] : [],
  }));
}

// ── Co se dělo u stolu ──

async function writeTable(env: BallEnv, ball: BallRow, tableNo: number, now: Date): Promise<void> {
  const db = env.DB;
  const row = await db.prepare(
    "UPDATE district_ball_tables SET attempts = attempts + 1 WHERE event_id = ? AND table_no = ? AND status = 'waiting' RETURNING people, attempts",
  ).bind(ball.id, tableNo).first<{ people: string; attempts: number }>();
  if (!row) return;
  const people = JSON.parse(row.people) as TablePeople;
  const input: TableInput = { ...people, place: ball.place, keys: promptKeys(people) };

  let scenes: BallScene[] | null = null;
  if (row.attempts <= TABLE_ATTEMPTS) {
    const raw = await generateText(await aiContextFromEnv(env), buildTablePrompt(input), { maxTokens: 6000, temperature: 0.95, json: true, module: M, timeoutMs: MODEL_TIMEOUT_MS })
      .catch((e) => { logger.warn({ module: M }, `stůl ${tableNo} plesu ${ball.id} od modelu`, e); return null; });
    scenes = sanitizeTableReport(parseModelJson(raw), input, row.attempts <= STRICT_ATTEMPTS);
    if (!scenes) {
      logger.warn({ module: M }, `stůl ${tableNo} plesu ${ball.id} se nenapsal (pokus ${row.attempts}): ${(raw ?? "").slice(0, 200)}`);
      if (row.attempts < TABLE_ATTEMPTS) return send(env, ball, tableNo, now, raw ? 0 : RETRY_SECONDS[row.attempts - 1]);
    }
  }
  const saved = await db.prepare("UPDATE district_ball_tables SET status = 'written', report = ? WHERE event_id = ? AND table_no = ? AND status = 'waiting'")
    .bind(JSON.stringify(scenes ?? plainTableScenes(input)), ball.id, tableNo).run();
  if (!saved.meta.changes) return;
  const left = await db.prepare("SELECT COUNT(*) AS n FROM district_ball_tables WHERE event_id = ? AND status = 'waiting'").bind(ball.id).first<{ n: number }>();
  if (!left?.n) await send(env, ball, null, now);
}

// ── Závěr ──

/** Další nehotový krok závěru. true = tenhle běh ho dokončil a zbývají další. */
async function settleNextStep(env: BallEnv, ball: BallRow, now: Date): Promise<boolean> {
  const db = env.DB;
  const tables = await loadTables(db, ball.id);
  if (tables.some((t) => t.waiting)) return false;
  if (!tables.length) {
    await callOff(db, ball, now);
    return false;
  }
  if (!ball.report) return writeReport(env, ball, tables);
  const done = await doneSteps(db, ball.id);
  if (!done.has("money")) return payOut(db, ball, done, pragueDay(now));
  const table = tables.find((t) => !done.has(`table:${t.no}`));
  if (table) return settleTable(db, ball, table);
  if (!done.has("absent")) return writeAbsent(db, ball, tables);
  if (!done.has("vote")) return openVote(db, ball);
  if (!done.has("news")) return publish(db, ball, tables);
  await finish(db, ball, now);
  return false;
}

const NOT_HELD = "Na ples se letos nesešlo dost lidí, tak se nekonal. Nikdo nic neplatil.";

/** Nepřišel jediný trenér. */
async function callOff(db: D1Database, ball: BallRow, now: Date): Promise<void> {
  for (const club of await ballClubs(db, ball.id)) {
    await runOnce(db, ball.id, `sms:${club.team_id}`, [
      ...systemMessageStmts(db, club.conv_id, BALL_COMMITTEE, NOT_HELD, true), closeThread(db, club.conv_id),
    ]);
  }
  await finish(db, ball, now);
}

/** Bez kandidátů se král nevolí a ples je tím uzavřený. */
async function finish(db: D1Database, ball: BallRow, now: Date): Promise<void> {
  await db.prepare(
    `UPDATE district_events SET status = 'done',
            king_decided_at = CASE WHEN EXISTS (SELECT 1 FROM district_ball_candidates c WHERE c.event_id = district_events.id) THEN king_decided_at ELSE ? END
      WHERE id = ? AND status = 'resolving'`,
  ).bind(now.toISOString(), ball.id).run();
  logger.info({ module: M }, `ples ${ball.id} vyhodnocen`);
}

function closeThread(db: D1Database, convId: string): D1PreparedStatement {
  return db.prepare("UPDATE conversations SET ai_thread_active = 0 WHERE id = ?").bind(convId);
}

/** Scény do reportáže: od každého stolu ta nejživější, pak další, dokud se vejdou. */
export function articleScenes(tables: BallScene[][]): BallScene[] {
  const weight = (s: BallScene) => s.effects.length + s.coachRelations.length * 2 + (s.fight ? 2 : 0) + (s.bond ? 1 : 0);
  const ranked = tables.map((scenes) => [...scenes].sort((a, b) => weight(b) - weight(a)));
  const first = ranked.flatMap((scenes) => scenes.slice(0, 1));
  const rest = ranked.flatMap((scenes) => scenes.slice(1)).sort((a, b) => weight(b) - weight(a));
  return [...first, ...rest.slice(0, Math.max(0, ARTICLE_SCENES - first.length))];
}

/** Titulek a úvod reportáže, scény všech stolů a kandidáti na krále. */
async function writeReport(env: BallEnv, ball: BallRow, tables: BallTable[]): Promise<boolean> {
  const db = env.DB;
  const scenes = tables.flatMap((t) => t.scenes);
  const coaches = tables.flatMap((t) => t.people.coaches);
  const players = tables.flatMap((t) => t.people.players);
  const clubs = await loadSales(db, ball.id);
  const tickets = clubs.reduce((sum, c) => sum + (c.tickets ?? 0), 0);
  const facts: NightFacts = {
    place: ball.place, coaches: coaches.length, players: players.length, tickets,
    raffle: clubs.some((c) => c.gift_cost !== null) ? tickets * RAFFLE_PER_TICKET : 0,
  };
  const raw = await generateText(await aiContextFromEnv(env), buildReportPrompt(facts, articleScenes(tables.map((t) => t.scenes))), { maxTokens: 2000, temperature: 0.9, json: true, module: M, timeoutMs: MODEL_TIMEOUT_MS })
    .catch((e) => { logger.warn({ module: M }, "úvod reportáže z plesu", e); return null; });
  const report = { attendance: { coaches, players: players.map((p) => p.id) }, report: { ...sanitizeReport(parseModelJson(raw), facts), scenes } };

  const withPlayers = new Set(coaches.filter((c) => c.withPlayers).map((c) => c.teamId));
  const eligible = new Map(players.filter((p) => withPlayers.has(p.teamId)).map((p) => [p.id, { teamId: p.teamId, name: `${p.firstName} ${p.lastName}` }]));
  const ranked = coaches.length >= FULL_BALL_COACHES ? rankCandidates(scenes, eligible) : [];
  const [saved] = await db.batch([
    db.prepare("UPDATE district_events SET report = ?, vote_until = ? WHERE id = ? AND report IS NULL").bind(JSON.stringify(report), ballTimes(ball.event_date).voteUntil, ball.id),
    ...(ranked.length >= KING_CANDIDATES_MIN ? ranked : []).map((c) => db.prepare(
      "INSERT OR IGNORE INTO district_ball_candidates (event_id, player_id, team_id, name, note, score) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(ball.id, c.playerId, c.teamId, c.name, c.note, c.score)),
  ]);
  return saved.meta.changes > 0;
}

// ── Peníze ──

interface ClubSales {
  team_id: string;
  raffle_gift: number;
  /** null = cena se nedávala, 0 = klub na ni neměl. */
  gift_cost: number | null;
  tickets: number | null;
  ticket_income: number | null;
  raffle_income: number | null;
}

export async function loadSales(db: D1Database, eventId: string): Promise<ClubSales[]> {
  const rows = await db.prepare("SELECT team_id, raffle_gift, gift_cost, tickets, ticket_income, raffle_income FROM district_event_teams WHERE event_id = ? ORDER BY team_id")
    .bind(eventId).all<ClubSales>();
  return rows.results;
}

/** Cena do tomboly, její výtěžek a lístky. Rozdělení tomboly se zmrazí dřív, než se vyplatí první koruna. */
async function payOut(db: D1Database, ball: BallRow, done: Set<string>, day: string): Promise<boolean> {
  const giftRef = `ball-gift:${ball.id}`;
  if (!done.has("raffle")) {
    const sales = await loadSales(db, ball.id);
    const offered = sales.filter((c) => (c.gift_cost ?? 0) > 0);
    for (const c of offered) await payOnce(db, c.team_id, "ball_gift", -(c.gift_cost ?? 0), `Cena do tomboly: ${BALL_TITLE}`, giftRef, day, true);
    const bought = new Set((await db.prepare("SELECT team_id FROM transactions WHERE reference_id = ?").bind(giftRef).all<{ team_id: string }>()).results.map((r) => r.team_id));
    const shares = splitRaffle(sales.reduce((sum, c) => sum + (c.tickets ?? 0), 0), offered.filter((c) => bought.has(c.team_id)).map((c) => ({ teamId: c.team_id, gift: c.raffle_gift })));
    await runOnce(db, ball.id, "raffle", offered.map((c) => db.prepare("UPDATE district_event_teams SET gift_cost = ?, raffle_income = ? WHERE event_id = ? AND team_id = ?")
      .bind(bought.has(c.team_id) ? c.gift_cost : 0, shares.get(c.team_id) ?? 0, ball.id, c.team_id)));
  }
  for (const c of await loadSales(db, ball.id)) {
    if (c.ticket_income) await payOnce(db, c.team_id, "ball_tickets", c.ticket_income, `Lístky na ples: ${c.tickets} ks`, `ball-tickets:${ball.id}`, day);
    if (c.raffle_income) await payOnce(db, c.team_id, "ball_raffle", c.raffle_income, `Tombola: ${BALL_TITLE}`, `ball-raffle:${ball.id}`, day);
  }
  return runOnce(db, ball.id, "money", []);
}

// ── Následky a zprávy klubům ──

/** Host je spokojený, ledaže se lidi od jeho stolu poprali. */
export function guestDelta(guest: NightGuest, scenes: BallScene[], sales: ClubSales | undefined): number {
  if (scenes.some((s) => s.fight && s.teamIds.includes(guest.teamId))) return GUEST_FAVOR.fight;
  return sales?.raffle_gift === BIG_GIFT && (sales.gift_cost ?? 0) > 0 ? GUEST_FAVOR.bigGift : GUEST_FAVOR.plain;
}

function guestStmts(db: D1Database, guest: NightGuest, delta: number): D1PreparedStatement[] {
  if (guest.sponsorId !== undefined) return favorDeltaStmts(db, guest.sponsorId, guest.teamId, delta, `${BALL_TITLE}: host u stolu`);
  if (!guest.officialId || !guest.villageId) return [];
  // Starosta osobně celé, obec jako celek polovinu. Řádek se zakládá z výchozích 50.
  const change = (officialId: string | null, by: number) => db.prepare(
    `INSERT INTO village_team_favor (id, village_id, team_id, official_id, favor, trust, last_interaction_at, updated_at)
     VALUES (?, ?, ?, ?, MAX(0, MIN(100, 50 + ?5)), 50, strftime('%Y-%m-%dT%H:%M:%SZ','now'), strftime('%Y-%m-%dT%H:%M:%SZ','now'))
     ON CONFLICT(team_id, COALESCE(official_id, 'global')) DO UPDATE SET favor = MAX(0, MIN(100, favor + ?5)),
       last_interaction_at = excluded.last_interaction_at, updated_at = excluded.updated_at`,
  ).bind(crypto.randomUUID(), guest.villageId, guest.teamId, officialId, by);
  return [change(guest.officialId, delta), change(null, delta / 2)];
}

/** Nové kamarádství nebo rivalita. Pevné id a jen když dvojice mezitím žádný vztah nemá. */
function bondStmt(db: D1Database, eventId: string, bond: PlayerPair): D1PreparedStatement {
  const [type, strength] = bond.kind === "friends" ? ["drinking_buddies", 40] : ["rivals", 45];
  return db.prepare(
    `INSERT OR IGNORE INTO relationships (id, player_a_id, player_b_id, type, strength)
     SELECT ?1, ?2, ?3, ?4, ?5 WHERE NOT EXISTS (SELECT 1 FROM relationships WHERE (player_a_id = ?2 AND player_b_id = ?3) OR (player_a_id = ?3 AND player_b_id = ?2))`,
  ).bind(`ball-bond:${eventId}:${bond.a}:${bond.b}`, bond.a, bond.b, type, strength);
}

export const reputationRef = (eventId: string, teamId: string) => `ball:${eventId}:${teamId}`;

/** Jeden stůl: následky lidem, hosté, reputace a zpráva každému klubu od stolu. */
async function settleTable(db: D1Database, ball: BallRow, table: BallTable): Promise<boolean> {
  const { people, scenes } = table;
  const sales = new Map((await loadSales(db, ball.id)).map((c) => [c.team_id, c]));
  const clubs = (await ballClubs(db, ball.id)).filter((c) => people.coaches.some((x) => x.teamId === c.team_id) || people.players.some((x) => x.teamId === c.team_id));
  const gameDate = clubs.find((c) => c.game_date)?.game_date ?? ball.event_date;
  const withPlayers = new Set(people.coaches.filter((c) => c.withPlayers).map((c) => c.teamId));
  const guests = people.guests.map((g) => ({ ...g, delta: guestDelta(g, scenes, sales.get(g.teamId)) }));

  await applyScenes(db, { eventId: ball.id, title: BALL_TITLE, place: ball.place, gameDate, icon: eventIcon("ball", BALL_TITLE), step: `table:${table.no}:` }, scenes,
    [...guests.flatMap((g) => guestStmts(db, g, g.delta)), ...scenes.flatMap((s) => (s.bond ? [bondStmt(db, ball.id, s.bond)] : []))],
    people.players.filter((p) => withPlayers.has(p.teamId)).map((p) => ({ playerId: p.id, type: "morale", delta: SURE_MORALE, label: `+${SURE_MORALE} nálada` })));

  for (const coach of people.coaches) {
    const change = await applyReputationDelta(db, coach.teamId, COACH_REPUTATION, "event", BALL_TITLE, { referenceId: reputationRef(ball.id, coach.teamId), gameDate });
    if (change.skipped === "error") throw new Error(`reputace klubu ${coach.teamId} za ples se nezapsala`);
  }
  const names = new Map(people.players.map((p) => [p.id, { name: `${p.firstName} ${p.lastName}`, teamId: p.teamId }]));
  for (const club of clubs) {
    const reputation = await db.prepare("SELECT delta FROM reputation_log WHERE reference_id = ?").bind(reputationRef(ball.id, club.team_id)).first<{ delta: number }>();
    const { lines, effects } = teamSummary(scenes.filter((s) => s.teamIds.includes(club.team_id)), names, club.team_id);
    const guest = guests.find((g) => g.teamId === club.team_id);
    await sendNightSms(db, ball, club, [
      `Co se dělo: ${lines.join(" ")}`,
      effects.length ? `Následky: ${effects.join("; ")}.` : "",
      withPlayers.has(club.team_id) ? `Kluci, co šli s vámi, mají lepší náladu (+${SURE_MORALE}).` : "",
      moneyLine(sales.get(club.team_id), people.coaches.some((c) => c.teamId === club.team_id)),
      guest ? guestLine(guest, guest.delta) : "",
      reputation?.delta ? `Reputace klubu +${reputation.delta}.` : "",
    ]);
  }
  return runOnce(db, ball.id, `table:${table.no}`, []);
}

function guestLine(guest: NightGuest, delta: number): string {
  const who = guest.company ? `${guest.name} (${guest.company})` : guest.name;
  return delta > 0 ? `${who} má po večeru u vašeho stolu klub radši (+${delta}).` : `${who} má na klub vztek, protože se vaši lidé u stolu poprali (${delta}).`;
}

/** Co klub na plese vydělal, do věty. */
function moneyLine(sales: ClubSales | undefined, coachCame: boolean): string {
  if (!sales) return "";
  const tickets = sales.tickets
    ? coachCame ? `Klub prodal ${sales.tickets} lístků a má z nich ${money(sales.ticket_income ?? 0)}.` : `Šéf fanklubu za vás prodal ${sales.tickets} lístků, klub z nich má ${money(sales.ticket_income ?? 0)}.`
    : "";
  if (!coachCame || !sales.raffle_gift) return tickets;
  if (sales.gift_cost === null) return `${tickets} Tombola nebyla, přišlo málo lidí, takže cena nic nestála.`.trim();
  if (sales.gift_cost === 0) return `${tickets} Na cenu do tomboly neměl klub peníze, tak v ní nebyl.`.trim();
  return `${tickets} Z tomboly přišlo ${money(sales.raffle_income ?? 0)}, cena stála ${money(sales.gift_cost)}.`.trim();
}

async function sendNightSms(db: D1Database, ball: BallRow, club: BallClub, parts: string[]): Promise<void> {
  const text = [...parts, "Podrobnosti jsou v Událostech."].filter(Boolean).join("\n\n");
  await runOnce(db, ball.id, `sms:${club.team_id}`, [
    ...systemMessageStmts(db, club.conv_id, BALL_COMMITTEE, text, true, { type: "guide", href: "/udalosti", label: "Otevřít Události" }),
    closeThread(db, club.conv_id),
  ]);
}

/** Kluby, ze kterých nikdo nepřišel. */
async function writeAbsent(db: D1Database, ball: BallRow, tables: BallTable[]): Promise<boolean> {
  const present = new Set(tables.flatMap((t) => [...t.people.coaches, ...t.people.players].map((p) => p.teamId)));
  const sales = new Map((await loadSales(db, ball.id)).map((c) => [c.team_id, c]));
  for (const club of await ballClubs(db, ball.id)) {
    if (!present.has(club.team_id)) await sendNightSms(db, ball, club, ["Z vašeho klubu nikdo nepřišel.", moneyLine(sales.get(club.team_id), false)]);
  }
  return runOnce(db, ball.id, "absent", []);
}

/** Reportáž do Zpravodaje všech lig, ze kterých se na ples zvalo, a SMS od redakce. */
async function publish(db: D1Database, ball: BallRow, tables: BallTable[]): Promise<boolean> {
  const { report } = JSON.parse(ball.report ?? "{}") as { report: { headline: string; body: string } };
  const body = [report.body, ...articleScenes(tables.map((t) => t.scenes)).map((s) => s.text)].join("\n\n");
  const leagues = [...new Set((await ballClubs(db, ball.id)).flatMap((c) => (c.league_id ? [c.league_id] : [])))];
  await runOnce(db, ball.id, "article", leagues.map((leagueId) => db.prepare(
    `INSERT INTO news (id, league_id, type, headline, body, season_number, created_at) VALUES (?, ?, 'district_event', ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ','now'))`,
  ).bind(crypto.randomUUID(), leagueId, report.headline, body, ball.season_number)));
  // Kdo SMS k reportáži už má, ten se přeskočí.
  await notifyDistrictEventArticle(db, ball.id);
  return runOnce(db, ball.id, "news", []);
}
