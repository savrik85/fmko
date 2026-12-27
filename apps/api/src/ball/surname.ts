// Je v textu jméno člověka? Příjmení i skloňované, bez ohledu na háčky a čárky.

const ENDINGS = new Set(["", "a", "e", "i", "o", "u", "y", "ou", "m", "em", "im", "ym", "um", "ho", "eho", "iho", "mu", "emu", "imu",
  "ovi", "ova", "ove", "ovo", "ovu", "ovy", "ovou", "ovym", "ovych", "uv"]);

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/đ/g, "d").replace(/ł/g, "l").replace(/ø/g, "o");
const wordsOf = (text: string) => plain(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Základy, na které se věší koncovky: Vaněk → vanek, vank; Růžička → ruzicka, ruzick, ruzicc. */
function stems(surname: string): string[] {
  const list = [surname];
  if (/[aeiouy]$/.test(surname)) list.push(surname.slice(0, -1));
  if (/e[kcl]$/.test(surname)) list.push(surname.slice(0, -2) + surname.at(-1));
  if (surname.endsWith("ka")) list.push(`${surname.slice(0, -2)}c`);
  return list;
}

/** Poslední slovo jména bez háčků a čárek. */
export const surnameOf = (name: string): string => wordsOf(name).at(-1) ?? "";

const isForm = (word: string, bases: string[]) => bases.some((b) => word.startsWith(b) && ENDINGS.has(word.slice(b.length)));

/** Jmenuje text tohohle člověka? Rozhoduje příjmení, na velikosti písmen nezáleží (SMS od trenéra). */
export function mentions(text: string, name: string): boolean {
  const surname = surnameOf(name);
  return !!surname && wordsOf(text).some((w) => isForm(w, stems(surname)));
}

const isCapital = (word: string) => word[0] !== word[0].toLowerCase();

/**
 * Jak jistě scéna člověka jmenuje. Malý, Král nebo Veselý jsou i obyčejná slova, proto se počítá
 * jen velké písmeno. `sure`: stojí u něj křestní jméno nebo „trenér“, nebo je příjmení uvnitř věty.
 * `maybe`: jen první slovo věty nebo slovo ze jména klubu (`avoid`), rozhodne až seznam lidí od modelu.
 */
export function sighting(text: string, name: string, avoid: string[] = []): "sure" | "maybe" | null {
  const surname = surnameOf(name);
  if (!surname) return null;
  const own = stems(surname);
  const first = wordsOf(name).slice(0, -1).map(stems);
  const other = avoid.flatMap(wordsOf).filter((w) => w.length > 3).map(stems);
  const capitalName = isCapital(name.trim().split(/\s+/).at(-1) ?? "");
  let found: "maybe" | null = null;
  let before = "";
  for (const { 0: word, index } of text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)) {
    const w = plain(word);
    if (isForm(w, own) && (!capitalName || isCapital(word))) {
      if (before.startsWith("trener") || first.some((bases) => isForm(before, bases))) return "sure";
      const startsSentence = /(^|[.!?…:])[\s„“”"'»«(]*$/.test(text.slice(0, index));
      if (capitalName && !startsSentence && !other.some((bases) => isForm(w, bases))) return "sure";
      found = "maybe";
    }
    before = w;
  }
  return found;
}
