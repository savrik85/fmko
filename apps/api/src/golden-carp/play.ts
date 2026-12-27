/**
 * O zlatého kapra: hrací den. Výkop zmrazí oba týmy s nastavením od trenérů, zápas se hned
 * odehraje a zapíší se následky (nohy, zranění, spokojenost). Trenér u toho být nemusí.
 */

import { logger } from "../lib/logger";
import type { ConditionSource } from "../lib/condition-log";
import { createRng } from "../generators/rng";
import { computeStandings, type StandingRow } from "../tournament/draw";
import { atTime, kickoffFor, KICKOFF_HOURS, onWeekday, pragueIso, turnOf, venueFor, type Turn } from "./calendar";
import {
  AFTERNOON_REST, bestStyle, legsAfterNight, playMatch, winnerOf,
  type Fours, type HallMatchInput, type HallPlayer, type HallTeam, type VenueKey,
} from "./engine";
import { firstRoundPairs, nextRound, pairKey, splitAfterGroups, type CarpBracket, type DecidedTie, type KnockoutStage } from "./format";
import { FOUR_SIZE, keeperNumber, readyNumber, suggestRoster, toHallPlayer, type DayEffect, type HallCandidate } from "./roster";
import { SCALE_PRIZE } from "./prizes";
import { isAiClub, loadEntrants, M, money, parseIds, seedOf, sendCaretakerMessage, type AfterMatch, type CarpMatchRow, type CarpRow, type EntrantRow } from "./store";

/** Nálada za výhru pro ty, kdo hráli. Prohra ji nekazí: za turnaj je zápasů osm až deset. */
const MORALE_WIN = 1;
/** Co udělá večer po zápasech s nohama do rána a s náladou party. */
export const AFTER_MATCH_EFFECTS: Record<AfterMatch, { night: number; morale: number }> = {
  home: { night: 1, morale: 0 },
  one_beer: { night: 0.9, morale: 1 },
  pub: { night: 0.65, morale: 3 },
};

interface PlayerRow {
  id: string; club_id: string; first_name: string; last_name: string; age: number; position: string; overall_rating: number;
  skills: string; physical: string | null; personality: string | null; condition: number | null; legs: number | null; out_reason: string | null;
}

export interface SquadMember extends HallCandidate { legs: number }

function parseObject(raw: string | null, what: string): Record<string, number | string> {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, number | string>;
  } catch (e) {
    logger.warn({ module: M }, `nečitelné ${what} hráče`, e);
    return {};
  }
}

/** Kdo může za klub do haly: zdraví hráči áčka a dorostu, včetně hostujících u klubu. */
export async function loadSquad(db: D1Database, carpId: string, clubId: string): Promise<SquadMember[]> {
  const [players, hurt] = await Promise.all([
    db.prepare(
      `SELECT p.id, ? AS club_id, p.first_name, p.last_name, p.age, p.position, p.overall_rating, p.skills, p.physical, p.personality,
              json_extract(p.life_context, '$.condition') AS condition, g.legs, g.out_reason
         FROM players p LEFT JOIN golden_carp_players g ON g.player_id = p.id AND g.carp_id = ?
        WHERE p.team_id IN (SELECT id FROM teams WHERE id = ? OR parent_team_id = ?) AND (p.status IS NULL OR p.status = 'active')`,
    ).bind(clubId, carpId, clubId, clubId).all<PlayerRow>(),
    db.prepare(
      `SELECT player_id FROM injuries WHERE days_remaining > 0
          AND player_id IN (SELECT id FROM players WHERE team_id IN (SELECT id FROM teams WHERE id = ? OR parent_team_id = ?))`,
    ).bind(clubId, clubId).all<{ player_id: string }>(),
  ]);
  const injured = new Set(hurt.results.map((r) => r.player_id));
  return players.results.filter((r) => !injured.has(r.id) && !r.out_reason).map((r) => ({
    id: r.id, name: `${r.first_name} ${r.last_name}`, age: r.age, position: r.position, overallRating: r.overall_rating ?? 0,
    skills: parseObject(r.skills, "dovednosti") as Record<string, number>, physical: parseObject(r.physical, "tělo"), personality: parseObject(r.personality, "povaha"),
    // Do turnaje si hráč nese kondici z ligy, unavený nezačíná se svěžíma nohama.
    legs: r.legs ?? Math.round(60 + 0.4 * (r.condition ?? 100)),
  }));
}

