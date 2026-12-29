/**
 * Případy na stole funkcionářů: kdo o nich rozhoduje, do kdy a co platí, když nerozhodne nikdo.
 * Pravidla jsou společná pro všechny funkce, druh případu dodává jen následek a texty. Test proto
 * používá vlastní druh pravidla a nestojí na tom, co dělá výjimka pro starší hráče.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { Bindings } from "../index";
import competitionRouter from "../routes/competition";
import { executeDailyTick } from "../season/daily-tick";
import { clearDistrictDb, createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";
import { CASE_RULES } from "./case-rules";
import {
  CASE_OPEN_SQL, caseDecider, decideCase, expireCases, listCases, openCase, remindDeciders,
  type CaseRules, type GrantPlan,
} from "./cases";
import { CHAIR_HEAT_LIMIT, hasHeatedRelation } from "./conflict";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const SEASON = 91;
const LEAGUE = "l-Prachatice";
const MONDAY = "2027-01-11T16:00:00.000Z";
const THURSDAY = "2027-01-14T16:00:00.000Z";
const FRIDAY = "2027-01-15T16:00:00.000Z";

let ctx: DistrictTestDb;
let db: D1Database;
/** Následek povolení: klubu přibude koruna. Kolikrát se provedl, je tak vidět v databázi. */
const START_BUDGET = 1_000;
let grantPlan: () => { ok: true; details?: Record<string, unknown> } | Extract<GrantPlan, { ok: false }>;
const granted = async () => (await db.prepare("SELECT id, budget FROM teams WHERE budget != ? ORDER BY id").bind(START_BUDGET)
  .all<{ id: string; budget: number }>()).results.flatMap((t) => Array<string>(t.budget - START_BUDGET).fill(t.id));

const rules: CaseRules = {
  u21_older_players: {
    onTimeout: "granted",
    grant: async (database, c) => {
      const plan = grantPlan();
      return plan.ok ? { ...plan, statements: [
        database.prepare(`UPDATE teams SET budget = budget + 1 WHERE id = ? AND ${CASE_OPEN_SQL}`).bind(c.teamId, c.id),
      ] } : plan;
    },
    notice: (c) => ({ title: `Výsledek: ${c.status}`, body: c.reason ?? "bez důvodu", url: "/u21" }),
    line: (c, clubName) => `${clubName}: ${c.status}.`,
    publicDetails: (details) => ({ names: details.names }),
  },
};

beforeAll(async () => {
  // Rozhraní a ranní běh berou druhy případů odsud.
  CASE_RULES.u21_older_players = rules.u21_older_players;
  ctx = await createDistrictDb();
  db = ctx.db;
}, 120_000);
afterAll(async () => { await ctx.dispose(); });

beforeEach(async () => {
  grantPlan = () => ({ ok: true });
  await db.batch(["competition_cases", "competition_officials", "competition_governance", "competition_rules", "club_links"]
    .map((table) => db.prepare(`DELETE FROM ${table}`)));
  await clearDistrictDb(db);
  for (const id of ["president", "director", "club", "other"]) await seedClub(db, { id, players: 0, budget: START_BUDGET, gameDate: MONDAY });
  await db.batch([
    db.prepare("INSERT INTO competition_governance (league_id, enabled, enabled_from_season) VALUES (?, 1, ?)").bind(LEAGUE, SEASON),
    db.prepare("INSERT INTO competition_rules (id, league_id, season_number) VALUES ('r', ?, ?)").bind(LEAGUE, SEASON),
  ]);
  await elect("predseda", "president");
}, 60_000);

