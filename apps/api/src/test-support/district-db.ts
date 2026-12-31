/**
 * Testovací databáze pro okresní akce a ples: skutečná D1 se všemi migracemi a malý okres
 * s lidskými a AI kluby. Schéma je stejné jako na produkci, takže test pozná i chybějící sloupec.
 */
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";

export interface DistrictTestDb {
  db: D1Database;
  dispose: () => Promise<void>;
}

export async function createDistrictDb(): Promise<DistrictTestDb> {
  const miniflare = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  const db = await miniflare.getD1Database("DB");
  const dir = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(new URL(file, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " "));
  }
  await db.batch([
    db.prepare("UPDATE seasons SET status = 'finished'"),
    db.prepare("INSERT INTO seasons (id, number, status) VALUES ('s-now', 91, 'active')"),
  ]);
  return { db, dispose: () => miniflare.dispose() };
}

export interface ClubSeed {
  id: string;
  district?: string;
  leagueId?: string;
  /** Bez hodnoty lidský trenér; `ai` = AI klub. */
  userId?: string;
  players?: number;
  gameDate?: string;
  budget?: number;
  alcohol?: number;
}

/** Klub s obcí, ligou, trenérem a hráči `<id>-p1`, `<id>-p2`… */
export async function seedClub(db: D1Database, club: ClubSeed): Promise<void> {
  const district = club.district ?? "Prachatice";
  const leagueId = club.leagueId ?? `l-${district}`;
  const userId = club.userId ?? `u-${club.id}`;
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO leagues (id, season_id, district, name) VALUES (?, 's-now', ?, ?)").bind(leagueId, district, `Liga ${district}`),
    db.prepare("INSERT OR IGNORE INTO users (id, email, password_hash) VALUES (?, ?, 'x')").bind(userId, `${userId}@test.invalid`),
    db.prepare("INSERT INTO villages (id, name, district, region, population, size, lat, lng) VALUES (?, ?, ?, 'Jihočeský', 900, 'village', 49, 14)").bind(`v-${club.id}`, `Obec ${club.id}`, district),
    db.prepare("INSERT INTO teams (id, user_id, village_id, name, league_id, budget, game_date) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(club.id, userId, `v-${club.id}`, `Klub ${club.id}`, leagueId, club.budget ?? 40000, club.gameDate ?? "2027-01-08T04:00:00.000Z"),
    db.prepare("INSERT INTO managers (id, user_id, team_id, name, backstory, avatar) VALUES (?, ?, ?, ?, 'trenér', '{}')").bind(`m-${club.id}`, userId, club.id, `Josef Trenér${club.id}`),
    ...Array.from({ length: club.players ?? 12 }, (_, i) => db.prepare(
      `INSERT INTO players (id, team_id, first_name, last_name, age, position, overall_rating, skills, physical, personality, life_context, avatar)
       VALUES (?, ?, 'Jan', ?, 25, 'MID', 40, '{}', '{}', ?, '{"condition":100,"morale":50}', '{}')`,
    ).bind(`${club.id}-p${i + 1}`, club.id, `Hráč${club.id}${i + 1}`, JSON.stringify({ alcohol: club.alcohol ?? 40, temper: 50, discipline: 50, leadership: 50 }))),
  ]);
}

