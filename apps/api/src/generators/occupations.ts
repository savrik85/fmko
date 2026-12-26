/**
 * Centrální registr povolání — povolání dle velikosti obce.
 *
 * Každé povolání má metadata ovlivňující gameplay:
 * - villages: kde se vyskytuje
 * - weight: relativní četnost
 * - injuryRisk/overtimeRisk: vliv na absence
 * - strengthBonus: vliv na fyzické atributy
 * - excuses: profesní SMS výmluvy
 */

import type { Rng } from "./rng";
import type { Weather } from "../engine/types";
import { climateFits, type Climate } from "../season/climate";
import { sharedWorkExcuses } from "./shared-work-excuses";

type VillageSize = "hamlet" | "village" | "town" | "small_city" | "city";

/**
 * Jedna profesní výmluva. Bez `weather` platí za každého počasí.
 *
 * Váže se na TOTÉŽ počasí, které hráč vidí v předpovědi u nadcházejícího
 * zápasu — `season/season-weather.ts` ho odvozuje deterministicky z kola,
 * takže předpověď, SMS i simulace pracují s jednou hodnotou. Vlastní kalendář
 * výmluvy mít nesmí, jinak by spoluhráč sháněl seno, zatímco venku sněží.
 */
export interface ProfExcuse {
  text: string;
  /** Počasí, za kterého výmluva dává smysl. Bez pole = za každého. */
  weather?: Weather[];
  /** Teplá, nebo studená část roku, podle teploty z téže předpovědi. Bez známé teploty vypadne. */
  climate?: Climate;
}

/** Podmínky dne, pro který se výmluva vybírá. */
export interface ExcuseDay { weather?: Weather; temperature?: number }

export interface Occupation {
  id: string;
  name: string;
  /** Váha výběru per velikost obce — vyšší = častější. 0 = může se stát ale velmi vzácně */
  w: Record<VillageSize, number>;
  injuryRisk: number;    // 0-1
  overtimeRisk: number;  // 0-1
  strengthBonus: number; // -2 to +3
  excuses: ProfExcuse[]; // Profesní SMS výmluvy
}

// Shortcut pro váhy: hamlet, village, town, small_city, city
function W(h: number, v: number, t: number, s: number, c: number): Record<VillageSize, number> {
  return { hamlet: h, village: v, town: t, small_city: s, city: c };
}

