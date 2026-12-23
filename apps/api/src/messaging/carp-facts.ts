/**
 * Halový turnaj O zlatého kapra v kontextu hráče (golden-carp/).
 *
 * Turnaj leží ve vlastních tabulkách a prompt hráče četl jen ligu, pohár a přáteláky, takže
 * o něm hráč nevěděl nic, i když ho hra oznámila každému klubu. Společná fakta zná celá kabina
 * (`team`), sestavu, vlastní góly a příhody jen ten, koho se týkají (`players`).
 */

import { logger } from "../lib/logger";
import { addDays, atTime, finalDay, GROUP_NAMES, onWeekday, pragueDay, restDay, turnOf, VENUES, type Turn } from "../golden-carp/calendar";
import { MATCH_MINUTES, playMatch } from "../golden-carp/engine";
import { AWARDS, type AwardKey } from "../golden-carp/finish";
import { TEAMS } from "../golden-carp/format";
import { dayOfTeam, type IncidentRow } from "../golden-carp/incidents";
import { groupTables, loadSquad, resolveRoster, type ResolvedRoster, type StoredSetup } from "../golden-carp/play";
import { PRIZES, type FinalPlace } from "../golden-carp/prizes";
import { CARP_TITLE, isAiClub, latestCarp, loadEntrants, money, type CarpMatchRow, type CarpRow, type EntrantRow } from "../golden-carp/store";
import { matchDayLabel, playedDayLabel } from "./next-match";

const M = "carp-facts";
const DAY_MS = 86_400_000;
/** Jak dlouho po finále se o turnaji ještě mluví. */
const REMEMBER_DAYS = 60;
/** Kolik posledních výsledků hráč zná jednotlivě; ze starších ví jen celkovou bilanci. */
const RESULTS_SHOWN = 4;
const RESULTS_AFTER_END = 2;
/** Společné příhody z haly starší než dva dny už kabina nerozebírá. Vlastní si hráč pamatuje celou dobu. */
const INCIDENT_DAYS = 2;

export interface CarpFacts {
  /** Co ví každý hráč klubu. */
  team: string[];
  /** Co ví hráč sám o sobě, podle id. */
  players: Record<string, string[]>;
  /** Totéž pro hráče, kterého turnaj nijak nejmenuje (není v sestavě a nehrál). */
  others: string[];
  /** Co si hráč o turnaji nesmí přimyslet; stojí za všemi fakty. */
  rule: string;
  /** Klub už na turnaji něco odehrál: „poslední zápas“ v ostatních faktech pak znamená ligu nebo pohár. */
  played: boolean;
}

/**
 * Komu hráč píše. Vlastnímu trenérovi smí říct všechno; hráč na hostování píše trenérovi
 * mateřského klubu, a ten smí vědět jen to, co je na stránce turnaje vidět každému
 * (sestava a příhody klubu, kde hostuje, jsou cizí tajemství).
 */
export type CarpAudience = "own_coach" | "other_coach";

/** Řádky do faktů pro jednoho hráče. Bez turnaje prázdné. */
export function carpFactLines(facts: CarpFacts | undefined, playerId: string): string[] {
  if (!facts) return [];
  return [...facts.team, ...(facts.players[playerId] ?? facts.others), facts.rule].map((line) => `- ${line}`);
}

function counted(n: number, one: string, few: string, many: string): string {
  return `${n} ${n === 1 ? one : n >= 2 && n <= 4 ? few : many}`;
}

/** „26. 12.“ */
const shortDate = (day: string) => `${Number(day.slice(8, 10))}. ${Number(day.slice(5, 7))}.`;

/** Den turnaje z pohledu dneška: „DNES (…)“, „zítra (…)“, „včera, …“. */
function dayLabel(day: string, now: Date): string {
  const noon = new Date(`${day}T11:00:00.000Z`);
  return day >= pragueDay(now) ? matchDayLabel(noon, now) : playedDayLabel(noon, now);
}

const STAGES: Record<Exclude<CarpMatchRow["stage"], "group">, string> = {
  r16: "osmifinále", qf: "čtvrtfinále", scale: "zápas o kapří šupinu", sf: "semifinále", third: "zápas o 3. místo", final: "finále",
};

