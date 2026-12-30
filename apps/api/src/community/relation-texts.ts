/**
 * Zásobník textů pro interakce mezi manažery.
 *
 * Místní reference (Boubín, Malše, Otava, tramvaj) jsou jen v okresních poolech,
 * jádro funguje kdekoli.
 *
 * Veškerá náhoda jde přes pick() — texty drží flavor, logika (delty vztahů)
 * zůstává v manager-relations.ts a routes/relations.ts.
 */

import { districtPoolFor, type DistrictPool } from "../data/flavor/district-pool";

export interface RelationNames {
  myName: string;      // název mého klubu
  theirName: string;   // název soupeřova klubu
  myManager: string;   // jméno mého trenéra
  theirManager: string; // jméno soupeřova trenéra
}

function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

// ────────────────────────────────────────────────────────────────────────────
// Výroky do novin
//
// Věta a uvozovací dovětek se losují zvlášť, takže se stejná kombinace vrátí málokdy.
// {S} je klub soupeře a {K} jeho trenér: vždy v prvním pádě jako podmět, u klubu jen přítomný
// čas (SK Lhenice, Hvězda i Sokol mají různý rod). Den zápasu se nejmenuje, hraje se i ve všední dny.
// ────────────────────────────────────────────────────────────────────────────

/** Klub bez trenéra má místo jména obecné „Trenér“. */
const hasName = (manager: string): boolean => manager !== "" && manager !== "Trenér";

function signature(manager: string, team: string): string {
  return hasName(manager) ? `trenér ${manager} (${team})` : `trenér (${team})`;
}

function fill(text: string, n: RelationNames): string {
  return text.replaceAll("{S}", n.theirName).replaceAll("{K}", n.theirManager);
}

function say(quotes: readonly string[], tails: readonly string[], n: RelationNames, speaker: "me" | "them"): string {
  const usable = hasName(n.theirManager) ? quotes : quotes.filter((q) => !q.includes("{K}"));
  const quote = fill(pick([...usable]), n);
  const who = speaker === "me" ? signature(n.myManager, n.myName) : signature(n.theirManager, n.theirName);
  return `„${/[.!?…]$/.test(quote) ? quote : `${quote},`}“ ${pick([...tails])} ${who}.`;
}

const RESPECT_QUOTES: DistrictPool<string> = {
  core: [
    "{S} hraje nejlepší fotbal široko daleko. Bude to dřina a my to víme",
    "Klobouk dolů, jak {S} letos hraje. Rozdá se to ale na trávě, ne v novinách",
    "Znám jejich kluky ze hřiště i z hospody. Poctiví chlapi, poctivej fotbal",
    "Kdyby se fotbal hrál jen na srdce, {S} už dávno slaví titul. Naštěstí se hraje i na nohy",
    "{K} odvádí poctivou práci. Tohle bude zápas, na který se vyplatí přijít",
    "{S} umí potrestat každou chybu. Doufám, že jich uděláme míň než obvykle",
    "Před takovým soupeřem se dobře spí jen tomu, kdo nehraje",
    "{K} ten tým postavil z ničeho a teď se ho každej bojí. My trochu taky",
    "Kdybych měl jejich střed hřiště, chodím na tréninky v obleku",
    "{S} má kabinu, která drží pohromadě. To se nedá koupit ani natrénovat",
    "Kdo je podcení, ten si z nich odveze nášup. My si dáme pozor",
    "Hrajou jednoduše a dobře. To je na okrese to nejtěžší",
    "Klukům jsem řekl jediné: dívejte se, jak se to dělá, a pak to udělejte líp",
    "{S} je tým, proti kterému člověk pozná, na čem je. Těším se",
  ],
  prachatice: [
    "Jejich záloha šlape jak hodiny na prachatický věži. Musíme je zastavit dřív, než se rozjedou",
    "{S} hraje nejlepší fotbal od Libína po Boubín. To se musí nechat",
    "{S} kombinuje tak čistě, že by i myslivci z Boubína sundali klobouk",
    "Jejich hra je sladká jak lhenický třešně. Budeme rádi za každej míč, co jim sebereme",
    "Tak dobře jako {S} se u nás na Šumavě nehrálo dlouho",
  ],
  praha: [
    "Mají formu jak metro ve špičce, jede jim to bez zastavení. Musíme je vypnout včas",
    "{S} si drží balon, jako by měl předplacenou lítačku. Pořád v pohybu",
    "Jejich zálohu nezastavíš, ani kdybys na Andělu postavil zátaras",
    "Kdyby takhle jezdily tramvaje, jako {S} běhá, chodím všude včas",
    "{S} hraje fotbal, na kterej by se dalo vybírat jako v centru",
  ],
  budejovice: [
    "{S} má tah na branku jak Malše po dešti. Musíme postavit pořádnou hráz",
    "Hrajou s klidem, jako by seděli u piva na náměstí. To je na nich to nebezpečný",
    "Z Černé věže je vidět daleko a lepší tým než {S} odtamtud neuvidíš",
    "{S} má formu, kterou by jim záviděli i na Dlouhé louce",
  ],
  strakonice: [
    "{S} jede jak vyladěná čezeta. My se budeme držet v háku",
    "Hrajou, jak když Švanda dudák píská do kroku. Všichni běží jedním směrem",
    "{S} má tah jak Otava na jaře. Jestli zaspíme začátek, spláchne nás to",
    "Takovou partu, jakou má {S}, by si na hradě vystavili",
  ],
  ceskaLipa: [
    "{S} hraje přesně, jak když se brousí sklo. Jedna naše chyba a jsou z nás střepy",
    "Valí to jak auta na Sosnový. Musíme je přibrzdit hned v první zatáčce",
    "{S} má obranu tvrdou jak Panská skála. Budeme hledat škvíru",
    "Drží při sobě jak chlapi u sklářský pece. To se těžko rozbíjí",
  ],
  decin: [
    "{S} drží pohromadě jak skála pod děčínským zámkem. Tu taky nikdo nerozebere",
    "Valí to jak Labe na jaře. Když zaspíme začátek, odnese nás to do Drážďan",
    "Jsou ostrý jak nůž z Mikulášovic. Stačí jedna chyba a krvácíme",
    "{S} má obranu vysokou jak Pastýřská stěna. Budeme to muset obejít po křídle",
  ],
  pribram: [
    "{S} má obranu hlubokou jak důl Vojtěch. Tam se jen tak někdo neprokope",
    "Drží při sobě jak havíři v šachtě. To se těžko rozbíjí",
    "Běhají, jako by celej týden trénovali na Prčice. Nás budou nohy bolet víc",
    "{S} má krunýř jak trilobit z Jinec. Budeme to muset pomalu rozklepat",
  ],
};
const RESPECT_TAILS = [
  "řekl před zápasem", "uznal", "vzkázal přes redakci", "nechal se slyšet", "prohlásil bez obalu", "pochválil soupeře",
  "smekl před soupeřem", "přiznal při cestě z tréninku",
] as const;

export function statementRespectQuote(n: RelationNames, district?: string): string {
  return say(districtPoolFor(RESPECT_QUOTES, district), RESPECT_TAILS, n, "me");
}

