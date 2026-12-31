/** Liga veteránů: data pro stránku soutěže, pro stránku výběru a pro detail zápasu. */

import type { PlayerPosition } from "@okresni-masina/shared";
import { loadMatchLook } from "../lib/match-look";
import { resolveWeatherForDate } from "../season/season-weather";
import { APPEARANCE_FEE, FAVOR_PER_START, groupPrizes, SQUAD_SIZE, startingEleven, VETERAN_MIN_AGE, YOUTH_PCT_MAX, youthTrainingPct } from "./rules";
import { latestCup, loadMatches, loadPool, loadSquads, loadStarts, squadOfManager, type CupRow, type PoolPlayer, type ReleaseState, type SquadRow, type VeteranMatchRow } from "./store";
import { loadPlayerLines, type PlayerLine } from "./stats";
import { groupNumbers, groupTable, type TableRow } from "./table";
import { isReserve, loadSquadState } from "./travel";
import { loadVeteranTeachers, type VeteranTeachers } from "./youth-training";

const RULES = {
  minAge: VETERAN_MIN_AGE, squadSize: SQUAD_SIZE,
  fee: APPEARANCE_FEE, favor: FAVOR_PER_START, youthPct: youthTrainingPct(1), youthPctMax: YOUTH_PCT_MAX,
};

/** Liga vlastní barvy nemá, na hřišti i v rozpisu se ale výběry skupiny musí poznat. */
const SQUAD_COLORS = ["#2D5F2D", "#B3402E", "#2F5D8A", "#B8860B", "#6B4C8A"];

export interface SquadRef { squadId: string; leagueId: string; name: string; league: string; color: string }

export interface MatchView {
  id: string; group: number; round: number; kickoffAt: string; status: VeteranMatchRow["status"];
  home: SquadRef; away: SquadRef; homeScore: number | null; awayScore: number | null;
}

export interface SquadPlayer extends Pick<PlayerLine, "assists" | "yellow" | "red" | "avg"> {
  playerId: string; name: string; clubId: string; club: string; position: PlayerPosition; age: number; rating: number;
  /** Na desítky, přesnou kondici cizích hráčů hra neukazuje. */
  condition: number;
  reserve: boolean;
  /** Podle dnešního stavu pojede na nejbližší zápas. */
  going: boolean;
  /** Proč nejede ten, kdo by jinak jel. */
  reason: "refused" | "injured" | "busy" | null;
  release: ReleaseState;
  canDecide: boolean;
  /** Průměrná známka z posledních zápasů za klub, podle ní a podle formy se taky vybírá. */
  clubMark: number | null;
  apps: number; goals: number;
}

/** Jedenáctka, která by nastoupila, kdyby se hrálo teď. Tvar je stejný jako v rozboru U21. */
export interface ElevenView {
  formation: string;
  average: number;
  spots: Array<{ slot: PlayerPosition; player: { id: string; firstName: string; lastName: string; position: PlayerPosition; rating: number } }>;
}
interface Lineup { players: SquadPlayer[]; eleven: ElevenView | null }

export interface MineView extends SquadRef, Lineup {
  group: number;
  club: {
    starts: number; money: number; prize: number; favor: number; teaching: VeteranTeachers;
    veterans: Array<{ playerId: string; name: string; position: PlayerPosition; age: number; rating: number }>;
  };
}

export interface Overview {
  rules: typeof RULES;
  cup: { id: string; status: CupRow["status"]; nominationEndsAt: string; rounds: number } | null;
  groups: Array<{ number: number; prize: { winner: number; runnerUp: number }; table: Array<TableRow & { color: string }> }>;
  matches: MatchView[];
  mine: MineView | null;
}

function squadRefs(squads: readonly SquadRow[]): Map<string, SquadRef> {
  return new Map(groupNumbers(squads).flatMap((group) => squads.filter((s) => s.group_no === group)
    .map((s, i) => [s.id, { squadId: s.id, leagueId: s.league_id, name: s.name, league: s.league_name, color: SQUAD_COLORS[i % SQUAD_COLORS.length] }] as const)));
}

function matchView(m: VeteranMatchRow, refs: Map<string, SquadRef>): MatchView {
  return {
    id: m.id, group: m.group_no, round: m.round, kickoffAt: m.kickoff_at, status: m.status,
    home: refs.get(m.home_squad_id)!, away: refs.get(m.away_squad_id)!, homeScore: m.home_score, awayScore: m.away_score,
  };
}

const nextOf = (squadId: string, matches: readonly VeteranMatchRow[]) =>
  matches.find((m) => m.status === "scheduled" && (m.home_squad_id === squadId || m.away_squad_id === squadId)) ?? null;

