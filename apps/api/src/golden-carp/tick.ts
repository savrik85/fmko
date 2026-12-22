/**
 * O zlatého kapra: jeden krok turnaje. Podívá se na hodiny a udělá, co je na řadě: pozvánky,
 * los, ráno, zápasy, další kolo, závěr. Každá část jde pustit znovu.
 *
 * Hodinový cron (xx:30) pošle zprávu do fronty a ta se sama přeposílá se zpožděním přesně
 * na další termín (výkop, uzávěrka), dokud nepřevezme práci další cron.
 */

import { logger } from "../lib/logger";
import { createNotification } from "../community/notifications";
import { pushEnvOf } from "../community/phone-push";
import { addDays, canInvite, EVENING_HOUR, playDays, pragueDay, pragueIso, restDay, turnOf } from "./calendar";
import { planAiMatches } from "./ai-plans";
import { carpNow } from "./clock";
import { answerInvitation, decideAiEntries, drawCarp, ensureCarp, sendInvitations } from "./entries";
import { decideFate, FATE_OPTIONS, finishCarp, nameCarp, settleMatch } from "./finish";
import { answerLending, createIncident, dayOfTeam, decideIncident, INCIDENTS, loadIncident, openIncident, resolveOverdue } from "./incidents";
import { finishMatch, kickOff, loadCarpMatches, nightOf, progressCarp } from "./play";
import { placeAfter, PRIZES, SCALE_PRIZE } from "./prizes";
import { briefOpponents, sendScoutTips } from "./scouts";
import { CARP_PATH, isAiClub, latestCarp, loadEntrants, M, money, sendCaretakerMessage, type CarpEnv, type CarpMatchRow, type CarpRow } from "./store";

/** Jak dlouho se zpráva z jednoho cronu smí přeposílat. O kus víc než hodina, ať na sebe navazují. */
const CHAIN_MS = 65 * 60_000;
const BACKUP_CHAIN_MS = 11 * 60_000;
const MORNING_HOUR = 8;

export interface CarpTick { status: string; played: number; nextAt: string | null }

export async function tickCarp(env: CarpEnv, now: Date): Promise<CarpTick> {
  const db = env.DB;
  const iso = now.toISOString();
  const result: CarpTick = { status: "none", played: 0, nextAt: null };
  let carp = await ensureCarp(db, now);
  if (!carp) return result;

  if (carp.status === "planned" && iso >= carp.invite_at && canInvite(now)) await sendInvitations(env, carp);
  carp = (await latestCarp(db)) as CarpRow;
  if (carp.status === "registration") await decideAiEntries(env, carp);
  if ((carp.status === "registration" || carp.status === "drawing") && iso >= carp.deadline_at) await drawCarp(env, carp, now);
  carp = (await latestCarp(db)) as CarpRow;

  if (carp.status === "groups" || carp.status === "knockout") {
    const day = pragueDay(now);
    await runMorning(db, carp, now);
    await resolveOverdue(db, carp, now);
    // Zpožděný krok může dohánět víc kol. Hrají se po jednom: druhý zápas dne bere nohy, jak je nechal první,
    // a další kolo pavouka vzniká až z výsledků.
    for (;;) {
      const due = (await loadCarpMatches(db, carp.id)).filter((m) => m.status !== "done" && m.kickoff_at <= iso);
      if (due.length === 0) break;
      const round = due.filter((m) => m.kickoff_at === due[0].kickoff_at);
      let played = 0;
      for (const m of round) {
        // Jeden rozbitý zápas nesmí zastavit ostatní; zůstane na řadě pro další krok.
        const done = await runMatch(env, carp, m).catch((e) => { logger.error({ module: M }, `zápas ${m.id} se neodehrál`, e); return false; });
        if (done) played++;
      }
      result.played += played;
      // Nic se nepohnulo: zápasy právě zapisuje jiný běh, nebo jejich zápis padá. Zkusí to další krok.
      if (played === 0) break;
      await progressCarp(db, carp);
      carp = (await latestCarp(db)) as CarpRow;
    }
    await sendScoutTips(db, carp, await loadCarpMatches(db, carp.id), day);
    await sendIncidents(db, carp, now);
    await prepareNextKickoff(env, carp, now);
    if (carp.status === "knockout") await finishCarp(db, carp, await loadCarpMatches(db, carp.id), now);
    carp = (await latestCarp(db)) as CarpRow;
  }
  result.status = carp.status;
  result.nextAt = await nextMoment(db, carp, now);
  return result;
}

