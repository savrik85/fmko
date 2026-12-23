/**
 * Pozdní příchod na zápas: hráč v kabině napsal „Dorazím trochu později, vezu babičku
 * z nemocnice“ (Jelínek, Čkyně 23. 12.) a v osobním chatu o tom nevěděl.
 *
 * Před zápasem se čte z kabiny (`loadUpcomingReplies`), příznak `late` nese zpráva. Kabina se
 * po zápase maže, proto si ho hráč předtím uloží do `life_context.lastLateArrival`. Na zápas
 * nemá pozdní příchod vliv: hráč přijde a hraje.
 */
import { logger } from "../lib/logger";
import type { PlayerSnapshot } from "./ai-player-scenarios";

/** Jak dlouho po zápase hráč o svém pozdním příchodu ví. */
const LATE_MEMORY_DAYS = 3;

/** Soupeř z názvu kabiny zápasu „⚽ vs SK Lhenice“. */
export function cabinOpponent(title: string | null | undefined): string | null {
  return title?.replace(/^⚽\s*vs\s*/u, "").trim() || null;
}

/**
 * Před smazáním kabiny odehraného zápasu: kdo psal, že dorazí později, si to zapamatuje.
 * Rozhoduje jeho poslední odpověď, ráno se mohl omluvit úplně.
 */
export async function rememberLateArrivals(db: D1Database, cabin: { id: string; title: string | null }, at: Date): Promise<void> {
  const rows = await db.prepare(
    `SELECT sender_id, body, json_extract(metadata, '$.late') AS late FROM messages
      WHERE conversation_id = ? AND sender_type = 'player' AND json_extract(metadata, '$.response') IS NOT NULL
      ORDER BY julianday(sent_at) DESC`,
  ).bind(cabin.id).all<{ sender_id: string; body: string; late: number | null }>()
    .catch((e) => { logger.warn({ module: "late-arrival" }, `pozdní příchody z kabiny ${cabin.id}`, e); return { results: [] as never[] }; });
  const lastReply = new Map<string, { body: string; late: boolean }>();
  for (const r of rows.results) {
    if (!lastReply.has(r.sender_id)) lastReply.set(r.sender_id, { body: r.body, late: r.late === 1 });
  }
  const stmts = [...lastReply].filter(([, r]) => r.late).map(([playerId, r]) => db.prepare(
    "UPDATE players SET life_context = json_set(COALESCE(life_context, '{}'), '$.lastLateArrival', json(?)) WHERE id = ?",
  ).bind(JSON.stringify({ text: r.body, opponent: cabinOpponent(cabin.title), at: at.toISOString() }), playerId));
  if (stmts.length === 0) return;
  await db.batch(stmts).catch((e) => logger.warn({ module: "late-arrival" }, `zápis pozdních příchodů ${cabin.id}`, e));
}

/** `life_context.lastLateArrival`, jen pár dní po zápase. */
export function recentLateArrivalFrom(raw: unknown, now = Date.now()): PlayerSnapshot["recentLateArrival"] {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as { text?: unknown; opponent?: unknown; at?: unknown };
  const at = typeof r.at === "string" ? Date.parse(r.at) : NaN;
  if (typeof r.text !== "string" || !Number.isFinite(at) || now - at > LATE_MEMORY_DAYS * 86400_000) return undefined;
  return { text: r.text, opponent: typeof r.opponent === "string" ? r.opponent : null };
}

const KNOWS_ABOUT_IT = "Víš o tom a trenér to četl taky. Když se na to ptá, drž se toho, klidně to rozveď. NIKDY netvrď, že nevíš, o čem trenér mluví.";

/** Pozdní příchod na nejbližší i na poslední zápas do promptu hráče. */
export function lateArrivalFacts(p: Pick<PlayerSnapshot, "lateArrival" | "recentLateArrival">): string {
  const lines: string[] = [];
  const next = p.lateArrival;
  if (next) {
    lines.push(`- Na ${next.when === "dnes" ? "dnešní" : "zítřejší"} zápas${next.opponent ? ` proti ${next.opponent}` : ""} PŘIJDEŠ, jen dorazíš později, výkop stihneš. Do skupiny zápasu jsi napsal: „${next.text}“. ${KNOWS_ABOUT_IT}`);
  }
  const last = p.recentLateArrival;
  if (last) {
    lines.push(`- Na poslední zápas${last.opponent ? ` proti ${last.opponent}` : ""} jsi dorazil později, výkop jsi stihl. Předem jsi do skupiny zápasu napsal: „${last.text}“. ${KNOWS_ABOUT_IT}`);
  }
  return lines.join("\n");
}
