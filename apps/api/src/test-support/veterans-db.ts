/** Testovací ligy pro Ligu veteránů: kluby s hráči od 33 let, kteří mají i dovednosti na zápas. */
import { seedClub } from "./district-db";

export interface VeteranLeagueSeed {
  id: string;
  clubs?: number;
  /** Kolik prvních klubů má manažera. Ostatní jsou AI. */
  humans?: number;
  rating?: number;
  /** Bez rozpisu = liga, která ještě nehraje. */
  playing?: boolean;
}

const POSITIONS = ["GK", "DEF", "MID", "FWD"] as const;

/** Liga `<id>` s kluby `<id>-c1`… a veterány `<id>-c1-v1` (brankář), `-v2` (obrana), `-v3` (záloha), `-v4` (útok). */
export async function seedVeteranLeague(db: D1Database, seed: VeteranLeagueSeed): Promise<void> {
  const clubs = seed.clubs ?? 10;
  const rating = seed.rating ?? 50;
  // V jednom okrese smí být na úroveň jen jedna liga, proto má každá svůj.
  const district = `Okres ${seed.id}`;
  await db.prepare("INSERT INTO leagues (id, season_id, district, name) VALUES (?, 's-now', ?, ?)").bind(seed.id, district, `Liga ${seed.id}`).run();
  if (seed.playing !== false) {
    await db.prepare("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES (?, ?, 91, 1, 'monday', '2027-02-15T17:00:00.000Z', 'scheduled')")
      .bind(`cal-${seed.id}`, seed.id).run();
  }
  for (let c = 1; c <= clubs; c++) {
    const clubId = `${seed.id}-c${c}`;
    await seedClub(db, { id: clubId, district, leagueId: seed.id, players: 0, userId: c <= (seed.humans ?? 0) ? undefined : "ai" });
    await db.batch(POSITIONS.map((position, i) => db.prepare(
      `INSERT INTO players (id, team_id, first_name, last_name, age, position, overall_rating, skills, physical, personality, life_context, avatar)
       VALUES (?, ?, 'Karel', ?, ?, ?, ?, ?, ?, '{"discipline":60,"temper":40,"alcohol":30,"leadership":50,"workRate":50}', '{"condition":100,"morale":50}', '{}')`,
    ).bind(
      `${clubId}-v${i + 1}`, clubId, `Veterán${clubId}${i + 1}`, 33 + ((c + i) % 4), position, rating + (c % 5),
      JSON.stringify({
        speed: rating, technique: rating, shooting: rating, passing: rating, heading: rating, defense: rating,
        goalkeeping: position === "GK" ? rating : 5, vision: rating, creativity: rating, setPieces: rating, experience: 60,
      }),
      JSON.stringify({ stamina: rating, strength: rating }),
    )));
  }
}
