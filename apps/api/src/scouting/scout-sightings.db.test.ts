/** Kdy a komu se zpráva o cizím skautovi pošle, na skutečné D1 (Miniflare, všechny migrace). */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";
import type { Bindings } from "../index";
import { sendEventSms } from "../messaging/event-sms";
import { generatePubSessionsForAllTeams, type PubIncident } from "../season/pub";
import { loadPlayerSightings, pickTeller, staffSightingFacts, tellAboutScouts, type ScoutSighting } from "./scout-sightings";

vi.mock("../messaging/event-sms", async (importOriginal) => {
  const original = await importOriginal<typeof import("../messaging/event-sms")>();
  return { ...original, sendEventSms: vi.fn(original.sendEventSms) };
});

let mf: Miniflare;
let db: D1Database;
let env: Bindings;

const SCOUTING = "t-spule";
const HOME = "t-brevnov";
const HOME_U21 = "t-brevnov-u21";
/** Pondělí v 6 ráno, kdy skauti odevzdávají hlášení. */
const CREATED = "2026-10-26T05:00:00Z";
/** Druhý den odpoledne: dozvědět se to měl už každý. */
const NEXT_DAY = new Date("2026-10-27T15:00:00Z");
const ALL_STAFF = new Set(["u21_coach", "team_manager", "groundskeeper"] as const);

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"],
    kvNamespaces: ["SESSION_KV", "CACHE_KV"],
  });
  db = await mf.getD1Database("DB");
  env = { DB: db, SESSION_KV: await mf.getKVNamespace("SESSION_KV"), CACHE_KV: await mf.getKVNamespace("CACHE_KV") } as unknown as Bindings;
  const dir = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(new URL(file, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " "));
  }
}, 120_000);

afterAll(async () => { await mf.dispose(); });

async function insertStaff(id: string, teamId: string, role: string, extraRole: string | null, gender: "m" | "f", first: string, last: string) {
  await db.prepare(
    `INSERT INTO staff_members (id, district, team_id, role, extra_role, profession, first_name, last_name, gender, age, weekly_wage, signing_fee, avatar, hired_at)
     VALUES (?, 'Praha', ?, ?, ?, ?, ?, ?, ?, 50, 300, 1000, '{}', '2026-10-01')`,
  ).bind(id, teamId, role, extraRole, role, first, last, gender).run();
}

beforeEach(async () => {
  for (const t of ["pub_sessions", "messages", "conversations", "scout_reports", "scout_assignments", "staff_members", "players", "teams", "leagues", "seasons"]) {
    await db.prepare(`DELETE FROM ${t}`).run();
  }
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO users (id, email, password_hash) VALUES ('u-spule', 'spule@example.test', 'x'), ('u-brevnov', 'brevnov@example.test', 'x'), ('ai', 'ai@example.test', 'x')"),
    db.prepare("INSERT INTO seasons (id, number, status) VALUES ('s-1', 1, 'active')"),
    db.prepare(
      `INSERT INTO leagues (id, season_id, district, name, level, league_type, waiting) VALUES
       ('l-senior', 's-1', 'Praha', 'Kofola liga', 'okresni_prebor', 'senior', 0), ('l-u21', 's-1', 'Praha U21', 'Kofola liga U21', 'okresni_prebor', 'u21', 0),
       ('l-waiting', 's-1', 'Prachatice', 'IV. třída', 'okresni_prebor', 'senior', 1)`,
    ),
    db.prepare(
      `INSERT INTO teams (id, user_id, village_id, name, budget, league_id, team_type, parent_team_id) VALUES
       ('${SCOUTING}', 'u-spule', 'p06', 'AC Jitona Spůle', 0, 'l-senior', 'senior', NULL),
       ('${HOME}', 'u-brevnov', 'p07', 'AC Rohlík Břevnov', 0, 'l-senior', 'senior', NULL),
       ('${HOME_U21}', 'u-brevnov', 'p07', 'AC Rohlík Břevnov U21', 0, 'l-u21', 'u21', '${HOME}'),
       ('t-ai', 'ai', 'p05', 'TJ Lhenice', 0, 'l-senior', 'senior', NULL),
       ('t-waiting', 'u-brevnov', 'p05', 'SK Klid', 0, 'l-waiting', 'senior', NULL)`,
    ),
    db.prepare(
      `INSERT INTO players (id, team_id, first_name, last_name, age, position, overall_rating, skills, physical, personality, life_context, avatar, status) VALUES
       ('p-senior', '${HOME}', 'Petr', 'Rychlý', 26, 'MID', 50, '{}', '{}', '{}', '{}', '{}', 'active'),
       ('p-junior', '${HOME_U21}', 'Adam', 'Horák', 18, 'FWD', 35, '{}', '{}', '{}', '{}', '{}', 'active'),
       ('p-ai', 't-ai', 'Karel', 'Pomalý', 30, 'DEF', 40, '{}', '{}', '{}', '{}', '{}', 'active'),
       ('p-waiting', 't-waiting', 'Jan', 'Tichý', 22, 'DEF', 40, '{}', '{}', '{}', '{}', '{}', 'active')`,
    ),
    db.prepare(
      `INSERT INTO scout_assignments (id, team_id, staff_id, age_min, age_max, radius_km, weekly_cost, weeks_total, started_game_date)
       VALUES ('as-m', '${SCOUTING}', 'sc-m', 15, 40, 30, 500, 1, '2026-10-22'), ('as-f', '${SCOUTING}', 'sc-f', 15, 40, 30, 500, 1, '2026-10-22')`,
    ),
  ]);
  await insertStaff("sc-m", SCOUTING, "skaut", null, "m", "Karel", "Oko");
  await insertStaff("sc-f", SCOUTING, "skaut", null, "f", "Jana", "Bystrá");
  await insertStaff("st-coach", HOME, "trener_mladeze", "u21_coach", "m", "Josef", "Mládežník");
  await insertStaff("st-manager", HOME, "asistent", "team_manager", "f", "Alena", "Pořádná");
  await insertStaff("st-ground", HOME, "spravce_hriste", null, "m", "Václav", "Trávník");
});

