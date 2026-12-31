/** Liga veteránů na webu: co stránka ukáže v každé fázi, co smí klub a co správce. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { messagingRouter } from "../routes/messaging";
import { veteransRouter } from "../routes/veterans";
import { addDays, pragueDay } from "../golden-carp/calendar";
import { clearDistrictDb, createDistrictDb, seedMatch, type DistrictTestDb } from "../test-support/district-db";
import { seedVeteranLeague } from "../test-support/veterans-db";
import { createVeteranCup } from "./create";
import { closeNominations } from "./nomination";
import { threadId } from "./notify";
import { askClubs, closeThreads } from "./release";
import { activeCup, latestCup, loadMatches, type CupRow } from "./store";
import type { VeteranPlayerStats } from "./stats";
import { tickVeterans } from "./tick";
import { loadSquadSchedule, playerVeteranSeasons, type MatchDetail, type Overview, type SquadView } from "./view";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 300_000 });

let t: DistrictTestDb;
beforeAll(async () => { t = await createDistrictDb(); });
afterEach(async () => { await clearDistrictDb(t.db); });
afterAll(async () => { await t.dispose(); });

const run = (sql: string, ...binds: unknown[]) => t.db.prepare(sql).bind(...binds).run();
const count = async (sql: string, ...binds: unknown[]) => (await t.db.prepare(sql).bind(...binds).first<{ n: number }>())?.n ?? 0;

const LINES = ["GK", "DEF", "MID", "FWD"];

/** Volání jako přihlášený manažer klubu `as`. */
const envOf = (as: string) => ({ DB: t.db, SESSION_KV: { get: async () => JSON.stringify({ userId: `u-${as}`, teamId: as }) } }) as never;
const call = (path: string, init: RequestInit = {}, as = "la-c1") =>
  veteransRouter.request(path, { ...init, headers: { "Content-Type": "application/json", Authorization: "Bearer x" } }, envOf(as));
const send = (method: string, path: string, body: unknown, as = "la-c1") => call(`/teams/${as}/veterans/${path}`, { method, body: JSON.stringify(body) }, as);
const overview = async (as = "la-c1") => (await (await call(`/teams/${as}/veterans`, {}, as)).json()) as Overview;

async function seed(): Promise<void> {
  await seedVeteranLeague(t.db, { id: "la", humans: 3, rating: 60 });
  await seedVeteranLeague(t.db, { id: "lb", humans: 1 });
  await seedVeteranLeague(t.db, { id: "lc", rating: 40 });
}
/** Ročník, ve kterém nominace vyjdou až za dlouho, ať testy nezávisí na dnešním dni. */
async function openCup(): Promise<CupRow> {
  await createVeteranCup(t.db, 91, new Date("2099-02-08T09:00:00Z"));
  return (await activeCup(t.db))!;
}
async function startPlaying(): Promise<CupRow> {
  await run("UPDATE veteran_cups SET nomination_ends_at = '2026-01-01T00:00:00.000Z'");
  await closeNominations(t.db, (await activeCup(t.db))!, new Date());
  const cup = (await activeCup(t.db))!;
  await askClubs({ DB: t.db }, cup, new Date());
  return cup;
}

