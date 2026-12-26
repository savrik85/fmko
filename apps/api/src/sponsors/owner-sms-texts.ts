/**
 * SMS od majitelů firem: šablony zpráv, nabídka odpovědí trenéra a odpověď majitele.
 * Čisté funkce bez DB.
 *
 * Pravidla šablon (viz paměť „generované české texty"):
 * - majitel je odesílatel, ne podmět ve větě, jeho jméno se do textu nevkládá;
 *   majitelé jsou vždy muži (generateSponsorOwner), mužský rod v první osobě sedí,
 * - trenéra texty neoslovují v minulém čase, jeho rod neznáme,
 * - počty lepí helper (`proherTvar`), ne šablona,
 * - žádná dlouhá pomlčka,
 * - fanoušek a patriot tykají, podnikatel a opatrný vykají.
 */
import { createRng } from "../generators/rng";
import { seedFromString } from "../lib/seed";
import type { OwnerPersonality } from "./owners";

export const OWNER_SMS_OCCASIONS = [
  "match_eve", "after_win", "after_loss", "losing_streak", "riot",
  "main_lost", "main_new", "season_thanks", "season_complaint", "scandal",
  "promise_kept", "promise_broken", "sponsor_terminates",
  // Protislužba za práci pro hráče (F8, sponsors/player-jobs-db.ts).
  "job_favor",
] as const;
export type OwnerSmsOccasion = (typeof OWNER_SMS_OCCASIONS)[number];

export function isOwnerSmsOccasion(v: unknown): v is OwnerSmsOccasion {
  return typeof v === "string" && (OWNER_SMS_OCCASIONS as readonly string[]).includes(v);
}

export const REPLY_TONES = ["warm", "neutral", "dismissive"] as const;
export type ReplyTone = (typeof REPLY_TONES)[number];

export function isReplyTone(v: unknown): v is ReplyTone {
  return typeof v === "string" && (REPLY_TONES as readonly string[]).includes(v);
}

/**
 * Proměnné šablon: `{skore}` z pohledu domácích („2:1"), `{serie}` = počet proher v řadě,
 * `{slib}` = popisek slibu v 1. pádě (`promiseLabel`), v šablonách vždy za dvojtečkou.
 * `{incident}` = co se v klubu stalo (`SCANDAL_INCIDENT_LABELS`), 1. pád, za dvojtečkou nebo za „jako".
 * `{player}` = jméno a příjmení hráče, kterého firma vzala do práce, 1. pád, vždy jako podmět.
 */
export interface OwnerSmsVars {
  skore?: string;
  serie?: number;
  slib?: string;
  incident?: string;
  player?: string;
}

/**
 * Průšvihy, kvůli kterým se ozve opatrný majitel, a jak o nich mluví (1. pád, malým písmenem).
 * Dřív psal „Slyšel jsem, co se u vás stalo" a nikdo nevěděl, o co jde (2026-10-30).
 * Chybí tu záměrně okradená tombola, oslava v kabině a vybraná kasa: aféra to pro firmu není.
 */
export const SCANDAL_INCIDENT_LABELS: Readonly<Record<string, string>> = {
  vloupani_sklad: "vloupání do skladu",
  vitrina: "krádež pohárů z vitríny",
  dodavka_pujcena: "klubová dodávka půjčená bez dovolení",
  dodavka_ukradena: "ukradená klubová dodávka",
  kradez_kamery: "ukradené kamery z areálu",
  kopnute_dvere: "vykopnuté dveře v klubovně",
  koleje_trakturek: "hřiště rozryté od traktůrku",
  pozar_grilu: "požár od klubového grilu",
  svetlice: "světlice na hřišti",
  zpronevera_ekonoma: "zpronevěra klubových peněz",
  utek_s_penezi: "útěk s klubovými penězi",
  vandal: "řádění vandalů v areálu",
};

type Pools = Partial<Record<OwnerPersonality, readonly string[]>>;

/**
 * Protislužba za práci pro hráče (F8). Vzor je slib pořadatelské služby: majitel o něco požádá,
 * vlídná odpověď (slib) ho potěší, odbytí nebo mlčení ho mrzí víc než jindy, vzal přece hráče.
 */
const JOB_FAVOR_TEXTS: Pools = {
  // Pomoc je dopoledne v den nejbližšího zápasu (player-jobs-db.ts scheduleSponsorHelp): hráči pak hrají unavenější.
  fan: [
    "{player} u nás maká dobře, díky za tip. Teď bych potřeboval já: stěhujeme dílnu, nepošleš mi pár kluků z týmu? Stačí dopoledne před zápasem.",
    "{player} se u nás osvědčil. Máme firemní den, přišli by kluci z týmu dopoledne před zápasem podepisovat míče?",
    "{player} je u nás spokojenej a já taky. Teď něco za něco: na firemní akci potřebuju pořadatele, půjčíš mi pár kluků na dopoledne před zápasem?",
    "{player} je u nás jak doma. Teď bych potřeboval pomoct já: stavíme pódium na firemní oslavu. Přijde pár kluků dopoledne před zápasem?",
    "{player} maká a ještě u toho zpívá. Něco za něco: potřebuju přestěhovat regály, pošleš pár kluků dopoledne před zápasem?",
  ],
  patriot: [
    "{player} u nás dělá poctivě, to se cení. Uklízíme okolí firmy, přišli by kluci z týmu dopoledne před zápasem pomoct?",
    "{player} se osvědčil, díky. Teď bych prosil já: obec chystá brigádu u hasičárny a potřebuju chlapy. Pošleš pár kluků dopoledne před zápasem?",
    "{player} si u nás zvyká dobře. Máme ve firmě výročí, udělali by kluci z týmu dopoledne před zápasem pořadatele?",
    "{player} zapadl mezi naše chlapy hned. Teď bych prosil o ruce: opravujeme klubovnu u hasičů. Přišli by kluci dopoledne před zápasem?",
    "{player} u nás dělá dobře. Teď já prosím: chystáme akci pro děti, pomohli by kluci s lavicemi dopoledne před zápasem?",
  ],
  businessman: [
    "{player} se u nás zapracoval. Teď laskavost za laskavost: máme den otevřených dveří a potřebuji pár hráčů jako pořadatele, dopoledne před vaším zápasem. Dá se to zařídit?",
    "{player} plní, co se od něj čeká. Na oplátku bych rád viděl hráče na naší firemní akci dopoledne před zápasem, podepisovat a fotit se. Domluvíme se?",
    "{player} je u nás spokojený. Teď potřebuji já: stěhujeme sklad a chybí mi lidi. Pošlete mi pár hráčů dopoledne před zápasem?",
    "S prací, kterou odvádí {player}, jsem spokojen. Potřebuji teď pomoc s inventurou, stačí pár hráčů dopoledne před zápasem. Vyjdete mi vstříc?",
    "{player} si místo zaslouží. Na oplátku: otevíráme novou provozovnu a hodili by se mi hráči na pořádek, dopoledne před zápasem. Platí?",
  ],
  cautious: [
    "{player} u nás pracuje spolehlivě, děkuji. Mohl bych vás teď poprosit o pomoc? Máme ve firmě akci a potřebuji pár lidí na pořádek, dopoledne před vaším zápasem.",
    "{player} se u nás osvědčil. Stěhujeme dílnu, pomohli by nám kluci z týmu dopoledne před zápasem? Sám to nezvládnu.",
    "{player} u nás je a jsem rád. Teď bych potřeboval laskavost: na firemní den potřebuji pořadatele z vašeho týmu, dopoledne před zápasem. Šlo by to?",
    "{player} chodí včas a to já oceňuji. Troufám si požádat: potřebuji pár rukou na vyklizení skladu, dopoledne před vaším zápasem. Šlo by to?",
    "{player} u nás nezklamal. Nerad obtěžuji, ale na firemní setkání mi chybí pořadatelé, dopoledne před zápasem. Pomohli byste?",
  ],
};

