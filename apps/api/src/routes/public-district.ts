import { Hono } from "hono";
import { slugifyTeamName } from "@okresni-masina/shared";
import type { Bindings } from "../index";
import { leagueMovement, NO_LEAGUE_MOVEMENT, type LeagueMovement } from "../league/district-promotion";
import { logger } from "../lib/logger";
import { loadManagerTokens, mentionsManager, SAFE_NEWS_TYPES } from "../lib/public-news";
import { createCapacityLookup } from "../registration/district-capacity";
import { calculateStandings } from "../stats/standings";

/**
 * Veřejná stránka okresu (`/okres/prachatice`): soutěže s tabulkou, poslední a příští kolo,
 * střelci, noviny a kluby po obcích. Bez přihlášení, proto bez jmen trenérů. Drží se 10 minut v KV.
 */
export const publicDistrictRouter = new Hono<{ Bindings: Bindings }>();

const M = "public-district";
const CACHE_TTL_S = 600;
const cacheKey = (slug: string) => `public-district:v1:${slug}`;

const SCORERS_PER_LEAGUE = 5;
const NEWS_LIMIT = 5;
const NEWS_PER_TYPE = 2;
/** Okresní akce (pouť, bál, odložená kola) na úvod nepatří, na stránku okresu ano. */
const DISTRICT_NEWS_TYPES = [...SAFE_NEWS_TYPES, "district_event"];
/** Rubriky s prostým textem. Rozhovor má v těle JSON, z něj se bere jen titulek. */
const TYPES_WITH_EXCERPT = new Set(["ai_report", "ultras_report", "district_event"]);
const EXCERPT_LENGTH = 340;

export interface DistrictClub {
  id: string;
  name: string;
  villageId: string;
  isAi: boolean;
  /** Adresa klubového webu; kluby počítačových trenérů odkaz nemají. */
  site: string | null;
  leagueName: string | null;
  primaryColor: string;
  secondaryColor: string;
  badge: { pattern: string | null; primary: string | null; secondary: string | null; initials: string | null; symbol: string | null };
}

export interface DistrictTableRow {
  clubId: string; pos: number; played: number; wins: number; draws: number; losses: number; gf: number; ga: number; points: number;
  /** Posledních pět zápasů, nejnovější první. */
  form: Array<"W" | "D" | "L">;
}

export interface DistrictRound {
  number: number;
  at: string;
  matches: Array<{ homeId: string; awayId: string; homeScore: number | null; awayScore: number | null; attendance: number | null }>;
}

export interface DistrictLeague {
  id: string;
  name: string;
  level: string;
  table: DistrictTableRow[];
  movement: LeagueMovement;
  lastRound: DistrictRound | null;
  nextRound: DistrictRound | null;
  scorers: Array<{ playerId: string; name: string; clubId: string; goals: number; appearances: number }>;
}

export interface DistrictPageData {
  name: string;
  slug: string;
  managers: number;
  founderFree: boolean;
  /** Okres nové kluby nepřijímá (plno nebo ručně zavřeno). */
  full: boolean;
  /** Zavřel ho správce, liga tedy nemusí být plná. */
  closed: boolean;
  freeSlots: number | null;
  season: number | null;
  villages: Array<{ id: string; name: string; population: number; lat: number; lng: number; flavor_facts: string | null; registration_locked: number }>;
  clubs: DistrictClub[];
  leagues: DistrictLeague[];
  news: Array<{ headline: string; excerpt: string | null; type: string; league: string; at: string }>;
  others: Array<{ name: string; slug: string }>;
}

interface MatchRow {
  home_team_id: string; away_team_id: string; home_score: number | null; away_score: number | null;
  status: string; attendance: number | null; game_week: number; scheduled_at: string;
}