describe("přehled soutěže", () => {
  it("bez soutěže řekne, že se zatím nehraje, a cizí klub nepustí", async () => {
    await seed();
    expect(await overview()).toMatchObject({ cup: null, groups: [], matches: [], mine: null, rules: { minAge: 33, fee: 1000 } });
    expect((await call("/teams/la-c2/veterans", {}, "la-c1")).status).toBe(403);
  });

  it("před nominací ukáže skupiny, rozpis a vlastní hráče od 33 let", async () => {
    await seed();
    await openCup();
    const o = await overview();
    expect(o.cup).toMatchObject({ status: "nomination", rounds: 6 });
    expect(o.groups).toHaveLength(1);
    expect(o.groups[0]).toMatchObject({ number: 1, prize: { winner: 100_000, runnerUp: 50_000 } });
    expect(o.groups[0].table.map((r) => `${r.name}, ${r.league}`).sort()).toEqual(["la", "lb", "lc"].map((id) => `Stará garda Okres ${id}, Liga ${id}`));
    expect(o.matches).toHaveLength(6);
    expect(new Set(o.matches.map((m) => m.home.color)).size).toBe(3);
    expect(o.mine).toMatchObject({ name: "Stará garda Okres la", league: "Liga la", group: 1, players: [] });
    expect(o.mine!.club.veterans.map((p) => p.playerId).sort()).toEqual(["la-c1-v1", "la-c1-v2", "la-c1-v3", "la-c1-v4"]);
    expect(o.mine!.club).toMatchObject({ starts: 0, money: 0, favor: 0, teaching: { pct: 0, names: [] } });
  });

  it("výběr nejde vést: hra nebere kandidaturu, hlas, nominaci, sestavu ani jméno", async () => {
    await seed();
    await openCup();
    for (const [method, path] of [["POST", "candidacy"], ["POST", "vote"], ["POST", "coach"], ["POST", "name"], ["PUT", "nomination"], ["PUT", "lineup"], ["GET", "squad"]]) {
      expect((await call(`/teams/la-c1/veterans/${path}`, { method, ...(method === "GET" ? {} : { body: "{}" }) })).status, path).toBe(404);
    }
  });

  it("klub ligy bez výběru vidí soutěž, ale ne vlastní část", async () => {
    await seed();
    await openCup();
    await seedVeteranLeague(t.db, { id: "ld", humans: 1, playing: false });
    const o = await overview("ld-c1");
    expect(o.groups).toHaveLength(1);
    expect(o.mine).toBeNull();
  });
});

describe("stránka výběru", () => {
  const squadView = async (id: string) => (await (await call(`/veteran-squads/${id}`)).json()) as SquadView;

  it("ukáže hráče a zápasy i cizího výběru, rozhodovat se na ní nedá", async () => {
    await seed();
    await openCup();
    expect(await squadView("vet-s91-lb")).toMatchObject({ name: "Stará garda Okres lb", league: "Liga lb", leagueId: "lb", grouped: false, finished: false, players: [], row: { played: 0 } });
    await startPlaying();
    const view = await squadView("vet-s91-lb");
    expect(view.players.filter((p) => p.going)).toHaveLength(16);
    expect(view.players.every((p) => p.clubId.startsWith("lb-") && !p.canDecide)).toBe(true);
    expect(view.matches).toHaveLength(4);
    expect(view.eleven!.spots.map((s) => s.slot)).toEqual([...view.eleven!.spots.map((s) => s.slot)].sort((a, b) => LINES.indexOf(a) - LINES.indexOf(b)));
    expect(view.eleven!.spots.every((s) => view.players.some((p) => p.playerId === s.player.id && p.going && p.name === `${s.player.firstName} ${s.player.lastName}`))).toBe(true);
    expect(view.matches.every((m) => m.home.squadId === "vet-s91-lb" || m.away.squadId === "vet-s91-lb")).toBe(true);
  });

  it("po posledním zápase ukáže, kdo hrál, a neznámý ani zrušený výběr nenajde", async () => {
    await seed();
    await openCup();
    await startPlaying();
    const player = (await squadView("vet-s91-lb")).players[0].playerId;
    await run("UPDATE veteran_players SET apps = 1 WHERE player_id = ?", player);
    await run("UPDATE veteran_matches SET status = 'simulated', home_score = 1, away_score = 0");
    const view = await squadView("vet-s91-lb");
    expect(view.finished).toBe(true);
    expect(view.eleven).toBeNull();
    expect(view.players.map((p) => p.playerId)).toEqual([player]);
    expect((await call("/veteran-squads/nic")).status).toBe(404);
    await run("UPDATE veteran_cups SET status = 'cancelled'");
    expect((await call("/veteran-squads/vet-s91-lb")).status).toBe(404);
  });
});

