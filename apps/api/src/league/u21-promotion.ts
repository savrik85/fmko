/**
 * Postup a sestup U21 podle její vlastní tabulky: 2 ↔ 2 mezi sousedními soutěžemi okresu, bez ohledu na to,
 * kde hraje áčko. Platí v sezónách, ve kterých se o U21 hraje (season/u21-stakes.ts). V ostatních jde U21
 * s áčkem (district-promotion.ts).
 *
 * Tabulky celého okresu se spočítají dřív, než se pohne první tým, protože `calculateStandings` řadí ty, kdo
 * v soutěži jsou teď. Přesuny, články a značka okresu jdou jednou dávkou, takže se nic nepřehodí dvakrát.
 */
import { applyReputationDelta } from "../lib/reputation";
import { logger } from "../lib/logger";
import { progressStatement, readProgress, type ProgressKey } from "../season/season-progress";
import { u21StakesOn } from "../season/u21-stakes";
import { calculateStandings, type StandingEntry } from "../stats/standings";
import {
  joinNames, MIN_TEAMS, NO_LEAGUE_MOVEMENT, PROMOTION_PHASE, PROMOTION_REPUTATION, RELEGATION_REPUTATION, type LeagueMovement,
} from "./district-promotion";

const M = "u21-promotion";

/** Soutěže, mezi kterými se U21 posouvá, od nejvyšší. Název jde za „do“. */
const LEVELS = ["okresni_prebor", "okresni_soutez", "iv_trida"] as const;
type Level = (typeof LEVELS)[number];
const LEVEL_NAME: Record<Level, string> = { okresni_prebor: "přeboru", okresni_soutez: "III. třídy", iv_trida: "IV. třídy" };

/** Kolik týmů z každé soutěže jde nahoru a kolik dolů. */
const MOVED = 2;

interface U21League {
  id: string;
  /** Dospělá soutěž, ke které U21 patří. */
  parentId: string;
  district: string;
  level: Level;
  /** Má v téhle sezóně zápasy. */
  playing: number;
}

/** Soutěže U21, kterých se postup týká. O zavřenou ligu a o ligu s vypnutým postupem se nehraje. */
async function openLeagues(db: D1Database, seasonNumber: number): Promise<U21League[]> {
  const rows = await db.prepare(
    `SELECT u.id, p.id AS parentId, p.district, p.level,
            EXISTS (SELECT 1 FROM season_calendar sc JOIN matches m ON m.calendar_id = sc.id
                     WHERE sc.league_id = u.id AND sc.season_number = ?) AS playing
       FROM leagues u JOIN leagues p ON p.id = u.parent_league_id
      WHERE u.league_type = 'u21' AND u.status = 'active' AND u.waiting = 0 AND u.promotion_enabled = 1
        AND p.status = 'active' AND p.waiting = 0 AND p.level IN (${LEVELS.map(() => "?").join(", ")})`,
  ).bind(seasonNumber, ...LEVELS).all<U21League>();
  return rows.results;
}

/** Dvojice sousedních soutěží téhož okresu, nejdřív vyšší. */
function neighbours(leagues: U21League[]): Array<[upper: U21League, lower: U21League]> {
  return LEVELS.flatMap((level, i) => leagues.filter((l) => l.level === level).flatMap((upper) => {
    const lower = leagues.find((l) => l.district === upper.district && l.level === LEVELS[i + 1]);
    return lower ? [[upper, lower] as [U21League, U21League]] : [];
  }));
}

function movementOf(leagueId: string, leagues: U21League[]): LeagueMovement {
  const pairs = neighbours(leagues);
  return { promotion: pairs.some(([, lower]) => lower.id === leagueId), relegation: pairs.some(([upper]) => upper.id === leagueId) };
}

/** Postup a sestup, o který se v soutěži U21 letos hraje. `null` u soutěže dospělých. */
export async function u21LeagueMovement(db: D1Database, leagueId: string): Promise<LeagueMovement | null> {
  const season = await db.prepare(
    "SELECT s.number, s.u21_stakes FROM leagues l JOIN seasons s ON s.id = l.season_id WHERE l.id = ? AND l.league_type = 'u21'",
  ).bind(leagueId).first<{ number: number; u21_stakes: number }>();
  if (!season) return null;
  if (season.u21_stakes !== 1) return NO_LEAGUE_MOVEMENT;
  return movementOf(leagueId, (await openLeagues(db, season.number)).filter((l) => l.playing));
}

/** Od příští sezóny se o U21 klubu bude hrát, letos ještě ne: má její soutěž souseda k postupu nebo sestupu? */
export async function u21NextSeason(db: D1Database, clubId: string): Promise<{ movement: boolean } | null> {
  const own = await db.prepare(
    `SELECT y.league_id, s.number, s.u21_stakes FROM teams y JOIN leagues l ON l.id = y.league_id JOIN seasons s ON s.id = l.season_id
      WHERE y.parent_team_id = ? AND y.team_type = 'u21'`,
  ).bind(clubId).first<{ league_id: string; number: number; u21_stakes: number }>();
  if (!own || own.u21_stakes === 1) return null;
  const { promotion, relegation } = movementOf(own.league_id, await openLeagues(db, own.number));
  return { movement: promotion || relegation };
}

interface Swap {
  upper: U21League;
  lower: U21League;
  promoted: string[];
  relegated: string[];
}

const teamIds = (standings: StandingEntry[]) => standings.map((s) => s.teamId);

