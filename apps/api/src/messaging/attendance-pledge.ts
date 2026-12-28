/**
 * Co hráč trenérovi v SMS řekl o docházce (2026-11-22): „v pátek dorazím, slibuju“, „na trénink
 * se zatím vykašlu“, „v neděli prostě nemůžu“. Dřív to zůstalo jen v textu a docházka na trénink
 * byla dál čistá náhoda (season/training.ts), takže hráč slíbil a nepřišel, nebo řekl, že nepřijde,
 * a přišel. Rozbor: SMS 17.–21. 11. (cca6f9, dcebda, 8b1ffa, ec260a, 3f2f4d).
 *
 * Tok:
 *  1. Model v odpovědi hráče vrací `attendance_pledge` (ai-player-chat.ts); `afterPlayerReply`
 *     ho přes `recordAttendancePledge` převede na herní dny podle rozpisu tréninků týmu a uloží
 *     do `life_context.trainingPledge` nebo `life_context.matchPledge`. Trenér pod zprávou vidí
 *     poznámku, co si hra zapsala.
 *  2. Trénink (daily-tick → simulateAttendance): slíbil přijít → přijde skoro jistě, řekl, že
 *     nepřijde → skoro jistě chybí s důvodem „dal vědět předem“. Přemluvení v dalším chatu slib
 *     přepíše.
 *  3. Zápas: slib jde do kabiny zápasu („⚽ vs …“) jako jeho odpověď „přijdu“ / „nemůžu“, ze které
 *     se omluvenky berou (events/match-absences.ts `recordedExcuses`). Když kabina ještě není,
 *     použije se, až vznikne (season/team-day.ts).
 *  4. Denně v 10:00 UTC (transfer-pressure-tick): porušený slib „přijdu“ = horší vztah a omluvná SMS.
 */

import { logger } from "../lib/logger";
import { applyCoachRelationDelta } from "../lib/coach-relation";
import { weekdayOf } from "../lib/game-time";
import type { ChatEnv } from "./ai-player-chat";
import type { PlayerSnapshot } from "./ai-player-scenarios";
import { ownSquadTeamId } from "./player-reach";
import { answersTournament } from "./tournament-topic";
import { addressFormOf, loadCoachAddress, type CoachAddress } from "./address-form";
import { pickFreshVariant, repeatsAny } from "./repetition";

const M = "attendance-pledge";

export type PledgeIntent = "attend" | "skip";
export type PledgeEvent = "training" | "match";
/** Dny v týdnu v pořadí `Date.getUTCDay()`. */
export const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type WeekdayKey = (typeof WEEKDAY_KEYS)[number];
export type PledgeWhen = "next" | "week" | WeekdayKey;

/** Jak to hráč řekl (odpověď modelu, už zkontrolovaná). */
export interface RawAttendancePledge {
  event: PledgeEvent;
  intent: PledgeIntent;
  when: PledgeWhen;
}

/** `life_context.trainingPledge`. Data jsou herní dny YYYY-MM-DD. */
export interface TrainingPledge {
  intent: PledgeIntent;
  /** První a poslední herní den, kdy slib platí. */
  from: string;
  until: string;
  /** Jen jeden trénink (příští, konkrétní den), nebo všechny do `until`. */
  once: boolean;
  /** Kdy to hráč řekl (reálný čas). */
  at: string;
  convId: string;
  /** Tým, za který hráč hrál, když slib dal. Po přestupu nebo odchodu na hostování slib neplatí. */
  teamId?: string;
  /** Doplní trénink: „kept“ / „broken“, a den, kdy se to stalo. Slib s výsledkem už neplatí. */
  outcome?: "kept" | "broken";
  outcomeDay?: string;
  /**
   * „Nepřijdu“, o které si řekl sám trenér („dej si od tréninku pauzu“): omluvená neúčast,
   * nepočítá se do vynechaných tréninků ani do pravidla „kdo nechodí, nehraje“.
   */
  coachGranted?: boolean;
}

/** `life_context.matchPledge`: příští zápas týmu (calendar_id u ligy, id zápasu u přáteláku). */
export interface MatchPledge {
  intent: PledgeIntent;
  matchKey: string;
  matchDay: string;
  at: string;
  convId: string;
  /** Tým hráče, když slib dal: kalendář kola sdílí celá liga, slib platí jen pro tenhle tým. */
  teamId?: string;
}

/** Nejdál kolik dní dopředu slib platí („do týdne“, „v pátek“). */
export const PLEDGE_WINDOW_DAYS = 7;

/**
 * Šance, že hráč, který slíbil přijít, opravdu přijde: zbyde jen 30 % z toho, co mu jinak chybělo.
 * Na produkci chodí lidský hráč na 65 % tréninků a jen desetina hráčů na 90 % a víc (docházka
 * 40 964 / 63 136, 1 569 hráčů s aspoň 10 tréninky, 22. 11.). Slib tak průměrného hráče zvedne
 * na úroveň nejspolehlivější desetiny (0,65 → 0,895), věčný absentér (0,3) pořád chybí zhruba
 * na každém pátém slíbeném tréninku. Strop 0,95 jako u běžné docházky.
 */
export const PLEDGE_ATTEND_MISS_SHARE = 0.3;
/** Řekl, že nepřijde: přijde jen výjimečně, stejně jako nejhorší docházka (spodní mez 0,05). */
export const PLEDGE_SKIP_ATTEND_PROB = 0.05;
/**
 * Porušený slib „přijdu“: vztah k trenérovi −2. Je to třetina stropu jednoho rozhovoru od trenéra
 * (`COACH_CHAT_MAX_RELATION` 6) a čtvrtina porušeného slibu základu od trenéra (−8): malé
 * zklamání, ne zrada.
 */
export const BROKEN_PLEDGE_RELATION = -2;

export function pledgedAttendProb(base: number, intent: PledgeIntent): number {
  if (intent === "skip") return PLEDGE_SKIP_ATTEND_PROB;
  return Math.min(0.95, 1 - (1 - base) * PLEDGE_ATTEND_MISS_SHARE);
}

/** Výmluvy do docházky, když hráč trenérovi předem řekl, že nepřijde (třetí osoba jako ostatní). */
export const SKIP_PLEDGE_REASONS: readonly string[] = [
  "Dal ti předem vědět, že nepřijde",
  "Psal ti, že dneska nedorazí",
  "Říkal ti to dopředu, na trénink nepřišel",
  "Omluvil se už předem v SMS",
  "Jak ti psal, tentokrát vynechal",
  "Ohlásil to předem, dneska nebyl",
  "Napsal ti, že nepřijde, a nepřišel",
  "Předem hlásil, že tenhle trénink pouští",
];

/** Důvod v docházce, když trenér hráči na trénink sám dal volno (≥ 8 variant, třetí osoba). */
export const COACH_REST_REASONS: readonly string[] = [
  "Dal jsi mu volno, odpočívá",
  "Má od tebe volno, jak jste si psali",
  "Poslal jsi ho odpočívat",
  "Na tvoje přání si dal pauzu",
  "Volno od trenéra, šetří se",
  "Jak jsi chtěl, dneska odpočívá",
  "Vynechal, dal jsi mu pauzu",
  "Odpočívá, volno jsi mu dal ty",
];

/**
 * Trenér hráči volno sám dal: „dej si od tréninku pauzu“, „nechám tě odpočinout“, „klidně ho
 * vynech“, „dám ti volno“. Ne zápor („nedám ti volno“) ani podmínka.
 */