export const OWNER_SMS_TEXTS: Record<OwnerSmsOccasion, Pools> = {
  match_eve: {
    fan: [
      "Zítra jsem na tribuně! Šálu mám vypranou, hlas připravenej. Ať to kluci roztočí.",
      "Nemůžu dospat, zítra domácí zápas. Počítám s výhrou, jinak mě žena nepustí domů.",
      "Zítra fandím od první minuty. Pivo platím já, góly vy.",
      "Zítra to vypukne! V práci už dneska nikdo nic neudělal, hlavně já ne.",
      "Mám nachystanou šálu, sedák i prášky na uklidnění. Zítra na tribuně.",
      "Zítra beru na tribunu i tchána. Tak ať se je na co koukat.",
    ],
    patriot: [
      "Zítra přijdu na náš plac. Domácí hřiště je svatý, ať to kluci ví.",
      "Těším se na zítřek. Na domácí zápasy chodím od malička a pořád mě to bere.",
      "Zítra se ukážu na tribuně. Ať vidí celá vesnice, že za klubem stojíme.",
      "Zítra hrajem doma, to je pro mě svátek. Přijdu dřív, ať pozdravím lidi.",
      "Na zítřek se ptá půlka vesnice. Řekl jsem všem, ať přijdou.",
      "Zítra stojím u zábradlí jako vždycky. Ať je na co bejt pyšnej.",
    ],
    businessman: [
      "Potvrzuji zítřek. Dorazím před výkopem, po zápase bych rád probral pár věcí.",
      "Zítra jsem na zápase. Vezmu s sebou obchodního partnera, ať je na co koukat.",
      "Zítřek mám v kalendáři. Doufám, že tým předvede, za co firma platí.",
      "Zítra se uvidíme u hřiště. Rád bych si prohlédl, jak je vidět naše reklama.",
      "Na zítřek mám dvě hodiny. Věřím, že budou stát za to.",
      "Zítra beru na zápas dva kolegy. Ať odcházejí s dobrým dojmem.",
    ],
    cautious: [
      "Zítra přijdu, jak jsem slíbil. Snad bude na tribuně klid.",
      "Na zítřek se chystám. Je tam dobře zajištěné parkování a pořadatelé?",
      "Zítra dorazím. Doufám, že to bude slušné sportovní odpoledne bez průšvihů.",
      "Na zítřejší zápas přijdu včas, nerad se tlačím u vstupu.",
      "Zítra dorazím i s manželkou. Snad si sedneme někam do klidu.",
      "Zítra přijdu. Deštník beru pro jistotu tak jako tak.",
    ],
  },
  after_win: {
    fan: [
      "{skore}! Ještě teď se mi třesou ruce. Tohle byl zápas, na kterej se nezapomíná.",
      "To bylo něco! {skore} a já řval jak na lesy. Díky za pozvání.",
      "Hlas nemám, ale {skore} za to stálo. Příště beru celou rodinu.",
      "{skore}! Objímal jsem chlapa, kterýho vůbec neznám. Stálo to za to!",
      "Tak {skore}, jo? Já dneska neusnu a vůbec mi to nevadí.",
      "{skore}. Vyřiď klukům, že jsem na ně pyšnej jak na vlastní.",
    ],
    patriot: [
      "{skore}, takhle se hraje doma. Celá vesnice o tom bude mluvit týden.",
      "Krásná výhra {skore}. Na takový kluky může bejt obec hrdá.",
      "{skore} před domácími lidmi. Přesně kvůli tomuhle klub podporuju.",
      "{skore} a na návsi se dneska zpívalo. Tohle lidi potřebujou.",
      "Výhra {skore}, u kostela se o ničem jiným nemluví. Díky klukům.",
      "{skore}. Táta by z toho měl radost, chodil na každej domácí.",
    ],
    businessman: [
      "Výhra {skore}, dobrá reklama pro firmu i pro klub. Spokojenost.",
      "{skore}. Partner, který šel se mnou, byl nadšený. To se počítá.",
      "Solidní výkon, {skore}. Takhle si představuji návratnost.",
      "{skore}, gratuluji. Dnes se mi o klubu mluví velmi dobře.",
      "Výsledek {skore} jsem si dovolil poslat obchodním partnerům. Jen tak dál.",
      "{skore}. Oceňuji výkon, tohle je přesně obraz, který chci podporovat.",
    ],
    cautious: [
      "{skore}, pěkné a hlavně klidné odpoledne. Děkuji za pozvání.",
      "Výhra {skore} a žádné problémy kolem. Tak to má vypadat.",
      "Příjemný zápas, {skore}. Rád jsem se přišel podívat.",
      "{skore}. Musím přiznat, že jsem se nakonec uvolnil a tleskal.",
      "Hezké odpoledne a výhra {skore}. Bál jsem se zbytečně.",
      "{skore}, slušní lidé kolem a teplý čaj. Víc nepotřebuji.",
    ],
  },
  after_loss: {
    fan: [
      "{skore}. Bolí to jak kopanec do holeně. Co se to tam dneska dělo?",
      "Prohra {skore}, to jsem teda nečekal. Řekni mi, že příště to bude jinak.",
      "{skore}... Cestou domů jsem nepromluvil ani slovo. Co na to kabina?",
      "{skore}. Řízek mi doma vystydl, neměl jsem na něj ani pomyšlení. Co příště?",
      "{skore}, to fakt bolelo. Ale za týden tam stojím zas. Jak to vidíš ty?",
      "Prohra {skore}. Křičel jsem, jak to šlo, víc už nemůžu. Co můžete vy?",
    ],
    patriot: [
      "{skore} doma, to zamrzí. Lidi od nás chtějí vidět, že se bojuje. Co s tím?",
      "Prohra {skore} před vlastníma lidma. Na návsi se o tom už mluví.",
      "{skore}. Domácí hřiště má bejt pevnost. Co se pokazilo?",
      "{skore}. Děda by se na to díval přes prsty. Jak z toho ven?",
      "Prohra {skore} a cestou od hřiště bylo ticho jak na hřbitově. Co na to řekneš?",
      "{skore} doma. Chlapi u plotu mi dávali otázky a já neměl co říct. Máš odpověď ty?",
    ],
    businessman: [
      "{skore}. Partnera jsem zval na výhru, ne na tohle. Jaký je plán?",
      "Prohra {skore}. Potřebuji vědět, jestli je to výkyv, nebo trend.",
      "{skore} není dobrá vizitka. Jak to chcete napravit?",
      "{skore}. Rád bych věděl, co jste si z toho zápasu odnesli.",
      "Výsledek {skore} se mi nečte dobře. Co se změní do příštího zápasu?",
      "Prohra {skore}. Jedna mi nevadí, jen nechci, aby si na ně klub zvykl.",
    ],
    cautious: [
      "Prohra {skore}. Nechci panikařit, ale jak to vidíte dál?",
      "{skore}. Trochu mě to znejistělo. Je to jen špatný den?",
      "Ta prohra {skore} mi leží v hlavě. Máte to pod kontrolou?",
      "{skore}. Odcházel jsem dřív a nerad. Mám si dělat starosti?",
      "Po prohře {skore} se mi špatně usínalo. Co na to říkáte vy?",
      "{skore}, to jsem nečekal. Řekněte mi prosím, že víte, kde byla chyba.",
    ],
  },
  losing_streak: {
    fan: [
      "{serie} v řadě. Já tomu klubu fandím, ale tohle mě ubíjí. Co bude dál?",
      "Už {serie} za sebou. V hospodě se mi smějou. Řekni, že to otočíme.",
      "{serie} v řadě, to je na infarkt. Potřebuju slyšet, že věříte.",
      "{serie} v řadě a já pořád nosím tu samou šálu. Mám ji vyměnit, nebo to spravíte vy?",
      "Už {serie}! Žena se směje, já ne. Dej mi něco, čeho se můžu chytit.",
      "{serie} za sebou. Fandit nepřestanu, jen už mi docházejí nehty.",
    ],
    patriot: [
      "{serie} v řadě. Obec si nezaslouží koukat se na klub s lítostí.",
      "Lidi se mě ptají, co se děje. {serie} v řadě, to tu dlouho nebylo.",
      "{serie} za sebou. Klub je srdce vesnice, tak ať zase bije.",
      "{serie} v řadě. U nás se nevzdává, ale lidi už krčej rameny. Co uděláš?",
      "Už {serie} za sebou. Na schůzi zahrádkářů jsem vás hájil. Dej mi k tomu důvod.",
      "{serie}, to se tu nepamatuje. Potřebujem zas nějakou radost.",
    ],
    businessman: [
      "{serie} v řadě. Jméno mé firmy je na klubu vidět. Chci slyšet plán.",
      "Už {serie} za sebou. Začínám přemýšlet, jestli jsem vsadil dobře.",
      "{serie} v řadě, to se v kanceláři špatně vysvětluje. Co s tím uděláte?",
      "{serie} v řadě. Kdyby to byla moje firma, svolal bych poradu. Co uděláte vy?",
      "Už {serie} po sobě. Nechci zasahovat, ale rád bych slyšel, kdy se to otočí.",
      "{serie} za sebou. V tomhle tempu budu muset spolupráci přehodnotit.",
    ],
    cautious: [
      "{serie} v řadě. Dělám si starosti. Je v kabině všechno v pořádku?",
      "Už {serie} za sebou. Nerad bych, aby se to táhlo dál. Co plánujete?",
      "{serie} v řadě, to mě znepokojuje. Můžete mě uklidnit?",
      "{serie} v řadě. Každý víkend si říkám, že už to přijde. Přijde to?",
      "Už {serie}. Nemám rád čísla, která rostou špatným směrem. Co s tím?",
      "{serie} za sebou, to už náhoda nebude. Co chcete udělat jinak?",
    ],
  },
  riot: {
    fan: [
      "Fandit se má nahlas, ale tohle už bylo moc. Ti blázni kazí jméno nám všem.",
      "Na tribuně to ujelo. Já chci fandit, ne se krčit před lahvema.",
      "Chápu vášeň, sám jsem blázen do fotbalu. Ale výtržnosti? To ne.",
      "Já taky umím řvát, ale tohle nebylo fandění. Zařiď, ať se to nestává.",
      "Kluka jsem měl s sebou a museli jsme odejít dřív. Mrzí mě to.",
      "Kotel, jo. Bordel, ne. To snad ví každej.",
    ],
    patriot: [
      "Výtržnost na našem hřišti. Tohle se o vesnici bude vyprávět ještě dlouho.",
      "Stydím se. Na návsi se mluví jen o tom, co vyváděli fanoušci.",
      "Naše hřiště není místo pro rvačky. Ať si to ti kluci srovnají.",
      "To hřiště stavěli naši tátové vlastníma rukama. Tohle si nezaslouží.",
      "Starosta mi volal kvůli tý výtržnosti. Nevěděl jsem, kam s očima.",
      "U nás se lidi zdravěj, ne perou. Ať je to zas tak.",
    ],
    businessman: [
      "Výtržnost na stadionu je pro moji značku problém. Jak to vyřešíte?",
      "Zákazníci se mě ptají na ty výtržnosti. Tohle mi dělá ostudu.",
      "Potřebuji ujištění, že se to nebude opakovat. Jinak to bude těžké.",
      "Logo mé firmy bylo u toho vidět. To není reklama, kterou platím.",
      "Po té výtržnosti jsem odpovídal na nepříjemné otázky. Chci vědět, co s tím uděláte.",
      "Jedna výtržnost dokáže pokazit práci celého roku. Beru to vážně, berte to také tak.",
    ],
    cautious: [
      "Po té výtržnosti nevím, jestli je bezpečné tam chodit. Co s tím uděláte?",
      "Tohle mě vyděsilo. Nechci, aby moje firma byla spojená s násilím.",
      "Výtržnosti jsou přesně to, čeho jsem se bál. Jak zajistíte, aby se to neopakovalo?",
      "Viděl jsem to z tribuny a odešel jsem. Bude to příště jiné?",
      "Manželka už se mnou na zápas nechce. Upřímně, nedivím se jí.",
      "Kolik bude na příštím zápase pořadatelů? Po tomhle se ptám vážně.",
    ],
  },
  main_lost: {
    fan: [
      "Tak to je konec, co? Klubu budu fandit dál, ale mrzí mě to.",
      "Nečekal jsem, že skončíme. Srdce mám pořád u vás, jen peníze půjdou jinam.",
      "Konec smlouvy mě zamrzel. Na tribunu chodit nepřestanu.",
      "Sundám si klubovou vlajku z firmy, ale doma ji nechám. Mějte se.",
      "Bylo to krásný, dokud to trvalo. Fanoušek ze mě bude napořád.",
    ],
    patriot: [
      "Končíme. Škoda, bral jsem to jako službu vesnici, ne jako obchod.",
      "Že už nejsem hlavní sponzor, mě mrzí. Klub je pořád náš, to si pamatuj.",
      "Naše spolupráce skončila. Doufám, že se klub o sebe postará.",
      "Něco končí. Ale když bude klub potřebovat ruku, ví, kde bydlím.",
      "Mrzí mě to víc, než jsem čekal. Dával jsem do toho srdce.",
    ],
    businessman: [
      "Beru na vědomí, že spolupráce končí. Obchod je obchod.",
      "Konec smlouvy. Kdyby se situace změnila, víte, kde mě najdete.",
      "Takže končíme. Věřím, že máte lepší nabídku, jinak bych to nechápal.",
      "Smlouva doběhla, účty jsou srovnané. Přeji hodně štěstí.",
      "Spolupráce skončila. Děkuji za korektní jednání.",
    ],
    cautious: [
      "Takže konec. Asi to tak mělo být, ale trochu mě to zaskočilo.",
      "Spolupráce skončila. Doufám, že jsem vám nic neudělal špatně.",
      "Beru to. Přeji klubu, ať se daří i beze mě.",
      "Zvykl jsem si na vás. No, snad je to k dobrému.",
      "Děkuji za ten čas. Budu to teď sledovat z povzdálí.",
    ],
  },
  main_new: {
    fan: [
      "Jsem hlavní sponzor! Splnil se mi klukovskej sen. Jdeme na to!",
      "Moje firma na dresu, to je paráda. Budu na každým zápase.",
      "Tak jsme partneři! Slibuju, že budu řvát nejvíc z celý tribuny.",
      "Řekl jsem to doma a žena se chytla za hlavu. Já se směju od ucha k uchu!",
      "Hlavní sponzor! Chlapi v hospodě mi to nevěřili, musel jsem ukázat smlouvu.",
    ],
    patriot: [
      "Je mi ctí podporovat náš klub. Pro vesnici udělám, co bude v mých silách.",
      "Hlavní sponzor našeho klubu, to je závazek. Nezklamu vás.",
      "Konečně pomáhám tam, kde jsem vyrostl. Ať se klubu daří.",
      "Podpis pod tou smlouvou je pro mě víc než papír. Jde o naši vesnici.",
      "Rodina to vzala s hrdostí a já taky. Tak do toho.",
    ],
    businessman: [
      "Smlouva je podepsaná. Těším se na spolupráci a na viditelnost.",
      "Těším se na partnerství. Očekávám slušnou reprezentaci značky.",
      "Tak jsme partneři. Dobré výsledky pomůžou nám oběma.",
      "Děkuji za hladké jednání. Těším se, až uvidím naše jméno na hřišti.",
      "První krok máme za sebou. Teď ať je partnerství vidět i na výsledcích.",
    ],
    cautious: [
      "Podepsáno. Snad jsem udělal dobře. Věřím, že klub bude v klidu.",
      "Tak jsme partneři. Doufám, že to bude spolupráce bez nepříjemných překvapení.",
      "Jsem rád za dohodu. Hlavně ať je kolem klubu klid a pořádek.",
      "Smlouvu jsem četl třikrát a podepsal. Věřím vám.",
      "Přiznám se, že jsem váhal. Teď už jsem rád.",
    ],
  },
  season_thanks: {
    fan: [
      "Jaká sezóna! Každej zápas stál za to. Díky za všechno.",
      "O téhle sezóně budu vyprávět vnoučatům. Díky moc.",
      "Sezóna jak z pohádky. Už se nemůžu dočkat další.",
      "Sezóna za mnou, hlasivky taky. Díky, bylo to nádherný!",
      "Fotku týmu jsem si pověsil do dílny. Díky za sezónu, chlapi!",
    ],
    patriot: [
      "Díky za sezónu. Vesnice byla na klub zase pyšná.",
      "Tahle sezóna udělala obci radost. Takhle dál.",
      "Poctivá sezóna, na kterou se v obci bude vzpomínat. Díky.",
      "Lidi si po sezóně na ulici podávali ruce. To dokáže jen fotbal. Díky.",
      "Za tuhle sezónu se nikdo v obci stydět nemusí. Děkuju.",
    ],
    businessman: [
      "Sezóna splnila očekávání. Spolupráce se vyplácí, děkuji.",
      "Dobrá sezóna, dobrá čísla. Rád pokračuji.",
      "Z pohledu firmy povedená sezóna. Děkuji za reprezentaci.",
      "Bilance je dobrá, sportovní i obchodní. Děkuji za spolupráci.",
      "Sezónu hodnotím kladně. S takovým partnerem se plánuje snadno.",
    ],
    cautious: [
      "Klidná a povedená sezóna. Přesně tak to mám rád. Děkuji.",
      "Žádné velké průšvihy a slušné výsledky. Děkuji za sezónu.",
      "Jsem spokojený. Děkuji, že tým celou sezónu držel pohromadě.",
      "Ani jednou jsem nemusel litovat, že jsem s vámi. Děkuji.",
      "Sezóna proběhla, jak měla. Spím klidně a to je u mě co říct.",
    ],
  },
  season_complaint: {
    fan: [
      "Sezóna na zapomenutí. Pořád fandím, ale bolí to. Co bude příště?",
      "Tolik proher jsem nečekal. Řekni mi, že se to změní.",
      "Tahle sezóna mě stála nervy. Potřebuju slyšet, že věříte v lepší.",
      "Celou sezónu jsem si říkal, že příště. Bude to příště? Řekni, že jo.",
      "Šála je celá uslzená. Co uděláme, ať je za rok suchá?",
    ],
    patriot: [
      "Obec si zaslouží víc, než co jsme letos viděli. Co s tím?",
      "Lidi v obci jsou ze sezóny zklamaní. Jak to chceš napravit?",
      "Letos to klubu nešlo. Vesnice čeká, že se zvedne.",
      "Na konci sezóny se u nás slaví. Letos nebylo co. Co bude napřesrok?",
      "Slyším to na každým rohu: letos to za moc nestálo. Co jim mám říct?",
    ],
    businessman: [
      "Sezóna pod očekávání. Potřebuji vidět plán na tu další.",
      "Čísla nejsou dobrá. Zvažuji, jestli pokračovat.",
      "Letos jsem za své peníze neviděl moc. Co se změní?",
      "Procházím si sezónu a nejsem spokojený. Rád bych slyšel vaše vysvětlení.",
      "Do sezóny jsem vstupoval s jinou představou. Jak chcete začít tu další?",
    ],
    cautious: [
      "Sezóna mi dělala starosti. Jak to vidíte dál?",
      "Nebyla to dobrá sezóna. Nechci panikařit, ale potřebuji ujištění.",
      "Letos to bylo nejisté. Máte plán, jak to zklidnit?",
      "Sezóna skončila a já mám víc otázek než na začátku. Pomůžete mi s nimi?",
      "Několikrát jsem si letos říkal, že to nedopadne. Bude to příště klidnější?",
    ],
  },
  scandal: {
    cautious: [
      "Slyšel jsem, co se u vás stalo: {incident}. Tohle mi dělá velké starosti. Jak to řešíte?",
      "Ta aféra v klubu mě znepokojuje: {incident}. Nechci být spojovaný s průšvihy.",
      "Co se to u vás děje? Všude se mluví jen o jednom: {incident}. Potřebuji vědět, že to máte pod kontrolou.",
      "Lidi už o tom mluví: {incident}. Moje firma si nemůže dovolit ostudu. Co s tím?",
      "Tohle je přesně to, čeho se bojím: {incident}. Vysvětlíte mi to?",
      "Manželka mi to četla nahlas u snídaně: {incident}. Kafe mi zhořklo. Co s tím děláte?",
      "Volali mi kvůli jedné věci: {incident}. Nevěděl jsem, co říct. Víte to vy?",
    ],
  },
  promise_kept: {
    fan: [
      "Slib platí: {slib}. Takhle se dělá fotbal, klobouk dolů!",
      "Dohoda dodržená: {slib}. Kvůli tomuhle to celé dělám, díky!",
      "Splněno: {slib}. Na příští zápas nesu na tribunu ještě větší vlajku.",
      "Já to věděl! Platí: {slib}. Dneska to zapiju na vaše zdraví!",
      "Slíbeno, dodrženo: {slib}. Takovej klub chci sponzorovat!",
    ],
    patriot: [
      "Slovo platí: {slib}. Takhle se chová poctivej klub.",
      "Dohoda dodržená: {slib}. Celá vesnice to ocení.",
      "Splněno: {slib}. Na tohle jsem hrdej, díky.",
      "Podání ruky u vás pořád něco znamená. Splněno: {slib}.",
      "Řekl jsem to v hospodě nahlas: {slib}. Slib platí. Chlapi pokývali.",
    ],
    businessman: [
      "Slib splněn: {slib}. Spolupráce se vyplácí, děkuji.",
      "Potvrzuji splnění: {slib}. Přesně tak má partnerství fungovat.",
      "Dohoda dodržena: {slib}. S takovým partnerem se dobře obchoduje.",
      "Odškrtávám si: {slib}. Splněno, bez připomínek.",
      "Splněno: {slib}. Tohle je důvod, proč s vámi pracuji.",
    ],
    cautious: [
      "Splněno: {slib}. Ulevilo se mi, děkuji za spolehlivost.",
      "Dohoda dodržena: {slib}. Jsem rád, že se na vás dá spolehnout.",
      "Slib platí: {slib}. Přesně takovou jistotu jsem potřeboval.",
      "Trochu jsem o tom pochyboval, přiznávám. Splněno: {slib}. Děkuji.",
      "Mám to černé na bílém, splněno: {slib}. Hned se mi líp dýchá.",
    ],
  },
  promise_broken: {
    fan: [
      "Slib neplatí: {slib}. Fandím dál, ale tohle mě mrzí. Co se stalo?",
      "Dohoda nevyšla: {slib}. Čekal jsem víc, řekni mi, co bude dál.",
      "Tohle bolí. Slib zněl jasně: {slib}. Podle smlouvy přijde pokuta.",
      "Těšil jsem se na to jak malej: {slib}. A nic. Co se pokazilo?",
      "Nevyšlo to: {slib}. Smlouva mluví o pokutě, mě ale mrzí hlavně ten slib.",
    ],
    patriot: [
      "Slib zněl jasně: {slib}. Nevyšlo to a vesnice se ptá proč.",
      "Dohoda nevyšla: {slib}. Slovo se má držet, to přece víš.",
      "Na tomhle jsme si plácli: {slib}. A nevyšlo to. Jak to napravíš?",
      "U nás platí slovo víc než papír. A tohle neplatí: {slib}. Co mi k tomu řekneš?",
      "Nesplněno: {slib}. Já se za vás zaručil u lidí. Mrzí mě to.",
    ],
    businessman: [
      "Slib nesplněn: {slib}. Smlouva počítá s pokutou, ta půjde z vašeho účtu.",
      "Dohoda nebyla dodržena: {slib}. Očekávám vysvětlení.",
      "Nesplněno: {slib}. Takhle si partnerství nepředstavuji.",
      "V plánu to bylo, ve výsledku ne: {slib}. Pokuta jde podle smlouvy.",
      "Dohoda zněla: {slib}. Nesplněno. Příště budu při podpisu opatrnější.",
    ],
    cautious: [
      "Slib nevyšel: {slib}. Dělá mi to starosti. Co bude dál?",
      "Dohoda nebyla dodržena: {slib}. Potřebuji vědět, že se to nebude opakovat.",
      "Nesplněno: {slib}. Nejsem si teď jistý, jestli jsem udělal dobře.",
      "Doufal jsem do poslední chvíle: {slib}. Nevyšlo to. Mám se bát i dál?",
      "Nesplněno: {slib}. Přesně kvůli tomuhle jsem se dlouho rozmýšlel.",
    ],
  },
  sponsor_terminates: {
    fan: [
      "Mrzí mě to, ale končím. Slib zněl jasně: {slib}. Fandit budu dál, platit už ne.",
      "Dost. Dohoda nevyšla: {slib}. Smlouvu vypovídám, srdce mi to trhá.",
      "Končím se sponzorstvím. Zase to nevyšlo: {slib}. Na tribunu chodit budu.",
      "Přemýšlel jsem o tom celou noc. Nevyšlo to zase: {slib}. Smlouvu ukončuju, šálu ne.",
      "Tak a dost, i když mě to bolí. Slib zněl: {slib}. Končím.",
    ],
    patriot: [
      "Slovo se nedrží, tak končím. Slib zněl: {slib}. Obci přeju jen dobré.",
      "Smlouvu vypovídám. Dohoda nevyšla: {slib}. Takhle se se sponzorem nejedná.",
      "Končíme. Na tomhle jsme si plácli: {slib}. Víc k tomu nemám.",
      "Dlouho jsem vás hájil, teď už nemám čím. Nesplněno: {slib}. Smlouvu vypovídám.",
      "Slovo jsem dostal a slovo neplatí: {slib}. Končím, i když nerad.",
    ],
    businessman: [
      "Smlouvu tímto vypovídám. Nesplněno: {slib}. Vyrovnání proběhne přesně podle smlouvy.",
      "Spolupráce končí. Dohoda nebyla dodržena: {slib}. Obchod je obchod.",
      "Vypovídám smlouvu. Nesplněno: {slib}. Za těchto podmínek pokračovat nemohu.",
      "Dal jsem tomu dost času. Nesplněno: {slib}. Smlouva tímto končí.",
      "Rozhodl jsem se spolupráci ukončit. Důvod je prostý, nesplněno: {slib}.",
    ],
    cautious: [
      "Musím smlouvu vypovědět. Nesplněno: {slib}. Nerad to dělám, ale riziko je moc velké.",
      "Končím. Dohoda nebyla dodržena: {slib}. Potřebuji partnera, na kterého je spoleh.",
      "Smlouvu vypovídám. Slib nevyšel: {slib}. Přeji klubu klid a pořádek.",
      "Dlouho jsem to odkládal, ale dál to nejde. Nesplněno: {slib}. Smlouvu vypovídám.",
      "Nemám na to nervy. Dohoda byla jiná: {slib}. Končím.",
    ],
  },
  job_favor: JOB_FAVOR_TEXTS,
};


