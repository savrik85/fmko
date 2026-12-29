/**
 * Odpovědi zaměstnanců složené z dat. Říkají jen to, co trenér vidí na stránkách hry: talent, náchylnost
 * ke zranění ani předstírané zranění ne, nálada jde slovy. Kde z odpovědi plyne úkol, přidá i jeho tlačítko.
 */
import {
  SCOUT_POSITION_LABELS, STAFF_TASK_DEFS, TXN_LABELS, YOUTH_PLAN_AGE_MAX, skipsTraining,
  type ScoutPosition, type StaffTaskPlayer, type TrainingAttendance,
} from "@okresni-masina/shared";
import { CATEGORIES, CATEGORY_LABELS } from "../equipment/equipment-generator";
import { logger } from "../lib/logger";
import { loadU21TeamId } from "../lib/u21-team";
import type { Addressable } from "../messaging/squad-talk";
import { assignmentPositions, loadActiveAssignments, type AssignmentRow } from "../scouting/scout-work";
import { CONCESSION_CATALOG } from "../season/concession-catalog";
import { loadConcessionStock, sellableStock } from "../season/concession-stock";
import { loadU21TrainingWeek } from "../season/u21-training";
import { nactiPoskozeni as loadDamage } from "../stadium/stadium-damage";
import { moodWords } from "../transfers/loan-agreements";
import { unrestMoodText } from "../transfers/unrest";
import { expectedMatchSquad, pickForMassage } from "./match-squad";
import { staffParticipantId } from "./staff-conversation";
import type { ClubStaff } from "./staff-member";
import { busyReason, matchTaskOpen, taskOffer, type StaffOffer } from "./staff-offers";
import { addDays, findNextLeagueMatch, gameDay, loadStaffTaskPlayers, type NextLeagueMatch } from "./staff-tasks";
import { capped, days, kc, lowerFirst, matchHead, upperFirst } from "./staff-text";
import { SITTING_MIN_MATCHES, loadU21Outlook } from "./u21-coach-report";
import { readyText, sittingText, weekText } from "./u21-coach-texts";
import { sessionsOf } from "./u21-coach-week";

const M = "staff-answers";
const MAX_NAMES = 6;
/** U váhy je u jména i docházka, víc jmen by na mobilu nešlo přečíst. */
const MAX_WEIGHT_NAMES = 4;
/** Kolika hráčům se pod odpovědí nabídne práce, víc tlačítek by na mobilu zabralo půl telefonu. */
const MAX_PLAYER_OFFERS = 2;
/** Péče o zraněného na pár dní nestojí za peníze. */
const CARE_FROM_DAYS = 4;
/** Vybavení pod touhle hranicí dosluhuje. */
const WORN_BELOW = 40;
/** Pod touhle náladou o hráči psycholog mluví. */
const LOW_MOOD = 40;
const PROGRESS_DAYS = 14;
const YOUTH_PROGRESS_DAYS = 28;

export interface StaffAnswer { text: string; offers: StaffOffer[] }
/** `offerNote`: věta k tlačítku úkolu. Bez tlačítka (oddech, jiná práce) se nepíše, slibovala by něco, co nebude. */
type TopicAnswer = StaffAnswer & { offerNote?: string };

interface Context {
  db: D1Database;
  staff: ClubStaff;
  today: string;
  next: NextLeagueMatch | null;
  /** Hráči áčka i U21, U21 poslední. */
  players: StaffTaskPlayer[];
}

/** Plán má smysl jen u toho, kdo na trénink chodí a teď může. */
const trains = (p: StaffTaskPlayer): boolean => !p.injuryDays && !skipsTraining(p.attendance);
const attendanceText = (a: TrainingAttendance): string => `na tréninku ${a.attended}krát z ${a.total}`;
const joined = (...parts: Array<string | null | false>): string => parts.filter(Boolean).join(", ");
const listed = (names: readonly string[]): string => capped(names, MAX_NAMES);