export interface ResolvedRoster { keeper: string; fours: Fours<string>; bench: string[] }
type SentRosters = Pick<EntrantRow, "keeper_id" | "first_four" | "second_four" | "third_four" | "joker_id" | "spares" | "evening_roster">;

/** Sestava, kterou trenér poslal na polední (1) nebo večerní (2) zápas. Kdo večerní neposlal, hraje večer s polední; null = staví kapitán. */
function sentRoster(entry: SentRosters, turn: Turn): ResolvedRoster | null {
  if (turn === 2 && entry.evening_roster) return JSON.parse(entry.evening_roster) as ResolvedRoster;
  if (!entry.keeper_id) return null;
  return {
    keeper: entry.keeper_id, fours: [parseIds(entry.first_four), parseIds(entry.second_four), parseIds(entry.third_four)],
    bench: [...(entry.joker_id ? [entry.joker_id] : []), ...parseIds(entry.spares)],
  };
}

/** Uloží sestavu na jeden ze dvou zápasů dne; platí každý hrací den, dokud ji trenér nezmění. */
export function saveRoster(db: D1Database, carpId: string, teamId: string, turn: Turn, r: ResolvedRoster): D1PreparedStatement {
  if (turn === 2) return db.prepare("UPDATE golden_carp_entries SET evening_roster = ? WHERE carp_id = ? AND team_id = ?").bind(JSON.stringify(r), carpId, teamId);
  return db.prepare("UPDATE golden_carp_entries SET keeper_id = ?, first_four = ?, second_four = ?, third_four = ?, joker_id = ?, spares = ? WHERE carp_id = ? AND team_id = ?")
    .bind(r.keeper, ...r.fours.map((ids) => JSON.stringify(ids)), r.bench[0] ?? null, JSON.stringify(r.bench.slice(1)), carpId, teamId);
}

/**
 * Kdo na zápas nastoupí. Vychází z toho, co poslal trenér, a na každý zápas smí jít kdokoli z kádru; kdo dnes nemůže,
 * toho nahradí žolík, pak náhradníci a nakonec někdo z těch, co měli mít volno. Bez trenéra staví kapitán a unavené šetří.
 */
export function resolveRoster(entry: SentRosters, squad: SquadMember[], turn: Turn = 1): ResolvedRoster | null {
  const byId = new Map(squad.map((p) => [p.id, p]));
  const sent = sentRoster(entry, turn);
  if (!sent) {
    const suggested = suggestRoster(squad);
    return suggested && { keeper: suggested.keeper, fours: suggested.fours, bench: [suggested.joker, ...suggested.spares].filter((x): x is string => !!x) };
  }

  const fours = sent.fours.map((ids) => ids.filter((id) => byId.has(id))) as Fours<string>;
  const bench = sent.bench.filter((id) => byId.has(id));
  const used = () => new Set([keeper, ...fours.flat(), ...bench]);
  let keeper = byId.has(sent.keeper) ? sent.keeper : "";
  if (!keeper) {
    const pool = (bench.length ? bench : fours.flat().slice(-FOUR_SIZE)).map((id) => byId.get(id) as SquadMember);
    keeper = pool.sort((a, b) => keeperNumber(b) - keeperNumber(a))[0]?.id ?? "";
    for (const list of [bench, ...fours]) if (list.includes(keeper)) list.splice(list.indexOf(keeper), 1);
  }
  const outsiders = squad.filter((p) => p.position !== "GK" && !used().has(p.id)).sort((a, b) => readyNumber(b) - readyNumber(a)).map((p) => p.id);
  for (const four of fours) {
    while (four.length < FOUR_SIZE) {
      // Gólman do pole až jako poslední možnost.
      const i = bench.findIndex((id) => byId.get(id)?.position !== "GK");
      const next = i >= 0 ? bench.splice(i, 1)[0] : outsiders.shift() ?? bench.shift();
      if (!next) break;
      four.push(next);
    }
  }
  if (!keeper || fours.flat().length < 5) return null;
  return { keeper, fours, bench };
}

