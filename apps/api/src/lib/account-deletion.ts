/**
 * Smazání účtu na žádost hráče (Nastavení → Smazat účet, GDPR čl. 17).
 *
 * Zmizí účet, trenér a všechno, co hráč napsal, nahrál nebo co o něm hra vede: zprávy, fotky,
 * hlasovky, příspěvky, komentáře, rozhovory, hlášení chyb, vztahy, zařízení. Klub zůstává:
 * liga ho má v rozpisu a tabulce, převezme ho AI trenér (ai-clubs/abandoned.ts) i s kádrem.
 *
 * Pořadí je schválně takové, aby se po chybě dalo spustit znovu: účet s heslem mizí až nakonec.
 * Na rozdíl od přepsání AI klubu (ai-clubs/overwrite.ts) tu chyba mazání zastaví. Polovičně
 * smazaný účet, který se tváří jako smazaný, by byl horší než chybová hláška.
 *
 * Co zůstává: jméno trenéra ve starých textech ve skloňovaném tvaru nebo když ho má i někdo jiný, zálohy databáze
 * a data v PostHogu. Ta maže správce ručně, oznámení dostane do hry.
 */

import type { Bindings } from "../index";
import { completeAiClub } from "../ai-clubs/complete-club";
import { takeOverAbandonedClub } from "../ai-clubs/abandoned";
import { COACH_PHOTO_PENDING_PREFIX } from "../messaging/coach-photo";
import { COACH_AUDIO_PENDING_PREFIX, COACH_AUDIO_PREFIX } from "../messaging/coach-voice";
import { deleteAllUserSessions } from "../auth/session";
import { logger } from "./logger";
import { notifyAdmins } from "./notify-admins";

const M = "account-deletion";

export const DELETED_COACH_NAME = "Bývalý trenér";
export const DELETED_MESSAGE_TEXT = "Zpráva byla smazána spolu s účtem.";
/** R2 smaže jedním voláním nejvýš tisíc souborů. */
const R2_DELETE_LIMIT = 1000;

/** Hranice neaktivity v budoucnu: klub se převezme hned, i když byl hráč online před minutou. */
const TAKE_OVER_NOW = -1;

interface OwnedClub { id: string; user_id: string }

/** Kluby účtu i ty, které mezitím převzal AI trenér, a jejich U21. */
async function loadClubs(db: D1Database, userId: string): Promise<{ clubs: OwnedClub[]; teamIds: string[] }> {
  const clubs = (await db.prepare(
    `SELECT id, user_id FROM teams
      WHERE (user_id = ?1 OR (user_id = 'ai' AND ai_former_user_id = ?1))
        AND parent_team_id IS NULL AND COALESCE(team_type, 'senior') <> 'u21'`,
  ).bind(userId).all<OwnedClub>()).results;
  const reserves = (await db.prepare(
    "SELECT id FROM teams WHERE parent_team_id IN (SELECT value FROM json_each(?))",
  ).bind(JSON.stringify(clubs.map((c) => c.id))).all<{ id: string }>()).results;
  return { clubs, teamIds: [...clubs, ...reserves].map((t) => t.id) };
}

