/**
 * Texty k prosbě o příspěvek: zpráva trenéra a odpovědi majitele firmy.
 * Značky: {castka}, {ucel} (4. pád: „na {ucel}"), {termin} a {kdy} (datum d. m.).
 */
import { createRng } from "../generators/rng";
import { seedFromString } from "../lib/seed";
import type { OwnerPersonality } from "./owners";
import { PURPOSE_LABELS, type RequestPurpose, type RequestRefusal } from "./requests";

export interface RequestTextVars {
  castka?: number;
  ucel?: RequestPurpose;
  /** Herní den YYYY-MM-DD. */
  termin?: string;
  kdy?: string;
}

function kc(n: number): string {
  return `${Math.round(n).toLocaleString("cs-CZ")} Kč`;
}

function dayMonth(day: string): string {
  const [, m, d] = day.slice(0, 10).split("-").map(Number);
  return `${d}. ${m}.`;
}

function fill(t: string, v: RequestTextVars): string {
  return t
    .replaceAll("{castka}", v.castka !== undefined ? kc(v.castka) : "")
    .replaceAll("{ucel}", v.ucel ? PURPOSE_LABELS[v.ucel] : "")
    .replaceAll("{termin}", v.termin ? dayMonth(v.termin) : "")
    .replaceAll("{kdy}", v.kdy ? dayMonth(v.kdy) : "");
}

function pick(pool: readonly string[], vars: RequestTextVars, seedKey: string): string {
  return fill(createRng(seedFromString(seedKey)).pick([...pool]), vars);
}

const GRANTED: Record<OwnerPersonality, readonly string[]> = {
  fan: [
    "Na {ucel}? To se nemusíte ptát dvakrát. {castka} vám pošlu ještě dnes. Ať je to vidět na hřišti!",
    "Beru. {castka} máte na účtu, ať z toho něco je. Fandím vám!",
    "Jasně že jo! {castka} na {ucel} letí na váš účet. A ať se hraje!",
    "Ani jsem nedočetl zprávu a už posílám {castka}. Hodně štěstí!",
    "Na {ucel}? To je peněz dobře utracených. {castka} je vaše.",
  ],
  patriot: [
    "Pro náš klub rád. {castka} na {ucel} vám posílám, ať se u nás něco hne.",
    "Když je to pro kluky od nás, tak ano. {castka} máte na účtu.",
    "U nás se klub nenechá na holičkách. {castka} na {ucel} máte mít.",
    "Dědeček ten klub zakládal, tak co bych váhal. {castka} posílám.",
    "Rád. {castka} je na cestě a děti od nás ať z toho taky něco mají.",
  ],
  businessman: [
    "Dobře, {castka} na {ucel} dám. Počítám, že to bude vidět ve výsledcích.",
    "Rozumná investice. {castka} vám převedu.",
    "Schvaluji. {castka} na {ucel}, účetní to dnes odešle.",
    "Důvod chápu, částka je přijatelná. {castka} vám převedu.",
    "Domluveno, {castka}. Očekávám, že mi pak ukážete, co se pořídilo.",
  ],
  cautious: [
    "Tak dobře. {castka} vám pošlu. Ale žádné vyhazování peněz, ano?",
    "Po zvážení ano. {castka} máte na účtu. Doufám, že to použijete rozumně.",
    "Dlouho jsem nad tím seděl, ale dobře. {castka} na {ucel} vám pošlu.",
    "Věřím vám. {castka} odesílám a prosím, schovejte si účtenky.",
    "Souhlasím. {castka} na {ucel} je částka, kterou unesu.",
  ],
};

