/**
 * Chorál od modelu: zadání, korektor a kontrola toho, co model vrátil.
 *
 * Do prosince 2026 dostával model jen popis, jak se chorál staví, a psal pak obecné
 * „Kdo je náš? X!“ všem klubům stejně. Teď dostane skutečné motivy z katalogu
 * (`fan-chant-catalog.ts`, zdroje v docs/choraly-inspirace/navrh.md) s cizími jmény
 * a píše v jejich duchu, stejně jako plachty.
 */

import { chantExamples, LOCAL_MOTIFS, MAX_CHANT_LENGTH } from "./fan-chant-catalog";
import { chantTemplates, type ChantKind } from "./fan-chants";

/** Na co chorál je. */
export type ChantTema = ChantKind;

/** Co má chorál na dané téma dělat. Jde do promptu jako zadání. */
export const ZADANI_TEMATU: Record<ChantTema, string> = {
  domov:
    "Chorál o tom, ODKUD klub je. Zpívá ho celý stadion, ne jen kotel, takže "
    + "žádné nadávky. Název obce musí zaznít a je to hlavní slovo celého chorálu. "
    + "Hrdost na to místo, ne na výsledky. U malé vesnice se hraje na to, že je "
    + "malá a přesto je slyšet.",
  oblibenec:
    "Oslava jednoho hráče. Jeho PŘÍJMENÍ musí v chorálu zaznít, ideálně opakovaně "
    + "a velkými písmeny, protože se skanduje. Chválí se za to, co na hřišti dělá, "
    + "ne za statistiky.",
  rival:
    "Proti konkrétnímu soupeři. Hrubé, krátké, hloupé. Žádné vtipkování ani slovní "
    + "hříčky, spíš posměch a nadřazenost. Smí padnout jméno jejich klubu. NIKDY jim "
    + "nefandi: žádné „do toho“, „jedem“ ani „bojujte“ směrem k nim.",
  trener_proti:
    "Volání po odvolání trenéra. Tvrdé a adresné, jeho příjmení zazní. Je to hněv, "
    + "ne argument.",
  trener_pro:
    "Poděkování trenérovi, když se daří. Bere se mezi svoje, jeho příjmení zazní.",
  vyhra:
    "Radost ze série výher. Sebevědomé, vyzývavé vůči zbytku soutěže, bez jmen. Otázka „Kdo nás zastaví?“ je otřepaná, začni jinak.",
  vzdor:
    "Věrnost navzdory tomu, že je zle. Nejde o výsledky, jde o to, že tam ti lidé "
    + "budou i zítra. Hrdé, ne ublížené.",
  vybaveni:
    "Stížnost na to, co na stadionu chybí. Posměšná výzva vedení, aby to konečně "
    + "pořídilo. Ta věc musí být v textu jmenovaná.",
  referee:
    "Posměch rozhodčímu, který v posledním zápase pískal proti nám. Krátké a hloupé, "
    + "dělá se z něj trouba, ne nepřítel. Žádné vyhrožování a žádné jméno.",
};

/**
 * Stavební pravidla, která platí pro všechna témata.
 *
 * České názvy obcí a příjmení nejde spolehlivě ohnout bez morfologie a patvar typu
 * „Kdo nemá rád Kolman“ je z chorálu vidět na první pohled. Proto první pád.
 */
export const STAVBA_CHORALU: readonly string[] = [
  "Jedna až tři krátké věty, dohromady do 60 znaků. Chorál se křičí, ne čte.",
  "Ať má pointu nebo rytmus: otázka a odpověď, rozkaz, opakování jednoho slova.",
  "Žádná čísla, žádné datum, žádná statistika. Kotel nezpívá tabulku.",
  "Piš ČESKY. Ani jedno anglické slovo, tohle je okresní přebor.",
  "Hovorová čeština se správnými tvary slov. Klidně tvrdá, ale ne návod k násilí a ne rasismus.",
  "Mluvíš za celý kotel, tedy my. Velkými písmeny piš jen jméno hráče nebo trenéra. Shoda v množném čísle: „jsme malí“, ne „jsme malý“.",
  "JMÉNA A NÁZVY NECHÁVEJ V PRVNÍM PÁDĚ a nedávej k názvu obce žádné sloveso. Dobře: "
    + "„Sousedi, promiňte! Lhota!“, „KOLÁŘ, jedno pivo máš u nás!“. Špatně: „Volary vyhraje“, „z Lhoty“, „pro Koláře“.",
  "Žádný název klubu a žádný sponzor. Klub se jmenuje podle obce.",
  "Chorál končí vykřičníkem.",
  "Vrať POUZE text chorálu. Žádné uvozovky, žádné vysvětlení, žádná nabídka variant.",
];