const PROVOKE_QUOTES: DistrictPool<string> = {
  core: [
    "{S}? Ti by neuhlídali ani balon, natož náš útok",
    "Prej trénujou presink. Zatím stíhaj presovat akorát u výčepu",
    "Bečku ať chladí předem. A pořádnou, ne tu jejich břečku",
    "Jejich taktika pamatuje dobu, kdy se ještě psalo křídou na vrata",
    "{K} říká, že mají formu. Jo, formu na buchty",
    "Slyšel jsem, že posilovali. Asi ten plot kolem hřiště",
    "Videorozbor jsme nedělali. Kluci se na to nechtěli dívat dvakrát",
    "{S} hraje na jistotu. Jistotu, že to někdo pokazí",
    "Jejich stoper se otáčí jak náklaďák ve slepý ulici",
    "Gólmanovi vezeme židli. Ať má při těch gólech pohodlí",
    "Báli jsme se jich dlouho. Pak jsme je viděli hrát",
    "{K} prý chystá překvapení. Největší by bylo, kdyby trefili bránu",
    "Rozcvičku si dáme na nich, trénink máme až potom",
    "Pokud {S} přijde s plánem, rád si ho přečtu. Na pohádky jsem si vždycky našel čas",
    "Tři body už jsem si napsal do sešitu. Propiskou",
  ],
  prachatice: [
    "Viděl jsem v lese hřiby, co měly lepší postavení než jejich obrana",
    "Jejich hřiště zná každej kanec ze Šumavy. Taky si na něm ryje, kdo chce",
    "Na Zlatý stezce se odjakživa obchodovalo se solí. My jim to osolíme",
    "{S}? Ti se na trávníku ztratěj rychlejc než houbař bez buzoly na Boubíně",
    "Do Vimperka je to do kopce, ale pořád míň než pro ně k naší brance",
  ],
  praha: [
    "Jejich obrana má rozestupy jak lidi v tramvaji, každej sám za sebe",
    "{S} drží balon asi jak Pražák místo na parkování. Chvilku a je pryč",
    "Na Instagramu formu mají. Na trávě uvidíme",
    "{S} se do vápna dostane tak akorát, když je tam sveze metro",
    "Jejich obrana se otvírá jak kavárna na Vinohradech, každou chvíli a pro každýho",
  ],
  budejovice: [
    "Jejich obrana stojí jak kašna na náměstí. Taky ji každej jen obejde",
    "{S} útočí rychlostí koněspřežky. A ta už nejezdí",
    "Na Vltavě by je předjelo i šlapadlo",
    "Pivo umíme v Budějicích líp než jinde a fotbal líp než {S}. Teda my",
  ],
  strakonice: [
    "Hrají, jak když dudák ztratí měch. Hodně fučí a nic z toho",
    "{S} by potřeboval nakopnout jak stará čezeta. A stejně chytne až napotřetí",
    "Jejich obrana je děravá jak síť po výlovu",
    "Z hradu je na jejich bránu vidět dobře. Trefit ji odtamtud zvládne každej",
  ],
  ceskaLipa: [
    "Jejich obrana je křehká jak vánoční ozdoba. Stačí ťuknout",
    "{S} jede jak vlak do Cvikova. A ten už půl století nejezdí",
    "Na Máchově jezeře by je předjelo i šlapadlo",
    "Z Bezdězu je vidět i jejich taktika. A není na co koukat",
  ],
  decin: [
    "{S} vydrží tak do poločasu. Pak jim dojde dech jak výletníkovi na Sněžník",
    "Jejich obrana má díru jak Pravčická brána. A vstup je tam zadarmo",
    "Z Pastýřský stěny je vidět i jejich taktika. A žádnej výhled to není",
    "Loďka v soutěskách má lepší rozjezd než jejich útok",
  ],
  pribram: [
    "Pochod do Prčic ujdou i děti. {S} neujde ani poločas",
    "Jejich obrana je prokopaná jak Březový Hory. Stačí vejít",
    "Na Svatou Horu se chodí prosit o pomoc. Ať si přivstanou",
    "Jestli u nich někdy bylo zlato, tak ho už dávno někdo vyrýžoval",
  ],
};
const PROVOKE_TAILS = [
  "provokoval před zápasem", "nebral si servítky", "rýpl si", "neodpustil si", "ušklíbl se", "bavil se na účet soupeře",
  "hlásil sebevědomě", "pustil si pusu na špacír",
] as const;

export function statementProvokeQuote(n: RelationNames, district?: string): string {
  return say(districtPoolFor(PROVOKE_QUOTES, district), PROVOKE_TAILS, n, "me");
}

const HUMBLE_QUOTES = [
  "Jedeme oslabení, půlka kádru kulhá a druhá se tváří, že taky",
  "{S} je jasnej favorit. My vezeme akorát dobrou náladu a rezervní dresy",
  "Když to nebude debakl, dám klukům bečku. Víc fakt neslibuju",
  "Náš cíl? Vrátit se v jednom kuse a stihnout večeři. Body neřešíme",
  "Gólmana bolí záda a stoper nemá hlídání. Jedeme to odchodit",
  "Jedeme si zaběhat a dát si dobrou klobásu. Nic víc v tom nehledejte",
  "My letos hrajeme o záchranu dobré nálady. Nic jiného v plánu není",
  "Budu rád, když se nás sejde jedenáct. Zbytek je bonus",
  "Bod? Nezbláznili jste se? Já řeším, kdo vypere dresy",
  "Proti takovýmu soupeři se člověk hlavně učí. Budeme mít hodně učení",
  "Klukům jsem řekl, ať si to užijou, dokud to bude nula nula",
  "{S} nás přejede. Prosil bych jen, ať aspoň potom couvne a naloží nás domů",
  "My jsme malej klub s malýma ambicema a velkýma puchýřema",
  "Autobus máme objednanej hned po zápase, ať nemusíme dlouho vysvětlovat",
] as const;
const HUMBLE_TAILS = [
  "krotil očekávání", "tvrdil skromně", "hrál chudáčka", "mávl rukou", "stěžoval si", "mlžil", "povzdechl si do telefonu",
] as const;

export function statementHumbleQuote(n: RelationNames): string {
  return say(HUMBLE_QUOTES, HUMBLE_TAILS, n, "me");
}

// ── AI protivyroky podle archetypu ──────────────────────────────────────────

export type StatementToneText = "respect" | "provoke" | "humble";