const elect = (role: string, teamId: string, status = "active") => db.prepare(
  "INSERT INTO competition_officials (id, league_id, role, team_id, season_number, status) VALUES (?, ?, ?, ?, ?, ?)",
).bind(`o-${role}`, LEAGUE, role, teamId, SEASON, status).run();
const heat = (a: string, b: string, value: number) => db.prepare(
  "INSERT INTO manager_relations (team_a_id, team_b_id, heat) VALUES (?, ?, ?)",
).bind(a, b, value).run();
/** Oba kluby patří jednomu člověku. */
const sameOwner = (...teamIds: string[]) => db.batch(teamIds.map((id) => db.prepare(
  "INSERT OR REPLACE INTO club_links (team_id, group_id) VALUES (?, ?)",
).bind(id, `g-${teamIds[0]}`)));
const open = async (teamId = "club", gameDate = MONDAY) => (await openCase(db, {
  leagueId: LEAGUE, seasonNumber: SEASON, kind: "u21_older_players", sourceKey: `${SEASON}-${teamId}`, teamId, gameDate,
  payload: { names: ["Jan Novák"], rating: 31 }, clubComment: "Zbylo nás osm.",
}))?.id ?? null;
const load = (id: string) => db.prepare("SELECT * FROM competition_cases WHERE id = ?").bind(id).first<Record<string, unknown>>();
const notices = async (teamId: string) => (await db.prepare(
  "SELECT title, body, action_url FROM notifications WHERE team_id = ? ORDER BY rowid",
).bind(teamId).all<{ title: string; body: string; action_url: string }>()).results;
const decide = (caseId: string, teamId: string, decision: "grant" | "reject" = "grant", reason = "") =>
  decideCase(db, { caseId, teamId, decision, reason, gameDate: THURSDAY }, rules);

describe("vyhrocený vztah", () => {
  it("platí od hranice a v obou směrech", async () => {
    await heat("club", "director", CHAIR_HEAT_LIMIT);
    await heat("other", "director", CHAIR_HEAT_LIMIT - 1);
    expect(await hasHeatedRelation(db, "director", "club")).toBe(true);
    expect(await hasHeatedRelation(db, "club", "director")).toBe(true);
    expect(await hasHeatedRelation(db, "director", "other")).toBe(false);
    expect(await hasHeatedRelation(db, "director", "president")).toBe(false);
  });
});

describe("kdo o případu rozhoduje", () => {
  const decider = (teamId: string) => caseDecider(db, { leagueId: LEAGUE, seasonNumber: SEASON, department: "u21", teamId });

  it("ředitel, a dokud není zvolený, prezident", async () => {
    expect(await decider("club")).toEqual({ teamId: "president", asPresident: true });
    await elect("u21", "director");
    expect(await decider("club")).toEqual({ teamId: "director", asPresident: false });
  });

  it("o klubu ředitele a o klubu, se kterým má vyhrocený vztah, prezident", async () => {
    await elect("u21", "director");
    await heat("club", "director", 60);
    await heat("director", "other", 59);
    expect(await decider("director")).toEqual({ teamId: "president", asPresident: true });
    expect(await decider("club")).toEqual({ teamId: "president", asPresident: true });
    expect(await decider("other")).toEqual({ teamId: "director", asPresident: false });
  });

  it("když nesmí ani prezident, nikdo", async () => {
    expect(await decider("president")).toBeNull();
    await heat("club", "president", 75);
    expect(await decider("club")).toBeNull();
  });

  it("o druhém klubu stejného majitele ředitel nerozhoduje, a když je to i klub prezidenta, nikdo", async () => {
    await elect("u21", "director");
    await sameOwner("director", "club");
    expect(await decider("club")).toEqual({ teamId: "president", asPresident: true });
    expect(await decider("other")).toEqual({ teamId: "director", asPresident: false });
    await sameOwner("director", "club", "president");
    expect(await decider("club")).toBeNull();
  });

  it("pozastavený ředitel nerozhoduje a prezident ho nezastupuje", async () => {
    await elect("u21", "director", "suspended");
    expect(await decider("club")).toBeNull();
  });
});

