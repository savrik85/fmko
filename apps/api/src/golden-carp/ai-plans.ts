/**
 * O zlatého kapra: AI trenér se chystá na každý zápas zvlášť, na polední večer předem, na večerní hned
 * po poledním. Styl, střídání, oddechák, letmý brankář a večer po zápasech rozhoduje model, před prvním
 * zápasem i složení čtveřic. Kód hlídá meze a bez odpovědi modelu použije stejné pravidlo jako kapitán
 * klubu bez trenéra.
 */

import { callCoachModel } from "../ai-coach/llm";
import { logger } from "../lib/logger";
import { atTime, turnOf, VENUES } from "./calendar";
import { bestStyle, styleFits, FIRST_FOUR_SHARES, HALL_STYLES, type FirstFourShare, type Fours, type HallStyle, type TimeoutRule } from "./engine";
import { loadCarpMatches, loadSquad, resolveRoster, type SquadMember, type StoredSetup } from "./play";
import { FOUR_SIZE, FOURS, hallNumber, keeperNumber, ROSTER_SIZE, toHallPlayer } from "./roster";
import { CARP_TITLE, isAiClub, M, seedOf, type AfterMatch, type CarpEnv, type CarpMatchRow, type CarpRow, type EntrantRow } from "./store";

const AI_PARALLEL = 6;
const TIMEOUT_RULES: readonly TimeoutRule[] = ["two_goals", "pressure"];
const EVENINGS: readonly AfterMatch[] = ["home", "one_beer", "pub"];
/** Kolik hráčů z pole model vidí při skládání čtveřic: tři čtveřice a dva navíc. */
const SHORTLIST = FOURS * FOUR_SIZE + 2;

export interface AiPlan { style: HallStyle; share: FirstFourShare; timeoutRule: TimeoutRule; flyingKeeper: boolean; evening: AfterMatch; fours: Fours<string> | null }

const SCHEMA = {
  type: "object",
  properties: {
    style: { type: "string", enum: [...HALL_STYLES] },
    share: { type: "integer", enum: [...FIRST_FOUR_SHARES] },
    timeout: { type: "string", enum: [...TIMEOUT_RULES] },
    flying_keeper: { type: "boolean" },
    evening: { type: "string", enum: [...EVENINGS] },
    first_four: { type: "array", items: { type: "integer" } },
    second_four: { type: "array", items: { type: "integer" } },
    third_four: { type: "array", items: { type: "integer" } },
  },
  required: ["style", "share", "timeout", "flying_keeper", "evening", "first_four", "second_four", "third_four"],
  additionalProperties: false,
};

/** Odpověď modelu → plán. Neplatná položka spadne na pravidlo, neplatné čtveřice na návrh kapitána. */
export function readAiPlan(raw: unknown, fallback: AiPlan, shortlist: readonly { id: string }[]): AiPlan {
  const r = (raw ?? {}) as Record<string, unknown>;
  const oneOf = <T>(value: unknown, allowed: readonly T[], other: T): T => (allowed.includes(value as T) ? value as T : other);
  const ids = (value: unknown) => (Array.isArray(value) ? value.map((n) => shortlist[Number(n) - 1]?.id).filter((x): x is string => !!x) : []);
  const fours: Fours<string> = [ids(r.first_four), ids(r.second_four), ids(r.third_four)];
  const valid = fours.every((f) => f.length === FOUR_SIZE) && new Set(fours.flat()).size === FOURS * FOUR_SIZE;
  return {
    style: oneOf(r.style, HALL_STYLES, fallback.style), share: oneOf(r.share, FIRST_FOUR_SHARES, fallback.share),
    timeoutRule: oneOf(r.timeout, TIMEOUT_RULES, fallback.timeoutRule), flyingKeeper: typeof r.flying_keeper === "boolean" ? r.flying_keeper : fallback.flyingKeeper,
    evening: oneOf(r.evening, EVENINGS, fallback.evening), fours: valid ? fours : null,
  };
}

const averageLegs = (squad: SquadMember[], ids: string[]) => Math.round(ids.reduce((sum, id) => sum + (squad.find((p) => p.id === id)?.legs ?? 0), 0) / Math.max(1, ids.length));

