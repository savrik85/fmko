/**
 * Zpracování JEDNOHO herního dne JEDNOHO týmu.
 *
 * Vytaženo z daily-tick.ts, kde to byla smyčka přes VŠECHNY týmy v databázi
 * (včetně AI) v jedné invokaci. Škálovalo to s počtem týmů, ne lig, takže to
 * narazilo na limit workeru dřív než zápasový tick.
 *
 * Volají to dvě cesty:
 *   1. daily tick v režimu "loop" — inline smyčka jako dosud
 *   2. konzumer fronty v režimu "queue" — jedna liga na invokaci
 *
 * IDEMPOTENCE: pondělní finance, trénink ani kabina nemají vlastní pojistku proti
 * dvojímu zaúčtování. V jedné invokaci to řešil KV guard celého ticku; ve frontě
 * (doručení "aspoň jednou") ho musí nahradit nárok per tým a den — tabulka
 * team_day_log s PRIMARY KEY (team_id, game_date).
 */

import { pushEnvOf, type OptionalPushKeys } from "../community/phone-push";
import { brokenCzech } from "../messaging/foreign-speech";
import { MATCH_DAY_ANNOUNCEMENTS, newExcusesLabel } from "../messaging/system-notices";
import { seedFromString } from "../lib/seed";
import type { Bindings } from "../index";
import { createRng } from "../generators/rng";
import { isTeamInWaitingLeague } from "../league/waiting-league";
import { logger } from "../lib/logger";
import { u21LineupSentence, type U21Match } from "../services/u21-lineup";
import { currentSeasonSql } from "../lib/season";
import { parseTrainingPlan, type DailyTickEvent } from "./daily-tick";

export type TeamDayStatus = "done" | "skipped";

export interface TeamDayResult {
  status: TeamDayStatus;
  teamId: string;
  events: DailyTickEvent[];
}

export interface TeamDayOpts {
  /**
   * Zapnout nárok na (tým, den) přes team_day_log. Ve frontovém režimu POVINNÉ.
   * V režimu "loop" se nechává vypnutý — tam chrání KV guard celého ticku a
   * zápis navíc by jen zbytečně zatěžoval D1.
   */
  claim?: boolean;
}

/**
 * Atomicky si nárokuje zpracování (tým, den). Vrací false, když už den někdo zpracoval.
 * INSERT OR IGNORE + kontrola changes je stejný princip jako lock kola v league-round.ts.
 */
export async function claimTeamDay(db: D1Database, teamId: string, gameDate: string): Promise<boolean> {
  const res = await db
    .prepare(
      "INSERT OR IGNORE INTO team_day_log (team_id, game_date, processed_at) VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%SZ','now'))",
    )
    .bind(teamId, gameDate)
    .run()
    .catch((e) => {
      logger.error({ module: "team-day", teamId }, "nárok na den selhal", e);
      return null;
    });
  // Při chybě zápisu radši NEZPRACOVAT než riskovat dvojité finance.
  if (!res) return false;
  return res.meta.changes > 0;
}

/**
 * Hraje tým v daný herní den (YYYY-MM-DD) zápas? Stejná pravidla jako `matchDayTeams`
 * v daily-tick.ts: liga a přátelák žijí v matches, pohár v cup_matches přes cup_teams.
 */
export async function teamPlaysOnDay(db: D1Database, teamId: string, day: string): Promise<boolean> {
  const row = await db.prepare(
    `SELECT 1 AS ok FROM matches m
       LEFT JOIN season_calendar sc ON sc.id = m.calendar_id
      WHERE (m.home_team_id = ? OR m.away_team_id = ?)
        AND substr(COALESCE(sc.scheduled_at, m.created_at), 1, 10) = ?
     UNION ALL
     SELECT 1 FROM cup_matches cm
       JOIN cup_teams ct ON ct.id IN (cm.home_cup_team_id, cm.away_cup_team_id)
      WHERE ct.team_id = ? AND substr(cm.scheduled_at, 1, 10) = ?
     LIMIT 1`,
  ).bind(teamId, teamId, day, teamId, day).first<{ ok: number }>()
    // Při chybě se platí jako dřív: neplatit za proběhlý trénink by bylo horší než zaplatit za odpadlý
    .catch((e) => { logger.warn({ module: "team-day", teamId }, "zápas v den tréninku", e); return null; });
  return !!row;
}

export type TrainingCostOutcome = "charged" | "no_training" | "match_day" | "waiting_league";

/**
 * Náklad na trénink za herní den `gameDate`. Platí se jen za trénink, který proběhl: stejné dny
 * jako v daily-tick.ts (týdenní plán má přednost před vlastními dny a ty před výchozím rozpisem)
 * a ne v den zápasu, kdy trénink odpadá. Dřív se v zápasový den platilo, i když se netrénovalo.
 * O víkendu se trénuje zdarma (náklad se počítá jen v pondělí až pátek), to se nemění.
 */
export async function chargeTrainingCost(db: D1Database, team: Record<string, unknown>, gameDate: string): Promise<TrainingCostOutcome> {
  const teamId = team.id as string;
  const dayOfWeek = new Date(gameDate).getUTCDay();
  const costPlan = parseTrainingPlan(team.training_plan as string | null, teamId);
  // AI klub bez nastaveného typu trénuje výchozí kondici (daily-tick), takže za ni i platí.
  const { teamTrainingType } = await import("./training");
  const costTrainingType = teamTrainingType(team.training_type as string | null, team.user_id as string | null);
  if (!(costTrainingType || costPlan) || dayOfWeek < 1 || dayOfWeek > 5) return "no_training";
  const sessions = (team.training_sessions as number) ?? 2;
  const trainingDayMap: Record<number, number[]> = {
    1: [2], 2: [2, 4], 3: [1, 3, 5], 4: [1, 2, 4, 5], 5: [1, 2, 3, 4, 5],
  };
  let customDays: number[] | null = null;
  if (team.training_days) {
    try {
      const parsed = JSON.parse(team.training_days as string);
      if (Array.isArray(parsed) && parsed.every((d) => typeof d === "number" && d >= 0 && d <= 6)) {
        customDays = parsed;
      }
    } catch (e) { logger.warn({ module: "daily-tick", teamId }, "parse training_days for cost", e); }
  }
  // Dny z týdenního plánu mají přednost — stejné pořadí jako u samotného tréninku,
  // jinak by se náklad strhl v den, kdy se netrénovalo (nebo naopak chyběl).
  const planDaysForCost = costPlan ? Object.keys(costPlan).map(Number).filter((d) => d >= 0 && d <= 6) : [];
  const trainingDays = planDaysForCost.length > 0
    ? planDaysForCost
    : (customDays && customDays.length > 0) ? customDays : (trainingDayMap[sessions] ?? trainingDayMap[2]);
  if (!trainingDays.includes(dayOfWeek)) return "no_training";
  // V den zápasu trénink odpadá (daily-tick.ts „Zápasový den, trénink odpadá“), tak se ani neplatí
  if (await teamPlaysOnDay(db, teamId, gameDate.slice(0, 10))) return "match_day";
  // Zavřená čekající liga nemá příjmy ze zápasů, tak ani neplatí (league/waiting-league.ts).
  if (await isTeamInWaitingLeague(db, teamId)) return "waiting_league";
  const { processTrainingCost } = await import("./finance-processor");
  await processTrainingCost(db, teamId, gameDate, (team.village_size as string) ?? "village");
  return "charged";
}

