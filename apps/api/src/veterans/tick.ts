/**
 * Liga veteránů: jeden krok. Hodinový běh Telefonu se podívá na hodiny a udělá, co je na řadě. Každý krok dohání
 * zpoždění a jde pustit znovu. Zápas je jedna zpráva ve frontě, po posledním zápase kola vyjde článek a po posledním
 * zápase soutěže se rozdělí odměny.
 */

import { logger } from "../lib/logger";
import { pragueHour } from "../lib/match-tick-schedule";
import { announceStart } from "./create";
import { announceCoaches, closeElections, releaseAbsentCoaches } from "./election";
import { finishCup } from "./finish";
import { playVeteranMatch } from "./match";
import { publishRoundNews } from "./news";
import { closeNominations } from "./nomination";
import { askClubs, closeThreads } from "./release";
import { activeCup, loadMatches, M, type CupRow, type VeteranEnv } from "./store";

/** Zprávy manažerům chodí jen ve dne, uzávěrky ve 20:00 ještě stihnou běh ve 20:30. */
const DAY_FROM_HOUR = 8;
const DAY_TO_HOUR = 20;

export async function tickVeterans(env: VeteranEnv, now: Date, opts: { atNight?: boolean } = {}): Promise<void> {
  const db = env.DB;
  let cup = await activeCup(db);
  if (!cup) return;
  const hour = pragueHour(now);
  const isDay = opts.atNight || hour === null || (hour >= DAY_FROM_HOUR && hour <= DAY_TO_HOUR);

  if (cup.status === "voting") {
    if (isDay) await announceStart(env, cup);
    if (await closeElections(db, cup, now)) cup = (await activeCup(db)) ?? cup;
  }
  if (cup.status !== "voting") await releaseAbsentCoaches(db, cup.id);
  if (cup.status === "nomination") {
    if (isDay) await announceCoaches(env, cup);
    if (await closeNominations(db, cup, now)) cup = (await activeCup(db)) ?? cup;
  }
  if (cup.status === "playing") {
    if (isDay) await askClubs(env, cup, now);
    await playDueMatches(env, cup, now);
    await wrapUp(env, cup, now);
  }
}

async function playDueMatches(env: VeteranEnv, cup: CupRow, now: Date): Promise<void> {
  const due = (await loadMatches(env.DB, cup.id)).filter((m) => m.status === "scheduled" && m.kickoff_at <= now.toISOString());
  if (!due.length) return;
  if (env.MATCH_QUEUE) {
    await env.MATCH_QUEUE.sendBatch(due.map((m) => ({ body: { kind: "veteran_match" as const, matchId: m.id, enqueuedAt: now.toISOString() } })));
    return;
  }
  for (const m of due) {
    // Jeden rozbitý zápas nesmí zastavit ostatní; zůstane na řadě pro další hodinu.
    await playVeteranMatch(env, m.id, now).catch((e) => logger.error({ module: M }, `zápas ${m.id} se neodehrál`, e));
  }
}

/** Co přijde po zápasech: články o dohraných kolech a po posledním zápase konec soutěže. */
async function wrapUp(env: VeteranEnv, cup: CupRow, now: Date): Promise<void> {
  // Rozbitý článek nesmí zastavit odměny.
  await publishRoundNews(env, cup, now).catch((e) => logger.error({ module: M }, "články po kole", e));
  await finishCup(env, cup, now);
  // Až nakonec: klubu, který z výběru nikoho neměl, založí vlákno teprve zpráva o výsledku.
  await closeThreads(env.DB, cup.id);
}

/** Zpráva fronty: odehraje jeden zápas. false = už byl odehraný. */
export async function handleVeteranMatch(env: VeteranEnv, matchId: string, now: Date): Promise<boolean> {
  const played = await playVeteranMatch(env, matchId, now);
  const cup = await activeCup(env.DB);
  if (cup?.status === "playing") await wrapUp(env, cup, now);
  return played;
}
