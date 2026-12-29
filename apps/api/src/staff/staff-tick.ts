/**
 * Staff tick — SAMOSTATNÝ cron pro efekty zaměstnanců (realizační tým).
 * Záměrně MIMO daily-tick.ts (ten je už obří). Spouští se vlastním cron triggerem
 * (`0 5 * * *`, mezi daily-tickem 3:00 a matchday preview 6:00).
 *
 * Co dělá (denně):
 *  - Masér: extra regenerace kondice
 *  - Lékař: zrychlené hojení zranění (+ detekce/mazání vyléčených)
 *  - Správce hřiště: údržba trávníku + vybavení
 *  - Psycholog: zvedá morálku týmu
 *  - Úkoly zaměstnanců (staff-tasks.ts)
 *  - Údržba poolu volných zaměstnanců per okres
 * Týdně (pondělí, herní den):
 *  - Kurzy: odpočet týdnů + dokončení (přičtení bodů atributu)
 *  - Trenér U21: kdo je zralý na áčko a kdo jen sedí (u21-coach-report.ts)
 *  - Skaut: týdenní tip na talent
 *
 * Boosty tréninku (asistent, trenér mládeže/brankářů, kondiční) a zápasu (gkBonus, kotel,
 * scout, občerstvení) NEJSOU tady — musí běžet v momentě simulace (daily-tick training blok,
 * match-runner). Cron je zpětně nedožene.
 *
 * Cloudflare může běh kdykoli utnout (23. 12. 2026 skončil po 15 minutách uprostřed klubů).
 * Hotové části se proto zapisují do `daily_tick_steps` s předponou `staff:` a běh v 6:00
 * dodělá jen to, co chybí. Kluby se zpracují každý jednou dávkou i se záznamem o hotovém klubu:
 * buď platí všechno, nebo nic, a podruhé se klub zpracovat nedá.
 */

import type { Bindings } from "../index";
import { logger } from "../lib/logger";
import { createRng } from "../generators/rng";
import { decideTick, TickSteps, type TickMark } from "../season/daily-tick-steps";
import { STAFF_ATTRIBUTE_LABELS, type StaffAttributeKey } from "@okresni-masina/shared";
import { calculateStaffEffects, type StaffEffects } from "./staff-effects";
import { staffParticipantId } from "./staff-conversation";
import { maintainStaffPool } from "./staff-generator";
import { NO_DOCTOR, loadStaffMember, sendAsStaff, sendFromRole } from "./staff-member";
import { sendStaffSystemMessage } from "./staff-messages";

export interface StaffTickResult {
  date: string;
  dayOfWeek: number;
  regenTeams: number;
  healedExtra: number;
  coursesDone: number;
  scoutTips: number;
  newCandidates: number;
  /** Den už je hotový, nebo ho právě zpracovává jiný běh. */
  skipped?: "done" | "running" | "unavailable";
  /** Běh pokračoval po nedokončeném. */
  resumed?: boolean;
  /** Co selhalo; den pak nezůstane zapsaný jako hotový. */
  failedSteps?: string[];
}

export interface StaffTickOptions {
  /** Jen ruční spuštění správcem: obejde značku dne, hotové části ale neopakuje. */
  force?: boolean;
  /** Kluby, na které se už ten den dostalo, a není to zapsané. */
  doneTeamIds?: string[];
}

const STEP_STARTED = "staff:started";
export const STEP_DONE = "staff:done";
const teamStep = (teamId: string) => `staff:team:${teamId}`;

export const EQUIP_CATEGORIES = [
  "balls", "jerseys", "training_cones", "first_aid", "boots_stock", "bibs", "goalkeeper_gear",
  "water_bottles", "tactics_board", "gym_corner", "training_wall", "club_grill", "fan_drums",
  "winter_gear", "video_setup", "laundry", "mower", "pitch_heating", "pitch_irrigation", "coffee_maker",
  "sports_drinks", "raffle", "pa_system", "trophy_case", "area_security", "nutrition"
];

