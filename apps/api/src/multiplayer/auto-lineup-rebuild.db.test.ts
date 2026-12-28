/**
 * Automatická sestava (U21 a áčko bez uložené sestavy) se před zápasem postaví z hráčů,
 * kteří opravdu nastoupí. Na produ 3.–12. 11. 2026 hrálo v U21 mimo svou pozici 5,7 %
 * hráčů v základu: automat držel 4-4-2 a díry po zraněných plnil kýmkoli.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";
import { buildMatchPlayers, createAutoLineup } from "./match-runner";

let miniflare: Miniflare;
let db: D1Database;
const TEAM = "u21-club";
const SKILLS = { speed: 40, technique: 40, shooting: 40, passing: 40, heading: 40, defense: 40, stamina: 40, strength: 40, vision: 40, creativity: 40, setPieces: 40, goalkeeping: 20 };

beforeAll(async () => {
  miniflare = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"],
  });
  db = await miniflare.getD1Database("DB");
  const dir = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const source = readFileSync(new URL(file, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " ");
    await db.exec(source);
  }
  const village = await db.prepare("SELECT id FROM villages LIMIT 1").first<{ id: string }>();
  await db.batch([
    db.prepare("INSERT INTO seasons (id, number, status) VALUES ('season-3', 3, 'active')"),
    db.prepare("INSERT INTO teams (id, user_id, village_id, name, budget, reputation, team_type, game_date) VALUES (?, 'ai', ?, 'Jiskra U21', 50000, 50, 'u21', '2026-11-12T16:00:00.000Z')")
      .bind(TEAM, village!.id),
  ]);
}, 180_000);

afterAll(async () => { await miniflare.dispose(); });

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM lineups"),
    db.prepare("DELETE FROM injuries"),
    db.prepare("DELETE FROM players"),
    db.prepare("DELETE FROM u21_lineup_rules"),
    db.prepare("UPDATE teams SET user_id = 'ai', team_type = 'u21' WHERE id = ?").bind(TEAM),
  ]);
});

async function addPlayers(spec: Record<string, number[]>) {
  const statements = Object.entries(spec).flatMap(([position, ratings]) => ratings.map((rating, i) =>
    db.prepare(
      `INSERT INTO players (id, team_id, first_name, last_name, age, position, overall_rating, skills, physical, personality, life_context, avatar, status)
       VALUES (?, ?, 'Jan', ?, 19, ?, ?, ?, ?, ?, ?, '{}', 'active')`,
    ).bind(
      `${position}-${i}`, TEAM, `${position}${i}`, position, rating, JSON.stringify(SKILLS),
      JSON.stringify({ height: 180, weight: 75, preferredFoot: "right" }), JSON.stringify({ workRate: 60 }),
      JSON.stringify({ morale: 60, condition: 90 }),
    )));
  await db.batch(statements);
}
const injure = (playerId: string) => db.prepare(
  "INSERT INTO injuries (id, player_id, team_id, type, description, severity, days_remaining, days_total) VALUES (?, ?, ?, 'sval', 'natažený sval', 'lehke', 5, 5)",
).bind(`inj-${playerId}`, playerId, TEAM).run();

async function playedLineup() {
  await createAutoLineup(db, TEAM, "cal-1");
  const row = await db.prepare("SELECT formation, players_data, is_auto FROM lineups WHERE team_id = ? AND calendar_id = 'cal-1'")
    .bind(TEAM).first<{ formation: string; players_data: string; is_auto: number }>();
  const built = await buildMatchPlayers(db, TEAM, row!.players_data, 0, { autoFormation: row!.formation });
  const starters = built.players.slice(0, 11).map((p) => ({ id: built.idMap.get(p.id)!, natural: p.position, slot: p.matchPosition ?? p.position }));
  return { row: row!, built, starters };
}

describe("automatická sestava před zápasem", () => {
  it("uloží formaci, do které kádr sedí, ne pevnou 4-4-2", async () => {
    await addPlayers({ GK: [40], DEF: [50, 48, 46, 44, 42], MID: [55, 52, 50], FWD: [60, 58] });
    const { row, starters, built } = await playedLineup();
    expect(row).toMatchObject({ formation: "5-3-2", is_auto: 1 });
    expect(built.formation).toBe("5-3-2");
    expect(starters).toHaveLength(11);
    expect(starters.filter((p) => p.natural !== p.slot)).toEqual([]);
  });

  it("po zranění přestaví formaci z dostupných, místo aby díru zaplnil hráčem z jiné řady", async () => {
    // Na 4-4-2 kádr přesně sedí. Zraní se záložník: zbylí hráči dají 5-3-2 s každým na svém místě.
    await addPlayers({ GK: [40, 30], DEF: [50, 48, 46, 44, 43], MID: [55, 52, 51, 49], FWD: [60, 58] });
    await injure("MID-2");
    const { row, built, starters } = await playedLineup();
    expect(row.formation).toBe("4-4-2");
    expect(built.formation).toBe("5-3-2");
    expect(starters.some((p) => p.id === "MID-2")).toBe(false);
    expect(starters.filter((p) => p.natural !== p.slot)).toEqual([]);
    // Náhradní brankář zůstává na lavičce.
    expect(starters.filter((p) => p.natural === "GK")).toEqual([{ id: "GK-0", natural: "GK", slot: "GK" }]);
  });

  it("sestavu od trenéra runner nepřestavuje: bez příznaku automatu zůstává, jak je uložená", async () => {
    await addPlayers({ GK: [40], DEF: [50, 48, 46, 44, 42], MID: [55, 52, 50], FWD: [60, 58] });
    // Trenér schválně postavil pátého obránce do zálohy ve 4-4-2.
    const picks = [
      { playerId: "GK-0", matchPosition: "GK" },
      ...["DEF-0", "DEF-1", "DEF-2", "DEF-3"].map((playerId) => ({ playerId, matchPosition: "DEF" })),
      ...["MID-0", "MID-1", "MID-2", "DEF-4"].map((playerId) => ({ playerId, matchPosition: "MID" })),
      ...["FWD-0", "FWD-1"].map((playerId) => ({ playerId, matchPosition: "FWD" })),
    ];
    const built = await buildMatchPlayers(db, TEAM, JSON.stringify(picks), 0, {});
    expect(built.formation).toBeNull();
    const moved = built.players.slice(0, 11).find((p) => built.idMap.get(p.id) === "DEF-4");
    expect(moved?.matchPosition).toBe("MID");
  });
});

describe("sestava U21 podle přání trenéra", () => {
  /** Kádr sedí přesně na 4-4-2. Nejslabší v každé řadě by bez přání seděl na lavičce. */
  const addSquad = () => addPlayers({ GK: [40, 20], DEF: [50, 48, 46, 44, 21], MID: [55, 52, 51, 49, 22], FWD: [60, 58, 23] });
  const wish = async (formation: string | null, mustPlay: string[], team: { userId?: string; type?: string } = {}) => {
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO users (id, email, password_hash) VALUES ('coach', 'coach@example.test', 'x')"),
      db.prepare("UPDATE teams SET user_id = ?, team_type = ? WHERE id = ?").bind(team.userId ?? "coach", team.type ?? "u21", TEAM),
      db.prepare("INSERT INTO u21_lineup_rules (team_id, formation, must_play) VALUES (?, ?, ?)").bind(TEAM, formation, JSON.stringify(mustPlay)),
    ]);
  };
  const ids = (starters: Array<{ id: string }>) => starters.map((p) => p.id);
  const stored = (row: { players_data: string }) => (JSON.parse(row.players_data) as Array<{ playerId: string }>).map((p) => p.playerId);

  it("vybraní nastoupí na svém místě, i když jsou nejslabší: v uložené sestavě i na hřišti", async () => {
    await addSquad();
    await wish(null, ["GK-1", "DEF-4", "FWD-2"]);
    const { row, starters } = await playedLineup();
    for (const list of [stored(row), ids(starters)]) {
      expect(list).toEqual(expect.arrayContaining(["GK-1", "DEF-4", "FWD-2"]));
      expect(list).toHaveLength(11);
    }
    expect(starters.filter((p) => p.natural !== p.slot)).toEqual([]);
  });

  it("zraněný vybraný se přeskočí a jeho místo vezme jiný, ostatní vybraní hrají dál", async () => {
    await addSquad();
    await wish(null, ["DEF-4", "MID-4"]);
    await injure("DEF-4");
    const { starters } = await playedLineup();
    expect(ids(starters)).toContain("MID-4");
    expect(ids(starters)).not.toContain("DEF-4");
    expect(starters).toHaveLength(11);
  });

  it("pevná formace platí, i když by kádr seděl jinam", async () => {
    await addSquad();
    await wish("3-4-3", []);
    const { row, built } = await playedLineup();
    expect(row.formation).toBe("3-4-3");
    expect(built.formation).toBe("3-4-3");
  });

  it("přání se netýká áčka ani klubu, který vede počítač", async () => {
    await addSquad();
    await wish("3-4-3", ["DEF-4"], { type: "senior" });
    expect(ids((await playedLineup()).starters)).not.toContain("DEF-4");
    await db.batch([
      db.prepare("DELETE FROM lineups"),
      db.prepare("UPDATE teams SET user_id = 'ai', team_type = 'u21' WHERE id = ?").bind(TEAM),
    ]);
    const { row, starters } = await playedLineup();
    expect(ids(starters)).not.toContain("DEF-4");
    expect(row.formation).toBe("4-4-2");
  });

  it("šanci všem dostane jen U21 člověka: áčko a klub počítače hrají dál s nejlepšími", async () => {
    await addSquad();
    await wish("4-4-2", []);
    await db.batch([
      db.prepare("UPDATE u21_lineup_rules SET priority = 'chances'"),
      db.prepare("INSERT OR IGNORE INTO leagues (id, season_id, district, name) VALUES ('L', 'season-3', 'Prachatice', 'Liga U21')"),
      db.prepare("INSERT OR IGNORE INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES ('cal-0', 'L', 3, 1, 'sunday', '2026-11-08T16:00:00.000Z', 'simulated')"),
      db.prepare("INSERT OR IGNORE INTO matches (id, league_id, calendar_id, home_team_id, away_team_id, status) VALUES ('m-0', 'L', 'cal-0', ?1, ?1, 'simulated')").bind(TEAM),
      ...["MID-0", "MID-1", "MID-2", "MID-3"].map((id) => db.prepare(
        "INSERT OR IGNORE INTO match_player_stats (id, match_id, player_id, team_id, minutes_played) VALUES (?, 'm-0', ?, ?, 90)").bind(`s-${id}`, id, TEAM)),
    ]);
    expect(ids((await playedLineup()).starters)).toContain("MID-4");
    for (const [userId, type] of [["ai", "u21"], ["coach", "senior"]]) {
      await db.batch([db.prepare("DELETE FROM lineups"), db.prepare("UPDATE teams SET user_id = ?, team_type = ? WHERE id = ?").bind(userId, type, TEAM)]);
      expect(ids((await playedLineup()).starters)).not.toContain("MID-4");
    }
  });

  it("nečitelné přání zápas nezastaví, sestavu složí automat", async () => {
    await addSquad();
    await wish(null, []);
    await db.prepare("UPDATE u21_lineup_rules SET must_play = '{rozbité'").run();
    expect((await playedLineup()).starters).toHaveLength(11);
  });
});
