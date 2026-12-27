/**
 * Kdy hráč kvůli pokutě píše, týdenní souhrn od kapitána a prominutí v SMS nad skutečnou D1
 * (Miniflare). Bez modelu, takže přijdou předem napsané věty.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Miniflare } from "miniflare";
import { readFileSync } from "node:fs";
import { insistOnFine } from "./actions";
import { handleFineForgiveness } from "./forgive-sms";
import { finePromptLines, loadFineMemory } from "./memory";
import { sendPendingFineReactions } from "./reaction";
import { sendWeeklyFineSummaries } from "./weekly-summary";

let miniflare: Miniflare;
let db: D1Database;

/** Pondělí 28. 12. 2026 v 10:30 v Praze a tatáž noc ve 4:30. */
const MONDAY = new Date("2026-12-28T09:30:00Z");
const NIGHT = new Date("2026-12-28T03:30:00Z");
const TODAY = "2026-12-28";

beforeAll(async () => {
  miniflare = new Miniflare({ modules: true, script: "export default { fetch() { return new Response('ok'); } }", d1Databases: ["DB"] });
  db = await miniflare.getD1Database("DB");
  for (const sql of [
    "CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT, user_id TEXT, parent_team_id TEXT, team_type TEXT, league_id TEXT, captain_id TEXT, game_date TEXT, last_training_result TEXT)",
    "CREATE TABLE players (id TEXT PRIMARY KEY, team_id TEXT, first_name TEXT, last_name TEXT, nickname TEXT, avatar TEXT, nationality TEXT, age INTEGER, weekly_wage INTEGER, coach_relationship INTEGER, life_context TEXT, personality TEXT, status TEXT)",
    "CREATE TABLE seasons (id TEXT, number INTEGER, status TEXT)",
    "CREATE TABLE coach_relation_log (id INTEGER PRIMARY KEY AUTOINCREMENT, player_id TEXT, team_id TEXT, old_value INTEGER, new_value INTEGER, delta INTEGER, raw_delta INTEGER, source TEXT, description TEXT, reference_id TEXT, game_date TEXT, created_at TEXT DEFAULT (datetime('now')))",
    "CREATE TABLE conversations (id TEXT PRIMARY KEY, team_id TEXT, type TEXT, title TEXT, participant_id TEXT, participant_avatar TEXT, last_message_text TEXT, last_message_at TEXT, unread_count INTEGER DEFAULT 0, created_at TEXT, pinned INTEGER)",
    "CREATE TABLE messages (id TEXT PRIMARY KEY, conversation_id TEXT, sender_type TEXT, sender_id TEXT, sender_name TEXT, body TEXT, metadata TEXT, sent_at TEXT, read INTEGER DEFAULT 0)",
    "CREATE TABLE lineups (id TEXT PRIMARY KEY, team_id TEXT, captain_id TEXT, submitted_at TEXT)",
    "CREATE TABLE staff_members (id TEXT PRIMARY KEY, team_id TEXT, role TEXT, extra_role TEXT, first_name TEXT, last_name TEXT, gender TEXT, communication INTEGER, work_rate INTEGER, avatar TEXT, hired_at TEXT, coaching INTEGER DEFAULT 5, medicine INTEGER DEFAULT 5, maintenance INTEGER DEFAULT 5, judgement INTEGER DEFAULT 5, charm INTEGER DEFAULT 5)",
  ]) await db.prepare(sql).run();
  for (const migration of ["0340_fine_schedule.sql", "0355_fines_quiet.sql"]) {
    await db.exec(readFileSync(new URL(`../../migrations/${migration}`, import.meta.url), "utf8")
      .replace(/--[^\n]*/g, "").replace(/\n/g, " "));
  }
}, 30_000);

afterAll(async () => { await miniflare.dispose(); });

const personality = (o: Record<string, number> = {}) => JSON.stringify({ discipline: 50, patriotism: 50, alcohol: 30, temper: 40, leadership: 40, ...o });

