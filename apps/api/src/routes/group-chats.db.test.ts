/** Chaty trenérů: kdo z okresu vidí společný chat a kdo do něj smí psát. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { Bindings } from "../index";
import { clearDistrictDb, createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";
import { groupChatsRouter } from "./group-chats";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const DISTRICT_CHAT = "district:l-Prachatice";

const app = new Hono<{ Bindings: Bindings }>();
app.route("/api", groupChatsRouter);

let ctx: DistrictTestDb;
let db: D1Database;

beforeAll(async () => { ctx = await createDistrictDb(); db = ctx.db; }, 120_000);
afterAll(async () => { await ctx.dispose(); });

beforeEach(async () => {
  await db.batch(["group_messages", "group_chat_reads", "group_chats"].map((table) => db.prepare(`DELETE FROM ${table}`)));
  await clearDistrictDb(db);
  // Ligy předem: `seedClub` zakládá každou jako přebor a druhý přebor v okrese databáze nepustí.
  for (const [id, level] of [["l-Prachatice", "okresni_prebor"], ["l-third", "okresni_soutez"], ["l-fourth", "iv_trida"]]) {
    await db.prepare("INSERT OR IGNORE INTO leagues (id, season_id, district, name, level) VALUES (?, 's-now', 'Prachatice', ?, ?)")
      .bind(id, `Liga ${id}`, level).run();
  }
  await seedClub(db, { id: "top" });
  await seedClub(db, { id: "third", leagueId: "l-third" });
  await seedClub(db, { id: "fourth", leagueId: "l-fourth" });
  await seedClub(db, { id: "stranger", district: "Strakonice" });
}, 60_000);

const request = (teamId: string, path: string, body?: unknown) => app.request(
  `/api/teams/${teamId}/group-chats${path}`,
  {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", Authorization: "Bearer x" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  },
  { DB: db, SESSION_KV: { get: async () => JSON.stringify({ userId: `u-${teamId}`, teamId: null }) } } as unknown as Bindings,
);
const chatsOf = async (teamId: string) => {
  const res = await request(teamId, "");
  expect(res.status).toBe(200);
  return await res.json() as Array<{ id: string; type: string; title: string; unreadCount: number; lastMessageText: string | null }>;
};
const messagesPath = `/${encodeURIComponent(DISTRICT_CHAT)}/messages`;

describe("chat celého okresu", () => {
  it("mají ho trenéři ze všech soutěží okresu a je to jeden a týž chat", async () => {
    for (const id of ["top", "third", "fourth"]) {
      const chats = await chatsOf(id);
      expect(chats.map((c) => c.type).sort()).toEqual(["district_group", "global_group", "league_group"]);
      expect(chats.find((c) => c.type === "district_group")).toMatchObject({ id: DISTRICT_CHAT, title: "Okres Prachatice" });
    }
  });

  it("zprávu z přeboru si přečte trenér ze III. i IV. třídy", async () => {
    await chatsOf("top");
    expect((await request("top", messagesPath, { body: "Hlasujte v grémiu." })).status).toBe(200);
    for (const id of ["third", "fourth"]) {
      expect((await chatsOf(id)).find((c) => c.id === DISTRICT_CHAT)).toMatchObject({ unreadCount: 1, lastMessageText: "Hlasujte v grémiu." });
      const messages = await (await request(id, messagesPath)).json() as Array<{ body: string; senderTeamId: string }>;
      expect(messages.map((m) => [m.senderTeamId, m.body])).toEqual([["top", "Hlasujte v grémiu."]]);
      expect((await chatsOf(id)).find((c) => c.id === DISTRICT_CHAT)?.unreadCount).toBe(0);
    }
  });

  it("jde otevřít rovnou, i když seznam chatů ještě nikdo nenačetl", async () => {
    expect((await request("third", messagesPath, { body: "Ahoj." })).status).toBe(200);
  });

  it("trenér z jiného okresu ho nevidí, nepřečte ani do něj nenapíše", async () => {
    await chatsOf("top");
    expect((await chatsOf("stranger")).some((c) => c.id === DISTRICT_CHAT)).toBe(false);
    expect((await request("stranger", messagesPath)).status).toBe(404);
    expect((await request("stranger", messagesPath, { body: "Čau." })).status).toBe(404);
    expect((await request("stranger", `/${encodeURIComponent(DISTRICT_CHAT)}/mark-read`, {})).status).toBe(404);
  });

  it("okres s jedinou soutěží ho nemá, stačí mu chat ligy", async () => {
    expect((await chatsOf("stranger")).map((c) => c.type).sort()).toEqual(["global_group", "league_group"]);
    expect((await request("stranger", `/${encodeURIComponent("district:l-Strakonice")}/messages`)).status).toBe(404);
  });

  it("chat ligy zůstává jen pro ni", async () => {
    await chatsOf("top");
    expect((await request("third", `/${encodeURIComponent("league:l-Prachatice")}/messages`)).status).toBe(404);
  });
});
