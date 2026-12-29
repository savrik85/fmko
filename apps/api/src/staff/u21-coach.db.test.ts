/**
 * Trenér U21 jako zaměstnanec klubu a jeho tréninkový týden. Klub trénuje v úterý techniku a ve čtvrtek
 * zápasovou praxi, U21 hraje v úterý a v pátek, takže trénuje ve středu (přesunuto) a ve čtvrtek.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { ROLE_DEFS, STAFF_ROLE_ORDER, staffRoleLabel } from "@okresni-masina/shared";
import { createRng } from "../generators/rng";
import type { Bindings } from "../index";
import { executeDailyTick } from "../season/daily-tick";
import { loadU21TrainingWeek } from "../season/u21-training";
import { hireStaff } from "../services/staff-hire";
import { clearDistrictDb, createDistrictDb, seedCandidate, seedClub, seedMatch, seedU21Coach, seedU21Team, type DistrictTestDb } from "../test-support/district-db";
import { answerTopic } from "./staff-answers";
import { withGender } from "./team-manager-texts";
import { maintainStaffPool } from "./staff-generator";
import { loadStaffInRole } from "./staff-member";
import { STAFF_ROLE_SQL } from "./staff-role";
import { loadU21Coach } from "./u21-coach";
import { ensureCoachWeek } from "./u21-coach-week";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const [SUN, MON, TUE, WED, THU, FRI] = ["2027-01-10", "2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14", "2027-01-15"];
const CLUB_PLAN = JSON.stringify({ 2: { type: "technique", intensity: "hard" }, 4: { type: "match_practice", intensity: "normal" } });
const TOP = 20;
/** Co nejlepší trenér vybere tomuhle kádru: v týdnu se zápasy a v týdnu bez nich. */
const COACHED = { 3: "conditioning", 4: "tactics" };
const COACHED_TEXT = "Ve středu budeme běhat a ve čtvrtek projdeme taktiku. Úterní trénink jsem kvůli zápasu hodil na středu, bude kratší.";
const COACHED_WITHOUT_MATCHES = { 2: "tactics", 4: "conditioning" };

let ctx: DistrictTestDb;
let db: D1Database;
let api: (method: string, path: string, body?: unknown) => Promise<{ status: number; body: any }>;
const kvOver = (entries: Map<string, string>) => ({
  get: async (key: string, type?: unknown) => { const v = entries.get(key) ?? null; return v && type ? JSON.parse(v) : v; },
  put: async (key: string, value: string) => { entries.set(key, value); }, delete: async (key: string) => { entries.delete(key); },
  list: async () => ({ keys: [], list_complete: true, cacheStatus: null }),
}) as unknown as KVNamespace;
/** Značky hotových nočních běhů, každý test začíná bez nich. */
const marks = new Map<string, string>();
const sessions = kvOver(new Map());
const env = () => ({ DB: db, CACHE_KV: kvOver(marks), SESSION_KV: sessions }) as unknown as Bindings;

const tick = (day: string, options = {}) => executeDailyTick(env(), new Date(`${day}T03:00:00.000Z`), options);
const setDay = (day: string) => db.prepare("UPDATE teams SET game_date = ?").bind(`${day}T16:00:00.000Z`).run();
const addCandidate = (id: string, skill = TOP, gender = "m") => seedCandidate(db, id, { skill, gender });
const appoint = (id: string, clubId = "club", skill = TOP) => seedU21Coach(db, clubId, { id, skill });
const roleOf = (id: string) => db.prepare(`SELECT team_id, role, extra_role, ${STAFF_ROLE_SQL} AS real_role FROM staff_members WHERE id = ?`)
  .bind(id).first<{ team_id: string | null; role: string | null; extra_role: string | null; real_role: string | null }>();
const budget = async (teamId = "club") => (await db.prepare("SELECT budget FROM teams WHERE id = ?").bind(teamId).first<{ budget: number }>())?.budget;
const weeks = async (teamId = "club-u21") => (await db.prepare("SELECT week_start, staff_id, focus FROM u21_coach_weeks WHERE team_id = ? ORDER BY week_start")
  .bind(teamId).all<{ week_start: string; staff_id: string; focus: string }>()).results.map((w) => ({ week: w.week_start, coach: w.staff_id, focus: JSON.parse(w.focus) }));