/** Příhody, které mění dnešní zápasy jednoho klubu (incidents.ts je připraví podle odpovědi trenéra). `legs` se připíše jen před prvním z nich. */
export interface TeamDay { absent: string[]; effects: Record<string, DayEffect>; legs: Record<string, number> }
export const NO_DAY: TeamDay = { absent: [], effects: {}, legs: {} };

export async function buildTeam(db: D1Database, carp: CarpRow, entry: EntrantRow, venue: VenueKey, day: TeamDay, turn: Turn): Promise<{ team: HallTeam; roster: ResolvedRoster } | null> {
  const squad = (await loadSquad(db, carp.id, entry.team_id)).filter((p) => !day.absent.includes(p.id));
  const roster = resolveRoster(entry, squad, turn);
  if (!roster) return null;
  const byId = new Map(squad.map((p) => [p.id, p]));
  const get = (id: string, asKeeper = false): HallPlayer => {
    const p = byId.get(id) as SquadMember;
    return toHallPlayer(p, Math.min(100, Math.max(0, p.legs + (day.legs[id] ?? 0))), asKeeper, day.effects[id]);
  };
  const fours = roster.fours.map((ids) => ids.map((id) => get(id))) as Fours<HallPlayer>;
  const captain = byId.get(entry.captain_id ?? "");
  const leader = captain ?? squad.filter((p) => roster.fours.flat().includes(p.id)).sort((a, b) => Number(b.personality.leadership ?? 0) - Number(a.personality.leadership ?? 0))[0];
  return {
    roster,
    team: {
      teamId: entry.team_id, keeper: get(roster.keeper, true), fours, bench: roster.bench.map((id) => get(id)),
      plan: {
        style: (turn === 1 ? entry.style : entry.second_style) ?? bestStyle(fours.flat(), venue), share: turn === 1 ? entry.first_share : entry.second_share, timeoutRule: entry.timeout_rule, flyingKeeper: entry.flying_keeper === 1,
      },
      captainLeadership: Number(leader?.personality.leadership ?? 40),
    },
  };
}

export type StoredSetup = HallMatchInput & { forfeit?: "home" | "away" | "both" };

/** Zmrazí týmy na zápas. Souběžný výkop vyhraje jeden, druhý použije jeho sestavu. */
export async function kickOff(db: D1Database, carp: CarpRow, match: CarpMatchRow, dayOf: (teamId: string) => Promise<TeamDay>): Promise<void> {
  const entrants = new Map((await loadEntrants(db, carp.id)).map((e) => [e.team_id, e]));
  const side = async (teamId: string) => {
    const entry = entrants.get(teamId);
    return entry ? buildTeam(db, carp, entry, match.venue, await dayOf(teamId), turnOf(match)) : null;
  };
  const [home, away] = await Promise.all([side(match.home_team_id), side(match.away_team_id)]);
  const setup = {
    matchId: match.id, venue: match.venue, knockout: match.stage !== "group", home: home?.team, away: away?.team,
    ...(!home || !away ? { forfeit: !home && !away ? "both" : home ? "away" : "home" } : {}),
  };
  await db.prepare("UPDATE golden_carp_matches SET status = 'live', setup = ? WHERE id = ? AND status = 'scheduled'").bind(JSON.stringify(setup), match.id).run();
}

/** Zápas klubu už začal a ještě není odehraný: nastavení se na tu chvíli zamkne. */
export async function isPlayingNow(db: D1Database, carpId: string, teamId: string, now: Date): Promise<boolean> {
  return !!(await db.prepare("SELECT 1 AS ok FROM golden_carp_matches WHERE carp_id = ? AND kickoff_at <= ? AND status != 'done' AND (home_team_id = ? OR away_team_id = ?) LIMIT 1")
    .bind(carpId, now.toISOString(), teamId, teamId).first());
}

const FORFEIT_GOALS = 5;

/** Kolik noh stojí zápas brankáře. V poli to počítá engine, v lize bere zápas brankáři taky zhruba polovinu. */
const KEEPER_LEGS = 8;

/**
 * Únava z haly je vidět i v kádru: hráč nemá víc kondice, než kolik má v turnaji noh. Platí po zápase
 * i ráno (denní regenerace přidává víc, než kolik se nohám za noc vrátí). Po turnaji se kondice vrací
 * jako po ligovém zápase. Volá se v dávce až za zápisem noh, `guard` je její pojistka proti opakování.
 */
