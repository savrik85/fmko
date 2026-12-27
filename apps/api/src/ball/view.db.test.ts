/** Co ples ukazuje trenérovi: karta v Událostech, odznak v menu, hlas z karty a správa v adminu. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDistrictDb, createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";

vi.mock("../lib/ai-provider", async (original) => ({
  ...(await original<typeof import("../lib/ai-provider")>()), generateText: async () => null, aiContextFromEnv: async () => ({ provider: "off" }),
}));
vi.setConfig({ testTimeout: 60_000, hookTimeout: 240_000 });

import { ballRouter } from "../routes/ball";
import { answerBall } from "./invite";
import { handleBallMessage, type BallMessage } from "./night";
import { tickBall } from "./tick";
import { pendingEventDecisions, loadBallView } from "./view";

const SOUTH = "ball-s91-south";
const at = (iso: string) => new Date(iso);
const FRIDAY = at("2027-01-15T10:00:00Z");
const SATURDAY = at("2027-01-16T08:31:00Z");

let t: DistrictTestDb;
let queue: BallMessage[] = [];
const kv = new Map<string, string>();
const env = () => ({
  DB: t.db, MATCH_QUEUE: { send: async (m: BallMessage) => { queue.push(m); } },
  CACHE_KV: { get: async (k: string) => kv.get(k) ?? null, put: async (k: string, v: string) => { kv.set(k, v); }, delete: async (k: string) => { kv.delete(k); } },
}) as never;
const run = (sql: string, ...binds: unknown[]) => t.db.prepare(sql).bind(...binds).run();
const all = async <T>(sql: string, ...binds: unknown[]) => (await t.db.prepare(sql).bind(...binds).all<T>()).results;
const view = async (teamId: string, now: Date) => (await loadBallView(t.db, teamId, SOUTH, now))!;

async function saturday(): Promise<void> {
  await answerBall(t.db, { eventId: SOUTH, teamId: "a", choice: "with_players", gift: 1500, guest: "mayor" }, FRIDAY);
  for (const teamId of ["b", "c"]) await answerBall(t.db, { eventId: SOUTH, teamId, choice: "with_players", gift: 0, guest: null }, FRIDAY);
  await tickBall(env(), SATURDAY);
  while (queue.length) await handleBallMessage(env(), queue.shift()!, SATURDAY);
}

beforeAll(async () => { t = await createDistrictDb(); });
afterAll(async () => { await t.dispose(); });
beforeEach(async () => {
  await clearDistrictDb(t.db);
  queue = [];
  kv.clear();
  for (const id of ["a", "b", "c", "d"]) await seedClub(t.db, { id });
  await seedClub(t.db, { id: "pr", district: "Praha" });
  for (const league of ["l-Prachatice", "l-Praha"]) {
    for (const [week, day, name] of [[20, "2027-01-14", "thursday"], [21, "2027-01-18", "monday"]] as const) {
      await run("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at) VALUES (?, ?, 91, ?, ?, ?)", `${league}-${week}`, league, week, name, `${day}T17:00:00.000Z`);
    }
  }
});

describe("karta plesu", () => {
  beforeEach(async () => { await tickBall(env(), at("2027-01-08T08:31:00Z")); });

  it("před uzávěrkou řekne, co která volba přinese a koho jde pozvat", async () => {
    await run("INSERT INTO staff_members (id, district, team_id, role, profession, first_name, last_name, age, coaching, medicine, maintenance, judgement, communication, work_rate, charm, weekly_wage, signing_fee, avatar) VALUES ('ek', 'Prachatice', 'a', 'ekonom', 'x', 'Jan', 'Účetní', 40, 20, 20, 20, 20, 20, 20, 20, 1, 1, '{}')");
    const v = await view("a", FRIDAY);
    expect(v).toMatchObject({ stage: "open", gift: 0, guest: null, sponsor: null, tickets: { with_players: 10, alone: 7, skip: 0 }, result: null, king: null, candidates: [] });
    expect(v.gifts).toEqual([{ value: 0, cost: 0 }, { value: 500, cost: 250 }, { value: 1500, cost: 750 }]);
    expect(v.mayor).toBeTruthy();
    expect((await view("a", at("2027-01-15T17:00:00Z"))).stage).toBe("closed");
  });

  it("po plese ukáže peníze, hosta, partu a kandidáty bez vlastního hráče k volbě", async () => {
    await saturday();
    const v = await view("a", SATURDAY);
    expect(v.stage).toBe("voting");
    expect(v.result).toMatchObject({ tickets: 10, ticketIncome: 500, giftCost: 1500, raffleIncome: 900, reputation: 3, guest: { delta: 6 } });
    expect(v.result!.company.length).toBeGreaterThanOrEqual(3);
    expect(v.canVote).toBe(true);
    expect(v.candidates.map((c) => c.own).filter(Boolean)).toHaveLength(1);
    const absent = await view("d", SATURDAY);
    expect(absent.canVote).toBe(false);
    expect(absent.result).toMatchObject({ tickets: 0, company: [], guest: null });
    expect((await view("a", at("2027-01-17T19:00:00Z"))).stage).toBe("counting");
  });

  it("reputaci slíbí tolik, kolik klub opravdu dostane: silnému se zisky krátí", async () => {
    const promised = async (reputation: number) => {
      await run("UPDATE teams SET reputation = ? WHERE id = 'a'", reputation);
      return (await view("a", FRIDAY)).rules.reputation;
    };
    expect([await promised(50), await promised(60), await promised(90), await promised(100)]).toEqual([3, 2, 1, 0]);
    await run("UPDATE teams SET reputation = 90 WHERE id = 'a'");
    await saturday();
    expect((await view("a", SATURDAY)).result!.reputation).toBe(1);
    expect(await all("SELECT reputation FROM teams WHERE id = 'a'")).toEqual([{ reputation: 91 }]);
  });

  it("u krále ukáže reputaci, kterou klub opravdu dostal", async () => {
    await run("UPDATE teams SET reputation = 88 WHERE id IN ('a', 'b', 'c')");
    await saturday();
    await tickBall(env(), at("2027-01-18T08:31:00Z"));
    const [club] = await all<{ king_team_id: string }>("SELECT king_team_id FROM district_events WHERE id = ?", SOUTH);
    const v = await view(club.king_team_id, at("2027-01-18T09:00:00Z"));
    expect(v.king).toMatchObject({ own: true, reputation: 1 });
  });

  it("v pondělí ukáže krále", async () => {
    await saturday();
    await tickBall(env(), at("2027-01-18T08:31:00Z"));
    const v = await view("a", at("2027-01-18T08:40:00Z"));
    expect(v.stage).toBe("over");
    expect(v.king!.name).toContain("Jan Hráč");
    expect(v.canVote).toBe(false);
  });

  it("ples, na který nikdo nepřišel, to řekne", async () => {
    await tickBall(env(), SATURDAY);
    while (queue.length) await handleBallMessage(env(), queue.shift()!, SATURDAY);
    expect(await view("a", SATURDAY)).toMatchObject({ stage: "over", held: false, result: null });
  });
});

describe("odznak v menu", () => {
  it("svítí u pozvánky do uzávěrky a u hlasování do neděle, jinak ne", async () => {
    await tickBall(env(), at("2027-01-08T08:31:00Z"));
    expect(await pendingEventDecisions(t.db, "a", FRIDAY)).toBe(1);
    expect(await pendingEventDecisions(t.db, "a", at("2027-01-15T17:00:00Z"))).toBe(0);
    await answerBall(t.db, { eventId: SOUTH, teamId: "a", choice: "skip", gift: 0, guest: null }, FRIDAY);
    expect(await pendingEventDecisions(t.db, "a", FRIDAY)).toBe(0);
    await saturday();
    expect(await pendingEventDecisions(t.db, "a", SATURDAY)).toBe(1);
    expect(await pendingEventDecisions(t.db, "d", SATURDAY)).toBe(0);
    const other = (await all<{ player_id: string }>("SELECT player_id FROM district_ball_candidates WHERE team_id = 'b'"))[0].player_id;
    await run("INSERT INTO district_ball_votes (event_id, team_id, player_id) VALUES (?, 'a', ?)", SOUTH, other);
    expect(await pendingEventDecisions(t.db, "a", SATURDAY)).toBe(0);
    expect(await pendingEventDecisions(t.db, "b", at("2027-01-17T19:00:00Z"))).toBe(0);
  });
});

describe("hlas z karty a správa", () => {
  const call = (path: string, init: RequestInit = {}, userId = "u-a") => ballRouter.request(path, { ...init, headers: { "Content-Type": "application/json", Authorization: "Bearer x" } },
    { ...(env() as object), SESSION_KV: { get: async () => JSON.stringify({ userId, teamId: null }) } } as never);

  it("hlas uloží jen vlastnímu klubu a jen pro kandidáta", async () => {
    await run("UPDATE teams SET user_id = 'u-' || id");
    await tickBall(env(), at("2027-01-08T08:31:00Z"));
    await saturday();
    await run("UPDATE district_events SET vote_until = '2999-01-01T00:00:00.000Z'");
    const other = (await all<{ player_id: string }>("SELECT player_id FROM district_ball_candidates WHERE team_id = 'b'"))[0].player_id;
    const vote = (teamId: string, playerId: unknown) => call(`/teams/${teamId}/ball/${SOUTH}/vote`, { method: "PUT", body: JSON.stringify({ playerId }) });
    expect((await vote("c", other)).status).toBe(403);
    expect((await vote("a", 5)).status).toBe(400);
    expect((await vote("a", "a-p1")).status).toBe(409);
    expect((await vote("a", other)).status).toBe(200);
    expect(await all("SELECT team_id, player_id FROM district_ball_votes")).toEqual([{ team_id: "a", player_id: other }]);
  });

  it("správce vidí termín, umí ples vypnout a ohlásit na vybraný pátek", async () => {
    expect(await (await call("/admin/ball")).json()).toMatchObject({ enabled: true, plannedDay: "2027-01-15", balls: [] });
    expect((await call("/admin/ball", { method: "PUT", body: JSON.stringify({ enabled: false }) })).status).toBe(200);
    expect(await (await call("/admin/ball")).json()).toMatchObject({ enabled: false });
    expect((await call("/admin/ball/announce", { method: "POST", body: JSON.stringify({ day: "2999-01-02" }) })).status).toBe(400);
    expect((await call("/admin/ball/announce", { method: "POST", body: JSON.stringify({ day: "2026-12-25" }) })).status).toBe(400);
    // Pátek v budoucnu projde i s vypnutým automatem.
    const res = await call("/admin/ball/announce", { method: "POST", body: JSON.stringify({ day: "2999-01-04" }) });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ created: [SOUTH, "ball-s91-prague"], invited: 5 });
    expect((await (await call("/admin/ball")).json() as { balls: unknown[] }).balls).toHaveLength(2);
  });
});