interface ReportOptions { playerId?: string; clubName?: string; scoutTeam?: string; assignmentId?: string; createdAt?: string }

async function insertReport(id: string, seen: ScoutSighting | undefined, o: ReportOptions = {}) {
  await db.prepare(
    `INSERT INTO scout_reports (id, team_id, assignment_id, source, club_name, distance_km, player_data, first_name, last_name, age, position,
       rating_lo, rating_hi, expires_at, created_game_date, created_at)
     VALUES (?, ?, ?, 'village_club', ?, 5, ?, 'X', 'Y', 20, 'MID', 40, 50, '2026-12-01', '2026-10-26', ?)`,
  ).bind(id, o.scoutTeam ?? SCOUTING, o.assignmentId ?? "as-m", o.clubName ?? "AC Rohlík Břevnov",
    JSON.stringify({ gamePlayerId: o.playerId ?? "p-senior", seen }), o.createdAt ?? CREATED).run();
}

/** Číslo hlášení, u kterého to trenérovi řekne `by`. */
function idToldBy(by: ReturnType<typeof pickTeller>, isU21: boolean): string {
  for (let i = 0; i < 1000; i++) if (pickTeller(`r-${i}`, isU21, ALL_STAFF) === by) return `r-${i}`;
  throw new Error(`žádné hlášení pro ${by}`);
}

async function sentMessages(teamId = HOME) {
  return (await db.prepare(
    `SELECT m.body, m.metadata, m.sender_type, m.sender_name FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.team_id = ? ORDER BY m.rowid`,
  ).bind(teamId).all<{ body: string; metadata: string; sender_type: string; sender_name: string }>()).results;
}

async function seenOf(id: string): Promise<ScoutSighting> {
  const row = await db.prepare("SELECT player_data FROM scout_reports WHERE id = ?").bind(id).first<{ player_data: string }>();
  return JSON.parse(row!.player_data).seen;
}

