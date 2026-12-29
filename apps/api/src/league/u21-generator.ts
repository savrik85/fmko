/**
 * U21 systém — vytváří juniorský tým ke každému A-týmu, vlastní mirror ligu,
 * vygeneruje squad mladíků (16-21 let) a rozpis kopírující A-ligu: den po ní v 17:00.
 *
 * Volá se:
 *   - jednorázově (admin backfill) pro existující ligy
 *   - automaticky při založení nové ligy (po generateSeasonCalendar)
 */

import { generateResidence } from "../generators/residence";
import { fillMissingResidences } from "../players/residence-fill";
import type { Rng } from "../generators/rng";
import { FIRSTNAMES } from "../data/czech-names";
import type { VillageInfo } from "../generators/player";
import { createPlayer, levelFromCategory, levelFromVillageSize } from "../generators/create-player";
import { generateDescription } from "../generators/description-generator";
import { getDistrictDataFromDB } from "../data/districts";
import { logger } from "../lib/logger";
import { u21KickoffAfter, u21KickoffAt } from "../lib/match-tick-schedule";
import { isHolidayBreak } from "../season/calendar";
import { mustSeason } from "../lib/season";
import { U21_REPUTATION } from "../season/u21-reputation";

const POSITIONS = ["GK", "DEF", "MID", "FWD"] as const;
export type Position = typeof POSITIONS[number];

// Squad position distribution pro 14 hráčů
const U21_POSITION_COUNTS: Record<Position, number> = { GK: 2, DEF: 5, MID: 5, FWD: 2 };

// Inline firstnames (stejné jako v transfers/free-agent-pool.ts)

interface SeniorTeam {
  id: string;
  user_id: string;
  village_id: string;
  name: string;
  primary_color: string;
  secondary_color: string;
}

interface BackfillResult {
  u21LeagueId: string;
  teamsCreated: number;
  playersCreated: number;
  calendarEntries: number;
  matches: number;
  skipped: boolean;
}

/**
 * Hlavní entry point — pro danou A-ligu vytvoří U21 ligu + týmy + hráče + mirror rozpis.
 * Idempotentní: pokud U21 liga existuje, vrací skipped=true.
 */
