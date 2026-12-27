/**
 * O zlatého kapra: skauti, které si klub vzal s sebou. 500 Kč za skauta a hrací den, strhává se
 * až po odvedené práci. Buď hledají hráče (po hracím dni nejvýš jeden tip), nebo ráno
 * řeknou, co zahrají dnešní soupeři. Slabý skaut se plete a přizná, jak moc si je jistý.
 */

import { createRng } from "../generators/rng";
import { logger } from "../lib/logger";
import { potentialRange, rangeMid, ratingRange, scoutQuality, type Range } from "../scouting/fog";
import { GAME_PLAYER_ID_SQL, type ScoutReportPlayerData } from "../scouting/game-player-report";
import { reportCons, reportPros, type ReportSubject } from "../scouting/report-text";
import {
  distanceFromClub, lineupBar, pickReported, postLabel, POTENTIAL_MAX_AGE, PROMISING_SEASONS, SCOUT_MISSION_COST, SCOUT_REPORT_TTL_DAYS,
  scoutEffectiveness, sendScoutSms,
} from "../scouting/scout-work";
import { projectRating } from "../scouting/youth-growth";
import { atTime, finalDay, turnOf } from "./calendar";
import { HALL_STYLES, playMatch, type HallStyle, type HallTeam } from "./engine";
import { buildTeam, NO_DAY, type StoredSetup } from "./play";
import { CARP_TITLE, isAiClub, loadEntrants, M, payOnce, seedOf, type CarpMatchRow, type CarpRow } from "./store";

export type ScoutTask = "players" | "opponent";
/** Pod touto náladou je hráč v klubu nespokojený a dá se získat snáz. */
const UNHAPPY_MORALE = 35;
/** Starší hráče skaut nenabízí, stejně jako u klubů mimo hru. */
const TIP_AGE_MAX = 35;

interface CarpScout {
  carp_id: string; team_id: string; staff_id: string; task: ScoutTask; days_worked: number; last_work_day: string | null; briefed_kickoff: string | null;
  first_name: string; last_name: string; gender: string | null; judgement: number; communication: number;
}

/** Skauti klubů, které se na turnaj opravdu dostaly (náhradníkům se nic nestrhává). */
async function loadCarpScouts(db: D1Database, carpId: string, task: ScoutTask): Promise<CarpScout[]> {
  const rows = await db.prepare(
    `SELECT s.*, m.first_name, m.last_name, m.gender, m.judgement, m.communication
       FROM golden_carp_scouts s JOIN staff_members m ON m.id = s.staff_id AND m.team_id = s.team_id AND m.role = 'skaut'
       JOIN golden_carp_entries e ON e.carp_id = s.carp_id AND e.team_id = s.team_id AND e.group_code IS NOT NULL
      WHERE s.carp_id = ? AND s.task = ? ORDER BY s.team_id, s.created_at, s.staff_id`,
  ).bind(carpId, task).all<CarpScout>();
  return rows.results;
}

const senderOf = (s: CarpScout) => `${s.first_name} ${s.last_name}`;

/** Skautka píše o sobě v ženském rodě: „{Okoukl|Okoukla} jsem“. */
export function inOwnGender(text: string, gender: string | null): string {
  return text.replace(/\{([^|{}]*)\|([^|{}]*)\}/g, (_, male: string, female: string) => (gender === "f" ? female : male));
}
const tell = (db: D1Database, s: CarpScout, body: string, reportId?: string) => sendScoutSms(db, s.team_id, { id: s.staff_id, name: senderOf(s) }, inOwnGender(body, s.gender), reportId);

/** Má klub na dnešek? Bez peněz skaut zůstane doma a řekne to jednou za den. */
async function canPay(db: D1Database, s: CarpScout): Promise<boolean> {
  const team = await db.prepare("SELECT budget FROM teams WHERE id = ?").bind(s.team_id).first<{ budget: number }>();
  return (team?.budget ?? 0) >= SCOUT_MISSION_COST;
}

