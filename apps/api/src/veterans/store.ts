/** Liga veteránů: tvary řádků a dotazy, které sdílejí moduly soutěže. */

import { FORM_BASELINE } from "../engine/form";
import type { PlayerPosition } from "@okresni-masina/shared";
import type { OptionalPushKeys } from "../community/phone-push";
import type { Bindings } from "../index";
import { nominationScore, type VeteranCandidate } from "./rules";
import { VETERAN_MIN_AGE } from "./rules";

export const M = "veterans";
export const CUP_TITLE = "Liga veteránů";
export const VETERANS_PATH = "/veterani";
/** Kontakt v Telefonu, od kterého klubům chodí zprávy o výběru. Vlákno má `participant_id` = `vl-<id ročníku>`. */
export const CONTACT = "Výběr veteránů";
export const PARTICIPANT_PREFIX = "vl-";

export type VeteranEnv = Pick<Bindings, "DB">
  & Partial<Pick<Bindings, "AI" | "MATCH_QUEUE" | "CACHE_KV" | "GEMINI_API_KEY" | "AI_GATEWAY_URL" | "CARP_TEST_CLOCK">> & OptionalPushKeys;

/** Lidské áčko v běžící soutěži (`teams t JOIN leagues l`). */
export const HUMAN_CLUB = `t.user_id IS NOT NULL AND t.user_id != 'ai' AND t.parent_team_id IS NULL
  AND (t.team_type IS NULL OR t.team_type != 'u21') AND COALESCE(l.waiting, 0) = 0`;

/** Výsledek změny, kterou chce manažer. `error` čte rovnou člověk. */
export type Outcome = { ok: true } | { ok: false; error: string };

export interface CupRow {
  id: string;
  season_number: number;
  status: "nomination" | "playing" | "finished" | "cancelled";
  nomination_ends_at: string;
  rounds: number;
  finished_at: string | null;
}

export interface SquadRow {
  id: string;
  cup_id: string;
  league_id: string;
  /** Jméno výběru, třeba „Zlatá stezka“ (squad-names.ts). */
  name: string;
  /** Dnešní název ligy, během sezóny se mění podle sponzora. */
  league_name: string;
  group_no: number;
  strength: number;
  place: number | null;
  prize: number | null;
}

export interface VeteranMatchRow {
  id: string;
  cup_id: string;
  group_no: number;
  round: number;
  kickoff_at: string;
  home_squad_id: string;
  away_squad_id: string;
  status: "scheduled" | "simulated";
  home_score: number | null;
  away_score: number | null;
}

export type ReleaseState = "asked" | "released" | "refused";

export interface PoolPlayer extends VeteranCandidate {
  name: string;
  lastName: string;
  club: string;
  condition: number;
  /** Průměrná známka z posledních zápasů za klub, null = nehrál. */
  clubMark: number | null;
}

/** Poslední ročník, i dohraný. Zrušený se nepočítá. */
export async function latestCup(db: D1Database): Promise<CupRow | null> {
  return db.prepare("SELECT * FROM veteran_cups WHERE status != 'cancelled' ORDER BY season_number DESC LIMIT 1").first<CupRow>();
}

/** Ročník, který ještě běží. */
export async function activeCup(db: D1Database): Promise<CupRow | null> {
  return db.prepare("SELECT * FROM veteran_cups WHERE status NOT IN ('finished','cancelled') ORDER BY season_number DESC LIMIT 1").first<CupRow>();
}

/** Začátek dotazu na `SquadRow`. */
export const SELECT_SQUAD = "SELECT s.*, COALESCE(l.name, '') AS league_name FROM veteran_squads s LEFT JOIN leagues l ON l.id = s.league_id";

/** Výběr `s`, kterého ještě čeká zápas. Po posledním už klubům není o čem rozhodovat. */
export const SQUAD_STILL_PLAYS = `EXISTS (SELECT 1 FROM veteran_matches vm
  WHERE vm.cup_id = s.cup_id AND vm.status = 'scheduled' AND s.id IN (vm.home_squad_id, vm.away_squad_id))`;

export async function loadSquads(db: D1Database, cupId: string): Promise<SquadRow[]> {
  return (await db.prepare(`${SELECT_SQUAD} WHERE s.cup_id = ? ORDER BY s.group_no, s.strength DESC, s.id`).bind(cupId).all<SquadRow>()).results;
}

/** Výběr ligy, ve které klub s manažerem hraje. AI klub ani U21 žádný nemá. */
export async function squadOfManager(db: D1Database, cupId: string, teamId: string): Promise<SquadRow | null> {
  return db.prepare(
    `SELECT s.*, l.name AS league_name FROM veteran_squads s JOIN teams t ON t.league_id = s.league_id JOIN leagues l ON l.id = t.league_id
      WHERE s.cup_id = ? AND t.id = ? AND ${HUMAN_CLUB}`,
  ).bind(cupId, teamId).first<SquadRow>();
}

