/** Král plesu: nabídka kandidátů trenérům, kteří přišli, hlasování do neděle a pondělní vyhlášení. */

import { createNotification } from "../community/notifications";
import { pushEnvOf } from "../community/phone-push";
import { systemMessageStmts } from "../events/district-event-db";
import { eventIcon } from "../events/district-event";
import { runOnce } from "../events/event-steps";
import { logger } from "../lib/logger";
import { applyReputationDelta } from "../lib/reputation";
import { ballTimes } from "./calendar";
import { pickKing, type KingCandidate } from "./king";
import { BALL_COMMITTEE, BALL_TITLE, ballClubs, M, type BallClub, type BallEnv, type BallRow } from "./store";

export const VOTE_PREFIX = "king:";
export const KING_MORALE = 10;
export const KING_REPUTATION = 3;
const VOTE_CLOSED = "Hlasování skončilo v neděli ve 20:00, v pondělí dopoledne vyhlásíme krále.";
const UNTIL = "do neděle do 20:00";

export async function loadCandidates(db: D1Database, eventId: string): Promise<KingCandidate[]> {
  const rows = await db.prepare("SELECT player_id AS playerId, team_id AS teamId, name, note, score FROM district_ball_candidates WHERE event_id = ? ORDER BY score DESC, player_id")
    .bind(eventId).all<KingCandidate>();
  return rows.results;
}

const coachCame = (club: BallClub) => club.choice === "with_players" || club.choice === "alone";
const optionsFor = (candidates: KingCandidate[], teamId: string) =>
  candidates.filter((c) => c.teamId !== teamId).map((c) => ({ id: `${VOTE_PREFIX}${c.playerId}`, label: c.name, text: `Můj hlas má ${c.name}.` }));

/** Nabídka každému trenérovi, který přišel. Bez kandidátů se nic neposílá. */
export async function openVote(db: D1Database, ball: BallRow): Promise<boolean> {
  const candidates = await loadCandidates(db, ball.id);
  const clubs = await ballClubs(db, ball.id);
  const clubName = new Map(clubs.map((c) => [c.team_id, c.name]));
  for (const club of candidates.length ? clubs.filter(coachCame) : []) {
    const offered = candidates.filter((c) => c.teamId !== club.team_id);
    const text = `A kdo má být král plesu? Hlasovat jde ${UNTIL}, v pondělí dopoledne ho vyhlásíme. Pro svého hráče to nejde.\n\n`
      + offered.map((c) => `${c.name} (${clubName.get(c.teamId) ?? "bez klubu"}): ${c.note}`).join("\n\n");
    await runOnce(db, ball.id, `vote:${club.team_id}`, [
      ...systemMessageStmts(db, club.conv_id, BALL_COMMITTEE, text, true, { type: "district_event", eventId: ball.id, options: optionsFor(candidates, club.team_id) }),
      db.prepare("UPDATE conversations SET ai_thread_active = 1 WHERE id = ?").bind(club.conv_id),
    ]);
  }
  return runOnce(db, ball.id, "vote", []);
}

