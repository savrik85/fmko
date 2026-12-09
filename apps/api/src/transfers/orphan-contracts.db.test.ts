/**
 * Oprava smluv, které zůstaly na dočasném týmu po převzetí AI klubu (E2E 2026-12-09, F5),
 * na skutečné D1 (Miniflare, všechny migrace).
 *
 * Založení klubu s převzetím dalo počáteční smlouvy kádru dočasnému týmu a ten pak smazalo.
 * Smlouvy zůstaly aktivní u klubu, který neexistuje, a kariéra hráče si k nim dovyrobila
 * druhou smlouvu s datem prvního otevření karty. Oprava má dát data do stavu, jaký by byl
 * bez chyby: smlouva u převzatého klubu od založení, odchod podle toho, co se hráči stalo.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";
import { repairOrphanContracts } from "./orphan-contracts";

let mf: Miniflare;
let db: D1Database;

const FOUNDED = "2026-07-01 09:33:55";

type ContractRow = {
  id: string; player_id: string; team_id: string; season_id: string; joined_at: string;
  left_at: string | null; join_type: string; leave_type: string | null; is_active: number;
};

async function contractsOf(playerId: string): Promise<ContractRow[]> {
  const rows = await db.prepare(
    "SELECT id, player_id, team_id, season_id, joined_at, left_at, join_type, leave_type, is_active FROM player_contracts WHERE player_id = ? ORDER BY joined_at, id",
  ).bind(playerId).all<ContractRow>();
  return rows.results;
}

async function snapshot(): Promise<ContractRow[]> {
  const rows = await db.prepare(
    "SELECT id, player_id, team_id, season_id, joined_at, left_at, join_type, leave_type, is_active FROM player_contracts ORDER BY id",
  ).all<ContractRow>();
  return rows.results;
}

function contract(
  id: string, playerId: string, teamId: string, joinedAt: string,
  extra: { seasonId?: string; joinType?: string; isActive?: number; leftAt?: string | null; leaveType?: string | null; createdAt?: string } = {},
) {
  return db.prepare(
    `INSERT INTO player_contracts (id, player_id, team_id, season_id, joined_at, left_at, join_type, leave_type, fee, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
  ).bind(
    id, playerId, teamId, extra.seasonId ?? "season-2", joinedAt, extra.leftAt ?? null, extra.joinType ?? "generated",
    extra.leaveType ?? null, extra.isActive ?? 1, extra.createdAt ?? joinedAt,
  );
}

function player(id: string, teamId: string, loanFrom: string | null = null) {
  return db.prepare(
    `INSERT INTO players (id, team_id, loan_from_team_id, first_name, last_name, age, position, overall_rating, skills, physical, personality, life_context, avatar)
     VALUES (?, ?, ?, 'Jan', 'Novák', 24, 'MID', 40, '{}', '{}', '{}', '{}', '{}')`,
  ).bind(id, teamId, loanFrom);
}

function arrivalNews(id: string, teamId: string, createdAt: string) {
  return db.prepare(
    "INSERT INTO news (id, league_id, team_id, type, headline, body, created_at) VALUES (?, 'league-1', ?, 'manager_arrival', 'Nový trenér', 'Přichází nový trenér.', ?)",
  ).bind(id, teamId, createdAt);
}

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"],
  });
  db = await mf.getD1Database("DB");
  const dir = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(new URL(file, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " "));
  }
  const villages = await db.prepare("SELECT id FROM villages ORDER BY id LIMIT 3").all<{ id: string }>();
  const [v1, v2, v3] = villages.results.map((v) => v.id);

  await db.batch([
    db.prepare("INSERT INTO users (id, email, password_hash) VALUES ('test-owner', 'owner@test.cz', 'x'), ('test-ai', 'ai@test.cz', 'x')"),
    db.prepare("INSERT OR IGNORE INTO seasons (id, number, status) VALUES ('season-1', 1, 'finished'), ('season-2', 2, 'active')"),
    db.prepare("INSERT INTO teams (id, user_id, village_id, name) VALUES ('club', 'test-owner', ?, 'SK Převzatý')").bind(v1),
    db.prepare("INSERT INTO teams (id, user_id, village_id, name, parent_team_id) VALUES ('club-u21', 'test-owner', ?, 'SK Převzatý U21', 'club')").bind(v1),
    db.prepare("INSERT INTO teams (id, user_id, village_id, name) VALUES ('other', 'test-ai', ?, 'TJ Soused')").bind(v2),
    db.prepare("INSERT INTO teams (id, user_id, village_id, name) VALUES ('club2', 'test-ai', ?, 'FK Druhý')").bind(v3),
  ]);

  await db.batch([
    player("p-stay", "club"),
    player("p-u21", "club-u21"),
    player("p-loan", "other", "club"),
    player("p-dup", "club"),
    player("p-dup-u21", "club-u21"),
    player("p-sold-lazy", "other"),
    player("p-sold", "other"),
    player("p-bystander", "club"),
    player("p-unknown-club", "other"),
    db.prepare("INSERT INTO departed_players (id, first_name, last_name, position, left_at, team_id) VALUES ('p-gone', 'Petr', 'Odešlý', 'DEF', '2026-08-01T10:00:00Z', 'club')"),
  ]);

  await db.batch([
    // Skupina tmp-1: kádr založený 1. 7. a převzatý klub „club“ (zpráva o příchodu trenéra o pár vteřin později).
    contract("o-stay", "p-stay", "tmp-1", FOUNDED, { seasonId: "season-1" }),
    contract("o-u21", "p-u21", "tmp-1", FOUNDED, { seasonId: "season-1" }),
    contract("o-loan", "p-loan", "tmp-1", FOUNDED, { seasonId: "season-1" }),
    contract("loan-at-other", "p-loan", "other", "2026-11-07T16:00:00.000Z", { joinType: "loan" }),
    contract("o-dup", "p-dup", "tmp-1", FOUNDED, { seasonId: "season-1" }),
    contract("lazy-dup", "p-dup", "club", "2026-09-07 16:27:20"),
    contract("o-dup-u21", "p-dup-u21", "tmp-1", FOUNDED, { seasonId: "season-1" }),
    contract("lazy-dup-u21", "p-dup-u21", "club-u21", "2026-09-08 10:00:00"),
    contract("o-sold-lazy", "p-sold-lazy", "tmp-1", FOUNDED, { seasonId: "season-1" }),
    contract("lazy-sold", "p-sold-lazy", "club", "2026-07-20 08:00:00", { isActive: 0, leftAt: "2026-09-16T16:00:00.000Z", leaveType: "transfer" }),
    contract("transfer-sold-lazy", "p-sold-lazy", "other", "2026-09-16T16:00:00.000Z", { joinType: "transfer" }),
    contract("o-sold", "p-sold", "tmp-1", FOUNDED, { seasonId: "season-1" }),
    contract("transfer-sold", "p-sold", "other", "2026-11-04T16:00:00.000Z", { joinType: "transfer" }),
    contract("o-gone", "p-gone", "tmp-1", FOUNDED, { seasonId: "season-1" }),
    contract("lazy-gone", "p-gone", "club", "2026-07-10 15:23:47", { isActive: 0, leftAt: "2026-08-01T10:00:00Z", leaveType: "released" }),
    contract("o-vanished", "p-vanished", "tmp-1", FOUNDED, { seasonId: "season-1" }),
    contract("bystander", "p-bystander", "club", "2026-05-01 12:00:00"),
    arrivalNews("news-club", "club", "2026-07-01T09:34:02Z"),
    arrivalNews("news-other-later", "other", "2026-07-01T12:00:00Z"),

    // Skupina tmp-2: z kádru už nikdo nehraje, klub určí jen zpráva o příchodu trenéra.
    contract("o-gone2", "p-gone2", "tmp-2", "2026-10-01 16:25:59", { seasonId: "season-2" }),
    arrivalNews("news-club2", "club2", "2026-10-01T16:26:10Z"),

    // Skupina tmp-3: žádná zpráva o převzetí, není jisté, čí smlouva to je. Zůstane, jak je.
    contract("o-unknown-club", "p-unknown-club", "tmp-3", "2026-11-20 08:00:00", { seasonId: "season-2" }),
  ]);
}, 120_000);

afterAll(async () => {
  await mf.dispose();
});

describe("oprava smluv dočasných týmů po převzetí AI klubu", () => {
  it("náhled nic nezapíše a spočítá, co by se stalo", async () => {
    const before = await snapshot();
    const report = await repairOrphanContracts(db, { apply: false });

    expect(report.apply).toBe(false);
    expect(report.orphanContracts).toBe(11);
    expect(report.actions).toEqual({ repoint: 3, merge: 3, close: 1, delete: 3 });
    expect(report.groups.map((g) => [g.tempTeamId, g.clubId, g.clubName, g.contracts, g.actions])).toEqual([
      ["tmp-1", "club", "SK Převzatý", 9, { repoint: 3, merge: 3, close: 1, delete: 2 }],
      ["tmp-2", "club2", "FK Druhý", 1, { repoint: 0, merge: 0, close: 0, delete: 1 }],
    ]);
    expect(report.unresolvedGroups.map((g) => [g.tempTeamId, g.contracts])).toEqual([["tmp-3", 1]]);
    expect(await snapshot()).toEqual(before);
  });

  it("dá smlouvy do stavu, jaký by byl bez chyby", async () => {
    const report = await repairOrphanContracts(db, { apply: true });
    expect(report.actions).toEqual({ repoint: 3, merge: 3, close: 1, delete: 3 });

    // Hráč v klubu: smlouva od založení u převzatého klubu, pořád aktivní.
    expect(await contractsOf("p-stay")).toMatchObject([
      { id: "o-stay", team_id: "club", joined_at: FOUNDED, season_id: "season-1", is_active: 1, left_at: null },
    ]);
    // Hráč přesunutý do U21: smlouva patří klubu stejně jako u hráčů bez chyby.
    expect(await contractsOf("p-u21")).toMatchObject([{ id: "o-u21", team_id: "club", is_active: 1 }]);
    // Hráč na hostování: smlouva mateřského klubu běží dál, hostování zůstane.
    expect(await contractsOf("p-loan")).toMatchObject([
      { id: "o-loan", team_id: "club", is_active: 1 },
      { id: "loan-at-other", team_id: "other", join_type: "loan", is_active: 1 },
    ]);
    // Dovyrobená smlouva z kariéry zmizí, zůstane jedna od založení.
    expect(await contractsOf("p-dup")).toMatchObject([
      { id: "o-dup", team_id: "club", joined_at: FOUNDED, season_id: "season-1", join_type: "generated", is_active: 1 },
    ]);
    expect(await contractsOf("p-dup-u21")).toMatchObject([{ id: "o-dup-u21", team_id: "club", is_active: 1 }]);
    // Prodaný hráč s dovyrobenou smlouvou: odchod se převezme z ní.
    expect(await contractsOf("p-sold-lazy")).toMatchObject([
      { id: "o-sold-lazy", team_id: "club", joined_at: FOUNDED, is_active: 0, left_at: "2026-09-16T16:00:00.000Z", leave_type: "transfer" },
      { id: "transfer-sold-lazy", team_id: "other", join_type: "transfer", is_active: 1 },
    ]);
    // Prodaný hráč bez dovyrobené smlouvy: smlouva skončí dnem přestupu.
    expect(await contractsOf("p-sold")).toMatchObject([
      { id: "o-sold", team_id: "club", joined_at: FOUNDED, is_active: 0, left_at: "2026-11-04T16:00:00.000Z", leave_type: "transfer" },
      { id: "transfer-sold", team_id: "other", is_active: 1 },
    ]);
    // Hráč, který ve hře už není: smlouva dočasného týmu pryč, ostatní jeho smlouvy zůstanou.
    expect(await contractsOf("p-gone")).toMatchObject([{ id: "lazy-gone", team_id: "club", is_active: 0 }]);
    expect(await contractsOf("p-vanished")).toEqual([]);
    expect(await contractsOf("p-gone2")).toEqual([]);
    // Cizí smlouvy beze změny, nejistá skupina beze změny.
    expect(await contractsOf("p-bystander")).toMatchObject([{ id: "bystander", team_id: "club", joined_at: "2026-05-01 12:00:00", is_active: 1 }]);
    expect(await contractsOf("p-unknown-club")).toMatchObject([{ id: "o-unknown-club", team_id: "tmp-3", is_active: 1 }]);
  });

  it("opakované spuštění už nic nemění", async () => {
    const before = await snapshot();
    const report = await repairOrphanContracts(db, { apply: true });

    expect(report.orphanContracts).toBe(1);
    expect(report.actions).toEqual({ repoint: 0, merge: 0, close: 0, delete: 0 });
    expect(report.unresolvedGroups.map((g) => g.tempTeamId)).toEqual(["tmp-3"]);
    expect(await snapshot()).toEqual(before);
  });
});