/** Kolik bodů dovedností hráči za období přibylo. Letní dospívání se nepočítá, to není práce trenéra. */
async function loadProgress(c: Context, period: number): Promise<Map<string, number>> {
  const rows = await c.db.prepare(
    `SELECT l.player_id AS id, SUM(l.change) AS total FROM training_log l JOIN teams t ON t.id = l.team_id
      WHERE (t.id = ?1 OR t.parent_team_id = ?1) AND l.training_type != 'dospivani' AND substr(l.game_date, 1, 10) > ?2 GROUP BY l.player_id`,
  ).bind(c.staff.teamId, addDays(c.today, -period)).all<{ id: string; total: number }>();
  return new Map(rows.results.map((r) => [r.id, r.total]));
}

const byProgress = (gained: ReadonlyMap<string, number>) => (a: StaffTaskPlayer, b: StaffTaskPlayer) => (gained.get(b.id) ?? 0) - (gained.get(a.id) ?? 0);

async function matchOffer(c: Context, type: Parameters<typeof taskOffer>[0], label: string, text: string): Promise<StaffOffer[]> {
  return (await matchTaskOpen(c.db, c.staff, type, c.next)) ? [taskOffer(type, label, text)] : [];
}

// ─── Zdraví a kondice ───────────────────────────────────────────────────────

const injuryText = (p: StaffTaskPlayer): string => `${lowerFirst(p.injuryName ?? "zranění")}, ještě asi ${days(p.injuryDays ?? 1)}`;

async function injured(c: Context): Promise<StaffAnswer> {
  const out = c.players.filter((p) => p.injuryDays).sort((a, b) => b.injuryDays! - a.injuryDays!);
  const care = out.filter((p) => p.injuryDays! >= CARE_FROM_DAYS).slice(0, MAX_PLAYER_OFFERS)
    .map((p) => taskOffer("doctor_injury_care", `Péče: ${p.name}`, `Věnuj se prosím týden jednomu zraněnému: ${p.name}.`, p));
  return {
    text: out.length === 0 ? "Všichni jsou zdraví, trenére. Nikoho teď neléčím."
      : `${out.length === 1 ? "Zraněný je" : "Zranění jsou"}: ${listed(out.map((p) => `${p.name} (${injuryText(p)})`))}.`,
    offers: [...care, ...await matchOffer(c, "doctor_checkup", "Udělej prohlídku", "Udělej prosím před zápasem prohlídku.")],
  };
}

async function tired(c: Context): Promise<TopicAnswer> {
  if (!c.next) return { text: "Žádný ligový zápas teď před sebou nemáme, trenére. Kluci můžou v klidu odpočívat.", offers: [] };
  const picked = pickForMassage(await expectedMatchSquad(c.db, c.staff.teamId, c.next.id, c.today), STAFF_TASK_DEFS.massage_prep.maxPlayers ?? 5);
  const head = matchHead(c.next.day, c.today, `${c.next.homeName} : ${c.next.awayName}`);
  if (picked.length === 0) return { text: `${head}\nVšichni, kdo mají hrát, jsou odpočatí. Masáž teď nikdo nepotřebuje.`, offers: [] };
  const later = c.next.day > c.today;
  return {
    text: `${head}\nZ těch, kdo mají hrát, ještě nejsou na sto procent: ${picked.map((p) => `${p.name} (${p.condition} %)`).join(", ")}.${later ? "\nDo zápasu si ještě odpočinou." : ""}`,
    offerNote: later ? "Když mi masáž zadáte, vezmu si ráno ty, kdo budou nejunavenější." : undefined,
    offers: await matchOffer(c, "massage_prep", "Promasíruj je", "Promasíruj prosím před zápasem ty nejunavenější."),
  };
}

const kilos = (p: StaffTaskPlayer): number => Math.max(1, Math.round(Math.abs(p.weightExcess ?? 0)));
const isHeavy = (p: StaffTaskPlayer): boolean => p.weightCategory === "over" || p.weightCategory === "obese";

