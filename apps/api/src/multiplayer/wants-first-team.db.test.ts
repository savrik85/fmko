/** Kluk z U21 se po zápase áčka ozve, že chce nahoru: nad skutečnou D1 (Miniflare). */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { Miniflare } from "miniflare";

const model = vi.hoisted(() => ({ askModelJson: vi.fn() }));
vi.mock("../messaging/ai-player-chat", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../messaging/ai-player-chat")>()),
  askModelJson: model.askModelJson,
}));

import { handleCoachMessageForCommitment, recordCommitment, settleCoachCommitments } from "../messaging/coach-commitments";
import { promotePlayerFromU21 } from "../services/u21-moves";
import { loadFirstTeamWish, reactFromU21 } from "./wants-first-team";

// Zápasy se přehrávají po sobě, dokud kluk nenapíše. Na zatíženém počítači to pět sekund přesáhne.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

let miniflare: Miniflare;
let db: D1Database;

const DAY = "2026-12-29";
const CALM = JSON.stringify({ temper: 40, discipline: 50 });

const migration = (file: string) =>
  readFileSync(new URL(`../../migrations/${file}`, import.meta.url), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " ");

beforeAll(async () => {
  miniflare = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  db = await miniflare.getD1Database("DB");
  await db.exec(migration("0316_coach_commitments.sql"));
  for (const sql of [
    "CREATE TABLE teams (id TEXT PRIMARY KEY, user_id TEXT, parent_team_id TEXT, team_type TEXT, game_date TEXT)",
    "CREATE TABLE managers (team_id TEXT PRIMARY KEY, user_id TEXT, motivation INTEGER, created_at TEXT)",
    "CREATE TABLE players (id TEXT PRIMARY KEY, team_id TEXT, first_name TEXT, last_name TEXT, nickname TEXT, avatar TEXT, nationality TEXT, age INTEGER, position TEXT, overall_rating INTEGER, personality TEXT, life_context TEXT, status TEXT, coach_relationship INTEGER DEFAULT 50, loan_from_team_id TEXT, parent_club_id TEXT, next_match_return INTEGER DEFAULT 0, u21_return_week TEXT, weekly_wage INTEGER)",
    "CREATE TABLE coach_relation_log (id INTEGER PRIMARY KEY AUTOINCREMENT, player_id TEXT, team_id TEXT, old_value INTEGER, new_value INTEGER, delta INTEGER, raw_delta INTEGER, source TEXT, description TEXT, reference_id TEXT, game_date TEXT)",
    "CREATE UNIQUE INDEX idx_ref ON coach_relation_log(reference_id) WHERE reference_id IS NOT NULL",
    "CREATE TABLE conversations (id TEXT PRIMARY KEY, team_id TEXT, type TEXT, title TEXT, participant_id TEXT, participant_avatar TEXT, last_message_at TEXT, last_message_text TEXT, unread_count INTEGER DEFAULT 0, created_at TEXT, ai_thread_active INTEGER DEFAULT 0)",
    "CREATE TABLE messages (id TEXT PRIMARY KEY, conversation_id TEXT, sender_type TEXT, sender_id TEXT, sender_name TEXT, body TEXT, metadata TEXT, sent_at TEXT, read INTEGER DEFAULT 0)",
    "CREATE TABLE injuries (player_id TEXT, days_remaining INTEGER)",
    "CREATE TABLE transfer_listings (id TEXT, player_id TEXT, status TEXT, deal_type TEXT, created_at TEXT)",
    "CREATE TABLE player_contracts (player_id TEXT, team_id TEXT, joined_at TEXT, is_active INTEGER)",
    "CREATE TABLE matches (id TEXT PRIMARY KEY, simulated_at TEXT)",
    "CREATE TABLE match_player_stats (match_id TEXT, player_id TEXT, team_id TEXT)",
  ]) await db.prepare(sql).run();
}, 60_000);

afterAll(async () => { await miniflare.dispose(); });