describe("během soutěže", () => {
  beforeEach(seed);

  it("u každého nominovaného je vidět, jestli jede, a klub rozhoduje jen o svých", async () => {
    await openCup();
    await startPlaying();
    const mine = (await overview()).mine!;
    const own = mine.players.filter((p) => p.clubId === "la-c1");
    expect(mine.players.filter((p) => p.going)).toHaveLength(16);
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((p) => p.canDecide)).toBe(true);
    expect(mine.players.filter((p) => p.clubId !== "la-c1").some((p) => p.canDecide)).toBe(false);

    const [first] = own;
    expect((await send("POST", "release", { playerId: first.playerId, go: false })).status).toBe(200);
    const other = mine.players.find((p) => p.clubId === "la-c2" && !p.reserve)!;
    expect((await send("POST", "release", { playerId: other.playerId, go: false })).status).toBe(409);
    expect((await send("POST", "release", { playerId: first.playerId })).status).toBe(400);
    await run("INSERT INTO injuries (id, player_id, team_id, type, description, severity, days_remaining, days_total) VALUES ('i1', ?, 'la-c2', 'koleno', 'koleno', 'lehke', 9, 9)", other.playerId);

    const after = (await overview()).mine!;
    expect(after.players.find((p) => p.playerId === first.playerId)).toMatchObject({ going: false, reason: "refused", release: "refused" });
    expect(after.players.find((p) => p.playerId === other.playerId)).toMatchObject({ going: false, reason: "injured" });
    expect(after.players.filter((p) => p.going)).toHaveLength(16);
  });

  it("když výběr odehrál všechny zápasy, ukáže, kdo hrál, a rozhodovat už není o čem", async () => {
    await openCup();
    const cup = await startPlaying();
    const player = (await overview()).mine!.players.find((p) => p.clubId === "la-c1")!.playerId;
    await run("UPDATE veteran_players SET apps = 2 WHERE player_id = ?", player);
    await run("UPDATE veteran_matches SET status = 'simulated', home_score = 1, away_score = 0 WHERE ? IN (home_squad_id, away_squad_id)", `${cup.id}-la`);
    expect((await overview()).mine!.players.map((p) => [p.playerId, p.apps, p.canDecide])).toEqual([[player, 2, false]]);
    expect((await send("POST", "release", { playerId: player, go: true })).status).toBe(409);
  });

  it("vlákno v Telefonu po odehrání řekne, že je hotovo, a odkáže na soutěž", async () => {
    await openCup();
    const cup = await startPlaying();
    const thread = async () => (await messagingRouter.request(`/teams/la-c1/conversations/${threadId(cup.id, "la-c1")}`, { headers: { Authorization: "Bearer x" } }, envOf("la-c1"))).json();
    expect(await thread()).toMatchObject({ canReply: true, channel: "imessage" });
    await run("UPDATE veteran_matches SET status = 'simulated' WHERE ? IN (home_squad_id, away_squad_id)", `${cup.id}-la`);
    await closeThreads(t.db, cup.id);
    expect(await thread()).toMatchObject({ canReply: false, replyHint: "Výběr už od tebe nic nepotřebuje.", replyHintHref: "/veterani", replyHintLabel: "Otevřít Ligu veteránů" });
  });

  it("po zápase ukáže výsledek, střelce, co klub získal, a detail se sestavami", async () => {
    await openCup();
    const cup = await startPlaying();
    const [match] = await loadMatches(t.db, cup.id);
    expect(await (await call(`/veteran-matches/${match.id}`)).json()).toMatchObject({ status: "scheduled", isVeterans: true });
    await run("UPDATE veteran_matches SET kickoff_at = ? WHERE round = 1", new Date(Date.now() - 60_000).toISOString());
    const shown = ((await (await call(`/veteran-squads/${match.home_squad_id}`)).json()) as SquadView).eleven!;
    await tickVeterans({ DB: t.db }, new Date());

    const o = await overview();
    const played = o.matches.find((m) => m.id === match.id)!;
    expect(played.status).toBe("simulated");
    const result = played.homeScore! > played.awayScore! ? ["W", "L"] : played.homeScore! < played.awayScore! ? ["L", "W"] : ["D", "D"];
    const rows = o.groups.flatMap((g) => g.table);
    expect([played.home, played.away].map((side) => rows.find((r) => r.squadId === side.squadId)!.form)).toEqual(result.map((r) => [r]));
    const starts = await count("SELECT COUNT(*) AS n FROM transactions WHERE type = 'veteran_fee' AND team_id = 'la-c1'");
    expect(o.mine!.club).toMatchObject({ starts, money: starts * 1000, favor: starts * 2 });
    expect(o.mine!.club.teaching.pct).toBe(starts * 2);

    const detail = await (await call(`/veteran-matches/${match.id}`)).json() as MatchDetail;
    expect(detail).toMatchObject({
      id: match.id, status: "simulated", isVeterans: true, round: 1, home_team_id: null, away_team_id: null,
      home_name: played.home.name, away_name: played.away.name, home_league: played.home.league, away_league: played.away.league, home_color: played.home.color, home_score: played.homeScore, away_score: played.awayScore,
    });
    expect(detail.home_lineup_data!.starters).toHaveLength(11);
    // Jedenáctka na stránce výběru je ta, která opravdu nastoupila.
    expect(detail.home_lineup_data!.starters.map((p) => p.id).sort()).toEqual(shown.spots.map((s) => s.player.id).sort());
    expect(detail.home_lineup_data!.formation).toBe(shown.formation);
    expect(detail.home_lineup_data!.starters[0]).toMatchObject({ club: expect.any(String), clubId: expect.any(String) });
    expect(detail.events.length).toBeGreaterThan(0);
    expect(detail.home_kit).toBeTruthy();
    expect((await call("/veteran-matches/nic")).status).toBe(404);

    // Statistiky musí sedět s uloženými zápasy, u hráčů výběru i v žebříčcích.
    const { players } = await (await call("/veteran-stats")).json() as { players: VeteranPlayerStats[] };
    const all = await Promise.all(o.matches.filter((m) => m.status === "simulated").map(async (m) => (await (await call(`/veteran-matches/${m.id}`)).json()) as MatchDetail));
    const events = all.flatMap((m) => m.events);
    const sum = (field: "goals" | "assists" | "yellow" | "red" | "saves" | "cleanSheets") => players.reduce((n, p) => n + p[field], 0);
    const seen = (type: string, detail?: string[]) => events.filter((e) => e.type === type && (!detail || detail.includes(String(e.detail)))).length;
    expect(players).toHaveLength(await count("SELECT COUNT(*) AS n FROM veteran_players WHERE apps > 0"));
    expect(sum("goals")).toBe(seen("goal"));
    expect(sum("assists")).toBe(seen("assist"));
    expect(sum("yellow") + sum("red")).toBe(seen("card"));
    expect(sum("saves")).toBe(seen("special", ["save", "penalty_save"]));
    expect(sum("cleanSheets")).toBe(all.reduce((n, m) => n + Number(m.home_score === 0) + Number(m.away_score === 0), 0));
    for (const p of players) {
      const marks = all.flatMap((m) => (m.player_ratings[p.playerId] == null ? [] : [m.player_ratings[p.playerId]]));
      expect(p.avg, p.name).toBeCloseTo(marks.reduce((a, b) => a + b, 0) / marks.length, 0);
    }
    const [best] = players;
    const squad = await (await call(`/veteran-squads/${best.squadId}`)).json() as SquadView;
    expect(squad.players.find((p) => p.playerId === best.playerId)).toMatchObject({ rating: best.rating, avg: best.avg, assists: best.assists, yellow: best.yellow, red: best.red });
    // Engine dává známku i náhradníkovi, který nenastoupil.
    expect(squad.players.filter((p) => p.apps === 0).length).toBeGreaterThan(0);
    expect(squad.players.every((p) => (p.avg === null) === (p.apps === 0))).toBe(true);
    expect(squad.players.every((p) => p.rating > 0 && p.condition % 10 === 0)).toBe(true);
  });
});

