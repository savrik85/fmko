/**
 * Texty rubriky „Zpravodaj zjistil“ (scout-investigation.ts): pokyny pro model, kontrola toho, co napsal,
 * a šablony pro případ, že model nejede. Jen fakta z dat, nic o nabídkách: o těch redakce nic neví.
 */

import { LINE_FORMS, joinCs } from "../analysis/squad-analysis-text";
import type { Slot } from "../engine/roles";
import { createRng } from "../generators/rng";
import { seedFromString } from "../lib/seed";
import { fillSighting } from "../scouting/scout-sighting-texts";
import { DATA_BLOCK_RULE, dataBlock } from "./post-match-context";
import type { ScoutStory, Visitor } from "./scout-leads";

export interface InvestigationFacts {
  story: ScoutStory;
  age: number;
  /** Góly hráče v téhle sezóně. */
  goals: number;
}

export interface Article { headline: string; text: string }

const POSITIONS = Object.keys(LINE_FORMS).length;
const line = (position: string) => LINE_FORMS[position as Slot];

/** „7 gólů“ */
const goalCount = (n: number) => `${n} ${n === 1 ? "gól" : n < 5 ? "góly" : "gólů"}`;

/** Koho klub skautovi zadal hledat: „obránce nebo záložníka“. Bez zadaného postu, u všech postů a když hráč hraje jinde `null`. */
function wantedPosts(visitor: Visitor, position: string): string | null {
  if (!visitor.wanted.includes(position)) return null;
  const posts = visitor.wanted.flatMap((p) => (line(p) ? [line(p).playerAcc] : []));
  if (posts.length === 0 || posts.length >= POSITIONS) return null;
  return posts.length === 1 ? posts[0] : `${posts.slice(0, -1).join(", ")} nebo ${posts.at(-1)}`;
}

// ── Šablony ──────────────────────────────────────────────────────────────────

const HEADLINES = {
  one: [
    "{name} je v hledáčku",
    "Kdo to stál u plotu? Víme to",
    "{name} má pozorovatele a redakce ví, kdo ho poslal",
    "Cizí {scout} s blokem se u nás neschová",
    "Pozor na plot, dívá se přes něj cizí {scout}",
  ],
  more: [
    "{name} je v hledáčku hned několika klubů",
    "U plotu je plno a může za to {name}",
    "Skauti si podávají dveře. Důvod: {name}",
    "Za kým se sem jezdí? Zpravodaj to ví",
  ],
};

const OPENINGS = {
  one: [
    "{name} z klubu {home} má pozorovatele. Zpravodaj zjistil, že se na něj přijel{sa} podívat {scout} klubu {club}.",
    "Kdo to stál u plotu s blokem? Redakce si na to posvítila. Byl{sa} to {scout} klubu {club} a nejvíc {him} zajímal jeden hráč klubu {home}: {name}.",
    "V klubu {home} to možná ještě nevědí, v redakci už ano. {Scout} klubu {club} si tam přijel{sa} prohlédnout jediného hráče, {name} se jmenuje.",
    "Cizí blok se u nás neschová. {Scout} klubu {club} se byl{sa} podívat v klubu {home} a my víme i na koho: {name}.",
  ],
  more: [
    "Do klubu {home} se v posledních týdnech jezdí jak na pouť a pokaždé kvůli jednomu hráči. {name} se jmenuje a byli se na něj podívat skauti klubů {clubs}.",
    "{name} z klubu {home} nemá o pozornost nouzi. Zpravodaj zjistil, že se na něj v posledních týdnech byli podívat skauti klubů {clubs}.",
    "U plotu klubu {home} začíná být těsno. Skauti klubů {clubs} si tam přijeli prohlédnout stejného hráče: {name}.",
  ],
};

