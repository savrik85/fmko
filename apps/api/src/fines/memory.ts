/**
 * Co hráč ví o svých pokutách, když si s trenérem píše. Většina pokut proběhne bez zprávy
 * (reaction.ts), takže v historii konverzace nejsou a bez tohohle by se hráč divil, jaká pokuta.
 */

import type { FineStance } from "./reaction";
import { addDays, gameDay } from "./store";

const MEMORY_DAYS = 14;
const MAX_FINES = 3;

export interface FineMemory {
  on: string;
  amountCzk: number;
  status: "paid" | "refused" | "forgiven";
  stance: FineStance | null;
  fact: string | null;
  source: "auto" | "manual" | "sms";
}

/**
 * Pokuty hráče v klubu, se kterým si píše. Po přestupu mezi ně pokuty z minulého klubu nepatří: nový
 * trenér by se dozvěděl, co hráči psal ten starý, a cizí dluh by hráč bral jako dluh u něj.
 * `teamId` může být i U21, pokuty vede áčko.
 */
export async function loadFineMemory(db: D1Database, playerId: string, teamId: string, now: Date = new Date()): Promise<FineMemory[]> {
  const rows = await db.prepare(
    `SELECT game_date, amount_czk, status, stance, fact, source FROM fines
      WHERE player_id = ? AND team_id = (SELECT COALESCE(parent_team_id, id) FROM teams WHERE id = ?) AND game_date > ?
      ORDER BY game_date DESC, created_at DESC LIMIT ${MAX_FINES}`,
  ).bind(playerId, teamId, addDays(gameDay(now), -MEMORY_DAYS)).all<{
    game_date: string; amount_czk: number | null; status: FineMemory["status"]; stance: FineStance | null; fact: string | null; source: FineMemory["source"];
  }>();
  return (rows.results ?? []).map((r) => ({
    on: r.game_date.slice(0, 10), amountCzk: r.amount_czk ?? 0, status: r.status, stance: r.stance, fact: r.fact, source: r.source,
  }));
}

const PAID_WORDS: Record<FineStance, string> = {
  accepts: "Zaplatil jsi ji a bereš to.",
  grumbles: "Zaplatil jsi ji, ale je toho na tebe moc.",
  objects: "Zaplatil jsi ji, ale přijde ti nefér.",
  refuses: "Platit jsi nechtěl, zaplatil jsi, až když na tom trenér trval.",
};

function outcome(f: FineMemory): string {
  if (f.status === "refused") return "Zaplatit jsi ji odmítl a dlužíš ji.";
  if (f.status === "forgiven") {
    return /první v sezóně/.test(f.fact ?? "")
      ? "Neplatíš ji: první prohřešek v sezóně se podle sazebníku promíjí."
      : "Trenér ti ji prominul, neplatíš nic a peníze máš zpátky. Nepiš, že zaplatíš.";
  }
  return f.stance ? PAID_WORDS[f.stance] : "Zaplatil jsi ji.";
}

/** Řádky do promptu. */
export function finePromptLines(fines: readonly FineMemory[] | undefined): string[] {
  return (fines ?? []).map((f) => {
    const [, m, d] = f.on.split("-").map(Number);
    const fact = f.fact?.replace(/\s*\(první v sezóně, promíjí se\)/, "").replace(/\.$/, "");
    return `- POKUTA ${d}. ${m}. do kasy kabiny, ${f.amountCzk.toLocaleString("cs-CZ").replace(/\u00a0/g, " ")} Kč${f.source === "sms" ? " od trenéra v SMS" : " podle sazebníku"}${fact ? `, za co: ${fact}` : ""}. ${outcome(f)} Mluv o ní, jen když na to přijde řeč.`;
  });
}