const addPlayer = (id: string, teamId: string, rating: number, over: { last?: string; age?: number; personality?: string; life?: object } = {}) =>
  db.prepare("INSERT INTO players (id, team_id, first_name, last_name, age, position, overall_rating, personality, life_context, status) VALUES (?, ?, 'Jan', ?, ?, 'MID', ?, ?, ?, 'active')")
    .bind(id, teamId, over.last ?? id, over.age ?? 18, rating, over.personality ?? CALM, JSON.stringify(over.life ?? { morale: 50 }));

beforeEach(async () => {
  for (const t of ["teams", "managers", "players", "coach_relation_log", "conversations", "messages", "injuries", "transfer_listings", "player_contracts", "coach_commitments", "matches", "match_player_stats"]) {
    await db.prepare(`DELETE FROM ${t}`).run();
  }
  await db.batch([
    db.prepare("INSERT INTO teams VALUES ('club', 'user-1', NULL, 'senior', ?), ('u21', 'user-1', 'club', 'u21', ?)").bind(DAY, DAY),
    // Áčko: jedenáctý nejlepší má 60, na lavičku se jde od 52.
    ...Array.from({ length: 11 }, (_, i) => addPlayer(`a${i}`, "club", 60 + i)),
    addPlayer("sub", "club", 45, { last: "Střídač" }),
    addPlayer("kid", "u21", 55, { last: "Mladý" }),
    addPlayer("other", "u21", 30),
  ]);
});

const SQUAD = { benchIds: ["sub"] };
const life = async (id: string) => JSON.parse((await db.prepare("SELECT life_context FROM players WHERE id = ?").bind(id).first<{ life_context: string }>())!.life_context);
const sms = async () => (await db.prepare(
  "SELECT c.team_id, m.sender_id, m.body, m.metadata FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.sender_type = 'player' ORDER BY m.rowid",
).all<{ team_id: string; sender_id: string; body: string; metadata: string }>()).results;
const relation = async (id: string) => (await db.prepare("SELECT coach_relationship FROM players WHERE id = ?").bind(id).first<{ coach_relationship: number }>())!.coach_relationship;

/** V tolika zápasech se kluk, který napsat může, ozve pokaždé (náhoda je daná zápasem). */
const MATCHES = 12;
/** Zápasy áčka po sobě ve stejném herním dni, dokud někdo nenapíše. Vrací, kolikátý to byl, 0 = nikdo. */
async function matchesUntilPlea(prefix: string, max = MATCHES): Promise<number> {
  const before = (await sms()).length;
  for (let i = 1; i <= max; i++) {
    await reactFromU21(db, "club", `${prefix}${i}`, SQUAD);
    if ((await sms()).length > before) return i;
  }
  return 0;
}
const moveTo = (day: string) => db.prepare("UPDATE teams SET game_date = ?").bind(day).run();
const coachSince = (at: string) => db.prepare("INSERT OR REPLACE INTO managers VALUES ('club', 'user-1', 40, ?)").bind(at).run();
const reasonOf = async (nth: number) => JSON.parse((await sms())[nth].metadata).reason;