interface StaffDbRow {
  team_id: string;
  role: string;
  coaching: number;
  medicine: number;
  maintenance: number;
  judgement: number;
  communication: number;
  work_rate: number;
  charm: number;
}

/** Načte všechny najaté zaměstnance a spočítá efekty per tým. */
async function loadStaffEffectsByTeam(db: D1Database): Promise<Map<string, StaffEffects>> {
  const map = new Map<string, StaffEffects>();
  const all = await db.prepare(
    "SELECT team_id, role, coaching, medicine, maintenance, judgement, communication, work_rate, charm FROM staff_members WHERE team_id IS NOT NULL AND role IS NOT NULL"
  ).all<StaffDbRow>().catch((e) => { logger.warn({ module: "staff-tick" }, "load staff", e); return { results: [] as StaffDbRow[] }; });
  const byTeam = new Map<string, StaffDbRow[]>();
  for (const r of all.results) {
    const arr = byTeam.get(r.team_id) ?? [];
    arr.push(r);
    byTeam.set(r.team_id, arr);
  }
  for (const [tid, rows] of byTeam) map.set(tid, calculateStaffEffects(rows));
  return map;
}

/** Herní den = deterministicky reálný den (16:00 UTC) + offset (game_clock), stejně jako daily-tick. */
export async function staffTickDate(db: D1Database, now: Date): Promise<Date> {
  const clock = await db.prepare("SELECT offset_days FROM game_clock WHERE id = 1").first<{ offset_days: number }>()
    .catch((e) => { logger.warn({ module: "staff-tick" }, "load game clock", e); return null; });
  if (!clock) return now;
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 16, 0, 0, 0));
  date.setUTCDate(date.getUTCDate() + clock.offset_days);
  return date;
}

const stepInsert = (verb: "INSERT" | "INSERT OR IGNORE" | "INSERT OR REPLACE") => `${verb} INTO daily_tick_steps (day, step, done_at) VALUES (?, ?, ?)`;

/**
 * Zlomek bodu se doplácí pravděpodobností: přes měsíc to vyjde na tolik, kolik správce reálně
 * umí, a lepší člověk je znát okamžitě. Zaokrouhlení by dělalo jen „nic“, nebo „celý bod“.
 */
function splitRate(rate: number): { whole: number; pct: number } {
  const whole = Math.floor(rate);
  return { whole, pct: Math.round((rate - whole) * 100) };
}

const EQUIP_REPAIR_SQL = `UPDATE equipment SET ${EQUIP_CATEGORIES.map((cat) =>
  `${cat}_condition = CASE WHEN ${cat} > 0
     THEN MIN(100, ${cat}_condition + ?1 + (CASE WHEN (ABS(RANDOM()) % 100) < ?2 THEN 1 ELSE 0 END))
     ELSE ${cat}_condition END`).join(", ")} WHERE team_id = ?3 OR team_id IN (SELECT id FROM teams WHERE parent_team_id = ?3)`;

interface TeamWork { statements: D1PreparedStatement[]; healIndex: number; regen: boolean }