async function weight(c: Context): Promise<StaffAnswer> {
  const byKilos = (a: StaffTaskPlayer, b: StaffTaskPlayer) => kilos(b) - kilos(a);
  const over = c.players.filter(isHeavy).sort(byKilos);
  const under = c.players.filter((p) => p.weightCategory === "under").sort(byKilos);
  if (over.length + under.length === 0) return { text: "S váhou jsou na tom všichni dobře, trenére. Nikdo nemusí hubnout ani nabírat.", offers: [] };
  const line = (label: string, players: StaffTaskPlayer[], unit: (p: StaffTaskPlayer) => string) => (players.length === 0 ? null
    : `${label}: ${capped(players.map((p) => `${p.name} (${joined(unit(p), p.attendance && attendanceText(p.attendance))})`), MAX_WEIGHT_NAMES)}.`);
  const lines = [
    line(over.length === 1 ? "Nadváhu má" : "Nadváhu mají", over, (p) => `${kilos(p)} kg navíc`),
    line(under.length === 1 ? "Podváhu má" : "Podváhu mají", under, (p) => `${kilos(p)} kg chybí`),
    [...over, ...under].some((p) => skipsTraining(p.attendance)) && "Kdo na trénink nechodí, tomu plán nepomůže.",
  ];
  const heavy = over.filter(trains).slice(0, under.some(trains) ? 1 : MAX_PLAYER_OFFERS);
  return {
    text: lines.filter(Boolean).join("\n"),
    offers: [
      ...heavy.map((p) => taskOffer("weight_plan", `Hubnutí: ${p.name}`, `Naplánuj prosím na 14 dní hubnutí. Hráč: ${p.name}.`, p)),
      ...under.filter(trains).slice(0, MAX_PLAYER_OFFERS - heavy.length)
        .map((p) => taskOffer("weight_gain", `Nabírání: ${p.name}`, `Naplánuj prosím na 14 dní nabírání. Hráč: ${p.name}.`, p)),
    ],
  };
}

// ─── Trénink ─────────────────────────────────────────────────────────────────

async function progress(c: Context): Promise<StaffAnswer> {
  const gained = await loadProgress(c, PROGRESS_DAYS);
  const senior = c.players.filter((p) => !p.isU21).sort(byProgress(gained));
  const better = senior.filter((p) => (gained.get(p.id) ?? 0) > 0);
  const stuck = senior.filter((p) => (gained.get(p.id) ?? 0) <= 0);
  const lines = [
    better.length > 0 ? `Za poslední dva týdny se nejvíc zlepšili: ${better.slice(0, 5).map((p) => `${p.name} (+${gained.get(p.id)})`).join(", ")}.`
      : "Za poslední dva týdny se na tréninku nikdo nezlepšil.",
    better.length > 0 && stuck.length > 0 && `Nepohnuli se: ${capped(stuck.map((p) => p.name), 5)}.`,
  ];
  return {
    text: lines.filter(Boolean).join("\n"),
    offers: await matchOffer(c, "set_piece_drill", "Nacvič standardky", "Nacvič prosím s klukama do zápasu standardky."),
  };
}

async function youth(c: Context): Promise<StaffAnswer> {
  const young = c.players.filter((p) => p.age <= YOUTH_PLAN_AGE_MAX);
  if (young.length === 0) return { text: `Nikoho do ${YOUTH_PLAN_AGE_MAX} let teď v klubu nemáme, trenére.`, offers: [] };
  const gained = await loadProgress(c, YOUTH_PROGRESS_DAYS);
  const sorted = [...young].sort(byProgress(gained));
  const better = sorted.filter((p) => (gained.get(p.id) ?? 0) > 0);
  const stuck = sorted.filter((p) => (gained.get(p.id) ?? 0) <= 0);
  const lines = [
    better.length > 0 ? `Za poslední čtyři týdny nejvíc rostou: ${better.slice(0, 5).map((p) => `${p.name} (${p.age} let, +${gained.get(p.id)})`).join(", ")}.`
      : "Za poslední čtyři týdny se z mladých nikdo nezlepšil.",
    stuck.length > 0 && `Stojí: ${capped(stuck.map((p) => p.name), 5)}.`,
  ];
  return {
    text: lines.filter(Boolean).join("\n"),
    offers: sorted.filter(trains).slice(0, MAX_PLAYER_OFFERS)
      .map((p) => taskOffer("youth_plan", `Plán: ${p.name}`, `Připrav prosím individuální plán na 14 dní. Hráč: ${p.name}.`, p)),
  };
}

