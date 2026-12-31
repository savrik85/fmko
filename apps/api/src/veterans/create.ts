/** Založení Ligy veteránů: které ligy hrají, skupiny podle síly, rozpis na soboty a zpráva manažerům. */

import { cupRoundDates } from "../cup/cup";
import { atTime, onWeekday, pragueDay } from "../golden-carp/calendar";
import { logger } from "../lib/logger";
import { kickoffAt, playDays, veteranDates } from "./calendar";
import { messageClub } from "./notify";
import { groupSchedule, splitIntoGroups, squadStrength, suggestSquad } from "./rules";
import { assignNames } from "./squad-names";
import { CUP_TITLE, HUMAN_CLUB, loadPool, M, type CupRow, type VeteranEnv } from "./store";

/** Z ligy, která nedá dohromady ani jedenáctku, by se jen kontumovalo. */
const MIN_SQUAD = 11;
/** Kolo poháru s víc zápasy bere na sobotu většinu klubů, výběry by neměly z čeho skládat. */
const BIG_CUP_ROUND = 16;

export interface CupOptions {
  /** Za kolik dní vyjdou nominace. */
  nominationDays?: number;
  /** Zkrácený ročník: každý s každým jen jednou. Pro start uprostřed sezóny, ať na něj nečeká přelom. */
  once?: boolean;
}

export interface CreateResult { created: boolean; squads: number; rounds: number; reason?: string }

interface PlayingLeague { id: string; name: string; district: string }

/** Ligy dospělých, které v sezóně opravdu hrají: otevřené a s rozpisem. */
async function playingLeagues(db: D1Database, seasonNumber: number): Promise<PlayingLeague[]> {
  return (await db.prepare(
    `SELECT l.id, l.name, l.district FROM leagues l WHERE l.league_type = 'senior' AND COALESCE(l.waiting, 0) = 0
        AND EXISTS (SELECT 1 FROM season_calendar sc WHERE sc.league_id = l.id AND sc.season_number = ?) ORDER BY l.id`,
  ).bind(seasonNumber).all<PlayingLeague>()).results;
}

/** Pod jakým názvem hrál výběr které ligy naposled. */
async function lastNames(db: D1Database): Promise<Map<string, string>> {
  const rows = await db.prepare("SELECT s.league_id, s.name FROM veteran_squads s JOIN veteran_cups c ON c.id = s.cup_id ORDER BY c.season_number, c.created_at")
    .all<{ league_id: string; name: string }>();
  return new Map(rows.results.map((r) => [r.league_id, r.name]));
}

/** Dny, kdy hraje liga, ze které výběry skládáme, nebo velké kolo poháru. */
async function busyDays(db: D1Database, seasonNumber: number, leagueIds: string[]): Promise<Set<string>> {
  const [rounds, cups] = await Promise.all([
    db.prepare(`SELECT DISTINCT substr(scheduled_at, 1, 10) AS day FROM season_calendar WHERE season_number = ? AND league_id IN (${leagueIds.map(() => "?").join(",")})`)
      .bind(seasonNumber, ...leagueIds).all<{ day: string }>(),
    db.prepare("SELECT id, total_rounds FROM cup_competitions WHERE season_number = ?").bind(seasonNumber).all<{ id: string; total_rounds: number }>(),
  ]);
  const days = new Set(rounds.results.map((r) => r.day));
  for (const cup of cups.results) {
    const isBig = (round: number) => 2 ** (cup.total_rounds - round) > BIG_CUP_ROUND;
    const drawn = (await db.prepare("SELECT DISTINCT round, substr(scheduled_at, 1, 10) AS day FROM cup_matches WHERE cup_id = ? AND scheduled_at IS NOT NULL")
      .bind(cup.id).all<{ round: number; day: string }>()).results;
    for (const r of drawn) if (isBig(r.round)) days.add(r.day);
    // Další kola se losují až po odehrání předchozích, do té doby platí jejich plánovaný termín.
    const planned = await cupRoundDates(db, seasonNumber, cup.total_rounds);
    planned.forEach((at, i) => { if (isBig(i + 1) && !drawn.some((r) => r.round === i + 1)) days.add(at.slice(0, 10)); });
  }
  return days;
}

