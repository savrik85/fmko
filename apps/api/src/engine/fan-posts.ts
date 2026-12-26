/**
 * Tribuna — jak zní fanoušci, když o klubu píšou.
 *
 * Katalog šablon a hlasů. Bez DB a bez modelu: příspěvek se skládá ze šablony,
 * kterou vybere deterministický RNG ze seedu události. Dvakrát zpracovaný zápas
 * tedy napíše totéž a nestojí to nic.
 *
 * Proč vlastní vrstva a ne prostý výpis událostí: nálada party je číslo, které
 * si nikdo neumí představit. „Kotel má náladu 34" nic neřekne — „zase to samý,
 * doma s posledním a bez šance" ano.
 */

import type { FanGroupKind } from "./fan-groups";
import type { ClubEventKind } from "./fan-reactions";

export type PostTone = "pozitivni" | "negativni" | "neutralni";
export type PostTopic = "club_event" | "incident" | "zapas" | "oblibenec" | "rivalita";
export type AuthorKind = "vudce" | "fanousek" | "novinar" | "rival" | "klub";

/**
 * Jak která parta mluví. Používá se na jména účtů i na výběr šablon —
 * pamětník nepíše jako devatenáctiletý z kotle.
 */
export const HLAS_PARTY: Record<FanGroupKind, { handle: string; podpis: string }> = {
  kotel: { handle: "kotel", podpis: "kotel za brankou" },
  stamgasti: { handle: "hospoda", podpis: "od výčepu" },
  rodiny: { handle: "tribuna", podpis: "hlavní tribuna" },
  pametnici: { handle: "pametnik", podpis: "chodím sem od nepaměti" },
  parta_z_okoli: { handle: "prespolni", podpis: "přespolní" },
};

/** Přezdívky běžných fanoušků — deterministicky vybrané, ne generovaná jména. */
export const PREZDIVKY: readonly string[] = [
  "Karel z rohu", "Mirek 07", "Alena", "Děda Vondra", "Honza od pily", "Zuzka", "Šroubek",
  "Bohouš", "Láďa z montovny", "Jiřka", "Kuba", "Pan Šimon", "Venca s termoskou", "Marta",
  "Olda z brány 2", "Pavlína", "Pepa od plotu", "Véna", "Fanda 1971", "Maruška z bufetu", "Standa",
  "Zdenda", "Lojza", "Bára", "Ota", "Jarda s bubnem", "Milan", "Hanka", "Tonda", "Radek", "Iva",
  "Franta od vedle",
];

export interface PostSablona {
  tone: PostTone;
  /** `{co}`, `{kdo}`, `{klub}`, `{soupeř}` se nahrazují z payloadu. */
  texty: readonly string[];
  /** Které party tohle napíšou. Prázdné = kterákoli. */
  party?: readonly FanGroupKind[];
}

/**
 * Reakce na dění kolem klubu. Klíče jsou tytéž jako v `CLUB_EVENTS`, takže
 * co hne náladou, se objeví i na síti — a nemůže vzniknout událost, o které
 * se nepíše, ani příspěvek o něčem, co se nestalo.
 *
 * Každý blok drží aspoň pět vět. K jedné věci se ozvou dvě party a stav klubu
 * trvá i týden, takže ze dvou variant vznikaly na zdi dvojníci.
 */