describe("po zápase áčka", () => {
  it("kluk, který na áčko má, napíše do telefonu klubu, klesne mu nálada i vztah", async () => {
    expect(await matchesUntilPlea("m")).toBeGreaterThan(0);
    const [message, ...rest] = await sms();
    expect(rest).toEqual([]);
    expect(message).toMatchObject({ team_id: "club", sender_id: "kid" });
    // Na lavičce seděl o deset bodů slabší.
    expect(message.body).toContain("Střídač");
    expect(JSON.parse(message.metadata)).toMatchObject({ type: "wants_first_team", reason: "weaker_sub" });
    expect((await life("kid")).morale).toBeLessThan(50);
    expect(await relation("kid")).toBeLessThan(50);
    expect((await life("other")).morale).toBe(50);
  });

  it("v rozhovoru se ví, že si o áčko řekl, jen v jeho klubu a jen po dobu, co to platí", async () => {
    expect(await loadFirstTeamWish(db, "kid", "club")).toBeNull();
    await matchesUntilPlea("m");
    expect(await loadFirstTeamWish(db, "kid", "club")).not.toBeNull();
    expect(await loadFirstTeamWish(db, "kid", "elsewhere")).toBeNull();
    await moveTo("2027-01-27");
    expect(await loadFirstTeamWish(db, "kid", "club")).toBeNull();
  });

  it("tentýž zápas podruhé nic nepřidá", async () => {
    const nth = await matchesUntilPlea("m");
    const before = { life: await life("kid"), relation: await relation("kid"), sms: await sms() };
    await reactFromU21(db, "club", `m${nth}`, SQUAD);
    expect({ life: await life("kid"), relation: await relation("kid"), sms: await sms() }).toEqual(before);
  });

  it("klub slyší totéž nejvýš jednou za dva týdny, týž kluk jednou za měsíc", async () => {
    await matchesUntilPlea("m");
    await addPlayer("next", "u21", 56, { last: "Další" }).run();
    await moveTo("2027-01-11");
    expect(await matchesUntilPlea("n")).toBe(0);
    await moveTo("2027-01-12");
    expect(await matchesUntilPlea("o")).toBeGreaterThan(0);
    expect((await sms()).map((m) => m.sender_id)).toEqual(["kid", "next"]);
  });

  it("kdo se ptá znovu, připomene to a vztah klesne víc", async () => {
    await matchesUntilPlea("m");
    const first = await relation("kid");
    await moveTo("2027-01-27");
    expect(await matchesUntilPlea("n")).toBeGreaterThan(0);
    expect(JSON.parse((await sms())[1].metadata)).toMatchObject({ reason: "again" });
    expect(first - await relation("kid")).toBeGreaterThan(50 - first);
  });

  it("truc platí v U21, sedm dní a s důvodem", async () => {
    await db.prepare("UPDATE players SET personality = ? WHERE id = 'kid'").bind(JSON.stringify({ temper: 95, discipline: 10 })).run();
    let sulk: Record<string, unknown> | undefined;
    for (let i = 0; i < 8 && !sulk; i++) {
      await db.batch([db.prepare("UPDATE players SET life_context = '{\"morale\":50}' WHERE id = 'kid'"), db.prepare("DELETE FROM coach_relation_log")]);
      await matchesUntilPlea(`t${i}-`);
      sulk = (await life("kid")).leftOutSulk;
    }
    expect(sulk).toMatchObject({ since: DAY, until: "2027-01-05", teamId: "u21", reason: "wants_first_team" });
    expect(JSON.parse((await sms()).at(-1)!.metadata).sulk).toBe(true);
  });
});