/** Založí ročník sezóny. Podruhé nic. Zprávy manažerům posílá až `announceStart` z hodinového běhu, ať nechodí v noci. */
export async function createVeteranCup(
  db: D1Database, seasonNumber: number, start: Date, { nominationDays, once }: CupOptions = {},
): Promise<CreateResult> {
  const none = (reason: string): CreateResult => ({ created: false, squads: 0, rounds: 0, reason });
  const before = (await db.prepare("SELECT status FROM veteran_cups WHERE season_number = ?").bind(seasonNumber).all<{ status: CupRow["status"] }>()).results;
  if (before.some((c) => c.status !== "cancelled")) return none("ročník už existuje");

  const leagues: Array<PlayingLeague & { strength: number }> = [];
  for (const league of await playingLeagues(db, seasonNumber)) {
    const pool = await loadPool(db, league.id);
    if (suggestSquad(pool).squad.length < MIN_SQUAD) {
      logger.warn({ module: M }, `liga ${league.name} nemá na výběr veteránů ani ${MIN_SQUAD} hráčů, nehraje`);
      continue;
    }
    leagues.push({ ...league, strength: squadStrength(pool) });
  }
  const groups = splitIntoGroups(leagues);
  if (!groups.length) return none(`hrajících lig je jen ${leagues.length}`);

  // Po zrušeném ročníku má nový vlastní id, ať se nepotká s jeho zápasy, platbami ani zprávami.
  const cupId = before.length ? `vet-s${seasonNumber}-${before.length + 1}` : `vet-s${seasonNumber}`;
  const squadId = (leagueId: string) => `${cupId}-${leagueId}`;
  const schedules = groups.map((ids) => groupSchedule(ids, once));
  const rounds = Math.max(...schedules.map((s) => s.length));
  const dates = veteranDates(start, nominationDays);
  const days = playDays(dates.firstDay, rounds, await busyDays(db, seasonNumber, leagues.map((l) => l.id)));
  const last = await lastNames(db);
  // Ligy jednoho okresu si místní názvy rozeberou od nejsilnější.
  const names = assignNames([...leagues].sort((a, b) => b.strength - a.strength).map((l) => ({ id: l.id, district: l.district, last: last.get(l.id) ?? null })));

  await db.batch([
    db.prepare("INSERT INTO veteran_cups (id, season_number, status, nomination_ends_at, rounds) VALUES (?, ?, 'nomination', ?, ?)")
      .bind(cupId, seasonNumber, dates.nominationEndsAt, rounds),
    ...groups.flatMap((ids, g) => ids.map((leagueId) => {
      const league = leagues.find((l) => l.id === leagueId)!;
      return db.prepare("INSERT INTO veteran_squads (id, cup_id, league_id, name, group_no, strength) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(squadId(leagueId), cupId, leagueId, names.get(leagueId)!, g + 1, league.strength);
    })),
    ...schedules.flatMap((schedule, g) => schedule.flatMap((pairs, r) => pairs.map((pair, i) => db.prepare(
      "INSERT INTO veteran_matches (id, cup_id, group_no, round, kickoff_at, home_squad_id, away_squad_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).bind(`${cupId}-g${g + 1}-r${r + 1}-m${i + 1}`, cupId, g + 1, r + 1, kickoffAt(days[r]), squadId(pair.home), squadId(pair.away))))),
  ]);
  logger.info({ module: M }, `${CUP_TITLE} sezóny ${seasonNumber}: ${leagues.length} lig, ${groups.length} skupin, ${rounds} kol od ${days[0]}`);
  return { created: true, squads: leagues.length, rounds };
}

/** „v pondělí 15. 2. ve 20:00“ */
export function whenIn(iso: string): string {
  const day = pragueDay(new Date(iso));
  return `${onWeekday(day)} ${Number(day.slice(8))}. ${Number(day.slice(5, 7))}. ${atTime(iso)}`;
}

/** Než vyjde nominace, dá vědět každému manažerovi, který to ještě neví. Vrací, kolika klubům napsal. */
export async function announceStart(env: VeteranEnv, cup: CupRow): Promise<number> {
  if (cup.status !== "nomination") return 0;
  const clubs = await env.DB.prepare(
    `SELECT t.id, s.name FROM veteran_squads s JOIN teams t ON t.league_id = s.league_id JOIN leagues l ON l.id = t.league_id
      WHERE s.cup_id = ?1 AND ${HUMAN_CLUB}
        AND NOT EXISTS (SELECT 1 FROM district_event_steps d WHERE d.event_id = ?1 AND d.step = 'start:' || t.id) ORDER BY t.id`,
  ).bind(cup.id).all<{ id: string; name: string }>();
  let sent = 0;
  for (const club of clubs.results) {
    const fresh = await messageClub(env, cup.id, club.id, {
      step: "start",
      body: `Začíná ${CUP_TITLE}. Výběry hráčů od 33 let hrají liga proti lize a klub má něco z každého zápasu, který v nich jeho hráč odehraje. `
        + `Za vaši ligu nastoupí výběr ${club.name}. Nominace vyjde ${whenIn(cup.nomination_ends_at)}, potom rozhodneš, koho ze svých hráčů pustíš.`,
      push: { title: `🏆 Začíná ${CUP_TITLE}`, body: `Za tvoji ligu hraje výběr ${club.name}.` },
    });
    if (fresh) sent++;
  }
  return sent;
}
