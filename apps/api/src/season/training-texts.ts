/**
 * Proč hráč chyběl na tréninku. Krátké poznámky ve třetí osobě bez tečky na konci, trenér je čte v docházce.
 *
 * Sazebník pokut třídí důvody podle slov (`fines/classify.ts`): hospoda, flákání a kopačky se pokutují,
 * práce, rodina, zdraví a cesta ne. Do které skupiny pool patří, hlídá `training-texts.test.ts`.
 * Věty vázané na počasí nebo roční dobu nesou podmínku, ať v červenci nikdo nezůstane doma kvůli sněhu.
 */
import type { Weather } from "../engine/types";
import { climateFits, type Climate } from "./climate";

export interface TrainingReason {
  text: string;
  /** Jen dospělí: děti, manželka, tchyně, vlastní barák. */
  adult?: boolean;
  /** Jen hráč, který má práci. */
  job?: boolean;
  /** Venkovské reálie, do Prahy nepatří. */
  rural?: boolean;
  climate?: Climate;
  weather?: Weather;
}

export interface TrainingDay {
  weather?: Weather;
  temperature?: number;
  district?: string;
}

const make = (texts: readonly string[], conditions: Omit<TrainingReason, "text"> = {}): TrainingReason[] =>
  texts.map((text) => ({ text, ...conditions }));

export const WORK_REASONS: readonly TrainingReason[] = [
  ...make([
    "Měl směnu v práci",
    "Šéf ho nepustil dřív, prý urgentní zakázka",
    "Byl na nočce, spal celý den",
    "Schůzka v práci se protáhla, nešla zrušit",
    "Vzal si přesčas, peníze nad fotbal",
    "Kolega nedorazil, musel ho zaskočit",
    "Pohotovost v práci, nemůže odejít",
    "Služební cesta, vrátil se až večer",
    "Prohodil si směnu a zapsal to jen do kalendáře v práci",
    "V práci mají inventuru, počítají šroubky",
    "Přijela kontrola z ústředí, nikdo nesměl domů",
    "Dodělává zakázku, zákazník stojí nad ním",
    "Má odpolední, vyměnit ji nikdo nechtěl",
    "Porouchala se linka a čekalo se na technika",
    "Školení bezpečnosti práce, prý až do večera",
    "Zůstal v práci zamknutý ve skladu, pustili ho až za tmy",
    "Šéf svolal poradu na konec směny",
    "Zaučuje nováčka a ten to zatím nepobral",
    "Dělal rozvoz navíc, řidič marodí",
    "Telefon z práce, musel se vrátit",
  ], { adult: true, job: true }),
];

export const FAMILY_REASONS: readonly TrainingReason[] = [
  ...make([
    "Hlídá ségřiny děti",
    "Pohřeb vzdáleného strejdy",
    "Veze rodiče k doktorovi",
    "Stěhuje se, nemá čas",
    "Babička potřebovala odvézt na nákup",
    "Pomáhá bráchovi stěhovat gauč do třetího patra",
    "Máma ho poslala vymalovat předsíň",
    "Doma praskla hadice od pračky, vytírá",
    "Hledají utečeného psa po celém okolí",
    "Kočka rodí a prý u toho musí být",
    "Děda si zabouchl klíče, jede ho zachraňovat",
    "Přijela teta z Ostravy a celá rodina musí sedět u stolu",
    "Skládá skříň podle návodu, zbyly mu čtyři šrouby a začíná znova",
    "Čeká na návštěvu, která měla přijít ve tři",
    "Pes snědl něco divného, sedí s ním na veterině",
  ]),
  ...make([
    "Nedostal se z domu, děti",
    "Slíbil ženě, že dneska zůstane doma",
    "Tchyně přijela na návštěvu, nemůže utéct",
    "Manželka má noční, je sám s malýma",
    "Dcera má vystoupení ve školce",
    "Syn se popral ve škole, řeší to s učitelkou",
    "Tchán něco potřebuje opravit",
    "Žena mu řekla, že volno má dneska ona, ne on",
    "Rodičovské schůzky, manželka to letos odmítla",
    "Malá má horečku, sedí u postýlky",
    "Výročí svatby, tentokrát si ho pamatoval",
    "Žena objednala nábytek a on ho vynáší",
    "Kluk má zápas přípravky, šel se dívat na lepší fotbal",
    "Tchyně slaví svátek a účast se kontroluje",
    "Slíbil dětem, že jim postaví domeček z krabic",
    "Manželka jela na kurz keramiky, hlídá",
  ], { adult: true }),
];

