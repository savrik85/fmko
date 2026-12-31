/** Liga veteránů: data pro stránku soutěže, pro vedoucího výběru a pro detail zápasu. */

import { pickAutoEleven, type AutoLineupPick, type PlayerPosition } from "@okresni-masina/shared";
import { loadMatchLook } from "../lib/match-look";
import { resolveWeatherForDate } from "../season/season-weather";
import { loadCandidates, squadOfManager } from "./election";
import { readLineup, type SquadLineup } from "./lineup";
import {
  APPEARANCE_FEE, eligibleIds, FAVOR_PER_START, groupPrizes, MAX_PER_CLUB, MAX_RESERVES, MIN_KEEPERS, SQUAD_SIZE, suggestSquad,
  VETERAN_MIN_AGE, WINNER_REPUTATION, YOUTH_PCT_MAX, youthTrainingPct,
} from "./rules";
import { freeLocalNames } from "./squad-names";
import { latestCup, loadMatches, loadPool, loadSquads, loadStarts, type CupRow, type PoolPlayer, type ReleaseState, type SquadRow, type VeteranMatchRow } from "./store";
import { groupNumbers, groupTable, type TableRow } from "./table";
import { isReserve, loadSquadState } from "./travel";
import { loadVeteranTeachers, type VeteranTeachers } from "./youth-training";

const RULES = {
  minAge: VETERAN_MIN_AGE, squadSize: SQUAD_SIZE, maxPerClub: MAX_PER_CLUB, minKeepers: MIN_KEEPERS, maxReserves: MAX_RESERVES,
  fee: APPEARANCE_FEE, favor: FAVOR_PER_START, youthPct: youthTrainingPct(1), youthPctMax: YOUTH_PCT_MAX, winner: WINNER_REPUTATION,
};

/** Liga vlastní barvy nemá, na hřišti i v rozpisu se ale výběry skupiny musí poznat. */
const SQUAD_COLORS = ["#2D5F2D", "#B3402E", "#2F5D8A", "#B8860B", "#6B4C8A"];
const SCORERS_SHOWN = 20;

export interface SquadRef { squadId: string; leagueId: string; name: string; league: string; color: string }

export interface MatchView {
  id: string; group: number; round: number; kickoffAt: string; status: VeteranMatchRow["status"];
  home: SquadRef; away: SquadRef; homeScore: number | null; awayScore: number | null;
}

export interface SquadPlayer {
  playerId: string; name: string; clubId: string; club: string; position: PlayerPosition; age: number;
  reserve: boolean;
  /** Podle dnešního stavu pojede na nejbližší zápas. */
  going: boolean;
  /** Proč nejede ten, kdo by jinak jel. */
  reason: "refused" | "injured" | "busy" | null;
  release: ReleaseState;
  canDecide: boolean;
  apps: number; goals: number;
}

export interface MineView extends SquadRef {
  group: number;
  coach: { teamId: string; club: string; manager: string | null } | null;
  isCoach: boolean;
  /** Výběr nikdo nevede a já si ho můžu vzít. */
  canTakeOver: boolean;
  /** Místní názvy, ze kterých si vedoucí může vybrat. Ostatním prázdné. */
  nameIdeas: string[];
  /** Vedoucí už nominaci uložil. */
  nominated: boolean;
  election: {
    open: boolean; standing: boolean; myVote: string | null;
    candidates: Array<{ teamId: string; club: string; manager: string | null; reputation: number; votes: number | null }>;
  };
  players: SquadPlayer[];
  club: {
    starts: number; money: number; prize: number; favor: number; teaching: VeteranTeachers;
    veterans: Array<{ playerId: string; name: string; position: PlayerPosition; age: number; rating: number }>;
  };
}

