/** Zápas dvou výběrů: kdo nastoupí, co zápas udělá s hráči a klubem a že se nic nezapočítá dvakrát. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDistrictDb, createDistrictDb, type DistrictTestDb } from "../test-support/district-db";
import { seedVeteranLeague } from "../test-support/veterans-db";
import { createVeteranCup } from "./create";
import { playVeteranMatch } from "./match";
import { closeNominations } from "./nomination";
import { setRelease } from "./release";
import { activeCup, type CupRow, type VeteranMatchRow } from "./store";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

let t: DistrictTestDb;
beforeAll(async () => { t = await createDistrictDb(); }, 300_000);
afterEach(async () => { await clearDistrictDb(t.db); });
afterAll(async () => { await t.dispose(); });

let first: VeteranMatchRow;
const now = () => new Date(new Date(first.kickoff_at).getTime() + 60_000);
const cup = async () => (await activeCup(t.db)) as CupRow;
const one = async <T>(sql: string, ...binds: unknown[]) => (await t.db.prepare(sql).bind(...binds).first<T>())!;
const count = async (sql: string, ...binds: unknown[]) => (await one<{ n: number }>(sql, ...binds)).n;

interface LineupEntry { id: string; name: string; club: string; clubId: string }
interface Lineup { formation: string; starters: LineupEntry[]; subs: LineupEntry[] }
const played = async () => {
  const row = await one<VeteranMatchRow & { home_lineup_data: string; away_lineup_data: string; events: string; commentary: string; player_ratings: string }>(
    "SELECT * FROM veteran_matches WHERE id = ?", first.id);
  return { ...row, home: JSON.parse(row.home_lineup_data) as Lineup, away: JSON.parse(row.away_lineup_data) as Lineup };
};

beforeEach(async () => {
  await seedVeteranLeague(t.db, { id: "la", humans: 3, rating: 60 });
  await seedVeteranLeague(t.db, { id: "lb", humans: 1, rating: 50 });
  await seedVeteranLeague(t.db, { id: "lc", rating: 40 });
  await createVeteranCup(t.db, 91, new Date("2027-02-08T09:00:00Z"));
  await t.db.prepare("UPDATE veteran_cups SET status = 'nomination'").run();
  await closeNominations(t.db, await cup(), new Date("2027-02-22T19:30:00Z"));
  first = await one<VeteranMatchRow>("SELECT * FROM veteran_matches WHERE home_squad_id = 'vet-s91-la' ORDER BY round LIMIT 1");
});

describe("zápas výběrů", () => {
  it("odehraje se, zapíše sestavy s kluby, unaví hráče a kluby za ně dostanou peníze", async () => {
    expect(await playVeteranMatch({ DB: t.db }, first.id, now())).toBe(true);
    const m = await played();
    expect(m.status).toBe("simulated");
    expect(m.home.starters).toHaveLength(11);
    expect(m.away.starters).toHaveLength(11);
    expect(m.home.starters[0].club).toMatch(/^Klub la-c/);
    expect(JSON.parse(m.commentary).length).toBe(JSON.parse(m.events).length);
    expect(Object.keys(JSON.parse(m.player_ratings)).length).toBeGreaterThanOrEqual(22);

    const apps = (await t.db.prepare("SELECT player_id, team_id, apps, goals FROM veteran_players WHERE apps > 0").all<{ player_id: string; team_id: string; apps: number; goals: number }>()).results;
    expect(apps.length).toBeGreaterThanOrEqual(22);
    expect(apps.every((a) => a.apps === 1)).toBe(true);
    expect(apps.reduce((n, a) => n + a.goals, 0)).toBe(m.home_score! + m.away_score!);
    const starter = m.home.starters.find((p) => p.name.endsWith("4"))!;
    expect((await one<{ c: number }>("SELECT json_extract(life_context, '$.condition') AS c FROM players WHERE id = ?", starter.id)).c).toBeLessThan(90);

    expect(await count("SELECT COUNT(*) AS n FROM transactions WHERE type = 'veteran_fee' AND amount = 1000")).toBe(apps.length);
    const club = apps[0].team_id;
    const mine = apps.filter((a) => a.team_id === club).length;
    expect((await one<{ budget: number }>("SELECT budget FROM teams WHERE id = ?", club)).budget).toBe(40000 + mine * 1000);
    const last = await one<{ balance_after: number }>("SELECT balance_after FROM transactions WHERE team_id = ? ORDER BY balance_after DESC LIMIT 1", club);
    expect(last.balance_after).toBe(40000 + mine * 1000);
    expect(await count("SELECT COUNT(*) AS n FROM match_player_stats")).toBe(0);

    // Obec si klubu cení víc za každý start a v kronice je proč.
    expect((await one<{ favor: number }>("SELECT favor FROM village_team_favor WHERE team_id = ? AND official_id IS NULL", club)).favor).toBe(50 + mine * 2);
    expect(await count("SELECT COUNT(*) AS n FROM village_history WHERE team_id = ? AND event_type = 'veterans'", club)).toBe(1);
    // Zkušenost jako v poháru: aspoň někdo z těch, co hráli, ji má vyšší.
    expect(await count("SELECT COUNT(*) AS n FROM players WHERE json_extract(skills, '$.experience') = 61")).toBeGreaterThan(0);
  });

  it("klub s manažerem dostane po zápase zprávu, jak jeho hráč hrál a co z toho má, ostatní nic", async () => {
    await playVeteranMatch({ DB: t.db }, first.id, now());
    const m = await played();
    const humans = (await t.db.prepare("SELECT id FROM teams WHERE user_id != 'ai'").all<{ id: string }>()).results.map((r) => r.id);
    const clubs = [...new Set((await t.db.prepare("SELECT team_id FROM veteran_players WHERE apps > 0").all<{ team_id: string }>()).results.map((r) => r.team_id))];
    const expected = clubs.filter((id) => humans.includes(id));
    expect(expected.length).toBeGreaterThan(0);
    const sent = (await t.db.prepare("SELECT c.team_id, m.body, m.metadata FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.id LIKE 'vl-%'")
      .all<{ team_id: string; body: string; metadata: string }>()).results;
    expect(sent.map((s) => s.team_id).sort()).toEqual([...expected].sort());
    expect(sent[0].body).toContain(`${m.home_score}:${m.away_score}`);
    expect(sent[0].body).toContain("Karel Veterán");
    expect(sent[0].body).toMatch(/[12] 000 Kč/);
    expect(JSON.parse(sent[0].metadata)).toMatchObject({ href: `/zapas/${first.id}` });
  });

  it("běh utnutý hned po zápase nepřipraví kluby o zprávu", async () => {
    // První dávka je zápas, na nic dalšího už se nedostane.
    let batches = 0;
    const cut = new Proxy(t.db, {
      get(db, key) {
        if (key === "batch") return (stmts: D1PreparedStatement[]) => (batches++ ? Promise.reject(new Error("běh utnutý")) : db.batch(stmts));
        const value = Reflect.get(db, key) as unknown;
        return typeof value === "function" ? value.bind(db) : value;
      },
    });
    await Promise.allSettled([playVeteranMatch({ DB: cut }, first.id, now())]);
    expect((await played()).status).toBe("simulated");

    expect(await playVeteranMatch({ DB: t.db }, first.id, now())).toBe(false);
    const clubs = await count("SELECT COUNT(DISTINCT vp.team_id) AS n FROM veteran_players vp JOIN teams t ON t.id = vp.team_id WHERE vp.apps > 0 AND t.user_id != 'ai'");
    expect(clubs).toBeGreaterThan(0);
    expect(await count("SELECT COUNT(*) AS n FROM messages WHERE body LIKE 'Výběr %'")).toBe(clubs);
  });

  it("druhý běh nic nezmění", async () => {
    await playVeteranMatch({ DB: t.db }, first.id, now());
    const before = await played();
    const money = await count("SELECT COUNT(*) AS n FROM transactions");
    expect(await playVeteranMatch({ DB: t.db }, first.id, now())).toBe(false);
    await t.db.prepare("UPDATE veteran_matches SET status = 'scheduled' WHERE id = ?").bind(first.id).run();
    expect(await playVeteranMatch({ DB: t.db }, first.id, now())).toBe(false);
    expect(await count("SELECT COUNT(*) AS n FROM transactions")).toBe(money);
    expect((await played()).home_score).toBe(before.home_score);
  });

  it("koho klub nepustil, zranil se, nebo jeho klub hraje pohár, ten nejede", async () => {
    const nominated = (await t.db.prepare("SELECT player_id, team_id FROM veteran_players WHERE squad_id = 'vet-s91-la' AND place <= 16 ORDER BY place").all<{ player_id: string; team_id: string }>()).results;
    const refused = nominated.find((r) => r.team_id === "la-c1") ?? nominated[0];
    await setRelease(t.db, await cup(), refused.team_id, refused.player_id, false, "coach", now());
    const hurt = nominated.find((r) => r.team_id !== refused.team_id)!;
    await t.db.prepare("INSERT INTO injuries (id, player_id, team_id, type, description, severity, days_remaining, days_total) VALUES ('inj', ?, ?, 'sval', 'natažený sval', 'lehke', 5, 5)").bind(hurt.player_id, hurt.team_id).run();
    const cupClub = nominated.find((r) => r.team_id !== refused.team_id && r.team_id !== hurt.team_id)!.team_id;
    const at = `${first.kickoff_at.slice(0, 10)}T11:00:00.000Z`;
    await t.db.batch([
      t.db.prepare("INSERT INTO cup_competitions (id, name, season_number, total_rounds, status) VALUES ('cup', 'Pohár', 91, 7, 'active')"),
      t.db.prepare("INSERT INTO cup_teams (id, cup_id, team_id, name, strength) VALUES ('ct-1', 'cup', ?, 'Klub', 50), ('ct-2', 'cup', NULL, 'Velkoklub', 70)").bind(cupClub),
      t.db.prepare("INSERT INTO cup_matches (id, cup_id, round, bracket_pos, home_cup_team_id, away_cup_team_id, scheduled_at, status) VALUES ('cm', 'cup', 5, 1, 'ct-1', 'ct-2', ?, 'simulated')").bind(at),
    ]);
    await playVeteranMatch({ DB: t.db }, first.id, now());
    const m = await played();
    const travelled = [...m.home.starters, ...m.home.subs];
    expect(travelled).toHaveLength(16);
    expect(travelled.map((p) => p.id)).not.toContain(refused.player_id);
    expect(travelled.map((p) => p.id)).not.toContain(hurt.player_id);
    expect(travelled.map((p) => p.clubId)).not.toContain(cupClub);
  });

  it("hraje se v sestavě vedoucího a za chybějícího nastoupí jiný", async () => {
    const ids = (await t.db.prepare("SELECT player_id, position FROM veteran_players WHERE squad_id = 'vet-s91-la' AND place <= 16 ORDER BY place").all<{ player_id: string; position: string }>()).results;
    const take = (position: string, n: number) => ids.filter((r) => r.position === position).slice(-n).map((r) => ({ playerId: r.player_id, matchPosition: position }));
    const starters = [...take("GK", 1), ...take("DEF", 3), ...take("MID", 4), ...take("FWD", 3)];
    expect(starters).toHaveLength(11);
    await t.db.prepare("UPDATE veteran_squads SET lineup = ? WHERE id = 'vet-s91-la'")
      .bind(JSON.stringify({ formation: "3-4-3", tactic: "offensive", hardness: "normal", starters })).run();
    const gone = starters[5].playerId;
    await t.db.prepare("UPDATE players SET team_id = 'lb-c5' WHERE id = ?").bind(gone).run();
    await playVeteranMatch({ DB: t.db }, first.id, now());
    const m = await played();
    expect(m.home.formation).toBe("3-4-3");
    expect(m.home.starters).toHaveLength(11);
    const names = m.home.starters.map((p) => p.id);
    expect(names).not.toContain(gone);
    for (const s of starters.filter((x) => x.playerId !== gone)) expect(names).toContain(s.playerId);
  });

  it("zápas zrušeného ročníku, který už čekal ve frontě, se neodehraje", async () => {
    await t.db.prepare("UPDATE veteran_cups SET status = 'cancelled'").run();
    expect(await playVeteranMatch({ DB: t.db }, first.id, now())).toBe(false);
    expect(await one("SELECT status FROM veteran_matches WHERE id = ?", first.id)).toEqual({ status: "scheduled" });
    expect(await count("SELECT COUNT(*) AS n FROM transactions")).toBe(0);
  });

  it("zavřená liga stojí celá: její výběr nenastoupí a kluby nic nedostanou", async () => {
    await t.db.prepare("UPDATE leagues SET waiting = 1 WHERE id = 'la'").run();
    await playVeteranMatch({ DB: t.db }, first.id, now());
    expect(await one("SELECT home_score, away_score FROM veteran_matches WHERE id = ?", first.id)).toEqual({ home_score: 0, away_score: 3 });
    expect(await count("SELECT COUNT(*) AS n FROM transactions")).toBe(0);
  });

  it("ligová stopka za karty tady neplatí", async () => {
    await t.db.prepare("UPDATE players SET suspended_matches = 2 WHERE team_id LIKE 'la-%'").run();
    await playVeteranMatch({ DB: t.db }, first.id, now());
    const m = await played();
    expect(m.home.starters.length + m.home.subs.length).toBe(16);
  });

  it("výběr, který nemá ani sedm hráčů nebo přišel o ligu, prohraje kontumačně 0:3", async () => {
    await t.db.prepare("UPDATE players SET age = 25 WHERE team_id LIKE 'la-%' AND position != 'GK'").run();
    await t.db.prepare("UPDATE players SET status = 'released' WHERE team_id LIKE 'la-%' AND position = 'GK'").run();
    await playVeteranMatch({ DB: t.db }, first.id, now());
    expect(await one("SELECT status, home_score, away_score FROM veteran_matches WHERE id = ?", first.id)).toEqual({ status: "simulated", home_score: 0, away_score: 3 });
    expect(await count("SELECT COUNT(*) AS n FROM transactions")).toBe(0);

    const other = await one<VeteranMatchRow>("SELECT * FROM veteran_matches WHERE home_squad_id = 'vet-s91-lb' AND away_squad_id = 'vet-s91-lc'");
    await t.db.prepare("DELETE FROM veteran_squads WHERE id = 'vet-s91-lc'").run();
    await playVeteranMatch({ DB: t.db }, other.id, now());
    expect(await one("SELECT home_score, away_score FROM veteran_matches WHERE id = ?", other.id)).toEqual({ home_score: 3, away_score: 0 });
  });

  it("zranění patří klubu hráče a manažer se o něm dozví", async () => {
    await t.db.prepare("UPDATE players SET physical = json_set(physical, '$.injuryProneness', 100)").run();
    const matches = (await t.db.prepare("SELECT id FROM veteran_matches ORDER BY round, id").all<{ id: string }>()).results;
    for (const m of matches) {
      await playVeteranMatch({ DB: t.db }, m.id, now());
      await t.db.prepare("UPDATE players SET life_context = json_set(life_context, '$.condition', 40)").run();
    }
    const hurt = (await t.db.prepare("SELECT i.player_id, i.team_id, i.match_id, p.team_id AS club, t.user_id FROM injuries i JOIN players p ON p.id = i.player_id JOIN teams t ON t.id = p.team_id")
      .all<{ player_id: string; team_id: string; match_id: string | null; club: string; user_id: string }>()).results;
    expect(hurt.length).toBeGreaterThan(0);
    expect(hurt.every((h) => h.team_id === h.club && h.match_id === null)).toBe(true);
    expect(await count("SELECT COUNT(*) AS n FROM messages WHERE body LIKE '%zranil%'")).toBe(hurt.filter((h) => h.user_id !== "ai").length);
  });
});