/** Hlas klubu, jehož trenér přišel. Další hlas přepíše předchozí, pro vlastního hráče nejde. */
export async function castVote(db: D1Database, vote: { eventId: string; teamId: string; playerId: string }, now: Date): Promise<{ ok: true } | { ok: false; error: string }> {
  const saved = await db.prepare(
    `INSERT INTO district_ball_votes (event_id, team_id, player_id, voted_at)
     SELECT e.id, ?2, c.player_id, ?4 FROM district_events e
       JOIN district_ball_candidates c ON c.event_id = e.id AND c.player_id = ?3 AND c.team_id != ?2
       JOIN district_event_teams dt ON dt.event_id = e.id AND dt.team_id = ?2 AND dt.choice IN ('with_players', 'alone')
      WHERE e.id = ?1 AND e.king_player_id IS NULL AND e.vote_until > ?4
     ON CONFLICT(event_id, team_id) DO UPDATE SET player_id = excluded.player_id, voted_at = excluded.voted_at`,
  ).bind(vote.eventId, vote.teamId, vote.playerId, now.toISOString()).run();
  if (saved.meta.changes) return { ok: true };
  const open = await db.prepare("SELECT 1 AS x FROM district_events WHERE id = ? AND king_player_id IS NULL AND vote_until > ?").bind(vote.eventId, now.toISOString()).first();
  return { ok: false, error: open ? "Pro tohohle hráče hlasovat nejde." : VOTE_CLOSED };
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Kandidát, o kterém trenér píše: příjmení v jakémkoli pádě. Víc možností = nikdo. */
export function candidateInText(text: string, candidates: KingCandidate[]): KingCandidate | null {
  const words = plain(text).split(/[^a-z]+/).filter(Boolean);
  const hits = candidates.filter((c) => {
    const surname = plain(c.name).split(" ").at(-1) ?? "";
    const stem = surname.slice(0, Math.max(4, surname.length - 2));
    return surname.length > 0 && words.some((w) => w.startsWith(stem) && w.length <= surname.length + 3);
  });
  return hits.length === 1 ? hits[0] : null;
}

/** SMS výboru po plese: hlas pro krále tlačítkem, nebo jménem. */
export async function handleVoteReply(db: D1Database, args: { ball: BallRow; teamId: string; convId: string; text: string; optionId: string | null }, now: Date): Promise<void> {
  const say = (body: string, metadata?: Record<string, unknown>) => db.batch(systemMessageStmts(db, args.convId, BALL_COMMITTEE, body, true, metadata));
  const candidates = (await loadCandidates(db, args.ball.id)).filter((c) => c.teamId !== args.teamId);
  if (!candidates.length || args.ball.king_player_id) {
    await say("Ples už je za námi, tak zase za rok.");
    return;
  }
  const chosen = args.optionId?.startsWith(VOTE_PREFIX)
    ? candidates.find((c) => c.playerId === args.optionId?.slice(VOTE_PREFIX.length)) ?? null
    : candidateInText(args.text, candidates);
  const options = { type: "district_event", eventId: args.ball.id, options: optionsFor(candidates, args.teamId) };
  if (!chosen) {
    if (now.toISOString() >= (args.ball.vote_until ?? "")) await say(VOTE_CLOSED);
    else await say("Tomu nerozumím, pro koho má být váš hlas?", options);
    return;
  }
  const result = await castVote(db, { eventId: args.ball.id, teamId: args.teamId, playerId: chosen.playerId }, now);
  await say(result.ok ? `Zapsáno, váš hlas má ${chosen.name}. Rozmyslet si to můžete ${UNTIL}.` : result.error);
}

// ── Vyhlášení ──

function verdict(votes: string[], king: KingCandidate, candidates: KingCandidate[]): string {
  const count = (c: KingCandidate) => votes.filter((id) => id === c.playerId).length;
  const own = count(king);
  if (!own) return "Nikdo nehlasoval, tak krále vybral výbor plesu.";
  const votesText = `${own} ${own === 1 ? "hlas" : own < 5 ? "hlasy" : "hlasů"}`;
  const tied = candidates.filter((c) => count(c) === own).length > 1;
  return tied ? `Dostal ${votesText}, stejně jako soupeř, a rozhodl los.` : `Od trenérů dostal ${votesText}, nejvíc ze všech.`;
}

/** V pondělí dopoledne: král plesu, jeho nálada, reputace klubu, článek a zpráva trenérům. */
export async function crownKing(env: BallEnv, ball: BallRow, now: Date): Promise<void> {
  const db = env.DB;
  if (now.toISOString() < ballTimes(ball.event_date).kingAt) return;
  const candidates = await loadCandidates(db, ball.id);
  const votes = (await db.prepare("SELECT player_id FROM district_ball_votes WHERE event_id = ?").bind(ball.id).all<{ player_id: string }>()).results.map((v) => v.player_id);
  const king = pickKing(candidates, votes, ball.id);
  if (king) {
    const clubs = await ballClubs(db, ball.id);
    const club = await db.prepare("SELECT name, game_date FROM teams WHERE id = ?").bind(king.teamId).first<{ name: string; game_date: string | null }>();
    const why = verdict(votes, king, candidates);
    const headline = `Králem plesu je ${king.name} (${club?.name ?? "bez klubu"})`;
    const body = `${why} Co předvedl: ${king.note}`;
    await runOnce(db, ball.id, "king", [
      db.prepare("UPDATE district_events SET king_player_id = ?, king_team_id = ? WHERE id = ?").bind(king.playerId, king.teamId, ball.id),
      db.prepare("UPDATE players SET life_context = json_set(life_context, '$.morale', MIN(100, COALESCE(json_extract(life_context, '$.morale'), 50) + ?)) WHERE id = ?").bind(KING_MORALE, king.playerId),
      ...[...new Set(clubs.flatMap((c) => (c.league_id ? [c.league_id] : [])))].map((leagueId) => db.prepare(
        `INSERT INTO news (id, league_id, type, headline, body, season_number, created_at) VALUES (?, ?, 'district_event', ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ','now'))`,
      ).bind(crypto.randomUUID(), leagueId, headline, body, ball.season_number)),
    ]);
    const change = await applyReputationDelta(db, king.teamId, KING_REPUTATION, "event", `Král plesu: ${king.name}`, { referenceId: `ball-king:${ball.id}`, gameDate: club?.game_date ?? undefined });
    if (change.skipped === "error") throw new Error(`reputace za krále plesu ${ball.id} se nezapsala`);
    for (const c of clubs.filter(coachCame)) await announceTo(env, ball, c, king, `${headline}. ${why}`);
  }
  await db.prepare("UPDATE district_events SET king_decided_at = ? WHERE id = ? AND king_decided_at IS NULL").bind(now.toISOString(), ball.id).run();
}

async function announceTo(env: BallEnv, ball: BallRow, club: BallClub, king: KingCandidate, text: string): Promise<void> {
  const db = env.DB;
  const own = club.team_id === king.teamId;
  const fresh = await runOnce(db, ball.id, `king-sms:${club.team_id}`, [
    ...systemMessageStmts(db, club.conv_id, BALL_COMMITTEE, own ? `Gratulujeme! ${text} Má náladu o ${KING_MORALE} lepší.` : text, true),
    db.prepare("UPDATE conversations SET ai_thread_active = 0 WHERE id = ?").bind(club.conv_id),
  ]);
  if (fresh && own) {
    await createNotification(db, club.team_id, "event", `${eventIcon("ball", BALL_TITLE)} Král plesu je tvůj!`, `${king.name} vyhrál hlasování trenérů.`, `/telefon/${club.conv_id}`, pushEnvOf(db, env))
      .catch((e) => logger.warn({ module: M, teamId: club.team_id }, "upozornění na krále plesu", e));
  }
}
