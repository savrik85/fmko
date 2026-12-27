/** Co ples ukazuje trenérovi: karta v Událostech a odznak v menu. */

import { parseAvatar } from "../events/district-event-db";
import { isEventChoice, type EventChoice } from "../events/district-event";
import { giftCost, RAFFLE_GIFTS, TICKET_INCOME, ticketsSold, type RaffleGift } from "./money";
import { reputationGain } from "../lib/reputation";
import { COACH_REPUTATION, GUEST_FAVOR, guestDelta, loadSales, loadTables, reputationRef, SURE_MORALE } from "./night";
import type { GuestKind } from "./scenes";
import { loadBall, loadClubEconomy, loadGuests } from "./store";
import { KING_MORALE, kingReputationRef, loadCandidates } from "./vote";

/** Přijímají se odpovědi, čeká se na sobotu, hlasuje se, sčítají se hlasy, hotovo. */
export type BallStage = "open" | "closed" | "voting" | "counting" | "over";

export interface BallCandidateView {
  playerId: string;
  name: string;
  teamName: string;
  own: boolean;
  note: string;
  avatar: Record<string, unknown> | null;
}

export interface BallView {
  stage: BallStage;
  deadlineAt: string;
  voteUntil: string | null;
  gift: RaffleGift;
  guest: GuestKind | null;
  /** Kolik která cena do tomboly klub opravdu stojí (ekonom ji sežene levněji). */
  gifts: Array<{ value: RaffleGift; cost: number }>;
  sponsor: { name: string; company: string } | null;
  mayor: { name: string } | null;
  /** Kolik lístků klub prodá podle toho, jak se trenér rozhodne. */
  tickets: Record<EventChoice, number>;
  rules: { ticketPrice: number; sureMorale: number; reputation: number; kingMorale: number; guest: typeof GUEST_FAVOR };
  /** false = nepřišel jediný trenér a ples se nekonal. */
  held: boolean;
  result: {
    tickets: number;
    ticketIncome: number;
    /** null = cena se nedávala, 0 = klub na ni neměl. */
    giftCost: number | null;
    raffleIncome: number;
    reputation: number;
    guest: { name: string; company: string | null; delta: number } | null;
    company: string[];
  } | null;
  candidates: BallCandidateView[];
  canVote: boolean;
  myVote: string | null;
  king: { playerId: string; name: string; teamName: string; own: boolean; reputation: number } | null;
}

export async function loadBallView(db: D1Database, teamId: string, eventId: string, now: Date): Promise<BallView | null> {
  const [ball, mine] = await Promise.all([
    loadBall(db, eventId),
    db.prepare("SELECT choice, raffle_gift, guest FROM district_event_teams WHERE event_id = ? AND team_id = ?")
      .bind(eventId, teamId).first<{ choice: string | null; raffle_gift: RaffleGift; guest: GuestKind | null }>(),
  ]);
  if (!ball || !mine) return null;
  const choice = isEventChoice(mine.choice) ? mine.choice : null;
  const iso = now.toISOString();
  const over = ball.status === "done";
  const stage: BallStage = !over ? (ball.status === "announced" && iso < ball.deadline_at ? "open" : "closed")
    : ball.king_decided_at || ball.king_player_id ? "over"
    : iso < (ball.vote_until ?? "") ? "voting" : "counting";

  const [guests, economy, result, candidates, vote, club, crowned] = await Promise.all([
    over ? { sponsor: null, mayor: null } : loadGuests(db, teamId),
    loadClubEconomy(db, teamId),
    over && ball.report ? loadResult(db, eventId, teamId) : null,
    over ? candidateViews(db, eventId, teamId) : [],
    db.prepare("SELECT player_id FROM district_ball_votes WHERE event_id = ? AND team_id = ?").bind(eventId, teamId).first<{ player_id: string }>(),
    db.prepare("SELECT reputation FROM teams WHERE id = ?").bind(teamId).first<{ reputation: number }>(),
    db.prepare("SELECT delta FROM reputation_log WHERE reference_id = ? AND team_id = ?").bind(kingReputationRef(eventId), teamId).first<{ delta: number }>(),
  ]);
  const sold = (c: EventChoice) => ticketsSold({ averageAttendance: economy.averageAttendance, fanLeader: economy.fanLeader, choice: c });
  const king = candidates.find((c) => c.playerId === ball.king_player_id);
  return {
    stage, deadlineAt: ball.deadline_at, voteUntil: ball.vote_until, gift: mine.raffle_gift, guest: mine.guest,
    gifts: RAFFLE_GIFTS.map((value) => ({ value, cost: giftCost(value, economy.economist) })),
    sponsor: guests.sponsor && { name: guests.sponsor.name, company: guests.sponsor.company },
    mayor: guests.mayor && { name: guests.mayor.name },
    tickets: { with_players: sold("with_players"), alone: sold("alone"), skip: sold("skip") },
    rules: { ticketPrice: TICKET_INCOME, sureMorale: SURE_MORALE, reputation: reputationGain(club?.reputation ?? 50, COACH_REPUTATION), kingMorale: KING_MORALE, guest: GUEST_FAVOR },
    held: !over || ball.report !== null, result, candidates,
    canVote: stage === "voting" && (choice === "with_players" || choice === "alone") && candidates.some((c) => !c.own),
    myVote: vote?.player_id ?? null,
    king: king ? { playerId: king.playerId, name: king.name, teamName: king.teamName, own: king.own, reputation: crowned?.delta ?? 0 } : null,
  };
}