/** Soubory hráče v R2: fotky a hlasovky, které poslal nebo rozepsal, a snímky u hlášení chyb. */
async function deleteFiles(bucket: R2Bucket, db: D1Database, userId: string, teamIds: string[]): Promise<number> {
  const sent = (await db.prepare(
    `SELECT json_extract(m.metadata, '$.photoKey') AS photo_key, json_extract(m.metadata, '$.audioKey') AS audio_key
       FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE c.team_id IN (SELECT value FROM json_each(?)) AND m.sender_type = 'user' AND json_valid(m.metadata)`,
  ).bind(JSON.stringify(teamIds)).all<{ photo_key: string | null; audio_key: string | null }>()).results;
  const reports = (await db.prepare("SELECT image_key FROM bug_reports WHERE user_id = ? AND image_key IS NOT NULL")
    .bind(userId).all<{ image_key: string }>()).results;
  const keys = new Set<string>();
  for (const m of sent) for (const key of [m.photo_key, m.audio_key]) if (key) keys.add(key);
  for (const r of reports) keys.add(r.image_key);
  for (const teamId of teamIds) {
    for (const prefix of [COACH_PHOTO_PENDING_PREFIX, COACH_AUDIO_PENDING_PREFIX, COACH_AUDIO_PREFIX]) {
      let cursor: string | undefined;
      do {
        const page = await bucket.list({ prefix: `${prefix}${teamId}/`, cursor });
        for (const object of page.objects) keys.add(object.key);
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
    }
  }
  const all = [...keys];
  for (let i = 0; i < all.length; i += R2_DELETE_LIMIT) await bucket.delete(all.slice(i, i + R2_DELETE_LIMIT));
  return all.length;
}

const OWN_TEAMS = "(SELECT value FROM json_each(?1))";
const NEARBY_TEAMS = `(SELECT near.id FROM teams near JOIN villages nv ON nv.id = near.village_id WHERE nv.district IN (
  SELECT v.district FROM teams t JOIN villages v ON v.id = t.village_id WHERE t.id IN ${OWN_TEAMS}))`;
const NEARBY_LEAGUES = `(SELECT l.id FROM leagues l WHERE l.district IN (
  SELECT v.district FROM teams t JOIN villages v ON v.id = t.village_id WHERE t.id IN ${OWN_TEAMS}))`;

/**
 * Kde všude hra píše jméno trenéra do hotového textu (zjištěno hledáním jmen v celé databázi,
 * 2026-12-29). Hledá se jen v okrese hráče: jinde o něm hra nepíše a jmenovci v cizích okresech
 * se nesmí přejmenovat. Zápasy a tréninky tu schválně nejsou: vystupují v nich jen hráči.
 * Ani zprávy, které napsali jiní trenéři: do cizích slov se nesahá.
 */
const COACH_NAME_TEXTS: ReadonlyArray<{ table: string; columns: readonly string[]; where: string }> = [
  { table: "news", columns: ["headline", "body"], where: `league_id IN ${NEARBY_LEAGUES}` },
  { table: "pub_sessions", columns: ["incidents"], where: `team_id IN ${NEARBY_TEAMS}` },
  { table: "notifications", columns: ["title", "body"], where: `team_id IN ${NEARBY_TEAMS}` },
  { table: "messages", columns: ["body"], where: `sender_type IN ('player', 'system') AND conversation_id IN (SELECT c.id FROM conversations c WHERE c.team_id IN ${NEARBY_TEAMS})` },
  { table: "coach_interviews", columns: ["questions", "context", "answers"], where: `league_id IN ${NEARBY_LEAGUES}` },
  { table: "league_history", columns: ["awards"], where: `league_id IN ${NEARBY_LEAGUES}` },
  { table: "season_awards", columns: ["reasons"], where: `league_id IN ${NEARBY_LEAGUES}` },
  { table: "season_recap", columns: ["data"], where: `team_id IN ${NEARBY_TEAMS}` },
  { table: "round_awards", columns: ["manager_reason"], where: `league_id IN ${NEARBY_LEAGUES}` },
  { table: "competition_meetings", columns: ["summary"], where: `league_id IN ${NEARBY_LEAGUES}` },
  { table: "fan_posts", columns: ["body"], where: `team_id IN ${NEARBY_TEAMS}` },
  { table: "fan_chants", columns: ["text"], where: `team_id IN ${NEARBY_TEAMS}` },
  { table: "club_links", columns: ["note"], where: "1 = 1" },
];

const TITLED_FORMS: ReadonlyArray<readonly [string, string]> = [
  ["trenérem", "bývalým trenérem"], ["trenérovi", "bývalému trenérovi"], ["trenéra", "bývalého trenéra"], ["trenér", "bývalý trenér"],
];

/**
 * Text bez jména trenéra. „Trenér Jan Novák“ se nahradí celé, ať nevznikne „Trenér bývalý trenér“.
 * Hledá se jen celé jméno: „Jan Jun“ se nesmí najít v „Jan Junek“. S `titledOnly` se jméno
 * nahradí jen tam, kde před ním stojí slovo trenér.
 */
export function textWithoutCoach(text: string, name: string, titledOnly = false): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const titled = new RegExp(`(?<![\\p{L}\\p{N}])(${TITLED_FORMS.map(([from]) => from).join("|")}) ${escaped}(?![\\p{L}\\p{N}])`, "giu");
  const result = text.replace(titled, (_, title: string) => {
    const form = TITLED_FORMS.find(([from]) => from === title.toLowerCase())![1];
    return title[0] === "T" ? form[0].toUpperCase() + form.slice(1) : form;
  });
  return titledOnly ? result : result.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "gu"), "bývalý trenér");
}

/** Dvě až čtyři slova s velkým písmenem na začátku: „Jan Novák“, „Karel J. Dvořák“. Ne „dal gól“. */
const PERSON_NAME = /^\p{Lu}[\p{L}.'’-]*(?: \p{Lu}[\p{L}.'’-]*){1,3}$/u;

