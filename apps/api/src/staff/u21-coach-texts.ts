/** Co trenér U21 píše trenérovi áčka. Jména se neskloňují, `{a}` je koncovka podle rodu trenéra. */
import { mondayOf, shiftGameDay, weekdayOf } from "../lib/game-time";
import type { TrainingType } from "../season/training";
import { upperFirst } from "./staff-text";
import type { ReportPlayer, U21Outlook, U21Report } from "./u21-coach-report";

/** Věty o jednom a o víc klucích. */
interface NamesLine { one: string; more: string }

const pickFrom = <T>(pool: readonly T[], pick: number): T => pool[pick % pool.length];
const fill = (text: string, values: Record<string, string | number>): string =>
  text.replace(/\{(\w+)\}/g, (mark, key: string) => (key in values ? String(values[key]) : mark));
const about = (line: NamesLine, players: readonly ReportPlayer[], bar = 0): string =>
  fill(players.length === 1 ? line.one : line.more, { who: names(players), rating: players[0].rating, bar });

const MAX_NAMES = 5;
const joined = (parts: readonly string[]): string => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} a ${parts[parts.length - 1]}`);
const others = (n: number): string => (n === 1 ? "ještě jeden" : `ještě ${n} ${n < 5 ? "další" : "dalších"}`);
/** „Petr Malý, Jan Nový a ještě 3 další“ */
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
    conditioning: { past: "jsem kluky prohnal{a}", next: "kluky proženu", again: "kluky zase proženu" },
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
  "Zdravím, trenére. Od dneška jsou kluci z U21 moje starost.\n{plan}\nO taktiku a kapitána se postarám. Formace a kdo musí hrát, to je na vás.\nJakmile bude někdo dost dobrý na áčko, nebo bude jen sedět, dám vám v pondělí vědět.",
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

const EMPTY_SQUAD = "V U21 teď nikoho nemáme, trenére.";

/** Má na základní jedenáctku. */
const STARTER_LINES: readonly NamesLine[] = [
  { one: "{who} by u vás mohl hrát od začátku. Hodnocení má {rating} a na základ to stačí.", more: "{who} by u vás mohli hrát od začátku. Na základ stačí hodnocení {bar}." },
  { one: "Na základ už má {who}, hodnocení {rating} na to stačí.", more: "Na základ už mají {who}. Stačí na to hodnocení {bar}." },
  { one: "Já bych neváhal{a}, trenére. {who} má hodnocení {rating} a to na základ stačí.", more: "Já bych neváhal{a}, trenére. {who} už na základ mají, stačí hodnocení {bar}." },
  { one: "{who} už by u vás v základu obstál, má hodnocení {rating}.", more: "{who} už by u vás v základu obstáli. Stačí na to hodnocení {bar}." },
];
/** Za tím, kdo má na základ: kdo má aspoň na lavičku. */
const ALSO_BENCH_LINES: readonly NamesLine[] = [
  { one: "Na lavičku by mohl i {who}, ten má {rating}.", more: "Na lavičku by mohli i {who}." },
  { one: "Jako střídající by vám pomohl i {who}, má {rating}.", more: "Jako střídající by vám pomohli i {who}." },
  { one: "Na střídání už by stačil i {who}, je na {rating}.", more: "Na střídání už by stačili i {who}." },
  { one: "Na lavičce by se neztratil ani {who}, má {rating}.", more: "Na lavičce by se neztratili ani {who}." },
];
/** Na základ nemá nikdo, na lavičku ano. */
const ONLY_BENCH_LINES: readonly NamesLine[] = [
  {
    one: "Do základu zatím nikdo, na to je potřeba hodnocení aspoň {bar}. Na lavičku by ale klidně mohl {who}, má {rating}.",
    more: "Do základu zatím nikdo, na to je potřeba hodnocení aspoň {bar}. Na lavičku by ale klidně mohli {who}.",
  },
  {
    one: "Na základ ještě nikdo nemá, tam by kluk potřeboval hodnocení aspoň {bar}. Jako střídající by vám ale pomohl {who}, ten má {rating}.",
    more: "Na základ ještě nikdo nemá, tam by kluk potřeboval hodnocení aspoň {bar}. Jako střídající by vám ale pomohli {who}.",
  },
  {
    one: "Od začátku bych u vás zatím nikoho nestavěl{a}, na to je potřeba hodnocení {bar}. Na střídání už ale stačí {who}, je na {rating}.",
    more: "Od začátku bych u vás zatím nikoho nestavěl{a}, na to je potřeba hodnocení {bar}. Na střídání už ale stačí {who}.",
  },
  {
    one: "Na lavičce by se neztratil {who}, má hodnocení {rating}. Do základu to ale ještě není, tam je potřeba aspoň {bar}.",
    more: "Na lavičce by se neztratili {who}. Do základu to ale ještě není, tam je potřeba hodnocení aspoň {bar}.",
  },
];
/** Nemá nikdo, `{who}` je nejlepší z nich. */
const NOBODY_LINES: readonly string[] = [
  "Zatím nikdo, trenére. Nejblíž k tomu má {who} s hodnocením {rating}, jenže i na lavičku je potřeba aspoň {bar}.",
  "Ještě ne, trenére. Nejlepší je {who}, jenže má hodnocení {rating} a na střídání by potřeboval aspoň {bar}.",
  "Zatím bych nahoru nikoho neposílal{a}. Nejdál je {who} a má hodnocení {rating}, i na lavičku je ale potřeba aspoň {bar}.",
  "Teď nikdo, trenére. {who} je z nich nejdál, ale s hodnocením {rating} by na lavičku nestačil, tam je potřeba aspoň {bar}.",
];

/** Odpověď na „Kdo je zralý na áčko?“ */
export function readyText({ squad, ready, bench, bar }: U21Outlook, pick: number): string {
  if (squad.length === 0) return EMPTY_SQUAD;
  if (ready.length > 0) {
    return [about(pickFrom(STARTER_LINES, pick), ready, bar.eleventh), ...(bench.length > 0 ? [about(pickFrom(ALSO_BENCH_LINES, pick), bench)] : [])].join(" ");
  }
  if (bench.length > 0) return about(pickFrom(ONLY_BENCH_LINES, pick), bench, bar.eleventh);
  return fill(pickFrom(NOBODY_LINES, pick), { who: squad[0].name, rating: squad[0].rating, bar: bar.bench });
}

// ─── Kdo málo hraje ─────────────────────────────────────────────────────────

const minutesText = (n: number): string => `${n} ${n === 1 ? "minutu" : n > 1 && n < 5 ? "minuty" : "minut"}`;

/** „Jan Nový odehrál za poslední měsíc jen 95 minut a Petr Malý 80. Vůbec nehrál Karel Starý.“ */
function playedText(players: readonly ReportPlayer[]): string {
  const shown = players.slice(0, MAX_NAMES);
  const [played, idle] = [shown.filter((p) => p.minutes > 0), shown.filter((p) => p.minutes === 0)];
  const verb = idle.length === 1 ? "nehrál" : "nehráli";
  const [first, ...rest] = played;
  const rested = players.length - shown.length;
  return [
    ...(first ? [`${joined([`${first.name} odehrál za poslední měsíc jen ${minutesText(first.minutes)}`, ...rest.map((p) => `${p.name} ${p.minutes}`)])}.`] : []),
    ...(idle.length > 0 ? [first ? `Vůbec ${verb} ${names(idle)}.` : `${names(idle)} za poslední měsíc vůbec ${verb}.`] : []),
    ...(rested > 0 ? [`Podobně ${rested > 1 && rested < 5 ? "jsou" : "je"} na tom ${others(rested)}.`] : []),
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
];

/** Odpověď na „Kdo málo hraje?“ */
export function sittingText({ squad, sitting }: U21Outlook, minMatches: number, pick: number): string {
  if (squad.length === 0) return EMPTY_SQUAD;
  if (squad.every((p) => p.matches < minMatches)) return pickFrom(TOO_EARLY_LINES, pick);
  if (sitting.length === 0) return pickFrom(NOBODY_SITS_LINES, pick);
  return `${playedText(sitting)} ${pickFrom(LOAN_LINES, pick)[sitting.length === 1 ? "one" : "more"]}`;
}

// ─── Pondělní SMS ───────────────────────────────────────────────────────────

const REPORT_OPENINGS: readonly string[] = [
  "Dobrý den, trenére.",
  "Trenére, hlásím se z U21.",
  "Trenére, jen krátce k U21.",
  "Dobrý den, trenére, mám pro vás něco z U21.",
];
const REPORT_READY_LINES: readonly NamesLine[] = [
  { one: "{who} už má hodnocení {rating}. Od začátku by to u vás utáhl.", more: "{who} by u vás už mohli hrát od začátku." },
  { one: "Na základ áčka už má {who}, hodnocení {rating} na to stačí.", more: "Na základ áčka už mají {who}." },
  { one: "{who} už by u mě v U21 být nemusel. S hodnocením {rating} by u vás mohl hrát v základu.", more: "{who} už by u mě v U21 být nemuseli. U vás by mohli hrát v základu." },
];
const REPORT_BENCH_LINES: readonly NamesLine[] = [
  {
    one: "Na lavičku áčka by se hodil {who}, má hodnocení {rating}. Do základu to ještě není, ale jako střídající by vám pomohl.",
    more: "Na lavičku áčka by se hodili {who}. Do základu to ještě není, ale jako střídající by vám pomohli.",
  },
  {
    one: "Kdyby vám chyběl někdo na střídání, {who} už by to zastal. Má hodnocení {rating}.",
    more: "Kdyby vám chyběl někdo na střídání, {who} už by to zastali.",
  },
  {
    one: "{who} by u vás mohl sedět na lavičce a chodit střídat. Má hodnocení {rating}, do základu mu ještě kousek chybí.",
    more: "{who} by u vás mohli sedět na lavičce a chodit střídat. Do základu jim ještě kousek chybí.",
  },
];
/** `{barely}nehraje` = „skoro nehraje“, nebo „nehraje“, `{minutes}` = „odehrál jen 95 minut“, nebo „neodehrál ani minutu“. */
const REPORT_SITTING_LINES: readonly NamesLine[] = [
  { one: "{who} u nás {barely}nehraje, za měsíc {minutes}. Zkuste mu najít hostování.", more: "{who} u nás skoro nehrají. Zkuste jim najít hostování." },
  { one: "Moc se k tomu nedostane {who}, za měsíc {minutes}. Na hostování by mu bylo líp.", more: "Moc se k tomu nedostanou {who}. Na hostování by jim bylo líp." },
  { one: "{who} potřebuje hrát a u nás to nejde, za měsíc {minutes}. Zkuste mu najít hostování.", more: "{who} potřebují hrát a u nás to nejde. Zkuste jim najít hostování." },
];

/** Pondělní SMS. `pick` vybírá znění, každý týden jiné. */
export function reportText({ ready, bench, sitting }: U21Report, pick: number): string {
  const line = (lines: readonly NamesLine[], players: readonly ReportPlayer[]) => (players.length > 0 ? [about(pickFrom(lines, pick), players)] : []);
  const [sits] = sitting;
  return [
    pickFrom(REPORT_OPENINGS, Math.floor(pick / REPORT_READY_LINES.length)),
    ...line(REPORT_READY_LINES, ready),
    ...line(REPORT_BENCH_LINES, bench),
    ...line(REPORT_SITTING_LINES, sitting).map((text) => fill(text, sits.minutes > 0
      ? { barely: "skoro ", minutes: `odehrál jen ${minutesText(sits.minutes)}` } : { barely: "", minutes: "neodehrál ani minutu" })),
  ].join("\n");
}