function conditionFromLegs(db: D1Database, carpId: string, teamIds: string[], description: string, guard: { sql: string; binds: string[] }): D1PreparedStatement[] {
  const condition = "COALESCE(json_extract(p.life_context, '$.condition'), 100)";
  const tired = `SELECT p.id, p.team_id, CAST(ROUND(${condition}) AS INTEGER) AS was, CAST(ROUND(g.legs) AS INTEGER) AS now
       FROM golden_carp_players g JOIN players p ON p.id = g.player_id
      WHERE g.carp_id = ? AND g.team_id IN (${teamIds.map(() => "?").join(",")}) AND ROUND(g.legs) < ROUND(${condition}) AND ${guard.sql}`;
  const binds = [carpId, ...teamIds, ...guard.binds];
  const source: ConditionSource = "hall";
  return [
    db.prepare(`INSERT INTO condition_log (player_id, team_id, old_value, new_value, delta, source, description) SELECT id, team_id, was, now, now - was, '${source}', ? FROM (${tired})`)
      .bind(description, ...binds),
    db.prepare(`UPDATE players SET life_context = json_set(COALESCE(life_context, '{}'), '$.condition', t.now) FROM (${tired}) AS t WHERE players.id = t.id`).bind(...binds),
  ];
}

/** Odehraje zmrazený zápas a zapíše výsledek i následky. Všechno v jedné dávce, svázané s `finish_token`. */
export async function finishMatch(db: D1Database, carp: CarpRow, match: CarpMatchRow): Promise<boolean> {
  if (!match.setup) return false;
  const setup = JSON.parse(match.setup) as StoredSetup;
  const token = crypto.randomUUID();
  const close = (r: { home: number; away: number; pens: { home: number; away: number } | null; winner: string | null; events: unknown[] }) => db.prepare(
    `UPDATE golden_carp_matches SET status = 'done', home_score = ?, away_score = ?, home_pens = ?, away_pens = ?, winner_team_id = ?, events = ?,
            finish_token = ?, finished_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id = ? AND status = 'live'`,
  ).bind(r.home, r.away, r.pens?.home ?? null, r.pens?.away ?? null, r.winner, JSON.stringify(r.events), token, match.id);

  if (setup.forfeit) {
    const home = setup.forfeit === "away" ? FORFEIT_GOALS : 0;
    const away = setup.forfeit === "home" ? FORFEIT_GOALS : 0;
    // Oba bez hráčů: ve vyřazovací části musí někdo postoupit, rozhodne los.
    const drawn = createRng(seedOf(match.id)).random() < 0.5 ? match.home_team_id : match.away_team_id;
    const winner = home > away ? match.home_team_id : away > home ? match.away_team_id : match.stage === "group" ? null : drawn;
    const [res] = await db.batch([close({ home, away, pens: null, winner, events: [] })]);
    logger.warn({ module: M }, `zápas ${match.id} kontumován (${setup.forfeit})`);
    return res.meta.changes > 0;
  }

  const state = playMatch(setup);
  const side = winnerOf(state);
  const winner = side === "home" ? match.home_team_id : side === "away" ? match.away_team_id : null;
  const stmts = [close({ home: state.home.score, away: state.away.score, pens: state.shootout, winner, events: state.events })];
  const mine = "EXISTS (SELECT 1 FROM golden_carp_matches WHERE id = ? AND finish_token = ?)";
  const rng = createRng(seedOf(`${match.id}:injuries`));
  const rest = turnOf(match) === 1 ? AFTERNOON_REST : 0;

  for (const key of ["home", "away"] as const) {
    const team = setup[key];
    const own = state[key];
    const opponent = state[key === "home" ? "away" : "home"];
    const morale = side === key ? MORALE_WIN : 0;
    for (const p of [team.keeper, ...team.fours.flat(), ...team.bench]) {
      const minutes = own.minutes[p.id] ?? 0;
      const count = (type: string[], field: "playerId" | "assistId" = "playerId") => state.events.filter((e) => type.includes(e.type) && e.side === key && e[field] === p.id).length;
      const hurt = state.events.some((e) => e.type === "injury" && e.side === key && e.playerId === p.id);
      const isKeeper = p.id === team.keeper.id;
      const left = isKeeper ? Math.max(0, own.legs[p.id] - KEEPER_LEGS) : own.legs[p.id];
      stmts.push(db.prepare(
        `INSERT INTO golden_carp_players (carp_id, player_id, team_id, legs, matches, minutes, goals, assists, saves, conceded, out_reason)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${mine}
         ON CONFLICT (carp_id, player_id) DO UPDATE SET legs = excluded.legs, matches = matches + excluded.matches, minutes = minutes + excluded.minutes,
           goals = goals + excluded.goals, assists = assists + excluded.assists, saves = saves + excluded.saves, conceded = conceded + excluded.conceded,
           out_reason = COALESCE(excluded.out_reason, out_reason)`,
      ).bind(
        carp.id, p.id, team.teamId, Math.round(legsAfterNight(left, p.stamina, rest) * 10) / 10, minutes > 0 ? 1 : 0, Math.round(minutes * 10) / 10,
        count(["goal", "empty_net"]), count(["goal", "empty_net"], "assistId"), isKeeper ? own.saves : 0, isKeeper ? opponent.score : 0, hurt ? "injury" : null,
        match.id, token,
      ));
      if (minutes <= 0) continue;
      // Kdo v hale hrál, tomu končí série „trenér se mnou nepočítá“, stejně jako po ligovém zápase.
      stmts.push(db.prepare(
        `UPDATE players SET life_context = json_remove(json_set(life_context, '$.leftOutStreak', 0,
             '$.morale', MAX(0, MIN(100, COALESCE(json_extract(life_context, '$.morale'), 50) + ?))), '$.leftOutSulk')
          WHERE id = ? AND ${mine}`,
      ).bind(morale, p.id, match.id, token));
      if (hurt) {
        const days = 3 + rng.int(0, 7);
        stmts.push(db.prepare(
          `INSERT INTO injuries (id, player_id, team_id, type, description, severity, days_remaining, days_total, match_id)
           SELECT ?, id, team_id, ?, ?, 'lehke', ?, ?, NULL FROM players WHERE id = ? AND ${mine}`,
        ).bind(crypto.randomUUID(), rng.pick(["kotnik", "sval", "triselny"]), "Zranění z halového turnaje", days, days, p.id, match.id, token));
      }
    }
  }
  // Kdo měl v poledne volno, ten si do večera odpočine stejně jako ten, kdo seděl na lavičce.
  if (rest > 0) {
    const listed = new Set([setup.home, setup.away].flatMap((team) => [team.keeper, ...team.fours.flat(), ...team.bench].map((p) => p.id)));
    for (const p of await tournamentLegs(db, carp.id, [setup.home.teamId, setup.away.teamId])) {
      if (listed.has(p.player_id)) continue;
      stmts.push(db.prepare(`UPDATE golden_carp_players SET legs = ? WHERE carp_id = ? AND player_id = ? AND ${mine}`)
        .bind(Math.round(legsAfterNight(p.legs, p.stamina, rest) * 10) / 10, carp.id, p.player_id, match.id, token));
    }
  }
  stmts.push(...conditionFromLegs(db, carp.id, [setup.home.teamId, setup.away.teamId], `Zápas v hale (${state.home.score}:${state.away.score})`, { sql: mine, binds: [match.id, token] }));
  const [res] = await db.batch(stmts);
  return res.meta.changes > 0;
}