export const HEALTH_REASONS: readonly TrainingReason[] = [
  ...make([
    "Říkal, že ho bolí koleno",
    "Prý má rýmu a nechce nakazit ostatní",
    "Bolí ho záda od posledního zápasu",
    "Rozbolela ho hlava, vzal si paralen",
    "Schůzka u doktora, nemohl přeobjednat",
    "Má zatuhlé lýtko, skoro nechodí po schodech",
    "Oteklý kotník, raději ho šetří",
    "Trhali mu osmičku, půlku pusy necítí",
    "Snědl něco špatného, nevzdaluje se od záchodu",
    "Píchlo ho v tříslech, když zvedal tašku",
    "Naražený palec u nohy, zakopl o práh",
    "Zablokoval se mu krk, dívá se jen doleva",
    "Má puchýř na patě velký jako pětikoruna",
    "Bolí ho v krku, mluví jen esemeskami",
    "Rehabilitace s ramenem, termín čekal dva měsíce",
    "Skřípl si prst do dveří od auta",
    "Kýchl a ruplo mu v zádech",
    "Zubař mu dal termín na poslední chvíli",
  ]),
  ...make(["Natáhl si sval v práci"], { adult: true, job: true }),
  ...make(["Chytil úpal, leží s mokrým ručníkem na hlavě", "Štípla ho vosa do nohy, nezuje se"], { climate: "warm" }),
  ...make(["Uklouzl na schodech před barákem a narazil si kostrč", "Leží s chřipkou, půlka ulice taky"], { climate: "cold" }),
];

export const PUB_REASONS: readonly TrainingReason[] = [
  ...make([
    "Hospoda se včera protáhla",
    "Strejda měl narozeniny, dali si jen jedno…",
    "Oslavuje narozeniny, své, ne cizí",
    "Včera viděl Slavii, neudržel emoce",
    "Šel do hospody jen pro cigarety a ještě se nevrátil",
    "Leží s kocovinou a trvá na tom, že je to viróza",
    "Šipkový turnaj v hospodě, postoupil do dalšího kola",
    "Zastavil se na jedno pivo a potkal půlku okresu",
    "V hospodě narazili nový sud a někdo to musel zkontrolovat",
    "Kamarád slavil rozvod, oslava byla větší než svatba",
    "Po včerejší hospodě nemůže najít klíče ani boty",
  ]),
  ...make([
    "Oslava povýšení v práci, ráno ho to dohnalo",
    "Zašli po práci na pivo, jedno vedlo k druhému",
    "Tchán přivezl domácí slivovici, oslava se zvrhla",
  ], { adult: true, job: true }),
  ...make(["Včera byla zabijačka, dneska se sotva hýbe"], { rural: true, climate: "cold" }),
];

