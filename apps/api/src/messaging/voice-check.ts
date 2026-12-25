/**
 * Kontrola nahrávky od hlasového modelu, než ji dostane trenér.
 *
 * 24. 12. 2026 přišla uživateli hlasovka, ve které hráč přečetl i anglické pokyny pro hlas:
 * 56 vteřin místo dvanácti. Od listopadu takových odešlo kolem dvaceti a nikdo je nezachytil,
 * hlídala se jen moc krátká odpověď. Proto se u každé nahrávky ověří délka a přepis z Whisperu
 * se porovná s textem, který měl zaznít. Co nesedí, neodejde.
 *
 * Samotný český přepis nestačí: Whisper s češtinou anglickou řeč přeskočí a zbytek na text sedí
 * (zkušební nahrávka 22 s, z toho 8,5 s pokynů). Proto se hlídá i úsek, kde nic neslyšel,
 * a druhý přepis v angličtině, který pokyny zachytí doslova.
 */

import { runWhisper, trustedTranscript } from "./coach-voice";

/**
 * Nejdelší nahrávka, jakou text může mít. Naměřeno na produkci (24. 12. 2026): střízlivý mluví
 * kolem 0,08 s na znak, opilý 0,12 až 0,15. Přečtený celý prompt vyšel na 0,26 až 0,4.
 */
export function maxSpeechSec(text: string, drunk: boolean): number {
  return drunk ? 6 + text.length * 0.2 : 3 + text.length * 0.13;
}

/** Kolik z toho, co Whisper slyšel, musí být v textu. Správné nahrávky 0,73 až 0,95, s pokyny 0,39. */
const HEARD_IN_TEXT_MIN = 0.7;
/** Kolik z textu musí zaznít. Whisper vynechává „hehehe“ a „ehm“, useknutá zpráva měla 0,27. */
const TEXT_HEARD_MIN = 0.5;

function letters(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}]/gu, "");
}

function words(text: string): string[] {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/\p{L}+/gu) ?? [];
}

function trigrams(text: string): Map<string, number> {
  const s = letters(text);
  const out = new Map<string, number>();
  for (let i = 0; i + 3 <= s.length; i++) {
    const key = s.slice(i, i + 3);
    out.set(key, (out.get(key) ?? 0) + 1);
  }
  return out;
}

/** Jaký podíl trojic písmen z `part` je i ve `whole`. */
function share(part: Map<string, number>, whole: Map<string, number>): number {
  let total = 0;
  let hit = 0;
  for (const [key, count] of part) {
    total += count;
    hit += Math.min(count, whole.get(key) ?? 0);
  }
  return total > 0 ? hit / total : 0;
}

/** Porovná český přepis nahrávky s textem. Vrací důvod, proč nesedí, nebo null. */
export function compareSpeech(text: string, heard: string): string | null {
  const textGrams = trigrams(text);
  const heardGrams = trigrams(heard);
  // Kratší než tři písmena („Jo.“) není co porovnávat, délku už hlídá maxSpeechSec.
  if (textGrams.size === 0) return null;
  const heardInText = share(heardGrams, textGrams);
  if (heardInText < HEARD_IN_TEXT_MIN) return `zaznělo něco navíc, s textem sedí jen ${Math.round(heardInText * 100)} %`;
  const textHeard = share(textGrams, heardGrams);
  if (textHeard < TEXT_HEARD_MIN) return `z textu zaznělo jen ${Math.round(textHeard * 100)} %`;
  return null;
}

/** Nejdelší úsek (s), ve kterém Whisper nic neslyšel, včetně začátku a konce nahrávky. */
export function longestUnheardSec(segments: Array<{ start?: number; end?: number }>, durationSec: number): number {
  let heardUntil = 0;
  let longest = 0;
  for (const s of segments) {
    if (s.start === undefined || s.end === undefined) continue;
    longest = Math.max(longest, s.start - heardUntil);
    heardUntil = Math.max(heardUntil, s.end);
  }
  return Math.max(longest, durationSec - heardUntil);
}

/** Pauzy v dobrých zkušebních nahrávkách (24. 12. 2026): střízlivý do 0,6 s, opilý do 2,9 s. */
const UNHEARD_MAX_SEC = 3;
const UNHEARD_MAX_SEC_DRUNK = 5;

/** Jedno dvě slova mohou být překlad zprávy („phone“, „after“), přečtená věta z pokynů jich má víc. */
const LEAKED_WORDS_MIN = 3;

/** Hledá v anglickém přepisu slova z pokynů, která ve zprávě nejsou. Vrací důvod, nebo null. */
export function leakedInstructions(style: string, text: string, heardEnglish: string): string | null {
  const textWords = new Set(words(text));
  const heard = new Set(words(heardEnglish));
  const leaked = [...new Set(words(style))].filter((w) => w.length >= 5 && heard.has(w) && !textWords.has(w));
  return leaked.length >= LEAKED_WORDS_MIN ? `zazněly pokyny: ${leaked.slice(0, 6).join(", ")}` : null;
}

/**
 * Zkontroluje nahrávku (WAV). Vrací důvod, proč ji neposlat, nebo null, když je v pořádku.
 * Bez přepisu se jí nevěří: hráč pak pošle obyčejnou SMS, což je lepší než přečtené pokyny.
 */
export async function checkSpeech(
  ai: Ai | undefined,
  wav: Uint8Array,
  durationSec: number,
  spoken: { text: string; style: string; drunk: boolean },
): Promise<string | null> {
  const limit = maxSpeechSec(spoken.text, spoken.drunk);
  if (durationSec > limit) return `trvá ${Math.round(durationSec)} s, na ${spoken.text.length} znaků smí nanejvýš ${Math.round(limit)} s`;
  if (!ai) return "není čím ji přepsat";

  const [czech, english] = await Promise.all([runWhisper(ai, wav, "cs"), runWhisper(ai, wav, "en")]);
  const heard = trustedTranscript(czech);
  if (!heard || !english) return "nepodařilo se ji přepsat";
  const mismatch = compareSpeech(spoken.text, heard) ?? leakedInstructions(spoken.style, spoken.text, english.text ?? "");
  if (mismatch) return mismatch;

  const unheard = longestUnheardSec(czech?.segments ?? [], durationSec);
  return unheard > (spoken.drunk ? UNHEARD_MAX_SEC_DRUNK : UNHEARD_MAX_SEC)
    ? `${Math.round(unheard)} s v ní není rozumět`
    : null;
}
