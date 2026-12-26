// Je v textu jméno člověka? Příjmení i skloňované, bez ohledu na háčky a čárky.

const ENDINGS = new Set(["", "a", "e", "i", "o", "u", "y", "ou", "m", "em", "im", "ym", "um", "ho", "eho", "iho", "mu", "emu", "imu",
  "ovi", "ova", "ove", "ovo", "ovu", "ovy", "ovou", "ovym", "ovych"]);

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

/** Jmenuje text tohohle člověka? Rozhoduje příjmení. */
export function mentions(text: string, name: string): boolean {
  const surname = surnameOf(name);
  if (!surname) return false;
  const bases = stems(surname);
  return wordsOf(text).some((w) => bases.some((b) => w.startsWith(b) && ENDINGS.has(w.slice(b.length))));
}
