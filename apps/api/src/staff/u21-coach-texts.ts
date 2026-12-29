/** Co trenér U21 píše trenérovi áčka. Jména se neskloňují, `{a}` je koncovka podle rodu trenéra. */
import { mondayOf, shiftGameDay, weekdayOf } from "../lib/game-time";
import type { TrainingType } from "../season/training";
import { upperFirst } from "./staff-text";
import type { ReportPlayer, U21Outlook, U21Report } from "./u21-coach-report";
import { strongText, weakText, without } from "./u21-coach-traits";

/** Věty o jednom a o víc hráčích. */
interface NamesLine { one: string; more: string }

const pickFrom = <T>(pool: readonly T[], pick: number): T => pool[pick % pool.length];
const fill = (text: string, values: Record<string, string | number>): string =>
  text.replace(/\{(\w+)\}/g, (mark, key: string) => (key in values ? String(values[key]) : mark));
const about = (line: NamesLine, players: readonly ReportPlayer[]): string => fill(players.length === 1 ? line.one : line.more, { who: names(players) });

const MAX_NAMES = 5;
const joined = (parts: readonly string[]): string => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} a ${parts[parts.length - 1]}`);
const COUNTS = ["dva", "tři", "čtyři", "pět", "šest", "sedm", "osm", "devět", "deset", "jedenáct", "dvanáct", "třináct", "čtrnáct", "patnáct"];
function others(n: number): string {
  if (n === 1) return "ještě jeden";
  const count = COUNTS[n - 2];
  return count ? `${n < 5 ? "další" : "dalších"} ${count}` : "víc než patnáct dalších";
}
/** „Petr Malý, Jan Nový a další tři“ */
function names(players: readonly ReportPlayer[]): string {
  const shown = players.slice(0, MAX_NAMES).map((p) => p.name);
  return joined(players.length > MAX_NAMES ? [shown.join(", "), others(players.length - MAX_NAMES)] : shown);
}

// ─── Tréninky ───────────────────────────────────────────────────────────────

export interface CoachSession {
  day: string;
  type: TrainingType;
  /** Den v týdnu, ze kterého se trénink kvůli zápasu přesunul, jinak null. */
  movedFrom: number | null;
}

/** Podle dne v týdnu, 0 = neděle. */
const ON_DAY = ["v neděli", "v pondělí", "v úterý", "ve středu", "ve čtvrtek", "v pátek", "v sobotu"];
const TO_DAY = ["na neděli", "na pondělí", "na úterý", "na středu", "na čtvrtek", "na pátek", "na sobotu"];
const DAYS_TRAINING = ["nedělní", "pondělní", "úterní", "středeční", "čtvrteční", "páteční", "sobotní"];

/** Co se dělalo, co se bude dělat a co se po tomtéž z minulých dnů bude dělat znovu. */
interface TrainingPhrase { past: string; next: string; again: string }
const TRAINING_PHRASES: ReadonlyArray<Record<TrainingType, TrainingPhrase>> = [
  {
    conditioning: { past: "jsme běhali", next: "budeme běhat", again: "budeme zase běhat" },
    tactics: { past: "jsme prošli taktiku", next: "projdeme taktiku", again: "zase projdeme taktiku" },
    technique: { past: "jsme si dali techniku", next: "si dáme techniku", again: "si zase dáme techniku" },
    match_practice: { past: "jsme si zahráli mezi sebou", next: "si zahrajeme mezi sebou", again: "si zase zahrajeme mezi sebou" },
  },
  {
    conditioning: { past: "jsem hráče prohnal{a}", next: "hráče proženu", again: "hráče zase proženu" },
    tactics: { past: "jsme nacvičovali taktiku", next: "budeme nacvičovat taktiku", again: "budeme zase nacvičovat taktiku" },
    technique: { past: "byla technika", next: "bude technika", again: "bude zase technika" },
    match_practice: { past: "jsme si dali zápas mezi sebou", next: "si dáme zápas mezi sebou", again: "si zase dáme zápas mezi sebou" },
  },
];

function dayText(day: string, today: string): string {
  if (day === shiftGameDay(today, -1)) return "včera";
  if (day === today) return "dneska";
  return day === shiftGameDay(today, 1) ? "zítra" : ON_DAY[weekdayOf(day)];
}

/** „Zítra a ve čtvrtek budeme běhat a ve středu projdeme taktiku.“ */
function trainingSentence(sessions: readonly CoachSession[], today: string, phrase: (type: TrainingType) => string): string {
  const byType = new Map<TrainingType, string[]>();
  for (const s of sessions) byType.set(s.type, [...(byType.get(s.type) ?? []), dayText(s.day, today)]);
  return `${upperFirst(joined([...byType].map(([type, days]) => `${joined(days)} ${phrase(type)}`)))}.`;
}

/** Proč se trénuje jindy, než si klub naplánoval. V týdnu jsou nejvýš dva zápasy, tedy i dva přesuny. */
function movedSentence(sessions: readonly CoachSession[], today: string): string[] {
  const moved = sessions.filter((s): s is CoachSession & { movedFrom: number } => s.movedFrom !== null);
  if (moved.length === 0) return [];
  const [first, ...rest] = moved.map((s) => ({ from: DAYS_TRAINING[s.movedFrom], to: TO_DAY[weekdayOf(s.day)] }));
  const where = joined([`${upperFirst(first.from)} trénink jsem kvůli zápasu hodil{a} ${first.to}`, ...rest.map((m) => `${m.from} ${m.to}`)]);
  const [ahead, one] = [moved.filter((s) => s.day > today).length, moved.length === 1];
  const shorter = ahead === moved.length ? (one ? "bude kratší" : "oba budou kratší") : one ? "byl kratší" : "oba jsou kratší";
  return [`${where}, ${shorter}.`];
}

/** Dnešní trénink proběhl ráno, takže patří do minulého času. */
function trainingText(sessions: readonly CoachSession[], today: string, pick: number): string {
  const phrases = pickFrom(TRAINING_PHRASES, pick);
  const [past, next] = [sessions.filter((s) => s.day <= today), sessions.filter((s) => s.day > today)];
  const done = new Set(past.map((s) => s.type));
  return [
    ...(past.length > 0 ? [trainingSentence(past, today, (type) => phrases[type].past)] : []),
    ...(next.length > 0 ? [trainingSentence(next, today, (type) => (done.has(type) ? phrases[type].again : phrases[type].next))] : []),
    ...movedSentence(sessions, today),
  ].join(" ");
}

const NO_TRAINING_LINES: readonly string[] = [
  "Tenhle týden netrénujeme, trenére. Dny nastavíte na stránce Trénink.",
  "Tenhle týden žádný trénink nemáme, trenére. Dny se nastavují na stránce Trénink.",
];

/** Odpověď na „Co tento týden trénujete?“ */
export function weekText({ today, sessions, pick }: { today: string; sessions: readonly CoachSession[]; pick: number }): string {
  if (sessions.length === 0) return pickFrom(NO_TRAINING_LINES, pick);
  return `${sessions.every((s) => s.day <= today) ? "Tenhle týden už máme hotovo. " : ""}${trainingText(sessions, today, pick)}`;
}

/** První SMS po nástupu. `{plan}` jsou nejbližší tréninky. */
const HELLO_TEXTS: readonly string[] = [
  "Dobrý den, trenére, tady {name}. Od dneška mám na starosti U21.\n{plan}\nNa zápasy vyberu taktiku a kapitána. Formaci a kdo musí hrát, to nechám na vás.\nKdyby už měl někdo na áčko, nebo u nás jen seděl, v pondělí se ozvu.",
  "Trenére, tak jsem tady. Od dneška trénuju U21.\n{plan}\nTaktiku a kapitána na zápas si beru na sebe. Formaci a koho chcete mít v sestavě, určíte vy.\nKdyž někdo dozraje na áčko, nebo bude jen sedět, napíšu vám v pondělí.",
  "Zdravím, trenére. Od dneška je U21 moje starost.\n{plan}\nO taktiku a kapitána se postarám. Formace a kdo musí hrát, to je na vás.\nJakmile bude někdo dost dobrý na áčko, nebo bude jen sedět, dám vám v pondělí vědět.",
];
const NO_TRAINING_YET = "Tréninky zatím nastavené nemáme. Až na stránce Trénink vyberete dny, vymyslím, co budeme trénovat.";

/** `upcoming` jsou tréninky od zítřka do neděle, a když už žádný není, celý příští týden. */
export function helloText({ name, today, upcoming, pick }: { name: string; today: string; upcoming: readonly CoachSession[]; pick: number }): string {
  const [first] = upcoming;
  const nextWeek = first !== undefined && mondayOf(first.day) > mondayOf(today) && first.day !== shiftGameDay(today, 1);
  const plan = first === undefined ? NO_TRAINING_YET : `${nextWeek ? "Začneme až příští týden. " : ""}${trainingText(upcoming, today, 0)}`;
  return fill(pickFrom(HELLO_TEXTS, pick), { name, plan });
}

// ─── Kdo je zralý na áčko ───────────────────────────────────────────────────
// Trenér mluví o hráči: v čem je dobrý, co mu na základ chybí, jak hraje a jestli chodí na tréninky. Hodnocení ani jiné číslo neříká.

const EMPTY_SQUAD = "V U21 teď nikoho nemáme, trenére.";

const GOALS: Record<number, string> = { 2: "dva góly", 3: "tři góly", 4: "čtyři góly", 5: "pět gólů", 6: "šest gólů", 7: "sedm gólů" };
/** Co se mu povedlo, vedle toho, co umí. */
function praise(p: ReportPlayer): string[] {
  if (p.goals >= 2) return [`Za poslední měsíc dal ${GOALS[p.goals] ?? "spoustu gólů"}.`];
  return p.form === "great" ? ["Teď navíc hraje výborně."] : [];
}
const ATTENDANCE_LINES: readonly string[] = [
  "Na tréninky teď chodí málo, promluvte s ním.",
  "Kdyby víc chodil na tréninky, byl by ještě dál.",
  "Na trénincích ho ale moc nevídám, promluvte s ním.",
];
function complaint(p: ReportPlayer, pick: number): string[] {
  return [...(p.form === "poor" ? ["Poslední dobou se mu ale moc nedaří."] : []), ...(p.skipsTraining ? [pickFrom(ATTENDANCE_LINES, pick)] : [])];
}

/** `alone` je o jediném hráči, `first` a `next` navazují na to, co hráč umí. Brankář za rozehraného zápasu nestřídá, `keeper` mluví o něm. */
interface VerdictLine { alone: string; first: string; next: string; keeper?: { alone: string; first: string } }
const STARTER_VERDICTS: readonly VerdictLine[] = [
  { alone: "Já bych ho dal{a} rovnou do základu.", first: "toho bych dal{a} rovnou do základu", next: ", dal{a} bych tam i jeho" },
  { alone: "Do základu áčka už patří.", first: "do základu áčka už patří", next: " a patří tam taky" },
  { alone: "U vás by mohl hrát od začátku.", first: "u vás by mohl hrát od začátku", next: ", ten by mohl taky" },
];
const BENCH_VERDICTS: readonly VerdictLine[] = [
  { alone: "Na lavičku áčka bych ho vzal{a} hned.", first: "toho bych na lavičku áčka vzal{a} hned", next: ", vzal{a} bych i jeho" },
  {
    alone: "Jako střídající by vám v áčku pomohl.", first: "jako střídající by vám v áčku pomohl", next: ", ten by pomohl taky",
    keeper: { alone: "Jako druhý brankář by vám v áčku pomohl.", first: "jako druhý brankář by vám v áčku pomohl" },
  },
  { alone: "Na lavičku áčka už patří.", first: "na lavičku áčka už patří", next: " a patří tam taky" },
];
/** Proč má jen na lavičku. */
const NOT_STARTER_LINES: readonly string[] = [
  "Do základu ještě ne, {weak}.",
  "Od začátku bych ho zatím nestavěl{a}, {weak}.",
  "Na základ je to ještě brzo, {weak}.",
  "Na základ ale ještě nemá, {weak}.",
];
const NO_STARTER_LINES: readonly string[] = ["Do základu zatím nikdo z nich.", "Na základ to ještě není u nikoho z nich.", "Od začátku bych zatím nestavěl{a} nikoho z nich."];
const ALSO_LINES: readonly NamesLine[] = [
  { one: "Hodil by se i {who}.", more: "Hodili by se i {who}." },
  { one: "Podobně je na tom i {who}.", more: "Podobně jsou na tom i {who}." },
  { one: "Patří k nim i {who}.", more: "Patří k nim i {who}." },
];

/** Jeden hráč dostane celý odstavec, z víc hráčů první dva po větě a ostatní jen jménem. */
function recommend(players: readonly ReportPlayer[], verdicts: readonly VerdictLine[], pick: number, notStarter: boolean): string {
  const [first, second, ...rest] = players;
  const { next, ...line } = pickFrom(verdicts, pick);
  const verdict = (first.traits.keeper && line.keeper) || line;
  if (!second) {
    return [
      `${first.name} ${strongText(first.traits, pick)}.`, ...praise(first), verdict.alone,
      ...(notStarter ? [fill(pickFrom(NOT_STARTER_LINES, pick), { weak: weakText(first.traits, pick) })] : []), ...complaint(first, pick),
    ].join(" ");
  }
  return [
    `${first.name} ${strongText(first.traits, pick, 1)}, ${verdict.first}.`,
    `${second.name} ${strongText(without(second.traits, first.traits.strong[0]), pick + 1, 1)}${next}.`,
    ...(rest.length > 0 ? [about(pickFrom(ALSO_LINES, pick), rest)] : []),
  ].join(" ");
}

/** Čím začne, když se na někoho zeptáte: jeden, dva, nebo víc hráčů. */
const FOUND_LINES: readonly (readonly [string, string, string])[] = [
  ["Jednoho bych měl{a}, trenére.", "Dva bych měl{a}, trenére.", "Pár bych jich měl{a}, trenére."],
  ["Jeden by se našel, trenére.", "Dva by se našli, trenére.", "Pár by se jich našlo, trenére."],
  ["O jednom vím, trenére.", "O dvou vím, trenére.", "O pár jich vím, trenére."],
];
const foundText = (count: number, pick: number): string => pickFrom(FOUND_LINES, pick)[Math.min(count, 3) - 1];

const NOBODY_LINES: readonly string[] = [
  "Zatím nikdo, trenére, ani na lavičku. Nejdál je {who}{strong}, jenže {weak}.",
  "Ještě ne, trenére, a to ani na lavičku. Nejblíž k tomu má {who}{strong}, ale {weak}.",
  "Teď nikdo, trenére, ani jako střídající. Nejlepší je u nás {who}{strong}, jenže {weak}.",
];

/** Odpověď na „Kdo je zralý na áčko?“ Kdo má na základ a kdo na lavičku, je každý na svém řádku. */
export function readyText({ squad, ready, bench }: U21Outlook, pick: number): string {
  if (squad.length === 0) return EMPTY_SQUAD;
  const found = foundText(ready.length + bench.length, pick);
  if (ready.length > 0 && bench.length > 0) return [found, recommend(ready, STARTER_VERDICTS, pick, false), recommend(bench, BENCH_VERDICTS, pick + 1, true)].join("\n");
  if (ready.length > 0) return `${found} ${recommend(ready, STARTER_VERDICTS, pick, false)}`;
  if (bench.length > 0) return [found, recommend(bench, BENCH_VERDICTS, pick, true), ...(bench.length > 1 ? [pickFrom(NO_STARTER_LINES, pick)] : [])].join(" ");
  const [{ name, traits }] = squad;
  return fill(pickFrom(NOBODY_LINES, pick), { who: name, strong: traits.strong.length > 0 ? `, ${strongText(traits, pick, 1)}` : "", weak: weakText(traits, pick) });
}

// ─── Kdo málo hraje ─────────────────────────────────────────────────────────

const RARELY_LINES: readonly NamesLine[] = [
  { one: "{who} hrál za poslední měsíc jen málo.", more: "{who} hráli za poslední měsíc jen málo." },
  { one: "Málo teď hraje {who}.", more: "Málo teď hrají {who}." },
  { one: "Na hřiště se moc nedostává {who}.", more: "Na hřiště se moc nedostávají {who}." },
];
/** Dohromady ani jeden celý zápas. */
const HARDLY_LINES: readonly NamesLine[] = [
  { one: "{who} za poslední měsíc skoro nehrál.", more: "{who} za poslední měsíc skoro nehráli." },
  { one: "Skoro nehraje {who}.", more: "Skoro nehrají {who}." },
  { one: "Na hřiště se skoro nedostává {who}.", more: "Na hřiště se skoro nedostávají {who}." },
];
const FULL_MATCH = 90;
const NEVER_LINES: readonly NamesLine[] = [
  { one: "{who} nebyl za poslední měsíc na hřišti ani jednou.", more: "{who} nebyli za poslední měsíc na hřišti ani jednou." },
  { one: "Vůbec nehraje {who}.", more: "Vůbec nehrají {who}." },
  { one: "{who} za poslední měsíc vůbec nenastoupil.", more: "{who} za poslední měsíc vůbec nenastoupili." },
];

/** „Málo teď hraje Jan Nový. Karel Starý za poslední měsíc vůbec nenastoupil.“ */
function playedText(players: readonly ReportPlayer[], pick: number): string {
  const [played, idle] = [players.filter((p) => p.minutes > 0), players.filter((p) => p.minutes === 0)];
  return [
    ...(played.length > 0 ? [about(pickFrom(played.every((p) => p.minutes < FULL_MATCH) ? HARDLY_LINES : RARELY_LINES, pick), played)] : []),
    ...(idle.length > 0 ? [about(pickFrom(NEVER_LINES, played.length > 0 ? pick + 1 : pick), idle)] : []),
  ].join(" ");
}

const LOAN_LINES: readonly NamesLine[] = [
  { one: "Zkuste mu najít hostování, ať hraje.", more: "Zkuste jim najít hostování, ať hrají." },
  { one: "Na hostování by na tom byl líp.", more: "Na hostování by na tom byli líp." },
  { one: "Já bych ho pustil{a} na hostování, sezením se nic nenaučí.", more: "Já bych je pustil{a} na hostování, sezením se nic nenaučí." },
  { one: "U nás se k tomu nedostane, na hostování by hrál.", more: "U nás se k tomu nedostanou, na hostování by hráli." },
];
const NOBODY_SITS_LINES: readonly string[] = [
  "Nevím o nikom, koho by mělo smysl posílat na hostování, trenére.",
  "Nikoho bych teď na hostování neposílal{a}, trenére.",
  "Zatím je to v pořádku, trenére. Na hostování bych nikoho neposílal{a}.",
];
const TOO_EARLY_LINES: readonly string[] = [
  "To se teď nedá říct, trenére. Za poslední měsíc jsme skoro nehráli, zeptejte se za pár kol.",
  "Za poslední měsíc jsme toho moc neodehráli, trenére. Zeptejte se za pár kol.",
  "Zápasů bylo zatím málo, trenére. Zeptejte se za pár kol.",
];
const benchedText = (sitting: readonly ReportPlayer[], pick: number): string => `${playedText(sitting, pick)} ${pickFrom(LOAN_LINES, pick)[sitting.length === 1 ? "one" : "more"]}`;

/** Odpověď na „Kdo málo hraje?“ */
export function sittingText({ squad, sitting }: U21Outlook, minMatches: number, pick: number): string {
  if (squad.length === 0) return EMPTY_SQUAD;
  if (squad.every((p) => p.matches < minMatches)) return pickFrom(TOO_EARLY_LINES, pick);
  return sitting.length === 0 ? pickFrom(NOBODY_SITS_LINES, pick) : benchedText(sitting, pick);
}

// ─── Pondělní SMS ───────────────────────────────────────────────────────────

const REPORT_OPENINGS: readonly string[] = [
  "Dobrý den, trenére.",
  "Trenére, hlásím se z U21.",
  "Trenére, jen krátce k U21.",
  "Dobrý den, trenére, mám pro vás něco z U21.",
];

/** Pondělní SMS, každá skupina na svém řádku. `pick` vybírá znění, každý týden jiné. */
export function reportText({ ready, bench, sitting }: U21Report, pick: number): string {
  return [
    pickFrom(REPORT_OPENINGS, Math.floor(pick / STARTER_VERDICTS.length)),
    ...(ready.length > 0 ? [recommend(ready, STARTER_VERDICTS, pick, false)] : []),
    ...(bench.length > 0 ? [recommend(bench, BENCH_VERDICTS, pick, true)] : []),
    ...(sitting.length > 0 ? [benchedText(sitting, pick)] : []),
  ].join("\n");
}