const charge = (db: D1Database, carp: CarpRow, s: CarpScout, day: string) =>
  payOnce(db, s.team_id, "scout_travel", -SCOUT_MISSION_COST, `${CARP_TITLE}: skaut ${senderOf(s)}`, `${carp.id}-scout-${s.staff_id}-${day}`, day);

// ─── Okukovat soupeře ───────────────────────────────────────────────────────

const STYLE_LABELS: Record<HallStyle, string> = { passing: "klepanou", counter: "zalezlý tým a brejky", press: "nátlak po celém hřišti" };

const averageLegs = (four: HallTeam["fours"][number]) => four.reduce((sum, p) => sum + p.legs, 0) / Math.max(1, four.length);

/** Jak často má skaut pravdu: slabý (5) v 65 %, průměrný (13) v 81 %, špičkový (20) v 95 %. */
export function scoutHitChance(eff: number): number {
  return 0.55 + 0.4 * scoutQuality(eff);
}

/** Co čekat od příštího soupeře. `team` null = klub nedal dohromady tým, `when` je třeba „zítra ve 12:00“. */
export function opponentBriefing(name: string, team: HallTeam | null, when: string, eff: number, seed: string): string {
  const rng = createRng(seedOf(`${seed}:briefing`));
  const hit = scoutHitChance(eff);
  const intro = `👀 {Okoukl|Okoukla} jsem soupeře, ${when} hrajete proti týmu ${name}.`;
  if (!team) return `${intro} Zatím nemají dost hráčů.`;
  const style = rng.random() < hit ? team.plan.style : rng.pick(HALL_STYLES.filter((s) => s !== team.plan.style));
  const tired = team.fours.map((four, i) => ({ i, legs: averageLegs(four), size: four.length })).filter((f) => f.size > 0).sort((a, b) => a.legs - b.legs);
  const gap = tired[tired.length - 1].legs - tired[0].legs;
  const seen = rng.random() < hit || tired.length < 2 ? tired[0] : rng.pick(tired.slice(1));
  const legs = gap < 4 ? "Všechny čtveřice má na tom s nohama podobně." : `Nejmíň sil má jeho ${["první", "druhá", "třetí"][seen.i]} čtveřice.`;
  const sure = hit >= 0.85 ? "{Dal|Dala} bych za to ruku do ohně." : hit >= 0.75 ? "Jsem si tím dost {jistý|jistá}." : "Je to spíš tip, ruku do ohně za to nedám.";
  return `${intro} Čekej ${STYLE_LABELS[style]}. ${legs} ${sure}`;
}

/** Rozbor soupeřů pro nejbližší výkop. O poledním zápase chodí večer předem, o večerním hned po poledním. */
export async function briefOpponents(db: D1Database, carp: CarpRow, matches: CarpMatchRow[], today: string): Promise<number> {
  if (matches.length === 0) return 0;
  const { play_day: day, kickoff_at: kickoff } = matches[0];
  const when = `${day === today ? "dnes" : "zítra"} ${atTime(kickoff)}`;
  const scouts = (await loadCarpScouts(db, carp.id, "opponent")).filter((s) => s.briefed_kickoff !== kickoff);
  if (scouts.length === 0) return 0;
  const entrants = new Map((await loadEntrants(db, carp.id)).map((e) => [e.team_id, e]));
  let sent = 0;
  for (const s of scouts) {
    const match = matches.find((m) => m.home_team_id === s.team_id || m.away_team_id === s.team_id);
    const opponent = match && entrants.get(match.home_team_id === s.team_id ? match.away_team_id : match.home_team_id);
    if (!opponent) continue;
    try {
      const claimed = await db.prepare(
        "UPDATE golden_carp_scouts SET briefed_kickoff = ? WHERE carp_id = ? AND staff_id = ? AND (briefed_kickoff IS NULL OR briefed_kickoff != ?)",
      ).bind(kickoff, carp.id, s.staff_id, kickoff).run();
      if (!claimed.meta.changes) continue;
      const alreadyPaid = s.last_work_day === day;
      if (!alreadyPaid && !(await canPay(db, s))) {
        if (turnOf(match) === 1) await tell(db, s, `⛽ Na ${day === today ? "dnešek" : "zítřek"} v klubu nejsou peníze, takže soupeře okukovat nepojedu.`);
        continue;
      }
      const built = await buildTeam(db, carp, opponent, match.venue, NO_DAY, turnOf(match));
      await tell(db, s, opponentBriefing(opponent.name, built?.team ?? null, when, scoutEffectiveness(s), `${kickoff}:${s.staff_id}`));
      if (!alreadyPaid) {
        await charge(db, carp, s, day);
        await db.prepare("UPDATE golden_carp_scouts SET last_work_day = ?, days_worked = days_worked + 1 WHERE carp_id = ? AND staff_id = ?").bind(day, carp.id, s.staff_id).run();
      }
      sent++;
    } catch (e) {
      logger.error({ module: M, teamId: s.team_id }, `rozbor soupeřů, skaut ${s.staff_id}`, e);
    }
  }
  return sent;
}