export async function backfillU21ForLeague(
  db: D1Database,
  seniorLeagueId: string,
  rng: Rng,
): Promise<BackfillResult> {
  // Skip pokud už existuje
  const existing = await db.prepare(
    "SELECT id FROM leagues WHERE parent_league_id = ? AND league_type = 'u21'"
  ).bind(seniorLeagueId).first<{ id: string }>();
  if (existing) {
    return { u21LeagueId: existing.id, teamsCreated: 0, playersCreated: 0, calendarEntries: 0, matches: 0, skipped: true };
  }

  const seniorLeague = await db.prepare(
    "SELECT id, season_id, district, name, level, status FROM leagues WHERE id = ?"
  ).bind(seniorLeagueId).first<{ id: string; season_id: string; district: string; name: string; level: string; status: string }>();
  if (!seniorLeague) {
    throw new Error(`senior liga ${seniorLeagueId} nenalezena`);
  }

  // 1) U21 liga — district + " U21" obchází UNIQUE(season_id, district, level)
  const u21LeagueId = crypto.randomUUID();
  await db.prepare(
    "INSERT INTO leagues (id, season_id, district, name, level, status, league_type, parent_league_id) VALUES (?, ?, ?, ?, ?, ?, 'u21', ?)"
  ).bind(
    u21LeagueId,
    seniorLeague.season_id,
    `${seniorLeague.district} U21`,
    `${seniorLeague.name} U21`,
    seniorLeague.level,
    seniorLeague.status,
    seniorLeagueId,
  ).run();

  // 2) U21 týmy pro každý A-tým v lize
  const seniorTeams = await db.prepare(
    "SELECT id, user_id, village_id, name, primary_color, secondary_color FROM teams WHERE league_id = ? AND team_type = 'senior'"
  ).bind(seniorLeagueId).all<SeniorTeam>();

  const districtData = await getDistrictDataFromDB(db, seniorLeague.district);
  const surnameData = { surnames: districtData.surnames, female_forms: {} as Record<string, string> };
  const firstnameData = { male: FIRSTNAMES, female: {} as Record<string, Record<string, number>> };

  const activeSeason = await db.prepare(
    "SELECT id FROM seasons WHERE status = 'active' ORDER BY number DESC LIMIT 1"
  ).first<{ id: string }>();
  const seasonId = activeSeason?.id ?? seniorLeague.season_id;

  let teamsCreated = 0;
  let playersCreated = 0;
  for (const st of seniorTeams.results) {
    const villageRow = await db.prepare(
      "SELECT id, district, population, size FROM villages WHERE id = ?"
    ).bind(st.village_id).first<{ id: string; district: string; population: number; size: string }>();

    const sizeMap: Record<string, VillageInfo["category"]> = {
      hamlet: "vesnice", village: "obec", town: "mestys", small_city: "mesto", city: "mesto",
    };
    const village: VillageInfo = {
      region_code: villageRow?.district ?? seniorLeague.district,
      category: sizeMap[villageRow?.size ?? "village"] ?? "obec",
      population: villageRow?.population ?? 500,
      district: villageRow?.district ?? seniorLeague.district,
    };

    const created = await createU21TeamAndSquad(
      db,
      st,
      u21LeagueId,
      village,
      rng,
      surnameData,
      firstnameData,
      seasonId,
      levelFromVillageSize(villageRow?.size),
    );
    teamsCreated++;
    playersCreated += created.playerCount;
  }

  // 3) Mirror rozpis — od aktuálního game_week dál (jen "druhá polovina")
  const fromGameWeek = await resolveFromGameWeek(db, seniorLeagueId);
  const mirror = await mirrorScheduleToU21(db, seniorLeagueId, u21LeagueId, fromGameWeek);

  // 4) game_date pro U21 týmy = stejné jako A-týmy v lize (aby je match-tick zařadil)
  const seniorGameDate = await db.prepare(
    "SELECT game_date FROM teams WHERE league_id = ? AND game_date IS NOT NULL LIMIT 1"
  ).bind(seniorLeagueId).first<{ game_date: string }>();
  if (seniorGameDate?.game_date) {
    await db.prepare("UPDATE teams SET game_date = ? WHERE league_id = ?")
      .bind(seniorGameDate.game_date, u21LeagueId).run();
  }

  return {
    u21LeagueId,
    teamsCreated,
    playersCreated,
    calendarEntries: mirror.calendarEntries,
    matches: mirror.matches,
    skipped: false,
  };
}

/**
 * Vytvoří 1 U21 tým + squad (14 mladíků). Vrací počet hráčů.
 */
/**
 * Vygeneruje dorostence na zadané pozice a vloží je do týmu.
 *
 * Vytažené z `createU21TeamAndSquad`, protože kluky do dorostu nepotřebuje jen založení
 * týmu: každou sezónu se kádr doplňuje o nový ročník a existující soupisky jde přegenerovat.
 * Dokud tahle smyčka žila jen uvnitř zakládání týmu, nešlo to bez kopie kódu — a kopie
 * generátoru je přesně to, čím vznikly rozjeté brankářské názvy dovedností.
 */
