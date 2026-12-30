/**
 * Co se u klubu řekne, když si někdo všimne cizího skauta (scout-sightings.ts).
 *
 * Texty tvrdí jen to, co se stalo: skaut klubu se byl podívat na hráče. Den, zápas ani odhad skauta
 * v nich nejsou. Jména a kluby se neskloňují. Slovesa o skautovi mají `{sa}` (byl/byla), slovesa
 * pisatele `{a}`, takže sednou skautovi i skautce a každému zaměstnanci.
 */

export type Gender = "m" | "f";

export interface SightingWords {
  /** Hráč, na kterého se skaut díval. */
  name: string;
  /** Klub skauta, `null` když ho nikdo nepoznal. */
  club: string | null;
  scoutGender: Gender;
  /** Rod toho, kdo píše. */
  writerGender?: Gender;
}

export interface SightingLines { known: readonly string[]; unknown: readonly string[] }

/** Zaměstnanci, kteří si skauta můžou všimnout. */
export type StaffSpotter = "u21_coach" | "team_manager" | "groundskeeper";

/** Od koho se to trenér dozvěděl. */
export type SightingSource = "player" | StaffSpotter | "pub";

export function fillSighting(line: string, w: SightingWords): string {
  const woman = w.scoutGender === "f";
  const words: Record<string, string> = {
    name: w.name, club: w.club ?? "",
    scout: woman ? "skautka" : "skaut", Scout: woman ? "Skautka" : "Skaut", scoutAcc: woman ? "skautku" : "skauta",
    him: woman ? "ji" : "ho", ofHim: woman ? "ní" : "něj",
    sa: woman ? "a" : "", a: w.writerGender === "f" ? "a" : "",
  };
  return line.replace(/\{(\w+)\}/g, (mark, key: string) => words[key] ?? mark);
}

/** Věta do rozhovoru: ví ji zaměstnanec, který si skauta všiml, a řekne ji, když se trenér na hráče zeptá. */
export function sightingFact(w: SightingWords): string {
  return fillSighting(w.club
    ? "{name}: byl{sa} se na něj podívat {scout} klubu {club}, víc o tom nevím."
    : "{name}: byl{sa} se na něj podívat cizí {scout}, ze kterého klubu, to nevím.", w);
}

/** Co o skautovi ví hráč, když si s ním trenér píše. */
export function sightingPromptLine(o: { by: SightingSource; club: string | null; scoutGender: Gender }): string {
  const line = [
    o.by === "player"
      ? "Nedávno se na tebe byl{sa} podívat {visitor}. Všiml sis toho sám a napsal jsi to trenérovi."
      : "V klubu se povídá, že se na tebe nedávno byl{sa} podívat {visitor}. Sám sis ničeho nevšiml.",
    "Nemluvil{sa} s tebou a nic ti nenabídl{sa}.",
    o.club ? "" : "Ze kterého klubu to bylo, nevíš a nehádej to.",
  ].filter(Boolean).join(" ").replaceAll("{visitor}", o.club ? "{scout} klubu {club}" : "cizí {scout}");
  return fillSighting(line, { name: "", club: o.club, scoutGender: o.scoutGender });
}

/** Zadání pro model: hráč si skauta všiml a sám od sebe to píše trenérovi. */
export function playerSightingInstruction(club: string | null, scoutGender: Gender): string {
  return fillSighting([
    club
      ? "Byl{sa} se na tebe podívat {scout} klubu {club}. Všiml sis toho sám a trenér o tom ještě neví."
      : "Byl{sa} se na tebe podívat cizí {scout}. Všiml sis toho sám a trenér o tom ještě neví. Ze kterého klubu to bylo, nevíš. Napiš, že to nevíš, a žádný klub nejmenuj.",
    "Píšeš mu to sám od sebe, oslovuj ho, nemluv o něm ve třetí osobě.",
    "Nemluvil{sa} s tebou, nic ti nenabídl{sa} a žádná nabídka na tebe kvůli tomu nepřišla, tak o nabídce nepiš.",
    "Nevymýšlej si den, zápas, čísla ani to, co si o tobě myslí. Netvrď, že odcházíš.",
  ].join(" "), { name: "", club, scoutGender });
}

const CLUB_NAME = /(?<!\p{L})(?:SK|FK|TJ|AC|FC|MFK|AFK|SKP|Sokol|Slavoj|Slovan|Spartak|Dynamo|Lokomotiva|Jiskra|Baník|Tatran)(?!\p{L})/u;