/** Vybere `n` ukázek, pokaždé jiné podle `seed`. Celý seznam by model svedl k první z nich. */
export function pickExamples(examples: readonly string[], seed: number, n = 7): string[] {
  let x = (Math.abs(Math.trunc(seed)) % 2147483646) + 1;
  const random = () => { x = (x * 48271) % 2147483647; return x / 2147483647; };
  const copy = [...examples];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, n);
}

/** Sestaví zadání pro model. Fakta jsou hotové věty, model si nic nedomýšlí. */
export function promptChoralu(opts: {
  tema: ChantTema;
  /** Hotová fakta, ze kterých smí model čerpat. Nic jiného nezná. */
  fakta: string[];
  /** Obec klubu. Název klubu se modelu schválně nedává: nese sponzora a model ho zpíval. */
  obec?: string | null;
  /** Určuje výběr ukázek. */
  seed: number;
  /** Slovo, které v chorálu MUSÍ padnout (jméno, název rivala, chybějící věc). */
  povinneSlovo?: string | null;
  /** Co se v soutěži už zpívá. Nesmí se to opakovat. */
  taken?: readonly string[];
}): string {
  const own = chantExamples(chantTemplates(opts.tema, opts.povinneSlovo));
  // Témata s jednou dvěma větami si půjčí ukázky odjinud, ať model pozná rejstřík.
  const examples = own.length >= 5 ? own : [...own, ...chantExamples([...chantTemplates("vyhra"), ...chantTemplates("vzdor")])];
  return [
    "Jsi člen kotle amatérského fotbalového klubu v českém okresním přeboru.",
    opts.obec ? `Klub je z obce ${opts.obec}.` : "",
    "",
    "Vymysli JEDEN nový chorál, který se bude na hřišti křičet.",
    "",
    `ZADÁNÍ: ${ZADANI_TEMATU[opts.tema]}`,
    opts.povinneSlovo ? `V textu MUSÍ zaznít: ${opts.povinneSlovo}` : "",
    "",
    "Takhle se křičí na malých hřištích. Piš v jejich duchu, ale vymysli něco NOVÉHO. Jména v ukázkách jsou cizí:",
    ...pickExamples(examples, opts.seed).map((v) => `- ${v}`),
    "",
    "FAKTA, ze kterých smíš čerpat (nic jiného nevíš a nic si nepřidávej):",
    ...opts.fakta.map((f) => `- ${f}`),
    "",
    "PRAVIDLA:",
    ...STAVBA_CHORALU.map((p) => `- ${p}`),
    `- Buď konkrétní, obecné fandění už zpívají všichni. Hodí se třeba: ${pickExamples(LOCAL_MOTIFS, opts.seed, 2).join(", ")}. Když to k situaci nesedí, nech to být.`,
    opts.taken && opts.taken.length > 0
      ? `- Tohle už se v soutěži zpívá, NESMÍ se to opakovat ani podobat: ${opts.taken.join(" | ")}`
      : "",
  ].filter(Boolean).join("\n");
}

/**
 * Korektor. Druhé volání modelu, které nic nepíše, jen soudí. Chytá nesmysly
 * („vy jste škrti“) a špatnou shodu, které kód sám nepozná.
 */
export function promptChantEditor(text: string, fakta: readonly string[]): string {
  return [
    "Jsi přísný korektor češtiny a znalec fotbalových kotlů.",
    `Fanoušci vesnického klubu chtějí křičet: „${text}“`,
    `Situace: ${fakta.join(" ")}`,
    "Splňuje to VŠECHNO? 1) všechna slova existují a mají správný tvar (hovorové „jdem“, „dobrý pivo“ je v pořádku),",
    "2) podmět a sloveso se shodují v čísle i rodě, 3) dává to smysl a sedí to k situaci,",
    "4) dá se to křičet v davu a nezní to jako reklama nebo báseň.",
    "Jména a názvy obcí v prvním pádě jsou záměr, to není chyba.",
    "Odpověz jediným slovem: ANO nebo NE.",
  ].join("\n");
}

