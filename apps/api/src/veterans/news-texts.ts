/**
 * Texty o Lize veteránů do Zpravodaje: po kole článek pro každou ligu (píše model, šablona je záloha),
 * na konci jeden společný článek. Jen fakta ze zápasu. Jména výběrů, lig, klubů a hráčů zůstávají v 1. pádě a před
 * jménem výběru stojí slovo „výběr“: „Strakoničtí dudáci“ by jinak chtěli sloveso v množném čísle.
 */

import { createRng } from "../generators/rng";
import { money } from "../golden-carp/store";
import { seedFromString } from "../lib/seed";
import { DATA_BLOCK_RULE, dataBlock } from "../news/post-match-context";
import { declinesName, type Article } from "../news/scout-investigation-texts";
import { CUP_TITLE } from "./store";

export interface Scorer { name: string; club: string; goals: number }

export interface RoundFacts {
  squad: string;
  opponent: string;
  /** Liga, za kterou soupeř hraje. */
  opponentLeague: string;
  ours: number;
  theirs: number;
  round: number;
  rounds: number;
  /** Naši střelci. */
  scorers: Scorer[];
  /** Náš nejlepší hráč zápasu. null = zápas se kontumoval. */
  best: { name: string; club: string } | null;
  place: number;
  size: number;
  /** Příští zápas výběru. null = už žádný nemá. */
  next: { opponent: string; when: string } | null;
}

const HEADLINES = {
  won: [
    "Výběr {squad} vyhrál {score}",
    "Veteráni na to pořád mají, výběr {squad} bere tři body",
    "Zkušenost zabrala, výběr {squad} vyhrál {score}",
    "Tři body pro výběr {squad}",
    "Výběr {squad} slaví výhru {score}",
  ],
  drawn: [
    "Výběr {squad} remizoval {score}",
    "Bod pro výběr {squad}",
    "Veteráni se rozešli smírně, výběr {squad} hrál {score}",
    "{score}, výběr {squad} si dělí body",
  ],
  lost: [
    "Výběr {squad} prohrál {score}",
    "Tentokrát to nevyšlo, výběr {squad} odjel bez bodů",
    "Zkušenost nestačila, výběr {squad} prohrál {score}",
    "Výběr {squad} padl {score}",
  ],
};

const FORFEIT_HEADLINES = {
  won: "Výběr {squad} bere tři body kontumačně",
  drawn: "Výběr {squad} nenastoupil, soupeř taky ne",
  lost: "Výběr {squad} prohrál kontumačně",
};

const OPENINGS = {
  won: [
    "{InRound} Ligy veteránů vyhrál náš výběr {squad} {score}. Na druhé straně stál výběr {opponent} ({opponentLeague}).",
    "Náš výběr {squad} má za sebou povedený zápas. Soupeřem byl výběr {opponent} ({opponentLeague}) a skončilo to {score}.",
    "Hráči po třicítce ukázali, že běhat ještě umí. Náš výběr {squad} vyhrál {score}, soupeřem byl výběr {opponent} ({opponentLeague}).",
  ],
  drawn: [
    "{InRound} Ligy veteránů remizoval náš výběr {squad} {score}. Na druhé straně stál výběr {opponent} ({opponentLeague}).",
    "Vítěze tenhle zápas neměl. Náš výběr {squad} a výběr {opponent} ({opponentLeague}) hrály {score}.",
    "Body se dělily. Náš výběr {squad} hrál {score}, soupeřem byl výběr {opponent} ({opponentLeague}).",
  ],
  lost: [
    "{InRound} Ligy veteránů prohrál náš výběr {squad} {score}. Na druhé straně stál výběr {opponent} ({opponentLeague}).",
    "Zápas se nepovedl. Náš výběr {squad} hrál {score}, soupeřem byl výběr {opponent} ({opponentLeague}).",
    "Tentokrát byl lepší soupeř. Náš výběr {squad} prohrál {score}, na druhé straně stál výběr {opponent} ({opponentLeague}).",
  ],
};
const FORFEIT = {
  won: "Náš výběr {squad} vyhrál {inRound} Ligy veteránů {score} kontumačně. Výběr {opponent} ({opponentLeague}) nedal dohromady dost hráčů.",
  drawn: "{InRound} Ligy veteránů se nehrálo. Náš výběr {squad} ani výběr {opponent} ({opponentLeague}) nedaly dohromady dost hráčů, zápas se kontumoval {score}.",
  lost: "Náš výběr {squad} prohrál {inRound} Ligy veteránů {score} kontumačně. Nedal dohromady dost hráčů, soupeřem byl výběr {opponent} ({opponentLeague}).",
};
const BEST = [
  "Z našich se nejvíc líbil {name} z klubu {club}.",
  "Nejlepší výkon předvedl {name} z klubu {club}.",
  "Kdo z výběru zahrál nejlíp? {name} z klubu {club}.",
];
const TABLE = [
  "V tabulce to teď dělá {place}. místo {outOf}.",
  "V tabulce z toho je {place}. místo {outOf}.",
];
const NEXT = [
  "Příští soupeř je výběr {opponent}, hraje se {when}",
  "Dál se hraje {when} a čeká výběr {opponent}.",
];
const LAST = ["Byl to poslední zápas výběru v letošním ročníku.", "Tím má výběr letos odehráno, tohle byl jeho poslední zápas."];