export const PRISPEVKY_K_UDALOSTEM: Partial<Record<ClubEventKind, PostSablona[]>> = {
  prodej_opory: [
    { tone: "negativni", party: ["kotel", "parta_z_okoli"], texty: [
      "Takže {co} je pryč. Gratuluju vedení, tohle byl fakt tah. 🤡",
      "{co} se prodává uprostřed sezóny. Za koho nás mají?",
      "{co} odchází a my se máme tvářit, že je to plán.",
      "Někdo mi vysvětlete, jak nám tenhle odchod pomůže. {co} byl jistota. Počkám.",
      "{co} pryč. Za ty peníze si vedení koupí klid, my ne.",
      "{co} je prodaný. Příště rovnou celá kabina, ať to má rychlý spád.",
      "{co} si balí a já si balím šálu. Aspoň na týden.",
      "{co} je pryč. Kdo teď bude dělat rozdíl, pokladník?",
      "Ráno jsem si to četl třikrát. {co} opravdu končí.",
      "{co} odchází. Peníze na účtu góly nedají.",
      "Dres mám podepsaný. {co} u nás skončil a já ho stejně nosit nepřestanu.",
      "{co} pryč a v kotli je ticho. To je horší než pískot.",
    ] },
    { tone: "negativni", party: ["stamgasti", "pametnici"], texty: [
      "{co} odchází. Škoda, takoví se hned tak nenajdou.",
      "{co} si odnesl kus mužstva. Doufám, že ty peníze někam dají.",
      "{co} byl pro tenhle klub víc než jméno v sestavě.",
      "{co} byl ten rozdíl. Bude to jiné, snad ne horší.",
      "Chápu, že klub peníze potřebuje. Ale na tu sestavu se bude koukat blbě.",
      "{co} jde o dům dál. Přeju mu to, nám už míň.",
      "{co} tu nechal pořádný kus práce. Děkuju.",
      "Přijde někdo jiný, vždycky přišel. {co} se ale nahradí těžko.",
      "{co} odchází. U výčepu se o ničem jiném nemluví.",
      "{co} si odchod zasloužil po svém. My jsme si zasloužili vědět to dřív.",
    ] },
  ],
  odchod_legendy: [
    { tone: "negativni", texty: [
      "{co} končí. Nebudu psát nic dalšího, nemám co.",
      "{co} dneska odešel. Tomu se nedá říkat přestup, tomu se říká konec éry.",
      "{co} pověsil kopačky na hřebík. Kdo ho nezažil, nepochopí.",
      "{co} odchází a bere si s sebou kus historie. Díky za všechno.",
      "{co}. Na tuhle větu čekal celý okres a nikdo ji slyšet nechtěl.",
      "{co} končí. Dneska se v hospodě pije beze slov.",
      "{co} už nenastoupí. Kdo teď mladým řekne, jak se to dělá?",
      "{co}. Hrál, i když to bolelo. Dneska to bolí nás.",
      "{co} odchází. Číslo na zádech si vezme jiný, místo ne.",
      "Kluk má doma jeho plakát a sundat ho nedá. {co} dneska skončil.",
      "{co} se loučí. Tleskal jsem doma v kuchyni.",
    ] },
  ],
  posila: [
    { tone: "pozitivni", texty: [
      "{co} v našem dresu. No konečně něco. 💪",
      "{co} bere naše barvy. Tak ať to ukáže.",
      "{co} prý podepsal. Uvidíme na hřišti.",
      "{co} je tady. Slibovat umí každý, hraje se od výkopu.",
      "{co} u nás. Kdo ho viděl hrát, ať napíše, jestli se máme těšit.",
      "{co} podepsal. Vedení aspoň jednou udělalo, co se čekalo.",
      "{co} přichází. Kabina bude mít koho poslouchat, nebo koho prohánět.",
      "{co} je náš. Šálu dostane, zbytek si musí zasloužit.",
      "{co} si vybral nás. To se počítá.",
      "Tak {co}. Jdu se podívat, jak umí běhat dozadu.",
      "{co} na soupisce. Konečně důvod přijít včas.",
      "{co} mezi námi. Vítej, záchody jsou vlevo a sudí je vždycky slepý.",
    ] },
  ],
  propusteni: [
    { tone: "neutralni", texty: [
      "{co} v kádru končí. Nikoho to snad nepřekvapilo.",
      "{co} jde pryč. Přeju mu, ať se chytne jinde.",
      "{co} skončil. Chvíli to trvalo, ale stalo se.",
      "{co} u nás končí. Bez zloby, prostě to nesedlo.",
      "{co} má padáka. Kabina bude vědět nejlíp, jestli právem.",
      "{co} už tu není. Šálu si nechat může.",
      "{co} dostal volnou cestu. Někdy je to lepší pro oba.",
      "{co} odchází potichu. Aspoň poděkovat se mu mělo.",
      "Četl jsem, že {co} skončil. Ani jsem nevěděl, že ještě hrál.",
      "{co} jde jinam. Místo v sestavě je volné, hlásím se.",
      "{co} u nás končí. Život jde dál a trénink taky.",
    ] },
  ],
  zdrazeni_vstupneho: [
    { tone: "negativni", texty: [
      "{co}. Za tenhle fotbal. Vážně?",
      "Zdražili. Dobrý, tak si to zaplatím, ale ať to vidím.",
      "Nejdřív výkony, pak ceny. Ne naopak.",
      "{co}. Za ty peníze čekám aspoň, že se bude makat.",
      "Vstupné nahoru, tabulka dolů. Hezká kombinace.",
      "Zdražení beru, když za to něco bude. Zatím nevidím co.",
      "{co}. Klobása už stála víc než zápas, teď je to zase vyrovnané.",
      "{co}. Žena říká, ať zůstanu doma. Poprvé jsem zaváhal.",
      "Zdražili vstup. Budu fandit o to hlasitěji, ať se mi to vrátí.",
      "{co}. Snad to uvidíme na trávníku a ne na fakturách.",
      "{co}. Najednou má přes plot krásný výhled půlka vsi.",
    ] },
  ],
  zlevneni_vstupneho: [
    { tone: "pozitivni", texty: [
      "Slevnili vstup. To se cení, přivedu kluky z práce.",
      "{co}, za to se dá jít i na horší zápas. Dobrý krok.",
      "Levnější vstup. Konečně krok k lidem.",
      "{co}. Vezmu kluka i souseda, za tohle se to vyplatí.",
      "Díky za slevu. Na tribuně nás bude víc, to je jistý.",
      "{co}. Co ušetřím, projím u stánku. Klub neprodělá.",
      "Vstup je levnější. Tchán už nemá výmluvu.",
      "{co}. Takhle se dělá plná tribuna.",
      "Zlevnili a ještě to řekli slušně. Zaznamenávám.",
      "{co}. Beru celou rodinu, i když nechce.",
    ] },
  ],
  prejmenovani_klubu: [
    { tone: "negativni", party: ["pametnici", "kotel"], texty: [
      "{co}. Můj děda by to jméno nevyslovil.",
      "Tolik let jsme byli jedno jméno. Teď jsme reklama.",
      "{co}. Na dres si to nalepím, do srdce ne.",
      "Přejmenovat si to můžete jak chcete, v hospodě se tomu bude říkat po starém.",
      "{co}. Ptal se někdo lidí, co sem chodí?",
      "Nové jméno, staré problémy.",
      "{co}. Chorál se nám teď nerýmuje.",
      "{co}. Vyšívat novou šálu nebudu, na to mám starou moc rád.",
      "Na dědově hrobě je starý znak. Ten nám nikdo nepřejmenuje.",
      "{co}. Snad za to aspoň bylo dobře zaplaceno.",
      "Řekl jsem to nahlas u oběda a nikdo nevěděl, o kom mluvím. {co}.",
    ] },
  ],
  prejmenovani_stadionu: [
    { tone: "negativni", party: ["pametnici", "stamgasti"], texty: [
      "{co}. Pro mě to bude pořád hřiště.",
      "Přejmenovali nám hřiště. Budu tam chodit stejně, ale říkat to nebudu.",
      "{co}. Ať na bráně visí co chce, doma je doma.",
      "Nový název hřiště. Trávník z toho lepší nebude.",
      "{co}. Snad z toho klub aspoň něco má.",
      "{co}. Autobusák stejně hlásí starou zastávku.",
      "{co}. Krtkům je to jedno a mně taky.",
      "Nová cedule, staré louže. {co}.",
      "{co}. Než si na to zvyknu, bude to zase jinak.",
      "Domluvili jsme se u piva, že se bude říkat pořád stejně.",
    ] },
  ],
  vyrazeni_z_poharu: [
    { tone: "negativni", texty: [
      "Konec v poháru. Aspoň se soustředíme na ligu, no.",
      "Vypadli jsme. Zase.",
      "Tohle byla šance a je pryč.",
      "Pohár skončil. Bylo to hezké, dokud to trvalo.",
      "Konec. Nikdo nečekal zázrak, ale tohle bolí.",
      "Pohár je pryč. Zbývá tabulka, a ta nevypadá o moc líp.",
      "Pohár nám zamával. Ani jsme mu nestihli zamávat zpátky.",
      "Vypadli jsme a autobus domů byl ten nejtišší.",
      "Nevyšlo to. Pohárový sen má letos krátkou stopáž.",
      "Pohár bez nás. Přijde o nejlepší kotel.",
      "Vyřazeni. Jdu si vymazat ten volný den z kalendáře.",
      "Je po poháru. Tak příště, jako vždycky.",
      "Konec poháru. Kluci si sedli na trávník a my na schody.",
    ] },
  ],
  postup_v_poharu: [
    { tone: "pozitivni", texty: [
      "Postup! Na tohle se čekalo. 🔥",
      "Jdeme dál! Kdo přijede příště?",
      "Pohár nás baví. Konečně něco, na co se jezdí.",
      "Postoupili jsme. Ať si nás los nešetří.",
      "Další kolo! Beru si volno a jedu.",
      "Tohle je ta sezóna, kdy pohár dojedeme dál než obvykle. Věřím tomu.",
      "Postup! Kdo má autobus, ať se ozve.",
      "Jsme dál. Dneska se spát nebude.",
      "Pohár jede dál a my s ním. 🏆",
      "Další kolo máme jistý. Hlasivky ne.",
      "Postupujeme! Volal jsem i tchyni.",
      "Prošli jsme dál. Kdo nám nevěřil, platí rundu.",
      "Pohár má kouzlo. Hlavně když se vyhrává.",
    ] },
  ],
  serie_vyher: [
    { tone: "pozitivni", texty: [
      "Tohle už není náhoda. Klobouk dolů. 🟢",
      "Nepamatuju, kdy jsme naposledy takhle jeli. Užívám si to.",
      "Trenér to dal dohromady. Uznávám.",
      "Vyhrává se. Nechci to zakřiknout, ale do tabulky koukám každý den.",
      "Takhle to má vypadat. Jen ať to vydrží.",
      "Kdo tvrdil, že na to nemáme, ať se ozve teď.",
      "{co}! Soused přestal zdravit, fandí jinam. 😄",
      "{co}. Nosím pořád stejné ponožky a prát je nebudu.",
      "{co}. Kdo to zakřikne, platí celé hospodě.",
      "Vyhráváme tak dlouho, že jsem si na to skoro zvykl.",
      "{co}. Fronta na klobásu je teď delší než loni celá tribuna.",
      "Zase výhra. Děti si myslí, že je to normální. Nechám je při tom.",
    ] },
  ],
  serie_proher: [
    { tone: "negativni", texty: [
      "Kolikátá už to je? Přestal jsem počítat.",
      "Chodím tam pořád, ale baví mě to čím dál míň.",
      "Někdo za to musí vzít zodpovědnost.",
      "Takhle se to dál nedá. Tečka.",
      "Chodím sem roky a tohle je nejhorší, co pamatuju.",
      "Prohra za prohrou. Na tribuně to už nikdo nekomentuje, jen se odchází.",
      "{co}. Už si to ani nepíšu.",
      "{co}. Šálu nosím dál, jen pod bundou.",
      "{co}. Kdo za to může, ať se přihlásí. Fronta začíná u kabin.",
      "Další porážka. Pes už se mnou na fotbal nechce.",
      "{co}. Přijdu zase, ale ať se mě nikdo neptá proč.",
      "Prohráváme a nikdo neví proč. Já mám asi deset teorií.",
    ] },
  ],
  rozhovor_kritika: [
    { tone: "pozitivni", party: ["kotel", "stamgasti", "parta_z_okoli"], texty: [
      "Trenér řekl o sudím přesně to, co jsme křičeli my. 👏",
      "Konečně to někdo řekl nahlas. Sudí nás řezal a viděl to každý.",
      "Za tenhle rozhovor má u kotle pivo. Sudí má píšťalku.",
      "Trenér se ozval. Kdyby mlčel, píská se nám tak i příště.",
      "Četl jsem to dvakrát a pokaždé s větší chutí. Přesně tak to bylo.",
      "Pokuta možná přijde. Vybereme se na ni.",
      "Tohle nebyl ofsajd ani v pohádce. Díky, že to někdo řekl do novin.",
      "Trenér nemlčel. U nás se to cení víc než bod.",
    ] },
    { tone: "negativni", party: ["pametnici", "rodiny"], texty: [
      "Na sudího se svádí vždycky. Za nás se podala ruka a šlo se domů.",
      "Sudí je taky jen člověk, co vstal od oběda.",
      "Číst v novinách, jak trenér nadává na sudího, to mi radost nedělá.",
      "Děti se pak ptají, jestli se na pana rozhodčího smí křičet taky.",
      "Pískat to nikdo nechce a potom se divíme.",
      "Místo řečí o sudím bych radši slyšel, co my příště uděláme líp.",
    ] },
  ],
  rozhovor_obhajoba: [
    { tone: "pozitivni", party: ["pametnici", "rodiny", "stamgasti"], texty: [
      "Trenér se zastal rozhodčího. To se dneska nevidí. 👏",
      "Slušná slova o sudím v novinách. Vystřihl jsem si to.",
      "Tohle je sportovní chování. Klobouk dolů, trenére.",
      "Místo výmluv na sudího slušnost. Takhle se má klub ukazovat.",
      "Kdyby takhle mluvili všichni, bude mít kdo pískat.",
      "Trenér uznal, že sudí to neměl lehké. Souhlasím a taky jsem křičel.",
      "Dětem jsem to přečetl nahlas. Ať vědí, že to jde i bez nadávání.",
      "Po takovém rozhovoru se nestydím říct, komu fandím.",
    ] },
    { tone: "negativni", party: ["kotel", "parta_z_okoli"], texty: [
      "Trenér se zastal sudího. Toho samého, co nás řezal. 🙄",
      "Sudí má nového obhájce a je to bohužel náš trenér.",
      "Kdo se zastane nás? Trenér už stojí u rozhodčího.",
      "Hezky řečeno, jen by to chtělo říct i to, co jsme viděli my.",
      "Příště ať si sudí sedne rovnou na naši lavičku.",
      "Slušnost je hezká věc. Penalta by byla hezčí.",
      "Chápu, že se nemá nadávat. Děkovat jsme ale nemuseli.",
    ] },
  ],
  vylepseni_kotle: [
    { tone: "pozitivni", party: ["kotel", "parta_z_okoli"], texty: [
      "Nový sektor! Konečně je kam postavit bubny. 🥁",
      "Tohle vedení nemuselo. Uznávám a děkuju.",
      "Kotel dostal, co potřeboval. Bude to slyšet.",
      "Konečně se něco udělalo pro lidi, co chodí za každého počasí.",
      "Od příštího zápasu to bude jiná.",
      "Sektor jako víno. Teď ho ještě naplnit a rozeřvat.",
      "Konečně máme kam pověsit plachtu, aby na ni bylo vidět.",
      "Přišel jsem se podívat jen na chvilku a už si škrábu jméno do zábradlí. Teda v duchu.",
      "Klub na nás myslel. My na něj budeme myslet devadesát minut.",
      "Nový kotel, staré hlasivky. Snad to vydrží oboje.",
    ] },
  ],
};

