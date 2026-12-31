/** Kdo povede výběr ligy: kandidatury, tajný hlas každého klubu s manažerem a převzetí výběru, který nikdo nevede. */

import { runOnce } from "../events/event-steps";
import { logger } from "../lib/logger";
import { whenIn } from "./create";
import { messageClub } from "./notify";
import { MAX_PER_CLUB, SQUAD_SIZE, VETERAN_MIN_AGE } from "./rules";
import { HUMAN_CLUB, loadSquads, M, type CupRow, type SquadRow, type VeteranEnv } from "./store";

export type Outcome = { ok: true } | { ok: false; error: string };

const refuse = (error: string): Outcome => ({ ok: false, error });
const NO_SQUAD = "Tvoje liga v téhle soutěži výběr nemá.";

/** Výběr ligy, ve které klub s manažerem hraje. AI klub ani U21 žádný nemá. */
export async function squadOfManager(db: D1Database, cupId: string, teamId: string): Promise<SquadRow | null> {
  return db.prepare(
    `SELECT s.*, l.name AS league_name FROM veteran_squads s JOIN teams t ON t.league_id = s.league_id JOIN leagues l ON l.id = t.league_id
      WHERE s.cup_id = ? AND t.id = ? AND ${HUMAN_CLUB}`,
  ).bind(cupId, teamId).first<SquadRow>();
}

const votingOver = (cup: CupRow, now: Date) => cup.status !== "voting" || now.toISOString() >= cup.voting_ends_at;

export async function setCandidacy(db: D1Database, cup: CupRow, teamId: string, stand: boolean, now: Date): Promise<Outcome> {
  if (votingOver(cup, now)) return refuse("Volba už skončila.");
  const squad = await squadOfManager(db, cup.id, teamId);
  if (!squad) return refuse(NO_SQUAD);
  await (stand
    ? db.prepare("INSERT OR IGNORE INTO veteran_candidacies (squad_id, team_id) VALUES (?, ?)")
    : db.prepare("DELETE FROM veteran_candidacies WHERE squad_id = ? AND team_id = ?")
  ).bind(squad.id, teamId).run();
  return { ok: true };
}

export async function castVote(db: D1Database, cup: CupRow, teamId: string, candidateTeamId: string, now: Date): Promise<Outcome> {
  if (votingOver(cup, now)) return refuse("Volba už skončila.");
  const squad = await squadOfManager(db, cup.id, teamId);
  if (!squad) return refuse(NO_SQUAD);
  const saved = await db.prepare(
    `INSERT INTO veteran_votes (squad_id, team_id, candidate_team_id)
     SELECT squad_id, ?, team_id FROM veteran_candidacies WHERE squad_id = ? AND team_id = ?
     ON CONFLICT (squad_id, team_id) DO UPDATE SET candidate_team_id = excluded.candidate_team_id, voted_at = strftime('%Y-%m-%dT%H:%M:%SZ','now')`,
  ).bind(teamId, squad.id, candidateTeamId).run();
  return saved.meta.changes ? { ok: true } : refuse("Tenhle manažer už nekandiduje. Vyber jiného.");
}

export interface CandidateRow { squad_id: string; team_id: string; club: string; manager: string | null; reputation: number; votes: number }

/** Kandidáti od nejsilnějšího: hlasy, reputace manažera, id klubu. Jen ti, kdo ligu pořád hrají. */
export async function loadCandidates(db: D1Database, cupId: string): Promise<CandidateRow[]> {
  // Jméno i reputace poddotazem: klub může mít v `managers` dva řádky a JOIN by hlasy zdvojil.
  return (await db.prepare(
    `SELECT c.squad_id, c.team_id, t.name AS club,
            (SELECT m.name FROM managers m WHERE m.team_id = c.team_id ORDER BY m.created_at LIMIT 1) AS manager,
            COALESCE((SELECT m.reputation FROM managers m WHERE m.team_id = c.team_id ORDER BY m.created_at LIMIT 1), 0) AS reputation,
            (SELECT COUNT(*) FROM veteran_votes v WHERE v.squad_id = c.squad_id AND v.candidate_team_id = c.team_id) AS votes
       FROM veteran_candidacies c JOIN veteran_squads s ON s.id = c.squad_id
       JOIN teams t ON t.id = c.team_id AND t.league_id = s.league_id JOIN leagues l ON l.id = t.league_id
      WHERE s.cup_id = ? AND ${HUMAN_CLUB}
      ORDER BY votes DESC, reputation DESC, c.team_id`,
  ).bind(cupId).all<CandidateRow>()).results;
}