export const OCCUPATIONS: Occupation[] = [
  // ═══════════════════════════════════════
  // PŘEVÁŽNĚ VESNICKÁ (vysoká váha hamlet/village, nízká město)
  //                       hamlet  village town  s_city city
  // ═══════════════════════════════════════
  {
    id: "zemedelec", name: "Zemědělec", w: W(5, 3, 0, 0, 0),
    injuryRisk: 0.3, overtimeRisk: 0.5, strengthBonus: 2,
    excuses: [
      { text: "Musím orat, dokud to půda dovolí" },
      { text: "Kráva telí, nemůžu od ní odejít" },
      { text: "Kombajn se rozbil uprostřed pole, čekám na mechanika", climate: "warm" },
      { text: "Musím stříkat, jinak přijdu o úrodu", climate: "warm" },
      { text: "Seno musí být svezený, než začne pršet", climate: "warm" },
      { text: "Žně nepočkají, jedeme do tmy", weather: ["sunny", "cloudy"], climate: "warm" },
      { text: "Sklízíme, každá hodina bez deště se počítá", weather: ["sunny"], climate: "warm" },
      { text: "Krmím dobytek, v týhle plundře je nenechám venku", weather: ["snow", "rain"] },
    ],
  },
  {
    id: "traktorista", name: "Traktorista", w: W(4, 2.5, 0, 0, 0),
    injuryRisk: 0.2, overtimeRisk: 0.6, strengthBonus: 1,
    excuses: [
      { text: "Traktor se rozbil na poli, čekám na odtah" },
      { text: "Musím dojet naftu, pumpa zavírá v pět" },
      { text: "Oru sousedovi pole, slíbil jsem mu to už třikrát" },
      { text: "Vlečka má defekt, musím to řešit" },
      { text: "Hydraulika přestala fungovat, nezvednu radlici" },
      { text: "Musím odvézt brambory do sklepa, než začne mrznout" },
      { text: "Šéf poslal dělat cesty, nemůžu odjet" },
      { text: "Vozím obilí z pole, kombajn na mě čeká", weather: ["sunny", "cloudy"], climate: "warm" },
      { text: "Sype se cesta, jsem na pluhu od rána", weather: ["snow"] },
    ],
  },
  {
    id: "lesni_delnik", name: "Lesní dělník", w: W(4, 2.5, 0, 0, 0),
    injuryRisk: 0.5, overtimeRisk: 0.3, strengthBonus: 3,
    excuses: [
      { text: "Kácíme smrky, nemůžu odejít uprostřed" },
      { text: "Musím naložit dřevo, náklaďák jinej den nepřijede" },
      { text: "Praskla mi motorovka, bez ní jsem v lese k ničemu" },
      { text: "Honíme kůrovce, nemůžu nechat kluky samotný" },
      { text: "Čistíme paseku, revír to chtěl mít už minulej týden" },
    ],
  },
  {
    id: "drevorubec", name: "Dřevorubec", w: W(3, 1.5, 0, 0, 0),
    injuryRisk: 0.6, overtimeRisk: 0.3, strengthBonus: 3,
    excuses: [
      { text: "Spadl strom špatným směrem, musím to uklidit" },
      { text: "Mám objednaný palivový dřevo, lidi chtějí topit" },
      { text: "Zákazník si objednal pokácení, nemůžu odmítnout" },
      { text: "Pila mi vjela do boty. Noha dobrá, bota ne" },
      { text: "Musím štípat pro zákazníka, chce to před mrazy" },
    ],
  },
  {
    id: "vcelar", name: "Včelař", w: W(3, 1.5, 0, 0, 0),
    injuryRisk: 0.1, overtimeRisk: 0.2, strengthBonus: 0,
    excuses: [
      { text: "Rojí se mi včely, musím je chytit, než odletí", climate: "warm" },
      { text: "Musím stáčet med, je nejvyšší čas", climate: "warm" },
      { text: "Včely jsou agresivní, nemůžu od úlů odejít", climate: "warm" },
      { text: "Mám u úlů kontrolu z veteriny, musím být u toho" },
      { text: "Jeden úl napadly sršně, řeším to celý den", climate: "warm" },
      { text: "Roj mi utekl na hrušku, musím ho sundat", weather: ["sunny"], climate: "warm" },
      { text: "Točím med, rozdělaný to nenechám", weather: ["sunny", "cloudy"], climate: "warm" },
      { text: "Natírám úly, než na ně bude čas, bude pozdě" },
      { text: "Mám schůzi včelařů a letos mi hrozí funkce" },
      { text: "Prodávám med na trhu, stánek nemá kdo hlídat" },
      { text: "Leju svíčky z vosku, objednala si je škola", climate: "cold" },
      { text: "Někdo mi převrátil úl, jedu se podívat, co z něj zbylo" },
      { text: "Dělám rámky do úlů, mám jich udělat dvě stě" },
      { text: "Mám přednášku o včelách ve škole, děti chtějí ochutnávat" },
      { text: "Do úlu se mi dala myš, zachraňuju, co se dá" },
      { text: "Soused si stěžuje na včely, jdu ho uchlácholit sklenicí medu" },
      { text: "Vezu úly na nový stanoviště a to se dělá, až když včely spí" },
    ],
  },
  {
    id: "chovatel", name: "Chovatel", w: W(4, 2.5, 0, 0, 0),
    injuryRisk: 0.2, overtimeRisk: 0.4, strengthBonus: 1,
    excuses: [
      { text: "Prasnice se bude prasit, musím být u toho" },
      { text: "Utekla mi koza, honím ji po vsi" },
      { text: "Přijede veterinář a jinej termín nemá" },
      { text: "Slepice přestaly nést, musím zjistit proč" },
      { text: "Ohlásila se kontrola z veteriny, musím být doma" },
      { text: "Ovce se bahní, nemůžu od nich" },
    ],
  },
  {
    id: "kombajner", name: "Kombajnér", w: W(3, 1.5, 0, 0, 0),
    injuryRisk: 0.2, overtimeRisk: 0.7, strengthBonus: 1,
    excuses: [
      { text: "Žně nečekají, musím jet, dokud je sucho", climate: "warm" },
      { text: "Lidi mě mají objednanýho na pole, nemůžu je nechat čekat", climate: "warm" },
      { text: "Rozebírám kombajn, díly jsou po celý stodole" },
      { text: "Družstvo tlačí na dodávku, jedu do tmy", climate: "warm" },
      { text: "Stíhám poslední pole, než přijde déšť", climate: "warm" },
      { text: "Máme rozdělaný lán, do večera to nedáme", weather: ["sunny", "cloudy"], climate: "warm" },
      { text: "Čekám, až to oschne, a pak jedu do tmy", weather: ["rain"], climate: "warm" },
    ],
  },
  {
    id: "myslivec", name: "Myslivec", w: W(3, 1.5, 0, 0, 0),
    injuryRisk: 0.15, overtimeRisk: 0.2, strengthBonus: 0,
    excuses: [
      { text: "Mám naháňku na divočáky, je nás málo" },
      { text: "Je říje, sedím na posedu", climate: "warm" },
      { text: "Vlk se potlouká u vesnice, musíme hlídkovat" },
      { text: "Přijede komise kvůli odlovu, chystám papíry" },
      { text: "Někdo na silnici srazil srnce, jdu ho dohledat" },
      { text: "Máme naháňku, to se neodkládá", weather: ["snow", "wind"] },
      { text: "Jdu na čekanou, srnec chodí jen za šera", weather: ["cloudy"] },
    ],
  },
  {
    id: "kovar", name: "Kovář", w: W(2, 1, 0, 0, 0),
    injuryRisk: 0.4, overtimeRisk: 0.3, strengthBonus: 3,
    excuses: [
      { text: "Musím dokovat mříž, slíbil jsem ji a už mám zpoždění" },
      { text: "Rozjel se mi oheň ve výhni, nemůžu to nechat" },
      { text: "Přivezli mi koně k okování, musím to hned" },
      { text: "Popálil jsem si ruku u výhně, chlupy pryč a kus kůže taky" },
      { text: "Dodavatel přivezl ocel, musím ji hned zkontrolovat" },
    ],
  },
  {
    id: "hajny", name: "Hajný", w: W(3, 1.5, 0, 0, 0),
    injuryRisk: 0.1, overtimeRisk: 0.3, strengthBonus: 1,
    excuses: [
      { text: "Mám obchůzku, pytláci zase řádí" },
      { text: "Musím počítat zvěř pro statistiku" },
      { text: "Spadlý strom blokuje cestu, musím to řešit" },
      { text: "Turisti rozdělávají v lese ohně, držím hlídku", climate: "warm" },
      { text: "Hledám zraněnou srnu, viděl ji řidič na silnici" },
      { text: "Sázíme stromky, revír chce hotovo do mrazů", weather: ["wind", "cloudy"] },
      { text: "Krmelce se musí naplnit, než napadne víc", weather: ["snow"] },
    ],
  },
  {
    id: "spravce_rybniku", name: "Správce rybníka", w: W(2, 1, 0, 0, 0),
    injuryRisk: 0.1, overtimeRisk: 0.2, strengthBonus: 0,
    excuses: [
      { text: "Máme výlov, nemůžu chybět" },
      { text: "Hráz teče, musím to zastavit, než bude hůř" },
      { text: "Stavidlo se zaseklo, rybník přetéká" },
      { text: "Zjistili jsme úhyn ryb, řeším s veterinářem" },
      { text: "Musím krmit, kapr chce jíst dvakrát denně", climate: "warm" },
      { text: "Někdo mi v noci chytal ryby, sedím tam na číhané" },
      { text: "Vydra mi žere kapry, stavím ohradník" },
      { text: "Ucpal se přepad, stojím v tom po prsa" },
      { text: "Kachny mi vlezly do česel a ven neumějí" },
      { text: "Přijede vodohospodář měřit hráz, musím být u toho" },
      { text: "Rybáři mají schůzi a já jim nesu účty" },
    ],
  },
  {
    id: "sadar", name: "Sadař", w: W(2, 1, 0, 0, 0),
    injuryRisk: 0.2, overtimeRisk: 0.3, strengthBonus: 0,
    excuses: [
      { text: "Musím česat jablka, padaj ze stromů", climate: "warm" },
      { text: "Stříkání stromů se nedá odložit", climate: "warm" },
      { text: "Přijede parta na česání, musím je rozdělit po řadách", climate: "warm" },
      { text: "Moštárna mi dala termín, vezu jablka", climate: "warm" },
      { text: "V sadu je škůdce, musím stříkat, než zaprší", climate: "warm" },
      { text: "Sklízíme, jablka nepočkají", weather: ["sunny", "cloudy"], climate: "warm" },
      { text: "Řežu stromy, než začne míza", climate: "cold" },
      { text: "Srnky mi okousaly mladý stromky, oplocuju sad" },
      { text: "Vezu kvas do pálenice, na termín se čekalo dlouho" },
      { text: "Přivezli mi sazenice a kořeny nesmí uschnout" },
    ],
  },
  {
    id: "sezonni_delnik", name: "Sezonní dělník", w: W(3.5, 2, 0, 0, 0),
    injuryRisk: 0.3, overtimeRisk: 0.5, strengthBonus: 1,
    excuses: [
      { text: "Mám brigádu, nemůžu si dovolit přijít o prachy" },
      { text: "Šéf volal, že mě potřebuje, nemůžu říct ne" },
      { text: "Platí za den jako jinde za dva, to nemůžu pustit" },
      { text: "Bus na brigádu jede od 5 ráno, vrátím se v osm večer" },
      { text: "Dělám na chmelu a odtamtud se neodchází", climate: "warm" },
      { text: "Je sezóna, beru každou šichtu, co je", weather: ["sunny", "cloudy"], climate: "warm" },
    ],
  },
  {
    id: "chalupar", name: "Chalupář", w: W(2, 1, 0, 0, 0),
    injuryRisk: 0.2, overtimeRisk: 0.1, strengthBonus: 0,
    excuses: [
      { text: "Opravuju na chalupě střechu, musím to stihnout, než zaprší" },
      { text: "Přijeli hosté na chalupu, musím se o ně postarat" },
      { text: "Musím sundat okenice a zazimovat vodu", climate: "cold" },
      { text: "Kamna přestala táhnout, řeším to s kominíkem" },
      { text: "U chalupy ryjou divočáci, stavím plot" },
      { text: "Myši mi na chalupě sežraly rozvody, tahám nový dráty" },
      { text: "Studna na chalupě je suchá, vezu vodu v barelech" },
      { text: "Soused mi volal, že mám na chalupě otevřený dveře" },
      { text: "Na chalupě mi praskl kotel, jedu tam s kamnářem" },
      { text: "Slíbil jsem ženě, že na tý chalupě konečně něco dodělám" },
      { text: "Na chalupu mi vezou dřevo a sousedi si ho rádi půjčujou" },
    ],
  },

  // ═══════════════════════════════════════
  // ŘEMESLNÁ POVOLÁNÍ (village+)
  // ═══════════════════════════════════════
  {
    id: "zednik", name: "Zedník", w: W(2, 2.5, 2.5, 2, 1.5),
    injuryRisk: 0.4, overtimeRisk: 0.5, strengthBonus: 2,
    excuses: [
      { text: "Lijeme beton, nemůže to čekat" },
      { text: "Musím dodělat zeď, zákazník tlačí" },
      { text: "Přestavujem lešení a beze mě to kluci nedají" },
      { text: "Domíchávač přijede pozdě a beton nepočká" },
      { text: "Popraskala nám zeď, musíme ji podepřít" },
      { text: "Stavební sezóna, makáme do tmy", weather: ["sunny", "cloudy"], climate: "warm" },
      { text: "Beton se musí dodělat, jinak mi ztuhne", weather: ["sunny"] },
      { text: "Za deště zdít nemůžu, ale musím to zaplachtovat" },
    ],
  },
  {
    id: "tesar", name: "Tesař", w: W(1.5, 1.5, 1.5, 1.5, 1),
    injuryRisk: 0.4, overtimeRisk: 0.4, strengthBonus: 2,
    excuses: [
      { text: "Stavíme krov, nemůžu nechat kluky samotný" },
      { text: "Dřevo přivezli o den dřív, musím ho zpracovat" },
      { text: "Zákazník chce krov hned, jedeme i po tmě" },
      { text: "Přijel statik, musí mi potvrdit trámy" },
      { text: "Jeřáb je objednaný, nemůžu ho nechat čekat" },
      { text: "Krov musí být pod střechou, než přijdou deště", weather: ["cloudy", "wind"] },
      { text: "Nemůžu nechat rozdělaný krov v dešti" },
    ],
  },
  {
    id: "truhlar", name: "Truhlář", w: W(0.5, 1.5, 1.5, 1.5, 1),
    injuryRisk: 0.25, overtimeRisk: 0.3, strengthBonus: 1,
    excuses: [
      { text: "Dokončuju kuchyň, zákazník si stěžuje na zpoždění" },
      { text: "Lak schne a druhá vrstva se nanáší přesně po čtyřech hodinách" },
      { text: "Zákazník si přijde pro skříň, musím ji dokončit" },
      { text: "Frézka se zasekla, dělám to ručně" },
      { text: "Objednal jsem dřevo, právě ho přivezli" },
    ],
  },
  {
    id: "instalater", name: "Instalatér", w: W(0.5, 1.5, 1.5, 1.5, 1),
    injuryRisk: 0.2, overtimeRisk: 0.4, strengthBonus: 0,
    excuses: [
      { text: "Lidem teče strop, jedu na havárii" },
      { text: "Musím dodělat topení, lidi by zmrzli" },
      { text: "Stará paní má prasklou trubku, voda teče do bytu" },
      { text: "Připojuju bojler, nemůžu to nechat v půlce" },
      { text: "Čekám na materiál z velkoobchodu, přijede každou chvíli" },
      { text: "Půl vesnice nemá teplo, nemůžu odejít", weather: ["snow"] },
      { text: "Zamrzly trubky u Novákových, jedu tam hned", weather: ["snow"] },
    ],
  },
  {
    id: "pokryvac", name: "Pokrývač", w: W(0.3, 1, 1, 1, 0.8),
    injuryRisk: 0.5, overtimeRisk: 0.4, strengthBonus: 1,
    excuses: [
      { text: "Musím dodělat střechu, hlásí déšť" },
      { text: "Na střeše chybí pár tašek, musím to stihnout, než zateče" },
      { text: "Vítr mi odfoukl tašky z půlky střechy" },
      { text: "Soused mě prosí o okamžitou opravu, teče mu do postele" },
      { text: "Přivezli tašky, musím je vynosit nahoru, dokud mám výtah" },
      { text: "V týhle plundře zakrýváme střechu plachtou, sám ji neudržím", weather: ["snow", "wind"] },
      { text: "Asfaltovej pás se v tom vedru lepí, musím to dodělat večer", weather: ["sunny"], climate: "warm" },
      { text: "Za deště na střechu nelezu, ale musím to zaplachtovat" },
    ],
  },
  {
    id: "reznik", name: "Řezník", w: W(0.5, 1.5, 1.5, 1.5, 1),
    injuryRisk: 0.3, overtimeRisk: 0.3, strengthBonus: 2,
    excuses: [
      { text: "Mám objednanou porážku, to se nedá odložit" },
      { text: "Musím udělat klobásy na objednávku" },
      { text: "Bourám maso, přivezli ho pozdě" },
      { text: "Zabijačka u souseda, slíbil jsem pomoct" },
      { text: "Udírna se rozběhla, musím sledovat proces" },
      { text: "Mám v udírně dvacet kilo a ty se samy nehlídají" },
      { text: "Objednali si prase na hody a chtějí ho i s ovarem" },
      { text: "Zákazníci stojí frontu na jitrnice, letos je jich málo" },
      { text: "Nabrousil jsem nože a prst taky, mám ho zavázanej" },
    ],
  },
  {
    id: "pekar", name: "Pekař", w: W(0.3, 1, 1, 1, 0.8),
    injuryRisk: 0.15, overtimeRisk: 0.5, strengthBonus: 0,
    excuses: [
      { text: "Musím péct na ráno, těsto kyne" },
      { text: "Pec se porouchala, nemůžu odejít" },
      { text: "Kvásek selhal, musím dělat nové těsto" },
      { text: "Dělám svatební dort o třech patrech" },
      { text: "Přivezli špatnou mouku a těsto z ní teče" },
    ],
  },
  {
    id: "hospodsky", name: "Hospodský", w: W(0.5, 1.5, 1.5, 1.5, 1),
    injuryRisk: 0.05, overtimeRisk: 0.4, strengthBonus: 0,
    excuses: [
      { text: "Nemám záskok za bar" },
      { text: "Máme karaoke. Kéž bych mohl na fotbal" },
      { text: "Ohlásila se kontrola, musím být v hospodě" },
      { text: "Dovezli sud, musím ho napojit na pípu" },
      { text: "Přijede obchoďák z pivovaru, budeme ochutnávat. Pracovně" },
      { text: "V sále je svatba, lítám od výčepu do kuchyně", weather: ["sunny", "cloudy"] },
      { text: "Lidi se přišli ohřát a nechtějí domů, hospoda praská", weather: ["snow"] },
      { text: "Zahrádka je narvaná, nemůžu odejít od výčepu", weather: ["sunny"], climate: "warm" },
      { text: "Hospoda se sama neotevře a štamgasti by mi to neodpustili" },
      { text: "Máme u nás smuteční hostinu, u toho být musím" },
      { text: "Přijede hudba a chce vědět, kde má zásuvky" },
      { text: "Rozbila se pípa. To je u nás stav nouze" },
      { text: "Hrajou se u mě šipky, osm družstev a jeden záchod" },
      { text: "Číšník mi dal vědět, že nepřijde. Po SMS, jako teď já vám" },
    ],
  },
  {
    id: "prodavac", name: "Prodavač", w: W(0.5, 1.5, 1.5, 1.5, 1),
    injuryRisk: 0.05, overtimeRisk: 0.3, strengthBonus: -1,
    excuses: [
      { text: "Inventura, musím počítat zboží" },
      { text: "Kolegyně onemocněla, musím ji zastoupit" },
      { text: "Závoz přijel pozdě, musím to naskladnit" },
      { text: "Přijde velká objednávka a šéf chce všechny" },
      { text: "Kasa se zasekla, čekám na servisáka" },
      { text: "Lidi vykupujou krám kvůli sněhu, šéf volno nedá", weather: ["snow"] },
    ],
  },
  {
    id: "automechanik", name: "Automechanik", w: W(1.5, 2, 2, 1.5, 1),
    injuryRisk: 0.3, overtimeRisk: 0.4, strengthBonus: 1,
    excuses: [
      { text: "Zákazník jede na dovolenou a jeho auto leží u mě na kusy" },
      { text: "Mám rozebranej motor a nemůžu ho tak nechat" },
      { text: "Dodavatel přivezl díly, musím je zabudovat hned" },
      { text: "Diagnostika hlásí chybu a já ji hledám druhej den" },
      { text: "Zvedák se zasekl s autem nahoře, čekám na technika" },
    ],
  },
  {
    id: "svarac", name: "Svářeč", w: W(0.3, 1, 1, 1, 0.8),
    injuryRisk: 0.4, overtimeRisk: 0.4, strengthBonus: 1,
    excuses: [
      { text: "Svařuju bránu, nemůžu to nechat napůl" },
      { text: "Musím dodělat zábradlí, slíbil jsem to na víkend" },
      { text: "Chytil jsem zášleh do očí, musím být potmě" },
      { text: "Objednal jsem plyn, právě ho přivezli" },
      { text: "Zákazník čeká na garážová vrata" },
    ],
  },
  {
    id: "malir_pokoju", name: "Malíř pokojů", w: W(0.3, 1, 1, 1, 0.8),
    injuryRisk: 0.1, overtimeRisk: 0.3, strengthBonus: 0,
    excuses: [
      { text: "Maluju byt, barva schne a musím nanést další vrstvu" },
      { text: "Zákazník chce hotovo do pondělka" },
      { text: "Maluju školku, musí být hotovo, než přijdou děti" },
      { text: "Namíchal jsem špatnej odstín, paní chtěla „ne tak žlutou“" },
      { text: "Padl mi válec do barvy, čistím to hodinu" },
      { text: "Přes léto malujou všichni, mám nabito", weather: ["sunny", "cloudy"], climate: "warm" },
    ],
  },
  {
    id: "postovni", name: "Poštovní doručovatel", w: W(0.2, 0.5, 0.5, 0.5, 0.3),
    injuryRisk: 0.1, overtimeRisk: 0.2, strengthBonus: 0,
    excuses: [
      { text: "Mám přesčas, balíků je jak o Vánocích" },
      { text: "Kolega je na nemocenský, jedu dvě trasy" },
      { text: "Roznáším důchody a u každý babičky je kafe" },
      { text: "Pejsek u Novákových mě zase nepustil za branku" },
      { text: "Auto se mi porouchalo na obhůzce, čekám na odtah" },
    ],
  },
  {
    id: "spravce_hriste", name: "Správce hřiště", w: W(0.3, 0.3, 0.3, 0.3, 0.3),
    injuryRisk: 0.1, overtimeRisk: 0.2, strengthBonus: 0,
    excuses: [
      { text: "Musím posekat, aby bylo zítra vůbec na čem hrát", climate: "warm" },
      { text: "Prasklo potrubí u kabin, stojím ve vodě" },
      { text: "Někdo vyrazil dveře do šaten, volám policii" },
      { text: "Rozbilo se zavlažování, tahám hadici ručně", climate: "warm" },
      { text: "Lajnuju a podruhé to rovně neudělám" },
      { text: "Musím zalít, jinak mi tráva uschne", weather: ["sunny"], climate: "warm" },
      { text: "Odklízím sníh z hrací plochy, sám to nedám", weather: ["snow"] },
      { text: "Rozbila se lajnovačka, dělám to štětcem" },
      { text: "Krtek mi rozryl šestnáctku, válcuju to" },
      { text: "Peru dresy tří mužstev, a pračka umí jen jedno" },
      { text: "Natírám branky a nátěr musí zaschnout, než na něj někdo sáhne" },
      { text: "Někdo mi ukradl rohový praporky, sháním nový" },
      { text: "Divočáci rozryli půlku hřiště, zašlapávám drny" },
    ],
  },

  {
    id: "obchodnik", name: "Obchodník", w: W(0.5, 1, 1.5, 1.5, 1),
    injuryRisk: 0.05, overtimeRisk: 0.3, strengthBonus: 0,
    excuses: [
      { text: "Mám jednání s dodavatelem, nemůžu zrušit" },
      { text: "Jedu na veletrh, vracím se až večer" },
      { text: "Klient si vyžádal schůzku, nemůžu odmítnout" },
      { text: "Dělám reklamaci u velkého zákazníka" },
      { text: "Prezentace pro nový kontrakt se protáhne" },
    ],
  },
  {
    id: "opravarOS", name: "Opravář", w: W(1, 1.5, 1, 0.5, 0.3),
    injuryRisk: 0.2, overtimeRisk: 0.3, strengthBonus: 1,
    excuses: [
      { text: "Mám rozebraný čerpadlo a vesnice je bez vody" },
      { text: "Volali mě k havárii, musím jet hned" },
      { text: "Nefunguje výtah v paneláku, 8 pater bez něj" },
      { text: "Objednal jsem náhradní díly, právě dorazily" },
      { text: "Čekám s motorem v ruce, až dorazí těsnění" },
    ],
  },
  {
    id: "zahradnik", name: "Zahradník", w: W(1.5, 1.5, 1, 0.5, 0.3),
    injuryRisk: 0.15, overtimeRisk: 0.2, strengthBonus: 1,
    excuses: [
      { text: "Přišly stromky ze školky, musí do země" },
      { text: "Stříhám živý plot, zákazník tlačí na termín" },
      { text: "Mám namíchanej postřik, ten do druhýho dne nevydrží", climate: "warm" },
      { text: "Zákaznice chystá oslavu a zahrada má být jak ze žurnálu" },
      { text: "Sekačka se zadřela, stojím s ní v servisu", climate: "warm" },
      { text: "Je sezóna, sekám od rána do večera", weather: ["sunny", "cloudy"], climate: "warm" },
      { text: "Musím zabalit rostliny, než přijde mráz", weather: ["wind", "cloudy"], climate: "cold" },
    ],
  },
  {
    id: "ridic_autobusu", name: "Řidič autobusu", w: W(0.5, 1, 1.5, 1.5, 1),
    injuryRisk: 0.05, overtimeRisk: 0.5, strengthBonus: 0,
    excuses: [
      { text: "Mám směnu, jezdím tam a zpátky do večera" },
      { text: "Kolega nepřišel, musím ho zastoupit" },
      { text: "Porouchal se autobus, čekám na servis" },
      { text: "Dělám školní zájezd, nevrátím se dřív než v sedm" },
      { text: "Dispečink mě poslal nahradit nemocného kolegu" },
    ],
  },
  {
    id: "stolar", name: "Stolař", w: W(1, 1.5, 1, 0.5, 0.3),
    injuryRisk: 0.25, overtimeRisk: 0.3, strengthBonus: 1,
    excuses: [
      { text: "Dodělávám schody, zákazník stěhuje za týden" },
      { text: "Musím nařezat materiál, fréza je zrovna volná" },
      { text: "Zákazník přijde pro nábytek, musím ho dokončit" },
      { text: "Dřevo se mi zkroutilo, dělám to celý znova" },
      { text: "Chybí mi pár dílů, čekám na doručení" },
    ],
  },
  {
    id: "mistr_v_tovarne", name: "Mistr v továrně", w: W(0.3, 1, 2, 2, 1.5),
    injuryRisk: 0.15, overtimeRisk: 0.5, strengthBonus: 0,
    excuses: [
      { text: "Máme přesčas v továrně, šéf nás nepustí" },
      { text: "Porouchala se linka, musím to řešit" },
      { text: "Máme audit, z fabriky nikoho nepustí" },
      { text: "Celá paleta zmetků, hledám, kdo za to může. Asi já" },
      { text: "Půlka party marodí, drží to na mně" },
    ],
  },
  {
    id: "delnik_v_pile", name: "Dělník v pile", w: W(2, 1.5, 0, 0, 0),
    injuryRisk: 0.4, overtimeRisk: 0.4, strengthBonus: 2,
    excuses: [
      { text: "Pořezali jsme velkou zakázku, musíme to dodělat" },
      { text: "Přivezli kmeny, musíme je pořezat, dokud jsou čerstvý" },
      { text: "Zasekl se pás, dokud ho neopravím, pila stojí" },
      { text: "Šéf nabídl dvojnásobnou sazbu, nemůžu odmítnout" },
      { text: "Děláme zakázku do Rakouska a kamion už čeká" },
    ],
  },
  {
    id: "delnik_v_kamenolomu", name: "Dělník v kamenolomu", w: W(1, 0.5, 0, 0, 0),
    injuryRisk: 0.5, overtimeRisk: 0.4, strengthBonus: 3,
    excuses: [
      { text: "Posunuli nám odstřel, musím být na místě" },
      { text: "Nakládáme štěrk, kamion čeká" },
      { text: "Drtič se zastavil, musím pomoct s uvolněním" },
      { text: "Máme školení bezpečnosti, podepisuje se každej" },
      { text: "Přijela nová parta, musím jim vysvětlit postupy" },
    ],
  },

  // ═══════════════════════════════════════
  // MĚSTSKÁ POVOLÁNÍ (town+)
  // ═══════════════════════════════════════
  {
    id: "ridic_kamionu", name: "Řidič kamionu", w: W(0.2, 0.5, 2, 2, 1.5),
    injuryRisk: 0.15, overtimeRisk: 0.7, strengthBonus: 0,
    excuses: [
      { text: "Jsem v Německu, domů se dostanu až po zápase" },
      { text: "Čekám na vykládku, přede mnou je dvanáct kamionů" },
      { text: "Šéf mě poslal na extra jízdu, nemohl jsem odmítnout" },
      { text: "Musím držet povinnou pauzu, stojím na odpočívadle" },
      { text: "Zavřeli hranici, stojím v koloně" },
      { text: "Stojím v koloně, silnice jsou neprůjezdný", weather: ["snow"] },
    ],
  },
  {
    id: "elektrikar", name: "Elektrikář", w: W(0.1, 0.3, 1.5, 1.5, 1.5),
    injuryRisk: 0.25, overtimeRisk: 0.4, strengthBonus: 0,
    excuses: [
      { text: "Spadl sloup, jedu na výjezd" },
      { text: "Musím dodělat rozvody, jinak lidi nebudou mít proud" },
      { text: "Zkrat v panelovém domě, hlídám to" },
      { text: "Vypadává rozvaděč a nikdo neví proč. Ani já" },
      { text: "Dělám revizi a šéf ji chce mít hned" },
      { text: "Vypadl proud v celé ulici, hledám poruchu", weather: ["wind", "snow"] },
      { text: "Vichřice strhla dráty, jsme venku všichni" },
    ],
  },
  {
    id: "hasic", name: "Hasič", w: W(0.1, 0.3, 1, 1, 1),
    injuryRisk: 0.2, overtimeRisk: 0.3, strengthBonus: 2,
    excuses: [
      { text: "Máme pohotovost, nemůžu odejít ze stanice" },
      { text: "Držím službu za kolegu, sirény si nevybírají" },
      { text: "Máme cvičnej zásah na dálnici, velitel chce všechny" },
      { text: "Máme cvičení a velitel nikoho nepustí" },
      { text: "Čistíme studny po vsích, je nás na to málo" },
    ],
  },
  {
    id: "policista", name: "Policista", w: W(0.1, 0.3, 1, 1, 1),
    injuryRisk: 0.15, overtimeRisk: 0.4, strengthBonus: 1,
    excuses: [
      { text: "Mám službu, nedomluvil jsem si výměnu" },
      { text: "Vyšetřujeme případ, nemůžu odejít" },
      { text: "Vloupání u benzínky, zajišťuju místo činu" },
      { text: "Dělám pořádek na jiným zápase. Taky ironie" },
      { text: "Kolega si zlomil ruku, beru jeho služby" },
    ],
  },
  {
    id: "kuchar", name: "Kuchař", w: W(0.1, 0.3, 1.5, 1.5, 1.5),
    injuryRisk: 0.15, overtimeRisk: 0.4, strengthBonus: 0,
    excuses: [
      { text: "Máme plný restauraci, nemůžu odejít od plotny" },
      { text: "Kolega onemocněl, vařím sám" },
      { text: "Šéf vzal raut pro sto lidí a kuchaři jsme dva" },
      { text: "Přivezli špatnou dodávku, řeším reklamaci" },
      { text: "Stroj se zasekl, musím to dělat ručně" },
      { text: "Vaříme na oslavu, mám objednaných sto padesát porcí", weather: ["sunny", "cloudy"] },
      { text: "Jeden firemní večírek za druhým, kuchyň jede naplno", weather: ["snow"] },
    ],
  },
  {
    id: "cisnik", name: "Číšník", w: W(0.1, 0.3, 1, 1, 1),
    injuryRisk: 0.05, overtimeRisk: 0.4, strengthBonus: -1,
    excuses: [
      { text: "Máme svatbu v restauraci, potřebují mě" },
      { text: "Šéf mě nemůže uvolnit, je plno" },
      { text: "Oslava sedmdesátin pro čtyřicet lidí, šéf mě tam chce" },
      { text: "Kolegyně dala výpověď, obsluhuju celej lokál sám" },
      { text: "Pokladna se sekla, řešíme to s technikem" },
      { text: "Máme plnej salonek, roznáším od rána do noci", weather: ["sunny", "cloudy"] },
      { text: "Kvůli sněhu nepřišla půlka směny, šéf volno nedá", weather: ["snow"] },
    ],
  },
  {
    id: "skladnik", name: "Skladník", w: W(0.1, 0.3, 1.5, 1.5, 1.5),
    injuryRisk: 0.2, overtimeRisk: 0.5, strengthBonus: 1,
    excuses: [
      { text: "Přijela dodávka, musím to naskladnit" },
      { text: "Inventura, nemůžu odejít" },
      { text: "Ještěrka se rozbila, nakládáme ručně" },
      { text: "Zákazník si vyžádal okamžitou expedici" },
      { text: "Kamion zapadl na rampě, řešíme to s technikou" },
    ],
  },
  {
    id: "zachranar", name: "Záchranář", w: W(0, 0.1, 0.5, 0.5, 0.5),
    injuryRisk: 0.1, overtimeRisk: 0.3, strengthBonus: 1,
    excuses: [
      { text: "Mám službu na záchrance" },
      { text: "Kolega onemocněl, musím ho zastoupit" },
      { text: "Směna na záchrance se natáhla, kolegové nemají koho poslat" },
      { text: "Vezu pacienta přes půl republiky, vrátím se pozdě" },
      { text: "Držím pohotovost, z ní se neodchází" },
    ],
  },
  {
    id: "strojni_inzenyr", name: "Strojní inženýr", w: W(0, 0.1, 0.5, 0.5, 0.5),
    injuryRisk: 0.1, overtimeRisk: 0.3, strengthBonus: 0,
    excuses: [
      { text: "Hoří mi termín na projektu, musím to dokončit" },
      { text: "Odběratel trvá na tom, abych byl u zkušebního provozu" },
      { text: "Konstrukční výkresy mi odmítli, musím je přepracovat" },
      { text: "Přijede zákazník na prohlídku závodu a já ho provádím" },
      { text: "Vedení svolalo poradu, prý krátkou. To znám" },
    ],
  },
  {
    id: "podnikatel", name: "Podnikatel", w: W(0.1, 0.3, 1, 1, 1),
    injuryRisk: 0.05, overtimeRisk: 0.3, strengthBonus: 0,
    excuses: [
      { text: "Mám jednání s odběratelem, nemůžu zrušit" },
      { text: "Přijede daňová poradkyně a já ještě hledám účtenky" },
      { text: "Volali z finančáku, tam se chodí osobně a rád" },
      { text: "Nový zákazník chce vidět provoz" },
      { text: "Zaměstnanec dal výpověď, řeším předávání" },
    ],
  },

  // ═══════════════════════════════════════
  // MĚSTSKÁ / KANCELÁŘSKÁ (city)
  // ═══════════════════════════════════════
  {
    id: "programator", name: "Programátor", w: W(0, 0.1, 0.3, 1, 1.5),
    injuryRisk: 0.02, overtimeRisk: 0.3, strengthBonus: -2,
    excuses: [
      { text: "Nasazujeme novou verzi a já u toho musím sedět" },
      { text: "Spadl nám server a já mám pohotovost" },
      { text: "Předvádíme zákazníkovi, co jsme udělali. Snad to půjde zapnout" },
      { text: "Vrátili mi celou práci k předělání, sedím u toho do noci" },
      { text: "Mám volání s klientem v Americe, nemůžu přesunout" },
    ],
  },
  {
    id: "ucetni", name: "Účetní", w: W(0, 0.1, 0.3, 1, 1.5),
    injuryRisk: 0.02, overtimeRisk: 0.4, strengthBonus: -2,
    excuses: [
      { text: "Uzávěrka, počítám do noci" },
      { text: "Přiznání k DPH hoří a systém taky" },
      { text: "Klient má audit a půlka dokladů je v krabici od bot" },
      { text: "Finanční úřad chce doplňující podklady" },
      { text: "Nesedí mi osm korun, dokud je nenajdu, nejdu nikam" },
    ],
  },
  {
    id: "ucitel", name: "Učitel", w: W(0.1, 0.3, 1, 1, 1),
    injuryRisk: 0.05, overtimeRisk: 0.2, strengthBonus: -1,
    excuses: [
      { text: "Mám dozor na školním výletě" },
      { text: "Rodičovská schůzka, nemůžu to zrušit" },
      { text: "Opravuji písemky do večera" },
      { text: "Zastupuju nemocného kolegu, učím dvojnásobek" },
      { text: "Máme pedagogickou radu, ta nikdy neskončí včas" },
      { text: "Uzavírám známky, půlka třídy je na vážkách" },
      { text: "Dostal jsem na krk novou třídu, chystám nástěnky" },
    ],
  },
  {
    id: "urednik", name: "Úředník", w: W(0, 0.1, 0.3, 1, 1.5),
    injuryRisk: 0.02, overtimeRisk: 0.2, strengthBonus: -2,
    excuses: [
      { text: "Musím dodělat podklady pro zastupitelstvo" },
      { text: "Audit, nemůžu chybět" },
      { text: "Starosta svolal mimořádnou poradu" },
      { text: "Dělám hlášení pro kraj a tabulka má sto řádků" },
      { text: "Na přepážce je fronta až na schody, držíme to dva" },
    ],
  },

  // ═══════════════════════════════════════
  // PRAŽSKÉ / MĚSTSKÉ (town/city)
  // ═══════════════════════════════════════
  {
    id: "revizor", name: "Revizor", w: W(0, 2, 3, 2, 3),
    injuryRisk: 0.05, overtimeRisk: 0.3, strengthBonus: 0,
    excuses: [
      { text: "Mám kontrolní den na dvaadvacítce" },
      { text: "Revizoři mají poradu na Florenci" },
      { text: "Chytil jsem černého pasažéra, musím sepsat protokol" },
      { text: "Cestující se bránil, volám parťáky" },
      { text: "Nasazení na noční trase, končím v pět ráno" },
    ],
  },
  {
    id: "tramvajak", name: "Řidič tramvaje", w: W(0, 3, 4, 3, 4),
    injuryRisk: 0.1, overtimeRisk: 0.6, strengthBonus: 0,
    excuses: [
      { text: "Mám směnu na trojce" },
      { text: "Kolega nepřišel, musím jet za něj" },
      { text: "Výluka na Vinohradské, musím objíždět" },
      { text: "Ranní směna na Barrandov, nekončím do šesti" },
    ],
  },
  {
    id: "bezdomovec", name: "Bezdomovec", w: W(0, 0.5, 1, 1, 2),
    injuryRisk: 0.2, overtimeRisk: 0.05, strengthBonus: -1,
    excuses: [
      { text: "Někdo mi obsadil lavičku" },
      { text: "Sbírám lahve u Tesca" },
      { text: "Spím pod mostem, nepřišla mi SMS" },
      { text: "Ztratil jsem boty" },
      { text: "Přes noc mi někdo odnesl spacák, jdu ho hledat" },
      { text: "Rozdávají polívku a tu nemůžu propásnout" },
      { text: "Mám slíbený místo v azylovým domě, musím tam být osobně" },
      { text: "Kopačky mám, ale každou jinou a obě levý" },
      { text: "Zavřeli nádraží, stěhuju se jinam" },
      { text: "Mám brigádu na den, platí hned a na ruku" },
      { text: "Čekám na doktora, co ošetřuje zadarmo" },
    ],
  },
  {
    id: "ridic_boltu", name: "Řidič Boltu", w: W(0, 2, 3, 2, 4),
    injuryRisk: 0.05, overtimeRisk: 0.4, strengthBonus: 0,
    excuses: [
      { text: "Mám bonusovej cíl, ještě 3 jízdy" },
      { text: "Beru jízdy na letiště, tam se dá vydělat" },
      { text: "V tyhle dny jsou nejlepší ceny, nemůžu nejezdit" },
      { text: "Zablokovali mi účet kvůli jedný hvězdičce, jdu to vyřídit osobně" },
      { text: "Auto musí na technickou, jinak nevyjedu" },
      { text: "Splácím auto, takže jezdím, i když bych radši kopal" },
      { text: "Mám stížnost, že moc mluvím o fotbale" },
      { text: "Vezmu ještě pár jízd, chybí mi na nájem" },
      { text: "Někdo mi pozvracel sedačky, čistím to" },
      { text: "Mám noční jízdy, přes den spím" },
    ],
  },
  {
    id: "barman", name: "Barman", w: W(0, 2, 3, 2, 3),
    injuryRisk: 0.05, overtimeRisk: 0.5, strengthBonus: 0,
    excuses: [
      { text: "Máme večer kapelu, bar bude plnej" },
      { text: "Kolegyně onemocněla, musím zastoupit" },
      { text: "Vytopil nás sud, sušíme celej sklep" },
      { text: "Máme objednanou rozlučku se svobodou, dvě stě štamprlí" },
      { text: "Zavírám ve čtyři ráno a pak ještě počítám kasu" },
      { text: "Letní scéna frčí, stojím za barem do rána", weather: ["sunny"], climate: "warm" },
      { text: "Každej se chce zahřát, svařák teče proudem", weather: ["snow"] },
    ],
  },
  {
    id: "kuryr", name: "Kurýr", w: W(0, 2, 3, 2, 4),
    injuryRisk: 0.15, overtimeRisk: 0.5, strengthBonus: 0,
    excuses: [
      { text: "Mám ještě 15 balíků do konce směny" },
      { text: "Přehodili mi rajón, vozím přes celý město" },
      { text: "Zásilkovna plná, čekám na vyzvednutí" },
      { text: "Vozím potřetí balík pánovi, kterej nikdy není doma" },
      { text: "Rozbilo se mi kolo, bez něj nevydělám ani korunu" },
    ],
  },
  {
    id: "vratny", name: "Vrátný", w: W(0, 1.5, 2.5, 1.5, 2.5),
    injuryRisk: 0.02, overtimeRisk: 0.3, strengthBonus: 0,
    excuses: [
      { text: "Nemůžu opustit vrátnici, čekám na zásilku" },
      { text: "Kolega na střídání nechodí, sedím tu za dva" },
      { text: "Alarm se spustil, musím počkat na policii" },
      { text: "Ztratil se klíč od hlavních vrat a nikdo nejde domů" },
      { text: "Kontrola vedení budovy, nemůžu opustit post" },
    ],
  },
  {
    id: "taxikar", name: "Taxikář", w: W(0, 2, 3, 2, 3),
    injuryRisk: 0.05, overtimeRisk: 0.5, strengthBonus: 0,
    excuses: [
      { text: "Mám objednanou jízdu na letiště" },
      { text: "Mám zaplacenou jízdu přes celou republiku" },
      { text: "Zákazník mi v autě nechal pas, vezu mu ho na letiště" },
      { text: "Mám objednanou svatbu, vozím hosty sem a tam" },
      { text: "Cestující mě žádá o jízdu do Plzně, nemůžu odmítnout" },
      { text: "Mám stálou zákaznici a ta jezdí na hřbitov přesně na čas" },
      { text: "Vezu ženicha. Bez něj to nezačne" },
      { text: "Dispečink mě nepustí, jezdíme jen tři" },
      { text: "Taxametr zlobí, bez opravy nesmím vyjet" },
      { text: "Mám letiště tam a zpátky, a pak ještě jednou" },
    ],
  },
  {
    id: "prodavac_trafika", name: "Prodavač v trafice", w: W(0, 1.5, 2.5, 1.5, 2.5),
    injuryRisk: 0.02, overtimeRisk: 0.3, strengthBonus: -1,
    excuses: [
      { text: "Musím zavřít krám, kolega nepřijde" },
      { text: "Ohlásila se kontrola z finančáku" },
      { text: "Přivezli noviny pozdě, musím je roztřídit" },
      { text: "Závoz loterie se opozdil, čekám" },
      { text: "Někdo ukradl časopisy z výlohy, řeším to s policií" },
      { text: "Lidi se choděj ohřívat a já nemůžu zavřít", weather: ["snow"] },
      { text: "Je velkej jackpot a půlka ulice chce tiket" },
      { text: "Přebírám zboží a pak ho počítám, kolegyně má dovolenou" },
      { text: "Vykradli nás, čekám na policii a počítám cigára" },
      { text: "Přijede závoz časopisů, bez podpisu ho nevyloží" },
      { text: "Otevírám za kolegyni, klíče má jen jeden z nás" },
    ],
  },
  {
    id: "metar", name: "Metař", w: W(0, 1.5, 2.5, 1.5, 2.5),
    injuryRisk: 0.15, overtimeRisk: 0.4, strengthBonus: 1,
    excuses: [
      { text: "Uklízíme po koncertu na Letný", climate: "warm" },
      { text: "Přidali mi k rajónu Smíchov, nestíhám" },
      { text: "Mám na starost Karlák a kolega marodí" },
      { text: "Spadl strom přes chodník, uklízím větve" },
      { text: "Odklízíme sníh po celým centru, volno mají zakázaný všichni" },
    ],
  },
  {
    id: "strojvedouci_metro", name: "Strojvedoucí metra", w: W(0, 2, 3, 2, 3),
    injuryRisk: 0.05, overtimeRisk: 0.6, strengthBonus: 0,
    excuses: [
      { text: "Mám noční na lince B" },
      { text: "Kolega volal nemocného, musím ho zastoupit" },
      { text: "Je výluka na Florenci, povolali všechny" },
      { text: "Přeházeli nám směny a zbylo na mě odpoledne" },
      { text: "Technická kontrola soupravy, jsem v depu" },
    ],
  },
  {
    id: "hlidac_parkoviste", name: "Hlídač parkoviště", w: W(0, 1.5, 2, 1, 1.5),
    injuryRisk: 0.02, overtimeRisk: 0.3, strengthBonus: 0,
    excuses: [
      { text: "Kolega na střídání marodí, zůstávám na parkovišti" },
      { text: "Řeším nabouraný auto na P+R" },
      { text: "Závora se zasekla, čekám na technika" },
      { text: "Pokladna nefunguje, musím ručně přepočítat" },
      { text: "Někdo mi zavřel vjezd a odtahovka nejede" },
    ],
  },
  {
    id: "poulicni_muzikant", name: "Pouliční muzikant", w: W(0, 1, 1.5, 1, 2),
    injuryRisk: 0.05, overtimeRisk: 0.1, strengthBonus: -1,
    excuses: [
      { text: "Mám dobré místo na Karláku, nemůžu odejít" },
      { text: "Kytaru mi zabavil strážník, řeším to" },
      { text: "Praskla mi struna a hraju, než si vydělám na novou" },
      { text: "Turisti teď dávají nejvíc, musím hrát" },
      { text: "Buskerská licence mi propadla, jsem na úřadě" },
      { text: "Hraju na svatbě, vzali mě i bez saka" },
      { text: "Praskla mi struna i nervy, sháním oboje" },
      { text: "Mám povolení hrát jen v určitej čas a je to zrovna tehdy" },
      { text: "Hraju v domově důchodců, tam mě mají rádi" },
      { text: "Nahráváme s kapelou demo, studio je zaplacený" },
    ],
  },
  {
    id: "ridic_mhd", name: "Řidič autobusu MHD", w: W(0, 2, 3, 2, 3),
    injuryRisk: 0.05, overtimeRisk: 0.6, strengthBonus: 0,
    excuses: [
      { text: "Mám směnu na 119 na letiště" },
      { text: "Dali mi dlouhou směnu přes Smíchov" },
      { text: "Je nás málo, jezdíme i místo volna" },
      { text: "Cestující nám dělá problémy, volám policii" },
      { text: "Dispečink změnil rozpis, nemůžu to přehodit" },
    ],
  },
  {
    id: "uklidova_firma", name: "Uklízeč kanceláří", w: W(0, 1.5, 2.5, 1.5, 2.5),
    injuryRisk: 0.1, overtimeRisk: 0.4, strengthBonus: 0,
    excuses: [
      { text: "Uklízíme kanceláře na Pankráci, noční směna" },
      { text: "Šéf vzal zakázku navíc a volno nedává" },
      { text: "Mytí oken v Chodovské věži, stavíme lešení" },
      { text: "Havarijní úklid po záplavě v suterénu" },
      { text: "Strojový úklid, nemůžu to přerušit" },
    ],
  },

  // ═══════════════════════════════════════
  // UNIVERZÁLNÍ (věkové)
  // ═══════════════════════════════════════
  {
    id: "student", name: "Student", w: W(0, 0, 0, 0, 0), // Přiřazuje se dle věku
    injuryRisk: 0.1, overtimeRisk: 0.1, strengthBonus: 0,
    excuses: [
      { text: "Mám zkoušku a z látky jsem viděl jen obal" },
      { text: "Naši mě nepustili, prej nejdřív škola" },
      { text: "Mám brigádu a směnu mi nikdo nevezme" },
      { text: "Mám odevzdat seminárku a zatím mám nadpis" },
      { text: "Děláme s klukama projekt do školy, bez mýho počítače to nejde" },
      { text: "Píšeme čtvrtletku z matiky a já neumím ani zadání" },
      { text: "Mám praxi ve firmě a tam se mě na zápas neptali" },
      { text: "Propadám z němčiny, naši mi zabavili kopačky" },
      { text: "Máme zkoušku s divadelním kroužkem, hraju strom" },
      { text: "Učitel mi dal poslední šanci opravit si známku" },
      { text: "Jedeme se třídou na exkurzi, domů se dostanu večer" },
      { text: "Mám brigádu ve skladu, šetřím na řidičák" },
      { text: "Učím se na zkoušky a už vím, že je toho hodně" },
      { text: "Spolužák mi půjčil sešit jen na jeden den" },
      { text: "Na internátu mi dali zákaz vycházek, dlouhej příběh" },
      { text: "Dělám seminárku ve skupině. Skupina jsem já" },
      { text: "Naši jedou pryč a já hlídám mladší ségru" },
      { text: "Mám přijímačky nanečisto, prej jsou důležitý" },
      { text: "Roznáším letáky, za pět set korun tejdně" },
      { text: "Jsem na lyžáku, volám ze svahu", climate: "cold" },
      { text: "Mám letní brigádu na koupališti, dělám hranolky", climate: "warm" },
    ],
  },
  {
    id: "nezamestnany", name: "Nezaměstnaný", w: W(0.5, 0.5, 0.5, 0.5, 0.5),
    injuryRisk: 0.05, overtimeRisk: 0.05, strengthBonus: 0,
    excuses: [
      { text: "Mám pohovor, nemůžu přijít" },
      { text: "Musím na úřad práce" },
      { text: "Přišla mi nabídka práce, rozhodujeme se doma" },
      { text: "Na pracáku mi domluvili schůzku, tu odložit nejde" },
      { text: "Ženská řekla, že než si najdu práci, fotbal nebude" },
      { text: "Mám rekvalifikaci, za absenci mi seberou peníze" },
      { text: "Pozvali mě na druhý kolo pohovoru, to se mi ještě nestalo" },
      { text: "Jedu na den zkusit práci ve skladu" },
      { text: "Domluvil jsem si brigádu, konečně něco" },
      { text: "Na úřadě chtějí papír, kterej mi dá jen jinej úřad" },
      { text: "Obcházím firmy, po telefonu mě všude odbudou" },
      { text: "Známej shání chlapa na výkopy, beru to" },
    ],
  },
  {
    id: "duchodce", name: "Důchodce", w: W(0, 0, 0, 0, 0), // Přiřazuje se dle věku
    injuryRisk: 0.15, overtimeRisk: 0.0, strengthBonus: -1,
    excuses: [
      { text: "Doktor mi zakázal běhat" },
      { text: "Mám vyšetření v nemocnici" },
      { text: "Hlídám vnoučata" },
      { text: "Slíbil jsem sousedce, že jí dovezu nákup" },
      { text: "Klub důchodců má turnaj v mariáši a já obhajuju" },
      { text: "Manželka chce opravit plot a už mi vyndala kladivo" },
      { text: "Vnučka má vystoupení a děda sedí v první řadě" },
      { text: "Mám objednaný lázně, letos to konečně vyšlo" },
      { text: "Kolena hlásí změnu počasí a mají pravdu vždycky" },
      { text: "Doktorka mi řekla, ať se na svůj věk podívám do občanky" },
      { text: "Hlídám vnuka a ten kope líp než já" },
      { text: "Opravuju vnukovi kolo, slíbil jsem mu to na svou čest" },
      { text: "Manželka mě přihlásila na zájezd. Autobus, zámek, oběd" },
      { text: "Mám brigádu ve vrátnici, důchod se sám nezvedne" },
      { text: "Zahrada nepočká, okurky taky ne", climate: "warm" },
    ],
  },
];