/** Celý zápas najednou: zmrazit týmy, odehrát, zapsat a dát vědět trenérům. True = odehrál ho tenhle běh. */
async function runMatch(env: CarpEnv, carp: CarpRow, match: CarpMatchRow): Promise<boolean> {
  const db = env.DB;
  const load = () => db.prepare("SELECT * FROM golden_carp_matches WHERE id = ?").bind(match.id).first<CarpMatchRow>();
  if (match.status === "scheduled") {
    await kickOff(db, carp, match, async (teamId) => {
      const day = await dayOfTeam(db, carp, teamId, match.play_day, addDays(match.play_day, -1));
      // Cukroví nebo kocovina se do nohou počítá jednou; po prvním zápase už v nich je.
      return turnOf(match) === 1 ? day : { ...day, legs: {} };
    });
  }
  const frozen = await load();
  if (!frozen || !(await finishMatch(db, carp, frozen))) return false;
  const done = await load();
  if (!done) return true;
  // Odměna dřív než zpráva, která ji slibuje. Kdyby selhala, dorovná ji závěr turnaje.
  await settleMatch(db, carp, done).catch((e) => logger.error({ module: M }, `odměny po zápase ${match.id}`, e));
  const entrants = new Map((await loadEntrants(db, carp.id)).map((e) => [e.team_id, e]));
  const nameOf = (teamId: string) => entrants.get(teamId)?.name ?? "soupeř";
  const pushEnv = pushEnvOf(db, env);
  for (const [mine, theirs, home] of [[done.home_team_id, done.away_team_id, true], [done.away_team_id, done.home_team_id, false]] as const) {
    const entry = entrants.get(mine);
    if (!entry?.conv_id || isAiClub(entry)) continue;
    await sendCaretakerMessage(db, entry.conv_id, resultText(done, home, nameOf(theirs)))
      .catch((e) => logger.warn({ module: M, teamId: mine }, "SMS o výsledku turnaje", e));
    // Jako po ligovém zápase: skóre se trenér dozví až ze záznamu.
    await createNotification(db, mine, "match_result", "🐟 Zápas v hale skončil!", `${nameOf(done.home_team_id)} vs ${nameOf(done.away_team_id)}, výsledek čeká v aplikaci.`, `${CARP_PATH}/zapas/${done.id}`, pushEnv)
      .catch((e) => logger.warn({ module: M, teamId: mine }, "upozornění na odehraný zápas turnaje", e));
  }
  return true;
}

export function resultText(m: CarpMatchRow, home: boolean, opponent: string): string {
  const [own, other] = home ? [m.home_score, m.away_score] : [m.away_score, m.home_score];
  const pens = m.home_pens != null ? `, na penalty ${home ? `${m.home_pens}:${m.away_pens}` : `${m.away_pens}:${m.home_pens}`}` : "";
  const mine = home ? m.home_team_id : m.away_team_id;
  const verdict = m.winner_team_id === null ? "Remíza" : m.winner_team_id === mine ? "Výhra" : "Prohra";
  const place = placeAfter(m, m.winner_team_id === mine);
  const prize = place ? money(PRIZES[place].prize) : "";
  const thanks = "Díky, že jste přijeli.";
  const out = `Tím pro vás turnaj končí, ale s prázdnou nejedete, na účet vám posílám ${prize}. ${thanks}`;
  const knockout: Partial<Record<CarpMatchRow["stage"], [string, string]>> = {
    r16: ["Jste ve čtvrtfinále!", `Na účet vám posílám ${prize}, ale ještě nebalte. Poražení hrají o kapří šupinu.`],
    qf: ["Jste v semifinále, hraje se 1. ledna ve 12:00!", out],
    scale: [`Šupina je vaše a s ní ${money(SCALE_PRIZE)}. Dejte si ji do peněženky, ať se vás drží peníze. ${thanks}`, `Šupinu si odváží soupeř. ${thanks}`],
    sf: ["Jste ve finále!", "Ještě nebalte, hraje se o třetí místo."],
    third: [`Třetí místo je vaše a s ním ${prize}, posílám na účet.`, `Zbylo na vás čtvrté místo a ${prize}, posílám na účet. ${thanks}`],
    final: m.bracket === "carp"
      ? [`To je zlato a ${prize} k tomu!`, `Stříbro je vaše a s ním ${prize}, posílám na účet.`]
      : [`Mísa bramborového salátu je vaše a s ní ${prize}, posílám na účet.`, `Na mísu salátu to těsně nevyšlo, ale ${prize} je vašich, posílám na účet. ${thanks}`],
  };
  const next = knockout[m.stage]?.[m.winner_team_id === mine ? 0 : 1];
  const evening = m.stage === "group" && turnOf(m) === 2 ? "Pro dnešek máte odehráno. Kam půjdou kluci večer, nastavíte na stránce turnaje." : "";
  return [`${verdict} ${own}:${other}${pens}, soupeř ${opponent}.`, next ?? evening].filter(Boolean).join(" ");
}