const keeperText = (p: StaffTaskPlayer, gained: number): string =>
  `${p.name} (${joined(p.rating !== null && `hodnocení ${p.rating}`, gained > 0 ? `za měsíc +${gained}` : "za měsíc beze změny", p.attendance && attendanceText(p.attendance), p.injuryDays ? "zraněný" : null)})`;

async function keepers(c: Context): Promise<StaffAnswer> {
  const goalkeepers = c.players.filter((p) => p.position === "GK").sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
  if (goalkeepers.length === 0) return { text: "Žádného brankáře v klubu nemáme, trenére. To je potřeba vyřešit.", offers: [] };
  const gained = await loadProgress(c, YOUTH_PROGRESS_DAYS);
  return {
    text: `${goalkeepers.length === 1 ? "Brankáře máme jednoho" : "Brankáři"}: ${listed(goalkeepers.map((p) => keeperText(p, gained.get(p.id) ?? 0)))}.`,
    offers: goalkeepers.filter(trains).slice(0, MAX_PLAYER_OFFERS)
      .map((p) => taskOffer("gk_plan", `Trénink: ${p.name}`, `Vezmi si prosím na 14 dní zvlášť jednoho brankáře: ${p.name}.`, p)),
  };
}

// ─── Hlava ───────────────────────────────────────────────────────────────────

const sessionOffers = (players: StaffTaskPlayer[]): StaffOffer[] => players.filter((p) => !p.psychAgainFrom).slice(0, MAX_PLAYER_OFFERS)
  .map((p) => taskOffer("psych_session", `Sezení: ${p.name}`, `Věnuj se prosím týden jednomu hráči: ${p.name}.`, p));

async function mood(c: Context): Promise<StaffAnswer> {
  const low = c.players.filter((p) => (p.morale ?? 50) < LOW_MOOD).sort((a, b) => a.morale! - b.morale!);
  return {
    text: low.length === 0 ? "Nálada je dobrá, trenére. Nikdo z kluků mi teď starosti nedělá."
      : `Nejhůř ${low.length === 1 ? "je na tom" : "jsou na tom"}: ${listed(low.map((p) => `${p.name} (${lowerFirst(moodWords(p.morale))})`))}.`,
    offers: sessionOffers(low),
  };
}

async function leaving(c: Context): Promise<StaffAnswer> {
  const unhappy = c.players.filter((p) => (p.unrest ?? 0) > 0).sort((a, b) => b.unrest! - a.unrest!);
  return {
    text: unhappy.length === 0 ? "Pryč teď nikdo nechce, trenére."
      : `O odchodu mluví: ${listed(unhappy.map((p) => `${p.name} (${lowerFirst(unrestMoodText(p.unrest!))})`))}.`,
    offers: sessionOffers(unhappy),
  };
}

// ─── Hřiště, bufet, fanoušci ─────────────────────────────────────────────────

async function pitch(c: Context): Promise<StaffAnswer> {
  const stadium = await c.db.prepare("SELECT pitch_condition FROM stadiums WHERE team_id = ?").bind(c.staff.teamId).first<{ pitch_condition: number }>();
  if (!stadium) return { text: "O trávníku teď nic zapsaného nemám, trenére.", offers: [] };
  const lines = [`Trávník je na ${Math.round(stadium.pitch_condition)} %.`];
  if (c.next) lines.push(c.next.isHome ? matchHead(c.next.day, c.today, `doma, soupeř ${c.next.awayName}`) : "Příští zápas hrajeme venku, trávník si odpočine.");
  return {
    text: lines.join("\n"),
    offers: stadium.pitch_condition < 100 ? await matchOffer(c, "pitch_prep", "Připrav trávník", "Připrav prosím na zápas trávník.") : [],
  };
}

