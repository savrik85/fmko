/** Večer na plese a ráno po něm nad skutečnou databází: stoly, peníze, následky, zprávy a opakované běhy. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDistrictDb, createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";

const model = vi.hoisted(() => ({ generateText: vi.fn<(ctx: unknown, prompt: string) => Promise<string | null>>() }));
vi.mock("../lib/ai-provider", async (original) => ({
  ...(await original<typeof import("../lib/ai-provider")>()), generateText: model.generateText, aiContextFromEnv: async () => ({ provider: "gemini" }),
}));
vi.setConfig({ testTimeout: 60_000, hookTimeout: 240_000 });

import { wipeAiClubForNewcomer } from "../ai-clubs/overwrite";
import { answerBall } from "./invite";
import { handleBallMessage, type BallMessage } from "./night";
import type { RaffleGift } from "./money";
import type { GuestKind } from "./scenes";
import { tickBall } from "./tick";

const SOUTH = "ball-s91-south";
const INVITE = new Date("2027-01-08T08:31:00Z");
const FRIDAY = new Date("2027-01-15T10:00:00Z");
const SATURDAY = new Date("2027-01-16T08:31:00Z");

let t: DistrictTestDb;
let queue: BallMessage[] = [];
/** S jakým odkladem šly stoly do fronty. */
let delays: number[] = [];
const env = () => ({ DB: t.db, CACHE_KV: { get: async () => null }, MATCH_QUEUE: { send: async (m: BallMessage, opts?: { delaySeconds?: number }) => { queue.push(m); if (m.tableNo !== null) delays.push(opts?.delaySeconds ?? 0); } } }) as never;
const run = (sql: string, ...binds: unknown[]) => t.db.prepare(sql).bind(...binds).run();
const one = <T>(sql: string, ...binds: unknown[]) => t.db.prepare(sql).bind(...binds).first<T>();
const all = async <T>(sql: string, ...binds: unknown[]) => (await t.db.prepare(sql).bind(...binds).all<T>()).results;
const statusOf = async () => (await one<{ status: string }>("SELECT status FROM district_events WHERE id = ?", SOUTH))!.status;
const budgetOf = async (id: string) => (await one<{ budget: number }>("SELECT budget FROM teams WHERE id = ?", id))!.budget;
const paid = async (id: string) => Object.fromEntries((await all<{ type: string; amount: number }>("SELECT type, amount FROM transactions WHERE team_id = ?", id)).map((r) => [r.type, r.amount]));
const smsOf = async (id: string) => (await all<{ body: string }>("SELECT m.body FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.team_id = ? AND c.participant_id = ? ORDER BY m.rowid", id, `de-${SOUTH}`)).map((r) => r.body);
const go = (teamId: string, gift: RaffleGift = 0, guest: GuestKind | null = null, choice: "with_players" | "alone" | "skip" = "with_players") =>
  answerBall(t.db, { eventId: SOUTH, teamId, choice, gift, guest }, FRIDAY);

/** Příjmení lidí pod těmihle klíči, aby je text scény jmenoval. */
const namesIn = (prompt: string, keys: string[]) => keys.map((k) => prompt.match(new RegExp(`^- ${k}: (?:trenér )?([^,]+),`, "m"))?.[1]).join(", ");
/** Klíče klubů a hráčů ze zadání jednoho stolu. */
const keysIn = (prompt: string) => ({ coaches: [...prompt.matchAll(/^- (C\d+)\b/gm)].map((m) => m[1]), players: [...prompt.matchAll(/^- (P\d+)\b/gm)].map((m) => m[1]) });
/** Poslušný model: jedna scéna, ve které je první trenér, první dva hráči a kocovina. */
function goodModel(over: Record<string, unknown> = {}, what = "Tančilo se na stole"): void {
  model.generateText.mockImplementation(async (_ctx, prompt) => {
    if (prompt.includes("redaktor")) return JSON.stringify({ headline: "Ples, o kterém se bude mluvit", body: "Tančilo se do rána." });
    const { coaches, players } = keysIn(prompt);
    const who = [...coaches.slice(0, 1), ...players.slice(0, 2)];
    return JSON.stringify({ scenes: [{ text: `${what}: ${namesIn(prompt, who)}.`, who, players: players.slice(0, 1).map((key) => ({ key, effects: [{ kind: "hangover", value: 1 }] })), ...over }] });
  });
}

