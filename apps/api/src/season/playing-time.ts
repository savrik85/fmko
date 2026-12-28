/**
 * Kdo hraje, roste rychleji než ten, kdo sedí: číslo, kterým se hráčům do 21 let násobí počet
 * pokusů o zlepšení na tréninku. Počítá se z minut za poslední čtyři týdny a platí pro áčko, U21
 * i hostování, u lidských klubů i AI (docs/superpowers/specs/2026-12-28-u21-coach-design.md, oddíl 2).
 *
 * Měřeno na kopii produkce 28. 12. 2026: průměrný kluk v lidské U21 má 0,86, na hostování 1,06.
 */
import { shiftGameDay } from "../lib/game-time";
import { logger } from "../lib/logger";

const M = "playing-time";

export const PLAYING_TIME = { windowDays: 28, minMatches: 3, floor: 0.65, span: 0.55, u21Weight: 0.7, maxAge: 21 } as const;

export interface PlayingTime {
  /** Skutečné minuty bez vah. */
  minutes: number;
  /** Zápasy dnešního týmu, ve kterých hráč mohl nastoupit. */
  matches: number;
  /** Jaký díl z těch zápasů odehrál, 0 až 1. */
  played: number;
  /** Násobek počtu pokusů o zlepšení na tréninku. */
  factor: number;
}

/** Do tří zápasů se nedá poznat, jestli hráč sedí, nebo se teprve začalo hrát: číslo 1. */
export function playingTimeFactor(weightedMinutes: number, matches: number): number {
  if (matches < PLAYING_TIME.minMatches) return 1;
  return PLAYING_TIME.floor + PLAYING_TIME.span * Math.min(1, weightedMinutes / (90 * matches));
}

type PlayerRow = { id: string; joined: string | null };
type MatchRow = { day: string; absences: string | null };
type MinutesRow = { player_id: string; minutes: number; team_type: string; day: string };

/**
 * Minuty hráčů týmu, bez `maxAge` do 21 let. `today` se nepočítá, takže ráno i večer vyjde totéž.
 * Liga a pohár dospělých mají plnou váhu, U21 nižší. Přátelák nemá kalendář a halový turnaj
 * není v žádné z obou tabulek, takže se nepočítají.
 */
export async function loadPlayingTime(
  db: D1Database, teamId: string, today: string, maxAge: number = PLAYING_TIME.maxAge,
): Promise<Map<string, PlayingTime>> {
  const from = shiftGameDay(today, -PLAYING_TIME.windowDays);
  const to = shiftGameDay(today, -1);
  try {
    const [players, matches, minutes] = await db.batch([
      // Příchod do klubu, ne do týmu: přesun mezi áčkem a U21 z hráče nováčka nedělá.
      db.prepare(
        `SELECT p.id, (SELECT MAX(substr(pc.joined_at, 1, 10)) FROM player_contracts pc
             WHERE pc.player_id = p.id AND pc.is_active = 1 AND pc.team_id IN (
               SELECT id FROM teams WHERE id = ?1 OR parent_team_id = ?1 OR id = (SELECT parent_team_id FROM teams WHERE id = ?1))) AS joined
           FROM players p WHERE p.team_id = ?1 AND p.age <= ?2 AND (p.status IS NULL OR p.status = 'active')`,
      ).bind(teamId, maxAge),
      // Plus před `m.status` vyřadí index podle stavu: databáze by jinak četla všechny odehrané zápasy hry.
      db.prepare(
        `SELECT substr(sc.scheduled_at, 1, 10) AS day, m.absences FROM matches m JOIN season_calendar sc ON sc.id = m.calendar_id
           WHERE (m.home_team_id = ?1 OR m.away_team_id = ?1) AND +m.status = 'simulated' AND substr(sc.scheduled_at, 1, 10) BETWEEN ?2 AND ?3
         UNION ALL
         SELECT substr(cm.scheduled_at, 1, 10), cm.absences
           FROM cup_teams ct JOIN cup_matches cm ON cm.cup_id = ct.cup_id AND ct.id IN (cm.home_cup_team_id, cm.away_cup_team_id)
           WHERE ct.team_id = ?1 AND cm.status = 'simulated' AND substr(cm.scheduled_at, 1, 10) BETWEEN ?2 AND ?3`,
      ).bind(teamId, from, to),
      // Pohár má u hráče id z `cup_teams`, liga id týmu.
      db.prepare(
        `SELECT s.player_id, s.minutes_played AS minutes, COALESCE(st.team_type, 'senior') AS team_type,
                substr(COALESCE(sc.scheduled_at, cm.scheduled_at), 1, 10) AS day
           FROM players p
           JOIN match_player_stats s ON s.player_id = p.id
           LEFT JOIN matches m ON m.id = s.match_id
           LEFT JOIN season_calendar sc ON sc.id = m.calendar_id
           LEFT JOIN cup_matches cm ON cm.id = s.match_id
           LEFT JOIN cup_teams ct ON ct.id = s.team_id
           LEFT JOIN teams st ON st.id = COALESCE(ct.team_id, s.team_id)
          WHERE p.team_id = ?1 AND p.age <= ?4 AND substr(COALESCE(sc.scheduled_at, cm.scheduled_at), 1, 10) BETWEEN ?2 AND ?3`,
      ).bind(teamId, from, to, maxAge),
    ]);
    return playingTimes(players.results as PlayerRow[], matches.results as MatchRow[], minutes.results as MinutesRow[]);
  } catch (e) {
    // Bez čísla se trénuje dál jako dřív, minuty za výpadek nemůžou.
    logger.warn({ module: M, teamId }, "minuty hráčů", e);
    return new Map();
  }
}

function playingTimes(players: PlayerRow[], matches: MatchRow[], minutes: MinutesRow[]): Map<string, PlayingTime> {
  const played = matches.map((m) => ({ day: m.day, absent: absentIds(m.absences) }));
  const result = new Map<string, PlayingTime>();
  for (const p of players) {
    // Den příchodu se nepočítá, hráč přišel až po zápase nebo po uzavření sestavy.
    const since = (day: string) => !p.joined || day > p.joined;
    const own = minutes.filter((r) => r.player_id === p.id && since(r.day));
    const total = own.reduce((sum, r) => sum + r.minutes, 0);
    const weighted = own.reduce((sum, r) => sum + r.minutes * (r.team_type === "u21" ? PLAYING_TIME.u21Weight : 1), 0);
    const count = played.filter((m) => since(m.day) && !m.absent.has(p.id)).length;
    result.set(p.id, {
      minutes: total, matches: count,
      played: count > 0 ? Math.min(1, total / (90 * count)) : 0,
      factor: playingTimeFactor(weighted, count),
    });
  }
  return result;
}

/** Kdo v zápase chyběl (zranění, stopka, volno, omluvenka). */
function absentIds(raw: string | null): Set<string> {
  if (!raw) return new Set();
  try {
    return new Set((JSON.parse(raw) as Array<{ playerId?: string }>).flatMap((a) => (a.playerId ? [a.playerId] : [])));
  } catch (e) {
    logger.warn({ module: M }, "absence v zápase nejdou přečíst", e);
    return new Set();
  }
}

/** Jaký díl posledních zápasů kdo v týmu odehrál. I u hráčů nad 21 let, které do U21 pustila výjimka. */
export async function loadRecentShare(db: D1Database, teamId: string, today: string): Promise<Record<string, number>> {
  const time = await loadPlayingTime(db, teamId, today, 99);
  return Object.fromEntries([...time].map(([id, t]) => [id, t.played]));
}
