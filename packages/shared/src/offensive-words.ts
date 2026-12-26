/**
 * Sprostá slova a nadávky v názvech, které vidí všichni (klub, stadion, trenér). Kontroluje je
 * formulář i server. Porovnává se po slovech a jen podle začátku nebo jednoznačného kmene:
 * česká jména obcí a lidí sprostá slova často připomínají (Pičín, Smrdov, Chcebuz, Jebavý).
 */

const PATTERNS: readonly RegExp[] = [
  /kurv|kurev/,
  /^pic(a|o|i|u|y|us|usk\w*|ovin\w*|unk\w*)$/,
  /^(do|na|v)pic\w*$/,
  /^kokot/,
  /^(z?curak|curac)/,
  /(^|[^s])mrd/,
  /^(vy|za|na|po|do|u|od|roz|pri|z|o)?jeb(?!av)/,
  /prdel/,
  /^(vy|na|po|za|u|o|do)?s(rat|ral|rac(i|ka|ky|ek|k\w*)?|ran(ec|ci|i|y))$/,
  /^hov(no|na|nem|nu|en|nivals?\w*|nous\w*)$/,
  /^kund(a|y|e|o|u|icka|icky)?$/,
  /^(vy|o|za|pri)?suk(at|aci|ani|acka|acky|ej)/,
  /^buz(na|ny|nu|no|ik|ici|er\w*|erant\w*)$/,
  /^teplous/,
  /^(negr(i|u|um|y|ov\w*)?|neger|nigg\w*)$/,
  /^(chcank\w*|(po|vy)?chcat|(po|vy)?chcan\w*)$/,
  /^hitler|^nacist|^nackov|^nacek$|^nazi|^heil$|^gestap/,
  /^(pedofil|penis|vagin|porno)/,
  /^(mother)?fuck|^fuk$|^shit|^cunt|^bitch|^pussy$|^whore/,
];

/** Číslice a znaky, kterými se písmena obcházejí. */
const LOOKALIKES: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s", "!": "i" };

/** Bez diakritiky, malými písmeny, s náhradními znaky zpátky na písmenech. */
function plain(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[013457@$!]/g, (ch) => LOOKALIKES[ch]);
}

function wordsOf(text: string): string[] {
  // Podtržítko a apostrof uvnitř slova se zahodí, ostatní znaky slova oddělují.
  const words = plain(text).replace(/[_'’*]/g, "").split(/[^a-z]+/).filter(Boolean);
  // Hláskované slovo („k.u.r.v.a“) se zase složí.
  const joined: string[] = [];
  let spelled = "";
  for (const word of [...words, ""]) {
    if (word.length === 1) { spelled += word; continue; }
    if (spelled) joined.push(spelled);
    spelled = "";
    if (word) joined.push(word);
  }
  return joined;
}

/**
 * Je v textu sprosté slovo nebo nadávka? `allowed` = skutečná jména, která v něm být smí
 * (obec klubu: Kokotsko i Mrdákov opravdu existují).
 */
export function hasOffensiveWord(text: string, allowed: readonly string[] = []): boolean {
  const allowedWords = new Set(allowed.flatMap(wordsOf));
  return wordsOf(text).some((word) => {
    if (allowedWords.has(word)) return false;
    // „kuuurva“ i „kurrva“: opakovaná písmena se počítají jednou.
    const squeezed = word.replace(/(.)\1+/g, "$1");
    return PATTERNS.some((pattern) => pattern.test(word) || pattern.test(squeezed));
  });
}
