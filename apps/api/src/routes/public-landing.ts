import { Hono } from "hono";
import type { Bindings } from "../index";
import { logger } from "../lib/logger";
import { createCapacityLookup } from "../registration/district-capacity";

/**
 * Veřejná data pro vstupní stránku: čísla ze hry, poslední výsledky a titulky zpravodaje.
 * Bez přihlášení, proto jen rubriky o vymyšlených hráčích a bez titulků se jménem
 * skutečného manažera. Výsledek se drží 10 minut v KV, stránku může navštívit hodně lidí z reklamy.
 */
export const publicLandingRouter = new Hono<{ Bindings: Bindings }>();

export const LANDING_CACHE_KEY = "public-landing:v4";
const CACHE_KEY = LANDING_CACHE_KEY;
const CACHE_TTL_S = 600;
/** Rubriky psané o vymyšlených hráčích a klubech, ne o lidech za klávesnicí. */
// Ročenka (season_yearbook) sem nepatří: uvádí přestupy mezi kluby s částkami a incidenty, patří jen na klubový web.
const SAFE_NEWS_TYPES = ["ai_report", "player_interview", "ultras_report", "season_wrap", "celebrity_arrival", "legend_farewell"];

export interface LandingData {
  /** `season` = číslo právě hrané sezóny (texty webu ho nesmí mít napevno). */
  stats: { matches: number; players: number; villages: number; districts: number; season: number | null };
  results: Array<{ home: string; homeId: string; away: string; awayId: string; homeScore: number; awayScore: number; league: string; at: string }>;
  headlines: Array<{ headline: string; league: string; type: string }>;
  /** `full` = okres nové kluby nepřijímá (plno nebo ručně zavřeno); v seznamu ale zůstává. */
  districts: Array<{ name: string; villages: number; managers: number; founderFree: boolean; full: boolean; freeSlots: number | null }>;
}

/** Slova ze jmen manažerů (4+ znaky), podle kterých se vyřadí titulek. */
export function managerNameTokens(names: Array<string | null>): string[] {
  const tokens = new Set<string>();
  for (const name of names) {
    for (const word of (name ?? "").split(/[\s.,]+/)) {
      if (word.length >= 4) tokens.add(word.toLocaleLowerCase("cs"));
    }
  }
  return [...tokens];
}

export function mentionsManager(headline: string, tokens: string[]): boolean {
  const words = headline.toLocaleLowerCase("cs").split(/[^\p{L}]+/u);
  return tokens.some((t) => words.some((w) => w.startsWith(t)));
}

