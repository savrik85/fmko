/**
 * Denní tick — logika extrahovaná z index.ts scheduled handleru.
 * Spouští trénink, recovery kondice, injury healing, pitch degradation, morale drift.
 */

import { isSulking } from "../multiplayer/left-out";
import { managerFansEffect } from "@okresni-masina/shared";
import type { Bindings } from "../index";
import { createRng } from "../generators/rng";
import { teamSeed } from "../lib/seed";
import { simulateTraining, trainingTypeLabel } from "./training";
import { excusedByCoach, lifeOf, pledgeOutcome, trainingPledgeIntent, type TrainingPledge } from "../messaging/attendance-pledge";
import { trainingExperienceChance } from "../skills/training";
import { logger } from "../lib/logger";
import type { PitchCareMode } from "../stadium/pitch-care";
import { MEETING_DAY_OF_WEEK } from "../competition/defaults";
import { overallRatingFromFlat } from "../skills/generator";
import { injuryPronenessOf } from "../injuries/proneness";
import { isBodyType } from "../generators/physicals";
import { injuryReturnCondition } from "../injuries/injury-generator";
import { WAITING_TEAMS_SQL } from "../league/waiting-league";
import { maintainU21Pitches, U21_TEAMS_SQL } from "../stadium/u21-groundskeeper";
import { decideTick, parseTickMark, tickMarkKey, TICK_MARK_TTL_S, TickSteps } from "./daily-tick-steps";

export interface DailyTickEvent {
  type: "training" | "training_skipped" | "recovery" | "injury_healed" | "pitch" | "morale" | "match" | "day" | "loan_return" | "loan_breach";
  description: string;
  data?: unknown;
}

export interface DailyTickResult {
  date: string;
  dayOfWeek: number;
  isTrainingDay: boolean;
  events: DailyTickEvent[];
  /** Tick neběžel: den už je hotový, jiný běh právě běží, nebo nejde bezpečně pokračovat. */
  skipped?: "done" | "running" | "resume_unavailable";
  /** Běh navázal na rozdělaný tick téhož dne. */
  resumed?: boolean;
  /** Kroky, které při pokračování neběžely, protože už byly hotové. */
  skippedSteps?: string[];
  /** Kroky, které vyhodily chybu. Dokud nějaký je, tick není uzavřený jako hotový. */
  failedSteps?: string[];
}

export interface DailyTickOptions {
  /**
   * Ruční spuštění adminem: obejde značku dne (i hotovou a i čerstvě rozběhnutou),
   * provede ale jen kroky, které ještě nemají záznam o dokončení.
   */
  force?: boolean;
}

/** Povolené typy tréninku — drží sync s TrainingType v season/training.ts. */
const VALID_TRAINING_TYPES = new Set(["conditioning", "technique", "tactics", "match_practice"]);

const VALID_INTENSITIES = new Set(["light", "normal", "hard"]);

export interface TrainingDaySetting { type: string; intensity: "light" | "normal" | "hard" }

/**
 * Týdenní plán tréninku: den v týdnu (1=Po … 5=Pá) → typ a intenzita.
 * Přijímá dva tvary:
 *   {"1":"conditioning"}                              — starší plány bez intenzity
 *   {"1":{"type":"conditioning","intensity":"hard"}}  — s intenzitou
 * Vrací null, když plán není nastavený nebo je poškozený — volající pak použije jednotný
 * training_type (původní chování).
 */
export function parseTrainingPlan(raw: string | null, teamId?: string): Record<number, TrainingDaySetting> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const plan: Record<number, TrainingDaySetting> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const day = Number(k);
      if (!Number.isInteger(day) || day < 0 || day > 6) continue;

      if (typeof v === "string" && VALID_TRAINING_TYPES.has(v)) {
        plan[day] = { type: v, intensity: "normal" };
      } else if (v && typeof v === "object" && !Array.isArray(v)) {
        const t = (v as Record<string, unknown>).type;
        const i = (v as Record<string, unknown>).intensity;
        if (typeof t === "string" && VALID_TRAINING_TYPES.has(t)) {
          plan[day] = {
            type: t,
            intensity: (typeof i === "string" && VALID_INTENSITIES.has(i) ? i : "normal") as TrainingDaySetting["intensity"],
          };
        }
      }
    }
    return Object.keys(plan).length > 0 ? plan : null;
  } catch (e) {
    logger.warn({ module: "daily-tick", teamId }, "parse training_plan", e);
    return null;
  }
}

/**
 * Execute one day's worth of game simulation.
 */
