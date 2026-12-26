/**
 * Co je na chorálu špatně a co se v soutěži opakuje.
 *
 * Chorál visí u klubu měsíce a domácí se dřív nepřepisoval nikdy, takže useknutý nebo cizí
 * text zůstal navždy („Vlachovo B“, „Facts allowed:**“). Tahle kontrola se pouští i na to,
 * co se už zpívá, a proto hlásí jen jasné vady, ne vkus.
 *
 * Bez DB, aby to šlo testovat.
 */

import { sponsorInText } from "./fan-banner-ai";
import { englishWord, hasChantEnding, hasMarkup } from "./fan-chant-inspirace";

const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const wordsOf = (s: string) => plain(s).split(/[^\p{L}]+/u).filter(Boolean);

/** Vyhodí z textu jména: obce, hráče a trenéry. Zbude věta, kterou lze porovnat. */
export function withoutNames(text: string, names: readonly string[]): string {
  const known = new Set(names.flatMap(wordsOf).filter((w) => w.length >= 2));
  return text.split(/(\p{L}+)/u).map((part) => (known.has(plain(part)) ? "" : part)).join("");
}

/**
 * Je to tatáž věta, jen s jiným jménem?
 *
 * „Kdo je náš? Buk!“ a „Kdo je náš? Volary!“ jsou pro toho, kdo objíždí soutěž, jeden chorál.
 */
export function isSameChant(a: string, b: string, names: readonly string[]): boolean {
  const wordsA = new Set(wordsOf(withoutNames(a, names)));
  const wordsB = new Set(wordsOf(withoutNames(b, names)));
  if (wordsA.size === 0 || wordsB.size === 0) return wordsA.size === wordsB.size;
  const shared = [...wordsA].filter((w) => wordsB.has(w)).length;
  return shared / (wordsA.size + wordsB.size - shared) >= 0.6;
}

/** Slova, která se v pokřiku píšou velkými písmeny jen kvůli důrazu. */
const EMPHASIS = new Set(wordsOf(
  "všem všichni všude vždy vždycky nikdy nikdo nikde nikam nic náš naše naši nás nám vás vám kdo kde proč "
  + "ven dost hej jedem jedeme hurá gól góly vyhrát vítězství bojovat bojuj bojujte makat kotel okres celej "
  + "teď tady doma domů pivo sudí stop ano jsme jsi král králové klub tým ještě zas zase celá celý další",
));

/**
 * Slovo velkými písmeny, které není jméno nikoho ze soutěže.
 *
 * Velkými se v chorálu píšou jen jména. Neznámé je bývalý sponzor (klub se mezitím
 * přejmenoval, „ZEFA“), nebo si ho model vymyslel. Text celý velkými se nehodnotí.
 */
function unknownShout(text: string, names: readonly string[]): string | null {
  if (text === text.toUpperCase()) return null;
  const known = new Set(names.flatMap(wordsOf));
  // Spojovníkem se hláskuje („Č-K-Y-N-Ě“), to jméno není.
  return (text.match(/(?<![\p{L}-])\p{Lu}{3,}(?![\p{L}-])/gu) ?? []).find((w) => !known.has(plain(w)) && !EMPHASIS.has(plain(w))) ?? null;
}

/** Vada chorálu, kvůli které musí pryč, nebo null. */
export function chantFault(
  text: string,
  opts: {
    /** Obec klubu. Vyplněná jen u domácího chorálu, který o ní má být. */
    homeVillage?: string | null;
    sponsors: readonly string[];
    /** Jména, která v textu být smí, i když jsou stejná jako sponzor. */
    names: readonly string[];
  },
): string | null {
  if (hasMarkup(text)) return "zbytek zadání";
  if (!hasChantEnding(text)) return "useknutý text";
  const english = englishWord(text);
  if (english) return `anglicky: ${english}`;

  if (opts.homeVillage) {
    // Stačí jedno slovo z názvu: „Dobrá Voda“ je v pořádku i bez „u Českých Budějovic“.
    const village = wordsOf(opts.homeVillage).filter((w) => w.length >= 3);
    const stems = village.map((w) => w.slice(0, Math.max(3, w.length - 2)));
    const words = wordsOf(text);
    const mentions = words.filter((w) => stems.some((stem) => w.startsWith(stem)));
    if (stems.length > 0 && mentions.length === 0) return "zpívá se o jiné obci";
    // Samotný název jednou není chorál, ale zbytek useknuté věty. Vyvolaný dvakrát už ano.
    const whole = wordsOf(opts.homeVillage);
    if (words.length <= whole.length && words.every((w) => whole.includes(w))) return "zbyl jen název obce";
  }

  const sponsor = sponsorInText(withoutNames(text, opts.names), opts.sponsors);
  if (sponsor) return `sponzor ${sponsor}`;
  const stranger = unknownShout(text, opts.names);
  return stranger ? `neznámé jméno ${stranger}` : null;
}