/**
 * Oznámení den před ligovým zápasem. Trenér má otevřené áčko, takže zápas U21 se hlásí jemu
 * pod áčkem, bez pushe a bez výzvy k sestavě: tu U21 skládá hra, trenér v ní jen určí, kdo musí
 * hrát, a dozví se, jestli nastoupí. Dřív šlo „Nastav sestavu“ pod id týmu U21, kam se nikdo
 * nepodívá (na produ 1 020 oznámení, přečtené žádné).
 */
export async function remindNextMatch(
  env: { DB: D1Database } & OptionalPushKeys, team: Record<string, unknown>, opponentName: string, match: U21Match,
): Promise<void> {
  const { createNotification } = await import("../community/notifications");
  if (team.team_type === "u21") {
    const club = await env.DB.prepare("SELECT parent_team_id FROM teams WHERE id = ?").bind(team.id).first<{ parent_team_id: string | null }>();
    if (!club?.parent_team_id) return;
    await createNotification(env.DB, club.parent_team_id, "match_reminder", "Zítra hraje U21",
      `Zápas proti ${opponentName}. ${await u21LineupSentence(env.DB, team.id as string, match)}`, "/u21");
    return;
  }
  await createNotification(env.DB, team.id as string, "match_reminder", "Zítra hrajeme! Nastav sestavu", `Zápas proti ${opponentName}`, "/zapas",
    pushEnvOf(env.DB, env));
}

