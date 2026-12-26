/**
 * Věty událostí mezi koly (`between-rounds.ts`).
 *
 * Jména hráčů a firem stojí vždy v prvním pádě: firma za dvojtečkou, hráč jako podmět.
 * Částky dostávají věty už hotové (`{kc}`), aby v nich nechyběla mezera v tisících.
 * Pražské kluby mají vlastní sadu, ne náhradu slov v okresní větě.
 */

export interface PlaceTexts {
  core: readonly string[];
  praha: readonly string[];
}

export function placeTexts(pool: PlaceTexts, district?: string): readonly string[] {
  return district === "Praha" ? pool.praha : pool.core;
}

/** Firmy, co si zaplatí plochu u hřiště. Jméno jde do věty jen za dvojtečku. */
export const FENCE_SPONSORS: PlaceTexts = {
  core: [
    "Řeznictví u Nováků", "Autoservis Dvořák", "Hospoda Na Růžku", "Potraviny u Mařky", "Stavby Procházka",
    "Pila Hájek", "Truhlářství Sedláček", "Zemědělské družstvo", "Pekárna Šimek", "Pneuservis Kolář",
    "Klempířství Beran", "Kadeřnictví Jitka", "Zednictví Pokorný", "Uhelné sklady Růžička", "Studnařství Vodička",
    "Zahradnictví Malina", "Kominictví Černý", "Krmiva Vaněk", "Včelařství Medek", "Autodoprava Šafránek",
  ],
  praha: [
    "Kavárna Na Rohu", "Autoservis Dvořák", "Pizzerie U Tří schodů", "Večerka Nonstop", "Stavby Procházka",
    "Cyklodílna Řetěz", "Zámečnictví Hájek", "Pekárna Šimek", "Pneuservis Kolář", "Holičství Břitva",
    "Instalatérství Beran", "Tiskárna Kopie", "Květinářství Jitka", "Opravna obuvi Vaněk", "Řeznictví Pražan",
    "Stěhování Šafránek", "Půjčovna nářadí Kladivo", "Tančírna U Kolejí",
  ],
};

export const FENCE_AD_TEXTS: PlaceTexts = {
  core: [
    "Na plotě u hřiště přibyla reklama: {firma}. Na účet přišlo {kc}.",
    "Místo díry v plotě visí nová cedule: {firma}. Klub má o {kc} víc.",
    "Nový nápis za brankou: {firma}. Zaplaceno hotově, {kc} je v kase.",
    "Plachta na plotě drží, i když foukne. Zaplatila ji firma {firma}, celkem {kc}.",
    "Správce přivrtal na plot další ceduli: {firma}. Majitel přidal {kc} a dostal dva lístky.",
    "Kdo teď kopne vedle, trefí reklamu: {firma}. Za to místo přišlo {kc}.",
    "U střídačky visí nový plech s nápisem: {firma}. Klubová kasa si polepšila o {kc}.",
  ],
  praha: [
    "Na mantinelu přibyla reklama: {firma}. Na účet přišlo {kc}.",
    "Nová cedule u vstupu do areálu: {firma}. Klub má o {kc} víc.",
    "Za brankou svítí nový nápis: {firma}. Zaplaceno předem, {kc} je v kase.",
    "Plachtu na plotě směrem k zastávce si objednala firma {firma}. Celkem za {kc}.",
    "Kdo teď kopne vedle, trefí reklamu: {firma}. Za to místo přišlo {kc}.",
    "Mantinel u střídaček má nového nájemce: {firma}. Klubová kasa si polepšila o {kc}.",
  ],
};

