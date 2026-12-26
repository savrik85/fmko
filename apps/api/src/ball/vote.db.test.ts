/** Král plesu nad skutečnou databází: nabídka, hlasování do neděle a pondělní vyhlášení. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDistrictDb, createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";

const model = vi.hoisted(() => ({ generateText: vi.fn<(ctx: unknown, prompt: string) => Promise<string | null>>() }));
vi.mock("../lib/ai-provider", async (original) => ({
  ...(await original<typeof import("../lib/ai-provider")>()), generateText: model.generateText, aiContextFromEnv: async () => ({ provider: "gemini" }),
}));
vi.setConfig({ testTimeout: 60_000, hookTimeout: 240_000 });

import { handleDistrictEventReply } from "../events/district-event-db";
import { answerBall } from "./invite";
import { handleBallMessage, type BallMessage } from "./night";
import { tickBall } from "./tick";
import { castVote } from "./vote";

const SOUTH = "ball-s91-south";
const SATURDAY = new Date("2027-01-16T08:31:00Z");
const SUNDAY = new Date("2027-01-17T18:59:00Z");
const SUNDAY_CLOSED = new Date("2027-01-17T19:00:00Z");
const MONDAY = new Date("2027-01-18T08:31:00Z");

let t: DistrictTestDb;
let queue: BallMessage[] = [];
const env = () => ({ DB: t.db, CACHE_KV: { get: async () => null }, MATCH_QUEUE: { send: async (m: BallMessage) => { queue.push(m); } } }) as never;
const run = (sql: string, ...binds: unknown[]) => t.db.prepare(sql).bind(...binds).run();
const one = <T>(sql: string, ...binds: unknown[]) => t.db.prepare(sql).bind(...binds).first<T>();
const all = async <T>(sql: string, ...binds: unknown[]) => (await t.db.prepare(sql).bind(...binds).all<T>()).results;
const candidates = () => all<{ player_id: string; team_id: string; name: string }>("SELECT player_id, team_id, name FROM district_ball_candidates ORDER BY team_id");
const lastSms = async (teamId: string) => (await one<{ body: string; metadata: string | null; ai_thread_active: number; conv_id: string }>(
  "SELECT m.body, m.metadata, c.ai_thread_active, c.id AS conv_id FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.team_id = ? AND c.participant_id = ? ORDER BY m.rowid DESC LIMIT 1", teamId, `de-${SOUTH}`))!;
const optionsOf = (sms: { metadata: string | null }) => ((JSON.parse(sms.metadata ?? "{}") as { options?: Array<{ id: string; label: string }> }).options ?? []).map((o) => o.id);
const votesOf = () => all<{ team_id: string; player_id: string }>("SELECT team_id, player_id FROM district_ball_votes ORDER BY team_id");
const moraleOf = async (id: string) => (await one<{ m: number }>("SELECT json_extract(life_context, '$.morale') AS m FROM players WHERE id = ?", id))!.m;
const reply = (teamId: string, convId: string, text: string, option: string | null, now = SUNDAY) => handleDistrictEventReply(t.db, convId, teamId, text, option, now);
const event = () => one<{ king_player_id: string | null; king_team_id: string | null; king_decided_at: string | null }>("SELECT king_player_id, king_team_id, king_decided_at FROM district_events WHERE id = ?", SOUTH);

async function saturday(coming: string[] = ["a", "b", "c", "st"]): Promise<void> {
  for (const teamId of coming) await answerBall(t.db, { eventId: SOUTH, teamId, choice: "with_players", gift: 0, guest: null }, new Date("2027-01-15T10:00:00Z"));
  await answerBall(t.db, { eventId: SOUTH, teamId: "d", choice: "alone", gift: 0, guest: null }, new Date("2027-01-15T10:00:00Z"));
  await tickBall(env(), SATURDAY);
  while (queue.length) await handleBallMessage(env(), queue.shift()!, SATURDAY);
}

beforeAll(async () => { t = await createDistrictDb(); });
afterAll(async () => { await t.dispose(); });
beforeEach(async () => {
  await clearDistrictDb(t.db);
  queue = [];
  model.generateText.mockReset();
  model.generateText.mockResolvedValue(null);
  for (const id of ["a", "b", "c", "d", "e"]) await seedClub(t.db, { id });
  await seedClub(t.db, { id: "st", district: "Strakonice" });
  for (const league of ["l-Prachatice", "l-Strakonice"]) {
    for (const [week, day, name] of [[20, "2027-01-14", "thursday"], [21, "2027-01-18", "monday"]] as const) {
      await run("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at) VALUES (?, ?, 91, ?, ?, ?)", `${league}-${week}`, league, week, name, `${day}T17:00:00.000Z`);
    }
  }
  await tickBall(env(), new Date("2027-01-08T08:31:00Z"));
});

it("před plesem se hlasovat nedá a výbor řekne proč", async () => {
  expect(await castVote(t.db, { eventId: SOUTH, teamId: "a", playerId: "b-p1" }, new Date("2027-01-14T10:00:00Z")))
    .toEqual({ ok: false, error: "Krále plesu se začne volit až po plese." });
});

describe("nabídka kandidátů", () => {
  it("dostane ji každý trenér, který přišel, bez vlastního hráče", async () => {
    await saturday();
    const all4 = await candidates();
    expect(all4.map((c) => c.team_id)).toEqual(["a", "b", "c", "st"]);
    const mine = await lastSms("a");
    expect(mine.ai_thread_active).toBe(1);
    expect(mine.body).toContain("král plesu");
    expect(mine.body).toContain("do neděle do 20:00");
    expect(optionsOf(mine)).toEqual(all4.filter((c) => c.team_id !== "a").map((c) => `king:${c.player_id}`));
    // Kdo šel sám, kandidáta nemá, ale vybírá ze všech. Kdo nepřišel, nehlasuje.
    expect(optionsOf(await lastSms("d"))).toHaveLength(4);
    expect((await lastSms("e")).body).toContain("nikdo nepřišel");
    expect((await lastSms("e")).ai_thread_active).toBe(0);
  });

  it("s dvěma kandidáty se volí, s jedním ne", async () => {
    await saturday(["a", "b"]);
    expect(await candidates()).toHaveLength(2);
    expect((await event())!.king_decided_at).toBeNull();
  });

  it("jediný kandidát znamená, že se král nevolí a ples tím končí", async () => {
    await answerBall(t.db, { eventId: SOUTH, teamId: "b", choice: "alone", gift: 0, guest: null }, new Date("2027-01-15T10:00:00Z"));
    await saturday(["a"]);
    expect(await candidates()).toHaveLength(0);
    expect(optionsOf(await lastSms("a"))).toHaveLength(0);
    expect((await event())!.king_decided_at).not.toBeNull();
    await tickBall(env(), MONDAY);
    expect(await all("SELECT id FROM news WHERE headline LIKE '%král%' COLLATE NOCASE")).toHaveLength(0);
  });
});

describe("hlasování", () => {
  let list: Array<{ player_id: string; team_id: string; name: string }>;
  beforeEach(async () => { await saturday(); list = await candidates(); });
  const of = (teamId: string) => list.find((c) => c.team_id === teamId)!;

  it("druhý hlas přepíše první, vlastní ani podvržený neprojde", async () => {
    expect(await castVote(t.db, { eventId: SOUTH, teamId: "a", playerId: of("b").player_id }, SUNDAY)).toMatchObject({ ok: true });
    expect(await castVote(t.db, { eventId: SOUTH, teamId: "a", playerId: of("c").player_id }, SUNDAY)).toMatchObject({ ok: true });
    expect(await castVote(t.db, { eventId: SOUTH, teamId: "a", playerId: of("a").player_id }, SUNDAY)).toMatchObject({ ok: false });
    expect(await castVote(t.db, { eventId: SOUTH, teamId: "a", playerId: "e-p1" }, SUNDAY)).toMatchObject({ ok: false });
    expect(await castVote(t.db, { eventId: SOUTH, teamId: "e", playerId: of("b").player_id }, SUNDAY)).toMatchObject({ ok: false });
    expect(await votesOf()).toEqual([{ team_id: "a", player_id: of("c").player_id }]);
  });

  it("v neděli ve 20:00 je konec", async () => {
    expect(await castVote(t.db, { eventId: SOUTH, teamId: "a", playerId: of("b").player_id }, SUNDAY_CLOSED)).toMatchObject({ ok: false, error: expect.stringContaining("skončilo") });
    expect(await votesOf()).toHaveLength(0);
  });

  it("v SMS stačí tlačítko nebo příjmení i ve 4. pádě, jinak se výbor zeptá znovu", async () => {
    await run("UPDATE district_ball_candidates SET name = 'Karel Dvořák' WHERE team_id = 'b'");
    const { conv_id } = await lastSms("a");
    await reply("a", conv_id, "a co já vím", null);
    expect(await votesOf()).toHaveLength(0);
    expect(optionsOf(await lastSms("a"))).toHaveLength(3);
    await reply("a", conv_id, "hlasuju pro dvořáka!", null);
    expect(await votesOf()).toEqual([{ team_id: "a", player_id: of("b").player_id }]);
    expect((await lastSms("a")).body).toContain("Karel Dvořák");
    await reply("a", conv_id, "", `king:${of("c").player_id}`);
    expect(await votesOf()).toEqual([{ team_id: "a", player_id: of("c").player_id }]);
    await reply("a", conv_id, "", `king:${of("st").player_id}`, SUNDAY_CLOSED);
    expect((await lastSms("a")).body).toContain("skončilo");
    // Hlas nesmí omylem přepsat volbu účasti.
    expect((await one<{ choice: string }>("SELECT choice FROM district_event_teams WHERE team_id = 'a'"))!.choice).toBe("with_players");
  });
});

describe("vyhlášení v pondělí", () => {
  it("vyhraje nejvíc hlasů: nálada, reputace, článek a zpráva právě jednou", async () => {
    await saturday();
    const king = (await candidates()).find((c) => c.team_id === "st")!;
    for (const teamId of ["a", "b"]) await castVote(t.db, { eventId: SOUTH, teamId, playerId: king.player_id }, SUNDAY);
    const before = await moraleOf(king.player_id);
    await tickBall(env(), SUNDAY_CLOSED);
    expect((await event())!.king_player_id).toBeNull();

    await tickBall(env(), MONDAY);
    await tickBall(env(), new Date("2027-01-18T09:31:00Z"));
    expect(await event()).toMatchObject({ king_player_id: king.player_id, king_team_id: "st" });
    expect(await moraleOf(king.player_id)).toBe(before + 10);
    expect(await all("SELECT delta FROM reputation_log WHERE team_id = 'st' ORDER BY id")).toEqual([{ delta: 3 }, { delta: 3 }]);
    const news = await all<{ league_id: string; headline: string; body: string }>("SELECT league_id, headline, body FROM news WHERE headline LIKE '%Králem%' ORDER BY league_id");
    expect(news.map((n) => n.league_id)).toEqual(["l-Prachatice", "l-Strakonice"]);
    expect(news[0].headline).toContain(king.name);
    expect((await lastSms("st")).body).toContain(king.name);
    expect((await lastSms("a")).body).toContain(king.name);
    expect((await lastSms("a")).ai_thread_active).toBe(0);
  });

  it("běh utnutý hned po korunovaci dopíše reputaci a zprávy, náladu nepřidá podruhé", async () => {
    await saturday();
    const king = (await candidates())[0];
    await castVote(t.db, { eventId: SOUTH, teamId: "b", playerId: king.player_id }, SUNDAY);
    const before = await moraleOf(king.player_id);
    await run("CREATE TRIGGER broken BEFORE INSERT ON reputation_log BEGIN SELECT RAISE(ABORT, 'výpadek'); END");
    try { await tickBall(env(), MONDAY); } finally { await run("DROP TRIGGER broken"); }
    expect((await event())!.king_decided_at).toBeNull();
    await tickBall(env(), new Date("2027-01-18T09:31:00Z"));
    expect((await event())!.king_decided_at).not.toBeNull();
    expect(await moraleOf(king.player_id)).toBe(before + 10);
    expect(await all("SELECT delta FROM reputation_log WHERE team_id = ?", king.team_id)).toHaveLength(2);
    expect((await lastSms("d")).body).toContain(king.name);
  });

  it("bez hlasů vybere výbor a prodaný nebo smazaný hráč nic neshodí", async () => {
    await saturday();
    await run("UPDATE players SET team_id = 'e'");
    await tickBall(env(), MONDAY);
    const crowned = (await event())!;
    expect(crowned.king_player_id).not.toBeNull();
    // Reputaci má klub, se kterým na ples přišel.
    expect(crowned.king_team_id).toBe((await candidates()).find((c) => c.player_id === crowned.king_player_id)!.team_id);
    expect((await one<{ body: string }>("SELECT body FROM news WHERE headline LIKE '%Králem%'"))!.body).toContain("výbor");
  });
});
