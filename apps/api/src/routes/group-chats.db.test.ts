/** Chaty trenérů: kdo z okresu vidí společný chat a kdo do něj smí psát. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { Bindings } from "../index";
import { clearDistrictDb, createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";
import { deleteLeague } from "../league/delete-league";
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
  await db.batch(["group_message_reactions", "group_messages", "group_chat_reads", "group_chats"].map((table) => db.prepare(`DELETE FROM ${table}`)));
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

describe("reakce na zprávu", () => {
  type ReactionGroup = { emoji: string; teams: Array<{ id: string; name: string | null; managerName: string | null }> };
  const react = (teamId: string, messageId: string, emoji: unknown, chatId = DISTRICT_CHAT) =>
    request(teamId, `/${encodeURIComponent(chatId)}/messages/${messageId}/reaction`, { emoji });
  /** Co pod zprávou vidí daný klub: smajlík a kdo ho dal. */
  const seenBy = async (teamId: string, messageId: string) => {
    const messages = await (await request(teamId, messagesPath)).json() as Array<{ id: string; reactions: ReactionGroup[] }>;
    return messages.find((m) => m.id === messageId)!.reactions.map((r) => [r.emoji, r.teams.map((t) => t.id)]);
  };
  const write = async (teamId: string, body: string) =>
    (await (await request(teamId, messagesPath, { body })).json() as { id: string }).id;

  let messageId: string;
  beforeEach(async () => { messageId = await write("top", "Kdo jde na pivo?"); });

  it("vidí ji všichni v chatu i s tím, kdo ji dal; zpráva bez reakcí má prázdný seznam", async () => {
    const quiet = await write("third", "Já ne.");
    expect((await react("third", messageId, "😂")).status).toBe(200);
    expect((await react("fourth", messageId, "😂")).status).toBe(200);
    for (const id of ["top", "third", "fourth"]) {
      expect(await seenBy(id, messageId)).toEqual([["😂", ["third", "fourth"]]]);
      expect(await seenBy(id, quiet)).toEqual([]);
    }
  });

  it("odpověď serveru rovnou nese nové reakce se jménem trenéra a klubu", async () => {
    const res = await react("third", messageId, "👍");
    expect(await res.json()).toEqual({
      reactions: [{ emoji: "👍", teams: [{ id: "third", name: "Klub third", managerName: "Josef Trenérthird" }] }],
    });
  });

  it("klub má na zprávu jen jednu: další ji přepíše, stejná nic nezdvojí a null ji zruší", async () => {
    await react("third", messageId, "👍");
    await react("third", messageId, "👍");
    expect(await seenBy("top", messageId)).toEqual([["👍", ["third"]]]);
    await react("third", messageId, "👎");
    expect(await seenBy("top", messageId)).toEqual([["👎", ["third"]]]);
    expect(await (await react("third", messageId, null)).json()).toEqual({ reactions: [] });
    expect(await seenBy("top", messageId)).toEqual([]);
    expect((await react("third", messageId, null)).status).toBe(200);
  });

  it("jiného smajlíka, text ani prázdné tělo server nevezme", async () => {
    for (const emoji of ["🍺", "ahoj", "", 1, undefined, ["👍"]]) expect((await react("third", messageId, emoji)).status).toBe(400);
    expect(await seenBy("top", messageId)).toEqual([]);
  });

  it("reagovat jde jen v chatu, do kterého klub patří, a jen na zprávu z něj", async () => {
    expect((await react("stranger", messageId, "👍")).status).toBe(404);
    // Přes chat, do kterého smí, se k cizí zprávě nedostane.
    await chatsOf("stranger");
    expect((await react("stranger", messageId, "👍", "global")).status).toBe(404);
    expect((await react("third", "neexistuje", "👍")).status).toBe(404);
    expect(await seenBy("top", messageId)).toEqual([]);
  });

  it("není to nová zpráva: nikomu nepřibude nepřečtená a náhled chatu zůstane", async () => {
    await request("fourth", messagesPath);
    expect((await react("third", messageId, "❤️")).status).toBe(200);
    expect((await chatsOf("fourth")).find((c) => c.id === DISTRICT_CHAT)).toMatchObject({ unreadCount: 0, lastMessageText: "Kdo jde na pivo?" });
    expect((await chatsOf("top")).find((c) => c.id === DISTRICT_CHAT)).toMatchObject({ unreadCount: 0 });
  });

  it("se smazanou ligou zmizí reakce jejích klubů i reakce na jejich zprávy", async () => {
    const fromDeleted = await write("third", "Končíme.");
    await react("third", messageId, "👍");
    await react("fourth", messageId, "👍");
    await react("fourth", fromDeleted, "😢");
    expect(await deleteLeague(db, "l-third", { dryRun: false, expectedHumanTeams: 1 })).toMatchObject({ ok: true });
    expect((await db.prepare("SELECT message_id, team_id FROM group_message_reactions").all()).results)
      .toEqual([{ message_id: messageId, team_id: "fourth" }]);
  });
});