/** Hodinový krok a po něm všechno, co poslal do fronty. */
async function night(now: Date, limit = Infinity): Promise<void> {
  await tickBall(env(), now);
  for (let n = 0; queue.length && n < limit; n++) await handleBallMessage(env(), queue.shift()!, now);
}

beforeAll(async () => { t = await createDistrictDb(); });
afterAll(async () => { await t.dispose(); });
beforeEach(async () => {
  await clearDistrictDb(t.db);
  queue = [];
  delays = [];
  model.generateText.mockReset();
  goodModel();
  for (const id of ["a", "b", "c", "d"]) await seedClub(t.db, { id });
  await seedClub(t.db, { id: "st", district: "Strakonice" });
  await seedClub(t.db, { id: "cb", district: "České Budějovice" });
  for (const league of ["l-Prachatice", "l-Strakonice", "l-České Budějovice"]) {
    for (const [week, day, name] of [[20, "2027-01-14", "thursday"], [21, "2027-01-18", "monday"]] as const) {
      await run("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at) VALUES (?, ?, 91, ?, ?, ?)", `${league}-${week}`, league, week, name, `${day}T17:00:00.000Z`);
    }
  }
  await tickBall(env(), INVITE);
});

describe("večer, na který přišli", () => {
  it("v pátek večer ani v sobotu před půl desátou se nic neděje", async () => {
    await go("a");
    await night(new Date("2027-01-16T08:29:00Z"));
    expect(await statusOf()).toBe("announced");
    expect(await all("SELECT id FROM transactions")).toHaveLength(0);
  });

  it("každý klub má scénu, zprávu a správné peníze", async () => {
    await go("a", 1500);
    await go("b", 500);
    await go("c", 0, null, "alone");
    await go("st");
    await go("cb");
    await night(SATURDAY);
    expect(await statusOf()).toBe("done");

    // Bez odehraných zápasů prodá každý 10 lístků, sám trenér 7. Celkem 47 lístků po 30 Kč = 1 410 Kč do tomboly v poměru 3 : 1.
    expect(await paid("a")).toEqual({ ball_tickets: 500, ball_gift: -1500, ball_raffle: 1058 });
    expect(await paid("b")).toEqual({ ball_tickets: 500, ball_gift: -500, ball_raffle: 352 });
    expect(await paid("c")).toEqual({ ball_tickets: 350 });
    expect(await paid("d")).toEqual({});
    expect(await budgetOf("a")).toBe(40000 + 500 - 1500 + 1058);

    const report = JSON.parse((await one<{ report: string }>("SELECT report FROM district_events WHERE id = ?", SOUTH))!.report) as { report: { headline: string; scenes: Array<{ teamIds: string[] }> } };
    const inScenes = new Set(report.report.scenes.flatMap((s) => s.teamIds));
    for (const id of ["a", "b", "c", "st", "cb"]) {
      expect(inScenes.has(id), `scéna ${id}`).toBe(true);
      const sms = (await smsOf(id)).slice(1).join("\n");
      expect(sms, id).toContain("Co se dělo:");
      expect(sms, id).toContain("lístků");
    }
    expect((await smsOf("a"))[1]).toContain("1 058 Kč");
    expect((await smsOf("d"))[1]).toContain("nikdo nepřišel");
  });

  it("kluci, které trenér vzal, mají jistě lepší náladu a klub reputaci", async () => {
    for (const id of ["a", "b", "c"]) await go(id);
    await go("d", 0, null, "alone");
    await night(SATURDAY);
    const happy = async (id: string) => (await one<{ n: number }>("SELECT COUNT(*) AS n FROM players WHERE team_id = ? AND json_extract(life_context, '$.morale') = 54", id))!.n;
    for (const id of ["a", "b", "c"]) {
      expect(await happy(id)).toBeGreaterThanOrEqual(3);
      expect(await happy(id)).toBeLessThanOrEqual(6);
    }
    expect(await happy("d")).toBe(0);
    expect(await all("SELECT team_id, delta FROM reputation_log ORDER BY team_id")).toEqual(["a", "b", "c", "d"].map((team_id) => ({ team_id, delta: 3 })));
  });

  it("reportáž vyjde ve všech ligách plesu a redakce o ní napíše", async () => {
    for (const id of ["a", "b", "c", "st"]) await go(id);
    await night(SATURDAY);
    expect((await all<{ league_id: string }>("SELECT league_id FROM news WHERE type = 'district_event' ORDER BY league_id")).map((r) => r.league_id)).toEqual(["l-Prachatice", "l-Strakonice", "l-České Budějovice"]);
    expect(await all("SELECT m.id FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.title = 'Redakce Zpravodaje'")).toHaveLength(6);
  });

  it("nové kamarádství vznikne jednou a ukáže se ve vazbách", async () => {
    goodModel({ bond: { a: "P1", b: "P2", kind: "friends" } });
    for (const id of ["a", "b", "c"]) await go(id);
    await night(SATURDAY);
    expect(await all("SELECT type, strength FROM relationships")).toEqual([{ type: "drinking_buddies", strength: 40 }]);
  });
});