/**
 * Jméno trenéra v textech hry nahradí „bývalý trenér“. Skloňované tvary zůstanou.
 *
 * Nikdo jiný se nesmí přejmenovat. Jednoslovné jméno („Adam“) proto v textech zůstává a stejně
 * tak jméno, které má i jiný trenér. Když se tak jmenuje hráč, zaměstnanec nebo rozhodčí, mizí
 * jméno jen za slovem trenér. Totéž platí pro jméno, které nevypadá jako jméno člověka nebo je
 * v názvu klubu, obce, stadionu či sponzora: jméno si hráč píše sám a smazáním účtu by jinak
 * přepsal cizí názvy v novinách celého okresu.
 */
async function eraseCoachName(db: D1Database, userId: string, teamIds: string[], name: string): Promise<void> {
  if (!name.includes(" ")) return;
  const namesakes = await db.prepare(
    `SELECT EXISTS (SELECT 1 FROM managers WHERE name = ?1 AND user_id IS NOT ?2) AS coach,
            EXISTS (SELECT 1 FROM players WHERE first_name || ' ' || last_name = ?1)
              OR EXISTS (SELECT 1 FROM staff_members WHERE first_name || ' ' || last_name = ?1)
              OR EXISTS (SELECT 1 FROM referees WHERE first_name || ' ' || last_name = ?1)
              OR EXISTS (SELECT 1 FROM teams WHERE instr(name, ?1) OR instr(team_nickname, ?1) OR instr(stadium_name, ?1) OR instr(stadium_nickname, ?1))
              OR EXISTS (SELECT 1 FROM villages WHERE instr(name, ?1))
              OR EXISTS (SELECT 1 FROM district_sponsors WHERE instr(name, ?1))
              OR EXISTS (SELECT 1 FROM sponsor_contracts WHERE instr(sponsor_name, ?1)) AS other`,
  ).bind(name, userId).first<{ coach: number; other: number }>();
  if (namesakes?.coach) return;
  const titledOnly = !!namesakes?.other || !PERSON_NAME.test(name);

  const teams = JSON.stringify(teamIds);
  for (const { table, columns, where } of COACH_NAME_TEXTS) {
    // ?1 se váže vždy, D1 nadbytečný parametr odmítne.
    const rows = (await db.prepare(
      `SELECT rowid AS row_id, ${columns.join(", ")} FROM ${table}
        WHERE ?1 IS NOT NULL AND ${where} AND (${columns.map((c) => `instr(${c}, ?2) > 0`).join(" OR ")})`,
    ).bind(teams, name).all<Record<string, string | number | null>>()).results;
    const updates = rows.flatMap((row) => {
      const cleaned = columns.map((c) => (typeof row[c] === "string" ? textWithoutCoach(row[c], name, titledOnly) : row[c]));
      if (columns.every((c, i) => cleaned[i] === row[c])) return [];
      return [db.prepare(`UPDATE ${table} SET ${columns.map((c) => `${c} = ?`).join(", ")} WHERE rowid = ?`).bind(...cleaned, row.row_id)];
    });
    for (let i = 0; i < updates.length; i += 50) await db.batch(updates.slice(i, i + 50));
  }
}