describe("rozhodnutí", () => {
  it("povolení provede následek, zapíše, kdo rozhodl, a dá klubu vědět", async () => {
    await elect("u21", "director");
    grantPlan = () => ({ ok: true, details: { untilWeek: 14 } });
    const id = (await open())!;
    expect(await decide(id, "director", "grant", "Ať máte z čeho hrát.")).toEqual({ ok: true });
    expect(await granted()).toEqual(["club"]);
    expect(await load(id)).toMatchObject({
      status: "granted", decided_by_team_id: "director", as_president: 0, decision: "grant", reason: "Ať máte z čeho hrát.", decided_game_date: THURSDAY,
    });
    expect(JSON.parse((await load(id))!.payload as string)).toEqual({ names: ["Jan Novák"], rating: 31, untilWeek: 14 });
    expect(await notices("club")).toEqual([{ title: "Výsledek: granted", body: "Ať máte z čeho hrát.", action_url: "/u21" }]);
  });

  it("zamítnutí následek neprovede a klub smí požádat znovu", async () => {
    const id = (await open())!;
    expect(await open()).toBeNull();
    expect(await decide(id, "president", "reject", "Hráčů máte dost v áčku.")).toEqual({ ok: true });
    expect(await granted()).toEqual([]);
    expect(await load(id)).toMatchObject({ status: "rejected", as_president: 1, reason: "Hráčů máte dost v áčku." });
    expect(await open()).toEqual(expect.any(String));
  });

  it("povolená žádost druhou nepustí", async () => {
    await decide((await open())!, "president");
    expect(await open()).toBeNull();
  });

  it("cizí klub rozhodnout nemůže, ani klub, kterého se případ týká", async () => {
    const id = (await open())!;
    expect(await decide(id, "other")).toMatchObject({ ok: false, status: 403 });
    expect(await decide(id, "club")).toMatchObject({ ok: false, status: 403 });
    expect(await load(id)).toMatchObject({ status: "open", decided_by_team_id: null });
    expect(await granted()).toEqual([]);
  });

  it("podruhé se nerozhoduje a neznámý případ neexistuje", async () => {
    const id = (await open())!;
    await decide(id, "president");
    expect(await decide(id, "president", "reject", "Rozmyslel jsem si to.")).toMatchObject({ ok: false, status: 409 });
    expect(await granted()).toEqual(["club"]);
    expect(await decide("nic", "president")).toMatchObject({ ok: false, status: 404 });
  });

  it("dvojklik ani dvě otevřená okna následek neprovedou dvakrát", async () => {
    const id = (await open())!;
    const results = await Promise.all([decide(id, "president"), decide(id, "president")]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await granted()).toEqual(["club"]);
    expect(await notices("club")).toHaveLength(1);
  });

  it("když následek spadne, případ zůstane na stole", async () => {
    const id = (await open())!;
    grantPlan = () => { throw new Error("databáze neodpověděla"); };
    await expect(decide(id, "president", "grant", "Jen do toho.")).rejects.toThrow("databáze neodpověděla");
    expect(await load(id)).toMatchObject({ status: "open", decided_by_team_id: null, as_president: 0, decision: null, reason: null, decided_game_date: null });
    expect(await notices("club")).toEqual([]);
    grantPlan = () => ({ ok: true });
    expect(await decide(id, "president")).toEqual({ ok: true });
  });

  it("když už není co povolit, případ se uzavře a žádost se nepočítá", async () => {
    const id = (await open())!;
    grantPlan = () => ({ ok: false, note: "Nikdo z vybraných hráčů už jít nemůže." });
    expect(await decide(id, "president")).toEqual({ ok: true });
    expect(await load(id)).toMatchObject({ status: "closed", reason: "Nikdo z vybraných hráčů už jít nemůže." });
    expect(await notices("club")).toHaveLength(1);
    expect(await open()).toEqual(expect.any(String));
  });
});

describe("lhůta tří dnů", () => {
  it("žádost z pondělí jde rozhodnout ještě ve čtvrtek a v pátek začne platit sama", async () => {
    const id = (await open())!;
    expect(await load(id)).toMatchObject({ decide_by: "2027-01-14" });
    expect(await expireCases(db, THURSDAY, rules)).toBe(0);
    expect(await expireCases(db, FRIDAY, rules)).toBe(1);
    expect(await expireCases(db, FRIDAY, rules)).toBe(0);
    expect(await granted()).toEqual(["club"]);
    expect(await load(id)).toMatchObject({ status: "granted", decided_by_team_id: null, decision: null, reason: null, decided_game_date: FRIDAY });
    expect(await notices("club")).toHaveLength(1);
  });

  it("platí i u případu, o kterém nemá kdo rozhodnout", async () => {
    await open("president");
    expect(await expireCases(db, FRIDAY, rules)).toBe(1);
    expect(await granted()).toEqual(["president"]);
  });

  it("druh, u kterého nic neplatí samo, se po lhůtě zamítne", async () => {
    const id = (await open())!;
    expect(await expireCases(db, FRIDAY, { u21_older_players: { ...rules.u21_older_players!, onTimeout: "rejected" } })).toBe(1);
    expect(await load(id)).toMatchObject({ status: "rejected", decided_by_team_id: null });
    expect(await granted()).toEqual([]);
  });

  it("jeden spadlý případ nezdrží ostatní a zkusí se příští ráno", async () => {
    const broken = (await open("club"))!;
    await open("other");
    let calls = 0;
    grantPlan = () => { calls += 1; if (calls === 1) throw new Error("databáze neodpověděla"); return { ok: true }; };
    expect(await expireCases(db, FRIDAY, rules)).toBe(1);
    const openIds = (await db.prepare("SELECT id FROM competition_cases WHERE status = 'open'").all<{ id: string }>()).results.map((r) => r.id);
    expect(openIds).toHaveLength(1);
    expect(await expireCases(db, "2027-01-16T16:00:00.000Z", rules)).toBe(1);
    expect(await load(broken)).toMatchObject({ status: "granted" });
  });
});

