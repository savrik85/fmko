/**
 * Smazání účtu (POST /auth/delete-account) na skutečné D1, KV a R2 se všemi migracemi.
 * Hlavní test nehlídá seznam tabulek: po smazání projde všechny sloupce celé databáze
 * a hledá id, e-mail, jméno a texty hráče. Nová tabulka s jeho daty se tak ozve sama,
 * jakmile ji test naplní.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";
import { Hono } from "hono";
import { hashPassword } from "../auth/password";
import { createSession, getSession } from "../auth/session";
import type { Bindings } from "../index";
import { authRouter } from "../routes/auth";
import { teamsRouter } from "../routes/teams";
import { DELETED_COACH_NAME, DELETED_MESSAGE_TEXT, textWithoutCoach } from "./account-deletion";

const app = new Hono<{ Bindings: Bindings }>();
app.route("/api/teams", teamsRouter);
app.route("/auth", authRouter);

const PASSWORD = "Heslo12345";
// Každý test maže čerstvého hráče, aby ho CI po výpadku spojení mohlo zopakovat.
let round = 0;
let LEAVING = "";
let SECRET = "";
let COACH = "";
/** Id řádku bez id hráče, jinak by ho hledání stop našlo v řádcích, které mají zůstat. */
const id = (name: string) => `${name}-r${round}`;

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

let mf: Miniflare;
let db: D1Database;
let bucket: R2Bucket;
let env: Bindings;
let token: string;
let otherToken: string;
let teamId: string;
let otherTeamId: string;

const run = (sql: string, ...binds: unknown[]) => db.prepare(sql).bind(...binds).run();
const first = <T>(sql: string, ...binds: unknown[]) => db.prepare(sql).bind(...binds).first<T>();

function remove(password: unknown, withToken = token): Promise<Response> {
  return Promise.resolve(app.request("/auth/delete-account", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${withToken}` }, body: JSON.stringify({ password }),
  }, env));
}

async function register(userId: string, coach: string, club: string): Promise<{ token: string; teamId: string }> {
  await run("INSERT INTO users (id, email, display_name, password_hash, last_activity_at) VALUES (?, ?, ?, ?, ?)",
    userId, `${userId}@example.test`, coach, await hashPassword(PASSWORD), new Date().toISOString());
  const session = await createSession(env.SESSION_KV, userId, `${userId}@example.test`, null);
  // Některé obce mají klubů dost, vezme se první, kde je místo.
  const villages = (await db.prepare("SELECT id FROM villages WHERE district = 'Prachatice' AND id NOT IN (SELECT village_id FROM teams) ORDER BY id LIMIT 5").all<{ id: string }>()).results;
  let res = new Response(null, { status: 400 });
  for (const village of villages) {
    res = await app.request("/api/teams", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session}` },
      body: JSON.stringify({ villageId: village.id, name: club, managerName: coach, managerBackstory: "hospodsky" }),
    }, env);
    if (res.status !== 400) break;
  }
  expect(res.status, await res.clone().text()).toBe(201);
  return { token: session, teamId: (await res.json() as { id: string }).id };
}

/** Místa v databázi, kde se objevuje některý z hledaných textů: „tabulka.sloupec“. */
async function traces(needles: string[]): Promise<string[]> {
  const tables = (await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all<{ name: string }>()).results;
  const infos = await db.batch<{ name: string }>(tables.map((t) => db.prepare(`PRAGMA table_info("${t.name}")`)));
  const columns = infos.map((info) => info.results.map((c) => c.name));
  const rows = await db.batch<Record<string, number | null>>(tables.map((t, i) => db.prepare(
    `SELECT ${columns[i].map((c) => `MAX(${needles.map((_, n) => `instr(CAST("${c}" AS TEXT), ?${n + 1}) > 0`).join(" OR ")}) AS "${c}"`).join(", ")} FROM "${t.name}"`,
  ).bind(...needles)));
  return tables.flatMap((t, i) => columns[i].filter((c) => rows[i].results[0]?.[c]).map((c) => `${t.name}.${c}`)).sort();
}

