/**
 * SMS se zaměstnancem klubu. Na otázky k jeho práci a na hráče odpoví data (zdarma), na ostatní řeči model
 * za běžný kredit; když nejede nebo mluví mimo fakta, odejde věta, co zaměstnanec ví.
 * Vedoucí mužstva má vlastní fakta (team-manager-sms.ts), úkoly z tlačítek řeší staff-offers.ts.
 */
import type { ChatEnv } from "../messaging/ai-player-chat";
import { addressedPlayers, type Addressable } from "../messaging/squad-talk";
import { asksAboutScout, staffSightingFacts } from "../scouting/scout-sightings";
import { answerAboutPlayers, answerTopic, knowsPlayers, type StaffAnswer } from "./staff-answers";
import { staffMessageStmts } from "./staff-conversation";
import type { ClubStaff } from "./staff-member";
import { isTaskOption } from "./staff-offers";
import { gameDay } from "./staff-tasks";
import { staffTopicIds, staffTopicOf, unknownAnswer } from "./staff-topics";
import { staffReplyProblem, writeOffTopic } from "./staff-writer";
import { answeredFromData as managerAnswersFromData, isManagerTopic, replyAsTeamManager } from "./team-manager-sms";
import { withGender } from "./team-manager-texts";

const MAX_ASKED = 3;

/** Hráči klubu (áčko i U21), na které se jde ptát jménem. */
async function loadSquad(db: D1Database, teamId: string): Promise<Addressable[]> {
  return (await db.prepare(
    `SELECT p.id, p.first_name AS firstName, p.last_name AS lastName, p.nickname FROM players p JOIN teams t ON t.id = p.team_id
      WHERE (t.id = ?1 OR t.parent_team_id = ?1) AND (p.status IS NULL OR p.status = 'active')`,
  ).bind(teamId).all<Addressable>()).results;
}

const topicFrom = (staff: ClubStaff, text: string, optionId: string | null): string | null =>
  (optionId && staffTopicIds(staff.role).includes(optionId) ? optionId : staffTopicOf(staff.role, text));

const askedPlayers = (staff: ClubStaff, squad: readonly Addressable[], text: string): Addressable[] =>
  (knowsPlayers(staff.role) ? addressedPlayers(squad, text).slice(0, MAX_ASKED) : []);

/** Trenér se ptá na cizího skauta, o kterém mu zaměstnanec napsal (scouting/scout-sightings.ts). Když o žádném neví, `null`. */
async function scoutAnswer(db: D1Database, staff: ClubStaff, text: string, optionId: string | null): Promise<string | null> {
  if (optionId || !asksAboutScout(text)) return null;
  const facts = await staffSightingFacts(db, staff.teamId, staff.role);
  return facts.length > 0 ? facts.map((f) => f.text).join("\n") : null;
}

/** Odpoví na SMS data bez modelu? Taková SMS nestojí kredit. */
export async function answeredFromData(db: D1Database, staff: ClubStaff, text: string, optionId: string | null): Promise<boolean> {
  if (isTaskOption(optionId)) return true;
  if (await scoutAnswer(db, staff, text, optionId) !== null) return true;
  if (staff.role === "team_manager") return managerAnswersFromData(db, staff.teamId, text, optionId);
  return topicFrom(staff, text, optionId) !== null || askedPlayers(staff, await loadSquad(db, staff.teamId), text).length > 0;
}

export interface StaffReplyInput {
  staff: ClubStaff;
  convId: string;
  text: string;
  optionId: string | null;
  /** Výsledek úkolu zadaného tlačítkem (staff-offers.ts takeOffer). Zadává se před odpovědí. */
  taskOutcome: string | null;
  pace: () => Promise<void>;
}

/** Odpověď na SMS trenéra. Vrátí, jestli na ni odpovídal model: jen taková SMS stojí kredit. */
export async function replyAsStaff(db: D1Database, env: ChatEnv, o: StaffReplyInput): Promise<boolean> {
  const { staff, convId, optionId } = o;
  const scouts = o.taskOutcome === null ? await scoutAnswer(db, staff, o.text, optionId) : null;
  const known = o.taskOutcome ?? scouts;
  if (known === null && staff.role === "team_manager") {
    return replyAsTeamManager(db, env, { teamId: staff.teamId, convId, text: o.text, topic: isManagerTopic(optionId) ? optionId : null, pace: o.pace });
  }
  const { text, offers, written, answered } = known !== null ? { text: known, offers: [], written: false, answered: false } : await composeReply(db, env, o);
  const today = offers.length > 0 ? await db.prepare("SELECT game_date FROM teams WHERE id = ?").bind(staff.teamId).first<{ game_date: string }>() : null;
  await o.pace();
  await db.batch(staffMessageStmts(db, convId, staff, withGender(text, staff.gender), {
    type: "staff_reply",
    ...(written ? { ai_generated: true } : {}),
    ...(today ? { offers, offeredOn: gameDay(today.game_date) } : {}),
    // Úkoly skauta se zadávají na jeho stránce, zpráva na ni odkáže.
    ...(staff.role === "skaut" ? { scoutId: staff.id } : {}),
  }));
  return answered;
}

async function composeReply(db: D1Database, env: ChatEnv, o: StaffReplyInput): Promise<StaffAnswer & { written: boolean; answered: boolean }> {
  const { staff } = o;
  const squad = await loadSquad(db, staff.teamId);
  const topic = topicFrom(staff, o.text, o.optionId);
  // Hotová otázka jméno hráče nemá, u psané má přednost ten, na koho se trenér ptá.
  const asked = o.optionId === topic && topic !== null ? [] : askedPlayers(staff, squad, o.text);
  if (asked.length > 0) return { text: await answerAboutPlayers(db, staff, asked), offers: [], written: false, answered: false };
  if (topic) return { ...await answerTopic(db, staff, topic), written: false, answered: false };
  const [topics, scouts] = await Promise.all([
    Promise.all(staffTopicIds(staff.role).map((t) => answerTopic(db, staff, t))), staffSightingFacts(db, staff.teamId, staff.role),
  ]);
  const knowledge = [...topics.map((a) => withGender(a.text, staff.gender)), ...scouts.map((f) => f.text)];
  const names = squad.map((p) => `${p.firstName} ${p.lastName}`);
  const { text, answered } = await writeOffTopic(db, env, staff, o, [...knowledge, "Úkoly ti trenér zadává tlačítkem pod tvojí odpovědí nebo na stránce Zaměstnanci, ne psanou zprávou."],
    (body, last) => staffReplyProblem(body, { facts: knowledge.join("\n"), squad: names, last }));
  return { text: text ?? unknownAnswer(staff.role as Parameters<typeof unknownAnswer>[0]), offers: [], written: text !== null, answered };
}