/** Povaha trenéra: bez ní model radil všem klubům totéž a soupeřům stačil jeden protitah. */
const TEMPERS = [
  "Jsi opatrný, nejdřív nedostat gól. Večer kluky posíláš spát.",
  "Jsi útočný, soupeře chceš udusit na jeho polovině, i kdyby to stálo síly.",
  "Jsi puntičkář přes techniku a přihrávky, dlouhé míče nesnášíš.",
  "Jsi lišák, rád soupeře překvapíš a taktiku měníš podle něj.",
  "Jsi parťák, turnaj je hlavně zábava, po zápase se jde na jedno a zahrají si všichni.",
  "Jsi hazardér, věříš svým nejlepším a nerad střídáš.",
];
const STYLE_CZ: Record<HallStyle, string> = { passing: "klepaná (passing)", counter: "zalezlí (counter)", press: "nátlak (press)" };

/** Co tým hrál ve svém posledním dohraném zápase; vidí to celá hala, tedy i soupeř. */
export function lastStyleOf(teamId: string, matches: Array<Pick<CarpMatchRow, "setup" | "home_team_id" | "away_team_id" | "status" | "kickoff_at">>): HallStyle | null {
  const last = matches.filter((m) => m.status === "done" && m.setup && (m.home_team_id === teamId || m.away_team_id === teamId)).sort((a, b) => b.kickoff_at.localeCompare(a.kickoff_at))[0];
  if (!last?.setup) return null;
  const setup = JSON.parse(last.setup) as StoredSetup;
  return setup.forfeit ? null : (last.home_team_id === teamId ? setup.home : setup.away).plan.style;
}

