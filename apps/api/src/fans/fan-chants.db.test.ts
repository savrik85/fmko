import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Miniflare } from "miniflare";

const answers: string[] = [];
const prompts: string[] = [];
vi.mock("../lib/ai-provider", () => ({
  aiContextFromEnv: vi.fn(async () => ({ provider: "gemini" })),
  generateText: vi.fn(async (_ctx: unknown, prompt: string) => { prompts.push(prompt); return answers.shift() ?? null; }),
}));

import { tikChoralu, zalozDomaciChoral } from "./fan-chants";
import { findFaultyChants } from "./fan-chant-repair";
import { resetFanWriter } from "./fan-writer";
import type { FanGroupRow } from "./fan-group-generator";

let miniflare: Miniflare;
let db: D1Database;

const kotel: FanGroupRow = {
  id: "g1", team_id: "t1", kind: "kotel", name: "Kotel", share: 0.3, size: 40, mood: 60, heat: 20,
  passion: 70, aggression: 30, loyalty: 60, spending: 40, noise: 50, sector: "sever",
  closed_matches: 0, ticket_discount: 0, core: 10, leader_id: null,
};

beforeAll(async () => {
  miniflare = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"],
  });
  db = await miniflare.getD1Database("DB");
  await db.exec("CREATE TABLE villages (id TEXT PRIMARY KEY, name TEXT, district TEXT, population INTEGER)");
  await db.exec("CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT, village_id TEXT, tactic TEXT, league_id TEXT, team_type TEXT, team_nickname TEXT)");
  await db.exec("CREATE TABLE stadiums (team_id TEXT PRIMARY KEY, toilets INTEGER, roof INTEGER, refreshments INTEGER, stands INTEGER, ultras_stand INTEGER, pitch_condition INTEGER)");
  await db.exec("CREATE TABLE fan_campaigns (team_id TEXT, kind TEXT, target_name TEXT, status TEXT)");
  await db.exec("CREATE TABLE fan_group_players (group_id TEXT, player_id TEXT, stance TEXT)");
  await db.exec("CREATE TABLE players (id TEXT PRIMARY KEY, first_name TEXT, last_name TEXT, status TEXT, team_id TEXT, position TEXT, age INTEGER, physical TEXT, life_context TEXT)")
  await db.exec("CREATE TABLE transfer_offers (player_id TEXT, to_team_id TEXT, status TEXT)")
  await db.exec("CREATE TABLE sponsor_contracts (team_id TEXT, sponsor_name TEXT, category TEXT, status TEXT)");
  await db.exec("CREATE TABLE managers (team_id TEXT PRIMARY KEY, name TEXT)");
  await db.exec("CREATE TABLE fan_rivalries (id TEXT, team_a TEXT, team_b TEXT, heat INTEGER, fights INTEGER, incidents INTEGER, last_game_date TEXT, history TEXT)");
  await db.exec("CREATE TABLE matches (home_team_id TEXT, away_team_id TEXT, home_score INTEGER, away_score INTEGER, simulated_at TEXT, created_at TEXT, events TEXT)");
  await db.prepare(`CREATE TABLE fan_chants (id TEXT PRIMARY KEY, team_id TEXT NOT NULL, group_id TEXT, kind TEXT NOT NULL,
    text TEXT NOT NULL, duvod TEXT NOT NULL DEFAULT '', sila INTEGER NOT NULL DEFAULT 40, since_game_date TEXT,
    last_game_date TEXT, status TEXT NOT NULL DEFAULT 'zpiva', updated_at TEXT,
    audio_task_id TEXT, audio_a TEXT, audio_b TEXT, audio_vybrana TEXT)`).run();
  await db.exec("CREATE UNIQUE INDEX idx_fan_chants_druh ON fan_chants(team_id, kind) WHERE status = 'zpiva'");
  await db.batch([
    db.prepare("INSERT INTO villages VALUES ('v1', 'Podolí', 'Praha', 900), ('v2', 'Volary', 'Praha', 3800)"),
    db.prepare("INSERT INTO teams VALUES ('t1', 'SK Podolí', 'v1', NULL, 'l1', 'senior', NULL), ('t2', 'FK Budvar Volary', 'v2', NULL, 'l1', 'senior', NULL)"),
    // Stadion bez chyby, ať vzniká jen chorál o miláčkovi.
    db.prepare("INSERT INTO stadiums VALUES ('t1', 1, 1, 1, 1, 1, 80)"),
    db.prepare("INSERT INTO players VALUES ('p1', 'Jakub', 'Kučera', 'active', 't1', 'GK', 24, '{\"weight\":80}', '{\"occupation\":\"Truhlář\"}')"),
    db.prepare("INSERT INTO fan_group_players VALUES ('g1', 'p1', 'oblibenec')"),
  ]);
});

