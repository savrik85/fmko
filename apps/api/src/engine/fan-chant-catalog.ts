/**
 * Katalog chorálů postavený na skutečných motivech.
 *
 * Motivy jsou z okresních hřišť, z novinových článků o vesnických kotlích a ze zpěvníků
 * amatérských klubů, znění je vlastní. Zdroj každé věty je v docs/choraly-inspirace/navrh.md.
 * Katalog slouží dvakrát: model z něj dostává ukázky (s cizími jmény) a když model selže,
 * zpívá se věta odsud.
 *
 * Jména (obec, rival, hráč, trenér) stojí VŽDY v prvním pádě a žádné sloveso se neshoduje
 * s názvem obce: „Volary si chce lehnout“ ani „Prachatice vstává“ není česky, protože obce
 * se v prvním pádě liší rodem i číslem.
 */

/** Nejdelší chorál, co se ještě dá skandovat a vejde se do UI. */
export const MAX_CHANT_LENGTH = 70;

/** Obec je malá vesnice? Pod tuhle hranici se dá zpívat o tom, že jich je pár. */
export const MALA_OBEC = 1500;

/** Kdo je miláček kotle. Podle toho se vybírá, co se o něm zpívá. */
export interface FavouriteProfile {
  position: string | null;
  weightKg: number | null;
  age: number | null;
  job: string | null;
  /** Leží na stole nabídka od jiného klubu? */
  wanted: boolean;
}

/** Co o klubu víme, když se vybírá chorál. */
export interface ChantFacts {
  village?: string | null;
  population?: number | null;
  /** Celé jméno miláčka. Do chorálu jde příjmení velkými písmeny. */
  player?: string | null;
  profile?: FavouriteProfile | null;
  coach?: string | null;
  /** Obec rivala. Null, když je rival ze stejné obce a jméno by nic neřeklo. */
  rival?: string | null;
  /** Je rival z větší obce než my? */
  rivalBigger?: boolean;
}

export interface ChantTemplate {
  text: string;
  /** Kdy se to dá zpívat. Bez podmínky kdykoli. */
  when?: (f: ChantFacts) => boolean;
}

/** Příjmení: na tribuně se křestní nekřičí. */
export function surname(name: string): string {
  const parts = name.trim().split(/\s+/);
  return parts[parts.length - 1] ?? name;
}

/**
 * Rekvizity vesnického hřiště pro zadání modelu. Každý klub dostane jen dvě vylosované:
 * dokud měly všechny kluby stejný seznam, měl plot a bahno v chorálu skoro každý.
 */
export const LOCAL_MOTIFS: readonly string[] = [
  "traktor", "buben", "náves", "soused", "hospoda", "klobása", "bahno", "plot", "sekačka", "kohout",
  "rybník", "lavička", "kabina", "výbor", "holínky", "dechovka", "svačina", "brigáda", "vlečka", "stodola",
];

/** Příjmení hráče a trenéra se v chorálu píše velkými, ať je psal katalog, nebo model. */
export function shoutNames(text: string, people: readonly string[]): string {
  const names = new Set(people.map((p) => surname(p).toUpperCase()));
  return text.replace(/\p{L}+/gu, (word) => (names.has(word.toUpperCase()) ? word.toUpperCase() : word));
}

/**
 * Jak se obci říká na tribuně: „Dobrá Voda u Českých Budějovic“ je prostě „Dobrá Voda“.
 *
 * Celý úřední název nikdo neskanduje a do chorálu by se ani nevešel.
 */
export function calledName(village: string): string {
  return village.split(/\s+(?:u|nad|pod|na|v|ve)\s+/u)[0].trim();
}

/** Hláskování obce po písmenech. „Ch“ je v češtině jedno písmeno. */
export function spellOut(village: string): string {
  return (village.toUpperCase().replace(/\s/g, "").match(/CH|./gu) ?? []).join("-");
}

const isSmall = (f: ChantFacts) => f.population != null && f.population < MALA_OBEC;
const canSpell = (f: ChantFacts) => !!f.village && !/\s/.test(f.village) && f.village.length <= 8;
const atPosition = (...positions: string[]) => (f: ChantFacts) =>
  !!f.profile?.position && positions.includes(f.profile.position);
const isHeavy = (f: ChantFacts) => (f.profile?.weightKg ?? 0) >= 95;
const isVeteran = (f: ChantFacts) => (f.profile?.age ?? 0) >= 36;
/** „Přes den fotbalista, na hřišti král“ není vtip. */
const hasTrade = (f: ChantFacts) => !!f.profile?.job && !/^(fotbalista|nezaměstnan)/i.test(f.profile.job);
const hasLongName = (f: ChantFacts) => !!f.player && surname(f.player).length >= 10;