async function planOne(env: CarpEnv, carp: CarpRow, entry: EntrantRow, match: CarpMatchRow, nameOf: (teamId: string) => string, played: CarpMatchRow[]): Promise<void> {
  const db = env.DB;
  const squad = await loadSquad(db, carp.id, entry.team_id);
  const roster = resolveRoster(entry, squad);
  if (!roster) return;
  const locked = !!entry.roster_locked_at;
  const field = squad.filter((p) => p.id !== roster.keeper && p.position !== "GK").sort((a, b) => hallNumber(b) - hallNumber(a)).slice(0, SHORTLIST);
  const four = (ids: string[]) => ids.map((id) => squad.find((p) => p.id === id)).filter((p) => p !== undefined).map((p) => toHallPlayer(p, p.legs, false));
  const first = turnOf(match) === 1;
  const best = bestStyle(roster.fours.flatMap(four), match.venue);
  const fallback: AiPlan = { style: best, share: first ? 45 : 33, timeoutRule: "two_goals", flyingKeeper: true, evening: "home", fours: null };
  const venue = VENUES[match.venue];
  const fits = styleFits(roster.fours.flatMap(four), match.venue);
  const weakest = Math.min(...Object.values(fits));
  const own = lastStyleOf(entry.team_id, played);
  const rival = match.home_team_id === entry.team_id ? match.away_team_id : match.home_team_id;
  const rivalLast = lastStyleOf(rival, played);
  const seen = [...(own ? [`ty ${STYLE_CZ[own]}`] : []), ...(rivalLast ? [`${nameOf(rival)} ${STYLE_CZ[rivalLast]}`] : [])];
  const answer = await callCoachModel(env, {
    system: "Jsi trenér vesnického fotbalového klubu na vánočním halovém turnaji. Rozhoduješ sám za svůj tým. Odpovídej jen JSON.",
    user: [
      `Turnaj ${CARP_TITLE}. ${entry.name} hraje ${atTime(match.kickoff_at)} proti ${nameOf(rival)}${match.stage === "group" ? " ve skupině" : ", vyřazovací část"}. `
        + `${first ? "Je to první ze dvou zápasů toho dne, druhý je v 18:00." : "Je to druhý a poslední zápas dne."} Hala: ${venue.name}. ${venue.quirk}`,
      `Nohy (0 až 100): první čtveřice ${averageLegs(squad, roster.fours[0])}, druhá ${averageLegs(squad, roster.fours[1])}, třetí ${averageLegs(squad, roster.fours[2])}. Odpoledne mezi zápasy se nohy obnoví málo, přes noc víc, ale ne celé.`,
      TEMPERS[seedOf(`${carp.id}:${entry.team_id}:temper`) % TEMPERS.length],
      `Jak styly sedí tvým hráčům v téhle hale (body navíc proti nejslabšímu z nich): ${HALL_STYLES.map((s) => `${STYLE_CZ[s]} +${(fits[s] - weakest).toFixed(1)}`).join(", ")}. Přehrát styl soupeře je víc než tři takové body.`,
      seen.length ? `Naposledy hráli: ${seen.join(", ")}. Soupeři tě v hale sledují a na opakovaný styl se připraví.` : "Je to první zápas, soupeře v hale ještě nikdo neviděl.",
      "Styl: passing (klepaná) přehraje counter, counter (zalezlí na brejky) přehraje press, press (nátlak) přehraje passing. Press bere nejvíc sil.",
      "Hraje se na tři čtveřice. share = kolik procent času hraje první: 33 (všechny stejně), 45 (druhá 35, třetí 20), 60 (druhá 30, třetí 10). Vesničtí hráči moc nevydrží, kdo hraje víc, ten se víc unaví. timeout = kdy vzít oddechový čas (two_goals při ztrátě dvou gólů, pressure při tlaku soupeře).",
      "flying_keeper = při prohrávání na konci hrát bez brankáře. evening = večer po zápasech: home (nohy se obnoví nejlíp), one_beer, pub (lepší nálada, horší nohy).",
      locked
        ? "Soupiska je uzamčená, first_four, second_four a third_four nech prázdné."
        : `Rozděl dvanáct různých hráčů po čtyřech do first_four, second_four a third_four (čísla hráčů): ${field.map((p, i) => `${i + 1}. ${p.name}, ${p.age} let, hala ${hallNumber(p)}, nohy ${Math.round(p.legs)}`).join("; ")}.`,
    ].join("\n"),
    maxTokens: 450, reasoningEffort: "low", timeoutMs: 60_000, schema: { name: "carp_plan", schema: SCHEMA },
  });
  if (!answer.json) logger.warn({ module: M, teamId: entry.team_id }, `AI trenér na turnaji rozhodl pravidlem (${answer.error ?? "odpověď není JSON"})`);
  const plan = readAiPlan(answer.json, fallback, field);
  const stmts = [db.prepare(
    `UPDATE golden_carp_entries SET ${first ? "style = ?, first_share = ?" : "second_style = ?, second_share = ?"}, timeout_rule = ?, flying_keeper = ?, after_match = ?, planned_kickoff = ?
      WHERE carp_id = ? AND team_id = ?`,
  ).bind(plan.style, plan.share, plan.timeoutRule, plan.flyingKeeper ? 1 : 0, plan.evening, match.kickoff_at, carp.id, entry.team_id)];
  if (!locked && plan.fours) {
    const used = new Set([roster.keeper, ...plan.fours.flat()]);
    const rest = field.filter((p) => !used.has(p.id)).map((p) => p.id);
    const reserveKeeper = squad.filter((p) => p.position === "GK" && p.id !== roster.keeper).sort((a, b) => keeperNumber(b) - keeperNumber(a))[0]?.id;
    stmts.push(db.prepare(
      "UPDATE golden_carp_entries SET keeper_id = ?, first_four = ?, second_four = ?, third_four = ?, joker_id = ?, spares = ? WHERE carp_id = ? AND team_id = ? AND roster_locked_at IS NULL",
    ).bind(roster.keeper, ...plan.fours.map((ids) => JSON.stringify(ids)), rest[0] ?? null,
      JSON.stringify([...(reserveKeeper ? [reserveKeeper] : []), ...rest.slice(1)].slice(0, ROSTER_SIZE - FOURS * FOUR_SIZE - 2)), carp.id, entry.team_id));
  }
  await db.batch(stmts);
}

/** AI kluby, které hrají v nejbližším výkopu a ještě na něj nerozhodly. Přerušený běh naváže. */
export async function planAiMatches(env: CarpEnv, carp: CarpRow, entrants: EntrantRow[], matches: CarpMatchRow[]): Promise<number> {
  const names = new Map(entrants.map((e) => [e.team_id, e.name]));
  const jobs = entrants.filter(isAiClub).flatMap((entry) => {
    const match = matches.find((m) => m.home_team_id === entry.team_id || m.away_team_id === entry.team_id);
    return match && entry.planned_kickoff !== match.kickoff_at ? [{ entry, match }] : [];
  });
  const played = jobs.length ? await loadCarpMatches(env.DB, carp.id) : [];
  for (let i = 0; i < jobs.length; i += AI_PARALLEL) {
    const results = await Promise.allSettled(jobs.slice(i, i + AI_PARALLEL).map(({ entry, match }) =>
      planOne(env, carp, entry, match, (id) => names.get(id) ?? "soupeř", played)));
    for (const r of results) if (r.status === "rejected") logger.error({ module: M }, "plán AI trenéra na turnaj", r.reason);
  }
  return jobs.length;
}