describe("když něco selže", () => {
  it("model píše nesmysly: ples se dohraje, peníze sedí, následky nejsou", async () => {
    model.generateText.mockResolvedValue("tohle není json");
    for (const id of ["a", "b", "c"]) await go(id, 500);
    await night(SATURDAY);
    expect(await statusOf()).toBe("done");
    expect(model.generateText.mock.calls.filter(([, p]) => !p.includes("redaktor"))).toHaveLength(4);
    // 30 lístků po 30 Kč děleno třemi.
    expect(await paid("a")).toEqual({ ball_tickets: 500, ball_gift: -500, ball_raffle: 300 });
    expect(await all("SELECT id FROM condition_log")).toHaveLength(0);
    expect((await smsOf("a"))[1]).toContain("Co se dělo:");
    expect(await all("SELECT id FROM news WHERE type = 'district_event'")).toHaveLength(3);
  });

  it("výpadek modelu se zkouší znovu za minutu, za deset a za třicet, pak dostane stůl náhradní větu", async () => {
    model.generateText.mockResolvedValue(null);
    for (const id of ["a", "b", "c"]) await go(id);
    await night(SATURDAY);
    expect(delays).toEqual([0, 60, 600, 1800]);
    expect(await statusOf()).toBe("done");
  });

  it("když model některý klub vynechá, hra se zeptá znovu a vezme lepší odpověď", async () => {
    for (const id of ["a", "b", "c"]) await go(id);
    let asked = 0;
    model.generateText.mockImplementation(async (_ctx, prompt) => {
      if (prompt.includes("redaktor")) return null;
      const { coaches, players } = keysIn(prompt);
      const scene = (who: string[]) => ({ text: `Tančili ${namesIn(prompt, [...who, players[0]])}.`, who, players: [{ key: players[0], effects: [{ kind: "morale", value: 2 }] }] });
      return JSON.stringify({ scenes: [scene(++asked === 1 ? coaches.slice(0, 1) : coaches)] });
    });
    await night(SATURDAY);
    expect(asked).toBe(2);
    expect(delays).toEqual([0, 0]);
    const report = JSON.parse((await one<{ report: string }>("SELECT report FROM district_ball_tables WHERE event_id = ?", SOUTH))!.report) as Array<{ text: string }>;
    expect(report).toHaveLength(1);
    for (const id of ["a", "b", "c"]) expect(report[0].text).toContain(`Trenér${id}`);
  });

  it("každá zpráva doručená dvakrát a krok navíc nic nezdvojí", async () => {
    goodModel({ coaches: [{ a: "C1", b: "C2", respect: -10, heat: 10 }], bond: { a: "P1", b: "P2", kind: "rivals" } });
    for (const id of ["a", "b", "c"]) await go(id, 500, "mayor");
    await tickBall(env(), SATURDAY);
    while (queue.length) {
      const message = queue.shift()!;
      await handleBallMessage(env(), message, SATURDAY);
      await handleBallMessage(env(), message, SATURDAY);
    }
    await night(new Date("2027-01-16T09:31:00Z"));
    expect(await statusOf()).toBe("done");
    expect(await all("SELECT id FROM transactions")).toHaveLength(9);
    expect(await all("SELECT id FROM reputation_log")).toHaveLength(3);
    expect(await all("SELECT id FROM news WHERE type = 'district_event'")).toHaveLength(3);
    expect(await all("SELECT player_id FROM condition_log")).toHaveLength(1);
    expect(await all("SELECT type, strength FROM relationships")).toEqual([{ type: "rivals", strength: 45 }]);
    for (const id of ["a", "b", "c", "d"]) expect((await smsOf(id)).filter((s) => s.includes("Co se dělo") || s.includes("nepřišel"))).toHaveLength(1);
    expect((await one<{ favor: number }>("SELECT favor FROM village_team_favor WHERE team_id = 'a' AND official_id IS NULL"))!.favor).toBe(52);
  });

  it("běh utnutý v kterémkoli místě dokončí další hodinový krok a výsledek je stejný", async () => {
    const results: unknown[] = [];
    for (const cut of [1, 2, 3, 4, 5]) {
      await clearVotesAndMoney();
      await night(SATURDAY, cut);
      queue = [];
      await night(new Date("2027-01-16T09:31:00Z"));
      expect(await statusOf(), `utnuto po ${cut}`).toBe("done");
      results.push([await paid("a"), await budgetOf("a"), (await smsOf("a")).filter((s) => s.includes("Co se dělo")).length, (await all("SELECT id FROM news")).length]);
    }
    for (const r of results) expect(r).toEqual([{ ball_tickets: 500, ball_gift: -500, ball_raffle: 300 }, 40300, 1, 3]);
  });

  it("spadlý zápis do databáze nepřeskočí zbytek a další krok ho dopíše", async () => {
    for (const id of ["a", "b", "c"]) await go(id, 500);
    await tickBall(env(), SATURDAY);
    await run("CREATE TRIGGER broken BEFORE INSERT ON reputation_log BEGIN SELECT RAISE(ABORT, 'výpadek'); END");
    try {
      while (queue.length) await handleBallMessage(env(), queue.shift()!, SATURDAY).catch(() => { queue = []; });
    } finally { await run("DROP TRIGGER broken"); }
    await night(new Date("2027-01-16T09:31:00Z"));
    expect(await statusOf()).toBe("done");
    expect(await all("SELECT id FROM reputation_log")).toHaveLength(3);
    expect(await paid("b")).toEqual({ ball_tickets: 500, ball_gift: -500, ball_raffle: 300 });
  });

  async function clearVotesAndMoney(): Promise<void> {
    for (const table of ["district_event_steps", "district_ball_tables", "district_ball_candidates", "transactions", "reputation_log", "news", "condition_log"]) {
      await run(`DELETE FROM ${table}${table === "district_event_steps" ? " WHERE step NOT LIKE 'invite:%'" : ""}`);
    }
    await run("DELETE FROM messages WHERE metadata IS NULL OR json_extract(metadata, '$.type') != 'district_event'");
    await run("UPDATE teams SET budget = 40000");
    await run("UPDATE district_events SET status = 'announced', report = NULL, vote_until = NULL, king_decided_at = NULL WHERE id = ?", SOUTH);
    for (const id of ["a", "b", "c"]) await go(id, 500);
  }
});