/** Domácí chorál. */
export const HOME_CHANTS: readonly ChantTemplate[] = [
  { text: "Kdo jste vy? My jsme {village}!" },
  { text: "{village}, {village}, heja, heja, {village}!" },
  { text: "{spelled}! {village}!", when: canSpell },
  { text: "Nikdo nás nezná? Nám je to fuk! {village}!", when: isSmall },
  { text: "Jeden buben, celá ves: {village}!", when: isSmall },
  { text: "Sousedi, promiňte, dneska se hraje! {village}!" },
  { text: "Tlesk, tlesk, tlesk! {village}!" },
  { text: "Kdo neskáče, není náš! Hop, hop, {village}!" },
  { text: "Je nás pár, slyšet každej: {village}!", when: isSmall },
  { text: "Všichni vstát! Kdo sedí, ten nefandí! {village}!", when: (f) => !isSmall(f) },
];

/** Miláček kotle. */
export const FAVOURITE_CHANTS: readonly ChantTemplate[] = [
  { text: "Komu to dáme? {player}! A kdo to dá? {player}!", when: atPosition("MID", "FWD") },
  { text: "{player}! {player}! Ještě jednou: {player}!" },
  { text: "{player} zůstane! Slyšíš, výbore? {player} zůstane!", when: (f) => !!f.profile?.wanted },
  { text: "{player} chybí? Jdeme do hospody!" },
  { text: "Kam s tím? Nikam! Chytá {player}!", when: atPosition("GK") },
  { text: "Dál už ne! Tady stojí {player}!", when: atPosition("DEF") },
  { text: "Všechno začíná vzadu: {player}!", when: atPosition("DEF") },
  { text: "Balon ví, kam má jít: {player}!", when: atPosition("MID") },
  { text: "Obrana se klepe, {player} už jde!", when: atPosition("FWD") },
  { text: "Je ho kus a je náš: {player}!", when: isHeavy },
  { text: "Kdo ho obejde? Nikdo! {player}!", when: isHeavy },
  { text: "{player} neběhá! {player} ví, kam stoupnout!", when: isVeteran },
  { text: "Do padesáti bude hrát: {player}!", when: isVeteran },
  { text: "Přes den {job}, na hřišti král: {player}!", when: hasTrade },
  { text: "Dlouhý jméno, ještě delší kopy: {player}!", when: hasLongName },
];

const knowsRival = (f: ChantFacts) => !!f.rival;

/** Proti rivalovi. */
export const RIVAL_CHANTS: readonly ChantTemplate[] = [
  { text: "{rival}? Nikde! A my? Tady!", when: knowsRival },
  { text: "{rival}, {rival}, to je ticho! Zapomněli buben!", when: knowsRival },
  { text: "Vstávej, vstávej, nic ti není!" },
  { text: "Lehátko pro hosty! {rival}, vstávat!", when: knowsRival },
  { text: "Měšťáci, pozor, tady je bahno!", when: (f) => !!f.rivalBigger },
  { text: "Kdo umí prohrávat? {rival}! Kdo to ví? Celej okres!", when: knowsRival },
];

/** Za trenéra, když se daří. */
export const COACH_PRAISE_CHANTS: readonly ChantTemplate[] = [
  { text: "{coach} má plán! A my žízeň!" },
  { text: "Kdo to vymyslel? {coach}! Kdo to zaplatí? Výbor!" },
  { text: "{coach}, jedno pivo máš u nás!" },
  { text: "Zůstaň tu, {coach}, neblázni!" },
  { text: "{coach} ví, {coach} zná, soupeř zase prohrává!" },
];

/** Kampaň za odvolání trenéra. */
export const COACH_OUT_CHANTS: readonly ChantTemplate[] = [
  { text: "Děkujem, odejděte! {coach}, odejděte!" },
  { text: "Radši nikdo než {coach}!" },
  { text: "Kdo tu má plán? Nikdo! {coach}, konec!" },
  { text: "{coach}, balte míče, jede se domů!" },
];

/** Série výher. */
export const WINNING_CHANTS: readonly ChantTemplate[] = [
  { text: "Nastartujte traktor, jede se na náves!" },
  { text: "Hospodo, otevři, vyhráli jsme zas!" },
  { text: "Ještě jeden! Ještě jeden! A pak pivo!" },
  { text: "Za rok budem o třídu výš!" },
  { text: "Kdo to platí? Výbor! Kdo to vypije? My!" },
  { text: "Na derby tři bubny, na oslavu pět!" },
];

/** Když je zle. */
export const DEFIANCE_CHANTS: readonly ChantTemplate[] = [
  { text: "Nic se nestalo! Hlavy nahoru!" },
  { text: "Fotbal bída, pivo dobrý! Přijdem zas!" },
  { text: "Ať vyhrajem, nebo ne, tady stojíme!" },
  { text: "Proč sem chodíme? Protože jsme odsud!" },
  { text: "Nevadí, nevadí! V hospodě to spravíme!" },
  { text: "Dejte aspoň jeden! Stačí nám jeden!" },
];

