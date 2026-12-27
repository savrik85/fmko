/**
 * Přebor nového okresu založený uprostřed sezóny podle ligy z jiného okresu (Česká Lípa, 12/2026).
 *
 * Bez toho by první registrace v novém okrese založila ligu v přípravném období: 26 kol se do
 * konce sezóny nevejde a hrálo by se až od příští. Tady vznikne 14 AI klubů ve vybraných obcích
 * i s U21, narovnaných podle lidí ze vzorové ligy, a liga zůstane zavřená (`waiting = 1`) a bez
 * rozpisu. Rozpis vzorové ligy a dohrání zameškaných kol spustí `startWaitingLeague`
 * s `referenceLeagueId`. Okres musí být po celou dobu `preparing`, registrace ho otevře až potom.
 *
 * Opakované volání dokončí rozdělanou ligu. Nanečisto (`dryRun`) nic nezapíše.
 */

import { applyLeveling, planLeveling } from "../ai-clubs/leveling";
import { completeAiClub } from "../ai-clubs/complete-club";
import { createRng } from "../generators/rng";
import { logger } from "../lib/logger";
import { insertAiClubs, loadLeagueClubs, loadLeagueDates, loadVillages, planAiClubs, setUpU21League } from "./ai-league";
import { districtLeagueName, LOWER_LEAGUE_SIZE } from "./district-leagues";
import type { LevelingStep } from "./lower-league-setup";
import { totalRounds } from "./schedule";

const M = "district-league-setup";
const LEVEL = "okresni_prebor";

/** Chyba, kterou má vidět admin (okres bez dat, obsazená obec, nevhodná vzorová liga). */
export class DistrictLeagueError extends Error {}

export interface DistrictLeagueResult {
  district: string;
  dryRun: boolean;
  /** Liga už existovala a tohle volání ji dokončilo. */
  resumed: boolean;
  name: string;
  leagueId: string | null;
  u21LeagueId: string | null;
  seasonNumber: number;
  reference: { leagueId: string; name: string; rounds: number; overdueRounds: number; nextRoundAt: string | null; lastRoundAt: string };
  villages: Array<{ id: string; name: string; population: number; size: string }>;
  teams: Array<{ teamId: string | null; name: string; villageId: string }>;
  leveling: { senior: LevelingStep | null; u21: LevelingStep | null };
  warnings: string[];
}

export interface DistrictLeagueOptions {
  district: string;
  referenceLeagueId: string;
  /** Přesný výčet obcí, žádná se nedobírá sama. */
  villageIds: readonly string[];
  seed: number;
  dryRun: boolean;
  now?: Date;
}

async function loadReference(db: D1Database, leagueId: string, seasonNumber: number, now: string): Promise<DistrictLeagueResult["reference"]> {
  const league = await db.prepare(
    "SELECT id, name FROM leagues WHERE id = ? AND status = 'active' AND COALESCE(league_type, 'senior') = 'senior'",
  ).bind(leagueId).first<{ id: string; name: string }>();
  if (!league) throw new DistrictLeagueError("Vzorová liga neexistuje, nebo to není hraná seniorská soutěž.");
  const rounds = (await db.prepare("SELECT scheduled_at FROM season_calendar WHERE league_id = ? AND season_number = ? ORDER BY scheduled_at")
    .bind(leagueId, seasonNumber).all<{ scheduled_at: string }>()).results.map((r) => r.scheduled_at);
  if (rounds.length !== totalRounds(LOWER_LEAGUE_SIZE)) {
    throw new DistrictLeagueError(`${league.name} má ${rounds.length} kol, liga o ${LOWER_LEAGUE_SIZE} klubech jich potřebuje ${totalRounds(LOWER_LEAGUE_SIZE)}.`);
  }
  const upcoming = rounds.filter((at) => at > now);
  return {
    leagueId: league.id, name: league.name, rounds: rounds.length, overdueRounds: rounds.length - upcoming.length,
    nextRoundAt: upcoming[0] ?? null, lastRoundAt: rounds[rounds.length - 1],
  };
}