/** Reakce na výtržnost — píše se o nich, i když je způsobil někdo jiný. */
export const PRISPEVKY_K_VYTRZNOSTEM: Record<string, PostSablona[]> = {
  pyro: [
    { tone: "pozitivni", party: ["kotel"], texty: [
      "Bylo to vidět až do vsi. 🔥",
      "Za tohle se platí, ale stálo to za to.",
      "Kdo tam nebyl, ať nekecá. Vypadalo to skvěle.",
      "Fotky kolují po celém okrese. O to šlo.",
      "Pokuta přijde, vzpomínka zůstane.",
      "Krásně to hořelo a nikomu se nic nestalo.",
      "Dým šel přesně, kam měl. Tedy všude.",
      "Na takové choreo se nezapomíná. Ani na výborové schůzi.",
      "Oči slzí ještě teď. Dojetím i dýmem.",
    ] },
    { tone: "negativni", party: ["rodiny", "pametnici"], texty: [
      "Zase ten dým. Beru sem vnoučata, ne na demonstraci.",
      "Chápu, že je to hezké. Nechápu, proč to platíme všichni.",
      "Půl hodiny jsem neviděl na hřiště. Díky, kluci.",
      "Malá kašlala až domů. Pro mě za mě ať si to zapálí za vsí.",
      "Hezké to bylo. Účet za to hezký nebude.",
      "Bundu peru potřetí a pořád voní jak silvestr.",
      "Kluk se bál a já mu neuměl vysvětlit, proč to dělají.",
      "Zápas jsem viděl. Teda ty části, kde nefoukalo na nás.",
      "Jestli chcete ohňostroj, počkejte si na pouť.",
    ] },
  ],
  bitka_kotle: [
    { tone: "negativni", party: ["rodiny", "pametnici", "stamgasti"], texty: [
      "Rvačka u plotu. Fakt jsme si tohle přáli?",
      "Přerušený zápas kvůli partě idiotů. Gratuluju.",
      "S dětma jsme odešli o půli. Díky, kluci.",
      "Kvůli deseti lidem bude mít ostudu celý klub.",
      "Tohle už není fotbal. To je hospodská rvačka s tribunou.",
      "Přišel jsem na fotbal a viděl jsem boj o pytel šál.",
      "Soused má monokl a tvrdí, že šel jen pro pivo.",
      "Zítra se budeme všichni tvářit, že jsme byli jinde.",
      "Děti se ptaly, kdo vyhrál. Řekl jsem, že nikdo.",
    ] },
    { tone: "neutralni", party: ["kotel"], texty: [
      "Nezačali jsme to my. Tečka.",
      "Kdo přijede dělat bordel k nám, ať počítá s tím, co přijde.",
      "Bránili jsme svoje. Na to se nikdo ptát nebude.",
      "Ať si napíšou, co chtějí. My víme, jak to bylo.",
      "Nikdo z nás si to nevymyslel. Přijeli hotoví.",
      "Šálu jsme uhájili. Víc k tomu nebude.",
      "Kdo tam nebyl, nesuďte. Kdo tam byl, mlčte.",
      "Přišli si pro to až k nám. Dostali to.",
      "Nejsme na to pyšní. Ale ustupovat se nebude.",
    ] },
  ],
  vniknuti: [
    { tone: "negativni", texty: [
      "Někdo na hřišti během zápasu. To je vrchol.",
      "Tohle nás bude stát peníze, co měly jít na kabiny.",
      "Vyběhnout na plac. Kdo to vymyslel?",
      "Za tohle zavřou sektor a bude ticho po pěšině.",
      "Deset vteřin slávy a pokuta pro celý klub.",
      "Rozběhl se přes hřiště a obešel víc lidí než naše záloha.",
      "Dvě hodiny hledal odvahu a deset vteřin rozum.",
      "Pořadatel ho honil přes půl hřiště. Aspoň někdo dneska běhal.",
      "Hrdina na minutu, ostuda na měsíc.",
    ] },
  ],
  hazeni: [
    { tone: "negativni", texty: [
      "Házet po hřišti kelímky. Rozum v tom byl jen ten ředěný.",
      "Za tohle přijde pokuta a zaplatíme ji všichni.",
      "Kdo po někom hází, ať na fotbal nechodí.",
      "Trefit sudího kelímkem není odvaha, to je blbost.",
      "Jednou to někoho trefí do oka a bude po legraci.",
      "Pivo má být ve sklenici, ne na lajně.",
      "Kelímek na hřišti. A to pivo nebylo ani dopité.",
      "Uklízet to po zápase budou zase ti, co nehází.",
      "Pomezní přišel na zápas suchý a odešel mokrý. Bez deště.",
    ] },
  ],
  pokriky: [
    { tone: "negativni", party: ["rodiny", "pametnici"], texty: [
      "To, co se dneska ozývalo, do fotbalu nepatří.",
      "Musím dceři vysvětlovat, co to křičeli. Díky.",
      "Řvát se dá i bez tohohle.",
      "Slyšel to celý stadion a nikdo se neozval. To je to horší.",
      "Za tohle se bude klub omlouvat a my se budeme stydět.",
      "Fandit se dá i tak, že se za to nestydíte před mámou.",
      "Vedle mě seděla paní s vnučkou. Odešly dřív.",
      "Kdo to začal, ať to vysvětlí doma u oběda.",
      "Hlasu máte dost, kluci. Teď ještě slova.",
    ] },
  ],
  skoda: [
    { tone: "negativni", texty: [
      "{co} Kdo to zaplatí? My. 🧾",
      "Rozbít vlastní stadion. Geniální.",
      "Za peníze na opravu mohla být půlka nového plotu.",
      "{co} Chodí se sem na fotbal, ne bourat.",
      "Opravovat to budou dobrovolníci. Ti, co to rozbili, mezi nimi nebudou.",
      "{co} Brigáda bude a já vím, kdo na ni nepřijde.",
      "{co} Tohle nám neudělal soupeř, tohle jsme si udělali sami.",
      "Děda to tam kdysi stavěl zadarmo. {co}",
      "{co} Kdo to udělal, ať si vezme lopatu a přijde.",
    ] },
  ],
  vyhrozovani: [
    { tone: "negativni", party: ["pametnici", "rodiny"], texty: [
      "Čekat na sudího u kabin je zbabělost.",
      "Za tohle nás bude nenávidět celý okres.",
      "Pískal blbě. To se řeší zápisem, ne u kabin.",
      "Až k nám nikdo nepřijede pískat, budeme vědět proč.",
      "Tohle přejde do papírů a klub si to odnese.",
      "Sudí odjížděl v doprovodu. Doprovod jsme měli dělat my, a slušně.",
      "Tohle si s klubem ponese každý, i kdo seděl doma.",
      "Chlap přijede pískat za pár korun a musí se bát o auto.",
      "Prohrát se dá i se ctí. Tohle čest nebyla.",
    ] },
  ],
};