/** Kolik sil mají hráči klubů, kteří už na turnaji nastoupili, a jakou mají výdrž. */
async function tournamentLegs(db: D1Database, carpId: string, teamIds: string[]): Promise<Array<{ player_id: string; legs: number; stamina: number }>> {
  return (await db.prepare(
    `SELECT g.player_id, g.legs, COALESCE(json_extract(p.physical, '$.stamina'), json_extract(p.skills, '$.stamina'), 40) AS stamina
       FROM golden_carp_players g JOIN players p ON p.id = g.player_id WHERE g.carp_id = ? AND g.team_id IN (${teamIds.map(() => "?").join(",")})`,
  ).bind(carpId, ...teamIds).all<{ player_id: string; legs: number; stamina: number }>()).results;
}

/** Noc po hracím dnu: nohy se zčásti doplní, večer v hospodě to zbrzdí a zvedne náladu. */
export async function nightOf(db: D1Database, carp: CarpRow, entry: EntrantRow, day: string, playedYesterday: boolean): Promise<boolean> {
  const token = crypto.randomUUID();
  const evening = playedYesterday ? AFTER_MATCH_EFFECTS[entry.after_match] : AFTER_MATCH_EFFECTS.home;
  const players = await tournamentLegs(db, carp.id, [entry.team_id]);
  const mine = "EXISTS (SELECT 1 FROM golden_carp_entries WHERE carp_id = ? AND team_id = ? AND morning_token = ?)";
  const stmts = [db.prepare(
    "UPDATE golden_carp_entries SET morning_day = ?, morning_token = ? WHERE carp_id = ? AND team_id = ? AND (morning_day IS NULL OR morning_day < ?)",
  ).bind(day, token, carp.id, entry.team_id, day)];
  for (const p of players) {
    stmts.push(db.prepare(`UPDATE golden_carp_players SET legs = ? WHERE carp_id = ? AND player_id = ? AND ${mine}`)
      .bind(Math.round(legsAfterNight(p.legs, p.stamina, evening.night) * 10) / 10, carp.id, p.player_id, carp.id, entry.team_id, token));
    if (evening.morale) {
      stmts.push(db.prepare(
        `UPDATE players SET life_context = json_set(life_context, '$.morale', MIN(100, COALESCE(json_extract(life_context, '$.morale'), 50) + ?)) WHERE id = ? AND ${mine}`,
      ).bind(evening.morale, p.player_id, carp.id, entry.team_id, token));
    }
  }
  stmts.push(...conditionFromLegs(db, carp.id, [entry.team_id], "Únava z haly", { sql: mine, binds: [carp.id, entry.team_id, token] }));
  const [res] = await db.batch(stmts);
  return res.meta.changes > 0;
}