/** Na rozhodčího po zápase, kde pískal proti nám. */
export const REFEREE_CHANTS: readonly ChantTemplate[] = [
  { text: "Rozhodčí, bačkora! Rozhodčí, bačkora!" },
  { text: "Sudí, hni se z toho kolečka!" },
  { text: "Kdo má píšťalku? On! Kdo má brejle? Nikdo!" },
  { text: "Dej mu kartu! Dej mu dvě!" },
];

/** Co na stadionu může chybět. */
export type ComplaintKey = "toilets" | "roof" | "refreshments" | "stands" | "sector" | "pitch";

export interface Complaint {
  /** Jak se to jmenuje v důvodu chorálu. Podle toho se pozná, o čem starý chorál je. */
  label: string;
  /** Slovo, které musí v textu od modelu zaznít. */
  keyword: string;
  /** Jak to na stadionu vypadá. Z holého „chybí kotel“ model nepozná, o co jde. */
  fact: string;
  chants: readonly ChantTemplate[];
}

export const COMPLAINTS: Record<ComplaintKey, Complaint> = {
  toilets: {
    label: "záchody", keyword: "záchody", fact: "Na stadionu nejsou záchody, chodí se za strom.",
    chants: [{ text: "Strom už nemůže, postavte záchod!" }, { text: "Fronta za kabinou! Postavte záchod!" }],
  },
  roof: {
    label: "střechu nad hlavou", keyword: "střechu", fact: "Nad hlavou nemáme střechu, v dešti celý zápas mokneme.",
    chants: [{ text: "Prší, prší, jen se leje, výbor v suchu se nám směje!" }],
  },
  refreshments: {
    label: "pivo na stadionu", keyword: "pivo", fact: "Na stadionu není stánek, pro pivo se musí až do hospody.",
    chants: [{ text: "Hospoda je daleko! Postavte stánek!" }],
  },
  stands: {
    label: "tribunu", keyword: "tribunu", fact: "Nemáme tribunu, celý zápas se stojí a bolí nohy.",
    chants: [{ text: "Nohy bolí, lavička žádná! Chceme tribunu!" }],
  },
  sector: {
    label: "pořádnej kotel", keyword: "místo", fact: "Kotel nemá na stadionu vlastní místo, mačkáme se u plotu.",
    chants: [{ text: "Dejte nám místo, nebo přelezem plot!" }],
  },
  pitch: {
    label: "hřiště, ne oraniště", keyword: "hřiště", fact: "Hřiště je rozorané, míč na něm skáče a ztrácí se v trávě.",
    chants: [{ text: "Posekejte trávu, ztratil se nám míč!" }, { text: "Krtek hraje za hosty! Srovnejte to hřiště!" }],
  },
};

/** Na který nedostatek stížnost míří. Pozná se podle důvodu i u starých chorálů. */
export function complaintFromReason(reason: string): ComplaintKey | null {
  const found = (Object.keys(COMPLAINTS) as ComplaintKey[]).find((key) => reason.includes(COMPLAINTS[key].label));
  return found ?? null;
}

/** Kolik klubů v soutěži smí zpívat o stejném nedostatku: jeden z deseti. */
export function complaintQuota(clubsInLeague: number): number {
  return Math.max(1, Math.floor(clubsInLeague / 10));
}

/** Doplní jména do šablony. */
export function fillChant(template: string, f: ChantFacts): string {
  return template
    .replaceAll("{spelled}", f.village ? spellOut(f.village) : "")
    .replaceAll("{village}", f.village ?? "")
    .replaceAll("{player}", f.player ? surname(f.player).toUpperCase() : "")
    .replaceAll("{job}", (f.profile?.job ?? "").toLowerCase())
    .replaceAll("{coach}", f.coach ? surname(f.coach).toUpperCase() : "")
    .replaceAll("{rival}", f.rival ?? "");
}

/**
 * Hotové věty, které na klub sedí a vejdou se do délky.
 *
 * Konkrétní věty (podle postu, věku, váhy, velikosti obce) mají v losu dvojnásobnou šanci:
 * miláček, o kterém se dá zpívat něco jeho, nemá dostat větu, která by seděla na kohokoli.
 */
export function chantOptions(templates: readonly ChantTemplate[], f: ChantFacts): string[] {
  const fits = templates.filter((t) => !t.when || t.when(f));
  const specific = fits.filter((t) => t.when);
  return [...specific, ...specific, ...fits.filter((t) => !t.when)]
    .map((t) => fillChant(t.text, f))
    .filter((text) => text.length <= MAX_CHANT_LENGTH);
}

/** Cizí klub pro ukázky v zadání. Vlastní jména by model jen opsal. */
const EXAMPLE_FACTS: ChantFacts = {
  village: "Lhota", population: 400, player: "Petr Kolář", coach: "Josef Veselý", rival: "Újezd",
  profile: { position: null, weightKg: null, age: null, job: "Traktorista", wanted: false },
};

/** Ukázky pro model: celý katalog tématu s cizími jmény. */
export function chantExamples(templates: readonly ChantTemplate[]): string[] {
  return templates.map((t) => fillChant(t.text, EXAMPLE_FACTS));
}