export const HOBBY_REASONS: readonly TrainingReason[] = [
  ...make([
    "Jede na rybářské závody",
    "Vyklízí půdu, slíbil dědovi",
    "Dovolená",
    "Montér mu přijde dělat kotel",
    "Čeká doma na rozvoz nákupu",
    "Čeká na balík, kurýr psal mezi osmou a dvacátou",
    "Koupil přes inzerát pračku a jede si pro ni",
    "Prodává auto a zájemce přijel zrovna teď",
    "Přišel elektrikář, kterého sháněl půl roku",
    "Vymetá kominík, musí být doma",
    "Zasekl se ve výtahu, vyprostili ho za dvě hodiny",
    "Losuje se u něj na schůzi domu nový předseda",
    "Hraje finále v online turnaji a nedá se pauznout",
    "Učí se na kytaru a sousedi mu to dneska dovolili",
  ]),
  ...make([
    "Hasičský trénink, povinná účast",
    "Vyhrál v tombole prase, řeší co s ním",
    "Schůze družstva, starosta ji nazval povinnou",
    "Pomáhá sousedovi s drůbeží, nemůže ho nechat",
    "Sousedovi utekly ovce, honí je celá ulice",
    "Veze dříví z lesa, slíbil to na dnešek",
    "Kozel jim zbořil ohradu, staví novou",
    "Myslivci potřebovali honce navíc",
    "Vaří se povidla a on míchá",
  ], { rural: true }),
  ...make([
    "Grilování u sousedů",
    "Sekal trávu, dotáhl to až do noci",
    "Staví dětem ve dvoře bazén",
    "Odjel k vodě a nestihl se vrátit",
    "Roj včel na jabloni, nikdo nesmí z baráku",
    "Trhá se u nich ovoce, celá rodina je na žebřících",
  ], { climate: "warm" }),
  ...make(["Kombajn na poli, celá rodina pomáhá", "Suší se seno a má pršet"], { rural: true, climate: "warm" }),
  ...make([
    "Zamrzla jim voda, rozmrazuje trubky fénem",
    "Došlo jim uhlí, veze nové",
    "Jel s dětma od ségry na sáňky",
  ], { climate: "cold" }),
];

export const SLACKING_REASONS: readonly TrainingReason[] = make([
  "Zaspal, prý měl budík na pět",
  "Říkal, že zapomněl",
  "Říkal, že myslel, že je zítra",
  "Říkal, že přišel pozdě a styděl se",
  "Říkal, že přijde, ale nepřišel. Nebere telefon",
  "Vybitý telefon, nikoho nezavolal",
  "Lehl si na pět minut a zaspal to celé",
  "Na trénink úplně zapomněl, díval se na seriál",
  "Zapomněl, který je den, prý se mu slily dohromady",
  "Nebere telefon, ale na Facebooku je aktivní",
  "Přišel pozdě, viděl prázdné hřiště a šel zase domů",
  "Usnul v autobuse a zaspal až na konečnou",
  "Budík si nastavil, ale na ráno. Zaspal",
  "Zapomněl, že se trénuje i dneska",
]);

export const BOOTS_REASONS: readonly TrainingReason[] = [
  ...make(["Zapomněl kopačky u babičky", "Kopačky zapomněl v autobuse, jezdí s nimi po okrese"]),
  ...make(["Tréninkové boty zapomněl v práci"], { job: true }),
];

