/**
 * Úlohy AI trenérů ve frontě (MATCH_QUEUE, zpráva `ai_coach`).
 *
 * Jeden klub = jedna zpráva = jedna invokace, takže pomalý model nebo velký počet
 * klubů nikdy nezdrží zápasový ani denní tick. Fronta doručuje aspoň jednou, proto
 * každá úloha nejdřív zabere nárok v `ai_coach_claims` (tým, úloha, den): druhé
 * doručení už nic neudělá (žádná dvojí týdenní správa, dvojí nákup ani dvě sestavy).
 *
 * Sestava se staví ráno, ale kádr se přes den mění (prodej, přesun do U21 v pondělní správě,
 * zranění). Když uložená sestava přestane platit, zařazení úlohy `match` její nárok uvolní
 * a model ji postaví znovu (`lineupIsStale`); dřív díru doplnil až automat v zápase.
 *
 * Bez bindingu fronty (lokální vývoj) se úlohy zpracují rovnou v cronu.
 */

import type { Bindings } from "../index";
import { logger } from "../lib/logger";
import type { AiCoachQueueMessage, CoachTask } from "../queue/messages";
import { claimCoachTask, completeCoachTask, releaseCoachTask, STALE_CLAIM_MS } from "./claims";
import { topUpConcessions } from "./concessions";
import { HOURLY_HOOKS } from "./hourly-hooks";
import { findTodaysFixtures, prepareAiLineup } from "./match";
import { ensureAiProfile } from "./profile";
import { runWeeklyReview } from "./weekly";

const M = "ai-coach-jobs";
const MAX_BATCH = 100;

/** Herní den (YYYY-MM-DD) AI klubů; všechny týmy mají stejné herní datum. */
export async function currentGameDay(db: D1Database): Promise<string | null> {
  const row = await db.prepare("SELECT MAX(game_date) AS d FROM teams WHERE game_date IS NOT NULL")
    .first<{ d: string | null }>()
    .catch((e) => { logger.warn({ module: M }, "herní datum", e); return null; });
  return row?.d ? row.d.slice(0, 10) : null;
}

/**
 * AI áčka, která hrají soutěž (U21 si sestavu staví automat, ty se nepočítají). Jen kluby
 * z existující ligy: kluby smazané ligy (na testingu po starých pokusech) nehrají a nemají hráče.
 * Kluby zavřené čekající ligy (league/waiting-league.ts) nic nedělají, dokud ji neotevře registrace.
 */
export async function listAiClubs(db: D1Database): Promise<string[]> {
  const rows = await db.prepare(
    `SELECT t.id FROM teams t JOIN leagues l ON l.id = t.league_id
      WHERE t.user_id = 'ai' AND t.parent_team_id IS NULL AND COALESCE(t.team_type, 'senior') != 'u21'
        AND l.waiting = 0
      ORDER BY t.id`,
  ).all<{ id: string }>()
    .catch((e) => { logger.error({ module: M }, "seznam AI klubů", e); return { results: [] as Array<{ id: string }> }; });
  return rows.results.map((r) => r.id);
}

/**
 * Je uložená sestava na zápas neplatná? Některý hráč jedenáctky už v týmu není (prodej,
 * hostování, přesun do U21), není aktivní, nebo se zranil. Bez uložené sestavy false: tu řeší
 * nárok (nepovedený pokus se neopakuje každou hodinu).
 */
export async function lineupIsStale(db: D1Database, teamId: string, calendarId: string): Promise<boolean> {
  const row = await db.prepare("SELECT players_data FROM lineups WHERE team_id = ? AND calendar_id = ?")
    .bind(teamId, calendarId).first<{ players_data: string | null }>()
    .catch((e) => { logger.warn({ module: M, teamId }, `uložená sestava na ${calendarId}`, e); return null; });
  if (!row?.players_data) return false;
  let ids: string[] = [];
  try {
    const parsed = JSON.parse(row.players_data) as Array<{ playerId?: unknown }>;
    ids = Array.isArray(parsed) ? parsed.map((p) => p?.playerId).filter((id): id is string => typeof id === "string") : [];
  } catch (e) {
    logger.warn({ module: M, teamId }, `nečitelná sestava na ${calendarId}`, e);
    return false;
  }
  if (ids.length === 0) return false;
  const ok = await db.prepare(
    `SELECT COUNT(*) AS n FROM players p
      WHERE p.id IN (${ids.map(() => "?").join(",")}) AND p.team_id = ? AND (p.status IS NULL OR p.status = 'active')
        AND NOT EXISTS (SELECT 1 FROM injuries i WHERE i.player_id = p.id AND i.days_remaining > 0)`,
  ).bind(...ids, teamId).first<{ n: number }>()
    .catch((e) => { logger.warn({ module: M, teamId }, `kontrola hráčů sestavy na ${calendarId}`, e); return null; });
  // Když kontrola selže, sestava se nechá být: zbytečné volání modelu je horší než hodina zpoždění.
  return ok !== null && (ok.n ?? 0) < ids.length;
}