/** Zpracuje jeden herní den jednoho týmu. */
export async function processTeamDay(
  env: Bindings,
  team: Record<string, unknown>,
  globalGameDate: string | null,
  opts: TeamDayOpts = {},
): Promise<TeamDayResult> {
  const events: DailyTickEvent[] = [];
  const teamId = team.id as string;
  let gameDate = team.game_date as string | null;
  // If game_date is NULL, sync from another team in the same league
  if (!gameDate && team.league_id) {
    const peer = await env.DB.prepare("SELECT game_date FROM teams WHERE league_id = ? AND game_date IS NOT NULL LIMIT 1")
      .bind(team.league_id).first<{ game_date: string }>().catch((e) => { logger.warn({ module: "daily-tick" }, "sync game_date peer lookup", e); return null; });
    if (peer?.game_date) {
      gameDate = peer.game_date;
      await env.DB.prepare("UPDATE teams SET game_date = ? WHERE id = ?").bind(gameDate, teamId).run().catch((e) => logger.warn({ module: "daily-tick" }, "sync game_date update", e));
      logger.info({ module: "daily-tick" }, `synced game_date for team ${teamId} from league peer`);
    }
  }
  if (globalGameDate) {
    // ── Nárok na zpracování dne ──
    // Bez tohohle by duplicitně doručená zpráva z fronty zaúčtovala pondělní finance,
    // trénink i kabinu DVAKRÁT (processWeeklyFinances žádnou vlastní pojistku nemá).
    // KV guard v executeDailyTick chrání jen celý tick v jedné invokaci — jakmile se
    // práce rozdělí do fronty, musí mít pojistku každý tým zvlášť.
    if (opts.claim) {
      const claimed = await claimTeamDay(env.DB, teamId, globalGameDate);
      if (!claimed) {
        logger.info({ module: "team-day", teamId }, `den ${globalGameDate} už je zpracovaný, přeskakuji`);
        return { status: "skipped", teamId, events };
      }
    }

    // Datum je nastaveno globálně výše (reálný den + offset). Tady jen odvodíme hodnoty pro navazující per-tým logiku.
    const gd = new Date(globalGameDate);
    const newDayOfWeek = gd.getUTCDay();
    const newGameDate = globalGameDate;
    gameDate = globalGameDate;

    events.push({ type: "day", description: `Herní den: ${gd.toLocaleDateString("cs", { weekday: "long", day: "numeric", month: "numeric" })}` });

    // ── Day-before attendance messages (AFTER advancing date) ──
    // newGameDate = today. Check if TOMORROW (newGameDate+1) has a match.
    // This way the conversation is visible when user sees "zítra" in the header.
    if (team.user_id !== "ai") {
      try {
        const tomorrow = new Date(newGameDate);
        tomorrow.setDate(tomorrow.getDate() + 1);
        const checkDayStart = new Date(tomorrow); checkDayStart.setUTCHours(0, 0, 0, 0);
        const checkDayEnd = new Date(tomorrow); checkDayEnd.setUTCHours(23, 59, 59, 999);
        const lid = team.league_id as string | null;
        if (lid) {
          const tomorrowMatch = await env.DB.prepare(
            "SELECT id, scheduled_at FROM season_calendar WHERE league_id = ? AND scheduled_at BETWEEN ? AND ? AND status = 'scheduled'"
          ).bind(lid, checkDayStart.toISOString(), checkDayEnd.toISOString()).first<{ id: string; scheduled_at: string }>().catch((e) => { logger.warn({ module: "daily-tick" }, "tomorrow match lookup", e); return null; });
          if (tomorrowMatch) {
            const alreadySent = await env.DB.prepare(
              "SELECT id FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE team_id = ? AND type = 'squad_group') AND metadata LIKE ?"
            ).bind(teamId, `%${tomorrowMatch.id}%`).first().catch((e) => { logger.warn({ module: "daily-tick" }, "tomorrow match alreadySent check", e); return null; });
            if (!alreadySent) {
              const { absenceSeedForMatch } = await import("../lib/seed");
              const { generateAbsences } = await import("../events/absence");
              const { dayBeforeSquadReplies, matchCallText, recentSquadLines } = await import("../messaging/message-generator");
              const matchRow = await env.DB.prepare(
                "SELECT m.home_team_id, m.away_team_id, t1.name as home_name, t2.name as away_name FROM matches m JOIN teams t1 ON m.home_team_id = t1.id JOIN teams t2 ON m.away_team_id = t2.id WHERE m.calendar_id = ? AND (m.home_team_id = ? OR m.away_team_id = ?) LIMIT 1"
              ).bind(tomorrowMatch.id, teamId, teamId).first<Record<string, unknown>>().catch((e) => { logger.warn({ module: "daily-tick" }, "tomorrow match row", e); return null; });
              const opponentName = matchRow ? (matchRow.home_team_id === teamId ? matchRow.away_name : matchRow.home_name) as string : "Soupeř";
              // Vynech zraněné a suspendované — ti nedostanou absence SMS (mají vlastní kanál)
              const squadRows = await env.DB.prepare(
                `SELECT p.id, p.team_id, p.first_name, p.last_name, p.nationality, p.age, p.personality, p.life_context, p.physical, p.commute_km, p.is_celebrity, p.coach_relationship
                   FROM players p
                   LEFT JOIN injuries i ON p.id = i.player_id AND i.days_remaining > 0
                   WHERE p.team_id = ? AND (p.status IS NULL OR p.status = 'active')
                     AND i.player_id IS NULL AND (p.suspended_matches IS NULL OR p.suspended_matches = 0)
                   ORDER BY p.overall_rating DESC`
              ).bind(teamId).all();
              // Incidenty (spec 17a): vlivy do losu, výslech, soud a vyřazení až po losu.
              const { nactiIncidentniKontext, pridejIncidentniAbsence } = await import("../incidents/absence-hracu");
              const incKontext = await nactiIncidentniKontext(env.DB, teamId, tomorrowMatch.scheduled_at);
              const absRng = createRng(absenceSeedForMatch({ matchKey: tomorrowMatch.id, teamId, phase: "day_before" }));
              const { hracProAbsenci } = await import("../events/absence");
              const absSquad = squadRows.results.map((r) => hracProAbsenci(r, incKontext.druhy.get(r.id as string)));
              const teamDistrict = (team.village_district as string | null) ?? undefined;
              const { kontextDojizdeni } = await import("../events/match-absences");
              const { resolveRoundWeather } = await import("./season-weather");
              const { commuteMod, maDodavku, isAway } = await kontextDojizdeni(env.DB, teamId, tomorrowMatch.id as string);
              const dayBeforeAbsences = pridejIncidentniAbsence(
                generateAbsences(absRng as any, absSquad, {
                  timing: "day_before", district: teamDistrict,
                  commuteMod, maDodavku, isAway,
                  ...await resolveRoundWeather(env.DB, tomorrowMatch.id as string),
                }),
                squadRows.results.map((r) => r.id as string), incKontext.absence, "day_before",
              );
              const absentIds = new Set(dayBeforeAbsences.map((a) => squadRows.results[a.playerIndex]?.id as string));
              // Co hráč trenérovi předem slíbil v SMS (messaging/attendance-pledge.ts): „nemůžu“ ho omluví,
              // „přijdu“ ho z losu vrátí. Omluvu kvůli incidentu (výslech, soud) slib nepřebije.
              const { matchPledgeOverrides } = await import("../messaging/attendance-pledge");
              const pledged = matchPledgeOverrides(
                squadRows.results.map((r) => ({ id: r.id as string, life_context: r.life_context })),
                new Map(dayBeforeAbsences.map((a) => [squadRows.results[a.playerIndex]?.id as string, a])),
                tomorrowMatch.id as string,
                teamId,
              );
              for (const pid of pledged.skip.keys()) absentIds.add(pid);
              for (const pid of pledged.attend) absentIds.delete(pid);
              const pledgeTexts = pledged.skip;
              const matchConvId = crypto.randomUUID();
              await env.DB.prepare(
                "INSERT INTO conversations (id, team_id, type, title, pinned, unread_count, last_message_at, created_at) VALUES (?, ?, 'squad_group', ?, 0, 0, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))"
              ).bind(matchConvId, teamId, `⚽ vs ${opponentName}`).run().catch((e) => logger.warn({ module: "daily-tick" }, "create match conversation", e));
              const totalSquad = squadRows.results.length;
              await env.DB.prepare("INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, metadata, sent_at) VALUES (?, ?, 'user', ?, 'Trenér', ?, ?, datetime('now', '+' || ? || ' seconds'))")
                .bind(crypto.randomUUID(), matchConvId, teamId, matchCallText(opponentName, tomorrowMatch.id as string), JSON.stringify({ type: "match_announce", calendarId: tomorrowMatch.id }), 0)
                .run().catch((e) => logger.warn({ module: "daily-tick" }, "match announce msg", e));
              let msgCount = 1;
              // Věty v kabině: dva hráči nenapíšou doslova totéž, ani dvě omluvenky (E2E 22. 11., final3).
              // Los textů je stejný jako dřív, kdo je omluvený, rozhodlo `generateAbsences` výš.
              const attendees = squadRows.results.map((row) => {
                const pid = row.id as string;
                const available = !absentIds.has(pid);
                const absence = available ? undefined : dayBeforeAbsences.find((a) => squadRows.results[a.playerIndex]?.id === pid);
                const lc = (() => {
                  try { return JSON.parse(row.life_context as string) as { condition?: number }; } catch (e) {
                    logger.warn({ module: "daily-tick" }, `life_context hráče ${pid}`, e);
                    return {} as { condition?: number };
                  }
                })();
                return { pid, row, available, name: `${row.first_name} ${row.last_name}`, condition: lc.condition ?? 100, ownText: pledgeTexts.get(pid) ?? absence?.smsText };
              });
              const replies = dayBeforeSquadReplies(attendees, absRng as any, await recentSquadLines(env.DB, teamId, matchConvId));
              for (const [i, a] of attendees.entries()) {
                await env.DB.prepare(
                  "INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, metadata, sent_at) VALUES (?, ?, 'player', ?, ?, ?, ?, datetime('now', '+' || ? || ' seconds'))"
                ).bind(crypto.randomUUID(), matchConvId, a.pid, a.name,
                  brokenCzech(replies[i].text, a.row.nationality as string | null, `${a.pid}|${tomorrowMatch.id}`),
                  JSON.stringify({ type: "attendance", response: a.available ? "yes" : "no", ...(replies[i].late ? { late: true } : {}), timing: "day_before", calendarId: tomorrowMatch.id }), msgCount * 10,
                ).run().catch((e) => logger.warn({ module: "daily-tick" }, "day_before attendance msg", e));
                msgCount++;
              }
              await env.DB.prepare("UPDATE conversations SET unread_count = ?, last_message_text = ?, last_message_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?")
                .bind(msgCount, `📋 ${absentIds.size} omluvených z ${squadRows.results.length}`, matchConvId).run().catch((e) => logger.warn({ module: "daily-tick" }, "day_before conversation update", e));
              logger.info({ module: "daily-tick", teamId }, `day_before attendance: ${msgCount} msgs → ⚽ vs ${opponentName}`);
              // Vedoucí mužstva obvolá omluvené. Komu dal volno trenér, toho nechá být.
              try {
                const { callExcusedPlayers, excusedFromAbsences } = await import("../staff/team-manager");
                const { lifeOf, matchPledgeIntent } = await import("../messaging/attendance-pledge");
                const coachRest = squadRows.results.filter((r) => matchPledgeIntent(lifeOf(r.life_context).matchPledge, tomorrowMatch.id, teamId) === "skip");
                await callExcusedPlayers(env.DB, {
                  teamId, calendarId: tomorrowMatch.id, convId: matchConvId, phase: "day_before",
                  excused: excusedFromAbsences(squadRows.results, dayBeforeAbsences, new Set([...pledged.attend, ...coachRest.map((r) => r.id as string)])),
                  coachRest: coachRest.map((r) => `${r.first_name} ${r.last_name}`), startSecond: msgCount * 10, squadSize: totalSquad,
                });
              } catch (e) { logger.error({ module: "daily-tick", teamId }, "vedoucí mužstva den předem", e); }
              // Hráč se slíbeným místem v sestavě se den před zápasem ozve.
              const { remindMinutesPromises } = await import("../transfers/promises");
              await remindMinutesPromises(env.DB, teamId, String(tomorrowMatch.id))
                .catch((e) => logger.warn({ module: "daily-tick", teamId }, "připomínka slibu sestavy", e));
              // Totéž u slibu napsaného v SMS (messaging/coach-commitments.ts).
              const { remindCoachCommitments } = await import("../messaging/coach-commitments");
              await remindCoachCommitments(env.DB, teamId, String(tomorrowMatch.id))
                .catch((e) => logger.warn({ module: "daily-tick", teamId }, "připomínka slibu z SMS", e));
              // Hostující hráč s podmínkou hraní, které hrozí porušení: varování trenérovi.
              const { warnLoanBorrowersBeforeMatch } = await import("../transfers/loan-agreements");
              await warnLoanBorrowersBeforeMatch(env.DB, teamId, String(tomorrowMatch.id))
                .catch((e) => logger.warn({ module: "daily-tick", teamId }, "varování k podmínce hostování", e));
              await remindNextMatch(env, team, opponentName, { calendarId: tomorrowMatch.id, scheduledAt: tomorrowMatch.scheduled_at, gameDate: newGameDate })
                .catch((e) => logger.warn({ module: "daily-tick" }, "match_reminder notification", e));
            }
          }
        }
      } catch (e) { logger.warn({ module: "daily-tick" }, "day_before attendance failed", e); }

      // ── Pohár zítra: stejná připomínka jako u ligy (dřív žádná, pohár se hraje v poledne) ──
      try {
        const tomorrowDay = new Date(newGameDate);
        tomorrowDay.setDate(tomorrowDay.getDate() + 1);
        const cupTomorrow = await env.DB.prepare(
          `SELECT cm.round, cc.total_rounds, CASE WHEN hc.team_id = ?1 THEN ac.name ELSE hc.name END AS opponent
             FROM cup_matches cm
             JOIN cup_competitions cc ON cc.id = cm.cup_id AND cc.status = 'active'
             JOIN cup_teams hc ON hc.id = cm.home_cup_team_id
             JOIN cup_teams ac ON ac.id = cm.away_cup_team_id
            WHERE cm.status = 'scheduled' AND substr(cm.scheduled_at, 1, 10) = ?2 AND (hc.team_id = ?1 OR ac.team_id = ?1)
            LIMIT 1`,
        ).bind(teamId, tomorrowDay.toISOString().slice(0, 10)).first<{ round: number; total_rounds: number; opponent: string }>();
        if (cupTomorrow) {
          const { roundName } = await import("../cup/cup");
          const { createNotification } = await import("../community/notifications");
          await createNotification(env.DB, teamId, "match_reminder", "Zítra hrajeme pohár! Nastav sestavu",
            `${roundName(cupTomorrow.round, cupTomorrow.total_rounds)} proti ${cupTomorrow.opponent}, výkop ve 12:00.`, "/zapas",
            { VAPID_PUBLIC_KEY: env.VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY: env.VAPID_PRIVATE_KEY, VAPID_SUBJECT: env.VAPID_SUBJECT, DB: env.DB },
          );
        }
      } catch (e) { logger.warn({ module: "daily-tick", teamId }, "připomínka poháru", e); }

      // ── Interview před zápasem: 2 dny dopředu, a den předem druhý pokus ──
      // Každý lidský tým si rozhovor vytváří ve svém ticku sám (forceTeamId). Dřív se volal
      // round-robin, takže tým, u kterého selhal model, blokoval celou ligu, a kolo, kterému
      // vypadl jediný pokus 2 dny předem, zůstalo bez rozhovorů (incident 2026-11-05).
      const interviewLeagueId = team.league_id as string | null;
      if (interviewLeagueId && team.user_id !== "ai") {
        const { tryCreateInterviewRequest } = await import("../news/interview-generator");
        for (const daysAhead of [2, 1]) {
          try {
            const day = new Date(newGameDate);
            day.setDate(day.getDate() + daysAhead);
            const ds = new Date(day); ds.setUTCHours(0, 0, 0, 0);
            const de = new Date(day); de.setUTCHours(23, 59, 59, 999);
            // Pozor: pro tutéž ligu můžou existovat 2 řádky se stejným scheduled_at —
            // aktuální sezóna + osiřelý pozůstatek z minulé sezóny (bez navázaného zápasu).
            // Bereme jen řádek s reálným zápasem (EXISTS) a preferujeme nejnovější sezónu.
            const cal = await env.DB.prepare(
              "SELECT sc.id, sc.game_week FROM season_calendar sc WHERE sc.league_id = ? AND sc.scheduled_at BETWEEN ? AND ? AND sc.status = 'scheduled' AND EXISTS (SELECT 1 FROM matches m WHERE m.calendar_id = sc.id) ORDER BY sc.season_number DESC LIMIT 1"
            ).bind(interviewLeagueId, ds.toISOString(), de.toISOString()).first<{ id: string; game_week: number }>()
              .catch((e) => { logger.warn({ module: "daily-tick", teamId }, `interview cal lookup +${daysAhead}`, e); return null; });
            if (!cal) continue;
            // Už má rozhovor (z prvního pokusu)? tryCreate to pozná sám (NOT EXISTS), nic nezdvojí
            await tryCreateInterviewRequest(env.DB, (env as any).GEMINI_API_KEY, {
              leagueId: interviewLeagueId, calendarId: cal.id, gameWeek: cal.game_week, forceTeamId: teamId,
            });
          } catch (e) { logger.error({ module: "daily-tick", teamId }, `interview creation failed (+${daysAhead} dny)`, e); }
        }
      }

      // ── Retry pozápasového článku ──
      // Vlastní větev, protože pozápasový rozhovor má jiný prompt i jiný typ článku.
      // Efekty už jsou zaúčtované z answer endpointu, tady dopisujeme jen text.
      try {
        const pm = await env.DB.prepare(
          `SELECT id, answers, answer_tones, questions, context, league_id, game_week, referee_id, match_calendar_id
           FROM coach_interviews
           WHERE team_id = ? AND kind = 'post_match' AND status = 'answered' AND article_news_id IS NULL
           ORDER BY created_at DESC LIMIT 1`
        ).bind(teamId).first<{ id: string; answers: string; answer_tones: string | null; questions: string; context: string | null; league_id: string; game_week: number; referee_id: string | null; match_calendar_id: string | null }>()
          .catch((e) => { logger.warn({ module: "daily-tick" }, "post-match článek retry lookup", e); return null; });

        const apiKeyPm = (env as { GEMINI_API_KEY?: string }).GEMINI_API_KEY;
        if (pm?.answers && pm.context && apiKeyPm) {
          const answers: string[] = JSON.parse(pm.answers);
          const questions: string[] = JSON.parse(pm.questions);
          const ctx = JSON.parse(pm.context);
          const { parseStoredTones } = await import("../news/answer-tone");
          const tonesPm = parseStoredTones(pm.answer_tones, answers.length);
          const { generatePostMatchArticle } = await import("../news/post-match-interview");
          const { journalistForInterview, pokynyProRedaktora, sentimentKeKlubu } = await import("../news/journalists");
          const red = await journalistForInterview(env.DB, pm.league_id, teamId, pm.match_calendar_id, "post_match")
            .catch((e) => { logger.warn({ module: "daily-tick" }, "redaktor pro retry", e); return null; });
          const sent = red ? await sentimentKeKlubu(env.DB, red.id, teamId) : 0;
          const art = await generatePostMatchArticle(apiKeyPm, ctx, questions, answers,
            red ? pokynyProRedaktora(red, sent) : "", tonesPm);
          if (art) {
            const mgr = await env.DB.prepare(
              "SELECT m.name AS manager_name, m.avatar AS manager_avatar, t.name AS team_name FROM managers m JOIN teams t ON t.id = m.team_id WHERE m.team_id = ?"
            ).bind(teamId).first<{ manager_name: string; manager_avatar: string | null; team_name: string }>();
            const nid = crypto.randomUUID();
            // Vztah redaktora se musí posunout i tady. Bez toho by měl tentýž
            // rozhovor jiné důsledky podle toho, jestli článek vyšel hned,
            // nebo až při retry.
            let vztahPM: { popis: string; sentiment: number; dopad?: string } | undefined;
            if (red && art.vztahRedaktor && art.vztahRedaktor.posun !== 0) {
              try {
                const { posunSentiment, popisVztahu, dopadTisku } = await import("../news/journalists");
                const novy = await posunSentiment(env.DB, red.id, teamId,
                  art.vztahRedaktor.posun, art.vztahRedaktor.duvod);
                const dopad = await dopadTisku(env.DB, teamId, novy, `press-${nid}`);
                vztahPM = { popis: `${red.first_name} ${red.last_name}: ${popisVztahu(novy)}`, sentiment: novy, dopad: dopad?.popis };
              } catch (e) { logger.warn({ module: "daily-tick" }, "vztah redaktora při retry", e); }
            }
            await env.DB.prepare(
              "INSERT INTO news (id, league_id, team_id, type, headline, body, game_week, journalist_id, created_at) VALUES (?, ?, ?, 'post_match_interview', ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ','now'))"
            ).bind(nid, pm.league_id, teamId, art.headline, JSON.stringify({
              managerName: mgr?.manager_name ?? "", teamName: mgr?.team_name ?? "",
              managerAvatar: (() => { try { return mgr?.manager_avatar ? JSON.parse(mgr.manager_avatar) : null; } catch { return null; } })(),
              article: art.article,
              qa: questions.map((q, i) => ({ q, a: answers[i] ?? "", tone: tonesPm[i] })),
              vztah: vztahPM,
              teamId,
              refereeName: ctx.refereeName ?? null,
              refereeId: pm.referee_id ?? null,
              incidentText: ctx.incident?.text ?? null,
            }), pm.game_week, red?.id ?? null).run();
            await env.DB.prepare("UPDATE coach_interviews SET article_news_id = ? WHERE id = ?")
              .bind(nid, pm.id).run();
            const { notifyPostMatchArticle } = await import("../news/post-match-interview");
            await notifyPostMatchArticle(env.DB, teamId, art.headline);
            logger.info({ module: "daily-tick", teamId }, "pozápasový článek dopsán při retry");
          }
        }
      } catch (e) { logger.warn({ module: "daily-tick" }, "retry pozápasového článku", e); }

      // ── Retry generování článku pro answered rozhovory bez article_news_id ──
      try {
        const pendingArticle = await env.DB.prepare(
          `SELECT ci.id, ci.answers, ci.answer_tones, ci.questions, ci.match_calendar_id, ci.game_week, ci.league_id
           FROM coach_interviews ci
           WHERE ci.team_id = ? AND ci.status = 'answered' AND ci.article_news_id IS NULL
             AND ci.kind = 'pre_match' AND ci.match_calendar_id NOT LIKE 'season-%-wrap'
           ORDER BY ci.created_at DESC LIMIT 1`
        ).bind(teamId).first<{ id: string; answers: string; answer_tones: string | null; questions: string; match_calendar_id: string; game_week: number; league_id: string }>()
          .catch((e) => { logger.warn({ module: "daily-tick" }, "interview retry lookup", e); return null; });

        if (pendingArticle?.answers) {
          const answers: string[] = (() => { try { return JSON.parse(pendingArticle.answers); } catch { return []; } })();
          const questions: string[] = (() => { try { return JSON.parse(pendingArticle.questions); } catch { return []; } })();
          if (answers.length > 0 && questions.length > 0) {
            const managerRow = await env.DB.prepare(
              "SELECT m.name as manager_name, m.avatar as manager_avatar, t.name as team_name, t.league_id FROM managers m JOIN teams t ON t.id = m.team_id WHERE m.team_id = ?"
            ).bind(teamId).first<{ manager_name: string; manager_avatar: string | null; team_name: string; league_id: string }>()
              .catch((e) => { logger.warn({ module: "daily-tick" }, "interview retry load manager", e); return null; });
            const calRow = await env.DB.prepare(
              `SELECT m.home_team_id, m.away_team_id, ht.name as home_name, at.name as away_name
               FROM matches m JOIN teams ht ON m.home_team_id = ht.id JOIN teams at ON m.away_team_id = at.id
               WHERE m.calendar_id = ? AND (m.home_team_id = ? OR m.away_team_id = ?) LIMIT 1`
            ).bind(pendingArticle.match_calendar_id, teamId, teamId)
              .first<{ home_team_id: string; away_team_id: string; home_name: string; away_name: string }>()
              .catch((e) => { logger.warn({ module: "daily-tick" }, "interview retry load cal", e); return null; });

            if (managerRow) {
              const opponentName = calRow ? (calRow.home_team_id === teamId ? calRow.away_name : calRow.home_name) : "soupeř";
              const { parseStoredTones } = await import("../news/answer-tone");
              const tones = parseStoredTones(pendingArticle.answer_tones, answers.length);
              const qa = questions.map((q, i) => ({ q, a: answers[i] ?? "", tone: tones[i] }));
              const { generateInterviewArticle } = await import("../news/interview-generator");
              const { coachReputationByTeam } = await import("../news/coach-context");
              const reputation = (await coachReputationByTeam(env.DB, [teamId])).get(teamId) ?? [];
              const article = await generateInterviewArticle((env as any).GEMINI_API_KEY, qa, managerRow.manager_name, managerRow.team_name, opponentName, undefined, tones, reputation);
              if (article) {
                const newsId = crypto.randomUUID();
                const managerAvatar = (() => { try { return managerRow.manager_avatar ? JSON.parse(managerRow.manager_avatar) : null; } catch { return null; } })();
                const newsBody = JSON.stringify({ managerName: managerRow.manager_name, managerAvatar, teamName: managerRow.team_name, article: article.body, qa });
                await env.DB.prepare(
                  "INSERT INTO news (id, league_id, team_id, type, headline, body, game_week, created_at) VALUES (?, ?, ?, 'interview', ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))"
                ).bind(newsId, managerRow.league_id, teamId, article.headline, newsBody, pendingArticle.game_week).run()
                  .catch((e) => { logger.warn({ module: "daily-tick" }, "insert retry interview news", e); });
                await env.DB.prepare("UPDATE coach_interviews SET article_news_id = ? WHERE id = ?")
                  .bind(newsId, pendingArticle.id).run()
                  .catch((e) => { logger.warn({ module: "daily-tick" }, "update retry interview article_news_id", e); });
                logger.info({ module: "daily-tick", teamId }, `interview article retry OK -> ${newsId}`);
              }
            }
          }
        }
      } catch (e) { logger.warn({ module: "daily-tick" }, "interview article retry failed", e); }
    }

    // ── Sezónní události bez voleb (Obecní zpravodaj apod.) ──
    // Dřív dostávaly status 'active' a jejich efekty se NIKDY neaplikovaly, přestože je
    // UI hráči ukazovalo. Teď je vyřeší tick, jakmile jejich herní týden nastane.
    if (team.user_id !== "ai" && team.league_id) {
      try {
        const { resolveDueAutoEvents } = await import("./event-effects");
        const seasonRow = await env.DB.prepare(
          "SELECT number FROM seasons WHERE status = 'active' ORDER BY number DESC LIMIT 1",
        ).first<{ number: number }>();
        if (seasonRow) {
          const weekRow = await env.DB.prepare(
            "SELECT MAX(game_week) as gw FROM season_calendar WHERE league_id = ? AND status = 'simulated' AND season_number = ?",
          ).bind(team.league_id, seasonRow.number).first<{ gw: number | null }>();
          const resolvedEvents = await resolveDueAutoEvents(
            env.DB, teamId, weekRow?.gw ?? 0, newGameDate, String(seasonRow.number),
          );
          for (const ev of resolvedEvents) {
            const summary = ev.effects.map((e) => e.description).filter(Boolean).join(" · ");
            const { createNotification } = await import("../community/notifications");
            await createNotification(env.DB, teamId, "event", ev.title, summary || ev.description, "/udalosti",
              { VAPID_PUBLIC_KEY: env.VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY: env.VAPID_PRIVATE_KEY, VAPID_SUBJECT: env.VAPID_SUBJECT, DB: env.DB },
            ).catch((e) => logger.warn({ module: "daily-tick" }, "auto event notification", e));
          }
        }
      } catch (e) { logger.warn({ module: "daily-tick" }, `auto seasonal events failed for team ${teamId}`, e); }
    }

    // ── Weekly finances (Monday) ── Zavřené čekající lize se nic nestrhává ani nepřipisuje.
    if (newDayOfWeek === 1 && !(await isTeamInWaitingLeague(env.DB, teamId))) {
      try {
        const { processWeeklyFinances } = await import("./finance-processor");
        await processWeeklyFinances(env.DB, teamId, newGameDate, (team.village_size as string) ?? "village");

        // Kořaly — finanční milníky
        const budgetRow = await env.DB.prepare("SELECT budget FROM teams WHERE id = ?").bind(teamId).first<{ budget: number }>();
        if (budgetRow) {
          const { checkFinanceAchievements } = await import("../services/achievements");
          await checkFinanceAchievements(env.DB, teamId, budgetRow.budget);
        }
      } catch (e) {
        logger.error({ module: "daily-tick" }, `weekly finances failed for team ${teamId}`, e);
      }
    }

    // ── Trenérská škola: odpočet kurzu, konec kurzu → test, okno na test ──
    // Jen lidské A-týmy: na kurzy chodí lidský trenér, AI si licenci dělá po sezóně sám.
    if (team.user_id !== "ai" && (team.team_type ?? "senior") !== "u21") {
      try {
        const { tickCoachCourses } = await import("../coach/courses");
        await tickCoachCourses(env.DB, teamId, env);
      } catch (e) { logger.warn({ module: "daily-tick" }, `coach courses failed for team ${teamId}`, e); }
    }

    // ── Klubová reputace: komunita a útlum (pondělí) ──
    // Rodáci v kádru a přízeň obce hýbou reputací obousměrně, útlum sráží kluby,
    // které měsíc nic nedokázaly. Bez záporné složky reputace jen roste — proto
    // dnes většina týmů sedí přesně na výchozí 50. Platí pro lidské i AI kluby.
    if (newDayOfWeek === 1) {
      try {
        const { applyMonthlyCommunityReputation, applyReputationDecay } = await import("./reputation-sources");
        const { mapVillageSize } = await import("./finance-processor");
        await applyMonthlyCommunityReputation(env.DB, teamId, newGameDate);
        await applyReputationDecay(env.DB, teamId, mapVillageSize((team.village_size as string) ?? "village"), newGameDate);
      } catch (e) { logger.warn({ module: "daily-tick" }, `reputation sources failed for team ${teamId}`, e); }
    }

    // ── Kabina & frakce (pondělí) — tahoun/potížista + rivalové/parťáci upraví morálku kádru ──
    if (newDayOfWeek === 1) {
      try {
        const { processKabina } = await import("./kabina");
        const kab = await processKabina(env.DB, teamId, newGameDate);
        // Lidský tým: čas od času zpráva do kabiny, ať je dynamika vidět (ne každý týden — nespamovat).
        // Incident se hlásí vždy: manažer má vědět, že jeho rozhodnutí kabina nese.
        if (kab.applied && team.user_id !== "ai" && (kab.incident || ((kab.tahoun || kab.potizista) && Math.random() < 0.4))) {
          const parts: string[] = [];
          if (kab.tahoun) parts.push(`${kab.tahoun.name} drží partu`);
          if (kab.potizista) parts.push(`${kab.potizista.name} dělá v kabině dusno`);
          if (kab.incident) parts.push(kab.incident);
          const { createNotification } = await import("../community/notifications");
          const zprava = parts.join(" · ");
          const zpravaVelke = zprava.charAt(0).toLocaleUpperCase("cs") + zprava.slice(1);
          await createNotification(env.DB, teamId, "event", "🧢 Kabina", `${zpravaVelke} (nálada kabiny ${kab.mood})`, "/kadr",
            { VAPID_PUBLIC_KEY: env.VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY: env.VAPID_PRIVATE_KEY, VAPID_SUBJECT: env.VAPID_SUBJECT, DB: env.DB },
          ).catch((e) => logger.warn({ module: "daily-tick" }, "kabina notification", e));
        }
      } catch (e) { logger.warn({ module: "daily-tick" }, `kabina failed for team ${teamId}`, e); }
    }

    // ── Incidenty v klubu: krádeže a poškození ──
    // Před fanoušky, aby reakce fanoušků na incident (club_events) proběhla týž den.
    try {
      const { zpracujIncidentyDne } = await import("../incidents/denni-krok");
      await zpracujIncidentyDne(env, team, newGameDate);
    } catch (e) {
      logger.warn({ module: "team-day", teamId }, "incidenty dne", e);
    }

    // ── Fanouškovské party: velikost podle fanbáze, nálada o den dál ──
    // Běží i AI týmům: jejich kotel jezdí k tobě na stadion a jeho velikost
    // rozhoduje o riziku rvačky, takže nesmí zůstat na nule.
    try {
      const { syncFanGroups } = await import("../fans/fan-group-state");
      const party = await syncFanGroups(env.DB, teamId, { drift: true });

      // Koho mají rády a koho ne. Přepočet jednou za herní den, ne při každém
      // zobrazení — miláček musí vydržet déle než do dalšího gólu někoho jiného.
      if (team.user_id !== "ai" && party.length > 0) {
        const { prepoctiOblibence } = await import("../fans/fan-favourites");
        const zmeny = await prepoctiOblibence(env.DB, teamId, party, newGameDate);
        if (zmeny.length > 0) {
          const { prispevkyKOblibencum } = await import("../fans/fan-feed");
          await prispevkyKOblibencum(env.DB, teamId, zmeny, newGameDate);
        }

        // Kampaně „X ven" — sbírají podpisy, dokud důvod trvá.
        const { tikKampani, dopadSplneneKampane } = await import("../fans/fan-campaigns");
        const { prispevkyKeKampani } = await import("../fans/fan-feed");
        const kampane = await tikKampani(env.DB, teamId, party, newGameDate);
        for (const k of kampane.zalozene) {
          await prispevkyKeKampani(env.DB, k, "zalozena", newGameDate);
        }
        for (const k of kampane.splnene) {
          await dopadSplneneKampane(env.DB, k, newGameDate);
          await prispevkyKeKampani(env.DB, k, "splnena", newGameDate);
        }

        // Transparent v kotli, když si ho píšou fanoušci sami.
        const { prepoctiTransparent, formaKlubu } = await import("../fans/fan-banner");
        // Bez `env` visí jen hesla z katalogu. Při slučování větví v říjnu 2026 se `env` ztratilo
        // a nikde to nespadlo, proto to hlídá fans/fan-daily-env.test.ts. Rezerva má jen katalog,
        // za její texty se modelu neplatí, stejně jako za nahrávky.
        const writerEnv = team.team_type === "u21" ? undefined : env;
        const plachta = await prepoctiTransparent(env.DB, teamId, party, newGameDate, writerEnv);
        if (plachta) {
          const { prispevekKTransparentu } = await import("../fans/fan-feed");
          await prispevekKTransparentu(env.DB, teamId, plachta, newGameDate);
        }

        // Zmeškané hovory. Čistě pro atmosféru, ale se skutečným důvodem:
        // hromada nepřijatých od sponzora znamená, že se něco děje.
        try {
          const { tikHovoru } = await import("../messaging/missed-calls");
          await tikHovoru(env.DB, teamId, party, newGameDate);
        } catch (e) {
          logger.warn({ module: "team-day" }, "zmeškané hovory", e);
        }

        // Chorály. Vznikají z téhož stavu jako všechno ostatní a drží se,
        // dokud jejich důvod platí. Domácí chorál je výjimka: nezávisí na
        // dění, zakládá se jednou a zpívá se pořád.
        const { tikChoralu, zalozDomaciChoral } = await import("../fans/fan-chants");
        const domov = await zalozDomaciChoral(env.DB, teamId, party, newGameDate, writerEnv);
        const noveChoraly = await tikChoralu(env.DB, teamId, party, newGameDate, writerEnv);
        const vsechnyChoraly = domov ? [domov, ...noveChoraly] : noveChoraly;
        if (vsechnyChoraly.length > 0) {
          const { prispevkyKChoralum } = await import("../fans/fan-feed");
          await prispevkyKChoralum(env.DB, teamId, vsechnyChoraly, newGameDate);
        }

        // Kam chodí: stav stadionu, občerstvení a jeho ceny. Jednou za herní
        // týden (pondělí), ne denně: denní posun byl tak malý, že ho
        // zaokrouhlení na celé body smazalo a všem partám vycházelo totéž.
        const { nactiProstredi, dopadProstredi, dopadKamaradeniSRivalem, zijeRivalitu } =
          await import("../fans/fan-prostredi");
        const jePondeli = newDayOfWeek === 1;
        const prostredi = jePondeli ? await nactiProstredi(env.DB, teamId) : null;
        const kamaradeni = await dopadKamaradeniSRivalem(env.DB, teamId, party, newGameDate);

        const prostrediStmts: D1PreparedStatement[] = [];
        for (const g of party) {
          let mood = 0, heat = 0, duvod = "";
          if (prostredi) {
            const d = dopadProstredi({ kind: g.kind as never, id: g.id }, prostredi);
            mood += d.mood; heat += d.heat; duvod = d.duvod;
          }
          // Kamarádství s trenérem rivala žerou jen ti, co rivalitu žijí.
          if (kamaradeni && zijeRivalitu(g.kind)) {
            heat += kamaradeni.heat;
            duvod = kamaradeni.duvod;
          }
          if (mood === 0 && heat === 0) continue;
          prostrediStmts.push(env.DB.prepare(
            `UPDATE fan_groups SET mood = MAX(0, MIN(100, mood + ?)), heat = MAX(0, MIN(100, heat + ?)),
               updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id = ?`,
          ).bind(mood, heat, g.id));
          if (duvod) {
            logger.info({ module: "daily-tick", teamId }, `parta ${g.kind}: ${duvod} (nálada ${mood >= 0 ? "+" : ""}${mood})`);
          }
        }
        if (prostrediStmts.length > 0) {
          await env.DB.batch(prostrediStmts)
            .catch((e) => logger.warn({ module: "daily-tick" }, "dopad prostředí na party", e));
        }

        // Názor na to, jak se hraje a kolik se dává. Až z trendu, ne po jednom
        // zápase, jinak by zeď zaplavily hlášky k jedné prohře.
        const forma = await formaKlubu(env.DB, teamId);
        if (forma.zapasu >= 5) {
          const { playedTactic, prispevkyKHre } = await import("../fans/fan-feed");
          const taktika = await playedTactic(env.DB, teamId);
          await prispevkyKHre(env.DB, {
            teamId, taktika, golyPoslednich5: forma.goly,
            zapasu: forma.zapasu, gameDate: newGameDate,
          });
        }
      }
    } catch (e) { logger.warn({ module: "daily-tick" }, `fan groups failed for team ${teamId}`, e); }

    // ── Náklad na trénink: jen v den, kdy tým opravdu trénoval (chargeTrainingCost níž) ──
    try {
      await chargeTrainingCost(env.DB, team, newGameDate);
    } catch (e) {
      logger.error({ module: "daily-tick" }, `training cost failed for team ${teamId}`, e);
    }

    // Zápasy hraje zápasový tick (U21 v 17:00, áčka v 18:00, lib/match-tick-schedule.ts).
    // Omluvenky ze dne zápasu se posílají už teď ráno, ať na ně trenér stihne reagovat.
    if (team.user_id !== "ai" && team.league_id) {
      try {
        const todayEnd = new Date(gd); todayEnd.setUTCHours(23, 59, 59, 999);
        const todayMatch = await env.DB.prepare(
          // Jen aktuální sezóna: neodehrané kolo z loňska má termín dávno v minulosti
          // a ranní omluvenky by se psaly k němu místo k dnešnímu zápasu.
          `SELECT id, scheduled_at FROM season_calendar WHERE league_id = ? AND scheduled_at <= ? AND status = 'scheduled' AND ${currentSeasonSql("season_calendar")} ORDER BY scheduled_at ASC LIMIT 1`
        ).bind(team.league_id, todayEnd.toISOString()).first<{ id: string; scheduled_at: string }>().catch((e) => { logger.warn({ module: "daily-tick" }, "today match lookup", e); return null; });

        if (todayMatch) {
          const alreadySentMatchDay = await env.DB.prepare(
            "SELECT id FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE team_id = ? AND type = 'squad_group') AND metadata LIKE ? AND metadata LIKE '%match_day%'"
          ).bind(teamId, `%${todayMatch.id}%`).first().catch((e) => { logger.warn({ module: "daily-tick" }, "today match already sent check", e); return null; });

          if (!alreadySentMatchDay) {
            const { absenceSeedForMatch } = await import("../lib/seed");
            const { generateAbsences } = await import("../events/absence");
            // Vyloučit zraněné a suspendované. ORDER BY MUSÍ být shodné se všemi ostatními místy
            // (match-runner, next-match preview, day-before SMS) — jinak RNG indexuje do různě
            // seřazeného pole a výsledky se liší.
            const squadRows = await env.DB.prepare(
              `SELECT p.id, p.team_id, p.first_name, p.last_name, p.nationality, p.age, p.personality, p.life_context, p.physical, p.commute_km, p.is_celebrity, p.coach_relationship
                 FROM players p
                 LEFT JOIN injuries i ON p.id = i.player_id AND i.days_remaining > 0
                 WHERE p.team_id = ? AND (p.status IS NULL OR p.status = 'active')
                   AND i.player_id IS NULL AND (p.suspended_matches IS NULL OR p.suspended_matches = 0)
                 ORDER BY p.overall_rating DESC`
            ).bind(teamId).all();

            const { nactiIncidentniKontext, pridejIncidentniAbsence } = await import("../incidents/absence-hracu");
            const incKontext = await nactiIncidentniKontext(env.DB, teamId, todayMatch.scheduled_at);

            // match_day phase má vlastní seed (offset), day_before a match_day tedy produkují
            // disjoint RNG streamy → hráč nemůže být označen v obou (jinak by dostal dva omluvné SMS).
            const mdRng = createRng(absenceSeedForMatch({ matchKey: todayMatch.id, teamId, phase: "match_day" }));
            const { hracProAbsenci } = await import("../events/absence");
            const absSquad = squadRows.results.map((r) => hracProAbsenci(r, incKontext.druhy.get(r.id as string)));
            // Find the match conversation created day before
            const matchConvId = await env.DB.prepare(
              "SELECT c.id FROM conversations c JOIN messages m ON m.conversation_id = c.id WHERE c.team_id = ? AND c.type = 'squad_group' AND m.metadata LIKE ? LIMIT 1"
            ).bind(teamId, `%${todayMatch.id}%`).first<{ id: string }>().then((r) => r?.id).catch((e) => { logger.warn({ module: "daily-tick" }, "match_day find conversation", e); return null; });

            if (matchConvId) {
              // Vynechat jen ty, kdo se omluvili už den předem. Kdo napsal „přijdu“, ten ráno
              // omluvenku poslat musí, jinak v zápase chybí a v chatu u něj zůstane „přijdu“.
              const { kontextDojizdeni: kontextDojizdeniMd, playersExcusedDayBefore } = await import("../events/match-absences");
              const alreadyIds = await playersExcusedDayBefore(env.DB, matchConvId);
              const { lifeOf: lifeOfMd, matchPledgeIntent: matchPledgeIntentMd } = await import("../messaging/attendance-pledge");

              const teamDistrictMd = (team.village_district as string | null) ?? undefined;
              const { resolveRoundWeather: resolveMdWeather } = await import("./season-weather");
              const { commuteMod: commuteModMd, maDodavku: maDodavkuMd, isAway: isAwayMd } = await kontextDojizdeniMd(env.DB, teamId, todayMatch.id as string);
              const matchDayAbsences = pridejIncidentniAbsence(
                generateAbsences(mdRng as any, absSquad, {
                  timing: "match_day", district: teamDistrictMd,
                  commuteMod: commuteModMd, maDodavku: maDodavkuMd, isAway: isAwayMd,
                  ...await resolveMdWeather(env.DB, todayMatch.id as string),
                }),
                squadRows.results.map((r) => r.id as string), incKontext.absence, "match_day",
              )
                .filter((a) => {
                  const pid = squadRows.results[a.playerIndex]?.id as string;
                  if (!pid || alreadyIds.has(pid)) return false;
                  // Kdo trenérovi v SMS slíbil, že na zápas přijde, se ráno neomlouvá (kromě incidentu).
                  return a.category === "incident"
                    || matchPledgeIntentMd(lifeOfMd(squadRows.results[a.playerIndex].life_context).matchPledge, todayMatch.id as string, teamId) !== "attend";
                });

              if (matchDayAbsences.length > 0) {
                const totalMatchDay = matchDayAbsences.length;
                await env.DB.prepare("INSERT INTO messages (id, conversation_id, sender_type, sender_name, body, metadata, sent_at) VALUES (?, ?, 'system', 'Systém', ?, ?, datetime('now', '+' || ? || ' seconds'))")
                  .bind(crypto.randomUUID(), matchConvId, `⚠️ ${MATCH_DAY_ANNOUNCEMENTS[seedFromString(`${teamId}|${todayMatch.id}`) % MATCH_DAY_ANNOUNCEMENTS.length]}`, JSON.stringify({ type: "match_day_announce", calendarId: todayMatch.id }), (totalMatchDay + 1) * 10)
                  .run().catch((e) => logger.warn({ module: "daily-tick" }, "match_day announce insert", e));
                let cnt = 1;
                for (const a of matchDayAbsences) {
                  const row = squadRows.results[a.playerIndex]; if (!row) continue;
                  await env.DB.prepare("INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, metadata, sent_at) VALUES (?, ?, 'player', ?, ?, ?, ?, datetime('now', '+' || ? || ' seconds'))")
                    .bind(crypto.randomUUID(), matchConvId, row.id, `${row.first_name} ${row.last_name}`,
                      brokenCzech(a.smsText, row.nationality as string | null, `${row.id}|${todayMatch.id}`),
                      JSON.stringify({ type: "attendance", response: "no", timing: "match_day", calendarId: todayMatch.id }), cnt * 10,
                    ).run().catch((e) => logger.warn({ module: "daily-tick" }, "match_day absence msg", e));
                  cnt++;
                }
                await env.DB.prepare("UPDATE conversations SET unread_count = unread_count + ?, last_message_text = ?, last_message_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?")
                  .bind(cnt, `⚠️ ${newExcusesLabel(matchDayAbsences.length)}`, matchConvId).run().catch((e) => logger.warn({ module: "daily-tick" }, "match_day conversation update", e));
                logger.info({ module: "daily-tick", teamId }, `match_day absences: ${matchDayAbsences.length}`);
                // Vedoucí mužstva zvedne z postele ty, co se omluvili až ráno.
                try {
                  const { callExcusedPlayers, excusedFromAbsences } = await import("../staff/team-manager");
                  await callExcusedPlayers(env.DB, {
                    teamId, calendarId: todayMatch.id, convId: matchConvId, phase: "match_day",
                    excused: excusedFromAbsences(squadRows.results, matchDayAbsences, new Set()),
                    coachRest: [], startSecond: (totalMatchDay + 2) * 10, squadSize: squadRows.results.length,
                  });
                } catch (e) { logger.error({ module: "daily-tick", teamId }, "vedoucí mužstva ráno", e); }
              }

              // Stávka kvůli sazebníku pokut: ultimátum kabiny platilo na dnešní zápas (fines/squad.ts).
              if (team.user_id !== "ai" && team.team_type !== "u21") {
                const { strikeForMatch } = await import("../fines/squad");
                const skipIds = new Set<string>([...alreadyIds,
                  ...matchDayAbsences.map((a) => squadRows.results[a.playerIndex]?.id as string).filter(Boolean)]);
                await strikeForMatch(env.DB, { teamId, calendarId: todayMatch.id, convId: matchConvId, day: todayMatch.scheduled_at.slice(0, 10), skipIds })
                  .catch((e) => logger.error({ module: "daily-tick", teamId }, "stávka kvůli pokutám", e));
              }
            }
          }
        }
      } catch (e) { logger.warn({ module: "daily-tick" }, "match_day absences failed", e); }
    }
  }

  return { status: "done", teamId, events };
}