/** Proč text od modelu nejde poslat, nebo null: tvrdí něco, co hráč vědět nemůže. */
export function sightingTextProblem(body: string, club: string | null): string | null {
  const rest = club ? body.replaceAll(club, "") : body;
  if (/\d/.test(rest)) return "číslo, které hráč nezná";
  if (/nabídk/iu.test(rest)) return "píše o nabídce, která nepřišla";
  if (!club && CLUB_NAME.test(rest)) return "jmenuje klub, který nepoznal";
  return null;
}

/** Hráč trenérovi, když text nenapíše model. Bez tykání i vykání, ať sednou ke každému. */
export const PLAYER_SIGHTING_LINES: SightingLines = {
  known: [
    "Trenére, byl{sa} se na mě podívat {scout} klubu {club}. Já nikoho nezval, jen ať je jasno.",
    "U hřiště stál{sa} {scout} klubu {club} a pořád koukal{sa} na mě. Nohy jsem měl rázem jak ze dřeva.",
    "Prej si mě klub {club} nechává sledovat. Poznal jsem {scoutAcc} u plotu a nevím, jestli mám bejt pyšnej, nebo nervózní.",
    "Máma bude mít radost, konečně na mě někdo kouká. Byl{sa} to {scout} klubu {club}.",
    "Hlásím návštěvu s blokem. {Scout} klubu {club} a psal{sa} si hlavně mě. Radši to říkám sám, než se to donese přes kabinu.",
    "Trenére, {scout} klubu {club} se na mě byl{sa} podívat. Nic mi neřekl{sa}, jen si psal{sa}. Co v tom bloku stojí, to bych dal cokoliv za to vědět.",
  ],
  unknown: [
    "Trenére, u hřiště stál{sa} cizí {scout} s blokem a koukal{sa} hlavně na mě. Odkud, to netuším.",
    "Někdo si mě píše do bloku. Byl{sa} to cizí {scout}, ale čí, to se mi zjistit nepovedlo.",
    "Buď mě sleduje cizí {scout}, nebo berňák. Podle toho bloku spíš {scout}.",
    "Trenére, byl{sa} se na mě podívat cizí {scout}. Ptal jsem se odkud a dostal jsem akorát úsměv.",
    "Nechci to zakřiknout, ale asi se někomu líbím. U plotu stál{sa} cizí {scout} a psal{sa} si mě do bloku.",
    "Byl{sa} se na mě podívat někdo odjinud, trenére. Cizí {scout}, klub mi říct nechtěl{sa}. Tak to hlásím aspoň takhle.",
  ],
};