describe("mimo stránku soutěže", () => {
  it("rozpis a kalendář dostanou jen zápasy výběru mojí ligy v běžící sezóně, profil hráče jeho starty", async () => {
    await seed();
    expect(await loadSquadSchedule(t.db, "la-c1")).toBeNull();
    await openCup();
    const cup = await startPlaying();
    const own = await loadSquadSchedule(t.db, "la-c1");
    expect(own!.squadId).toBe(`${cup.id}-la`);
    expect(own!.matches).toHaveLength(4);
    expect(own!.matches.every((m) => m.home.leagueId === "la" || m.away.leagueId === "la")).toBe(true);
    // Klub, který vede AI, výběr v rozpisu nemá.
    expect(await loadSquadSchedule(t.db, "la-c9")).toBeNull();

    const row = await t.db.prepare("SELECT player_id FROM veteran_players WHERE squad_id = ? ORDER BY place LIMIT 1").bind(own!.squadId).first<{ player_id: string }>();
    expect(await playerVeteranSeasons(t.db, row!.player_id)).toEqual([]);
    await run("UPDATE veteran_players SET apps = 3, goals = 1 WHERE player_id = ?", row!.player_id);
    expect(await playerVeteranSeasons(t.db, row!.player_id)).toEqual([{ season: 91, squadId: own!.squadId, squad: "Stará garda Okres la", apps: 3, goals: 1 }]);

    // Příští sezóna, ve které se ještě nehraje: loňské zápasy do rozpisu nepatří.
    await run("UPDATE veteran_cups SET season_number = 90");
    expect(await loadSquadSchedule(t.db, "la-c1")).toBeNull();
  });
});

