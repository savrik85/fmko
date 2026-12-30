/**
 * SMS zaměstnancům (staff/staff-sms.ts): každá role odpoví podle skutečných dat, úkol jde zadat klepnutím pod
 * odpovědí za stejnou cenu a se stejnými pravidly jako na stránce Zaměstnanci a po odchodu z klubu už psát nejde.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { ROLE_DEFS, type StaffRole } from "@okresni-masina/shared";
import type { Bindings } from "../index";
import { createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";
import { loadStaffMember } from "./staff-member";
import { staffQuestions, staffTopicOf, unknownAnswer } from "./staff-topics";
import { staffReplyProblem } from "./staff-writer";

vi.mock("../sponsors/owner-typing", async (original) => {
  const actual = await original<typeof import("../sponsors/owner-typing")>();
  return {
    ...actual,
    replyAfterTyping: (...[database, convId, text, reply]: Parameters<typeof actual.replyAfterTyping>) =>
      actual.replyAfterTyping(database, convId, text, (active, _pace, release) => reply(active, async () => undefined, release)),
  };
});

const EVE = "2027-01-15T16:00:00.000Z";
const MATCH_DAY = "2027-01-16T16:00:00.000Z";
let testDb: DistrictTestDb;
let db: D1Database;
let call: (method: "GET" | "POST", path: string, body?: unknown) => Promise<{ status: number; body: any }>;
const waits: Promise<unknown>[] = [];
const kvStore = new Map<string, string>([["ai_provider", "off"]]);
const MODEL_REPLY = JSON.stringify({ text: "Díky, trenére, manželka je v pořádku." });
const model = vi.fn(async () => ({ response: MODEL_REPLY }));
const p = (n: number) => `home-p${n}`;
const run = (sql: string, ...binds: unknown[]) => db.prepare(sql).bind(...binds).run();

const hire = (role: StaffRole, id = role) => run(
  `INSERT INTO staff_members (id, district, team_id, role, profession, first_name, last_name, gender, age, coaching, medicine, maintenance, judgement, communication, work_rate, charm, weekly_wage, signing_fee, avatar)
   VALUES (?, 'Prachatice', 'home', ?, ?, 'Hana', 'Tichá', 'f', 45, 13, 13, 13, 13, 13, 13, 13, 230, 900, '{}')`, id, role, role);
/** Otevře vlákno jako tlačítko „Napsat SMS“ na stránce Zaměstnanci. */
const thread = async (staffId: string) => (await call("POST", `staff/${staffId}/conversation`)).body.conversationId as string;
const open = async (convId: string) => (await call("GET", `conversations/${convId}`)).body;
const send = (convId: string, body: string, optionId?: string) => call("POST", `conversations/${convId}`, { body, ...(optionId ? { optionId } : {}) });
const lastReply = async (convId: string) => (await db.prepare(
  "SELECT body FROM messages WHERE conversation_id = ? AND sender_type != 'user' ORDER BY rowid DESC LIMIT 1",
).bind(convId).first<{ body: string }>())!.body;
/** Najme roli, položí hotovou otázku a vrátí odpověď a tlačítka úkolů pod ní. */
async function ask(role: StaffRole, topic: string) {
  await hire(role);
  const convId = await thread(role);
  const question = staffQuestions(role).find((q) => q.id === topic)!;
  expect((await send(convId, question.text, question.id)).status).toBeLessThan(300);
  const text = await lastReply(convId);
  expect(text).not.toMatch(/[{}–—]|undefined|null|NaN/);
  const offers = (await open(convId)).quickQuestions.filter((q: { id: string }) => q.id.startsWith("task:")) as Array<{ id: string; label: string; text: string }>;
  return { convId, text, offers };
}
const budget = async () => (await db.prepare("SELECT budget FROM teams WHERE id = 'home'").first<{ budget: number }>())!.budget;
const credit = async () => (await call("GET", "phone-credit")).body.zbyva as number;
const tasks = async () => (await db.prepare("SELECT task_type, target_player_id, status, cost_paid FROM staff_tasks ORDER BY rowid").all()).results;

