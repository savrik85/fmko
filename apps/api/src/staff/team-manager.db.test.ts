/**
 * Vedoucí mužstva obvolává omluvené (staff/team-manager.ts): kdo se dá přemluvit, že přemluvený opravdu
 * hraje a v SMS netvrdí opak, že opakovaný noční běh nic nezdvojí a že trenér dostane jednu zprávu.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { recordedExcuses, playersExcusedDayBefore } from "../events/match-absences";
import { createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";
import { callExcusedPlayers, callReport, canManagerPersuade, loadTeamManager, managerPersuadeChance, type ExcusedPlayer } from "./team-manager";

let testDb: DistrictTestDb;
let db: D1Database;
const CAL = "cal-zitra";
const CABIN = "cabin-1";

const excused = (n: number, over: Partial<ExcusedPlayer> = {}): ExcusedPlayer => ({
  id: `home-p${n}`, firstName: "Jan", lastName: `Hráčhome${n}`, nationality: "CZ", isCelebrity: false,
  coachRelationship: 80, discipline: 80, category: "absurd", reason: "Jiné", smsText: `Výmluva číslo ${n}`, ...over,
});

async function setManager(communication: number | null): Promise<void> {
  await db.prepare("DELETE FROM staff_members").run();
  if (communication === null) return;
  await db.prepare(
    `INSERT INTO staff_members (id, district, team_id, extra_role, profession, first_name, last_name, gender, age, communication, work_rate, weekly_wage, signing_fee, avatar)
     VALUES ('mgr', 'Prachatice', 'home', 'team_manager', 'sef_fanklubu', 'Alena', 'Bártová', 'f', 45, ?, ?, 230, 900, '{"face":1}')`,
  ).bind(communication, communication).run();
}
/** Kabina zápasu, kde se `players` omluvili a ostatní přijdou. */
async function openCabin(players: ExcusedPlayer[], timing = "day_before"): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM messages"), db.prepare("DELETE FROM conversations"),
    db.prepare("INSERT INTO conversations (id, team_id, type, title, unread_count) VALUES (?, 'home', 'squad_group', '⚽ vs Soupeř', ?)").bind(CABIN, players.length),
  ]);
  if (players.length > 0) await db.batch(players.map((p, i) => db.prepare(
    `INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, metadata, sent_at)
     VALUES (?, ?, 'player', ?, ?, ?, ?, datetime('now', '+' || ? || ' seconds'))`,
  ).bind(`no-${p.id}`, CABIN, p.id, p.lastName, p.smsText, JSON.stringify({ type: "attendance", response: "no", timing, calendarId: CAL }), (i + 1) * 10)));
}
const call = (players: ExcusedPlayer[], over: Partial<Parameters<typeof callExcusedPlayers>[1]> = {}) =>
  callExcusedPlayers(db, { teamId: "home", calendarId: CAL, convId: CABIN, phase: "day_before", excused: players, coachRest: [], startSecond: (players.length + 1) * 10, squadSize: 12, ...over });
const reports = async () => (await db.prepare(
  "SELECT m.body, m.metadata, c.participant_id, c.title, c.unread_count, c.participant_avatar FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.type = 'system' ORDER BY m.sent_at",
).all<{ body: string; metadata: string; participant_id: string; title: string; unread_count: number; participant_avatar: string }>()).results;

beforeAll(async () => {
  testDb = await createDistrictDb();
  db = testDb.db;
  await seedClub(db, { id: "home" });
  await seedClub(db, { id: "robot", userId: "ai" });
}, 180_000);
afterAll(async () => { await testDb?.dispose(); });
beforeEach(async () => { await setManager(18); });

describe("koho vedoucí může přemluvit", () => {
  it("výmluvu, kocovinu, odvoz, práci i rodinu ano", () => {
    for (const category of ["absurd", "hangover", "commute", "professional", "personal"]) {
      expect(canManagerPersuade(excused(1, { category })), category).toBe(true);
    }
  });

  it("nemoc, incident, dluhy, pohřeb ani celebritu ne", () => {
    expect(canManagerPersuade(excused(1, { category: "health", reason: "Zdraví" }))).toBe(false);
    expect(canManagerPersuade(excused(1, { category: "incident", reason: "Po obvinění" }))).toBe(false);
    expect(canManagerPersuade(excused(1, { category: "situace", reason: "Dluhy" }))).toBe(false);
    expect(canManagerPersuade(excused(1, { category: "personal", reason: "Osobní", smsText: "Mám pohřeb v rodině, nepřijdu" }))).toBe(false);
    expect(canManagerPersuade(excused(1, { isCelebrity: true }))).toBe(false);
  });

  it("lepší vedoucí přemluví spíš, nikdy ale jistě a slabý není k ničemu", () => {
    const p = excused(1, { category: "professional", coachRelationship: 50, discipline: 50 });
    expect(managerPersuadeChance(p, 5)).toBeCloseTo(0.25 * 0.65, 5);
    expect(managerPersuadeChance(p, 18)).toBeCloseTo(0.25 * 1.3, 5);
    expect(managerPersuadeChance(excused(1, { coachRelationship: 100, discipline: 100 }), 20)).toBe(0.9);
    expect(managerPersuadeChance(excused(1, { category: "health", reason: "Zdraví" }), 20)).toBe(0);
  });
});