export async function loadOverview(db: D1Database, teamId: string): Promise<Overview> {
  const cup = await latestCup(db);
  if (!cup) return { rules: RULES, cup: null, groups: [], matches: [], mine: null };
  const [squads, matches] = await Promise.all([
    loadSquads(db, cup.id), loadMatches(db, cup.id),
  ]);
  const refs = squadRefs(squads);
  return {
    rules: RULES,
    cup: { id: cup.id, status: cup.status, nominationEndsAt: cup.nomination_ends_at, rounds: cup.rounds },
    groups: groupNumbers(squads).map((group) => ({
      number: group, prize: groupPrizes(group),
      table: groupTable(squads, matches, group).map((row) => ({ ...row, color: refs.get(row.squadId)!.color })),
    })),
    matches: matches.map((m) => matchView(m, refs)),
    mine: await loadMine(db, cup, teamId, refs, matches),
  };
}

/** Zápasy výběru mojí ligy v běžící sezóně, do Rozpisu a do Kalendáře. null = moje liga výběr nemá. */
export async function loadSquadSchedule(db: D1Database, teamId: string): Promise<{ squadId: string; matches: MatchView[] } | null> {
  const cup = await latestCup(db);
  const running = cup && await db.prepare("SELECT 1 FROM seasons WHERE status = 'active' AND number = ?").bind(cup.season_number).first();
  const squad = running ? await squadOfManager(db, cup.id, teamId) : null;
  if (!cup || !squad) return null;
  const [squads, matches] = await Promise.all([loadSquads(db, cup.id), loadMatches(db, cup.id)]);
  const refs = squadRefs(squads);
  return { squadId: squad.id, matches: matches.filter((m) => m.home_squad_id === squad.id || m.away_squad_id === squad.id).map((m) => matchView(m, refs)) };
}

export interface PlayerVeteranSeason { season: number; squadId: string; squad: string; apps: number; goals: number }

/** Starty hráče za výběry veteránů na jeho profil, od poslední sezóny. */
export async function playerVeteranSeasons(db: D1Database, playerId: string): Promise<PlayerVeteranSeason[]> {
  return (await db.prepare(
    `SELECT c.season_number AS season, s.id AS squadId, s.name AS squad, vp.apps, vp.goals
       FROM veteran_players vp JOIN veteran_squads s ON s.id = vp.squad_id JOIN veteran_cups c ON c.id = s.cup_id
      WHERE vp.player_id = ? AND vp.apps > 0 ORDER BY c.season_number DESC`,
  ).bind(playerId).all<PlayerVeteranSeason>()).results;
}