async function assertDistrictReady(db: D1Database, district: string): Promise<void> {
  const row = await db.prepare(
    `SELECT (SELECT COUNT(*) FROM villages WHERE district = ?1) AS villages,
            (SELECT COUNT(*) FROM district_surnames WHERE district = ?1) AS surnames,
            (SELECT COUNT(*) FROM district_sponsors WHERE district = ?1) AS sponsors,
            (SELECT status FROM district_registrations WHERE district = ?1) AS status`,
  ).bind(district).first<{ villages: number; surnames: number; sponsors: number; status: string | null }>();
  const missing = [
    row?.villages ? null : "obce", row?.surnames ? null : "příjmení", row?.sponsors ? null : "sponzoři",
  ].filter(Boolean);
  if (missing.length > 0) throw new DistrictLeagueError(`Okres ${district} nemá data: ${missing.join(", ")}.`);
  // Otevřený okres by do rozdělané ligy pustil nováčka dřív, než má rozpis.
  if (row?.status === "ready") throw new DistrictLeagueError(`Okres ${district} už je otevřený registracím, liga se zakládá před otevřením.`);
}

/** Obce musí být z okresu a bez klubu (žádný tým, ani U21). */
async function assertVillagesFree(db: D1Database, district: string, villageIds: readonly string[]): Promise<void> {
  const free = new Set((await db.prepare(
    `SELECT v.id FROM villages v WHERE v.district = ? AND NOT EXISTS (SELECT 1 FROM teams t WHERE t.village_id = v.id)`,
  ).bind(district).all<{ id: string }>()).results.map((r) => r.id));
  const unavailable = villageIds.filter((id) => !free.has(id));
  if (unavailable.length > 0) throw new DistrictLeagueError(`Obec ${unavailable.join(", ")} není v okrese ${district}, nebo už má klub.`);
}