/**
 * Vybere profesní výmluvu vhodnou pro daný den: vlastní povolání i společnou jeho oboru.
 * Bez známého počasí a teploty zbydou jen výmluvy, které platí pořád. Každé povolání proto
 * musí mít aspoň jednu bez podmínek, hlídá to test.
 */
export function pickProfessionalExcuse(
  rng: Rng,
  occ: Occupation,
  { weather, temperature }: ExcuseDay = {},
  /** Výmluvy, které už v tomhle losu padly: přeskočí se na další, losuje se stejně jednou. */
  used?: ReadonlySet<string>,
): string {
  const list = [...occ.excuses, ...sharedWorkExcuses(occ.id)]
    .filter((e) => (!e.weather || (weather !== undefined && e.weather.includes(weather))) && climateFits(e.climate, temperature));
  const start = Math.floor(rng.random() * list.length);
  if (used) {
    for (let k = 0; k < list.length; k++) {
      const candidate = list[(start + k) % list.length];
      if (!used.has(candidate.text)) return candidate.text;
    }
  }
  return list[start].text;
}

/**
 * Pick occupation based on village size and player age.
 */
// Rural occupation IDs — only in non-Praha districts
const RURAL_ONLY = new Set([
  "zemedelec", "traktorista", "lesni_delnik", "drevorubec", "vcelar",
  "chovatel", "kombajner", "myslivec", "kovar", "hajny",
  "spravce_rybniku", "sadar", "sezonni_delnik", "chalupar",
  "delnik_v_pile", "delnik_v_kamenolomu",
]);