/** „3 prohry" / „5 proher". Šablona počet neohýbá, jinak vzniká „5 prohry". */
export function proherTvar(n: number): string {
  const k = Math.max(0, Math.round(n));
  return k >= 2 && k <= 4 ? `${k} prohry` : `${k} proher`;
}

function fill(t: string, vars: OwnerSmsVars): string {
  const serie = vars.serie === undefined ? "" : proherTvar(vars.serie);
  return t.replace(/\{skore\}/g, vars.skore ?? "").replace(/\{serie\}/g, serie).replace(/\{slib\}/g, vars.slib ?? "")
    .replace(/\{incident\}/g, vars.incident ?? "").replace(/\{player\}/g, vars.player ?? "");
}

/**
 * Text SMS. Deterministicky podle `seedKey` (reference spouštěče), s vynecháním
 * textů, které klub nedávno dostal (`recent` = vyrenderovaná těla). `null` = majitel
 * s touhle povahou k téhle příležitosti nepíše, nebo chybí proměnná šablony (chybějící
 * `{skore}`, `{serie}`, `{slib}` i `{incident}` — nikdy se nedoplňuje výchozí hodnota).
 */
export function renderOwnerSms(
  occasion: OwnerSmsOccasion, personality: OwnerPersonality, vars: OwnerSmsVars, seedKey: string, recent: readonly string[],
): string | null {
  const pool = OWNER_SMS_TEXTS[occasion][personality];
  if (!pool || pool.length === 0) return null;
  if (pool.some((t) => t.includes("{skore}")) && vars.skore === undefined) return null;
  if (pool.some((t) => t.includes("{serie}")) && vars.serie === undefined) return null;
  if (pool.some((t) => t.includes("{slib}")) && vars.slib === undefined) return null;
  if (pool.some((t) => t.includes("{incident}")) && vars.incident === undefined) return null;
  if (pool.some((t) => t.includes("{player}")) && !vars.player) return null;
  const rendered = pool.map((t) => fill(t, vars));
  const fresh = rendered.filter((t) => !recent.includes(t));
  return createRng(seedFromString(seedKey)).pick(fresh.length > 0 ? fresh : rendered);
}