describe("klub, kterému mezitím zmizelo vlákno", () => {
  it("převzatý po uzávěrce: ples ho vynechá, nic nezaplatí a ostatní dostanou všechno", async () => {
    for (const id of ["a", "b", "c", "st"]) await go(id, 500);
    await wipeAiClubForNewcomer(t.db, "b", { now: FRIDAY, previousName: "Klub b" });
    await night(new Date("2027-01-15T18:31:00Z"));
    await night(SATURDAY);
    expect(await statusOf()).toBe("done");
    expect(await paid("b")).toEqual({});
    expect(await smsOf("b")).toEqual([]);
    for (const id of ["a", "c", "st"]) expect((await smsOf(id)).slice(1).join(" "), id).toContain("Co se dělo:");
  });

  it("smazaná konverzace ples nezastaví: vlákno se založí znovu a zpráva dojde", async () => {
    for (const id of ["a", "b", "c", "st"]) await go(id);
    await run("DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE team_id IN ('b', 'd'))");
    await run("DELETE FROM conversations WHERE team_id IN ('b', 'd')");
    await night(SATURDAY);
    expect(await statusOf()).toBe("done");
    expect((await smsOf("b")).join(" ")).toContain("Co se dělo:");
    expect((await smsOf("d")).join(" ")).toContain("nikdo nepřišel");

    await run("DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE team_id = 'c')");
    await run("DELETE FROM conversations WHERE team_id = 'c'");
    await night(new Date("2027-01-18T08:31:00Z"));
    expect((await one<{ king_decided_at: string | null }>("SELECT king_decided_at FROM district_events WHERE id = ?", SOUTH))!.king_decided_at).not.toBeNull();
    expect((await smsOf("c")).join(" ")).toContain("Králem plesu je");
  });
});

