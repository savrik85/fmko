/**
 * Kdo má nastoupit v příštím ligovém zápase, jak to ráno vypadá: uložená sestava, jinak nejlepší dostupní.
 * Bez zraněných, hráčů se stopkou a omluvených. Čte z toho masér, koho promasírovat a co odpovědět trenérovi.
 */
import { pickAutoEleven } from "@okresni-masina/shared";
import { mostFamiliarFormation, readFamiliarity } from "../engine/chemistry";
import { getAbsentPlayersMap } from "../events/match-absences";
import { logger } from "../lib/logger";

const M = "match-squad";
/** Základ a sedm náhradníků (match-runner.ts MAX_MATCHDAY_SQUAD). */
const BENCH_SIZE = 7;

export interface SquadMember { id: string; name: string; condition: number }
export interface MatchSquad { start: SquadMember[]; bench: SquadMember[] }

function parseList(raw: string | null, what: string): unknown[] | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? v : null;
  } catch (e) {
    logger.warn({ module: M }, `parse ${what}`, e);
    return null;
  }
}

/** Kdo je v sestavě áčka na zápas: přesná sestava na kolo, jinak poslední ruční (jako match-runner). */
export async function loadLineupIds(db: D1Database, teamId: string, matchId: string): Promise<{ start: Set<string>; bench: Set<string> | null } | null> {
  const row = await db.prepare(
    `SELECT l.players_data, l.bench_data FROM lineups l
      WHERE l.team_id = ?1 AND (l.calendar_id = (SELECT calendar_id FROM matches WHERE id = ?2) OR l.is_auto = 0)
      ORDER BY l.calendar_id = (SELECT calendar_id FROM matches WHERE id = ?2) DESC, l.is_auto ASC, l.submitted_at DESC, l.id ASC
      LIMIT 1`,
  ).bind(teamId, matchId).first<{ players_data: string | null; bench_data: string | null }>()
    .catch((e) => { logger.warn({ module: M }, `sestava ${teamId}`, e); return null; });
  if (!row) return null;
  const start = (parseList(row.players_data, "sestava") ?? []) as { playerId?: string }[];
  // Bez uložené lavičky ji před zápasem vybere automat: kdo na ní bude, se neví.
  const bench = parseList(row.bench_data, "lavička");
  return {
    start: new Set(start.map((p) => p.playerId).filter((id): id is string => typeof id === "string")),
    bench: bench ? new Set(bench.filter((id): id is string => typeof id === "string")) : null,
  };
}

/** Základ a lavička na zápas z těch, kdo opravdu můžou. Chyba databáze jde ven: podle půlky dat se masírovat nemá. */
export async function expectedMatchSquad(db: D1Database, teamId: string, matchId: string, today: string): Promise<MatchSquad> {
  const [match, rows, lineup] = await Promise.all([
    db.prepare("SELECT m.calendar_id, sc.scheduled_at FROM matches m JOIN season_calendar sc ON sc.id = m.calendar_id WHERE m.id = ?")
      .bind(matchId).first<{ calendar_id: string; scheduled_at: string }>(),
    db.prepare(
      `SELECT p.id, p.first_name, p.last_name, p.position, COALESCE(p.overall_rating, 0) AS rating,
              COALESCE(json_extract(p.life_context, '$.condition'), 100) AS cond
         FROM players p
        WHERE p.team_id = ? AND (p.status IS NULL OR p.status = 'active') AND COALESCE(p.suspended_matches, 0) = 0
          AND NOT EXISTS (SELECT 1 FROM injuries i WHERE i.player_id = p.id AND i.days_remaining > 0)
        ORDER BY p.overall_rating DESC, p.id`,
    ).bind(teamId).all<{ id: string; first_name: string; last_name: string; position: string; rating: number; cond: number }>(),
    loadLineupIds(db, teamId, matchId),
  ]);
  const excused = match
    ? await getAbsentPlayersMap(db, teamId, {
      matchKey: match.calendar_id, isFriendly: false, scheduledAt: match.scheduled_at, gameDate: `${today}${match.scheduled_at.slice(10)}`,
    })
    : new Map<string, unknown>();
  const available = rows.results.filter((p) => !excused.has(p.id));

  const chosen = lineup && lineup.start.size > 0 ? lineup : null;
  const startIds = chosen?.start ?? new Set(pickAutoEleven(
    available.map((p) => ({ id: p.id, position: p.position, rating: p.rating })),
    mostFamiliarFormation((await readFamiliarity(db, teamId)).formation),
  ).picks.map((pick) => pick.playerId));
  const rest = available.filter((p) => !startIds.has(p.id));
  const bench = chosen?.bench ? rest.filter((p) => chosen.bench!.has(p.id)) : rest.slice(0, BENCH_SIZE);
  const toMember = (p: (typeof available)[number]): SquadMember => ({ id: p.id, name: `${p.first_name} ${p.last_name}`, condition: Math.round(p.cond) });
  return { start: available.filter((p) => startIds.has(p.id)).map(toMember), bench: bench.map(toMember) };
}

/** Koho promasírovat: nejunavenější ze základu, potom z lavičky. Kdo má 100 %, masáž nepotřebuje. */
export function pickForMassage(squad: MatchSquad, max: number): SquadMember[] {
  const tired = (players: SquadMember[]) => players.filter((p) => p.condition < 100).sort((a, b) => a.condition - b.condition);
  return [...tired(squad.start), ...tired(squad.bench)].slice(0, max);
}