/** Kolem zápasu — výsledek zná každý, jde o to, jak ho kdo vezme. */
export const PRISPEVKY_K_ZAPASU: Record<"vyhra" | "remiza" | "prohra" | "debakl", PostSablona[]> = {
  vyhra: [
    { tone: "pozitivni", texty: [
      "Bereme! 🟢 {co}",
      "{co} a jde se na pivo.",
      "Takhle si to představuju. {co}",
      "{co}. Vyhráno a klid v duši.",
      "Konečně zápas, po kterém se dobře spí. {co}",
      "{co}. Zaslouženě, ať si kdo chce říká co chce.",
      "Za tohle se chodí na fotbal. {co}",
      "{co}! Dneska si pustím záznam i se zvukem.",
      "Vyhráno. {co}. Kdo dneska nepřišel, prohrál.",
      "{co}. Žena poznala výsledek podle toho, jak jsem zabouchl dveře.",
      "Tohle se bude v hospodě přehrávat týden. {co}",
      "{co}. Hlas mám pryč, úsměv ne.",
      "Přišel jsem s obavami a odešel s výhrou. {co}",
      "Paráda. {co}. Klobása chutnala jako nikdy.",
      "{co}. A teď si jdu prohlédnout tabulku. Pomalu.",
      "{co}. Kluci si dneska můžou poručit.",
      "Šťastné ponožky fungují. {co}",
    ] },
  ],
  remiza: [
    { tone: "neutralni", texty: [
      "{co}. Bod dobrý, tři by byly lepší.",
      "Remíza. Z toho se nikdo neposadí.",
      "{co}. Mohlo to být lepší, mohlo to být horší.",
      "Bod bereme, ale chtělo to všechny. {co}",
      "{co}. Ani radost, ani vztek. Jen půlka obojího.",
      "Nerozhodně. Za tohle nikdo tleskat nebude.",
      "{co}. Napůl spokojený, napůl hladový.",
      "Remíza. Doma jsem řekl, že jsme neprohráli.",
      "{co}. Za bod se neděkuje, ale ani se nevrací.",
      "Ani ryba, ani rak. {co}",
      "{co}. V hospodě se kvůli tomu pohádali dva, co viděli stejný zápas.",
      "Dělba bodů a krčení ramen na tribuně. {co}",
      "{co}. Příště bych prosil o výsledek, který se dá vyprávět.",
      "Bod sem, bod tam. {co}. Uvidíme na konci sezóny.",
      "{co}. Spravedlivé to bylo. Bohužel.",
      "Remíza. Pivo stejně stojí jako po výhře.",
    ] },
  ],
  prohra: [
    { tone: "negativni", texty: [
      "{co}. Nemám slov.",
      "Zase nic. {co}",
      "{co}, a to jsme na to měli.",
      "{co}. Kolikrát ještě?",
      "Prohra jako řemen. {co}",
      "{co}. Chce to změnu, jinak to bude ještě horší.",
      "Dneska jsem měl zůstat doma. {co}",
      "{co}. Domů jsem šel oklikou.",
      "Prohráli jsme. {co}. Klobása byla dobrá.",
      "{co}. Kluk se ptal proč. Nevěděl jsem.",
      "{co}. Dneska na mě radši nikdo nemluvte.",
      "Zase pro nic. {co}. A příště zase přijdu, znám se.",
      "{co}. Tabulku dneska neotevírám.",
      "{co}. Soused z vedlejší vsi už troubil před barákem.",
      "Fandit jsme uměli, hrát dneska ne. {co}",
      "{co}. Do rána to vyspím. Do příštího zápasu možná.",
      "Nešlo to. {co}. Hlavy nahoru, příště líp.",
    ] },
  ],
  debakl: [
    { tone: "negativni", texty: [
      "{co}. Tohle byla ostuda, ne zápas.",
      "Po {co} bych se na jejich místě styděl do dresu obléct.",
      "{co}. Kdo odešel o půli, udělal dobře.",
      "Takhle vysoko jsme neprohráli roky. {co}",
      "{co}. Tohle bude bolet ještě dlouho.",
      "Za {co} se omluvit nestačí.",
      "{co}. Vypnul jsem si telefon a zatáhl závěsy.",
      "{co}. Ukazatel skóre si zasloužil přestávku.",
      "Tohle nebyl zápas, to byla inventura. {co}",
      "{co}. Pes se na mě díval, jako by u toho byl.",
      "{co}. Kdo z toho najde něco pozitivního, má u mě pivo.",
      "Přestal jsem počítat dřív než rozhodčí. {co}",
      "{co}. Příště přijdu v převleku.",
      "Dneska se nehledá viník. Dneska se hledá jáma. {co}",
    ] },
  ],
};

