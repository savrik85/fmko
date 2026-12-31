/**
 * Konzumer front.
 *
 * Jedna zpráva = jedna invokace = vlastní čerstvý rozpočet CPU, subrequestů a paměti.
 * Proto je zátěž na ligu konstantní bez ohledu na to, kolik lig hra má.
 *
 * Zprávy se potvrzují/vrací JEDNOTLIVĚ (ack/retry), aby jedna vadná zpráva
 * nestáhla s sebou zbytek dávky.
 */

import type { Bindings } from "../index";
import type { MatchQueueMessage, ReportQueueMessage } from "./messages";
import { processLeagueRound, processLeagueMaintenance } from "../season/league-round";
import { logger } from "../lib/logger";

type AnyQueueMessage = MatchQueueMessage | ReportQueueMessage;

/** Za kolik sekund zkusit znovu rozehrané kolo, které má ještě puls. */
const BUSY_RETRY_SECONDS = 240;
/** max_retries fronty kol je 3, doručení jsou 1 až 4. */
const BUSY_MAX_ATTEMPTS = 4;

export async function handleQueueBatch(
  batch: MessageBatch<AnyQueueMessage>,
  env: Bindings,
  _ctx: ExecutionContext,
): Promise<void> {
  logger.info({ module: "queue-consumer" }, `dávka z ${batch.queue}: ${batch.messages.length} zpráv`);

  for (const message of batch.messages) {
    const body = message.body;
    const startedAt = Date.now();
    const lagMs = body?.enqueuedAt ? startedAt - Date.parse(body.enqueuedAt) : null;
    try {
      const outcome = await handleMessage(body, env);
      await recordRun(env, body, message.attempts, lagMs, Date.now() - startedAt, outcome);
      // Rozehrané kolo s pulsem: buď ho pořád hraje jiný běh, nebo ten běh právě spadl.
      // Za 4 minuty puls zestárne a další pokus kolo dohraje (claimStaleRound). Poslední
      // pokus se jen potvrdí, ať zpráva nekončí v DLQ; zbytek dohraje pojistka v :20.
      if (outcome.status === "busy" && message.attempts < BUSY_MAX_ATTEMPTS) {
        message.retry({ delaySeconds: BUSY_RETRY_SECONDS });
        continue;
      }
      message.ack();
    } catch (e) {
      // retry() vrátí JEN tuhle zprávu; po vyčerpání max_retries spadne do DLQ.
      logger.error({ module: "queue-consumer" }, `zpráva ${body?.kind ?? "?"} selhala (pokus ${message.attempts})`, e);
      await recordRun(env, body, message.attempts, lagMs, Date.now() - startedAt, { status: "error" });
      message.retry();
    }
  }
}

interface RunOutcome {
  status: string;
  matches?: number;
  queries?: number;
  phases?: Array<{ name: string; ms: number; queries: number }>;
}

/**
 * Zapíše měření běhu. Selhání zápisu NESMÍ shodit zpracování — je to jen telemetrie,
 * proto se chyba loguje a jde se dál.
 */
async function recordRun(
  env: Bindings,
  body: AnyQueueMessage,
  attempts: number,
  lagMs: number | null,
  durationMs: number,
  outcome: RunOutcome,
): Promise<void> {
  const leagueId = body && "leagueId" in body ? (body as { leagueId?: string }).leagueId ?? null : null;
  await env.DB.prepare(
    "INSERT INTO queue_runs (id, kind, league_id, status, matches, queries, duration_ms, attempts, lag_ms, phases, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ','now'))",
  )
    .bind(
      crypto.randomUUID(),
      body?.kind ?? "unknown",
      leagueId,
      outcome.status,
      outcome.matches ?? null,
      outcome.queries ?? null,
      durationMs,
      attempts,
      lagMs,
      outcome.phases ? JSON.stringify(outcome.phases) : null,
    )
    .run()
    .catch((e) => logger.warn({ module: "queue-consumer" }, "zápis queue_runs selhal", e));
}

/**
 * Kontext pro generování textu, nebo null když se generovat nemá.
 *
 * Kontroluje se poskytovatel, ne holý Gemini klíč — jinak by režim "workers-ai"
 * bez nastaveného Gemini klíče články tiše přeskakoval.
 */
async function aiCtxOrSkip(env: Bindings, kind: string) {
  const { aiContextFromEnv } = await import("../lib/ai-provider");
  const ctx = await aiContextFromEnv(env);
  if (ctx.provider === "off") {
    logger.info({ module: "queue-consumer" }, `${kind}: ai_provider=off, přeskočeno`);
    return null;
  }
  if (ctx.provider === "gemini" && !ctx.geminiApiKey) {
    logger.warn({ module: "queue-consumer" }, `${kind}: chybí GEMINI_API_KEY, přeskočeno`);
    return null;
  }
  if (ctx.provider === "workers-ai" && !ctx.ai) {
    logger.warn({ module: "queue-consumer" }, `${kind}: chybí binding AI, přeskočeno`);
    return null;
  }
  return ctx;
}