describe("připomínka tomu, kdo rozhoduje", () => {
  const reminders = async (teamId: string) => (await notices(teamId)).map((n) => [n.body, n.action_url]);

  it("přijde jedna za den, ať je případů kolik chce", async () => {
    await elect("u21", "director");
    await open("club");
    await open("other");
    expect(await remindDeciders(db, "2027-01-12T16:00:00.000Z")).toBe(1);
    expect(await remindDeciders(db, "2027-01-12T16:00:00.000Z")).toBe(0);
    expect(await reminders("director")).toEqual([["Na stole máš 2 případy.", "/soutez?odbor=u21"]]);
    expect(await remindDeciders(db, "2027-01-13T16:00:00.000Z")).toBe(1);
    expect(await reminders("president")).toEqual([]);
  });

  it("jeden případ má správný tvar a rozhodnutý se nepřipomíná", async () => {
    const id = (await open())!;
    await remindDeciders(db, "2027-01-12T16:00:00.000Z");
    expect(await reminders("president")).toEqual([["Na stole máš 1 případ.", "/soutez?odbor=u21"]]);
    await decide(id, "president");
    expect(await remindDeciders(db, "2027-01-13T16:00:00.000Z")).toBe(0);
  });

  it("když nikdo rozhodnout nesmí, nechodí nikomu", async () => {
    await open("president");
    expect(await remindDeciders(db, "2027-01-12T16:00:00.000Z")).toBe(0);
  });

  it("jeden vadný případ nezdrží ostatní", async () => {
    const broken = (await open("club"))!;
    await open("other");
    await db.prepare("UPDATE competition_cases SET payload = 'neplatný zápis' WHERE id = ?").bind(broken).run();
    expect(await remindDeciders(db, "2027-01-12T16:00:00.000Z")).toBe(1);
    expect(await reminders("president")).toEqual([["Na stole máš 1 případ.", "/soutez?odbor=u21"]]);
  });
});

describe("konec sezóny", () => {
  it("první ranní běh nové sezóny starý případ uzavře bez následku, i když podle data lhůta ještě běží", async () => {
    // Herní datum se s novou sezónou vrací zpátky, lhůta by jinak doběhla až za několik týdnů.
    const id = (await open())!;
    const NEW_YEAR = "2027-01-02T16:00:00.000Z";
    expect(await expireCases(db, NEW_YEAR, rules)).toBe(0);
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO seasons (id, number, status) VALUES ('s-next', ?, 'finished')").bind(SEASON + 1),
      db.prepare("UPDATE leagues SET season_id = 's-next' WHERE id = ?").bind(LEAGUE),
    ]);
    expect(await expireCases(db, NEW_YEAR, rules)).toBe(1);
    expect(await load(id)).toMatchObject({ status: "closed", decided_by_team_id: null, decided_game_date: NEW_YEAR, reason: "Sezóna skončila, žádost už neplatí." });
    expect(await granted()).toEqual([]);
    expect(await notices("club")).toMatchObject([{ body: "Sezóna skončila, žádost už neplatí." }]);
  });
});