const savePlan = (focus: Record<number, string>) => db.prepare("UPDATE u21_coach_weeks SET focus = ?").bind(JSON.stringify(focus)).run();
const typesOf = async (day: string, teamId = "club-u21") => Object.fromEntries((await loadU21TrainingWeek(db, teamId, day)).sessions.map((s) => [s.weekday, s.type]));
const trainedTypes = async (teamId: string, day: string) => (await db.prepare("SELECT DISTINCT training_type AS type FROM training_log WHERE team_id = ? AND substr(game_date, 1, 10) = ?")
  .bind(teamId, day).all<{ type: string }>()).results.map((r) => r.type);
const paid = async (day: string) => (await db.prepare("SELECT description FROM transactions WHERE team_id = 'club' AND type = 'training_cost' AND substr(game_date, 1, 10) = ? AND description LIKE '%U21%'")
  .bind(day).all()).results.length;
const hellos = async () => (await db.prepare("SELECT body FROM messages WHERE json_extract(metadata, '$.type') = 'u21_coach_hello' ORDER BY rowid").all<{ body: string }>()).results.map((r) => r.body);

beforeAll(async () => {
  ctx = await createDistrictDb();
  db = ctx.db;
  await db.prepare("ALTER TABLE teams ADD COLUMN training_days TEXT").run();
  await db.prepare("INSERT OR REPLACE INTO game_clock (id, offset_days) VALUES (1, 0)").run();
  const { staffRouter } = await import("../routes/staff");
  const { createSession } = await import("../auth/session");
  const tokens = { club: await createSession(sessions, "u-club", "club@example.test", "club"), lone: await createSession(sessions, "u-lone", "lone@example.test", "lone") };
  const app = new Hono<{ Bindings: Bindings }>();
  app.route("/api", staffRouter);
  api = async (method, path, body) => {
    const token = path.startsWith("lone/") ? tokens.lone : tokens.club;
    const res = await app.request(`/api/teams/${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}),
    }, env());
    return { status: res.status, body: await res.json() };
  };
}, 180_000);
afterAll(async () => { await ctx?.dispose(); });

beforeEach(async () => {
  marks.clear();
  await clearDistrictDb(db);
  for (const id of ["club", "rival", "lone"]) await seedClub(db, { id, players: 2, budget: 100_000 });
  await seedClub(db, { id: "robot", userId: "ai", players: 2, budget: 100_000 });
  // Nejlepší lidé chtějí trenéra s licencí.
  await db.prepare("UPDATE managers SET licence_level = 3").run();
  await db.prepare("UPDATE teams SET training_plan = ? WHERE id IN ('club', 'robot')").bind(CLUB_PLAN).run();
  for (const id of ["club", "rival", "robot"]) await seedU21Team(db, id, { players: 12 });
  for (const day of [TUE, FRI]) {
    await seedMatch(db, { id: `a-${day}`, day, home: "club-u21", away: "rival-u21", leagueId: "l-Prachatice-u21" });
  }
  await setDay(SUN);
});

describe("trenér U21 jako zaměstnanec", () => {
  it("jde najmout, zaplatí se podpisné a druhý už ne", async () => {
    await addCandidate("a");
    await addCandidate("b");
    expect(await hireStaff(db, "club", "a", "u21_coach")).toEqual({ ok: true });
    expect(await roleOf("a")).toEqual({ team_id: "club", role: null, extra_role: "u21_coach", real_role: "u21_coach" });
    expect(await budget()).toBe(99_100);
    expect(await hireStaff(db, "club", "b", "u21_coach")).toMatchObject({ ok: false, status: 409 });
    expect((await api("GET", "club/staff")).body.staff.map((s: { id: string; role: string }) => [s.id, s.role])).toEqual([["a", "u21_coach"]]);
    expect(await loadU21Coach(db, "club-u21")).toEqual({ staffId: "a", clubId: "club", human: true, strength: TOP });
    expect(await loadU21Coach(db, "rival-u21")).toBeNull();
  });

  it("klub bez U21 ho nenajme a nikoho na něj nepřesune", async () => {
    await addCandidate("a");
    await addCandidate("b");
    expect(await hireStaff(db, "lone", "a", "u21_coach")).toEqual({ ok: false, status: 400, error: "Klub nemá tým U21." });
    expect((await roleOf("a"))?.team_id).toBeNull();
    await hireStaff(db, "lone", "b", "trener_brankaru");
    expect(await api("POST", "lone/staff/b/reassign", { role: "u21_coach" })).toEqual({ status: 400, body: { error: "Klub nemá tým U21." } });
    expect((await roleOf("b"))?.real_role).toBe("trener_brankaru");
    expect(await budget("lone")).toBe(99_100);
  });

  it("po nástupu se jednou představí a řekne nejbližší tréninky", async () => {
    await addCandidate("a");
    await hireStaff(db, "club", "a", "u21_coach");
    const [hello, ...more] = await hellos();
    expect(more).toEqual([]);
    // Najatý v neděli: jeho první trénink je až v dalším týdnu.
    expect(hello.split("\n")[1]).toBe(`Začneme až příští týden. ${COACHED_TEXT}`);
    expect(hello).not.toMatch(/[{}()–—]|undefined|null/);
    expect(await weeks()).toEqual([{ week: MON, coach: "a", focus: COACHED }]);
    await api("POST", "club/staff/a/reassign", { role: "asistent" });
    expect((await api("POST", "club/staff/a/reassign", { role: "u21_coach" })).status).toBe(200);
    expect(await hellos()).toHaveLength(1);
  });

  it("trenérka o sobě mluví v ženském rodě a popisek role taky", async () => {
    await addCandidate("a", TOP, "f");
    await hireStaff(db, "club", "a", "u21_coach");
    const coach = await loadStaffInRole(db, "club", "u21_coach");
    expect(coach).toMatchObject({ roleTitle: "trenérka U21", strength: TOP });
    expect((await hellos())[0]).toContain("jsem kvůli zápasu hodila na středu");
    expect([staffRoleLabel("u21_coach", "m"), staffRoleLabel("u21_coach", "f")]).toEqual(["Trenér U21", "Trenérka U21"]);
    expect(ROLE_DEFS.u21_coach).toMatchObject({ primary: "coaching", secondary: "judgement", group: "trenerske" });
    expect(STAFF_ROLE_ORDER.indexOf("u21_coach")).toBe(STAFF_ROLE_ORDER.indexOf("trener_mladeze") + 1);
  });

  it("najatý uprostřed týdne plánuje od zítřka, v pátek už na příští týden", async () => {
    await setDay(WED);
    await addCandidate("a");
    await hireStaff(db, "club", "a", "u21_coach");
    expect((await hellos())[0].split("\n")[1]).toBe("Zítra projdeme taktiku.");
    // Středa už proběhla podle klubu a tak to zůstane i na webu.
    expect(await typesOf(WED)).toEqual({ 3: "technique", 4: "tactics" });

    await setDay(FRI);
    await db.prepare("DELETE FROM staff_members").run();
    await addCandidate("b");
    await hireStaff(db, "club", "b", "u21_coach");
    // Příští týden U21 nehraje, trénuje se podle plánu klubu v úterý a ve čtvrtek.
    expect((await hellos()).at(-1)?.split("\n")[1]).toBe("Začneme až příští týden. V úterý projdeme taktiku a ve čtvrtek budeme běhat.");
    expect(await typesOf("2027-01-19")).toEqual(COACHED_WITHOUT_MATCHES);
  });

  it("když klub netrénuje, slíbí, že druhy vybere, až se trénink nastaví, a hned to platí", async () => {
    await db.prepare("UPDATE teams SET training_plan = NULL, training_type = NULL WHERE id IN ('club', 'club-u21')").run();
    await addCandidate("a");
    expect(await hireStaff(db, "club", "a", "u21_coach")).toEqual({ ok: true });
    expect((await hellos())[0]).toContain("Tréninky zatím nastavené nemáme.");
    await db.prepare("UPDATE teams SET training_plan = ? WHERE id = 'club'").bind(CLUB_PLAN).run();
    expect(await typesOf(WED)).toEqual(COACHED);
  });

  it("AI klub ho najme taky, rozvrh má hned a SMS nikomu nechodí", async () => {
    await addCandidate("a");
    expect(await hireStaff(db, "robot", "a", "u21_coach")).toEqual({ ok: true });
    expect(await loadU21Coach(db, "robot-u21")).toEqual({ staffId: "a", clubId: "robot", human: false, strength: TOP });
    expect(await weeks("robot-u21")).toEqual([{ week: MON, coach: "a", focus: COACHED_WITHOUT_MATCHES }]);
    expect(await hellos()).toEqual([]);
  });

  it("na trhu je volný trenér U21 pro každého trenéra v okrese, nejmíň šest", async () => {
    const free = async (profession: string) => (await db.prepare("SELECT COUNT(*) AS n FROM staff_members WHERE profession = ? AND team_id IS NULL").bind(profession).first<{ n: number }>())?.n;
    // Plný trh bez jediného: kvóta je musí doplnit, i když jinak nikdo nechybí.
    for (let i = 0; i < 80; i++) await addCandidate(`c${i}`);
    await maintainStaffPool(db, createRng(7), new Date("2027-01-11T05:00:00.000Z"));
    expect(await free("u21_coach")).toBe(6);
    expect(await free("team_manager")).toBe(6);
    for (let i = 0; i < 5; i++) await seedClub(db, { id: `coach${i}`, players: 0 });
    await maintainStaffPool(db, createRng(8), new Date("2027-01-12T05:00:00.000Z"));
    expect(await free("u21_coach")).toBe(8);
    await maintainStaffPool(db, createRng(9), new Date("2027-01-12T06:00:00.000Z"));
    expect(await free("u21_coach")).toBe(8);
  });
});

describe("tréninkový týden podle trenéra", () => {
  it("v pondělí ho naplánuje a trénuje se podle něj, druhý běh nic nezmění", async () => {
    await appoint("a");
    await tick(MON);
    const planned = [{ week: MON, coach: "a", focus: COACHED }];
    expect(await weeks()).toEqual(planned);
    await tick(MON, { force: true });
    expect(await weeks()).toEqual(planned);
    await tick(TUE);
    await tick(WED);
    expect(await trainedTypes("club-u21", WED)).toEqual([COACHED[3]]);
    expect(await trainedTypes("club", TUE)).toEqual(["technique"]);
    expect(await paid(WED)).toBe(1);
  }, 120_000);

  it("rozvrh, který se nestihl uložit, ukáže web stejně, jak ho noční běh uloží", async () => {
    await appoint("a", "club", 3);
    const shown = await typesOf(MON);
    await ensureCoachWeek(db, "club-u21", MON);
    expect((await weeks())[0].focus).toEqual(shown);
    // Uložený platí, i když se mezitím změní kádr.
    await db.prepare("DELETE FROM players WHERE team_id = 'club-u21'").run();
    expect(await typesOf(THU)).toEqual(shown);
  });

  it("po výměně platí rozvrh nového trenéra, po odchodu druhy od klubu", async () => {
    await appoint("old");
    await ensureCoachWeek(db, "club-u21", MON);
    await savePlan({ 3: "match_practice", 4: "conditioning" });
    expect(await typesOf(WED)).toEqual({ 3: "match_practice", 4: "conditioning" });

    await db.prepare("UPDATE staff_members SET team_id = NULL, extra_role = NULL WHERE id = 'old'").run();
    expect(await typesOf(WED)).toEqual({ 3: "technique", 4: "match_practice" });
    expect((await loadU21TrainingWeek(db, "club-u21", WED)).coach).toBeNull();

    await setDay(TUE);
    await addCandidate("new");
    await hireStaff(db, "club", "new", "u21_coach");
    expect(await weeks()).toEqual([{ week: MON, coach: "new", focus: COACHED }]);
    expect(await typesOf(WED)).toEqual(COACHED);
    expect((await loadU21TrainingWeek(db, "club-u21", WED)).coach).toMatchObject({ staffId: "new" });
  });

  it("zápas přidaný po uložení trénink přesune a platí se jen to, co proběhlo", async () => {
    await appoint("a");
    await tick(MON);
    await savePlan({ 3: "match_practice", 4: "conditioning" });
    // Přátelák ve středu: úterní trénink se vrací na pondělí, které už bylo a v rozvrhu není.
    await seedMatch(db, { id: "extra", day: WED, home: "club-u21", away: "rival-u21" });
    expect(await typesOf(TUE)).toEqual({ 1: "technique", 4: "conditioning" });
    await tick(TUE);
    await tick(WED);
    expect(await trainedTypes("club-u21", WED)).toEqual([]);
    expect(await paid(WED)).toBe(0);
    await tick(THU);
    expect(await trainedTypes("club-u21", THU)).toEqual(["conditioning"]);
    expect(await paid(THU)).toBe(1);
  }, 120_000);

  it("trénink, který během týdne přibude, vybere trenér hned", async () => {
    await appoint("a");
    await tick(MON);
    await savePlan({ 3: "match_practice", 4: "conditioning" });
    // Pátek je najednou bez zápasu a klub v něm chce trénovat zápasovou praxi.
    await db.batch([
      db.prepare("DELETE FROM matches WHERE id = ?").bind(`a-${FRI}`),
      db.prepare("UPDATE teams SET training_plan = ? WHERE id = 'club'").bind(JSON.stringify({ ...JSON.parse(CLUB_PLAN), 5: { type: "match_practice", intensity: "normal" } })),
    ]);
    const shown = await typesOf(WED);
    expect(shown).toEqual({ 3: "match_practice", 4: "conditioning", 5: "technique" });
    await tick(FRI);
    expect(await trainedTypes("club-u21", FRI)).toEqual([shown[5]]);
    expect((await weeks())[0].focus).toEqual(shown);
  }, 60_000);

  it("AI klub s trenérem U21 ho má taky, klub bez trenéra ne", async () => {
    await appoint("a", "robot", 0);
    await tick(MON);
    expect((await weeks("robot-u21")).map((w) => [w.week, w.coach, Object.keys(w.focus)])).toEqual([[MON, "a", ["2", "4"]]]);
    expect(await weeks("rival-u21")).toEqual([]);
  }, 60_000);

  it("bez kluků i bez tréninků týden projde", async () => {
    await appoint("a");
    await db.prepare("DELETE FROM players WHERE team_id = 'club-u21'").run();
    await ensureCoachWeek(db, "club-u21", MON);
    expect(Object.keys((await weeks())[0].focus)).toEqual(["3", "4"]);
    await appoint("r", "rival");
    await db.prepare("UPDATE teams SET training_plan = NULL, training_type = NULL WHERE id IN ('rival', 'rival-u21')").run();
    await ensureCoachWeek(db, "rival-u21", MON);
    expect((await weeks("rival-u21"))[0].focus).toEqual({});
    await ensureCoachWeek(db, "lone", MON);
    expect(await weeks("lone")).toEqual([]);
  });
});

describe("otázka v telefonu", () => {
  const ask = async () => {
    const coach = (await loadStaffInRole(db, "club", "u21_coach"))!;
    return withGender((await answerTopic(db, coach, "u21_week")).text, coach.gender);
  };

  it("řekne dny a druhy tohoto týdne a co se přesunulo", async () => {
    await appoint("a");
    await setDay(MON);
    expect(await ask()).toBe(COACHED_TEXT);
    // V pondělí v noci se týden uložil. Dnešní trénink proběhl ráno, včerejší přesun už je za námi.
    await ensureCoachWeek(db, "club-u21", MON);
    await setDay(THU);
    expect(await ask()).toBe("Tenhle týden už máme hotovo. Včera jsme běhali a dneska jsme prošli taktiku. Úterní trénink jsem kvůli zápasu hodil na středu, byl kratší.");
  });

  it("bez tréninků řekne, kde se nastavují", async () => {
    await appoint("a");
    await db.prepare("UPDATE teams SET training_plan = NULL, training_type = NULL WHERE id IN ('club', 'club-u21')").run();
    expect(await ask()).toMatch(/^Tenhle týden netrénujeme, trenére\./);
  });
});