const playsOn = (matches: CarpMatchRow[], teamId: string, day: string) => matches.some((m) => m.play_day === day && (m.home_team_id === teamId || m.away_team_id === teamId));

/** Ráno: co s nohama udělala noc. */
async function runMorning(db: D1Database, carp: CarpRow, now: Date): Promise<void> {
  const day = pragueDay(now);
  if (day === carp.first_day || ![...playDays(carp.first_day), restDay(carp.first_day)].includes(day) || now.toISOString() < pragueIso(day, MORNING_HOUR)) return;
  const matches = await loadCarpMatches(db, carp.id);
  for (const entry of await loadEntrants(db, carp.id)) await nightOf(db, carp, entry, day, playsOn(matches, entry.team_id, addDays(day, -1)));
}

/** Večer předem: příhoda na zítřek. Na Silvestra se nehraje, tu dostanou ti, kdo mají 1. ledna semifinále. */
async function sendIncidents(db: D1Database, carp: CarpRow, now: Date): Promise<void> {
  const today = pragueDay(now);
  const day = addDays(today, 1);
  const days = playDays(carp.first_day);
  const rest = restDay(carp.first_day);
  if ((!days.includes(day) && day !== rest) || now.toISOString() < pragueIso(today, EVENING_HOUR)) return;
  const matches = await loadCarpMatches(db, carp.id);
  for (const entry of await loadEntrants(db, carp.id)) {
    if (!playsOn(matches, entry.team_id, day === rest ? addDays(day, 1) : day)) continue;
    await createIncident(db, carp, entry, day, days.indexOf(day))
      .catch((e) => logger.error({ module: M, teamId: entry.team_id }, "příhoda turnaje", e));
  }
}

/**
 * Příprava na nejbližší výkop: AI trenéři vyberou taktiku a skauti hned hlásí, co soupeř zahraje.
 * Na polední zápas se chystá večer předem, na večerní hned po poledním, kdy je znát soupeř z pavouka.
 */
async function prepareNextKickoff(env: CarpEnv, carp: CarpRow, now: Date): Promise<void> {
  const iso = now.toISOString();
  const waiting = (await loadCarpMatches(env.DB, carp.id)).filter((m) => m.status !== "done");
  const next = waiting[0];
  if (!next || next.kickoff_at <= iso) return;
  if (turnOf(next) === 1 && iso < pragueIso(addDays(next.play_day, -1), EVENING_HOUR)) return;
  const matches = waiting.filter((m) => m.kickoff_at === next.kickoff_at);
  await planAiMatches(env, carp, await loadEntrants(env.DB, carp.id), matches);
  await briefOpponents(env.DB, carp, matches, pragueDay(now));
}

/** Kdy má tick běžet příště: nejbližší termín, který teprve přijde. */
async function nextMoment(db: D1Database, carp: CarpRow, now: Date): Promise<string | null> {
  const iso = now.toISOString();
  const times: string[] = [];
  if (carp.status === "planned") times.push(carp.invite_at);
  if (carp.status === "registration") times.push(carp.deadline_at);
  if (carp.status === "groups" || carp.status === "knockout") {
    for (const m of await loadCarpMatches(db, carp.id)) if (m.status !== "done") times.push(m.kickoff_at);
    const open = await db.prepare("SELECT MIN(answer_until) AS at FROM golden_carp_incidents WHERE carp_id = ? AND choice IS NULL").bind(carp.id).first<{ at: string | null }>();
    if (open?.at) times.push(open.at);
    const today = pragueDay(now);
    times.push(pragueIso(today, MORNING_HOUR), pragueIso(today, EVENING_HOUR), pragueIso(addDays(today, 1), MORNING_HOUR));
  }
  return times.filter((t) => t > iso).sort()[0] ?? null;
}

/** Hodinový cron: pošle první zprávu řetězu. Bez fronty (lokálně) proběhne krok rovnou. */
export async function startCarpChain(env: CarpEnv, at?: Date, chainMs: number = CHAIN_MS): Promise<void> {
  const now = at ?? await carpNow(env);
  const until = new Date(now.getTime() + chainMs).toISOString();
  if (env.MATCH_QUEUE) await env.MATCH_QUEUE.send({ kind: "golden_carp", until, enqueuedAt: now.toISOString() });
  else await tickCarp(env, now);
}