/** Začátek článku zkrácený na celé věty, bez značek pro tučné písmo. */
export function newsExcerpt(body: string, limit: number = EXCERPT_LENGTH): string | null {
  const text = body.replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
  if (text.length <= limit) return text || null;
  // Tečka za číslicí nebo jedním písmenem větu nekončí („16. kolo“, „1. FC“).
  const ends = [...text.slice(0, limit).matchAll(/[^\d\s]{2}[.!?…]["“]?(?=\s)/g)];
  const last = ends[ends.length - 1];
  return last ? text.slice(0, last.index + last[0].length) : null;
}

function roundOf(rows: MatchRow[], gameWeek: number): DistrictRound {
  const matches = rows.filter((m) => m.game_week === gameWeek);
  return {
    number: gameWeek,
    at: matches[0].scheduled_at,
    matches: matches.map((m) => ({
      homeId: m.home_team_id, awayId: m.away_team_id, homeScore: m.home_score, awayScore: m.away_score, attendance: m.attendance,
    })),
  };
}

function formOf(played: MatchRow[], clubId: string): DistrictTableRow["form"] {
  return played
    .filter((m) => m.home_team_id === clubId || m.away_team_id === clubId)
    .sort((a, b) => b.game_week - a.game_week).slice(0, 5)
    .map((m) => {
      const diff = ((m.home_score ?? 0) - (m.away_score ?? 0)) * (m.home_team_id === clubId ? 1 : -1);
      return diff > 0 ? "W" : diff < 0 ? "L" : "D";
    });
}

async function loadLeague(db: D1Database, league: { id: string; name: string; level: string; season_id: string }, now: string): Promise<DistrictLeague> {
  const season = await db.prepare("SELECT MAX(season_number) AS number FROM season_calendar WHERE league_id = ?")
    .bind(league.id).first<{ number: number | null }>();
  const [matches, standings, scorers, movement] = await Promise.all([
    db.prepare(`SELECT m.home_team_id, m.away_team_id, m.home_score, m.away_score, m.status, m.attendance, sc.game_week, sc.scheduled_at
        FROM matches m JOIN season_calendar sc ON sc.id = m.calendar_id
       WHERE m.league_id = ? AND sc.season_number = ? ORDER BY sc.game_week, m.id`)
      .bind(league.id, season?.number ?? 0).all<MatchRow>(),
    calculateStandings(db, league.id),
    db.prepare(`SELECT p.id AS playerId, p.first_name || ' ' || p.last_name AS name, ps.team_id AS clubId, ps.goals, ps.appearances
        FROM player_stats ps JOIN players p ON p.id = ps.player_id JOIN teams t ON t.id = ps.team_id
       WHERE ps.season_id = ? AND t.league_id = ? AND ps.goals > 0
       ORDER BY ps.goals DESC, ps.appearances, ps.assists DESC LIMIT ?`)
      .bind(league.season_id, league.id, SCORERS_PER_LEAGUE).all<DistrictLeague["scorers"][number]>(),
    leagueMovement(db, league.id)
      .catch((e) => { logger.warn({ module: M }, `postup a sestup ligy ${league.id}`, e); return NO_LEAGUE_MOVEMENT; }),
  ]);
  const played = matches.results.filter((m) => m.status === "simulated");
  const upcoming = matches.results.filter((m) => m.status === "scheduled" && m.scheduled_at > now);
  const next = [...upcoming].sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at))[0];
  return {
    id: league.id, name: league.name, level: league.level, movement,
    table: standings.map(({ teamId, gd: _gd, ...row }) => ({ ...row, clubId: teamId, form: formOf(played, teamId) })),
    lastRound: played.length > 0 ? roundOf(played, Math.max(...played.map((m) => m.game_week))) : null,
    nextRound: next ? roundOf(upcoming, next.game_week) : null,
    scorers: scorers.results,
  };
}

async function loadNews(db: D1Database, leagueIds: string[]): Promise<DistrictPageData["news"]> {
  if (leagueIds.length === 0) return [];
  const [rows, tokens] = await Promise.all([
    db.prepare(`SELECT n.headline, n.body, n.type, n.created_at AS at, l.name AS league FROM news n JOIN leagues l ON l.id = n.league_id
        WHERE n.league_id IN (${leagueIds.map(() => "?").join(",")}) AND n.type IN (${DISTRICT_NEWS_TYPES.map(() => "?").join(",")})
        ORDER BY n.created_at DESC LIMIT 60`)
      .bind(...leagueIds, ...DISTRICT_NEWS_TYPES).all<{ headline: string; body: string; type: string; at: string; league: string }>(),
    loadManagerTokens(db),
  ]);
  const perType = new Map<string, number>();
  const headlines = new Set<string>();
  const news: DistrictPageData["news"] = [];
  for (const n of rows.results) {
    const used = perType.get(n.type) ?? 0;
    // Okresní akce vychází ve všech soutěžích okresu, na stránku patří jednou.
    if (used >= NEWS_PER_TYPE || headlines.has(n.headline) || mentionsManager(n.headline, tokens)) continue;
    perType.set(n.type, used + 1);
    headlines.add(n.headline);
    const excerpt = TYPES_WITH_EXCERPT.has(n.type) ? newsExcerpt(n.body) : null;
    news.push({ headline: n.headline, type: n.type, league: n.league, at: n.at, excerpt: excerpt && !mentionsManager(excerpt, tokens) ? excerpt : null });
    if (news.length === NEWS_LIMIT) break;
  }
  return news;
}

export async function loadDistrictPage(db: D1Database, slug: string, now: Date = new Date()): Promise<DistrictPageData | null> {
  const ready = await db.prepare(`SELECT district, founder_request_id IS NULL AND founder_team_id IS NULL AS free
      FROM district_registrations WHERE status = 'ready' ORDER BY district`).all<{ district: string; free: number }>();
  const own = ready.results.find((d) => slugifyTeamName(d.district) === slug);
  if (!own) return null;

  const [season, villages, clubs, leagues, capacity] = await Promise.all([
    db.prepare("SELECT MAX(number) AS number FROM seasons WHERE status = 'active'").first<{ number: number | null }>(),
    db.prepare(`SELECT id, name, population, lat, lng, flavor_facts, registration_locked FROM villages WHERE district = ? ORDER BY population DESC, name`)
      .bind(own.district).all<DistrictPageData["villages"][number]>(),
    db.prepare(`SELECT t.id, t.name, t.village_id, t.user_id, t.primary_color, t.secondary_color, l.name AS league_name, tw.custom_slug,
          t.badge_pattern, t.badge_primary_color, t.badge_secondary_color, t.badge_initials, t.badge_symbol
        FROM teams t JOIN villages v ON v.id = t.village_id JOIN leagues l ON l.id = t.league_id AND l.waiting = 0
        LEFT JOIN team_websites tw ON tw.team_id = t.id
       WHERE v.district = ? AND COALESCE(t.team_type, 'senior') <> 'u21' AND t.name NOT LIKE 'DELETED%' ORDER BY t.name`)
      .bind(own.district).all<{
        id: string; name: string; village_id: string; user_id: string; primary_color: string; secondary_color: string; league_name: string; custom_slug: string | null;
        badge_pattern: string | null; badge_primary_color: string | null; badge_secondary_color: string | null; badge_initials: string | null; badge_symbol: string | null;
      }>(),
    db.prepare(`SELECT id, name, level, season_id FROM leagues
        WHERE district = ? AND status = 'active' AND waiting = 0 AND COALESCE(league_type, 'senior') = 'senior'
        ORDER BY CASE level WHEN 'okresni_prebor' THEN 0 WHEN 'okresni_soutez' THEN 1 ELSE 2 END, name`)
      .bind(own.district).all<{ id: string; name: string; level: string; season_id: string }>(),
    createCapacityLookup(db, now)(own.district),
  ]);

  const [leagueData, news] = await Promise.all([
    Promise.all(leagues.results.map((l) => loadLeague(db, l, now.toISOString()))),
    loadNews(db, leagues.results.map((l) => l.id)),
  ]);
  // Smazaný klub může mít v soutěži ještě řádek, na veřejnou stránku nepatří.
  const known = new Set(clubs.results.map((c) => c.id));
  for (const league of leagueData) league.table = league.table.filter((r) => known.has(r.clubId));
  const managers = new Set(clubs.results.filter((c) => c.user_id !== "ai").map((c) => c.user_id)).size;
  return {
    name: own.district, slug, managers, news, leagues: leagueData, villages: villages.results, season: season?.number ?? null,
    // Volný = bez zakladatele i bez lidských klubů; první hráč v něm povede ligu.
    founderFree: Boolean(own.free) && managers === 0 && !capacity.full, full: capacity.full, closed: capacity.manuallyClosed, freeSlots: capacity.freeSlots,
    clubs: clubs.results.map((c) => ({
      id: c.id, name: c.name, villageId: c.village_id, isAi: c.user_id === "ai", site: c.user_id === "ai" ? null : c.custom_slug ?? c.id,
      leagueName: c.league_name, primaryColor: c.primary_color, secondaryColor: c.secondary_color,
      badge: { pattern: c.badge_pattern, primary: c.badge_primary_color, secondary: c.badge_secondary_color, initials: c.badge_initials, symbol: c.badge_symbol },
    })),
    others: ready.results.filter((d) => d !== own).map((d) => ({ name: d.district, slug: slugifyTeamName(d.district) })),
  };
}

publicDistrictRouter.get("/district/:slug", async (c) => {
  const slug = c.req.param("slug");
  const key = cacheKey(slug);
  const cached = await c.env.CACHE_KV.get<DistrictPageData>(key, "json")
    .catch((e) => { logger.warn({ module: M }, "čtení cache", e); return null; });
  if (cached) return c.json(cached);
  const data = await loadDistrictPage(c.env.DB, slug);
  if (!data) return c.json({ error: "Tenhle okres ve hře zatím není." }, 404);
  await c.env.CACHE_KV.put(key, JSON.stringify(data), { expirationTtl: CACHE_TTL_S })
    .catch((e) => logger.warn({ module: M }, "zápis cache", e));
  return c.json(data);
});
