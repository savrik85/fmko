/**
 * Hráč AI klubu ve výběru veteránů: pustit, nebo nechat doma, rozhodne jeho AI trenér přes model.
 * Bez platné odpovědi se nic neuloží, další hodina se zeptá znovu a hráč zatím jede jako u klubu, který mlčí.
 */

import { logDecision } from "../ai-coach/decision-log";
import type { HourlyHook } from "../ai-coach/hourly-hooks";
import { callCoachModel } from "../ai-coach/llm";
import { readCoachMode } from "../ai-coach/mode";
import type { AiCoachProfile } from "../ai-coach/profile";
import { promptName } from "../ai-coach/prompt-text";
import { analyzeSquad, loadClubSquad } from "../ai-coach/squad";
import { styleText } from "../ai-coach/weekly-decision";
import { logger } from "../lib/logger";
import { pragueHour } from "../lib/match-tick-schedule";
import { parseMatchWeekdays } from "../season/calendar";
import { setRelease } from "./release";
import { APPEARANCE_FEE } from "./rules";
import { activeCup, M, SQUAD_STILL_PLAYS } from "./store";
import { IN_SQUAD, isReserve, SQUAD_ORDER } from "./travel";

const KIND = "veteran_release";
const DAY_FROM_HOUR = 8;
const DAY_TO_HOUR = 20;
const MODEL_TIMEOUT_MS = 60_000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const SYSTEM_PROMPT = [
  "You are the head coach and manager of an amateur Czech district football club in a football management game.",
  "Your league sends a selection of players aged 33 and over to a competition against other leagues, a handful of matches, usually on Saturdays.",
  "Some of your players were nominated. For each of them you decide whether to release him or keep him at home.",
  "A released player is happier, but comes back tired and may get injured. A player you keep at home will be unhappy with you.",
  "Decide like a sensible real manager with YOUR personality.",
  "Answer with exactly one JSON object and nothing else.",
].join(" ");

interface PendingRow {
  player_id: string; name: string; position: string; age: number; rating: number; condition: number | null; place: number | null;
  club: string; budget: number; match_weekdays: string | null;
}

const key = (i: number) => `player_${i + 1}`;

function renderPrompt(rows: PendingRow[], profile: AiCoachProfile, importanceOf: (id: string) => string): string {
  const days = parseMatchWeekdays(rows[0].match_weekdays).map((d) => WEEKDAYS[d]).join(" and ");
  return [
    "YOUR PERSONALITY (0-100):",
    `ambition ${profile.ambition}, thrift ${profile.thrift}, risk ${profile.risk}, patience ${profile.patience}, youth focus ${profile.youthFocus}.`,
    `YOUR STYLE: ${styleText(profile)}`,
    "",
    `CLUB ${promptName(rows[0].club)}: budget ${rows[0].budget.toLocaleString("en-US")} CZK. Your league plays on ${days}.`,
    `WHAT THE CLUB GETS for every selection match a released player takes part in: ${APPEARANCE_FEE.toLocaleString("en-US")} CZK, more goodwill of your village (a bigger weekly subsidy), `
      + `and your players up to 21 learn more from him in training until the end of the season.`,
    "When the competition ends, the prize money of your league is split between the clubs by the matches their players played. A club that released nobody gets nothing.",
    "",
    "NOMINATED PLAYERS:",
    ...rows.map((r, i) => {
      const role = importanceOf(r.player_id);
      return `- ${key(i)}: ${r.name} (${r.position}, age ${r.age}, rating ${r.rating}, ${role === "key" ? "a key player" : role === "rotation" ? "a rotation player" : "a fringe player"} of your team, `
        + `condition ${Math.round(r.condition ?? 100)} %), ${r.place === null ? "called up as a replacement" : isReserve(r.place) ? "only a reserve" : "in the selection"}`;
    }),
    "",
    `Return {${rows.map((_, i) => `"${key(i)}": "release" or "keep"`).join(", ")}, "reason": "one short English sentence"}.`,
  ].join("\n");
}