const COACH_REST_RE = /\b(dej si|si dej) (od treninku |od zapasu |zitra |)?(pauzu|volno|oddech)|\b(dam|davam) ti (volno|pauzu|oddech)|\bmas (ode mne |ode me |)?(volno|pauzu)|\b(necham te|te necham) (odpocinout|vydechnout|doma)|\bodpocin si\b|\bzustan(es)? doma\b|\bklidne (ho |to |trenink |zitra )?vynech|\bnemusis (chodit|prijit|na trenink|dorazit)|\bsetri se\b/;

export function coachGrantsRest(text: string): boolean {
  const t = text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  return COACH_REST_RE.test(t) && !/\b(jestli|pokud|kdyby)\b/.test(t);
}

/** Neúčast na tréninku v herní den `day` je volno od trenéra (slib „nepřijdu“, o který si řekl). */
export function excusedByCoach(raw: unknown, day: string, teamId?: string): boolean {
  return trainingPledgeIntent(raw, day, teamId) === "skip" && (raw as Partial<TrainingPledge>).coachGranted === true;
}

/**
 * Odpověď hráče do kabiny zápasu, když trenérovi už v SMS řekl, že nemůže. Aspoň 8 vět bez
 * tvaru oslovení (jdou komukoli) a pár vět k trenérovi zvlášť s vykáním a s tykáním.
 * V jedné kabině se věta neopakuje (`pickGroupLine`).
 */
export const MATCH_SKIP_PLEDGE_TEXTS: readonly string[] = [
  "Jak jsem psal trenérovi, tentokrát nemůžu.",
  "Já to trenérovi už říkal, na zápas nedorazím.",
  "Bez urážky, kluci, ale já to tentokrát pouštím. Trenér to ví.",
  "Trenére, jak jsme si psali, nemůžu. Držím palce.",
  "Já tam nebudu, trenérovi jsem to psal.",
  "Tentokrát beze mě, trenér o tom ví. Ať to klapne.",
  "Nemůžu, kluci. Trenérovi jsem se omluvil předem.",
  "Já vynechám, psal jsem to trenérovi. Snad to urvete.",
  "Tentokrát to nedám, trenér už to ví.",
  "Bohužel, na zápas to nestihnu. Psal jsem trenérovi.",
  "Já to tentokrát musím pustit, trenérovi jsem se ozval.",
  "Na zápas nedorazím, s trenérem jsme to probrali.",
  "Trenére, jak jsem vám psal, nemůžu. Ať se daří.",
  "Trenére, víte, že to tentokrát nejde. Držím palce.",
  "Trenére, jak jsem ti psal, nemůžu. Ať se daří.",
  "Trenére, víš, že to tentokrát nejde. Držím palce.",
];

/** Odpověď do kabiny zápasu, když ho trenér v SMS přemluvil. Stejně jako u „nemůžu“. */
export const MATCH_ATTEND_PLEDGE_TEXTS: readonly string[] = [
  "Nakonec dorazím, domluvil jsem se s trenérem.",
  "Beru zpátky, budu tam.",
  "Trenér mě ukecal, přijdu.",
  "Tak jo, zařídil jsem to a přijdu.",
  "Počítejte se mnou, nakonec to stihnu.",
  "Budu tam, slíbil jsem to trenérovi.",
  "Změna plánu, přijdu, kluci.",
  "Dorazím. S trenérem jsme to vyřešili.",
  "Přehodnotil jsem to, budu tam.",
  "Nakonec to klaplo, dorazím.",
  "S trenérem jsme se domluvili, jdu hrát.",
  "Tak nakonec jo, přijedu.",
  "Trenére, přesvědčil jste mě, budu tam.",
  "Trenére, máte pravdu, dorazím.",
  "Trenére, přesvědčil jsi mě, budu tam.",
  "Trenére, máš pravdu, dorazím.",
];

/**
 * Věta do kabiny zápasu, kterou tam ještě nikdo nenapsal (`groupLines`: věty všech hráčů
 * v té kabině). Dřív se vybírala jen podle hráče a zápasu a čtyři přemluvení v kabině Jitony
 * psali dvakrát doslova totéž (E2E 22. 11.). `pools` v pořadí přednosti: z dalšího se bere,
 * až když v předchozím nezbývá nepoužitá věta. `address`: jak hráč trenérovi píše; neznámý =
 * jen věty bez tvaru oslovení.
 */
export function pickGroupLine(
  pools: ReadonlyArray<readonly string[]>, groupLines: readonly string[], seed: string, address?: CoachAddress | null,
): string {
  let fallback: readonly string[] = pools[0] ?? [];
  for (const pool of pools) {
    const fitting = address ? pool : pool.filter((v) => addressFormOf(v) === null);
    if (fitting.length === 0) continue;
    fallback = fitting;
    if (fitting.some((v) => !repeatsAny(v, groupLines))) return pickFreshVariant(fitting, groupLines, seed, { address }).text;
  }
  return pickFreshVariant(fallback, groupLines, seed, { address }).text;
}

// ─── Odpověď modelu ─────────────────────────────────────────────────────────

/** Zkontroluje pole `attendance_pledge` z odpovědi modelu. Cokoli mimo schéma = žádný slib. */
export function parseAttendancePledge(raw: unknown): RawAttendancePledge | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { event?: unknown; intent?: unknown; when?: unknown };
  if (r.event !== "training" && r.event !== "match") return null;
  if (r.intent !== "attend" && r.intent !== "skip") return null;
  const when = r.when === "next" || r.when === "week" || (WEEKDAY_KEYS as readonly unknown[]).includes(r.when)
    ? r.when as PledgeWhen : "next";
  return { event: r.event, intent: r.intent, when };
}

// ─── Jasný slib k tématu ─────────────────────────────────────────────────────

/** Věta o docházce: „přijdu“, „nedorazím“, „budu tam“, „vynechám“, „nemůžu“. */
const ATTEND_WORD_RE = /\b(n?e?prijd\w*|n?e?doraz\w*|n?e?prijed\w*|budu|nebudu|vynech\w*|nemuzu|nemohu|n?e?stihnu|nejdu|jdu|nejedu|jedu|pocitej\w*|dojdu)\b/;
/** Váhání: „asi“, „možná“, „snad“, „uvidíme“, „nevím“, „zkusím“. */
const HEDGE_RE = /\b(asi|mozna|snad|uvidime|uvidim|nevim|nejspis|spis|zkusim|pokusim|treba)\b/;
/**
 * Váhání, které platí v celé odpovědi, i bez slovesa docházky: „asi těžko“, „spíš ne, uvidíme“
 * (Marek, E2E 22. 11.: dostal 📝 „nepřijde“), „musím si to rozmyslet“, „dám vědět“, „zkusím“
 * (Stehlík, E2E 22. 11.: „v patek budu musím si to rozmyslet“ dostalo 📝 „přijde“). Užší než
 * `HEDGE_RE`: „třeba“ mimo větu o docházce o slibu nic neříká.
 */
const REPLY_HEDGE_RE = /\b(asi|spis|nejspis|uvidime|uvidim|uvidi se|mozna|tezko|nevim|rozmysl\w*|rozmejsl\w*|promysl\w*|promejsl\w*|dam (ti |vam )?vedet|dame (ti |vam )?vedet|zkusim|zkusime|zkusil bych|zkusila bych|pokusim se|pokusime se)\b/;
/** „Uvidíme se v pátek“: rozloučení, ne váhání. */
const SEE_YOU_RE = /\buvidime se\b/g;
/** Hráč sám jmenuje, o co jde (trénink, zápas): k tématu, i když se trenér neptal. */
const EVENT_WORD_RE = /(tr[eé]nin|z[aá]pas|p[rř][aá]tel[aá]k|utk[aá]n|ma[cč]\b)/i;
/**
 * Trenér psal o docházce (nebo o volnu): odpověď „nepřijdu“ je k tématu. I infinitivem: „musíš přijet / přijít /
 * být“ (Janoušek, 25. 11.: „dorazím“ se zahodilo). „Přijít o místo“ ani „musíš být v klidu“ o docházce nejsou.
 */