export async function createDistrictLeague(db: D1Database, opts: DistrictLeagueOptions): Promise<DistrictLeagueResult> {
  const { district, referenceLeagueId, seed, dryRun } = opts;
  const villageIds = [...new Set(opts.villageIds)];
  const season = await db.prepare("SELECT id, number FROM seasons WHERE status = 'active' ORDER BY number DESC LIMIT 1")
    .first<{ id: string; number: number }>();
  if (!season) throw new DistrictLeagueError("Není aktivní sezóna.");
  const reference = await loadReference(db, referenceLeagueId, season.number, (opts.now ?? new Date()).toISOString());
  await assertDistrictReady(db, district);

  const existing = await db.prepare(
    `SELECT id, name, waiting, (SELECT COUNT(*) FROM season_calendar c WHERE c.league_id = leagues.id) AS rounds
       FROM leagues WHERE district = ? AND season_id = ? AND level = ? AND COALESCE(league_type, 'senior') = 'senior'`,
  ).bind(district, season.id, LEVEL).first<{ id: string; name: string; waiting: number; rounds: number }>();
  if (existing && (existing.waiting !== 1 || existing.rounds > 0)) {
    throw new DistrictLeagueError(`${existing.name} už v okrese existuje, znovu ho nezakládám.`);
  }
  const existingClubs = existing ? await loadLeagueClubs(db, existing.id) : [];
  if (existingClubs.length > 0 && existingClubs.length !== LOWER_LEAGUE_SIZE) {
    throw new DistrictLeagueError(`${existing!.name} má jen ${existingClubs.length} klubů, zakládání spadlo v půlce. Smaž ligu a založ ji znovu.`);
  }
  if (existingClubs.length === 0) {
    if (villageIds.length !== LOWER_LEAGUE_SIZE) throw new DistrictLeagueError(`Vyber přesně ${LOWER_LEAGUE_SIZE} obcí (teď ${villageIds.length}).`);
    await assertVillagesFree(db, district, villageIds);
  }
  const villages = await loadVillages(db, existingClubs.length > 0 ? existingClubs.map((t) => t.village_id) : villageIds);

  const rng = createRng(seed);
  const aiTeams = await planAiClubs(db, district, villages, rng);
  const name = existing?.name ?? districtLeagueName(district, LEVEL);
  const result: DistrictLeagueResult = {
    district, dryRun, resumed: !!existing, name, leagueId: existing?.id ?? null, u21LeagueId: null, seasonNumber: season.number, reference,
    villages: villages.map((v) => ({ id: v.id, name: v.name, population: v.population, size: v.size })),
    teams: existingClubs.length > 0
      ? existingClubs.map((t) => ({ teamId: t.id, name: t.name, villageId: t.village_id }))
      : aiTeams.map((t) => ({ teamId: null, name: t.teamName, villageId: t.villageCode })),
    leveling: { senior: null, u21: null },
    warnings: [],
  };
  if (dryRun) return result;

  // ── Naostro ──
  const leagueId = existing?.id ?? crypto.randomUUID();
  if (!existing) {
    await db.prepare(
      "INSERT INTO leagues (id, season_id, district, name, level, status, league_type, waiting) VALUES (?, ?, ?, ?, ?, 'active', 'senior', 1)",
    ).bind(leagueId, season.id, district, name, LEVEL).run();
    logger.info({ module: M }, `${name}: liga založena (${leagueId})`);
  }
  result.leagueId = leagueId;
  if (existingClubs.length === 0) {
    await insertAiClubs(db, { id: leagueId, name, district, seasonNumber: season.number }, aiTeams, villages, rng);
  }
  const clubs = await loadLeagueClubs(db, leagueId);
  if (clubs.length !== LOWER_LEAGUE_SIZE) throw new Error(`${name}: vzniklo jen ${clubs.length} klubů, zkontroluj log`);
  result.teams = clubs.map((t) => ({ teamId: t.id, name: t.name, villageId: t.village_id }));
  for (const club of clubs) await completeAiClub(db, club.id);

  // Herní datum a hranice sezóny jako vzorová liga, noční tick pak posouvá všechny stejně.
  const dates = await loadLeagueDates(db, referenceLeagueId);
  const gameDate = dates?.game_date;
  if (!gameDate) throw new DistrictLeagueError(`${reference.name} nemá herní datum, není podle čeho ligu srovnat.`);
  await db.prepare("UPDATE teams SET game_date = ?, season_start = ?, season_end = ? WHERE league_id = ?")
    .bind(gameDate, dates.season_start, dates.season_end, leagueId).run();

  const { u21LeagueId, referenceU21LeagueId } = await setUpU21League(db, { leagueId, referenceLeagueId, seniorGameDate: gameDate }, rng);
  result.u21LeagueId = u21LeagueId;
  await db.prepare("UPDATE leagues SET waiting = 1 WHERE id = ?").bind(u21LeagueId).run();

  // Síla podle lidských klubů vzorové ligy, dřív než se začne hrát.
  const seniorPlan = await planLeveling(db, { leagueId, mode: "league-humans", seed, referenceLeagueId, now: opts.now });
  result.leveling.senior = { plan: seniorPlan, result: await applyLeveling(db, seniorPlan) };
  result.warnings.push(...seniorPlan.warnings);
  if (referenceU21LeagueId) {
    const u21Plan = await planLeveling(db, {
      leagueId: u21LeagueId, mode: "league-humans", seed: (seed + 1) >>> 0, referenceLeagueId: referenceU21LeagueId, now: opts.now,
    });
    result.leveling.u21 = { plan: u21Plan, result: await applyLeveling(db, u21Plan) };
    result.warnings.push(...u21Plan.warnings);
  } else {
    result.warnings.push(`${reference.name} nemá U21, rezervy se nenarovnaly.`);
  }
  logger.info({ module: M }, `${name}: ${clubs.length} klubů podle ligy ${reference.name}, čeká na spuštění`);
  return result;
}