/**
 * Hraje se ještě dnešní kolo U21? Začíná v 17:00, hodinová práce AI trenérů by v 17:15
 * přišla do stejné fronty (max_concurrency 4) a kolo by zdržela, stejně jako áčka v 18.
 */
export async function isU21RoundRunning(db: D1Database): Promise<boolean> {
  const gameDay = await currentGameDay(db);
  if (!gameDay) return false;
  const row = await db.prepare(
    `SELECT sc.id FROM season_calendar sc JOIN leagues l ON l.id = sc.league_id
      WHERE l.league_type = 'u21' AND l.waiting = 0 AND sc.status IN ('scheduled', 'lineup_locked')
        AND sc.scheduled_at >= ? AND sc.scheduled_at < ? LIMIT 1`,
  ).bind(`${gameDay}T00:00:00.000Z`, `${gameDay}T23:59:59.999Z`).first<{ id: string }>()
    .catch((e) => { logger.warn({ module: M }, "rozehrané kolo U21", e); return null; });
  return row !== null;
}

/** Klíč dne úlohy: herní den, u hodinové úlohy i reálná hodina (UTC). */
export function taskDay(task: CoachTask, gameDay: string, now: Date): string {
  return task === "hourly" ? `${gameDay}T${String(now.getUTCHours()).padStart(2, "0")}` : gameDay;
}

/** Je herní den pondělí (týdenní finance proběhly v nočním ticku)? */
export function isGameMonday(gameDay: string): boolean {
  return new Date(`${gameDay}T12:00:00Z`).getUTCDay() === 1;
}

export interface EnqueueResult {
  task: CoachTask;
  teams: number;
  queued: number;
  inline: number;
  skipped: string | null;
}

/**
 * Zařadí úlohu pro AI kluby. `match` jen pro kluby, které dnes hrají, `weekly` jen v herní
 * pondělí. Bez fronty se úlohy zpracují hned (sériově).
 */
export async function enqueueAiCoachJobs(env: Bindings, task: CoachTask, now: Date): Promise<EnqueueResult> {
  const gameDay = await currentGameDay(env.DB);
  if (!gameDay) return { task, teams: 0, queued: 0, inline: 0, skipped: "chybí herní datum" };
  if (task === "weekly" && !isGameMonday(gameDay)) return { task, teams: 0, queued: 0, inline: 0, skipped: "není herní pondělí" };

  let teams = await listAiClubs(env.DB);
  if (task === "match") {
    // Jen kluby, které dnes hrají a mají aspoň jeden zápas ještě bez připravené sestavy (bez nároku),
    // nebo se sestavou, která mezitím přestala platit (hráč prodán, poslán do U21, zraněn).
    const withFixture: string[] = [];
    for (const id of teams) {
      const fixtures = await findTodaysFixtures(env.DB, id, gameDay);
      if (fixtures.length === 0) continue;
      const claimed = await env.DB.prepare("SELECT task FROM ai_coach_claims WHERE team_id = ? AND day = ?")
        .bind(id, gameDay).all<{ task: string }>()
        .catch((e) => { logger.warn({ module: M, teamId: id }, "nároky na dnešní sestavy", e); return { results: [] as Array<{ task: string }> }; });
      const done = new Set(claimed.results.map((r) => r.task));
      let pending = false;
      for (const f of fixtures) {
        const claimKey = `match:${f.calendarId}`;
        if (!done.has(claimKey)) { pending = true; continue; }
        if (await lineupIsStale(env.DB, id, f.calendarId)) {
          // Nárok se uvolní a úloha sestavu postaví znovu: o nové sestavě rozhodne zase model.
          await releaseCoachTask(env.DB, id, claimKey, gameDay);
          logger.info({ module: M, teamId: id }, `sestava na ${f.calendarId} přestala platit, postaví se znovu`);
          pending = true;
        }
      }
      if (pending) withFixture.push(id);
    }
    teams = withFixture;
  }
  if (task === "hourly" && HOURLY_HOOKS.length === 0) return { task, teams: 0, queued: 0, inline: 0, skipped: "žádné hodinové části" };
  const day = taskDay(task, gameDay, now);
  const enqueuedAt = now.toISOString();
  const bodies: AiCoachQueueMessage[] = teams.map((teamId) => ({ kind: "ai_coach", teamId, task, day, enqueuedAt }));

  if (env.MATCH_QUEUE) {
    let queued = 0;
    for (let i = 0; i < bodies.length; i += MAX_BATCH) {
      const chunk = bodies.slice(i, i + MAX_BATCH);
      try {
        await env.MATCH_QUEUE.sendBatch(chunk.map((body) => ({ body })));
        queued += chunk.length;
      } catch (e) {
        logger.error({ module: M }, `zařazení ${chunk.length} úloh ${task} selhalo`, e);
      }
    }
    return { task, teams: teams.length, queued, inline: 0, skipped: null };
  }

  let inline = 0;
  for (const body of bodies) {
    try {
      await handleAiCoachMessage(env, body, now);
      inline++;
    } catch (e) {
      logger.error({ module: M, teamId: body.teamId }, `úloha ${task} (bez fronty) selhala`, e);
    }
  }
  return { task, teams: teams.length, queued: 0, inline, skipped: null };
}