/** Jak ples pro klub dopadl. Host a kluci se berou ze stolu, jak u něj opravdu seděli. */
async function loadResult(db: D1Database, eventId: string, teamId: string): Promise<BallView["result"]> {
  const [sales, tables, reputation] = await Promise.all([
    loadSales(db, eventId),
    loadTables(db, eventId),
    db.prepare("SELECT delta FROM reputation_log WHERE reference_id = ?").bind(reputationRef(eventId, teamId)).first<{ delta: number }>(),
  ]);
  const own = sales.find((s) => s.team_id === teamId);
  const table = tables.find((t) => [...t.people.coaches, ...t.people.players].some((p) => p.teamId === teamId));
  const guest = table?.people.guests.find((g) => g.teamId === teamId);
  return {
    tickets: own?.tickets ?? 0, ticketIncome: own?.ticket_income ?? 0, giftCost: own?.gift_cost ?? null, raffleIncome: own?.raffle_income ?? 0,
    reputation: reputation?.delta ?? 0,
    guest: table && guest ? { name: guest.name, company: guest.company, delta: guestDelta(guest, table.scenes, own) } : null,
    company: (table?.people.players ?? []).filter((p) => p.teamId === teamId).map((p) => `${p.firstName} ${p.lastName}`),
  };
}

async function candidateViews(db: D1Database, eventId: string, teamId: string): Promise<BallCandidateView[]> {
  const candidates = await loadCandidates(db, eventId);
  const extra = await db.prepare(
    `SELECT c.player_id, t.name AS team_name, p.avatar FROM district_ball_candidates c
       LEFT JOIN teams t ON t.id = c.team_id LEFT JOIN players p ON p.id = c.player_id WHERE c.event_id = ?`,
  ).bind(eventId).all<{ player_id: string; team_name: string | null; avatar: string | null }>();
  const byId = new Map(extra.results.map((r) => [r.player_id, r]));
  return candidates.map((c) => ({
    playerId: c.playerId, name: c.name, note: c.note, own: c.teamId === teamId,
    teamName: byId.get(c.playerId)?.team_name ?? "bez klubu", avatar: parseAvatar(byId.get(c.playerId)?.avatar ?? null),
  }));
}

/** Kolik okresních akcí čeká na trenéra: pozvánka, na kterou jde ještě odpovědět, a hlas pro krále plesu. */
export async function pendingEventDecisions(db: D1Database, teamId: string, now: Date): Promise<number> {
  const row = await db.prepare(
    `SELECT COUNT(*) AS n FROM district_event_teams dt JOIN district_events e ON e.id = dt.event_id
      WHERE dt.team_id = ?1 AND (
        (e.status = 'announced' AND dt.choice IS NULL AND (e.deadline_at IS NULL OR e.deadline_at > ?2))
        OR (e.status = 'done' AND e.king_decided_at IS NULL AND e.vote_until > ?2 AND dt.choice IN ('with_players', 'alone')
          AND EXISTS (SELECT 1 FROM district_ball_candidates c WHERE c.event_id = e.id AND c.team_id != ?1)
          AND NOT EXISTS (SELECT 1 FROM district_ball_votes v WHERE v.event_id = e.id AND v.team_id = ?1)))`,
  ).bind(teamId, now.toISOString()).first<{ n: number }>();
  return row?.n ?? 0;
}