/** Zaměstnanci trenérovi vykají. */
export const STAFF_SIGHTING_LINES: Record<StaffSpotter, SightingLines> = {
  u21_coach: {
    known: [
      "Trenére, {name} má obdivovatele. Přijel{sa} se na něj podívat {scout} klubu {club}. Ať to máte dřív ode mě než z novin.",
      "Poznal{a} jsem u hřiště {scoutAcc} klubu {club}. Do bloku si psal{sa}, jen když měl míč {name}.",
      "Na naše mladé se jezdí dívat odjinud. {Scout} klubu {club} tu byl{sa} kvůli jednomu: {name}.",
      "Trenére, klub {club} u nás prohlíží zboží. {Scout} tu byl{sa} a nejvíc {him} zajímal {name}.",
      "Mám zprávu a nevím, jestli je dobrá. {Scout} klubu {club} se byl{sa} podívat na hráče, {name} se jmenuje. Kdyby přišla nabídka, víte, odkud vítr fouká.",
    ],
    unknown: [
      "Trenére, u hřiště stál{sa} cizí {scout}. Odkud, to nevím, ale nejvíc {him} zajímal {name}.",
      "Našeho hráče si přijel{sa} prohlédnout cizí {scout}, {name} se jmenuje. Klub mi neprozradil{sa}.",
      "{name} neunikl cizím očím. Stál{sa} tu {scout} s blokem a na otázku, komu to nese, jen pokrčil{sa} rameny.",
      "Trenére, dívá se nám někdo přes plot. Cizí {scout} a v bloku hlavně jedno jméno: {name}. Čí to je {scout}, zatím nevím.",
      "Hlásím návštěvu, kterou nikdo nezval. Cizí {scout} a zájem o jediného hráče: {name}. Víc jsem nezjistil{a}.",
    ],
  },
  team_manager: {
    known: [
      "Nabízel{a} jsem u hřiště kafe a vyšlo najevo, že je to {scout} klubu {club}. Kvůli komu tu byl{sa}? {name}.",
      "Trenére, něco pro vás mám. {name} je v hledáčku, klub {club} na něj poslal {scoutAcc}.",
      "Byl{sa} tu {scout} klubu {club} a ptal{sa} se mě na jediné jméno. {name}, trenére.",
      "Klub {club} si u nás vybírá jak v katalogu. Poslal {scoutAcc} kvůli jednomu hráči, {name} se jmenuje.",
      "Trenére, {name} už není jen naše tajemství. Byl{sa} se na něj podívat {scout} klubu {club}.",
    ],
    unknown: [
      "Nabízel{a} jsem u hřiště kafe a stejně mi neřekl{sa}, odkud je. Cizí {scout}, a zajímal{sa} se o jediného hráče: {name}.",
      "Trenére, motal{sa} se tu cizí {scout}. Kterému klubu to nese, nevím, ale psal{sa} si jedno jméno: {name}.",
      "{name} někoho zajímá. Byl{sa} se na něj podívat cizí {scout}, odkud, to se mi zjistit nepodařilo.",
      "Něco pro vás mám, ale jen půlku. Cizí {scout} si přijel{sa} prohlédnout hráče, {name} se jmenuje. Z jakého klubu, to nevím.",
      "Trenére, měli jsme u hřiště cizí oči. Čí to byl{sa} {scout}, to jsem z {ofHim} nedostal{a}. Díval{sa} se na jednoho hráče: {name}.",
    ],
  },
  groundskeeper: {
    known: [
      "Nesu vám novinu od plotu, trenére. {Scout} klubu {club} tam stál{sa} tak dlouho, až vyšlapal{sa} cestičku. Koukal{sa} na jednoho: {name}.",
      "Já se do fotbalu nepletu, ale {scout} klubu {club} tu byl{sa} kvůli jednomu hráči. {name}, ať to víte.",
      "Vyháněl{a} jsem od branky cizího člověka a ono to byl{sa} {scout} klubu {club}. Prý jen kvůli jednomu: {name}.",
      "Zamykal{a} jsem a u plotu pořád stál{sa} {scout} klubu {club}. V bloku jediné jméno: {name}.",
      "Kdo tu stojí a nefandí, toho si všimnu. {Scout} klubu {club}, trenére, a díval{sa} se jen na jednoho. {name} se jmenuje.",
    ],
    unknown: [
      "U plotu stál cizí člověk s blokem, trenére. Podle mě {scout}. Koukal na jednoho hráče: {name}.",
      "Já se do fotbalu nepletu, ale někdo si tu píše každý krok, který udělá {name}. Čí je to {scout}, to nevím.",
      "Kdo mi stojí u hřiště hodinu a nefandí, to je {scout}. Odkud, to mi neřekl{sa}. Zajímal{sa} se o jednoho: {name}.",
      "Zamykal{a} jsem a u plotu ještě někdo stál s blokem. Cizí {scout} a v bloku jediné jméno: {name}.",
      "Ta vyšlapaná cestička u plotu není od psa. Stál{sa} tam cizí {scout} a koukal{sa} na jednoho hráče, {name} se jmenuje.",
    ],
  },
};

/** Příběh na stránce Hospoda. Hráč u toho být nemusí, mluví se o něm. */
export const PUB_SIGHTING_LINES: SightingLines = {
  known: [
    "U baru seděl{sa} {scout} klubu {club} a mezi řečí se vyptával{sa} na jediného hráče. {name} se jmenuje.",
    "Hospodský poznal {scoutAcc} klubu {club}. Víc než pivo {him} zajímal {name}.",
    "{Scout} klubu {club} zaplatil{sa} a nechal{sa} na stole papír s jedním jménem: {name}.",
    "Celý bar už ví, že {name} má zájemce. {Scout} klubu {club} se po druhém pivu rozpovídal{sa}.",
    "{Scout} klubu {club} si opisoval{sa} nástěnku s výsledky. V kroužku zůstalo jediné jméno: {name}.",
    "K vedlejšímu stolu si sedl{sa} {scout} klubu {club}. Než dojedl{sa} utopence, věděla celá hospoda, koho si přijel{sa} prohlédnout. {name} to je.",
  ],
  unknown: [
    "Cizí člověk u baru si celý večer něco psal. Podle hospodského {scout} a v bloku měl jediné jméno: {name}.",
    "Někdo se u baru vyptával, jak hraje {name}. Na otázku, komu to nese, si objednal další pivo.",
    "U okna seděl{sa} cizí {scout}. Odkud, to z {ofHim} nedostal ani hospodský. Zajímal{sa} se o jednoho hráče, {name} se jmenuje.",
    "V hospodě se povídá, že {name} má zájemce. Cizí {scout} zaplatil{sa} a byl{sa} pryč, než se stihl kdokoli zeptat odkud.",
    "Neznámý host nechal na stole účtenku. Na druhé straně stálo tužkou jediné jméno: {name}.",
    "Někdo se ve dveřích ptal, kde se tu hraje fotbal a jestli bude hrát {name}. Takhle se u nás ptá jenom {scout}.",
  ],
};