const COACH_ATTENDANCE_RE = /(tr[eé]nin|z[aá]pas|p[rř][aá]tel[aá]k|doraz|omluv|chod[ií]t|p[rř][ií]j[dď]|p[rř]ije([dď]|t\b)|p[rř][ií]j[ií]t\b(?! o\b)|nedostav|chyb[eě]t|volno|pauz|odpo[cč]|vynech|bude[sš] tam|mus[ií][sš] (tam )?b([yý]|ej)t(?=\s*(?:[,.!?;]|$)|\s+tam\b|\s+na (?:z[aá]pas|tr[eé]nin|h[rř]i[sš]t))|po[cč][ií]t[aá]m s tebou|nastoup|sestav)/i;

/**
 * Je to jasný slib k tématu? Váhavé „asi nepřijdu“ ne (Šimon Nový, E2E 22. 11.: model ho
 * vzal jako pevný slib), ani odpověď, která s docházkou nesouvisí (trenér psal výhrůžku,
 * hráč odpověděl na starší hovor), pokud hráč sám nejmenuje trénink nebo zápas.
 * `coachText` prázdné = nevíme, o čem trenér psal, téma se nekontroluje.
 */
export function isClearPledge(replyBody: string, coachText: string): boolean {
  const plainText = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const hedged = REPLY_HEDGE_RE.test(plainText(replyBody).replace(SEE_YOU_RE, " ")) || replyBody.split(/(?<=[.!?…])\s+|\n+/).some((raw) => {
    const sentence = plainText(raw).replace(SEE_YOU_RE, " ");
    return ATTEND_WORD_RE.test(sentence) && HEDGE_RE.test(sentence);
  });
  if (hedged) return false;
  if (!coachText.trim()) return true;
  return COACH_ATTENDANCE_RE.test(coachText) || EVENT_WORD_RE.test(replyBody);
}

/** Zpráva trenéra do kabiny, po které může někdo slíbit, že přijde, nebo říct, že nepřijde. */
export const SQUAD_ATTENDANCE_TOPIC_RE = /(tr[eé]nin|z[aá]pas|doraz|omluv|chod[ií]t|p[rř][ií]j[dď]|nedostav|chyb[eě]t)/i;

/** Pravidlo do promptu odpovědi. Schéma pole je v `ATTENDANCE_PLEDGE_SCHEMA`. */
export const ATTENDANCE_PLEDGE_RULE =
  "- attendance_pledge: když v téhle zprávě trenérovi JASNĚ řekneš, že přijdeš, nebo že nepřijdeš na trénink či na zápas, vyplň "
  + "event (\"training\" trénink, \"match\" zápas), intent (\"attend\" přijdu, \"skip\" nepřijdu) a when (\"next\" nejbližší trénink nebo zápas, "
  + "\"week\" všechny tréninky do týdne, nebo den: \"mon\" \"tue\" \"wed\" \"thu\" \"fri\" \"sat\" \"sun\"). Hra to bere vážně: co slíbíš, platí. "
  + "Obecné „budu makat“, „uvidíme“ nebo „snad“ bez rozhodnutí slib není, pak null. Halový turnaj sem nepatří, u něj taky null.";
export const ATTENDANCE_PLEDGE_SCHEMA =
  `, "attendance_pledge": null|{"event": "training"|"match", "intent": "attend"|"skip", "when": "next"|"week"|"mon"|"tue"|"wed"|"thu"|"fri"|"sat"|"sun"}`;

// ─── Herní dny ──────────────────────────────────────────────────────────────