export async function executeDailyTick(
  env: Bindings,
  gameDate?: Date,
  options: DailyTickOptions = {},
): Promise<DailyTickResult> {
  const now = gameDate ?? new Date();
  // Kanonický herní den ticku = DETERMINISTICKY reálný den (16:00 UTC) + offset (game_clock).
  // MUSÍ se spočítat PŘED KV guardem i posunem game_date — jinak guard keyuje na starou hodnotu,
  // posun ji přepíše na deterministickou a druhý běh ve stejný reálný den keyuje na novou → NEchytí se
  // → dvojité pondělní finance/trénink/kabina. Klíč z deterministického data → všechny běhy dne = stejný klíč.
  const clock = await env.DB.prepare("SELECT offset_days FROM game_clock WHERE id = 1").first<{ offset_days: number }>()
    .catch((e) => { logger.warn({ module: "daily-tick" }, "load game clock", e); return null; });
  let effectiveDate: Date;
  if (clock) {
    const g = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 16, 0, 0, 0));
    g.setUTCDate(g.getUTCDate() + clock.offset_days);
    effectiveDate = g;
  } else {
    // Chybí seed řádek game_clock → herní čas by se TIŠE zastavil. Doplnit dle migrace 0107.
    logger.error({ module: "daily-tick" }, "CHYBÍ řádek game_clock (id=1), herní čas se NEPOSOUVÁ. Doplň seed dle migrace 0107.");
    const gameDateRow = await env.DB.prepare("SELECT game_date FROM teams WHERE user_id != 'ai' AND game_date IS NOT NULL LIMIT 1")
      .first<{ game_date: string }>().catch((e) => { logger.warn({ module: "daily-tick" }, "load game_date failed", e); return null; });
    effectiveDate = gameDateRow?.game_date ? new Date(gameDateRow.game_date) : now;
  }

  // Idempotency: zabránit dvojitému spuštění pro stejný herní den (klíč z deterministického data výše).
  const todayKey = effectiveDate.toISOString().slice(0, 10); // YYYY-MM-DD
  // Značka má dva stavy (started s časem, done) a každý krok vlastní záznam o dokončení,
  // viz daily-tick-steps.ts. Spadlý běh tak jde dokončit, aniž by se cokoli provedlo dvakrát.
  const markRaw = await env.CACHE_KV.get(tickMarkKey(todayKey)).catch((e) => { logger.warn({ module: "daily-tick" }, "read tick KV flag failed", e); return null; });
  const decision = decideTick(parseTickMark(markRaw), Date.now(), options.force === true);
  const skippedResult = (skipped: NonNullable<DailyTickResult["skipped"]>): DailyTickResult =>
    ({ date: effectiveDate.toISOString(), dayOfWeek: effectiveDate.getUTCDay(), isTrainingDay: false, events: [], skipped });
  if (decision === "skip_done") {
    logger.warn({ module: "daily-tick" }, `SKIP, tick for ${todayKey} already ran`);
    return skippedResult("done");
  }
  if (decision === "skip_running") {
    logger.warn({ module: "daily-tick" }, `SKIP, tick for ${todayKey} právě běží (značka started je mladší než 20 minut)`);
    return skippedResult("running");
  }
  const steps = await TickSteps.load(env.DB, todayKey);
  const resumed = decision === "resume";
  if (resumed && !steps.available) {
    // Bez záznamů kroků by pokračování provedlo finance i trénink podruhé.
    logger.error({ module: "daily-tick" }, `tick ${todayKey} nedoběhl a nejde v něm bezpečně pokračovat (chybí tabulka daily_tick_steps)`);
    return skippedResult("resume_unavailable");
  }
  if (resumed) {
    logger.warn({ module: "daily-tick" }, `RESUME, tick ${todayKey} pokračuje po nedokončeném běhu (hotových kroků ${steps.doneCount}${options.force ? ", vynuceno adminem" : ""})`);
  }
  // Uložit příznak s TTL 36h (pokryje případ posunu na další den)
  await env.CACHE_KV.put(tickMarkKey(todayKey), JSON.stringify({ state: "started", at: new Date().toISOString() }), { expirationTtl: TICK_MARK_TTL_S })
    .catch((e) => logger.warn({ module: "daily-tick" }, "set tick KV flag failed", e));

  const dayOfWeek = effectiveDate.getUTCDay();
  // Trénovat jde kterýkoli den v týdnu včetně víkendu — omezuje jen to, co si manažer nastaví.
  const isTrainingDay = dayOfWeek >= 0 && dayOfWeek <= 6;
  const events: DailyTickEvent[] = [];
  const advancedLeagues = new Set<string>();
  const tickStart = Date.now();
  logger.info({ module: "daily-tick" }, `START dayOfWeek=${dayOfWeek} training=${isTrainingDay} date=${now.toISOString()}`);

  // Nový den: vyčistit včerejší absence (jednodenní flag v life_context.absence)
  await steps.once("day-reset", async () => {
  await env.DB.prepare(
    "UPDATE players SET life_context = json_remove(life_context, '$.absence') WHERE json_extract(life_context, '$.absence') IS NOT NULL"
  ).run().catch((e) => logger.warn({ module: "daily-tick" }, "clear yesterday absences", e));

  // Včerejší kocovina vyprchá — flag se nastavuje v match-runner po výhře, trvá 1 herní den.
  await env.DB.prepare(
    "UPDATE players SET life_context = json_remove(life_context, '$.hangover') WHERE json_extract(life_context, '$.hangover') IS NOT NULL"
  ).run().catch((e) => logger.warn({ module: "daily-tick" }, "clear yesterday hangovers", e));
  });

  // Retention condition_log — udržujeme posledních 60 dní per hráč, jinak by tabulka rostla bez limitu.
  await env.DB.prepare(
    "DELETE FROM condition_log WHERE created_at < datetime('now', '-60 days')",
  ).run().catch((e) => logger.warn({ module: "daily-tick" }, "condition_log retention", e));

  // Retention coach_relation_log — Kabina ukazuje posledních pár desítek změn, půl roku stačí.
  await env.DB.prepare(
    "DELETE FROM coach_relation_log WHERE created_at < datetime('now', '-180 days')",
  ).run().catch((e) => logger.warn({ module: "daily-tick" }, "coach_relation_log retention", e));

  // ── Týdenní cyklus obce: vyprší staré brigády a v pondělí se generují nové ──
  await steps.once("village-cycle", async () => {
  try {
    const {
      expireOldBrigades, generateWeeklyBrigades,
      expirePetitions, generateMonthlyPetitions,
      expireInvestments, generateMonthlyInvestments,
      expirePubEncounters, generatePubEncounters,
      processElections, processCrisisEvents,
    } = await import("./village-processor");
    const expired = await expireOldBrigades(env.DB, effectiveDate.toISOString());
    if (expired > 0) {
      logger.info({ module: "daily-tick" }, `${expired} brigád vypršelo`);
    }
    const ignoredPetitions = await expirePetitions(env.DB, effectiveDate.toISOString());
    if (ignoredPetitions > 0) {
      logger.info({ module: "daily-tick" }, `${ignoredPetitions} petic ignorováno`);
    }
    const expiredInv = await expireInvestments(env.DB, effectiveDate.toISOString());
    if (expiredInv > 0) {
      logger.info({ module: "daily-tick" }, `${expiredInv} investic vypršelo`);
    }
    const expiredPub = await expirePubEncounters(env.DB, effectiveDate.toISOString());
    if (expiredPub > 0) {
      logger.info({ module: "daily-tick" }, `${expiredPub} pub encounters vypršelo`);
    }
    {
      const { remindExpiringVillageDecisions } = await import("../villages/decision-alerts");
      const reminded = await remindExpiringVillageDecisions(env.DB, env, effectiveDate.toISOString());
      if (reminded > 0) logger.info({ module: "daily-tick" }, `připomínky rozhodnutí obce: ${reminded}`);
    }
    if (dayOfWeek === 1) {
      const { generated, skipped } = await generateWeeklyBrigades(env.DB, effectiveDate.toISOString());
      logger.info({ module: "daily-tick" }, `brigády: ${generated} nových, ${skipped} obcí přeskočeno`);
      const { notifyNewVillageDecisions } = await import("../villages/decision-alerts");
      const dayIso = effectiveDate.toISOString();
      const petitionRes = await generateMonthlyPetitions(env.DB, dayIso);
      if (petitionRes.generated > 0) {
        logger.info({ module: "daily-tick" }, `petice: ${petitionRes.generated} nových`);
        await notifyNewVillageDecisions(env.DB, env, "petition", petitionRes.created, dayIso);
      }
      const invRes = await generateMonthlyInvestments(env.DB, dayIso);
      if (invRes.generated > 0) {
        logger.info({ module: "daily-tick" }, `investice: ${invRes.generated} nových`);
        await notifyNewVillageDecisions(env.DB, env, "investment", invRes.created, dayIso);
      }
      const pubRes = await generatePubEncounters(env.DB, dayIso);
      if (pubRes.generated > 0) {
        logger.info({ module: "daily-tick" }, `pub encounters: ${pubRes.generated} nových`);
        await notifyNewVillageDecisions(env.DB, env, "pub", pubRes.created, dayIso);
      }
      // Volby: každý zastupitel s prošlým mandátem → šance na výměnu
      const elRes = await processElections(env.DB, effectiveDate.toISOString());
      if (elRes.replaced + elRes.renewed > 0) {
        logger.info({ module: "daily-tick" }, `volby: ${elRes.replaced} vyměněno, ${elRes.renewed} obhájilo`);
      }
      // Krize: pokud favor < 20, generuj hostile event (1× měsíc)
      const crRes = await processCrisisEvents(env.DB, effectiveDate.toISOString());
      if (crRes.generated > 0) {
        logger.info({ module: "daily-tick" }, `krize: ${crRes.generated} hostile events`);
      }
    }
  } catch (e) {
    logger.error({ module: "daily-tick" }, "village brigade cycle failed", e);
  }
  });

  // ── Zasedání zastupitelstva: v pondělí, jedno za herní měsíc (villages/council-db.ts). Vlastní krok:
  // založení je idempotentní, pozvánky a rozdělení dělá hodinový běh Telefonu přes den. ──
  if (dayOfWeek === 1) {
    await steps.run("village-council", async () => {
    try {
      const { createMonthlyCouncilSessions } = await import("../villages/council-db");
      await createMonthlyCouncilSessions(env.DB, todayKey, now);
    } catch (e) {
      logger.error({ module: "daily-tick" }, "zasedání zastupitelstva se nezaložila", e);
    }
    });
  }

  // ── Setkání s majiteli firem v hospodě (vlastní try: chyba nesmí shodit cyklus obce) ──
  await steps.once("sponsor-pub-meetings", async () => {
  try {
    const { expireSponsorPubEncounters, generateSponsorPubEncounters } = await import("../sponsors/hooks");
    const expiredSponsorPub = await expireSponsorPubEncounters(env.DB, effectiveDate.toISOString());
    if (expiredSponsorPub > 0) logger.info({ module: "daily-tick" }, `${expiredSponsorPub} setkání s majiteli firem vypršelo`);
    if (dayOfWeek === 1) {
      const sponsorPub = await generateSponsorPubEncounters(env.DB, effectiveDate.toISOString());
      if (sponsorPub > 0) logger.info({ module: "daily-tick" }, `setkání s majiteli firem: ${sponsorPub} nových`);
    }
  } catch (e) {
    logger.error({ module: "daily-tick" }, "setkání s majiteli firem selhalo", e);
  }
  });

  // ── Sliby sponzorům s termínem: licence, stavba, logo (vlastní try: chyba nesmí shodit tick) ──
  // Před SMS majitelů, aby zpráva o splněném nebo porušeném slibu mohla odejít ještě dnes.
  await steps.run("sponsor-promises", async () => {
  try {
    const { evaluateDeadlinePromises } = await import("../sponsors/promise-runs");
    const r = await evaluateDeadlinePromises(env.DB, effectiveDate.toISOString());
    if (r.resolved + r.skipped > 0) {
      logger.info({ module: "daily-tick" }, `sliby sponzorům: ${r.resolved} vyhodnoceno, ${r.skipped} nejde vyhodnotit, ${r.terminated} výpovědí`);
    }
  } catch (e) {
    logger.error({ module: "daily-tick" }, "sliby sponzorům s termínem selhaly", e);
  }
  });

  // ── Prosby o příspěvek: po 30 dnech kontrola, jestli peníze šly na slíbený účel ──
  await steps.once("sponsor-pleas", async () => {
  try {
    const { evaluateSponsorRequests } = await import("../sponsors/requests-db");
    const r = await evaluateSponsorRequests(env.DB, effectiveDate.toISOString());
    if (r.kept + r.broken + r.lapsed > 0) {
      logger.info({ module: "daily-tick" }, `prosby sponzorům: ${r.kept} dodrženo, ${r.broken} porušeno, ${r.lapsed} propadlo`);
    }
  } catch (e) {
    logger.error({ module: "daily-tick" }, "prosby sponzorům selhaly", e);
  }
  });

  // ── SMS od majitelů firem (vlastní try: chyba nesmí shodit zbytek ticku) ──
  // effectiveDate, ne teams.game_date: posun herního data v teams přijde až níž v ticku.
  await steps.once("sponsor-sms", async () => {
  try {
    const { runOwnerSmsDaily } = await import("../sponsors/owner-sms-triggers");
    const r = await runOwnerSmsDaily(env.DB, effectiveDate.toISOString());
    if (r.expired + r.eve + r.queued + r.delivered > 0) {
      logger.info({ module: "daily-tick" }, `SMS majitelů: ${r.delivered} doručeno, ${r.eve + r.queued} zařazeno, ${r.expired} vypršelo`);
    }
  } catch (e) {
    logger.error({ module: "daily-tick" }, "SMS od majitelů firem selhaly", e);
  }
  });

  // ── Bydliště: hráč bez něj nebo s obcí, která v okrese není (nový hráč pražského klubu
  // z generators/residence.ts), dostane skutečnou obec podle dojíždění. Vlastní try. ──
  await steps.run("residences", async () => {
  try {
    const { fillMissingResidences } = await import("../players/residence-fill");
    const r = await fillMissingResidences(env.DB, { limit: 200, includeUnknown: true });
    if (r.filled > 0) logger.info({ module: "daily-tick" }, `bydliště doplněno ${r.filled} hráčům, zbývá ${r.remaining}`);
  } catch (e) {
    logger.error({ module: "daily-tick" }, "doplnění bydliště selhalo", e);
  }
  });

  // ── Training (Mon-Fri, if plan is set) ──
  // U21 týmy zdědí training_type/approach/sessions od parent A-týmu — manažer nastaví trénink
  // pro klub jednou a aplikuje se na obě squady.
  // Trénují i AI kluby (ty v soutěži), podle stejných pravidel. Bez vlastního plánu mají
  // výchozí (kondice, dvakrát týdně, vyváženě), viz teamTrainingType.
  const teams = await env.DB.prepare(
    `SELECT t.id, t.league_id, t.user_id,
            COALESCE(t.training_type, parent.training_type) as training_type,
            COALESCE(t.training_approach, parent.training_approach) as training_approach,
            COALESCE(t.training_sessions, parent.training_sessions) as training_sessions,
            COALESCE(t.training_days, parent.training_days) as training_days,
            COALESCE(t.training_plan, parent.training_plan) as training_plan,
            COALESCE(t.parent_team_id, t.id) as club_id
       FROM teams t
       LEFT JOIN teams parent ON parent.id = t.parent_team_id
      WHERE t.user_id != 'ai' OR t.league_id IS NOT NULL`
  ).all();

  // Týmy, které dnes hrají — v den zápasu se netrénuje. Jedním dotazem přes
  // všechny soutěže, ať to není per tým (liga, přátelák i pohár, season/match-days.ts;
  // stejně to bere slib docházky na trénink).
  const matchDayTeams = new Set<string>();
  {
    const den = effectiveDate.toISOString().slice(0, 10);
    const { loadTeamMatchDays } = await import("./match-days");
    for (const r of await loadTeamMatchDays(env.DB, { from: den, to: den })) matchDayTeams.add(r.teamId);
    if (matchDayTeams.size > 0) {
      logger.info({ module: "daily-tick" }, `match day: ${matchDayTeams.size} týmů dnes hraje, trénink jim odpadá`);
    }
  }

  // Postava (část 2): které týmy tick trénuje a kdo dnes na tréninku byl. Denní změna
  // váhy se spočítá až po hospodě, viz processDailyBodyDrift níž.
  const bodyDriftTeams: string[] = [];
  const trainedToday = new Map<string, "conditioning" | "other">();

  // Počasí tréninkového dne. Je stejné pro celý okres, takže stačí jednou, a patří
  // hernímu dni ticku (`effectiveDate`), stejně jako u trávníku níž. Dřív se tu bralo
  // `team.game_date`, který dotaz na týmy vůbec nenačítá: počasí vycházelo null
  // a déšť ani sníh docházku na trénink nikdy nesrazily. I kdyby ho načítal,
  // sedí v něm v tuhle chvíli ještě včerejšek.
  const { resolveWeatherForDate } = await import("./season-weather");
  const trainingWeather = await resolveWeatherForDate(env.DB, effectiveDate.toISOString());

  for (const team of teams.results) {
    const teamId = team.id as string;
    bodyDriftTeams.push(teamId);
    // Trénink klubu nejvýš jednou za herní den, i když tick po pádu pokračuje.
    if (!(await steps.claim(`training:${teamId}`))) continue;
    // Trenér, vybavení a realizační tým visí na A-týmu — U21 nemá vlastní ani jedno.
    // Bez tohohle přesměrování trénoval dorost s výchozími hodnotami (trenér 40, vybavení 1,0),
    // tedy hůř než áčko, přestože právě u mládeže má rozvoj fungovat nejlíp.
    const clubId = (team.club_id as string) ?? teamId;

    // Týdenní plán {"1":"conditioning","3":"tactics"} — každý den může mít vlastní typ tréninku.
    // Dny v plánu určují i to, KDY se trénuje (den bez záznamu = volno). Prázdný plán →
    // původní chování: jeden training_type pro dny z training_days, jinak podle počtu tréninků.
    // Stejný rozpis zná hráč v SMS (messaging/attendance-pledge.ts), proto jeden výpočet.
    const dayPlan = parseTrainingPlan(team.training_plan as string | null, teamId);
    const { storedTrainingType, storedTrainingApproach, teamTrainingType, trainingWeekdays } = await import("./training");
    const teamTrainingDays = trainingWeekdays({
      user_id: team.user_id, training_type: (team.training_type as string | null) ?? null,
      training_sessions: (team.training_sessions as number | null) ?? null, training_days: (team.training_days as string | null) ?? null,
    }, dayPlan);
    const isTeamTrainingDay = teamTrainingDays.includes(dayOfWeek);
    // Typ pro DNEŠNÍ den — z plánu, jinak jednotný týmový typ.
    const rawTrainingType = dayPlan?.[dayOfWeek]?.type ?? teamTrainingType(team.training_type as string | null, team.user_id);
    const todayTrainingType = storedTrainingType(rawTrainingType);
    const trainingApproach = storedTrainingApproach(team.training_approach);
    if (rawTrainingType && rawTrainingType !== todayTrainingType) {
      logger.warn({ module: "daily-tick", teamId }, `neznámý typ tréninku ${rawTrainingType}, trénuje se kondice`);
    }
    if (team.training_approach && team.training_approach !== trainingApproach) {
      logger.warn({ module: "daily-tick", teamId }, `neznámý přístup k tréninku ${String(team.training_approach)}, platí vyvážený`);
    }
    const todayIntensity = dayPlan?.[dayOfWeek]?.intensity ?? "normal";
    // Týdenní zátěž pro spokojenost hráčů — tvrdý trénink váží víc než lehký.
    const { INTENSITY, trainingConditionDrain } = await import("./training");
    const weeklyLoad = dayPlan
      ? Object.values(dayPlan).reduce((sum, d) => sum + INTENSITY[d.intensity].load, 0)
      : teamTrainingDays.length;

    // V den zápasu se netrénuje — kluci jdou rovnou na hřiště. Dřív odpadal trénink
    // i den PŘED zápasem a při dvou zápasech týdně tím padly dvě třetiny tréninků;
    // proto se ruší jen samotný zápasový den. Šetření sil před zápasem si manažer
    // pořád řídí sám: lehkou intenzitou nebo volnem pro konkrétní hráče.
    const hraseDnesZapas = matchDayTeams.has(teamId);
    if (hraseDnesZapas && isTeamTrainingDay && todayTrainingType) {
      events.push({ type: "training_skipped", description: "Zápasový den, trénink odpadá" });
    }
    if (isTrainingDay && isTeamTrainingDay && todayTrainingType && !hraseDnesZapas) {
      try {
        // Volno od trenéra: hráči s life_context.$.trainingRest tento trénink vynechají
        // (žádný drain kondice, žádná zlepšení, žádné riziko absence). Zranění se nereportují
        // jako "volno" — ti netrénují kvůli zranění tak jako tak.
        const restedResult = await env.DB.prepare(
          `SELECT id, first_name, last_name FROM players WHERE team_id = ? AND (status IS NULL OR status = 'active')
             AND id NOT IN (SELECT player_id FROM injuries WHERE days_remaining > 0)
             AND json_extract(life_context, '$.trainingRest') = 1`,
        ).bind(teamId).all<{ id: string; first_name: string; last_name: string }>()
          .catch((e) => { logger.warn({ module: "daily-tick", teamId }, "load training rest", e); return { results: [] as Array<{ id: string; first_name: string; last_name: string }> }; });
        const restedPlayers = restedResult.results.map((r) => ({ playerId: r.id, playerName: `${r.first_name} ${r.last_name}` }));

        // Vyloučit zraněné — zraněný hráč netrenuje (předtím byl pre-existing bug, šel do simulátoru).
        const playersResult = await env.DB.prepare(
          `SELECT * FROM players WHERE team_id = ? AND (status IS NULL OR status = 'active')
             AND id NOT IN (SELECT player_id FROM injuries WHERE days_remaining > 0)
             AND COALESCE(json_extract(life_context, '$.trainingRest'), 0) != 1
           ORDER BY overall_rating DESC`,
        ).bind(teamId).all();

        // Volno je vyčerpáno tímto tréninkem — smazat flag hned (nepodmíněně, WHERE je no-op
        // bez flagů). Kdyby clear běžel až na konci try bloku, transientní chyba mezi tím
        // by flag nechala žít a hráč by dostal volno opakovaně.
        await env.DB.prepare(
          `UPDATE players SET life_context = json_remove(life_context, '$.trainingRest') WHERE team_id = ? AND json_extract(life_context, '$.trainingRest') IS NOT NULL`,
        ).bind(teamId).run().catch((e) => logger.warn({ module: "daily-tick", teamId }, "clear training rest", e));

        const squad = playersResult.results.map((row) => {
          const skills = JSON.parse(row.skills as string);
          const personality = JSON.parse(row.personality as string);
          const lifeContext = JSON.parse(row.life_context as string);
          const physical = row.physical ? JSON.parse(row.physical as string) : {};
          // Stropy růstu z skills_max ({attr: {current, maxPotential}}) — trénink
          // nesmí atribut přetáhnout přes vygenerovaný potenciál hráče.
          let skillCaps: Record<string, number> | undefined;
          if (row.skills_max) {
            try {
              const sm = JSON.parse(row.skills_max as string) as Record<string, { maxPotential?: number }>;
              skillCaps = {};
              for (const [attr, v] of Object.entries(sm)) {
                if (v && typeof v.maxPotential === "number") skillCaps[attr] = v.maxPotential;
              }
            } catch (e) { logger.warn({ module: "daily-tick", teamId }, "parse skills_max", e); }
          }
          return {
            skillCaps,
            hiddenTalent: (row.hidden_talent as number) ?? 0,
            firstName: row.first_name as string, lastName: row.last_name as string,
            age: row.age as number, position: row.position as "GK" | "DEF" | "MID" | "FWD",
            speed: skills.speed, technique: skills.technique, shooting: skills.shooting,
            passing: skills.passing, heading: skills.heading ?? 0, defense: skills.defense,
            goalkeeping: skills.goalkeeping ?? 0,
            vision: skills.vision ?? 30,
            creativity: skills.creativity ?? 30,
            setPieces: skills.setPieces ?? 30,
            stamina: physical.stamina ?? skills.stamina ?? skills.speed,
            strength: physical.strength ?? skills.strength ?? skills.defense,
            injuryProneness: injuryPronenessOf(physical, personality),
            discipline: personality.discipline,
            patriotism: personality.patriotism, alcohol: personality.alcohol,
            temper: personality.temper, occupation: lifeContext.occupation ?? "",
            bodyType: isBodyType(physical.bodyType) ? physical.bodyType : "normal", avatarConfig: {} as any,
            condition: lifeContext.condition ?? 100, morale: lifeContext.morale ?? 50,
            preferredFoot: "right" as const, preferredSide: "center" as const,
            leadership: personality.leadership ?? 30, workRate: personality.workRate ?? 50,
            aggression: personality.aggression ?? 40, consistency: personality.consistency ?? 50,
            clutch: personality.clutch ?? 50,
            isCelebrity: !!(row.is_celebrity as number), celebrityType: personality.celebrityType,
            transferUnrest: lifeContext.transferUnrest?.level ?? 0,
            leftOutSulk: isSulking(lifeContext.leftOutSulk, effectiveDate.toISOString(), teamId),
            // Co hráč trenérovi v SMS slíbil na dnešní trénink (messaging/attendance-pledge.ts).
            attendancePledge: trainingPledgeIntent(lifeContext.trainingPledge, effectiveDate.toISOString(), teamId),
            // „Nepřijdu“, o které si řekl sám trenér: volno, ne vynechaný trénink.
            attendancePledgeRest: excusedByCoach(lifeContext.trainingPledge, effectiveDate.toISOString(), teamId),
          };
        });

        const { calculateEffects } = await import("../equipment/equipment-generator");
        const equip = await env.DB.prepare("SELECT * FROM equipment WHERE team_id = ?")
          .bind(clubId).first<Record<string, unknown>>().catch((e) => { logger.warn({ module: "daily-tick" }, "fetch equipment", e); return null; });

        let equipMul = 1.0;
        let equipAttendanceBonus = 0;   // dodávka: lepší docházka na trénink
        let equipYouthMod = 0;          // kamera: rychlejší růst hráčů do 22 let
        let equipChemistryMod = 0;      // rozlišováky + tabule: chemie k taktickému tréninku
        if (equip) {
          const levels: Record<string, number> = {};
          const conditions: Record<string, number> = {};
          for (const [k, v] of Object.entries(equip)) {
            if (k.endsWith("_condition")) conditions[k] = v as number;
            else if (typeof v === "number" && k !== "id") levels[k] = v;
          }
          const eff = calculateEffects(levels, conditions);
          equipMul = eff.trainingMultiplier;
          // Tactics training dostává navíc bonus z bibs + tactics_board (jinak by se nikde neaplikoval)
          if (todayTrainingType === "tactics") {
            equipMul *= 1.0 + eff.tacticsTrainingBonus;
          }
          equipAttendanceBonus = eff.attendanceBonus;
          equipYouthMod = eff.youthTrainingMod;
          equipChemistryMod = eff.teamChemistryMod;
        }

        // Load manager attributes for training bonuses
        const mgr = await env.DB.prepare("SELECT coaching, discipline, youth_development FROM managers WHERE team_id = ?")
          .bind(clubId).first<{ coaching: number; discipline: number; youth_development: number }>().catch((e) => { logger.warn({ module: "daily-tick" }, "load manager for training", e); return null; });
        const mgrBonus = { coaching: mgr?.coaching ?? 40, discipline: mgr?.discipline ?? 40, youthDev: mgr?.youth_development ?? 40 };

        // Staff efekty na trénink (asistent, trenér mládeže, trenér brankářů, kondiční trenér)
        const { calculateStaffEffects } = await import("../staff/staff-effects");
        const staffTrainRows = await env.DB.prepare(
          "SELECT role, first_name, last_name, coaching, medicine, maintenance, judgement, communication, work_rate, charm FROM staff_members WHERE team_id = ?"
        ).bind(clubId).all<{ role: string; first_name: string; last_name: string; coaching: number; medicine: number; maintenance: number; judgement: number; communication: number; work_rate: number; charm: number }>()
          .catch((e) => { logger.warn({ module: "daily-tick" }, "load staff for training", e); return { results: [] as never[] }; });
        const staffFx = calculateStaffEffects(staffTrainRows.results);

        // Trenér na kurzu trenérské školy: trénink vede asistent (nebo kdokoli z výboru).
        // Koučink a disciplína pro dnešní trénink klesnou k zástupci; zápasy se to netýká.
        const { isCoachAway } = await import("../coach/courses");
        let coachAway: { standInName: string | null } | null = null;
        if (mgr && await isCoachAway(env.DB, clubId)) {
          const { coachAwayImpact, assistantEffectiveness } = await import("@okresni-masina/shared");
          const asistent = staffTrainRows.results.find((r) => r.role === "asistent");
          // Stejný výpočet ukazuje trenérovi potvrzení přihlášky na kurz (záložka Vzdělání).
          const away = coachAwayImpact(mgrBonus, asistent ? assistantEffectiveness(asistent.coaching, asistent.communication) : null);
          mgrBonus.coaching = away.coachingAway;
          mgrBonus.discipline = away.disciplineAway;
          coachAway = { standInName: asistent ? `${asistent.first_name} ${asistent.last_name}` : null };
        }
        equipMul *= staffFx.trainingMultiplier;
        equipAttendanceBonus += staffFx.trainingAttendanceBonus;
        // Trenér mládeže, který vede i žáky akademie, má na dorost a mladé jen polovinu času
        const { staffSplitFactor } = await import("../academy/service");
        equipYouthMod += staffFx.youthTrainingMod * (await staffSplitFactor(env.DB, clubId));

        const rng = createRng(teamSeed(teamId, now.getTime(), "training"));
        // Vzdálenost dojíždění po indexech kádru. Dřív se místo ní předávalo undefined,
        // takže postih docházky za dojíždění ani výmluvy „nejede autobus" nikdy neplatily
        // a bonus dodávky k docházce nic nevyrovnával.
        const commuteKms = playersResult.results.map((row) => (row.commute_km as number) ?? 0);

        // Den výslechu nebo soudu (spec 17b): hráč na trénink nepřijde. Vyřazení ze zápasů trénink nezakazuje.
        // Herní den je `effectiveDate` (kanonický den ticku) — `team.game_date` tenhle dotaz (řádek ~192)
        // vůbec nenačítá, takže by byl `undefined` a `.slice` uvnitř `nactiIncidentniAbsence` shodilo
        // trénink celého lidského týmu do catch bloku.
        const { nactiIncidentniAbsence, duvodyNaTrenink, nactiDruhyHracu } = await import("../incidents/absence-hracu");
        const hraciIds = playersResult.results.map((row) => row.id as string);
        const incidentniDuvody = duvodyNaTrenink(
          hraciIds,
          await nactiIncidentniAbsence(env.DB, teamId, effectiveDate.toISOString()),
        );
        // Životní situace (spec 17b): kdo je bez práce nebo se rozvádí, chodí radši na trénink; dluhy naopak berou čas.
        const druhy = await nactiDruhyHracu(env.DB, teamId, effectiveDate.toISOString());
        // Dobrovolník z áčka, který trénuje žáky, chodí na trénink áčka méně (academy/service.ts)
        const { volunteerCoachId } = await import("../academy/service");
        const youthCoachId = await volunteerCoachId(env.DB, teamId);
        const situaceHracu = hraciIds.map((id) => id === youthCoachId ? [...(druhy.get(id) ?? []), "youth_coach"] : druhy.get(id));
        // Individuální plány (úkoly trenéra mládeže a trenéra brankářů, staff/staff-tasks.ts).
        const { loadIndividualTrainingMuls } = await import("../staff/staff-tasks");
        const planMuls = await loadIndividualTrainingMuls(env.DB, teamId);
        const individualMul = hraciIds.map((id) => planMuls.get(id));

        // Okres klubu: mladí se omlouvají diskotékou v jeho městech (events/youth-excuses.ts)
        const districtRow = await env.DB.prepare("SELECT v.district FROM teams t JOIN villages v ON v.id = t.village_id WHERE t.id = ?")
          .bind(team.club_id ?? teamId).first<{ district: string | null }>()
          .catch((e) => { logger.warn({ module: "daily-tick", teamId }, "district for training excuses", e); return null; });
        // Pravidlo „kdo nechodí, nehraje“ v klubu (messaging/coach-rules.ts): kabina chodí víc.
        const { applyLapsAtTraining, missedTrainingStmt, trainingRuleBonus } = await import("../messaging/coach-rules");
        equipAttendanceBonus += await trainingRuleBonus(env.DB, clubId)
          .catch((e) => { logger.warn({ module: "daily-tick", teamId }, "pravidlo docházky", e); return 0; });
        // Sazebník pokut kabiny (fines/): jen lidské áčko, U21 sazebník nemá.
        const finesTeam = team.user_id !== "ai" && clubId === teamId;
        const trainingDay = effectiveDate.toISOString().slice(0, 10);
        const fineEffects = finesTeam
          ? await (await import("../fines/detect")).trainingFineEffects(env.DB, teamId, trainingDay,
            squad.map((p, i) => ({ id: playersResult.results[i].id as string, discipline: Number((p as { discipline?: number }).discipline ?? 50), temper: Number((p as { temper?: number }).temper ?? 50) })))
            .catch((e) => { logger.warn({ module: "daily-tick", teamId }, "účinek sazebníku na trénink", e); return undefined; })
          : undefined;
        const result = simulateTraining(rng, squad, {
          type: todayTrainingType ?? "conditioning",
          intensity: todayIntensity,
          weeklyLoad,
          approach: trainingApproach,
          sessionsPerWeek: (team.training_sessions as number) ?? 2,
        }, commuteKms, equipMul, mgrBonus,
          { attendanceBonus: equipAttendanceBonus, youthTrainingMod: equipYouthMod, gkTrainingMul: staffFx.gkTrainingMul, individualMul },
          // Počasí tréninkového dne — týž zdroj jako předpověď a zápas.
          trainingWeather?.weather,
          incidentniDuvody,
          situaceHracu,
          districtRow?.district ?? undefined,
          fineEffects,
          trainingWeather?.temperature);

        const attendanceWithNames = result.attendance.map((a) => ({
          playerId: playersResult.results[a.playerIndex].id as string,
          playerName: `${squad[a.playerIndex].firstName} ${squad[a.playerIndex].lastName}`,
          attended: a.attended,
          reason: a.reason,
        }));
        const improvementsWithNames = result.improvements.map((imp) => ({
          playerId: playersResult.results[imp.playerIndex].id as string,
          playerName: `${squad[imp.playerIndex].firstName} ${squad[imp.playerIndex].lastName}`,
          attribute: imp.attribute,
          change: imp.change,
        }));

        // Reakce hráčů na nastavení tréninku (zátěž, přístup) — simulace je spočítala,
        // ale bez tohohle zápisu by zůstaly jen v paměti a morálka by se nikdy nezměnila.
        const moraleWithNames = result.moraleChanges.map((m) => ({
          playerId: playersResult.results[m.playerIndex].id as string,
          playerName: `${squad[m.playerIndex].firstName} ${squad[m.playerIndex].lastName}`,
          change: m.change,
          reason: m.reason,
        }));
        if (moraleWithNames.length > 0) {
          const moraleStmts = result.moraleChanges.map((m) =>
            env.DB.prepare(
              "UPDATE players SET life_context = json_set(life_context, '$.morale', ?) WHERE id = ?",
            ).bind(Math.round(squad[m.playerIndex].morale), playersResult.results[m.playerIndex].id as string),
          );
          for (let i = 0; i < moraleStmts.length; i += 40) {
            await env.DB.batch(moraleStmts.slice(i, i + 40))
              .catch((e) => logger.warn({ module: "daily-tick", teamId }, "save training morale", e));
          }
        }

        const summary = {
          attendance: attendanceWithNames,
          improvements: improvementsWithNames,
          teamChemistry: result.teamChemistry,
          moraleChanges: moraleWithNames,
          // Kdo dnes v kabině táhl mladé nahoru — ať je vidět, že se veterán vyplácí
          mentor: result.mentor
            ? {
                playerId: playersResult.results[result.mentor.playerIndex].id as string,
                playerName: `${squad[result.mentor.playerIndex].firstName} ${squad[result.mentor.playerIndex].lastName}`,
                bonusPct: result.mentor.bonusPct,
              }
            : null,
          attendedCount: attendanceWithNames.filter((a) => a.attended).length,
          totalCount: attendanceWithNames.length,
          rested: restedPlayers,
          day: effectiveDate.toLocaleDateString("cs", { weekday: "long", timeZone: "UTC" }),
          // Trenér byl na kurzu — trénink vedl zástupce.
          coachAway,
        };

        await env.DB.prepare(
          "UPDATE teams SET last_training_at = ?, last_training_result = ? WHERE id = ?"
        ).bind(now.toISOString(), JSON.stringify(summary), teamId).run();

        // Tactics training → +2 pro aktuálně preferovanou formaci (nejnovější uložená lineup)
        if (todayTrainingType === "tactics") {
          try {
            const lastLineup = await env.DB.prepare(
              "SELECT formation FROM lineups WHERE team_id = ? AND is_auto = 0 ORDER BY submitted_at DESC, id ASC LIMIT 1"
            ).bind(teamId).first<{ formation: string }>();
            const form = lastLineup?.formation;
            if (form) {
              const { applyTrainingBoost } = await import("../engine/chemistry");
              // Chemie z vybavení (rozlišováky + taktická tabule) — dřív mrtvý efekt, teď reálný boost
              await applyTrainingBoost(env.DB, teamId, form, equipChemistryMod);
            }
          } catch (e) {
            logger.warn({ module: "daily-tick" }, "tactics training boost", e);
          }
        }

        // Persist skill changes to DB + recalculate wages + log training
        // Zkušenost za odtrénovaný den. Sbírá se hlavně v zápasech, tohle je doplněk —
        // šance je řádově menší, aby trénink nenahradil odehrané minuty.
        for (const att of result.attendance) {
          if (!att.attended) continue;
          const row = playersResult.results[att.playerIndex];
          if (!row) continue;
          const age = row.age as number;
          if (rng.random() >= trainingExperienceChance(age)) continue;

          const expSkills = JSON.parse(row.skills as string);
          const current = (expSkills.experience as number) ?? 0;
          if (current >= 100) continue;
          expSkills.experience = current + 1;
          row.skills = JSON.stringify(expSkills); // ať navazující zápisy vychází z aktuální hodnoty
          await env.DB.prepare("UPDATE players SET skills = ? WHERE id = ?")
            .bind(row.skills, row.id as string).run()
            .catch((e) => logger.warn({ module: "daily-tick" }, "gain training experience", e));
        }

        // Zlepšení se ukládají PO HRÁČÍCH, ne po jednotlivých bodech.
        //
        // Dřív se každé zlepšení zapisovalo vlastním UPDATEm a základ si pokaždé znovu
        // rozparsovalo z řádku staženého na začátku dne. Kdo se za jeden trénink zlepšil
        // ve dvou dovednostech, přišel o tu první — druhý zápis vyšel ze staré verze
        // a přepsal ji. Naměřeno na produkci: 433 dvojic hráč–dovednost mělo v `skills`
        // nižší hodnotu, než jaká stála v posledním záznamu tréninkového logu.
        //
        // Výdrž a síla ten problém neměly, protože mají vlastní příkaz do `physical`,
        // který nikdo nepřepsal. Tím se ale obě kopie rozešly — a hodnocení čte `skills`,
        // takže hráč viděl v profilu sílu, kterou mu rating nezapočítal (1009 hráčů).
        const podleHrace = new Map<number, typeof result.improvements>();
        for (const imp of result.improvements) {
          const dosud = podleHrace.get(imp.playerIndex);
          if (dosud) dosud.push(imp);
          else podleHrace.set(imp.playerIndex, [imp]);
        }

        for (const [playerIndex, zlepseni] of podleHrace) {
          const row = playersResult.results[playerIndex];
          const player = squad[playerIndex];
          const playerId = row.id as string;
          const skills = JSON.parse(row.skills as string);
          const physical = row.physical ? JSON.parse(row.physical as string) : {};

          // `player[atribut]` drží až KONEČNOU hodnotu po všech bodech za dnešek. Aby log
          // nehlásil u každého bodu tentýž skok, dopočítá se výchozí hodnota odečtením
          // celého dnešního přírůstku a pak se jde krok po kroku.
          const celkem = new Map<string, number>();
          for (const imp of zlepseni) celkem.set(imp.attribute, (celkem.get(imp.attribute) ?? 0) + imp.change);
          const beziciHodnota = new Map<string, number>();
          for (const [atribut, zmena] of celkem) {
            beziciHodnota.set(atribut, ((player[atribut as keyof typeof player] as number) ?? 0) - zmena);
          }

          const logy: { attribute: string; old: number; nova: number; change: number }[] = [];
          for (const imp of zlepseni) {
            const pred = beziciHodnota.get(imp.attribute) ?? 0;
            const po = pred + imp.change;
            beziciHodnota.set(imp.attribute, po);
            logy.push({ attribute: imp.attribute, old: pred, nova: po, change: imp.change });
            skills[imp.attribute] = po;
            // Výdrž a síla drží pravdu v `physical` — zápasový engine je čte odtamtud.
            if (imp.attribute === "stamina" || imp.attribute === "strength") physical[imp.attribute] = po;
          }

          const skillsJson = JSON.stringify(skills);
          const physicalJson = JSON.stringify(physical);
          // Ať navazující zápisy v tomhle ticku vychází z aktuálních hodnot, ne ze starých.
          row.skills = skillsJson;
          row.physical = physicalJson;

          // Přepočítat hodnocení z aktuálních atributů. Dřív se přičítalo ±1 za každý
          // natrénovaný bod, jenže hodnocení je vážený průměr ~10 atributů — jeden bod v něm
          // váží 0,03–0,15. Ratingy tak utíkaly nahoru řádově rychleji než skutečná síla
          // hráče (naměřeno 0,88 bodu na trénink místo ~0,1).
          const skillsMaxForRating = row.skills_max ? JSON.parse(row.skills_max as string) : undefined;
          const computed = overallRatingFromFlat(
            row.position as string,
            skills,
            physical,
            (row.hidden_talent as number) ?? 0,
            skillsMaxForRating,
          );

          const zapisy: D1PreparedStatement[] = [
            env.DB.prepare("UPDATE players SET skills = ?, physical = ? WHERE id = ?")
              .bind(skillsJson, physicalJson, playerId),
          ];

          // null = hráč nemá dost vyplněných atributů (část brankářů). Hodnocení ani mzdy
          // se pak nedotýkáme — dřív by tu drift pokračoval, teď se prostě nic nestane.
          if (computed !== null) {
            const newRating = Math.max(1, computed);

            // Mzdu posunout jen v poměru, v jakém se změnilo hodnocení. Přepsat ji holým
            // vzorcem nejde — smazalo by to vyjednané navýšení (unrest „raise_wage" ho
            // slibuje trvale) a hráčům pod vzorcem by naopak samo od sebe přidalo.
            const baseWageFor = (r: number) => Math.round(10 + (r / 100) * 400);
            const oldRating = (row.overall_rating as number) ?? newRating;
            const oldWage = (row.weekly_wage as number) ?? 0;
            const oldBase = baseWageFor(oldRating);
            const newWage = oldWage > 0 && oldBase > 0
              ? Math.round(oldWage * (baseWageFor(newRating) / oldBase))
              : baseWageFor(newRating);

            row.overall_rating = newRating;
            zapisy.push(
              env.DB.prepare("UPDATE players SET overall_rating = ?, weekly_wage = ? WHERE id = ?")
                .bind(newRating, newWage, playerId),
            );
          }

          for (const l of logy) {
            zapisy.push(
              env.DB.prepare(
                "INSERT INTO training_log (player_id, team_id, attribute, old_value, new_value, change, training_type, game_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
              ).bind(playerId, teamId, l.attribute, l.old, l.nova, l.change, todayTrainingType ?? "conditioning", effectiveDate.toISOString()),
            );
          }

          await env.DB.batch(zapisy).catch((e) => logger.warn({ module: "daily-tick" }, "ulozit vysledek treninku", e));
        }

        // Trénink ubírá kondici těm, kdo přišli (podle typu, training.ts).
        // Kondiční trenér snižuje úbytek kondice z tréninku (min 1 bod)
        const baseDrain = trainingConditionDrain(todayTrainingType) * INTENSITY[todayIntensity].drain;
        const condDrain = Math.max(1, Math.round(baseDrain * (1 - staffFx.conditionDrainReduction)));
        const { logConditionStmt } = await import("../lib/condition-log");
        for (const a of result.attendance) {
          const playerRow = playersResult.results[a.playerIndex];
          const playerId = playerRow.id as string;
          if (a.attended) {
            // Pre-fetch starou condition pro log entry — single round-trip stačí, condDrain je deterministický.
            const oldCondLc = (() => { try { return JSON.parse(playerRow.life_context as string); } catch { return null; } })();
            const oldCond = oldCondLc?.condition ?? 100;
            const newCond = Math.max(5, oldCond - condDrain);
            const stmts: D1PreparedStatement[] = [
              env.DB.prepare(
                `UPDATE players SET life_context = json_set(life_context, '$.condition', MAX(5, json_extract(life_context, '$.condition') - ?)) WHERE id = ?`,
              ).bind(condDrain, playerId),
            ];
            if (newCond !== oldCond) {
              stmts.push(logConditionStmt(env.DB, playerId, teamId, oldCond, newCond, "training", `Trénink: ${trainingTypeLabel(todayTrainingType)} (${INTENSITY[todayIntensity].label.toLowerCase()})`));
            }
            await env.DB.batch(stmts).catch((e) => logger.warn({ module: "daily-tick" }, "drain condition after training", e));
          } else if (a.reason) {
            // Neúčast → uložit absence na life_context (vyčistí se následující den)
            const absencePayload = JSON.stringify({ reason: a.reason, category: "training", date: now.toISOString().slice(0, 10) });
            await env.DB.batch([
              env.DB.prepare(
                `UPDATE players SET life_context = json_set(life_context, '$.absence', json(?)) WHERE id = ?`
              ).bind(absencePayload, playerId),
              // Kdo kdy vynechal trénink: pravidlo „kdo nechodí, nehraje“ (messaging/coach-rules.ts).
              // Volno od trenéra („dej si pauzu“) se jako vynechaný trénink nepočítá.
              ...(a.restByCoach ? [] : [missedTrainingStmt(env.DB, playerId, playerRow.life_context, effectiveDate.toISOString())]),
            ]).catch((e) => logger.warn({ module: "daily-tick" }, "set training absence", e));
          }
        }

        // Trestná kolečka z chatu: kdo je má a přišel, odběhá je, nebo odmítne (messaging/coach-rules.ts).
        // Kondice za kolečka až po regeneraci a bonusech z vybavení (krok laps-fatigue níž), jinak ji smažou.
        await applyLapsAtTraining(env.DB, {
          clubTeamId: clubId, teamId, gameDay: effectiveDate.toISOString(),
          attended: new Map(result.attendance.map((a) => [playersResult.results[a.playerIndex].id as string, a.attended])),
          deferCondition: true,
        }).catch((e) => logger.warn({ module: "daily-tick", teamId }, "trestná kolečka", e));

        // Sliby docházky z SMS: splněné a porušené se zapíšou, omluvu a vztah vyřídí
        // denní běh v 10:00 (settleAttendancePledges), ať hráč nepíše ve čtyři ráno.
        const pledgeStmts: D1PreparedStatement[] = [];
        for (const a of result.attendance) {
          if (!a.pledge) continue;
          const row = playersResult.results[a.playerIndex];
          const stored = lifeOf(row.life_context).trainingPledge as TrainingPledge | undefined;
          const outcome = stored ? pledgeOutcome(stored, effectiveDate.toISOString(), a.attended) : null;
          if (!outcome) continue;
          pledgeStmts.push(env.DB.prepare(
            "UPDATE players SET life_context = json_set(life_context, '$.trainingPledge.outcome', ?, '$.trainingPledge.outcomeDay', ?) WHERE id = ?",
          ).bind(outcome, effectiveDate.toISOString().slice(0, 10), row.id as string));
        }
        if (pledgeStmts.length > 0) {
          await env.DB.batch(pledgeStmts).catch((e) => logger.warn({ module: "daily-tick", teamId }, "výsledek slibů docházky", e));
        }

        // Update cumulative training attendance
        try {
          const attRow = await env.DB.prepare("SELECT training_attendance FROM teams WHERE id = ?")
            .bind(teamId).first<{ training_attendance: string }>().catch((e) => { logger.warn({ module: "daily-tick" }, "load training_attendance", e); return null; });
          const attData: Record<string, { attended: number; total: number }> = (() => {
            try { return JSON.parse(attRow?.training_attendance ?? "{}"); } catch { return {}; }
          })();
          for (const a of result.attendance) {
            const pid = playersResult.results[a.playerIndex]?.id as string;
            if (!pid) continue;
            if (!attData[pid]) attData[pid] = { attended: 0, total: 0 };
            attData[pid].total++;
            if (a.attended) attData[pid].attended++;
          }
          await env.DB.prepare("UPDATE teams SET training_attendance = ? WHERE id = ?")
            .bind(JSON.stringify(attData), teamId).run();
        } catch (e) {
          logger.warn({ module: "daily-tick" }, "training attendance tracking failed", e);
        }

        // Pokuty ze sazebníku za vynechaný trénink. Reakci hráče pošle hodinový běh telefonu.
        if (finesTeam) {
          const { applyTrainingFines } = await import("../fines/detect");
          await applyTrainingFines(env.DB, teamId, trainingDay, result.attendance.map((a) => ({
            playerId: playersResult.results[a.playerIndex].id as string,
            attended: a.attended, reason: a.reason, restByCoach: a.restByCoach, pledge: a.pledge,
          }))).catch((e) => logger.error({ module: "daily-tick", teamId }, "pokuty z tréninku", e));
        }

        events.push({
          type: "training",
          description: `Trénink: ${summary.attendedCount}/${summary.totalCount} hráčů, ${improvementsWithNames.length} zlepšení${restedPlayers.length > 0 ? `, ${restedPlayers.length} volno` : ""}`,
          data: summary,
        });

        // Kdo dnes trénoval a jaký trénink, pro denní změnu váhy (bez náhody, nemění RNG).
        for (const a of result.attendance) {
          if (!a.attended) continue;
          const pid = playersResult.results[a.playerIndex]?.id as string | undefined;
          if (pid) trainedToday.set(pid, todayTrainingType === "conditioning" ? "conditioning" : "other");
        }
      } catch (e) {
        logger.error({ module: "daily-tick" }, `training failed for team ${teamId}`, e);
      }
    }
  }

  // ── Global ticks ──

  // Pitch degradation
  // Kluby se sekačkou (mower) jedou vlastním průchodem níž — tady se vynechají,
  // stejný idiom jako u grilu. Bez toho by jim trávník klesal dvakrát.
  // U21 hřiště drží správce (`stadium/u21-groundskeeper.ts`), denní úbytek se jim nepočítá.
  // Zavřená čekající liga nehraje a její trenéři nic nedělají (`league/waiting-league.ts`), trávník jí nechátrá.
  await steps.once("pitch-wear", async () => {
  await env.DB.prepare(
    `UPDATE stadiums SET pitch_condition = MAX(5, pitch_condition - 1) WHERE pitch_type = 'natural' AND team_id NOT IN (SELECT team_id FROM equipment WHERE mower > 0) AND team_id NOT IN (${U21_TEAMS_SQL}) AND team_id NOT IN (${WAITING_TEAMS_SQL})`
  ).run();
  await env.DB.prepare(
    `UPDATE stadiums SET pitch_condition = MAX(10, pitch_condition - 1) WHERE pitch_type = 'hybrid' AND (ABS(RANDOM()) % 2 = 0) AND team_id NOT IN (SELECT team_id FROM equipment WHERE mower > 0) AND team_id NOT IN (${U21_TEAMS_SQL}) AND team_id NOT IN (${WAITING_TEAMS_SQL})`
  ).run();
  });

  // Vlhkost půdy podle počasí DNEŠNÍHO dne, ne jen po zápase.
  //
  // Dřív se tu jen driftovalo k normálu, takže hřiště počasí vnímalo výhradně
  // v zápasový den — šest dní v týdnu ho déšť nenamočil a slunce nevysušilo.
  // Počasí je přitom vlastnost dne (`season/season-weather.ts`).
  await steps.once("pitch-weather", async () => {
  try {
    const { resolveWeatherForDate } = await import("./season-weather");
    const { moistureDaily, pitchFrostDamage, IRRIGATION_MOISTURE_GAIN } = await import("../stadium/pitch-moisture");

    // Den, do kterého svět právě vstupuje. `effectiveDate` je kanonický herní den ticku
    // a níž (řádek ~1002) se zapisuje do `teams.game_date`. Dřív se tu ten sloupec četl
    // z databáze, jenže v tomhle místě v něm ještě sedí VČEREJŠEK — trávníku tedy pršelo
    // o den dřív, než co hráč viděl v hlavičce. Počasí je pro celý okres stejné, takže
    // stačí jednou — ne dotaz na tým.
    const dnes = await resolveWeatherForDate(env.DB, effectiveDate.toISOString());

    // Péče o trávník běží i mimo zápas. Dřív se vyhodnocovala VÝHRADNĚ v zápasový
    // den (`stadium/pitch-wear.ts`), takže týden veder hřiště vypráhl a zavlažování
    // s tím nesvedlo nic, dokud se nehrálo doma. Denní sazba je udržovací (čtvrtina
    // zápasové), zápasový provoz se účtuje zvlášť — je to nárazový výkon na zápas.
    const { decideDailyPitchCare } = await import("../stadium/pitch-care");
    const { recordTransaction } = await import("./finance-processor");
    const denIso = effectiveDate.toISOString();

    const stadiony = await env.DB.prepare(
      `SELECT s.team_id, s.pitch_moisture, s.pitch_type, s.pitch_care_mode, t.budget,
              COALESCE(e.pitch_heating, 0) AS heating_level,
              COALESCE(e.pitch_irrigation, 0) AS irrigation_level
         FROM stadiums s
         JOIN teams t ON t.id = s.team_id
         LEFT JOIN equipment e ON e.team_id = s.team_id
        WHERE s.team_id NOT IN (${WAITING_TEAMS_SQL})`,
    ).all<{
      team_id: string; pitch_moisture: number | null; pitch_type: string | null;
      pitch_care_mode: string | null; budget: number;
      heating_level: number; irrigation_level: number;
    }>();

    // Mráz odlamuje drny — jediné počasí, které ubírá přímo kvalitu trávníku.
    const mraz = pitchFrostDamage(dnes?.weather);
    let zmrzlo = 0;

    for (const row of stadiony.results ?? []) {
      const pece = decideDailyPitchCare({
        weather: dnes?.weather,
        mode: (row.pitch_care_mode as PitchCareMode) ?? "auto",
        heatingLevel: row.heating_level ?? 0,
        irrigationLevel: row.irrigation_level ?? 0,
        budget: row.budget ?? 0,
      });

      if (pece.cost > 0) {
        await recordTransaction(
          env.DB, row.team_id, "pitch_repair", -pece.cost,
          pece.service === "heating" ? "Vyhřívání trávníku (denní provoz)" : "Zavlažování hřiště (denní provoz)",
          denIso,
        ).catch((e) => logger.warn({ module: "daily-tick" }, "uctovani denni pece o travnik", e));
      }

      // Zavlažování dotuje půdu i v den bez zápasu — stejný přírůstek jako po zápase.
      // Umělá tráva drží normál (stadium/pitch-moisture.ts), zálivka ji nenamočí.
      const zavlazeno = pece.service === "irrigation" && row.pitch_type !== "artificial" ? IRRIGATION_MOISTURE_GAIN : 0;
      const novaVlhkost = Math.max(0, Math.min(100,
        moistureDaily(row.pitch_moisture ?? 50, dnes?.weather, {
          artificial: row.pitch_type === "artificial",
          heatingLevel: pece.service === "heating" ? row.heating_level ?? 0 : 0,
        }) + zavlazeno,
      ));

      // Zapnuté vyhřívání drží plochu rozmrzlou, takže mráz drny neláme. Bez něj
      // (nebo když na provoz nezbylo) si zimu hřiště odnese — přesně to je ta volba
      // „zaplatím, nebo to risknu", kvůli které vyhřívání ve hře je.
      const chranenoMrazem = pece.service === "heating";
      const ubere = mraz > 0 && row.pitch_type !== "artificial" && !chranenoMrazem ? mraz : 0;
      if (ubere > 0) zmrzlo++;

      if (novaVlhkost !== row.pitch_moisture || ubere > 0) {
        await env.DB.prepare(
          "UPDATE stadiums SET pitch_moisture = ?, pitch_condition = MAX(5, pitch_condition - ?) WHERE team_id = ?",
        ).bind(novaVlhkost, ubere, row.team_id).run();
      }
    }

    if (zmrzlo > 0) {
      events.push({ type: "pitch", description: `Mráz ubral ${zmrzlo} trávníkům ${mraz} bod kondice` });
    }
  } catch (e) {
    logger.error({ module: "daily-tick" }, "denni vliv pocasi na travnik", e);
  }
  });

  // Sekačka: trávník některé dny nechátrá vůbec. Šance = pitchCareMod (0–90 %),
  // takže Lv3 v dobrém stavu udrží hřiště skoro pořád.
  await steps.once("pitch-mower", async () => {
  try {
    const mowers = await env.DB.prepare(
      `SELECT team_id, mower, mower_condition FROM equipment WHERE mower > 0 AND team_id NOT IN (${WAITING_TEAMS_SQL})`,
    ).all<{ team_id: string; mower: number; mower_condition: number }>();
    for (const row of mowers.results ?? []) {
      const skipPct = Math.round(row.mower * (row.mower_condition / 100) * 30);
      await env.DB.prepare(
        `UPDATE stadiums SET pitch_condition = MAX(5, pitch_condition - 1)
          WHERE team_id = ? AND pitch_type IN ('natural','hybrid') AND (ABS(RANDOM()) % 100) >= ?`
      ).bind(row.team_id, skipPct).run();
    }
  } catch (e) {
    logger.warn({ module: "daily-tick" }, "mower pitch care", e);
  }
  });

  // Správce U21 hřiště: až po mrazu a sekačce, ať den končí spraveným trávníkem.
  await steps.once("pitch-u21-groundskeeper", async () => {
  try {
    const maintained = await maintainU21Pitches(env.DB);
    if (maintained > 0) events.push({ type: "pitch", description: `Správce U21 hřišť dnes pracoval na ${maintained}` });
  } catch (e) {
    logger.warn({ module: "daily-tick" }, "spravce u21 hriste", e);
  }
  });

  // Equipment condition degradation (slow — 1-2 points per day for used items).
  // team_van ZÁMĚRNĚ vynechán: jeho kondice ovlivňuje commuteMod, který musí zůstat stejný
  // mezi day_before SMS a match_day simulací (jinak divergence absencí). Dodávku „opotřebí" jen zápas/nákup.
  await steps.once("equipment-wear", async () => {
  const equipCategories = ["balls", "jerseys", "training_cones", "first_aid", "boots_stock", "bibs", "goalkeeper_gear", "water_bottles", "tactics_board",
    "gym_corner", "training_wall", "club_grill", "fan_drums", "winter_gear", "video_setup", "laundry", "mower", "coffee_maker",
    "sports_drinks", "raffle", "pa_system", "trophy_case", "area_security", "nutrition"];

  // Pračka snižuje šanci na opotřebení všeho ostatního, takže kluby, co ji mají,
  // se z globálního průchodu vyjmou a dojedou zvlášť nižší pravděpodobností.
  const laundryTeams = await env.DB.prepare(
    "SELECT team_id, laundry, laundry_condition FROM equipment WHERE laundry > 0"
  ).all<{ team_id: string; laundry: number; laundry_condition: number }>()
    .catch((e) => { logger.warn({ module: "daily-tick" }, "fetch laundry teams", e); return { results: [] }; });

  // Šance na -1 bod za den. Při 50 % trvala cesta ze 100 na dno 190 dní, což je
  // půl roku reálného času — vybavení fakticky nechátralo. Na 100 % je to 95 dní
  // a údržba se stává rozhodnutím: buď platíš správce hřiště a pračku, nebo opravy.
  const DAILY_WEAR_CHANCE = 100;

  for (const cat of equipCategories) {
    await env.DB.prepare(
      `UPDATE equipment SET ${cat}_condition = MAX(5, ${cat}_condition - 1)
        WHERE ${cat} > 0 AND (ABS(RANDOM()) % 100) < ${DAILY_WEAR_CHANCE}
          AND team_id NOT IN (SELECT team_id FROM equipment WHERE laundry > 0)`
    ).run().catch((e) => logger.warn({ module: "daily-tick" }, "equipment condition degradation", e));
  }

  for (const row of laundryTeams.results ?? []) {
    const chance = Math.round(DAILY_WEAR_CHANCE * (1 - row.laundry * (row.laundry_condition / 100) * 0.15));
    for (const cat of equipCategories) {
      await env.DB.prepare(
        `UPDATE equipment SET ${cat}_condition = MAX(5, ${cat}_condition - 1)
          WHERE team_id = ? AND ${cat} > 0 AND (ABS(RANDOM()) % 100) < ?`
      ).bind(row.team_id, chance).run()
        .catch((e) => logger.warn({ module: "daily-tick" }, "equipment degradation with laundry", e));
    }
  }
  });

  // Injury recovery
  await steps.once("injuries-recovery", async () => {
  await env.DB.prepare(
    "UPDATE injuries SET days_remaining = days_remaining - 1 WHERE days_remaining > 0"
  ).run();
  const healed = await env.DB.prepare(
    `SELECT p.id, p.team_id, p.first_name, p.last_name, i.days_total, i.is_fake, i.osobni_volno, i.description
     FROM injuries i JOIN players p ON i.player_id = p.id WHERE i.days_remaining <= 0`
  ).all<{ id: string; team_id: string; first_name: string; last_name: string; days_total: number | null; is_fake: number | null; osobni_volno: number | null; description: string | null }>()
    .catch((e) => { logger.warn({ module: "daily-tick" }, "fetch healed injuries", e); return { results: [] as never[] }; });
  // Doléčené zranění si hráč pamatuje (`lastInjury`), řádek v injuries se hned smaže. Bez toho
  // na „doufám, že už je ti líp" odepsal „žádné zranění nemám, to si pleteš" (prod 2026-10-17).
  if (healed.results.length > 0) {
    const healedAt = new Date().toISOString();
    await env.DB.batch(healed.results.map((h) => env.DB.prepare(
      "UPDATE players SET life_context = json_set(COALESCE(life_context, '{}'), '$.lastInjury', json(?)) WHERE id = ?",
    ).bind(JSON.stringify({
      description: h.description ?? "", days: h.days_total ?? 0, healedAt,
      volno: h.osobni_volno === 1, fake: h.is_fake === 1,
    }), h.id))).catch((e) => logger.warn({ module: "daily-tick" }, "zápis doléčeného zranění", e));
  }
  await env.DB.prepare("DELETE FROM injuries WHERE days_remaining <= 0").run();

  if (healed.results.length > 0) {
    events.push({
      type: "injury_healed",
      description: `Vyléčeno: ${healed.results.map((r) => `${r.first_name} ${r.last_name}`).join(", ")}`,
    });
  }

  // Condition recovery: stamina-based + age modifier
  // Young players recover faster, older players slower
  // newCondSql musí být IDENTICKÝ se SQL v UPDATE — log se počítá ze stejného výrazu.
  // Sazbu opakuje `dailyConditionRecovery` (league/catch-up-round.ts) pro kola hraná po termínu.
  const recoveryNewCondSql = `MIN(100, json_extract(life_context, '$.condition') +
    (CASE
      WHEN COALESCE(json_extract(physical, '$.stamina'), json_extract(skills, '$.stamina'), 40) >= 75 THEN 20
      WHEN COALESCE(json_extract(physical, '$.stamina'), json_extract(skills, '$.stamina'), 40) >= 50 THEN 16
      WHEN COALESCE(json_extract(physical, '$.stamina'), json_extract(skills, '$.stamina'), 40) >= 25 THEN 13
      ELSE 10
    END)
    +
    (CASE
      WHEN age <= 21 THEN 3
      WHEN age <= 25 THEN 1
      WHEN age <= 30 THEN 0
      WHEN age <= 35 THEN -1
      ELSE -3
    END))`;
  // Log před UPDATE (žádné race v rámci jednoho ticku — daily-tick je idempotentní)
  await env.DB.prepare(
    `INSERT INTO condition_log (player_id, team_id, old_value, new_value, delta, source, description)
     SELECT id, team_id,
       json_extract(life_context, '$.condition'),
       ${recoveryNewCondSql},
       ${recoveryNewCondSql} - json_extract(life_context, '$.condition'),
       'recovery', 'Denní regenerace'
     FROM players
     WHERE json_extract(life_context, '$.condition') IS NOT NULL
       AND ${recoveryNewCondSql} != json_extract(life_context, '$.condition')`,
  ).run().catch((e) => logger.warn({ module: "daily-tick" }, "log recovery", e));
  await env.DB.prepare(
    `UPDATE players SET life_context = json_set(life_context, '$.condition', ${recoveryNewCondSql})`,
  ).run();
  events.push({ type: "recovery", description: "Regenerace kondice (dle staminy a věku)" });

  // Návrat po zranění: hráč, který byl delší dobu mimo, není rozehraný. Až do dneška
  // regenerace běžela i zraněným, takže se vraceli se 100 % kondice. Teď dostane kondici
  // podle délky zranění a zbytek dožene běžnou regenerací (+10 až +23 denně).
  // Předstírané zranění a osobní volno nerozehranost nenesou.
  const returnStmts: D1PreparedStatement[] = [];
  for (const h of healed.results) {
    if (h.is_fake || h.osobni_volno) continue;
    const target = injuryReturnCondition(h.days_total ?? 0);
    if (target >= 100) continue;
    returnStmts.push(
      env.DB.prepare(
        `INSERT INTO condition_log (player_id, team_id, old_value, new_value, delta, source, description)
         SELECT id, team_id, json_extract(life_context, '$.condition'), ?1,
                ?1 - json_extract(life_context, '$.condition'), 'injury_return', ?2
         FROM players WHERE id = ?3 AND json_extract(life_context, '$.condition') > ?1`,
      ).bind(target, `Po zranění (${h.days_total} dní) není rozehraný`, h.id),
      env.DB.prepare(
        `UPDATE players SET life_context = json_set(life_context, '$.condition', ?1)
         WHERE id = ?2 AND json_extract(life_context, '$.condition') > ?1`,
      ).bind(target, h.id),
    );
  }
  if (returnStmts.length > 0) {
    await env.DB.batch(returnStmts).catch((e) => logger.warn({ module: "daily-tick" }, "injury return condition", e));
  }
  });

  // Shower facility bonus: extra condition recovery per team
  await steps.once("shower-recovery", async () => {
  try {
    const { calculateFacilityEffects } = await import("../stadium/stadium-generator");
    const stadiums = await env.DB.prepare(
      "SELECT team_id, changing_rooms, showers, refreshments, stands, parking, fence FROM stadiums"
    ).all();
    for (const row of stadiums.results) {
      const facilities: Record<string, number> = {};
      for (const key of ["changing_rooms", "showers", "refreshments", "stands", "parking", "fence"]) {
        facilities[key] = (row[key] as number) ?? 0;
      }
      const fx = calculateFacilityEffects(facilities);
      if (fx.conditionRegenBonus > 0) {
        await env.DB.prepare(
          `INSERT INTO condition_log (player_id, team_id, old_value, new_value, delta, source, description)
           SELECT id, team_id,
             json_extract(life_context, '$.condition'),
             MIN(100, json_extract(life_context, '$.condition') + ?),
             MIN(100, json_extract(life_context, '$.condition') + ?) - json_extract(life_context, '$.condition'),
             'facility', 'Bonus z vybavení (sprchy)'
           FROM players
           WHERE team_id = ?
             AND json_extract(life_context, '$.condition') IS NOT NULL
             AND MIN(100, json_extract(life_context, '$.condition') + ?) != json_extract(life_context, '$.condition')`,
        ).bind(fx.conditionRegenBonus, fx.conditionRegenBonus, row.team_id, fx.conditionRegenBonus)
          .run().catch((e) => logger.warn({ module: "daily-tick" }, "log facility regen", e));
        await env.DB.prepare(
          `UPDATE players SET life_context = json_set(life_context, '$.condition',
            MIN(100, json_extract(life_context, '$.condition') + ?))
          WHERE team_id = ?`,
        ).bind(fx.conditionRegenBonus, row.team_id).run();
      }
    }
  } catch (e) {
    logger.error({ module: "daily-tick" }, "shower bonus failed", e);
  }
  });

  // Posilovna v kabině: extra regenerace kondice per tým (stejný vzor jako sprchy)
  await steps.once("gym-recovery", async () => {
  try {
    const { calculateEffects } = await import("../equipment/equipment-generator");
    const gyms = await env.DB.prepare(
      "SELECT team_id, gym_corner, gym_corner_condition FROM equipment WHERE gym_corner > 0"
    ).all();
    for (const row of gyms.results) {
      const fx = calculateEffects(
        { gym_corner: row.gym_corner as number },
        { gym_corner_condition: row.gym_corner_condition as number },
      );
      if (fx.conditionRegenBonus <= 0) continue;
      await env.DB.prepare(
        `INSERT INTO condition_log (player_id, team_id, old_value, new_value, delta, source, description)
         SELECT id, team_id,
           json_extract(life_context, '$.condition'),
           MIN(100, json_extract(life_context, '$.condition') + ?),
           MIN(100, json_extract(life_context, '$.condition') + ?) - json_extract(life_context, '$.condition'),
           'facility', 'Bonus z vybavení (posilovna)'
         FROM players
         WHERE team_id = ?
           AND json_extract(life_context, '$.condition') IS NOT NULL
           AND MIN(100, json_extract(life_context, '$.condition') + ?) != json_extract(life_context, '$.condition')`,
      ).bind(fx.conditionRegenBonus, fx.conditionRegenBonus, row.team_id, fx.conditionRegenBonus)
        .run().catch((e) => logger.warn({ module: "daily-tick" }, "log gym regen", e));
      await env.DB.prepare(
        `UPDATE players SET life_context = json_set(life_context, '$.condition',
          MIN(100, json_extract(life_context, '$.condition') + ?))
        WHERE team_id = ?`,
      ).bind(fx.conditionRegenBonus, row.team_id).run();
    }
  } catch (e) {
    logger.error({ module: "daily-tick" }, "gym regen failed", e);
  }
  });

  // ── Random life events ── (vesnické +/-, cooldown 5 dní per hráč, ~2% per hráč/den)
  await steps.once("life-events", async () => {
  try {
    const { applyRandomLifeEvents } = await import("./random-events");
    const r = await applyRandomLifeEvents(env.DB, trainingWeather?.temperature);
    if (r.applied > 0) events.push({ type: "recovery", description: `Životní události: ${r.applied} hráčů` });
  } catch (e) {
    logger.error({ module: "daily-tick" }, "random life events", e);
  }
  });

  // Trestná kolečka z dnešního tréninku: −5 kondice až po VŠECH přírůstcích kondice v ticku
  // (regenerace, sprchy, posilovna, náhodné události). Dřív se odečetla hned po regeneraci
  // a bonus ze sprch ji vrátil na strop (Fiala 85 → 100 → 95 → 100, E2E 22. 11.).
  // `run`: opakování snese, každý záznam se odečte jen jednou (`fatigue: applied`).
  await steps.run("laps-fatigue", async () => {
    const { applyPendingLapsFatigue } = await import("../messaging/coach-rules");
    await applyPendingLapsFatigue(env.DB, effectiveDate.toISOString());
  });

  // (AI player chats mají vlastní cron 0 14 * * * v index.ts — nespouštět tady)

  // ── Hospoda U Pralesa ── generuj večerní session pro lidské týmy (idempotentní per game_date)
  await steps.once("pub", async () => {
  try {
    const { generatePubSessionsForAllTeams } = await import("./pub");
    const r = await generatePubSessionsForAllTeams(env.DB, todayKey);
    if (r.sessionsCreated > 0) events.push({ type: "recovery", description: `Hospoda: ${r.sessionsCreated} session` });
  } catch (e) {
    logger.error({ module: "daily-tick" }, "pub sessions", e);
  }
  });

  // ── Sazebník pokut kabiny: pokuty z včerejší hospody a odpor kabiny (fines/) ──
  await steps.once("fines", async () => {
  try {
    const { runDailyFines } = await import("../fines/daily");
    const r = await runDailyFines(env.DB, env, todayKey);
    if (r.teams > 0) events.push({ type: "recovery", description: `Sazebník: ${r.teams} klubů, ${r.fines} pokut z hospody` });
  } catch (e) {
    logger.error({ module: "daily-tick" }, "sazebník pokut", e);
  }
  });

  // ── Okresní akce (pouť, bál…), jejichž den nastal: scény od modelu a následky ──
  await steps.once("district-events", async () => {
  try {
    const { resolveDueDistrictEvents } = await import("../events/district-event-db");
    const n = await resolveDueDistrictEvents(env, todayKey);
    if (n > 0) events.push({ type: "recovery", description: `Okresní akce: ${n} vyhodnoceno` });
  } catch (e) {
    logger.error({ module: "daily-tick" }, "district events", e);
  }
  });

  // ── Postava: denní změna váhy (po hospodě, ať se počítá i dnešní večer) ──
  await steps.once("body-drift", async () => {
  try {
    const { processDailyBodyDrift } = await import("./body-drift");
    const r = await processDailyBodyDrift(env.DB, { teamIds: bodyDriftTeams, trainedToday, gameDate: todayKey, isMonday: dayOfWeek === 1 });
    if (r.updated > 0 || r.logged > 0) {
      events.push({ type: "recovery", description: `Váha: ${r.updated} hráčů, ${r.logged} týdenních záznamů, ${r.sms} SMS` });
    }
  } catch (e) {
    logger.error({ module: "daily-tick" }, "body drift", e);
  }
  });

  // ── Naplánované hospodské akce trenérů (posezení, runda) — vyhodnotit po „odehrání" hospody ──
  await steps.once("pub-actions", async () => {
  try {
    const { resolvePlannedSocialEvents } = await import("../community/manager-relations");
    const n = await resolvePlannedSocialEvents(env.DB, todayKey);
    if (n > 0) events.push({ type: "recovery", description: `Hospoda: ${n} trenérských akcí vyhodnoceno` });
  } catch (e) {
    logger.error({ module: "daily-tick" }, "resolve social pub events", e);
  }
  });

  // ── Napětí mezi trenéry vychladne o bod za odehrané ligové kolo (ráno po kole) ──
  // Vlastní krok: při pokračování po pádu se bod nesmí ubrat podruhé.
  await steps.once("manager-heat-cooldown", async () => {
  try {
    const { coolHeatAfterLeagueRound } = await import("../community/manager-relations");
    const cooled = await coolHeatAfterLeagueRound(env.DB);
    if (cooled > 0) events.push({ type: "recovery", description: `Vztahy trenérů: napětí vychladlo u ${cooled} dvojic` });
  } catch (e) {
    logger.error({ module: "daily-tick" }, "cool manager heat after round", e);
  }
  });

  // Morale drift toward 50 — týmy s klubovým grilem mají pásmo posunuté nahoru (nálada drží výš).
  // Základní drift v try/catch s fallbackem: kdyby sloupec club_grill ještě neexistoval (deploy
  // před migrací), nesmí spadnout celý tick — spadne jen na drift bez gril-výjimky.
  await steps.once("morale-drift", async () => {
  try {
    await env.DB.prepare(
      `UPDATE players SET life_context = json_set(life_context, '$.morale',
        CASE
          WHEN json_extract(life_context, '$.morale') > 55 THEN json_extract(life_context, '$.morale') - 1
          WHEN json_extract(life_context, '$.morale') < 45 THEN json_extract(life_context, '$.morale') + 1
          ELSE json_extract(life_context, '$.morale')
        END)
      WHERE team_id NOT IN (SELECT team_id FROM equipment WHERE club_grill > 0)`
    ).run();
    const { calculateEffects: calcGrillFx } = await import("../equipment/equipment-generator");
    const grills = await env.DB.prepare(
      "SELECT team_id, club_grill, club_grill_condition FROM equipment WHERE club_grill > 0"
    ).all();
    for (const row of grills.results) {
      const bonus = calcGrillFx(
        { club_grill: row.club_grill as number },
        { club_grill_condition: row.club_grill_condition as number },
      ).moraleTargetBonus;
      await env.DB.prepare(
        `UPDATE players SET life_context = json_set(life_context, '$.morale',
          CASE
            WHEN json_extract(life_context, '$.morale') > 55 + ? THEN json_extract(life_context, '$.morale') - 1
            WHEN json_extract(life_context, '$.morale') < 45 + ? THEN json_extract(life_context, '$.morale') + 1
            ELSE json_extract(life_context, '$.morale')
          END)
        WHERE team_id = ?`
      ).bind(bonus, bonus, row.team_id).run()
        .catch((e) => logger.warn({ module: "daily-tick" }, "grill morale drift", e));
    }
  } catch (e) {
    logger.warn({ module: "daily-tick" }, "grill morale drift failed, fallback to plain drift", e);
    await env.DB.prepare(
      `UPDATE players SET life_context = json_set(life_context, '$.morale',
        CASE
          WHEN json_extract(life_context, '$.morale') > 55 THEN json_extract(life_context, '$.morale') - 1
          WHEN json_extract(life_context, '$.morale') < 45 THEN json_extract(life_context, '$.morale') + 1
          ELSE json_extract(life_context, '$.morale')
        END)`
    ).run().catch((e2) => logger.error({ module: "daily-tick" }, "plain morale drift fallback failed", e2));
  }
  });
  events.push({ type: "morale", description: "Morálka se stabilizuje" });

  // Spokojenost se mezi zápasy vrací ke klidovému stavu kolem 55. Dřív mířila
  // k loajalitě, jenže ta sleduje reputaci (u lidských klubů 80–95) a klub, kde
  // se nic nedělo, tak sám skončil na „nadšení". Loajalita posouvá klid jen
  // o pár bodů: věrné publikum je v klidu o něco vlídnější (45 + loajalita × 0,15).
  // Krok je 8 % vzdálenosti, aspoň bod — výkyv po sérii výher vyprchá za pár týdnů.
  await steps.once("fans-drift", async () => {
  const { SATISFACTION_REST_SQL } = await import("./fans-processor");
  await env.DB.prepare(
    `UPDATE fans SET satisfaction = CASE
       WHEN satisfaction > ${SATISFACTION_REST_SQL}
         THEN MAX(${SATISFACTION_REST_SQL}, satisfaction - MAX(1, CAST(ROUND((satisfaction - ${SATISFACTION_REST_SQL}) * 0.08) AS INTEGER)))
       WHEN satisfaction < ${SATISFACTION_REST_SQL}
         THEN MIN(${SATISFACTION_REST_SQL}, satisfaction + MAX(1, CAST(ROUND((${SATISFACTION_REST_SQL} - satisfaction) * 0.08) AS INTEGER)))
       ELSE satisfaction
     END,
     expected_performance = COALESCE((SELECT reputation FROM teams WHERE teams.id = fans.team_id), expected_performance),
     updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`,
  ).run().catch((e) => logger.warn({ module: "daily-tick" }, "fans satisfaction drift", e));

  // Loajalita míří k rovnovážné hladině = reputace týmu POSUNUTÁ o vliv trenéra (1 bod denně).
  // Posouvá se cíl, ne hodnota — jednorázový bonus by tenhle drift druhý den smazal.
  const loyaltyRows = await env.DB.prepare(
    `SELECT f.team_id, f.loyalty, t.reputation AS team_rep,
            m.reputation AS mgr_rep, m.motivation AS mgr_mot
       FROM fans f
       JOIN teams t ON t.id = f.team_id
       LEFT JOIN managers m ON m.team_id = f.team_id`,
  ).all<{ team_id: string; loyalty: number; team_rep: number | null; mgr_rep: number | null; mgr_mot: number | null }>()
    .catch((e) => {
      logger.warn({ module: "daily-tick" }, "load loyalty targets", e);
      return { results: [] as Array<{ team_id: string; loyalty: number; team_rep: number | null; mgr_rep: number | null; mgr_mot: number | null }> };
    });

  // Formy všech klubů jedním dotazem. Bez nich by vliv trenéra na loajalitu
  // nevěděl, jestli se vyhrává, a nováček vedoucí ligu by fanoušky odrazoval.
  const { nactiFormyVsech } = await import("../lib/forma-klubu");
  const formy = await nactiFormyVsech(env.DB);

  const loyaltyStmts: D1PreparedStatement[] = [];
  for (const row of loyaltyRows.results ?? []) {
    const offset = (row.mgr_rep != null && row.mgr_mot != null)
      ? managerFansEffect(row.mgr_rep, row.mgr_mot, formy.get(row.team_id)?.skore ?? 50).loyaltyOffset
      : 0;
    const target = Math.max(0, Math.min(100, (row.team_rep ?? 50) + offset));
    if (row.loyalty === target) continue;
    loyaltyStmts.push(
      env.DB.prepare("UPDATE fans SET loyalty = ? WHERE team_id = ?")
        .bind(row.loyalty < target ? row.loyalty + 1 : row.loyalty - 1, row.team_id),
    );
  }
  if (loyaltyStmts.length > 0) {
    await env.DB.batch(loyaltyStmts)
      .catch((e) => logger.warn({ module: "daily-tick" }, "fans loyalty drift batch", e));
  }
  });

  logger.info({ module: "daily-tick" }, "reached game date advancement section");
  // ── Advance game date for ALL teams (including AI) ──
  const allTeams = await env.DB.prepare(
    "SELECT t.id, t.user_id, t.team_type, t.league_id, t.game_date, t.training_type, t.training_sessions, t.training_days, t.training_plan, v.size as village_size, v.district as village_district, v.population as village_population FROM teams t LEFT JOIN villages v ON t.village_id = v.id"
  ).all();

  // ── Globální herní den ── clock + effectiveDate jsou spočítané na začátku ticku (deterministicky
  // z reality) a už použité pro KV guard. Tady jen zapíšeme datum do teams + posuneme pohár.
  let globalGameDate: string | null = null;
  if (clock) {
    globalGameDate = effectiveDate.toISOString();
    // Neměnná kopie pro kroky níž: uvnitř funkcí kroků by TypeScript u `let` zapomněl, že datum už je známé.
    const tickGameDate: string = globalGameDate;
    await env.DB.prepare("UPDATE teams SET game_date = ? WHERE game_date IS NOT NULL").bind(globalGameDate).run()
      .catch((e) => logger.warn({ module: "daily-tick" }, "set global game date", e));

    // Pohár se tady ZÁMĚRNĚ neposouvá. Noční tick běží v 5:00 pražského času a kolo by se
    // odbylo dřív, než kdokoli vstane — přesně to dělal do 2026-08-28. Postup kol řeší
    // samostatný pohárový tick v index.ts, který se pouští až od poledne.

    // ── Přáteláky: domluvené na dnešek se otevřou na sestavu, propadlé výzvy vyprší ──
    await steps.run("friendlies-morning", async () => {
    try {
      const { openDueFriendlies, expireStaleFriendlies, gameDay } = await import("../multiplayer/friendlies");
      const { pragueHour } = await import("../lib/match-tick-schedule");
      const today = gameDay(tickGameDate);
      const expired = await expireStaleFriendlies(env.DB, today, pragueHour());
      const opened = await openDueFriendlies(env.DB, today);
      if (opened > 0 || expired.challenges > 0 || expired.offers > 0) {
        logger.info({ module: "friendlies" }, `přáteláky: otevřeno ${opened}, vypršelo ${expired.challenges} výzev a ${expired.offers} nabídek`);
      }
    } catch (e) { logger.error({ module: "friendlies" }, "ranní přáteláky selhaly", e); }
    });

    // ── Školení rozhodčích ── před delegací, ať dnešní absolvent píská už s novou zkušeností.
    await steps.run("referee-courses", async () => {
    try {
      const { finishRefereeCourses } = await import("../referees/courses");
      const { punishOverdueLicences } = await import("../referees/licences");
      const finished = await finishRefereeCourses(env.DB, tickGameDate);
      const overdue = await punishOverdueLicences(env.DB, tickGameDate);
      if (finished + overdue > 0) logger.info({ module: "referees" }, `školení: ${finished} dokončeno, ${overdue} sudích se zlobí kvůli licenci`);
    } catch (e) { logger.error({ module: "referees" }, "školení rozhodčích selhalo", e); }
    });

    // ── Delegace rozhodčích na zápasy za dva herní dny ──
    // Záměrně PŘED per-tým smyčkou: delegace je per liga a musí proběhnout i pro
    // zápasy dvou AI týmů, zatímco smyčka níž běží per tým a lidské trenéry filtruje.
    await steps.run("referee-delegation", async () => {
    try {
      const { delegateReferees } = await import("../referees/delegation");
      const delegated = await delegateReferees(env.DB, tickGameDate);
      if (delegated > 0) logger.info({ module: "referees" }, `delegováno ${delegated} zápasů`);
    } catch (e) { logger.error({ module: "referees" }, "delegace rozhodčích selhala", e); }
    });

    // ── Předzápasové výroky AI trenérů ──
    // Stejné okno jako delegace: výrok musí vyjít před zápasem, jinak na něj
    // pozápasový rozhovor nemá jak navázat.
    await steps.once("ai-prematch-statements", async () => {
    try {
      const { gameExpiry } = await import("../lib/game-time");
      const { publishAiPreMatchStatements } = await import("../news/ai-prematch-statement");
      const target = new Date(gameExpiry(tickGameDate, 2));
      const from = new Date(target); from.setUTCHours(0, 0, 0, 0);
      const to = new Date(target); to.setUTCHours(23, 59, 59, 999);
      const said = await publishAiPreMatchStatements(env.DB, from.toISOString(), to.toISOString());
      if (said > 0) logger.info({ module: "ai-statement" }, `${said} předzápasových výroků`);
    } catch (e) { logger.warn({ module: "ai-statement" }, "předzápasové výroky selhaly", e); }
    });

    // ── Případy na stole funkcionářů ── každý den, lhůta nečeká na středeční zasedání.
    await steps.run("competition-cases", async () => {
      const { expireCases, remindDeciders } = await import("../competition/cases");
      const { CASE_RULES } = await import("../competition/case-rules");
      const closed = await expireCases(env.DB, tickGameDate, CASE_RULES);
      const reminded = await remindDeciders(env.DB, tickGameDate);
      if (closed + reminded > 0) logger.info({ module: "competition" }, `případy: ${closed} uzavřeno po lhůtě, ${reminded} připomínek`);
    });

    // ── Schůze vedení soutěže (středa) ──
    // Středa je jediný den bez kolize: liga hraje pondělí a čtvrtek, pohár v sobotu
    // (cup.ts snapuje kola na sobotu), vesnický týdenní cyklus běží v pondělí a delegace
    // rozhodčích míří ve středu na pátek, kde se nehraje.
    //
    // Spouštěčem je DEN V TÝDNU, ne uložený timestamp: rollover nuluje game_clock.offset_days
    // a herní datum skočí o desítky dní zpět, takže absolutní „next_meeting_at <= dnes"
    // by po přechodu sezóny nemuselo nikdy nastat.
    if (dayOfWeek === MEETING_DAY_OF_WEEK) {
      await steps.run("competition-meeting", async () => {
      try {
        const { runCompetitionMeetings } = await import("../competition/meeting");
        const r = await runCompetitionMeetings(env.DB, tickGameDate);
        if (r.meetings > 0) {
          logger.info({ module: "competition" },
            `schůze: ${r.meetings} soutěží, ${r.closed} bodů projednáno, ${r.passed} přijato`);
        }
      } catch (e) { logger.error({ module: "competition" }, "schůze vedení soutěže selhala", e); }
      });
    }

    // ── Sázková kancelář ──
    // Kurzový lístek se přepisuje jednou za herní den, dokud je kolo 'scheduled'.
    // Vstupy modelu (síla kádru, forma, střelci) se každý den mění, takže lístek
    // musí být čerstvý; podaný tiket to neovlivní, ten si kurz nese ve vlastní kopii.
    await steps.run("betting-odds", async () => {
    try {
      const { generateBoard } = await import("../betting/board");
      const ligy = await env.DB.prepare(
        `SELECT DISTINCT l.id FROM leagues l
           JOIN teams t ON t.league_id = l.id
          WHERE l.league_type = 'senior' AND t.user_id <> 'ai'`
      ).all<{ id: string }>();

      let radku = 0;
      for (const liga of ligy.results) {
        const r = await generateBoard(env.DB, liga.id, tickGameDate);
        radku += r.rows;
      }
      if (radku > 0) logger.info({ module: "betting" }, `kurzový lístek: ${radku} kurzů`);
    } catch (e) { logger.error({ module: "betting" }, "generování kurzového lístku", e); }
    });

    // Záchranná síť: tiket z kola, které dohrál ruční endpoint nebo recovery,
    // a tiket se zápasem, který se po pádu kola neodehrál vůbec (anuluje se po 48 hodinách).
    // Vypořádání je podmíněné stavem 'open', takže opakování nic nestojí.
    await steps.run("betting-settle", async () => {
    try {
      const { settleOpenRounds } = await import("../betting/settle");
      const r = await settleOpenRounds(env.DB);
      if (r.tickets > 0) {
        logger.warn({ module: "betting" },
          `dovypořádáno ${r.tickets} tiketů z ${r.rounds} kol (${r.paidOut} Kč), uniklo hlavní cestě`);
      }
    } catch (e) { logger.error({ module: "betting" }, "dovypořádání tiketů", e); }
    });
  }
  // (Chybějící game_clock už je zalogováno jako error na začátku ticku.)

  // ── Per-team zpracování dne ──
  // Dřív tady byla smyčka přes VŠECHNY týmy v DB (včetně AI) v jedné invokaci —
  // pondělní finance, kabina a náklad na trénink běží každému týmu, takže to
  // škálovalo s počtem týmů a narazilo na limit workeru dřív než zápasový tick.
  //
  // Režim "queue": jedna zpráva na ligu, každá liga vlastní invokace.
  // Režim "loop":  inline smyčka jako dosud (jeden sdílený rozpočet).
  const { readMatchTickMode } = await import("../queue/messages");
  const dayMode = await readMatchTickMode(env.CACHE_KV);

  if (dayMode === "queue" && env.MATCH_QUEUE && globalGameDate) {
    const { enqueueTeamDays } = await import("../queue/producer");
    const enq = await enqueueTeamDays(env, globalGameDate, allTeams.results as Array<Record<string, unknown>>);
    logger.info(
      { module: "daily-tick" },
      `per-team den zařazen do fronty: ${enq.leagues} lig, ${enq.looseTeams} týmů bez ligy zpracováno rovnou`,
    );
  } else {
    const { processTeamDay } = await import("./team-day");
    for (const team of allTeams.results) {
      const teamResult = await processTeamDay(env, team as Record<string, unknown>, globalGameDate);
      events.push(...teamResult.events);
    }
  }

  // Úklid nároků na dny — bez něj by team_day_log rostl donekonečna
  // (počet týmů × počet dní). 14 dní zpět bohatě stačí na retry i pozdní doručení.
  if (globalGameDate) {
    const cutoff = new Date(globalGameDate);
    cutoff.setUTCDate(cutoff.getUTCDate() - 14);
    await env.DB.prepare("DELETE FROM team_day_log WHERE game_date < ?")
      .bind(cutoff.toISOString())
      .run()
      .catch((e) => logger.warn({ module: "daily-tick" }, "úklid team_day_log", e));

    // Totéž pro telemetrii běhů z fronty — přibývá jí pár desítek řádků denně,
    // což při delším sledování zbytečně roste. 30 dní historie na analýzu stačí.
    await env.DB.prepare("DELETE FROM queue_runs WHERE created_at < datetime('now', '-30 days')")
      .run()
      .catch((e) => logger.warn({ module: "daily-tick" }, "úklid queue_runs", e));
  }

  // ── Nahrávky chorálů ──
  // Až po per-team dni, aby se domácí chorály založené dnes daly rovnou
  // objednat. Nejdřív se dotáhne, co běží od minule, pak se objedná nové:
  // opačné pořadí by v jednom běhu objednalo a hned pollovalo něco, co Suno
  // ještě nestihlo, a jen by to spálilo subrequesty.
  await steps.run("chant-recordings", async () => {
  try {
    const { dotahniNahravky, orderDailyRecordings } = await import("../fans/fan-chant-audio");
    const dotazene = await dotahniNahravky(env);
    const objednane = await orderDailyRecordings(env);
    if (dotazene.hotovo > 0 || objednane.objednano > 0 || dotazene.selhalo > 0) {
      logger.info(
        { module: "daily-tick" },
        `nahrávky chorálů: hotovo=${dotazene.hotovo} čeká=${dotazene.ceka} `
        + `selhalo=${dotazene.selhalo} objednáno=${objednane.objednano}`,
      );
    }
    if (dotazene.hotovo > 0) {
      events.push({ type: "day", description: `${dotazene.hotovo} chorálů dostalo nahrávku` });
    }
  } catch (e) {
    logger.warn({ module: "daily-tick" }, "nahrávky chorálů", e);
  }
  });

  // ── Player offer generation (organické nabídky — hospodský, kamarád, dorost, starosta) ──
  await steps.once("player-offers", async () => {
  try {
    const { generatePlayerOffer, receivesPlayerOffers } = await import("../events/player-offers");
    const sizeMap: Record<string, string> = { hamlet: "vesnice", village: "obec", town: "mestys", small_city: "mesto", city: "mesto" };
    // Lidské i AI kluby: AI klub nabídku dostane bez SMS a rozhodne o ní jeho trenér.
    const offerTeams = allTeams.results.filter(receivesPlayerOffers);

    for (const team of offerTeams) {
      const teamId = team.id as string;
      const offerRng = createRng(teamSeed(teamId, now.getTime(), "player-offers"));
      // Dřív 14 % denně ze čtyř zdrojů. Dorost (čtvrtina nabídek) teď chodí z akademie,
      // takže 10,5 % drží stejně dospělých nabídek jako dřív (~0,75 týdně).
      if (offerRng.random() > 0.105) continue;

      const district = team.village_district as string;
      const villageInfo = {
        region_code: district,
        category: (sizeMap[(team.village_size as string)] ?? "obec") as "vesnice" | "obec" | "mestys" | "mesto",
        population: (team.village_population as number) ?? 500,
        district,
      };

      await generatePlayerOffer(
        env.DB, offerRng, teamId, district, villageInfo, team.game_date as string,
      ).catch((e) => logger.warn({ module: "daily-tick" }, `player offer gen failed for ${teamId}`, e));
    }
  } catch (e) {
    logger.error({ module: "daily-tick" }, "player offer generation failed", e);
  }
  });

  // ── Žáci: trenér žáků průběžně doporučuje kluky o kategorii výš do dorostu ──
  // Nahrazuje dřívější náhodné nabídky „Trenéra dorostu“ (player-offers.ts je už nelosuje).
  await steps.once("youth-recommendations", async () => {
  try {
    const { dailyAcademy } = await import("../academy/service");
    const { receivesPlayerOffers } = await import("../events/player-offers");
    let offered = 0;
    // Jen kluby, kterých se žáci týkají (akademie, nebo čtrnáctiletý čekající na souseda):
    // dřív se denní krok s 3–4 dotazy pouštěl pro každý klub
    const academyTeams = new Set((await env.DB.prepare(
      "SELECT id FROM teams WHERE academy_upkeep = 1 UNION SELECT team_id FROM youth_prospects WHERE status = 'leaving'",
    ).all<{ id: string }>()).results.map((r) => r.id));
    for (const team of allTeams.results.filter(receivesPlayerOffers).filter((t) => academyTeams.has(t.id as string))) {
      const teamId = team.id as string;
      const res = await dailyAcademy(env.DB, teamId, team.game_date as string)
        .catch((e) => { logger.warn({ module: "daily-tick", teamId }, "daily academy", e); return { offered: 0 }; });
      offered += res.offered;
    }
    if (offered > 0) logger.info({ module: "daily-tick" }, `žáci: ${offered} doporučení o kategorii výš`);
  } catch (e) {
    logger.error({ module: "daily-tick" }, "academy daily failed", e);
  }
  });

  // ── Free agent pool maintenance ──
  await steps.run("free-agents", async () => {
  try {
    const { maintainFreeAgentPool } = await import("../transfers/free-agent-pool");
    const faRng = createRng(now.getTime() + 7777);
    const newFa = await maintainFreeAgentPool(env.DB, faRng, now);
    if (newFa > 0) {
      events.push({ type: "day", description: `${newFa} nových volných hráčů v okresu` });
    }
  } catch (e) {
    logger.error({ module: "daily-tick" }, "free agent pool failed", e);
  }
  });

  // ── Player quitting check ──
  // Platí i pro AI kluby. Zprávu do zpravodaje dostane jen lidský klub, AI klubu nikdo nepíše.
  await steps.once("player-quitting", async () => {
  try {
    const quitRng = createRng(now.getTime() + 9999);
    const activePlayers = await env.DB.prepare(
      "SELECT p.id, p.first_name, p.last_name, p.age, p.personality, p.life_context, t.name as team_name, t.league_id, t.user_id FROM players p JOIN teams t ON p.team_id = t.id WHERE p.status = 'active'"
    ).all().catch((e) => { logger.warn({ module: "daily-tick" }, "fetch active players for quit check", e); return { results: [] }; });

    for (const row of activePlayers.results) {
      const personality = (() => { try { return JSON.parse(row.personality as string); } catch { return {}; } })();
      const lifeContext = (() => { try { return JSON.parse(row.life_context as string); } catch { return {}; } })();
      const patriotism = personality.patriotism ?? 50;
      const morale = lifeContext.morale ?? 50;

      if (patriotism < 25 && morale < 20 && quitRng.random() < 0.05) {
        await env.DB.prepare("UPDATE players SET status = 'quit' WHERE id = ?").bind(row.id).run();
        events.push({ type: "day", description: `${row.first_name} ${row.last_name} přestal chodit na tréninky` });
        if (row.user_id === "ai") continue;

        // News
        const { createTransferNews } = await import("../transfers/transfer-news");
        await createTransferNews(env.DB, row.league_id as string, null, "player_quit", {
          playerName: `${row.first_name} ${row.last_name}`,
          playerAge: row.age as number,
          playerPosition: "",
          teamName: row.team_name as string,
        }).catch((e) => logger.warn({ module: "daily-tick" }, "player quit news", e));
      }
    }
  } catch (e) {
    logger.error({ module: "daily-tick" }, "player quit check failed", e);
  }
  });

  // ── Loan returns — hráči vracející se z hostování ──
  // loan_until se zapisuje v HERNÍM čase (game.ts loan accept) → porovnávat proti
  // hernímu datu, ne reálnému. Při offsetu se jinak hráči vraceli špatně (dřív/nikdy).
  await steps.run("loan-returns", async () => {
  try {
    const expiredLoans = await env.DB.prepare(
      "SELECT id, first_name, last_name, team_id, loan_from_team_id FROM players WHERE loan_from_team_id IS NOT NULL AND loan_until <= ?"
    ).bind(effectiveDate.toISOString()).all();
    for (const p of expiredLoans.results) {
      const originalTeamId = p.loan_from_team_id as string;
      const playerId = p.id as string;
      const loanTeamId = p.team_id as string;
      // Hráč může být u hostitele i v U21: přesun a smlouva jdou podle hráče (transfers/loan-return.ts).
      const { returnLoanedPlayerStmt, closeLoanContractStmt } = await import("../transfers/loan-return");
      await returnLoanedPlayerStmt(env.DB, playerId, originalTeamId).run();
      const { closeLoanAgreements } = await import("../transfers/loan-agreements");
      await closeLoanAgreements(env.DB, playerId, "ended");
      // Close loan contract
      await closeLoanContractStmt(env.DB, playerId, now.toISOString(), "loan_end").run()
        .catch((e) => logger.warn({ module: "daily-tick" }, "close loan contract", e));
      logger.info({ module: "daily-tick" }, `loan return: ${p.first_name} ${p.last_name} → team ${originalTeamId}`);
      // News about loan return
      try {
        const { createTransferNews } = await import("../transfers/transfer-news");
        const origTeam = await env.DB.prepare("SELECT name, league_id FROM teams WHERE id = ?").bind(originalTeamId).first<{ name: string; league_id: string }>();
        const loanTeam = await env.DB.prepare("SELECT name FROM teams WHERE id = ?").bind(loanTeamId).first<{ name: string }>();
        if (origTeam) {
          await createTransferNews(env.DB, origTeam.league_id ?? "", null, "loan_return", {
            playerName: `${p.first_name} ${p.last_name}`, playerAge: 0,
            playerPosition: "", teamName: origTeam.name, fromTeamName: loanTeam?.name,
          });
        }
      } catch (e) { logger.warn({ module: "daily-tick" }, "createTransferNews loan_return", e); }
    }
    if (expiredLoans.results.length > 0) {
      events.push({ type: "loan_return", description: `${expiredLoans.results.length} hráčů se vrátilo z hostování` });
    }
  } catch (e) {
    logger.error({ module: "daily-tick" }, "loan return check failed", e);
  }
  });

  // ── Hostování: podmínka hraní ──
  // Půjčujícímu klubu se jednou ozve, když hostující klub přestal plnit podmínku hraní
  // (transfers/loan-agreements.ts). Uzavře i záznamy hráčů, kteří už nehostují.
  await steps.run("loan-play-condition", async () => {
  try {
    const { checkLoanAgreements } = await import("../transfers/loan-agreements");
    const res = await checkLoanAgreements(env.DB);
    if (res.breaches > 0) events.push({ type: "loan_breach", description: `${res.breaches} hostování neplní podmínku hraní` });
  } catch (e) {
    logger.error({ module: "daily-tick" }, "loan agreements check failed", e);
  }
  });

  // Celebrity spawn moved to match tick (index.ts) to avoid D1 query limit in daily tick

  // ── Transfer expiry cleanup ──
  // transfer_offers expirují v transfer pressure ticku (transfers/transfer-pressure-tick.ts),
  // kde se řeší i dopad na morálku hráče, který o přestup stál.
  await steps.run("transfer-expiry", async () => {
  try {
    // transfer_listings mají expiraci zapsanou v reálném čase (game.ts) → reálné now.
    await env.DB.prepare("UPDATE transfer_listings SET status = 'expired' WHERE status = 'active' AND expires_at < ?")
      .bind(now.toISOString()).run();
    // player_offers + coach_interviews mají expiraci v HERNÍM čase → herní datum,
    // jinak při offsetu nabídky expirují okamžitě/nikdy (stejný vzor jako petice).
    await env.DB.prepare("UPDATE player_offers SET status = 'expired' WHERE status = 'pending' AND expires_at < ?")
      .bind(effectiveDate.toISOString()).run();
    await env.DB.prepare("UPDATE coach_interviews SET status = 'expired' WHERE status = 'pending' AND expires_at < ?")
      .bind(effectiveDate.toISOString()).run()
      .catch((e) => logger.warn({ module: "daily-tick" }, "expire coach_interviews", e));
    await env.DB.prepare("UPDATE transfer_bids SET status = 'withdrawn' WHERE status = 'pending' AND listing_id IN (SELECT id FROM transfer_listings WHERE status != 'active')")
      .run().catch((e) => logger.warn({ module: "daily-tick" }, "withdraw bids for expired listings", e));
    // Žádosti o hostování z inzerátu, který vypršel: půjčující je nepotvrdil, takže padají.
    await env.DB.prepare(
      `UPDATE transfer_offers SET status = 'rejected', reject_message = 'Inzerát na hostování vypršel.', resolved_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        WHERE status IN ('pending','countered') AND listing_id IS NOT NULL
          AND listing_id IN (SELECT id FROM transfer_listings WHERE status = 'expired' AND deal_type = 'loan')`,
    ).run().catch((e) => logger.warn({ module: "daily-tick" }, "reject loan requests for expired listings", e));
  } catch (e) {
    logger.error({ module: "daily-tick" }, "transfer expiry failed", e);
  }
  });

  // ── Expirace inzerátů v bazaru vybavení ──
  // Reálný čas jako u transfer_listings — expires_at zapisuje equipment-market.ts
  // reálným Date. Vybavení se NEVRACÍ: prodávající ho celou dobu měl a používal,
  // inzerát byl jen nabídka. Stačí tedy zavřít status a dát vědět.
  await steps.run("equipment-listings-expiry", async () => {
  try {
    const expiring = await env.DB.prepare(
      `SELECT el.id, el.team_id, el.category, el.level, el.price
         FROM equipment_listings el JOIN teams t ON el.team_id = t.id
        WHERE el.status = 'active' AND el.expires_at < ? AND t.user_id != 'ai'
        LIMIT 50`
    ).bind(now.toISOString()).all<{ id: string; team_id: string; category: string; level: number; price: number }>()
      .catch((e) => { logger.warn({ module: "daily-tick" }, "fetch expiring equipment listings", e); return { results: [] }; });

    await env.DB.prepare("UPDATE equipment_listings SET status = 'expired', resolved_at = ? WHERE status = 'active' AND expires_at < ?")
      .bind(now.toISOString(), now.toISOString()).run();

    if (expiring.results.length > 0) {
      const { CATEGORY_LABELS } = await import("../equipment/equipment-generator");
      const { sendSystemSMS } = await import("../messaging/system-sms");
      for (const listing of expiring.results) {
        const label = CATEGORY_LABELS[listing.category] ?? listing.category;
        await sendSystemSMS(env.DB, listing.team_id, "Kustod",
          `📦 Inzerát na ${label} (úroveň ${listing.level}) vypršel. Za ${listing.price.toLocaleString("cs")} Kč se nikdo neozval. Zkus jít s cenou dolů, nebo to vem do zastavárny.`)
          .catch((e) => logger.warn({ module: "daily-tick" }, "sms expired equipment listing", e));
      }
    }
  } catch (e) {
    logger.error({ module: "daily-tick" }, "equipment listing expiry failed", e);
  }
  });

  // ── Nabídky vybavení od AI klubů ──
  // Až po expiraci, ať se doplňuje podle skutečného počtu živých nabídek.
  await steps.once("ai-equipment-offers", async () => {
  try {
    const { generateAiEquipmentListings } = await import("../equipment/ai-listings");
    const created = await generateAiEquipmentListings(env.DB, now);
    if (created > 0) logger.info({ module: "daily-tick" }, `bazar vybavení: ${created} nových AI nabídek`);
  } catch (e) {
    logger.error({ module: "daily-tick" }, "ai equipment listings failed", e);
  }
  });

  // ── Normalize all leagues to max game_date ──
  // Prevents permanent date offset if leagues were initialized at different times.
  try {
    const leagueDates = await env.DB.prepare(
      "SELECT league_id, MAX(game_date) as max_date FROM teams WHERE league_id IS NOT NULL AND game_date IS NOT NULL GROUP BY league_id"
    ).all<{ league_id: string; max_date: string }>().catch((e) => { logger.warn({ module: "daily-tick" }, "league dates query", e); return { results: [] }; });
    if (leagueDates.results.length > 1) {
      const maxDate = leagueDates.results.map((r) => r.max_date).reduce((a, b) => (a > b ? a : b));
      for (const row of leagueDates.results) {
        if (row.max_date < maxDate) {
          await env.DB.prepare("UPDATE teams SET game_date = ? WHERE league_id = ?")
            .bind(maxDate, row.league_id).run()
            .catch((e) => logger.warn({ module: "daily-tick" }, "normalize league game_date", e));
          logger.info({ module: "daily-tick" }, `normalized league ${row.league_id} from ${row.max_date} to ${maxDate}`);
        }
      }
    }
  } catch (e) {
    logger.error({ module: "daily-tick" }, "league game_date normalization failed", e);
  }

  // ── Fanbase snapshots + bus streak break ─────────────────────────────────
  // Per team UPSERT do fanbase_snapshots + decay casual_count u obcí, kde nebyl bus
  // už 3+ home zápasy v řadě.
  await steps.once("fanbase-snapshots", async () => {
  try {
    const fbTeams = await env.DB.prepare(
      `SELECT t.id as team_id, t.reputation, t.game_date,
              tf.hardcore_count + COALESCE((SELECT SUM(hardcore_count) FROM bus_satellite_fans WHERE team_id = t.id), 0) as hardcore_count,
              tf.regular_count + COALESCE((SELECT SUM(regular_count) FROM bus_satellite_fans WHERE team_id = t.id), 0) as regular_count,
              tf.casual_count + COALESCE(tf.promo_casual_count, 0) + COALESCE((SELECT SUM(casual_count) FROM bus_satellite_fans WHERE team_id = t.id), 0) as casual_count,
              f.satisfaction
       FROM teams t
       LEFT JOIN team_fanbase tf ON tf.team_id = t.id
       LEFT JOIN fans f ON f.team_id = t.id
       WHERE t.user_id != 'ai' AND tf.team_id IS NOT NULL`,
    )
      .all<{
        team_id: string;
        reputation: number;
        game_date: string | null;
        hardcore_count: number;
        regular_count: number;
        casual_count: number;
        satisfaction: number | null;
      }>()
      .catch((e) => {
        logger.warn({ module: "daily-tick" }, "load fanbase teams for snapshot", e);
        return { results: [] as never[] };
      });

    for (const t of fbTeams.results) {
      const gamedate = t.game_date ?? now.toISOString();
      const totalLoyal = t.hardcore_count + t.regular_count + t.casual_count;
      await env.DB.prepare(
        `INSERT INTO fanbase_snapshots
           (id, team_id, gamedate, hardcore_total, regular_total, casual_total,
            total_loyal, reputation_at_time, satisfaction_at_time)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(team_id, gamedate) DO UPDATE SET
           hardcore_total = excluded.hardcore_total,
           regular_total = excluded.regular_total,
           casual_total = excluded.casual_total,
           total_loyal = excluded.total_loyal,
           reputation_at_time = excluded.reputation_at_time,
           satisfaction_at_time = excluded.satisfaction_at_time`,
      )
        .bind(
          crypto.randomUUID(),
          t.team_id,
          gamedate,
          t.hardcore_count,
          t.regular_count,
          t.casual_count,
          totalLoyal,
          t.reputation,
          t.satisfaction,
        )
        .run()
        .catch((e) => {
          logger.warn({ module: "daily-tick" }, "upsert fanbase snapshot", e);
        });
    }

    // Bus streak break: pro obce kde 3+ home zápasy bez busu po dříve aktivní řadě
    const { BUS_CONFIG } = await import("./fanbase-config");
    const staleSatellites = await env.DB.prepare(
      `SELECT bsf.id, bsf.team_id, bsf.village_id, bsf.casual_count, bsf.consecutive_buses, bsf.last_bus_match_id, v.name as village_name
       FROM bus_satellite_fans bsf
       JOIN villages v ON bsf.village_id = v.id
       WHERE bsf.consecutive_buses >= 3`,
    )
      .all<{
        id: string;
        team_id: string;
        village_id: string;
        casual_count: number;
        consecutive_buses: number;
        last_bus_match_id: string | null;
        village_name: string;
      }>()
      .catch((e) => {
        logger.warn({ module: "daily-tick" }, "load stale satellites", e);
        return { results: [] as never[] };
      });

    for (const s of staleSatellites.results) {
      // Zjisti počet home zápasů (status='simulated') daného týmu PO last_bus_match_id
      if (!s.last_bus_match_id) continue;
      const simulatedAfter = await env.DB.prepare(
        `SELECT COUNT(*) as cnt FROM matches m1
         WHERE m1.home_team_id = ? AND m1.status = 'simulated'
           AND m1.simulated_at > (SELECT simulated_at FROM matches WHERE id = ?)`,
      )
        .bind(s.team_id, s.last_bus_match_id)
        .first<{ cnt: number }>()
        .catch((e) => {
          logger.warn(
            { module: "daily-tick" },
            "count home matches without bus",
            e,
          );
          return null;
        });
      const matchesWithoutBus = simulatedAfter?.cnt ?? 0;
      if (matchesWithoutBus >= BUS_CONFIG.STREAK_BREAK_AFTER && s.casual_count > 0) {
        const lost = Math.floor(s.casual_count * BUS_CONFIG.STREAK_BREAK_DECAY);
        if (lost > 0) {
          await env.DB.prepare(
            `UPDATE bus_satellite_fans
             SET casual_count = MAX(0, casual_count - ?), consecutive_buses = 0,
                 updated_at = datetime('now')
             WHERE id = ?`,
          )
            .bind(lost, s.id)
            .run()
            .catch((e) => {
              logger.warn(
                { module: "daily-tick" },
                "decay satellite casual",
                e,
              );
            });
          logger.info(
            { module: "daily-tick", teamId: s.team_id },
            `bus streak break: ${s.village_name} ztratil ${lost} casual fans (${matchesWithoutBus} home zápasů bez busu)`,
          );
        }
      }
    }
  } catch (e) {
    logger.error({ module: "daily-tick" }, "fanbase snapshot + streak break failed", e);
  }
  });

  await steps.prune();
  const duration = ((Date.now() - tickStart) / 1000).toFixed(1);
  if (steps.failed.length > 0) {
    // Značka zůstává started: další spuštění (po 20 minutách nebo vynucené adminem) dokončí
    // kroky, které opakování snesou. Kroky „nejvýš jednou" se samy neopakují.
    logger.error({ module: "daily-tick" }, `NEDOKONČENO, selhaly kroky: ${steps.failed.join(", ")} (duration=${duration}s)`);
  } else {
    await env.CACHE_KV.put(tickMarkKey(todayKey), JSON.stringify({ state: "done", at: new Date().toISOString() }), { expirationTtl: TICK_MARK_TTL_S })
      .catch((e) => logger.warn({ module: "daily-tick" }, "set tick KV done flag failed", e));
    logger.info({ module: "daily-tick" }, `DONE events=${events.length} duration=${duration}s`);
  }
  return {
    date: now.toISOString(), dayOfWeek, isTrainingDay, events,
    resumed: resumed || undefined,
    skippedSteps: steps.skipped.length > 0 ? steps.skipped : undefined,
    failedSteps: steps.failed.length > 0 ? steps.failed : undefined,
  };
}