const PARTIAL: Record<OwnerPersonality, readonly string[]> = {
  fan: [
    "Tolik teď nemám, ale {castka} na {ucel} vám pošlu. Víc to letos nejde.",
    "Celé ne, ale {castka} dám. Ať to na hřišti stojí za to!",
    "Rozbil jsem prasátko a je v něm {castka}. Berte!",
    "Kdybych měl víc, dám víc. Teď je to {castka} na {ucel}.",
  ],
  patriot: [
    "Všechno ne, ale {castka} pro klub dám. Víc teď opravdu nemůžu.",
    "Pomůžu, jak můžu: {castka} na {ucel}. Na víc to teď není.",
    "Dám {castka}. Není to celé, ale je to od srdce.",
    "Na všechno nemám, i střecha potřebuje opravit. {castka} ale dám.",
  ],
  businessman: [
    "Tolik ne. Můžu dát {castka}, víc mi to teď nedává smysl.",
    "Za tu částku ne, ale {castka} na {ucel} převedu.",
    "Částku krátím na {castka}. Zbytek si obhajte u někoho dalšího.",
    "Na {ucel} uvolním {castka}. To je pro letošek moje maximum.",
  ],
  cautious: [
    "To je na mě moc. {castka} vám dát můžu, víc ne.",
    "Opatrně. Pošlu {castka}, zbytek budete muset sehnat jinde.",
    "Pošlu {castka} a zbytek si nechám jako rezervu. Snad to pomůže.",
    "Celou částku ne, z toho bych nespal. {castka} ale dám.",
  ],
};

const REFUSED: Record<RequestRefusal, readonly string[]> = {
  broken: [
    "Minule jste peníze utratil za něco jiného, než jste slíbil. Letos ode mě nedostanete nic.",
    "Po tom, co se stalo s mými penězi minule? Letos už ne.",
    "Pamatuju si, jak dopadly minulé peníze. Podruhé tu chybu neudělám.",
    "Jednou jsem vám věřil a stačilo mi to. Letos nic.",
  ],
  too_soon: [
    "Zase vy? Psal jste mi před pár dny. Dejte mi pokoj.",
    "Pane trenére, nejsem bankomat. Ozvěte se až za nějaký čas.",
    "Ještě jsem nestihl zapomenout na minulou zprávu. Teď opravdu ne.",
    "Nechte mě chvíli vydechnout. Před pár dny jsme to řešili.",
  ],
  dislike: [
    "Promiňte, ale s vaším klubem si teď nerozumíme. Peníze nedám.",
    "Na to naše vztahy nejsou. Nejdřív se ukažte a pak se uvidí.",
    "Upřímně? Teď se mi do toho nechce. Mezi námi to skřípe.",
    "Peníze dávám tam, kde mám dobrý pocit. U vás ho teď nemám.",
  ],
  stranger: [
    "Nejsem váš sponzor a moc se neznáme. Na to je ještě brzo.",
    "Proč zrovna já? Nemáme spolu ani smlouvu. Zkuste to u svého sponzora.",
    "Nejdřív bychom se měli poznat. Peníze cizím klubům neposílám.",
    "Omlouvám se, ale sponzoruju jen ty, se kterými mám smlouvu.",
  ],
  exhausted: [
    "Poslední dobou jsem vám dal dost. Zkuste to po {kdy} a uvidíme.",
    "Teď už ne, toho bylo poslední dobou hodně. Ozvěte se po {kdy}, pak se uvidí.",
    "Kasička na fotbal je prázdná. Po {kdy} se podívám, jestli v ní něco přibylo.",
    "Do {kdy} už nic nedám, poslední dobou toho bylo dost.",
  ],
};

/** Vyčerpáno, ale bez daru v okně (firma má na klub jen drobné): není kdy „zkusit znovu". */
const EXHAUSTED_NO_DATE: readonly string[] = [
  "Na tohle teď peníze nemám. Zkuste to jindy.",
  "Víc než drobné vám teď dát nemůžu, promiňte.",
  "Rád bych, ale firma teď sama obrací každou korunu.",
  "Teď opravdu ne. Není z čeho.",
];

/** Připomínka lhůty k odpovědi, když peníze přijdou. */
const DEADLINE_NOTE = " Do {termin} chci vidět, že jste je utratil tak, jak říkáte.";

export function requestReplyText(
  kind: "granted" | "partial" | "refused", personality: OwnerPersonality, vars: RequestTextVars,
  refusal: RequestRefusal | null, seedKey: string,
): string {
  if (kind === "refused") {
    if (refusal === "exhausted" && !vars.kdy) return pick(EXHAUSTED_NO_DATE, vars, seedKey);
    return pick(REFUSED[refusal ?? "dislike"], vars, seedKey);
  }
  const pool = kind === "granted" ? GRANTED[personality] : PARTIAL[personality];
  return pick(pool, vars, seedKey) + fill(DEADLINE_NOTE, vars);
}