beforeAll(async () => {
  testDb = await createDistrictDb();
  db = testDb.db;
  await seedClub(db, { id: "home", players: 16, gameDate: EVE });
  await seedClub(db, { id: "away", userId: "ai" });
  await db.batch([
    db.prepare("INSERT INTO season_calendar (id, league_id, season_number, game_week, match_day, scheduled_at, status) VALUES ('cal', 'l-Prachatice', 91, 5, 'saturday', '2027-01-16T17:00:00.000Z', 'scheduled')"),
    db.prepare("INSERT INTO matches (id, league_id, calendar_id, round, home_team_id, away_team_id, status) VALUES ('m1', 'l-Prachatice', 'cal', 5, 'home', 'away', 'scheduled')"),
    db.prepare("INSERT INTO conversations (id, team_id, type, title) VALUES ('cabin', 'home', 'squad_group', '⚽ vs Klub away')"),
    // Kabina už psala: nikdo se neomluvil.
    db.prepare(`INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, metadata, sent_at)
      VALUES ('x4', 'cabin', 'player', 'home-p4', 'Jan', 'Jsem tam', '{"type":"attendance","response":"yes","timing":"day_before","calendarId":"cal"}', datetime('now'))`),
  ]);
  const [{ messagingRouter }, { staffRouter }, { createSession }] = await Promise.all([import("../routes/messaging"), import("../routes/staff"), import("../auth/session")]);
  const kv = {
    get: async (key: string, type?: unknown) => { const v = kvStore.get(key) ?? null; return v && type ? JSON.parse(v) : v; },
    put: async (key: string, value: string) => { kvStore.set(key, value); }, delete: async (key: string) => { kvStore.delete(key); },
  } as unknown as KVNamespace;
  const env = { DB: db, SESSION_KV: kv, CACHE_KV: kv, AI: { run: model } } as unknown as Bindings;
  const token = await createSession(kv, "u-home", "home@example.test", "home");
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const app = new Hono<{ Bindings: Bindings }>();
  app.route("/api", messagingRouter);
  app.route("/api", staffRouter);
  const ctx = { waitUntil: (w: Promise<unknown>) => { waits.push(w); }, passThroughOnException: () => undefined } as unknown as ExecutionContext;
  call = async (method, path, body) => {
    const res = await app.request(`/api/teams/home/${path}`, { method, headers, ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}) }, env, ctx);
    await Promise.all(waits.splice(0));
    return { status: res.status, body: await res.json() };
  };
}, 180_000);
afterAll(async () => { await testDb?.dispose(); });
beforeEach(async () => {
  kvStore.set("ai_provider", "off");
  model.mockClear();
  await run("DELETE FROM messages WHERE conversation_id != 'cabin'");
  for (const t of ["staff_tasks", "staff_members", "injuries", "transactions", "training_log", "stadium_damage", "stadiums", "equipment", "concession_products", "concession_match_sales", "fans", "sponsor_contracts", "scout_assignments"]) await run(`DELETE FROM ${t}`);
  await db.batch([
    db.prepare("DELETE FROM conversations WHERE type = 'system'"),
    db.prepare("UPDATE teams SET budget = 40000, game_date = ?, training_attendance = '{}' WHERE id = 'home'").bind(EVE),
    db.prepare("UPDATE matches SET home_team_id = 'home', away_team_id = 'away' WHERE id = 'm1'"),
    db.prepare(`UPDATE players SET age = 25, position = 'MID', suspended_matches = 0, physical = '{"height":180,"weight":78}', life_context = '{"condition":100,"morale":60}' WHERE team_id = 'home'`),
    db.prepare("UPDATE players SET position = 'GK' WHERE id = 'home-p1'"),
    db.prepare("INSERT INTO stadiums (id, team_id, refreshments, concession_mode, pitch_condition) VALUES ('st', 'home', 1, 'self', 71)"),
  ]);
});

