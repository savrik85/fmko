/** Systémové řádky v telefonu, které se vracejí každé kolo. Bez dopadu, jen ať nezní pořád stejně. */

/** Úvod řady ranních omluvenek ve skupině k zápasu. */
export const MATCH_DAY_ANNOUNCEMENTS: readonly string[] = [
  "Nové omluvenky v den zápasu:",
  "Ráno se ozvali další, že nepřijdou:",
  "Den zápasu a telefon zase pípá. Omluvili se:",
  "Přes noc přibyly omluvenky:",
  "Ještě před snídaní přišlo tohle:",
  "Kádr se od včerejška ztenčil:",
  "Zápas je dnes a sestava se ještě hýbe:",
];

/** „1 nová omluvenka“, „3 nové omluvenky“, „5 nových omluvenek“. */
export function newExcusesLabel(count: number): string {
  if (count === 1) return "1 nová omluvenka";
  return count < 5 ? `${count} nové omluvenky` : `${count} nových omluvenek`;
}

/** Hráč, kterému trenér několik dní neodpověděl. Musí říct, co se stalo a co to stálo. */
export const OFFENDED_NOTICES: readonly string[] = [
  "Hráč se po několika dnech mlčení urazil. Vztah s trenérem se zhoršil.",
  "Několik dní čekal na odpověď a nedočkal se. Hráč je uražený a vztah s trenérem utrpěl.",
  "Odpověď nepřišla, hráč to vzal osobně. Vztah s trenérem je horší než dřív.",
  "Hráč to po dnech bez odpovědi vzdal. Urazil se a vztah s trenérem se zhoršil.",
  "Mlčení je taky odpověď a hráč si ji vyložil po svém. Vztah s trenérem se zhoršil.",
];