/** Po uzávěrce sečte hlasy všech lig a pustí nominace. Opakovaně nic. */
export async function closeElections(db: D1Database, cup: CupRow, now: Date): Promise<boolean> {
  if (cup.status !== "voting" || now.toISOString() < cup.voting_ends_at) return false;
  const [squads, candidates] = await Promise.all([loadSquads(db, cup.id), loadCandidates(db, cup.id)]);
  const winners = squads.flatMap((s) => {
    const winner = candidates.find((c) => c.squad_id === s.id);
    return winner ? [db.prepare("UPDATE veteran_squads SET coach_team_id = ? WHERE id = ?").bind(winner.team_id, s.id)] : [];
  });
  const closed = await runOnce(db, cup.id, "election", [
    ...winners, db.prepare("UPDATE veteran_cups SET status = 'nomination' WHERE id = ? AND status = 'voting'").bind(cup.id),
  ]);
  if (closed) logger.info({ module: M }, `volba vedoucích: ${winners.length} z ${squads.length} výběrů má vedoucího`);
  return closed;
}

/** Zvolenému vedoucímu řekne, co a do kdy má udělat. Každému jednou. */
export async function announceCoaches(env: VeteranEnv, cup: CupRow): Promise<number> {
  if (cup.status !== "nomination") return 0;
  let sent = 0;
  for (const squad of await loadSquads(env.DB, cup.id)) {
    if (!squad.coach_team_id) continue;
    const fresh = await messageClub(env, cup.id, squad.coach_team_id, {
      step: "coach",
      body: `Výběr ${squad.name} vedeš ty. Vyber ${SQUAD_SIZE} hráčů od ${VETERAN_MIN_AGE} let, z jednoho klubu nejvýš ${MAX_PER_CLUB === 2 ? "dva" : MAX_PER_CLUB}, a k nim náhradníky. `
        + `Nominace se zavírá ${whenIn(cup.nomination_ends_at)}, potom se kluby rozhodnou, koho pustí. Co nestihneš, doplní se samo. Jestli se ti název výběru nelíbí, na stránce soutěže ho změníš.`,
      push: { title: "👔 Vedeš výběr veteránů", body: `Nominuj ${SQUAD_SIZE} hráčů, zavírá se ${whenIn(cup.nomination_ends_at)}.` },
    });
    if (fresh) sent++;
  }
  return sent;
}

/** Výběr, který po volbě nikdo nevede, si vezme první manažer ligy, který o něj stojí. */
export async function takeSquad(db: D1Database, cup: CupRow, teamId: string): Promise<Outcome> {
  if (cup.status !== "nomination" && cup.status !== "playing") return refuse("Vedoucího teď volí manažeři ligy.");
  const squad = await squadOfManager(db, cup.id, teamId);
  if (!squad) return refuse(NO_SQUAD);
  const taken = await db.prepare("UPDATE veteran_squads SET coach_team_id = ? WHERE id = ? AND coach_team_id IS NULL").bind(teamId, squad.id).run();
  return taken.meta.changes ? { ok: true } : refuse("Výběr už někdo vede.");
}

/** Kdo odešel ze hry nebo z ligy, výběr dál nevede. */
export async function releaseAbsentCoaches(db: D1Database, cupId: string): Promise<number> {
  const res = await db.prepare(
    `UPDATE veteran_squads SET coach_team_id = NULL WHERE cup_id = ? AND coach_team_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM teams t JOIN leagues l ON l.id = t.league_id WHERE t.id = veteran_squads.coach_team_id AND t.league_id = veteran_squads.league_id AND ${HUMAN_CLUB})`,
  ).bind(cupId).run();
  return res.meta.changes ?? 0;
}