export interface CoachTaskResult {
  status: "done" | "duplicate" | "stale" | "not_ai" | "nothing" | "postponed";
  detail: unknown;
}

async function isAiClub(db: D1Database, teamId: string): Promise<boolean> {
  const row = await db.prepare("SELECT user_id, parent_team_id FROM teams WHERE id = ?").bind(teamId)
    .first<{ user_id: string; parent_team_id: string | null }>()
    .catch((e) => { logger.warn({ module: M, teamId }, "kontrola AI klubu", e); return null; });
  return !!row && row.user_id === "ai" && !row.parent_team_id;
}

/**
 * Pondělní správu má rozhodnout model. V pondělí 21. 12. 2026 jich při náporu 31 klubů
 * 7 nestihlo odpovědět do dvou minut a rozhodlo náhradní pravidlo. Teď se úloha zkusí
 * za čtvrt hodiny znovu a pravidlo přijde na řadu až při posledním pokusu.
 */
const WEEKLY_MAX_ATTEMPTS = 3;
const WEEKLY_RETRY_DELAY_SECONDS = 15 * 60;

/**
 * Otevřela se čekající liga: její AI kluby projdou správou hned. Hlavního sponzora shání jen
 * správa klubu, do nejbližšího pondělí by hrály bez něj (IV. třída Prachatice, 12/2026).
 */
export async function enqueueOpeningReview(env: Bindings, leagueId: string, now: Date = new Date()): Promise<number> {
  if (!env.MATCH_QUEUE) return 0;
  const day = await currentGameDay(env.DB);
  if (!day) return 0;
  const teams = await env.DB.prepare(
    "SELECT id FROM teams WHERE league_id = ? AND user_id = 'ai' AND parent_team_id IS NULL ORDER BY id",
  ).bind(leagueId).all<{ id: string }>();
  const bodies: AiCoachQueueMessage[] = teams.results.map((t) => ({ kind: "ai_coach", teamId: t.id, task: "weekly", day, enqueuedAt: now.toISOString() }));
  if (bodies.length > 0) await env.MATCH_QUEUE.sendBatch(bodies.map((body) => ({ body })));
  return bodies.length;
}

/**
 * Provede úlohu pro jeden klub. `claims: false` (admin nanečisto) nároky nezabírá.
 * Výjimka z části úlohy nárok uvolní, aby šla úloha zopakovat (retry fronty).
 */