describe("tombola v reportáži", () => {
  it("píše tolik, kolik kluby opravdu dostaly", async () => {
    model.generateText.mockImplementation(async (_ctx, prompt) => (prompt.includes("redaktor") ? null : JSON.stringify({ scenes: [] })));
    await go("a", 500);
    for (const id of ["b", "c", "d", "st", "cb"]) await go(id);
    await night(SATURDAY);
    // 60 lístků po 30 Kč by bylo 1 800 Kč, cena za 500 Kč ale vrátí nejvýš trojnásobek.
    expect((await paid("a")).ball_raffle).toBe(1500);
    expect((await one<{ body: string }>("SELECT body FROM news WHERE type = 'district_event' LIMIT 1"))!.body).toMatch(/V tombole se utratilo 1\s500 Kč/);
  });

  it("bez zaplacené ceny o ní nepíše", async () => {
    model.generateText.mockImplementation(async (_ctx, prompt) => (prompt.includes("redaktor") ? null : JSON.stringify({ scenes: [] })));
    await run("UPDATE teams SET budget = 0");
    await go("a", 1500);
    for (const id of ["b", "c"]) await go(id);
    await night(SATURDAY);
    expect((await one<{ body: string }>("SELECT body FROM news WHERE type = 'district_event' LIMIT 1"))!.body).not.toContain("tombole");
  });
});

describe("host u stolu", () => {
  const favor = async (teamId: string) => (await one<{ favor: number }>("SELECT favor FROM sponsor_team_favor WHERE team_id = ?", teamId))?.favor;
  beforeEach(async () => {
    for (const [i, id] of ["a", "b", "c"].entries()) {
      await run("INSERT INTO district_sponsors (id, district, name, type, monthly_min, monthly_max, win_bonus_min, win_bonus_max) VALUES (?, 'Prachatice', ?, 'autoservis', 1, 2, 1, 2)", i + 1, `Firma ${id}`);
      await run("INSERT INTO sponsor_contracts (id, team_id, sponsor_name, sponsor_type, monthly_amount, sponsor_id) VALUES (?, ?, ?, 'autoservis', 100, ?)", `sc-${id}`, id, `Firma ${id}`, i + 1);
    }
  });

  it("sponzor má klub radši, s pořádnou cenou do tomboly ještě víc", async () => {
    await go("a", 500, "sponsor");
    await go("b", 1500, "sponsor");
    await go("c");
    await night(SATURDAY);
    expect([await favor("a"), await favor("b"), await favor("c")]).toEqual([44, 46, undefined]);
    expect(await all("SELECT delta FROM sponsor_favor_log ORDER BY team_id")).toEqual([{ delta: 4 }, { delta: 6 }]);
    expect((await smsOf("a"))[1]).toContain("Firma a");
  });

  it("rvačka u stolu ho naštve, ale jen u klubu, jehož lidé se prali", async () => {
    goodModel({ fight: true }, "Strhla se rvačka u baru");
    for (const id of ["a", "b", "c"]) await go(id, 1500, "sponsor");
    await night(SATURDAY);
    const favors = [await favor("a"), await favor("b"), await favor("c")].sort();
    expect(favors).toEqual([36, 46, 46]);
  });

  it("starosta to má u sebe celé, obec jako celek polovinu", async () => {
    await go("a", 0, "mayor");
    await go("b", 1500, "mayor");
    await go("c");
    await night(SATURDAY);
    const villages = await all<{ team_id: string; official: number; favor: number }>("SELECT team_id, official_id IS NOT NULL AS official, favor FROM village_team_favor ORDER BY team_id, official");
    expect(villages).toEqual([
      { team_id: "a", official: 0, favor: 52 }, { team_id: "a", official: 1, favor: 54 },
      { team_id: "b", official: 0, favor: 53 }, { team_id: "b", official: 1, favor: 56 },
    ]);
  });
});