export function shiftDay(day: string, days: number): string {
  const d = new Date(`${day.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Herní dny, na které se dá slíbit trénink podle týdenního rozpisu (`trainingDays`, 0 = neděle).
 * `gameDay` je dnešní herní den týmu: jeho trénink už proběhl (denní tick ho simuluje ráno), slib
 * se tedy týká až dalších dnů. V den zápasu se netrénuje.
 */
export function trainingDatesInWindow(gameDay: string, trainingDays: readonly number[], matchDays?: ReadonlySet<string>): string[] {
  return Array.from({ length: PLEDGE_WINDOW_DAYS }, (_, i) => shiftDay(gameDay, i + 1))
    .filter((day) => trainingDays.includes(weekdayOf(day)) && !matchDays?.has(day));
}

/** Převede slib na herní dny. `trainingDates` jsou nejbližší tréninky týmu popořadě, bez nich nic. */
export function resolveTrainingPledge(
  raw: RawAttendancePledge, o: { trainingDates: readonly string[]; at: string; convId: string },
): TrainingPledge | null {
  if (raw.event !== "training") return null;
  const candidates = o.trainingDates;
  if (candidates.length === 0) return null;
  const base = { intent: raw.intent, at: o.at, convId: o.convId };
  if (raw.when === "week") return { ...base, from: candidates[0], until: candidates[candidates.length - 1], once: false };
  // „V pátek dorazím“: nejbližší pátek. Když se v pátek netrénuje (nebo se hraje), slib nic
  // neslibuje: dřív šel na nejbližší trénink po něm a 📝 ukázala jiný den, než hráč řekl.
  const wanted = raw.when === "next" ? null : WEEKDAY_KEYS.indexOf(raw.when);
  const day = wanted === null ? candidates[0] : candidates.find((d) => weekdayOf(d) === wanted);
  if (!day) return null;
  return { ...base, from: day, until: day, once: true };
}

/**
 * Den v týdnu jmenovaný v textu: „ve středu“, „v pátek“, „na páteční trénink“, „zítra“ (den po
 * `gameDay`). „Do pátku“ je lhůta, ne den slibu, takže se nepočítá.
 */
const NAMED_DAY_RE = /(\bdo\s)?\b(nedel[ei]|nedelni\w*|pondel\w*|uter(?:y|ka|ku|ni\w*)|stred(?:a|u|y|e|ecni\w*)|ctvrt(?:ek|ka|ku|ecni\w*)|pat(?:ek|ku|ka|ecni\w*)|sobot(?:a|u|y|e|ni\w*)|zitra|zitrek|zitrejsi\w*|pozitri)\b/g;
const NAMED_DAY_PREFIXES: ReadonlyArray<[string, WeekdayKey]> = [
  ["nedel", "sun"], ["pondel", "mon"], ["uter", "tue"], ["stred", "wed"], ["ctvrt", "thu"], ["pat", "fri"], ["sobot", "sat"],
];

export function weekdaysNamedIn(text: string, gameDay: string): Set<WeekdayKey> {
  const plain = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const days = new Set<WeekdayKey>();
  for (const m of plain.matchAll(NAMED_DAY_RE)) {
    if (m[1]) continue;
    const word = m[2];
    const relative = word.startsWith("pozitri") ? 2 : word.startsWith("zitr") ? 1 : 0;
    const key = relative > 0 ? WEEKDAY_KEYS[weekdayOf(shiftDay(gameDay, relative))] : NAMED_DAY_PREFIXES.find(([p]) => word.startsWith(p))?.[1];
    if (key) days.add(key);
  }
  return days;
}

/**
 * Den slibu tréninku podle toho, co hráč napsal (E2E 22. 11.: Beran „Ve středu jsem tam“ dostal
 * 📝 na neděli, Hovorka „Dorazím v pátek!“ na středu, model vrátil nejbližší trénink). Den
 * jmenovaný v odpovědi hráče má přednost před dnem od modelu; když hráč žádný den nejmenuje,
 * platí den z otázky trenéra („dorazíš ve středu?“ – „Jo, budu tam“). Hráč jmenuje víc dnů
 * a model žádný z nich: nejasné, null (slib se nezapíše). Lhůtu „do týdne“ den nepřepíše.
 */
export function pledgeDayFromText(
  raw: RawAttendancePledge, o: { replyBody: string; coachText: string; gameDay: string },
): RawAttendancePledge | null {
  if (raw.event !== "training" || raw.when === "week") return raw;
  const inReply = weekdaysNamedIn(o.replyBody, o.gameDay);
  if (inReply.size > 0) {
    if (raw.when !== "next" && inReply.has(raw.when)) return raw;
    return inReply.size === 1 ? { ...raw, when: [...inReply][0] } : null;
  }
  const inQuestion = weekdaysNamedIn(o.coachText, o.gameDay);
  if (inQuestion.size === 1) return { ...raw, when: [...inQuestion][0] };
  return raw;
}

/** Platí slib pro trénink v herní den `day`? Vrací záměr, nebo undefined. */
export function trainingPledgeIntent(raw: unknown, day: string, teamId?: string): PledgeIntent | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const p = raw as Partial<TrainingPledge>;
  if (p.intent !== "attend" && p.intent !== "skip") return undefined;
  if (p.outcome) return undefined;
  if (teamId !== undefined && p.teamId !== undefined && p.teamId !== teamId) return undefined;
  const d = day.slice(0, 10);
  if (typeof p.from !== "string" || typeof p.until !== "string" || d < p.from || d > p.until) return undefined;
  return p.intent;
}

/** Platí slib pro zápas `matchKey`? */
export function matchPledgeIntent(raw: unknown, matchKey: string, teamId?: string): PledgeIntent | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const p = raw as Partial<MatchPledge>;
  if (p.matchKey !== matchKey) return undefined;
  if (teamId !== undefined && p.teamId !== teamId) return undefined;
  return p.intent === "attend" || p.intent === "skip" ? p.intent : undefined;
}

/**
 * Kabina zápasu den předem: komu slib z SMS změní odpověď. „Nemůžu“ omluví toho, kdo by jinak
 * přišel (dostane větu z `MATCH_SKIP_PLEDGE_TEXTS`), „přijdu“ vrátí toho, koho omluvil los.
 * Omluvu kvůli incidentu (výslech, soud) slib nepřebije.
 */
export function matchPledgeOverrides(
  squad: ReadonlyArray<{ id: string; life_context: unknown }>,
  lottery: ReadonlyMap<string, { category: string }>,
  matchKey: string,
  /** Tým, jehož kabina zápasu vzniká: slib hráče, který mezitím přestoupil k soupeři v lize, neplatí. */
  teamId: string,
): { skip: Map<string, string>; attend: Set<string> } {
  const skip = new Map<string, string>();
  const attend = new Set<string>();
  for (const row of squad) {
    const intent = matchPledgeIntent(lifeOf(row.life_context).matchPledge, matchKey, teamId);
    const drawn = lottery.get(row.id);
    // Každý jinou větou (bez tvaru oslovení, kabina teprve vzniká a historii nikdo nenačítá).
    if (intent === "skip" && !drawn) skip.set(row.id, pickGroupLine([MATCH_SKIP_PLEDGE_TEXTS], [...skip.values()], `${row.id}|${matchKey}`));
    else if (intent === "attend" && drawn && drawn.category !== "incident") attend.add(row.id);
  }
  return { skip, attend };
}

/**
 * Výsledek tréninku pro hráče se slibem. Slib „přijdu“ na konkrétní trénink: přišel = splněno,
 * nepřišel = porušeno. „Přijdu na tréninky do týdne“ se poruší prvním vynechaným tréninkem
 * a splní posledním dnem. „Nepřijdu“ se jen spotřebuje (přišel-li nakonec, nic se neděje).
 * Null = slib běží dál.
 */
export function pledgeOutcome(p: TrainingPledge, day: string, attended: boolean): "kept" | "broken" | null {
  if (p.intent === "attend" && !attended) return "broken";
  if (p.once || day.slice(0, 10) >= p.until) return "kept";
  return null;
}

// ─── Text pro hráče a trenéra ───────────────────────────────────────────────

const DAY_NAMES = ["neděli", "pondělí", "úterý", "středu", "čtvrtek", "pátek", "sobotu"];

/** „v pátek 21. 11.“ */
export function dayPhrase(day: string): string {
  const d = new Date(`${day.slice(0, 10)}T12:00:00Z`);
  const name = DAY_NAMES[d.getUTCDay()];
  return `${name === "středu" || name === "čtvrtek" ? "ve" : "v"} ${name} ${d.getUTCDate()}. ${d.getUTCMonth() + 1}.`;
}

/** „28. 11.“ */
export function datePhrase(day: string): string {
  const d = new Date(`${day.slice(0, 10)}T12:00:00Z`);
  return `${d.getUTCDate()}. ${d.getUTCMonth() + 1}.`;
}

/** Rozpis tréninků do faktů promptu: „v úterý a ve čtvrtek“. */
export function trainingScheduleText(days: readonly number[]): string {
  if (days.length === 0) return "";
  const names = [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => {
    const name = DAY_NAMES[d];
    return `${name === "středu" || name === "čtvrtek" ? "ve" : "v"} ${name}`;
  });
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} a ${names[names.length - 1]}`;
}

/** Věta končí datem („20. 11.“): druhá tečka by byla navíc. */
function sentence(text: string): string {
  return text.endsWith(".") ? text : `${text}.`;
}

/** Poznámka pod zprávu hráče: trenér vidí, co si hra zapsala. */
export function pledgeNote(firstName: string, p: TrainingPledge | MatchPledge): string {
  if ("matchKey" in p) {
    return p.intent === "attend"
      ? sentence(`📝 ${firstName} slíbil, že přijde na zápas ${dayPhrase(p.matchDay)}`)
      : `📝 ${firstName} na zápas ${dayPhrase(p.matchDay)} nepřijde.`;
  }
  if (p.intent === "attend") {
    return p.once ? sentence(`📝 ${firstName} slíbil, že přijde na trénink ${dayPhrase(p.from)}`)
      : `📝 ${firstName} slíbil, že bude chodit na tréninky (do ${datePhrase(p.until)}).`;
  }
  if (p.coachGranted) {
    return p.once ? `📝 ${firstName} má na trénink ${dayPhrase(p.from)} od tebe volno.`
      : `📝 ${firstName} má na tréninky do ${datePhrase(p.until)} od tebe volno.`;
  }
  return p.once ? `📝 ${firstName} na trénink ${dayPhrase(p.from)} nepřijde.`
    : `📝 ${firstName} na tréninky do ${datePhrase(p.until)} nepřijde.`;
}

/** Pevný pokyn podle rozhodnutí hry o přemluvení (persuasion.ts). */
export function decidedLine(decided: "attend" | "skip"): string {
  return decided === "attend"
    ? "Trenér tě přemluvil. Rozhodl ses: PŘIJDEŠ, řekni to jasně (nakonec přijdeš). Nevymlouvej se a nic dalšího si k tomu nevymýšlej."
    : "Trenér tě přemlouvá, ale rozhodl ses: NEPŘIJDEŠ, vymluv se po svém. Netvrď, že přijdeš.";
}

/** Řádky do promptu: hráč ví, co trenérovi řekl, a drží se toho (nebo si nechá domluvit). */
export function pledgePromptLines(player: Pick<PlayerSnapshot, "trainingPledge" | "matchPledge" | "persuasion">): string[] {
  const lines: string[] = [];
  const t = player.trainingPledge;
  // Trenér ho přemlouval a hra rozhodla (persuasion.ts): o tom nerozhoduje model.
  const decidedFor = (event: PledgeEvent) => (player.persuasion?.event === event && !player.persuasion.applied ? player.persuasion.decided : undefined);
  if (t?.outcome === "broken") {
    lines.push(`- Trenérovi jsi slíbil, že přijdeš na trénink, a ${dayPhrase(t.outcomeDay ?? t.from)} jsi nepřišel. Trenér to ví, nezapírej to.`);
  } else if (t && !t.outcome) {
    lines.push(t.intent === "attend"
      ? `- Trenérovi jsi slíbil, že přijdeš na trénink ${t.once ? dayPhrase(t.from) : `(všechny do ${datePhrase(t.until)}).`} Platí to.`
      : decidedFor("training")
        ? `- Trenérovi jsi řekl, že na trénink ${t.once ? dayPhrase(t.from) : `do ${datePhrase(t.until)}`} nepřijdeš${t.coachGranted ? " (dal ti volno)" : ""}. ${decidedLine(decidedFor("training")!)}`
        : t.coachGranted
          ? `- Trenér ti na trénink ${t.once ? dayPhrase(t.from) : `do ${datePhrase(t.until)}`} sám dal volno, odpočíváš. Když si to rozmyslí a chce tě tam, řekni mu jasně, že přijdeš.`
          : `- Trenérovi jsi řekl, že na trénink ${t.once ? dayPhrase(t.from) : `do ${datePhrase(t.until)}`} nepřijdeš. Když tě přemluví, řekni mu jasně, že přijdeš.`);
  }
  const m = player.matchPledge;
  if (m) {
    lines.push(m.intent === "attend"
      ? `- Trenérovi jsi slíbil, že na zápas ${dayPhrase(m.matchDay)} přijdeš.`
      : decidedFor("match")
        ? `- Trenérovi jsi řekl, že na zápas ${dayPhrase(m.matchDay)} nepřijdeš. ${decidedLine(decidedFor("match")!)}`
        : `- Trenérovi jsi řekl, že na zápas ${dayPhrase(m.matchDay)} nepřijdeš. Když tě přemluví, řekni mu jasně, že přijdeš.`);
  }
  return lines;
}

// ─── Přemluvení omluveného ──────────────────────────────────────────────────

/** Omluvenky, které přemluvit nejde: nemoc, incident (výslech, soud). Zranění a stopka řeší volající. */
const HARD_ABSENCE_REASONS = new Set(["Zdraví", "Po obvinění", "Zranění", "Stopka za karty", "Osobní volno"]);
/** Omluvenka z textu vážná, i když los dal „Osobní“: nemoc, nemocnice, pohřeb, porod. */
const HARD_ABSENCE_TEXT_RE = /(nemoc|nemocn|doktor|l[eé]ka[rř]|operac|hore[cč]k|ch[rř]ipk|ang[ií]n|poh[rř]eb|um[rř]el|zem[rř]el|porod|rodi[lč]k)/i;
/** Jak snadno se dá rozmluvit podle důvodu (squad-talk.ts `PERSUADE_BASE`: kocovina a výmluvy snadno, práce těžko). */
/** Důvod „nepřijdu“, když hráči na trénink dal volno sám trenér: bere ho zpátky snadno. */
export const COACH_REST_REASON = "Volno od trenéra";
const PERSUADE_EASE: Record<string, number> = {
  "": 2, Kocovina: 2, Alkohol: 2, "Jiné": 2, [COACH_REST_REASON]: 2, Celebrita: 1, Doprava: 1, "Osobní": 1, "Práce": 0, Dluhy: 0, "Bez řidičáku": 0, "Bez práce": 1,
};

/**
 * Hráč s omluvenkou na zítřek ji drží, dokud ho trenér rozumně nepřemluví (podle důvodu, povahy
 * a vztahu); pak slíbí, že přijde, a slib omluvenku přepíše (`answerInMatchGroup`). Prompt dřív
 * psal „drž se omluvenky, NIKDY netvrď, že přijdeš“ proti „když tě přemluví, řekni, že přijdeš“:
 * Jelínek ani Přibyl (E2E 22. 11.) se nedali přemluvit ani jednou ze sedmi pokusů.
 * Null = přemluvit nejde (nemoc, pohřeb, zranění, stopka, výslech).
 */
export function absencePersuasionLine(
  a: { reason: string; text: string }, p: Pick<PlayerSnapshot, "discipline" | "coachRelationship">,
): string | null {
  const ease = absenceEase(a, p);
  if (ease === null) return null;
  const how = ease >= 2
    ? "Když tě trenér rozumně přemluví (potřebuje tě, nabídne řešení, vezme zpátky volno), dáš se přemluvit."
    : ease === 1
      ? "Přemluvit se necháš, jen když ti trenér nabídne rozumné řešení nebo tě opravdu nutně potřebuje."
      : "Přemluvit se skoro nedáš: musel by ti nabídnout opravdu dobré řešení.";
  return `${how} Dokud tě nepřemluví, drž se omluvenky a netvrď, že přijdeš. `
    + "Když tě přemluví, řekni mu jasně, že nakonec přijdeš: hra to vezme jako slib a omluvenka padá.";
}

/**
 * Jak snadno se hráč nechá přemluvit (víc = snáz): podle důvodu (kocovina a výmluva snadno, práce
 * těžko), vztahu k trenérovi a ukázněnosti. Null = přemluvit nejde (nemoc, pohřeb, zranění, stopka,
 * výslech). Stejné číslo bere pokyn v promptu i rozhodnutí v kódu (persuasion.ts).
 */
export function absenceEase(a: { reason: string; text: string }, p: Pick<PlayerSnapshot, "discipline" | "coachRelationship">): number | null {
  if (HARD_ABSENCE_REASONS.has(a.reason) || HARD_ABSENCE_TEXT_RE.test(a.text)) return null;
  let ease = PERSUADE_EASE[a.reason] ?? 1;
  if (p.coachRelationship >= 60 || p.discipline >= 70) ease++;
  if (p.coachRelationship < 35) ease--;
  return ease;
}

/** `life_context` z řádku hráče jako objekt; nečitelný JSON se zaloguje a bere jako prázdný. */
export function lifeOf(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "string" || raw === "") return {};
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === "object" ? v as Record<string, unknown> : {};
  } catch (e) {
    logger.warn({ module: M }, "nečitelný life_context", e);
    return {};
  }
}