afterAll(async () => {
  await miniflare.dispose();
});

beforeEach(async () => {
  resetFanWriter();
  answers.length = 0;
  prompts.length = 0;
  await db.exec("DELETE FROM fan_chants");
  await db.exec("DELETE FROM matches");
  await db.exec("UPDATE stadiums SET toilets = 1, roof = 1");
  await db.exec("UPDATE teams SET village_id = 'v1' WHERE id = 't1'");
});

const DAY = "2026-10-23T16:00:00.000Z";
const env = {} as never;
const insert = (id: string, team: string, kind: string, text: string, duvod: string, sila = 70, audio: string | null = null) =>
  db.prepare(
    `INSERT INTO fan_chants (id, team_id, group_id, kind, text, duvod, sila, status, audio_a) VALUES (?,?,'g1',?,?,?,?,'zpiva',?)`,
  ).bind(id, team, kind, text, duvod, sila, audio).run();
const statusOf = async (id: string) =>
  (await db.prepare("SELECT status FROM fan_chants WHERE id = ?").bind(id).first<{ status: string }>())!.status;

const singing = () => db.prepare("SELECT * FROM fan_chants WHERE team_id = 't1' AND status = 'zpiva'")
  .all<{ id: string; kind: string; text: string; duvod: string; audio_a: string | null }>();

describe("chorál o miláčkovi kotle", () => {
  it("nový miláček dostane nový chorál, starý i s nahrávkou se zapomene", async () => {
    await db.prepare(
      `INSERT INTO fan_chants (id, team_id, group_id, kind, text, duvod, sila, status, audio_a)
       VALUES ('old', 't1', 'g1', 'oblibenec', 'Robl je náš!', 'Petr Robl je miláček kotle.', 70, 'zpiva', 'r2/robl.mp3')`,
    ).run();

    await tikChoralu(db, "t1", [kotel], "2026-10-23T16:00:00.000Z");

    const oldChant = await db.prepare("SELECT status, text, audio_a FROM fan_chants WHERE id = 'old'")
      .first<{ status: string; text: string; audio_a: string }>();
    expect(oldChant).toEqual({ status: "zapomenut", text: "Robl je náš!", audio_a: "r2/robl.mp3" });

    const newChant = (await singing()).results.find((c) => c.kind === "oblibenec");
    expect(newChant?.id).not.toBe("old");
    expect(newChant?.duvod).toBe("Jakub Kučera je miláček kotle.");
    expect(newChant?.text.toUpperCase()).toContain("KUČERA");
    expect(newChant?.audio_a).toBeNull();
  });

  it("stejný miláček: text i nahrávka zůstanou", async () => {
    await db.prepare(
      `INSERT INTO fan_chants (id, team_id, group_id, kind, text, duvod, sila, status, audio_a)
       VALUES ('k', 't1', 'g1', 'oblibenec', 'Kučera, Kučera, hej!', 'Jakub Kučera je miláček kotle.', 70, 'zpiva', 'r2/k.mp3')`,
    ).run();

    await tikChoralu(db, "t1", [kotel], "2026-10-23T16:00:00.000Z");

    const r = (await singing()).results.filter((c) => c.kind === "oblibenec");
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ id: "k", text: "Kučera, Kučera, hej!", audio_a: "r2/k.mp3" });
  });
});

describe("chorál bez předmětu", () => {
  it("delší série změní jen důvod, text a nahrávka zůstanou", async () => {
    await db.batch([
      db.prepare("INSERT INTO matches VALUES ('t1', 'x', 2, 0, '2026-10-20', '2026-10-20', NULL)"),
      db.prepare("INSERT INTO matches VALUES ('t1', 'x', 3, 1, '2026-10-21', '2026-10-21', NULL)"),
      db.prepare("INSERT INTO matches VALUES ('t1', 'x', 1, 0, '2026-10-22', '2026-10-22', NULL)"),
      db.prepare(
        `INSERT INTO fan_chants (id, team_id, group_id, kind, text, duvod, sila, status, audio_a)
         VALUES ('v', 't1', 'g1', 'vyhra', 'Jedeme dál od AI!', 'Série 2 výher.', 60, 'zpiva', 'r2/v.mp3')`,
      ),
    ]);

    await tikChoralu(db, "t1", [kotel], "2026-10-23T16:00:00.000Z");
    await db.exec("DELETE FROM matches");

    const win = (await singing()).results.find((c) => c.kind === "vyhra");
    expect(win).toMatchObject({ id: "v", text: "Jedeme dál od AI!", audio_a: "r2/v.mp3" });
    expect(win?.duvod).toBe("Série 3 výher.");
  });
});