const COUNTER = {
  provokater: {
    provoke: [
      "Ať si nejdřív spočítaj vlastní góly. My jim pár přidáme",
      "Velký řeči od mužstva, který naposledy něco vyhrálo v tombole",
      "Jestli hrajou tak dobře, jak mluví do novin, tak se těším. Zatím teda líp mluví",
      "Kdo štěká předem, ten potom jede domů potichu",
      "Vystřihl jsem si to a pověsil na záchod. Kluci si to rádi přečtou",
      "Tolik slov jsem od nich neslyšel ani za celej minulej zápas",
      "Ať mluví dál. Zatím to je jejich nejlepší výkon",
    ],
    other: [
      "Hezky mluví. Na hřišti se ale mluvit nebude",
      "Pochvala od nich? To budou chtít nejspíš půjčit lajnovačku",
      "Když je někdo takhle milej, hledám, kde mi chybí peněženka",
      "Ať si slova schovaj na potom, budou je potřebovat",
      "Tohle na mě nezkoušejte. My se ukolébat nenecháme",
    ],
    tails: ["kontroval okamžitě", "vystřelil zpátky", "opáčil", "neodpustil si", "odsekl do telefonu"],
  },
  ferovka: {
    respect: [
      "Slušnost se na okrese pořád cení. I my si jich vážíme",
      "Takhle se má mluvit o soupeři. Přijďte se podívat, bude to fotbal, jak má být",
      "Díky za hezká slova. Ruku si podáme před zápasem i po něm",
      "To potěší. Vyhrát ale chceme úplně stejně jako oni",
      "Vážíme si toho. Ať vyhraje lepší a ať se nikomu nic nestane",
    ],
    provoke: [
      "Nebudu se snižovat k přestřelkám v novinách. Odpovíme na hřišti",
      "Každej se prezentuje, jak umí. My umíme fotbal",
      "Četl jsem to a zavřel noviny. Víc k tomu nemám",
      "Klukům jsem to ani neukazoval. Mají se soustředit na zápas",
      "Slova se zapomenou, výsledek zůstane v tabulce",
    ],
    tails: ["odpověděl", "řekl klidně", "odpověděl suše", "vzkázal zpátky"],
  },
  pohodar: {
    provoke: [
      "Dobrý, ne? Aspoň přijde víc lidí",
      "Já se urazit nestihnu, mám doma rozdělanou práci",
      "Zasmál jsem se. Dvakrát. A pak jsem šel krmit slepice",
      "Pivo po zápase má u mě stejně. I s tou jeho pusou",
      "Já noviny čtu odzadu. Než se k tomu dostanu, bude po zápase",
      "Hlavně že nás někdo zmínil, to se dlouho nestalo",
    ],
    tails: ["smál se", "pokrčil rameny", "mávl nad tím rukou", "řekl s klidem"],
  },
} as const;

const OFFENDED_REPLIES: ReadonlyArray<(who: string) => string> = [
  (who) => `Proti výrokům se ostře ohradil ${who}: „Tohle se mezi slušnejma klubama nedělá. Víc to komentovat nebudu.“ Podle našich informací to komentoval ještě dlouho.`,
  (who) => `„Já si tyhle věci pamatuju. A kluci v kabině taky,“ vzkázal dotčeně ${who} a práskl za sebou dveřmi.`,
  (who) => `„Prosím, ať si mluví. Já jsem nad věcí,“ řekl ${who} a pak redakci volal ještě třikrát.`,
  (who) => `„Omluvu nečekám. Ale zapíšu si to,“ oznámil ${who}. Sešit prý má už druhý.`,
  (who) => `Uraženě reagoval ${who}: „Kdo tohle napsal, ten asi nikdy neprohrál. Tak to brzo pozná.“`,
];