describe("co kdo vidí", () => {
  const list = (viewerTeamId: string | null) => listCases(db, { leagueId: LEAGUE, seasonNumber: SEASON, department: "u21", viewerTeamId }, rules);

  it("otevřený případ vidí jen ten, kdo o něm rozhoduje, a klub, kterého se týká", async () => {
    await elect("u21", "director");
    await open();
    expect((await list("director")).open).toMatchObject([{ team: { id: "club", name: "Klub club" }, canDecide: true, decideBy: "2027-01-14", clubComment: "Zbylo nás osm.", details: { rating: 31 } }]);
    expect((await list("club")).open).toMatchObject([{ team: { id: "club" }, canDecide: false }]);
    expect((await list("other")).open).toEqual([]);
    expect((await list("president")).open).toEqual([]);
    expect((await list(null)).open).toEqual([]);
  });

  it("rozhodnutý vidí všichni, i s důvodem a jménem, ale bez neveřejných údajů", async () => {
    await decide((await open())!, "president", "reject", "Hráčů máte dost v áčku.");
    const seen = await list(null);
    expect(seen.open).toEqual([]);
    expect(seen.decided).toMatchObject([{
      status: "rejected", reason: "Hráčů máte dost v áčku.", asPresident: true, team: { id: "club" },
      decidedBy: { teamId: "president", teamName: "Klub president", managerName: "Josef Trenérpresident" },
    }]);
    expect(seen.decided[0].details).toEqual({ names: ["Jan Novák"] });
  });

  it("nahoře je to, co se rozhodlo naposled, i když to bylo ve stejný den", async () => {
    for (const [id, decision] of [["a", "reject"], ["b", "grant"]] as const) {
      await db.prepare("UPDATE competition_cases SET id = ? WHERE id = ?").bind(id, await open()).run();
      await decide(id, "president", decision, "Hráčů máte dost v áčku.");
    }
    expect((await list(null)).decided.map((c) => c.status)).toEqual(["granted", "rejected"]);
  });

  it("vzkaz klubu funkcionáři zůstane i po rozhodnutí jen mezi nimi", async () => {
    await decide((await open())!, "president", "reject", "Hráčů máte dost v áčku.");
    const comment = async (viewer: string | null) => (await list(viewer)).decided[0].clubComment;
    expect(await comment(null)).toBeNull();
    expect(await comment("other")).toBeNull();
    expect(await comment("club")).toBe("Zbylo nás osm.");
    expect(await comment("president")).toBe("Zbylo nás osm.");
  });
});

describe("rozhraní", () => {
  const app = new Hono<{ Bindings: Bindings }>().route("/api", competitionRouter);
  const call = async (path: string, userId: string | null, body?: unknown) => {
    const res = await app.request(path, {
      method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body),
      headers: { "Content-Type": "application/json", ...(userId ? { Authorization: "Bearer x" } : {}) },
    }, { DB: db, SESSION_KV: { get: async () => JSON.stringify({ userId, teamId: null }) } } as unknown as Bindings);
    return { status: res.status, body: await res.json() as any };
  };
  const decisionOf = (teamId: string, caseId: string) => `/api/teams/${teamId}/competition/cases/${caseId}/decision`;

  it("zamítnutí bez pořádného důvodu a nesmyslné rozhodnutí neprojdou", async () => {
    const id = (await open())!;
    expect(await call(decisionOf("president", id), "u-president", { decision: "reject", reason: "ne" })).toMatchObject({ status: 400, body: { error: expect.stringContaining("aspoň 10 znaků") } });
    expect((await call(decisionOf("president", id), "u-president", { decision: "maybe" })).status).toBe(400);
    expect(await load(id)).toMatchObject({ status: "open" });
  });

  it("důvod se uloží na jeden řádek a prázdné řádky se do délky nepočítají", async () => {
    // Zpravodaj dělí článek po řádcích: řádek s odrážkou by v něm vypadal jako další rozhodnutí.
    const id = (await open())!;
    expect((await call(decisionOf("president", id), "u-president", { decision: "reject", reason: `ne${"\n".repeat(9)}ne` })).status).toBe(400);
    expect((await call(decisionOf("president", id), "u-president", { decision: "reject", reason: " Hráčů máte dost.\n\n• Klub other přišel o body. " })).status).toBe(200);
    expect(await load(id)).toMatchObject({ reason: "Hráčů máte dost. • Klub other přišel o body." });
  });

  it("rozhoduje jen ten, komu případ patří, a jen za svůj klub", async () => {
    const id = (await open())!;
    expect((await call(decisionOf("other", id), "u-other", { decision: "reject", reason: "Prostě ne a hotovo." })).status).toBe(403);
    expect((await call(decisionOf("president", id), "u-other", { decision: "reject", reason: "Prostě ne a hotovo." })).status).toBe(403);
    expect((await call(decisionOf("president", id), "u-president", { decision: "reject", reason: "Prostě ne a hotovo." })).status).toBe(200);
    expect(await load(id)).toMatchObject({ status: "rejected", reason: "Prostě ne a hotovo.", decided_game_date: MONDAY });
    expect((await call(decisionOf("president", id), "u-president", { decision: "reject", reason: "Prostě ne a hotovo." })).status).toBe(409);
  });

  it("seznam se řídí přihlášením, ne klubem v adrese", async () => {
    await open();
    const path = (teamId: string) => `/api/competition/${LEAGUE}/cases?department=u21&teamId=${teamId}`;
    expect((await call(path("president"), "u-president")).body.open).toHaveLength(1);
    expect((await call(path("president"), "u-other")).body.open).toHaveLength(0);
    expect((await call(path("president"), null)).body.open).toHaveLength(0);
  });

  it("odznak počítá jen případy, o kterých klub rozhoduje", async () => {
    await open();
    expect((await call("/api/teams/president/competition/pending", "u-president")).body.cases).toBe(1);
    expect((await call("/api/teams/club/competition/pending", "u-club")).body.cases).toBe(0);
  });

  it("vadný případ odznaku nevezme ostatní případy", async () => {
    const broken = (await open("club"))!;
    await open("other");
    await db.prepare("UPDATE competition_cases SET payload = 'neplatný zápis' WHERE id = ?").bind(broken).run();
    expect(await call("/api/teams/president/competition/pending", "u-president")).toMatchObject({ status: 200, body: { cases: 1 } });
  });

  it("když se případy nenačtou vůbec, hlasování na odznaku zůstane", async () => {
    await db.prepare(
      `INSERT INTO competition_proposals (id, league_id, season_number, kind, gesce, title, proposed_by_team_id, opened_game_date)
       VALUES ('p', ?, ?, 'win_bonus', 'hospodarska', 'Odměna za výhru', 'club', ?)`,
    ).bind(LEAGUE, SEASON, MONDAY).run();
    await db.prepare("ALTER TABLE competition_cases RENAME TO competition_cases_away").run();
    try {
      expect(await call("/api/teams/president/competition/pending", "u-president")).toMatchObject({ status: 200, body: { toVote: 1, cases: 0 } });
    } finally {
      await db.prepare("ALTER TABLE competition_cases_away RENAME TO competition_cases").run();
      await db.prepare("DELETE FROM competition_proposals").run();
    }
  });
});