beforeAll(async () => {
  mf = new Miniflare({
    modules: true, script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: ["DB"], kvNamespaces: ["SESSION_KV", "CACHE_KV"], r2Buckets: ["SEED_DATA"],
  });
  db = await mf.getD1Database("DB");
  bucket = await mf.getR2Bucket("SEED_DATA") as unknown as R2Bucket;
  env = { DB: db, SESSION_KV: await mf.getKVNamespace("SESSION_KV"), CACHE_KV: await mf.getKVNamespace("CACHE_KV"), SEED_DATA: bucket } as unknown as Bindings;
  const dir = new URL("../../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(new URL(file, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\n/g, " "));
  }
  await db.exec("ALTER TABLE users ADD COLUMN last_activity_at TEXT");
  await db.exec("ALTER TABLE teams ADD COLUMN training_days TEXT");
  ({ token: otherToken, teamId: otherTeamId } = await register("user-staying", "Karel Zůstal", "SK Zůstal"));
}, 180_000);
afterAll(async () => { await mf?.dispose(); });

async function fillPersonalData(): Promise<void> {
  const league = (await first<{ league_id: string }>("SELECT league_id FROM teams WHERE id = ?", teamId))!.league_id;
  const player = (await first<{ id: string }>("SELECT id FROM players WHERE team_id = ? LIMIT 1", teamId))!.id;
  const manager = (await first<{ id: string }>(`SELECT id FROM managers WHERE user_id = '${LEAVING}'`))!.id;
  const text = `Text ${SECRET}`;
  // Telefon: vlastní vlákno s fotkou a kopie u druhého trenéra.
  await run(`INSERT INTO conversations (id, team_id, type, title, participant_id, last_message_text) VALUES ('${id("c-own")}', ?, 'manager', 'Karel', ?, ?)`, teamId, otherTeamId, text);
  await run(`INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, metadata) VALUES ('${id("m-own")}', '${id("c-own")}', 'user', ?, ?, ?, ?)`,
    teamId, COACH, text, JSON.stringify({ type: "photo", photoKey: `photos/${LEAVING}.jpg` }));
  await run(`INSERT INTO conversations (id, team_id, type, title, participant_id, last_message_text) VALUES ('${id("c-other")}', ?, 'manager', ?, ?, ?)`, otherTeamId, COACH, teamId, text);
  await run(`INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, sent_at) VALUES ('${id("m-reply")}', '${id("c-other")}', 'user', ?, 'Karel', 'Moje odpověď', '2026-12-01T10:00:00Z')`, otherTeamId);
  await run(`INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, sent_at) VALUES ('${id("m-copy")}', '${id("c-other")}', 'manager', ?, ?, ?, '2026-12-02T10:00:00Z')`, teamId, COACH, text);
  // Společný chat: poslední zpráva je od odcházejícího.
  await run(`INSERT INTO group_chats (id, scope, scope_id, title, last_message_text) VALUES ('${id("g-test")}', 'league', '${id("test-scope")}', 'Kabina', ?)`, text);
  await run(`INSERT INTO group_messages (id, group_chat_id, sender_team_id, sender_name, body, sent_at) VALUES ('${id("gm-1")}', '${id("g-test")}', ?, 'SK Zůstal', 'Zpráva od Karla', '2026-12-01T10:00:00Z'), ('${id("gm-2")}', '${id("g-test")}', ?, 'SK Odchod', ?, '2026-12-02T10:00:00Z')`, otherTeamId, teamId, text);
  // Reakce: odcházející na Karlovu zprávu, Karel na zprávu odcházejícího i na svou.
  await run(`INSERT INTO group_message_reactions (message_id, team_id, emoji) VALUES ('${id("gm-1")}', ?, '👍'), ('${id("gm-2")}', ?, '😂'), ('${id("gm-1")}', ?, '❤️')`, teamId, otherTeamId, otherTeamId);
  await run(`INSERT INTO chat_messages (id, league_id, team_id, team_name, message) VALUES ('${id("ch-1")}', ?, ?, 'SK Odchod', ?)`, league, teamId, text);
  await run(`INSERT INTO competition_board_messages (id, league_id, season_number, team_id, sender_name, sender_role, body) VALUES ('${id("b-1")}', ?, 1, ?, ?, 'clen', ?)`, league, teamId, COACH, text);
  // Socky: vlastní příspěvek, komentář a odpověď druhého trenéra na něj.
  await run(`INSERT INTO social_posts (id, user_id, team_id, body) VALUES ('${id("p-1")}', '${LEAVING}', ?, ?)`, teamId, text);
  await run(`INSERT INTO social_comments (id, target_key, author_kind, user_id, team_id, author_name, body) VALUES ('${id("sc-1")}', 'news:x', 'manager', '${LEAVING}', ?, ?, ?)`, teamId, COACH, text);
  await run(`INSERT INTO social_comments (id, target_key, author_kind, user_id, team_id, author_name, reply_to_id, body) VALUES ('${id("sc-2")}', 'news:x', 'manager', 'user-staying', ?, 'Karel', '${id("sc-1")}', 'Souhlas')`, otherTeamId);
  await run(`INSERT INTO social_likes (target_key, user_id) VALUES ('news:x', '${LEAVING}')`);
  await run(`INSERT INTO social_mutes (user_id, kind, value, label) VALUES ('${LEAVING}', 'team', ?, 'SK Zůstal')`, otherTeamId);
  await run(`INSERT INTO social_reports (id, target_key, user_id, reason) VALUES ('${id("sr-1")}', 'news:x', '${LEAVING}', ?)`, text);
  // Noviny: rozhovor i cizí článek se jménem.
  await run(`INSERT INTO news (id, league_id, team_id, type, headline, body) VALUES ('${id("n-int")}', ?, ?, 'interview', ?, ?)`, league, teamId, COACH, text);
  await run(`INSERT INTO news (id, league_id, team_id, type, headline, body) VALUES ('${id("n-round")}', ?, NULL, 'round', 'Souhrn kola', ?)`, league, `Trenér ${COACH} slavil.`);
  await run(`INSERT INTO coach_interviews (id, league_id, team_id, manager_id, match_calendar_id, game_week, questions, answers, article_news_id, expires_at) VALUES ('${id("i-1")}', ?, ?, ?, 'cal', 1, '[]', ?, '${id("n-int")}', '2027-01-01')`, league, teamId, manager, JSON.stringify([text]));
  // Vztahy, sliby, rodina, propojení, hlášení chyby, přání.
  await run("INSERT INTO manager_relations (team_a_id, team_b_id, respect, heat, history) VALUES (?, ?, 1, 1, ?)", ...[teamId, otherTeamId].sort(), JSON.stringify([{ text }]));
  await run(`INSERT INTO manager_family (user_a_id, user_b_id) VALUES ('${LEAVING}', 'user-staying')`);
  await run("INSERT INTO club_links (team_id, group_id, note) VALUES (?, 'grp', ?)", teamId, text);
  await run(`INSERT INTO bug_reports (id, user_id, team_id, page_url, comment, image_key) VALUES ('${id("br-1")}', '${LEAVING}', ?, '/prehled', ?, 'bug-reports/${id("br-1")}.png')`, teamId, text);
  await run(`INSERT INTO bug_report_replies (id, report_id, body, team_id) VALUES ('${id("brr-1")}', '${id("br-1")}', ?, ?)`, text, teamId);
  await run(`INSERT INTO christmas_cards (user_id, year, team_id, wish) VALUES ('${LEAVING}', 2026, ?, ?)`, teamId, text);
  await run(`INSERT INTO league_requests (id, name, email, district, status, user_id) VALUES ('${id("lr-1")}', ?, '${LEAVING}@example.test', 'Prachatice', 'activated', '${LEAVING}')`, COACH);
  await run(`INSERT INTO push_subscriptions (id, team_id, endpoint, p256dh, auth) VALUES ('${id("ps-1")}', ?, ?, 'x', 'x')`, teamId, `https://push.test/${SECRET}`);
  await run(`INSERT INTO notifications (id, team_id, type, title, body) VALUES ('${id("no-1")}', ?, 'system', 'x', ?)`, teamId, text);
  await run(`INSERT INTO classifieds (id, team_id, team_name, league_id, category, message, expires_at) VALUES ('${id("cl-1")}', ?, 'SK Odchod', ?, 'other', ?, '2027-01-01')`, teamId, league, text);
  await run(`INSERT INTO transfer_offers (id, player_id, from_team_id, to_team_id, offer_amount, message, expires_at) VALUES ('${id("to-1")}', ?, ?, ?, 1000, ?, '2027-01-01')`, player, teamId, otherTeamId, text);
  await run(`INSERT INTO transfer_offer_events (id, offer_id, team_id, event_type, message) VALUES ('${id("te-1")}', '${id("to-1")}', ?, 'offer', ?)`, teamId, text);
  await run(`UPDATE users SET ui_prefs = ? WHERE id = '${LEAVING}'`, JSON.stringify({ analyticsConsent: { choice: "granted" } }));
  // Soubory hráče a cizí soubor, který musí zůstat.
  for (const key of [`photos/${LEAVING}.jpg`, `voice/coach/${teamId}/a.webm`, `voice/coach-pending/${teamId}/b.webm`, `photos/coach-pending/${teamId}/c.jpg`, `bug-reports/${id("br-1")}.png`, `voice/coach/${otherTeamId}/keep.webm`]) {
    await bucket.put(key, "x");
  }
}