async function broken(c: Context): Promise<StaffAnswer> {
  const [damage, equipment] = await Promise.all([
    loadDamage(c.db, c.staff.teamId),
    c.db.prepare("SELECT * FROM equipment WHERE team_id = ?").bind(c.staff.teamId).first<Record<string, number | null>>(),
  ]);
  const worn = CATEGORIES.map((key) => ({ key, level: equipment?.[key] ?? 0, condition: Math.round(equipment?.[`${key}_condition`] ?? 100) }))
    .filter((e) => e.level > 0 && e.condition < WORN_BELOW).sort((a, b) => a.condition - b.condition);
  const lines = [
    damage.length > 0 ? `Na opravu čeká: ${listed(damage.map((d) => `${d.label} (${kc(d.repair_cost)})`))}.` : "Na stadionu nic rozbitého není.",
    worn.length > 0 ? `Z vybavení dosluhuje: ${listed(worn.map((e) => `${CATEGORY_LABELS[e.key] ?? e.key} (${e.condition} %)`))}.` : "Vybavení drží.",
  ];
  return { text: lines.join("\n"), offers: [] };
}

async function stock(c: Context): Promise<StaffAnswer> {
  const [stadium, rows, sales] = await Promise.all([
    c.db.prepare("SELECT refreshments, concession_mode FROM stadiums WHERE team_id = ?").bind(c.staff.teamId).first<{ refreshments: number | null; concession_mode: string | null }>(),
    loadConcessionStock(c.db, c.staff.teamId),
    c.db.prepare("SELECT product_key, sold_count, stockout FROM concession_match_sales WHERE team_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 12")
      .bind(c.staff.teamId).all<{ product_key: string; sold_count: number; stockout: number }>(),
  ]);
  const grill = await matchOffer(c, "bar_program", "Udělej grilovačku", "Udělej prosím po zápase grilovačku.");
  if ((stadium?.refreshments ?? 0) < 1) return { text: "Občerstvení na stadionu zatím nemáme, trenére.", offers: [] };
  if (stadium?.concession_mode !== "self") return { text: "Bufet máme pronajatý, trenére. O zboží se stará nájemce.", offers: grill };
  const offered = rows.filter((r) => r.qualityLevel > 0).map((r) => {
    const last = sales.results.find((s) => s.product_key === r.key);
    const left = sellableStock(r);
    return { label: CONCESSION_CATALOG[r.key].label, left, last, short: last !== undefined && (left < last.sold_count || (last.stockout === 1 && left <= last.sold_count)) };
  });
  if (offered.length === 0) return { text: "Teď nic neprodáváme, trenére. Sortiment se vybírá na stránce Fanoušci.", offers: grill };
  const gone = offered.filter((o) => o.left === 0);
  const short = offered.filter((o) => o.left > 0 && o.short);
  const fine = offered.filter((o) => o.left > 0 && !o.short);
  const lines = [
    gone.length > 0 && `Došlo: ${gone.map((o) => o.label).join(", ")}.`,
    short.length > 0 && `Na příští domácí zápas nemusí stačit: ${short.map((o) => `${o.label} (${o.left} ks${o.last ? `, minule se prodalo ${o.last.sold_count}` : ""})`).join(", ")}.`,
    fine.length > 0 && `${gone.length + short.length > 0 ? "Zbytek vystačí" : "Zásoby zatím vystačí"}: ${fine.map((o) => `${o.label} (${o.left} ks)`).join(", ")}.`,
  ];
  return { text: lines.filter(Boolean).join("\n"), offers: grill };
}