// Urban occupation IDs — only in Praha
const URBAN_ONLY = new Set([
  "revizor", "tramvajak", "bezdomovec", "ridic_boltu", "kuryr",
  "vratny", "taxikar", "prodavac_trafika", "metar", "strojvedouci_metro",
  "hlidac_parkoviste", "poulicni_muzikant", "ridic_mhd", "uklidova_firma",
]);

export function pickOccupation(rng: Rng, villageSize: string, age: number, district?: string): Occupation {
  // Age overrides
  if (age < 20) return OCCUPATIONS.find((o) => o.id === "student")!;
  if (age > 55 && rng.random() < 0.4) return OCCUPATIONS.find((o) => o.id === "duchodce")!;

  const size = (villageSize as VillageSize) || "village";
  const isPraha = district === "Praha";

  const weights: Record<string, number> = {};
  for (const o of OCCUPATIONS) {
    // Praha: skip rural, non-Praha: skip urban
    if (isPraha && RURAL_ONLY.has(o.id)) continue;
    if (!isPraha && URBAN_ONLY.has(o.id)) continue;
    const w = o.w[size] ?? 0;
    if (w > 0) weights[o.id] = w;
  }

  const selectedId = rng.weighted(weights);
  return OCCUPATIONS.find((o) => o.id === selectedId) ?? OCCUPATIONS.find((o) => o.id === "nezamestnany")!;
}