export async function vygenerujDorostence(
  db: D1Database,
  teamId: string,
  positions: Position[],
  village: VillageInfo,
  villageSize: string,
  rng: Rng,
  surnameData: { surnames: Record<string, number>; female_forms: Record<string, string> },
  firstnameData: { male: Record<string, Record<string, number>>; female: Record<string, Record<string, number>> },
  seasonId: string,
  vekOd = 16,
  vekDo = 21,
): Promise<number> {
  const playerStmts: D1PreparedStatement[] = [];
  const contractStmts: D1PreparedStatement[] = [];

  for (const position of positions) {
    // Dovednosti, strop, talent (i 7% šance na klenot), fyzička a povaha ze společného
    // generátoru (createPlayer) — stejně jako u každého jiného hráče ve hře.
    const created = createPlayer(rng, {
      position, village, names: { surnameData, firstnameData },
      age: rng.int(vekOd, vekDo), level: villageSize,
    });
    const base = created.identity;
    const { age, skills, personality, lifeContext, physical, hiddenTalent, rating } = created;
    const description = generateDescription(rng, {
      firstName: base.firstName, lastName: base.lastName, nickname: "",
      age, position, occupation: lifeContext.occupation,
      bodyType: base.bodyType, alcohol: personality.alcohol, discipline: personality.discipline,
      speed: skills.speed, shooting: skills.shooting, technique: skills.technique,
      patriotism: personality.patriotism,
    });

    const playerId = crypto.randomUUID();
    // Dojíždění stejným pravidlem jako u ostatních hráčů; obec bydliště doplní fillMissingResidences
    const commuteKm = generateResidence(rng, "", villageSize, village.district ?? "").commuteKm;
    playerStmts.push(
      db.prepare(
        "INSERT INTO players (id, team_id, first_name, last_name, nickname, age, position, overall_rating, skills, physical, personality, life_context, avatar, description, skills_max, hidden_talent, experience, weekly_wage, nationality, commute_km) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(
        playerId, teamId, base.firstName, base.lastName, "", age, position, rating,
        JSON.stringify(skills), JSON.stringify(physical), JSON.stringify(personality),
        JSON.stringify(lifeContext),
        JSON.stringify(created.avatar),
        description,
        JSON.stringify(created.skillsMax), hiddenTalent,
        created.experience,
        Math.round(5 + rating * 2), // U21 nižší mzdy
        created.nationality,
        commuteKm,
      )
    );

    contractStmts.push(
      db.prepare(
        "INSERT INTO player_contracts (id, player_id, team_id, season_id, join_type, fee, is_active) VALUES (?, ?, ?, ?, 'generated', 0, 1)"
      ).bind(crypto.randomUUID(), playerId, teamId, seasonId)
    );
  }

  try {
    await db.batch(playerStmts);
  } catch (e) {
    logger.error({ module: "u21-generator" }, `batch insert players for U21 team ${teamId}`, e);
  }
  try {
    await db.batch(contractStmts);
  } catch (e) {
    logger.error({ module: "u21-generator" }, `batch insert contracts for U21 team ${teamId}`, e);
  }
  // Každý hráč musí mít bydliště: skutečná obec okresu podle dojíždění
  await fillMissingResidences(db, { teamIds: [teamId] })
    .catch((e) => logger.error({ module: "u21-generator" }, `bydliště dorostu týmu ${teamId}`, e));

  return positions.length;
}