/** Denní práce zaměstnanců jednoho klubu jako dotazy pro jednu dávku. */
function teamWork(db: D1Database, tid: string, fx: StaffEffects): TeamWork {
  const statements: D1PreparedStatement[] = [];
  let healIndex = -1;
  const regen = fx.conditionRegenBonus > 0;

  // Masér: regenerace kondice (vzor posilovna)
  if (regen) {
    statements.push(db.prepare(
      `INSERT INTO condition_log (player_id, team_id, old_value, new_value, delta, source, description)
       SELECT id, team_id,
         json_extract(life_context, '$.condition'),
         MIN(100, json_extract(life_context, '$.condition') + ?),
         MIN(100, json_extract(life_context, '$.condition') + ?) - json_extract(life_context, '$.condition'),
         'staff', 'Masér'
       FROM players WHERE team_id = ?
         AND json_extract(life_context, '$.condition') IS NOT NULL
         AND MIN(100, json_extract(life_context, '$.condition') + ?) != json_extract(life_context, '$.condition')`,
    ).bind(fx.conditionRegenBonus, fx.conditionRegenBonus, tid, fx.conditionRegenBonus));
    statements.push(db.prepare(
      `UPDATE players SET life_context = json_set(life_context, '$.condition',
        MIN(100, json_extract(life_context, '$.condition') + ?)) WHERE team_id = ?`,
    ).bind(fx.conditionRegenBonus, tid));
  }

  // Lékař: šance na -1 den navíc pro každé zranění týmu.
  // Jen skutečná zranění: osobní volno ani předstírané zranění lékař nezkrátí.
  if (fx.injuryExtraHealChance > 0) {
    healIndex = statements.length;
    statements.push(db.prepare(
      `UPDATE injuries SET days_remaining = MAX(0, days_remaining - 1)
       WHERE days_remaining > 0 AND (ABS(RANDOM()) % 100) < ?
         AND is_fake = 0 AND osobni_volno = 0
         AND player_id IN (SELECT id FROM players WHERE team_id = ?)`,
    ).bind(Math.round(fx.injuryExtraHealChance * 100), tid)); // 0..50
  }

  // Správce hřiště: údržba trávníku a vybavení (přičte stav zpět). O vybavení U21 se stará taky.
  const pitch = splitRate(fx.pitchDegradationReduction * 3); // 0..1,2 bodu/den
  if (pitch.whole > 0 || pitch.pct > 0) {
    statements.push(db.prepare(
      `UPDATE stadiums SET pitch_condition = MIN(100, pitch_condition + ?
         + (CASE WHEN (ABS(RANDOM()) % 100) < ? THEN 1 ELSE 0 END))
        WHERE team_id = ?`,
    ).bind(pitch.whole, pitch.pct, tid));
  }
  const equip = splitRate(fx.equipDegradationReduction * 2); // 0..0,8 bodu/den
  if (equip.whole > 0 || equip.pct > 0) {
    statements.push(db.prepare(EQUIP_REPAIR_SQL).bind(equip.whole, equip.pct, tid));
  }

  // Psycholog: zvedá morálku áčka i U21 (nudge +1 k vyššímu pásmu, nikdy dolů)
  if (fx.moraleTargetBonus > 0) {
    const floor = 50 + fx.moraleTargetBonus;
    statements.push(db.prepare(
      `UPDATE players SET life_context = json_set(life_context, '$.morale',
         MIN(?1, json_extract(life_context, '$.morale') + 1))
       WHERE team_id IN (SELECT id FROM teams WHERE id = ?2 OR parent_team_id = ?2) AND json_extract(life_context, '$.morale') < ?1`,
    ).bind(floor, tid));
  }
  return { statements, healIndex, regen };
}

/**
 * Spustí denní/týdenní staff tick. Hotový den přeskočí, v nedoběhlém pokračuje až 20 minut
 * po jeho startu (do té doby může původní běh ještě pracovat).
 */
