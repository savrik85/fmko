/**
 * O zlatého kapra: statistiky hráčů, brankářů, týmů a rekordy. Zápasy, minuty, góly, nahrávky a zákroky sčítá hra
 * po každém zápase, zbytek (střely, tyčky, tresty, nuly) se dopočítá z uložených událostí. Nic navíc se neukládá.
 */

import { VENUES } from "./calendar";
import { MATCH_MINUTES, playMatch, type HallEvent, type Side, type VenueKey } from "./engine";
import { AWARDS, type AwardKey } from "./finish";
import type { StoredSetup } from "./play";
import { latestCarp } from "./store";

/** Co hráč udělal v jednom zápase. Kiks není střela, stejně jako v ukazateli pod záznamem. */
export interface EventLine { goals: number; assists: number; shots: number; posts: number; slips: number; suspensions: number; saves: number }

const SIDES = ["home", "away"] as const;
const other = (side: Side): Side => (side === "home" ? "away" : "home");
const isGoal = (e: HallEvent) => e.type === "goal" || e.type === "empty_net";
const emptyLine = (): EventLine => ({ goals: 0, assists: 0, shots: 0, posts: 0, slips: 0, suspensions: 0, saves: 0 });

export function countLines(events: HallEvent[]): Map<string, EventLine> {
  const lines = new Map<string, EventLine>();
  const add = (id: string | null | undefined, field: keyof EventLine) => {
    if (!id) return;
    const line = lines.get(id) ?? emptyLine();
    line[field]++;
    lines.set(id, line);
  };
  for (const e of events) {
    if (isGoal(e)) {
      add(e.playerId, "goals");
      add(e.playerId, "shots");
      add(e.assistId, "assists");
    } else if (e.type === "save") {
      add(e.playerId, "saves");
      add(e.shooterId, "shots");
    } else if (e.type === "miss") {
      add(e.playerId, "shots");
    } else if (e.type === "post") {
      add(e.playerId, "shots");
      add(e.playerId, "posts");
    } else if (e.type === "slip") {
      add(e.playerId, "slips");
    } else if (e.type === "suspension") {
      add(e.playerId, "suspensions");
    }
  }
  return lines;
}

/** Největší ztráta, kterou vítěz dohnal, a za jakého stavu to bylo (domácí : hosté). */
export function comeback(events: HallEvent[], winner: Side): { deficit: number; score: string } | null {
  const score = { home: 0, away: 0 };
  let worst: { deficit: number; score: string } | null = null;
  for (const e of events) {
    if (!isGoal(e)) continue;
    score[e.side]++;
    const deficit = score[other(winner)] - score[winner];
    if (deficit > (worst?.deficit ?? 0)) worst = { deficit, score: `${score.home}:${score.away}` };
  }
  return worst;
}

/** Odehraný zápas; kontumovaný nemá brankáře ani události. */
export interface PlayedMatch {
  id: string; venue: VenueKey; forfeit: boolean; homeTeamId: string; awayTeamId: string; homeScore: number; awayScore: number; winnerTeamId: string | null;
  events: HallEvent[]; keepers: Record<Side, string> | null; kicks: Array<{ playerId: string | null; goal: boolean }>;
}

/** Součty, které hra vede u hráče po celý turnaj. */
export interface PlayerTotals {
  id: string; name: string; age: number; position: string; weight: number | null; teamId: string;
  matches: number; minutes: number; goals: number; assists: number; saves: number; conceded: number;
}

export interface PlayerStats extends PlayerTotals { shots: number; posts: number; slips: number; suspensions: number; cleanSheets: number; kicks: number; kicksScored: number }

export interface TeamStats {
  teamId: string; played: number; wins: number; draws: number; losses: number; goalsFor: number; goalsAgainst: number;
  shots: number; saves: number; posts: number; suspensions: number; cleanSheets: number; winStreak: number;
  /** Letmý brankář: kolikrát ho tým poslal, co dal soupeři do prázdné a co bez brankáře dostal. */
  flyingKeeper: number; emptyNetFor: number; emptyNetAgainst: number;
  playersUsed: number; scorers: number;
}

export type RecordKey = "biggest_win" | "most_goals" | "comeback" | "player_goals" | "keeper_saves" | "most_suspensions";
export interface CarpRecordRow { key: RecordKey; matchId: string; value: number; playerId: string | null; score: string | null }

export interface CarpStats {
  totals: { matches: number; goals: number; shots: number; saves: number; posts: number; slips: number; suspensions: number; injuries: number; emptyNet: number; draws: number; shootouts: number };
  players: PlayerStats[];
  teams: TeamStats[];
  records: CarpRecordRow[];
  /** Góly po minutách, první položka je první minuta. */
  goalsByMinute: number[];
  venues: Array<{ name: string; matches: number; goals: number }>;
}

