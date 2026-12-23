/**
 * Hádka v kabině: kvůli čemu byla a co si o ní pamatují oba hráči.
 *
 * Asistent trenérovi hádku nahlásí, jenže hráči o ní dřív nevěděli: Pešek i Cipín (Čkyně
 * 14. 12.) ji v SMS popřeli. Zápis jde do `life_context.recentQuarrel` obou (bez migrace,
 * stejně jako `lastInjury`), chat ho čte přes `loadPlayerSnapshot`.
 */
import { logger } from "../lib/logger";
import { playedDayLabel } from "../messaging/next-match";

/** Důvody hádky ve třetím pádě za „kvůli“. Jen drobnosti z kabiny, nic, co by hra uměla vyvrátit. */
export const QUARREL_TOPICS: readonly string[] = [
  "místu u okna v kabině",
  "hudbě v kabině",
  "zabláceným kopačkám na cizím věšáku",
  "tomu, kdo měl posbírat míče",
  "tomu, kdo byl moc dlouho ve sprše",
  "vtipu, který nesedl",
  "ručníku, který zmizel z tašky",
  "tomu, co kdo řekl za zády",
  "chráničům, které se po zápase nenašly",
  "tomu, kdo měl vynést koš",
];

/** Jak dlouho hráči o hádce mluví. */
const QUARREL_MEMORY_DAYS = 7;

export interface RecentQuarrel {
  withName: string;
  /** Důvod z `QUARREL_TOPICS`, oba znají stejný. */
  about: string;
  at: string;
}

interface QuarrelSide {
  id: string;
  name: string;
}

/** Zapíše hádku oběma hráčům. Selhání zápasovou agendu nezastaví. */
export async function saveQuarrel(db: D1Database, a: QuarrelSide, b: QuarrelSide, about: string, at: Date): Promise<void> {
  const remember = (who: QuarrelSide, other: QuarrelSide) => db.prepare(
    "UPDATE players SET life_context = json_set(COALESCE(life_context, '{}'), '$.recentQuarrel', json(?)) WHERE id = ?",
  ).bind(JSON.stringify({ withId: other.id, withName: other.name, about, at: at.toISOString() }), who.id);
  await db.batch([remember(a, b), remember(b, a)])
    .catch((e) => logger.warn({ module: "quarrel" }, `hádka do paměti hráčů ${a.id} a ${b.id}`, e));
}

/** `life_context.recentQuarrel`, jen dokud je čerstvá. */
export function recentQuarrelFrom(raw: unknown, now = Date.now()): RecentQuarrel | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as { withName?: unknown; about?: unknown; at?: unknown };
  if (typeof r.withName !== "string" || typeof r.about !== "string" || typeof r.at !== "string") return undefined;
  const at = Date.parse(r.at);
  if (!Number.isFinite(at) || now - at > QUARREL_MEMORY_DAYS * 86400_000) return undefined;
  return { withName: r.withName, about: r.about, at: r.at };
}

/** Řádek do promptu hráče. */
export function quarrelPromptLine(q: RecentQuarrel, now: Date = new Date()): string {
  return `- V kabině ses (${playedDayLabel(new Date(q.at), now)}) pohádal s hráčem ${q.withName} kvůli ${q.about}. Vřelo to a trenér se o tom mohl doslechnout. Když se na to ptá, řekni to po svém: podle povahy svádíš vinu na něj, nebo tě to mrzí. O tomhle spoluhráči mluvit smíš. NIKDY netvrď, že o žádné hádce nevíš, a jiný důvod si nevymýšlej.`;
}
