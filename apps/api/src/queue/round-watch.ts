/**
 * Hlídač kola: každých deset minut po výkopu najde, co nedoběhlo, a nechá to dohrát.
 *
 * Běh fronty může kdykoli zmizet (restart stroje u Cloudflare). 2026-11-09 a 2026-12-03 tak
 * spadla všechna rozehraná kola naráz. Jediná pojistka v 18:20 druhý pád nechytila, protože
 * kola měla ještě čerstvý puls, a Zpravodaj chyběl, dokud ho někdo nepustil ručně.
 * Každý krok bere jen práci bez pulsu a zabírá si ji atomicky, takže opakování nic nezdvojí.
 */

import type { Bindings } from "../index";
import { logger } from "../lib/logger";
import { ROUND_HEARTBEAT_STALE_MINUTES } from "../multiplayer/match-runner";
import { repairHalfProcessedMatches, replayUnplayedMatches } from "../season/league-round";
import { readMatchTickMode } from "./messages";
import { enqueueOpenAgendas, enqueueStuckRounds } from "./producer";

export interface RoundWatchResult { stuck: number; agendas: number; replayed: number; repaired: number }

export async function runRoundWatch(env: Bindings): Promise<RoundWatchResult> {
  const out: RoundWatchResult = { stuck: 0, agendas: 0, replayed: 0, repaired: 0 };
  const step = async (name: string, run: () => Promise<void>) => {
    try { await run(); } catch (e) { logger.error({ module: "round-watch" }, name, e); }
  };
  await step("zaseklá kola", async () => {
    if ((await readMatchTickMode(env.CACHE_KV)) !== "queue") return;
    out.stuck = await enqueueStuckRounds(env, ROUND_HEARTBEAT_STALE_MINUTES);
    out.agendas = await enqueueOpenAgendas(env);
  });
  await step("neodehrané zápasy", async () => {
    out.replayed = (await replayUnplayedMatches(env)).reduce((n, r) => n + r.played, 0);
  });
  await step("napůl zpracované zápasy", async () => {
    out.repaired = (await repairHalfProcessedMatches(env.DB)).filter((r) => r.repaired).length;
  });
  return out;
}