beforeEach(async () => {
  for (const t of ["teams", "players", "seasons", "coach_relation_log", "conversations", "messages", "lineups", "fine_schedules", "fine_schedule_items", "fines", "staff_members"]) {
    await db.prepare(`DELETE FROM ${t}`).run();
  }
  await db.batch([
    db.prepare("INSERT INTO seasons VALUES ('s1', 1, 'active')"),
    db.prepare("INSERT INTO teams (id, name, user_id, captain_id, game_date, fine_fund_balance) VALUES ('club', 'TJ Dvory', 'u1', 'cap', ?, 1000)").bind(`${TODAY}T16:00:00.000Z`),
    db.prepare("INSERT INTO teams (id, name, user_id, parent_team_id, team_type, game_date) VALUES ('club-u21', 'TJ Dvory U21', 'u1', 'club', 'u21', ?)").bind(TODAY),
    db.prepare("INSERT INTO fine_schedules (team_id, status, origin) VALUES ('club', 'active', 'approved')"),
    db.prepare(`INSERT INTO players (id, team_id, first_name, last_name, age, weekly_wage, coach_relationship, life_context, personality) VALUES
      ('cap', 'club', 'Karel', 'Kapitán', 30, 200, 65, '{"morale":50,"occupation":"Zedník"}', ?),
      ('calm', 'club', 'Filip', 'Pešek', 28, 150, 60, '{"morale":50,"occupation":"Opravář"}', ?),
      ('hot', 'club', 'Jan', 'Novák', 27, 150, 60, '{"morale":50,"occupation":"Řidič"}', ?),
      ('junior', 'club-u21', 'Ondra', 'Malý', 17, 0, 60, '{"morale":50,"occupation":"Student"}', ?)`)
      .bind(personality({ leadership: 80 }), personality(), personality({ temper: 80 }), personality()),
  ]);
});