/** Když se mění miláček nebo otloukánek. */
export const PRISPEVKY_K_OBLIBENCUM: Record<"oblibenec" | "otloukanek", PostSablona[]> = {
  oblibenec: [
    { tone: "pozitivni", texty: [
      "{kdo} je novej šéf. {co}",
      "{kdo}. Tohle jméno chci mít na zádech dresu. {co}",
      "{kdo}. Konečně někdo, za koho se dá řvát.",
      "{kdo} si tribunu koupil. {co}",
      "{kdo}. Za toho dám ruku do ohně.",
      "{kdo}. Kdyby takhle makali všichni, jsme nahoře.",
      "{kdo}. Dětem na dvoře už se říká podle něj.",
      "{kdo} má u nás otevřený účet na pivo. {co}",
      "{kdo}. Na tomhle klukovi se dá stavět. {co}",
      "{kdo} hraje tak, jak bychom chtěli hrát my. {co}",
      "{kdo}. Kdo na něj řekne křivé slovo, ten nesedí u nás.",
      "{kdo}. Vyšívám mu jméno na šálu. {co}",
    ] },
  ],
  otloukanek: [
    { tone: "negativni", texty: [
      "{kdo}. {co}",
      "Nechci nikoho jmenovat, ale {kdo}. {co}",
      "{kdo} zase. {co}",
      "{kdo}. Takhle dál ne. {co}",
      "{kdo}. Ať se chytne, nebo ať to přenechá jinému.",
      "{kdo}. U nás si to musí teprve odpracovat. {co}",
      "{kdo} má na tribuně hodně co napravovat. {co}",
      "{kdo}. Zkouším ho mít rád, ale nejde to. {co}",
      "{kdo}. Povzdech se ozval přes celé hřiště. {co}",
      "{kdo}. Jeden dobrý zápas a beru to zpátky. {co}",
    ] },
  ],
};

