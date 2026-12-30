/**
 * Rubrika „Zpravodaj zjistil“: redakce vypátrá, za kterým hráčem jezdí cizí skauti a kdo je poslal
 * (přání uživatele 2026-12-30: novináři mají být i investigativní, ne se ptát jen na hospodu).
 *
 * Hodinový běh telefonu. Píše jen o návštěvách, které redakce zachytila (scout-leads.ts), den až čtyři dny
 * po nich. V jedné soutěži vyjde nejvýš jednou za deset dní a o jednom hráči jednou za měsíc. Klub, který
 * skauta poslal, může hrát jinde; článek pak vyjde i v novinách jeho soutěže, ať ho z telefonu otevře.
 */

import type { Bindings } from "../index";
import { stableUnit } from "../ai-coach/valuation";
import { logger } from "../lib/logger";
import { pragueHour } from "../lib/match-tick-schedule";
import { pokynyProRedaktora, redaktorProRubriku, sentimentKeKlubu, type Journalist } from "./journalists";
import {
  investigationProblem, investigationPrompt, investigationTemplate, type Article, type InvestigationFacts,
} from "./scout-investigation-texts";
import { loadScoutStories, type ScoutStory } from "./scout-leads";

const M = "scout-investigation";
export const SCOUT_NEWS_TYPE = "scout_investigation";
const NEWS_DESK = "Redakce Zpravodaje";
const DAY_MS = 86_400_000;

/** Články vycházejí přes den, pražský čas. */
const FROM_HOUR = 9;
const TO_HOUR = 19;
const PUBLISH_MIN_DAYS = 1;
const PUBLISH_MAX_DAYS = 4;
/** Starší návštěva už není zpráva. */
const FRESH_DAYS = 8;
const PLAYER_PAUSE_DAYS = 30;
const LEAGUE_PAUSE_DAYS = 10;
const MODEL_ATTEMPTS = 2;

const daysBefore = (now: Date, days: number) => new Date(now.getTime() - days * DAY_MS);
const isoSeconds = (at: Date) => `${at.toISOString().slice(0, 19)}Z`;

/** Kdy smí článek o návštěvě vyjít. Pokaždé stejně, redakce si ji nejdřív ověřuje. */
export function publishAt(reportId: string, visitedAt: string): Date {
  const days = PUBLISH_MIN_DAYS + stableUnit(`investigation|${reportId}`) * (PUBLISH_MAX_DAYS - PUBLISH_MIN_DAYS);
  return new Date(Date.parse(visitedAt) + days * DAY_MS);
}

/** O kom a ve kterých soutěžích Zpravodaj nedávno psal. */
async function loadPauses(db: D1Database, now: Date): Promise<{ players: Set<string>; leagues: Set<string> }> {
  const rows = await db.prepare("SELECT league_id, created_at, json_extract(body, '$.playerId') AS player_id FROM news WHERE type = ? AND created_at >= ?")
    .bind(SCOUT_NEWS_TYPE, isoSeconds(daysBefore(now, PLAYER_PAUSE_DAYS))).all<{ league_id: string; created_at: string; player_id: string }>();
  const leaguePause = isoSeconds(daysBefore(now, LEAGUE_PAUSE_DAYS));
  return {
    players: new Set(rows.results.map((r) => r.player_id)),
    leagues: new Set(rows.results.filter((r) => r.created_at >= leaguePause).map((r) => r.league_id)),
  };
}

async function loadFacts(db: D1Database, story: ScoutStory): Promise<InvestigationFacts> {
  const row = await db.prepare(
    `SELECT p.age, (SELECT SUM(ps.goals) FROM player_stats ps WHERE ps.player_id = p.id
        AND ps.season_id = (SELECT id FROM seasons WHERE status = 'active' LIMIT 1)) AS goals FROM players p WHERE p.id = ?`,
  ).bind(story.player.id).first<{ age: number; goals: number | null }>();
  if (!row) throw new Error(`hráč ${story.player.id} neexistuje`);
  return { story, age: row.age, goals: row.goals ?? 0 };
}

/** Text od modelu; při vypnuté AI, výpadku nebo když si model vymýšlí, šablona. */
async function writeArticle(env: Bindings, facts: InvestigationFacts, journalist: Journalist | null): Promise<Article> {
  const template = investigationTemplate(facts, `investigation-text|${facts.story.reportId}`);
  const { aiContextFromEnv, generateText, isAiEnabled } = await import("../lib/ai-provider");
  if (!(await isAiEnabled(env))) return template;
  const voice = journalist
    ? pokynyProRedaktora(journalist, await sentimentKeKlubu(env.DB, journalist.id, facts.story.club.id))
    : "Jsi redaktor okresního fotbalového zpravodaje.";
  const prompt = investigationPrompt(facts, voice);
  const context = await aiContextFromEnv(env);
  for (let attempt = 1; attempt <= MODEL_ATTEMPTS; attempt++) {
    try {
      const raw = await generateText(context, prompt, { maxTokens: 500, temperature: 0.8, json: true, module: M, timeoutMs: 30_000 });
      const parsed = JSON.parse(raw?.match(/\{[\s\S]*\}/)?.[0] ?? "{}") as { headline?: unknown; text?: unknown };
      const article = { headline: String(parsed.headline ?? "").trim(), text: String(parsed.text ?? "").trim() };
      const problem = investigationProblem(article, facts);
      if (!problem) return article;
      logger.warn({ module: M }, `článek od modelu nejde vydat (${problem}), pokus ${attempt}/${MODEL_ATTEMPTS}`);
    } catch (e) {
      logger.warn({ module: M }, `článek od modelu, pokus ${attempt}/${MODEL_ATTEMPTS}`, e);
    }
  }
  return template;
}