const COUNTS = ["", "", "dva góly", "tři góly", "čtyři góly", "pět gólů"];
/** „ve 2. kole“, ale „v 5. kole“; „ze 4“, ale „z 5“. */
const inRound = (n: number) => `${n >= 2 && n <= 4 ? "ve" : "v"} ${n}. kole`;
const outOf = (n: number) => `${[5, 8, 9].includes(n) ? "z" : "ze"} ${n}`;
const resultOf = (f: RoundFacts) => (f.ours > f.theirs ? "won" : f.ours < f.theirs ? "lost" : "drawn");
const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key]));

const goalCount = (n: number) => (n === 1 ? "gól" : COUNTS[n] ?? `${n} gólů`);

/** Věta o střelcích. „Všechny góly“ jen když je dal opravdu jeden hráč, část mohla být vlastní gól soupeře. */
function scorersLine({ scorers, ours }: RoundFacts): string {
  if (!scorers.length) return "";
  const [first] = scorers;
  if (scorers.length === 1) {
    const who = `${first.name} z klubu ${first.club}`;
    if (first.goals === ours) return `${ours === 1 ? "Jediný gól" : ours === 2 ? "Oba góly" : ours < 5 ? `Všechny ${goalCount(ours)}` : `Všech ${goalCount(ours)}`} výběru dal ${who}.`;
    return `Mezi střelce se zapsal ${who}${first.goals > 1 ? `, dal ${goalCount(first.goals)}` : ""}.`;
  }
  const who = scorers.map((s) => `${s.name} z klubu ${s.club}${s.goals > 1 ? ` (${goalCount(s.goals)})` : ""}`);
  return `Góly dali ${who.slice(0, -1).join(", ")} a ${who[who.length - 1]}.`;
}

export function roundTemplate(f: RoundFacts, seed: string): Article {
  const rng = createRng(seedFromString(seed));
  const result = resultOf(f);
  const when = inRound(f.round);
  const values = {
    squad: f.squad, opponent: f.opponent, opponentLeague: f.opponentLeague, score: `${f.ours}:${f.theirs}`, place: f.place, outOf: outOf(f.size),
    inRound: when, InRound: when[0].toUpperCase() + when.slice(1),
  };
  const parts = [
    fill(f.best ? rng.pick(OPENINGS[result]) : FORFEIT[result], values),
    scorersLine(f),
    f.best && !(f.scorers.length === 1 && f.scorers[0].name === f.best.name) ? fill(rng.pick(BEST), f.best) : "",
    fill(rng.pick(TABLE), values),
    f.next ? fill(rng.pick(NEXT), f.next) : rng.pick(LAST),
  ];
  return { headline: fill(f.best ? rng.pick(HEADLINES[result]) : FORFEIT_HEADLINES[result], values), text: parts.filter(Boolean).join(" ") };
}

