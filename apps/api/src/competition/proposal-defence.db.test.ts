/** Obhajoba a doložení u návrhu na pokutu: co klub odešle, to všichni uvidí v programu zasedání. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { Bindings } from "../index";
import competitionRouter from "../routes/competition";
import { clearDistrictDb, createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const LEAGUE = "l-Prachatice";
const EVIDENCE = "3× kritika sudího v pozápasovém rozhovoru.";
const DEFENCE = "Sudí nám neuznal regulérní gól, řekl jsem jen pravdu.";

const app = new Hono<{ Bindings: Bindings }>();
app.route("/api", competitionRouter);

let ctx: DistrictTestDb;
let db: D1Database;

beforeAll(async () => { ctx = await createDistrictDb(); db = ctx.db; }, 120_000);
afterAll(async () => { await ctx.dispose(); });

beforeEach(async () => {
  await db.prepare("DELETE FROM competition_proposals").run();
  await clearDistrictDb(db);
  for (const id of ["accused", "proposer"]) await seedClub(db, { id });
}, 60_000);

const propose = (id: string, kind: string, evidence: string | null, target: string | null) => db.prepare(
  `INSERT INTO competition_proposals
     (id, league_id, season_number, kind, gesce, title, payload, proposed_by_team_id, target_team_id, evidence, opened_game_date)
   VALUES (?, ?, 91, ?, 'disciplinarni', 'Bod programu', '{}', 'proposer', ?, ?, '2027-01-12')`,
).bind(id, LEAGUE, kind, target, evidence).run();

const defend = (teamId: string, text: string) => app.request(
  `/api/teams/${teamId}/competition/proposals/fine/defence`,
  { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer x" }, body: JSON.stringify({ text }) },
  { DB: db, SESSION_KV: { get: async () => JSON.stringify({ userId: `u-${teamId}`, teamId: null }) } } as unknown as Bindings,
);

const listed = async (id: string) => {
  const res = await app.request(`/api/competition/${LEAGUE}/proposals`, {}, { DB: db } as unknown as Bindings);
  expect(res.status).toBe(200);
  const { proposals } = await res.json() as { proposals: Array<Record<string, unknown>> };
  return proposals.find((p) => p.id === id);
};

describe("návrh na pokutu v programu zasedání", () => {
  it("odeslaná obhajoba je u návrhu vidět", async () => {
    await propose("fine", "sanction", EVIDENCE, "accused");
    expect((await listed("fine"))?.defence).toBeNull();
    expect((await defend("accused", DEFENCE)).status).toBe(200);
    expect((await listed("fine"))?.defence).toBe(DEFENCE);
  });

  it("obhajobu za cizí klub napsat nejde", async () => {
    await propose("fine", "sanction", EVIDENCE, "accused");
    expect((await defend("proposer", DEFENCE)).status).toBe(409);
    expect((await listed("fine"))?.defence).toBeNull();
  });

  it("u pokuty je vidět, čím je doložená", async () => {
    await propose("fine", "sanction", EVIDENCE, "accused");
    expect((await listed("fine"))?.evidence).toBe(EVIDENCE);
  });

  it("kódy podmínek sponzora se jako doložení neposílají", async () => {
    await propose("sponsor", "sponsor", '["no_incidents"]', null);
    expect((await listed("sponsor"))?.evidence).toBeNull();
  });
});