export async function executeStaffTick(env: Pick<Bindings, "DB"> & Partial<Bindings>, gameDate?: Date, options: StaffTickOptions = {}): Promise<StaffTickResult> {
  const now = gameDate ?? new Date();
  const db = env.DB;
  const effectiveDate = await staffTickDate(db, now);
  const day = effectiveDate.toISOString().slice(0, 10);
  const dayOfWeek = effectiveDate.getUTCDay();
  const result: StaffTickResult = {
    date: effectiveDate.toISOString(), dayOfWeek,
    regenTeams: 0, healedExtra: 0, coursesDone: 0, scoutTips: 0, newCandidates: 0,
  };

  if (options.doneTeamIds?.length) {
    await db.batch(options.doneTeamIds.map((id) => db.prepare(stepInsert("INSERT OR IGNORE")).bind(day, teamStep(id), now.toISOString())));
  }
  const steps = await TickSteps.load(db, day);
  if (!steps.available) {
    // Bez záznamů by se při pokračování všechno provedlo podruhé.
    logger.error({ module: "staff-tick" }, `práce zaměstnanců ${day} neproběhla, záznam hotových kroků není k dispozici`);
    return { ...result, skipped: "unavailable" };
  }
  const started = await db.prepare("SELECT done_at FROM daily_tick_steps WHERE day = ? AND step = ?").bind(day, STEP_STARTED).first<{ done_at: string }>();
  const mark: TickMark | null = steps.isDone(STEP_DONE) ? { state: "done", at: "" } : started ? { state: "started", at: started.done_at } : null;
  const decision = decideTick(mark, now.getTime(), options.force === true);
  if (decision === "skip_done" || decision === "skip_running") {
    logger.info({ module: "staff-tick" }, `SKIP, práce zaměstnanců ${day} ${decision === "skip_done" ? "už je hotová" : "právě běží"}`);
    return { ...result, skipped: decision === "skip_done" ? "done" : "running" };
  }
  if (decision === "resume") {
    result.resumed = true;
    logger.warn({ module: "staff-tick" }, `RESUME, práce zaměstnanců ${day} pokračuje po nedokončeném běhu`);
  }
  await db.prepare(stepInsert("INSERT OR REPLACE")).bind(day, STEP_STARTED, now.toISOString()).run();

  const fxByTeam = await loadStaffEffectsByTeam(db);
  logger.info({ module: "staff-tick" }, `START dayOfWeek=${dayOfWeek} teams=${fxByTeam.size}`);

  // ── Denní efekty per tým: jedna dávka = jedna transakce i se záznamem o hotovém klubu ──
  for (const [tid, fx] of fxByTeam) {
    const step = teamStep(tid);
    if (steps.isDone(step)) continue;
    const work = teamWork(db, tid, fx);
    if (work.statements.length === 0) continue;
    try {
      // Záznam už existuje = klub zpracoval souběžný běh; dávka spadne celá a nic se nezdvojí.
      const res = await db.batch([db.prepare(stepInsert("INSERT")).bind(day, step, new Date().toISOString()), ...work.statements]);
      if (work.regen) result.regenTeams++;
      if (work.healIndex >= 0) result.healedExtra += res[work.healIndex + 1].meta?.changes ?? 0;
    } catch (e) {
      if (/UNIQUE constraint/i.test(String(e))) {
        logger.warn({ module: "staff-tick", teamId: tid }, "klub mezitím zpracoval jiný běh", e);
        continue;
      }
      steps.failed.push(step);
      logger.error({ module: "staff-tick", teamId: tid }, "denní práce zaměstnanců klubu", e);
    }
  }

  // Zranění, která lékař dohojil na 0 → detekce + smazání.
  // Zprávu „zranění zaléčeno" dostanou jen skutečná zranění, ne volno ani simulant.
  await steps.run("staff:healed", async () => {
    const healed = await db.prepare(
      "SELECT p.team_id, p.first_name, p.last_name FROM injuries i JOIN players p ON i.player_id = p.id WHERE i.days_remaining <= 0 AND i.is_fake = 0 AND i.osobni_volno = 0"
    ).all<{ team_id: string; first_name: string; last_name: string }>()
      .catch((e) => { logger.warn({ module: "staff-tick" }, "detect healed", e); return { results: [] as never[] }; });
    if (healed.results.length > 0) {
      await db.prepare("DELETE FROM injuries WHERE days_remaining <= 0").run()
        .catch((e) => logger.warn({ module: "staff-tick" }, "delete healed", e));
      for (const h of healed.results) {
        await sendFromRole(db, h.team_id, "lekar", `🩹 ${h.first_name} ${h.last_name} je zpět fit, zranění zaléčeno.`, NO_DOCTOR);
      }
    }
  });

  // ── Úkoly zaměstnanců (denně): ranní práce v den zápasu, uzavření po zápase, dlouhé úkoly ──
  // Každý úkol si odpracovaný den zabírá sám, opakování snese.
  await steps.run("staff:tasks", async () => {
    const { runStaffTasks } = await import("./staff-tasks");
    const tr = await runStaffTasks(db, effectiveDate.toISOString());
    logger.info({ module: "staff-tick" }, `úkoly: ráno=${tr.matchDayWork} uzavřeno=${tr.closed} zrušeno=${tr.expired} dny=${tr.weeklyDays} hotovo=${tr.finished}`);
  });

  // ── Údržba poolu volných zaměstnanců (denně, per okres) ──
  await steps.run("staff:pool", async () => {
    const staffRng = createRng(now.getTime() + 4242);
    result.newCandidates = await maintainStaffPool(db, staffRng, now);
  });

  // ── Hlášení skautů: prošlá a ta, která sebral jiný klub (denně) ──
  // Losuje se, koho sebere jiný klub: nejvýš jednou za den.
  await steps.once("staff:scout-reports", async () => {
    const { maintainScoutReports } = await import("../scouting/scout-work");
    const pushEnv = { VAPID_PUBLIC_KEY: env.VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY: env.VAPID_PRIVATE_KEY, VAPID_SUBJECT: env.VAPID_SUBJECT };
    await maintainScoutReports(db, pushEnv, now);
  });

  // ── Skauti na úkolech (scouting/scout-work.ts) ──
  // Týdenní úkoly (oblast, ligy) objíždějí kluby v pondělí. Mise (sledování hráče, rozbor
  // soupeře) skaut odvede dva dny po zadání, proto se ostatní dny pouští jen ony.
  // Den práce si každý úkol zabírá sám, opakování snese.
  await steps.run("staff:scout-work", async () => {
    const { runScoutWork } = await import("../scouting/scout-work");
    const sw = await runScoutWork(env, { gameDate: effectiveDate.toISOString(), missionsOnly: dayOfWeek !== 1 });
    result.scoutTips += sw.reports;
  });

  // ── Týdenní (pondělí): kurzy + skautův tip ──
  if (dayOfWeek === 1) {
    // Odpočet týdnů běžících kurzů
    await steps.once("staff:course-countdown", async () => {
      await db.prepare(
        "UPDATE staff_members SET course_weeks_remaining = course_weeks_remaining - 1 WHERE team_id IS NOT NULL AND course_weeks_remaining > 0"
      ).run();
    });

    // Dokončené kurzy → přičíst body k atributu
    const doneCourses = await db.prepare(
      "SELECT id, team_id, first_name, last_name, course_attribute, course_points FROM staff_members WHERE team_id IS NOT NULL AND course_attribute IS NOT NULL AND (course_weeks_remaining IS NULL OR course_weeks_remaining <= 0)"
    ).all<{ id: string; team_id: string; first_name: string; last_name: string; course_attribute: string; course_points: number }>()
      .catch((e) => { logger.warn({ module: "staff-tick" }, "load done courses", e); return { results: [] as never[] }; });
    const ALLOWED_ATTRS = new Set(["coaching", "medicine", "maintenance", "judgement", "communication", "work_rate", "charm"]);
    for (const c of doneCourses.results) {
      if (!ALLOWED_ATTRS.has(c.course_attribute)) {
        // Guard proti SQL injection přes název sloupce — jen vyčistit
        await db.prepare("UPDATE staff_members SET course_attribute = NULL, course_points = NULL, course_weeks_remaining = NULL WHERE id = ?")
          .bind(c.id).run().catch((e) => logger.warn({ module: "staff-tick" }, "clear invalid course", e));
        continue;
      }
      await db.prepare(
        `UPDATE staff_members SET ${c.course_attribute} = MIN(20, ${c.course_attribute} + ?), course_attribute = NULL, course_points = NULL, course_weeks_remaining = NULL WHERE id = ?`
      ).bind(c.course_points ?? 0, c.id).run().catch((e) => logger.warn({ module: "staff-tick" }, "course complete", e));
      const attrLabel = STAFF_ATTRIBUTE_LABELS[c.course_attribute as StaffAttributeKey] ?? c.course_attribute;
      await sendStaffSystemMessage(db, c.team_id, "Vedení klubu", "Vedení",
        `🎓 ${c.first_name} ${c.last_name} dokončil kurz (+${c.course_points} ${attrLabel}).`);
      result.coursesDone++;
    }

    // Trenéři U21 píšou, kdo je zralý na áčko a kdo jen sedí. Každý klub si odeslání zabírá sám, opakování snese.
    await steps.run("staff:u21-reports", async () => {
      const { sendU21Reports } = await import("./u21-coach-report");
      logger.info({ module: "staff-tick" }, `pondělní zprávy trenérů U21: ${await sendU21Reports(db, day)}`);
    });

    /*
     * Skautův tip.
     *
     * Dřív poslal jméno bez čísel a bez důvodu („Tip na talent: Patrik Karabec
     * (DEF)") a bral kohokoli z okresu — i třicetiletého s ratingem 30. Zpráva
     * tím neříkala nic a chodila každý týden znovu.
     *
     * Teď je měřítkem KÁDR TRENÉRA, ne absolutní číslo. Rating v téhle hře
     * neběží na stovkové škále: průměr hráče v kádru je kolem třiceti, takže
     * „rating 44" nikomu nic neříká, dokud nevidí, co má doma. Tip má smysl
     * jedině tehdy, když by hráč v týmu k něčemu byl — a když v okrese nikdo
     * takový není, skaut MLČÍ.
     */
    // Skaut na úkolu posílá hlášení z úkolu, pasivní tip z vlastního okresu ten týden nedělá.
    // Sledování konkrétních hráčů se za úkol nepočítá.
    const scouts = await db.prepare(
      `SELECT sm.id, sm.team_id, v.district, sm.judgement, sm.communication
       FROM staff_members sm JOIN teams t ON sm.team_id = t.id JOIN villages v ON t.village_id = v.id
       WHERE sm.role = 'skaut' AND sm.team_id IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM scout_assignments sa
           WHERE (sa.staff_id = sm.id OR (sa.staff_id IS NULL AND sa.team_id = sm.team_id))
             AND sa.status = 'active' AND sa.assignment_type != 'player'
         )`
    ).all<{ id: string; team_id: string; district: string; judgement: number; communication: number }>()
      .catch((e) => { logger.warn({ module: "staff-tick" }, "load scouts", e); return { results: [] as never[] }; });

    for (const s of scouts.results) {
      if (!(await steps.claim(`staff:tip:${s.id}`))) continue;
      const kandidati = await db.prepare(
        `SELECT id, first_name, last_name, position, age, overall_rating, hidden_talent
         FROM free_agents WHERE district = ?`,
      ).bind(s.district)
        .all<TipKandidat>()
        .catch((e) => { logger.warn({ module: "staff-tick" }, "scout tip", e); return { results: [] as TipKandidat[] }; });
      if (kandidati.results.length === 0) continue;

      // Laťka je vlastní kádr: co má trenér doma na té které pozici.
      const kadr = await db.prepare(
        `SELECT position, COUNT(*) pocet, ROUND(AVG(overall_rating)) prumer, MAX(overall_rating) nejlepsi
         FROM players WHERE team_id = ? GROUP BY position`,
      ).bind(s.team_id).all<LatkaPostu & { position: string }>()
        .catch((e) => { logger.warn({ module: "staff-tick" }, "kádr pro tip", e); return { results: [] as never[] }; });
      const latky = new Map(kadr.results.map((r) => [r.position, { pocet: r.pocet, prumer: r.prumer, nejlepsi: r.nejlepsi }]));

      // Nedoporučovat pořád dokola toho samého — kdo padl v posledních pár
      // hlášeních, jde stranou. Odpovědi trenérovi na SMS (staff-sms.ts) hlášení nejsou.
      const drive = await db.prepare(
        `SELECT m.body FROM messages m JOIN conversations c ON c.id = m.conversation_id
         WHERE c.team_id = ? AND c.type = 'system' AND (c.participant_id = ? OR c.title = 'Skaut')
           AND m.sender_type != 'user' AND COALESCE(json_extract(m.metadata, '$.type'), '') != 'staff_reply'
         ORDER BY m.sent_at DESC LIMIT 4`,
      ).bind(s.team_id, staffParticipantId(s.id)).all<{ body: string }>()
        .catch((e) => { logger.warn({ module: "staff-tick" }, "historie skauta", e); return { results: [] }; });

      const tip = vyberTip(
        kandidati.results,
        latky,
        (2 * (s.judgement ?? 5) + (s.communication ?? 5)) / 3,
        (drive.results ?? []).map((m) => m.body).join(" "),
      );
      if (!tip) continue;

      const scout = await loadStaffMember(db, s.team_id, s.id);
      if (scout) await sendAsStaff(db, scout, textTipu(tip));
      else await sendStaffSystemMessage(db, s.team_id, "Skaut", "Skaut", textTipu(tip));
      result.scoutTips++;
    }
  }

  if (steps.failed.length > 0) {
    result.failedSteps = steps.failed;
    logger.error({ module: "staff-tick" }, `NEDOKONČENO, selhalo: ${steps.failed.join(", ")}`);
    return result;
  }
  await steps.claim(STEP_DONE);
  logger.info({ module: "staff-tick" }, `DONE regen=${result.regenTeams} healed=${result.healedExtra} courses=${result.coursesDone} scout=${result.scoutTips} newCand=${result.newCandidates}`);
  return result;
}

