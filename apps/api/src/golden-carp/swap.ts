/**
 * O zlatého kapra: výměna klubu po losu. Trenér, který hru převzal až po rozeslání pozvánek, se neměl
 * jak přihlásit; správce mu dá místo klubu bez trenéra, dokud ten nehrál. Nový klub převezme skupinu i zápasy.
 */

import { logger } from "../lib/logger";
import { createNotification } from "../community/notifications";
import { pushEnvOf } from "../community/phone-push";
import { atTime, pragueDay } from "./calendar";
import { drawNews, PURSE } from "./entries";
import {
  CARETAKER, CARP_PARTICIPANT_PREFIX, CARP_PATH, CARP_TITLE, isAiClub, latestCarp, loadEntrants, M, money, payFee, payOnce, sendCaretakerMessage,
  type CarpEnv, type CarpMatchRow,
} from "./store";

export type SwapResult =
  | { ok: true; group: string; matches: Array<{ kickoffAt: string; home: string; away: string }>; feePaid: boolean }
  | { ok: false; error: string };

const refuse = (error: string): SwapResult => ({ ok: false, error });

export async function swapClub(env: CarpEnv, outTeamId: string, inTeamId: string, now: Date): Promise<SwapResult> {
  const db = env.DB;
  const carp = await latestCarp(db);
  if (!carp || carp.status !== "groups") return refuse("Vyměnit klub jde jen mezi losem a koncem skupin.");

  const entrants = await loadEntrants(db, carp.id);
  const leaving = entrants.find((e) => e.team_id === outTeamId && e.group_code);
  if (!leaving?.group_code) return refuse("Klub, který má odejít, v turnaji není.");
  if (!isAiClub(leaving)) return refuse("Klub, který má odejít, má trenéra.");

  const joining = await db.prepare("SELECT id, name, user_id, parent_team_id FROM teams WHERE id = ?")
    .bind(inTeamId).first<{ id: string; name: string; user_id: string | null; parent_team_id: string | null }>();
  if (!joining || joining.parent_team_id || isAiClub(joining)) return refuse("Místo může dostat jen áčko s trenérem.");
  const earlier = await db.prepare("SELECT status, conv_id, group_code FROM golden_carp_entries WHERE carp_id = ? AND team_id = ?")
    .bind(carp.id, inTeamId).first<{ status: string; conv_id: string | null; group_code: string | null }>();
  if (earlier?.group_code) return refuse("Klub už v turnaji je.");
  if (earlier?.status === "declined") return refuse("Trenér pozvánku odmítl.");

  const mine = (await db.prepare("SELECT * FROM golden_carp_matches WHERE carp_id = ? AND (home_team_id = ? OR away_team_id = ?) ORDER BY kickoff_at")
    .bind(carp.id, outTeamId, outTeamId).all<CarpMatchRow>()).results;
  if (mine.length === 0 || mine.some((m) => m.status !== "scheduled") || mine[0].kickoff_at <= now.toISOString()) return refuse("Klub už v turnaji hrál, vyměnit ho nejde.");

  const convId = earlier?.conv_id ?? crypto.randomUUID();
  const stmts: D1PreparedStatement[] = [];
  if (!earlier?.conv_id) stmts.push(db.prepare(
    `INSERT INTO conversations (id, team_id, type, title, participant_id, ai_thread_active, pinned, unread_count, last_message_text, last_message_at, created_at)
     VALUES (?, ?, 'system', ?, ?, 0, 0, 0, '', strftime('%Y-%m-%dT%H:%M:%SZ','now'), strftime('%Y-%m-%dT%H:%M:%SZ','now'))`,
  ).bind(convId, inTeamId, CARETAKER, `${CARP_PARTICIPANT_PREFIX}${carp.id}`));
  stmts.push(
    db.prepare(
      `INSERT INTO golden_carp_entries (carp_id, team_id, conv_id, status, answered_at, group_code) VALUES (?, ?, ?, 'registered', ?, ?)
       ON CONFLICT (carp_id, team_id) DO UPDATE SET conv_id = excluded.conv_id, status = 'registered', answered_at = excluded.answered_at, group_code = excluded.group_code`,
    ).bind(carp.id, inTeamId, convId, now.toISOString(), leaving.group_code),
    db.prepare("UPDATE golden_carp_entries SET status = 'declined', group_code = NULL WHERE carp_id = ? AND team_id = ?").bind(carp.id, outTeamId),
    db.prepare("UPDATE golden_carp_matches SET home_team_id = ? WHERE carp_id = ? AND home_team_id = ? AND status = 'scheduled'").bind(inTeamId, carp.id, outTeamId),
    db.prepare("UPDATE golden_carp_matches SET away_team_id = ? WHERE carp_id = ? AND away_team_id = ? AND status = 'scheduled'").bind(inTeamId, carp.id, outTeamId),
  );
  // Skaut prvního soupeře už mohl poslat rozbor klubu, který nepřijede. Ať pošle nový.
  const first = mine[0];
  stmts.push(db.prepare("UPDATE golden_carp_scouts SET briefed_kickoff = NULL WHERE carp_id = ? AND team_id = ? AND briefed_kickoff = ?")
    .bind(carp.id, first.home_team_id === outTeamId ? first.away_team_id : first.home_team_id, first.kickoff_at));
  await db.batch(stmts);

  const day = pragueDay(now);
  const feePaid = await payFee(db, carp, inTeamId, day, "account")
    .catch((e) => { logger.error({ module: M, teamId: inTeamId }, "startovné po výměně, strhne se z odměny", e); return false; });
  // Vrací se jen to, co klub při losu opravdu zaplatil.
  const paidBefore = await db.prepare("SELECT 1 AS paid FROM transactions WHERE id = ?").bind(`${carp.id}-fee:${outTeamId}`).first();
  if (paidBefore) await payOnce(db, outTeamId, "carp_fee", carp.entry_fee, `${CARP_TITLE}: vrácené startovné`, `${carp.id}-fee-back`, day)
    .catch((e) => logger.error({ module: M, teamId: outTeamId }, "vrácení startovného po výměně", e));

  const nameOf = new Map([...entrants.map((e) => [e.team_id, e.name] as const), [inTeamId, joining.name] as const]);
  const moved = mine.map((m) => ({
    kickoffAt: m.kickoff_at,
    home: nameOf.get(m.home_team_id === outTeamId ? inTeamId : m.home_team_id) ?? "?",
    away: nameOf.get(m.away_team_id === outTeamId ? inTeamId : m.away_team_id) ?? "?",
  }));
  const rivals = moved.filter((_, i) => mine[i].play_day === first.play_day).map((m) => (m.home === joining.name ? m.away : m.home));
  await sendCaretakerMessage(db, convId,
    `Zdravím do kabiny! Na vánočním halovém turnaji ${CARP_TITLE} se uvolnilo místo a je vaše. Hraje se o ${money(PURSE.total)}. `
    + "Nastupují čtyři a gólman na 2× 10 minut, od 27. do 30. prosince je každý den jeden zápas ve 12:00 a druhý v 18:00, finále je 1. ledna. "
    + "U hry být nemusíte, všechno nastavíte předem a záznam si pustíte, kdy budete chtít.")
    .catch((e) => logger.error({ module: M, teamId: inTeamId }, "uvítání po výměně", e));
  await sendCaretakerMessage(db, convId, drawNews(leaving.group_code, rivals, feePaid, day === first.play_day))
    .catch((e) => logger.error({ module: M, teamId: inTeamId }, "SMS o skupině po výměně", e));
  // Soupeři z prvního dne mají odcházející klub napsaný ve zprávě o losu.
  for (const m of mine.filter((x) => x.play_day === first.play_day)) {
    const rival = entrants.find((e) => e.team_id === (m.home_team_id === outTeamId ? m.away_team_id : m.home_team_id));
    if (!rival?.conv_id || isAiClub(rival)) continue;
    await sendCaretakerMessage(db, rival.conv_id,
      `Změna v programu: ${leaving.name} nepřijede a místo něj hraje ${joining.name}. ${day === first.play_day ? "Dnes" : "Zítra"} ${atTime(m.kickoff_at)} tedy nastoupíte proti němu, jinak se nic nemění.`)
      .catch((e) => logger.warn({ module: M, teamId: rival.team_id }, "SMS soupeři po výměně", e));
  }
  await createNotification(db, inTeamId, "event", `🐟 ${CARP_TITLE}`, `Na vánočním turnaji v hale se uvolnilo místo a je vaše. Hraje se o ${money(PURSE.total)}.`, CARP_PATH, pushEnvOf(db, env))
    .catch((e) => logger.warn({ module: M, teamId: inTeamId }, "upozornění na místo v turnaji", e));
  logger.info({ module: M, teamId: inTeamId }, `místo v turnaji po klubu ${leaving.name}, skupina ${leaving.group_code}`);
  return { ok: true, group: leaving.group_code, matches: moved, feePaid };
}
