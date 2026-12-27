/** Docházka na tréninky (`teams.training_attendance`) a varování, že plán bez tréninku nezabere. */
import { MIN_TRAININGS_TO_JUDGE, type TrainingAttendance } from "@okresni-masina/shared";
import { logger } from "../lib/logger";

const M = "training-attendance";

/** Hráč → kolikrát trénoval a kolik tréninků od příchodu do týmu bylo. Áčko a U21 mají docházku zvlášť. */
export async function loadAttendance(db: D1Database, teamId: string): Promise<Map<string, TrainingAttendance>> {
  const row = await db.prepare("SELECT training_attendance FROM teams WHERE id = ?").bind(teamId).first<{ training_attendance: string | null }>()
    .catch((e) => { logger.warn({ module: M, teamId }, "načtení docházky", e); return null; });
  return parseAttendance(row?.training_attendance);
}

export function parseAttendance(raw: string | null | undefined): Map<string, TrainingAttendance> {
  const out = new Map<string, TrainingAttendance>();
  if (!raw) return out;
  try {
    for (const [id, v] of Object.entries(JSON.parse(raw) as Record<string, Partial<TrainingAttendance>>)) {
      out.set(id, { attended: v.attended ?? 0, total: v.total ?? 0 });
    }
  } catch (e) {
    logger.warn({ module: M }, "nečitelná docházka", e);
  }
  return out;
}

/** Docházka, která už o hráči něco říká, jinak null. */
export const judgedAttendance = (a: TrainingAttendance | undefined): TrainingAttendance | null => (a && a.total >= MIN_TRAININGS_TO_JUDGE ? a : null);

/** Stav docházky při zadání plánu. Po týdnu se porovná, jestli hráč chodí. */
export interface AttendanceSnapshot extends TrainingAttendance { teamId: string }

/** SMS po prvním týdnu plánu, nebo null, když hráč chodí. Nejvýš jeden trénink = plán zatím nezabírá. */
export function firstWeekWarning(name: string, start: TrainingAttendance, now: TrainingAttendance, injured: boolean): string | null {
  const total = now.total - start.total;
  const attended = now.attended - start.attended;
  if (total < 0 || attended < 0 || attended > 1) return null;
  if (injured) return `Trenére, ${name} je zraněný a za první týden plánu ${attended === 0 ? "netrénoval ani jednou" : "trénoval jen jednou"}. Dokud se nevrátí, plán mu nepomůže.`;
  if (total === 0) return `Trenére, za první týden plánu se netrénovalo, takže ${name} se zatím neposunul. Plán zabírá jen na tréninku.`;
  if (attended === total) return `Trenére, za první týden plánu byl jediný trénink. ${name} na něm byl, ale takhle to půjde pomalu.`;
  const missed = total === 1 ? "nebyl za první týden plánu na jediném tréninku"
    : `${attended === 0 ? "nebyl za první týden plánu ani na jednom" : "byl za první týden plánu jen na jednom"} ${[2, 3, 4, 6, 7].includes(total) ? "ze" : "z"} ${total} tréninků`;
  return `Trenére, ${name} ${missed}. Když nezačne chodit, plán mu nepomůže. Zkuste mu napsat.`;
}
