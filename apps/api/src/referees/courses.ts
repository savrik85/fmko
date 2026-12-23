/**
 * Školení rozhodčích. Objednává komisař, platí pokladna řídící soutěže okresu
 * z rozpočtu, který odhlasovalo grémium (`referee_training_budget`).
 *
 * Kurz běží čtrnáct herních dnů a sudí při něm dál píská. Kolik mu přinese, se
 * spočítá už při objednání podle důvěry, takže komisař předem ví, co kupuje.
 */

import { createNotification } from "../community/notifications";
import { recordCompetitionEntry } from "../competition/ledger";
import { gameExpiry } from "../lib/game-time";
import { logger } from "../lib/logger";
import { nextLicence } from "./licences";
import { refereeFullName } from "./referee-generator";
import { changeTrust, trustOf, TRUST } from "./trust";

const M = "referee-courses";

export const COURSE_PRICE = 3_000;
export const COURSE_DAYS = 14;
export const MAX_RUNNING_COURSES = 3;
/** Pod touhle důvěrou sudí školení odmítne. */
export const TRUST_REFUSES = -50;
const TRUST_LOW = -20, TRUST_HIGH = 30;

export type CourseKind = "rules" | "fitness" | "emotions";
type CourseAxis = "experience" | "fitness" | "home_bias";

export const COURSES: Record<CourseKind, { label: string; axis: CourseAxis; axisLabel: string; gain: number }> = {
  rules: { label: "Výklad pravidel", axis: "experience", axisLabel: "zkušenost", gain: 10 },
  fitness: { label: "Fyzická příprava", axis: "fitness", axisLabel: "kondice", gain: 15 },
  emotions: { label: "Práce s emocemi", axis: "home_bias", axisLabel: "vliv domácího kotle", gain: 15 },
};

type CourseAxes = Record<CourseAxis, number>;

/** O kolik se sudímu vlastnost posune. Nula = kurz už nic nepřinese. */
export function courseChange(kind: CourseKind, ref: CourseAxes, trust: number): number {
  const { axis, gain } = COURSES[kind];
  const points = Math.round(gain * (trust < TRUST_LOW ? 0.5 : trust >= TRUST_HIGH ? 1.25 : 1));
  if (axis !== "home_bias") return Math.max(0, Math.min(points, 100 - ref[axis]));
  // Padesátka je neutrál, kurz k ní jde z obou stran.
  const distance = 50 - ref.home_bias;
  return Math.sign(distance) * Math.min(points, Math.abs(distance));
}

export interface CourseOrder {
  /** Řídící soutěž okresu, z její pokladny se platí. */
  leagueId: string;
  district: string;
  seasonNumber: number;
  refereeId: string;
  kind: CourseKind;
  userId: string;
  teamId: string;
  gameDate: string;
  budget: number;
  /** Volné peníze pokladny po odečtení závazků rozehrané sezóny. */
  freeBalance: number;
}

export type CourseResult = { ok: true; id: string; change: number; endsAt: string } | { ok: false; reason: string };

const czk = (n: number) => `${n.toLocaleString("cs")} Kč`;

export async function spentOnCourses(db: D1Database, leagueId: string, seasonNumber: number): Promise<number> {
  const row = await db.prepare("SELECT COALESCE(SUM(price), 0) AS n FROM referee_courses WHERE league_id = ? AND season_number = ?")
    .bind(leagueId, seasonNumber).first<{ n: number }>();
  return row?.n ?? 0;
}