const KEPT: readonly string[] = [
  "Vidím, že peníze šly na {ucel}. Tak to má být, díky.",
  "Slovo platí, peníze šly na {ucel}. Na vás je spoleh.",
  "Prošel jsem si to a sedí to. Peníze šly na {ucel}, jak jste řekl.",
  "Na {ucel}, přesně podle dohody. Děkuji, takhle rád pomáhám.",
  "Řekl jste na {ucel} a taky to tak je. To se dneska nevidí.",
];

const BROKEN: readonly string[] = [
  "Dal jsem vám {castka} na {ucel} a nevidím z toho nic. Tohle si zapamatuju, letos už ode mě nic nečekejte.",
  "Peníze na {ucel} jste utratil jinde. Tak to se nedělá. Letos už na mě nepočítejte.",
  "Ptal jsem se, kam šlo těch {castka}. Na {ucel} to nebylo. Letos u mě končíte.",
  "Mělo to jít na {ucel} a nešlo. Další peníze ode mě letos neuvidíte.",
];

export function requestCheckText(kept: boolean, vars: RequestTextVars, seedKey: string): string {
  return pick(kept ? KEPT : BROKEN, vars, seedKey);
}

export type AskKind = "purpose" | "amount" | "both" | "tiny";

const ASK: Record<AskKind, readonly string[]> = {
  purpose: [
    "A na co by to bylo? Na trenéra, přestup, vybavení, stadion, nebo mládež?",
    "Na co to potřebujete? Trenér, přestup, vybavení, stadion, nebo mládež?",
    "Nejdřív mi řekněte, co z toho bude. Trenér, přestup, vybavení, stadion, nebo mládež?",
    "Peníze na co? Na trenéra, přestup, vybavení, stadion, nebo mládež?",
  ],
  amount: [
    "Na {ucel}, rozumím. A kolik byste potřeboval?",
    "Dobře, na {ucel}. O jakou částku jde?",
    "Na {ucel}, to zní rozumně. Kolik to má stát?",
    "Rozumím, na {ucel}. Řekněte mi číslo.",
  ],
  both: [
    "Kolik a na co by to bylo? Trenér, přestup, vybavení, stadion, nebo mládež?",
    "Povídejte. Kolik potřebujete a na co?",
    "Klidně, ale potřebuji vědět víc. Kolik a na co: trenér, přestup, vybavení, stadion, nebo mládež?",
    "To je trochu málo informací. Jaká částka a na co? Trenér, přestup, vybavení, stadion, nebo mládež?",
  ],
  tiny: [
    "Kvůli pár stovkám mi nepište. Kolik opravdu potřebujete?",
    "To je tak málo, že to nestojí za řeč. Kolik doopravdy?",
    "To dáte dohromady i z vratných lahví. Kolik potřebujete doopravdy?",
    "Za tohle ani nenastartuju auto. O kolik vám jde?",
  ],
};

/** Majitel se doptává na chybějící částku nebo účel. Nic nestojí. */
export function askText(kind: AskKind, purpose: RequestPurpose | null, seedKey: string): string {
  return pick(ASK[kind], { ucel: purpose ?? undefined }, seedKey);
}

const SMALL_TALK: readonly string[] = [
  "Rád vás slyším. Kdybyste něco potřeboval, napište kolik a na co.",
  "Díky za zprávu. Jestli jde o peníze, napište mi kolik a na co.",
  "Dobrý den i vám. Když budete něco chtít, napište rovnou kolik a na co.",
  "Děkuji, že jste se ozval. Kdyby šlo o příspěvek, stačí částka a důvod.",
  "Všechno v pořádku, díky. Kdybyste potřeboval peníze, řekněte kolik a na co.",
];

export function ownerSmallTalk(seedKey: string): string {
  return pick(SMALL_TALK, {}, seedKey);
}

const ALREADY: readonly string[] = [
  "Dneska jsme to už probrali. Ozvěte se jindy.",
  "Pro dnešek stačilo. Ozvěte se jindy.",
  "Dneska už ode mě jinou odpověď nedostanete. Zkuste to jindy.",
  "Tohle máme za dnešek vyřízené. Mějte se.",
  "Dvakrát za den to probírat nebudeme. Ozvěte se jindy.",
];

export function ownerAlreadyAnswered(seedKey: string): string {
  return pick(ALREADY, {}, seedKey);
}