let counter = 0;
async function addFine(o: { player: string; status?: string; fact?: string; source?: string; day?: string; amount?: number; item?: string | null; condition?: string; stance?: string | null; reacted?: boolean }) {
  const id = `f${++counter}`;
  await db.prepare(
    `INSERT INTO fines (id, team_id, player_id, item_key, condition_key, source, source_ref, value_kind, amount_czk, czk_equivalent, status, fact, in_schedule, game_date, stance, reaction_sent_at)
     VALUES (?, 'club', ?, ?, ?, ?, ?, 'czk', ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, o.player, o.item === undefined ? "training_missed" : o.item, o.condition ?? "slacking", o.source ?? "auto", id, o.amount ?? 50, o.amount ?? 50,
    o.status ?? "paid", o.fact ?? "Na tréninku chyběl: Zaspal", o.source === "sms" ? 0 : 1, o.day ?? TODAY, o.stance ?? null, o.reacted ? "x" : null).run();
  return id;
}
const fine = (id: string) => db.prepare("SELECT status, stance, reaction_sent_at AS reacted FROM fines WHERE id = ?").bind(id)
  .first<{ status: string; stance: string | null; reacted: string | null }>();
const sms = async () => (await db.prepare("SELECT sender_id, sender_type, body, json_extract(metadata, '$.type') AS type FROM messages ORDER BY rowid")
  .all<{ sender_id: string | null; sender_type: string; body: string; type: string | null }>()).results;
const fund = async () => (await db.prepare("SELECT fine_fund_balance AS f FROM teams WHERE id = 'club'").first<{ f: number }>())?.f;

describe("kdy hráč kvůli pokutě píše", () => {
  it("kdo pokutu bere nebo jen bručí, zaplatí beze zprávy a je vidět, jak to vzal", async () => {
    const calm = await addFine({ player: "calm" });
    const hot = await addFine({ player: "hot" });
    expect(await sendPendingFineReactions(db, undefined, MONDAY)).toBe(0);
    expect(await sms()).toEqual([]);
    expect(await fine(calm)).toMatchObject({ stance: "accepts", reacted: MONDAY.toISOString() });
    expect(await fine(hot)).toMatchObject({ stance: "grumbles", reacted: MONDAY.toISOString() });
  });

  it("nefér pokuta, odmítnutí a pokuta ze SMS: hráč napíše", async () => {
    const unfair = await addFine({ player: "calm", condition: "any", fact: "Na tréninku chyběl: Šéf ho nepustil dřív" });
    const refused = await addFine({ player: "hot", status: "refused" });
    const bySms = await addFine({ player: "cap", source: "sms", item: null, fact: "Trenér ti v SMS napsal: „Pokuta 300“", amount: 300 });
    expect(await sendPendingFineReactions(db, undefined, MONDAY)).toBe(3);
    expect((await sms()).map((m) => [m.sender_id, m.type])).toEqual([["calm", "fine_reaction"], ["hot", "fine_reaction"], ["cap", "fine_reaction"]]);
    expect([(await fine(unfair))?.stance, (await fine(refused))?.stance, (await fine(bySms))?.stance]).toEqual(["objects", "refuses", "accepts"]);
    // Podruhé už ne.
    expect(await sendPendingFineReactions(db, undefined, MONDAY)).toBe(0);
  });

  it("na prominutou pokutu hráč nepíše vůbec, ani na nefér", async () => {
    const id = await addFine({ player: "calm", status: "forgiven", condition: "any", fact: "Na tréninku chyběl: Práce (první v sezóně, promíjí se)" });
    expect(await sendPendingFineReactions(db, undefined, MONDAY)).toBe(0);
    expect(await sms()).toEqual([]);
    expect(await fine(id)).toMatchObject({ stance: null, reacted: MONDAY.toISOString() });
  });

  it("v noci se nepíše: kdo nesouhlasí, ozve se ráno, a nic se nezapočítá dvakrát", async () => {
    const unfair = await addFine({ player: "calm", condition: "any", fact: "Na tréninku chyběl: Šéf ho nepustil dřív" });
    const quiet = await addFine({ player: "hot" });
    expect(await sendPendingFineReactions(db, undefined, NIGHT)).toBe(0);
    expect(await sms()).toEqual([]);
    expect((await fine(unfair))?.reacted).toBeNull();
    expect((await fine(quiet))?.stance).toBe("grumbles");
    expect(await sendPendingFineReactions(db, undefined, MONDAY)).toBe(1);
    expect(await db.prepare("SELECT COUNT(*) AS n FROM coach_relation_log WHERE player_id = 'calm'").first()).toEqual({ n: 1 });
  });

  it("když trenér na zaplacení trvá, hráč znovu nepíše a zůstane, že platit nechtěl", async () => {
    const id = await addFine({ player: "hot", status: "refused" });
    await sendPendingFineReactions(db, undefined, MONDAY);
    await insistOnFine(db, { teamId: "club", fineId: id, day: TODAY });
    expect(await sendPendingFineReactions(db, undefined, MONDAY)).toBe(0);
    expect(await sms()).toHaveLength(1);
    expect(await fine(id)).toMatchObject({ status: "paid", stance: "refuses" });
  });
});

describe("týdenní souhrn od kapitána", () => {
  it("v pondělí jedna zpráva za minulý týden, podruhé ne", async () => {
    await addFine({ player: "calm", day: "2026-12-22", stance: "accepts", reacted: true });
    await addFine({ player: "hot", day: "2026-12-27", stance: "grumbles", amount: 100, reacted: true });
    await addFine({ player: "calm", day: "2026-12-20", amount: 500, reacted: true });
    await addFine({ player: "calm", day: TODAY, amount: 700, reacted: true });
    await addFine({ player: "junior", day: "2026-12-23", status: "forgiven", reacted: true });
    expect(await sendWeeklyFineSummaries(db, undefined, MONDAY)).toBe(1);
    const [m, ...rest] = await sms();
    expect(rest).toEqual([]);
    expect(m).toMatchObject({ sender_id: "cap", type: "fine_summary" });
    expect(m.body).toContain("Zaplatili 2 kluci, dohromady 150 Kč. Nejvíc Jan Novák, 100 Kč. Bručí: Jan Novák. V kase je 1 000 Kč.");
    expect(await sendWeeklyFineSummaries(db, undefined, new Date("2026-12-28T12:30:00Z"))).toBe(0);
  });

  it("když klub má vedoucího mužstva, píše on místo kapitána, i když kapitán není", async () => {
    await db.prepare("INSERT INTO staff_members (id, team_id, extra_role, first_name, last_name, gender, communication, work_rate, avatar) VALUES ('mgr', 'club', 'team_manager', 'Hana', 'Rodová', 'f', 13, 9, '{}')").run();
    await addFine({ player: "cap", day: "2026-12-22", amount: 100, reacted: true });
    await addFine({ player: "hot", day: "2026-12-23", status: "refused", amount: 200, reacted: true });
    expect(await sendWeeklyFineSummaries(db, undefined, MONDAY)).toBe(1);
    const [m, ...rest] = await sms();
    expect(rest).toEqual([]);
    expect(m).toMatchObject({ sender_id: "st-mgr", type: "fine_summary" });
    // O kapitánovi píše jménem, ne „já“.
    expect(m.body).toContain("Zaplatil jen Karel Kapitán, 100 Kč. Dluží: Jan Novák 200 Kč. V kase je 1 000 Kč.");
    expect(m.body).not.toMatch(/\{a\}|jsem (?:prošel|sečetl)(?!a)/);
    expect(await sendWeeklyFineSummaries(db, undefined, MONDAY)).toBe(0);
    await db.batch([
      db.prepare("UPDATE fine_schedules SET summary_week = NULL"), db.prepare("DELETE FROM messages"),
      db.prepare("UPDATE teams SET captain_id = NULL"), db.prepare("DELETE FROM players WHERE id = 'cap'"),
    ]);
    expect(await sendWeeklyFineSummaries(db, undefined, MONDAY)).toBe(1);
    expect((await sms())[0].sender_id).toBe("st-mgr");
  });

  it("v noci a ráno před devátou nic, bez placení taky nic, od čtvrtka už ne", async () => {
    await addFine({ player: "calm", day: "2026-12-22", status: "forgiven" });
    expect(await sendWeeklyFineSummaries(db, undefined, MONDAY)).toBe(0);
    await db.prepare("UPDATE fine_schedules SET summary_week = NULL").run();
    await addFine({ player: "calm", day: "2026-12-22" });
    expect(await sendWeeklyFineSummaries(db, undefined, NIGHT)).toBe(0);
    expect(await sendWeeklyFineSummaries(db, undefined, new Date("2026-12-28T07:30:00Z"))).toBe(0);
    await db.prepare("UPDATE teams SET game_date = '2026-12-31'").run();
    expect(await sendWeeklyFineSummaries(db, undefined, new Date("2026-12-31T09:30:00Z"))).toBe(0);
    await db.prepare("UPDATE teams SET game_date = '2026-12-30'").run();
    expect(await sendWeeklyFineSummaries(db, undefined, new Date("2026-12-30T09:30:00Z"))).toBe(1);
  });
});

describe("prominutí v SMS", () => {
  const say = (text: string, playerId = "calm", teamId = "club") => handleFineForgiveness(db, { teamId, convId: "c1", playerId, text, now: MONDAY });

  it("„tuhle pokutu ti prominu“ pokutu promine, vrátí peníze a trenér to vidí pod zprávou", async () => {
    const id = await addFine({ player: "calm" });
    await addFine({ player: "hot" });
    expect(await say("Povýšení je důvod k oslavě, tuhle pokutu ti prominu 😉")).toEqual([id]);
    expect(await fine(id)).toMatchObject({ status: "forgiven" });
    expect(await fund()).toBe(950);
    const [n] = await sms();
    expect(n).toMatchObject({ sender_type: "system", type: "coach_claim_note" });
    expect(n.body).toBe("ℹ️ Pokuta 50 Kč je prominutá, peníze se vrátily z kasy. Jeden hráč za totéž platil a ví to.");
    // Podruhé už není co promíjet a nic se nepíše.
    expect(await say("Tuhle pokutu ti prominu")).toEqual([]);
    expect(await sms()).toHaveLength(1);
  });

  it("jiná částka nebo půlka: nic se nestane a trenér se to dozví", async () => {
    const id = await addFine({ player: "calm", amount: 100 });
    expect(await say("pade ti prominu")).toEqual([]);
    expect((await fine(id))?.status).toBe("paid");
    expect((await sms())[0].body).toContain("Prominout jde jen celá pokuta");
  });

  it("„pade z té pokuty“ není prominutí všech pokut hráče (E2E 26. 12.)", async () => {
    const ids = [await addFine({ player: "calm", amount: 100 }), await addFine({ player: "calm", day: "2026-12-26", amount: 50 })];
    expect(await say("Tak pade z té pokuty ti prominu.")).toEqual([]);
    for (const id of ids) expect((await fine(id))?.status).toBe("paid");
    expect(await fund()).toBe(1000);
  });

  it("důvod pokutu promine, podmínka ne a trenér se to dozví (E2E 26. 12.)", async () => {
    const id = await addFine({ player: "calm" });
    expect(await say("Pokutu ti prominu, když přijdeš na trénink.")).toEqual([]);
    expect((await fine(id))?.status).toBe("paid");
    expect((await sms())[0].body).toBe("ℹ️ Pokuta zatím platí, podmínku hra nehlídá. Prominout ji můžeš na stránce Pokuty.");
    expect(await say("Když máš prázdný kapsy, tak ti tu pokutu prominu.")).toEqual([id]);
    expect((await fine(id))?.status).toBe("forgiven");
  });

  it("dvě pokuty za stejné peníze: promine se dluh, a když nic nezbývá, poznámka řekne proč", async () => {
    const paid = await addFine({ player: "calm", day: "2026-12-25" });
    const owed = await addFine({ player: "calm", day: "2026-12-26" });
    const last = await addFine({ player: "calm" });
    await db.prepare("UPDATE fines SET status = 'refused' WHERE id = ?").bind(owed).run();
    await db.prepare("UPDATE fines SET status = 'forgiven' WHERE id = ?").bind(last).run();
    expect(await say("Pade ti prominu.")).toEqual([owed]);
    expect(await say("Pade ti prominu.")).toEqual([]);
    expect((await fine(paid))?.status).toBe("paid");
    expect((await sms()).map((m) => m.body)).toContain("ℹ️ Tahle pokuta už prominutá je. Ostatní platí dál, najdeš je na stránce Pokuty.");
  });

  it("v kase už je míň, než se vrací: do mínusu nejde a poznámka řekne, kolik se vrátilo", async () => {
    await addFine({ player: "calm" });
    await db.prepare("UPDATE teams SET fine_fund_balance = 10 WHERE id = 'club'").run();
    expect(await say("Tuhle pokutu ti prominu")).toHaveLength(1);
    expect(await fund()).toBe(0);
    expect((await sms())[0].body).toBe("ℹ️ Pokuta 50 Kč je prominutá. Z kasy se vrátilo jen 10 Kč, víc v ní nebylo.");
  });

  it("„promíjím ti to“ platí, jen když si píšou o pokutě", async () => {
    const id = await addFine({ player: "calm" });
    expect(await say("V pohodě, promíjím ti to.")).toEqual([]);
    await db.prepare("INSERT INTO messages (id, conversation_id, sender_type, body, metadata, sent_at) VALUES ('m0', 'c1', 'player', 'Za co?', '{\"type\":\"fine_reaction\"}', '2026-12-28T09:00:00Z')").run();
    expect(await say("V pohodě, promíjím ti to.")).toEqual([id]);
  });

  it("omluva a stará pokuta nic nepromíjí, kluk z U21 ano", async () => {
    const old = await addFine({ player: "calm", day: "2026-12-10" });
    expect(await say("Promiň, že píšu pozdě, ta pokuta je v pořádku.")).toEqual([]);
    expect(await say("Tuhle pokutu ti prominu")).toEqual([]);
    expect((await fine(old))?.status).toBe("paid");
    const junior = await addFine({ player: "junior", source: "sms", item: null, amount: 100 });
    expect(await say("Tuhle pokutu ti prominu", "junior", "club-u21")).toEqual([junior]);
  });
});

describe("co hráč o pokutě ví", () => {
  it("tichá, dlužná a prominutá pokuta v promptu", async () => {
    await addFine({ player: "calm", stance: "grumbles", day: "2026-12-26" });
    await addFine({ player: "calm", status: "refused", stance: "refuses", day: "2026-12-27" });
    await addFine({ player: "calm", status: "forgiven", day: TODAY });
    await addFine({ player: "calm", day: "2026-12-01" });
    const lines = finePromptLines(await loadFineMemory(db, "calm", "club", MONDAY));
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("Trenér ti ji prominul");
    expect(lines[1]).toContain("odmítl a dlužíš ji");
    expect(lines[2]).toBe("- POKUTA 26. 12. do kasy kabiny, 50 Kč podle sazebníku, za co: Na tréninku chyběl: Zaspal. Zaplatil jsi ji, ale je toho na tebe moc. Mluv o ní, jen když na to přijde řeč.");
    expect(finePromptLines([{ on: TODAY, amountCzk: 50, status: "forgiven", stance: null, fact: "Zaspal (první v sezóně, promíjí se)", source: "auto" }])[0])
      .toContain("Neplatíš ji: první prohřešek");
  });

  it("po přestupu novému trenérovi pokuty z minulého klubu neprozradí, U21 vidí pokuty áčka", async () => {
    await addFine({ player: "calm", source: "sms", fact: "Trenér ti v SMS napsal: „Tohle je jen mezi námi.“" });
    await db.batch([
      db.prepare("INSERT OR REPLACE INTO teams (id, name, user_id) VALUES ('next-club', 'Nový klub', 'u9')"),
      db.prepare("INSERT OR REPLACE INTO teams (id, name, user_id, parent_team_id, team_type) VALUES ('club-u21', 'Klub U21', 'u1', 'club', 'u21')"),
    ]);
    expect(await loadFineMemory(db, "calm", "next-club", MONDAY)).toEqual([]);
    expect(await loadFineMemory(db, "calm", "club-u21", MONDAY)).toHaveLength(1);
    expect(await loadFineMemory(db, "calm", "club", MONDAY)).toHaveLength(1);
  });
});