// ─── Hledat hráče ───────────────────────────────────────────────────────────

interface TipRow {
  id: string; first_name: string; last_name: string; age: number; position: string; overall_rating: number; hidden_talent: number | null;
  skills: string | null; physical: string | null; skills_max: string | null; personality: string | null; avatar: string | null; morale: number | null; sulking: string | null;
  club_id: string; club_name: string; user_id: string | null; village_id: string | null; club_city: string | null; district: string | null; lat: number | null; lng: number | null;
  listed: number;
}

interface Tip { row: TipRow; rating: Range; potential: Range | null; estimate: number; later: number; reasons: string[] }

const parse = <T extends object>(raw: string | null): T => {
  if (!raw) return {} as T;
  try {
    return JSON.parse(raw) as T;
  } catch (e) {
    logger.warn({ module: M }, "nečitelná data hráče pro skauta", e);
    return {} as T;
  }
};

/** Kdo dnes v turnaji opravdu hrál, a kolik dal gólů. */
function playedToday(matches: CarpMatchRow[]): Map<string, number> {
  const goals = new Map<string, number>();
  for (const m of matches) {
    const setup = m.setup ? JSON.parse(m.setup) as StoredSetup : null;
    if (!setup || setup.forfeit) continue;
    const state = playMatch(setup);
    for (const side of ["home", "away"] as const) {
      for (const [id, minutes] of Object.entries(state[side].minutes)) if (minutes > 0) goals.set(id, goals.get(id) ?? 0);
    }
    for (const e of state.events) if ((e.type === "goal" || e.type === "empty_net") && e.playerId) goals.set(e.playerId, (goals.get(e.playerId) ?? 0) + 1);
  }
  return goals;
}

async function loadTipRows(db: D1Database, ids: string[]): Promise<TipRow[]> {
  const out: TipRow[] = [];
  // D1 snese nejvýš sto parametrů v dotazu.
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90);
    const rows = await db.prepare(
      `SELECT p.id, p.first_name, p.last_name, p.age, p.position, p.overall_rating, p.hidden_talent, p.skills, p.physical, p.skills_max, p.personality, p.avatar,
              json_extract(p.life_context, '$.morale') AS morale, json_extract(p.life_context, '$.leftOutSulk') AS sulking,
              COALESCE(t.parent_team_id, t.id) AS club_id, t.name AS club_name, t.user_id, t.village_id, v.name AS club_city, v.district, v.lat, v.lng,
              EXISTS (SELECT 1 FROM transfer_listings l WHERE l.player_id = p.id AND l.status = 'active') AS listed
         FROM players p JOIN teams t ON t.id = p.team_id LEFT JOIN villages v ON v.id = t.village_id
        WHERE p.id IN (${part.map(() => "?").join(",")}) AND (p.status IS NULL OR p.status = 'active') AND p.loan_from_team_id IS NULL`,
    ).bind(...part).all<TipRow>();
    out.push(...rows.results);
  }
  return out;
}

