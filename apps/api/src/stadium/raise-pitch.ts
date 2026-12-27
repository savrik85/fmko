/** Zvednutí trávníku správcem: jen vyjmenovaným klubům, nikdy dolů a nikdy umělku. */

import { sqlPlaceholders } from "../competition/rules";
import { logger } from "../lib/logger";

export interface RaisedPitches {
  dryRun: boolean;
  pitches: Array<{ name: string; before: number; after: number }>;
  /** Kluby, kterým se nic nemění: trávník na téhle úrovni už mají, mají umělku, nebo neexistují. */
  unchanged: string[];
}

export async function raisePitches(
  db: D1Database, o: { teamIds: string[]; pitch: number; dryRun: boolean },
): Promise<RaisedPitches> {
  if (o.teamIds.length === 0) return { dryRun: o.dryRun, pitches: [], unchanged: [] };
  const { results: rows } = await db.prepare(
    `SELECT t.id, t.name, s.pitch_condition AS pitch FROM teams t JOIN stadiums s ON s.team_id = t.id
      WHERE t.id IN (${sqlPlaceholders(o.teamIds)}) AND s.pitch_condition < ?
        AND COALESCE(s.pitch_type, 'natural') <> 'artificial' ORDER BY t.name`,
  ).bind(...o.teamIds, o.pitch).all<{ id: string; name: string; pitch: number }>();
  if (!o.dryRun && rows.length > 0) {
    await db.batch(rows.map((r) =>
      db.prepare("UPDATE stadiums SET pitch_condition = MAX(pitch_condition, ?) WHERE team_id = ?").bind(o.pitch, r.id)));
    logger.info({ module: "raise-pitch" }, `trávník na ${o.pitch}: ${rows.map((r) => `${r.name} z ${r.pitch}`).join(", ")}`);
  }
  const raised = new Set(rows.map((r) => r.id));
  return {
    dryRun: o.dryRun,
    pitches: rows.map((r) => ({ name: r.name, before: r.pitch, after: o.pitch })),
    unchanged: o.teamIds.filter((id) => !raised.has(id)),
  };
}
