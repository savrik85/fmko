/** Liga veteránů na webu: co stránka ukáže v každé fázi, co smí vedoucí, co klub a co správce. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { messagingRouter } from "../routes/messaging";
import { veteransRouter } from "../routes/veterans";
import { addDays, pragueDay } from "../golden-carp/calendar";
import { clearDistrictDb, createDistrictDb, seedMatch, type DistrictTestDb } from "../test-support/district-db";
import { seedVeteranLeague } from "../test-support/veterans-db";
import { createVeteranCup } from "./create";
import { closeNominations } from "./nomination";
import { threadId } from "./notify";
import { askClubs, closeThreads, setRelease } from "./release";
import { activeCup, latestCup, loadMatches, type CupRow } from "./store";
import { tickVeterans } from "./tick";
import { loadSquadSchedule, playerVeteranSeasons, type CoachView, type MatchDetail, type Overview } from "./view";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 300_000 });

let t: DistrictTestDb;
beforeAll(async () => { t = await createDistrictDb(); });
afterEach(async () => { await clearDistrictDb(t.db); });
afterAll(async () => { await t.dispose(); });

const run = (sql: string, ...binds: unknown[]) => t.db.prepare(sql).bind(...binds).run();
const count = async (sql: string, ...binds: unknown[]) => (await t.db.prepare(sql).bind(...binds).first<{ n: number }>())?.n ?? 0;

/** Volání jako přihlášený manažer klubu `as`. */
const envOf = (as: string) => ({ DB: t.db, SESSION_KV: { get: async () => JSON.stringify({ userId: `u-${as}`, teamId: as }) } }) as never;
const call = (path: string, init: RequestInit = {}, as = "la-c1") =>
  veteransRouter.request(path, { ...init, headers: { "Content-Type": "application/json", Authorization: "Bearer x" } }, envOf(as));
const send = (method: string, path: string, body: unknown, as = "la-c1") => call(`/teams/${as}/veterans/${path}`, { method, body: JSON.stringify(body) }, as);
const overview = async (as = "la-c1") => (await (await call(`/teams/${as}/veterans`, {}, as)).json()) as Overview;
const coachView = async (as = "la-c1") => (await (await call(`/teams/${as}/veterans/squad`, {}, as)).json()) as CoachView;
const errorOf = async (res: Response) => (await res.json() as { error: string }).error;

async function seed(): Promise<void> {
  await seedVeteranLeague(t.db, { id: "la", humans: 3, rating: 60 });
  await seedVeteranLeague(t.db, { id: "lb", humans: 1 });
  await seedVeteranLeague(t.db, { id: "lc", rating: 40 });
}
/** Ročník, ve kterém volba ještě dlouho běží, ať testy nezávisí na dnešním dni. */
async function openCup(): Promise<CupRow> {
  await createVeteranCup(t.db, 91, new Date("2099-02-08T09:00:00Z"));
  return (await activeCup(t.db))!;
}
async function startPlaying(coach: string | null = "la-c1"): Promise<CupRow> {
  await run("UPDATE veteran_squads SET coach_team_id = ? WHERE league_id = 'la'", coach);
  await run("UPDATE veteran_cups SET status = 'nomination', nomination_ends_at = '2026-01-01T00:00:00.000Z'");
  await closeNominations(t.db, (await activeCup(t.db))!, new Date());
  const cup = (await activeCup(t.db))!;
  await askClubs({ DB: t.db }, cup, new Date());
  return cup;
}