/**
 * Get occupation by ID.
 */
export function getOccupation(id: string): Occupation | undefined {
  return OCCUPATIONS.find((o) => o.id === id);
}

/**
 * Get occupation by name.
 */
export function getOccupationByName(name: string): Occupation | undefined {
  return OCCUPATIONS.find((o) => o.name === name);
}

/**
 * Kdy který obor stojí v práci.
 *
 * Chat s hráčem potřebuje vědět, jestli ho trenérova SMS zastihla u zdi,
 * za volantem nebo v posteli. Tabulka je schválně mimo `OCCUPATIONS`:
 * je to vlastnost oboru, ne parametr generátoru, a takhle se dá přečíst
 * na jednom místě, aniž by se prolistovalo osmašedesát objektů.
 *
 * `denni` je výchozí, vyjmenované jsou jen výjimky.
 */
export type Smena = "denni" | "rano" | "smenny" | "vecerni" | "volny";

const SMENY: Record<string, Smena> = {
  // Od tmy do tmy, začíná se, když ostatní spí.
  zemedelec: "rano", traktorista: "rano", kombajner: "rano", chovatel: "rano",
  pekar: "rano", metar: "rano", postovni: "rano", lesni_delnik: "rano",
  drevorubec: "rano", spravce_rybniku: "rano",
  // Nepravidelné směny včetně nocí a víkendů.
  hasic: "smenny", policista: "smenny", zachranar: "smenny", vratny: "smenny",
  ridic_autobusu: "smenny", ridic_mhd: "smenny", tramvajak: "smenny",
  strojvedouci_metro: "smenny", ridic_kamionu: "smenny", revizor: "smenny",
  hlidac_parkoviste: "smenny", uklidova_firma: "smenny", mistr_v_tovarne: "smenny",
  // Začínají, když ostatní končí.
  hospodsky: "vecerni", barman: "vecerni", cisnik: "vecerni", kuchar: "vecerni",
  taxikar: "vecerni", ridic_boltu: "vecerni", poulicni_muzikant: "vecerni",
  // Vlastní rozvrh, pevnou dobu nemají.
  podnikatel: "volny", programator: "volny", student: "volny",
  nezamestnany: "volny", duchodce: "volny", bezdomovec: "volny",
  kuryr: "volny", myslivec: "volny", vcelar: "volny", chalupar: "volny",
  sezonni_delnik: "volny",
};