describe("správa", () => {
  const admin = async (method: string, path = "") => call(`/admin/veterans${path}`, { method });

  it("založí ročník hned, posune ho krok po kroku až do konce a umí ho zrušit", async () => {
    await seed();
    expect(await (await admin("GET")).json()).toMatchObject({ cup: null });
    const started = await admin("POST", "/start?nominationDays=1");
    expect(started.status).toBe(200);
    expect(await started.json()).toMatchObject({ squads: 3, rounds: 6, told: 4 });
    expect((await admin("POST", "/start")).status).toBe(409);

    const step = async () => (await (await admin("POST", "/step")).json()) as { done: string };
    expect((await step()).done).toBe("Nominace vyšly, kluby dostaly otázku, koho pustí.");
    expect((await step()).done).toBe("Hraje se 1. kolo.");
    expect(await (await admin("GET")).json()).toMatchObject({ cup: { status: "playing" }, squads: 3, played: 1, matches: 6 });
    for (let round = 2; round <= 6; round++) expect((await step()).done).toBe(`Hraje se ${round}. kolo.`);
    expect((await latestCup(t.db))!.status).toBe("finished");
    expect((await admin("POST", "/step")).status).toBe(409);
    expect((await admin("POST", "/cancel")).status).toBe(409);
  });

  it("zkrácený ročník odehraje každý s každým jen jednou", async () => {
    await seed();
    expect(await (await admin("POST", "/start?once=1")).json()).toMatchObject({ squads: 3, rounds: 3 });
    expect(await (await admin("GET")).json()).toMatchObject({ matches: 3 });
  });

  it("posun kola se vyhne dni, kdy ligy hrají samy, jinak by hráči zůstali v klubech a kolo by se kontumovalo", async () => {
    await seed();
    await admin("POST", "/start");
    await admin("POST", "/step");
    const today = pragueDay(new Date());
    for (const league of ["la", "lb", "lc"]) {
      for (let c = 1; c <= 9; c += 2) await seedMatch(t.db, { id: `${league}-m${c}`, day: today, home: `${league}-c${c}`, away: `${league}-c${c + 1}`, leagueId: league });
    }
    await admin("POST", "/step");
    const played = (await loadMatches(t.db, (await activeCup(t.db))!.id)).find((m) => m.status === "simulated")!;
    expect(pragueDay(new Date(played.kickoff_at))).toBe(addDays(today, -1));
    expect(await count("SELECT SUM(apps) AS n FROM veteran_players")).toBeGreaterThanOrEqual(22);
  });

  it("zrušený ročník už nic nedělá a nebrání konci sezóny", async () => {
    await seed();
    await admin("POST", "/start");
    const openThreads = () => count("SELECT COUNT(*) AS n FROM conversations WHERE id LIKE 'vl-%' AND ai_thread_active = 1");
    expect(await openThreads()).toBe(4);
    expect((await admin("POST", "/cancel")).status).toBe(200);
    expect(await count("SELECT COUNT(*) AS n FROM veteran_cups WHERE status = 'cancelled'")).toBe(1);
    expect(await openThreads()).toBe(0);
    expect((await overview()).cup).toBeNull();
    // Po zrušení jde v téže sezóně začít znovu, s vlastními zápasy.
    expect((await admin("POST", "/start")).status).toBe(200);
    expect((await latestCup(t.db))!.id).toBe("vet-s91-2");
  });
});