function stageLabel(m: Pick<CarpMatchRow, "stage" | "bracket">): string {
  if (m.stage === "group") return "skupina";
  if (m.bracket !== "salad" || m.stage === "scale") return STAGES[m.stage];
  return `${STAGES[m.stage]} ${m.stage === "third" ? "v Bramborovém salátu" : "Bramborového salátu"}`;
}

const isDone = (m: CarpMatchRow) => m.status === "done";
type Outcome = "win" | "draw" | "loss";
const outcomeOf = (m: CarpMatchRow, teamId: string): Outcome => (m.winner_team_id === null ? "draw" : m.winner_team_id === teamId ? "win" : "loss");
const OUTCOME_WORDS: Record<Outcome, string> = { win: "výhra", draw: "remíza", loss: "prohra" };

function resultLabel(m: CarpMatchRow, teamId: string, opponent: string, now: Date): string {
  const own = (home: number | null, away: number | null) => (m.home_team_id === teamId ? `${home}:${away}` : `${away}:${home}`);
  const pens = m.home_pens != null ? ` (na penalty ${own(m.home_pens, m.away_pens)})` : "";
  return `${playedDayLabel(new Date(m.kickoff_at), now)} ${atTime(m.kickoff_at)} ${OUTCOME_WORDS[outcomeOf(m, teamId)]} ${own(m.home_score, m.away_score)}${pens}, soupeř ${opponent} (${stageLabel(m)})`;
}

const NOT_NOMINATED = "v sestavě nejsi";
const FOUR_WORDS = ["v první čtveřici", "ve druhé čtveřici", "ve třetí čtveřici"];

function placeIn(roster: ResolvedRoster, playerId: string): string {
  if (roster.keeper === playerId) return "jsi v brance";
  const four = roster.fours.findIndex((ids) => ids.includes(playerId));
  if (four >= 0) return `jsi ${FOUR_WORDS[four]}`;
  return roster.bench.includes(playerId) ? "jsi na střídačce" : NOT_NOMINATED;
}

interface Nomination { time: string; roster: ResolvedRoster }