/** Obsah a záznamy hráče v databázi. Jedna dávka = jedna transakce: smaže se všechno, nebo nic. */
async function deleteContent(db: D1Database, userId: string, teamIds: string[]): Promise<void> {
  const teams = JSON.stringify(teamIds);
  const T = "(SELECT value FROM json_each(?1))";
  const byTeam = (sql: string) => db.prepare(sql).bind(teams);
  const byUser = (sql: string) => db.prepare(sql).bind(userId);
  const OWN_CONVERSATIONS = `(SELECT id FROM conversations WHERE team_id IN ${T})`;

  await db.batch([
    // ── Telefon ──
    byTeam(`DELETE FROM player_follow_ups WHERE team_id IN ${T}`),
    // Pouť a ples visí na smazaném vlákně.
    byTeam(`DELETE FROM district_event_teams WHERE team_id IN ${T}`),
    byTeam(`DELETE FROM messages WHERE conversation_id IN ${OWN_CONVERSATIONS}`),
    byTeam(`DELETE FROM conversations WHERE team_id IN ${T}`),
    // Kopie u ostatních trenérů: vlákno jim zůstane, text a jméno zmizí.
    byTeam(`UPDATE conversations SET last_message_text = '${DELETED_MESSAGE_TEXT}'
             WHERE type = 'manager' AND participant_id IN ${T}
               AND (SELECT m.sender_type FROM messages m WHERE m.conversation_id = conversations.id ORDER BY m.sent_at DESC LIMIT 1) = 'manager'`),
    byTeam(`UPDATE messages SET body = '${DELETED_MESSAGE_TEXT}', sender_name = '${DELETED_COACH_NAME}', metadata = NULL
             WHERE sender_type = 'manager' AND sender_id IN ${T}`),
    byTeam(`UPDATE conversations SET title = '${DELETED_COACH_NAME}', participant_avatar = '{}'
             WHERE type = 'manager' AND participant_id IN ${T}`),

    // ── Společné chaty ──
    byTeam(`UPDATE group_chats SET last_message_text = (
               SELECT m.body FROM group_messages m WHERE m.group_chat_id = group_chats.id AND m.sender_team_id NOT IN ${T} ORDER BY m.sent_at DESC LIMIT 1)
             WHERE id IN (SELECT group_chat_id FROM group_messages WHERE sender_team_id IN ${T})`),
    byTeam(`DELETE FROM group_message_reactions
             WHERE team_id IN ${T} OR message_id IN (SELECT id FROM group_messages WHERE sender_team_id IN ${T})`),
    byTeam(`DELETE FROM group_messages WHERE sender_team_id IN ${T}`),
    byTeam(`DELETE FROM group_chat_reads WHERE team_id IN ${T}`),
    byTeam(`DELETE FROM chat_messages WHERE team_id IN ${T} AND is_system = 0`),
    byTeam(`DELETE FROM competition_board_messages WHERE team_id IN ${T}`),

    // ── Socky a sázky ──
    byUser(`UPDATE social_comments SET reply_to_id = NULL
             WHERE reply_to_id IN (SELECT id FROM social_comments WHERE user_id = ?1)`),
    byUser("DELETE FROM social_comments WHERE user_id = ?1"),
    byUser("DELETE FROM social_posts WHERE user_id = ?1"),
    byUser("DELETE FROM social_likes WHERE user_id = ?1"),
    byUser("DELETE FROM social_mutes WHERE user_id = ?1"),
    byUser("DELETE FROM social_reports WHERE user_id = ?1"),
    byTeam(`DELETE FROM bet_comments WHERE team_id IN ${T}`),
    byTeam(`UPDATE bet_tickets SET share_note = NULL WHERE team_id IN ${T}`),

    // ── Vzkazy u obchodů a zápasů: obchod zůstává, text mizí ──
    byTeam(`UPDATE challenges SET message = NULL WHERE challenger_team_id IN ${T}`),
    byTeam(`UPDATE friendly_offers SET message = NULL WHERE team_id IN ${T}`),
    byTeam(`UPDATE transfer_offers SET message = NULL WHERE from_team_id IN ${T}`),
    byTeam(`UPDATE transfer_offers SET reject_message = NULL WHERE to_team_id IN ${T}`),
    byTeam(`UPDATE transfer_offer_events SET message = NULL WHERE team_id IN ${T}`),
    byTeam(`UPDATE transfer_bids SET message = NULL WHERE team_id IN ${T}`),
    byTeam(`UPDATE transfer_demands SET note = NULL WHERE team_id IN ${T}`),
    byTeam(`DELETE FROM classifieds WHERE team_id IN ${T}`),
    byTeam(`UPDATE competition_cases SET club_comment = NULL WHERE team_id IN ${T}`),
    byTeam(`UPDATE team_websites SET announcement = NULL WHERE team_id IN ${T}`),

    // ── Noviny: rozhovory pryč, jméno v ostatních článcích řeší eraseCoachName ──
    byTeam(`DELETE FROM news WHERE id IN (SELECT article_news_id FROM coach_interviews WHERE team_id IN ${T} AND article_news_id IS NOT NULL)`),
    byTeam(`DELETE FROM coach_interviews WHERE team_id IN ${T}`),
    byTeam(`UPDATE weddings SET coach_quote = NULL WHERE team_id IN ${T}`),

    // ── Co hra o trenérovi vede ──
    byTeam(`DELETE FROM manager_relations WHERE team_a_id IN ${T} OR team_b_id IN ${T}`),
    byTeam(`DELETE FROM manager_interactions WHERE actor_team_id IN ${T} OR target_team_id IN ${T}`),
    byTeam(`DELETE FROM journalist_relations WHERE team_id IN ${T}`),
    byTeam(`DELETE FROM coach_commitments WHERE team_id IN ${T}`),
    byTeam(`DELETE FROM player_promises WHERE team_id IN ${T}`),
    byTeam(`DELETE FROM coach_exam_attempts WHERE team_id IN ${T}`),
    byTeam(`DELETE FROM coach_courses WHERE team_id IN ${T}`),
    byTeam(`DELETE FROM manager_attr_log WHERE team_id IN ${T}`),
    byUser("DELETE FROM manager_family WHERE user_a_id = ?1 OR user_b_id = ?1"),
    byUser("DELETE FROM referee_commissioner_trust WHERE user_id = ?1"),
    byUser("UPDATE referee_courses SET ordered_by_user_id = 'deleted' WHERE ordered_by_user_id = ?1"),
    byUser("UPDATE competition_referee_u21_terms SET issued_by_user_id = 'deleted' WHERE issued_by_user_id = ?1"),

    // ── Účet a zařízení ──
    byTeam(`DELETE FROM notifications WHERE team_id IN ${T}`),
    byTeam(`DELETE FROM push_subscriptions WHERE team_id IN ${T}`),
    byTeam(`DELETE FROM notification_preferences WHERE team_id IN ${T}`),
    byUser("DELETE FROM bug_report_replies WHERE report_id IN (SELECT id FROM bug_reports WHERE user_id = ?1)"),
    byUser("DELETE FROM bug_reports WHERE user_id = ?1"),
    byUser("DELETE FROM christmas_cards WHERE user_id = ?1"),
    byUser("DELETE FROM offers_seen WHERE user_id = ?1"),
    byUser("DELETE FROM push_prompts WHERE user_id = ?1"),
    byUser("DELETE FROM password_resets WHERE user_id = ?1"),
  ]);
}

