/** Stěhování klubu do jiné obce okresu (správce) na skutečné D1 se všemi migracemi. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDistrictDb, seedClub, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { relocateClub } from "./club-relocate";

let t: DistrictTestDb;
let db: D1Database;

beforeAll(async () => { t = await createDistrictDb(); db = t.db; }, 120_000);
afterAll(async () => { await t.dispose(); });

let run = 0;
let club = "";
let u21 = "";
let target = "";
/** Každý test má vlastní klub i cílovou obec, databáze je společná. */
beforeEach(async () => {
  run++;
  club = `mv${run}`;
  target = `v-target-${run}`;
  await seedClub(db, { id: club, players: 3 });
  u21 = await seedU21Team(db, club, { players: 2 });
  await db.batch([
    db.prepare("UPDATE villages SET lat = 49.137, lng = 13.7291, name = ? WHERE id = ?").bind(`Vacov${run}`, `v-${club}`),
    db.prepare("UPDATE teams SET name = ? WHERE id = ?").bind(`SK KMP Vacov${run}`, club),
    db.prepare("UPDATE teams SET name = ? WHERE id = ?").bind(`SK KMP Vacov${run} U21`, u21),
    db.prepare("INSERT INTO villages (id, name, district, region, population, size, lat, lng) VALUES (?, ?, 'Prachatice', 'Jihočeský kraj', 156, 'hamlet', 49.1388, 13.6642)")
      .bind(target, `Javorník${run}`),
    db.prepare("UPDATE players SET residence = ?, commute_km = 0 WHERE id IN (?, ?)").bind(`Vacov${run}`, `${club}-p1`, `${club}-y1`),
    db.prepare("UPDATE players SET residence = 'Stachy', commute_km = 9 WHERE id = ?").bind(`${club}-p2`),
    db.prepare("UPDATE players SET residence = ?, commute_km = 7 WHERE id = ?").bind(`Javorník${run}`, `${club}-p3`),
  ]);
});

const move = (over: Partial<Parameters<typeof relocateClub>[1]> = {}) =>
  relocateClub(db, { teamId: club, villageId: target, newName: `SK KMP Javorník${run}`, ...over });
const teamRow = (id: string) => db.prepare("SELECT name, village_id FROM teams WHERE id = ?").bind(id).first<{ name: string; village_id: string }>();
const commute = async (id: string) => (await db.prepare("SELECT commute_km AS km FROM players WHERE id = ?").bind(id).first<{ km: number }>())?.km;

