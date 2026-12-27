/**
 * Společné kroky pro ligu zakládanou rovnou s AI kluby: III. a IV. třída (`lower-league-setup.ts`)
 * a přebor nového okresu (`district-league-setup.ts`).
 *
 * Losy jdou z jednoho `rng` vždy ve stejném pořadí (jména klubů, kluby, případný rozpis, U21),
 * takže stejné semínko dá nanečisto i naostro stejné kluby.
 */

import { completeAiClub } from "../ai-clubs/complete-club";
import { FIRSTNAMES } from "../data/czech-names";
import { getDistrictDataFromDB } from "../data/districts";
import { categoryFromVillageSize } from "../generators/create-player";
import type { Rng } from "../generators/rng";
import { generateAITeams, type AITeam } from "./ai-teams";
import { insertAITeamsIntoDB } from "./insert-ai-teams";
import type { LeagueSetup } from "./league-generator";
import { totalRounds } from "./schedule";
import { backfillU21ForLeague } from "./u21-generator";

export interface VillageRow {
  id: string;
  name: string;
  size: string;
  population: number;
  region: string | null;
}

export interface LeagueClub {
  id: string;
  name: string;
  village_id: string;
}

export interface LeagueDates {
  game_date: string | null;
  season_start: string | null;
  season_end: string | null;
}

export async function loadVillages(db: D1Database, ids: readonly string[]): Promise<VillageRow[]> {
  if (ids.length === 0) return [];
  const rows = await db.prepare(
    `SELECT id, name, size, population, region FROM villages WHERE id IN (${ids.map(() => "?").join(", ")})
      ORDER BY population DESC, name`,
  ).bind(...ids).all<VillageRow>();
  return rows.results;
}

export async function loadLeagueClubs(db: D1Database, leagueId: string): Promise<LeagueClub[]> {
  return (await db.prepare("SELECT id, name, village_id FROM teams WHERE league_id = ? ORDER BY name").bind(leagueId)
    .all<LeagueClub>()).results;
}

/** Herní datum a hranice sezóny, které mají kluby ligy. */
export async function loadLeagueDates(db: D1Database, leagueId: string): Promise<LeagueDates | null> {
  return db.prepare(
    "SELECT MAX(game_date) AS game_date, MAX(season_start) AS season_start, MAX(season_end) AS season_end FROM teams WHERE league_id = ?",
  ).bind(leagueId).first<LeagueDates>();
}

/** Jména, barvy a kádry klubů pro dané obce. Nic nezapisuje. */
export async function planAiClubs(db: D1Database, district: string, villages: readonly VillageRow[], rng: Rng): Promise<AITeam[]> {
  const districtData = await getDistrictDataFromDB(db, district);
  const used = await db.prepare(
    "SELECT t.name FROM teams t JOIN leagues l ON l.id = t.league_id WHERE l.district IN (?, ?)",
  ).bind(district, `${district} U21`).all<{ name: string }>();
  return generateAITeams(
    rng,
    villages.map((v) => ({
      name: v.name, code: v.id, region_code: v.region || "CZ031",
      category: categoryFromVillageSize(v.size), population: v.population,
    })),
    villages.length, districtData.surnames, { male: FIRSTNAMES }, new Set(used.results.map((r) => r.name)),
  );
}

/** Zapíše naplánované kluby do ligy (AI vlastníka založí, když chybí). */
export async function insertAiClubs(
  db: D1Database, league: { id: string; name: string; district: string; seasonNumber: number },
  aiTeams: readonly AITeam[], villages: readonly VillageRow[], rng: Rng,
): Promise<void> {
  await db.prepare("INSERT OR IGNORE INTO users (id, email, password_hash) VALUES ('ai', 'ai@system', 'none')").run();
  const setup: LeagueSetup = {
    name: league.name, district: league.district, season: String(league.seasonNumber), level: 1, totalRounds: totalRounds(aiTeams.length),
    teams: aiTeams.map((t) => ({
      teamName: t.teamName, villageName: t.villageName, villageCode: t.villageCode,
      primaryColor: t.primaryColor, secondaryColor: t.secondaryColor, isPlayer: false, aiTeam: t,
    })),
    schedule: [],
  };
  // `category` = velikost obce z DB, podle ní se volí úroveň hráčů (stejně jako v bootstrap-league).
  await insertAITeamsIntoDB(db, league.id, setup,
    villages.map((v) => ({ code: v.id, name: v.name, population: v.population, category: v.size })), rng, "village", league.district);
}

/**
 * U21 ligy: týmy, kádry, zázemí a zrcadlený rozpis, pokud ho áčko má. Herní datum a hranice
 * sezóny bere z U21 vzorové ligy, jinak zůstane datum áčka. Opakované volání nic nezdvojí.
 */
export async function setUpU21League(
  db: D1Database, opts: { leagueId: string; referenceLeagueId: string; seniorGameDate: string }, rng: Rng,
): Promise<{ u21LeagueId: string; referenceU21LeagueId: string | null }> {
  const u21 = await backfillU21ForLeague(db, opts.leagueId, rng);
  const teams = (await db.prepare("SELECT id FROM teams WHERE league_id = ? ORDER BY id").bind(u21.u21LeagueId).all<{ id: string }>()).results;
  for (const t of teams) await completeAiClub(db, t.id);
  const reference = await db.prepare("SELECT id FROM leagues WHERE parent_league_id = ? AND league_type = 'u21' LIMIT 1")
    .bind(opts.referenceLeagueId).first<{ id: string }>();
  const dates = reference ? await loadLeagueDates(db, reference.id) : null;
  await db.prepare(
    "UPDATE teams SET game_date = ?, season_start = COALESCE(?, season_start), season_end = COALESCE(?, season_end) WHERE league_id = ?",
  ).bind(dates?.game_date ?? opts.seniorGameDate, dates?.season_start ?? null, dates?.season_end ?? null, u21.u21LeagueId).run();
  return { u21LeagueId: u21.u21LeagueId, referenceU21LeagueId: reference?.id ?? null };
}