describe("málo lidí", () => {
  it("nikdo nepřijde: nic se nestrhne a výbor to napíše", async () => {
    await run("INSERT INTO staff_members (id, district, team_id, role, profession, first_name, last_name, age, weekly_wage, signing_fee, avatar) VALUES ('sf', 'Prachatice', 'a', 'sef_fanklubu', 'x', 'Jan', 'Fanda', 40, 1, 1, '{}')");
    await go("b", 0, null, "skip");
    await night(SATURDAY);
    expect(await statusOf()).toBe("done");
    expect(await all("SELECT id FROM transactions")).toHaveLength(0);
    expect(await all("SELECT id FROM news")).toHaveLength(0);
    for (const id of ["a", "b"]) expect((await smsOf(id))[1]).toContain("nesešlo dost lidí");
    expect(model.generateText).not.toHaveBeenCalled();
  });

  it("dva trenéři: jeden stůl, žádná tombola ani král, cena se nestrhne", async () => {
    await go("a", 1500);
    await go("st", 500);
    await night(SATURDAY);
    expect(await statusOf()).toBe("done");
    expect(await all("SELECT table_no FROM district_ball_tables")).toHaveLength(1);
    expect(await paid("a")).toEqual({ ball_tickets: 500 });
    expect(await all("SELECT player_id FROM district_ball_candidates")).toHaveLength(0);
    expect((await smsOf("a"))[1]).toContain("Tombola nebyla");
  });

  it("klub bez peněz: cena se nestrhne, v tombole není a dozví se to", async () => {
    for (const id of ["a", "b", "c"]) await go(id, 1500);
    await run("UPDATE teams SET budget = 100 WHERE id = 'a'");
    await night(SATURDAY);
    expect(await paid("a")).toEqual({ ball_tickets: 500 });
    expect(await paid("b")).toEqual({ ball_tickets: 500, ball_gift: -1500, ball_raffle: 450 });
    expect((await smsOf("a"))[1]).toContain("neměl klub peníze");
  });

  it("šéf fanklubu prodá lístky i za klub, který nejde; ekonom sežene cenu levněji", async () => {
    await run("INSERT INTO staff_members (id, district, team_id, role, profession, first_name, last_name, age, coaching, medicine, maintenance, judgement, communication, work_rate, charm, weekly_wage, signing_fee, avatar) VALUES ('sf', 'Prachatice', 'd', 'sef_fanklubu', 'x', 'Jan', 'Fanda', 40, 20, 20, 20, 20, 20, 20, 20, 1, 1, '{}'), ('ek', 'Prachatice', 'a', 'ekonom', 'x', 'Jan', 'Účetní', 40, 20, 20, 20, 20, 20, 20, 20, 1, 1, '{}')");
    for (const id of ["a", "b", "c"]) await go(id, 1500);
    await night(SATURDAY);
    expect(await paid("d")).toEqual({ ball_tickets: 400 });
    expect((await paid("a")).ball_gift).toBe(-750);
    expect((await smsOf("d"))[1]).toContain("Šéf fanklubu");
  });
});