/** Směna podle názvu povolání. Neznámé povolání chodí do práce na ranní. */
export function smenaProPovolani(name: string | undefined): Smena {
  if (!name) return "denni";
  const occ = getOccupationByName(name);
  return (occ ? SMENY[occ.id] : undefined) ?? "denni";
}

/**
 * Jak práce bere hráče od zápasu (přičítá se k šanci na absenci). Zápasy jsou o víkendu
 * odpoledne: směnaři a hospodští tou dobou často slouží, zemědělec má práci i v sobotu,
 * kdo si rozvrh určuje sám (student, podnikatel), přijde spíš. K tomu přesčasy oboru.
 *
 * Dřív povolání jen vybíralo text výmluvy, šanci na absenci neměnilo. Průměr přes
 * produkční kádry (2026-10) je +1 procentní bod, `events/absence.ts` ho odečítá ze základu.
 */
const MATCH_ABSENCE_BY_SHIFT: Record<Smena, number> = {
  smenny: 0.025, vecerni: 0.015, rano: 0.01, denni: 0, volny: -0.005,
};

export function occupationMatchAbsence(name: string | undefined, opts: { sponsorJob?: boolean } = {}): number {
  const occ = name ? getOccupationByName(name) : undefined;
  const base = MATCH_ABSENCE_BY_SHIFT[smenaProPovolani(name)] + (occ?.overtimeRisk ?? 0) * 0.03;
  // Práce u firmy, která klub sponzoruje (sponsors/player-jobs.ts): šéf hráče na zápas pustí,
  // směna ani přesčas ho od zápasu neberou víc, než kdyby si rozvrh určoval sám.
  return opts.sponsorJob ? Math.min(base, MATCH_ABSENCE_BY_SHIFT.volny) : base;
}

/**
 * Jak práce bere hráče od tréninku (přičítá se k pravděpodobnosti, že přijde).
 * Trénink je večer ve všední den: večerní provoz (hospodský, barman, kuchař) a směnaři
 * chybí nejvíc, ranní vstávání (zemědělec, pekař) bere síly, volný rozvrh pomáhá.
 * Průměr přes produkční kádry (2026-10) je −3 procentní body, `season/training.ts`
 * je přičítá zpět do základu, takže průměrná docházka zůstává stejná.
 */
const TRAINING_ATTENDANCE_BY_SHIFT: Record<Smena, number> = {
  vecerni: -0.15, smenny: -0.12, rano: -0.05, denni: 0, volny: 0.05,
};

export function occupationTrainingAttendance(name: string | undefined): number {
  const occ = name ? getOccupationByName(name) : undefined;
  return TRAINING_ATTENDANCE_BY_SHIFT[smenaProPovolani(name)] - (occ?.overtimeRisk ?? 0) * 0.08;
}
