/** Kdo z nominace na zápas opravdu jede: zdravý, puštěný a klub ten den nehraje. */

import type { PlayerPosition } from "@okresni-masina/shared";
import { MAX_PER_CLUB, SQUAD_SIZE, travellingSquad, type VeteranCandidate } from "./rules";
import { loadPool, type PoolPlayer, type ReleaseState, type SquadRow } from "./store";

export interface NominatedRow {
  squad_id: string;
  player_id: string;
  /** Klub, který o hráči rozhoduje. */
  team_id: string;
  position: PlayerPosition;
  /** Pořadí v nominaci. null = v nominaci není. */
  place: number | null;
  /** Kolikátého ho přizvala hra, když nominovaní nestačili. 0 = nepřizvala. */
  called_up: number;
  release: ReleaseState;
  decided_by: "coach" | "ai" | null;
  asked_at: string | null;
  mood: number;
  apps: number;
  goals: number;
}

/** Řádek `vp` hráče, se kterým výběr počítá: nominoval ho vedoucí, nebo ho přizvala hra. */
export const IN_SQUAD = "(vp.place IS NOT NULL OR vp.called_up > 0)";
/** Pořadí řádků `vp`: šestnáctka, náhradníci, přizvaní. */
export const SQUAD_ORDER = "vp.place IS NULL, vp.place, vp.called_up";

export const isReserve = (place: number | null) => place === null || place > SQUAD_SIZE;

export interface SquadState {
  /** Hráči ligy, volný je zdravý a puštěný. Kdo hraje v den zápasu za klub, tu volný zůstává. */
  candidates: PoolPlayer[];
  /** Nominace v pořadí vedoucího, za ní hráči přizvaní hrou. */
  nominated: NominatedRow[];
  /** Koho jeho klub nepustil, i když ho vedoucí z nominace mezitím vyřadil. */
  refused: Set<string>;
  /** Kluby, které v den zápasu hrají samy. */
  busy: Set<string>;
  injured: Set<string>;
  /** Kdo by na zápas jel. */
  going: string[];
}

/** Den, kdy výběr hraje příště. null = už nehraje. */
async function nextMatchDay(db: D1Database, squadId: string): Promise<string | null> {
  const row = await db.prepare(
    "SELECT MIN(kickoff_at) AS at FROM veteran_matches WHERE status = 'scheduled' AND ? IN (home_squad_id, away_squad_id)",
  ).bind(squadId).first<{ at: string | null }>();
  return row?.at?.slice(0, 10) ?? null;
}

/** Všechno, podle čeho se pozná, kdo jede. Bez `day` platí nejbližší zápas výběru, null = na den zápasu se nehledí. */
export async function loadSquadState(db: D1Database, squad: SquadRow, day?: string | null): Promise<SquadState> {
  const matchDay = day === undefined ? await nextMatchDay(db, squad.id) : day;
  const [pool, all, busy] = await Promise.all([
    loadPool(db, squad.league_id),
    db.prepare(`SELECT * FROM veteran_players vp WHERE vp.squad_id = ? ORDER BY ${SQUAD_ORDER}`).bind(squad.id).all<NominatedRow>().then((r) => r.results),
    matchDay ? busyClubs(db, squad.league_id, matchDay) : new Set<string>(),
  ]);
  const nominated = all.filter((r) => r.place !== null || r.called_up > 0);
  const clubOf = new Map(pool.map((p) => [p.playerId, p.clubId]));
  // Rozhodnutí patří klubu, ne hráči: po přestupu se rozhoduje znovu.
  const refusals = all.filter((r) => r.release === "refused" && clubOf.get(r.player_id) === r.team_id);
  const refused = new Set(refusals.map((r) => r.player_id));
  const listed = new Set(nominated.map((r) => r.player_id));
  // Klub, který už dva hráče nepustil, o dalšího hra nežádá. Vedoucí ho nominovat může.
  const closed = (p: PoolPlayer) => !listed.has(p.playerId) && refusals.filter((r) => r.team_id === p.clubId).length >= MAX_PER_CLUB;
  const candidates = pool.map((p) => ({ ...p, available: p.available && !refused.has(p.playerId) && !closed(p) }));
  // Kdo z ligy odešel, zůstane jako prázdné místo, ať za něj jde někdo na stejný post.
  const left = nominated.filter((r) => !clubOf.has(r.player_id))
    .map((r): VeteranCandidate => ({ playerId: r.player_id, clubId: "", position: r.position, age: 0, rating: 0, available: false }));
  const free = [...candidates.map((c) => ({ ...c, available: c.available && !busy.has(c.clubId) })), ...left];
  return {
    candidates, nominated, refused, busy, injured: new Set(pool.filter((p) => !p.available).map((p) => p.playerId)),
    going: travellingSquad(nominated.map((r) => r.player_id), free),
  };
}

/** Kluby ligy, které mají v daný den soutěžní zápas. Jejich hráči zůstávají doma. */
async function busyClubs(db: D1Database, leagueId: string, day: string): Promise<Set<string>> {
  const rows = await db.prepare(
    `SELECT m.home_team_id AS home, m.away_team_id AS away FROM matches m JOIN season_calendar sc ON sc.id = m.calendar_id
      WHERE sc.league_id = ?1 AND substr(sc.scheduled_at, 1, 10) = ?2
     UNION ALL
     SELECT hc.team_id, ac.team_id FROM cup_matches cm LEFT JOIN cup_teams hc ON hc.id = cm.home_cup_team_id LEFT JOIN cup_teams ac ON ac.id = cm.away_cup_team_id
      WHERE substr(cm.scheduled_at, 1, 10) = ?2
     UNION ALL
     SELECT home_team_id, away_team_id FROM tournament_matches WHERE substr(scheduled_at, 1, 10) = ?2`,
  ).bind(leagueId, day).all<{ home: string | null; away: string | null }>();
  return new Set(rows.results.flatMap((r) => [r.home, r.away]).filter((id): id is string => !!id));
}