function answerSchema(count: number): Record<string, unknown> {
  const keys = Array.from({ length: count }, (_, i) => key(i));
  return {
    type: "object", additionalProperties: false, required: [...keys, "reason"],
    properties: { ...Object.fromEntries(keys.map((k) => [k, { type: "string", enum: ["release", "keep"] }])), reason: { type: "string" } },
  };
}

/** Rozhodnutí ke každému hráči, nebo null, když model na někoho zapomněl. */
function readAnswer(raw: unknown, count: number): boolean[] | null {
  if (!raw || typeof raw !== "object") return null;
  const verdicts = Array.from({ length: count }, (_, i) => (raw as Record<string, unknown>)[key(i)]);
  return verdicts.every((v) => v === "release" || v === "keep") ? verdicts.map((v) => v === "release") : null;
}

export const veteranReleaseHourlyHook: HourlyHook = async (env, teamId, profile, now) => {
  const hour = pragueHour(now);
  if (hour !== null && (hour < DAY_FROM_HOUR || hour > DAY_TO_HOUR)) return;
  const db = env.DB;
  const rows = (await db.prepare(
    `SELECT vp.player_id, p.first_name || ' ' || p.last_name AS name, p.position, p.age, p.overall_rating AS rating,
            json_extract(p.life_context, '$.condition') AS condition, vp.place, t.name AS club, t.budget, l.match_weekdays
       FROM veteran_players vp JOIN veteran_squads s ON s.id = vp.squad_id JOIN veteran_cups c ON c.id = s.cup_id AND c.status = 'playing'
       JOIN players p ON p.id = vp.player_id AND p.team_id = vp.team_id
       JOIN teams t ON t.id = vp.team_id AND t.user_id = 'ai' JOIN leagues l ON l.id = t.league_id
      WHERE vp.team_id = ? AND vp.release = 'asked' AND vp.asked_at IS NOT NULL AND ${IN_SQUAD} AND ${SQUAD_STILL_PLAYS} ORDER BY ${SQUAD_ORDER}`,
  ).bind(teamId).all<PendingRow>()).results;
  if (!rows.length || !env.AI) return;
  // Vypnutí ani stínový režim nic nerozhodnou: hráč jede stejně jako u klubu, který neodpověděl.
  if ((await readCoachMode(env.CACHE_KV, "weekly")) !== "on") return;
  const cup = await activeCup(db);
  if (!cup) return;

  const squad = analyzeSquad(await loadClubSquad(db, teamId), profile);
  const prompt = renderPrompt(rows, profile, squad.importanceOf);
  const res = await callCoachModel(env, {
    system: SYSTEM_PROMPT, user: prompt, maxTokens: 300, schema: { name: KIND, schema: answerSchema(rows.length) }, timeoutMs: MODEL_TIMEOUT_MS,
  });
  const verdicts = readAnswer(res.json, rows.length);
  if (!verdicts) {
    logger.warn({ module: M, teamId }, `puštění hráčů do výběru odloženo: ${res.error ?? "neplatná odpověď modelu"}`);
    return;
  }
  for (const [i, go] of verdicts.entries()) {
    const saved = await setRelease(db, cup, teamId, rows[i].player_id, go, "ai", now);
    if (!saved.ok) logger.warn({ module: M, teamId }, `rozhodnutí o hráči ${rows[i].player_id}: ${saved.error}`);
  }
  await logDecision(db, {
    teamId, kind: KIND, mode: "on", model: res.model, contextRef: cup.id, inputSummary: prompt, rawOutput: res.raw,
    actions: Object.fromEntries(rows.map((r, i) => [r.player_id, verdicts[i] ? "release" : "keep"])), executed: { ok: true },
    usedFallback: false, tokensIn: res.tokensIn, tokensOut: res.tokensOut, latencyMs: res.latencyMs,
  });
};