function tipOf(row: TipRow, eff: number, visits: number, seed: string): Tip {
  const caps = Object.fromEntries(Object.entries(parse<Record<string, unknown>>(row.skills_max)).map(([k, v]) => [
    k, typeof v === "number" ? { current: v, maxPotential: v } : v as { current: number; maxPotential: number },
  ]));
  const youth = { age: row.age, rating: row.overall_rating, position: row.position, talent: row.hidden_talent ?? 0, skillsMax: caps };
  const rating = ratingRange(row.overall_rating, eff, visits, `${seed}:${row.id}`);
  const estimate = rangeMid(rating);
  const growth = row.age <= POTENTIAL_MAX_AGE ? projectRating(youth, PROMISING_SEASONS) - row.overall_rating : 0;
  const reasons: string[] = [];
  if (row.listed) reasons.push("Je na přestupovém trhu.");
  else if (row.sulking || (row.morale ?? 50) <= UNHAPPY_MORALE) reasons.push("V klubu není spokojený, {slyšel|slyšela} jsem ho nadávat na chodbě.");
  else if (isAiClub(row)) reasons.push("Klub by o něm mohl jednat.");
  // Oba odhady se mýlí nezávisle; strop pod dnešním hodnocením by ale v SMS zněl jako nesmysl.
  const ceiling = row.age <= POTENTIAL_MAX_AGE ? potentialRange(youth, eff, visits, `${seed}:${row.id}`) : null;
  const potential = ceiling && { lo: Math.max(ceiling.lo, rating.lo), hi: Math.max(ceiling.hi, rating.hi) };
  return { row, rating, potential, estimate, later: estimate + growth, reasons };
}

/** Večer po posledním zápase dne: každý skaut nejvýš jeden tip. Nikdo vhodný = řekne to. */
export async function sendScoutTips(db: D1Database, carp: CarpRow, matches: CarpMatchRow[], day: string): Promise<number> {
  const today = matches.filter((m) => m.play_day === day);
  if (today.length === 0 || today.some((m) => m.status !== "done")) return 0;
  const scouts = (await loadCarpScouts(db, carp.id, "players")).filter((s) => s.last_work_day !== day);
  if (scouts.length === 0) return 0;
  const goals = playedToday(today);
  const rows = await loadTipRows(db, [...goals.keys()]);
  let sent = 0;
  for (const s of scouts) {
    try {
      const claimed = await db.prepare(
        "UPDATE golden_carp_scouts SET last_work_day = ? WHERE carp_id = ? AND staff_id = ? AND (last_work_day IS NULL OR last_work_day != ?)",
      ).bind(day, carp.id, s.staff_id, day).run();
      if (!claimed.meta.changes) continue;
      if (!(await canPay(db, s))) {
        await tell(db, s, "⛽ Na dnešek v klubu nejsou peníze, do haly jsem se {nedostal|nedostala}.");
        continue;
      }
      if (await sendTip(db, carp, s, rows, goals, day)) sent++;
      await charge(db, carp, s, day);
      await db.prepare("UPDATE golden_carp_scouts SET days_worked = days_worked + 1 WHERE carp_id = ? AND staff_id = ?").bind(carp.id, s.staff_id).run();
    } catch (e) {
      logger.error({ module: M, teamId: s.team_id }, `tip skauta ${s.staff_id} z turnaje`, e);
    }
  }
  return sent;
}

