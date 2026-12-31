/**
 * Zpravodaj o Lize veteránů. Po dohraném kole skupiny vyjde každé lize, která hrála, článek o jejím výběru, na konci
 * jeden společný. Nejdřív se uloží šablona, teprve potom se ptáme modelu: utnutý běh tak nechá v novinách aspoň ji.
 */

import { doneSteps, runOnce } from "../events/event-steps";
import { onWeekday, pragueDay } from "../golden-carp/calendar";
import { logger } from "../lib/logger";
import { sendSystemSMS } from "../messaging/system-sms";
import { pokynyProRedaktora, redaktorProRubriku, type Journalist } from "../news/journalists";
import type { Article } from "../news/scout-investigation-texts";
import { finalStory, roundProblem, roundPrompt, roundTemplate, type GroupResult, type RoundFacts, type Scorer } from "./news-texts";
import { CUP_TITLE, HUMAN_CLUB, loadMatches, loadSquads, M, type CupRow, type SquadRow, type VeteranEnv, type VeteranMatchRow } from "./store";
import { groupNumbers, groupTable } from "./table";

export const VETERAN_NEWS_TYPE = "veterans";
const NEWS_DESK = "Redakce Zpravodaje";
const MODEL_ATTEMPTS = 2;

/** Hráč zmíněný v článku, web z něj udělá odkaz. */
interface Mentioned { id: string; name: string; teamId: string; teamName: string }
interface LineupPlayer { id: string; name: string; clubId: string | null; club: string }
interface StoredMatch { home_lineup_data: string | null; away_lineup_data: string | null; player_ratings: string | null; events: string | null }
interface Edition { newsId: string; squad: SquadRow; facts: RoundFacts; matchId: string; players: Mentioned[]; journalist: Journalist | null }

const isoSeconds = (at: Date) => `${at.toISOString().slice(0, 19)}Z`;
const onDay = (iso: string) => {
  const day = pragueDay(new Date(iso));
  return `${onWeekday(day)} ${Number(day.slice(8))}. ${Number(day.slice(5, 7))}.`;
};

/** Vydá články ke kolům, která už mají odehrané všechny zápasy. Vrací, kolik jich vyšlo. */
export async function publishRoundNews(env: VeteranEnv, cup: CupRow, now: Date): Promise<number> {
  const db = env.DB;
  const [squads, matches, done] = await Promise.all([loadSquads(db, cup.id), loadMatches(db, cup.id), doneSteps(db, cup.id)]);
  let published = 0;
  for (const group of groupNumbers(squads)) {
    for (let round = 1; round <= cup.rounds; round++) {
      const step = `news:g${group}-r${round}`;
      const own = matches.filter((m) => m.group_no === group && m.round === round);
      if (done.has(step) || !own.length || own.some((m) => m.status !== "simulated")) continue;
      published += await publishRound(env, cup, step, own, squads, matches, now);
    }
  }
  return published;
}

async function publishRound(
  env: VeteranEnv, cup: CupRow, step: string, own: VeteranMatchRow[], squads: SquadRow[], matches: VeteranMatchRow[], now: Date,
): Promise<number> {
  const db = env.DB;
  const editions: Edition[] = [];
  for (const m of own) editions.push(...await editionsOf(db, cup, m, squads, matches));
  const fresh = await runOnce(db, cup.id, step, editions.map((e) => insertStatement(db, cup, e, roundTemplate(e.facts, e.newsId), now)));
  if (!fresh) return 0;
  await Promise.all(editions.map((e) => improve(env, e).catch((err) => logger.warn({ module: M }, `článek ${e.newsId} od modelu, zůstává šablona`, err))));
  return editions.length;
}

function bodyOf(e: Pick<Edition, "matchId" | "players">, article: Article): string {
  // Odkaz jen na hráče, o kterých text opravdu mluví.
  return JSON.stringify({ article: article.text, matchId: e.matchId, players: e.players.filter((p) => article.text.includes(p.name)) });
}