async function loadMine(
  db: D1Database, cup: CupRow, teamId: string, refs: Map<string, SquadRef>, matches: readonly VeteranMatchRow[],
): Promise<MineView | null> {
  const squad = await squadOfManager(db, cup.id, teamId);
  if (!squad) return null;
  const [pool, starts, money, teaching] = await Promise.all([
    loadPool(db, squad.league_id),
    loadStarts(db, cup.id),
    db.prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total, COALESCE(SUM(CASE WHEN type = 'veteran_prize' THEN amount END), 0) AS prize FROM transactions
        WHERE team_id = ?1 AND ((type = 'veteran_fee' AND reference_id IN (SELECT id FROM veteran_matches WHERE cup_id = ?2))
           OR (type = 'veteran_prize' AND reference_id = ?2 || '-prize'))`,
    ).bind(teamId, cup.id).first<{ total: number; prize: number }>(),
    loadVeteranTeachers(db, teamId),
  ]);
  const ownStarts = starts.get(squad.id)?.get(teamId) ?? 0;
  return {
    ...refs.get(squad.id)!,
    group: squad.group_no,
    ...(cup.status === "nomination" ? NO_LINEUP : await loadPlayers(db, squad, teamId, nextOf(squad.id, matches))),
    club: {
      starts: ownStarts, money: money?.total ?? 0, prize: money?.prize ?? 0, favor: ownStarts * FAVOR_PER_START, teaching,
      veterans: pool.filter((p) => p.clubId === teamId && p.age >= VETERAN_MIN_AGE).sort((a, b) => b.rating - a.rating)
        .map((p) => ({ playerId: p.playerId, name: p.name, position: p.position, age: p.age, rating: p.rating })),
    },
  };
}

const LINES: readonly PlayerPosition[] = ["GK", "DEF", "MID", "FWD"];
const NO_LINEUP: Lineup = { players: [], eleven: null };

function elevenView(going: readonly PoolPlayer[]): ElevenView | null {
  const { formation, picks } = startingEleven(going);
  if (picks.length < 11) return null;
  // Web kreslí řady odzadu, výběr hráčů je doplňuje podle toho, kde zbylo místo.
  const spots = LINES.flatMap((line) => picks.filter((x) => x.matchPosition === line)).map(({ playerId, matchPosition }) => {
    const p = going.find((x) => x.playerId === playerId)!;
    return { slot: matchPosition, player: { id: playerId, firstName: p.name.slice(0, -p.lastName.length).trim(), lastName: p.lastName, position: p.position, rating: p.rating } };
  });
  return { formation, spots, average: Math.round(spots.reduce((sum, s) => sum + s.player.rating, 0) / spots.length) };
}

/** Nominace s tím, kdo opravdu jede, a s jedenáctkou. Když má výběr odehráno, ti, kdo hráli. */
async function loadPlayers(db: D1Database, squad: SquadRow, teamId: string | null, next: VeteranMatchRow | null): Promise<Lineup> {
  const lineOf = await loadPlayerLines(db, squad.cup_id);
  const numbers = (playerId: string) => {
    const { assists, yellow, red, avg } = lineOf(squad.id, playerId);
    return { assists, yellow, red, avg };
  };
  if (!next) {
    const played = (await db.prepare(
      `SELECT vp.player_id AS playerId, p.first_name || ' ' || p.last_name AS name, t.id AS clubId, t.name AS club, vp.position, p.age, p.overall_rating AS rating,
              COALESCE(json_extract(p.life_context, '$.condition'), 100) AS condition, vp.release, vp.apps, vp.goals
         FROM veteran_players vp JOIN players p ON p.id = vp.player_id JOIN teams t ON t.id = vp.team_id
        WHERE vp.squad_id = ? AND vp.apps > 0 ORDER BY vp.apps DESC, vp.goals DESC, p.last_name`,
    ).bind(squad.id).all<Omit<SquadPlayer, "assists" | "yellow" | "red" | "avg" | "clubMark" | "reserve" | "going" | "reason" | "canDecide">>()).results;
    return {
      eleven: null,
      players: played.map((p) => ({ ...p, ...numbers(p.playerId), clubMark: null, condition: tens(p.condition), reserve: false, going: false, reason: null, canDecide: false })),
    };
  }
  const state = await loadSquadState(db, squad, next.kickoff_at.slice(0, 10));
  const byId = new Map(state.candidates.map((p) => [p.playerId, p]));
  const listed = state.nominated.flatMap((row): SquadPlayer[] => {
    const player = byId.get(row.player_id);
    if (!player) return [];
    // Po přestupu rozhoduje nový klub od začátku, otázku dostane v nejbližším hodinovém běhu.
    const settled = row.team_id === player.clubId;
    const release = settled ? row.release : "asked";
    const going = state.going.includes(row.player_id);
    return [{
      ...identity(player), ...numbers(row.player_id), reserve: isReserve(row.place), going, release, canDecide: settled && player.clubId === teamId, apps: row.apps, goals: row.goals,
      reason: going ? null : release === "refused" ? "refused" : state.injured.has(row.player_id) ? "injured" : state.busy.has(player.clubId) ? "busy" : null,
    }];
  });
  const extra = state.going.filter((id) => !state.nominated.some((r) => r.player_id === id)).map((id): SquadPlayer => ({
    ...identity(byId.get(id)!), ...numbers(id), reserve: true, going: true, reason: null, release: "asked", canDecide: false, apps: 0, goals: 0,
  }));
  return { players: [...listed, ...extra], eleven: elevenView(state.going.map((id) => byId.get(id)!)) };
}

const tens = (value: number) => Math.round(value / 10) * 10;
const identity = (p: PoolPlayer) => ({
  playerId: p.playerId, name: p.name, clubId: p.clubId, club: p.club, position: p.position, age: p.age, rating: p.rating, condition: tens(p.condition), clubMark: p.clubMark,
});

/** Stránka jednoho výběru: kdo za něj hraje a jeho zápasy. */
export interface SquadView extends SquadRef, Lineup {
  group: number;
  grouped: boolean;
  /** Výběr má odehráno, `players` jsou ti, kdo za něj nastoupili. */
  finished: boolean;
  nominationEndsAt: string;
  row: TableRow;
  matches: MatchView[];
}

export async function loadSquadView(db: D1Database, squadId: string): Promise<SquadView | null> {
  const cup = await db.prepare("SELECT c.* FROM veteran_cups c JOIN veteran_squads s ON s.cup_id = c.id WHERE s.id = ? AND c.status != 'cancelled'").bind(squadId).first<CupRow>();
  if (!cup) return null;
  const [squads, matches] = await Promise.all([loadSquads(db, cup.id), loadMatches(db, cup.id)]);
  const squad = squads.find((s) => s.id === squadId)!;
  const refs = squadRefs(squads);
  const next = nextOf(squadId, matches);
  return {
    ...refs.get(squadId)!, group: squad.group_no, grouped: groupNumbers(squads).length > 1,
    finished: cup.status !== "nomination" && !next, nominationEndsAt: cup.nomination_ends_at,
    row: groupTable(squads, matches, squad.group_no).find((r) => r.squadId === squadId)!,
    ...(cup.status === "nomination" ? NO_LINEUP : await loadPlayers(db, squad, null, next)),
    matches: matches.filter((m) => m.home_squad_id === squadId || m.away_squad_id === squadId).map((m) => matchView(m, refs)),
  };
}

interface DetailPlayer { id: string; name: string; position: string; naturalPosition: string; club: string; clubId: string | null; squadNumber?: number | null }
interface DetailLineup { starters: DetailPlayer[]; subs: DetailPlayer[]; formation?: string; tactic?: string }

export interface MatchDetail extends Partial<Awaited<ReturnType<typeof loadMatchLook>>> {
  id: string;
  isVeterans: true;
  status: VeteranMatchRow["status"];
  round: number;
  kickoff_at: string;
  home_team_id: null; away_team_id: null;
  home_name: string; away_name: string; home_league: string; away_league: string; home_color: string; away_color: string;
  home_secondary: string; away_secondary: string; home_badge: string; away_badge: string;
  home_score: number | null; away_score: number | null;
  events: Array<Record<string, unknown>>; commentary: string[]; player_ratings: Record<string, number>;
  home_lineup_data: DetailLineup | null; away_lineup_data: DetailLineup | null;
  possession_home: number | null; weather: string | null; temperature: number | null; simulated_at: string | null;
  attendance: null; stadium_name: null; pitch_condition: null; absences: []; isLocalDerby: false;
}

/** Zápas ve stejném tvaru jako pohárový, ať ho umí detail i záznam. Hráči mají navíc klub, za který hrají ligu. */
export async function loadMatchDetail(db: D1Database, matchId: string): Promise<MatchDetail | null> {
  const m = await db.prepare("SELECT * FROM veteran_matches WHERE id = ?").bind(matchId).first<VeteranMatchRow & {
    events: string | null; commentary: string | null; player_ratings: string | null; home_lineup_data: string | null; away_lineup_data: string | null;
    possession_home: number | null; weather: string | null; simulated_at: string | null;
  }>();
  if (!m) return null;
  const refs = squadRefs(await loadSquads(db, m.cup_id));
  const [home, away] = [refs.get(m.home_squad_id)!, refs.get(m.away_squad_id)!];
  const lineup = (raw: string | null) => numbered(JSON.parse(raw ?? "null") as DetailLineup | null);
  const [homeLineup, awayLineup] = [lineup(m.home_lineup_data), lineup(m.away_lineup_data)];
  const look = m.status !== "simulated" ? {} : await loadMatchLook(
    db, { teamId: null, fallbackColor: home.color }, { teamId: null, fallbackColor: away.color }, homeLineup, awayLineup, m.kickoff_at,
  );
  return {
    ...look,
    id: m.id, isVeterans: true, status: m.status, round: m.round, kickoff_at: m.kickoff_at,
    home_team_id: null, away_team_id: null,
    home_name: home.name, away_name: away.name, home_league: home.league, away_league: away.league, home_color: home.color, away_color: away.color,
    home_secondary: "#FFFFFF", away_secondary: "#FFFFFF", home_badge: "shield", away_badge: "shield",
    home_score: m.home_score, away_score: m.away_score,
    events: JSON.parse(m.events ?? "[]") as MatchDetail["events"], commentary: JSON.parse(m.commentary ?? "[]") as string[],
    player_ratings: JSON.parse(m.player_ratings ?? "{}") as Record<string, number>,
    home_lineup_data: homeLineup, away_lineup_data: awayLineup,
    possession_home: m.possession_home, weather: m.weather, temperature: (await resolveWeatherForDate(db, m.kickoff_at))?.temperature ?? null,
    simulated_at: m.simulated_at,
    attendance: null, stadium_name: null, pitch_condition: null, absences: [], isLocalDerby: false,
  };
}

/** Dresy podle sestavy, 1 až 16: z klubů by si hráči přivezli stejná čísla. */
function numbered(lineup: DetailLineup | null): DetailLineup | null {
  if (!lineup) return null;
  const withNumbers = (list: DetailPlayer[], from: number) => list.map((p, i) => ({ ...p, squadNumber: from + i }));
  return { ...lineup, starters: withNumbers(lineup.starters, 1), subs: withNumbers(lineup.subs, lineup.starters.length + 1) };
}