export function counterQuoteText(
  archetype: "provokater" | "urazeny" | "ferovka" | "pohodar",
  tone: StatementToneText,
  n: RelationNames,
): string | null {
  switch (archetype) {
    case "provokater":
      return say(tone === "provoke" ? COUNTER.provokater.provoke : COUNTER.provokater.other, COUNTER.provokater.tails, n, "them");
    case "urazeny":
      return tone === "provoke" ? pick([...OFFENDED_REPLIES])(signature(n.theirManager, n.theirName)) : null;
    case "ferovka":
      if (tone === "humble") return null;
      return say(COUNTER.ferovka[tone], COUNTER.ferovka.tails, n, "them");
    case "pohodar":
      return tone === "provoke" ? say(COUNTER.pohodar.provoke, COUNTER.pohodar.tails, n, "them") : null;
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Anonymní inzeráty
// ────────────────────────────────────────────────────────────────────────────

export function adTextFor(n: RelationNames): string {
  const goals = Math.floor(Math.random() * 5) + 5;
  return fill(pick([
    `Prodám obranu, málo používaná, projeto ${goals} góly. Zn.: {S}`,
    "Hledá se útočník. Naposledy viděn střílet na bránu loni. Odměna: pivo. Zn.: {S}",
    "Vyměním tři body za cokoliv. I za slepice. Zn.: {S}",
    "Daruji taktickou tabuli, zánovní, majitel ji stejně nepoužívá. Zn.: {S}, kabina",
    "Koupím góly. Levně. Spěchá. Zn.: {S}",
    "Pronajmu vlastní vápno. Soupeři ho stejně využívají víc než my. Zn.: {S}",
    "Ztratil se herní projev. Poctivému nálezci bečka. Zn.: {S}",
    "Prodám síť z brány, prošoupaná zevnitř, skoro nová zvenku. Zn.: {S}, brankář",
    "Nabízím kondiční přípravu mužstvu, které nedoběhne ani poslední autobus. Zn.: {S}, dobrá duše",
    "Sháním stopera, co se nebojí. Ti naši se bojí i vlastního gólmana. Zn.: {S}",
    "Prodám kopačky, 11 párů, používané jen na stání. Zn.: {S}, záloha",
    "Kdo našel naši taktiku, ať si ji nechá. Zn.: {S}",
    "Přijmu lektora přihrávek. Začátečníci vítáni, budou mezi svými. Zn.: {S}",
    "Dám do dobrých rukou míč. U nás se ho všichni bojí. Zn.: {S}",
    "Hledám brýle pro tři střelce. Dioptrie podle posledního zápasu. Zn.: {S}",
    "Odvezu zdarma půlku obrany. Naložení vlastní. Zn.: {S}",
    "Koupím žebřík, chceme vidět na horní půlku tabulky. Zn.: {S}",
    "Vyměním trenérskou lavičku za houpačku, stejně se na ní jen sedí. Zn.: {S}",
  ]), n);
}

// ────────────────────────────────────────────────────────────────────────────
// Pozápasové rýpnutí do novin (gesto jab)
// ────────────────────────────────────────────────────────────────────────────

const JAB_QUOTES: DistrictPool<string> = {
  core: [
    "Soupeř? Viděli jste to sami. My jsme aspoň věděli, na kterou stranu se útočí",
    "Kdyby se body dávaly za řeči, {S} je mistr okresu už před první výkopem",
    "Poděkoval bych jim za zápas, ale nejsem si jistej, že nějakej hráli",
    "Jejich největší šance dneska? Že stihnou poslední rundu v hospodě",
    "Hráli jsme proti jedenácti kuželkám. Aspoň že se nekácely samy",
    "Říkali, že nás něčím překvapí. Překvapili, že vůbec dorazili",
    "Brankář soupeře mi byl sympatickej. Jedinej z nich něco dělal",
    "{K} měl plán. Doufám, že si na něj ještě vzpomene",
    "Jejich střelbu jsme přežili všichni. Holubi na střeše taky",
    "Viděl jsem je běhat jednou. Do kabiny",
    "Dal bych jim radu, ale mám jen devadesát minut denně",
  ],
  prachatice: [
    "Hráli, jak když jdeš z Vimperka do Netolic pěšky. Pomalu a s věčným reptáním",
    "Jejich obrana měla víc děr než ementál na husinecký pouti",
    "Bránili se jak zajíc na začátku myslivecký sezóny. Hodně pobíhání, málo platný",
  ],
  praha: [
    "Jejich největší šance dneska? Že chytnou poslední tramvaj domů",
    "Hráli, jako by čekali na spoj. Pořád někam koukali, ale nikam nedošli",
    "Na naši polovinu se dostali asi tak často, jak jezdí noční tramvaj",
    "Hráli jak kancelář v pátek odpoledne. Hlavou už dávno na náplavce",
  ],
  budejovice: [
    "Hráli, jak když turista bloudí po náměstí. Pořád dokola kolem kašny",
    "{S} měl dneska proud jak slepý rameno Malše",
    "Jediný, co jim dneska teklo, bylo pivo po zápase",
  ],
  strakonice: [
    "Hodně foukali, ale na dudy to nestačilo",
    "Nastartovali jak čezeta po dvaceti letech ve stodole. Tedy vůbec",
    "{S} plaval celej zápas. A Otava tudy ani neteče",
  ],
  ceskaLipa: [
    "Rozsypali se jak sklenička na dlažbě",
    "Chtěli to rozjet jak na Sosnový a zůstali v boxech",
    "{S} bloudil jak turista v Pekle. A ven se nedostal do konce zápasu",
  ],
  decin: [
    "Rozpadli se jak pískovec po zimě",
    "Chtěli nás převálcovat a skončili na mělčině jak parník na Labi v srpnu",
    "{S} bloudil jak výletník, co si cestou na Sněžník spletl značku",
  ],
  pribram: [
    "Rozpadli se jak stará štola",
    "Přijeli si pro zlato a odvezli si bláto z Kocáby",
    "{S} bloudil jak výletník v Brdech. Našel se až v autobuse domů",
  ],
};
const JAB_TAILS = [
  "rýpl si po zápase", "neodpustil si", "glosoval zápas", "utrousil cestou z hřiště", "nechal se slyšet", "vzkázal soupeři",
] as const;
const JAB_ENDINGS = [
  "", "", " V kabině se tomu prý smáli ještě u třetího piva.", " Slyšet to bylo přes celý areál.",
  " Druhá strana to zatím nekomentovala.", " Smích z kabiny se nesl až na parkoviště.",
] as const;

export function jabNewsBody(n: RelationNames, district?: string): string {
  return say(districtPoolFor(JAB_QUOTES, district), JAB_TAILS, n, "me") + pick([...JAB_ENDINGS]);
}

// ────────────────────────────────────────────────────────────────────────────
// Pochvala — odpovědi AI trenérů
// ────────────────────────────────────────────────────────────────────────────

const PRAISE_REPLIES: Record<"provokater" | "urazeny" | "ferovka" | "pohodar", ReadonlyArray<(who: string) => string>> = {
  ferovka: [
    (who) => `${who}: „Tohle potěší. Pozdravuj u vás v kabině.“`,
    (who) => `${who}: „Děkuju. Poctivá práce se na okrese pozná, u vás taky.“`,
    (who) => `${who}: „Vážím si toho. Od kolegy to má jinou váhu než od novin.“`,
    (who) => `${who}: „Přečetl jsem to klukům. Díky za ně.“`,
  ],
  pohodar: [
    (who) => `${who}: „No vidíš, a pivo z toho jednou bude.“`,
    (who) => `${who}: „Jo? Tak to zapijeme, až pojedeš kolem.“`,
    (who) => `${who}: „Žena to dala na ledničku. Teď musím vynášet koš jako dřív, ale s úsměvem.“`,
    (who) => `${who}: „Tak to jsem měl hezkej den. A to ještě nebyl oběd.“`,
  ],
  urazeny: [
    (who) => `${who}: „Hm. A co tím jako myslel?“ Ale podle všeho ho to potěšilo.`,
    (who) => `${who} dlouho mlčel a pak zabručel: „No… to je od něj hezký.“ Pochvalu si prý vystřihl z novin.`,
    (who) => `${who}: „Beru na vědomí.“ Do sešitu křivd tentokrát nic nezapsal.`,
    (who) => `${who} se dvakrát ujistil, že to nebyla ironie. Pak poděkoval.`,
  ],
  provokater: [
    (who) => `${who}: „Jasně že dělám dobrou práci. Aspoň někdo na okrese to vidí.“`,
    (who) => `${who}: „Konečně někdo s vkusem. Škoda, že mu to příště budeme muset zkazit.“`,
    (who) => `${who}: „Díky. Opsat si to může, ale stejně mu to nepomůže.“`,
    (who) => `${who}: „Chválit umí. Teď ještě vyhrávat.“`,
  ],
};

export function praiseReplyText(
  archetype: "provokater" | "urazeny" | "ferovka" | "pohodar",
  n: RelationNames,
): string {
  return pick([...PRAISE_REPLIES[archetype]])(n.theirManager);
}

const PRAISE_QUOTES: DistrictPool<string> = {
  core: [
    "{K} odvádí poctivou práci. To se musí umět ocenit i u konkurence",
    "Klobouk dolů, takhle se vede mančaft. {K} to má v ruce",
    "Kdyby měl každej klub takovýho trenéra, hraje se u nás jinej fotbal. {K} to prostě umí",
    "{K} si toho zaslouží víc, než se o něm píše. Tak to říkám já",
    "Podívejte se, co {K} dokázal s partou obyčejných kluků. Já se od něj učím",
    "Soupeře si vybrat nemůžu, ale kdybych mohl, chci je takové, jako je {S}",
  ],
  prachatice: [
    "Co {K} dokázal, by mu mohl závidět kdekdo od Blanice po Boubín",
    "{K} maká jak myslivec před honem. Poctivě a bez keců",
  ],
  praha: [
    "Co {K} dokázal, by mu záviděl kdekdo od Karlína po Smíchov",
    "{K} vede svůj tým tak, že se jezdí dívat i lidi z druhýho břehu",
  ],
  budejovice: [
    "Co {K} dokázal, se nevidí ani na Dlouhé louce",
    "{K} je poctivej jak budějcký pivo. A to je u nás největší pochvala",
  ],
  strakonice: [
    "Co {K} dokázal, by si zasloužilo zahrát na dudy z hradní věže",
    "{K} je poctivej jak práce v čezetě. Tak se to má dělat",
  ],
  ceskaLipa: [
    "Co {K} dokázal, by si zasloužilo vybrousit do skla",
    "{K} je poctivej jak práce u sklářský pece. Tak se to má dělat",
  ],
  decin: [
    "Co {K} dokázal, by si zasloužilo vytesat do pískovce",
    "{K} je poctivej jak nůž z Mikulášovic. Tak se to má dělat",
  ],
  pribram: [
    "Co {K} dokázal, by si zasloužilo vyrazit do příbramskýho stříbra",
    "{K} je poctivej jak práce v šachtě. Tak se to má dělat",
  ],
};
const PRAISE_HEADLINES = [
  "Pochvala přes celý okres", "Trenér smeká před kolegou", "Slušnost ještě nevymřela", "Mezi trenéry vládne respekt",
  "Hezké slovo pro soupeře", "Uznání, které se jen tak nečte",
] as const;
const PRAISE_ENDINGS = [
  "Na okrese, kde se víc pomlouvá než chválí, je to zpráva sama o sobě.",
  "Štamgasti u výčepu nevěřili vlastním uším.",
  "Redakce si pro jistotu nechala větu zopakovat.",
  "Kolega prý chvíli hledal, kde je háček. Nebyl tam.",
  "Takové věty v novinách obvykle nemáme kam zařadit.",
] as const;

export function praiseNews(n: RelationNames, district?: string): { headline: string; body: string } {
  return {
    headline: pick([...PRAISE_HEADLINES]),
    body: `${say(districtPoolFor(PRAISE_QUOTES, district), ["vzkázal kolegovi", "nechal se slyšet", "ocenil soupeře", "řekl redakci"], n, "me")} ${pick([...PRAISE_ENDINGS])}`,
  };
}

// ────────────────────────────────────────────────────────────────────────────
// Pivo a šipky
// ────────────────────────────────────────────────────────────────────────────

export function beerSceneText(n: RelationNames): string {
  const k = n.theirManager;
  return pick([
    `Dobrý večer u piva. ${k} měl názor na všechno, od rozhodčích po ceny chmele.`,
    `Dvě hodiny, tři piva a historky z vojny. ${k} má ty nejdelší.`,
    `U výčepu jste vyřešili sestavu reprezentace. ${k} by hrál na tři stopery.`,
    `${k} platil druhou rundu a u třetí už jste si tykali. Hospoda si vás fotila.`,
    `Večer skončil zpěvem u jukeboxu. ${k} zpívá hůř než ty, ale hlasitěji.`,
    `${k} kreslil na tácek svoje rozestavení. Ten tácek sis schoval.`,
    `O fotbale jste vydrželi mluvit deset minut. Pak ${k} vytáhl fotky ze zahrádky.`,
    `${k} přiznal, že před zápasem nespí. Ty jsi přiznal totéž a bylo vám oběma líp.`,
    `Hospodský vás dvakrát vyháněl. ${k} ho pokaždé ukecal ještě na jedno.`,
    `${k} si postěžoval na záda, ty na výbor. Rozešli jste se v dobrém.`,
  ]);
}

export function dartsWinText(n: RelationNames): string {
  const k = n.theirManager;
  return pick([
    `Došlo i na šipky a ${k} kupoval rundu. Tohle se bude vyprávět.`,
    `Šipky: tři kola, jasná věc. ${k} platil rundu a mumlal něco o rozházené sedmičce.`,
    `V šipkách jsi ho rozebral jak nedělní kuře. ${k} zaplatil rundu a chce odvetu.`,
    `Poslední šipkou jsi trefil střed. ${k} tvrdí, že to byl průvan, ale rundu zaplatil.`,
    `${k} vedl celý zápas v šipkách a na konci zkazil dvojku. Runda byla jeho.`,
    `Šipky pro tebe. ${k} prohlásil, že doma mají jiný terč.`,
  ]);
}

export function dartsLossText(n: RelationNames): string {
  const k = n.theirManager;
  return pick([
    `Šipky nevyšly, runda šla za tebou. ${k} se usmíval celej večer.`,
    `${k} házel šipky, jako by celej život nedělal nic jinýho. Runda tě stála i kus hrdosti.`,
    `V šipkách tě sundal levou zadní. Hospoda tleskala, ty jsi platil.`,
    `Tvoje první šipka skončila v rámu dveří. ${k} byl ohleduplný a smál se až u druhé.`,
    `${k} zavřel leg dřív, než sis stihl objednat. Platil jsi obojí.`,
    `Prohrál jsi šipky o jediný bod. ${k} to připomněl jen čtyřikrát.`,
  ]);
}

// ────────────────────────────────────────────────────────────────────────────
// Posezení s trenéry (skupinové pivo)
// ────────────────────────────────────────────────────────────────────────────

/** Nejdelší téma posezení. Vejde se do jedné pozvánky v telefonu. */
export const STAMMTISCH_TOPIC_MAX = 120;

/** Téma od hostitele: jeden řádek bez zbytečných mezer. Prázdné znamená bez tématu. */
export function normalizeStammtischTopic(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const topic = raw.replace(/\s+/g, " ").trim();
  return topic || null;
}

/** Text pozvánky, kterou pozvaný trenér dostane do telefonu. */
export function stammtischInviteText(hostManager: string, hostTeam: string, topic: string | null): string {
  const topicPart = topic ? ` Téma: „${topic}“.` : "";
  return `Trenér ${hostManager} (${hostTeam}) tě zve dnes večer na posezení s trenéry.${topicPart} Přijmi nebo odmítni ve své hospodě.`;
}

export function stammtischNews(hostManager: string, hostTeam: string, attendeeNames: string[]): { headline: string; body: string } {
  const guests = attendeeNames.join(", ");
  return pick([
    {
      headline: "Trenérský summit v hospodě",
      body: `Trenér ${hostManager} (${hostTeam}) svolal ke svému stolu kolegy z okresu: ${guests}. Co se domlouvalo u čtvrté rundy, se redakce nedozvěděla, ale když sedí tolik trenérů u jednoho stolu, fanoušci mají právo spekulovat. Přestupy? Spiknutí proti lídrovi tabulky? Nebo jen mariáš?`,
    },
    {
      headline: "U jednoho stolu celý přebor",
      body: `V hospodě se sešla trenérská elita okresu: ${hostManager} hostil kolegy (${guests}). Štamgasti hlásí, že se hlasitě smálo, dvakrát přísahalo na ofsajd a jednou málem došlo na ručníky. Okresní fotbal se nehraje jen na trávě.`,
    },
    {
      headline: "Trenéři pili, okres šumí",
      body: `Trenér ${hostManager} (${hostTeam}) zaplatil kolegům rundu. U stolu byli: ${guests}. „Nic jsme nedomlouvali, jen jsme probrali rozhodčí,“ tvrdí účastníci jednohlasně. Tak jednohlasně, že tomu nikdo nevěří.`,
    },
    {
      headline: "Porada bez zápisu",
      body: `Stůl v rohu, zavřené dveře a trenéři okresu pohromadě. Svolal je ${hostManager} (${hostTeam}), dorazili: ${guests}. Program jednání neexistoval, útrata ano.`,
    },
    {
      headline: "Trenéři zasedli, hospoda ztichla",
      body: `${hostManager} (${hostTeam}) pozval kolegy na pivo. Přijali: ${guests}. Hospodský hlásí, že na táccích zůstalo sedm různých rozestavení a jeden recept na guláš.`,
    },
    {
      headline: "Kdo s kým seděl",
      body: `Jeden stůl a kolem něj ti, co se jindy hádají přes lajnu. Hostitelem byl ${hostManager} (${hostTeam}), u stolu seděli: ${guests}. Prý se probíralo všechno kromě sestav. Věřte tomu, kdo chcete.`,
    },
  ]);
}

export function stammtischQuarrelText(mgrA: string, mgrB: string): string {
  return pick([
    `${mgrA} a ${mgrB} se chytli kvůli starému ofsajdu, létaly tácky a před poslední rundou bylo po náladě`,
    `U stolu to zajiskřilo. ${mgrA} a ${mgrB} začali penaltou a skončili převrženou židlí`,
    `${mgrA} a ${mgrB} si připomněli prohranou bečku a bylo zle. Hospodský je musel posadit každého na jiný konec stolu`,
    `${mgrA} a ${mgrB} se neshodli, kdo komu dluží pivo. Hádka trvala déle než zápas`,
    `${mgrA} a ${mgrB} si vyměnili názory na rozhodčí a pak i na sebe. Smír se odkládá`,
    `Stačila jedna věta o sestavě. ${mgrA} a ${mgrB} si pak už jen podávali sůl, a to mlčky`,
  ]);
}

export function stammtischDeclineText(
  archetype: "provokater" | "urazeny" | "ferovka" | "pohodar",
  manager: string,
): string {
  switch (archetype) {
    case "urazeny":
      return pick([
        `${manager} pozvánku odmítl. Vzkázal, že ví, co si o něm u toho stolu myslí.`,
        `${manager} nepřišel. Prý měl něco s králíkama, ale všichni vědí, že se pořád zlobí.`,
        `${manager} vzkázal, že s někým z toho stolu nesedí. S kým, neřekl, ale zdůraznil to dvakrát.`,
      ]);
    case "ferovka":
      return pick([
        `${manager} se slušně omluvil, bez vzájemného respektu prý ke stolu nesedá.`,
        `${manager} poděkoval za pozvání a nepřijal ho. Nejdřív by si prý měli něco vyjasnit.`,
      ]);
    default:
      return pick([
        `${manager} nedorazil.`,
        `${manager} se omluvil, že nestíhá.`,
        `${manager} slíbil, že přijde, a pak zhasl telefon.`,
        `${manager} nechal židli prázdnou, prý až příště.`,
      ]);
  }
}

export function stammtischSceneText(attendeeCount: number): string {
  if (attendeeCount >= 3) {
    return pick([
      "Stůl praskal ve švech, hospodský přinesl rezervní židle a večer skončil společným zpěvem.",
      "Velký stůl u okna, hodiny řečí o rozhodčích a tři rundy. Tohle si okres zapamatuje.",
      "Tolik trenérů u jednoho stolu a ani jedna píšťalka. Přesto to mělo řád.",
      "Mluvili všichni najednou a nakonec se shodli jen na tom, že guláš byl dobrý.",
      "Došlo na tácky, na historky i na to, kdo komu co kdy sebral. Rozešli se jako kamarádi.",
      "Židle se přisouvaly celý večer. Kdo šel kolem, ten zůstal aspoň na jedno.",
    ]);
  }
  return pick([
    "Komorní posezení, ale řeči o fotbale do půlnoci.",
    "Menší sestava, o to upřímnější řeči u výčepu.",
    "Ve dvou se to lépe táhne. Probralo se i to, co se před ostatními neříká.",
    "Tichý stůl v rohu, dvě piva a jedna dlouhá debata o krajních obráncích.",
    "Sešli se sice jen dva, zato nikdo nikomu neskákal do řeči.",
  ]);
}

// ── Večerní situace u trenérského stolu ─────────────────────────────────────
// Při vyhodnocení posezení se vylosuje 1–2 situace. {host}/{guest} se doplní.

export interface StammtischEventDef {
  kind: "positive" | "funny" | "conflict";
  text: string; // s placeholdery {host} a {guest}
  /** Efekt aplikuje resolver: respect_all (+1 hostitel↔všichni), heat_pair (+3 hostitel↔náhodný host), extra_cost (+30 Kč hostiteli) */
  effect: "respect_all" | "heat_pair" | "extra_cost" | "none";
}

const STAMMTISCH_EVENTS: StammtischEventDef[] = [
  // Pozitivní
  { kind: "positive", text: "{guest} přinesl domácí slivovici z vlastních švestek. Stůl ji jednohlasně schválil a hned bylo veseleji.", effect: "respect_all" },
  { kind: "positive", text: "Hospodský přinesl rundu na účet podniku, prý slaví výročí otevření. Trenéři si připili na okres.", effect: "respect_all" },
  { kind: "positive", text: "Místní opilec si přisedl a začal trenérům radit se sestavou. Vyprovodili ho společnými silami a sblížilo je to víc než tři piva.", effect: "respect_all" },
  { kind: "positive", text: "{guest} prozradil hostiteli kontakt na levnější sudy na klubové akce. Tohle se mezi trenéry cení.", effect: "respect_all" },
  { kind: "positive", text: "Do hospody nakoukli fanoušci několika týmů a místo hádky skončili u jednoho stolu s trenéry. Večer jak z plakátu o okresním fotbale.", effect: "respect_all" },
  { kind: "positive", text: "{guest} přivezl výslužku od řezníka a dal ji doprostřed stolu. Do deseti minut byla pryč i nedůvěra.", effect: "respect_all" },
  { kind: "positive", text: "Došlo na fotky ze starých časů. Každý měl vlasy a nikdo nikomu nic nevyčítal.", effect: "respect_all" },
  { kind: "positive", text: "{guest} se přiznal, že si od ostatních potají opisuje rohy. Nikdo se nezlobil, všichni dělají totéž.", effect: "respect_all" },
  // Vtipné
  { kind: "funny", text: "{guest} prohrál sázku, že vypije tuplák na ex. Vypil. Jak to vysvětlí doma, je jeho věc.", effect: "none" },
  { kind: "funny", text: "{host} vysvětloval rozestavení na pivních táccích. Štamgasti si tácky rozebrali na památku, prý „taktika mistrů“.", effect: "none" },
  { kind: "funny", text: "Štamgasti si trenéry spletli s komisí ze svazu. Hospodský pro jistotu schoval výherní automat a dvě hodiny se choval vzorně.", effect: "none" },
  { kind: "funny", text: "Hospodská vyhlásila rundu zdarma, když trenéři slíbili, že příště vezmou i manželky. Slib byl dán. Uvidíme.", effect: "none" },
  { kind: "funny", text: "{guest} zkusil trefit šipkou střed terče poslepu. Trefil rámeček dveří. Hospodský to nechá jako památku.", effect: "none" },
  { kind: "funny", text: "Na jukeboxu vyhrávala dechovka a {guest} tvrdil, že je to nejlepší nástupová hymna na okrese. Hlasovalo se. Prošlo to.", effect: "none" },
  { kind: "funny", text: "{guest} usnul uprostřed vlastní věty o presinku. Dopověděl ji o půl hodiny později.", effect: "none" },
  { kind: "funny", text: "Trenéři si zkusili sestavit jedenáctku ze sebe. Skončilo to na tom, kdo půjde do brány.", effect: "none" },
  { kind: "funny", text: "{host} chtěl zaplatit kartou z posilovny. Všimli si toho až napotřetí.", effect: "none" },
  { kind: "funny", text: "{guest} odešel v cizí bundě. Majitel to zjistil, až když v kapse našel cizí taktiku.", effect: "none" },
  // Konflikty
  { kind: "conflict", text: "Došlo na starou penaltu a {guest} bouchl do stolu tak, že spadly tři půllitry. Škodu zaplatil hostitel.", effect: "extra_cost" },
  { kind: "conflict", text: "{host} a {guest} se neshodli, kdo má nejhoršího rozhodčího v okrese. Chvíli bylo dusno, pak se přišlo na to, že je to stejný člověk.", effect: "heat_pair" },
  { kind: "conflict", text: "Řeč přišla na přetahování hráčů a {guest} si neodpustil poznámku o „nákupech za pivo“. Pár minut se mluvilo opatrně.", effect: "heat_pair" },
  { kind: "conflict", text: "{guest} prohlásil, že letos nikdo nehraje fotbal kromě něj. {host} mu to vysvětlil po svém.", effect: "heat_pair" },
  { kind: "conflict", text: "{guest} ukazoval bránicí zeď ze sklenic a jedna z nich neudržela postavení. Rozbité sklo šlo na účet hostitele.", effect: "extra_cost" },
  { kind: "conflict", text: "{guest} začal vytahovat staré křivdy. Hostitel to uhasil další rundou. Drahé, ale účinné.", effect: "extra_cost" },
];

export function pickStammtischEvents(): StammtischEventDef[] {
  const events: StammtischEventDef[] = [pick(STAMMTISCH_EVENTS)];
  if (Math.random() < 0.4) {
    const second = pick(STAMMTISCH_EVENTS.filter((e) => e !== events[0]));
    events.push(second);
  }
  return events;
}

// ────────────────────────────────────────────────────────────────────────────
// Runda pro celou hospodu
// ────────────────────────────────────────────────────────────────────────────

export function pubRoundMessage(patrons: number): string {
  return pick([
    `Hospodský třikrát přepočítal půllitry, vyšlo mu ${patrons}. Všechny se zvedly na tvoje zdraví.`,
    `Runda pro všechny, přítomných ${patrons}! Hospoda zaburácela a někdo začal zpívat.`,
    `Piv na tvůj účet: ${patrons}. Celá hospoda najednou ví, kdo je tu trenér.`,
    `Na lístku je ${patrons} čárek a v lokále o tolik víc kamarádů.`,
    `Hospodský zazvonil na zvonek a natočil ${patrons} piv. Ticho nastalo, až když se pilo.`,
    `Platils všem, dohromady ${patrons}. I ti od vedlejšího stolu, co nikdy nezdraví, zvedli sklenici.`,
  ]);
}

// ────────────────────────────────────────────────────────────────────────────
// Dárkové koše
// ────────────────────────────────────────────────────────────────────────────

export function giftSincereMessage(): string {
  return pick([
    "Koš s lahví a upřímnou kartičkou odeslán. Tohle se na okrese počítá.",
    "Koš s domácí slivovicí a vzkazem „Hlavu vzhůru“ je na cestě. Gesto, které se nezapomíná.",
    "Poslal jsi koš s medem, klobásou a poctivým vzkazem. Bude se o tom mluvit v dobrém.",
    "Koš s marmeládou a ručně psaným lístkem je předaný. Prý ho nesli dva.",
    "V koši byl chleba, špek a pár milých slov. Nejdřív zmizel špek.",
    "Dárkový koš doručen. Kartičku si kolega nechal, zbytek snědla kabina.",
  ]);
}

export function giftPoisonMessage(): string {
  return pick([
    "Koš s kartičkou „Ať se daří aspoň v hospodě“ odeslán. Kabina si fotku přeposílá dodnes.",
    "Koš s kartičkou „Přikládáme míč, ať si na něj zvyknou“ je na cestě. Kabina řve smíchy.",
    "Odeslán koš s pytlíkem zobání a vzkazem „Krmení pro kanára“. Tohle ti nezapomenou.",
    "V koši je kompas a lístek „Naše brána je na severu“. Doručeno do vlastních rukou.",
    "Poslal jsi koš s lepidlem na střelce a návodem na použití. Smálo se i na poště.",
    "Koš s kapesníky a vzkazem „Na příště“ je předaný. Děkovný telefonát nečekej.",
  ]);
}

// ────────────────────────────────────────────────────────────────────────────
// Sázky o bečku — články
// ────────────────────────────────────────────────────────────────────────────

export function betWonNews(winnerName: string, loserName: string, score: string): { headline: string; body: string } {
  return pick([
    {
      headline: "Bečka má majitele",
      body: `Trenéři se před zápasem vsadili o bečku piva. Výsledek ${score} rozhodl: vyhrává ${winnerName}, platí ${loserName}. U vítězů se dnes slaví dvakrát.`,
    },
    {
      headline: "Nejdražší pivo na okrese",
      body: `Sázka trenérů je vyřízená. Po výsledku ${score} chladí sklenice ${winnerName} a účet dostane ${loserName}. „Příště se vsadím leda o zelňačku,“ ulevil si prý poražený trenér cestou z hřiště.`,
    },
    {
      headline: "Vsadil se a platí",
      body: `Slovo dělá chlapa a bečka taky. Zápas skončil ${score}, na sázce vydělal ${winnerName}. Poražený trenér (${loserName}) u výčepu jen tiše počítal útratu.`,
    },
    {
      headline: "Body i bečka na jedné hromadě",
      body: `${winnerName} bere po výsledku ${score} body i předzápasovou bečku. ${loserName} nemá ani jedno. Hospodský vystavil účet ještě ten večer, pro jistotu dvakrát.`,
    },
    {
      headline: "Hospodský vyhrál sázku za všechny",
      body: `Bečka, o kterou se vsadili trenéři, se narazí. Zápas skončil ${score}, pije ${winnerName}, platí ${loserName} a jediný opravdový vítěz stojí za pípou.`,
    },
  ]);
}

export function betDrawNews(homeName: string, awayName: string, score: string): { headline: string; body: string } {
  return pick([
    {
      headline: "Sázka o bečku skončila remízou",
      body: `Trenéři se vsadili o bečku, jenže zápas ${homeName} proti ${awayName} skončil ${score}. Bečka zůstává v hospodě a čeká na odvetu.`,
    },
    {
      headline: "Bečka zůstává za výčepem",
      body: `Výsledek ${score} nechal předzápasovou sázku bez vítěze. Hospodský prý bečku označil fixou a hlídá ji do odvety. Na lístku stojí: ${homeName}, ${awayName}, nerozhodně.`,
    },
    {
      headline: "Žízeň bez vítěze",
      body: `O bečku se hrálo a nikdo ji nedostal. ${homeName} a ${awayName} mají po výsledku ${score} po bodu a oba trenéři sucho v krku.`,
    },
    {
      headline: "Nikdo neplatí, nikdo nepije",
      body: `Sázka trenérů spadla pod stůl, zápas skončil ${score}. ${homeName} i ${awayName} tvrdí, že by bečku vyhráli, kdyby se hrálo o pět minut déle.`,
    },
  ]);
}

// ────────────────────────────────────────────────────────────────────────────
// Derby a falešná skromnost — články
// ────────────────────────────────────────────────────────────────────────────

export function derbyNews(homeName: string, awayName: string, winnerName: string, score: string): { headline: string; body: string } {
  return pick([
    {
      headline: `DERBY: ${homeName} ${score} ${awayName}`,
      body: `Derby plné emocí má vítěze a je jím ${winnerName}. V jedné hospodě se slaví, v druhé se mlčí a leští se kosa na příště.`,
    },
    {
      headline: `Derby bere ${winnerName}!`,
      body: `Zápas, o kterém se v okolí mluvilo celé dny, skončil ${score}. ${winnerName} má klid u piva, poražení budou každou narážku polykat až do odvety.`,
    },
    {
      headline: `${winnerName} vyhrává derby`,
      body: `Výsledek ${score} rozhodl o tom, kdo bude nějaký čas chodit s hlavou nahoře. Vítězná hospoda dolévala dlouho, ta druhá zavřela dřív.`,
    },
    {
      headline: `${score} a sousedé spolu nemluví`,
      body: `Derby je zpátky ve vitríně a klíč od ní má ${winnerName}. Kdo má příbuzné na druhé straně, ten letos na nedělní oběd raději nepůjde.`,
    },
    {
      headline: "Derby rozhodnuto, účty ne",
      body: `${homeName} proti ${awayName}, výsledek ${score}. ${winnerName} slaví a poražený tábor už počítá dny do odvety.`,
    },
    {
      headline: `Tohle derby patří jedněm: ${winnerName}`,
      body: `Křičelo se, zpívalo se a u lajny se i vysvětlovalo. Skončilo to ${score}. Vítězové šli domů nejdelší možnou cestou, aby je všichni viděli.`,
    },
  ]);
}

export function humbleBackfireNews(actorName: string, actorManager: string, targetName: string, score: string): { headline: string; body: string } {
  const who = signature(actorManager, actorName);
  return pick([
    {
      headline: "Skromnost, která bolela",
      body: `Celý týden tvrdil ${who}, že jedou jen důstojně prohrát. Pak jeho tým vyhrál ${score}. Poražený ${targetName} teď o skromnosti mluví slovy, která nelze otisknout.`,
    },
    {
      headline: "Chudáček bral všechno",
      body: `„Jedeme oslabení, nic nečekáme.“ Výsledek ${score} ukázal, co ta slova byla zač. Před zápasem je pronesl ${who}. ${targetName} má nový důvod trénovat a nový důvod nezapomínat.`,
    },
    {
      headline: "Oslabení se nekonalo",
      body: `Podle předzápasových řečí měla půlka kádru kulhat. Na hřišti to bylo ${score} a nekulhal nikdo. Trenér poraženého týmu (${targetName}) k tomu řekl jen: „Tak oslabení, jo?“`,
    },
    {
      headline: "Příště mu nevěřte",
      body: `Že je favorit někdo jiný, tvrdil ${who} každému, kdo se ptal. Skončilo to ${score}. ${targetName} si novinový výstřižek schoval na odvetu.`,
    },
    {
      headline: "Herecký výkon kola",
      body: `Cenu za nejlepší předzápasové divadlo získává ${who}. Lkal, vzdychal a vyhrál ${score}. Diváci tleskali, ${targetName} ne.`,
    },
  ]);
}

/** Titulek výroku před zápasem. `when` = „před 8. kolem“ nebo „před zápasem“. */
const STATEMENT_HEADLINES: Record<"respect" | "provoke" | "humble", ReadonlyArray<(names: RelationNames, when: string) => string>> = {
  respect: [
    (n) => `Před zápasem: ${n.myName} smeká`,
    (n, when) => `${n.myName} ${when} chválí soupeře`,
    (n, when) => `Klobouk dolů ${when}: ${n.myName} nešetří uznáním`,
    (n) => `Slušnost ještě nevymřela. Mluví ${n.myName}`,
    (n, when) => `${n.myName} ${when}: „Vážím si jich“`,
  ],
  provoke: [
    (n, when) => `PŘESTŘELKA: ${n.myManager} provokuje ${when}`,
    (n, when) => `${n.myName} ${when} přilévá olej do ohně`,
    (n, when) => `Ostrá slova ${when}. Trenér ${n.myName} si servítky nebere`,
    (n) => `${n.myName} píchá do vosího hnízda`,
    (n, when) => `Bude dusno: ${n.myName} ${when} popichuje`,
  ],
  humble: [
    (n) => `${n.myName} hraje chudáčka`,
    (n, when) => `${n.myName} ${when} sype popel na hlavu`,
    (n) => `„My nic nemáme.“ ${n.myName} se dělá malým`,
    (n, when) => `Skromnost, nebo divadlo? Trenér ${n.myName} ${when}`,
    (n, when) => `${n.myName} ${when} klopí oči`,
  ],
};

export function statementHeadline(tone: "respect" | "provoke" | "humble", names: RelationNames, round: number | null | undefined): string {
  return pick(STATEMENT_HEADLINES[tone])(names, round != null ? `před ${round}. kolem` : "před zápasem");
}

const COUNTER_HEADLINES: ReadonlyArray<(manager: string) => string> = [
  (m) => `${m} odpovídá`, (m) => `${m} si to nenechává líbit`, (m) => `Odpověď nečekala dlouho. Mluví ${m}`,
  (m) => `${m} vrací míč na druhou půlku`, (m) => `I druhá strana má co říct: ${m}`,
];
export function counterHeadline(theirManager: string): string {
  return pick(COUNTER_HEADLINES)(theirManager);
}

const JAB_HEADLINES: ReadonlyArray<(manager: string) => string> = [
  (m) => `${m} si po zápase pouští pusu na špacír`, (m) => `Rýpnutí po závěrečném hvizdu: ${m} má jasno`,
  (m) => `${m} přisazuje, i když je dohráno`, (m) => `Zápas skončil, slova ne. Mluví ${m}`, (m) => `${m} neudrží jazyk za zuby ani po zápase`,
];
export function jabHeadline(myManager: string): string {
  return pick(JAB_HEADLINES)(myManager);
}

const AD_REVEALED: ReadonlyArray<(target: string, author: string) => { headline: string; body: string }> = [
  (t, a) => ({ headline: "Redakce má jasno: anonym nebyl anonym", body: `Jedovatý inzerát, který mířil na tým ${t}, podal podle dobře informovaných zdrojů sám trenér ${a}. „Platil dvacetikorunama z kasičky,“ směje se redaktor. Na okrese se tohle nedělá.` }),
  (t, a) => ({ headline: "Inzerát měl autora. Známe ho", body: `Paní z podatelny si pamatuje všechno. Inzerát proti týmu ${t} jí podal na přepážku trenér ${a} a ještě chtěl účtenku.` }),
  (t, a) => ({ headline: "Kdo psal inzerát? Rukopis promluvil", body: `Lístek s inzerátem na tým ${t} ležel v redakci na nástěnce, dokud ho někdo nepoznal. To písmo má jediný člověk v okrese: trenér ${a}.` }),
  (t, a) => ({ headline: "Anonymní inzerát? Ani náhodou", body: `Tým ${t} se může přestat ptát. Inzerát zaplatil trenér ${a} a podepsal se na složenku. Celým jménem.` }),
];
export function adRevealedNews(targetTeam: string, authorManager: string): { headline: string; body: string } {
  return pick(AD_REVEALED)(targetTeam, authorManager);
}