export const GRANT_TEXTS: PlaceTexts = {
  core: [
    "Zastupitelstvo schválilo klubu dotaci {kc} na údržbu hřiště.",
    "Obec pustila na trávník {kc}. Pro ruku zvedli i ti, co na fotbal nechodí.",
    "Na zasedání se hodinu mluvilo o kanalizaci a pak za minutu prošla dotace pro fotbal: {kc}.",
    "Starosta podepsal příspěvek na hřiště. Na klubový účet dorazilo {kc}.",
    "V obecním rozpočtu zbylo a hřiště dostalo {kc}. Děkovný dopis už visí na nástěnce.",
    "Žádost o příspěvek prošla bez jediné připomínky. Klub má na údržbu hřiště {kc}.",
  ],
  praha: [
    "Městská část schválila klubu grant {kc} na údržbu hřiště.",
    "Komise pro sport poslala na areál {kc}. Žádost měla čtrnáct stran a jednu fotku trávníku.",
    "Radnice podpořila sport a na klubový účet dorazilo {kc}.",
    "Grant na údržbu areálu prošel. Městská část posílá {kc}, klub posílá fakturu za hnojivo.",
    "Z rozpočtu městské části přišlo na hřiště {kc}. Stačilo tři měsíce čekat a dvakrát doplnit přílohu.",
  ],
};

export const MORALE_UP_TEXTS: readonly string[] = [
  "Po výhře je v kabině skvělá nálada. Kluci chodí na tréninky s úsměvem.",
  "Výhra kluky nakopla. Na trénink přišli dřív než správce s klíčem.",
  "V kabině se zpívá a nikdo nehledá výmluvy. Tři body dělají divy.",
  "Od posledního zápasu si kluci přehrávají góly na táccích v hospodě. Nálada je výborná.",
  "Kdo minule nehrál, chce hrát. Kdo hrál, chce hrát znovu. Po výhře se dýchá líp.",
  "Skupinový chat jede od výhry bez přestávky. Dokonce píše i ten, co jinak jen čte.",
  "Kabina po výhře drží pohromadě. Dresy se tentokrát vypraly skoro samy.",
];

export const MORALE_DOWN_TEXTS: readonly string[] = [
  "Po prohře jsou kluci na dně. Někteří přemýšlejí, jestli to má cenu.",
  "Prohra v kabině visí jak mokrý dres. Mluví se málo a potichu.",
  "Na trénink po prohře se nikomu moc nechtělo a bylo to vidět.",
  "Každý ví, kdo za tu prohru může. Problém je, že každý ví někoho jiného.",
  "Skupinový chat po prohře utichl. Poslední zpráva je palec dolů.",
  "Kluci si prohru nesou s sebou. V hospodě se tentokrát mluvilo radši o autech.",
  "Po prohře zůstali dva sedět v kabině, až jim správce zhasl.",
];

/** {jmeno} = hráč v prvním pádě. */
export const WANTS_OUT_TEXTS: readonly string[] = [
  "{jmeno} říká, že ho to nebaví, a přemýšlí, jestli nepřejde jinam.",
  "{jmeno} se ptal spoluhráčů, jak se to má u sousedů. Zní to, že by šel.",
  "{jmeno} si z kabiny odnesl i druhé kopačky. Prý by zkusil něco nového.",
  "{jmeno} v hospodě nahlas řekl, že tady končí. Ráno to neodvolal.",
  "{jmeno} už na klubu moc nelpí. Kdyby se někdo ozval, prý by poslouchal.",
  "{jmeno} přestal psát do chatu a pokukuje po jiném dresu.",
];

/** {zraneni} jsou popisy z `POPISY_ZRANENI_TRENINK` v prvním pádě, proto za dvojtečkou. */
export const TRAINING_INJURY_TEXTS: readonly string[] = [
  "{jmeno} se zranil na tréninku: {zraneni}. Bude chybět {doba}.",
  "Na tréninku to křuplo a {jmeno} zůstal ležet. Diagnóza: {zraneni}. Pauza: {doba}.",
  "{jmeno} dotrénoval předčasně. Doktor napsal: {zraneni}. Chybět bude {doba}.",
  "Souboj v bagu dopadl špatně, {jmeno} odkulhal na lavičku. Verdikt: {zraneni}, pauza {doba}.",
  "{jmeno} z tréninku odjel rovnou na pohotovost. Výsledek: {zraneni}. Pauza: {doba}.",
  "Stačil jeden blbý došlap a {jmeno} je mimo. Zpráva od doktora: {zraneni}. Pauza potrvá {doba}.",
];

