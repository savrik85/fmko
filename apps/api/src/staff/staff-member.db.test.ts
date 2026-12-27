/**
 * Hlášení zaměstnance chodí do jeho vlastního vlákna (staff/staff-member.ts). Když v klubu nikdo
 * takový není, jde zpráva do obecného vlákna.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDistrictDb, seedClub, type DistrictTestDb } from "../test-support/district-db";
import { loadStaffInRole, loadStaffMember, sendAsStaff, sendFromRole } from "./staff-member";
import { staffConversationId } from "./staff-conversation";

let testDb: DistrictTestDb;
let db: D1Database;

const addStaff = (id: string, teamId: string, role: string, gender = "m") => db.prepare(
  `INSERT INTO staff_members (id, district, team_id, role, profession, first_name, last_name, gender, age, medicine, work_rate, weekly_wage, signing_fee, avatar, hired_at)
   VALUES (?, 'Prachatice', ?, ?, 'maser', 'Karel', ?, ?, 45, 15, 9, 230, 900, '{"face":1}', '2027-01-01')`,
).bind(id, teamId, role, `Novák${id}`, gender).run();
const threads = async (teamId = "home") => (await db.prepare(
  `SELECT c.title, c.participant_id, c.participant_avatar AS avatar, c.unread_count, c.last_message_text AS preview, m.body, m.sender_name, m.metadata
     FROM conversations c JOIN messages m ON m.conversation_id = c.id WHERE c.team_id = ? ORDER BY m.rowid`,
).bind(teamId).all<Record<string, unknown>>()).results;

beforeAll(async () => {
  testDb = await createDistrictDb();
  db = testDb.db;
  await seedClub(db, { id: "home" });
  await seedClub(db, { id: "robot", userId: "ai" });
  await seedClub(db, { id: "young" });
  await db.prepare("UPDATE teams SET team_type = 'u21', parent_team_id = 'home' WHERE id = 'young'").run();
}, 180_000);
afterAll(async () => { await testDb?.dispose(); });
beforeEach(async () => {
  for (const table of ["messages", "conversations", "staff_members"]) await db.prepare(`DELETE FROM ${table}`).run();
});

describe("zaměstnanec jako kontakt", () => {
  it("jen u lidského áčka a jen ve svém klubu", async () => {
    await addStaff("a", "home", "maser", "f");
    await addStaff("b", "robot", "maser");
    await addStaff("c", "young", "lekar");
    expect(await loadStaffMember(db, "home", "a")).toMatchObject({ id: "a", teamId: "home", role: "maser", gender: "f", roleTitle: "masérka", strength: 13 });
    expect(await loadStaffMember(db, "robot", "b")).toBeNull();
    expect(await loadStaffMember(db, "young", "c")).toBeNull();
    expect(await loadStaffMember(db, "home", "b")).toBeNull();
    expect(await loadStaffInRole(db, "home", "maser")).toMatchObject({ id: "a" });
    expect(await loadStaffInRole(db, "home", "lekar")).toBeNull();
  });

  it("píše do svého vlákna s obličejem, druhá zpráva jde do stejného", async () => {
    await addStaff("a", "home", "maser");
    const masseur = (await loadStaffMember(db, "home", "a"))!;
    await sendAsStaff(db, masseur, "💆 Hotovo.");
    await sendAsStaff(db, masseur, "Zítra zas.", { type: "staff", extra: 1 });
    const rows = await threads();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      title: "Karel Nováka (masér)", participant_id: "st-a", avatar: '{"face":1}', unread_count: 2, preview: "Zítra zas.",
      body: "💆 Hotovo.", sender_name: "Karel Nováka", metadata: '{"type":"staff"}',
    });
    expect(rows[1].metadata).toBe('{"type":"staff","extra":1}');
  });

  it("po změně role vlákno pokračuje pod novou rolí", async () => {
    await addStaff("a", "home", "maser");
    const convId = await staffConversationId(db, "home", (await loadStaffMember(db, "home", "a"))!);
    await db.prepare("UPDATE staff_members SET role = 'lekar' WHERE id = 'a'").run();
    expect(await staffConversationId(db, "home", (await loadStaffMember(db, "home", "a"))!)).toBe(convId);
    expect(await db.prepare("SELECT title FROM conversations WHERE id = ?").bind(convId).first()).toEqual({ title: "Karel Nováka (lékař)" });
  });
});

describe("zpráva od role", () => {
  const fallback = { name: "Zdravotník", title: "Zdravotník" };
  it("píše ten, kdo ji drží", async () => {
    await addStaff("a", "home", "lekar");
    await sendFromRole(db, "home", "lekar", "🤕 Jan si natáhl sval.", fallback, { preview: "🤕 Zranění", metadata: { type: "event" } });
    expect(await threads()).toMatchObject([{ participant_id: "st-a", preview: "🤕 Zranění", body: "🤕 Jan si natáhl sval.", metadata: '{"type":"event"}' }]);
  });
  it("bez něj jde do obecného vlákna", async () => {
    await sendFromRole(db, "home", "lekar", "🤕 Jan si natáhl sval.", fallback, { preview: "🤕 Zranění", metadata: { type: "event" } });
    expect(await threads()).toMatchObject([{ title: "Zdravotník", participant_id: null, sender_name: "Zdravotník", preview: "🤕 Zranění", unread_count: 1, metadata: '{"type":"event"}' }]);
  });
  it("AI klubu píše dál obecné vlákno", async () => {
    await addStaff("b", "robot", "lekar");
    await sendFromRole(db, "robot", "lekar", "Zpráva", fallback);
    expect(await threads("robot")).toMatchObject([{ title: "Zdravotník", participant_id: null }]);
  });
});