describe("každá role ví svoje", () => {
  it("lékař: kdo je zraněný a na jak dlouho, předstírání neprozradí", async () => {
    await run("INSERT INTO injuries (id, player_id, team_id, type, description, severity, days_remaining, days_total, is_fake) VALUES ('i1', 'home-p3', 'home', 'koleno', 'koleno', 'stredni', 9, 12, 0), ('i2', 'home-p4', 'home', 'sval', 'natažený sval', 'lehke', 2, 5, 1)");
    const { text, offers } = await ask("lekar", "injured");
    expect(text).toContain("Jan Hráčhome3 (koleno, ještě asi 9 dní)");
    expect(text).toContain("Jan Hráčhome4 (natažený sval, ještě asi 2 dny)");
    expect(text).not.toMatch(/předstír|simul|nemá nic/i);
    expect(offers.map((o) => [o.id, o.label])).toEqual([
      ["task:doctor_injury_care:home-p3:7", "Péče: Jan Hráčhome3 (500 Kč)"],
      ["task:doctor_checkup::0", "Udělej prohlídku (600 Kč)"],
    ]);
  });

  it("masér: kdo je z těch, co mají hrát, unavený; všichni na 100 % masáž nenabízí", async () => {
    await run("UPDATE players SET life_context = json_set(life_context, '$.condition', 72) WHERE id = 'home-p5'");
    const tired = await ask("maser", "tired");
    expect(tired.text).toContain("ještě nejsou na sto procent: Jan Hráčhome5 (72 %)");
    expect(tired.text).toContain("vezmu si ráno ty, kdo budou nejunavenější");
    expect(tired.text).toContain("Zítra hrajeme Klub home : Klub away");
    expect(tired.offers.map((o) => o.label)).toEqual(["Promasíruj je (300 Kč)"]);
    await run("UPDATE players SET life_context = json_set(life_context, '$.condition', 100)");
    await send(tired.convId, "Kdo je unavený?");
    expect(await lastReply(tired.convId)).toMatch(/odpočatí/);
    expect((await open(tired.convId)).quickQuestions.every((q: { id: string }) => !q.id.startsWith("task:"))).toBe(true);
  });

  it("kondiční: nadváha, podváha a docházka; plán nabízí jen tomu, kdo na trénink chodí", async () => {
    await run(`UPDATE players SET physical = '{"height":180,"weight":104}' WHERE id IN ('home-p6', 'home-p7')`);
    await run(`UPDATE players SET physical = '{"height":190,"weight":60}' WHERE id = 'home-p8'`);
    await run("UPDATE teams SET training_attendance = ? WHERE id = 'home'", JSON.stringify({ [p(6)]: { attended: 2, total: 10 }, [p(7)]: { attended: 9, total: 10 } }));
    const { text, offers } = await ask("kondicni_trener", "weight");
    expect(text).toMatch(/Nadváhu mají: Jan Hráčhome6 \(.*kg navíc, na tréninku 2krát z 10\)/);
    expect(text).toMatch(/Podváhu má.*Jan Hráčhome8/);
    expect(text).toMatch(/nechodí/);
    expect(offers.map((o) => o.label)).toEqual(["Hubnutí: Jan Hráčhome7 (800 Kč)", "Nabírání: Jan Hráčhome8 (800 Kč)"]);
  });

  it("kondiční: zraněnému plán nenabízí, na trénink teď nemůže", async () => {
    await run(`UPDATE players SET physical = '{"height":180,"weight":104}' WHERE id = 'home-p6'`);
    await run("INSERT INTO injuries (id, player_id, team_id, type, description, severity, days_total, days_remaining) VALUES ('i6', 'home-p6', 'home', 'koleno', 'Koleno', 'tezke', 20, 9)");
    const { text, offers } = await ask("kondicni_trener", "weight");
    expect(text).toContain("Jan Hráčhome6");
    expect(offers).toEqual([]);
  });

  it("asistent: kdo se zlepšuje a kdo stojí; staré a letní přírůstky nepočítá", async () => {
    await run(`INSERT INTO training_log (player_id, team_id, attribute, old_value, new_value, change, training_type, game_date) VALUES
      ('home-p2', 'home', 'speed', 30, 31, 1, 'conditioning', '2027-01-10T16:00:00Z'), ('home-p2', 'home', 'speed', 31, 32, 1, 'match', '2027-01-11T16:00:00Z'),
      ('home-p3', 'home', 'speed', 30, 31, 1, 'conditioning', '2026-12-01T16:00:00Z'), ('home-p4', 'home', 'speed', 30, 39, 9, 'dospivani', '2027-01-11T16:00:00Z')`);
    const { text, offers } = await ask("asistent", "progress");
    expect(text).toContain("Jan Hráčhome2 (+2)");
    expect(text).not.toMatch(/Hráčhome[34] \(\+/);
    expect(text).toMatch(/nepohnul/i);
    expect(offers.map((o) => o.label)).toEqual(["Nacvič standardky (200 Kč)"]);
  });

  it("trenér mládeže: jen hráči do 21 let", async () => {
    await run("UPDATE players SET age = 18 WHERE id IN ('home-p2', 'home-p3')");
    await run(`INSERT INTO training_log (player_id, team_id, attribute, old_value, new_value, change, training_type, game_date) VALUES
      ('home-p2', 'home', 'speed', 30, 31, 1, 'conditioning', '2027-01-10T16:00:00Z'), ('home-p9', 'home', 'speed', 30, 31, 1, 'conditioning', '2027-01-10T16:00:00Z')`);
    const { text, offers } = await ask("trener_mladeze", "youth");
    expect(text).toContain("Jan Hráčhome2 (18 let, +1)");
    expect(text).toContain("Jan Hráčhome3");
    expect(text).not.toMatch(/Hráčhome9|talent|strop/i);
    expect(offers[0]).toMatchObject({ id: "task:youth_plan:home-p2:14", label: "Plán: Jan Hráčhome2 (1 000 Kč)" });
  });

  it("trenér brankářů: jen brankáři", async () => {
    const { text, offers } = await ask("trener_brankaru", "keepers");
    expect(text).toContain("Jan Hráčhome1 (hodnocení 40");
    expect(text).not.toContain("Hráčhome2");
    expect(offers.map((o) => o.id)).toEqual(["task:gk_plan:home-p1:14"]);
  });

  it("psycholog: náladu a odchod říká slovy, bez čísel", async () => {
    await run("UPDATE players SET life_context = json_set(life_context, '$.morale', 22) WHERE id = 'home-p2'");
    await run(`UPDATE players SET life_context = json_set(life_context, '$.transferUnrest', json('{"level":80}')) WHERE id = 'home-p3'`);
    const mood = await ask("psycholog", "mood");
    expect(mood.text).toContain("Jan Hráčhome2 (je zklamaný)");
    expect(mood.text).not.toMatch(/22|80/);
    expect(mood.offers[0].label).toBe("Sezení: Jan Hráčhome2 (500 Kč)");
    await send(mood.convId, "Kdo chce pryč?");
    expect(await lastReply(mood.convId)).toMatch(/Jan Hráčhome3 \(je hodně naštvaný/);
  });

  it("správce: trávník a co je rozbité", async () => {
    await run("INSERT INTO stadium_damage (id, team_id, facility, levels, repair_cost) VALUES ('d1', 'home', 'fence', 1, 12000)");
    await run("INSERT INTO equipment (id, team_id, balls, balls_condition, jerseys, jerseys_condition) VALUES ('e1', 'home', 1, 21, 1, 90)");
    const { convId, text, offers } = await ask("spravce_hriste", "pitch");
    expect(text).toContain("71 %");
    expect(offers.map((o) => o.label)).toEqual(["Připrav trávník (800 Kč)"]);
    await send(convId, "A co je rozbité?");
    const broken = await lastReply(convId);
    expect(broken).toContain("Oplocení (12 000 Kč)");
    expect(broken).toContain("Míče (21 %)");
    expect(broken).not.toContain("Dresy");
  });

  it("obsluha: co nemusí stačit podle minulého prodeje, pronajatý bufet hlídá nájemce", async () => {
    await run("INSERT INTO concession_products (id, team_id, product_key, quality_level, sell_price, stock_quantity, stock_l1, stock_l2, stock_l3) VALUES ('c1', 'home', 'beer', 2, 35, 0, 0, 40, 0), ('c2', 'home', 'sausage', 1, 30, 0, 300, 0, 0), ('c3', 'home', 'lemonade', 1, 20, 0, 0, 0, 0)");
    await run("INSERT INTO concession_match_sales (id, team_id, gamedate, product_key, quality_level, sell_price, wholesale_price, sold_count, revenue, profit) VALUES ('s1', 'home', '2027-01-09', 'beer', 2, 35, 20, 156, 1, 1), ('s2', 'home', '2027-01-09', 'sausage', 1, 30, 15, 60, 1, 1)");
    const { convId, text, offers } = await ask("obsluha", "stock");
    expect(text).toMatch(/nemusí stačit: Pivo \(40 ks, minule se prodalo 156\)/);
    expect(text).toMatch(/Klobása \(300 ks\)/);
    expect(text).toContain("Došlo: Limonáda.");
    expect(offers.map((o) => o.label)).toEqual(["Udělej grilovačku (700 Kč)"]);
    await run("UPDATE stadiums SET concession_mode = 'external'");
    await send(convId, "Co nám dochází?");
    expect(await lastReply(convId)).toMatch(/pronajat/);
  });

  it("šéf fanklubu: spokojenost a proč; na venkovní zápas choreo nenabízí", async () => {
    await run("INSERT INTO fans (id, team_id, satisfaction, last_match_delta, last_match_reasons) VALUES ('f1', 'home', 70, 9, ?)", JSON.stringify(["Výhra +6", "Levné vstupné +1", "Došlo limonáda -2"]));
    const { convId, text, offers } = await ask("sef_fanklubu", "fans");
    expect(text).toContain("70 ze 100");
    expect(text).toContain("výhra +6, levné vstupné +1, v bufetu došlo: limonáda -2");
    expect(text).toContain("po posledním zápase se zvedla o 9");
    expect(offers.map((o) => o.label)).toEqual(["Připrav choreo (1 000 Kč)"]);
    await run("UPDATE matches SET home_team_id = 'away', away_team_id = 'home' WHERE id = 'm1'");
    await send(convId, "Co fanoušci?");
    expect((await open(convId)).quickQuestions).toHaveLength(staffQuestions("sef_fanklubu").length);
  });

  it("ekonom: týden v pokladně a končící smlouvy", async () => {
    await run(`INSERT INTO transactions (id, team_id, type, amount, balance_after, description, game_date) VALUES
      ('t1', 'home', 'match_income', 20000, 0, 'Vstupné', '2027-01-12T16:00:00Z'), ('t2', 'home', 'wage', -15000, 0, 'Mzdy', '2027-01-11T16:00:00Z'), ('t3', 'home', 'wage', -90000, 0, 'Mzdy', '2026-12-20T16:00:00Z')`);
    await run("INSERT INTO sponsor_contracts (id, team_id, sponsor_name, sponsor_type, monthly_amount, seasons_total, seasons_remaining, category) VALUES ('k1', 'home', 'Pila Volary', 'local', 4000, 1, 1, 'main'), ('k2', 'home', 'Pekárna', 'local', 2000, 2, 2, 'banner')");
    const { convId, text } = await ask("ekonom", "week");
    expect(text).toMatch(/přišlo 20 000 Kč.*odešlo 15 000 Kč/s);
    expect(text).toContain("jsme 5 000 Kč v plusu");
    expect(text).toContain("vstupné (20 000 Kč)");
    await send(convId, "Kterým sponzorům končí smlouva?");
    const sponsors = await lastReply(convId);
    expect(sponsors).toContain("Pila Volary (hlavní sponzor)");
    expect(sponsors).not.toContain("Pekárna");
  });

  it("skaut: na čem dělá a kolik mu zbývá, úkol se zadává na jeho stránce", async () => {
    await run(`INSERT INTO scout_assignments (id, team_id, staff_id, positions, age_min, age_max, radius_km, weekly_cost, weeks_total, weeks_worked, reports_sent, started_game_date, assignment_type)
      VALUES ('a1', 'home', 'skaut', '["DEF"]', 18, 23, 20, 300, 4, 1, 2, '2027-01-04', 'area')`);
    const { convId, text, offers } = await ask("skaut", "assignment");
    expect(text).toMatch(/do 20 km/);
    expect(text).toMatch(/zbývají 3 týdny/i);
    expect(text).toContain("odeslaná hlášení: 2");
    expect(offers).toEqual([]);
    expect((await open(convId)).messages.at(-1).metadata).toMatchObject({ type: "staff_reply", scoutId: "skaut" });
  });

  it("každá role má otázku, kterou sama pozná i z běžné věty", () => {
    for (const role of Object.keys(ROLE_DEFS) as StaffRole[]) {
      const questions = staffQuestions(role);
      expect(questions.length, role).toBeGreaterThan(0);
      if (role === "team_manager") continue;
      for (const q of questions) {
        expect(staffTopicOf(role, q.text), `${role}: ${q.text}`).toBe(q.id);
        expect(q.label.length, q.label).toBeLessThanOrEqual(22);
      }
      expect(staffTopicOf(role, "Jak se má manželka?"), role).toBeNull();
    }
  });

  it("slovo z oboru v běžné řeči data nespustí, dotaz a pokyn ano", () => {
    const chat: [Parameters<typeof staffTopicOf>[0], string][] = [
      ["kondicni_trener", "Zajdeš po tréninku na pivo?"], ["trener_brankaru", "Chytal jsi kdysi sám?"], ["obsluha", "Už tě to v tom bufetu nebaví?"],
      ["ekonom", "Mohl bys mi zvednout rozpočet?"], ["asistent", "Dneska dobrý trénink"], ["maser", "Díky za masáž, záda jsou jako nová"],
      ["psycholog", "Nechceš taky někdy odejít?"], ["trener_mladeze", "Taky jsi byl mladý"], ["u21_coach", "Dneska trénujete fakt dobře"],
      ["u21_coach", "Kluci hrajou hezky"],
    ];
    for (const [role, text] of chat) expect(staffTopicOf(role, text), text).toBeNull();
    const work: [Parameters<typeof staffTopicOf>[0], string, string][] = [
      ["kondicni_trener", "Kolik kluků chodí na trénink?", "weight"], ["kondicni_trener", "Mikeš má nadváhu", "weight"], ["lekar", "Máme zraněné?", "injured"],
      ["maser", "Promasíruj kluky", "tired"], ["obsluha", "Došlo pivo?", "stock"], ["obsluha", "Kolik máme klobás?", "stock"],
      ["spravce_hriste", "Posekej trávník", "pitch"], ["spravce_hriste", "Trávník?", "pitch"], ["ekonom", "Obejdi sponzory", "sponsors"],
      ["ekonom", "Kolik máme peněz?", "week"], ["psycholog", "Chce někdo pryč?", "leaving"], ["skaut", "Našel jsi někoho?", "assignment"],
      ["trener_brankaru", "Jak chytají kluci?", "keepers"], ["sef_fanklubu", "Co říkají fanoušci?", "fans"],
      ["u21_coach", "Kdy máte trénink?", "u21_week"], ["u21_coach", "Jaký je rozpis?", "u21_week"],
      ["u21_coach", "Je někdo zralý na áčko?", "u21_ready"], ["u21_coach", "Koho poslat na hostování?", "u21_sitting"],
      ["u21_coach", "Kdo jen sedí na lavičce?", "u21_sitting"], ["u21_coach", "Kdo hraje málo?", "u21_sitting"],
      ["u21_coach", "Kdo má na základ?", "u21_ready"], ["u21_coach", "Koho bych si mohl vzít na lavičku?", "u21_ready"],
      ["u21_coach", "Kdo by u nás mohl střídat?", "u21_ready"], ["u21_coach", "Máme někoho na střídání?", "u21_ready"],
      ["u21_coach", "Kdo nehraje v základu?", "u21_sitting"], ["u21_coach", "Kdo hraje málo a jen střídá?", "u21_sitting"],
      ["u21_coach", "Komu chybí do áčka jen málo?", "u21_ready"], ["u21_coach", "Kdo u nás nehraje, i když na áčko má?", "u21_ready"],
    ];
    for (const [role, text, topic] of work) expect(staffTopicOf(role, text), text).toBe(topic);
  });

  it("na co data nemá, to neví a vyjmenuje, na co se ptát jde", () => {
    expect(unknownAnswer("lekar")).toBe("Tohle nevím, trenére. Můžu vám říct, kdo je zraněný a na jak dlouho.");
    expect(unknownAnswer("ekonom")).toBe("Tohle nevím, trenére. Můžu vám říct, kterým sponzorům končí smlouva a jak dopadl týden v pokladně.");
    expect(unknownAnswer("u21_coach")).toBe("Tohle nevím, trenére. Můžu vám říct, kdo je zralý na áčko, kdo málo hraje a co tento týden trénujeme.");
  });
});

describe("úkol rovnou z SMS", () => {
  const tireOne = () => run("UPDATE players SET life_context = json_set(life_context, '$.condition', 72) WHERE id = 'home-p5'");

  it("klepnutí úkol zadá za stejnou cenu a zdarma na kreditu, podruhé už ne", async () => {
    await tireOne();
    const { convId, offers } = await ask("maser", "tired");
    const before = await credit();
    expect((await send(convId, offers[0].text, offers[0].id)).status).toBeLessThan(300);
    expect(await budget()).toBe(39700);
    expect(await credit()).toBe(before);
    expect(await tasks()).toEqual([{ task_type: "massage_prep", target_player_id: null, status: "active", cost_paid: 300 }]);
    expect(await lastReply(convId)).toMatch(/ráno v den zápasu/i);
    expect((await open(convId)).quickQuestions.some((q: { id: string }) => q.id.startsWith("task:"))).toBe(false);
    await send(convId, offers[0].text, offers[0].id);
    expect(await budget()).toBe(39700);
    expect(await tasks()).toHaveLength(1);
  });

  it("v den zápasu proběhne hned a odpověď řekne výsledek", async () => {
    await run("UPDATE teams SET game_date = ? WHERE id = 'home'", MATCH_DAY);
    await tireOne();
    const { convId, offers } = await ask("maser", "tired");
    await send(convId, offers[0].text, offers[0].id);
    expect(await lastReply(convId)).toMatch(/Jan Hráčhome5 72 → \d+/);
  });

  it("vymyšlená nebo včerejší nabídka nic nezadá a nestrhne", async () => {
    await tireOne();
    const { convId, offers } = await ask("maser", "tired");
    await send(convId, "Promasíruj je", "task:massage_prep:home-p1:0");
    expect(await tasks()).toHaveLength(0);
    await send(convId, "Kdo je unavený?");
    await run("UPDATE teams SET game_date = ? WHERE id = 'home'", MATCH_DAY);
    expect((await open(convId)).quickQuestions.some((q: { id: string }) => q.id.startsWith("task:"))).toBe(false);
    await send(convId, offers[0].text, offers[0].id);
    expect(await tasks()).toHaveLength(0);
    expect(await budget()).toBe(40000);
  });

  it("bez peněz řekne proč a úkol nezadá", async () => {
    await tireOne();
    const { convId, offers } = await ask("maser", "tired");
    await run("UPDATE teams SET budget = 100 WHERE id = 'home'");
    await send(convId, offers[0].text, offers[0].id);
    expect(await tasks()).toHaveLength(0);
    expect(await lastReply(convId)).toBe("Na tohle teď v pokladně nemáme, trenére. Stálo by to 300 Kč.");
  });

  it("kdo odpočívá nebo už na úkolu je, tlačítko nenabídne a řekne to", async () => {
    await tireOne();
    await hire("maser");
    const convId = await thread("maser");
    await run("UPDATE staff_members SET task_cooldown_until = '2027-01-20'");
    await send(convId, "Kdo je unavený?");
    expect(await lastReply(convId)).toMatch(/od 20\. 1\./);
    expect(await lastReply(convId)).not.toMatch(/ráno/);
    expect((await open(convId)).quickQuestions.some((q: { id: string }) => q.id.startsWith("task:"))).toBe(false);
  });
});

describe("vlákno zaměstnance", () => {
  it("tlačítko založí jedno vlákno bez zprávy", async () => {
    await hire("lekar");
    const convId = await thread("lekar");
    expect(await thread("lekar")).toBe(convId);
    expect((await open(convId))).toMatchObject({ canReply: true, channel: "sms", messages: [] });
    expect((await call("POST", "staff/nikdo/conversation")).status).toBe(404);
  });

  it("otázka na hráče jménem je zdarma, řeč mimo data stojí kredit a odpoví model", async () => {
    kvStore.set("ai_provider", "workers-ai");
    await run("INSERT INTO injuries (id, player_id, team_id, type, description, severity, days_remaining, days_total) VALUES ('i1', 'home-p3', 'home', 'koleno', 'koleno', 'stredni', 9, 12)");
    await hire("lekar");
    const convId = await thread("lekar");
    const start = await credit();
    await send(convId, "Jak je na tom Hráčhome3?");
    expect(await lastReply(convId)).toContain("Jan Hráčhome3: koleno, ještě asi 9 dní");
    await send(convId, "Co dělá Hráčhome2?");
    expect(await lastReply(convId)).toMatch(/Jan Hráčhome2: .*zdravý/);
    expect(await credit()).toBe(start);
    expect(model).not.toHaveBeenCalled();
    await send(convId, "Jak se má manželka?");
    expect(model).toHaveBeenCalled();
    expect(await lastReply(convId)).toContain("manželka je v pořádku");
    expect(await credit()).toBeLessThan(start);
  });

  it("odmítnutý text modelu se platí, jinak by šlo model volat zdarma dokola; nedostupný model kredit vrátí", async () => {
    kvStore.set("ai_provider", "workers-ai");
    await hire("lekar");
    const convId = await thread("lekar");
    const start = await credit();
    model.mockResolvedValueOnce({ response: JSON.stringify({ text: "Já to zařídím, trenére." }) });
    await send(convId, "Jak se má manželka?");
    expect(model).toHaveBeenCalled();
    expect(await lastReply(convId)).toMatch(/nevím.*zraněný/i);
    const paid = await credit();
    expect(paid).toBeLessThan(start);
    model.mockRejectedValue(new Error("model neodpovídá"));
    await send(convId, "A co děti?");
    model.mockReset().mockImplementation(async () => ({ response: MODEL_REPLY }));
    expect(await lastReply(convId)).toMatch(/nevím.*zraněný/i);
    expect(await credit()).toBe(paid);
  });

  it("zaměstnanec, který se jmenuje jako hráč, se smí podepsat", async () => {
    kvStore.set("ai_provider", "workers-ai");
    await hire("lekar");
    const convId = await thread("lekar");
    const me = (await loadStaffMember(db, "home", "lekar"))!;
    await run("UPDATE players SET last_name = ? WHERE id = ?", me.lastName, p(9));
    const text = `Jsem jen ${me.firstName} ${me.lastName}, trenére, žádný počítač.`;
    model.mockResolvedValueOnce({ response: JSON.stringify({ text }) });
    await send(convId, "Nejsi ty počítač?");
    expect(await lastReply(convId)).toBe(text);
  });

  it("bez modelu odpoví, co ví, a kredit nestojí", async () => {
    await hire("lekar");
    const convId = await thread("lekar");
    const start = await credit();
    await send(convId, "Jak se má manželka?");
    expect(await lastReply(convId)).toMatch(/nevím.*zraněný/i);
    expect(await credit()).toBe(start);
  });

  it("po výhozu zůstane vlákno ke čtení, po změně role odpovídá podle nové", async () => {
    await hire("lekar");
    const convId = await thread("lekar");
    await send(convId, "Kdo je zraněný?");
    await run("UPDATE staff_members SET role = 'maser' WHERE id = 'lekar'");
    expect((await open(convId)).quickQuestions.map((q: { id: string }) => q.id)).toEqual(staffQuestions("maser").map((q) => q.id));
    await run("UPDATE staff_members SET team_id = NULL, role = NULL WHERE id = 'lekar'");
    expect(await open(convId)).toMatchObject({ canReply: false, readOnly: true });
    expect((await send(convId, "Haló?")).status).toBe(409);
  });
});

describe("cizí skaut u hřiště", () => {
  const sighting = (id: string, by: string) => run(
    `INSERT INTO scout_reports (id, team_id, source, club_name, distance_km, player_data, first_name, last_name, age, position, rating_lo, rating_hi, expires_at, created_game_date, created_at)
     SELECT ?, 'away', 'village_club', name, 5, ?, 'X', 'Y', 20, 'MID', 40, 50, '2030-01-01', '2027-01-14', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 day') FROM teams WHERE id = 'home'`,
    id, JSON.stringify({ gamePlayerId: p(5), seen: { clubKnown: true, by } }));

  it("kdo o něm trenérovi napsal, ten na dotaz zdarma odpoví, i když padne slovo hřiště nebo zápas", async () => {
    await run("DELETE FROM scout_reports");
    await sighting("vis-1", "groundskeeper");
    await sighting("vis-2", "team_manager");
    await hire("spravce_hriste");
    await run(`INSERT INTO staff_members (id, district, team_id, role, extra_role, profession, first_name, last_name, gender, age, weekly_wage, signing_fee, avatar)
      VALUES ('vedouci', 'Prachatice', 'home', NULL, 'team_manager', 'asistent', 'Alena', 'Pořádná', 'f', 45, 230, 900, '{}')`);
    const before = await credit();
    for (const [staffId, question] of [["spravce_hriste", "Kdo byl ten skaut na hřišti?"], ["vedouci", "Odkud byl ten skaut na zápase?"]]) {
      const convId = await thread(staffId);
      await send(convId, question);
      expect(await lastReply(convId)).toMatch(/ tu měl pozorovatele\. Byl to skaut klubu .+, víc o tom nevím\.$/);
    }
    expect(await credit()).toBe(before);
    expect(model).not.toHaveBeenCalled();
  });

  it("kdo o žádném neví, odpovídá jako jindy", async () => {
    await run("DELETE FROM scout_reports");
    await hire("spravce_hriste");
    const convId = await thread("spravce_hriste");
    await send(convId, "Nebyl tu u trávníku nějaký skaut?");
    expect(await lastReply(convId)).not.toMatch(/skaut/);
  });
});

describe("pondělní tip skauta", () => {
  it("povídání se skautem nezpůsobí, že stejného hráče doporučí znovu", async () => {
    await hire("skaut");
    await run(`INSERT INTO free_agents (id, district, first_name, last_name, age, position, overall_rating, hidden_talent, weekly_wage, village_id, expires_at)
      SELECT 'fa1', 'Prachatice', 'Petr', 'Nadějný', 22, 'MID', 99, 90, 100, village_id, '2027-06-01' FROM teams WHERE id = 'home'`);
    const { executeStaffTick } = await import("./staff-tick");
    const convId = await thread("skaut");
    const tips = async () => (await db.prepare("SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ? AND body LIKE '%Nadějný%'").bind(convId).first<{ n: number }>())!.n;
    await executeStaffTick({ DB: db }, new Date("2027-01-18T05:00:00Z"), { force: true });
    expect(await tips()).toBe(1);
    await run("UPDATE messages SET sent_at = '2026-12-20T05:00:00Z' WHERE conversation_id = ?", convId);
    for (let i = 0; i < 4; i++) await send(convId, "Na čem teď děláš?");
    await executeStaffTick({ DB: db }, new Date("2027-01-25T05:00:00Z"), { force: true });
    expect(await tips()).toBe(1);
  });
});

describe("kontrola textu modelu", () => {
  it("cizí jméno, číslo mimo fakta, slib a opakování neprojdou", async () => {
    await hire("lekar");
    expect(await loadStaffMember(db, "home", "lekar")).not.toBeNull();
    const facts = "Zraněný je: Jan Hráčhome3 (koleno, ještě asi 9 dní).";
    const squad = ["Jan Hráčhome3", "Jan Hráčhome9"];
    const check = (body: string, last = "") => staffReplyProblem(body, { facts, squad, last });
    expect(check("Hráčhome3 bude chybět ještě 9 dní.")).toBeNull();
    expect(check("Hráčhome9 je taky zraněný.")).toContain("Hráčhome9");
    expect(check("Vrátí se za 3 dny.")).toContain("3");
    expect(check("Já to zařídím, trenére.")).toContain("slibuje");
    expect(check("Na pivo klidně zajdu.")).toContain("slibuje");
    expect(check("Nevím, trenére.", "nevím trenére")).toContain("opakuje");
  });
});