async function planSwaps(db: D1Database, pairs: Array<[U21League, U21League]>, seasonNumber: number): Promise<Swap[]> {
  const tables = new Map<string, StandingEntry[]>();
  for (const { id } of new Set(pairs.flat())) {
    const table = await calculateStandings(db, id, seasonNumber);
    // Soutěž, která letos nehrála, má pořadí jen podle id týmu.
    if (table.length >= MIN_TEAMS && table.some((s) => s.played > 0)) tables.set(id, table);
  }
  return pairs.flatMap(([upper, lower]) => {
    const above = tables.get(upper.id);
    const below = tables.get(lower.id);
    if (!above || !below) return [];
    return [{ upper, lower, promoted: teamIds(below.slice(0, MOVED)), relegated: teamIds(above.slice(-MOVED)) }];
  });
}

/** Jména klubů bez přípony U21. */
async function clubNames(db: D1Database, u21Ids: string[]): Promise<Map<string, string>> {
  const rows = await db.prepare(
    `SELECT u.id, COALESCE(p.name, u.name) AS name FROM teams u LEFT JOIN teams p ON p.id = u.parent_team_id
      WHERE u.id IN (${u21Ids.map(() => "?").join(", ")})`,
  ).bind(...u21Ids).all<{ id: string; name: string }>();
  return new Map(rows.results.map((r) => [r.id, r.name]));
}

/** Přesune týmy jednoho okresu. Vrací, kolik jich změnilo soutěž. */
async function moveDistrict(
  db: D1Database, district: string, pairs: Array<[U21League, U21League]>, seasonNumber: number, gameDate: string,
): Promise<number> {
  const marker: ProgressKey = { leagueId: `__promotion_u21__:${district}`, seasonNumber, phase: PROMOTION_PHASE };
  if ((await readProgress(db, marker))?.status === "done") return 0;

  const swaps = await planSwaps(db, pairs, seasonNumber);
  if (swaps.length === 0) return 0;
  const moves = swaps.flatMap(({ upper, lower, promoted, relegated }) => [
    ...promoted.map((id) => ({ id, to: upper, up: true })), ...relegated.map((id) => ({ id, to: lower, up: false })),
  ]);

  // Reputace před přesunem: kdyby krok spadl mezi nimi, opakování spočítá totéž a body podruhé nepřidá.
  for (const { id, to, up } of moves) {
    await applyReputationDelta(
      db, id, up ? PROMOTION_REPUTATION : RELEGATION_REPUTATION, "promotion", `${up ? "Postup" : "Sestup"} do ${LEVEL_NAME[to.level]}`,
      { referenceId: `u21-${up ? "promotion" : "relegation"}-s${seasonNumber}-${id}`, gameDate },
    );
  }

  const names = await clubNames(db, moves.map((m) => m.id));
  const listed = (ids: string[]) => joinNames(ids.map((id) => names.get(id) ?? "neznámý klub"));
  const headline = `U21: do ${LEVEL_NAME[swaps[0].upper.level]} postupují ${listed(swaps[0].promoted)}`;
  const body = ["V U21 rozhodla její vlastní tabulka, na výsledcích áček nezáleželo.", ...swaps.map((s) =>
    `Do ${LEVEL_NAME[s.upper.level]} postupují ${listed(s.promoted)}, do ${LEVEL_NAME[s.lower.level]} sestupují ${listed(s.relegated)}.`)].join(" ");
  const readers = new Set(swaps.flatMap((s) => [s.upper.parentId, s.lower.parentId]));

  await db.batch([
    ...moves.map(({ id, to }) => db.prepare("UPDATE teams SET league_id = ? WHERE id = ?").bind(to.id, id)),
    ...[...readers].map((leagueId) => db.prepare(
      `INSERT INTO news (id, league_id, type, headline, body, season_number, created_at)
       VALUES (?, ?, 'league_movement', ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))`,
    ).bind(crypto.randomUUID(), leagueId, headline, body, seasonNumber)),
    progressStatement(db, marker, "done", JSON.stringify(swaps.map((s) => ({ promoted: s.promoted, relegated: s.relegated })))),
  ]);
  logger.info({ module: M }, `${district}: ${body}`);
  return moves.length;
}

/**
 * Posune U21 všech okresů po sezóně, ve které se o to hrálo. Okres, který selže, ostatní nezdrží, ale chyba na konci
 * propadne, ať se krok zopakuje. Hotové okresy drží značka.
 */
export async function applyU21Promotions(
  db: D1Database, seasonNumber: number, gameDate: string,
): Promise<Array<{ district: string; teams: number }>> {
  if (!(await u21StakesOn(db, seasonNumber))) return [];
  const pairs = neighbours(await openLeagues(db, seasonNumber));

  const moved: Array<{ district: string; teams: number }> = [];
  const failed: string[] = [];
  for (const district of new Set(pairs.map(([upper]) => upper.district))) {
    try {
      const teams = await moveDistrict(db, district, pairs.filter(([upper]) => upper.district === district), seasonNumber, gameDate);
      if (teams > 0) moved.push({ district, teams });
    } catch (e) {
      logger.error({ module: M }, `postup a sestup U21 v okrese ${district} selhal`, e);
      failed.push(district);
    }
  }
  if (failed.length > 0) throw new Error(`postup a sestup U21 selhal: ${failed.join(", ")}`);
  return moved;
}