/** Z `life_context` do snapshotu: jen platné tvary. */
export function pledgesFromLife(life: Record<string, unknown>): Pick<PlayerSnapshot, "trainingPledge" | "matchPledge"> {
  const t = life.trainingPledge as Partial<TrainingPledge> | undefined;
  const m = life.matchPledge as Partial<MatchPledge> | undefined;
  return {
    trainingPledge: t && (t.intent === "attend" || t.intent === "skip") && typeof t.from === "string" && typeof t.until === "string"
      ? t as TrainingPledge : undefined,
    matchPledge: m && (m.intent === "attend" || m.intent === "skip") && typeof m.matchKey === "string" && typeof m.matchDay === "string"
      ? m as MatchPledge : undefined,
  };
}

// ─── Zápis ──────────────────────────────────────────────────────────────────

/**
 * Kdy tým trénuje: dny v týdnu pro řeč hráče a herní dny v okně slibu. Áčko podle plánu mimo zápasy
 * (liga, přátelák i pohár, stejně jako denní tick; dřív jen liga a slib na trénink v den poháru
 * propadl bez dopadu, Procházka v přetestu 3). U21 podle vlastního rozpisu (season/u21-training.ts).
 */
async function loadTrainings(db: D1Database, teamId: string): Promise<{ weekdays: number[]; dates: string[] }> {
  const { loadU21TrainingDates, settingsColumns, settingsFrom } = await import("../season/u21-training");
  const row = await db.prepare(`SELECT t.team_type, t.game_date, ${settingsColumns("t", "")} FROM teams t WHERE t.id = ?`)
    .bind(teamId).first<Record<string, unknown>>()
    .catch((e) => { logger.warn({ module: M }, `rozpis tréninků ${teamId}`, e); return null; });
  if (!row?.game_date) return { weekdays: [], dates: [] };
  const gameDay = (row.game_date as string).slice(0, 10);
  const [from, to] = [shiftDay(gameDay, 1), shiftDay(gameDay, PLEDGE_WINDOW_DAYS)];
  if (row.team_type === "u21") {
    const dates = [...await loadU21TrainingDates(db, teamId, from, to)
      .catch((e) => { logger.warn({ module: M }, `rozpis tréninků U21 ${teamId}`, e); return []; })].sort();
    return { weekdays: dates.map(weekdayOf), dates };
  }
  const { plannedSessions } = await import("../season/training-plan");
  const { loadTeamMatchDays } = await import("../season/match-days");
  const weekdays = plannedSessions(settingsFrom(row, ""), teamId).map((s) => s.weekday);
  const matchDays = new Set((await loadTeamMatchDays(db, { from, to, teamId })).map((r) => r.day));
  return { weekdays, dates: trainingDatesInWindow(gameDay, weekdays, matchDays) };
}