/** Vydání článku v jedné soutěži. `teamId` = klub té soutěže, kterého se článek týká. */
interface Edition { newsId: string; leagueId: string; teamId: string }

/** Noviny soutěže hráče a soutěží, odkud lidské kluby skauta poslaly, pokud tam takový článek nedávno nevyšel. */
function editionsOf(story: ScoutStory, busy: ReadonlySet<string>): Edition[] {
  const editions = new Map([[story.club.leagueId, story.club.id]]);
  for (const v of story.visitors) {
    if (v.human && v.leagueId && !busy.has(v.leagueId) && !editions.has(v.leagueId)) editions.set(v.leagueId, v.id);
  }
  return [...editions].map(([leagueId, teamId]) => ({ newsId: `investigation-${story.reportId}-${leagueId}`, leagueId, teamId }));
}

async function sendLink(db: D1Database, teamId: string, edition: Edition, body: string): Promise<void> {
  const { sendSystemSMS } = await import("../messaging/system-sms");
  await sendSystemSMS(db, teamId, NEWS_DESK, body, {
    type: "guide", href: `/zpravodaj?article=${edition.newsId}`, label: "Otevřít Zpravodaj", newsId: edition.newsId,
  });
}

/** Vydá článek a pošle odkaz lidským klubům, kterých se týká. Vrací soutěže, kde vyšel; prázdné, když ho už vydal jiný běh. */
async function publish(env: Bindings, story: ScoutStory, busy: ReadonlySet<string>, now: Date): Promise<string[]> {
  const db = env.DB;
  const { player, club, visitors } = story;
  const facts = await loadFacts(db, story);
  const journalist = await redaktorProRubriku(db, club.leagueId, SCOUT_NEWS_TYPE, story.reportId);
  const article = await writeArticle(env, facts, journalist);
  const editions = editionsOf(story, busy);
  const body = JSON.stringify({
    article: article.text, playerId: player.id, playerName: player.name, teamId: club.id, teamName: club.name,
    scouts: visitors.map((v) => ({ teamId: v.id, teamName: v.name })),
  });
  const inserted = await db.batch(editions.map((e) => db.prepare(
    `INSERT OR IGNORE INTO news (id, league_id, team_id, type, headline, body, season_number, journalist_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, (SELECT number FROM seasons WHERE status = 'active' LIMIT 1), ?, ?)`,
  ).bind(e.newsId, e.leagueId, e.teamId, SCOUT_NEWS_TYPE, article.headline, body, journalist?.id ?? null, isoSeconds(now))));
  if ((inserted[0].meta.changes ?? 0) === 0) return [];

  const editionIn = (leagueId: string | null) => editions.find((e) => e.leagueId === leagueId);
  const about = (whom: string) => `📰 Dnes píšeme o ${whom}: „${article.headline}“`;
  if (club.human) await sendLink(db, club.id, editions[0], about("tvém hráči"));
  for (const v of visitors) {
    const edition = editionIn(v.leagueId);
    if (!v.human || !edition) continue;
    await sendLink(db, v.id, edition, about(v.scoutGender === "f" ? "tvojí skautce" : "tvém skautovi"));
  }
  return editions.map((e) => e.leagueId);
}

/** Vydá články o skautech, na které přišel čas. Vrací počet článků (kopie do jiných soutěží nepočítá). */
export async function publishScoutInvestigations(env: Bindings, now: Date = new Date()): Promise<number> {
  const hour = pragueHour(now);
  if (hour === null || hour < FROM_HOUR || hour >= TO_HOUR) return 0;
  const fresh = isoSeconds(daysBefore(now, FRESH_DAYS));
  const ready = (await loadScoutStories(env.DB, daysBefore(now, PLAYER_PAUSE_DAYS)))
    .filter((s) => s.visitedAt >= fresh && publishAt(s.reportId, s.visitedAt) <= now);
  if (ready.length === 0) return 0;

  const { players, leagues: busy } = await loadPauses(env.DB, now);
  // Hráč lidského klubu je pro čtenáře zajímavější, pak ten, za kterým jezdí víc klubů.
  ready.sort((a, b) => Number(b.club.human) - Number(a.club.human) || b.visitors.length - a.visitors.length);
  let published = 0;
  for (const story of ready) {
    if (busy.has(story.club.leagueId) || players.has(story.player.id)) continue;
    try {
      const leagues = await publish(env, story, busy, now);
      for (const leagueId of [story.club.leagueId, ...leagues]) busy.add(leagueId);
      if (leagues.length > 0) published++;
    } catch (e) {
      logger.error({ module: M, teamId: story.club.id }, `článek o skautech (hlášení ${story.reportId})`, e);
    }
  }
  return published;
}