export function computeStats(matches: PlayedMatch[], totals: PlayerTotals[]): CarpStats {
  const players = new Map<string, PlayerStats>(totals.map((p) => [p.id, { ...p, shots: 0, posts: 0, slips: 0, suspensions: 0, cleanSheets: 0, kicks: 0, kicksScored: 0 }]));
  const teams = new Map<string, TeamStats>();
  const streaks = new Map<string, number>();
  const teamOf = (teamId: string): TeamStats => {
    const known = teams.get(teamId);
    if (known) return known;
    const fresh: TeamStats = {
      teamId, played: 0, wins: 0, draws: 0, losses: 0, goalsFor: 0, goalsAgainst: 0, shots: 0, saves: 0, posts: 0, suspensions: 0, cleanSheets: 0, winStreak: 0,
      flyingKeeper: 0, emptyNetFor: 0, emptyNetAgainst: 0, playersUsed: 0, scorers: 0,
    };
    teams.set(teamId, fresh);
    return fresh;
  };
  const records = new Map<RecordKey, CarpRecordRow>();
  // Při shodě zůstává, kdo to dokázal dřív: zápasy jdou podle výkopu.
  const record = (key: RecordKey, matchId: string, value: number, playerId: string | null = null, score: string | null = null) => {
    if (value > (records.get(key)?.value ?? 0)) records.set(key, { key, matchId, value, playerId, score });
  };
  const goalsByMinute = Array.from({ length: MATCH_MINUTES }, () => 0);
  const venues = new Map<VenueKey, { name: string; matches: number; goals: number }>();
  const count = (type: HallEvent["type"], events: HallEvent[]) => events.filter((e) => e.type === type).length;

  for (const m of matches) {
    const teamIds: Record<Side, string> = { home: m.homeTeamId, away: m.awayTeamId };
    const scores: Record<Side, number> = { home: m.homeScore, away: m.awayScore };
    const winner = m.winnerTeamId === null ? null : m.winnerTeamId === m.homeTeamId ? "home" : "away";
    const lines = countLines(m.events);
    for (const side of SIDES) {
      const team = teamOf(teamIds[side]);
      const own = m.events.filter((e) => e.side === side);
      const against = m.events.filter((e) => e.side === other(side));
      team.played++;
      team.goalsFor += scores[side];
      team.goalsAgainst += scores[other(side)];
      if (winner === null) team.draws++; else if (winner === side) team.wins++; else team.losses++;
      const streak = winner === side ? (streaks.get(team.teamId) ?? 0) + 1 : 0;
      streaks.set(team.teamId, streak);
      team.winStreak = Math.max(team.winStreak, streak);
      // Zákrok je zapsaný u brankáře, střela patří soupeři.
      team.shots += own.filter((e) => isGoal(e) || e.type === "miss" || e.type === "post").length + count("save", against);
      team.saves += count("save", own);
      team.posts += count("post", own);
      team.suspensions += count("suspension", own);
      team.flyingKeeper += count("flying_keeper", own);
      team.emptyNetFor += count("empty_net", own);
      team.emptyNetAgainst += count("empty_net", against);
      if (!m.forfeit && scores[other(side)] === 0) {
        team.cleanSheets++;
        const keeper = m.keepers && players.get(m.keepers[side]);
        if (keeper) keeper.cleanSheets++;
      }
    }
    if (m.forfeit) continue;

    for (const [id, line] of lines) {
      const p = players.get(id);
      if (p) {
        p.shots += line.shots;
        p.posts += line.posts;
        p.slips += line.slips;
        p.suspensions += line.suspensions;
      }
      record("player_goals", m.id, line.goals, id);
      record("keeper_saves", m.id, line.saves, id);
    }
    for (const kick of m.kicks) {
      const p = kick.playerId && players.get(kick.playerId);
      if (!p) continue;
      p.kicks++;
      if (kick.goal) p.kicksScored++;
    }
    for (const e of m.events) if (isGoal(e)) goalsByMinute[e.minute - 1]++;

    const goals = m.homeScore + m.awayScore;
    record("biggest_win", m.id, Math.abs(m.homeScore - m.awayScore));
    record("most_goals", m.id, goals);
    record("most_suspensions", m.id, count("suspension", m.events));
    const turn = winner && comeback(m.events, winner);
    if (turn) record("comeback", m.id, turn.deficit, null, turn.score);

    const venue = venues.get(m.venue) ?? { name: VENUES[m.venue].name, matches: 0, goals: 0 };
    venue.matches++;
    venue.goals += goals;
    venues.set(m.venue, venue);
  }

  const roster = [...players.values()].filter((p) => p.matches > 0);
  for (const p of roster) {
    const team = teams.get(p.teamId);
    if (!team) continue;
    team.playersUsed++;
    if (p.goals > 0) team.scorers++;
  }
  const played = matches.filter((m) => !m.forfeit);
  const events = played.flatMap((m) => m.events);
  return {
    totals: {
      matches: played.length, goals: events.filter(isGoal).length, shots: [...teams.values()].reduce((sum, t) => sum + t.shots, 0),
      saves: count("save", events), posts: count("post", events), slips: count("slip", events), suspensions: count("suspension", events), injuries: count("injury", events),
      emptyNet: count("empty_net", events), draws: played.filter((m) => m.homeScore === m.awayScore).length, shootouts: played.filter((m) => m.kicks.length > 0).length,
    },
    players: roster, teams: [...teams.values()], records: [...records.values()], goalsByMinute,
    venues: [...venues.values()].sort((a, b) => b.goals / b.matches - a.goals / a.matches),
  };
}