describe("kdo mlčí", () => {
  // Tytéž zápasy, po kterých kluk v prvním testu napsal.
  const silent = async () => { expect(await matchesUntilPlea("m")).toBe(0); expect((await life("kid")).morale).toBe(50); };

  it("kdo na áčko nemá", async () => {
    await db.prepare("UPDATE players SET overall_rating = 45 WHERE id = 'kid'").run();
    await silent();
  });

  it("klub s AI trenérem a tým U21 sám", async () => {
    await db.prepare("UPDATE teams SET user_id = 'ai'").run();
    await silent();
    await db.prepare("UPDATE teams SET user_id = 'user-1'").run();
    for (let i = 0; i < MATCHES; i++) await reactFromU21(db, "u21", `x${i}`, { benchIds: ["other"] });
    expect(await sms()).toEqual([]);
  });

  it("kdo za muže ještě nesmí", async () => {
    await db.prepare("UPDATE players SET age = 14 WHERE id = 'kid'").run();
    await silent();
  });

  it("zraněný, na listině, půjčený od jinud a poslaný dolů jen na zápas", async () => {
    await db.prepare("INSERT INTO injuries VALUES ('kid', 5)").run();
    await silent();
    await db.prepare("DELETE FROM injuries").run();
    await db.prepare("INSERT INTO transfer_listings VALUES ('l', 'kid', 'active', 'loan', '2026-12-20')").run();
    await silent();
    await db.prepare("DELETE FROM transfer_listings").run();
    await db.prepare("UPDATE players SET loan_from_team_id = 'elsewhere' WHERE id = 'kid'").run();
    await silent();
    await db.prepare("UPDATE players SET loan_from_team_id = NULL, next_match_return = 1 WHERE id = 'kid'").run();
    await silent();
  });

  it("kdo ještě před pár dny hrál za áčko; když v dorostu zůstává, chce se vrátit", async () => {
    await db.batch([
      db.prepare("INSERT INTO matches VALUES ('senior', '2026-12-16T17:05:00.000Z'), ('youth', '2026-12-28T16:05:00.000Z')"),
      db.prepare("INSERT INTO match_player_stats VALUES ('senior', 'kid', 'club'), ('youth', 'kid', 'u21')"),
    ]);
    await silent();
    await db.prepare("UPDATE matches SET simulated_at = '2026-12-15T17:05:00.000Z' WHERE id = 'senior'").run();
    expect(await matchesUntilPlea("k")).toBeGreaterThan(0);
    expect(JSON.parse((await sms())[0].metadata).reason).toBe("sent_down");
  });

  it("kdo za áčko hrál naposledy dávno, je zase kluk z dorostu", async () => {
    await db.batch([
      db.prepare("INSERT INTO matches VALUES ('senior', '2026-10-01T16:05:00.000Z')"),
      db.prepare("INSERT INTO match_player_stats VALUES ('senior', 'kid', 'club')"),
    ]);
    expect(await matchesUntilPlea("l")).toBeGreaterThan(0);
    expect(JSON.parse((await sms())[0].metadata).reason).toBe("weaker_sub");
  });

  it("kdo do klubu přišel před pár dny", async () => {
    await db.prepare("INSERT INTO player_contracts VALUES ('kid', 'u21', '2026-12-16T08:00:00Z', 1)").run();
    await silent();
    await db.prepare("UPDATE player_contracts SET joined_at = '2026-12-15T08:00:00Z'").run();
    expect(await matchesUntilPlea("j")).toBeGreaterThan(0);
  });

  it("všichni, když klub teprve převzal nový trenér. Dorost na něj přešel i s kluky", async () => {
    await db.prepare("INSERT INTO player_contracts VALUES ('kid', 'u21', '2026-06-03T08:00:00Z', 1)").run();
    await coachSince("2026-12-16 16:02:44");
    await silent();
    await coachSince("2026-12-15 16:02:44");
    expect(await matchesUntilPlea("c")).toBeGreaterThan(0);
  });

  it("kdo s trenérem zrovna mluví nebo má áčko slíbené", async () => {
    await db.prepare("INSERT INTO conversations (id, team_id, type, title, participant_id, ai_thread_active, created_at) VALUES ('c', 'club', 'player', 'Jan Mladý', 'kid', 1, '2026-12-01')").run();
    await silent();
    await db.prepare("UPDATE conversations SET ai_thread_active = 0").run();
    await promise();
    await silent();
  });
});

describe("co bylo před současným trenérem", () => {
  // Přání a truc po předchůdci smaže převzetí klubu, viz routes/u21-lineup.db.test.ts.
  it("nevyčítá mu, že ho z áčka poslal dolů ten předchozí", async () => {
    await db.batch([
      db.prepare("INSERT INTO matches VALUES ('senior', '2026-12-09T17:05:00.000Z')"),
      db.prepare("INSERT INTO match_player_stats VALUES ('senior', 'kid', 'club')"),
    ]);
    await coachSince("2026-12-10 16:02:44");
    expect(await matchesUntilPlea("p")).toBeGreaterThan(0);
    expect(await reasonOf(0)).toBe("weaker_sub");
  });
});

const promise = () => recordCommitment(db, {
  clubTeamId: "club", playerId: "kid", convId: "c", coachMessage: "Od pondělí tě beru k áčku.", detected: { kind: "first_team" },
  playerFirstName: "Jan", now: new Date("2026-12-29T18:00:00Z"),
});

