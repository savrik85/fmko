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

const CLUB_TABLES = [
  "district_event_steps", "district_ball_tables", "district_ball_candidates", "district_ball_votes", "district_event_teams", "district_events",
  "messages", "conversations", "notifications", "news", "relationships", "coach_relation_log", "condition_log", "reputation_log", "transactions", "injuries",
  "manager_relations", "sponsor_favor_log", "sponsor_team_favor", "sponsor_contracts", "sponsor_owners", "district_sponsors", "village_team_favor",
  "village_officials", "staff_members", "seasonal_events", "cup_matches", "cup_teams", "cup_competitions", "matches", "season_calendar", "players", "managers",
];

/** Smaže všechno, co si testy založily; sezóna a schéma zůstanou. */
export async function clearDistrictDb(db: D1Database): Promise<void> {
  await db.batch(CLUB_TABLES.map((table) => db.prepare(`DELETE FROM ${table}`)));
  await db.batch([
    db.prepare("DELETE FROM teams"), db.prepare("DELETE FROM villages"),
    db.prepare("DELETE FROM leagues"), db.prepare("DELETE FROM users WHERE id LIKE 'u-%' OR id = 'ai'"),
  ]);
}