export const COMMUTE_REASONS: readonly TrainingReason[] = [
  ...make([
    "Nestihl to, daleko dojíždí",
    "Auto se porouchalo cestou",
    "Zmeškal autobus",
    "Říkal, že cesta za to nestojí",
    "Tankoval a zjistil, že nemá peníze na benzín",
    "Spolujezdec zrušil, sám nechce jet",
    "Nehoda na hlavní, stál hodinu v koloně",
    "Píchlá pneumatika, nemá rezervu",
    "Vlak měl výluku, náhradní autobus nepřijel",
    "Autobus měl zpoždění, otočil to domů",
    "Auto v servisu, čeká na díly",
    "Objížďka ho zavedla o dvě vesnice jinam",
    "Autobus jel plný a nezastavil",
    "Půjčil auto bráchovi a ten se nevrátil",
    "V polovině cesty mu došel benzín",
    "Policie ho zastavila a hledala lékárničku s ním",
    "Autu nejde zpátečka a stojí čumákem ke zdi",
    "Svítí mu na palubovce něco, co ještě neviděl, radši nejel",
    "Navigace ho poslala na jiné hřiště",
    "Závory na přejezdu spadly a už se nezvedly",
    "Stopoval, dovezli ho na opačnou stranu",
    "Autobus odjel o tři minuty dřív, řidič spěchal na oběd",
  ]),
  ...make([
    "Potkalo ho na silnici stádo krav, prý čekal půl hodiny",
    "Uvízl za kombajnem a otočil to",
    "Srazil bažanta, opravuje světlo",
  ], { rural: true, climate: "warm" }),
  ...make(["Nechtělo se mu jet tak daleko v dešti", "Říkal, že v tom blátě jeho auto nedojede", "Přestaly mu jít stěrače, v dešti to vzdal"], { weather: "rain" }),
  ...make(["Silnice je zasněžená, nejede", "Sníh, silnice je neprojezdná", "Zapadl do závěje hned za vsí, vytáhl ho traktor", "Má ještě letní gumy, na sněhu nejede"], { weather: "snow" }),
  ...make(["Cesta je uzavřená kvůli stromu po větru", "Vítr shodil na silnici větve, vrátil se"], { weather: "wind" }),
  ...make(["Auto nenastartovalo, dostala to baterka", "Namrzlá silnice, radši zůstal doma", "Půl hodiny škrábal okna a pak to vzdal"], { climate: "cold" }),
];

export const CELEBRITY_REASONS: readonly TrainingReason[] = make([
  "Dnes má rehabilitaci u svého fyzioterapeuta",
  "Běhá si sám v parku, má vlastní program",
  "Řekl, že tohle cvičení je pod jeho úroveň",
  "Volal, že je na golfu",
  "Prý má natáčení pro televizi",
  "Zaspal, včerejší charitativní akce se protáhla",
  "Jel na soustředění veteránů",
  "Má trénink s osobním koučem",
  "Doktor mu doporučil odpočinek",
  "Řekl: já tohle nepotřebuju, já to umím",
  "Podepisuje dresy pro fanoušky",
  "Manažer ho odvolal na tiskovku",
  "Vystupuje v podcastu, nemohl to zrušit",
  "Točí reklamu, nesmí přijít zpocený",
  "Sponzor chtěl focení nové kolekce",
  "Zkouší tango do taneční soutěže",
  "Má autogramiádu v nákupním centru",
  "Je hostem v televizní talkshow",
  "Otevírá hospodu kamarádovi v Brně",
  "Soustředění staré gardy na Maledivách",
  "Komentuje v televizi zápas někoho slavnějšího",
  "Píše paměti a dneska přišla řada na kapitolu o trénincích",
  "Křtí knihu, prý ji i četl",
  "Hraje exhibici za hvězdy, na okres nezbyly síly",
  "Poslal za sebe vzkaz a podepsanou fotku",
  "Jeho auto nesmí na polní cestu, čeká na odvoz",
  "Dělá porotce v soutěži talentů",
  "Vysvětluje novinářům, proč ještě hraje",
]);

/** Sedí důvod na hráče a na den tréninku? */
export function reasonFits(r: TrainingReason, day: TrainingDay, player: { adult: boolean; hasJob: boolean }): boolean {
  if (r.adult && !player.adult) return false;
  if (r.job && !player.hasJob) return false;
  if (r.rural && day.district === "Praha") return false;
  if (r.weather && r.weather !== day.weather) return false;
  return climateFits(r.climate, day.temperature);
}

/** Všechny běžné důvody dohromady. Váhu skupiny určuje počet vět v ní. */
export const COMMON_REASONS: readonly TrainingReason[] = [
  ...WORK_REASONS, ...FAMILY_REASONS, ...HEALTH_REASONS, ...PUB_REASONS, ...HOBBY_REASONS, ...SLACKING_REASONS, ...BOOTS_REASONS,
];