type ReplyKind = "positive" | "concern" | "trouble" | "farewell" | "favor";

const OCCASION_REPLY_KIND: Record<OwnerSmsOccasion, ReplyKind> = {
  match_eve: "positive",
  after_win: "positive",
  main_new: "positive",
  season_thanks: "positive",
  after_loss: "concern",
  losing_streak: "concern",
  season_complaint: "concern",
  riot: "trouble",
  scandal: "trouble",
  main_lost: "farewell",
  promise_kept: "positive",
  promise_broken: "concern",
  sponsor_terminates: "farewell",
  job_favor: "favor",
};

const REPLY_OPTION_TEXTS: Record<ReplyKind, Record<ReplyTone, string>> = {
  positive: {
    warm: "Díky moc, vážíme si vás. Bez vás by to nešlo.",
    neutral: "Díky za zprávu.",
    dismissive: "Jo, jasně.",
  },
  concern: {
    warm: "Chápu vás. Makáme na tom a věřím, že to otočíme.",
    neutral: "Víme o tom a řešíme to.",
    dismissive: "Fotbal je fotbal, to se stává.",
  },
  trouble: {
    warm: "Mrzí mě to. Beru to vážně a zjednám pořádek.",
    neutral: "Situaci řešíme.",
    dismissive: "To se vás netýká.",
  },
  farewell: {
    warm: "Děkujeme za všechno, dveře u nás máte otevřené.",
    neutral: "Beru na vědomí, díky za spolupráci.",
    dismissive: "Tak nic, sbohem.",
  },
  favor: {
    warm: "Jasně, pomůžeme. Kluci přijdou.",
    neutral: "Zkusím to dát dohromady.",
    dismissive: "Na to teď nemáme čas.",
  },
};