/** {a} a {b} jsou dva hráči, oba podmět. */
/**
 * `{about}` je důvod z `QUARREL_TOPICS` ve třetím pádě za „kvůli“, oba hráči ho pak znají v SMS.
 * Stojí vždy těsně před tečkou: některé důvody mají uvnitř vedlejší větu („tomu, kdo měl vynést koš“).
 */
export const QUARREL_TEXTS: readonly string[] = [
  "{a} a {b} se v kabině pohádali kvůli {about}. Vřelo to.",
  "{a} a {b} se chytli a nikdo se nechtěl omluvit první. Celé to bylo kvůli {about}.",
  "{a} a {b} na sebe křičeli kvůli {about}. Ostatní radši koukali do země.",
  "{a} a {b} spolu nemluví kvůli {about}. Vzkazy si posílají přes ostatní.",
  "Po tréninku to bouchlo. {a} a {b} se nepohodli kvůli {about}.",
  "Kabina se rozdělila na dva tábory. {a} a {b} se pohádali kvůli {about}.",
  "Stačila maličkost a museli je od sebe odtrhnout. {a} a {b} se chytli kvůli {about}.",
];

export const BREAKDOWN_TEXTS: PlaceTexts = {
  core: [
    "Bojler v kabinách dosloužil. Oprava stála {kc}.",
    "Pod hřištěm praskla vodovodní trubka. Instalatér si řekl {kc}.",
    "Z tribunky spadl kus střechy, naštěstí na prázdnou lavičku. Tesař si vzal {kc}.",
    "Sekačka se uprostřed vápna zakousla a už nenaskočila. Nová vyšla na {kc}.",
    "Do skladu s výstrojí zateklo. Škoda na dresech je {kc}.",
    "Branky zrezivěly u paty a sítě drží silou vůle. Svařování a nové sítě: {kc}.",
    "V kabině hostů vypadla elektřina a s ní půlka areálu. Elektrikář si účtoval {kc}.",
    "Krtci si z rohu hřiště udělali sídliště. Srovnání trávníku stálo {kc}.",
    "Ucpal se odpad ve sprchách a voda šla opačným směrem. Účet za čištění: {kc}.",
    "Vítr položil plot za brankou. Nové sloupky a pletivo vyšly na {kc}.",
    "Lajnovačka se rozpadla v půlce brankové čáry. Náhrada stála {kc}.",
  ],
  praha: [
    "Bojler v kabinách dosloužil. Oprava stála {kc}.",
    "V areálu prasklo potrubí a voda tekla až na chodník. Instalatér si řekl {kc}.",
    "Někdo vysklil okno kabin. Sklenář si vzal {kc}.",
    "Umělka se u rohového praporku odlepila. Oprava vyšla na {kc}.",
    "Do skladu s výstrojí zateklo z terasy. Škoda na dresech je {kc}.",
    "Osvětlení zhaslo přesně v půlce tréninku. Elektrikář si účtoval {kc}.",
    "Branky mají ohnuté tyče a potrhané sítě. Oprava stála {kc}.",
    "Zámek na bráně areálu někdo vylomil. Nový i s montáží vyšel na {kc}.",
    "Ucpal se odpad ve sprchách a voda šla opačným směrem. Účet za čištění: {kc}.",
  ],
};

export const ASSOCIATION_FINE_TEXTS: readonly string[] = [
  "Pokuta od svazu za pozdě odevzdanou soupisku: {kc}.",
  "Delegát našel v kabinách nepořádek. Svaz za něj poslal pokutu {kc}.",
  "Rozhodčí zapsal nevhodné pokřiky z hlediště. Pokuta: {kc}.",
  "Zápis ze zápasu dorazil na svaz pozdě a nečitelný. Pokuta: {kc}.",
  "Delegátovi vadily lajny, prý jedna chyběla úplně. Svaz si účtuje {kc}.",
  "Rohové praporky měly být čtyři a byly tři. Pokuta: {kc}.",
  "Pořadatelé neměli vesty. Svaz to ocenil na {kc}.",
  "Zápas začal o pár minut později, protože se hledal klíč od kabiny rozhodčích. Pokuta: {kc}.",
];

/** Doplní značky ve větě. Neznámá značka zůstane, aby ji chytil test. */
export function fillText(text: string, values: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole);
}