/** Ve které dny tým trénuje (0 = neděle), do faktů promptu. Tým bez nastaveného tréninku netrénuje. */
export async function loadTrainingDays(db: D1Database, teamId: string): Promise<number[]> {
  return (await loadTrainings(db, teamId)).weekdays;
}

/**
 * Hráč v odpovědi řekl, že přijde nebo nepřijde. Uloží slib (nový přepíše starší téhož druhu,
 * takže přemlouvání funguje) a pod zprávu dá poznámku pro trenéra. U zápasu rovnou odpoví
 * do kabiny zápasu, když už existuje. Nikdy nehází.
 */
export async function recordAttendancePledge(
  db: D1Database,
  o: {
    clubTeamId: string; convId: string; playerId: string; playerFirstName: string; pledge: RawAttendancePledge; now?: Date;
    /** Text odpovědi hráče: slib platí, jen když je jasný a k tématu (`isClearPledge`). Bez textu se nekontroluje. */
    replyBody?: string;
  },
): Promise<TrainingPledge | MatchPledge | null> {
  try {
    const now = o.now ?? new Date();
    const coachText = o.replyBody !== undefined || o.pledge.intent === "skip" ? await recentCoachText(db, o.convId, now) : "";
    if (o.replyBody !== undefined && !isClearPledge(o.replyBody, coachText)) {
      logger.info({ module: M, teamId: o.clubTeamId }, `slib docházky hráče ${o.playerId} není jasný nebo k tématu, nezapisuje se`);
      return null;
    }
    if (o.pledge.event === "match" && o.replyBody !== undefined && answersTournament(o.replyBody, coachText)) {
      logger.info({ module: M, teamId: o.clubTeamId }, `slib hráče ${o.playerId} je o halovém turnaji, na ligový zápas se nezapisuje`);
      return null;
    }
    // Jen vlastní kádr (áčko nebo U21 klubu konverzace). Hráč na hostování jinde ani cizí hráč
    // si slibem nesmí vyrobit omluvenku nebo vynechaný trénink v cizím klubu.
    const rosterTeamId = await ownSquadTeamId(db, o.playerId, o.clubTeamId);
    if (!rosterTeamId) return null;
    const p = await db.prepare(
      `SELECT p.team_id, p.first_name, p.last_name, COALESCE(t.game_date, club.game_date) AS game_date, p.life_context
         FROM players p LEFT JOIN teams t ON t.id = p.team_id LEFT JOIN teams club ON club.id = ?
        WHERE p.id = ? AND p.team_id = ?`,
    ).bind(o.clubTeamId, o.playerId, rosterTeamId)
      .first<{ team_id: string | null; first_name: string; last_name: string; game_date: string | null; life_context: string | null }>();
    if (!p?.team_id || !p.game_date) return null;
    const gameDay = p.game_date.slice(0, 10);
    const at = now.toISOString();
    let stored: TrainingPledge | MatchPledge | null = null;
    if (o.pledge.event === "training") {
      // Den, který hráč (nebo trenér v otázce) jmenoval, platí přednostně před dnem od modelu.
      const pledge = o.replyBody !== undefined ? pledgeDayFromText(o.pledge, { replyBody: o.replyBody, coachText, gameDay }) : o.pledge;
      if (!pledge) {
        logger.info({ module: M, teamId: o.clubTeamId }, `slib tréninku hráče ${o.playerId} jmenuje víc dnů, nezapisuje se`);
        return null;
      }
      const resolved = resolveTrainingPledge(pledge, { trainingDates: (await loadTrainings(db, p.team_id)).dates, at, convId: o.convId });
      if (!resolved) {
        logger.info({ module: M, teamId: o.clubTeamId }, `slib tréninku hráče ${o.playerId} (${pledge.when}): v ten den se netrénuje, nezapisuje se`);
        return null;
      }
      // Zraněný na trénink nechodí: slib by se nikdy nevyhodnotil (ani „přijdu“, ani „nepřijdu“).
      if (await injuredOn(db, o.playerId, gameDay, resolved.from)) {
        logger.info({ module: M, teamId: o.clubTeamId }, `hráč ${o.playerId} je ${resolved.from} zraněný, slib tréninku se nezapisuje`);
        return null;
      }
      // „Dej si pauzu“ od trenéra: volno, ne vynechaný trénink (daily-tick, pravidlo docházky).
      const granted = resolved.intent === "skip" && coachGrantsRest(coachText);
      // Stejný slib znovu („furt ne, nepřijdu“): nic nového, poznámka se nezdvojí.
      const before = pledgesFromLife(lifeOf(p.life_context)).trainingPledge;
      if (before && !before.outcome && before.intent === resolved.intent && before.from === resolved.from && before.until === resolved.until
        && before.teamId === p.team_id) return before;
      stored = { ...resolved, teamId: p.team_id, ...(granted ? { coachGranted: true } : {}) };
      await db.prepare("UPDATE players SET life_context = json_set(COALESCE(life_context, '{}'), '$.trainingPledge', json(?)) WHERE id = ?")
        .bind(JSON.stringify(stored), o.playerId).run();
    } else {
      const { findUpcomingMatchContext } = await import("../events/match-absences");
      const ctx = await findUpcomingMatchContext(db, p.team_id);
      if (!ctx) return null;
      const matchDay = ctx.scheduledAt.slice(0, 10);
      if (matchDay > shiftDay(gameDay, PLEDGE_WINDOW_DAYS)) return null;
      // Zraněný ani hráč se stopkou na zápas nastoupit nemůže: o docházce tu nerozhoduje slib.
      if (await injuredOn(db, o.playerId, gameDay, matchDay) || await suspended(db, o.playerId)) {
        logger.info({ module: M, teamId: o.clubTeamId }, `hráč ${o.playerId} je na zápas ${matchDay} zraněný nebo má stopku, slib se nezapisuje`);
        return null;
      }
      const before = pledgesFromLife(lifeOf(p.life_context)).matchPledge;
      if (before && before.intent === o.pledge.intent && before.matchKey === ctx.matchKey && before.teamId === p.team_id) return before;
      stored = { intent: o.pledge.intent, matchKey: ctx.matchKey, matchDay, at, convId: o.convId, teamId: p.team_id };
      await db.prepare("UPDATE players SET life_context = json_set(COALESCE(life_context, '{}'), '$.matchPledge', json(?)) WHERE id = ?")
        .bind(JSON.stringify(stored), o.playerId).run();
      await answerInMatchGroup(db, { teamId: p.team_id, playerId: o.playerId, name: `${p.first_name} ${p.last_name}`, pledge: stored, now });
    }
    await db.prepare(
      `INSERT INTO messages (id, conversation_id, sender_type, sender_name, body, metadata, sent_at, read)
       VALUES (?, ?, 'system', 'Systém', ?, ?, ?, 1)`,
    ).bind(crypto.randomUUID(), o.convId, pledgeNote(o.playerFirstName, stored),
      JSON.stringify({ type: "attendance_pledge_note", event: o.pledge.event, intent: o.pledge.intent }),
      new Date(now.getTime() + 1000).toISOString()).run();
    logger.info({ module: M, teamId: o.clubTeamId }, `slib docházky ${o.pledge.event}/${o.pledge.intent} hráče ${o.playerId}`);
    return stored;
  } catch (e) {
    logger.warn({ module: M, teamId: o.clubTeamId }, `slib docházky hráče ${o.playerId}`, e);
    return null;
  }
}