export interface StaffTickProgress {
  day: string;
  done: boolean;
  /** V pořadí, v jakém běh kluby bere. */
  teams: Array<{ teamId: string; name: string; hasMasseur: boolean; masseurLogged: boolean; stepDone: boolean }>;
}

/** Jak daleko dnešní práce zaměstnanců došla. Jen čte; podklad pro ruční dodělání. */
export async function staffTickProgress(db: D1Database, now: Date): Promise<StaffTickProgress> {
  const day = (await staffTickDate(db, now)).toISOString().slice(0, 10);
  const [steps, fxByTeam, names, logged] = await Promise.all([
    TickSteps.load(db, day),
    loadStaffEffectsByTeam(db),
    db.prepare("SELECT id, name FROM teams").all<{ id: string; name: string }>(),
    db.prepare("SELECT DISTINCT team_id FROM condition_log WHERE source = 'staff' AND description = 'Masér' AND created_at >= ?")
      .bind(now.toISOString().slice(0, 10)).all<{ team_id: string }>(),
  ]);
  const nameOf = new Map(names.results.map((t) => [t.id, t.name]));
  const withLog = new Set(logged.results.map((r) => r.team_id));
  return {
    day,
    done: steps.isDone(STEP_DONE),
    teams: [...fxByTeam].map(([teamId, fx]) => ({
      teamId, name: nameOf.get(teamId) ?? "?", hasMasseur: fx.conditionRegenBonus > 0,
      masseurLogged: withLog.has(teamId), stepDone: steps.isDone(teamStep(teamId)),
    })),
  };
}