describe("jméno trenéra v textech", () => {
  it("nahradí se i se slovem trenér v jeho pádu", () => {
    expect(textWithoutCoach("Trenér Jan Jun slavil. Rozhovor s trenérem Jan Jun. U trenéra Jan Jun. Jan Jun mlčí.", "Jan Jun"))
      .toBe("Bývalý trenér slavil. Rozhovor s bývalým trenérem. U bývalého trenéra. bývalý trenér mlčí.");
  });
  it("delší příjmení se nedotkne", () => {
    expect(textWithoutCoach("Jan Junek střídal, trenér Jan Junek ne.", "Jan Jun")).toBe("Jan Junek střídal, trenér Jan Junek ne.");
  });
  it("když se tak jmenuje i hráč, mizí jen za slovem trenér", () => {
    expect(textWithoutCoach("Jan Jun dal gól, trenér Jan Jun tleskal.", "Jan Jun", true)).toBe("Jan Jun dal gól, bývalý trenér tleskal.");
  });
});

describe("smazání účtu", () => {
  beforeEach(async () => {
    round += 1;
    const suffix = String.fromCharCode(96 + round);
    LEAVING = `user-leaving-${suffix}`;
    SECRET = `tajemstvi-hrace-${suffix}`;
    COACH = `Bohumír Zkušební${suffix}`;
    for (const file of (await bucket.list()).objects) await bucket.delete(file.key);
    ({ token, teamId } = await register(LEAVING, COACH, `SK Odchod ${suffix.toUpperCase()}`));
  });

  it("bez přihlášení, se špatným heslem a u správce nic nesmaže", async () => {
    expect((await remove(PASSWORD, "neznamy")).status).toBe(401);
    expect((await remove(undefined)).status).toBe(400);
    expect((await remove("Spatne123")).status).toBe(403);
    await run("UPDATE users SET is_admin = 1 WHERE id = ?", LEAVING);
    expect((await remove(PASSWORD)).status).toBe(403);
    await run("UPDATE users SET is_admin = 0 WHERE id = ?", LEAVING);
    expect((await first<{ user_id: string }>("SELECT user_id FROM teams WHERE id = ?", teamId))?.user_id).toBe(LEAVING);
  });

  it("chyba úložiště mazání zastaví a účet zůstane", async () => {
    await fillPersonalData();
    const broken = { ...env, SEED_DATA: { list: async () => { throw new Error("R2 neběží"); } } } as unknown as Bindings;
    const silenced = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await app.request("/auth/delete-account", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ password: PASSWORD }),
    }, broken);
    silenced.mockRestore();
    expect(res.status).toBe(500);
    expect(await first("SELECT id FROM users WHERE id = ?", LEAVING)).not.toBeNull();
    expect(await first("SELECT id FROM messages WHERE id = ?", id("m-own"))).not.toBeNull();
    // Po odstranění závady jde mazání zopakovat.
    expect((await remove(PASSWORD)).status).toBe(200);
    expect(await first("SELECT id FROM users WHERE id = ?", LEAVING)).toBeNull();
  });

  it("po hráči nezůstane v databázi ani v úložišti stopa, klub hraje dál a ostatním zprávy zůstanou", async () => {
    await fillPersonalData();
    const needles = [LEAVING, COACH, SECRET];
    expect((await traces(needles)).length).toBeGreaterThan(20);
    expect(await (await remove(PASSWORD)).json()).toEqual({ ok: true });

    // Jediná výjimka: id bývalého vlastníka chrání klub před oslabením jako původní AI klub.
    expect(await traces(needles)).toEqual(["teams.ai_former_user_id"]);
    expect((await bucket.list()).objects.map((o) => o.key)).toEqual([`voice/coach/${otherTeamId}/keep.webm`]);
    expect(await getSession(env.SESSION_KV, token)).toBeNull();

    // Klub má AI trenéra, ligu i kádr.
    const club = await first<{ user_id: string; league_id: string | null }>("SELECT user_id, league_id FROM teams WHERE id = ?", teamId);
    expect(club?.user_id).toBe("ai");
    expect(club?.league_id).not.toBeNull();
    expect((await first<{ n: number }>("SELECT COUNT(*) AS n FROM players WHERE team_id = ?", teamId))!.n).toBeGreaterThan(10);
    expect((await first<{ user_id: string }>("SELECT user_id FROM managers WHERE team_id = ?", teamId))?.user_id).toBe("ai");

    // Druhému trenérovi zůstanou jeho zprávy i příspěvky, od smazaného hráče jen náhradní text.
    expect(await first("SELECT title, last_message_text FROM conversations WHERE id = ?", id("c-other"))).toEqual({ title: DELETED_COACH_NAME, last_message_text: DELETED_MESSAGE_TEXT });
    expect(await first("SELECT body, sender_name FROM messages WHERE id = ?", id("m-copy"))).toEqual({ body: DELETED_MESSAGE_TEXT, sender_name: DELETED_COACH_NAME });
    expect(await first("SELECT body FROM messages WHERE id = ?", id("m-reply"))).toEqual({ body: "Moje odpověď" });
    expect(await first("SELECT last_message_text FROM group_chats WHERE id = ?", id("g-test"))).toEqual({ last_message_text: "Zpráva od Karla" });
    expect((await db.prepare("SELECT message_id, team_id, emoji FROM group_message_reactions WHERE message_id IN (?, ?)").bind(id("gm-1"), id("gm-2")).all()).results)
      .toEqual([{ message_id: id("gm-1"), team_id: otherTeamId, emoji: "❤️" }]);
    expect(await first("SELECT body, reply_to_id FROM social_comments WHERE id = ?", id("sc-2"))).toEqual({ body: "Souhlas", reply_to_id: null });
    expect(await first("SELECT body FROM news WHERE id = ?", id("n-round"))).toEqual({ body: "Bývalý trenér slavil." });
    expect((await app.request("/auth/me", { headers: { Authorization: `Bearer ${otherToken}` } }, env)).status).toBe(200);
  });

  it("hráče, který se jmenuje stejně, v článcích nepřejmenuje", async () => {
    const league = (await first<{ league_id: string }>("SELECT league_id FROM teams WHERE id = ?", teamId))!.league_id;
    const article = (body: string) => run("INSERT INTO news (id, league_id, team_id, type, headline, body) VALUES (?, ?, NULL, 'round', 'Souhrn', ?)", id("n-name"), league, body);
    const namesake = (await first<{ name: string }>("SELECT first_name || ' ' || last_name AS name FROM players WHERE team_id = ? LIMIT 1", otherTeamId))!.name;
    await run("UPDATE managers SET name = ? WHERE user_id = ?", namesake, LEAVING);
    await article(`${namesake} dal gól, trenér ${namesake} tleskal.`);
    expect((await remove(PASSWORD)).status).toBe(200);
    expect(await first("SELECT body FROM news WHERE id = ?", id("n-name"))).toEqual({ body: `${namesake} dal gól, bývalý trenér tleskal.` });
  });

  it.each([
    ["název klubu", "SK Zůstal", "SK Zůstal vyhrál, trenér SK Zůstal tleskal.", "SK Zůstal vyhrál, bývalý trenér tleskal."],
    ["běžná slova", "dal gól", "Novotný dal gól.", "Novotný dal gól."],
  ])("jméno trenéra jako %s cizí texty nepřepíše", async (_, name, before, after) => {
    const league = (await first<{ league_id: string }>("SELECT league_id FROM teams WHERE id = ?", teamId))!.league_id;
    await run("UPDATE managers SET name = ? WHERE user_id = ?", name, LEAVING);
    await run("INSERT INTO news (id, league_id, team_id, type, headline, body) VALUES (?, ?, NULL, 'round', 'Souhrn', ?)", id("n-odd"), league, before);
    expect((await remove(PASSWORD)).status).toBe(200);
    expect(await first("SELECT body FROM news WHERE id = ?", id("n-odd"))).toEqual({ body: after });
  });

  it("zprávy, které napsal jiný trenér, zůstanou slovo od slova", async () => {
    const body = `Viděl jsi ${COACH}?`;
    await run("INSERT INTO conversations (id, team_id, type, title) VALUES (?, ?, 'system', 'Test')", id("c-own-words"), otherTeamId);
    for (const type of ["user", "player"]) {
      await run("INSERT INTO messages (id, conversation_id, sender_type, sender_name, body) VALUES (?, ?, ?, 'X', ?)", id(`m-${type}`), id("c-own-words"), type, body);
    }
    expect((await remove(PASSWORD)).status).toBe(200);
    expect(await first("SELECT body FROM messages WHERE id = ?", id("m-user"))).toEqual({ body });
    expect(await first("SELECT body FROM messages WHERE id = ?", id("m-player"))).toEqual({ body: "Viděl jsi bývalý trenér?" });
    await run("DELETE FROM messages WHERE id = ?", id("m-user"));
  });

  it("propojení s jiným klubem zůstane, poznámka správce zmizí", async () => {
    await run("INSERT INTO club_links (team_id, group_id, note) VALUES (?, ?, ?)", teamId, id("grp-kept"), `Majitel ${COACH}`);
    expect((await remove(PASSWORD)).status).toBe(200);
    expect(await first("SELECT group_id, note FROM club_links WHERE team_id = ?", teamId)).toEqual({ group_id: id("grp-kept"), note: null });
  });

  it("hádání hesla zastaví brzda, i kdyby pak bylo správné", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await remove("Spatne123")).status);
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(403));
    expect(statuses[10]).toBe(429);
    expect((await remove(PASSWORD)).status).toBe(429);
    expect(await first("SELECT id FROM users WHERE id = ?", LEAVING)).not.toBeNull();
    await run("DELETE FROM rate_limit_counters");
  });

  it("jednoslovné jméno trenéra se v článcích nenahrazuje", async () => {
    const league = (await first<{ league_id: string }>("SELECT league_id FROM teams WHERE id = ?", teamId))!.league_id;
    await run("UPDATE managers SET name = 'Adam' WHERE user_id = ?", LEAVING);
    await run("UPDATE users SET display_name = 'Adam' WHERE id = ?", LEAVING);
    await run("INSERT INTO news (id, league_id, team_id, type, headline, body) VALUES (?, ?, NULL, 'round', 'Souhrn', 'Adam Novotný dal gól.')", id("n-short"), league);
    expect((await remove(PASSWORD)).status).toBe(200);
    expect(await first("SELECT body FROM news WHERE id = ?", id("n-short"))).toEqual({ body: "Adam Novotný dal gól." });
  });

  it("správci přijde vzkaz, koho smazat v PostHogu, bez jména a e-mailu", async () => {
    await run("UPDATE users SET is_admin = 1 WHERE id = 'user-staying'");
    try {
      expect((await remove(PASSWORD)).status).toBe(200);
      const notice = await first<{ body: string }>("SELECT body FROM notifications WHERE team_id = ? AND instr(body, ?) > 0", otherTeamId, LEAVING);
      expect(notice?.body).toContain("PostHogu");
      expect(notice?.body).not.toContain(COACH);
      expect(notice?.body).not.toContain("@");
    } finally {
      await run("UPDATE users SET is_admin = 0 WHERE id = 'user-staying'");
      await run("DELETE FROM notifications WHERE instr(body, ?) > 0", LEAVING);
      await run("DELETE FROM messages WHERE instr(body, ?) > 0", LEAVING);
      await run("DELETE FROM conversations WHERE instr(last_message_text, ?) > 0", LEAVING);
    }
  });

  it("starým heslem se už nepřihlásí", async () => {
    expect((await remove(PASSWORD)).status).toBe(200);
    expect((await app.request("/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: `${LEAVING}@example.test`, password: PASSWORD }) }, env)).status).toBe(401);
    expect(await first("SELECT id FROM league_requests WHERE user_id = ?", LEAVING)).toBeNull();
  });
});