/**
 * Názor na to, jak se hraje.
 *
 * Kotel nechce jen výsledky, chce vidět fotbal. Nakopávaná mu vadí i při
 * výhrách, presink se mu líbí i při prohře. Štamgasti to berou pragmaticky.
 */
export const PRISPEVKY_K_TAKTICE: Record<string, PostSablona[]> = {
  long_ball: [
    { tone: "negativni", party: ["kotel", "parta_z_okoli"], texty: [
      "Nakopnout to dopředu a modlit se. To je náš plán? 🙄",
      "Za tohle se chodí na hřiště koukat? Balon nad hlavou celý zápas.",
      "Dvacet nákopů a jeden vyhraný souboj. Skvělá taktika.",
      "Nejlepším hráčem zápasu byl vítr.",
      "Kopat to dopředu umí každý. Fotbal je něco jiného.",
      "Balon letěl nahoru tak často, že má nárok na letenku.",
      "Naše záloha se dneska dívala na oblohu.",
      "Kdyby se počítaly góly za plot, vedeme ligu.",
      "Nákop, hlavička, ztráta. A ještě jednou, ať si to pamatujeme.",
    ] },
    { tone: "neutralni", party: ["stamgasti", "pametnici"], texty: [
      "Hezké to není, ale body to nosí. Zatím.",
      "Na tenhle trávník je to možná jediná cesta.",
      "Krása to není. Vyhrát se tak ale dá.",
      "Hlavně ať to funguje. Na koukání to bude horší.",
      "Dlouhý balon naučil fandit i mého dědu. Ať se na něj nenadává.",
      "Stará škola. Dopředu a za tím.",
      "Není to na plakát, ale je to na body.",
      "Rovně, daleko, jednoduše. Aspoň to všichni pochopí.",
      "Nakopnout to umíme. Teď ještě, aby tam někdo doběhl.",
    ] },
  ],
  defensive: [
    { tone: "negativni", party: ["kotel"], texty: [
      "Deset lidí vzadu a čekat. Tomuhle fandit nejde.",
      "Hrajeme doma. DOMA. A bráníme.",
      "Bránit se dá i s jedním útočníkem vepředu.",
      "Bod z nuly. Chápu to, bavit mě to nebude.",
      "Zalezli jsme od první minuty. Proti komu?",
      "Autobus před brankou by měl aspoň okna.",
      "Půlící čáru jsme dneska viděli hlavně z dálky.",
      "Bráníme tak poctivě, že jsem si zdřímnul.",
      "Brankář soupeře si mohl přinést křížovku.",
    ] },
  ],
  possession: [
    { tone: "neutralni", texty: [
      "Držíme balon, dobře. A kdy vystřelíme?",
      "Sedmdesát procent držení a nula na tabuli. Super.",
      "Přihrávky dozadu se do statistik počítají taky, koukám.",
      "Pěkně to kolujeme. Škoda, že před vápnem to končí.",
      "Držení balonu body nedává.",
      "Balon máme my. Radost má soupeř.",
      "Kdyby se hrálo na počet přihrávek, slavíme titul.",
      "Tak dlouho si to dáváme, až jsem zapomněl, na kterou bránu útočíme.",
      "Hezky se na to kouká. A pak se kouká na skóre.",
      "Trpělivost máme. Teď ještě střelu.",
    ] },
  ],
  pressing: [
    { tone: "pozitivni", party: ["kotel", "parta_z_okoli"], texty: [
      "Takhle! Vysoko, nahoru, nedat jim dýchnout. 🔥",
      "Tohle se dá fandit. Konečně.",
      "Presink celý zápas. Kondice tam je, to se musí nechat.",
      "Nedali jim vydechnout. Takhle chci koukat každý týden.",
      "Když se takhle maká, odpustí se i prohra.",
      "Soupeř neměl čas ani si utáhnout tkaničky.",
      "Lítali po nich jak vosy na koláč.",
      "Od začátku nahoře a bez oddechu. Skoro jsem se zadýchal taky.",
      "Takhle napadat, to chce plíce i srdce. Kluci mají oboje.",
    ] },
  ],
  offensive: [
    { tone: "pozitivni", texty: [
      "Jdeme si pro to. Přesně tak to má být.",
      "Útočíme. Klidně to prohrajeme, ale takhle.",
      "Dopředu a ať to má šťávu. Na to lidi chodí.",
      "Riskujeme, ale aspoň se něco děje.",
      "Za tohle se platí vstupné.",
      "Hrajeme dopředu a já konečně stojím na špičkách.",
      "Raději čtyři tři než nula nula. Děkuju.",
      "Brány se střídaly tak rychle, že jsem nestíhal pít.",
      "Všichni dopředu. Vzadu zbyl gólman a modlitba.",
      "Tohle je fotbal, kvůli kterému se nechává oběd nedojedený.",
    ] },
  ],
};