describe("přehled soutěže", () => {
  it("bez soutěže řekne, že se zatím nehraje, a cizí klub nepustí", async () => {
    await seed();
    expect(await overview()).toMatchObject({ cup: null, groups: [], matches: [], scorers: [], mine: null, rules: { minAge: 33, fee: 1000 } });
    expect((await call("/teams/la-c2/veterans", {}, "la-c1")).status).toBe(403);
  });

  it("při volbě ukáže skupiny, rozpis, kandidáty bez počtu hlasů a vlastní hráče od 33 let", async () => {
    await seed();
    await openCup();
    expect((await send("POST", "candidacy", { stand: true }, "la-c2")).status).toBe(200);
    expect((await send("POST", "vote", { teamId: "la-c2" })).status).toBe(200);
    const o = await overview();
    expect(o.cup).toMatchObject({ status: "voting", rounds: 6 });
    expect(o.groups).toHaveLength(1);
    expect(o.groups[0]).toMatchObject({ number: 1, prize: { winner: 100_000, runnerUp: 50_000 } });
    expect(o.groups[0].table.map((r) => `${r.name}, ${r.league}`).sort()).toEqual(["la", "lb", "lc"].map((id) => `Stará garda Okres ${id}, Liga ${id}`));
    expect(o.matches).toHaveLength(6);
    expect(new Set(o.matches.map((m) => m.home.color)).size).toBe(3);
    expect(o.mine).toMatchObject({ name: "Stará garda Okres la", league: "Liga la", nameIdeas: [], group: 1, coach: null, isCoach: false, canTakeOver: false, election: { open: true, standing: false, myVote: "la-c2" } });
    expect(o.mine!.election.candidates).toEqual([expect.objectContaining({ teamId: "la-c2", votes: null })]);
    expect(o.mine!.players).toEqual([]);
    expect(o.mine!.club.veterans.map((p) => p.playerId).sort()).toEqual(["la-c1-v1", "la-c1-v2", "la-c1-v3", "la-c1-v4"]);
    expect(o.mine!.club).toMatchObject({ starts: 0, money: 0, favor: 0, teaching: { pct: 0, names: [] } });

    expect((await send("POST", "candidacy", { stand: false }, "la-c2")).status).toBe(200);
    expect((await overview()).mine!.election.candidates).toEqual([]);
  });

  it("pořadí kandidátů při volbě neprozradí, kdo vede", async () => {
    await seed();
    await openCup();
    for (const club of ["la-c3", "la-c2"]) await send("POST", "candidacy", { stand: true }, club);
    for (const club of ["la-c1", "la-c3"]) await send("POST", "vote", { teamId: "la-c3" }, club);
    const order = async () => (await overview()).mine!.election.candidates.map((c) => c.teamId);
    expect(await order()).toEqual(["la-c2", "la-c3"]);
    await run("UPDATE veteran_cups SET status = 'nomination'");
    expect(await order()).toEqual(["la-c3", "la-c2"]);
  });

  it("po volbě kandidatury ani hlasy nebere a řekne proč", async () => {
    await seed();
    await openCup();
    await run("UPDATE veteran_cups SET status = 'nomination'");
    const res = await send("POST", "candidacy", { stand: true });
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe("Volba už skončila.");
    expect((await send("POST", "candidacy", {})).status).toBe(400);
    expect((await send("POST", "vote", { teamId: 5 })).status).toBe(400);
    // Nikdo nekandidoval: výběr si může vzít kdokoli z ligy.
    expect((await overview()).mine).toMatchObject({ canTakeOver: true, coach: null });
    expect((await send("POST", "coach", {})).status).toBe(200);
    expect((await overview()).mine).toMatchObject({ isCoach: true, canTakeOver: false, coach: { teamId: "la-c1" } });
    expect((await send("POST", "coach", {}, "la-c2")).status).toBe(409);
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

describe("nominace a sestava", () => {
  it("vedoucí dostane hráče ligy s návrhem, uloží pořadí a sestavu; ostatní ne", async () => {
    await seed();
    await openCup();
    await run("UPDATE veteran_squads SET coach_team_id = 'la-c1' WHERE league_id = 'la'");
    await run("UPDATE veteran_cups SET status = 'nomination'");
    expect((await call("/teams/la-c2/veterans/squad", {}, "la-c2")).status).toBe(403);

    const before = await coachView();
    expect(before).toMatchObject({ squad: { name: "Stará garda Okres la", league: "Liga la" }, status: "nomination", saved: false, order: [], lineup: null });
    expect(before.players).toHaveLength(40);
    expect(before.suggestion.length).toBeGreaterThan(16);

    const short = await send("PUT", "nomination", { players: before.suggestion.slice(0, 5) });
    expect(short.status).toBe(409);
    expect(await errorOf(short)).toContain("chybí ještě 11");
    expect((await send("PUT", "nomination", { players: "x" })).status).toBe(400);
    expect((await send("PUT", "nomination", { players: before.suggestion }, "la-c2")).status).toBe(409);
    expect((await send("PUT", "nomination", { players: before.suggestion })).status).toBe(200);

    const after = await coachView();
    expect(after).toMatchObject({ saved: true, order: before.suggestion });
    expect(after.going).toHaveLength(16);
    expect(after.autoLineup.starters).toHaveLength(11);

    expect((await send("PUT", "lineup", { lineup: { formation: "4-4-2" } })).status).toBe(400);
    const lineup = { ...after.autoLineup, tactic: "offensive", hardness: "normal" };
    expect((await send("PUT", "lineup", { lineup })).status).toBe(200);
    expect((await coachView()).lineup).toEqual(lineup);
    expect((await send("PUT", "lineup", { lineup: null })).status).toBe(200);
    expect((await coachView()).lineup).toBeNull();
  });
});

describe("název výběru", () => {
  it("vedoucí dostane místní návrhy bez těch, které má jiný výběr, a uloží si i vlastní", async () => {
    await seed();
    await run("UPDATE leagues SET district = 'Prachatice', level = 'okresni_soutez' WHERE id = 'lb'");
    await run("UPDATE leagues SET district = 'Prachatice' WHERE id = 'la'");
    await openCup();
    await run("UPDATE veteran_squads SET coach_team_id = 'la-c1' WHERE league_id = 'la'");
    await run("UPDATE veteran_cups SET status = 'nomination'");
    const { mine, groups } = await overview();
    const other = groups[0].table.find((r) => r.leagueId === "lb")!.name;
    expect(mine!.nameIdeas).toContain(mine!.name);
    expect(mine!.nameIdeas).not.toContain(other);
    expect(mine!.nameIdeas.length).toBeGreaterThanOrEqual(4);
    expect((await overview("la-c2")).mine!.nameIdeas).toEqual([]);

    expect((await send("POST", "name", { name: "Staří lišáci" })).status).toBe(200);
    expect((await overview("la-c2")).mine!.name).toBe("Staří lišáci");
    const taken = await send("POST", "name", { name: other });
    expect(taken.status).toBe(409);
    expect(await errorOf(taken)).toBe("Tak už se jmenuje jiný výběr.");
    expect((await send("POST", "name", { name: "Orli" }, "la-c2")).status).toBe(409);
    expect((await send("POST", "name", {})).status).toBe(400);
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

  it("vedoucí vidí každého, kdo jede, i mladšího brankáře za odmítnuté, a postaví sestavu i z přizvaných", async () => {
    await openCup();
    const cup = await startPlaying();
    const keepers = (await t.db.prepare("SELECT player_id AS id, team_id AS club FROM veteran_players WHERE squad_id = ? AND position = 'GK'").bind(`${cup.id}-la`).all<{ id: string; club: string }>()).results;
    await run(`UPDATE players SET age = 25 WHERE position = 'GK' AND team_id LIKE 'la-%' AND id NOT IN (${keepers.map(() => "?").join(",")})`, ...keepers.map((k) => k.id));
    for (const k of keepers) await setRelease(t.db, cup, k.club, k.id, false, "ai", new Date());
    await askClubs({ DB: t.db }, cup, new Date());

    const view = await coachView();
    const shown = new Map(view.players.map((p) => [p.playerId, p]));
    expect(view.going.filter((id) => !shown.has(id))).toEqual([]);
    const younger = view.going.filter((id) => shown.get(id)!.age < 33);
    expect(younger.length).toBeGreaterThan(0);
    expect(younger.every((id) => shown.get(id)!.calledUp && !view.order.includes(id))).toBe(true);
    expect(view.autoLineup.starters.some((s) => younger.includes(s.playerId))).toBe(true);
    const lineup = { ...view.autoLineup, tactic: "balanced", hardness: "normal" };
    expect((await send("PUT", "lineup", { lineup })).status).toBe(200);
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
    await tickVeterans({ DB: t.db }, new Date());

    const o = await overview();
    const played = o.matches.find((m) => m.id === match.id)!;
    expect(played.status).toBe("simulated");
    expect(o.scorers.reduce((sum, s) => sum + s.goals, 0)).toBe(await count("SELECT COALESCE(SUM(goals), 0) AS n FROM veteran_players"));
    const starts = await count("SELECT COUNT(*) AS n FROM transactions WHERE type = 'veteran_fee' AND team_id = 'la-c1'");
    expect(o.mine!.club).toMatchObject({ starts, money: starts * 1000, favor: starts * 2 });
    expect(o.mine!.club.teaching.pct).toBe(starts * 2);

    const detail = await (await call(`/veteran-matches/${match.id}`)).json() as MatchDetail;
    expect(detail).toMatchObject({
      id: match.id, status: "simulated", isVeterans: true, round: 1, home_team_id: null, away_team_id: null,
      home_name: played.home.name, away_name: played.away.name, home_league: played.home.league, away_league: played.away.league, home_color: played.home.color, home_score: played.homeScore, away_score: played.awayScore,
    });
    expect(detail.home_lineup_data!.starters).toHaveLength(11);
    expect(detail.home_lineup_data!.starters[0]).toMatchObject({ club: expect.any(String), clubId: expect.any(String) });
    expect(detail.events.length).toBeGreaterThan(0);
    expect(detail.home_kit).toBeTruthy();
    expect((await call("/veteran-matches/nic")).status).toBe(404);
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
    expect(await playerVeteranSeasons(t.db, row!.player_id)).toEqual([{ season: 91, squad: "Stará garda Okres la", apps: 3, goals: 1 }]);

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
    const started = await admin("POST", "/start?votingDays=1&nominationDays=1");
    expect(started.status).toBe(200);
    expect(await started.json()).toMatchObject({ squads: 3, rounds: 6, told: 4 });
    expect((await admin("POST", "/start")).status).toBe(409);

    const step = async () => (await (await admin("POST", "/step")).json()) as { done: string };
    expect((await step()).done).toBe("Volba vedoucích skončila.");
    expect((await latestCup(t.db))!.status).toBe("nomination");
    expect((await step()).done).toBe("Nominace jsou uzavřené, kluby dostaly otázku, koho pustí.");
    expect((await step()).done).toBe("Hraje se 1. kolo.");
    expect(await (await admin("GET")).json()).toMatchObject({ cup: { status: "playing" }, squads: 3, played: 1, matches: 6 });
    for (let round = 2; round <= 6; round++) expect((await step()).done).toBe(`Hraje se ${round}. kolo.`);
    expect((await latestCup(t.db))!.status).toBe("finished");
    expect((await admin("POST", "/step")).status).toBe(409);
    expect((await admin("POST", "/cancel")).status).toBe(409);
  });

  it("posun kola se vyhne dni, kdy ligy hrají samy, jinak by hráči zůstali v klubech a kolo by se kontumovalo", async () => {
    await seed();
    await admin("POST", "/start");
    await admin("POST", "/step");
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