const TONE_LABELS: Record<ReplyTone, string> = { warm: "Vlídně", neutral: "Věcně", dismissive: "Odbýt" };

export interface ReplyOption {
  id: ReplyTone;
  label: string;
  text: string;
}

/** Tři hotové odpovědi trenéra. Jdou do `messages.metadata.options`, telefon z nich dělá tlačítka. */
export function replyOptions(occasion: OwnerSmsOccasion): ReplyOption[] {
  const kind = OCCASION_REPLY_KIND[occasion];
  return REPLY_TONES.map((id) => ({ id, label: TONE_LABELS[id], text: REPLY_OPTION_TEXTS[kind][id] }));
}

type ReplyMood = "positive" | "negative";

/**
 * Nálada příležitosti z pohledu majitele — určuje, ze kterého poolu `OWNER_REPLY_BACK`
 * se vybírá. Odvozeno z `OCCASION_REPLY_KIND`, aby obě mapy nemohly rozjet (a aby
 * `main_lost`, vedený tam jako „farewell", spadl vždy pod „negative" — konec smlouvy
 * nesmí sáhnout do poolu s pokračovacími frázemi typu „Jdeme dál").
 */
function occasionReplyMood(occasion: OwnerSmsOccasion): ReplyMood {
  const kind = OCCASION_REPLY_KIND[occasion];
  return kind === "positive" || kind === "favor" ? "positive" : "negative";
}