describe("trenér se dozví o cizím skautovi", () => {
  it("hráč si ho všiml: napíše to sám, jednou, a u hlášení zůstane, od koho to trenér ví", async () => {
    const id = idToldBy("player", false);
    await insertReport(id, { clubKnown: true });
    expect(await tellAboutScouts(env, NEXT_DAY)).toBe(1);
    const [sms, ...rest] = await sentMessages();
    expect(rest).toHaveLength(0);
    expect(sms).toMatchObject({ sender_type: "player", sender_name: expect.stringContaining("Rychlý") });
    expect(sms.body).toContain("AC Jitona Spůle");
    expect(await seenOf(id)).toEqual({ clubKnown: true, by: "player" });
    expect(await tellAboutScouts(env, NEXT_DAY)).toBe(0);
    expect(await sentMessages()).toHaveLength(1);
  });

  it("dva běhy najednou pošlou jen jednu zprávu", async () => {
    await insertReport(idToldBy("player", false), { clubKnown: true });
    const told = await Promise.all([tellAboutScouts(env, NEXT_DAY), tellAboutScouts(env, NEXT_DAY)]);
    expect(told.sort()).toEqual([0, 1]);
    expect(await sentMessages()).toHaveLength(1);
  });

  it("dokud hráč zprávu píše, nemyslí si, že už ji trenérovi poslal", async () => {
    await insertReport(idToldBy("player", false), { clubKnown: true });
    let knownWhileWriting: unknown;
    vi.mocked(sendEventSms).mockImplementationOnce(async () => {
      knownWhileWriting = await loadPlayerSightings(db, "p-senior", NEXT_DAY);
      return { convId: "", body: "", aiGenerated: true };
    });
    expect(await tellAboutScouts(env, NEXT_DAY)).toBe(1);
    expect(knownWhileWriting).toEqual([]);
    expect(await loadPlayerSightings(db, "p-senior", NEXT_DAY)).toHaveLength(1);
  });

  it("o zprávě, která neodešla, nikdo netvrdí, že ji poslal, a nejde ani podruhé", async () => {
    const id = idToldBy("player", false);
    await insertReport(id, { clubKnown: true });
    vi.mocked(sendEventSms).mockRejectedValueOnce(new Error("běh se utnul"));
    expect(await tellAboutScouts(env, NEXT_DAY)).toBe(0);
    expect(await tellAboutScouts(env, NEXT_DAY)).toBe(0);
    expect(await sentMessages()).toHaveLength(0);
    expect(await loadPlayerSightings(db, "p-senior", NEXT_DAY)).toEqual([]);
  });

  it("u U21 to napíše její trenér, s tlačítkem na profil hráče a bez klubu, když ho nepoznal", async () => {
    await insertReport(idToldBy("u21_coach", true), { clubKnown: false }, { playerId: "p-junior", clubName: "AC Rohlík Břevnov U21" });
    expect(await tellAboutScouts(env, NEXT_DAY)).toBe(1);
    const [sms] = await sentMessages();
    expect(sms.sender_name).toBe("Josef Mládežník");
    expect(sms.body).toContain("Adam Horák");
    expect(sms.body).not.toContain("Spůle");
    expect(JSON.parse(sms.metadata)).toEqual({ type: "guide", href: "/hrac/p-junior", label: "Otevřít profil hráče" });
  });

  it("zaměstnankyně píše v ženském rodě a o skautce jako o skautce", async () => {
    await insertReport(idToldBy("team_manager", false), { clubKnown: true }, { assignmentId: "as-f" });
    await tellAboutScouts(env, NEXT_DAY);
    const [sms] = await sentMessages();
    expect(sms.sender_name).toBe("Alena Pořádná");
    expect(sms.body).toMatch(/skautk/i);
    expect(sms.body).not.toMatch(/Nabízel |nedostal\./);
  });

  it("stejný zaměstnanec neposlal dvakrát stejný text", async () => {
    const ids = Array.from({ length: 400 }, (_, i) => `r-${i}`).filter((id) => pickTeller(id, false, ALL_STAFF) === "groundskeeper").slice(0, 5);
    for (const id of ids) await insertReport(id, { clubKnown: true });
    expect(await tellAboutScouts(env, NEXT_DAY)).toBe(5);
    expect(new Set((await sentMessages()).map((m) => m.body)).size).toBe(5);
  });

  it("nic nepřijde hned po návštěvě, v noci ani po pěti dnech", async () => {
    await insertReport("r-1", { clubKnown: true });
    expect(await tellAboutScouts(env, new Date("2026-10-26T07:30:00Z"))).toBe(0);
    expect(await tellAboutScouts(env, new Date("2026-10-27T22:30:00Z"))).toBe(0);
    expect(await tellAboutScouts(env, new Date("2026-11-01T12:00:00Z"))).toBe(0);
    expect(await sentMessages()).toHaveLength(0);
  });

  it("nepíše se o skautovi, kterého si nikdo nevšiml, ani o tom, co se rozneslo po hospodě", async () => {
    await insertReport("r-1", undefined);
    await insertReport("r-2", { clubKnown: true, pub: true });
    expect(await tellAboutScouts(env, NEXT_DAY)).toBe(0);
    expect(await seenOf("r-2")).toEqual({ clubKnown: true, pub: true });
  });

  it("AI klub, klub v čekající lize ani hráč, který mezitím odešel, zprávu neposílá", async () => {
    await insertReport("r-1", { clubKnown: true }, { playerId: "p-ai", clubName: "TJ Lhenice" });
    await insertReport("r-2", { clubKnown: true }, { playerId: "p-waiting", clubName: "SK Klid" });
    await insertReport("r-3", { clubKnown: true });
    await db.prepare("UPDATE players SET team_id = ? WHERE id = 'p-senior'").bind(SCOUTING).run();
    expect(await tellAboutScouts(env, NEXT_DAY)).toBe(0);
    for (const team of [HOME, SCOUTING, "t-ai", "t-waiting"]) expect(await sentMessages(team)).toHaveLength(0);
  });
});