/** Post slovem — „(DEF)" trenérovi nic neřekne, „obránce" ano. */
const POST_SLOVEM: Record<string, string> = {
  GK: "brankář", DEF: "obránce", MID: "záložník", FWD: "útočník",
};

export interface TipKandidat {
  id: string; first_name: string; last_name: string; position: string;
  age: number; overall_rating: number; hidden_talent: number;
}

/** Laťka na jednom postu: co má trenér doma. */
export interface LatkaPostu { pocet: number; prumer: number; nejlepsi: number }

/** Proč skaut hráče vytáhl — rozhoduje i o pořadí, co se hlásí dřív. */
export type DuvodTipu = "chybi" | "nejlepsi" | "talent" | "zaloha";

export interface Tip { hrac: TipKandidat; duvod: DuvodTipu }

const PORADI: DuvodTipu[] = ["chybi", "nejlepsi", "talent", "zaloha"];

/**
 * Koho z okresu stojí za to hlásit.
 *
 * Skaut neporovnává hráče s absolutním číslem, ale s kádrem, který trenér má.
 * Brankář s ratingem 10 a velkým skrytým talentem je pořád brankář s ratingem
 * 10: když má klub doma tři lepší, není o čem psát. Naopak obránce, co by byl
 * hned nejlepší v týmu, stojí za zprávu, i kdyby žádný talent navíc neměl.
 *
 * Hlásí se jen to, co je novina: chybějící post, posila do základu, talent
 * nebo záloha tam, kde je trenér na postu sám. „Byl by do rotace" novina není
 * — to by chodilo každý týden o pěti pořád stejných lidech.
 *
 * Vrací `null`, když nikdo neprojde — mlčení je správná odpověď.
 */