/** Kolik toho tým dává. Střelecká bída i smršť stojí za zmínku. */
export const PRISPEVKY_KE_STRELBE: Record<"bida" | "sucho" | "smrst", PostSablona[]> = {
  bida: [
    { tone: "negativni", texty: [
      "{co} za pět zápasů. Pět. Zápasů.",
      "Kdybychom dávali góly, byli bychom nahoře. Jenže je nedáváme.",
      "Někdo by měl klukům ukázat, kde je branka.",
      "{co}. To dá střelec za jeden zápas.",
      "Šance jsou, góly ne. Pořád dokola.",
      "Potřebujeme útočníka. To ví celá ves, jen vedení ne.",
      "{co} za posledních pět zápasů. Soupeřův gólman nám děkuje.",
      "Tyčky máme trefené všechny. Zbývá to mezi nimi.",
      "{co}. Na účtence z bufetu mám vyšší čísla.",
      "Střílíme tak, že se bojí jen ptáci.",
      "Před brankou nám pokaždé dojde benzín.",
      "{co} za pět zápasů. Kdo je dal, má u mě pivo. Moc mě to stát nebude.",
    ] },
  ],
  sucho: [
    { tone: "negativni", party: ["kotel", "stamgasti"], texty: [
      "Zase nula. Doma. 😤",
      "Gól jsem naposled viděl v televizi.",
      "Nula. Zase. Aspoň gólman má klid.",
      "Kdo dá příští gól, tomu platím rundu.",
      "Bez gólu se vyhrát nedá. Tohle vysvětlovat nemusím.",
      "Pět zápasů bez gólu. Už ani nevím, jak se u nás slaví.",
      "Bubeník má připravené bubnování na gól. Zapadá mu prachem.",
      "Bez gólu už tak dlouho, že bych bral i vlastňák soupeře.",
      "Síť soupeře je po našich střelách jako nová.",
      "Tabuli s naším skóre by stačilo napsat jednou a nechat ji tak.",
      "Góly nám došly. Kdo ví, kde se kupují, ať píše.",
    ] },
  ],
  smrst: [
    { tone: "pozitivni", texty: [
      "{co} za pět zápasů! Tohle se sleduje samo. ⚽",
      "Útok nám šlape. Konečně je na co koukat.",
      "{co}. Kdo tvrdil, že neumíme dát gól?",
      "Takhle to má vypadat. Dopředu a bez brzdy.",
      "Na tenhle útok se jezdí i z okolních vsí.",
      "{co} za pět zápasů. To se hned tak nevidí.",
      "{co} za pět zápasů. Hlasatel už si píše jména na ruku.",
      "Bubeník prosí o náhradní paličky. {co} za pět zápasů!",
      "{co}. Na klobásu se chodí jen o poločase, jinak o něco přijdeš.",
      "Gól sem, gól tam. Teda hlavně tam. 😄",
      "{co} za pět zápasů. Soupeřova síť by chtěla příplatek.",
      "Dáváme góly i z poloviny šancí. To tu dlouho nebylo.",
      "Kdo přijde o deset minut později, přijde o dva góly.",
      "{co}. Dcera se ptala, jestli je to basketbal.",
      "Útočníci si zaslouží sochu. Zatím aspoň pivo.",
      "Střílíme tolik, že sousedi za brankou zavírají skleník.",
      "{co} za pět zápasů a pořád mají hlad. My taky.",
      "Nestíhám zpívat. Než dozpíváme jednu, padne další. ⚽",
    ] },
  ],
};

