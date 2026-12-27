/** O zlatého kapra nad skutečnou databází: platby jen jednou, přihlášky a náhradníci, příhody, kapr a vztahy čtveřic. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { budgetOf, createTransferTestDb, insertTestPlayer, type TransferTestDb } from "../test-support/transfer-db";

const fx = vi.hoisted(() => ({ model: vi.fn() }));
vi.mock("../ai-coach/llm", () => ({ callCoachModel: fx.model }));
vi.mock("../community/notifications", () => ({ createNotification: async () => undefined }));
vi.mock("../lib/match-look", async (original) => ({ ...(await original<typeof import("../lib/match-look")>()), loadMatchLook: async () => ({ home_kit: null, away_kit: null }) }));
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

import { planAiMatches, readAiPlan, type AiPlan } from "./ai-plans";
import { answerInvitation, classifyInviteReply, decideAiEntries, drawCarp, sendInvitations } from "./entries";
import { decideFate, nameCarp, pairsFromFours, pickAwards, settleMatch } from "./finish";
import { createIncident, decideIncident, INCIDENTS, loadIncident, resolveOverdue } from "./incidents";
import type { HallPlayer, HallTeam } from "./engine";
import { finishMatch, isPlayingNow, kickOff, loadCarpMatches, loadSquad, nightOf, NO_DAY, resolveRoster, saveRoster, type StoredSetup } from "./play";
import { swapClub } from "./swap";
import { tickCarp } from "./tick";
import { carpStats, playerCarps } from "./stats";
import { matchDetail } from "./view";
import { latestCarp, loadEntrants, payFee, payOnce, type CarpMatchRow, type CarpRow } from "./store";
import { SCALE_PRIZE } from "./prizes";

const DAY = "2026-12-27";
const NOON = new Date("2026-12-27T11:00:00.000Z");

describe("O zlatého kapra (databáze)", () => {
  let t: TransferTestDb;
  const run = (sql: string, ...binds: unknown[]) => t.db.prepare(sql).bind(...binds).run();
  const one = <T>(sql: string, ...binds: unknown[]) => t.db.prepare(sql).bind(...binds).first<T>();
  const carp = async () => (await latestCarp(t.db)) as CarpRow;

  beforeAll(async () => {
    t = await createTransferTestDb();
    const migration = ["0349_golden_carp", "0350_golden_carp_evening_roster"].map((file) => readFileSync(new URL(`../../migrations/${file}.sql`, import.meta.url), "utf8")).join("\n").replace(/--.*$/gm, "");
    for (const part of migration.split(";").map((s) => s.trim()).filter(Boolean)) await run(part);
    for (const sql of [
      "ALTER TABLE leagues ADD COLUMN waiting INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE injuries ADD COLUMN team_id TEXT", "ALTER TABLE injuries ADD COLUMN type TEXT", "ALTER TABLE injuries ADD COLUMN description TEXT", "ALTER TABLE injuries ADD COLUMN severity TEXT", "ALTER TABLE injuries ADD COLUMN days_total INTEGER", "ALTER TABLE injuries ADD COLUMN match_id TEXT",
      "ALTER TABLE conversations ADD COLUMN participant_id TEXT", "ALTER TABLE conversations ADD COLUMN ai_thread_active INTEGER",
      "ALTER TABLE teams ADD COLUMN trophies TEXT", "ALTER TABLE teams ADD COLUMN captain_id TEXT",
      "CREATE TABLE seasonal_events (id TEXT PRIMARY KEY, team_id TEXT, type TEXT, season TEXT, status TEXT, chosen_choice_id TEXT)",
      "CREATE TABLE IF NOT EXISTS staff_members (id TEXT PRIMARY KEY, team_id TEXT, role TEXT, first_name TEXT, last_name TEXT, gender TEXT, judgement INTEGER, communication INTEGER)",
      "CREATE TABLE fans (team_id TEXT PRIMARY KEY, satisfaction INTEGER NOT NULL)",
      "CREATE TABLE team_mascots (id TEXT PRIMARY KEY, team_id TEXT, name TEXT, animal TEXT, style TEXT, story TEXT, image_url TEXT, is_selected INTEGER DEFAULT 0)",
    ]) await run(sql);
  });
  afterAll(async () => { await t.dispose(); });
  beforeEach(async () => {
    vi.clearAllMocks();
    await t.reset();
    for (const table of ["golden_carp_matches", "golden_carp_incidents", "golden_carp_players", "golden_carp_scouts", "golden_carp_awards", "golden_carp_entries", "golden_carps", "seasonal_events", "fans", "team_mascots"]) await run(`DELETE FROM ${table}`);
    await run("INSERT INTO golden_carps (id, year, season_number, invite_at, deadline_at, first_day, entry_fee) VALUES ('carp-2026', 2026, 3, '2026-12-25T08:00:00.000Z', '2026-12-26T19:00:00.000Z', ?, 1000)", DAY);
  });

  it("stejná platba projde jen jednou, i když o ni usilují dva běhy naráz", async () => {
    const before = await budgetOf(t.db, "buyer-a");
    const done = await Promise.all([1, 2, 3].map(() => payOnce(t.db, "buyer-a", "carp_fee", -1000, "startovné", "carp-2026-fee", DAY)));
    expect(done.filter(Boolean)).toHaveLength(1);
    expect(await budgetOf(t.db, "buyer-a")).toBe(before - 1000);
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM transactions WHERE reference_id = 'carp-2026-fee'"))!.n).toBe(1);
  });

  it("pozvánka přijde každému lidskému áčku jednou a zavře starou vánoční událost", async () => {
    await run("INSERT INTO seasonal_events VALUES ('e1', 'buyer-a', 'vanocni_turnaj', '3', 'pending', NULL), ('e2', 'buyer-a', 'silvestr', '3', 'pending', NULL)");
    const sent = await sendInvitations(t.env, await carp());
    expect(sent).toBeGreaterThan(0);
    expect(await sendInvitations(t.env, await carp())).toBe(0);
    const entries = await one<{ n: number }>("SELECT COUNT(*) AS n FROM golden_carp_entries");
    const youth = await one<{ n: number }>("SELECT COUNT(*) AS n FROM golden_carp_entries e JOIN teams t ON t.id = e.team_id WHERE t.parent_team_id IS NOT NULL");
    expect(entries!.n).toBe(sent);
    expect(youth!.n).toBe(0);
    expect((await one<{ status: string; chosen_choice_id: string }>("SELECT status, chosen_choice_id FROM seasonal_events WHERE id = 'e1'"))).toEqual({ status: "resolved", chosen_choice_id: "replaced" });
    expect((await one<{ status: string }>("SELECT status FROM seasonal_events WHERE id = 'e2'"))!.status).toBe("pending");
  });

  it("pozvánky odejdou prvním krokem po nasazení, i v noci a před termínem uloženým u ročníku", async () => {
    const step = await tickCarp(t.env, new Date("2026-12-22T23:45:00.000Z"));
    expect(step).toMatchObject({ status: "registration", nextAt: "2026-12-26T19:00:00.000Z" });
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM golden_carp_entries WHERE conv_id IS NOT NULL"))!.n).toBeGreaterThan(0);
  });

  it("přihláška jde zrušit a přihlásí se i klub, který na startovné nemá", async () => {
    await sendInvitations(t.env, await carp());
    const entry = async () => (await one<{ conv_id: string; team_id: string; status: string }>("SELECT conv_id, team_id, status FROM golden_carp_entries WHERE team_id = 'buyer-a'"))!;
    await answerInvitation(t.db, await carp(), await entry(), "jasně, jedeme", null);
    expect((await entry()).status).toBe("registered");
    await answerInvitation(t.db, await carp(), await entry(), "", "decline");
    expect((await entry()).status).toBe("declined");
    await run("UPDATE teams SET budget = 200 WHERE id = 'buyer-a'");
    await answerInvitation(t.db, await carp(), await entry(), "ano", null);
    expect((await entry()).status).toBe("registered");
    const reply = await one<{ body: string }>("SELECT body FROM messages WHERE conversation_id = ? ORDER BY rowid DESC LIMIT 1", (await entry()).conv_id);
    expect(reply!.body).toContain("strhnu ho až z odměny");
    expect(await budgetOf(t.db, "buyer-a")).toBe(200);
  });

  it("po turnaji jde hráče propustit a klub zrušit, tabulky turnaje v tom nebrání", async () => {
    await insertTestPlayer(t.db, { id: "p1", teamId: "third-a" });
    await run("INSERT INTO golden_carp_entries (carp_id, team_id, status) VALUES ('carp-2026', 'third-a', 'registered')");
    await run("INSERT INTO golden_carp_players (carp_id, player_id, team_id, matches, goals) VALUES ('carp-2026', 'p1', 'third-a', 5, 3)");
    await run("DELETE FROM players WHERE id = 'p1'");
    await run("DELETE FROM players WHERE team_id = 'third-a'");
    await run("DELETE FROM teams WHERE id = 'third-a'");
    expect((await one<{ goals: number }>("SELECT goals FROM golden_carp_players WHERE player_id = 'p1'"))!.goals).toBe(3);
  });

  it("volná odpověď: odmítnutí má přednost, nejasná věta nic neznamená", () => {
    expect(["jo, jdem do toho", "Hlásíme se", "počítejte s námi"].map(classifyInviteReply)).toEqual(["register", "register", "register"]);
    expect(["jo, ale letos ne", "nepřihlásíme se", "nepojedeme"].map(classifyInviteReply)).toEqual(["decline", "decline", "decline"]);
    expect(["kolik to stojí?", "nevím", ""].map(classifyInviteReply)).toEqual([null, null, null]);
  });

  it("los: hraje nejvýš 32 lidských klubů podle pořadí přihlášky, zbytek dostane zprávu a neplatí", async () => {
    await run("UPDATE golden_carps SET status = 'registration'");
    for (let i = 0; i < 34; i++) {
      const id = `club-${String(i).padStart(2, "0")}`;
      await run("INSERT INTO teams (id, user_id, team_type, name, budget, game_date, league_id, village_id) VALUES (?, ?, 'senior', ?, 5000, ?, 'league-a', 'village')", id, `user-${i}`, `Klub ${i}`, `${DAY}T00:00:00.000Z`);
      await run("INSERT INTO conversations (id, team_id, type, title) VALUES (?, ?, 'system', 'Správce haly')", `conv-${i}`, id);
      await run("INSERT INTO golden_carp_entries (carp_id, team_id, conv_id, status, answered_at) VALUES ('carp-2026', ?, ?, 'registered', ?)", id, `conv-${i}`, `2026-12-25T09:${String(i).padStart(2, "0")}:00.000Z`);
    }
    await run("UPDATE teams SET budget = -866 WHERE id = 'club-01'");
    await run("UPDATE teams SET budget = 1000 WHERE id = 'club-02'");
    expect(await drawCarp(t.env, await carp(), new Date("2026-12-26T19:00:01.000Z"))).toBe(32);
    expect(await drawCarp(t.env, await carp(), new Date("2026-12-26T19:00:02.000Z"))).toBe(0);
    const playing = (await loadEntrants(t.db, "carp-2026")).filter((e) => e.group_code);
    expect(playing.map((e) => e.team_id)).not.toContain("club-32");
    expect(playing.map((e) => e.team_id)).not.toContain("club-33");
    expect(await budgetOf(t.db, "club-00")).toBe(4000);
    expect(await budgetOf(t.db, "club-33")).toBe(5000);
    expect([await budgetOf(t.db, "club-01"), await budgetOf(t.db, "club-02")]).toEqual([-866, 0]);
    const drawText = async (conv: string) => (await one<{ body: string }>("SELECT body FROM messages WHERE conversation_id = ?", conv))!.body;
    expect(await drawText("conv-1")).toContain("Startovné vám strhnu až z odměny.");
    expect(await drawText("conv-2")).toContain("Startovné jsem strhl.");
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM golden_carp_matches"))!.n).toBe(96);
    const perDay = await t.db.prepare("SELECT COUNT(*) AS n FROM golden_carp_matches WHERE home_team_id = 'club-00' OR away_team_id = 'club-00' GROUP BY play_day").all<{ n: number }>();
    expect(perDay.results.map((r) => r.n)).toEqual([2, 2, 2]);
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM messages WHERE conversation_id = 'conv-33'"))!.n).toBe(1);
  });

  it("AI klub se rozhodne přes model, podruhé se ho nikdo neptá a bez peněz nejede", async () => {
    await run("UPDATE golden_carps SET status = 'registration'");
    const add = (id: string, budget: number) => run("INSERT INTO teams (id, user_id, team_type, name, budget, league_id, village_id) VALUES (?, 'ai', 'senior', ?, ?, 'league-a', 'village')", id, id, budget);
    await add("ai-yes", 9000); await add("ai-poor", 500); await add("ai-broken", 9000);
    fx.model.mockImplementation(async (_env: unknown, req: { user: string }) => (req.user.includes("ai-broken") ? { json: null, error: "timeout" } : { json: { join: true } }));
    await decideAiEntries(t.env, await carp());
    const status = async (id: string) => (await one<{ status: string }>("SELECT status FROM golden_carp_entries WHERE team_id = ?", id))?.status;
    expect([await status("ai-yes"), await status("ai-poor"), await status("ai-broken")]).toEqual(["registered", "declined", "registered"]);
    expect(fx.model).toHaveBeenCalledTimes(2);
    await decideAiEntries(t.env, await carp());
    expect(fx.model).toHaveBeenCalledTimes(2);
  });

  describe("výměna klubu po losu", () => {
    const EVE = new Date("2026-12-26T20:30:00.000Z");
    /** 31 klubů s trenérem a jeden bez trenéra (ai-club) po losu; late-club se zaregistroval až po pozvánkách. */
    const drawn = async () => {
      await run("UPDATE golden_carps SET status = 'registration'");
      const add = (id: string, user: string) => run("INSERT INTO teams (id, user_id, team_type, name, budget, game_date, league_id, village_id) VALUES (?, ?, 'senior', ?, 5000, ?, 'league-a', 'village')", id, user, `Klub ${id}`, `${DAY}T00:00:00.000Z`);
      for (let i = 0; i < 31; i++) {
        const id = `club-${String(i).padStart(2, "0")}`;
        await add(id, `user-${i}`);
        await run("INSERT INTO conversations (id, team_id, type, title) VALUES (?, ?, 'system', 'Správce haly')", `conv-${id}`, id);
        await run("INSERT INTO golden_carp_entries (carp_id, team_id, conv_id, status, answered_at) VALUES ('carp-2026', ?, ?, 'registered', '2026-12-25T09:00:00.000Z')", id, `conv-${id}`);
      }
      await add("ai-club", "ai");
      await run("INSERT INTO golden_carp_entries (carp_id, team_id, status, answered_at) VALUES ('carp-2026', 'ai-club', 'registered', '2026-12-25T09:00:00.000Z')");
      await add("late-club", "user-late");
      expect(await drawCarp(t.env, await carp(), new Date("2026-12-26T19:00:01.000Z"))).toBe(32);
    };
    const matchesOf = async (id: string) => (await t.db.prepare("SELECT id FROM golden_carp_matches WHERE home_team_id = ? OR away_team_id = ? ORDER BY id").bind(id, id).all<{ id: string }>()).results.map((m) => m.id);

    it("nový klub převezme skupinu, zápasy i startovné a dozví se, s kým hraje", async () => {
      await drawn();
      const before = await matchesOf("ai-club");
      const group = (await one<{ group_code: string }>("SELECT group_code FROM golden_carp_entries WHERE team_id = 'ai-club'"))!.group_code;
      const result = await swapClub(t.env, "ai-club", "late-club", EVE);
      expect(result).toMatchObject({ ok: true, group, feePaid: true });
      expect(before).toHaveLength(6);
      expect(await matchesOf("late-club")).toEqual(before);
      expect(await matchesOf("ai-club")).toEqual([]);
      const field = (await loadEntrants(t.db, "carp-2026")).filter((e) => e.group_code);
      expect(field).toHaveLength(32);
      expect(field.map((e) => e.team_id)).not.toContain("ai-club");
      expect([await budgetOf(t.db, "late-club"), await budgetOf(t.db, "ai-club")]).toEqual([4000, 5000]);
      const sms = (await t.db.prepare("SELECT m.body FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.team_id = 'late-club' ORDER BY m.rowid").all<{ body: string }>()).results.map((m) => m.body);
      expect(sms).toHaveLength(2);
      expect(sms[0]).toContain("uvolnilo místo");
      if (!result.ok) throw new Error(result.error);
      const rivals = result.matches.slice(0, 2).map((m) => (m.home === "Klub late-club" ? m.away : m.home));
      expect(sms[1]).toContain(`Zítra ve 12:00 je to ${rivals[0]}, v 18:00 ${rivals[1]}. Startovné jsem strhl.`);
      const told = (await t.db.prepare("SELECT t.name, m.body FROM messages m JOIN conversations c ON c.id = m.conversation_id JOIN teams t ON t.id = c.team_id WHERE m.body LIKE 'Změna v programu%'").all<{ name: string; body: string }>()).results;
      expect(told.map((m) => m.name).sort()).toEqual([...rivals].sort());
      expect(told.find((m) => m.name === rivals[1])!.body).toContain("Klub ai-club nepřijede a místo něj hraje Klub late-club. Zítra v 18:00 tedy");
    });

    it("podruhé, za klub s trenérem, po odmítnutí ani po výkopu výměna neprojde a nic nezmění", async () => {
      await drawn();
      const state = async () => JSON.stringify([await matchesOf("ai-club"), await matchesOf("late-club"), await budgetOf(t.db, "ai-club"), await budgetOf(t.db, "late-club")]);
      const before = await state();
      expect(await swapClub(t.env, "club-00", "late-club", EVE)).toMatchObject({ ok: false });
      expect(await swapClub(t.env, "ai-club", "club-00", EVE)).toMatchObject({ ok: false });
      expect(await swapClub(t.env, "ai-club", "late-club", NOON)).toMatchObject({ ok: false });
      await run("INSERT INTO golden_carp_entries (carp_id, team_id, status) VALUES ('carp-2026', 'late-club', 'declined')");
      expect(await swapClub(t.env, "ai-club", "late-club", EVE)).toEqual({ ok: false, error: "Trenér pozvánku odmítl." });
      expect(await state()).toBe(before);
      await run("DELETE FROM golden_carp_entries WHERE team_id = 'late-club'");
      expect(await swapClub(t.env, "ai-club", "late-club", EVE)).toMatchObject({ ok: true });
      expect(await swapClub(t.env, "ai-club", "late-club", EVE)).toMatchObject({ ok: false });
      expect([await budgetOf(t.db, "late-club"), await budgetOf(t.db, "ai-club")]).toEqual([4000, 5000]);
    });

    it("po výměně se hrací den odehraje a nový klub v něm má oba zápasy", async () => {
      await drawn();
      for (const { id } of (await t.db.prepare("SELECT id FROM teams WHERE id LIKE 'club-%' OR id IN ('ai-club', 'late-club')").all<{ id: string }>()).results) {
        await insertTestPlayer(t.db, { id: `${id}-gk`, teamId: id, position: "GK" });
        for (let i = 0; i < 13; i++) await insertTestPlayer(t.db, { id: `${id}-${i}`, teamId: id });
      }
      expect(await swapClub(t.env, "ai-club", "late-club", EVE)).toMatchObject({ ok: true });
      fx.model.mockResolvedValue({ json: null, error: "timeout" });
      await tickCarp(t.env, new Date("2026-12-27T17:00:01.000Z"));
      const played = await one<{ n: number }>("SELECT COUNT(*) AS n FROM golden_carp_matches WHERE play_day = ? AND status = 'done' AND 'late-club' IN (home_team_id, away_team_id)", DAY);
      expect(played!.n).toBe(2);
      expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM golden_carp_matches WHERE play_day = ? AND status = 'done'", DAY))!.n).toBe(32);
    }, 60_000);
  });

  it("příhodu rozhodne trenér jednou, bez odpovědi ji po uzávěrce vezme kapitán", async () => {
    await sendInvitations(t.env, await carp());
    await insertTestPlayer(t.db, { id: "p1", teamId: "buyer-a" });
    const add = (id: string, team: string) => run(
      "INSERT INTO golden_carp_incidents (id, carp_id, team_id, play_day, kind, player_id, answer_until) VALUES (?, 'carp-2026', ?, ?, 'mulled_wine', 'p1', '2026-12-27T16:30:00.000Z')", id, team, DAY);
    await add("i1", "buyer-a"); await add("i2", "third-a");
    const choice = INCIDENTS.mulled_wine.options[0].id;
    const row = (await loadIncident(t.db, "i1"))!;
    expect(await decideIncident(t.db, await carp(), row, choice, "coach", NOON)).toBeTruthy();
    expect(await decideIncident(t.db, await carp(), (await loadIncident(t.db, "i1"))!, INCIDENTS.mulled_wine.options[1].id, "coach", NOON)).toBeNull();
    expect((await loadIncident(t.db, "i1"))!.choice).toBe(choice);
    expect(await resolveOverdue(t.db, await carp(), NOON)).toBe(0);
    expect(await resolveOverdue(t.db, await carp(), new Date("2026-12-27T16:31:00.000Z"))).toBe(1);
    expect((await one<{ chosen_by: string }>("SELECT chosen_by FROM golden_carp_incidents WHERE id = 'i2'"))!.chosen_by).toBe("captain");
  });

  it("příhoda přijde jednou a na odpověď je noc i dopoledne, na Silvestra až do večera", async () => {
    await sendInvitations(t.env, await carp());
    await insertTestPlayer(t.db, { id: "gk", teamId: "buyer-a", position: "GK" });
    for (let i = 0; i < 14; i++) await insertTestPlayer(t.db, { id: `f${i}`, teamId: "buyer-a" });
    await run("UPDATE golden_carp_entries SET status = 'registered' WHERE team_id = 'buyer-a'");
    const entry = (await loadEntrants(t.db, "carp-2026")).find((e) => e.team_id === "buyer-a")!;
    const until = async (day: string) => (await one<{ kind: string; answer_until: string }>("SELECT kind, answer_until FROM golden_carp_incidents WHERE play_day = ?", day));
    // Tombola (4. hrací den) přijde vždycky, ostatní dny jen někdy.
    expect(await createIncident(t.db, await carp(), entry, "2026-12-30", 3)).toBe(true);
    expect(await createIncident(t.db, await carp(), entry, "2026-12-30", 3)).toBe(false);
    expect(await until("2026-12-30")).toEqual({ kind: "raffle", answer_until: "2026-12-30T10:30:00.000Z" });
    expect(await createIncident(t.db, await carp(), entry, "2026-12-31", -1)).toBe(true);
    expect(await until("2026-12-31")).toEqual({ kind: "new_year_eve", answer_until: "2026-12-31T16:30:00.000Z" });
    const texts = (await t.db.prepare("SELECT body FROM messages WHERE conversation_id = ? ORDER BY rowid DESC LIMIT 2").bind(entry.conv_id).all<{ body: string }>()).results.map((m) => m.body);
    expect(texts[1]).toContain("Dejte vědět zítra do 11:30.");
    expect(texts[0]).toContain("Dejte vědět zítra do 17:30.");
  });

  it("o kaprovi rozhodne jen vítěz a jen jednou, kapr z vany je maskot na webu", async () => {
    await run("INSERT INTO fans VALUES ('buyer-a', 50)");
    await run("UPDATE golden_carps SET status = 'finished', winner_team_id = 'buyer-a'");
    await decideFate(t.db, await carp(), "third-a", "dinner");
    expect((await carp()).carp_fate).toBeNull();
    await decideFate(t.db, await carp(), "buyer-a", "bathtub");
    await decideFate(t.db, await carp(), "buyer-a", "dinner");
    expect((await carp()).carp_fate).toBe("bathtub");
    expect(await nameCarp(t.db, await carp(), "X")).toContain("nevejde");
    const unnamed = await carp();
    await nameCarp(t.db, unnamed, "Pan Šupina");
    expect(await nameCarp(t.db, unnamed, "Karel")).toContain("Už se jmenuje Pan Šupina");
    expect(await one("SELECT name, animal, is_selected FROM team_mascots WHERE team_id = 'buyer-a'")).toEqual({ name: "Pan Šupina", animal: "carp", is_selected: 1 });
  });

  it("vyřazený dostane odměnu hned a jen jednou, postupující ještě nic", async () => {
    for (const team of ["buyer-a", "seller-a"]) await run("INSERT INTO golden_carp_entries (carp_id, team_id, status) VALUES ('carp-2026', ?, 'registered')", team);
    for (const team of ["buyer-a", "seller-a"]) expect(await payFee(t.db, await carp(), team, DAY, "account")).toBe(true);
    const before = { a: await budgetOf(t.db, "buyer-a"), b: await budgetOf(t.db, "seller-a") };
    const quarter = { id: "m1", bracket: "carp", stage: "qf", bracket_pos: 0, home_team_id: "buyer-a", away_team_id: "seller-a", winner_team_id: "buyer-a", play_day: "2026-12-30" } as CarpMatchRow;
    await settleMatch(t.db, await carp(), quarter);
    await settleMatch(t.db, await carp(), quarter);
    expect(await budgetOf(t.db, "seller-a")).toBe(before.b + 8000);
    expect(await budgetOf(t.db, "buyer-a")).toBe(before.a);
    expect(await one("SELECT final_place FROM golden_carp_entries WHERE team_id = 'seller-a'")).toEqual({ final_place: "qf" });
    expect(await one("SELECT final_place FROM golden_carp_entries WHERE team_id = 'buyer-a'")).toEqual({ final_place: null });
  });

  it("kdo na startovné neměl, tomu se strhne z odměny, a to jen jednou", async () => {
    for (const team of ["buyer-a", "seller-a"]) await run("INSERT INTO golden_carp_entries (carp_id, team_id, status) VALUES ('carp-2026', ?, 'registered')", team);
    await run("UPDATE teams SET budget = -866 WHERE id = 'seller-a'");
    expect(await payFee(t.db, await carp(), "seller-a", DAY, "account")).toBe(false);
    expect(await budgetOf(t.db, "seller-a")).toBe(-866);
    const last = { id: "m3", bracket: "salad", stage: "r16", bracket_pos: 0, home_team_id: "buyer-a", away_team_id: "seller-a", winner_team_id: "buyer-a", play_day: "2026-12-30" } as CarpMatchRow;
    await settleMatch(t.db, await carp(), last);
    await settleMatch(t.db, await carp(), last);
    expect(await budgetOf(t.db, "seller-a")).toBe(-866 + 2000 - 1000);
    expect(await payFee(t.db, await carp(), "seller-a", DAY, "account")).toBe(true);
  });

  it("poražený z osmifinále dostane odměnu hned a šupina k ní přidá odměnu vítězi", async () => {
    for (const team of ["buyer-a", "seller-a"]) await run("INSERT INTO golden_carp_entries (carp_id, team_id, status) VALUES ('carp-2026', ?, 'registered')", team);
    const before = { a: await budgetOf(t.db, "buyer-a"), b: await budgetOf(t.db, "seller-a") };
    const scale = { id: "m2", bracket: "carp", stage: "scale", bracket_pos: 0, home_team_id: "buyer-a", away_team_id: "seller-a", winner_team_id: "buyer-a", play_day: "2026-12-30" } as CarpMatchRow;
    await settleMatch(t.db, await carp(), scale);
    await settleMatch(t.db, await carp(), scale);
    expect(await budgetOf(t.db, "buyer-a")).toBe(before.a + SCALE_PRIZE);
    expect(await budgetOf(t.db, "seller-a")).toBe(before.b);
    expect(await one("SELECT final_place FROM golden_carp_entries WHERE team_id = 'seller-a'")).toEqual({ final_place: null });
  });

  it("záznam je celý až po odehrání, každý klub má vlastní „viděno“ a během zápasů je nastavení zamčené", async () => {
    for (const team of ["buyer-a", "seller"]) await run("INSERT INTO golden_carp_entries (carp_id, team_id, status) VALUES ('carp-2026', ?, 'registered')", team);
    const player = (id: string): HallPlayer => ({ id, name: `Hráč ${id}`, hall: 55, finishing: 50, passing: 50, technique: 50, speed: 45, strength: 45, stamina: 50, workRate: 50, discipline: 50, injuryProneness: 50, legs: 100 });
    const side = (teamId: string): HallTeam => ({
      teamId, keeper: player(`${teamId}-gk`), fours: [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12]].map((ns) => ns.map((n) => player(`${teamId}-${n}`))) as HallTeam["fours"], bench: [],
      plan: { style: "passing", share: 33, timeoutRule: "two_goals", flyingKeeper: true }, captainLeadership: 40,
    });
    const setup = { matchId: "tie-1", venue: "school_gym", knockout: true, home: side("buyer-a"), away: side("seller") };
    await run(
      `INSERT INTO golden_carp_matches (id, carp_id, bracket, stage, bracket_pos, play_day, kickoff_at, venue, home_team_id, away_team_id, status, setup)
       VALUES ('tie-1', 'carp-2026', 'carp', 'qf', 0, ?, '2026-12-27T17:00:00.000Z', 'school_gym', 'buyer-a', 'seller', 'scheduled', NULL)`, DAY);
    const detail = async (teamId: string) => (await matchDetail(t.db, "tie-1", teamId))!;
    const waiting = await detail("seller");
    expect(waiting).toMatchObject({ side: "away", unseen: false, state: null, show: null, events: [] });
    expect(waiting.match.status).toBe("scheduled");
    const lockedAt = (time: string) => isPlayingNow(t.db, "carp-2026", "seller", new Date(`2026-12-27T${time}Z`));
    expect([await lockedAt("16:59:59"), await lockedAt("17:00:00")]).toEqual([false, true]);

    // Zmrazené týmy ještě nejsou výsledek, stránka o nich mlčí.
    await run("UPDATE golden_carp_matches SET status = 'live', setup = ? WHERE id = 'tie-1'", JSON.stringify(setup));
    expect((await detail("seller")).state).toBeNull();
    await run("UPDATE golden_carp_matches SET status = 'done' WHERE id = 'tie-1'");
    expect(await lockedAt("17:00:00")).toBe(false);
    // Mezi poledním a večerním zápasem se taktika měnit dá.
    await run(
      `INSERT INTO golden_carp_matches (id, carp_id, bracket, stage, bracket_pos, play_day, kickoff_at, venue, home_team_id, away_team_id, status)
       VALUES ('tie-2', 'carp-2026', 'carp', 'sf', 0, ?, '2026-12-27T21:00:00.000Z', 'school_gym', 'seller', 'third-a', 'scheduled')`, DAY);
    expect([await lockedAt("18:00:00"), await lockedAt("21:00:00")]).toEqual([false, true]);
    await run("DELETE FROM golden_carp_matches WHERE id = 'tie-2'");
    const done = await detail("seller");
    expect(done.unseen).toBe(true);
    expect(done.events).toEqual((await detail("seller")).events);
    expect(done.events.map((e) => e.minute)).toEqual([...done.events.map((e) => e.minute)].sort((a, b) => a - b));
    for (const e of done.events) {
      expect(e.spot === null).toBe(e.type !== "miss");
      if (e.type === "save") expect(e.text).toContain(`Střílel Hráč ${e.shooterId}.`);
      if (e.assistId) expect(e.text).toContain(`Přihrával Hráč ${e.assistId}.`);
    }
    await run("UPDATE golden_carp_matches SET away_seen_at = '2026-12-28T08:00:00Z' WHERE id = 'tie-1'");
    expect([(await detail("seller")).unseen, (await detail("buyer-a")).unseen, (await detail("third-a")).unseen]).toEqual([false, true, false]);
  });

  it("statistiky sedí se součty u hráčů i s výsledkem a hráč má turnaj v profilu", async () => {
    expect(await carpStats(t.db)).toBeNull();
    const squad = (teamId: string) => ["gk", ...Array.from({ length: 12 }, (_, i) => String(i + 1))].map((n) => `${teamId}-${n}`);
    for (const team of ["buyer-a", "seller-a"]) {
      await run("INSERT INTO golden_carp_entries (carp_id, team_id, status, group_code) VALUES ('carp-2026', ?, 'registered', 'A')", team);
      for (const id of squad(team)) await insertTestPlayer(t.db, { id, teamId: team });
    }
    const player = (id: string): HallPlayer => ({ id, name: `Hráč ${id}`, hall: 55, finishing: 50, passing: 50, technique: 50, speed: 45, strength: 45, stamina: 50, workRate: 50, discipline: 50, injuryProneness: 0, legs: 90 });
    const side = (teamId: string): HallTeam => {
      const [keeper, ...field] = squad(teamId).map(player);
      return { teamId, keeper, fours: [field.slice(0, 4), field.slice(4, 8), field.slice(8)], bench: [], plan: { style: teamId === "buyer-a" ? "passing" : "counter", share: 33, timeoutRule: "two_goals", flyingKeeper: true }, captainLeadership: 40 };
    };
    for (const [pos, stage] of ["group", "qf"].entries()) {
      const id = `stat-${pos}`;
      await run(
        `INSERT INTO golden_carp_matches (id, carp_id, bracket, stage, bracket_pos, play_day, kickoff_at, venue, home_team_id, away_team_id, status, setup)
         VALUES (?, 'carp-2026', ?, ?, 0, ?, '2026-12-27T11:00:00.000Z', 'culture_house', 'buyer-a', 'seller-a', 'live', ?)`,
        id, stage === "group" ? "group" : "carp", stage, DAY, JSON.stringify({ matchId: id, venue: "culture_house", knockout: stage !== "group", home: side("buyer-a"), away: side("seller-a") }));
      const row = (await loadCarpMatches(t.db, "carp-2026")).find((m) => m.id === id) as CarpMatchRow;
      expect(await finishMatch(t.db, await carp(), row)).toBe(true);
    }

    // Přesnou váhu cizího hráče hra neukazuje, tady ven nesmí taky.
    await run("UPDATE players SET physical = json_set(physical, '$.weight', 97.4) WHERE id = 'buyer-a-1'");
    const stats = (await carpStats(t.db))!;
    expect(stats.players.find((p) => p.id === "buyer-a-1")!.weight).toBe(95);
    const played = await loadCarpMatches(t.db, "carp-2026");
    const goals = played.reduce((sum, m) => sum + (m.home_score ?? 0) + (m.away_score ?? 0), 0);
    const sum = (field: "goals" | "saves" | "shots" | "conceded") => stats.players.reduce((n, p) => n + p[field], 0);
    expect(stats.totals).toMatchObject({ matches: 2, goals });
    expect([sum("goals"), sum("conceded"), stats.goalsByMinute.reduce((a, b) => a + b, 0)]).toEqual([goals, goals, goals]);
    expect([sum("saves"), sum("shots")]).toEqual([stats.totals.saves, stats.totals.shots]);
    expect(stats.teams.map((x) => [x.teamId, x.played, x.playersUsed]).sort()).toEqual([["buyer-a", 2, 13], ["seller-a", 2, 13]]);
    expect(stats.venues).toEqual([{ name: "Kulturák", matches: 2, goals }]);

    // Čísla pod jedním zápasem musí dát dohromady jeho výsledek.
    const detail = (await matchDetail(t.db, "stat-0", "buyer-a"))!;
    expect(detail.state!.home.players.reduce((n, p) => n + p.goals, 0)).toBe(detail.match.homeScore);
    expect(detail.state!.home.players[0]).toMatchObject({ keeper: true, minutes: 20, conceded: detail.match.awayScore });

    const best = [...stats.players].sort((a, b) => b.goals - a.goals)[0];
    await run("INSERT INTO golden_carp_awards (carp_id, award, player_id, team_id, player_name, team_name, value) VALUES ('carp-2026', 'scorer', ?, ?, 'x', 'y', ?)", best.id, best.teamId, best.goals);
    expect(await playerCarps(t.db, best.id)).toEqual([expect.objectContaining({ year: 2026, teamId: best.teamId, matches: 2, goals: best.goals, awards: ["Zlatá šupina"] })]);
    expect(await playerCarps(t.db, "nikdo")).toEqual([]);
  });

  describe("sestava na každý zápas zvlášť", () => {
    const ids = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `s${from + i}`);
    const lineup = (field: string[], keeper = "gk1") => ({ keeper, fours: [field.slice(0, 4), field.slice(4, 8), field.slice(8, 12)] as [string[], string[], string[]], bench: field.slice(12) });
    const entryOf = async () => (await loadEntrants(t.db, "carp-2026")).find((e) => e.team_id === "seller-a")!;
    const legsOf = async (id: string) => (await one<{ legs: number }>("SELECT legs FROM golden_carp_players WHERE player_id = ?", id))?.legs;
    /** Kádr: dva brankáři a 24 hráčů do pole, odehraje se s někým, kdo hráče nemá (kontumace), nebo se dvěma kádry. */
    beforeEach(async () => {
      await run("DELETE FROM players WHERE team_id IN ('seller-a', 'buyer-a')");
      for (const team of ["seller-a", "buyer-a"]) {
        await run("INSERT INTO golden_carp_entries (carp_id, team_id, status, group_code) VALUES ('carp-2026', ?, 'registered', 'A')", team);
        const prefix = team === "seller-a" ? "" : "b-";
        for (const id of ["gk1", "gk2", ...ids(1, 24)]) await insertTestPlayer(t.db, { id: prefix + id, teamId: team, position: id.startsWith("gk") ? "GK" : "MID" });
      }
      for (const [id, pos, at] of [["noon", 0, "2026-12-27T11:00:00.000Z"], ["night", 1, "2026-12-27T17:00:00.000Z"]] as const) {
        await run(`INSERT INTO golden_carp_matches (id, carp_id, bracket, stage, group_code, bracket_pos, play_day, kickoff_at, venue, home_team_id, away_team_id)
                   VALUES (?, 'carp-2026', 'group', 'group', 'A', ?, ?, ?, 'school_gym', 'seller-a', 'buyer-a')`, id, pos, DAY, at);
      }
    });
    const play = async (id: string) => {
      const of = async () => (await loadCarpMatches(t.db, "carp-2026")).find((m) => m.id === id)!;
      await kickOff(t.db, await carp(), await of(), async () => NO_DAY);
      const setup = JSON.parse((await of()).setup!) as StoredSetup;
      await finishMatch(t.db, await carp(), await of());
      return { fours: setup.home.fours.map((four) => four.map((p) => p.id)), keeper: setup.home.keeper.id };
    };

    it("v poledne hraje jedna dvanáctka, večer úplně jiná, a další den jde kádr zase protočit", async () => {
      await saveRoster(t.db, "carp-2026", "seller-a", 1, lineup(ids(1, 14))).run();
      await saveRoster(t.db, "carp-2026", "seller-a", 2, lineup([...ids(13, 24), "s1", "s2"], "gk2")).run();
      expect(await play("noon")).toEqual({ keeper: "gk1", fours: [ids(1, 4), ids(5, 8), ids(9, 12)] });
      const tired = (await legsOf("s5"))!;
      expect(await play("night")).toEqual({ keeper: "gk2", fours: [ids(13, 16), ids(17, 20), ids(21, 24)] });
      // Kdo měl večer volno, tomu síly neubyly; večerní dvanáctka je teď unavenější.
      expect(await legsOf("s5")).toBe(tired);
      expect((await legsOf("s20"))!).toBeLessThan(100);
      // Po odehraném zápase se nic nezamyká.
      await saveRoster(t.db, "carp-2026", "seller-a", 1, lineup([...ids(20, 24), ...ids(1, 9)])).run();
      expect(resolveRoster(await entryOf(), await loadSquad(t.db, "carp-2026", "seller-a"), 1)?.fours[0]).toEqual(ids(20, 23));
    });

    it("bez vlastní večerní sestavy hrají večer titíž; kdo má v poledne volno, odpočine si jako lavička", async () => {
      await saveRoster(t.db, "carp-2026", "seller-a", 1, lineup(ids(1, 14))).run();
      const entry = await entryOf(), squad = await loadSquad(t.db, "carp-2026", "seller-a");
      expect(resolveRoster(entry, squad, 2)).toEqual(resolveRoster(entry, squad, 1));
      for (const id of ["s14", "s20"]) await run("INSERT INTO golden_carp_players (carp_id, player_id, team_id, legs) VALUES ('carp-2026', ?, 'seller-a', 40)", id);
      await play("noon");
      expect(await legsOf("s20")).toBeGreaterThan(40);
      expect(await legsOf("s20")).toBe(await legsOf("s14"));
    });

    it("únava z haly je vidět na kondici v kádru: kdo hrál, tomu klesne, kdo měl volno, tomu ne, a zapíše se jen jednou", async () => {
      const conditionOf = async (id: string) => (await one<{ c: number }>("SELECT json_extract(life_context, '$.condition') AS c FROM players WHERE id = ?", id))!.c;
      const logOf = async (id: string) => (await t.db.prepare("SELECT old_value, new_value, delta, source, description FROM condition_log WHERE player_id = ? ORDER BY id").bind(id).all<{ old_value: number; new_value: number; delta: number; source: string; description: string }>()).results;
      await run("UPDATE players SET life_context = json_set(COALESCE(life_context, '{}'), '$.condition', 100) WHERE team_id IN ('seller-a', 'buyer-a')");
      await run("UPDATE players SET life_context = json_set(life_context, '$.condition', 30) WHERE id = 's6'");
      await saveRoster(t.db, "carp-2026", "seller-a", 1, lineup(ids(1, 14))).run();
      await play("noon");
      const noon = await conditionOf("s2");
      expect(noon).toBeLessThan(95);
      expect(noon).toBe(Math.round((await legsOf("s2"))!));
      expect(await conditionOf("gk1")).toBeLessThan(100);
      expect(await conditionOf("b-gk1")).toBeLessThan(100);
      // Kdo nehrál, neplatí za cizí únavu, a kdo přišel unavený z ligy, tomu turnaj kondici nepřidá.
      expect([await conditionOf("s20"), await conditionOf("gk2")]).toEqual([100, 100]);
      expect(await conditionOf("s6")).toBeLessThanOrEqual(30);
      expect(await logOf("s2")).toEqual([{ old_value: 100, new_value: noon, delta: noon - 100, source: "hall", description: expect.stringMatching(/^Zápas v hale \(\d+:\d+\)$/) }]);
      // Druhé dohrání téhož zápasu nic nestrhne.
      const noonMatch = (await loadCarpMatches(t.db, "carp-2026")).find((m) => m.id === "noon")!;
      expect(await finishMatch(t.db, await carp(), { ...noonMatch, status: "live" })).toBe(false);
      expect(await conditionOf("s2")).toBe(noon);
      // Druhý zápas dne ubere znovu.
      await play("night");
      const night = await conditionOf("s2");
      expect(night).toBeLessThan(noon);
      // Přes noc přidá denní regenerace, ale kondice nepřeskočí nohy, které se zotavily jen zčásti.
      await run("UPDATE players SET life_context = json_set(life_context, '$.condition', 100) WHERE id = 's2'");
      expect(await nightOf(t.db, await carp(), await entryOf(), "2026-12-28", true)).toBe(true);
      const morning = await conditionOf("s2");
      expect(morning).toBeGreaterThan(night);
      expect(morning).toBeLessThan(100);
      expect(morning).toBe(Math.round((await legsOf("s2"))!));
      expect((await logOf("s2")).at(-1)).toMatchObject({ source: "hall", description: "Únava z haly", new_value: morning });
      expect(await nightOf(t.db, await carp(), await entryOf(), "2026-12-28", true)).toBe(false);
      expect(await conditionOf("s20")).toBe(100);
    });

    it("kdo vypadne, toho nahradí i hráč, který měl mít volno; kapitán unavené vystřídá", async () => {
      const entry = { ...(await entryOf()), evening_roster: JSON.stringify(lineup(ids(1, 12))) };
      const squad = (await loadSquad(t.db, "carp-2026", "seller-a")).filter((p) => p.id !== "s3");
      const four = resolveRoster(entry, squad, 2)!.fours[0];
      expect(four).toHaveLength(4);
      expect(ids(13, 24)).toContain(four[3]);
      const spent = (await loadSquad(t.db, "carp-2026", "seller-a")).map((p) => ({ ...p, legs: ids(1, 12).includes(p.id) ? 20 : 100 }));
      expect(resolveRoster(await entryOf(), spent)!.fours.flat().sort()).toEqual(ids(13, 24).sort());
    });

    it("AI klub si na večer vybere přes model jiné hráče než na poledne, bez odpovědi staví kapitán", async () => {
      await run("UPDATE teams SET user_id = 'ai' WHERE id = 'seller-a'");
      fx.model.mockResolvedValue({ json: { first_four: [20, 19, 18, 17], second_four: [16, 15, 14, 13], third_four: [12, 11, 10, 9] } });
      const matches = await loadCarpMatches(t.db, "carp-2026"), entrants = async () => (await loadEntrants(t.db, "carp-2026")).filter((e) => e.team_id === "seller-a");
      await planAiMatches(t.env, await carp(), await entrants(), [matches.find((m) => m.id === "noon")!]);
      const noon = await entryOf();
      expect([noon.keeper_id, noon.evening_roster]).toEqual([expect.stringMatching(/^gk/), null]);
      fx.model.mockResolvedValue({ json: null, error: "timeout" });
      await planAiMatches(t.env, await carp(), await entrants(), [matches.find((m) => m.id === "night")!]);
      const night = JSON.parse((await entryOf()).evening_roster!);
      expect(new Set(night.fours.flat()).size).toBe(12);
      expect(night.fours.flat()).not.toEqual(JSON.parse(noon.first_four!).concat(JSON.parse(noon.second_four!), JSON.parse(noon.third_four!)));
      expect(night.bench.length).toBe(2);
    });
  });

  it("dvojice ze čtveřic: jen kdo spolu odehrál aspoň šest zápasů, nejčastější první", () => {
    const side = (first: string[], second: string[]) => ({ fours: [first.map((id) => ({ id })), second.map((id) => ({ id }))] });
    const match = (first: string[], second: string[]) => ({ home_team_id: "a", away_team_id: "b", setup: JSON.stringify({ home: side(first, second), away: side([], []) }) });
    const pairs = pairsFromFours(["a", "b"].flatMap(() => [match(["1", "2", "3", "4"], []), match(["1", "2", "3", "5"], []), match(["1", "2", "3", "4"], []), match(["1", "2", "6", "7"], ["3", "4"])]));
    expect(pairs.get("a")).toEqual([["1", "2"], ["1", "3"], ["2", "3"], ["3", "4"]]);
    expect(pairs.get("b")).toEqual([]);
  });

  it("ceny: brankář až od sedmi zápasů, nikdo bez zásluh cenu nedostane", () => {
    const p = (id: string, over: object) => ({ player_id: id, team_id: "a", name: id, team: "A", age: 25, matches: 8, goals: 0, assists: 0, saves: 0, conceded: 0, ...over });
    const awards = pickAwards([p("scorer", { goals: 7 }), p("sub-keeper", { matches: 6, saves: 9 }), p("keeper", { saves: 30, conceded: 10 }), p("old", { age: 38 }), p("kid", { age: 18, assists: 1 })]);
    expect(awards.scorer?.player.player_id).toBe("scorer");
    expect(awards.keeper).toMatchObject({ player: { player_id: "keeper" }, value: 75 });
    expect(awards.veteran).toBeUndefined();
    expect(awards.youngster?.player.player_id).toBe("kid");
  });

  it("plán od modelu: neplatná položka spadne na pravidlo, čtveřice s dvojníkem se nepoužije", () => {
    const fallback: AiPlan = { style: "counter", share: 45, timeoutRule: "two_goals", flyingKeeper: true, evening: "home", fours: null };
    const list = Array.from({ length: 14 }, (_, i) => ({ id: `p${i + 1}` }));
    const good = readAiPlan({ style: "press", share: 60, timeout: "pressure", flying_keeper: false, evening: "pub", first_four: [1, 2, 3, 4], second_four: [5, 6, 7, 8], third_four: [9, 10, 11, 14] }, fallback, list);
    expect(good).toMatchObject({ style: "press", share: 60, timeoutRule: "pressure", flyingKeeper: false, evening: "pub", fours: [["p1", "p2", "p3", "p4"], ["p5", "p6", "p7", "p8"], ["p9", "p10", "p11", "p14"]] });
    const bad = readAiPlan({ style: "tiki", share: 50, first_four: [1, 2, 3, 4], second_four: [5, 6, 7, 8], third_four: [9, 10, 11, 1] }, fallback, list);
    expect(bad).toMatchObject({ style: "counter", share: 45, timeoutRule: "two_goals", evening: "home" });
    expect(bad.fours).toBeNull();
  });
});