/** Zápasy ročníku podle času, bez sestav a průběhu. */
export async function loadMatches(db: D1Database, cupId: string): Promise<VeteranMatchRow[]> {
  return (await db.prepare(
    `SELECT id, cup_id, group_no, round, kickoff_at, home_squad_id, away_squad_id, status, home_score, away_score
       FROM veteran_matches WHERE cup_id = ? ORDER BY kickoff_at, group_no, id`,
  ).bind(cupId).all<VeteranMatchRow>()).results;
}

/**
 * Kolik startů mají kluby v zápasech svého výběru: výběr → klub → starty. Počítá se z plateb za start, ty zůstanou
 * klubu i po prodeji hráče.
 */
export async function loadStarts(db: D1Database, cupId: string): Promise<Map<string, Map<string, number>>> {
  const rows = (await db.prepare(
    `SELECT s.id AS squad_id, x.team_id, COUNT(*) AS starts FROM veteran_matches m
       JOIN transactions x ON x.reference_id = m.id AND x.type = 'veteran_fee'
       JOIN teams t ON t.id = x.team_id
       JOIN veteran_squads s ON s.cup_id = m.cup_id AND s.league_id = t.league_id AND s.id IN (m.home_squad_id, m.away_squad_id)
      WHERE m.cup_id = ? GROUP BY s.id, x.team_id ORDER BY starts DESC, x.team_id`,
  ).bind(cupId).all<{ squad_id: string; team_id: string; starts: number }>()).results;
  const bySquad = new Map<string, Map<string, number>>();
  for (const r of rows) bySquad.set(r.squad_id, (bySquad.get(r.squad_id) ?? new Map<string, number>()).set(r.team_id, r.starts));
  return bySquad;
}

interface PoolRow {
  id: string; first_name: string; last_name: string; team_id: string; club: string; position: PlayerPosition; age: number; overall_rating: number;
  condition: number; injured: number;
}

const POOL_COLUMNS = `p.id, p.first_name, p.last_name, p.team_id, t.name AS club, p.position, p.age, p.overall_rating,
  COALESCE(json_extract(p.life_context, '$.condition'), 100) AS condition,
  EXISTS (SELECT 1 FROM injuries i WHERE i.player_id = p.id AND i.days_remaining > 0) AS injured`;

function toPoolPlayer(r: PoolRow, marks: readonly number[]): PoolPlayer {
  return {
    playerId: r.id, clubId: r.team_id, club: r.club, name: `${r.first_name} ${r.last_name}`, lastName: r.last_name,
    position: r.position, age: r.age, rating: r.overall_rating, condition: r.condition, available: !r.injured,
    score: nominationScore(r.overall_rating, r.position, marks),
    clubMark: marks.length ? Math.round((marks.reduce((sum, m) => sum + m, 0) / marks.length) * 10) / 10 : null,
  };
}

/** Koho má liga na výběr: hráči od 33 let a všichni brankáři (starší nemusí stačit). Hostující patří jinam, zavřená liga stojí celá. */
export async function loadPool(db: D1Database, leagueId: string): Promise<PoolPlayer[]> {
  const from = `FROM players p JOIN teams t ON t.id = p.team_id JOIN leagues l ON l.id = t.league_id AND COALESCE(l.waiting, 0) = 0
      WHERE t.league_id = ? AND t.parent_team_id IS NULL AND (t.team_type IS NULL OR t.team_type != 'u21')
        AND (p.status IS NULL OR p.status = 'active') AND p.loan_from_team_id IS NULL
        AND (p.age >= ${VETERAN_MIN_AGE} OR p.position = 'GK')`;
  const [players, marks] = await Promise.all([
    db.prepare(`SELECT ${POOL_COLUMNS} ${from}`).bind(leagueId).all<PoolRow>(),
    // Stejné zápasy, ze kterých hra počítá formu do ligy (match-runner.ts).
    db.prepare(
      `SELECT player_id, rating FROM (
         SELECT player_id, rating, ROW_NUMBER() OVER (PARTITION BY player_id ORDER BY created_at DESC) AS rn
           FROM match_player_stats WHERE minutes_played >= 20 AND player_id IN (SELECT p.id ${from})
       ) WHERE rn <= ${FORM_BASELINE} ORDER BY player_id, rn`,
    ).bind(leagueId).all<{ player_id: string; rating: number }>(),
  ]);
  const byPlayer = new Map<string, number[]>();
  for (const { player_id, rating } of marks.results) byPlayer.set(player_id, [...(byPlayer.get(player_id) ?? []), rating]);
  return players.results.map((r) => toPoolPlayer(r, byPlayer.get(r.id) ?? []));
}