/** Když se rozhoří rivalita. */
export const PRISPEVKY_K_RIVALITE: PostSablona[] = [
  { tone: "negativni", texty: [
    "{soupeř} u nás má nevyřízené účty. Příště se uvidíme. 👀",
    "{soupeř}. Tohle se nezapomíná.",
    "{soupeř}. Na žádný zápas se netěším víc.",
    "{soupeř} si to od nás odnese. Dřív nebo později.",
    "Kdo byl na tom zápase, ten ví, proč se tu {soupeř} nenosí v lásce.",
    "{soupeř}. Datum odvety mám zakroužkované.",
    "{soupeř} má v naší hospodě vlastní šipkový terč.",
    "{soupeř}. Už to jméno mi zvedá tlak.",
    "{soupeř} přijede a bude plno, ať hrajeme kdykoli.",
    "{soupeř}. Na tenhle zápas si bere volno i pan farář.",
    "Prohrát se smí s každým. {soupeř} je výjimka.",
    "{soupeř}. Hlasivky šetřím už teď.",
  ] },
];

/**
 * „1 gól", „3 góly", „12 gólů".
 *
 * Šablony si číslo nesmějí lepit ke slovu samy, jinak z nich leze „3 gólů".
 */
export function goluTvar(n: number): string {
  if (n === 1) return "1 gól";
  return n < 5 ? `${n} góly` : `${n} gólů`;
}

/** Dosadí detaily do šablony. Chybějící klíč nechá prázdno, ne „undefined". */
export function doplnText(sablona: string, data: Record<string, string | undefined>): string {
  return sablona
    .replace(/\{co\}/g, data.co ?? "")
    .replace(/\{kdo\}/g, data.kdo ?? "")
    .replace(/\{klub\}/g, data.klub ?? "")
    .replace(/\{soupeř\}/g, data.souper ?? "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Text, který na zdi ještě nevisí.
 *
 * K jedné věci se vyjadřují dvě party ze stejného poolu a stav klubu se ze dne
 * na den nemění, takže bez tohohle čte fanoušek tutéž větu dvakrát pod jiným
 * jménem. Když jsou všechny varianty vyčerpané, vrací `null`: mlčení je lepší
 * než třetí kopie.
 *
 * Idempotenci to neohrozí. Opakovaný běh sice sáhne po jiné variantě, ale
 * `INSERT OR IGNORE` na `reference_id` ji stejně zahodí.
 */
export function vyberText(
  texty: readonly string[],
  data: Record<string, string | undefined>,
  pouzite: ReadonlySet<string>,
  roll: number,
): string | null {
  const start = Math.floor(roll * texty.length);
  let sameOpening: string | null = null;
  for (let i = 0; i < texty.length; i++) {
    const template = texty[(start + i) % texty.length];
    const t = doplnText(template, data);
    if (!t || pouzite.has(t)) continue;
    // „{kdo}. Povzdech se ozval přes celé hřiště. {co}“ se dvěma různými důvody by na zdi
    // začínalo dvakrát stejně, proto má přednost věta s neokoukaným začátkem.
    const opening = doplnText(template.split("{co}")[0], data);
    if (template.includes("{co}") && opening.length >= 25 && [...pouzite].some((u) => u.startsWith(opening))) {
      sameOpening ??= t;
      continue;
    }
    return t;
  }
  return sameOpening;
}

/**
 * Kolik lajků příspěvek dostane.
 *
 * Odvozeno od velikosti party a toho, jestli mluví z duše — souhlasný příspěvek
 * naštvané party sbírá víc než smířlivý. Číslo je ozdoba, ale nesmí být náhodné:
 * hráč podle něj čte, jak silně parta cítí.
 */
export function lajky(opts: { size: number; tone: PostTone; mood: number; roll: number }): number {
  const naladaSedi = opts.tone === "negativni" ? (100 - opts.mood) : opts.tone === "pozitivni" ? opts.mood : 50;
  const zaklad = Math.max(1, Math.round(opts.size * 0.12 * (naladaSedi / 60)));
  return Math.max(0, Math.round(zaklad * (0.6 + opts.roll * 0.8)));
}