describe("vadný chorál se vymění", () => {
  it("useknutý text skončí a nový převezme jeho sílu", async () => {
    await insert("bad", "t1", "oblibenec", "Facts allowed:**", "Jakub Kučera je miláček kotle.", 92, "r2/bad.mp3");

    await tikChoralu(db, "t1", [kotel], DAY);

    expect(await statusOf("bad")).toBe("zapomenut");
    const next = (await db.prepare("SELECT text, sila, audio_a FROM fan_chants WHERE kind = 'oblibenec' AND status = 'zpiva'")
      .first<{ text: string; sila: number; audio_a: string | null }>())!;
    expect(next.text).toContain("KUČERA");
    expect(next).toMatchObject({ sila: 92, audio_a: null });
  });

  it("výměna v den, kdy chorál vznikl, projde taky", async () => {
    await insert(`chant-t1-oblibenec-${DAY.slice(0, 10)}`, "t1", "oblibenec", "Kučera a", "Jakub Kučera je miláček kotle.");
    await tikChoralu(db, "t1", [kotel], DAY);
    expect((await singing()).results.filter((c) => c.kind === "oblibenec")).toHaveLength(1);
  });

  it("režim jen vadné: dobrému se nezmění síla a nic dalšího nevznikne", async () => {
    await insert("good", "t1", "vyhra", "Jedeme dál!", "Série 2 výher.", 60);
    expect(await tikChoralu(db, "t1", [kotel], DAY, undefined, true)).toEqual([]);
    const rows = await db.prepare("SELECT id, sila FROM fan_chants").all();
    expect(rows.results).toEqual([{ id: "good", sila: 60 }]);
  });

  it("dobrý chorál se druhý den nemění", async () => {
    await tikChoralu(db, "t1", [kotel], DAY);
    const before = (await singing()).results.map((c) => c.id);
    await tikChoralu(db, "t1", [kotel], "2026-10-24T16:00:00.000Z");
    expect((await singing()).results.map((c) => c.id)).toEqual(before);
  });
});

describe("domácí chorál", () => {
  it("po přestěhování klubu vznikne nový o nové obci, jinak zůstává", async () => {
    await zalozDomaciChoral(db, "t1", [kotel], DAY);
    const first = (await singing()).results[0];
    expect(first.text).toMatch(/Podolí|P-O-D-O-L-Í/);
    expect(await zalozDomaciChoral(db, "t1", [kotel], DAY)).toBeNull();

    await db.exec("UPDATE teams SET village_id = 'v2' WHERE id = 't1'");
    const moved = await zalozDomaciChoral(db, "t1", [kotel], DAY);
    expect(moved?.text).toContain("Volary");
    expect(await statusOf(first.id)).toBe("zapomenut");
    expect((await singing()).results.filter((c) => c.kind === "domov")).toHaveLength(1);
  });
});

describe("stížnost na zázemí", () => {
  it("o čem už v soutěži zpívá jiný klub, o tom se podruhé nezpívá", async () => {
    await db.exec("UPDATE stadiums SET toilets = 0, roof = 0");
    await insert("other", "t2", "vybaveni", "Strom už nemůže, postavte záchod!", "Na stadionu jim vadí: záchody.");
    await insert("mine", "t1", "vybaveni", "Chceme záchody!", "Na stadionu jim vadí: záchody.");

    await tikChoralu(db, "t1", [kotel], DAY);

    expect(await statusOf("mine")).toBe("zapomenut");
    const next = (await singing()).results.find((c) => c.kind === "vybaveni");
    expect(next?.duvod).toBe("Na stadionu jim vadí: střechu nad hlavou.");
  });

  it("když nic dalšího nechybí, nezpívá se o zázemí vůbec", async () => {
    await db.exec("UPDATE stadiums SET toilets = 0");
    await insert("other", "t2", "vybaveni", "Strom už nemůže, postavte záchod!", "Na stadionu jim vadí: záchody.");
    await tikChoralu(db, "t1", [kotel], DAY);
    expect((await singing()).results.some((c) => c.kind === "vybaveni")).toBe(false);
  });
});