const PROFILES = {
  goals: [
    "Proč zrovna on? Je mu {age} let, hraje {where} a v téhle sezóně dal {goals}.",
    "Blok nejspíš zaplnil{sa} rychle: {post}, {age} let a {goals} v téhle sezóně.",
    "Pro ty, kdo na fotbal nechodí: {post}, {age} let, v téhle sezóně {goals}.",
  ],
  plain: [
    "Je mu {age} let a hraje {where}.",
    "Pro ty, kdo na fotbal nechodí: {post}, {age} let.",
  ],
};

const REASONS = {
  targeted: [
    "Náhoda to nebyla, klub {club} {scoutAcc} poslal přímo za ním.",
    "Klub {club} přitom {scoutAcc} neposlal na výlet. V zadání stálo jediné jméno, a to jeho.",
  ],
  wanted: [
    "Náhoda to nebyla, klub {club} zrovna shání {wanted}.",
    "Klub {club} přitom {scoutAcc} neposlal jen tak na výlet, hledá {wanted}.",
  ],
};

const CLOSINGS = {
  one: [
    "Co si {scout} do bloku napsal{sa}, to se zatím zjistit nepodařilo.",
    "Jestli z toho něco bude, to zatím nikdo neříká. Redakce se bude dívat dál.",
    "V klubu {home} by si měli pohlídat plot.",
  ],
  more: [
    "Jestli o sobě ty kluby věděly, to netušíme. Od dneška vědí.",
    "Kdo z nich to myslí vážně, to se teprve ukáže.",
    "V klubu {home} by si měli pohlídat plot.",
  ],
};

/** Plot a blok jsou vtip na jedno použití, v titulku a zprávě padne každý nejvýš jednou. */
const MOTIFS = ["plot", "blok"];

/** Článek bez modelu; stejný `seed` dá stejný text. */
export function investigationTemplate(f: InvestigationFacts, seed: string): Article {
  const rng = createRng(seedFromString(seed));
  const { player, club, visitors } = f.story;
  const count = visitors.length > 1 ? "more" : "one";
  // Klub, který poslal skauta přímo za hráčem, je lepší zpráva než klub, který shání jeho post.
  const reasoned = visitors.find((v) => v.targeted) ?? visitors.find((v) => wantedPosts(v, player.position) !== null);
  const post = line(player.position);
  const u21 = player.isU21 ? " týmu U21" : "";
  const fill = (text: string, visitor: Visitor) => fillSighting(
    text.replaceAll("{home}", club.name).replaceAll("{clubs}", joinCs(visitors.map((v) => v.name)))
      .replaceAll("{age}", String(f.age)).replaceAll("{goals}", goalCount(f.goals))
      .replaceAll("{post}", `${post?.playerNom ?? "hráč"}${u21}`).replaceAll("{where}", `${post?.where ?? "v poli"}${u21}`)
      .replaceAll("{wanted}", wantedPosts(visitor, player.position) ?? "posily"),
    { name: player.name, club: visitor.name, scoutGender: visitor.scoutGender },
  );
  let used = "";
  const pick = (pool: readonly string[], visitor = visitors[0]) => {
    const fresh = pool.filter((text) => !MOTIFS.some((m) => used.includes(m) && text.toLowerCase().includes(m)));
    const text = rng.pick(fresh);
    used += text.toLowerCase();
    return fill(text, visitor);
  };
  const headline = pick(HEADLINES[count]);
  const text = [
    pick(OPENINGS[count]),
    // Rychle zaplněný blok patří jednomu skautovi.
    pick(f.goals === 0 ? PROFILES.plain : PROFILES.goals.filter((t) => count === "one" || !t.includes("{sa}"))),
    ...(reasoned ? [pick(REASONS[reasoned.targeted ? "targeted" : "wanted"], reasoned)] : []),
    pick(CLOSINGS[count]),
  ].join(" ");
  return { headline, text };
}

// ── Model ────────────────────────────────────────────────────────────────────