async function sendTip(db: D1Database, carp: CarpRow, s: CarpScout, rows: TipRow[], goals: Map<string, number>, day: string): Promise<boolean> {
  const eff = scoutEffectiveness(s);
  const visits = s.days_worked + 1;
  const [bar, reported] = await Promise.all([
    lineupBar(db, s.team_id),
    db.prepare(`SELECT ${GAME_PLAYER_ID_SQL} AS id FROM scout_reports WHERE team_id = ? AND status IN ('active','negotiating')`).bind(s.team_id).all<{ id: string | null }>(),
  ]);
  const known = new Set(reported.results.map((r) => r.id));
  const seed = `${carp.id}:${s.staff_id}`;
  const tips = rows.filter((r) => r.club_id !== s.team_id && r.age <= TIP_AGE_MAX && !known.has(r.id)).map((r) => tipOf(r, eff, visits, seed));
  const rng = createRng(seedOf(`${seed}:${day}`));
  // Nejdřív ti, které jde získat. Teprve když mezi nimi nikdo na sestavu nemá, bere kohokoli.
  const reach = (list: Tip[]) => pickReported(rng, list, (t) => t.later, bar);
  const best = reach(tips.filter((t) => t.reasons.length > 0)) ?? reach(tips);
  if (!best) {
    const next = day === finalDay(carp.first_day) ? "" : " Příště koukám dál.";
    await tell(db, s, `🐟 Dnes jsem v halách {viděl|viděla} všechny zápasy, ale nikoho, kdo by ti pomohl.${next}`);
    return false;
  }
  const p = best.row;
  const skills = parse<Record<string, number>>(p.skills);
  const personality = parse<Record<string, number>>(p.personality);
  const distanceKm = await distanceFromClub(db, s.team_id, p.lat, p.lng);
  const subject: ReportSubject = { position: p.position, age: p.age, skills, personality, distanceKm };
  const payload: ScoutReportPlayerData = {
    gamePlayerId: p.id, firstName: p.first_name, lastName: p.last_name, age: p.age, position: p.position, overallRating: p.overall_rating,
    hiddenTalent: p.hidden_talent ?? 0, skills, skillCaps: parse<NonNullable<ScoutReportPlayerData["skillCaps"]>>(p.skills_max), avatar: parse<Record<string, unknown>>(p.avatar),
    physical: parse<Record<string, unknown>>(p.physical), personality,
    fromTeam: p.club_name, fromCity: p.club_city ?? undefined, fromDistrict: p.district ?? undefined,
  };
  const reportId = `${carp.id}-tip-${s.staff_id}-${day}`;
  await db.prepare(
    `INSERT OR IGNORE INTO scout_reports (id, team_id, assignment_id, source, village_id, club_name, club_city, district, distance_km,
       player_data, first_name, last_name, age, position, rating_lo, rating_hi, potential_lo, potential_hi, visits, pros, cons, willingness, status, expires_at, created_game_date)
     VALUES (?, ?, NULL, 'village_club', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'active', ?, ?)`,
  ).bind(
    reportId, s.team_id, p.village_id, p.club_name, p.club_city, p.district, distanceKm, JSON.stringify(payload), p.first_name, p.last_name, p.age, p.position,
    best.rating.lo, best.rating.hi, best.potential?.lo ?? null, best.potential?.hi ?? null, visits,
    JSON.stringify(reportPros(subject)), JSON.stringify(reportCons(subject)), new Date(Date.parse(`${day}T18:00:00Z`) + SCOUT_REPORT_TTL_DAYS * 86_400_000).toISOString(), day,
  ).run();
  const scored = goals.get(p.id) ?? 0;
  const tonight = scored >= 2 ? ` Dnes dal ${scored} ${scored < 5 ? "góly" : "gólů"}.` : scored === 1 ? " Dnes dal gól." : "";
  const promising = best.estimate < bar - 5 ? " Na sestavu zatím nemá, ale do dvou sezón by se do ní dostat mohl." : "";
  const potential = best.potential ? ` Dotáhnout by to mohl na ${best.potential.lo} až ${best.potential.hi}.` : "";
  const reasons = best.reasons.length ? ` ${best.reasons.join(" ")}` : "";
  await tell(db, s, `🐟 Na turnaji mě zaujal ${p.first_name} ${p.last_name} (${postLabel(p.position)}, ${p.age} let, ${p.club_name}).${tonight} `
      + `Hodnocení odhaduju na ${best.rating.lo} až ${best.rating.hi}.${potential}${promising}${reasons} Hlášení máš na stole, nabídku mu pošleš z jeho profilu.`,
    reportId);
  return true;
}