/**
 * Záloha z hlídače kola (každých deset minut večer): kdyby Cloudflare řetěz utnul, naváže krátký.
 * Bez rozehraného turnaje se do fronty nic neposílá.
 */
export async function backUpCarpChain(env: CarpEnv, now?: Date): Promise<void> {
  const carp = await latestCarp(env.DB);
  if (carp && ["registration", "drawing", "groups", "knockout"].includes(carp.status)) await startCarpChain(env, now, BACKUP_CHAIN_MS);
}

/** Zpráva z fronty: krok a případně další zpráva přesně na příští termín. */
export async function runCarpMessage(env: CarpEnv, until: string, now?: Date): Promise<CarpTick> {
  const result = await tickCarp(env, now ?? await carpNow(env));
  if (result.nextAt && result.nextAt <= until && env.MATCH_QUEUE) {
    // O vteřinu později, ať zaokrouhlení nepustí krok těsně před termínem naprázdno.
    const delaySeconds = Math.max(1, Math.ceil((Date.parse(result.nextAt) - (await carpNow(env)).getTime()) / 1000) + 1);
    await env.MATCH_QUEUE.send({ kind: "golden_carp", until, enqueuedAt: new Date().toISOString() }, { delaySeconds });
  }
  return result;
}

/** Odpověď trenéra správci haly v Telefonu: přihláška, příhoda, půjčení bot nebo kapr. */
export async function handleCaretakerReply(db: D1Database, convId: string, teamId: string, text: string, optionId: string | null, now: Date): Promise<void> {
  const entry = await db.prepare("SELECT carp_id, team_id, conv_id, status FROM golden_carp_entries WHERE conv_id = ? AND team_id = ?")
    .bind(convId, teamId).first<{ carp_id: string; team_id: string; conv_id: string; status: string }>();
  const carp = entry && await db.prepare("SELECT * FROM golden_carps WHERE id = ?").bind(entry.carp_id).first<CarpRow>();
  if (!entry || !carp) return;
  const reply = (body: string, options?: Array<{ id: string; label: string; text: string }>) => sendCaretakerMessage(db, convId, body, options ? { type: "golden_carp", carpId: carp.id, options } : undefined);
  const optionsOf = (row: { id: string; kind: keyof typeof INCIDENTS }) => INCIDENTS[row.kind].options.map((o) => ({ id: `inc:${row.id}:${o.id}`, label: o.label, text: o.label }));

  const [kind, id, choice] = optionId?.split(":") ?? [];
  if (kind === "lend") {
    const row = await loadIncident(db, id);
    return reply(row ? await answerLending(db, row, teamId, choice === "yes", now) : "Tohle už je vyřízené.");
  }
  if (kind === "inc") {
    const row = await loadIncident(db, id);
    if (!row || row.team_id !== teamId) return reply("Tohle už je vyřízené.");
    if (now.toISOString() >= row.answer_until && !row.choice) return reply("Už je pozdě, rozhodl to za vás kapitán.");
    const said = await decideIncident(db, carp, row, choice, "coach", now);
    return reply(said ?? "O tom už je rozhodnuto.", said?.endsWith("?") ? optionsOf(row) : undefined);
  }
  if (kind === "fate") {
    const said = await decideFate(db, carp, teamId, id);
    return reply(said, said === "Co s ním tedy bude?" ? FATE_OPTIONS : undefined);
  }
  if (carp.status === "planned" || carp.status === "registration") {
    if (now.toISOString() >= carp.deadline_at) return reply("Přihlášky jsou uzavřené, právě losuju.");
    return answerInvitation(db, carp, entry, text, optionId);
  }
  if (carp.status === "finished" && carp.winner_team_id === teamId) {
    if (!carp.carp_fate) return reply("Nejdřív mi řekněte, co s kaprem bude.", FATE_OPTIONS);
    if (carp.carp_fate === "bathtub" && !carp.mascot_name) return reply(await nameCarp(db, carp, text));
  }
  const open = await openIncident(db, carp.id, teamId, now);
  if (open) return reply("Potřebuju od vás jasnou odpověď, vyberte jednu možnost.", optionsOf(open));
  if (carp.status === "finished" || carp.status === "cancelled") return reply("Letošní turnaj je za námi. Díky a zase za rok!");
  return reply(entry.status === "registered" ? "Rozumím. Soupisku, styl hry a večer po zápasech nastavíte na stránce turnaje." : "Přihlášky jsou uzavřené, letos se hraje bez vás. Za rok se ozvu zase.");
}