/**
 * Odpověď majitele na trenérovu reakci, podle povahy, nálady příležitosti (dobrá
 * zpráva × špatná zpráva/rozchod) a směru, kam se pohnula náklonnost (`up`/`down`).
 * Texty v poolu „negative" musí fungovat i jako rozloučení po `main_lost` — nikde
 * nepředpokládají pokračující spolupráci.
 */
export const OWNER_REPLY_BACK: Record<OwnerPersonality, Record<ReplyMood, Record<"up" | "down" | "neutral", readonly string[]>>> = {
  fan: {
    positive: {
      up: [
        "To rád slyším! Jdeme dál.", "Paráda, na tebe je spoleh.", "Díky, hned je mi líp.",
        "No vidíš, takhle se mi to líbí!",
        "Super! Jdu to říct chlapům.",
        "Jo! Přesně tohle jsem chtěl slyšet.",
      ],
      down: [
        "To jsem po takové zprávě nečekal.", "Tak to mě zamrzelo, čekal jsem víc nadšení.", "Aha. Tak nic.",
        "Hm. Tak já si tu radost užiju sám.",
        "No, to jsi mi moc nálady nepřidal.",
      ],
      neutral: [
        "Dobře, beru na vědomí.", "Fajn, díky za zprávu.",
        "Tak jo, díky.",
        "Dobrý, beru.",
        "Jasný, ozvu se zas.",
      ],
    },
    negative: {
      up: [
        "Díky, aspoň to mi udělalo radost.", "To se cení, že to bereš takhle.", "Jsem rád, že to takhle vysvětluješ.",
        "Dobře se to poslouchá, díky.",
        "Tak jo. Aspoň vím, že ti to není jedno.",
        "Díky za tohle. Pomohlo to.",
      ],
      down: [
        "To mě mrzí.", "Aha, tak to je smutné.", "To jsem slyšet nechtěl.",
        "No, tak to je teda síla.",
        "Po tomhle mi moc do zpěvu není.",
        "Dobrý, už se neptám.",
      ],
      neutral: [
        "No dobře, uvidíme, jak to dopadne.", "Tak jo, budu sledovat, co se bude dít.",
        "Hm, dobře.",
        "Tak dobře. Já si počkám.",
        "Slyším tě. Víc k tomu teď neřeknu.",
      ],
    },
  },
  patriot: {
    positive: {
      up: [
        "Díky. Pro obec je to důležitý.", "Tak to je řeč. Držím palce.", "To rád slyším, vesnice to ocení.",
        "Dobře mluvíš. Vyřídím to doma i v hospodě.",
        "Tohle se mi líbí. Ruku na to.",
        "Tak má klub mluvit s lidma.",
      ],
      down: [
        "To mě zamrzelo. Čekal jsem víc vděku.", "Škoda, myslel jsem, že se z toho budeš radovat víc.", "Aha, tak dobře.",
        "U nás se na dobrý slovo odpovídá dobrým slovem.",
        "No, vesnici to takhle radši říkat nebudu.",
      ],
      neutral: [
        "Dobře, uvidíme, co na to řekne vesnice.", "Beru na vědomí, sledujeme to dál.",
        "Dobrá. Tak zas u hřiště.",
        "Slyšel jsem, díky.",
        "Tak jo. Lidem to vyřídím.",
      ],
    },
    negative: {
      up: [
        "Vážím si, že to říkáš na rovinu.", "Dobře, že to takhle bereš.", "To rád slyším, i v týhle situaci.",
        "Poctivá odpověď. Těch si cením.",
        "Dobře. S chlapem, co neuhejbá, se dá mluvit.",
        "Díky. Tohle můžu lidem říct do očí.",
      ],
      down: [
        "Takhle se o klub nepečuje. Zapamatuju si to.", "To mě zklamalo.", "Škoda. Čekal jsem víc ohledu.",
        "Táta mě učil mluvit s lidma jinak.",
        "To si lidi u nás budou pamatovat.",
        "Tak to jsem se v tobě spletl.",
      ],
      neutral: [
        "Dobře, budeme sledovat, jak to půjde dál.", "Beru na vědomí, uvidíme příště.",
        "Dobrá. Čas ukáže.",
        "Slyšel jsem. Nechám si to projít hlavou.",
        "No, uvidíme.",
      ],
    },
  },
  businessman: {
    positive: {
      up: [
        "Výborně, to je jasná řeč.", "Děkuji, tohle potřebuji vědět.", "Dobře, s tím se dá pracovat.",
        "Skvělé. Takhle si představuji komunikaci.",
        "Děkuji, to mě těší.",
        "Výborně, počítám s vámi.",
      ],
      down: [
        "To jsem nečekal. Doufal jsem ve vděčnější tón.", "Rozumím, i když jsem čekal víc.", "Beru na vědomí.",
        "Stručné. Možná až příliš.",
        "Čekal jsem trochu jiný přístup.",
      ],
      neutral: [
        "Rozumím, děkuji za informaci.", "Dobře, beru na vědomí.",
        "V pořádku.",
        "Děkuji za odpověď.",
        "Dobře, pokračujme.",
      ],
    },
    negative: {
      up: [
        "Dobře, to beru jako rozumnou reakci.", "Oceňuji tu přímost.", "Rozumím, díky za vysvětlení.",
        "To je odpověď, se kterou se dá pracovat.",
        "Děkuji za otevřenost.",
        "Dobře. Cením si, že neuhýbáte.",
      ],
      down: [
        "To mi nestačí.", "Takový přístup nepomáhá.", "Poznamenám si to.",
        "Tímhle tónem se obchody nedělají.",
        "Zaznamenal jsem.",
        "To od vás slyším nerad.",
      ],
      neutral: [
        "Rozumím, počkám, jak se to vyvine.", "Beru na vědomí, budu sledovat další vývoj.",
        "Dobře. Čísla ukážou.",
        "Vyjádření jsem dostal, děkuji.",
        "Rozumím. Nechám si to projít hlavou.",
      ],
    },
  },
  cautious: {
    positive: {
      up: [
        "Děkuji, to mě potěšilo.", "Jsem rád, že šlo všechno hladce.", "Dobře, přesně tak to má být.",
        "To jsem rád. Hned se mi líp sedí.",
        "Děkuji za milou odpověď.",
        "Výborně, tak si dám v klidu kávu.",
      ],
      down: [
        "To mě znejistělo, čekal jsem klidnější odpověď.", "Hm, tak dobře.", "Nejsem si teď jistý, jak to mám brát.",
        "Aha. Řekl jsem něco špatně?",
        "Tak nic, nebudu zdržovat.",
      ],
      neutral: [
        "Dobře, děkuji za odpověď.", "Rozumím, budu sledovat, jak to půjde dál.",
        "Děkuji, to mi stačí.",
        "Dobře. Mějte se hezky.",
        "V pořádku, děkuji.",
      ],
    },
    negative: {
      up: [
        "Děkuji, to mě aspoň trochu uklidnilo.", "Jsem rád, že to berete vážně.", "Dobře, věřím vám.",
        "Děkuji, tohle jsem potřeboval slyšet.",
        "Dobře, dám na vás.",
        "Ulevilo se mi, že o tom mluvíte takhle.",
      ],
      down: [
        "To mě moc neuklidnilo.", "Tak to mám ještě větší obavy.", "Hm. Budu opatrnější.",
        "Tohle mi na klidu nepřidá.",
        "Bál jsem se, že to řeknete takhle.",
        "Asi si to budu muset ještě promyslet.",
      ],
      neutral: [
        "Dobře, budu to sledovat.", "Rozumím, uvidíme, jak se to bude vyvíjet.",
        "Dobře. Snad to dobře dopadne.",
        "Děkuji za odpověď, i když mám pořád obavy.",
        "Rozumím. Dám tomu čas.",
      ],
    },
  },
};