describe("stěhování klubu do jiné obce", () => {
  it("přesune áčko i U21 a přejmenuje oba", async () => {
    expect(await move()).toMatchObject({ ok: true, moved: true, oldName: `SK KMP Vacov${run}`, newName: `SK KMP Javorník${run}` });
    expect(await teamRow(club)).toEqual({ name: `SK KMP Javorník${run}`, village_id: target });
    expect(await teamRow(u21)).toEqual({ name: `SK KMP Javorník${run} U21`, village_id: target });
  });

  it("peníze, liga, trenér ani hráči se nezmění", async () => {
    const snapshot = async () => ({
      team: await db.prepare("SELECT budget, league_id, user_id, reputation, stadium_name FROM teams WHERE id = ?").bind(club).first(),
      players: (await db.prepare("SELECT id, team_id, overall_rating, residence, life_context FROM players WHERE team_id IN (?, ?) ORDER BY id").bind(club, u21).all()).results,
      manager: await db.prepare("SELECT * FROM managers WHERE team_id = ?").bind(club).first(),
    });
    const before = await snapshot();
    await move();
    expect(await snapshot()).toEqual(before);
  });

  it("hráči ze staré obce nově dojíždějí, místní z nové obce už ne, ostatním se dojíždění nemění", async () => {
    await move();
    expect(await commute(`${club}-p1`)).toBe(5);
    expect(await commute(`${club}-y1`)).toBe(5);
    expect(await commute(`${club}-p2`)).toBe(9);
    expect(await commute(`${club}-p3`)).toBe(0);
  });

  it("vztahy se starou radnicí skončí, v nové obci začíná klub na padesáti", async () => {
    const official = `vo-${run}`;
    await db.batch([
      db.prepare(`INSERT INTO village_officials (id, village_id, role, first_name, last_name, age, occupation, face_config, personality, term_end_at)
                  VALUES (?, ?, 'starosta', 'Karel', 'Starý', 60, 'truhlář', '{}', 'sportovec', '2028-01-01')`).bind(official, `v-${club}`),
      db.prepare("INSERT INTO village_team_favor (id, village_id, team_id, official_id, favor, trust) VALUES (?, ?, ?, NULL, 80, 70)").bind(`f1-${run}`, `v-${club}`, club),
      db.prepare("INSERT INTO village_team_favor (id, village_id, team_id, official_id, favor, trust) VALUES (?, ?, ?, ?, 90, 90)").bind(`f2-${run}`, `v-${club}`, club, official),
      db.prepare(`INSERT INTO village_petitions (id, village_id, team_id, topic, title, description, reward_favor, ignore_penalty, expires_at)
                  VALUES (?, ?, ?, 'x', 'Petice', 'x', 5, -5, '2028-01-01')`).bind(`pe-${run}`, `v-${club}`, club),
      db.prepare(`INSERT INTO village_investments (id, village_id, team_id, type, offered_amount, required_contribution, favor_threshold, expires_at)
                  VALUES (?, ?, ?, 'pitch_renovation', 1000, 500, 50, '2028-01-01')`).bind(`in-${run}`, `v-${club}`, club),
      db.prepare("INSERT INTO village_pub_encounters (id, village_id, team_id, official_id, expires_at) VALUES (?, ?, ?, ?, '2028-01-01')").bind(`pu-${run}`, `v-${club}`, club, official),
    ]);
    await move();
    const favor = (await db.prepare("SELECT village_id, official_id, favor, trust FROM village_team_favor WHERE team_id = ?").bind(club).all()).results;
    expect(favor).toEqual([{ village_id: target, official_id: null, favor: 50, trust: 50 }]);
    const status = async (table: string, id: string) => (await db.prepare(`SELECT status FROM ${table} WHERE id = ?`).bind(id).first<{ status: string }>())?.status;
    expect(await status("village_petitions", `pe-${run}`)).toBe("expired");
    expect(await status("village_investments", `in-${run}`)).toBe("expired");
    expect(await status("village_pub_encounters", `pu-${run}`)).toBe("expired");
  });

  it("cizí klub ve stejné staré obci zůstane, jak byl", async () => {
    await seedClub(db, { id: `other${run}`, players: 1 });
    await db.batch([
      db.prepare("UPDATE teams SET village_id = ? WHERE id = ?").bind(`v-${club}`, `other${run}`),
      db.prepare("UPDATE players SET residence = ?, commute_km = 0 WHERE id = ?").bind(`Vacov${run}`, `other${run}-p1`),
      db.prepare("INSERT INTO village_team_favor (id, village_id, team_id, official_id, favor, trust) VALUES (?, ?, ?, NULL, 66, 50)").bind(`fo-${run}`, `v-${club}`, `other${run}`),
    ]);
    await move();
    expect((await teamRow(`other${run}`))?.village_id).toBe(`v-${club}`);
    expect(await commute(`other${run}-p1`)).toBe(0);
    expect(await db.prepare("SELECT favor FROM village_team_favor WHERE team_id = ?").bind(`other${run}`).first()).toEqual({ favor: 66 });
  });

  it("liga se o stěhování dozví ze Zpravodaje, jednou", async () => {
    await move();
    await move();
    const news = (await db.prepare("SELECT type, headline, body FROM news WHERE headline LIKE ?").bind(`SK KMP Vacov${run} %`).all()).results;
    expect(news).toEqual([{
      type: "rename",
      headline: `SK KMP Vacov${run} se stěhuje do obce Javorník${run}`,
      body: `Klub SK KMP Vacov${run} opouští obec Vacov${run} a nově hraje v obci Javorník${run}. Jmenuje se SK KMP Javorník${run}.`,
    }]);
  });

  it("nanečisto nic nezapíše", async () => {
    expect(await move({ dryRun: true })).toMatchObject({ ok: true, moved: false, commuters: 2 });
    expect(await teamRow(club)).toEqual({ name: `SK KMP Vacov${run}`, village_id: `v-${club}` });
    expect(await commute(`${club}-p1`)).toBe(0);
  });

  it("název se starou obcí v areálu se přepíše, název po sponzorovi zůstane", async () => {
    await db.prepare("UPDATE teams SET stadium_name = ? WHERE id = ?").bind(`Sportovní areál Vacov${run}`, club).run();
    await move();
    expect(await db.prepare("SELECT stadium_name FROM teams WHERE id = ?").bind(club).first()).toEqual({ stadium_name: `Sportovní areál Javorník${run}` });
  });

  it.each([
    ["neznámý klub", () => ({ teamId: "nikdo" }), 404],
    ["U21 se stěhuje jen s áčkem", () => ({ teamId: u21 }), 400],
    ["neznámá obec", () => ({ villageId: "nikde" }), 404],
    ["neplatný název", () => ({ newName: "X" }), 400],
  ])("odmítne: %s", async (_label, over, status) => {
    expect(await move(over())).toMatchObject({ ok: false, status });
    expect(await teamRow(club)).toEqual({ name: `SK KMP Vacov${run}`, village_id: `v-${club}` });
  });

  it("odmítne obec v jiném okrese a obec zavřenou pro nové kluby", async () => {
    await db.prepare("UPDATE villages SET district = 'Strakonice' WHERE id = ?").bind(target).run();
    expect(await move()).toMatchObject({ ok: false, status: 400 });
    await db.prepare("UPDATE villages SET district = 'Prachatice', registration_locked = 1 WHERE id = ?").bind(target).run();
    expect(await move()).toMatchObject({ ok: false, status: 400 });
    expect((await teamRow(club))?.village_id).toBe(`v-${club}`);
  });

  it("název cizího klubu nevezme a klub nechá na místě", async () => {
    await seedClub(db, { id: `taken${run}`, players: 0 });
    await db.prepare("UPDATE teams SET name = ? WHERE id = ?").bind(`SK KMP Javorník${run}`, `taken${run}`).run();
    expect(await move()).toMatchObject({ ok: false, status: 409 });
    expect(await teamRow(club)).toEqual({ name: `SK KMP Vacov${run}`, village_id: `v-${club}` });
  });
});