describe("slib áčka v SMS", () => {
  const promiseBySms = () => {
    model.askModelJson.mockReset().mockResolvedValue({ kind: "first_team", quote: "beru tě k áčku" });
    return handleCoachMessageForCommitment(db, {}, {
      teamId: "club", convId: "c", playerId: "kid", text: "Od pondělí beru tě k áčku.", sentAt: "2026-12-29T18:00:00.000Z",
    });
  };
  const firstTeamPromises = async () => (await db.prepare("SELECT kind FROM coach_commitments").all<{ kind: string }>()).results;

  it("klukovi z U21 platí", async () => {
    expect(await promiseBySms()).toBeTruthy();
    expect(await firstTeamPromises()).toEqual([{ kind: "first_team" }]);
  });

  it("hráče áčka, který je v U21 jen na zápas, slibem není. Vrátí se tak jako tak", async () => {
    await db.prepare("UPDATE players SET parent_club_id = 'club', next_match_return = 1 WHERE id = 'kid'").run();
    expect(await promiseBySms()).toBeNull();
    expect(await firstTeamPromises()).toEqual([]);
  });

  it("kluka, který za muže ještě nesmí, nejde slíbit", async () => {
    await db.prepare("UPDATE players SET age = 14 WHERE id = 'kid'").run();
    expect(await promiseBySms()).toBeNull();
    await db.prepare("UPDATE players SET age = 15 WHERE id = 'kid'").run();
    expect(await promiseBySms()).toBeTruthy();
  });
});

describe("povýšení do áčka", () => {
  it("kdo si o něj řekl, poděkuje, spraví se mu nálada i vztah a truc je pryč", async () => {
    await matchesUntilPlea("m");
    await db.prepare("UPDATE players SET life_context = json_set(life_context, '$.leftOutSulk', json('{\"until\":\"2027-01-05\",\"teamId\":\"u21\",\"reason\":\"wants_first_team\"}')) WHERE id = 'kid'").run();
    const before = { morale: (await life("kid")).morale, relation: await relation("kid") };
    expect(await promotePlayerFromU21(db, "club", "kid")).toEqual({ ok: true });
    const after = await life("kid");
    expect(after.morale).toBeGreaterThan(before.morale);
    expect(await relation("kid")).toBeGreaterThan(before.relation);
    expect(after.leftOutSulk).toBeUndefined();
    expect(after.firstTeamPlea).toBeUndefined();
    expect(JSON.parse((await sms())[1].metadata)).toMatchObject({ type: "first_team_thanks" });
  });

  it("kdo si o něj neřekl, nic nepíše", async () => {
    expect(await promotePlayerFromU21(db, "club", "kid")).toEqual({ ok: true });
    expect(await sms()).toEqual([]);
    expect((await life("kid")).morale).toBe(50);
  });

  it("splní slib hned a jen jednou", async () => {
    await matchesUntilPlea("m");
    await promise();
    const before = await relation("kid");
    await promotePlayerFromU21(db, "club", "kid");
    expect((await db.prepare("SELECT status FROM coach_commitments").first<{ status: string }>())!.status).toBe("kept");
    const messages = await sms();
    expect(messages).toHaveLength(2);
    expect(JSON.parse(messages[1].metadata)).toMatchObject({ type: "commitment", kind: "first_team", status: "kept" });
    expect(await relation("kid")).toBe(before + 6);
    await settleCoachCommitments(db, new Date("2026-12-30T10:00:00Z"));
    expect(await sms()).toHaveLength(2);
  });
});

describe("nedodržený slib áčka", () => {
  it("ve lhůtě čeká, po ní se kluk ozve a vztah i nálada klesnou", async () => {
    await promise();
    await settleCoachCommitments(db, new Date("2027-01-08T10:00:00Z"));
    expect(await sms()).toEqual([]);
    await settleCoachCommitments(db, new Date("2027-01-13T10:00:00Z"));
    expect(JSON.parse((await sms())[0].metadata)).toMatchObject({ kind: "first_team", status: "broken" });
    expect(await relation("kid")).toBe(40);
    expect((await life("kid")).morale).toBeLessThan(50);
  });

  it("zraněnému se slib jen přetrhne bez výčitek", async () => {
    await promise();
    await db.prepare("INSERT INTO injuries VALUES ('kid', 20)").run();
    await settleCoachCommitments(db, new Date("2027-01-13T10:00:00Z"));
    expect(await sms()).toEqual([]);
    expect((await db.prepare("SELECT status FROM coach_commitments").first<{ status: string }>())!.status).toBe("expired");
  });
});