export async function orderCourse(db: D1Database, o: CourseOrder): Promise<CourseResult> {
  const course = Object.hasOwn(COURSES, o.kind) ? COURSES[o.kind] : null;
  if (!course) return { ok: false, reason: "Takový kurz není." };

  const ref = await db.prepare(
    "SELECT experience, fitness, home_bias FROM referees WHERE id = ? AND district = ? AND status = 'active'"
  ).bind(o.refereeId, o.district).first<CourseAxes>();
  if (!ref) return { ok: false, reason: "Takový rozhodčí na listině není." };

  const trust = (await trustOf(db, o.userId)).get(o.refereeId)?.trust ?? 0;
  if (trust < TRUST_REFUSES) return { ok: false, reason: "Školení od tebe odmítá. Nejdřív musí vychladnout." };
  const change = courseChange(o.kind, ref, trust);
  if (change === 0) return { ok: false, reason: "Tenhle kurz už nic nepřinese." };

  const [mine, running, spent] = await Promise.all([
    db.prepare("SELECT 1 AS n FROM referee_courses WHERE referee_id = ? AND season_number = ?").bind(o.refereeId, o.seasonNumber).first(),
    db.prepare("SELECT COUNT(*) AS n FROM referee_courses WHERE league_id = ? AND status = 'running'").bind(o.leagueId).first<{ n: number }>(),
    spentOnCourses(db, o.leagueId, o.seasonNumber),
  ]);
  if (mine) return { ok: false, reason: "Letos už jedno školení má. Další až příští sezónu." };
  if ((running?.n ?? 0) >= MAX_RUNNING_COURSES) return { ok: false, reason: "Školit se můžou najednou nejvýš tři rozhodčí. Počkej, až někdo skončí." };
  if (o.budget <= 0) return { ok: false, reason: "Grémium zatím neschválilo rozpočet na školení." };
  if (spent + COURSE_PRICE > o.budget) return { ok: false, reason: `Rozpočet na školení je vyčerpaný (${czk(spent)} z ${czk(o.budget)}).` };
  if (o.freeBalance < COURSE_PRICE) return { ok: false, reason: "V pokladně soutěže na školení nejsou volné peníze." };

  // Meze se hlídají ještě jednou přímo v zápisu, kdyby komisař klikl dvakrát rychle po sobě.
  const id = crypto.randomUUID();
  const endsAt = gameExpiry(o.gameDate, COURSE_DAYS);
  const saved = await db.prepare(
    `INSERT OR IGNORE INTO referee_courses
       (id, referee_id, league_id, season_number, kind, change_by, price, started_game_date, ends_game_date, ordered_by_user_id, ordered_by_team_id)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11
      WHERE (SELECT COUNT(*) FROM referee_courses WHERE league_id = ?3 AND status = 'running') < ?12
        AND (SELECT COALESCE(SUM(price), 0) FROM referee_courses WHERE league_id = ?3 AND season_number = ?4) + ?7 <= ?13`
  ).bind(id, o.refereeId, o.leagueId, o.seasonNumber, o.kind, change, COURSE_PRICE, o.gameDate, endsAt, o.userId, o.teamId,
    MAX_RUNNING_COURSES, o.budget).run();
  if ((saved.meta?.changes ?? 0) === 0) return { ok: false, reason: "Školení se mezitím změnilo, načti stránku znovu." };

  const paid = await recordCompetitionEntry(db, {
    leagueId: o.leagueId, seasonNumber: o.seasonNumber, type: "referee_training", amount: -COURSE_PRICE,
    description: `Školení rozhodčího: ${course.label}`, gameDate: o.gameDate, referenceId: `refcourse-${id}`,
  });
  if (!paid.written) {
    logger.error({ module: M }, `kurz ${id} se nepodařilo zaplatit, ruším ho`);
    await db.prepare("DELETE FROM referee_courses WHERE id = ?").bind(id).run();
    return { ok: false, reason: "Platbu se nepodařilo zapsat, zkus to znovu." };
  }

  await changeTrust(db, { refereeId: o.refereeId, userId: o.userId, delta: TRUST.course, reason: "Díky za to školení." });
  return { ok: true, id, change, endsAt };
}

interface DueCourse {
  id: string; referee_id: string; kind: CourseKind; change_by: number; ordered_by_team_id: string;
}

/** Dokončí kurzy, kterým doběhla lhůta. Opakovaný běh téhož dne nic nepřičte. */
export async function finishRefereeCourses(db: D1Database, gameDate: string): Promise<number> {
  // S novou sezónou se herní čas vrací zpět. Kurz „z budoucnosti“ by jinak visel měsíce.
  const due = await db.prepare(
    `SELECT id, referee_id, kind, change_by, ordered_by_team_id FROM referee_courses
      WHERE status = 'running' AND (ends_game_date <= ?1 OR started_game_date > ?1)`
  ).bind(gameDate).all<DueCourse>();

  let finished = 0;
  for (const c of due.results) {
    const course = COURSES[c.kind];
    if (!course) { logger.error({ module: M }, `kurz ${c.id} má neznámý druh ${c.kind}`); continue; }
    const axis = course.axis;
    try {
      // Jedna dávka = jedna transakce, `running` pustí změnu jen poprvé.
      const [, , closed] = await db.batch([
        db.prepare(`UPDATE referee_courses SET value_from = (SELECT ${axis} FROM referees WHERE id = referee_id) WHERE id = ? AND status = 'running'`).bind(c.id),
        db.prepare(
          `UPDATE referees SET ${axis} = MAX(0, MIN(100, ${axis} + ?))
            WHERE id = ? AND EXISTS (SELECT 1 FROM referee_courses WHERE id = ? AND status = 'running')`
        ).bind(c.change_by, c.referee_id, c.id),
        db.prepare(`UPDATE referee_courses SET status = 'done', value_to = (SELECT ${axis} FROM referees WHERE id = referee_id) WHERE id = ? AND status = 'running'`).bind(c.id),
      ]);
      if ((closed.meta?.changes ?? 0) === 0) continue;
      finished++;
      await announceFinished(db, c, gameDate);
    } catch (e) {
      logger.error({ module: M }, `dokončení kurzu ${c.id}`, e);
    }
  }
  return finished;
}

async function announceFinished(db: D1Database, c: DueCourse, gameDate: string): Promise<void> {
  const ref = await db.prepare("SELECT first_name, last_name, nickname, licence, experience FROM referees WHERE id = ?")
    .bind(c.referee_id).first<{ first_name: string; last_name: string; nickname: string | null; licence: string | null; experience: number }>();
  if (!ref) return;
  const licence = nextLicence(ref);
  if (licence) {
    await db.prepare("UPDATE referees SET licence_due_since = COALESCE(licence_due_since, ?) WHERE id = ?")
      .bind(gameDate, c.referee_id).run();
  }
  const course = COURSES[c.kind];
  await createNotification(
    db, c.ordered_by_team_id, "event", "Školení rozhodčího skončilo",
    `${refereeFullName(ref)}: ${course.label}, ${course.axisLabel} ${c.change_by > 0 ? "+" : "−"}${Math.abs(c.change_by)}.`
      + (licence ? ` Má na licenci ${licence}, udělit ji můžeš v grémiu.` : ""),
    "/soutez",
  );
}
