/**
 * Co hráč ví o trénincích: jestli byl na tom posledním, proč případně chyběl a kdy je další.
 *
 * Docházku losuje noční tick kolem čtvrté ráno (season/daily-tick.ts) a trenér ji hned ráno vidí
 * na stránce Trénink. Prompt hráče znal jen rozpis dnů, takže hráč absenci popřel a sliboval, že
 * na dnešní trénink teprve přijde (Kozák, produkce 30. 12.: „Kdo ti nakukal, že se na to vykašlu?
 * Večer na tréninku jsem“, a přitom chyběl; stejně Lupoměský 28. 12.).
 */

import { logger } from "../lib/logger";
import { COACH_REST_REASONS, SKIP_PLEDGE_REASONS, loadTrainings, shiftDay } from "./attendance-pledge";
import { matchDayLabel, playedDayLabel, pragueDay } from "./next-match";

const M = "training-facts";
/** Starší trénink už nikdo nerozebírá (tým mezitím přestal trénovat). */
const LAST_TRAINING_DAYS = 7;

/** `announced` = předem trenérovi řekl, že nepřijde; `rest` = volno mu dal trenér. */
type Attendance = { status: "attended" | "rest" | "announced" } | { status: "missed"; reason: string | null };

export interface LastTraining {
  /** Pražský den YYYY-MM-DD, kdy se trénink konal. */
  day: string;
  /** Účast podle id hráče. Kdo tu není, na tréninku být neměl (zraněný, nově příchozí). */
  players: ReadonlyMap<string, Attendance>;
}

export interface TrainingFacts {
  /** Ve které dny tým trénuje (0 = neděle). */
  weekdays: number[];
  last?: LastTraining;
  /** Nejbližší další trénink YYYY-MM-DD, bez zápasových dnů. */
  nextDay?: string;
}

function attendanceOf(attended: boolean, reason: string | undefined): Attendance {
  if (attended) return { status: "attended" };
  if (reason && COACH_REST_REASONS.includes(reason)) return { status: "rest" };
  if (reason && SKIP_PLEDGE_REASONS.includes(reason)) return { status: "announced" };
  return { status: "missed", reason: reason ?? null };
}

/** Poslední trénink z `teams.last_training_at` a `last_training_result`; starý nebo nečitelný = undefined. */
export function parseLastTraining(at: string | null | undefined, raw: string | null | undefined, now: Date): LastTraining | undefined {
  if (!at || !raw) return undefined;
  const held = new Date(at);
  if (Number.isNaN(held.getTime())) return undefined;
  const day = pragueDay(held);
  if (day < shiftDay(pragueDay(now), -LAST_TRAINING_DAYS)) return undefined;
  try {
    const stored = JSON.parse(raw) as {
      attendance?: Array<{ playerId?: string; attended?: boolean; reason?: string }>;
      rested?: Array<{ playerId?: string }>;
    };
    const players = new Map<string, Attendance>();
    for (const a of stored.attendance ?? []) if (a.playerId) players.set(a.playerId, attendanceOf(a.attended === true, a.reason));
    for (const r of stored.rested ?? []) if (r.playerId) players.set(r.playerId, { status: "rest" });
    return { day, players };
  } catch (e) {
    logger.warn({ module: M }, "nečitelný výsledek posledního tréninku", e);
    return undefined;
  }
}

/** Tréninky týmu, za který hráč hraje. Nikdy nehází: bez záznamu zůstane jen rozpis. */
export async function loadTrainingFacts(db: D1Database, teamId: string, now: Date = new Date()): Promise<TrainingFacts> {
  const [trainings, row] = await Promise.all([
    loadTrainings(db, teamId),
    db.prepare("SELECT last_training_at, last_training_result FROM teams WHERE id = ?")
      .bind(teamId).first<{ last_training_at: string | null; last_training_result: string | null }>()
      .catch((e) => { logger.warn({ module: M, teamId }, "poslední trénink", e); return null; }),
  ]);
  const today = pragueDay(now);
  return {
    weekdays: trainings.weekdays,
    last: parseLastTraining(row?.last_training_at, row?.last_training_result, now),
    nextDay: trainings.dates.find((day) => day >= today),
  };
}

const noon = (day: string) => new Date(`${day}T11:00:00.000Z`);

function attendanceLine(a: Attendance, when: string, coachSees: boolean): string {
  const head = `- Poslední trénink (${when}):`;
  switch (a.status) {
    case "attended":
      return `${head} byl jsi na něm.`;
    case "rest":
      return `${head} nebyl jsi na něm, ${coachSees ? "volno ti dal trenér" : "měl jsi volno"}.`;
    case "announced":
      return `${head} nebyl jsi na něm, jak jsi předem řekl.`;
    case "missed":
      return `${head} CHYBĚL jsi.`
        + (a.reason ? ` V docházce o tobě stojí: „${a.reason}“ (poznámka pro trenéra, mluví se v ní o tobě).` : "")
        + `${coachSees ? " Trenér to ví z docházky." : ""} Je to pravda: nezapírej to, netvrď, že jsi tam byl, a jiný důvod si nevymýšlej.`;
  }
}

/** Řádky do faktů pro jednoho hráče. `coachSees` = trenér, kterému píše, docházku toho týmu vidí. */
export function trainingFactLines(facts: TrainingFacts | undefined, playerId: string, o: { now: Date; coachSees: boolean }): string[] {
  if (!facts) return [];
  const { last, nextDay } = facts;
  const mine = last?.players.get(playerId);
  // Popisky dnů končí tečkou („1. 1.“) nebo závorkou, stojí proto na konci řádku.
  const next = nextDay ? matchDayLabel(noon(nextDay), o.now) : null;
  const lines: string[] = [];
  if (last && mine) lines.push(attendanceLine(mine, playedDayLabel(noon(last.day), o.now), o.coachSees));
  if (last?.day === pragueDay(o.now)) {
    lines.push(`- Dnešní trénink už proběhl, dnes už žádný není. Netvrď, že na něj teprve půjdeš.${next ? ` Další trénink: ${next}` : ""}`);
  } else if (next) {
    lines.push(`- Nejbližší trénink: ${next}`);
  }
  if (mine) lines.push("- Když ti trenér vyčte i starší trénink, nehádej se, že jsi tam byl: přesně si to nepamatuješ.");
  return lines;
}