export function vyberTip(
  kandidati: TipKandidat[],
  latky: Map<string, LatkaPostu>,
  eff: number,
  zminen = "",
): Tip | null {
  // Jak hluboko skaut vidí. Mizerný pozná jen hotového hráče, dobrý i surový
  // talent, který se na ratingu zatím neprojevil.
  const prahTalentu = Math.round(30 - eff); // eff 5 → 25, eff 18 → 12

  const tipy: Tip[] = [];
  for (const k of kandidati) {
    if (zminen.includes(`${k.first_name} ${k.last_name}`)) continue;
    const latka = latky.get(k.position);
    if (!latka) { tipy.push({ hrac: k, duvod: "chybi" }); continue; }
    if (k.overall_rating >= latka.nejlepsi) { tipy.push({ hrac: k, duvod: "nejlepsi" }); continue; }
    // Surový talent smí být za dnešním průměrem, ale ne propadlý úplně.
    if (k.age <= 23 && k.hidden_talent >= prahTalentu && k.overall_rating >= latka.prumer - 8) {
      tipy.push({ hrac: k, duvod: "talent" }); continue;
    }
    // Na postu sám: zranění nebo karta a nemá kým hrát.
    if (latka.pocet <= 1 && k.overall_rating >= latka.prumer - 5) tipy.push({ hrac: k, duvod: "zaloha" });
  }
  if (tipy.length === 0) return null;

  tipy.sort((a, b) => {
    const d = PORADI.indexOf(a.duvod) - PORADI.indexOf(b.duvod);
    if (d !== 0) return d;
    return (b.hrac.overall_rating + b.hrac.hidden_talent / 2)
      - (a.hrac.overall_rating + a.hrac.hidden_talent / 2);
  });
  return tipy[0];
}

/**
 * Co skaut o hráči napíše.
 *
 * Vždycky věk, post a rating — bez čísel je tip k ničemu — a k tomu věta,
 * PROČ ho vytáhl, vztažená ke kádru. „Rating 44" samo o sobě trenér neumí
 * zařadit; „hned by ti byl nejlepším obráncem" ano.
 */
export function textTipu(tip: Tip): string {
  const p = tip.hrac;
  const post = POST_SLOVEM[p.position] ?? p.position;
  const duvod = tip.duvod === "chybi"
    ? `Na tenhle post nemáš v kádru nikoho.`
    : tip.duvod === "nejlepsi"
      ? `Hned by ti byl nejlepším, koho na tomhle postu máš.`
      : tip.duvod === "talent"
        ? `Dnes ještě není na tvoje, ale má v sobě víc, než ukazuje.`
        : `Na tomhle postu jsi v kádru sám, tenhle by ti kryl záda.`;
  return `🔍 ${p.first_name} ${p.last_name} ${p.age} let, ${post}, rating ${p.overall_rating}. `
    + `${duvod} Najdeš ho v Přestupech mezi volnými.`;
}