/** Pokyny pro model. `voice` je blok o tom, který redaktor píše (journalists.ts). */
export function investigationPrompt(f: InvestigationFacts, voice: string): string {
  const { player, club, visitors } = f.story;
  const visits = visitors.map((v) => {
    const posts = wantedPosts(v, player.position);
    const why = v.targeted ? " (klub poslal skauta přímo za ním)" : posts ? ` (klub shání ${posts})` : "";
    return `- ${v.scoutGender === "f" ? "skautka" : "skaut"} klubu ${v.name}${why}`;
  });
  return [
    voice,
    "Napiš krátkou zprávu do rubriky Zpravodaj zjistil. Redakce vypátrala, za kterým hráčem jezdí cizí skauti a kdo je poslal.",
    dataBlock("fakta", [
      `Hráč: ${player.name}, ${line(player.position)?.playerNom ?? "hráč"}, ${f.age} let`,
      `Hraje za klub: ${club.name}${player.isU21 ? " (tým U21)" : ""}`,
      ...(f.goals > 0 ? [`V téhle sezóně dal: ${goalCount(f.goals)}`] : []),
      "V posledních týdnech se na něj byli podívat:",
      ...visits,
    ].join("\n"), 900),
    DATA_BLOCK_RULE,
    "Piš jen to, co je ve faktech. Nevymýšlej si zápasy, výsledky, další hráče, vlastnosti hráče ani to, co si skaut myslí.",
    "O nabídce, přestupu, penězích a smlouvě redakce nic neví. Nepiš o nich.",
    "Nikoho necituj a nepoužívej uvozovky. Neprozrazuj, od koho to redakce má.",
    "3 až 5 vět, vesnicky a s lehkým humorem, jako když se to vypráví u plotu. Každé číslo jen z faktů.",
    "Uveď jméno hráče, jeho klub i každý klub, který skauta poslal. Jména hráčů a klubů piš i v titulku jen v 1. pádě: „klub X“, „hráč, X se jmenuje“.",
    "Nepiš „kluk“, piš „hráč“. Nepoužívej dlouhou pomlčku.",
    "Vrať POUZE JSON: {\"headline\": \"titulek do 80 znaků\", \"text\": \"zpráva\"}",
  ].join("\n");
}

const OFFER = /nabíd|nabíz|smlouv|přestoup|přestup|(?<!\p{L})Kč(?!\p{L})|korun|peněz|peníz/iu;
const BOY = /(?<!\p{L})klu(?:k|ci|ka|kovi|kem|ků|kům|ky)(?!\p{L})/iu;

/** Je v textu příjmení v jiném než 1. pádě („Pokorného“, „Sedláčka“)? Modely jména hráčů komolí. */
export function declinesName(text: string, name: string): boolean {
  const surname = name.split(" ").at(-1) ?? name;
  const stems = [surname.replace(/[aáeéěiíoóuúůyý]$/iu, ""), surname.replace(/e([kc])$/u, "$1")];
  return (text.match(/\p{L}+/gu) ?? []).some((word) => word !== surname && stems.some((stem) => word.startsWith(stem)));
}

/** Proč článek nejde vydat, nebo null. */
export function investigationProblem({ headline, text }: Article, f: InvestigationFacts): string | null {
  const { player, club, visitors } = f.story;
  const all = `${headline} ${text}`;
  if (headline.length < 8 || headline.length > 120) return "délka titulku";
  if (text.length < 90 || text.length > 1000) return "délka zprávy";
  const missing = [player.name, club.name, ...visitors.map((v) => v.name)].find((name) => !text.includes(name));
  if (missing) return `chybí ${missing}`;
  if (declinesName(all, player.name)) return "skloňuje jméno hráče";
  if (OFFER.test(all)) return "píše o nabídce nebo penězích";
  if (/[„“"»«]/.test(all)) return "cituje";
  if (BOY.test(all)) return "říká hráči kluk";
  const known = new Set(`${f.age} ${f.goals} 21 ${player.name} ${club.name} ${visitors.map((v) => v.name).join(" ")}`.match(/\d+/g));
  const invented = (all.match(/\d+/g) ?? []).find((n) => !known.has(n));
  return invented ? `číslo ${invented} není ve faktech` : null;
}
