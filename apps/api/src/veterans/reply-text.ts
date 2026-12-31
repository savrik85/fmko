/** Odpověď klubu vlastními slovy: pustit, nebo nepustit, a o kterém hráči mluví. */

interface Named { id: string; name: string }

/** Koncovky, se kterými se jména skloňují: Hájka, Vrbu, Černého, Jiřího. */
const ENDINGS = new Set(["a", "u", "y", "e", "i", "ou", "em", "ovi", "eho", "emu", "ym", "iho", "imu", "im"]);
/** Ukazují na jednoho hráče, ale neříkají na kterého. */
const HIM = /(^|[^\p{L}])(ho|mu|jeho|jemu|jej|něj|něho|něm|ním|tenhle|toho|tomu)(?=[^\p{L}]|$)/iu;
const ONLY = /(^|[^\p{L}])(jen|jenom|pouze)(?=[^\p{L}]|$)/iu;

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const words = (text: string) => text.match(/\p{L}+/gu) ?? [];

/** Kmeny, od kterých se tvoří pády: Vrba → vrb, Hájek → hájk, Karel → karl, Černý → čern. */
function stems(namePart: string): string[] {
  const word = plain(namePart);
  return [word, word.replace(/[aeiouy]$/, ""), word.replace(/e([kcl])$/, "$1")];
}

function mentions(word: string, name: string): boolean {
  const spoken = plain(word);
  // Bez koncovky platí jen celé jméno, jinak by „rád“ byl hráč Rada.
  return words(name).some((part) => spoken === plain(part)
    || stems(part).some((stem) => stem.length > 1 && spoken.startsWith(stem) && ENDINGS.has(spoken.slice(stem.length))));
}

/** Rozhodnutí vlastními slovy. null = není poznat. */
export function classifyRelease(text: string): boolean | null {
  const t = text.toLowerCase();
  const no = /(^|[^\p{L}])(ne|nepust\p{L}*|nepojed\p{L}*|nejed\p{L}*|ned[aá]m\p{L}*|nikdo|nikoho|z[uů]stan\p{L}*)(?=[^\p{L}]|$)/u.test(t);
  const yes = /(^|[^\p{L}])(ano|jo|jasn[eě]|klidn[eě]|jed(e|ou)|pojed(e|ou)|pust[ií]m\p{L}*|m[uů][žz](e|ou)|ber(te)?|ok)(?=[^\p{L}]|$)/u.test(t);
  return yes === no ? null : yes;
}

/** O kom odpověď mluví: beze jména o všech. Prázdné = o jednom, ale není poznat o kterém. */
export function playersMeant<T extends Named>(text: string, players: readonly T[]): T[] {
  const named = words(text).map((word) => players.filter((p) => mentions(word, p.name))).filter((list) => list.length > 0);
  const certain = new Set(named.filter((list) => list.length === 1).map(([p]) => p));
  // Dva hráči stejného příjmení: samotné příjmení nestačí.
  if (named.some((list) => !list.some((p) => certain.has(p)))) return [];
  if (certain.size) return players.filter((p) => certain.has(p));
  return players.length > 1 && HIM.test(text) ? [] : [...players];
}

/** Co klub o svých hráčích napsal. Prázdné = nejasná odpověď. */
export function readRelease<T extends Named>(text: string, players: readonly T[]): Array<{ player: T; go: boolean }> {
  // Hráč Nejedlý není odmítnutí.
  const go = classifyRelease(text.replace(/\p{L}+/gu, (word) => (players.some((p) => mentions(word, p.name)) ? "" : word)));
  if (go === null) return [];
  const meant = playersMeant(text, players);
  // „Pojede jen Vrba“ znamená, že ostatní zůstanou doma.
  const rest = go && meant.length > 0 && ONLY.test(text) ? players.filter((p) => !meant.includes(p)) : [];
  return [...meant.map((player) => ({ player, go })), ...rest.map((player) => ({ player, go: false }))];
}