async function handleMessage(body: AnyQueueMessage, env: Bindings): Promise<RunOutcome> {
  switch (body.kind) {
    // ── zápasová fronta ──
    case "league_round": {
      const result = await processLeagueRound(env, body.leagueId, {
        expectedGameDate: body.gameDate,
        reportsQueue: env.REPORTS_QUEUE,
        matchQueue: body.whole ? undefined : env.MATCH_QUEUE,
        resume: body.resume,
      });
      logger.info(
        { module: "queue-consumer" },
        `league_round ${body.leagueId}: ${result.status}, ${result.matches} zápasů, ${result.queries} dotazů, ${result.durationMs} ms`,
      );
      return { status: result.status, matches: result.matches, queries: result.queries, phases: result.phases };
    }

    case "league_maintenance": {
      const result = await processLeagueMaintenance(env, body.leagueId);
      logger.info(
        { module: "queue-consumer" },
        `league_maintenance ${body.leagueId}: celebrity=${result.celebritySpawned} listings=${result.listings}, ${result.queries} dotazů, ${result.durationMs} ms`,
      );
      return { status: "done", queries: result.queries };
    }

    case "league_day": {
      const { processLeagueDay } = await import("../season/team-day");
      const result = await processLeagueDay(env, body.leagueId, body.gameDate);
      logger.info(
        { module: "queue-consumer" },
        `league_day ${body.leagueId}: ${result.teams} týmů zpracováno, ${result.skipped} přeskočeno, ${result.durationMs} ms`,
      );
      return { status: result.teams > 0 ? "done" : "skipped", matches: result.teams };
    }

    case "cup_round": {
      const { processCupChunk } = await import("../cup/cup-queue");
      const result = await processCupChunk(env, body.hop);
      logger.info({ module: "queue-consumer" }, `cup_round (článek ${body.hop}): ${result.status}, odehráno ${result.played}, zbývá ${result.remaining}`);
      return { status: result.status, matches: result.played };
    }

    case "golden_carp": {
      const { runCarpMessage } = await import("../golden-carp/tick");
      const result = await runCarpMessage(env, body.until);
      return { status: result.played > 0 ? "done" : "idle", matches: result.played };
    }

    case "district_ball": {
      const [{ handleBallMessage }, { carpNow }] = await Promise.all([import("../ball/night"), import("../golden-carp/clock")]);
      return { status: await handleBallMessage(env, body, await carpNow(env)) };
    }

    case "veteran_match": {
      const [{ handleVeteranMatch }, { carpNow }] = await Promise.all([import("../veterans/tick"), import("../golden-carp/clock")]);
      const played = await handleVeteranMatch(env, body.matchId, await carpNow(env));
      return { status: played ? "done" : "skipped", matches: played ? 1 : 0 };
    }

    case "social_reply": {
      const { generateAiReplies } = await import("../social/ai-replies");
      const written = await generateAiReplies(env, body.trigger, { slot: body.slot, replyId: body.replyId });
      return { status: written > 0 ? "done" : "skipped" };
    }

    case "ai_coach": {
      // AI trenér: jeden klub = jedna zpráva, nárok v DB hlídá duplicitní doručení.
      const { handleAiCoachMessage } = await import("../ai-coach/jobs");
      const result = await handleAiCoachMessage(env, body);
      return { status: result.status };
    }

    case "selftest_fail": {
      // Ověření retry + DLQ. Musí HODIT, aby se uplatnil max_retries a zpráva
      // po vyčerpání pokusů spadla do dead-letter fronty.
      throw new Error(`selftest_fail: záměrné selhání pro ligu ${body.leagueId}`);
    }

    // ── fronta článků ──
    case "round_report": {
      const ctx = await aiCtxOrSkip(env, "round_report");
      if (!ctx) return { status: "skipped" };
      const { generateAiRoundReport } = await import("../news/ai-reporter");
      await generateAiRoundReport(
        env.DB,
        env.GEMINI_API_KEY,
        body.leagueId,
        body.calendarId,
        body.gameWeek,
        body.standingsBefore as never,
        ctx,
      );
      return { status: "done" };
    }

    case "ultras_report": {
      const ctx = await aiCtxOrSkip(env, "ultras_report");
      if (!ctx) return { status: "skipped" };
      const { generateUltrasReport } = await import("../news/ultras-report");
      await generateUltrasReport(env.DB, env.GEMINI_API_KEY, body.calendarId, ctx, { ai: env.AI, bucket: env.SEED_DATA });
      return { status: "done" };
    }

    case "matchday_preview": {
      const ctx = await aiCtxOrSkip(env, "matchday_preview");
      if (!ctx) return { status: "skipped" };
      const { generateMatchdayPreview } = await import("../news/matchday-preview");
      await generateMatchdayPreview(env.DB, env.GEMINI_API_KEY, body.leagueId, body.calendarId, ctx);
      return { status: "done" };
    }

    default: {
      // Neznámý typ zprávy — ack, ne retry. Retry by ji jen posílal dokola.
      const unknown = body as { kind?: string };
      logger.error({ module: "queue-consumer" }, `neznámý typ zprávy: ${unknown?.kind ?? "undefined"}`);
      return { status: "unknown" };
    }
  }
}

/**
 * Konzumer dead-letter fronty. Zpráva, která opakovaně selhala, se tu jen zaloguje
 * a zapíše do tabulky, aby nezmizela potichu.
 */
export async function handleDeadLetterBatch(
  batch: MessageBatch<AnyQueueMessage>,
  env: Bindings,
): Promise<void> {
  for (const message of batch.messages) {
    const body = message.body;
    const leagueId = "leagueId" in (body ?? {}) ? (body as { leagueId?: string }).leagueId ?? null : null;
    logger.error(
      { module: "queue-dlq" },
      `DLQ: zpráva ${body?.kind ?? "?"} (liga ${leagueId ?? "?"}) selhala po ${message.attempts} pokusech`,
    );
    await env.DB.prepare(
      "INSERT INTO queue_failures (id, queue_name, message_kind, league_id, attempts, payload, created_at) VALUES (?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ','now'))",
    )
      .bind(crypto.randomUUID(), batch.queue, body?.kind ?? "unknown", leagueId, message.attempts, JSON.stringify(body).slice(0, 4000))
      .run()
      .catch((e) => logger.error({ module: "queue-dlq" }, "zápis do queue_failures selhal", e));
    message.ack();
  }
}
