/**
 * Halový turnaj O zlatého kapra v kontextu hráče, nad skutečnou D1 (Miniflare). Hráč o turnaji
 * dřív nevěděl vůbec nic, i když ho hra oznámila každému klubu.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTransferTestDb, insertTestPlayer, type TransferTestDb } from "../test-support/transfer-db";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

import { finishMatch, kickOff, loadCarpMatches, NO_DAY, saveRoster } from "../golden-carp/play";
import { latestCarp, type CarpRow } from "../golden-carp/store";
import { buildSystemPrompt } from "./ai-player-chat";
import type { PlayerSnapshot } from "./ai-player-scenarios";
import { loadTeamContext } from "./ai-player-spawn";
import { carpFactLines, loadCarpFacts } from "./carp-facts";
import { isAboutTournament } from "./tournament-topic";

const ids = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `s${from + i}`);
const roster = (field: string[], keeper = "gk1") => ({ keeper, fours: [field.slice(0, 4), field.slice(4, 8), field.slice(8, 12)] as [string[], string[], string[]], bench: field.slice(12) });

describe("hráč zná turnaj O zlatého kapra", () => {
  let t: TransferTestDb;
  const run = (sql: string, ...binds: unknown[]) => t.db.prepare(sql).bind(...binds).run();
  const carp = async () => (await latestCarp(t.db)) as CarpRow;
  /** Co se dostane do faktů hráče v danou chvíli. */
  const facts = async (at: string, playerId = "s1", teamId = "seller-a") => carpFactLines(await loadCarpFacts(t.db, teamId, new Date(at)), playerId).join("\n");
  const enter = (team: string, status = "registered", group: string | null = null) =>
    run("INSERT INTO golden_carp_entries (carp_id, team_id, status, group_code, answered_at) VALUES ('carp-2026', ?, ?, ?, '2026-12-24T09:00:00.000Z')", team, status, group);
  const addMatch = (id: string, pos: number, at: string, o: { bracket?: string; stage?: string } = {}) => run(
    `INSERT INTO golden_carp_matches (id, carp_id, bracket, stage, group_code, bracket_pos, play_day, kickoff_at, venue, home_team_id, away_team_id)
     VALUES (?, 'carp-2026', ?, ?, ?, ?, ?, ?, 'sokol_hall', 'seller-a', 'buyer-a')`,
    id, o.bracket ?? "group", o.stage ?? "group", o.bracket ? null : "A", pos, at.slice(0, 10), at);
  const play = async (id: string) => {
    const of = async () => (await loadCarpMatches(t.db, "carp-2026")).find((m) => m.id === id)!;
    await kickOff(t.db, await carp(), await of(), async () => NO_DAY);
    await finishMatch(t.db, await carp(), await of());
    return of();
  };

  beforeAll(async () => {
    t = await createTransferTestDb();
    const migration = ["0349_golden_carp", "0350_golden_carp_evening_roster"].map((file) => readFileSync(new URL(`../../migrations/${file}.sql`, import.meta.url), "utf8")).join("\n").replace(/--.*$/gm, "");
    for (const part of migration.split(";").map((s) => s.trim()).filter(Boolean)) await run(part);
    await run("ALTER TABLE teams ADD COLUMN captain_id TEXT");
  });
  afterAll(async () => { await t.dispose(); });
  beforeEach(async () => {
    await t.reset();
    for (const table of ["golden_carp_matches", "golden_carp_incidents", "golden_carp_players", "golden_carp_awards", "golden_carp_entries", "golden_carps"]) await run(`DELETE FROM ${table}`);
    await run("INSERT INTO golden_carps (id, year, season_number, status, invite_at, deadline_at, first_day, entry_fee) VALUES ('carp-2026', 2026, 3, 'registration', '2026-12-23T00:00:00.000Z', '2026-12-26T19:00:00.000Z', '2026-12-27', 1000)");
    await run("DELETE FROM players WHERE team_id IN ('seller-a', 'buyer-a')");
    for (const team of ["seller-a", "buyer-a"]) {
      for (const id of ["gk1", "gk2", ...ids(1, 20)]) await insertTestPlayer(t.db, { id: (team === "seller-a" ? "" : "b-") + id, teamId: team, position: id.startsWith("gk") ? "GK" : "MID" });
    }
    await run("UPDATE teams SET name = 'SK Lhota' WHERE id = 'buyer-a'");
  });

  describe("před losem", () => {
    const NOW = "2026-12-24T10:00:00.000Z";

    it("přihlášený klub: kdy se hraje, o co a kdy je los", async () => {
      await enter("seller-a");
      const text = await facts(NOW);
      expect(text).toContain("O zlatého kapra");
      expect(text).toContain("27. 12.");
      expect(text).toContain("70 000 Kč");
      expect(text).toContain("je přihlášený");
      expect(text).toContain("Los je v sobotu 26. 12. ve 20:00");
      expect(text).toContain("Sestavu na turnaj trenér ještě neposlal");
    });

    it("klub bez odpovědi ví, do kdy se dá přihlásit; odmítnutá pozvánka je taky vidět", async () => {
      await enter("seller-a", "invited");
      expect(await facts(NOW)).toMatch(/trenér zatím neodpověděl.*v sobotu 26\. 12\. do 20:00.*1 000 Kč/);
      await run("UPDATE golden_carp_entries SET status = 'declined'");
      expect(await facts(NOW)).toContain("trenér pozvánku odmítl");
    });

    it("kdo je nad kapacitu, ví, že je klub náhradník", async () => {
      for (let i = 0; i < 32; i++) {
        await run("INSERT INTO teams (id, user_id, team_type, name, budget, league_id, village_id) VALUES (?, ?, 'senior', ?, 5000, 'league-a', 'village')", `c${i}`, `u${i}`, `Klub ${i}`);
        await run("INSERT INTO golden_carp_entries (carp_id, team_id, status, answered_at) VALUES ('carp-2026', ?, 'registered', '2026-12-23T09:00:00.000Z')", `c${i}`);
      }
      await enter("seller-a");
      expect(await facts(NOW)).toContain("mezi náhradníky (1. v pořadí)");
    });

    it("poslaná sestava je známá už před losem", async () => {
      await enter("seller-a");
      await saveRoster(t.db, "carp-2026", "seller-a", 1, roster(ids(1, 13))).run();
      expect(await facts(NOW, "s6")).toContain("jsi ve druhé čtveřici");
      expect(await facts(NOW, "s20")).toContain("v sestavě nejsi. Trenér tě tam nedal, může to ještě změnit.");
    });
  });

  describe("skupina", () => {
    const EVE = "2026-12-26T20:30:00.000Z";
    beforeEach(async () => {
      await run("UPDATE golden_carps SET status = 'groups'");
      await enter("seller-a", "registered", "A");
      await enter("buyer-a", "registered", "A");
      await addMatch("noon", 0, "2026-12-27T11:00:00.000Z");
      await addMatch("night", 1, "2026-12-27T17:00:00.000Z");
    });

    it("po losu ví, kdy, kde a s kým se hraje, i to, že je v sestavě", async () => {
      await saveRoster(t.db, "carp-2026", "seller-a", 1, roster(ids(1, 13))).run();
      await saveRoster(t.db, "carp-2026", "seller-a", 2, roster([...ids(9, 20), "s1"], "gk2")).run();
      const text = await facts(EVE);
      expect(text).toMatch(/Příští zápas turnaje: zítra \(neděle 27\. 12\.\) ve 12:00, soupeř SK Lhota, hala Sokolovna/);
      expect(text).toMatch(/Potom týž den v 18:00, soupeř SK Lhota/);
      expect(text).toContain("jste ve skupině Pstruh");
      expect(text).toContain("Na zápas ve 12:00 jsi v první čtveřici, na zápas v 18:00 jsi na střídačce.");
      expect(await facts(EVE, "gk1")).toContain("Na zápas ve 12:00 jsi v brance, na zápas v 18:00 v sestavě nejsi.");
    });

    it("turnaj se dostane do promptu hráče áčka i dorostu", async () => {
      const player: PlayerSnapshot = {
        id: "s1", firstName: "Jan", lastName: "Hráč", age: 24, position: "MID", morale: 60, condition: 70, coachRelationship: 55,
        discipline: 50, patriotism: 50, alcohol: 20, temper: 50, leadership: 50, workRate: 50, aggression: 50,
        recentMinutes: 90, recentRatingAvg: 6.5, isCelebrity: false, occupation: "Student",
      };
      for (const playerTeam of [undefined, "seller-u21"]) {
        const context = await loadTeamContext(t.db, "seller-a", playerTeam);
        expect(context.goldenCarp?.team[0]).toContain("O zlatého kapra");
        expect(buildSystemPrompt(player, context)).toContain("- Klub Prodávající: jste ve skupině Pstruh");
      }
      expect(buildSystemPrompt(player, { teamName: "TJ" })).not.toContain("turnaj");
      // Jakmile se na turnaji hrálo, prompt řekne, že „poslední zápas“ z ligy je něco jiného.
      const played = { teamName: "TJ", goldenCarp: { team: ["Turnaj běží."], players: {}, others: [], rule: "Víš jen tohle.", played: true } };
      expect(buildSystemPrompt(player, played)).toMatch(/- Turnaj běží\.\n- Víš jen tohle\.\n.*ne halový turnaj/);
    });

    it("hráč na hostování neprozradí trenérovi mateřského klubu sestavu ani příhody klubu, kde hraje", async () => {
      await saveRoster(t.db, "carp-2026", "seller-a", 1, roster(ids(1, 13))).run();
      await run("INSERT INTO golden_carp_incidents (id, carp_id, team_id, play_day, kind, player_id, data, answer_until, choice, chosen_by) VALUES ('i1', 'carp-2026', 'seller-a', '2026-12-27', 'black_soles', 's2', '{}', '2026-12-27T10:30:00.000Z', 'socks', 'coach'), ('i2', 'carp-2026', 'seller-a', '2026-12-28', 'cookies', NULL, '{}', '2026-12-28T10:30:00.000Z', 'first', 'coach')");
      const context = await loadTeamContext(t.db, "third-a", "seller-a");
      expect(context.playingFor?.kind).toBe("loan");
      const text = carpFactLines(context.goldenCarp, "s2").join("\n");
      // Rozlosování, výsledky a jeho vlastní góly vidí na stránce turnaje každý.
      expect(text).toContain("jste ve skupině Pstruh");
      expect(text).toContain("soupeř SK Lhota");
      expect(text).not.toMatch(/čtveřici|v sestavě|střídačce|Sestavu|kapitán|podrážkou|cukroví/i);
      // Vlastní trenér dostane totéž i se sestavou.
      expect(carpFactLines((await loadTeamContext(t.db, "seller-a")).goldenCarp, "s2").join("\n")).toMatch(/v první čtveřici[\s\S]*podrážkou/);
      // Před losem mu neřekne ani to, jestli je klub přihlášený a jestli poslal sestavu.
      await run("DELETE FROM golden_carp_matches");
      await run("UPDATE golden_carp_entries SET group_code = NULL");
      await run("UPDATE golden_carps SET status = 'registration'");
      const before = carpFactLines((await loadTeamContext(t.db, "third-a", "seller-a")).goldenCarp, "s2").join("\n");
      expect(before).toContain("O zlatého kapra");
      expect(before).not.toMatch(/přihlášený|čtveřici|v sestavě|Sestavu/);
    });

    it("bez sestavy od trenéra ji skládá kapitán a hráč to ví", async () => {
      expect(await facts(EVE)).toContain("skládá ji kapitán");
      expect(await facts(EVE, "gk1")).toMatch(/Kapitán to zatím vidí takhle: na oba zápasy \(ve 12:00 i v 18:00\) jsi v brance/);
    });

    it("po zápase zná výsledek i vlastní góly a neplete si ho s jiným zápasem", async () => {
      await saveRoster(t.db, "carp-2026", "seller-a", 1, roster(ids(1, 12))).run();
      const done = await play("noon");
      const AFTER = "2026-12-27T12:00:00.000Z";
      const text = await facts(AFTER);
      expect(text).toContain(`${done.home_score}:${done.away_score}, soupeř SK Lhota`);
      expect(text).toMatch(/dnes, neděle 27\. 12\./);
      expect(text).toMatch(/V posledním zápase turnaje jsi hrál \d+ minut\S* z 20/);
      expect(text).toMatch(/Příští zápas turnaje: DNES \(neděle 27\. 12\.\) v 18:00/);
      const stats = await t.db.prepare("SELECT player_id, goals FROM golden_carp_players WHERE team_id = 'seller-a' AND goals > 0 LIMIT 1").first<{ player_id: string; goals: number }>();
      if (stats) expect(await facts(AFTER, stats.player_id)).toMatch(new RegExp(`${stats.goals} g[óo]l`));
      expect(await facts(AFTER, "s18")).toContain("Na turnaji jsi zatím nenastoupil");
      expect(await loadCarpFacts(t.db, "seller-a", new Date(AFTER))).toMatchObject({ played: true });
    });

    it("hráč U21 zná turnaj svého klubu, hráč cizího klubu jen svůj", async () => {
      expect(await facts(EVE, "s1", "seller-u21")).toContain("soupeř SK Lhota");
      expect(await facts(EVE, "x", "third-a")).toContain("na turnaji nehraje");
    });

    it("kdo volal správci haly, že nedorazí, o tom ví; spoluhráč ne", async () => {
      await run("INSERT INTO golden_carp_incidents (id, carp_id, team_id, play_day, kind, player_id, data, answer_until) VALUES ('i1', 'carp-2026', 'seller-a', '2026-12-27', 'absence', 's2', '{}', '2026-12-27T10:30:00.000Z')");
      expect(await facts(EVE, "s2")).toMatch(/Volal jsi správci haly.*tchyni.*Trenér ještě nerozhodl/);
      expect(await facts(EVE, "s3")).not.toContain("tchyni");
      await run("UPDATE golden_carp_incidents SET choice = 'let_go', chosen_by = 'coach'");
      const home = await facts(EVE, "s2");
      expect(home).toContain("Trenér tě nechal doma");
      expect(home).toContain("v sestavě nejsi");
      // Důvod si pamatuje i na konci turnaje, dřív si po třech dnech vymyslel jiný.
      expect(await facts("2026-12-30T18:00:00.000Z", "s2")).toMatch(/tchyni.*nechal doma/);
    });

    it("boty s černou podrážkou a společné příhody z haly", async () => {
      await run("INSERT INTO golden_carp_incidents (id, carp_id, team_id, play_day, kind, player_id, data, answer_until, choice, chosen_by) VALUES ('i1', 'carp-2026', 'seller-a', '2026-12-27', 'black_soles', 's2', '{}', '2026-12-27T10:30:00.000Z', 'socks', 'captain')");
      expect(await facts(EVE, "s2")).toMatch(/černou podrážkou.*Kapitán rozhodl.*v ponožkách/);
      // Platí to jen ten den: Jelínek ještě dva dny nato tvrdil, že hrál v ponožkách.
      expect(await facts("2026-12-28T12:00:00.000Z", "s2")).toMatch(/jsi měl .*černou podrážkou.*Platilo to jen ten den/);
      expect(await facts("2026-12-28T12:00:00.000Z", "s2")).not.toContain("hraješ v ponožkách");
      await run("INSERT INTO golden_carp_incidents (id, carp_id, team_id, play_day, kind, data, answer_until, choice, chosen_by) VALUES ('i2', 'carp-2026', 'seller-a', '2026-12-28', 'raffle', '{\"prize\":\"vacuum\"}', '2026-12-28T10:30:00.000Z', 'three', 'coach')");
      expect(await facts("2026-12-28T12:00:00.000Z", "s3")).toMatch(/tombole.*3 losy.*vysavač/);
    });
  });

  describe("vyřazovací část a závěr", () => {
    beforeEach(async () => {
      await enter("seller-a", "registered", "A");
      await enter("buyer-a", "registered", "A");
      await run("UPDATE golden_carps SET status = 'knockout'");
    });

    it("ví, o co hraje, a po vyřazení kolikátí skončili a co za to bylo", async () => {
      await addMatch("quarter", 0, "2026-12-30T17:00:00.000Z", { bracket: "salad", stage: "qf" });
      expect(await facts("2026-12-30T13:00:00.000Z")).toMatch(/DNES \(středa 30\. 12\.\) v 18:00.*čtvrtfinále Bramborového salátu/);
      await play("quarter");
      await run("UPDATE golden_carp_entries SET final_place = 'salad_qf' WHERE team_id = 'seller-a'");
      const text = await facts("2026-12-30T18:00:00.000Z");
      expect(text).toContain("Turnaj pro vás skončil, vypadli jste ve čtvrtfinále Bramborového salátu. Odměna je 4 000 Kč.");
      expect(text).not.toContain("v sestavě");
    });

    it("po turnaji zná vítěze, osud kapra i vlastní cenu, za dva měsíce už o něm nemluví", async () => {
      await run("UPDATE golden_carps SET status = 'finished', finished_at = '2027-01-01T18:00:00.000Z', winner_team_id = 'seller-a', carp_fate = 'bathtub', mascot_name = 'Pepa'");
      await run("UPDATE golden_carp_entries SET final_place = 'winner' WHERE team_id = 'seller-a'");
      await run("UPDATE golden_carp_entries SET final_place = 'final' WHERE team_id = 'buyer-a'");
      await run("INSERT INTO golden_carp_players (carp_id, player_id, team_id, matches, goals, assists) VALUES ('carp-2026', 's1', 'seller-a', 9, 12, 2)");
      await run("INSERT INTO golden_carp_awards (carp_id, award, player_id, team_id, player_name, team_name, value) VALUES ('carp-2026', 'scorer', 's1', 'seller-a', 'x', 'y', 12), ('carp-2026', 'veteran', 's1', 'seller-a', 'x', 'y', 12)");
      const text = await facts("2027-01-05T10:00:00.000Z");
      expect(text).toContain("vyhráli jste ho");
      expect(text).toContain("70 000 Kč");
      expect(text).toMatch(/ve vaně.*Pepa/);
      expect(text).toContain("9 zápasů, 12 gólů a 2 nahrávky");
      expect(text).toMatch(/Dostal jsi na turnaji ceny: .*Zlatá šupina.*Starej sumec/);
      expect(await facts("2027-01-05T10:00:00.000Z", "b-s1", "buyer-a")).toMatch(/vyhrál klub (?!SK Lhota).*skončili jste druzí\. Odměna je 40 000 Kč/s);
      expect(await facts("2027-04-05T10:00:00.000Z")).toBe("");
    });
  });

  it("bez turnaje se do faktů nedostane nic", async () => {
    await run("DELETE FROM golden_carps");
    expect(await loadCarpFacts(t.db, "seller-a")).toBeUndefined();
    expect(carpFactLines(undefined, "s1")).toEqual([]);
  });

  it("pozná řeč o turnaji, ligu s ním neplete", () => {
    for (const text of ["Na kapra dorazím", "O Zlatého kapra hraju rád", "V hale budu", "jedeš na ten turnaj?", "na halovej turnaj nejedu"]) expect(isAboutTournament(text), text).toBe(true);
    for (const text of ["V sobotu na zápas dorazím", "Budu tam", "Tak nahalekej, že přijdu", "Na Vánoce byl kapr a v sobotu dorazím"]) expect(isAboutTournament(text), text).toBe(false);
  });
});