/**
 * Oprava dat (admin): hráč trenérovi slíbil, že na příští zápas přijde (nebo nepřijde), a hra to
 * nezapsala (Janoušek, 25. 11.). Zapíše slib stejně jako z odpovědi hráče: odpověď do kabiny
 * zápasu a poznámka trenérovi do chatu s hráčem. `excused` = platí po zápisu omluvenka.
 */
export async function recordMatchPledgeByAdmin(
  db: D1Database, playerId: string, intent: PledgeIntent, now: Date = new Date(),
): Promise<{ ok: true; pledge: MatchPledge; excused: boolean } | { ok: false; error: string }> {
  const p = await db.prepare(
    `SELECT p.first_name, p.team_id, COALESCE(t.parent_team_id, t.id) AS club_id
       FROM players p JOIN teams t ON t.id = p.team_id WHERE p.id = ?`,
  ).bind(playerId).first<{ first_name: string; team_id: string; club_id: string }>()
    .catch((e) => { logger.warn({ module: M }, `hráč ${playerId} pro slib od admina`, e); return null; });
  if (!p) return { ok: false, error: "Hráč nenalezen nebo nemá tým." };
  const conv = await db.prepare(
    "SELECT id FROM conversations WHERE type = 'player' AND participant_id = ? AND team_id = ? ORDER BY created_at DESC LIMIT 1",
  ).bind(playerId, p.club_id).first<{ id: string }>()
    .catch((e) => { logger.warn({ module: M }, `chat s hráčem ${playerId} pro slib od admina`, e); return null; });
  if (!conv) return { ok: false, error: "Trenér s hráčem nemá chat." };
  const stored = await recordAttendancePledge(db, {
    clubTeamId: p.club_id, convId: conv.id, playerId, playerFirstName: p.first_name, pledge: { event: "match", intent, when: "next" }, now,
  });
  if (!stored || !("matchKey" in stored)) return { ok: false, error: "Slib se nezapsal (žádný zápas do týdne, zranění nebo stopka)." };
  const { recordedExcuses } = await import("../events/match-absences");
  const excused = (await recordedExcuses(db, p.team_id, stored.matchKey))?.has(playerId) ?? false;
  return { ok: true, pledge: stored, excused };
}

/**
 * Bude hráč v herní den `day` ještě zraněný? Denní tick trénuje (bez zraněných, `days_remaining > 0`)
 * dřív, než zranění o den zkrátí, takže v den `gameDay + k` je mimo, když `days_remaining >= k`.
 * Přetest 3 (Antonín, koleno na 5 dní): slib tréninku, který se nikdy nevyhodnotí.
 */
async function injuredOn(db: D1Database, playerId: string, gameDay: string, day: string): Promise<boolean> {
  const row = await db.prepare("SELECT MAX(days_remaining) AS days FROM injuries WHERE player_id = ? AND days_remaining > 0")
    .bind(playerId).first<{ days: number | null }>()
    .catch((e) => { logger.warn({ module: M }, `zranění hráče ${playerId}`, e); return null; });
  const k = Math.round((Date.parse(`${day.slice(0, 10)}T12:00:00Z`) - Date.parse(`${gameDay.slice(0, 10)}T12:00:00Z`)) / 86_400_000);
  // Bez zranění nikdy: `?? 0` dělalo v den zápasu (k = 0) ze zdravého hráče zraněného a slib
  // na dnešní zápas se nezapsal nikomu (prod 23.–25. 11.: 19 slibů, Janoušek).
  return row?.days != null && row.days >= k;
}

/** Má hráč stopku na příští zápas? Trénovat smí (tick ho na trénink pouští), hrát ne. */
async function suspended(db: D1Database, playerId: string): Promise<boolean> {
  const row = await db.prepare("SELECT suspended_matches FROM players WHERE id = ?").bind(playerId).first<{ suspended_matches: number | null }>()
    .catch((e) => { logger.warn({ module: M }, `stopka hráče ${playerId}`, e); return null; });
  return (row?.suspended_matches ?? 0) > 0;
}

/** Poslední zprávy trenéra v konverzaci (nejvýš dvě za poslední 3 hodiny před `now`), spojené. */
export async function recentCoachText(db: D1Database, convId: string, now: Date): Promise<string> {
  const rows = await db.prepare(
    `SELECT body FROM messages WHERE conversation_id = ? AND sender_type = 'user'
        AND julianday(sent_at) <= julianday(?) AND julianday(sent_at) >= julianday(?) - 0.125
      ORDER BY julianday(sent_at) DESC LIMIT 2`,
  ).bind(convId, now.toISOString(), now.toISOString()).all<{ body: string | null }>()
    .catch((e) => { logger.warn({ module: M }, `zprávy trenéra v ${convId}`, e); return { results: [] as Array<{ body: string | null }> }; });
  return rows.results.map((r) => r.body ?? "").reverse().join(" ");
}

/**
 * Kabina zápasu už existuje (den před zápasem a v den zápasu): hráč v ní odpoví podle slibu.
 * Omluvenky se berou z poslední odpovědi hráče (`recordedExcuses`), takže „přijdu“ ho do zápasu
 * vrátí a „nemůžu“ ho omluví. Když už odpověděl stejně, nic se nepíše.
 */