async function fans(c: Context): Promise<StaffAnswer> {
  const row = await c.db.prepare("SELECT satisfaction, last_match_delta, last_match_reasons FROM fans WHERE team_id = ?")
    .bind(c.staff.teamId).first<{ satisfaction: number; last_match_delta: number; last_match_reasons: string | null }>();
  if (!row) return { text: "O náladě fanoušků zatím nic nevím, trenére. Uvidíme po prvním zápase.", offers: [] };
  let reasons: string[] = [];
  try {
    reasons = row.last_match_reasons ? JSON.parse(row.last_match_reasons) as string[] : [];
  } catch (e) {
    logger.warn({ module: M, teamId: c.staff.teamId }, "důvody spokojenosti fanoušků", e);
  }
  const change = row.last_match_delta === 0 ? "po posledním zápase se nezměnila" : `po posledním zápase se ${row.last_match_delta > 0 ? "zvedla" : "propadla"} o ${Math.abs(row.last_match_delta)}`;
  const why = reasons.length > 0 ? ` Proč: ${reasons.map((r) => lowerFirst(r.replace(/^Došlo /, "V bufetu došlo: "))).join(", ")}.` : "";
  return {
    text: `Spokojenost fanoušků je ${Math.round(row.satisfaction)} ze 100 a ${change}.${why}`,
    offers: await matchOffer(c, "fan_choreo", "Připrav choreo", "Připrav prosím na zápas choreo a svolej lidi."),
  };
}

// ─── Peníze ──────────────────────────────────────────────────────────────────

async function week(c: Context): Promise<StaffAnswer> {
  const [rows, team] = await Promise.all([
    c.db.prepare(
      `SELECT type, SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END) AS income, SUM(CASE WHEN amount < 0 THEN -amount ELSE 0 END) AS expense
         FROM transactions WHERE team_id = ? AND substr(game_date, 1, 10) > ? GROUP BY type`,
    ).bind(c.staff.teamId, addDays(c.today, -7)).all<{ type: string; income: number; expense: number }>(),
    c.db.prepare("SELECT budget FROM teams WHERE id = ?").bind(c.staff.teamId).first<{ budget: number }>(),
  ]);
  const inBox = `V pokladně je ${kc(team?.budget ?? 0)}.`;
  const income = rows.results.reduce((sum, r) => sum + r.income, 0);
  const expense = rows.results.reduce((sum, r) => sum + r.expense, 0);
  if (income + expense === 0) return { text: `Za posledních 7 dní se v pokladně nic nehnulo.\n${inBox}`, offers: [] };
  const top = (key: "income" | "expense") => rows.results.filter((r) => r[key] > 0).sort((a, b) => b[key] - a[key]).slice(0, 3)
    .map((r) => `${lowerFirst((TXN_LABELS[r.type] ?? "Ostatní").replace(/, (?:příjem|platba|přijatá)$/, ""))} (${kc(r[key])})`).join(", ");
  const balance = income - expense;
  const lines = [
    `Za posledních 7 dní přišlo ${kc(income)} a odešlo ${kc(expense)}, ${balance === 0 ? "vyšlo to nastejno" : `jsme ${kc(Math.abs(balance))} v ${balance > 0 ? "plusu" : "minusu"}`}.`,
    income > 0 && `Nejvíc přineslo: ${top("income")}.`,
    expense > 0 && `Nejvíc stálo: ${top("expense")}.`,
    inBox,
  ];
  return { text: lines.filter(Boolean).join("\n"), offers: [] };
}

const SPONSOR_KIND: Record<string, string> = { main: "hlavní sponzor", stadium: "název stadionu", banner: "banner" };

async function sponsors(c: Context): Promise<StaffAnswer> {
  const rows = await c.db.prepare(
    `SELECT sponsor_name, category FROM sponsor_contracts WHERE team_id = ? AND status = 'active' AND seasons_remaining <= 1
      ORDER BY CASE category WHEN 'main' THEN 0 WHEN 'stadium' THEN 1 ELSE 2 END, monthly_amount DESC`,
  ).bind(c.staff.teamId).all<{ sponsor_name: string; category: string }>();
  return {
    text: rows.results.length === 0 ? "Po téhle sezóně nikomu ze sponzorů smlouva nekončí, trenére."
      : `Po sezóně končí smlouva: ${listed(rows.results.map((r) => `${r.sponsor_name} (${SPONSOR_KIND[r.category] ?? "sponzor"})`))}.`,
    offers: [taskOffer("sponsor_care", "Obejdi firmy", "Obejdi prosím sponzory a firmy v okrese.")],
  };
}

// ─── Skaut ───────────────────────────────────────────────────────────────────