/** Celý ranní běh nechá po sobě řádky v desítkách tabulek, proto má databázi jen pro sebe. */
describe("ranní běh", () => {
  let own: DistrictTestDb;
  beforeAll(async () => {
    own = await createDistrictDb();
    // Sloupec, který migrace v repu nemají a databáze hry ano.
    await own.db.prepare("ALTER TABLE teams ADD COLUMN training_days TEXT").run();
  }, 120_000);
  afterAll(async () => { await own.dispose(); });
  beforeEach(async () => {
    await own.db.batch(["competition_cases", "competition_officials"].map((table) => own.db.prepare(`DELETE FROM ${table}`)));
    await clearDistrictDb(own.db);
  }, 60_000);

  it("uzavře případy po lhůtě a připomene ty otevřené", async () => {
    for (const id of ["president", "club", "other"]) await seedClub(own.db, { id, players: 0, gameDate: THURSDAY });
    const openAt = (teamId: string, gameDate: string) => openCase(own.db, {
      leagueId: LEAGUE, seasonNumber: SEASON, kind: "u21_older_players", sourceKey: `${SEASON}-${teamId}`, teamId, gameDate, payload: { playerIds: [] },
    });
    await openAt("other", MONDAY);
    await openAt("club", THURSDAY);
    await own.db.batch([
      own.db.prepare("INSERT INTO competition_officials (id, league_id, role, team_id, season_number) VALUES ('o', ?, 'predseda', 'president', ?)").bind(LEAGUE, SEASON),
      // Herní den = skutečný den + posun hodin; posun nula znamená právě předané datum.
      own.db.prepare("INSERT OR REPLACE INTO game_clock (id, offset_days) VALUES (1, 0)"),
    ]);
    const env = { DB: own.db, CACHE_KV: { get: async () => null, put: async () => undefined, delete: async () => undefined } } as unknown as Bindings;
    await executeDailyTick(env, new Date("2027-01-15T04:00:00.000Z"), {});

    const left = (await own.db.prepare("SELECT team_id FROM competition_cases WHERE status = 'open'").all<{ team_id: string }>()).results;
    expect(left.map((r) => r.team_id)).toEqual(["club"]);
    const reminders = (await own.db.prepare("SELECT body FROM notifications WHERE team_id = 'president' AND title = 'Grémium soutěže'").all<{ body: string }>()).results;
    expect(reminders.map((r) => r.body)).toEqual(["Na stole máš 1 případ."]);
  }, 60_000);
});