async function answerInMatchGroup(
  db: D1Database, o: { teamId: string; playerId: string; name: string; pledge: MatchPledge; now: Date },
): Promise<void> {
  // Ke kolu bývají dvě kabiny: den předem „⚽ vs …“, ráno v den zápasu obecná Kabina. Omluvenky
  // (`recordedExcuses`) berou poslední odpověď hráče napříč oběma, takže i tady: slib jde do kabiny,
  // kde je jeho poslední odpověď, jinak do té s nejnovější zprávou ke kolu (Janoušek, 25. 11.:
  // „přijdu“ z ⚽ vs přebíjelo ranní „zaspal jsem“ v Kabině a slib se nezapsal).
  const last = await db.prepare(
    `SELECT m.conversation_id AS conv_id, json_extract(m.metadata, '$.response') AS response
       FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE c.team_id = ? AND c.type = 'squad_group' AND m.sender_type = 'player' AND m.sender_id = ?
        AND json_extract(m.metadata, '$.calendarId') = ? AND json_extract(m.metadata, '$.response') IS NOT NULL
      ORDER BY julianday(m.sent_at) DESC LIMIT 1`,
  ).bind(o.teamId, o.playerId, o.pledge.matchKey).first<{ conv_id: string; response: string | null }>();
  const wanted = o.pledge.intent === "attend" ? "yes" : "no";
  if (last?.response === wanted) return;
  const conv = last ? { id: last.conv_id } : await db.prepare(
    `SELECT c.id FROM conversations c JOIN messages m ON m.conversation_id = c.id
      WHERE c.team_id = ? AND c.type = 'squad_group' AND json_extract(m.metadata, '$.calendarId') = ?
      ORDER BY julianday(m.sent_at) DESC LIMIT 1`,
  ).bind(o.teamId, o.pledge.matchKey).first<{ id: string }>();
  if (!conv) return;
  // Věta, kterou v téhle kabině ještě nikdo nenapsal, a k trenérovi v tvaru, jakým mu hráč píše.
  const said = await db.prepare(
    "SELECT body FROM messages WHERE conversation_id = ? AND sender_type = 'player' AND TRIM(COALESCE(body, '')) != '' ORDER BY julianday(sent_at), rowid",
  ).bind(conv.id).all<{ body: string }>()
    .catch((e) => { logger.warn({ module: M }, `věty v kabině zápasu ${conv.id}`, e); return null; });
  const address = await loadCoachAddress(db, { playerId: o.playerId, convId: o.pledge.convId });
  const body = pickGroupLine([o.pledge.intent === "attend" ? MATCH_ATTEND_PLEDGE_TEXTS : MATCH_SKIP_PLEDGE_TEXTS],
    (said?.results ?? []).map((r) => r.body), `${o.playerId}|${o.pledge.matchKey}`, address);
  await db.batch([
    db.prepare(
      `INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, metadata, sent_at, read)
       VALUES (?, ?, 'player', ?, ?, ?, ?, ?, 0)`,
    ).bind(crypto.randomUUID(), conv.id, o.playerId, o.name, body,
      JSON.stringify({ type: "attendance", response: wanted, timing: "pledge", calendarId: o.pledge.matchKey }), o.now.toISOString()),
    db.prepare("UPDATE conversations SET unread_count = unread_count + 1, last_message_text = ?, last_message_at = ? WHERE id = ?")
      .bind(`${o.name}: ${body}`.slice(0, 100), o.now.toISOString(), conv.id),
  ]);
}

// ─── Vyhodnocení ────────────────────────────────────────────────────────────

/** Omluvná SMS po porušeném slibu, když model nejede (≥ 8 variant, hráč dostane tu, kterou ještě neposlal). */
export const BROKEN_PLEDGE_SMS: readonly string[] = [
  "Trenére, sorry. Slíbil jsem, že na trénink přijdu, a nepřišel jsem. Příště to fakt dodržím.",
  "Vím, že jsem sliboval trénink. Nevyšlo to, omlouvám se, trenére.",
  "Trenére, posral jsem to, na trénink jsem nedorazil, i když jsem slíbil. Mrzí mě to.",
  "Omlouvám se za ten trénink, trenére. Slíbil jsem a nepřišel jsem, to se nedělá.",
  "Trenére, slovo jsem nedodržel, na tréninku jsem nebyl. Příště budu první na place.",
  "Sorry, trenére. Sliboval jsem, že dorazím, a pak to nedopadlo. Napravím to.",
  "Trenére, vím, že jsem měl být na tréninku. Neklaplo to, omlouvám se.",
  "Nedorazil jsem, i když jsem to sliboval. Trenére, fakt se omlouvám.",
];

interface PledgeRow {
  id: string; first_name: string; last_name: string; nickname: string | null; avatar: string | null;
  team_id: string | null; club_id: string | null; club_user_id: string | null; game_date: string | null;
  pledge: string | null; match_pledge: string | null; absence: string | null;
}

function parsePledge<T>(raw: string | null): T | null {
  if (!raw) return null;
  try { return JSON.parse(raw) as T; } catch (e) {
    logger.warn({ module: M }, "nečitelný slib docházky", e);
    return null;
  }
}

/**
 * Denně (transfer-pressure-tick, 10:00 UTC, po ranním tréninku): porušený slib „přijdu“ zhorší
 * vztah k trenérovi a hráč se omluví (model s fakty, jinak předem napsaná varianta). Spotřebované
 * a prošlé sliby se smažou. Vrací počet porušených.
 */
export async function settleAttendancePledges(db: D1Database, env?: ChatEnv, now: Date = new Date()): Promise<number> {
  const rows = await db.prepare(
    `SELECT p.id, p.first_name, p.last_name, p.nickname, p.avatar, p.team_id,
            COALESCE(t.parent_team_id, t.id) AS club_id, club.user_id AS club_user_id, t.game_date,
            json_extract(p.life_context, '$.trainingPledge') AS pledge,
            json_extract(p.life_context, '$.matchPledge') AS match_pledge,
            json_extract(p.life_context, '$.absence') AS absence
       FROM players p
       LEFT JOIN teams t ON t.id = p.team_id
       LEFT JOIN teams club ON club.id = COALESCE(t.parent_team_id, t.id)
      WHERE json_valid(p.life_context)
        AND (json_extract(p.life_context, '$.trainingPledge') IS NOT NULL OR json_extract(p.life_context, '$.matchPledge') IS NOT NULL)`,
  ).all<PledgeRow>()
    .catch((e) => { logger.warn({ module: M }, "sliby docházky", e); return { results: [] as PledgeRow[] }; });

  let broken = 0;
  for (const r of rows.results) {
    try {
      const day = (r.game_date ?? now.toISOString()).slice(0, 10);
      const t = parsePledge<TrainingPledge>(r.pledge);
      const m = parsePledge<MatchPledge>(r.match_pledge);
      const drop: string[] = [];
      if (t && (t.outcome || t.until < day)) drop.push("'$.trainingPledge'");
      if (m && m.matchDay < day) drop.push("'$.matchPledge'");
      if (t?.outcome === "broken" && r.club_id) {
        broken++;
        await applyCoachRelationDelta(db, {
          playerId: r.id, delta: BROKEN_PLEDGE_RELATION, source: "promise",
          description: "Slíbil, že přijde na trénink, a nepřišel",
          gameDate: day, referenceId: `pledge-${r.id}-${t.outcomeDay ?? day}`,
        }).catch((e) => logger.warn({ module: M }, `vztah po porušeném slibu ${r.id}`, e));
        if (r.club_user_id && r.club_user_id !== "ai") await sendApology(db, env, r, t);
      }
      if (drop.length > 0) {
        await db.prepare(`UPDATE players SET life_context = json_remove(life_context, ${drop.join(", ")}) WHERE id = ?`).bind(r.id).run();
      }
    } catch (e) {
      logger.warn({ module: M }, `vyhodnocení slibu docházky ${r.id}`, e);
    }
  }
  return broken;
}

async function sendApology(db: D1Database, env: ChatEnv | undefined, r: PledgeRow, t: TrainingPledge): Promise<void> {
  const absence = parsePledge<{ reason?: string; category?: string }>(r.absence);
  const reason = absence?.category === "training" && absence.reason ? ` Proč jsi nepřišel: ${absence.reason}.` : "";
  const { sendEventSms } = await import("./event-sms");
  await sendEventSms(db, env, {
    clubTeamId: r.club_id!,
    player: { id: r.id, firstName: r.first_name, lastName: r.last_name, nickname: r.nickname, avatar: r.avatar },
    instruction: `Trenérovi jsi slíbil, že přijdeš na trénink ${dayPhrase(t.outcomeDay ?? t.from)}, a nepřišel jsi.${reason} `
      + "Omluv se mu podle své povahy (upřímně, nebo s výmluvou), nic dalšího neslibuj naprázdno.",
    fallback: BROKEN_PLEDGE_SMS,
    seed: `pledge|${r.id}|${t.outcomeDay ?? t.from}`,
    scenarioId: "attendance_pledge_broken",
    metadata: { type: "attendance_pledge", outcome: "broken" },
  }).catch((e) => logger.warn({ module: M }, `omluva za trénink ${r.id}`, e));
}