export interface Overview {
  rules: typeof RULES;
  cup: { id: string; status: CupRow["status"]; votingEndsAt: string; nominationEndsAt: string; rounds: number } | null;
  groups: Array<{ number: number; prize: { winner: number; runnerUp: number }; table: Array<TableRow & { color: string }> }>;
  matches: MatchView[];
  scorers: Array<{ playerId: string; name: string; clubId: string; club: string; squad: string; goals: number; apps: number }>;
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

export async function loadOverview(db: D1Database, teamId: string, now: Date): Promise<Overview> {
  const cup = await latestCup(db);
  if (!cup) return { rules: RULES, cup: null, groups: [], matches: [], scorers: [], mine: null };
  const [squads, matches, scorers] = await Promise.all([
    loadSquads(db, cup.id), loadMatches(db, cup.id),
    db.prepare(
      `SELECT vp.player_id AS playerId, p.first_name || ' ' || p.last_name AS name, t.id AS clubId, t.name AS club, s.name AS squad, vp.goals, vp.apps
         FROM veteran_players vp JOIN veteran_squads s ON s.id = vp.squad_id JOIN players p ON p.id = vp.player_id JOIN teams t ON t.id = vp.team_id
        WHERE s.cup_id = ? AND vp.goals > 0 ORDER BY vp.goals DESC, vp.apps, p.last_name LIMIT ${SCORERS_SHOWN}`,
    ).bind(cup.id).all<Overview["scorers"][number]>(),
  ]);
  const refs = squadRefs(squads);
  return {
    rules: RULES,
    cup: { id: cup.id, status: cup.status, votingEndsAt: cup.voting_ends_at, nominationEndsAt: cup.nomination_ends_at, rounds: cup.rounds },
    groups: groupNumbers(squads).map((group) => ({
      number: group, prize: groupPrizes(group),
      table: groupTable(squads, matches, group).map((row) => ({ ...row, color: refs.get(row.squadId)!.color })),
    })),
    matches: matches.map((m) => matchView(m, refs)),
    scorers: scorers.results,
    mine: await loadMine(db, cup, teamId, refs, matches, now),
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

export interface PlayerVeteranSeason { season: number; squad: string; apps: number; goals: number }

/** Starty hráče za výběry veteránů na jeho profil, od poslední sezóny. */
export async function playerVeteranSeasons(db: D1Database, playerId: string): Promise<PlayerVeteranSeason[]> {
  return (await db.prepare(
    `SELECT c.season_number AS season, s.name AS squad, vp.apps, vp.goals
       FROM veteran_players vp JOIN veteran_squads s ON s.id = vp.squad_id JOIN veteran_cups c ON c.id = s.cup_id
      WHERE vp.player_id = ? AND vp.apps > 0 ORDER BY c.season_number DESC`,
  ).bind(playerId).all<PlayerVeteranSeason>()).results;
}

async function loadMine(
  db: D1Database, cup: CupRow, teamId: string, refs: Map<string, SquadRef>, matches: readonly VeteranMatchRow[], now: Date,
): Promise<MineView | null> {
  const squad = await squadOfManager(db, cup.id, teamId);
  if (!squad) return null;
  const open = cup.status === "voting" && now.toISOString() < cup.voting_ends_at;
  const [candidates, vote, coach, pool, starts, money, teaching] = await Promise.all([
    loadCandidates(db, cup.id),
    db.prepare("SELECT candidate_team_id AS id FROM veteran_votes WHERE squad_id = ? AND team_id = ?").bind(squad.id, teamId).first<{ id: string }>(),
    db.prepare(
      `SELECT t.id AS teamId, t.name AS club, (SELECT m.name FROM managers m WHERE m.team_id = t.id ORDER BY m.created_at LIMIT 1) AS manager
         FROM teams t WHERE t.id = ?`,
    ).bind(squad.coach_team_id ?? "").first<{ teamId: string; club: string; manager: string | null }>(),
    loadPool(db, squad.league_id),
    loadStarts(db, cup.id),
    db.prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total, COALESCE(SUM(CASE WHEN type = 'veteran_prize' THEN amount END), 0) AS prize FROM transactions
        WHERE team_id = ?1 AND ((type = 'veteran_fee' AND reference_id IN (SELECT id FROM veteran_matches WHERE cup_id = ?2))
           OR (type = 'veteran_prize' AND reference_id = ?2 || '-prize'))`,
    ).bind(teamId, cup.id).first<{ total: number; prize: number }>(),
    loadVeteranTeachers(db, teamId),
  ]);
  const own = candidates.filter((c) => c.squad_id === squad.id);
  // Hlasy jsou tajné, dokud se volí. Kandidáti chodí od nejvíc hlasů, i pořadí by proto prozradilo, kdo vede.
  if (open) own.sort((a, b) => a.club.localeCompare(b.club, "cs"));
  const isCoach = squad.coach_team_id === teamId;
  const ownStarts = starts.get(squad.id)?.get(teamId) ?? 0;
  return {
    ...refs.get(squad.id)!,
    group: squad.group_no,
    coach,
    isCoach,
    canTakeOver: !squad.coach_team_id && (cup.status === "nomination" || cup.status === "playing"),
    nameIdeas: isCoach ? await loadNameIdeas(db, squad, [...refs.values()]) : [],
    nominated: !!squad.nominated_at,
    election: {
      open, standing: own.some((c) => c.team_id === teamId), myVote: vote?.id ?? null,
      candidates: own.map((c) => ({ teamId: c.team_id, club: c.club, manager: c.manager, reputation: c.reputation, votes: open ? null : c.votes })),
    },
    players: cup.status === "playing" || cup.status === "finished" ? await loadPlayers(db, squad, teamId, nextOf(squad.id, matches)) : [],
    club: {
      starts: ownStarts, money: money?.total ?? 0, prize: money?.prize ?? 0, favor: ownStarts * FAVOR_PER_START, teaching,
      veterans: pool.filter((p) => p.clubId === teamId && p.age >= VETERAN_MIN_AGE).sort((a, b) => b.rating - a.rating)
        .map((p) => ({ playerId: p.playerId, name: p.name, position: p.position, age: p.age, rating: p.rating })),
    },
  };
}

/** Místní názvy okresu bez těch, pod kterými hraje jiný výběr. */
async function loadNameIdeas(db: D1Database, squad: SquadRow, all: readonly SquadRef[]): Promise<string[]> {
  const league = await db.prepare("SELECT district FROM leagues WHERE id = ?").bind(squad.league_id).first<{ district: string }>();
  return freeLocalNames(league?.district ?? "", all.filter((s) => s.squadId !== squad.id).map((s) => s.name));
}

/** Nominace s tím, kdo opravdu jede. Když má výběr odehráno, ti, kdo hráli. */
async function loadPlayers(db: D1Database, squad: SquadRow, teamId: string, next: VeteranMatchRow | null): Promise<SquadPlayer[]> {
  if (!next) {
    const played = (await db.prepare(
      `SELECT vp.player_id AS playerId, p.first_name || ' ' || p.last_name AS name, t.id AS clubId, t.name AS club, vp.position, p.age, vp.release, vp.apps, vp.goals
         FROM veteran_players vp JOIN players p ON p.id = vp.player_id JOIN teams t ON t.id = vp.team_id
        WHERE vp.squad_id = ? AND vp.apps > 0 ORDER BY vp.apps DESC, vp.goals DESC, p.last_name`,
    ).bind(squad.id).all<Pick<SquadPlayer, "playerId" | "name" | "clubId" | "club" | "position" | "age" | "release" | "apps" | "goals">>()).results;
    return played.map((p) => ({ ...p, reserve: false, going: false, reason: null, canDecide: false }));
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
      ...identity(player), reserve: isReserve(row.place), going, release, canDecide: settled && player.clubId === teamId, apps: row.apps, goals: row.goals,
      reason: going ? null : release === "refused" ? "refused" : state.injured.has(row.player_id) ? "injured" : state.busy.has(player.clubId) ? "busy" : null,
    }];
  });
  const extra = state.going.filter((id) => !state.nominated.some((r) => r.player_id === id)).map((id): SquadPlayer => ({
    ...identity(byId.get(id)!), reserve: true, going: true, reason: null, release: "asked", canDecide: false, apps: 0, goals: 0,
  }));
  return [...listed, ...extra];
}

const identity = (p: PoolPlayer) => ({ playerId: p.playerId, name: p.name, clubId: p.clubId, club: p.club, position: p.position, age: p.age });

export interface CoachPlayer {
  playerId: string; name: string; clubId: string; club: string; position: PlayerPosition; age: number; rating: number;
  /** Zaokrouhlená na desítky, jako u každého cizího hráče. */
  condition: number;
  injured: boolean;
  refused: boolean;
  /** V nominaci není, přizvala ho hra, protože nominovaní na zápas nestačí. */
  calledUp: boolean;
}

export interface CoachView {
  squad: SquadRef & { group: number };
  rules: typeof RULES;
  status: CupRow["status"];
  nominationEndsAt: string;
  saved: boolean;
  players: CoachPlayer[];
  /** Uložené pořadí: 16 hráčů, za nimi náhradníci. */
  order: string[];
  suggestion: string[];
  /** Kdo by dnes jel. */
  going: string[];
  lineup: SquadLineup | null;
  autoLineup: { formation: string; starters: AutoLineupPick[] };
  nextMatch: MatchView | null;
}

/** Podklady pro vedoucího výběru. null = tenhle klub žádný výběr nevede. */
export async function loadCoachView(db: D1Database, teamId: string): Promise<CoachView | null> {
  const cup = await latestCup(db);
  const squads = cup ? await loadSquads(db, cup.id) : [];
  const squad = squads.find((s) => s.coach_team_id === teamId);
  if (!cup || !squad) return null;
  const next = nextOf(squad.id, await loadMatches(db, cup.id));
  // Dokud se nominuje, na zápasy klubů v den zápasu se nehledí: nominace platí na celou soutěž.
  const { candidates, nominated, refused, injured, going } = await loadSquadState(db, squad, next && cup.status === "playing" ? next.kickoff_at.slice(0, 10) : null);
  const shown = new Set([...eligibleIds(candidates), ...nominated.map((r) => r.player_id), ...going]);
  const order = nominated.filter((r) => r.place !== null).map((r) => r.player_id);
  const refs = squadRefs(squads);
  const { squad: chosen, reserves } = suggestSquad(candidates);
  const eleven = pickAutoEleven(candidates.filter((p) => going.includes(p.playerId)).map((p) => ({ id: p.playerId, position: p.position, rating: p.rating })));
  return {
    squad: { ...refs.get(squad.id)!, group: squad.group_no },
    rules: RULES,
    status: cup.status,
    nominationEndsAt: cup.nomination_ends_at,
    saved: !!squad.nominated_at,
    players: candidates.filter((p) => shown.has(p.playerId)).sort((a, b) => b.rating - a.rating || a.name.localeCompare(b.name, "cs"))
      .map((p) => ({
        ...identity(p), rating: p.rating, condition: Math.round(p.condition / 10) * 10, injured: injured.has(p.playerId), refused: refused.has(p.playerId),
        calledUp: going.includes(p.playerId) && !order.includes(p.playerId),
      })),
    order,
    suggestion: [...chosen, ...reserves],
    going,
    lineup: readLineup(squad.lineup),
    autoLineup: { formation: eleven.formation, starters: eleven.picks },
    nextMatch: next ? matchView(next, refs) : null,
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