export async function createU21TeamAndSquad(
  db: D1Database,
  seniorTeam: SeniorTeam,
  u21LeagueId: string,
  village: VillageInfo,
  rng: Rng,
  surnameData: { surnames: Record<string, number>; female_forms: Record<string, string> },
  firstnameData: { male: Record<string, Record<string, number>>; female: Record<string, Record<string, number>> },
  seasonId: string,
  level?: string,
): Promise<{ teamId: string; playerCount: number }> {
  const u21TeamId = crypto.randomUUID();

  await db.prepare(
    "INSERT INTO teams (id, user_id, village_id, name, primary_color, secondary_color, budget, league_id, team_type, parent_team_id, reputation) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'u21', ?, ?)"
  ).bind(
    u21TeamId,
    seniorTeam.user_id,
    seniorTeam.village_id,
    `${seniorTeam.name} U21`,
    seniorTeam.primary_color,
    seniorTeam.secondary_color,
    0, // U21 nemá vlastní rozpočet
    u21LeagueId,
    seniorTeam.id,
    U21_REPUTATION.start,
  ).run();

  // Zkopíruj vizuální atributy z A-týmu (badge, dres) ať se U21 zobrazuje shodně s parentem
  await db.prepare(
    `UPDATE teams SET
       badge_pattern = (SELECT badge_pattern FROM teams t2 WHERE t2.id = ?),
       badge_primary_color = (SELECT badge_primary_color FROM teams t2 WHERE t2.id = ?),
       badge_secondary_color = (SELECT badge_secondary_color FROM teams t2 WHERE t2.id = ?),
       badge_initials = (SELECT badge_initials FROM teams t2 WHERE t2.id = ?),
       badge_symbol = (SELECT badge_symbol FROM teams t2 WHERE t2.id = ?),
       jersey_pattern = (SELECT jersey_pattern FROM teams t2 WHERE t2.id = ?),
       away_primary_color = (SELECT away_primary_color FROM teams t2 WHERE t2.id = ?),
       away_secondary_color = (SELECT away_secondary_color FROM teams t2 WHERE t2.id = ?)
     WHERE id = ?`
  ).bind(
    seniorTeam.id, seniorTeam.id, seniorTeam.id, seniorTeam.id,
    seniorTeam.id, seniorTeam.id, seniorTeam.id, seniorTeam.id,
    u21TeamId,
  ).run().catch((e) => logger.warn({ module: "u21-generator" }, `copy visuals to U21 ${u21TeamId}`, e));

  // Build position list
  const positions: Position[] = [];
  for (const [pos, count] of Object.entries(U21_POSITION_COUNTS) as Array<[Position, number]>) {
    for (let i = 0; i < count; i++) positions.push(pos);
  }
  rng.shuffle(positions);

  // Skutečná velikost obce, když ji volající zná — z kategorie by se velké město ztratilo.
  const villageSize = level ?? levelFromCategory(village.category);

  const pocet = await vygenerujDorostence(
    db, u21TeamId, positions, village, villageSize, rng, surnameData, firstnameData, seasonId,
  );

  // Vazby v kabině — U21 soupisky je dřív nedostávaly vůbec, takže chemie
  // juniorky byla napořád nulová.
  const { attachSquadRelations } = await import("../transfers/attach-relations");
  await attachSquadRelations(db, u21TeamId);

  return { teamId: u21TeamId, playerCount: pocet };
}

/**
 * Smaže rozpis U21 cílové sezóny a vygeneruje celé dvoukolo (2·(N−1) kol, každý s každým
 * doma i venku), stejně jako hraje áčko. Kolo U21 je vždy DEN PO odpovídajícím kole áčka
 * (od 2026-10-22; dřív jen jednokolově, jedno kolo týdně, takže U21 nebyla plnohodnotná
 * soutěž). Když áčko rozpis ještě nemá, jdou kola úterý a pátek od startDate.
 */
