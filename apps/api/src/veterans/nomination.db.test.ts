/** Nominace, otázka klubům, jestli hráče pustí, a co jejich rozhodnutí udělá. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDistrictDb, createDistrictDb, type DistrictTestDb } from "../test-support/district-db";
import { seedVeteranLeague } from "../test-support/veterans-db";
import { createVeteranCup } from "./create";
import { closeNominations, saveNomination } from "./nomination";
import { threadId } from "./notify";
import { askClubs, handleVeteranReply, setRelease } from "./release";
import { suggestSquad } from "./rules";
import { activeCup, loadPool, loadSquads, type CupRow, type SquadRow } from "./store";
import { loadSquadState } from "./travel";
import { loadCoachView } from "./view";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

let t: DistrictTestDb;
beforeAll(async () => { t = await createDistrictDb(); }, 300_000);
afterEach(async () => { await clearDistrictDb(t.db); });
afterAll(async () => { await t.dispose(); });

const NOMINATING = new Date("2027-02-17T10:00:00Z");
const CLOSED = new Date("2027-02-22T19:30:00Z");
const cup = async () => (await activeCup(t.db)) as CupRow;
const squadOf = async (league: string) => (await loadSquads(t.db, (await cup()).id)).find((s) => s.league_id === league) as SquadRow;
const rows = async (league: string) => (await t.db.prepare(
  "SELECT vp.* FROM veteran_players vp JOIN veteran_squads s ON s.id = vp.squad_id WHERE s.league_id = ? ORDER BY vp.place",
).bind(league).all<{ player_id: string; team_id: string; place: number | null; called_up: number; release: string; mood: number; asked_at: string | null }>()).results;
const travellers = async (league = "la") => (await loadSquadState(t.db, await squadOf(league))).going;
const injure = (ids: string[]) => t.db.batch(ids.map((id) => t.db.prepare(
  "INSERT INTO injuries (id, player_id, team_id, type, description, severity, days_remaining, days_total) SELECT 'inj-' || id, id, team_id, 'sval', 'natažený sval', 'lehke', 30, 30 FROM players WHERE id = ?").bind(id)));
const moraleOf = async (id: string) => (await t.db.prepare("SELECT json_extract(life_context, '$.morale') AS m FROM players WHERE id = ?").bind(id).first<{ m: number }>())!.m;
const lastMessage = async (teamId: string) => (await t.db.prepare("SELECT body, metadata FROM messages WHERE conversation_id = ? AND sender_type = 'system' ORDER BY rowid DESC LIMIT 1")
  .bind(threadId((await cup()).id, teamId)).first<{ body: string; metadata: string }>())!;

beforeEach(async () => {
  await seedVeteranLeague(t.db, { id: "la", humans: 4 });
  await seedVeteranLeague(t.db, { id: "lb", humans: 1 });
  await seedVeteranLeague(t.db, { id: "lc" });
  await createVeteranCup(t.db, 91, new Date("2027-02-08T09:00:00Z"));
  await t.db.batch([
    t.db.prepare("UPDATE veteran_cups SET status = 'nomination'"),
    t.db.prepare("UPDATE veteran_squads SET coach_team_id = 'la-c1' WHERE league_id = 'la'"),
  ]);
});

describe("nominace", () => {
  it("vedoucí uloží pořadí, cizí manažer ani špatná nominace neprojde", async () => {
    const { squad, reserves } = suggestSquad(await loadPool(t.db, "la"));
    const order = [...squad.slice(0, 2), ...squad.slice(2).reverse(), ...reserves];
    expect(await saveNomination(t.db, await cup(), "la-c2", order, NOMINATING)).toMatchObject({ ok: false });
    expect(await saveNomination(t.db, await cup(), "la-c1", squad.slice(1), NOMINATING)).toEqual({ ok: false, error: "Vyber 16 hráčů, chybí ještě 1." });
    expect(await saveNomination(t.db, await cup(), "la-c1", order, NOMINATING)).toEqual({ ok: true });
    expect((await rows("la")).map((r) => r.player_id)).toEqual(order);
    expect((await squadOf("la")).nominated_at).not.toBeNull();
  });

  it("nová nominace nahradí starou, vyřazený hráč v ní už nemá místo", async () => {
    const { squad, reserves } = suggestSquad(await loadPool(t.db, "la"));
    await saveNomination(t.db, await cup(), "la-c1", squad, NOMINATING);
    const changed = [...squad.slice(0, 15), reserves.find((id) => id.endsWith("-v2") || id.endsWith("-v3") || id.endsWith("-v4"))!];
    await saveNomination(t.db, await cup(), "la-c1", changed, NOMINATING);
    const all = await rows("la");
    expect(all.find((r) => r.player_id === squad[15])!.place).toBeNull();
    expect(all.filter((r) => r.place !== null).map((r) => r.player_id)).toEqual(changed);
  });

  it("po uzávěrce hra doplní chybějící nominace, hotovou nechá a soutěž začne", async () => {
    const { squad } = suggestSquad(await loadPool(t.db, "la"));
    const mine = [...squad].reverse();
    await saveNomination(t.db, await cup(), "la-c1", mine, NOMINATING);
    expect(await closeNominations(t.db, await cup(), NOMINATING)).toBe(false);
    expect(await closeNominations(t.db, await cup(), CLOSED)).toBe(true);
    expect((await rows("la")).map((r) => r.player_id)).toEqual(mine);
    expect((await rows("lb")).length).toBeGreaterThanOrEqual(16);
    expect((await cup()).status).toBe("playing");
    expect(await closeNominations(t.db, await cup(), CLOSED)).toBe(false);
  });
});

describe("pustit, nebo nepustit", () => {
  const start = async () => {
    await closeNominations(t.db, await cup(), CLOSED);
    await askClubs({ DB: t.db }, await cup(), CLOSED);
  };

  it("každý klub s manažerem dostane jednu zprávu o svých hráčích, AI klub žádnou", async () => {
    await start();
    const nominated = await rows("la");
    expect(nominated.every((r) => r.asked_at !== null)).toBe(true);
    const mine = nominated.filter((r) => r.team_id === "la-c2");
    const message = await lastMessage("la-c2");
    expect(message.body).toContain("výběru tvojí ligy (Stará garda Okres la)");
    for (const r of mine) expect(message.body).toContain(`Karel Veterán${r.player_id.replace("-v", "")}`);
    const options = (JSON.parse(message.metadata) as { type: string; options: Array<{ id: string }> });
    expect(options.type).toBe("veterans");
    expect(options.options).toHaveLength(mine.length === 2 ? 4 : 2);
    const before = (await t.db.prepare("SELECT COUNT(*) AS n FROM messages").first<{ n: number }>())!.n;
    expect(before).toBe(5);
    await askClubs({ DB: t.db }, await cup(), CLOSED);
    expect((await t.db.prepare("SELECT COUNT(*) AS n FROM messages").first<{ n: number }>())!.n).toBe(before);
  });

  it("odmítnutý hráč nejede a má horší náladu, po změně rozhodnutí se vrátí a nálada se nesčítá", async () => {
    await start();
    const out = (await rows("la")).find((r) => r.team_id === "la-c2" && r.place! <= 16)!.player_id;
    expect(await travellers()).toContain(out);
    expect(await setRelease(t.db, await cup(), "la-c2", out, false, "coach", CLOSED)).toEqual({ ok: true });
    expect(await moraleOf(out)).toBe(42);
    const without = await travellers();
    expect(without).not.toContain(out);
    expect(without).toHaveLength(16);
    await setRelease(t.db, await cup(), "la-c2", out, false, "coach", CLOSED);
    expect(await moraleOf(out)).toBe(42);
    await setRelease(t.db, await cup(), "la-c2", out, true, "coach", CLOSED);
    expect(await moraleOf(out)).toBe(56);
    await setRelease(t.db, await cup(), "la-c2", out, false, "coach", CLOSED);
    await setRelease(t.db, await cup(), "la-c2", out, true, "coach", CLOSED);
    expect(await moraleOf(out)).toBe(56);
    expect(await travellers()).toContain(out);
  });

  it("koho klub nepustil, toho hra nevezme, ani když ho vedoucí z nominace vyřadí", async () => {
    await start();
    const all = await rows("la");
    const out = all.find((r) => r.team_id === "la-c2" && r.place! <= 16)!.player_id;
    await setRelease(t.db, await cup(), "la-c2", out, false, "coach", CLOSED);
    const reserve = all.find((r) => r.place! > 16 && !out.endsWith(r.player_id.slice(-3)))!.player_id;
    const changed = [...all.filter((r) => r.place! <= 16 && r.player_id !== out).map((r) => r.player_id), reserve];
    expect(await saveNomination(t.db, await cup(), "la-c1", changed, CLOSED)).toEqual({ ok: true });
    // Na jeho místě teď nikdo nezbývá, jiný volný hráč by musel být on.
    const same = (id: string) => id.endsWith(out.slice(-3));
    await injure((await loadPool(t.db, "la")).map((p) => p.playerId).filter((id) => same(id) && id !== out));
    await askClubs({ DB: t.db }, await cup(), CLOSED);
    expect(await travellers()).not.toContain(out);
    const view = (await loadCoachView(t.db, "la-c1"))!;
    expect(view.players.find((p) => p.playerId === out)).toMatchObject({ refused: true });
    expect(view.suggestion).not.toContain(out);
  });

  it("o cizím hráči klub nerozhoduje a mimo nominaci není o čem", async () => {
    await start();
    const foreign = (await rows("la")).find((r) => r.team_id === "la-c3")!.player_id;
    expect(await setRelease(t.db, await cup(), "la-c2", foreign, false, "coach", CLOSED)).toMatchObject({ ok: false });
    expect(await setRelease(t.db, await cup(), "la-c2", "nobody", false, "coach", CLOSED)).toMatchObject({ ok: false });
  });

  it("po přestupu v lize rozhoduje nový klub od začátku", async () => {
    await start();
    const moved = (await rows("la")).find((r) => r.team_id === "la-c2" && r.place! <= 16)!.player_id;
    await setRelease(t.db, await cup(), "la-c2", moved, false, "coach", CLOSED);
    await t.db.prepare("UPDATE players SET team_id = 'la-c9' WHERE id = ?").bind(moved).run();
    await askClubs({ DB: t.db }, await cup(), CLOSED);
    const row = (await rows("la")).find((r) => r.player_id === moved)!;
    expect(row).toMatchObject({ team_id: "la-c9", release: "asked", mood: 0 });
    expect(row.asked_at).not.toBeNull();
  });

  it("když se hráč vrátí do klubu, kterého se už ptala, zeptá se znovu", async () => {
    await start();
    const player = (await rows("la")).find((r) => r.team_id === "la-c2")!.player_id;
    const questions = async (teamId: string) => (await t.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ? AND body LIKE '%Pustíš%'")
      .bind(threadId((await cup()).id, teamId)).first<{ n: number }>())!.n;
    expect(await questions("la-c2")).toBe(1);
    for (const [club, day] of [["la-c3", 24], ["la-c2", 25]] as const) {
      await t.db.prepare("UPDATE players SET team_id = ? WHERE id = ?").bind(club, player).run();
      await askClubs({ DB: t.db }, await cup(), new Date(`2027-02-${day}T10:30:00Z`));
    }
    expect(await questions("la-c2")).toBe(2);
  });

  it("po posledním zápase výběru se už neptá a rozhodnutí nebere", async () => {
    await start();
    const player = (await rows("la")).find((r) => r.team_id === "la-c2")!.player_id;
    await t.db.prepare("UPDATE veteran_matches SET status = 'simulated' WHERE 'vet-s91-la' IN (home_squad_id, away_squad_id)").run();
    expect(await setRelease(t.db, await cup(), "la-c2", player, true, "coach", CLOSED)).toEqual({ ok: false, error: "Výběr už má letos odehráno." });
    expect(await moraleOf(player)).toBe(50);
    await t.db.prepare("UPDATE players SET team_id = 'la-c3' WHERE id = ?").bind(player).run();
    expect(await askClubs({ DB: t.db }, await cup(), CLOSED)).toBe(0);
  });

  it("když klub jmenuje jednoho, rozhodne jen o něm", async () => {
    await start();
    const [first, second] = (await rows("la")).filter((r) => r.team_id === "la-c2").map((r) => r.player_id);
    await t.db.batch([
      t.db.prepare("UPDATE players SET first_name = 'Karel', last_name = 'Hájek' WHERE id = ?").bind(first),
      t.db.prepare("UPDATE players SET first_name = 'Petr', last_name = 'Vrba' WHERE id = ?").bind(second),
    ]);
    const conv = threadId((await cup()).id, "la-c2");
    const state = async () => Object.fromEntries((await rows("la")).filter((r) => r.team_id === "la-c2").map((r) => [r.player_id, r.release]));
    await handleVeteranReply(t.db, conv, "la-c2", "Hájka nepustím", null, CLOSED);
    expect(await state()).toEqual({ [first]: "refused", [second]: "asked" });
    await handleVeteranReply(t.db, conv, "la-c2", "Nepustím ho", null, CLOSED);
    expect(await state()).toEqual({ [first]: "refused", [second]: "asked" });
    expect((await lastMessage("la-c2")).body).toContain("Vyber jednu z možností");
    await handleVeteranReply(t.db, conv, "la-c2", "Pojede jen Vrba", null, CLOSED);
    expect(await state()).toEqual({ [first]: "refused", [second]: "released" });
  });

  it("na tlačítko i na vlastní slova odpoví a rozhodnutí uloží, nejasnou odpověď si nevymýšlí", async () => {
    await start();
    const mine = (await rows("la")).filter((r) => r.team_id === "la-c2").map((r) => r.player_id);
    const conv = threadId((await cup()).id, "la-c2");
    const options = (JSON.parse((await lastMessage("la-c2")).metadata) as { options: Array<{ id: string; label: string }> }).options;
    const state = async () => Object.fromEntries((await rows("la")).filter((r) => r.team_id === "la-c2").map((r) => [r.player_id, r.release]));

    await handleVeteranReply(t.db, conv, "la-c2", "", options[options.length - 1].id, CLOSED);
    expect(new Set(Object.values(await state()))).toEqual(new Set(["refused"]));
    await handleVeteranReply(t.db, conv, "la-c2", "Klidně ať jedou", null, CLOSED);
    expect(new Set(Object.values(await state()))).toEqual(new Set(["released"]));
    await handleVeteranReply(t.db, conv, "la-c2", "Co to je za soutěž?", null, CLOSED);
    expect(new Set(Object.values(await state()))).toEqual(new Set(["released"]));
    expect((JSON.parse((await lastMessage("la-c2")).metadata) as { options: unknown[] }).options.length).toBeGreaterThan(1);
    expect(mine.length).toBeGreaterThan(0);
  });
});

describe("když nominace na zápas nestačí", () => {
  /** Vedoucí nominuje jen šestnáct hráčů z osmi klubů, bez náhradníků. Volné zbývají kluby la-c5 a la-c10. */
  const startWithoutReserves = async (): Promise<string[]> => {
    const { squad } = suggestSquad(await loadPool(t.db, "la"));
    await saveNomination(t.db, await cup(), "la-c1", squad, NOMINATING);
    await closeNominations(t.db, await cup(), CLOSED);
    await t.db.prepare("UPDATE teams SET user_id = 'u-lb-c1' WHERE id = 'la-c10'").run();
    return squad;
  };
  const firstDay = async () => (await t.db.prepare("SELECT kickoff_at FROM veteran_matches WHERE 'vet-s91-la' IN (home_squad_id, away_squad_id) ORDER BY kickoff_at LIMIT 1").first<{ kickoff_at: string }>())!.kickoff_at.slice(0, 10);
  const calledUp = async () => (await rows("la")).filter((r) => r.called_up > 0);

  it("na den, kdy klub hraje pohár, přizve hra další hráče předem, zeptá se jejich klubů a pořadí vedoucího nechá", async () => {
    const squad = await startWithoutReserves();
    await askClubs({ DB: t.db }, await cup(), CLOSED);
    expect(await calledUp()).toEqual([]);
    const busy = squad.map((id) => id.slice(0, -3)).find((club, i, list) => list.indexOf(club) !== i)!;
    await t.db.batch([
      t.db.prepare("INSERT INTO cup_competitions (id, name, season_number, total_rounds, status) VALUES ('cup', 'Pohár', 91, 7, 'active')"),
      t.db.prepare("INSERT INTO cup_teams (id, cup_id, team_id, name, strength) VALUES ('ct-1', 'cup', ?, 'Klub', 50), ('ct-2', 'cup', NULL, 'Velkoklub', 70)").bind(busy),
      t.db.prepare("INSERT INTO cup_matches (id, cup_id, round, bracket_pos, home_cup_team_id, away_cup_team_id, scheduled_at, status) VALUES ('cm', 'cup', 5, 1, 'ct-1', 'ct-2', ?, 'scheduled')").bind(`${await firstDay()}T11:00:00.000Z`),
    ]);
    await askClubs({ DB: t.db }, await cup(), CLOSED);

    const called = await calledUp();
    expect(called).toHaveLength(2);
    expect(called.every((r) => r.place === null && r.asked_at !== null)).toBe(true);
    const going = await travellers();
    expect(going).toHaveLength(16);
    expect(called.every((r) => going.includes(r.player_id))).toBe(true);
    expect((await loadCoachView(t.db, "la-c1"))!.order).toEqual(squad);

    // Přizvaného může jeho klub odmítnout jako každého jiného, hra pak zkusí dalšího.
    expect(called.map((r) => r.team_id)).toEqual(["la-c10", "la-c10"]);
    expect((await lastMessage("la-c10")).body).toContain("Pustíš je?");
    const mine = called[0];
    expect(await setRelease(t.db, await cup(), "la-c10", mine.player_id, false, "coach", CLOSED)).toEqual({ ok: true });
    expect(await travellers()).not.toContain(mine.player_id);
  });

  it("přizvaný hráč vedoucímu v uložení nominace nebrání a po zařazení do ní už přizvaný není", async () => {
    const squad = await startWithoutReserves();
    await injure(squad.slice(2, 4));
    await askClubs({ DB: t.db }, await cup(), CLOSED);
    const [first] = await calledUp();
    expect(first).toBeDefined();
    expect(await saveNomination(t.db, await cup(), "la-c1", squad, CLOSED)).toEqual({ ok: true });
    expect((await calledUp()).map((r) => r.player_id)).toContain(first.player_id);
    const changed = squad.map((id) => (id === squad[2] ? first.player_id : id));
    expect(await saveNomination(t.db, await cup(), "la-c1", changed, CLOSED)).toEqual({ ok: true });
    expect((await calledUp()).map((r) => r.player_id)).not.toContain(first.player_id);
  });

  it("klubu, který už dva hráče nepustil, se na třetího neptá", async () => {
    const squad = await startWithoutReserves();
    await askClubs({ DB: t.db }, await cup(), CLOSED);
    const own = squad.filter((id) => id.startsWith("la-c2-"));
    expect(own).toHaveLength(2);
    // Volní zůstanou jen zbylí hráči klubu la-c2.
    await injure((await loadPool(t.db, "la")).map((p) => p.playerId).filter((id) => !squad.includes(id) && !id.startsWith("la-c2-")));
    for (const id of own) await setRelease(t.db, await cup(), "la-c2", id, false, "coach", CLOSED);
    await askClubs({ DB: t.db }, await cup(), CLOSED);
    expect((await rows("la")).filter((r) => r.team_id === "la-c2").map((r) => r.player_id).sort()).toEqual([...own].sort());
  });
});