export async function runAiCoachTask(
  env: Bindings,
  teamId: string,
  task: CoachTask,
  day: string,
  now: Date,
  opts: { dryRun?: boolean; claims?: boolean; model?: string; postponeOnModelError?: boolean } = {},
): Promise<CoachTaskResult> {
  const db = env.DB;
  const useClaims = opts.claims ?? !opts.dryRun;
  if (!(await isAiClub(db, teamId))) return { status: "not_ai", detail: null };
  const gameDay = day.slice(0, 10);

  if (task === "weekly") {
    if (useClaims && !(await claimCoachTask(db, teamId, "weekly", day))) return { status: "duplicate", detail: null };
    try {
      const res = await runWeeklyReview(env, teamId, now, { dryRun: opts.dryRun, model: opts.model, postponeOnModelError: opts.postponeOnModelError });
      if (!res.postponed) return { status: "done", detail: res };
      if (useClaims) await releaseCoachTask(db, teamId, "weekly", day);
      return { status: "postponed", detail: res };
    } catch (e) {
      if (useClaims) await releaseCoachTask(db, teamId, "weekly", day);
      throw e;
    }
  }

  if (task === "match") {
    const fixtures = await findTodaysFixtures(db, teamId, gameDay);
    if (fixtures.length === 0) return { status: "nothing", detail: null };
    const done: Array<{ fixture: string; used: string; lineupId: string | null } | { fixture: string; status: "duplicate" }> = [];
    for (const f of fixtures) {
      const claimKey = `match:${f.calendarId}`;
      if (useClaims && !(await claimCoachTask(db, teamId, claimKey, gameDay))) {
        done.push({ fixture: f.calendarId, status: "duplicate" });
        continue;
      }
      try {
        const r = await prepareAiLineup(env, teamId, f, { dryRun: opts.dryRun, model: opts.model });
        done.push({ fixture: f.calendarId, used: r.used, lineupId: r.lineupId });
        // Proslov před zápasem (posune formu dne jako u lidského trenéra). Nanečisto ne.
        if (!opts.dryRun) {
          const { prepareAiPreSpeech } = await import("./speech");
          await prepareAiPreSpeech(env, teamId, f);
        }
      } catch (e) {
        if (useClaims) await releaseCoachTask(db, teamId, claimKey, gameDay);
        throw e;
      }
    }
    // Bufet: před dnešním domácím zápasem dorovná sklad podle pondělního plánu (concessions.ts).
    // Opakované doručení nic dalšího nekoupí (sklad už stačí), nanečisto se nekupuje.
    if (!opts.dryRun) {
      await topUpConcessions(env, teamId, now).catch((e) => {
        logger.warn({ module: M, teamId }, "dorovnání bufetu před zápasem", e);
        return null;
      });
    }
    const allDuplicate = done.every((d) => "status" in d && d.status === "duplicate");
    return { status: allDuplicate ? "duplicate" : "done", detail: done };
  }

  // hourly: projdou se všechny části (přáteláky, přestupy…); chyba jedné nezastaví ostatní.
  // Nárok s časem: běh ukončený natvrdo nechá nárok nedokončený a opakované doručení zprávy
  // ho po 30 minutách smí převzít (části si dvojí provedení hlídají vlastními nároky).
  if (useClaims && !(await claimCoachTask(db, teamId, "hourly", day, { staleAfterMs: STALE_CLAIM_MS }))) return { status: "duplicate", detail: null };
  if (opts.dryRun) return { status: "done", detail: { hooks: HOURLY_HOOKS.map((h) => h.name), dryRun: true } };
  const profile = await ensureAiProfile(db, teamId);
  const results: Array<{ hook: string; ok: boolean }> = [];
  for (const hook of HOURLY_HOOKS) {
    try {
      await hook.run(env, teamId, profile, now);
      results.push({ hook: hook.name, ok: true });
    } catch (e) {
      logger.error({ module: M, teamId }, `hodinová část ${hook.name} selhala`, e);
      results.push({ hook: hook.name, ok: false });
    }
  }
  if (useClaims) await completeCoachTask(db, teamId, "hourly", day);
  return { status: "done", detail: results };
}

/**
 * Konzumer zprávy `ai_coach`. Zastaralá zpráva (herní den se mezitím posunul) se zahodí:
 * sestava na včerejší zápas ani včerejší pondělní správa už nemají smysl.
 */
export async function handleAiCoachMessage(env: Bindings, msg: AiCoachQueueMessage, now: Date = new Date()): Promise<CoachTaskResult> {
  const gameDay = await currentGameDay(env.DB);
  if (gameDay && msg.day.slice(0, 10) !== gameDay) {
    logger.warn({ module: M, teamId: msg.teamId }, `zastaralá úloha ${msg.task} pro ${msg.day}, teď je ${gameDay}`);
    return { status: "stale", detail: null };
  }
  const attempt = msg.attempt ?? 1;
  const canPostpone = msg.task === "weekly" && !!env.MATCH_QUEUE && attempt < WEEKLY_MAX_ATTEMPTS;
  const res = await runAiCoachTask(env, msg.teamId, msg.task, msg.day, now, { postponeOnModelError: canPostpone });
  if (res.status === "postponed") {
    await env.MATCH_QUEUE!.send({ ...msg, attempt: attempt + 1 }, { delaySeconds: WEEKLY_RETRY_DELAY_SECONDS });
  }
  logger.info({ module: M, teamId: msg.teamId }, `úloha ${msg.task} (${msg.day}): ${res.status}`);
  return res;
}