function nominationLine(nominations: Nomination[], byCaptain: boolean, playerId: string): string {
  if (nominations.length === 0) return "";
  const places = nominations.map((n) => ({ time: n.time, place: placeIn(n.roster, playerId) }));
  const same = places.length > 1 && places.every((p) => p.place === places[0].place);
  const text = same
    ? `na oba zápasy (${places.map((p) => p.time).join(" i ")}) ${places[0].place}`
    : places.map((p) => `na zápas ${p.time} ${p.place}`).join(", ");
  if (byCaptain) return `Kapitán to zatím vidí takhle: ${text}.`;
  const left = places.every((p) => p.place === NOT_NOMINATED) ? " Trenér tě tam nedal, může to ještě změnit." : "";
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.${left}`;
}

const RAFFLE_PRIZES: Record<string, string> = { cash: "1 500 Kč", keg: "sud piva", balls: "sadu míčů", vacuum: "vysavač" };

const ONE_DAY = "Platilo to jen ten den.";

interface IncidentFact { team?: string; player?: string }

/** Příhoda z haly: co se stalo a jak se rozhodlo. Společné příhody až po rozhodnutí, osobní hned. */
function incidentFact(row: IncidentRow, now: Date): IncidentFact {
  const who = row.chosen_by === "captain" ? "Kapitán" : "Trenér";
  const data = (row.data ? JSON.parse(row.data) : {}) as { prize?: string; lent?: boolean };
  const when = dayLabel(row.play_day, now).replace(/ \((.+)\)$/, ", $1");
  const past = row.play_day < pragueDay(now);
  const pick = (options: Record<string, string>) => (row.choice ? options[row.choice] : undefined);
  switch (row.kind) {
    case "black_soles": {
      if (past) {
        const how = pick({ socks: "a hrál jsi v ponožkách", bench: "a ten den jsi nehrál", borrow: data.lent ? "a hrál jsi v půjčených" : "a hrál jsi v ponožkách" });
        return { player: `Na turnaji (${when}) jsi měl jen boty s černou podrážkou, správce haly tě v nich na palubovku nepustil${how ? ` ${how}` : ""}. ${ONE_DAY}` };
      }
      const borrowed = data.lent === true ? "Boty ti půjčil jiný klub, hraješ normálně."
        : data.lent === false || row.answer_until <= now.toISOString() ? "Půjčit se je nepovedlo, hraješ v ponožkách a klouže to."
          : "Správce haly shání půjčené.";
      const decided = pick({ socks: `${who} rozhodl, že hraješ v ponožkách, a klouže to.`, bench: `${who} rozhodl, že ten den nehraješ.`, borrow: borrowed });
      return { player: `Na zápasy turnaje (${when}) máš jen boty s černou podrážkou a v těch tě správce haly na palubovku nepustí. ${decided ?? "Trenér ještě nerozhodl, co s tím."}` };
    }
    case "absence": {
      const decided = pick({ let_go: `${who} tě nechal doma.`, insist: `${who} chtěl, ať přijedeš, a radost z toho nemáš.` });
      return { player: `Volal jsi správci haly, že na zápasy turnaje (${when}) asi nedorazíš, doma máš tchyni a řízky pro patnáct lidí. ${decided ?? "Trenér ještě nerozhodl, jestli tě nechá doma."}${past ? ` ${ONE_DAY}` : ""}` };
    }
    case "cookies": {
      const four = pick({ first: "první", second: "druhé", third: "třetí" });
      return four ? { team: `Máma kapitána nechala v hale krabici cukroví (${when}). ${who} ho dal ${four} čtveřici.` } : {};
    }
    case "mulled_wine": {
      const decided = pick({ none: "hráčům nedovolil žádný", one: "dovolil každému dospělému jeden", free: "dovolil dospělým, kolik chtějí" });
      return decided ? { team: `V hale se vařil svařák (${when}). ${who} ${decided}.` } : {};
    }
    case "raffle": {
      const bought = pick({ none: "si klub nekoupil žádný los", three: "klub koupil 3 losy", ten: "klub koupil 10 losů" });
      const won = row.choice === "none" ? "" : data.prize ? ` a vyhrál ${RAFFLE_PRIZES[data.prize] ?? "drobnost"}` : " a nevyhrál nic";
      return bought ? { team: `V tombole na turnaji ${bought}${won}.` } : {};
    }
    case "new_year_eve": {
      const decided = pick({ ban: "slavit zakázal, na Nový rok se hraje", midnight: "dovolil slavit do půlnoci", free: "nechal slavit, jak kdo chce" });
      return decided ? { team: `Silvestr uprostřed turnaje: ${who.toLowerCase()} ${decided}.` } : {};
    }
    default:
      return {};
  }
}

const FATES: Record<NonNullable<CarpRow["carp_fate"]>, string> = {
  river: "Kapra jste pustili do Blanice.", dinner: "Kapra jste snědli s kabinou.", bathtub: "Kapr plave ve vaně",
};

const PLACE_WORDS: Record<FinalPlace, string> = {
  winner: "vyhráli jste ho", final: "skončili jste druzí", third: "skončili jste třetí", fourth: "skončili jste čtvrtí",
  qf: "vypadli jste ve čtvrtfinále", r16: "vypadli jste v osmifinále",
  salad_winner: "vyhráli jste Bramborový salát", salad_final: "skončili jste druzí v Bramborovém salátu",
  salad_third: "skončili jste třetí v Bramborovém salátu", salad_fourth: "skončili jste čtvrtí v Bramborovém salátu",
  salad_qf: "vypadli jste ve čtvrtfinále Bramborového salátu", salad_r16: "vypadli jste v osmifinále Bramborového salátu",
};

/** Klub na turnaji nehraje, nebo se teprve přihlašuje. */
function entryLines(carp: CarpRow, clubName: string, entry: EntrantRow | null, entrants: EntrantRow[]): string[] {
  if (carp.status !== "registration" && carp.status !== "drawing") return [`Klub ${clubName} na turnaji ${carp.status === "finished" ? "nehrál" : "nehraje"}.`];
  if (!entry) return [];
  const deadlineDay = pragueDay(new Date(carp.deadline_at));
  const deadline = `${onWeekday(deadlineDay)} ${shortDate(deadlineDay)}`;
  const hour = atTime(carp.deadline_at);
  const until = `Přihlásit se jde nejpozději ${deadline} do ${hour.replace(/^ve? /, "")}, startovné je ${money(carp.entry_fee)}.`;
  if (entry.status === "invited") return [`Klub ${clubName} má na turnaj pozvánku, ale trenér zatím neodpověděl. ${until}`];
  if (entry.status === "declined") return [`Klub ${clubName} na turnaj nejede, trenér pozvánku odmítl. Ještě si to může rozmyslet. ${until}`];
  const waiting = entrants.filter((e) => !isAiClub(e)).findIndex((e) => e.team_id === entry.team_id) + 1 - TEAMS;
  const roster = entry.keeper_id ? "" : " Sestavu na turnaj trenér ještě neposlal.";
  return [waiting > 0
    ? `Klub ${clubName} je na turnaj přihlášený, ale je plno a je mezi náhradníky (${waiting}. v pořadí). Jestli pojede, rozhodne se při losu ${deadline} ${hour}.`
    : `Klub ${clubName} je přihlášený. Los je ${deadline} ${hour}, soupeře ještě nikdo nezná.${roster}`];
}

/**
 * Co hráči klubu vědí o turnaji. `teamId` je tým, za který hráč hraje; dorost jede s áčkem.
 * Mimo turnaj jeden dotaz a undefined. Nikdy nehází: bez faktů hráč odpoví jako dřív.
 */
export async function loadCarpFacts(
  db: D1Database, teamId: string, now: Date = new Date(), audience: CarpAudience = "own_coach",
): Promise<CarpFacts | undefined> {
  try {
    const carp = await latestCarp(db);
    if (!carp || carp.status === "planned" || carp.status === "cancelled") return undefined;
    if (carp.status === "finished" && !(now.getTime() - Date.parse(carp.finished_at ?? "") <= REMEMBER_DAYS * DAY_MS)) return undefined;
    const club = await db.prepare("SELECT c.id, c.name FROM teams t JOIN teams c ON c.id = COALESCE(t.parent_team_id, t.id) WHERE t.id = ?")
      .bind(teamId).first<{ id: string; name: string }>();
    return club ? await buildFacts(db, carp, club, now, audience === "own_coach") : undefined;
  } catch (e) {
    logger.warn({ module: M, teamId }, "turnaj O zlatého kapra v kontextu hráče", e);
    return undefined;
  }
}

async function buildFacts(db: D1Database, carp: CarpRow, club: { id: string; name: string }, now: Date, insider: boolean): Promise<CarpFacts> {
  const [entry, entrants] = await Promise.all([
    db.prepare(
      `SELECT e.*, t.name, t.user_id, COALESCE(t.reputation, 50) AS reputation, t.village_id, t.captain_id, NULL AS district
         FROM golden_carp_entries e JOIN teams t ON t.id = e.team_id WHERE e.carp_id = ? AND e.team_id = ?`,
    ).bind(carp.id, club.id).first<EntrantRow>(),
    loadEntrants(db, carp.id),
  ]);
  const over = carp.status === "finished";
  const last = finalDay(carp.first_day);
  const intro = `Vánoční halový turnaj ${CARP_TITLE} ${over ? "se hrál" : "se hraje"} od ${shortDate(carp.first_day)} do ${shortDate(last)}`
    + (over ? "" : ` (${shortDate(restDay(carp.first_day))} je volno), každý hrací den dva zápasy, ve 12:00 a v 18:00. V poli jsou čtyři a k tomu brankář, jet můžou hráči áčka i dorostu. Vítěz bere ${money(PRIZES.winner.prize)} a živého kapra.`);
  const rule = `K turnaji víš JEN to, co stojí tady.${over ? "" : " Kdo jede a kdo nastoupí, určuje trenér: sám nepiš, že nepřijedeš nebo že máš volno, když to tady nestojí."}`;
  const drawn = !!entry?.group_code;

  if (!entry || !drawn) {
    const winner = over ? entrants.find((e) => e.team_id === carp.winner_team_id) : undefined;
    const before = carp.status === "registration" || carp.status === "drawing";
    const nominations = insider && before && entry?.status === "registered" && entry.keeper_id ? await plannedNominations(db, carp, entry) : [];
    const own = (id: string) => [nominationLine(nominations, false, id)].filter(Boolean);
    return {
      team: [intro, ...(winner ? [`Turnaj vyhrál klub ${winner.name}.`] : []), ...(insider || !before ? entryLines(carp, club.name, entry, entrants) : [])],
      rule,
      players: Object.fromEntries(nominations.flatMap((n) => [n.roster.keeper, ...n.roster.fours.flat(), ...n.roster.bench]).map((id) => [id, own(id)])),
      others: own(""),
      played: false,
    };
  }

  const [matchRows, stats, incidents, awards] = await Promise.all([
    // Bez `setup` a `events`: skupina má 24 zápasů a každý nese oba celé týmy.
    db.prepare(
      `SELECT id, carp_id, bracket, stage, group_code, bracket_pos, play_day, kickoff_at, venue, home_team_id, away_team_id, status,
              home_score, away_score, home_pens, away_pens, winner_team_id
         FROM golden_carp_matches WHERE carp_id = ? AND (home_team_id = ? OR away_team_id = ? OR group_code = ?) ORDER BY kickoff_at, bracket_pos`,
    ).bind(carp.id, club.id, club.id, entry.group_code).all<CarpMatchRow>(),
    db.prepare("SELECT player_id, matches, goals, assists, saves, conceded, out_reason FROM golden_carp_players WHERE carp_id = ? AND team_id = ?")
      .bind(carp.id, club.id).all<PlayerStats>(),
    insider
      ? db.prepare("SELECT * FROM golden_carp_incidents WHERE carp_id = ? AND team_id = ? ORDER BY play_day").bind(carp.id, club.id).all<IncidentRow>()
      : { results: [] as IncidentRow[] },
    db.prepare("SELECT award, player_id FROM golden_carp_awards WHERE carp_id = ? AND team_id = ?").bind(carp.id, club.id).all<{ award: AwardKey; player_id: string }>(),
  ]);
  const mine = matchRows.results.filter((m) => m.home_team_id === club.id || m.away_team_id === club.id);
  const done = mine.filter(isDone);
  const upcoming = mine.filter((m) => !isDone(m));
  const nameOf = new Map(entrants.map((e) => [e.team_id, e.name]));
  const opponentOf = (m: CarpMatchRow) => nameOf.get(m.home_team_id === club.id ? m.away_team_id : m.home_team_id) ?? "neznámý";

  const team = [intro, standingLine(carp, club, entry, entrants, matchRows.results, upcoming, nameOf)];
  if (done.length > 0) {
    const tally = (o: Outcome) => done.filter((m) => outcomeOf(m, club.id) === o).length;
    team.push(`Vaše odehrané zápasy na turnaji, od posledního: ${done.slice(over ? -RESULTS_AFTER_END : -RESULTS_SHOWN).reverse().map((m) => resultLabel(m, club.id, opponentOf(m), now)).join("; ")}.`
      + (done.length > 1 ? ` Celkem ${counted(tally("win"), "výhra", "výhry", "výher")}, ${counted(tally("draw"), "remíza", "remízy", "remíz")} a ${counted(tally("loss"), "prohra", "prohry", "proher")}.` : ""));
  }

  const [next] = upcoming;
  let nominations: NextNominations = { rosters: [], byCaptain: false };
  if (next && !over) {
    const running = next.kickoff_at <= now.toISOString();
    const sameDay = upcoming.slice(1).find((m) => m.play_day === next.play_day);
    team.push(running
      ? `Zápas turnaje, soupeř ${opponentOf(next)} (${stageLabel(next)}), zrovna začal a výsledek ještě neznáš.`
      : `Příští zápas turnaje: ${dayLabel(next.play_day, now)} ${atTime(next.kickoff_at)}, soupeř ${opponentOf(next)}, hala ${VENUES[next.venue].name} (${stageLabel(next)}).`
        + (sameDay ? ` Potom týž den ${atTime(sameDay.kickoff_at)}, soupeř ${opponentOf(sameDay)}.` : ""));
    if (insider) {
      nominations = await nextNominations(db, carp, entry, [next, ...(sameDay ? [sameDay] : [])]);
      if (nominations.byCaptain) team.push("Sestavu na turnaj trenér neposlal, skládá ji kapitán.");
    }
  }

  const incidentFacts = incidents.results.map((row) => ({ playerId: row.player_id, day: row.play_day, ...incidentFact(row, now) }));
  if (!over) team.push(...incidentFacts.filter((f) => f.day >= addDays(pragueDay(now), -INCIDENT_DAYS)).flatMap((f) => f.team ?? []));

  const appearance = done.length > 0 ? await lastAppearance(db, done[done.length - 1], club.id) : null;
  const statsOf = new Map(stats.results.map((s) => [s.player_id, s]));
  // Pro klub, který vypadl, turnaj skončil dřív než pro ostatní.
  const ended = over || (!next && !!entry.final_place);
  const ownLines = (id: string): string[] => {
    const own = statsOf.get(id);
    const won = awards.results.filter((a) => a.player_id === id).map((a) => `${AWARDS[a.award].name} (${AWARDS[a.award].what})`);
    return [
      nominationLine(nominations.rosters, nominations.byCaptain, id),
      ...incidentFacts.filter((f) => f.playerId === id).map((f) => f.player ?? ""),
      done.length > 0 || own?.matches ? statsLine(own, ended) : "",
      own?.matches && appearance ? appearance(id) : "",
      own?.out_reason === "injury" ? `Na turnaji ses zranil${ended ? "" : " a do konce už na něm nenastoupíš"}.` : "",
      won.length > 0 ? `Dostal jsi na turnaji ${won.length > 1 ? "ceny" : "cenu"}: ${won.join(" a ")}.` : "",
    ].filter(Boolean);
  };
  const known = new Set([
    ...statsOf.keys(), ...awards.results.map((a) => a.player_id), ...incidentFacts.flatMap((f) => f.playerId ?? []),
    ...nominations.rosters.flatMap((n) => [n.roster.keeper, ...n.roster.fours.flat(), ...n.roster.bench]),
  ]);
  return { team: team.filter(Boolean), players: Object.fromEntries([...known].map((id) => [id, ownLines(id)])), others: ownLines(""), rule, played: done.length > 0 };
}

interface NextNominations { rosters: Nomination[]; byCaptain: boolean }

/** Sestavy na nejbližší hrací den: poslané trenérem, nebo ta, kterou zatím skládá kapitán. */
async function nextNominations(db: D1Database, carp: CarpRow, entry: EntrantRow, matches: CarpMatchRow[]): Promise<NextNominations> {
  const [{ play_day: playDay }] = matches;
  const day = await dayOfTeam(db, carp, entry.team_id, playDay, addDays(playDay, -1));
  const squad = (await loadSquad(db, carp.id, entry.team_id)).filter((p) => !day.absent.includes(p.id));
  const sent = (turn: Turn) => !!entry.keeper_id || (turn === 2 && !!entry.evening_roster);
  const byCaptain = !sent(turnOf(matches[0]));
  // Když trenér poslal jen večerní sestavu, polední od kapitána se s ní do jedné věty nemíchá.
  const rosters = matches.filter((m) => sent(turnOf(m)) !== byCaptain).flatMap((m) => {
    const roster = resolveRoster(entry, squad, turnOf(m));
    return roster ? [{ time: atTime(m.kickoff_at), roster }] : [];
  });
  return { rosters, byCaptain };
}

/** Sestava, kterou trenér poslal ještě před losem. */
async function plannedNominations(db: D1Database, carp: CarpRow, entry: EntrantRow): Promise<Nomination[]> {
  const squad = await loadSquad(db, carp.id, entry.team_id);
  return ([1, 2] as const).flatMap((turn) => {
    const roster = resolveRoster(entry, squad, turn);
    return roster ? [{ time: turn === 1 ? "ve 12:00" : "v 18:00", roster }] : [];
  });
}

/** Skupina a místo v ní, vyřazovací část, nebo jak to dopadlo. */
function standingLine(
  carp: CarpRow, club: { id: string; name: string }, entry: EntrantRow, entrants: EntrantRow[], matches: CarpMatchRow[], upcoming: CarpMatchRow[], nameOf: Map<string, string>,
): string {
  const place = entry.final_place ? `${PLACE_WORDS[entry.final_place]}. Odměna je ${money(PRIZES[entry.final_place].prize)}.` : "";
  if (carp.status === "finished") {
    if (carp.winner_team_id !== club.id) return `Turnaj skončil, vyhrál klub ${nameOf.get(carp.winner_team_id ?? "") ?? "neznámý"}.${place ? ` Klub ${club.name}: ${place}` : ""}`;
    const fate = carp.carp_fate ? ` ${FATES[carp.carp_fate]}${carp.carp_fate === "bathtub" ? `${carp.mascot_name ? ` a jmenuje se ${carp.mascot_name}` : ""}.` : ""}` : " Co bude s kaprem, trenér ještě nerozhodl.";
    return `Turnaj skončil a vyhráli jste ho! Odměna je ${money(PRIZES.winner.prize)} a živý kapr.${fate}`;
  }
  if (carp.status === "groups") {
    const group = groupTables(entrants.filter((e) => e.group_code === entry.group_code), matches)[0];
    const row = group?.rows.find((r) => r.teamId === club.id);
    const position = row && row.played > 0 ? `, zatím na ${group.rows.indexOf(row) + 1}. místě z ${group.rows.length} (${counted(row.played, "zápas", "zápasy", "zápasů")} z 6, ${counted(row.points, "bod", "body", "bodů")})` : "";
    return `Klub ${club.name}: jste ve skupině ${GROUP_NAMES[(entry.group_code ?? "A").charCodeAt(0) - 65] ?? entry.group_code}${position}. První čtyři ze skupiny jdou do boje o Zlatého kapra, ostatní hrají o Bramborový salát.`;
  }
  const bracket = [...matches].reverse().find((m) => m.bracket !== "group" && (m.home_team_id === club.id || m.away_team_id === club.id))?.bracket;
  const aim = bracket === "salad" ? "Ze skupiny jste šli do boje o Bramborový salát, o Zlatého kapra už nehrajete." : bracket === "carp" ? "Ze skupiny jste postoupili do boje o Zlatého kapra." : "";
  if (upcoming.length > 0) return `Klub ${club.name}: ${aim}`;
  return `Klub ${club.name}: ${aim} ${place ? `Turnaj pro vás skončil, ${place}` : "Dalšího soupeře ještě neznáte."}`;
}

interface PlayerStats { player_id: string; matches: number; goals: number; assists: number; saves: number; conceded: number; out_reason: string | null }

function statsLine(s: PlayerStats | undefined, ended: boolean): string {
  if (!s?.matches) return `Na turnaji jsi ${ended ? "" : "zatím "}nenastoupil.`;
  const parts = [
    counted(s.matches, "zápas", "zápasy", "zápasů"),
    s.goals ? counted(s.goals, "gól", "góly", "gólů") : "žádný gól",
    s.assists ? counted(s.assists, "nahrávka", "nahrávky", "nahrávek") : "žádná nahrávka",
    ...(s.saves + s.conceded > 0 ? [counted(s.saves, "zákrok", "zákroky", "zákroků"), counted(s.conceded, "inkasovaný gól", "inkasované góly", "inkasovaných gólů")] : []),
  ];
  return `Tvoje bilance z turnaje: ${parts.slice(0, -1).join(", ")} a ${parts[parts.length - 1]}. Jiná čísla si nevymýšlej.`;
}

/** Jak hráč zasáhl do posledního zápasu klubu. Minuty se neukládají, dopočítají se ze zmrazené sestavy. */
async function lastAppearance(db: D1Database, match: CarpMatchRow, clubId: string): Promise<((playerId: string) => string) | null> {
  const row = await db.prepare("SELECT setup FROM golden_carp_matches WHERE id = ?").bind(match.id).first<{ setup: string | null }>();
  const setup = row?.setup ? JSON.parse(row.setup) as StoredSetup : null;
  if (!setup || setup.forfeit) return null;
  const state = playMatch(setup);
  const side = match.home_team_id === clubId ? "home" : "away";
  return (playerId) => {
    const minutes = Math.round(state[side].minutes[playerId] ?? 0);
    if (minutes <= 0) return "V posledním zápase turnaje jsi nehrál.";
    const goals = state.events.filter((e) => e.side === side && e.playerId === playerId && (e.type === "goal" || e.type === "empty_net")).length;
    return `V posledním zápase turnaje jsi hrál ${counted(minutes, "minutu", "minuty", "minut")} z ${MATCH_MINUTES}, čtveřice se střídají, a ${goals ? `dal jsi ${counted(goals, "gól", "góly", "gólů")}` : "gól jsi nedal"}.`;
  };
}