export async function regenerateU21Schedule(
  db: D1Database,
  u21LeagueId: string,
  rng: Rng,
  startDate?: Date,
): Promise<{ deletedMatches: number; deletedCalendar: number; calendarEntries: number; matches: number }> {
  const { generateSchedule } = await import("./schedule");

  // Aktivní sezóna pro season_number
  const league = await db.prepare(
    "SELECT season_id FROM leagues WHERE id = ?"
  ).bind(u21LeagueId).first<{ season_id: string }>();
  const seasonNumber = await db.prepare(
    "SELECT number FROM seasons WHERE id = ?"
  ).bind(league?.season_id).first<{ number: number }>();
  const season = mustSeason(seasonNumber?.number);

  // Smaž JEN rozpis cílové sezóny (dřív se mazala celá historie ligy vč. odehraných zápasů minulých sezón)
  const delMatch = await db.prepare(
    "DELETE FROM matches WHERE league_id = ? AND calendar_id IN (SELECT id FROM season_calendar WHERE league_id = ? AND season_number = ?)",
  ).bind(u21LeagueId, u21LeagueId, season).run();
  const delCal = await db.prepare("DELETE FROM season_calendar WHERE league_id = ? AND season_number = ?")
    .bind(u21LeagueId, season).run();

  // Načti U21 týmy
  const teamRows = await db.prepare(
    "SELECT id FROM teams WHERE league_id = ? AND team_type = 'u21' ORDER BY name"
  ).bind(u21LeagueId).all<{ id: string }>();
  const teamIds = teamRows.results.map((r) => r.id);
  if (teamIds.length < 2) return { deletedMatches: delMatch.meta.changes, deletedCalendar: delCal.meta.changes, calendarEntries: 0, matches: 0 };

  const schedule = generateSchedule(rng, teamIds.length);
  const rounds = Math.max(...schedule.map((m) => m.round));

  const dates = await pickRoundDates(db, u21LeagueId, season, rounds, startDate);

  const byRound = new Map<number, typeof schedule>();
  for (const m of schedule) {
    if (!byRound.has(m.round)) byRound.set(m.round, []);
    byRound.get(m.round)!.push(m);
  }

  const calStmts: D1PreparedStatement[] = [];
  const matchStmts: D1PreparedStatement[] = [];

  for (const [round, ms] of [...byRound.entries()].sort(([a], [b]) => a - b)) {
    const calId = crypto.randomUUID();
    const { at, parentCalendarId } = dates[round - 1];
    calStmts.push(
      db.prepare(
        "INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status, parent_calendar_id) VALUES (?, ?, ?, ?, ?, ?, 'scheduled', ?)"
      ).bind(calId, u21LeagueId, season, round, dayName(at), at.toISOString(), parentCalendarId)
    );

    for (const m of ms) {
      const homeId = teamIds[m.homeTeamIndex];
      const awayId = teamIds[m.awayTeamIndex];
      if (!homeId || !awayId) continue;
      matchStmts.push(
        db.prepare(
          "INSERT INTO matches (id, league_id, calendar_id, round, home_team_id, away_team_id, status) VALUES (?, ?, ?, ?, ?, ?, 'scheduled')"
        ).bind(crypto.randomUUID(), u21LeagueId, calId, round, homeId, awayId)
      );
    }
  }

  const BATCH = 80;
  for (let i = 0; i < calStmts.length; i += BATCH) {
    try { await db.batch(calStmts.slice(i, i + BATCH)); }
    catch (e) { logger.error({ module: "u21-generator" }, `regen batch cal ${i}`, e); }
  }
  for (let i = 0; i < matchStmts.length; i += BATCH) {
    try { await db.batch(matchStmts.slice(i, i + BATCH)); }
    catch (e) { logger.error({ module: "u21-generator" }, `regen batch match ${i}`, e); }
  }

  return {
    deletedMatches: delMatch.meta.changes,
    deletedCalendar: delCal.meta.changes,
    calendarEntries: calStmts.length,
    matches: matchStmts.length,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

interface SeniorRound { id: string; scheduled_at: string }
interface RoundDate { at: Date; parentCalendarId: string | null }

/**
 * Podle kol které soutěže dospělých se U21 hraje. Obvykle té, ke které patří. Po vlastním postupu ale v U21 hrají
 * i kluby s áčkem v jiné soutěži a s jinými hracími dny. Z okresu se proto vezme ta, po které nejmíň klubů nastoupí
 * áčkem i U21 ve stejný den. Když vlastní soutěž rozpis nemá, hraje se úterý a pátek od `startDate`.
 */
async function pickRoundDates(db: D1Database, u21LeagueId: string, season: number, rounds: number, startDate?: Date): Promise<RoundDate[]> {
  const [calendar, clubs] = await Promise.all([
    // Jen kola se zápasy: kalendář ligy má i prázdné řádky.
    db.prepare(
      `SELECT s.id AS league_id, s.id = own.id AS own, sc.id, sc.scheduled_at FROM leagues u JOIN leagues own ON own.id = u.parent_league_id
         JOIN leagues s ON s.district = own.district AND s.league_type = 'senior' AND s.status = 'active'
         JOIN season_calendar sc ON sc.league_id = s.id AND sc.season_number = ?
        WHERE u.id = ? AND EXISTS (SELECT 1 FROM matches m WHERE m.calendar_id = sc.id)
        ORDER BY own DESC, s.id, sc.game_week`,
    ).bind(season, u21LeagueId).all<SeniorRound & { league_id: string; own: number }>(),
    db.prepare("SELECT p.league_id, COUNT(*) AS n FROM teams u JOIN teams p ON p.id = u.parent_team_id WHERE u.league_id = ? GROUP BY p.league_id")
      .bind(u21LeagueId).all<{ league_id: string; n: number }>(),
  ]);
  if (!calendar.results.some((r) => r.own)) return u21RoundDates([], rounds, startDate);
  const byLeague = new Map<string, SeniorRound[]>();
  for (const { league_id, id, scheduled_at } of calendar.results) byLeague.set(league_id, [...(byLeague.get(league_id) ?? []), { id, scheduled_at }]);

  const clashes = (dates: RoundDate[]): number => {
    const days = new Set(dates.map((d) => d.at.toISOString().slice(0, 10)));
    return clubs.results.reduce((sum, { league_id, n }) =>
      sum + n * (byLeague.get(league_id) ?? []).filter((r) => days.has(r.scheduled_at.slice(0, 10))).length, 0);
  };
  // První je vlastní soutěž, při shodě zůstane ona.
  return [...byLeague.values()].map((senior) => u21RoundDates(senior, rounds, startDate))
    .reduce((best, dates) => (clashes(dates) < clashes(best) ? dates : best));
}

/**
 * Termín každého kola U21: den po kole áčka v 17:00 v Praze. Kola, na která áčko nestačí
 * (nebo když áčko rozpis nemá), pokračují úterý/pátek ve stejnou hodinu.
 */
export function u21RoundDates(seniorRounds: SeniorRound[], rounds: number, startDate?: Date): RoundDate[] {
  const out: RoundDate[] = [];
  for (let r = 0; r < rounds; r++) {
    const s = seniorRounds[r];
    if (s) {
      // Den po áčku. Rozpis áčka se svátkům vyhýbá i s tímhle dnem; kdyby přesto vyšel
      // do vánoční přestávky (starý rozpis), kolo se odehraje hned po ní.
      let next = new Date(new Date(s.scheduled_at).getTime() + DAY_MS);
      while (isHolidayBreak(next)) next = new Date(next.getTime() + DAY_MS);
      out.push({ at: u21KickoffAt(next), parentCalendarId: s.id });
      continue;
    }
    let at: Date;
    const isMatchDay = (d: Date) => (d.getUTCDay() === 2 || d.getUTCDay() === 5) && !isHolidayBreak(d);
    if (out.length > 0) {
      at = new Date(out[out.length - 1].at);
      do { at = new Date(at.getTime() + DAY_MS); } while (!isMatchDay(at));
    } else {
      at = new Date(startDate ?? new Date());
      do { at = new Date(at.getTime() + DAY_MS); } while (!isMatchDay(at));
    }
    out.push({ at: u21KickoffAt(at), parentCalendarId: null });
  }
  return out;
}

const DAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
function dayName(d: Date): string {
  return DAY_NAMES[d.getUTCDay()];
}

/**
 * Mirror season_calendar + matches z A-ligy do U21: den po áčku v 17:00.
 * Páry týmů se přemapují přes teams.parent_team_id.
 */
export async function mirrorScheduleToU21(
  db: D1Database,
  seniorLeagueId: string,
  u21LeagueId: string,
  fromGameWeek: number,
  /** Jen kola této sezóny. Bez něj všechna kola ligy (liga s jedinou sezónou). */
  seasonNumber?: number,
): Promise<{ calendarEntries: number; matches: number }> {
  // Lookup: senior team id → U21 team id
  const teamRows = await db.prepare(
    "SELECT id, parent_team_id FROM teams WHERE league_id = ? AND team_type = 'u21'"
  ).bind(u21LeagueId).all<{ id: string; parent_team_id: string }>();
  const u21ByParent = new Map<string, string>();
  for (const t of teamRows.results) u21ByParent.set(t.parent_team_id, t.id);

  // Vyber všechny A-ligy záznamy od fromGameWeek dál
  const calendarRows = await db.prepare(
    // Jen kola se zápasy: prázdné řádky kalendáře by U21 zbytečně natáhly sezónu.
    `SELECT id, season_number, game_week, match_day, scheduled_at, status FROM season_calendar sc
      WHERE league_id = ? AND game_week >= ? AND (? IS NULL OR season_number = ?)
        AND EXISTS (SELECT 1 FROM matches m WHERE m.calendar_id = sc.id) ORDER BY game_week`
  ).bind(seniorLeagueId, fromGameWeek, seasonNumber ?? null, seasonNumber ?? null).all<{ id: string; season_number: number; game_week: number; match_day: string; scheduled_at: string; status: string }>();

  let calCount = 0;
  let matchCount = 0;
  const calendarStmts: D1PreparedStatement[] = [];
  const matchStmts: D1PreparedStatement[] = [];

  for (const cal of calendarRows.results) {
    const u21CalId = crypto.randomUUID();
    const newScheduled = u21KickoffAfter(cal.scheduled_at).toISOString();
    const newMatchDay = dayName(new Date(newScheduled));

    calendarStmts.push(
      db.prepare(
        "INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status, parent_calendar_id) VALUES (?, ?, ?, ?, ?, ?, 'scheduled', ?)"
      ).bind(u21CalId, u21LeagueId, cal.season_number, cal.game_week, newMatchDay, newScheduled, cal.id)
    );
    calCount++;

    // Mirror matches z toho kola
    const matchRows = await db.prepare(
      "SELECT id, round, home_team_id, away_team_id FROM matches WHERE calendar_id = ?"
    ).bind(cal.id).all<{ id: string; round: number | null; home_team_id: string; away_team_id: string }>();

    for (const m of matchRows.results) {
      const u21Home = u21ByParent.get(m.home_team_id);
      const u21Away = u21ByParent.get(m.away_team_id);
      if (!u21Home || !u21Away) {
        logger.warn({ module: "u21-generator" }, `chybí U21 protějšek pro ${m.home_team_id} vs ${m.away_team_id}`);
        continue;
      }
      matchStmts.push(
        db.prepare(
          "INSERT INTO matches (id, league_id, calendar_id, round, home_team_id, away_team_id, status, parent_match_id) VALUES (?, ?, ?, ?, ?, ?, 'scheduled', ?)"
        ).bind(crypto.randomUUID(), u21LeagueId, u21CalId, m.round, u21Home, u21Away, m.id)
      );
      matchCount++;
    }
  }

  const BATCH = 80;
  for (let i = 0; i < calendarStmts.length; i += BATCH) {
    try {
      await db.batch(calendarStmts.slice(i, i + BATCH));
    } catch (e) {
      logger.error({ module: "u21-generator" }, `batch calendar ${i}`, e);
    }
  }
  for (let i = 0; i < matchStmts.length; i += BATCH) {
    try {
      await db.batch(matchStmts.slice(i, i + BATCH));
    } catch (e) {
      logger.error({ module: "u21-generator" }, `batch matches ${i}`, e);
    }
  }

  return { calendarEntries: calCount, matches: matchCount };
}

/**
 * U21 začíná od dalšího nehraného kola A-ligy (nebo 1 pokud liga ještě nezačala).
 */
async function resolveFromGameWeek(db: D1Database, seniorLeagueId: string): Promise<number> {
  const row = await db.prepare(
    "SELECT MAX(game_week) as max_gw FROM season_calendar WHERE league_id = ? AND status IN ('simulated','lineup_locked')"
  ).bind(seniorLeagueId).first<{ max_gw: number | null }>();
  return (row?.max_gw ?? 0) + 1;
}

