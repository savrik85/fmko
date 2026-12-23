/** Posun hostování a poháru ze svátků nad skutečnou databází. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTransferTestDb, insertTestPlayer, type TransferTestDb } from "../test-support/transfer-db";
import { shiftHolidayExtras } from "./holiday-extras";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

describe("posun hostování a poháru ze svátků", () => {
  let t: TransferTestDb;
  const run = (sql: string, ...binds: unknown[]) => t.db.prepare(sql).bind(...binds).run();
  const loan = async (id: string, until: string, status = "active") => {
    await insertTestPlayer(t.db, { id: `p-${id}`, teamId: "buyer-a" });
    if (status === "active") await run("UPDATE players SET loan_until = ?, loan_from_team_id = 'third-a' WHERE id = ?", until, `p-${id}`);
    await run("INSERT INTO loan_agreements (id, player_id, lender_team_id, borrower_team_id, started_at, until, status) VALUES (?, ?, 'third-a', 'buyer-a', '2026-11-01T16:00:00.000Z', ?, ?)", id, `p-${id}`, until, status);
  };
  const terms = async () => Object.fromEntries((await t.db.prepare(
    "SELECT la.id, la.until, p.loan_until FROM loan_agreements la JOIN players p ON p.id = la.player_id",
  ).all<{ id: string; until: string; loan_until: string | null }>()).results.map((r) => [r.id, [r.until, r.loan_until]]));

  beforeAll(async () => {
    t = await createTransferTestDb();
    await run("CREATE TABLE IF NOT EXISTS cup_matches (id TEXT PRIMARY KEY, status TEXT, scheduled_at TEXT)");
  });
  afterAll(async () => { await t.dispose(); });
  beforeEach(async () => {
    await t.reset();
    await run("DELETE FROM cup_matches");
    await loan("before", "2026-12-26T16:00:00.000Z");
    await loan("first", "2026-12-27T16:00:00.000Z");
    await loan("last", "2027-01-02T16:00:00.000Z");
    await loan("after", "2027-01-03T16:00:00.000Z");
    await loan("ended", "2026-12-31T16:00:00.000Z", "ended");
    await run("INSERT INTO cup_matches (id, status, scheduled_at) VALUES ('qf', 'scheduled', '2027-01-02T11:00:00.000Z'), ('played', 'simulated', '2026-12-28T11:00:00.000Z'), ('sf', 'scheduled', '2027-01-23T11:00:00.000Z')");
  });

  it("nanečisto jen vypíše plán", async () => {
    const before = await terms();
    const plan = await shiftHolidayExtras(t.db, { from: "2026-12-27", dryRun: true });
    expect([plan.loans.map((l) => l.id), plan.cupMatches.map((m) => m.id), plan.applied]).toEqual([["first", "last"], ["qf"], 0]);
    expect(await terms()).toEqual(before);
  });

  it("posune o týden smlouvu i hráče a pohár, podruhé už nic", async () => {
    expect((await shiftHolidayExtras(t.db, { from: "2026-12-27", dryRun: false })).applied).toBe(3);
    const same = (iso: string) => [iso, iso];
    expect(await terms()).toEqual({
      before: same("2026-12-26T16:00:00.000Z"), first: same("2027-01-03T16:00:00.000Z"), last: same("2027-01-09T16:00:00.000Z"),
      after: same("2027-01-03T16:00:00.000Z"), ended: ["2026-12-31T16:00:00.000Z", null],
    });
    const cup = await t.db.prepare("SELECT id, scheduled_at FROM cup_matches ORDER BY id").all<{ id: string; scheduled_at: string }>();
    expect(cup.results.map((r) => r.scheduled_at)).toEqual(["2026-12-28T11:00:00.000Z", "2027-01-09T11:00:00.000Z", "2027-01-23T11:00:00.000Z"]);
    expect(await shiftHolidayExtras(t.db, { from: "2026-12-27", dryRun: false })).toMatchObject({ loans: [], cupMatches: [], applied: 0 });
  });
});