export async function loadCarpMatches(db: D1Database, carpId: string): Promise<CarpMatchRow[]> {
  const rows = await db.prepare("SELECT * FROM golden_carp_matches WHERE carp_id = ? ORDER BY kickoff_at, bracket, bracket_pos").bind(carpId).all<CarpMatchRow>();
  return rows.results;
}

export interface GroupTable { code: string; rows: StandingRow[] }

export function groupTables(entrants: EntrantRow[], matches: CarpMatchRow[]): GroupTable[] {
  const codes = [...new Set(entrants.map((e) => e.group_code).filter((c): c is string => !!c))].sort();
  return codes.map((code) => ({
    code,
    rows: computeStandings(
      entrants.filter((e) => e.group_code === code).map((e) => ({ id: e.team_id, name: e.name, reputation: e.reputation })),
      matches.filter((m) => m.stage === "group" && m.group_code === code && m.status === "done")
        .map((m) => ({ home: m.home_team_id, away: m.away_team_id, homeScore: m.home_score ?? 0, awayScore: m.away_score ?? 0 })),
    ),
  }));
}

export function decidedTie(m: CarpMatchRow): DecidedTie {
  const winner = m.winner_team_id ?? m.home_team_id;
  return { bracketPos: m.bracket_pos, winner, loser: winner === m.home_team_id ? m.away_team_id : m.home_team_id };
}

/** Kdo jde ze skupin na kapra a kdo na salát, podle tabulek v tuhle chvíli. Týmy jsou po skupinách. */
export function splitField(entrants: EntrantRow[], matches: CarpMatchRow[]): Record<CarpBracket, string[][]> {
  return splitAfterGroups(groupTables(entrants, matches).map((t) => t.rows));
}