describe("v hospodě se povídá o skautovi, který tam opravdu byl", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  /** Večer v hospodě. `everyone`: přijdou všichni a stane se všechno, jinak nikdo a nic. */
  async function evening(gameDate: string, everyone: boolean, teamId = HOME): Promise<PubIncident[]> {
    vi.spyOn(Math, "random").mockReturnValue(everyone ? 0 : 0.999);
    await generatePubSessionsForAllTeams(db, gameDate);
    const row = await db.prepare("SELECT incidents FROM pub_sessions WHERE team_id = ? AND game_date = ?").bind(teamId, gameDate).first<{ incidents: string }>();
    return JSON.parse(row!.incidents);
  }
  const scoutStories = (incidents: PubIncident[]) => incidents.filter((i) => i.type === "scout");

  it("štamgasti ho proberou jednou, i když hráč v hospodě není", async () => {
    await db.prepare("UPDATE players SET personality = '{\"alcohol\":70,\"patriotism\":50,\"temper\":40}', life_context = '{\"condition\":90}'").run();
    await insertReport("r-1", { clubKnown: true, pub: true });
    const [story, ...rest] = scoutStories(await evening("2026-10-26", true));
    expect(rest).toHaveLength(0);
    expect(story).toMatchObject({ playerIds: ["p-senior"], effects: [] });
    expect(story.text).toContain("Petr Rychlý");
    expect(story.text).toContain("AC Jitona Spůle");
    expect(await seenOf("r-1")).toEqual({ clubKnown: true, pub: true, by: "pub" });
    expect(scoutStories(await evening("2026-10-27", true))).toHaveLength(0);
  });

  it("do prázdné hospody příběh nepřijde a počká na další večer", async () => {
    await insertReport("r-1", { clubKnown: false, pub: true });
    expect(scoutStories(await evening("2026-10-26", false))).toHaveLength(0);
    expect(await seenOf("r-1")).toEqual({ clubKnown: false, pub: true });
  });

  it("bez skutečné návštěvy se o skautovi nemluví", async () => {
    await db.prepare("UPDATE players SET personality = '{\"alcohol\":90,\"patriotism\":50,\"temper\":40}', life_context = '{\"condition\":90}'").run();
    await insertReport("r-1", { clubKnown: true });
    expect(scoutStories(await evening("2026-10-26", true))).toHaveLength(0);
  });
});

describe("co se o skautovi ví v rozhovoru", () => {
  const LATER = new Date("2026-10-30T12:00:00Z");

  it("hráč ví o návštěvě, až když o ní ví trenér, a po dvou týdnech ji pustí z hlavy", async () => {
    await insertReport("r-1", { clubKnown: true });
    expect(await loadPlayerSightings(db, "p-senior", LATER)).toEqual([]);
    await insertReport("r-2", { clubKnown: true, by: "player" }, { createdAt: "2026-10-28T05:00:00Z" });
    await insertReport("r-3", { clubKnown: false, pub: true, by: "pub" }, { assignmentId: "as-f", createdAt: "2026-10-27T05:00:00Z" });
    expect(await loadPlayerSightings(db, "p-senior", LATER)).toEqual([
      { by: "player", club: "AC Jitona Spůle", scoutGender: "m" }, { by: "pub", club: null, scoutGender: "f" },
    ]);
    expect(await loadPlayerSightings(db, "p-junior", LATER)).toEqual([]);
    expect(await loadPlayerSightings(db, "p-senior", new Date("2026-11-12T12:00:00Z"))).toEqual([]);
  });

  it("zaměstnanec ví jen o tom, koho si všiml sám", async () => {
    await insertReport("r-1", { clubKnown: true, by: "groundskeeper" });
    await insertReport("r-2", { clubKnown: true, by: "player" });
    expect(await staffSightingFacts(db, HOME, "spravce_hriste", LATER)).toEqual([
      { id: "p-senior", name: "Petr Rychlý", text: "Petr Rychlý tu měl pozorovatele. Byl to skaut klubu AC Jitona Spůle, víc o tom nevím." },
    ]);
    expect(await staffSightingFacts(db, HOME, "team_manager", LATER)).toEqual([]);
    expect(await staffSightingFacts(db, HOME, "lekar", LATER)).toEqual([]);
  });
});