describe("rozhodčí", () => {
  const playedMatch = (when: string) => db.prepare("INSERT INTO matches VALUES ('x', 't1', 1, 1, ?, ?, ?)")
    .bind(when, when, JSON.stringify([{ type: "penalty", detail: "awarded", teamId: 1 }])).run();

  it("po penaltě proti nám se zpívá o sudím, po čtyřech dnech už nový chorál nevznikne", async () => {
    await playedMatch(new Date().toISOString());
    await tikChoralu(db, "t1", [kotel], DAY);
    expect((await singing()).results.find((c) => c.kind === "referee")?.duvod).toBe("Sudí v posledním zápase pískl penaltu proti nám.");

    await db.exec("DELETE FROM fan_chants");
    await db.exec("DELETE FROM matches");
    await playedMatch(new Date(Date.now() - 4 * 86_400_000).toISOString());
    await tikChoralu(db, "t1", [kotel], DAY);
    expect((await singing()).results.some((c) => c.kind === "referee")).toBe(false);
  });
});

describe("chorál od modelu", () => {
  const favourite = async () => (await singing()).results.find((c) => c.kind === "oblibenec")?.text;

  it("projde, když ho schválí kontrola i korektor, a zadání zná post i řemeslo", async () => {
    answers.push("Zavři vrata! KUČERA chytá!", "ANO");
    await tikChoralu(db, "t1", [kotel], DAY, env);
    expect(await favourite()).toBe("Zavři vrata! KUČERA chytá!");
    expect(prompts[0]).toContain("Je brankář.");
    expect(prompts[0]).toContain("Povoláním je truhlář.");
    expect(prompts[0]).not.toContain("SK Podolí");
    // Zadání nesmí modelu předříkat velká písmena ani počet výher, opisoval je do chorálu.
    expect(prompts[0]).not.toMatch(/tedy MY/);
  });

  it("sponzor, useknutá věta a nesouhlas korektora znamenají větu z katalogu", async () => {
    for (const bad of [["Za KUČERA a Budvar, hej!", "KUČERA je"], ["KUČERA škrti, hej!", "NE", "KUČERA je", "NE"]]) {
      await db.exec("DELETE FROM fan_chants");
      answers.length = 0;
      answers.push(...bad);
      await tikChoralu(db, "t1", [kotel], DAY, env);
      const text = await favourite();
      expect(text).toContain("KUČERA");
      expect(text).not.toMatch(/Budvar|škrti|KUČERA je$/);
    }
  });

  it("stejnou větu, jakou zpívá jiný klub, zahodí", async () => {
    await insert("other", "t2", "oblibenec", "Zavři vrata! NOVÁK chytá!", "Petr Novák je miláček kotle.");
    answers.push("Zavři vrata! KUČERA chytá!", "Vrata zamčený, KUČERA má klíče!", "ANO");
    await tikChoralu(db, "t1", [kotel], DAY, env);
    expect(await favourite()).toBe("Vrata zamčený, KUČERA má klíče!");
  });
});

describe("bývalý sponzor", () => {
  it("chorál o sponzorovi z minulé smlouvy je vada, banner u hřiště ne", async () => {
    await db.exec("INSERT INTO sponsor_contracts VALUES ('t1', 'ZEFA', 'main', 'expired'), ('t1', 'Stánek', 'banner', 'active')");
    await insert("old", "t1", "vzdor", "Ať leje, ZEFA, my tu chcem stát!", "Kotel je na vedení naštvaný.");
    await insert("fine", "t2", "vzdor", "Stánek zavřel, my jsme tu dál!", "Kotel je na vedení naštvaný.");
    expect((await findFaultyChants(db)).map((f) => `${f.text} ${f.fault}`)).toEqual(["Ať leje, ZEFA, my tu chcem stát! sponzor ZEFA"]);
    await db.exec("DELETE FROM sponsor_contracts");
  });
});

describe("výpis vad pro správce", () => {
  it("najde vady a u stejných stížností nechá nejsilnější", async () => {
    await insert("a", "t1", "vybaveni", "Chceme záchody!", "Na stadionu jim vadí: záchody.", 50);
    await insert("b", "t2", "vybaveni", "Kup nám záchody!", "Na stadionu jim vadí: záchody.", 90);
    await insert("c", "t2", "domov", "Podolí, hej, Podolí!", "Domácí chorál. Hraje se v obci Podolí.");
    const faulty = await findFaultyChants(db);
    expect(faulty.map((f) => `${f.teamId} ${f.kind}: ${f.fault}`).sort()).toEqual([
      "t1 vybaveni: o tomhle už zpívají jinde: záchody",
      "t2 domov: zpívá se o jiné obci",
    ]);
  });
});