/**
 * Co majitel odepíše na trenérovu odpověď: podle povahy, nálady příležitosti (`occasion`)
 * a toho, kam se pohnula náklonnost (`favorDelta`). Kladná delta = `up`, záporná = `down`,
 * nulová (např. věcná odpověď fanouškovi/patriotovi/opatrnému, viz REPLY_FAVOR) = `neutral`.
 */
export function ownerReplyBack(
  personality: OwnerPersonality, occasion: OwnerSmsOccasion, favorDelta: number, seedKey: string,
  vars: OwnerSmsVars = {},
): string {
  const mood = occasionReplyMood(occasion);
  const direction = favorDelta > 0 ? "up" : favorDelta < 0 ? "down" : "neutral";
  const rng = createRng(seedFromString(seedKey));
  if (occasion === "scandal" && vars.incident) return fill(rng.pick(SCANDAL_REPLY_BACK[direction]), vars);
  return rng.pick(OWNER_REPLY_BACK[personality][mood][direction]);
}

/**
 * Odpověď majitele po průšvihu, když ji nenapíše model: vrací se ke stejné věci,
 * ne obecné „beru na vědomí, že situaci řešíte". Píše jen opatrný majitel, proto vyká.
 */
const SCANDAL_REPLY_BACK: Record<"up" | "down" | "neutral", readonly string[]> = {
  up: [
    "Děkuji, to mě uklidnilo. Hlavně ať se něco jako {incident} už neopakuje.",
    "Jsem rád, že to berete vážně. Něco jako {incident} si moje firma nemůže dovolit.",
    "Dobře, to zní rozumně. Něco jako {incident} se snad už nestane.",
    "Děkuji za odpověď. Něco jako {incident} se dá odpustit jednou.",
  ],
  down: [
    "To mě moc neuklidnilo. Něco jako {incident} se v klubu stávat nemá.",
    "Tak to mám ještě větší obavy. Něco jako {incident} nesmí být normální.",
    "Takhle si řešení nepředstavuji. Něco jako {incident} se jen tak nezapomene.",
    "To jsem čekal víc. Něco jako {incident} přece není maličkost.",
  ],
  neutral: [
    "Dobře, budu to sledovat. Něco jako {incident} si znovu dovolit nemůžeme.",
    "Rozumím. Uvidíme, jestli se něco jako {incident} ještě zopakuje.",
    "Děkuji za odpověď. Něco jako {incident} budu mít ještě chvíli v hlavě.",
    "Rozumím. Rád bych věřil, že něco jako {incident} se už nestane.",
  ],
};