/**
 * Zpracuje herní den pro všechny týmy jedné ligy — jedna zpráva z fronty = jedna liga.
 *
 * Granularita "liga" je zvolená schválně: velikost ligy je konstantní (~14 týmů),
 * takže práce na jednu invokaci je konstantní bez ohledu na to, kolik lig hra má.
 * Per tým by to bylo taky správně, ale zbytečně tisíce zpráv denně.
 */
export async function processLeagueDay(
  env: Bindings,
  leagueId: string,
  globalGameDate: string,
): Promise<{ leagueId: string; teams: number; skipped: number; durationMs: number }> {
  const startedAt = Date.now();
  const rows = await env.DB.prepare(
    "SELECT t.id, t.user_id, t.team_type, t.league_id, t.game_date, t.training_type, t.training_sessions, t.training_days, t.training_plan, v.size as village_size, v.district as village_district, v.population as village_population FROM teams t LEFT JOIN villages v ON t.village_id = v.id WHERE t.league_id = ?",
  )
    .bind(leagueId)
    .all<Record<string, unknown>>();

  let processed = 0;
  let skipped = 0;
  for (const team of rows.results) {
    const result = await processTeamDay(env, team, globalGameDate, { claim: true });
    if (result.status === "skipped") skipped++;
    else processed++;
  }

  const durationMs = Date.now() - startedAt;
  logger.info(
    { module: "team-day" },
    `liga ${leagueId}: den zpracován pro ${processed} týmů (${skipped} přeskočeno), ${durationMs} ms`,
  );
  return { leagueId, teams: processed, skipped, durationMs };
}