const weeksLeft = (n: number): string => (n <= 1 ? "zbývá poslední týden" : `${n < 5 ? "zbývají" : "zbývá"} ${n} ${n < 5 ? "týdny" : "týdnů"}`);

async function assignmentText(c: Context, a: AssignmentRow): Promise<string> {
  const nameOf = async (sql: string, id: string | null | undefined) => (id ? (await c.db.prepare(sql).bind(id).first<{ name: string }>())?.name : null) ?? null;
  if (a.assignment_type === "player") return `Sleduju hráče: ${await nameOf("SELECT first_name || ' ' || last_name AS name FROM players WHERE id = ?", a.target_player_id) ?? "jméno mám v zadání"}.`;
  if (a.assignment_type === "match") return `Chystám rozbor soupeře: ${await nameOf("SELECT name FROM teams WHERE id = ?", a.target_team_id) ?? "ligový tým"}.`;
  const positions = assignmentPositions(a)?.map((p) => lowerFirst(SCOUT_POSITION_LABELS[p as ScoutPosition] ?? p)).join(", ") ?? "kdokoli";
  const where = a.assignment_type === "league" ? "Objíždím zápasy naší ligy" : a.assignment_type === "u21_league" ? "Objíždím zápasy U21 ligy" : `Hledám hráče do ${a.radius_km} km od nás`;
  const who = a.assignment_type === "area" || !a.assignment_type ? `${positions}, ${a.age_min} až ${a.age_max} let` : positions;
  return `${where} (${who}). ${upperFirst(weeksLeft(a.weeks_total - a.weeks_worked))}, odeslaná hlášení: ${a.reports_sent}.`;
}

async function assignment(c: Context): Promise<StaffAnswer> {
  const mine = (await loadActiveAssignments(c.db, c.staff.teamId)).filter((a) => a.staff_id === c.staff.id);
  if (mine.length === 0) return { text: "Teď žádný úkol nemám, trenére. Dokud ho nedostanu, rozhlížím se po okrese, a když narazím na někoho pro nás, v pondělí dám vědět.", offers: [] };
  return { text: (await Promise.all(mine.slice(0, 4).map((a) => assignmentText(c, a)))).join("\n"), offers: [] };
}

// ─── Trenér U21 ──────────────────────────────────────────────────────────────

/** Kolikrát už trenér psal. Podle toho se znění odpovědí střídají a dvakrát po sobě nejsou stejná. */
async function messagesSent(c: Context): Promise<number> {
  const row = await c.db.prepare(
    "SELECT COUNT(*) AS n FROM messages m JOIN conversations v ON v.id = m.conversation_id WHERE v.team_id = ?1 AND v.participant_id = ?2 AND m.sender_id = ?2",
  ).bind(c.staff.teamId, staffParticipantId(c.staff.id)).first<{ n: number }>();
  return row?.n ?? 0;
}

async function u21Week(c: Context): Promise<StaffAnswer> {
  const u21TeamId = await loadU21TeamId(c.db, c.staff.teamId);
  const sessions = u21TeamId ? sessionsOf(await loadU21TrainingWeek(c.db, u21TeamId, c.today)) : [];
  return { text: weekText({ today: c.today, sessions, pick: await messagesSent(c) }), offers: [] };
}

async function u21Ready(c: Context): Promise<StaffAnswer> {
  return { text: readyText(await loadU21Outlook(c.db, c.staff.teamId, c.today), await messagesSent(c)), offers: [] };
}

async function u21Sitting(c: Context): Promise<StaffAnswer> {
  return { text: sittingText(await loadU21Outlook(c.db, c.staff.teamId, c.today), SITTING_MIN_MATCHES, await messagesSent(c)), offers: [] };
}

// ─── Rozcestník ──────────────────────────────────────────────────────────────

const ANSWERS: Record<string, (c: Context) => Promise<TopicAnswer>> = {
  injured, tired, weight, progress, youth, keepers, mood, leaving, pitch, broken, stock, fans, week, sponsors, assignment,
  u21_ready: u21Ready, u21_sitting: u21Sitting, u21_week: u21Week,
};