/** Model místo chorálu vysvětluje nebo nabízí varianty. */
// `\b` v JS je jen ASCII, takže po „další" nebo „vysvětlení" žádnou hranici
// nenajde. Proto lookahead na písmeno s příznakem `u`.
const KOMENTAR = /^(chorál|choral|návrh|text|zde|takhle|možnost|další|varianta|verze|alternativa|vysvětlení|poznámka)(?!\p{L})/iu;

export const MAX_DELKA_CHORALU = MAX_CHANT_LENGTH;

export type VysledekKontroly =
  | { ok: true; text: string }
  | { ok: false; duvod: string };

/**
 * Přísná kontrola toho, co model vrátil.
 *
 * Když cokoli nesedí, chorál se ZAHODÍ a použije se šablona. Špatný chorál je
 * horší než obyčejný: visí na stadionu měsíce a hráč ho čte pokaždé.
 */
export function zkontrolujChoral(
  raw: string | null | undefined,
  opts: {
    jmena?: string[];
    /**
     * Slovo, bez kterého chorál nedává smysl.
     *
     * Bez tohohle model klidně na téma zapomene: na stížnost „chybí záchody"
     * vrátil „Hej, Hot Peppers, do toho!", což je fandění, ne stížnost.
     * Porovnává se kmen slova, aby prošel i „záchodů" nebo „Braníku".
     */
    musiObsahovat?: string | null;
    /** Kvůli tématu se hlídá i to, co v textu být NESMÍ. */
    tema?: ChantTema;
    /**
     * Názvy, které smí v textu stát jen v prvním pádě.
     *
     * Míří to na obce. Model občas ohne správně („z Dvorů"), ale u méně
     * běžných jmen si vymyslí patvar a ověřit to nejde. Šablony proto drží
     * název v prvním pádě a od modelu se čeká totéž.
     */
    nazvyVPrvnimPade?: string[];
    /** Jiný strop délky. Plachta unese míň než chorál. */
    maxDelka?: number;
    /** Chorál se křičí, takže končí vykřičníkem nebo tečkou. Bez nich je useknutý. Plachta nemusí. */
    requireEnding?: boolean;
  } = {},
): VysledekKontroly {
  if (!raw) return { ok: false, duvod: "model nic nevrátil" };

  // Chorál bývá dvouřádkový a první řádek pak končí čárkou. Brát jen ten
  // první tady zahazovalo 39 z 50 hotových odpovědí jako „useknuté".
  // Bere se celý první odstavec, co model napsal za prázdný řádek, je
  // komentář nebo nabídka variant a jde pryč.
  const radky: string[] = [];
  for (const r of raw.split("\n").map((x) => x.trim())) {
    if (r.length === 0) { if (radky.length > 0) break; continue; }
    // Komentář modelu není součást chorálu. Když už něco máme, končíme;
    // když ne, pustí se to dál a shodí to kontrola níž.
    if (radky.length > 0 && KOMENTAR.test(r)) break;
    // Co by přeteklo, je buď další sloka, nebo přilepené vysvětlení. Chorál
    // musí být skandovatelný, takže se bere jen to, co se vejde.
    if (radky.length > 0 && radky.join(" ").length + 1 + r.length > (opts.maxDelka ?? MAX_DELKA_CHORALU)) break;
    radky.push(r);
    if (radky.length === 3) break;
  }
  const text = radky.join(" ")
    .replace(/^[-–*•\d.)\s]+/, "")
    .replace(/^["„'»]+|["“'«]+$/g, "")
    // Model občas vynechá mezeru za čárkou: „Hej,hej,Buk!".
    .replace(/([,;!?])(?=\p{L})/gu, "$1 ")
    .replace(/\s{2,}/g, " ")
    .trim();

  const strop = opts.maxDelka ?? MAX_DELKA_CHORALU;
  if (text.length < 6) return { ok: false, duvod: "moc krátké" };
  if (text.length > strop) return { ok: false, duvod: `přes ${strop} znaků` };
  if (KOMENTAR.test(text)) return { ok: false, duvod: "model místo chorálu komentuje" };
  // Chorál se opakuje, takže vět bývá víc: „Kdo je náš? Dvory! Kdo je náš?
  // Dvory!" jsou čtyři a je to učebnicový kotel. Strop na dvou zahazoval
  // 11 dobrých odpovědí z padesáti. Delku hlídá limit znaků, ne počet vět.
  if ((text.match(/[.!?]/g) ?? []).length > 4) return { ok: false, duvod: "moc vět" };
  if (/\d{2,}/.test(text)) return { ok: false, duvod: "obsahuje čísla, kotel nezpívá tabulku" };

  // Nedopsaná věta. Model občas dojede na strop tokenů uprostřed a zbyde
  // „Hej, hej, Břevnove, my tu budem,” — na plachtě je ta čárka vidět hned.
  if (/[,;:\-–]$/.test(text)) return { ok: false, duvod: "text končí uprostřed" };
  if (opts.requireEnding && !hasChantEnding(text)) return { ok: false, duvod: "text nekončí vykřičníkem ani tečkou" };
  if (hasMarkup(text)) return { ok: false, duvod: "zbytek zadání nebo formátování" };
  if (/\s(a|i|ale|nebo|že|když|co|kdo)$/i.test(text.replace(/[.!?]+$/, ""))) {
    return { ok: false, duvod: "text končí spojkou" };
  }

  // Ohnuté jméno je nejčastější a nejviditelnější chyba: „Kdo nemá rád Kolmana”.
  for (const cele of opts.jmena ?? []) {
    const p = cele.trim().split(/\s+/).pop() ?? "";
    if (p.length < 3) continue;
    if (ohnutePrijmeni(text, p)) return { ok: false, duvod: `ohnuté příjmení ${p}` };
  }

  if (opts.musiObsahovat && !obsahujeKmen(text, opts.musiObsahovat)) {
    return { ok: false, duvod: `chybí „${opts.musiObsahovat}“, model uhnul od tématu` };
  }

  // Nezodpovězená otázka. Model se chytil vzorce „volání a odpověď" a vracel
  // půlku: „Spůle, Spůle, kde my jsme?". Kotel se na nic neptá, kotel odpovídá.
  if (text.trim().endsWith("?")) return { ok: false, duvod: "otázka bez odpovědi" };

  for (const nazev of opts.nazvyVPrvnimPade ?? []) {
    const ohnuty = ohnutyNazev(text, nazev);
    if (ohnuty) return { ok: false, duvod: `ohnutý název ${nazev} → ${ohnuty}` };
  }

  // Anglicky se v okresním přeboru nezpívá ani nevyvěšuje. Model vrátil
  // „Duplex Břevnov sucks!" a rovnou dvěma klubům. Zavedené výpůjčky, které
  // české kotle opravdu používají (ultras, boys, hooligans), zůstávají.
  const anglicky = englishWord(text);
  if (anglicky) return { ok: false, duvod: `anglicky: ${anglicky}` };

  // Chorál proti soupeři, který soupeři fandí. Model to udělal: na zadání
  // „proti SK Braník“ vrátil „Hej, SK Braník, do toho!“. Do kotle se to pustit
  // nesmí, je to obrácený význam.
  if (opts.tema === "rival" && FANDENI.test(text)) {
    return { ok: false, duvod: "chorál proti soupeři soupeři fandí" };
  }

  return { ok: true, text };
}

/**
 * Anglická slova, která do českého kotle nepatří.
 *
 * Schválně to není detekce jazyka: „ultras", „boys" nebo „hooligans" jsou
 * v českých kotlích doma a zakázat je by bylo špatně. Tohle je seznam slov,
 * po kterých model sahá, když mu dojde čeština, a slov z jeho vlastních úvah nad
 * zadáním („Facts allowed“, „hard times“). Slova, která existují i česky
 * („had“, „not“, „most“, „list“), tu být nesmí.
 */
const ANGLICTINA = new RegExp(
  "(?<!\\p{L})(sucks?|forever|always|never|go home|love|hate|glory|pride|winner|loser|fight|fuck|shit|city|town|army|crew"
  + "|the|and|with|this|that|these|those|they|them|their|your|our|from|have|will|would|should|could|what|when|where|which"
  + "|who|why|how|you|are|is|was|were|of|for|but|all|here|there|only|just|though|because|facts?|allowed|hard|times?"
  + "|formula|numbers?|chants?|village|coach|player|home|away|game|words?|rules?|answer|song|sing|best|better|need|must"
  + "|first|second|line|lines|maybe|wait|check|okay)(?!\\p{L})",
  "iu",
);

/** Hvězdičky, mřížky a závorky jsou zbytek formátování, ne chorál. */
export function hasMarkup(text: string): boolean {
  return /[*#_`{}[\]<>|=]/.test(text);
}

export function hasChantEnding(text: string): boolean {
  return /[!.…]$/.test(text.trim());
}

/** Anglické slovo v textu, nebo null. */
export function englishWord(text: string): string | null {
  return text.match(ANGLICTINA)?.[0] ?? null;
}

/** Povzbuzení. V chorálu proti soupeři nemá co dělat. */
const FANDENI = /(?<!\p{L})(do toho|jedem|jedeme|bojuj|bojujte|držíme|hodně štěstí|ať žije)(?!\p{L})/iu;

/**
 * Je slovo v textu, i když je ohnuté?
 *
 * Porovnává se kmen bez diakritiky, takže „Braník” projde jako „Braníku”
 * a „záchody” jako „záchodů”. U víceslovného zadání stačí nejdelší slovo:
 * z „SK Braník” se hlídá „Braník”, z „střechu nad hlavou” to „střechu”.
 */
function obsahujeKmen(text: string, slovo: string): boolean {
  const bezDiakritiky = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const nejdelsi = slovo.trim().split(/\s+/).sort((a, b) => b.length - a.length)[0] ?? "";
  if (nejdelsi.length < 3) return true;
  const kmen = bezDiakritiky(nejdelsi).slice(0, Math.max(3, nejdelsi.length - 2));
  return bezDiakritiky(text).includes(kmen);
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Najde v textu ohnutý tvar názvu, nebo null.
 *
 * Porovnává se kmen: každé slovo, které začíná stejně jako název, musí být
 * název přesně. „Dvory" tak projde, „Dvorů" ne. Kratší názvy než tři znaky
 * se nekontrolují, tam by kmen chytal půlku slovníku.
 */
function ohnutyNazev(text: string, nazev: string): string | null {
  const bez = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const cistyNazev = nazev.trim();
  if (cistyNazev.length < 3) return null;
  // Víceslovný název se hlídá po slovech („Vlachova Březí“). Krátká slova z něj
  // se nechávají být, kmen by chytal běžnou češtinu („Dobrá“ a „dobrý“).
  const parts = cistyNazev.split(/\s+/);
  const watched = parts.length === 1 ? parts : parts.filter((w) => w.length >= 6);
  const allowed = new Set(parts.map(bez));
  const stems = watched.map((w) => bez(w).slice(0, Math.max(3, w.length - 2)));
  for (const slovo of text.split(/[^\p{L}]+/u)) {
    if (!slovo) continue;
    const n = bez(slovo);
    if (stems.some((stem) => n.startsWith(stem)) && !allowed.has(n)) return slovo;
  }
  return null;
}

/**
 * Je příjmení v textu ohnuté?
 *
 * Dvě různé třídy: podstatná jména (Kolman → Kolmana, Kolmanovi) a přídavná
 * (Černý → Černého, Černému, Černým). Druhá mění i samotný konec kmene, takže
 * na ni první vzorec nesedí.
 *
 * Lookaround místo `\b`: to je v JS jen ASCII, takže před „Š" žádnou hranici
 * slova nenajde a příjmení na Č, Š nebo Ž kontrolou propadla bez povšimnutí.
 */
function ohnutePrijmeni(text: string, p: string): boolean {
  const jmenne = new RegExp(
    `(?<!\\p{L})${escape(p)}(a|u|e|ovi|em|ovy|ova|ovo|ům|y)(?!\\p{L})`, "iu",
  );
  if (jmenne.test(text)) return true;

  if (/[ýí]$/i.test(p)) {
    const kmen = escape(p.slice(0, -1));
    const pridavne = new RegExp(
      `(?<!\\p{L})${kmen}(ého|ému|ým|ém|ých|ými|á|é|ou|í)(?!\\p{L})`, "iu",
    );
    if (pridavne.test(text)) return true;
  }
  return false;
}