export function roundPrompt(f: RoundFacts, voice: string): string {
  const result = { won: "vyhrál", drawn: "remizoval", lost: "prohrál" }[resultOf(f)];
  return [
    voice,
    `Napiš krátký článek o zápase výběru naší ligy. ${CUP_TITLE} je soutěž, ve které proti sobě hrají výběry lig složené z hráčů od 33 let.`,
    dataBlock("fakta", [
      `Náš výběr: ${f.squad}`,
      `Soupeř: výběr ${f.opponent}, jeho hráči hrají ligu ${f.opponentLeague}`,
      `Náš výběr ${result} ${f.ours}:${f.theirs}`,
      ...(f.scorers.length ? ["Góly našeho výběru:", ...f.scorers.map((s) => `- ${s.name}, klub ${s.club}${s.goals > 1 ? `, ${goalCount(s.goals)}` : ""}`)] : []),
      ...(f.best ? [`Náš nejlepší hráč zápasu: ${f.best.name}, klub ${f.best.club}`] : []),
      `V tabulce, kterou má ${CUP_TITLE}, po ${f.round}. kole: ${f.place}. místo ${outOf(f.size)} výběrů`,
      f.next ? `Příště: výběr ${f.next.opponent}, ${f.next.when}` : "Byl to poslední zápas výběru v ročníku",
    ].join("\n"), 1200),
    DATA_BLOCK_RULE,
    "Piš jen to, co je ve faktech. Nevymýšlej si průběh zápasu, minuty, diváky, počasí, další hráče ani to, co kdo řekl.",
    "Nikoho necituj a nepoužívej uvozovky. Každé číslo jen z faktů, výsledek vždycky ve tvaru náš výběr : soupeř.",
    "4 až 6 vět, vesnicky a s lehkým humorem o tom, že hrají hráči po třicítce. Hráčům se nevysmívej.",
    "Uveď výsledek, soupeře a všechny střelce i s klubem. Jména výběrů, soutěží, klubů a hráčů piš jen v 1. pádě: „výběr X“, „soutěž X“, „klub X“, „gól dal X“.",
    "Před jménem výběru nech vždycky slovo „výběr“ a sloveso v jednotném čísle: „výběr X vyhrál“.",
    "Nepiš „kluk“, piš „hráč“. Nepoužívej dlouhou pomlčku.",
    "Vrať POUZE JSON: {\"headline\": \"titulek do 80 znaků\", \"text\": \"článek\"}",
  ].join("\n");
}

const BOY = /(?<!\p{L})klu(?:k|ci|ka|kovi|kem|ků|kům|ky)(?!\p{L})/iu;

/** Proč článek od modelu nejde vydat, nebo null. */
export function roundProblem({ headline, text }: Article, f: RoundFacts): string | null {
  const all = `${headline} ${text}`;
  if (headline.length < 8 || headline.length > 120) return "délka titulku";
  if (text.length < 90 || text.length > 1200) return "délka článku";
  const missing = [f.squad, f.opponent, `${f.ours}:${f.theirs}`, ...f.scorers.flatMap((s) => [s.name, s.club])].find((part) => !text.includes(part));
  if (missing) return `chybí ${missing}`;
  const inflected = [...f.scorers, ...(f.best ? [f.best] : [])].find((p) => declinesName(all, p.name));
  if (inflected) return `skloňuje jméno ${inflected.name}`;
  if (/[„“"»«]/.test(all)) return "cituje";
  if (/[–—]/.test(all)) return "dlouhá pomlčka";
  if (BOY.test(all)) return "říká hráči kluk";
  const known = new Set(JSON.stringify(f).match(/\d+/g));
  for (const n of ["33", "3"]) known.add(n);
  const invented = (all.match(/\d+/g) ?? []).find((n) => !known.has(n));
  return invented ? `číslo ${invented} není ve faktech` : null;
}

export interface NamedSquad { name: string; league: string }
export interface GroupResult { group: number; winner: NamedSquad; runnerUp: NamedSquad | null; prize: number; runnerUpPrize: number }

const withLeague = (s: NamedSquad) => `${s.name} (${s.league})`;

/** Závěrečný článek, stejný pro všechny ligy. */
export function finalStory(groups: readonly GroupResult[], scorer: (Scorer & { squad: string }) | null): Article {
  const lines = groups.map((g) => {
    const which = groups.length > 1 ? `${g.group}. skupinu` : "Soutěž";
    return `${which} vyhrál výběr ${withLeague(g.winner)} a jeho kluby si rozdělí ${money(g.prize)}.${g.runnerUp ? ` Druhý skončil výběr ${withLeague(g.runnerUp)}, na něj zbylo ${money(g.runnerUpPrize)}.` : ""}`;
  });
  return {
    headline: groups.length > 1 ? `${CUP_TITLE} zná vítěze skupin` : `${CUP_TITLE} má vítěze, výběr ${groups[0]?.winner.name ?? ""}`,
    text: [
      "Hráči od 33 let mají letos odehráno.",
      ...lines,
      scorer ? `Nejlepším střelcem je ${scorer.name} z klubu ${scorer.club}, za výběr ${scorer.squad} dal ${scorer.goals} ${scorer.goals === 1 ? "gól" : scorer.goals < 5 ? "góly" : "gólů"}.` : "",
      "Odměna se dělí podle startů, víc dostanou kluby, jejichž hráči nastoupili víckrát.",
    ].filter(Boolean).join("\n"),
  };
}