async function loadContext(db: D1Database, staff: ClubStaff): Promise<Context> {
  const team = await db.prepare("SELECT game_date FROM teams WHERE id = ?").bind(staff.teamId).first<{ game_date: string | null }>();
  const today = gameDay(team?.game_date ?? new Date().toISOString());
  const next = await findNextLeagueMatch(db, staff.teamId, today);
  return { db, staff, today, next, players: await loadStaffTaskPlayers(db, staff.teamId, today, null) };
}

/** Odpověď na téma role (staff-topics.ts). Kdo další úkol vzít nemůže, místo tlačítek řekne proč. */
export async function answerTopic(db: D1Database, staff: ClubStaff, topic: string): Promise<StaffAnswer> {
  const c = await loadContext(db, staff);
  const { offerNote, ...answer } = await ANSWERS[topic](c);
  if (answer.offers.length === 0) return answer;
  const busy = await busyReason(db, staff, c.today);
  const note = busy ?? offerNote;
  return { text: note ? `${answer.text}\n${note}` : answer.text, offers: busy ? [] : answer.offers };
}

/** Role, kterých se jde zeptat na konkrétního hráče. */
const PLAYER_LINES: Partial<Record<ClubStaff["role"], (p: StaffTaskPlayer, gained: number) => string>> = {
  lekar: (p) => (p.injuryDays ? injuryText(p) : "je zdravý"),
  maser: (p) => joined(p.condition !== null && `kondice ${p.condition} %`, p.injuryDays ? "teď je zraněný" : null) || "o kondici nic zapsaného nemám",
  kondicni_trener: (p) => joined(
    p.weight === null ? "váhu zapsanou nemám" : `váží ${Math.round(p.weight)} kg`,
    isHeavy(p) ? `to je ${kilos(p)} kg navíc` : p.weightCategory === "under" ? `${kilos(p)} kg mu chybí` : p.weight !== null && "váha je v pořádku",
    p.attendance && attendanceText(p.attendance),
  ),
  asistent: (p, gained) => joined(gained > 0 ? `za poslední dva týdny +${gained}` : "za poslední dva týdny se nepohnul", p.attendance && attendanceText(p.attendance)),
  trener_mladeze: (p, gained) => (p.age > YOUTH_PLAN_AGE_MAX ? `je mu ${p.age}, na starosti mám jen hráče do ${YOUTH_PLAN_AGE_MAX} let`
    : joined(`${p.age} let`, gained > 0 ? `za poslední čtyři týdny +${gained}` : "za poslední čtyři týdny se nepohnul", p.attendance && attendanceText(p.attendance))),
  trener_brankaru: (p, gained) => (p.position !== "GK" ? "není brankář, toho na starosti nemám"
    : joined(p.rating !== null && `hodnocení ${p.rating}`, gained > 0 ? `za měsíc +${gained}` : "za měsíc beze změny", p.attendance && attendanceText(p.attendance))),
  psycholog: (p) => joined(lowerFirst(moodWords(p.morale)), (p.unrest ?? 0) > 0 && `o odchodu: ${lowerFirst(unrestMoodText(p.unrest!))}`),
};

export const knowsPlayers = (role: ClubStaff["role"]): boolean => PLAYER_LINES[role] !== undefined;

/** Co zaměstnanec ví o hráčích, na které se trenér zeptal jménem. */
export async function answerAboutPlayers(db: D1Database, staff: ClubStaff, asked: readonly Addressable[]): Promise<string> {
  const describe = PLAYER_LINES[staff.role];
  const c = await loadContext(db, staff);
  const gained = ["asistent", "trener_mladeze", "trener_brankaru"].includes(staff.role)
    ? await loadProgress(c, staff.role === "asistent" ? PROGRESS_DAYS : YOUTH_PROGRESS_DAYS) : new Map<string, number>();
  return asked.flatMap((a) => {
    const p = c.players.find((x) => x.id === a.id);
    return p && describe ? [`${p.name}: ${describe(p, gained.get(p.id) ?? 0)}.`] : [];
  }).join("\n");
}