interface StatsMatchRow {
  id: string; venue: VenueKey; home_team_id: string; away_team_id: string; home_score: number | null; away_score: number | null; winner_team_id: string | null; events: string | null;
  forfeit: string | null; home_keeper: string | null; away_keeper: string | null; shootout_setup: string | null;
}

function toPlayed(r: StatsMatchRow): PlayedMatch {
  return {
    id: r.id, venue: r.venue, forfeit: r.forfeit !== null, homeTeamId: r.home_team_id, awayTeamId: r.away_team_id, homeScore: r.home_score ?? 0, awayScore: r.away_score ?? 0,
    winnerTeamId: r.winner_team_id, events: r.events ? JSON.parse(r.events) as HallEvent[] : [],
    keepers: r.home_keeper && r.away_keeper ? { home: r.home_keeper, away: r.away_keeper } : null,
    // Jednotlivé kopy se neukládají, ze zmrazených týmů ale vyjdou pokaždé stejně jako v záznamu.
    kicks: r.shootout_setup ? playMatch(JSON.parse(r.shootout_setup) as StoredSetup).shootout?.kicks ?? [] : [],
  };
}

/** Statistiky letošního turnaje; null, dokud se nic neodehrálo. */
export async function carpStats(db: D1Database): Promise<CarpStats | null> {
  const carp = await latestCarp(db);
  if (!carp) return null;
  const [matches, totals] = await Promise.all([
    db.prepare(
      `SELECT id, venue, home_team_id, away_team_id, home_score, away_score, winner_team_id, events, json_extract(setup, '$.forfeit') AS forfeit,
              json_extract(setup, '$.home.keeper.id') AS home_keeper, json_extract(setup, '$.away.keeper.id') AS away_keeper,
              CASE WHEN home_pens IS NOT NULL THEN setup END AS shootout_setup
         FROM golden_carp_matches WHERE carp_id = ? AND status = 'done' ORDER BY kickoff_at, bracket, bracket_pos`,
    ).bind(carp.id).all<StatsMatchRow>(),
    // Váha jen po pěti kilech, stejně jako v profilu cizího hráče.
    db.prepare(
      `SELECT g.player_id AS id, p.first_name || ' ' || p.last_name AS name, p.age, p.position, ROUND(json_extract(p.physical, '$.weight') / 5.0) * 5 AS weight, g.team_id AS teamId,
              g.matches, g.minutes, g.goals, g.assists, g.saves, g.conceded
         FROM golden_carp_players g JOIN players p ON p.id = g.player_id WHERE g.carp_id = ? AND g.matches > 0`,
    ).bind(carp.id).all<PlayerTotals>(),
  ]);
  return matches.results.length > 0 ? computeStats(matches.results.map(toPlayed), totals.results) : null;
}

export interface PlayerCarp { year: number; teamId: string; teamName: string | null; matches: number; minutes: number; goals: number; assists: number; saves: number; conceded: number; awards: string[] }

/** Všechny ročníky, ve kterých hráč nastoupil, do jeho profilu. */
export async function playerCarps(db: D1Database, playerId: string): Promise<PlayerCarp[]> {
  const rows = await db.prepare(
    `SELECT c.year, g.team_id AS teamId, t.name AS teamName, g.matches, g.minutes, g.goals, g.assists, g.saves, g.conceded,
            (SELECT json_group_array(a.award) FROM golden_carp_awards a WHERE a.carp_id = g.carp_id AND a.player_id = g.player_id) AS awards
       FROM golden_carp_players g JOIN golden_carps c ON c.id = g.carp_id LEFT JOIN teams t ON t.id = g.team_id
      WHERE g.player_id = ? AND g.matches > 0 ORDER BY c.year DESC`,
  ).bind(playerId).all<Omit<PlayerCarp, "awards"> & { awards: string }>();
  return rows.results.map((r) => ({ ...r, awards: (JSON.parse(r.awards) as AwardKey[]).map((key) => AWARDS[key].name) }));
}