/** K áčku ze `seedClub` tým U21 `<id>-u21` ve vlastní lize a osmnáctiletí hráči `<id>-y1`, `<id>-y2`… */
export async function seedU21Team(db: D1Database, clubId: string, opts: { players?: number } = {}): Promise<string> {
  const u21Id = `${clubId}-u21`;
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO leagues (id, season_id, district, name, level, league_type, parent_league_id, waiting)
       SELECT l.id || '-u21', l.season_id, l.district || ' U21', l.name || ' U21', l.level, 'u21', l.id, l.waiting FROM leagues l JOIN teams t ON t.league_id = l.id WHERE t.id = ?`).bind(clubId),
    db.prepare(`INSERT INTO teams (id, user_id, village_id, name, league_id, budget, game_date, team_type, parent_team_id)
       SELECT ?, user_id, village_id, name || ' U21', league_id || '-u21', 0, game_date, 'u21', id FROM teams WHERE id = ?`).bind(u21Id, clubId),
    ...Array.from({ length: opts.players ?? 0 }, (_, i) => db.prepare(
      `INSERT INTO players (id, team_id, first_name, last_name, age, position, overall_rating, skills, physical, personality, life_context, avatar)
       VALUES (?, ?, 'Petr', ?, 18, 'MID', 30, ?, '{"stamina":30,"strength":30}', '{"discipline":90,"workRate":60,"alcohol":10,"temper":30,"patriotism":50,"leadership":40}', '{"condition":100,"morale":60}', '{}')`,
    ).bind(`${clubId}-y${i + 1}`, u21Id, `Mladý${clubId}${i + 1}`,
      JSON.stringify({ speed: 30, technique: 30, shooting: 30, passing: 30, heading: 30, defense: 30, goalkeeping: 5, vision: 30, creativity: 30, setPieces: 30 }))),
  ]);
  return u21Id;
}

/** Volný člověk na trhu zaměstnanců. O síle trenéra U21 rozhoduje trénování a úsudek. */
export async function seedCandidate(db: D1Database, id: string, opts: { skill?: number; gender?: string } = {}): Promise<void> {
  const skill = opts.skill ?? 20;
  await db.prepare(
    `INSERT INTO staff_members (id, district, profession, first_name, last_name, gender, age, coaching, judgement, weekly_wage, signing_fee, avatar)
     VALUES (?, 'Prachatice', 'trener_brankaru', 'Karel', ?, ?, 45, ?, ?, 230, 900, '{}')`,
  ).bind(id, `Novák${id}`, opts.gender ?? "m", skill, skill).run();
}

/** Trenér U21 rovnou v klubu, bez náboru a bez SMS. */
export async function seedU21Coach(db: D1Database, clubId: string, opts: { id?: string; skill?: number } = {}): Promise<void> {
  const id = opts.id ?? `${clubId}-coach`;
  await seedCandidate(db, id, opts);
  await db.prepare("UPDATE staff_members SET team_id = ?, extra_role = 'u21_coach' WHERE id = ?").bind(clubId, id).run();
}

/** Ligový zápas v den `day` v 16:00 UTC. Bez ligy přátelák, ten má den v `created_at`. */
export async function seedMatch(
  db: D1Database, m: { id: string; day: string; home: string; away: string; leagueId?: string; status?: string },
): Promise<void> {
  const at = `${m.day}T16:00:00.000Z`;
  const status = m.status ?? "scheduled";
  await db.batch([
    ...(m.leagueId ? [db.prepare(
      "INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES (?, ?, 91, 1, 'thursday', ?, ?)",
    ).bind(`cal-${m.id}`, m.leagueId, at, status)] : []),
    db.prepare("INSERT INTO matches (id, league_id, calendar_id, round, home_team_id, away_team_id, status, created_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?)")
      .bind(m.id, m.leagueId ?? null, m.leagueId ? `cal-${m.id}` : null, m.home, m.away, status, at),
  ]);
}

const CLUB_TABLES = [
  // Co po sobě nechá noční běh.
  "daily_tick_steps", "team_day_log", "training_log", "team_fanbase", "fanbase_snapshots", "stadiums", "equipment_listings", "equipment",
  "village_brigades", "village_petitions", "sponsor_pub_encounters", "u21_lineup_rules", "u21_coach_weeks",
  "veteran_matches", "veteran_players", "veteran_votes", "veteran_candidacies", "veteran_squads", "veteran_cups",
  "district_event_steps", "district_ball_tables", "district_ball_candidates", "district_ball_votes", "district_event_teams", "district_events",
  "messages", "conversations", "notifications", "news", "relationships", "coach_relation_log", "condition_log", "reputation_log", "manager_attr_log", "transactions", "injuries",
  "manager_relations", "sponsor_favor_log", "sponsor_team_favor", "sponsor_contracts", "sponsor_owners", "district_sponsors", "village_team_favor", "village_history",
  "village_officials", "staff_members", "seasonal_events", "cup_matches", "cup_teams", "cup_competitions", "match_player_stats", "matches", "lineups", "season_calendar", "player_stats", "players", "managers",
];

/** Smaže všechno, co si testy založily; sezóna a schéma zůstanou. */
export async function clearDistrictDb(db: D1Database): Promise<void> {
  await db.batch(CLUB_TABLES.map((table) => db.prepare(`DELETE FROM ${table}`)));
  await db.batch([
    db.prepare("DELETE FROM teams"), db.prepare("DELETE FROM villages"),
    db.prepare("DELETE FROM leagues"), db.prepare("DELETE FROM users WHERE id LIKE 'u-%' OR id = 'ai'"),
  ]);
}