/** Založí další kolo, jakmile je předchozí dohrané. Pevná id: opakovaný běh nic nezdvojí. */
export async function progressCarp(db: D1Database, carp: CarpRow): Promise<number> {
  const matches = await loadCarpMatches(db, carp.id);
  const stmts: D1PreparedStatement[] = [];
  const planned: NextMatch[] = [];
  const add = (bracket: CarpBracket, stage: KnockoutStage, pairs: Array<{ home: string; away: string }>) => pairs.forEach((p, pos) => {
    const { day, at } = kickoffFor(carp.first_day, stage);
    planned.push({ bracket, stage, day, at, ...p });
    stmts.push(db.prepare(
      `INSERT OR IGNORE INTO golden_carp_matches (id, carp_id, bracket, stage, bracket_pos, play_day, kickoff_at, venue, home_team_id, away_team_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(`${carp.id}-${bracket}-${stage}-${pos}`, carp.id, bracket, stage, pos, day, at, venueFor(bracket, 0), p.home, p.away));
  });
  const group = matches.filter((m) => m.stage === "group");
  if (group.length === 0 || group.some((m) => m.status !== "done")) return 0;

  if (!matches.some((m) => m.bracket !== "group")) {
    const entrants = await loadEntrants(db, carp.id);
    const split = splitField(entrants, matches);
    for (const bracket of ["carp", "salad"] as const) add(bracket, "r16", firstRoundPairs(split[bracket]));
    stmts.push(db.prepare("UPDATE golden_carps SET status = 'knockout' WHERE id = ? AND status = 'groups'").bind(carp.id));
  } else {
    const met = new Set(matches.map((m) => pairKey(m.home_team_id, m.away_team_id)));
    for (const bracket of ["carp", "salad"] as const) {
      const of = (stage: KnockoutStage) => matches.filter((m) => m.bracket === bracket && m.stage === stage);
      for (const stage of ["r16", "qf", "sf"] as const) {
        const played = of(stage);
        if (played.length === 0 || played.some((m) => m.status !== "done")) continue;
        for (const next of nextRound(stage, played.map(decidedTie), met)) if (of(next.stage).length === 0) add(bracket, next.stage, next.pairs);
      }
    }
  }
  if (stmts.length === 0) return 0;
  const done = await db.batch(stmts);
  // Zápasy jsou v dávce první; pozvánku na zápas pošle jen běh, který ho opravdu založil.
  await announceNext(db, carp, planned.filter((_, i) => done[i].meta.changes === 1));
  return stmts.length;
}

export interface NextMatch { bracket: CarpBracket; stage: KnockoutStage; day: string; at: string; home: string; away: string }

/** Kdo na tým čeká dál. Po skupině i to, o co se vlastně hraje. */
export function nextMatchText(m: NextMatch, opponent: string, afterGroup: boolean): string {
  const time = atTime(m.at);
  if (afterGroup) {
    const when = `${onWeekday(m.day)} ${time}`;
    const second = `Podruhé hrajete ${atTime(pragueIso(m.day, KICKOFF_HOURS[1]))}, i kdybyste prohráli.`;
    return m.bracket === "carp"
      ? `Ze skupiny jdete rovnou do boje o Zlatého kapra! Osmifinále hrajete ${when} proti týmu ${opponent}. ${second}`
      : `O kapra se bude rvát někdo jiný, ale domů se nejede. Hraje se o Bramborový salát, osmifinále máte ${when} proti týmu ${opponent}. ${second}`;
  }
  if (m.stage === "qf") return `Ve čtvrtfinále na vás čeká ${opponent}. Hraje se ${time}, do té doby si nohy trochu odpočinou.`;
  if (m.stage === "scale") return `O kapří šupinu hrajete ${time} proti týmu ${opponent}. Vítěz si ji dá do peněženky a k ní ${money(SCALE_PRIZE)}.`;
  if (m.stage === "sf") return `Soupeř v semifinále je ${opponent}. Hraje se ${onWeekday(m.day)} ${time}.`;
  if (m.stage === "third") return `O třetí místo hrajete ${time} proti týmu ${opponent}.`;
  return `Ve finále na vás čeká ${opponent}. Výkop je ${time}.`;
}

async function announceNext(db: D1Database, carp: CarpRow, created: NextMatch[]): Promise<void> {
  if (created.length === 0) return;
  const clubs = new Map((await loadEntrants(db, carp.id)).map((e) => [e.team_id, e]));
  for (const m of created) {
    for (const [mine, theirs] of [[m.home, m.away], [m.away, m.home]]) {
      const club = clubs.get(mine);
      if (!club?.conv_id || isAiClub(club)) continue;
      await sendCaretakerMessage(db, club.conv_id, nextMatchText(m, clubs.get(theirs)?.name ?? "soupeř", carp.status === "groups"))
        .catch((e) => logger.warn({ module: M, teamId: mine }, "SMS o dalším soupeři", e));
    }
  }
}