/** Jména, pod kterými hráč ve hře vystupoval. Jedno slovo se v článcích nenahrazuje, trefilo by i jiné lidi. */
async function loadCoachNames(db: D1Database, userId: string): Promise<string[]> {
  const rows = await db.prepare(
    "SELECT name FROM managers WHERE user_id = ?1 UNION SELECT display_name AS name FROM users WHERE id = ?1",
  ).bind(userId).all<{ name: string | null }>();
  return rows.results.map((r) => r.name?.trim() ?? "").filter((name) => /\S\s+\S/.test(name));
}

/** Smaže účet. Chyba se vyhodí, účet pak zůstává a mazání jde spustit znovu. */
export async function deleteAccount(env: Bindings, userId: string, now: Date): Promise<void> {
  const db = env.DB;
  const { clubs, teamIds } = await loadClubs(db, userId);
  const coachNames = await loadCoachNames(db, userId);

  const files = await deleteFiles(env.SEED_DATA, db, userId, teamIds);
  await deleteContent(db, userId, teamIds);
  if (teamIds.length > 0) for (const name of coachNames) await eraseCoachName(db, userId, teamIds, name);

  for (const club of clubs) {
    if (club.user_id === "ai") continue;
    if (!await takeOverAbandonedClub(db, club.id, now, { minInactiveDays: TAKE_OVER_NOW })) {
      throw new Error(`klub ${club.id} se nepodařilo předat AI trenérovi`);
    }
  }
  // Po dřívějším nedokončeném pokusu může být klub převzatý, ale bez trenéra a vybavení.
  for (const club of clubs) if (club.user_id === "ai") await completeAiClub(db, club.id);

  // `teams.ai_former_user_id` zůstává schválně: bez něj by klub platil za původní AI klub a noční
  // vyrovnání by ho oslabilo (ai-clubs/weaken.ts, leveling.ts). Je to náhodné id účtu, který už není.
  // Propojení klubů zůstává jako u každého převzatého klubu, jinak by se zákaz obchodů mezi kluby
  // jednoho majitele dal obejít smazáním účtu. Poznámka správce o člověku mizí.
  await db.batch([
    db.prepare("UPDATE club_links SET note = NULL WHERE team_id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(teamIds)),
    db.prepare(
      `UPDATE league_requests SET name = 'Smazaný účet', email = 'deleted-' || id || '@prales.invalid', user_id = NULL
        WHERE user_id = ?1 OR email = (SELECT email FROM users WHERE id = ?1) COLLATE NOCASE`,
    ).bind(userId),
    db.prepare("DELETE FROM managers WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM users WHERE id = ?").bind(userId),
  ]);

  // Účet je pryč, dál už nic nesmí hráči vrátit chybu. Relace bez účtu nic neotevře.
  await deleteAllUserSessions(env.SESSION_KV, userId)
    .catch((e) => logger.warn({ module: M }, `relace smazaného účtu ${userId}`, e));
  await notifyAdmins(env, "Hráč si smazal účet", `V PostHogu smaž osobu ${userId} i s nahrávkami.`, "/admin", { smsButton: "Administrace" });
  logger.info({ module: M }, `účet ${userId} smazán, klubů ${clubs.length}, souborů ${files}`);
}
