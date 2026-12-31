/** Liga veteránů ve správě: založit ročník hned, posunout ho k další události a zrušit ho. */

import { addDays, pragueDay } from "../golden-carp/calendar";
import { activeSeasonNumber } from "../transfers/unrest";
import { kickoffAt } from "./calendar";
import { announceStart, createVeteranCup } from "./create";
import { closeThreads } from "./release";
import { activeCup, latestCup, loadMatches, loadSquads, type CupRow, type VeteranEnv } from "./store";
import { tickVeterans } from "./tick";

export interface AdminView {
  cup: Pick<CupRow, "id" | "status" | "voting_ends_at" | "nomination_ends_at"> | null;
  squads: number;
  /** Výběry, které vede manažer. */
  led: number;
  matches: number;
  played: number;
  nextKickoff: string | null;
}

export async function adminView(db: D1Database): Promise<AdminView> {
  const cup = await latestCup(db);
  if (!cup) return { cup: null, squads: 0, led: 0, matches: 0, played: 0, nextKickoff: null };
  const [squads, matches] = await Promise.all([loadSquads(db, cup.id), loadMatches(db, cup.id)]);
  return {
    cup: { id: cup.id, status: cup.status, voting_ends_at: cup.voting_ends_at, nomination_ends_at: cup.nomination_ends_at },
    squads: squads.length, led: squads.filter((s) => s.coach_team_id).length,
    matches: matches.length, played: matches.filter((m) => m.status === "simulated").length,
    nextKickoff: matches.find((m) => m.status === "scheduled")?.kickoff_at ?? null,
  };
}

type Started = { ok: true; squads: number; rounds: number; told: number } | { ok: false; error: string };

/** Založí ročník běžící sezóny a rovnou pošle zprávy manažerům. */
export async function startCup(env: VeteranEnv, now: Date, opts: { votingDays?: number; nominationDays?: number }): Promise<Started> {
  const season = await activeSeasonNumber(env.DB);
  if (!season) return { ok: false, error: "Žádná sezóna neběží." };
  const result = await createVeteranCup(env.DB, season, now, opts);
  const cup = await activeCup(env.DB);
  if (!result.created || !cup) return { ok: false, error: `Soutěž se nezaložila: ${result.reason}.` };
  return { ok: true, squads: result.squads, rounds: result.rounds, told: await announceStart(env, cup) };
}

const LOOK_BACK_DAYS = 14;

/**
 * Výkop kola, které správce posouvá: teď, nebo poslední den zpátky, kdy ligy ani pohár nehrály. V den vlastního
 * zápasu zůstávají hráči v klubech (`travel.ts`) a kolo by se kontumovalo.
 */
async function freeKickoff(db: D1Database, cupId: string, now: Date): Promise<string> {
  const today = pragueDay(now);
  const from = addDays(today, -LOOK_BACK_DAYS);
  const rows = await db.prepare(
    `SELECT substr(sc.scheduled_at, 1, 10) AS day FROM season_calendar sc JOIN veteran_squads s ON s.league_id = sc.league_id
      WHERE s.cup_id = ?1 AND substr(sc.scheduled_at, 1, 10) BETWEEN ?2 AND ?3
     UNION SELECT substr(scheduled_at, 1, 10) FROM cup_matches WHERE substr(scheduled_at, 1, 10) BETWEEN ?2 AND ?3
     UNION SELECT substr(scheduled_at, 1, 10) FROM tournament_matches WHERE substr(scheduled_at, 1, 10) BETWEEN ?2 AND ?3`,
  ).bind(cupId, from, today).all<{ day: string }>();
  const taken = new Set(rows.results.map((r) => r.day));
  if (!taken.has(today)) return now.toISOString();
  for (let day = addDays(today, -1); day >= from; day = addDays(day, -1)) if (!taken.has(day)) return kickoffAt(day);
  return now.toISOString();
}

/** Uzávěrku nebo výkop, na který se čeká, přesune na teď a hned udělá, co je na řadě. null = nic neběží. */
export async function stepCup(env: VeteranEnv, now: Date): Promise<string | null> {
  const db = env.DB;
  const cup = await activeCup(db);
  if (!cup) return null;
  let done: string;
  if (cup.status === "voting") {
    await db.prepare("UPDATE veteran_cups SET voting_ends_at = ? WHERE id = ?").bind(now.toISOString(), cup.id).run();
    done = "Volba vedoucích skončila.";
  } else if (cup.status === "nomination") {
    await db.prepare("UPDATE veteran_cups SET nomination_ends_at = ? WHERE id = ?").bind(now.toISOString(), cup.id).run();
    done = "Nominace jsou uzavřené, kluby dostaly otázku, koho pustí.";
  } else {
    const next = (await loadMatches(db, cup.id)).filter((m) => m.status === "scheduled");
    const round = next.length ? Math.min(...next.map((m) => m.round)) : null;
    if (round !== null) {
      await db.prepare("UPDATE veteran_matches SET kickoff_at = ? WHERE cup_id = ? AND round = ? AND status = 'scheduled'").bind(await freeKickoff(db, cup.id, now), cup.id, round).run();
    }
    done = round === null ? "Soutěž se uzavírá." : `Hraje se ${round}. kolo.`;
  }
  await tickVeterans(env, now, { atNight: true });
  return done;
}

/** Zruší běžící ročník. Co se odehrálo a vyplatilo, zůstává. */
export async function cancelCup(db: D1Database): Promise<boolean> {
  const cup = await activeCup(db);
  if (!cup) return false;
  await db.prepare("UPDATE veteran_cups SET status = 'cancelled' WHERE id = ?").bind(cup.id).run();
  await closeThreads(db, cup.id);
  return true;
}