async function loadLandingData(db: D1Database): Promise<LandingData> {
  const stats = await db.prepare(`SELECT
      (SELECT COUNT(*) FROM matches WHERE status = 'simulated') AS matches,
      (SELECT COUNT(*) FROM players) AS players,
      (SELECT COUNT(*) FROM villages v JOIN district_registrations d ON d.district = v.district AND d.status = 'ready') AS villages,
      (SELECT COUNT(*) FROM district_registrations WHERE status = 'ready') AS districts,
      (SELECT MAX(number) FROM seasons WHERE status = 'active') AS season`)
    .first<LandingData["stats"]>();

  // Jen ligy, kde hrají lidé (aspoň tři kluby), a nejvýš dva zápasy z každé, ať je vidět víc soutěží.
  const results = await db.prepare(`SELECT home, homeId, away, awayId, homeScore, awayScore, league, at FROM (
      SELECT h.name AS home, h.id AS homeId, a.name AS away, a.id AS awayId, m.home_score AS homeScore, m.away_score AS awayScore,
        l.name AS league, sc.scheduled_at AS at,
        ROW_NUMBER() OVER (PARTITION BY l.id ORDER BY sc.scheduled_at DESC, m.id) AS rn
      FROM matches m
      JOIN season_calendar sc ON sc.id = m.calendar_id
      JOIN leagues l ON l.id = m.league_id AND l.league_type = 'senior'
      JOIN teams h ON h.id = m.home_team_id JOIN teams a ON a.id = m.away_team_id
      WHERE m.status = 'simulated' AND sc.scheduled_at <= ?
        AND (SELECT COUNT(*) FROM teams t WHERE t.league_id = l.id AND t.user_id <> 'ai') >= 3
    ) WHERE rn <= 2 ORDER BY at DESC LIMIT 6`)
    .bind(new Date().toISOString()).all<LandingData["results"][number]>();

  const managers = await db.prepare("SELECT display_name FROM users WHERE display_name IS NOT NULL")
    .all<{ display_name: string | null }>();
  const tokens = managerNameTokens(managers.results.map((m) => m.display_name));
  const news = await db.prepare(`SELECT n.headline, n.type, l.name AS league FROM news n
      JOIN leagues l ON l.id = n.league_id AND l.waiting = 0
      WHERE n.type IN (${SAFE_NEWS_TYPES.map(() => "?").join(",")})
      ORDER BY n.created_at DESC LIMIT 40`)
    .bind(...SAFE_NEWS_TYPES).all<LandingData["headlines"][number]>();
  const seen = new Set<string>();
  const headlines = news.results.filter((n) => {
    if (seen.has(n.type) || mentionsManager(n.headline, tokens)) return false;
    seen.add(n.type);
    return true;
  }).slice(0, 4);

  const districts = await db.prepare(`SELECT d.district AS name,
        (SELECT COUNT(*) FROM villages v WHERE v.district = d.district) AS villages,
        (SELECT COUNT(DISTINCT t.user_id) FROM teams t JOIN villages v ON v.id = t.village_id
          WHERE v.district = d.district AND t.user_id <> 'ai' AND COALESCE(t.team_type, 'senior') <> 'u21') AS managers,
        d.founder_request_id IS NULL AND d.founder_team_id IS NULL AS founderFree
      FROM district_registrations d WHERE d.status = 'ready' ORDER BY d.district`)
    .all<{ name: string; villages: number; managers: number; founderFree: number }>();

  const capacityOf = createCapacityLookup(db);
  const districtList: LandingData["districts"] = [];
  for (const d of districts.results) {
    const capacity = await capacityOf(d.name);
    // Volný = bez zakladatele i bez lidských klubů; první hráč v něm povede ligu.
    districtList.push({
      ...d, founderFree: Boolean(d.founderFree) && d.managers === 0 && !capacity.full,
      full: capacity.full, freeSlots: capacity.freeSlots,
    });
  }

  return {
    stats: stats ?? { matches: 0, players: 0, villages: 0, districts: 0, season: null },
    districts: districtList,
    results: results.results,
    headlines,
  };
}

const CLUBS_CACHE_KEY = "public-clubs:v1";
const CLUBS_CACHE_TTL_S = 3600;

/** Adresy webů klubů, které vedou lidé (mapa webu pro vyhledávače). Kluby AI trenérů se neuvádějí. */
publicLandingRouter.get("/clubs", async (c) => {
  const cached = await c.env.CACHE_KV.get<{ slugs: string[] }>(CLUBS_CACHE_KEY, "json")
    .catch((e) => { logger.warn({ module: "public-landing" }, "čtení cache klubů", e); return null; });
  if (cached) return c.json(cached);
  const rows = await c.env.DB.prepare(`SELECT tw.custom_slug AS slug FROM teams t
      JOIN team_websites tw ON tw.team_id = t.id
      WHERE t.user_id <> 'ai' AND COALESCE(t.team_type, 'senior') <> 'u21' AND tw.custom_slug IS NOT NULL
      ORDER BY tw.custom_slug`).all<{ slug: string }>();
  const data = { slugs: rows.results.map((r) => r.slug) };
  await c.env.CACHE_KV.put(CLUBS_CACHE_KEY, JSON.stringify(data), { expirationTtl: CLUBS_CACHE_TTL_S })
    .catch((e) => logger.warn({ module: "public-landing" }, "zápis cache klubů", e));
  return c.json(data);
});

publicLandingRouter.get("/landing", async (c) => {
  const cached = await c.env.CACHE_KV.get(CACHE_KEY, "json")
    .catch((e) => { logger.warn({ module: "public-landing" }, "čtení cache", e); return null; });
  if (cached) return c.json(cached);
  const data = await loadLandingData(c.env.DB);
  await c.env.CACHE_KV.put(CACHE_KEY, JSON.stringify(data), { expirationTtl: CACHE_TTL_S })
    .catch((e) => logger.warn({ module: "public-landing" }, "zápis cache", e));
  c.header("Cache-Control", "public, max-age=300");
  return c.json(data);
});