describe("obvolání omluvených", () => {
  const squad = Array.from({ length: 10 }, (_, i) => excused(i + 1));

  it("přemluvení napíšou do kabiny, že přijdou, a jejich omluvenka přestane platit", async () => {
    await openCabin(squad);
    const res = await call(squad);
    expect(res!.persuaded.length).toBeGreaterThan(3);
    expect(res!.persuaded.length + res!.missing.length).toBe(10);
    const still = await recordedExcuses(db, "home", CAL);
    expect([...still!.keys()].sort()).toEqual(res!.missing.map((p) => p.id).sort());
    const lines = (await db.prepare("SELECT body, metadata FROM messages WHERE conversation_id = ? AND json_extract(metadata, '$.byManager') = 1").bind(CABIN).all<{ body: string; metadata: string }>()).results;
    expect(lines).toHaveLength(res!.persuaded.length);
    expect(new Set(lines.map((l) => l.body)).size).toBe(lines.length);
    for (const l of lines) {
      expect(l.body).not.toMatch(/[{}–—]/);
      // `match_day` by umlčelo ranní omluvenky, `persuaded` výzvu trenéra v kabině.
      expect(l.metadata).not.toMatch(/match_day|persuaded/);
    }
    // Ráno se přemluvený znovu neomlouvá.
    expect((await playersExcusedDayBefore(db, CABIN)).size).toBe(10);
    const conv = await db.prepare("SELECT unread_count, last_message_text FROM conversations WHERE id = ?").bind(CABIN).first<{ unread_count: number; last_message_text: string }>();
    expect(conv).toEqual({ unread_count: 10 + res!.persuaded.length, last_message_text: `📋 ${res!.missing.length} omluvených z 12` });
  });

  it("trenér dostane jednu SMS se všemi jmény a důvody od vedoucí s obličejem", async () => {
    const mixed = [...squad.slice(0, 5), excused(6, { category: "health", reason: "Zdraví" })];
    await openCabin(mixed);
    const res = await call(mixed, { coachRest: ["Jan Hráčhome7"] });
    const [sms, ...rest] = await reports();
    expect(rest).toEqual([]);
    expect(sms).toMatchObject({ participant_id: "st-mgr", title: "Alena Bártová (vedoucí mužstva)", unread_count: 1, participant_avatar: '{"face":1}' });
    for (const p of [...res!.persuaded, ...res!.missing]) expect(sms.body).toContain(`${p.firstName} ${p.lastName}`);
    expect(sms.body).toContain("Jan Hráčhome6 (zdraví)");
    expect(sms.body).toContain("Jan Hráčhome7");
    expect(sms.body).not.toMatch(/[{}–—]|undefined/);
    expect(sms.body).not.toMatch(/\bobvolal jsem|\bvolal jsem/);
  });

  it("opakovaný běh nikoho nepřemlouvá podruhé a druhou SMS nepošle", async () => {
    await openCabin(squad);
    const first = await call(squad);
    expect(await call(squad)).toBeNull();
    const yes = await db.prepare("SELECT COUNT(*) AS n FROM messages WHERE json_extract(metadata, '$.byManager') = 1").first<{ n: number }>();
    expect(yes?.n).toBe(first!.persuaded.length);
    expect(await reports()).toHaveLength(1);
  });

  it("stejný zápas dopadne stejně, den předem a ráno se losuje zvlášť", async () => {
    await openCabin(squad);
    const a = (await call(squad))!.persuaded.map((p) => p.id);
    await openCabin(squad);
    expect((await call(squad))!.persuaded.map((p) => p.id)).toEqual(a);
    const morning = await call(squad, { phase: "match_day" });
    expect(morning).not.toBeNull();
    expect(await reports()).toHaveLength(2);
  });

  it("ráno mluví jen o ranních omluvenkách, včerejší omluvení mohou dál chybět", () => {
    const report = (phase: "day_before" | "match_day") => callReport({ id: "mgr", firstName: "Alena", lastName: "Bártová", avatar: "{}", teamId: "home", role: "team_manager", roleTitle: "vedoucí mužstva", gender: "f", strength: 12 }, { persuaded: [squad[0]], missing: [], phase, coachRest: [], seed: "s" });
    expect(report("match_day")).toContain("Z ranních omluvenek nechybí nikdo.");
    expect(report("day_before")).toContain("Z omluvených nikdo nechybí.");
  });

  it("nikdo se neomluvil: nikomu nevolá a nepíše", async () => {
    await openCabin([]);
    expect(await call([], { coachRest: ["Jan Hráčhome1"] })).toBeNull();
    expect(await reports()).toEqual([]);
  });

  it("bez vedoucího a u AI klubu se nestane nic", async () => {
    await setManager(null);
    await openCabin(squad);
    expect(await call(squad)).toBeNull();
    await db.prepare(
      `INSERT INTO staff_members (id, district, team_id, extra_role, profession, first_name, last_name, age, weekly_wage, signing_fee, avatar)
       VALUES ('ai-mgr', 'Prachatice', 'robot', 'team_manager', 'ekonom', 'Jan', 'Robot', 45, 230, 900, '{}')`,
    ).run();
    expect(await loadTeamManager(db, "robot")).toBeNull();
    expect((await recordedExcuses(db, "home", CAL))!.size).toBe(10);
  });
});

describe("přemluvený hráč v SMS s trenérem", () => {
  it("už netvrdí, že nepřijde", async () => {
    const { loadUpcomingAbsences } = await import("../messaging/ai-player-spawn");
    await db.prepare("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES (?, 'l-Prachatice', 91, 1, 'saturday', '2027-01-09T17:00:00.000Z', 'scheduled')").bind(CAL).run();
    const squad = Array.from({ length: 10 }, (_, i) => excused(i + 1));
    await openCabin(squad);
    const res = await call(squad);
    const absences = await loadUpcomingAbsences(db, "home");
    expect([...absences!.keys()].sort()).toEqual(res!.missing.map((p) => p.id).sort());
  });
});