function insertStatement(db: D1Database, cup: CupRow, e: Edition, article: Article, now: Date): D1PreparedStatement {
  return db.prepare("INSERT OR IGNORE INTO news (id, league_id, type, headline, body, season_number, journalist_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(e.newsId, e.squad.league_id, VETERAN_NEWS_TYPE, article.headline, bodyOf(e, article), cup.season_number, e.journalist?.id ?? null, isoSeconds(now));
}

function lineupOf(raw: string | null | undefined): LineupPlayer[] {
  const data = JSON.parse(raw ?? "{}") as { starters?: LineupPlayer[]; subs?: LineupPlayer[] };
  return [...(data.starters ?? []), ...(data.subs ?? [])];
}

/** Zápas z pohledu obou lig: každá čte o svém výběru. */
async function editionsOf(db: D1Database, cup: CupRow, m: VeteranMatchRow, squads: SquadRow[], matches: VeteranMatchRow[]): Promise<Edition[]> {
  const stored = await db.prepare("SELECT home_lineup_data, away_lineup_data, player_ratings, events FROM veteran_matches WHERE id = ?").bind(m.id).first<StoredMatch>();
  const ratings = JSON.parse(stored?.player_ratings ?? "{}") as Record<string, number>;
  const goals = new Map<string, number>();
  for (const e of JSON.parse(stored?.events ?? "[]") as Array<{ type: string; dbId: string | null }>) {
    if (e.type === "goal" && e.dbId) goals.set(e.dbId, (goals.get(e.dbId) ?? 0) + 1);
  }
  const soFar = matches.filter((x) => x.round <= m.round);

  const sides = [
    { squadId: m.home_squad_id, rivalId: m.away_squad_id, ours: m.home_score ?? 0, theirs: m.away_score ?? 0, lineup: lineupOf(stored?.home_lineup_data) },
    { squadId: m.away_squad_id, rivalId: m.home_squad_id, ours: m.away_score ?? 0, theirs: m.home_score ?? 0, lineup: lineupOf(stored?.away_lineup_data) },
  ];
  const squadOf = (id: string) => squads.find((s) => s.id === id);
  return Promise.all(sides.map(async (side): Promise<Edition> => {
    const squad = squadOf(side.squadId)!;
    const newsId = `${m.id}-${squad.league_id}`;
    const table = groupTable(squads, soFar, m.group_no);
    const next = matches.find((x) => x.round > m.round && x.status === "scheduled" && [x.home_squad_id, x.away_squad_id].includes(squad.id));
    const scorers = side.lineup.flatMap((p): Scorer[] => (goals.has(p.id) ? [{ name: p.name, club: p.club, goals: goals.get(p.id)! }] : [])).sort((a, b) => b.goals - a.goals);
    const best = side.lineup.filter((p) => ratings[p.id] !== undefined).sort((a, b) => ratings[b.id] - ratings[a.id])[0] ?? null;
    return {
      newsId, squad, matchId: m.id,
      journalist: await redaktorProRubriku(db, squad.league_id, VETERAN_NEWS_TYPE, newsId),
      players: side.lineup.filter((p) => p.clubId).map((p) => ({ id: p.id, name: p.name, teamId: p.clubId!, teamName: p.club })),
      facts: {
        squad: squad.name, opponent: squadOf(side.rivalId)?.name ?? "", opponentLeague: squadOf(side.rivalId)?.league_name ?? "", ours: side.ours, theirs: side.theirs, round: m.round, rounds: cup.rounds, scorers,
        best: best && { name: best.name, club: best.club },
        place: table.find((r) => r.squadId === squad.id)?.place ?? table.length, size: table.length,
        next: next ? { opponent: squadOf(next.home_squad_id === squad.id ? next.away_squad_id : next.home_squad_id)?.name ?? "", when: onDay(next.kickoff_at) } : null,
      },
    };
  }));
}

/** Přepíše šablonu článkem od modelu, když je zapnutý a drží se faktů. */
async function improve(env: VeteranEnv, e: Edition): Promise<void> {
  const { aiContextFromEnv, generateText, isAiEnabled } = await import("../lib/ai-provider");
  // O kontumaci není co vyprávět, model by si zápas vymyslel.
  if (!e.facts.best || !(await isAiEnabled(env))) return;
  const prompt = roundPrompt(e.facts, e.journalist ? pokynyProRedaktora(e.journalist) : "Jsi redaktor okresního fotbalového zpravodaje.");
  const context = await aiContextFromEnv(env);
  for (let attempt = 1; attempt <= MODEL_ATTEMPTS; attempt++) {
    const raw = await generateText(context, prompt, { maxTokens: 500, temperature: 0.8, json: true, module: M, timeoutMs: 30_000 });
    const article = parseArticle(raw);
    const problem = article ? roundProblem(article, e.facts) : "nečitelná odpověď";
    if (article && !problem) {
      await env.DB.prepare("UPDATE news SET headline = ?, body = ? WHERE id = ?").bind(article.headline, bodyOf(e, article), e.newsId).run();
      return;
    }
    logger.warn({ module: M }, `článek ${e.newsId} od modelu nejde vydat (${problem}), pokus ${attempt}/${MODEL_ATTEMPTS}`);
  }
}

function parseArticle(raw: string | null): Article | null {
  try {
    const parsed = JSON.parse(raw?.match(/\{[\s\S]*\}/)?.[0] ?? "null") as { headline?: unknown; text?: unknown } | null;
    return parsed && { headline: String(parsed.headline ?? "").trim(), text: String(parsed.text ?? "").trim() };
  } catch (e) {
    logger.warn({ module: M }, "článek od modelu není platný JSON", e);
    return null;
  }
}

/** Společný závěrečný článek do novin každé hrající ligy a odkaz na něj manažerům. */
export async function publishFinalNews(env: VeteranEnv, cup: CupRow, groups: readonly GroupResult[], now: Date): Promise<void> {
  const db = env.DB;
  const squads = await loadSquads(db, cup.id);
  const top = await db.prepare(
    `SELECT vp.player_id AS id, p.first_name || ' ' || p.last_name AS name, vp.team_id, t.name AS club, s.name AS squad, vp.goals
       FROM veteran_players vp JOIN veteran_squads s ON s.id = vp.squad_id JOIN players p ON p.id = vp.player_id JOIN teams t ON t.id = vp.team_id
      WHERE s.cup_id = ? AND vp.goals > 0 ORDER BY vp.goals DESC, vp.apps, vp.player_id LIMIT 2`,
  ).bind(cup.id).all<{ id: string; name: string; team_id: string; club: string; squad: string; goals: number }>();
  // O prvenství se dělí víc hráčů: jmenovat jednoho by nebylo fér.
  const [scorer, second] = top.results;
  const best = scorer && scorer.goals > (second?.goals ?? 0) ? scorer : null;
  const story = finalStory(groups, best);
  const body = JSON.stringify({ article: story.text, players: best ? [{ id: best.id, name: best.name, teamId: best.team_id, teamName: best.club }] : [] });
  const newsId = (leagueId: string) => `${cup.id}-final-${leagueId}`;
  await runOnce(db, cup.id, "news:final", squads.map((s) => db.prepare(
    "INSERT OR IGNORE INTO news (id, league_id, type, headline, body, season_number, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).bind(newsId(s.league_id), s.league_id, VETERAN_NEWS_TYPE, story.headline, body, cup.season_number, isoSeconds(now))));

  const clubs = (await db.prepare(
    `SELECT t.id, t.league_id FROM teams t JOIN leagues l ON l.id = t.league_id
      WHERE ${HUMAN_CLUB} AND t.league_id IN (${squads.map(() => "?").join(",")}) ORDER BY t.id`,
  ).bind(...squads.map((s) => s.league_id)).all<{ id: string; league_id: string }>()).results;
  const sent = await doneSteps(db, cup.id);
  for (const club of clubs) {
    const step = `news-link:${club.id}`;
    if (sent.has(step) || !(await runOnce(db, cup.id, step, []))) continue;
    await sendSystemSMS(db, club.id, NEWS_DESK, `📰 Ve Zpravodaji je, jak dopadla ${CUP_TITLE}: „${story.headline}“`, {
      type: "guide", href: `/zpravodaj?article=${newsId(club.league_id)}`, label: "Otevřít Zpravodaj", newsId: newsId(club.league_id),
    }).catch((e) => logger.warn({ module: M, teamId: club.id }, "SMS o závěrečném článku", e));
  }
}
