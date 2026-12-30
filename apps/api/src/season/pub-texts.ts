/**
 * Texty hospody U Pralesa.
 *
 * {name}, {name1}, {name2}, {visitor} a {local} je vždycky celé jméno v prvním pádě a stojí jako
 * podmět. Skloňovat neumíme: „Karelovi", „Pavela" ani „žena odvedla Jan Novák" tu být nesmí.
 * Co platí jen v části roku, nese `warm`, nebo `cold` (teplota dne z předpovědi). Každý pool
 * musí mít věty i bez nich, jinak by v létě příhoda neměla text.
 */
import { type DistrictPool, districtPoolFor } from "../data/flavor/district-pool";
import { climateFits, type Climate } from "./climate";

export type PubLine = string | { text: string; climate: Climate };

const warm = (text: string): PubLine => ({ text, climate: "warm" });
const cold = (text: string): PubLine => ({ text, climate: "cold" });

/** Den hospody: podle data se střídají třetiny poolu, podle teploty se vybírají sezónní věty. */
export interface PubDay { gameDate: string; temperature?: number; district?: string }

/** Kolik vět musí v poolu být, aby se dal rozdělit na třetiny. */
const ROTATE_FROM = 12;

/**
 * Věty, které dnes smějí padnout. U většího poolu jen třetina podle dne, takže se stejná věta
 * nevrátí druhý ani třetí den po sobě.
 */
export function pubLines(pool: DistrictPool<PubLine> | readonly PubLine[], day: PubDay): string[] {
  const lines = (Array.isArray(pool) ? pool : districtPoolFor(pool as DistrictPool<PubLine>, day.district)) as readonly PubLine[];
  const fitting = lines
    .filter((l) => typeof l === "string" || climateFits(l.climate, day.temperature))
    .map((l) => (typeof l === "string" ? l : l.text));
  if (fitting.length < ROTATE_FROM) return fitting;
  const dayNumber = Math.floor(Date.parse(`${day.gameDate.slice(0, 10)}T00:00:00Z`) / 86_400_000);
  return Number.isFinite(dayNumber) ? fitting.filter((_, i) => i % 3 === dayNumber % 3) : fitting;
}

export const STORY_POOL: DistrictPool<PubLine> = {
  core: [
    "{name} vyprávěl o zápase, kdy dali sedm gólů za poločas. Soupeř se s každým dalším pivem zlepšoval.",
    "{name} si postěžoval, že doma už druhý den není teplá večeře. Dal si tedy guláš. A pak ještě jeden.",
    "{name} přesvědčoval celý stůl, že rozhodčí minule neviděl ani na píšťalku.",
    "{name} rozebíral, proč se favoritovi pořád daří. Shodli se, že má štěstí a lepší trávník.",
    "{name} tvrdil, že jako mladej byl rychlejší než všichni tady dohromady. Nikdo neoponoval, nikdo ho nepamatuje.",
    "{name} vykládal, jak jednou odehrál zápas ve dvou levých kopačkách. A dal gól. Pravou.",
    "{name} počítal na tácku, kolik peněz už letos nechal u výčepu. V půlce tácek otočil.",
    "{name} vysvětloval ofsajd pomocí solničky, pepřenky a hořčice. Hořčice byla v ofsajdu.",
    "{name} přišel s teorií, že se prohrává kvůli novým dresům. Prý v těch starých se líp dýchalo.",
    "{name} prohlásil, že s fotbalem končí. Řekl to letos už počtvrté a zase se objednávalo.",
    "{name} hodinu hledal po kapsách klíče. Ležely v popelníku vedle něj a všichni to věděli.",
    "{name} chtěl jít domů po prvním. Pak někdo řekl slovo penalta a bylo po plánu.",
    "{name} se dohadoval, jestli se guláš jí s pěti, nebo se šesti. Rozhodl hospodský, přinesl čtyři.",
    "{name} ukazoval všem jizvu na holeni a pokaždé k ní měl jiný příběh.",
    "{name} vysvětloval mariáš někomu, kdo ho hraje třicet let. Prohrál dvacet korun.",
    "{name} vzpomínal na trenéra z žáků, který házel po klukách kužely. Prý to pomáhalo.",
    "{name} tvrdil, že míč v okrese skáče jinak než v lize. Důkaz slíbil přinést příště.",
    "{name} sestavil na účtence jedenáctku snů. Sebe dal na hrot a do brány taky.",
    "{name} měl teorii na všechno: na tabulku, na počasí i na cenu másla.",
    "{name} si vzal na paškál rozestavení. Po třetím pivu hráli na pět útočníků a bez brankáře.",
    "{name} líčil, jak kdysi zastoupil brankáře a chytil penaltu obličejem.",
    "{name} chtěl vědět, proč má každý jiný dres číslo 10. Zapíjelo se to dlouho.",
    "{name} se přišel jen zeptat, kdy je trénink. Odpověď dostal po zavíračce.",
    "{name} přečetl nahlas tabulku odspodu. Prý to tak vypadá líp.",
    "{name} vykládal o strejdovi, co málem hrál ligu. Chybělo mu prý jen koleno, trenér a štěstí.",
    "{name} zkoušel žonglovat s pivním táckem. Hospodský mu ho po třetím pádu sebral.",
    "{name} se pokoušel přečíst z ruky, jak dopadne příští zápas. Vyšla mu remíza a bolest zad.",
    "{name} tvrdil, že nejlepší regenerace je knedlík. Do rána mu nikdo neodporoval.",
    "{name} si pustil v telefonu vlastní gól a nechal ho kolovat. Vrátil se mu s mastným displejem.",
    "{name} přišel s nápadem na novou pokřikovou hymnu. Měla čtrnáct slok a rým na slovo prales.",
    "{name} popisoval cestu na zápas, při které třikrát zabloudili a jednou objeli rybník dokola.",
    "{name} se zeptal, kolik je hodin, a na odpověď řekl: ještě jedno.",
    "{name} rozebíral cenu piva s takovým zápalem, že se k němu přidal i vedlejší stůl.",
    "{name} vyprávěl, jak jednou zapomněli gólmana na benzínce. Přijel stopem a chytil nulu.",
    cold("{name} si sušil u kamen ponožky a dělal, že to tak smrdí od kuchyně."),
    cold("{name} přišel zasněžený až po pás. Bydlí přitom přes ulici."),
    cold("{name} tvrdil, že na hrbolatém ledu se pozná technika. Jeho odřený loket říkal něco jiného."),
    warm("{name} seděl venku pod slunečníkem a do kabelu od televize zakopl za večer třikrát."),
    warm("{name} vyhlásil, že v takovém vedru se pivo do počtu nepočítá."),
    warm("{name} přijel na sekačce. Prý to má nejblíž a nikdo ho za to nezastaví."),
  ],
  prachatice: [
    "{name} si popovídal s hospodským o krávě, která se ztratila u sousedů. Našla se u třetích.",
    "{name} vyprávěl, jak kdysi v Husinci vyhráli pouťový turnaj na penalty až po setmění.",
    "{name} přesvědčoval ostatní, že Boubínský prales je nejlepší tréninkové hřiště v republice. Přihrávky o buk se vrací samy.",
    "{name} se hádal s chlapama, jestli je hezčí Vimperk, nebo Prachatice. Rozhodla cena piva.",
    "{name} líčil, jak na Mářském vrchu chytil signál a viděl celý zápas na mobilu. Teda až do prodloužení.",
    "{name} tvrdil, že viděl rysa nad Volary. Nikdo mu nevěřil, ale poslouchali rádi.",
    "{name} vykládal, jak jednou v Netolicích čekali na rozhodčího dvě hodiny. Přijel na traktoru rovnou z pole a pískal v holínkách.",
    "{name} rozebíral hřiště, co se klopí k potoku. Prý tam nejde dát gól, míč ujede dřív.",
    "{name} tvrdil, že když fouká od Boubína, míč zatáčí sám. Stačí ho postavit na roh a počkat.",
    "{name} přesvědčoval hospodu, že nejtěžší soupeř na Prachaticku není žádné mužstvo, ale kopec za brankou.",
    "{name} vzpomínal, jak z Kvildy vezli zápis o utkání na lyžích.",
    "{name} přísahal, že autobus od Strážného jel jednou i na čas. Datum si nepamatoval.",
    cold("{name} vyprávěl, jak v zimě trénovali na zamrzlém rybníku ve Volarech a gólman chytal rovnou v bruslích."),
    cold("{name} hlásil, že na Kvildě bylo ráno tolik pod nulou, že zamrzl i teploměr."),
  ],
  budejovice: [
    "{name} tvrdil, že kdo neobešel náměstí v Budějcích aspoň dvakrát dokola, ten hospodu nehledal.",
    "{name} vysvětloval, že z Budějc je všude daleko, a proto se má hrát pořád doma.",
    "{name} líčil zápas, po kterém spadl celý mančaft do Malše. Dobrovolně.",
    "{name} se vsadil, že pozná Budvar od jiné desítky po čichu. Poznal jen, že je pivo studené.",
    "{name} vzpomínal na výlet na Kleť. Nahoru lanovkou, dolů to nikdo nepamatuje.",
    "{name} se hádal, jestli víc bolí prohra Motoru, nebo naše. Naše. Na tu kouká míň lidí.",
    "{name} vyprávěl, jak se vydal z Hluboké domů po cyklostezce a skončil v Týně.",
    "{name} rozebíral, kde je ve městě nejlepší guláš. Tři lidi, čtyři názory a jeden odchod.",
    warm("{name} přivezl borůvky z Borovan a než došel ke stolu, byla miska prázdná."),
    warm("{name} se spálil na slunci u jezu a celý večer seděl opřený jen jednou lopatkou."),
    cold("{name} přišel rovnou z hokeje bez hlasu a objednával posunky."),
    cold("{name} vezl z třeboňského výlovu kapra a nechal ho v kýblu pod věšákem. Pil taky."),
  ],
  strakonice: [
    "{name} vytáhl na stůl fotku staré čezety a mluvilo se o ní déle než o tabulce.",
    "{name} tvrdil, že dudy jsou hudební nástroj. Od vedlejšího stolu se ozvalo, že je to zvíře.",
    "{name} vzpomínal, jak s kabinou splouvali Otavu. Dopluli čtyři a dres.",
    "{name} přísahal, že viklan u Kadova rozhýbal jednou rukou. Druhou prý držel pivo.",
    "{name} vysvětloval, že poctivý fez se pozná podle třapce. Nikdo neví, jak na to přišla řeč.",
    "{name} líčil zápas ve Volyni, kde se hrálo v takové mlze, že gól oznámil až brankář.",
    "{name} se hádal, jestli je lepší kapr z Vodňan, nebo z Blatné. Nakonec si dal řízek.",
    "{name} vyprávěl, jak v Katovicích zapomněli dresy a hráli v montérkách z fabriky.",
    warm("{name} přivezl jahody od Bavorova. Hospodský z nich chtěl udělat knedlíky, ale nestihl to."),
    warm("{name} si pletl vodáky s turisty a radil jim jez, který tam už deset let není."),
    cold("{name} vyprávěl, jak na Podsrpu zapadli s autem a tlačil je celý kostel."),
  ],
  ceskaLipa: [
    "{name} tvrdil, že pozná české sklo po cinknutí. Po třetí sklenici mu hospodský vzal tácek.",
    "{name} vyprávěl, jak zabloudil v Pekle u Lípy. Manželka prý řekla, že ho tam posílala sama.",
    "{name} líčil, jak v Sosnové na autodromu předjel všechny. Motokárou a v dešti.",
    "{name} přesvědčoval ostatní, že v Mimoni vsadil na koně, který ještě běží.",
    "{name} vzpomínal, jak s kabinou splouvali Ploučnici. Kánoe doplula, posádka ne.",
    "{name} přísahal, že na Panské skále spočítal všechny čedičové sloupy. Číslo zapomněl cestou dolů.",
    "{name} se hádal, jestli je hezčí výhled z Klíče, nebo z Ralska. Vyhrála židle u kamen.",
    "{name} vykládal, že foukat sklo je snadné. Předvedl to na pivní pěně a uklízel.",
    warm("{name} přišel rovnou od Máchova jezera, v sandálech a spálený jen na jedné půlce."),
    warm("{name} radil turistům zkratku na Bezděz. Za hodinu byli zpátky a z druhé strany."),
    cold("{name} dorazil na běžkách z Lužických hor a chtěl je uschovat za barem."),
  ],
  decin: [
    "{name} tvrdil, že na Pravčickou bránu zná cestu zadem a zadarmo. Ukázat ji ale nechtěl.",
    "{name} vyprávěl, jak v soutěskách spadl z lodičky. Převozník prý jel dál a vykládal o skalách.",
    "{name} líčil zápas ve Šluknově, kde se odkopnutý balon hledal už na německé straně.",
    "{name} přísahal, že nůž z Mikulášovic po dědovi přežil dvě války a tři tchyně.",
    "{name} se hádal, jestli je lepší výhled ze Sněžníku, nebo z Jedlové. Letos nebyl ani na jednom.",
    "{name} vzpomínal, jak s kabinou jeli na raftu po Labi a zapomněli vystoupit. Domů je vezl německý vlak.",
    "{name} vykládal, že v podstávkovém domě se nesmí dupat. Pak to chtěl předvést a hospodský ho posadil.",
    "{name} tvrdil, že pivo z Varnsdorfu pozná i poslepu. Poznal ho, láhev držel v ruce.",
    "{name} vyprávěl, jak v Hřensku hodinu hledal místo k parkování. Pak otočil auto a jel domů.",
    warm("{name} přišel rovnou ze Sněžníku, spálený na čele a s kamínkem v botě."),
    cold("{name} líčil, jak na Jedlové zapadl do závěje po pás. Od vedlejšího stolu se ozvalo, že po kotníky."),
  ],
  pribram: [
    "{name} vyprávěl, jak děda fáral na Vojtěchu kilometr pod zem. Do sklepa pro brambory ale prý odmítal.",
    "{name} tvrdil, že v Brdech zná místo, kam se nedostala ani armáda. Ukázat ho na mapě ale odmítl.",
    "{name} přísahal, že došel do Prčic dřív než autobus. Hospoda chtěla důkaz a dostala puchýř.",
    "{name} líčil, jak v Kocábě rýžoval zlato. Za celé léto to prý hodilo na jedno malé pivo.",
    "{name} vykládal, že potkal v Jincích vojáka, který krmil trilobita. Uvěřil mu jenom hospodský.",
    "{name} se hádal, jestli je lepší koupání v Orlíku, nebo v zatopeném lomu. Plavat neumí.",
    "{name} vyprávěl, jak si na Svaté Hoře vyprosil výhru. Prohráli jen o gól a bral to jako půl úspěchu.",
    "{name} tvrdil, že sedlčanský Hermelín pozná i poslepu. Trefil se, nic jiného na stole nebylo.",
    "{name} vzpomínal, jak ve Višňové hledal chalupu ze seriálu. Našel tři a v každé mu nalili.",
    warm("{name} přijel rovnou od Orlíku, spálený na zádech a s pískem v botách."),
    cold("{name} líčil, jak na Monínci sjel celou sjezdovku po zadku. Prý schválně."),
  ],
  praha: [
    "{name} rozebíral, jestli je lepší Sparta, nebo Slavia. Hospoda se rozdělila na dva tábory a jeden Bohemians.",
    "{name} přesvědčoval ostatní, že v Praze je fotbal nejblíž na světě. Tři zápasy za víkend a na všechny jede tramvaj.",
    "{name} líčil, jak přišel o dres v šatně na Strahově a pak si ho koupil zpátky na Kolbence.",
    "{name} se hádal, jestli se dá stihnout druhý poločas, když dáš první u výčepu na Andělu.",
    "{name} tvrdil, že potkal v metru bývalého ligistu. Prý ho pustil sednout.",
    "{name} vykládal, jak stihl derby na Letné i rozlučku na Smíchově v jednom odpoledni. Díky sedmnáctce.",
    "{name} vzpomínal, jak na Žižkově nešlo zaparkovat a na zápas doběhli z Olšan. Rozcvičku už neřešili.",
    "{name} si posteskl, že v Karlíně najdeš dvacet kaváren a ani jednu nástěnku s výsledky.",
    "{name} vyprávěl, jak v metru potkal rozhodčího a pět stanic mu vysvětloval ofsajd. Ten na Budějovické utekl.",
    "{name} hledal místo na parkování tak dlouho, že mu pivo mezitím vypili.",
    "{name} spočítal, že za nájem by v okrese měl hřiště i s tribunou.",
    warm("{name} přesvědčoval ostatní, že náplavka je nejlepší tribuna v Praze. Jen tam nikdo nehraje."),
  ],
};

export const SOLO_LINES: readonly PubLine[] = [
  "{name} seděl u baru sám. Ostatní kluci nikam nešli.",
  "{name} dorazil sám a hospodský mu nalil bez ptaní.",
  "{name} čekal do deseti, jestli ještě někdo přijde. Nepřišel.",
  "{name} hrál šipky sám se sebou a stejně se hádal o body.",
  "{name} probral s hospodským všechno od politiky po parkety.",
  "{name} si četl noviny od inzerátů k titulní straně a pak zaplatil jedno.",
  "{name} dostal celý stůl pro sebe a nevěděl, kam s lokty.",
  "{name} koukal na televizi bez zvuku. Prý je to tak lepší.",
  "{name} si dal jedno, popřál dobrou noc prázdným židlím a šel.",
  "{name} vyluštil celou křížovku. Tajenka byla fotbal.",
  "{name} seděl u okna a mával každému autu. Zastavilo jedno a spletlo se.",
  "{name} byl jediný z kabiny, kdo dorazil. Rundu tedy nabídl hospodskému.",
];

export const NOBODY_LINES: readonly PubLine[] = [
  "V hospodě nikdo z mužstva nebyl, hospodský zavřel už v devět.",
  "Suchá noc. Kluci asi koukali na ligu doma.",
  "Tichý večer, jen hospodský s kočkou.",
  "Z kabiny nepřišel nikdo. Hospodský vyleštil pípu a pak ještě jednou.",
  "Stůl mužstva zůstal prázdný. Štamgasti si na něj odložili bundy.",
  "Nikdo z kluků nedorazil. Buď je to disciplína, nebo je to chřipka.",
  "Hospodský otočil židle na stůl dřív než obvykle. Od mužstva se neukázal nikdo.",
  "U pípy jen dva důchodci a rádio. Kabina měla volno.",
  "Prázdno. Kočka si lehla na místo, kde sedává kapitán.",
  "Kluci dneska vynechali. Hospodský prý začíná mít strach o tržby.",
  "Od mužstva nikdo. Šipky zůstaly v krabici.",
  "Večer bez fotbalistů. Televize hrála přírodopisný pořad a nikdo ji nepřepnul.",
  cold("Venku mrzlo a hospoda zela prázdnotou. Hospodský přikládal jen sobě."),
  warm("V tom vedru se nikomu nechtělo ani na pivo. A to už je co říct."),
];

/** Cena piva je stálá, proto se nabídka točí kolem jídla a atmosféry. */
export const DAILY_SPECIALS_POOL: DistrictPool<PubLine> = {
  core: [
    "Specialita dne: vepřo knedlo zelo",
    "Specialita dne: smažený sýr s tatarkou",
    "Specialita dne: klobásy na pivu",
    "Specialita dne: svíčková jak od babičky",
    "Specialita dne: guláš s pěti, šestý na požádání",
    "Specialita dne: řízek přes celý talíř",
    "Specialita dne: sekaná s bramborem a okurkou",
    "Specialita dne: koleno pro dva, nebo pro jednoho stopera",
    "Specialita dne: dršťková, jen pro silné povahy",
    "Specialita dne: čočka na kyselo s vejcem",
    "Specialita dne: tlačenka s cibulí a octem",
    "Specialita dne: bramborák velký jak poklice",
    "Specialita dne: nakládaný hermelín, tentokrát čerstvý",
    "Specialita dne: rajská. Kdo ji má rád, ať přijde včas",
    "Kuchyň má volno. K mání jsou utopenci a dobrá vůle.",
    "Hospodský vaří sám. Menu: buď, anebo nic.",
    "Hospodský pustil polku z gramofonu a nikdo neprotestoval.",
    "V rohu je nové křeslo. Zatím se na něj nikdo neodvážil.",
    "Hospodský vyměnil zářivku. Půlka štamgastů chce zpátky šero.",
    "Na pípě visí cedulka: Zítra se nalévá zadarmo. Visí tam roky.",
    "Nové tácky, starý hospodský.",
    "Záchody jsou vymalované. Prosíme nepodepisovat.",
    "Polévka ke každému druhému pivu, dokud je v hrnci.",
    "Hospodský slíbil ticho při sportu a držel to deset minut.",
    warm("Na zahrádce se griluje, dokud nedojde uhlí."),
    warm("Specialita dne: studená okurková, ať se dá dýchat"),
    warm("Specialita dne: švestkové knedlíky, limit deset na osobu"),
    cold("Specialita dne: zelňačka, co postaví na nohy"),
    cold("Na kamnech se vaří svařák, kdo přiloží, má první hrnek."),
    cold("Specialita dne: jitrnice a jelítka, dokud jsou teplé"),
  ],
  prachatice: [
    "Specialita dne: zvěřinový guláš od myslivců z Volar",
    "Specialita dne: srnčí na smetaně, myslivci dovezli",
    "Hospodský pustil dechovku ze Šumavy a zesílil ji.",
    "Specialita dne: kachna s knedlíkem, recept je z Lhenic",
    "Specialita dne: pstruh na másle, ráno ještě plaval",
    "Specialita dne: houbová omáčka, houbař ručí za všechny",
    "Hospodský naškvařil sádlo, chleba mizí rychleji než pivo.",
    "Specialita dne: kulajda, jak se dělá na Šumavě",
    warm("Specialita dne: borůvkové knedlíky, borůvky jsou od Boubína"),
    warm("Ke Slavnostem Zlaté stezky: hospodský točí v dobovém klobouku."),
    cold("Specialita dne: zabíjačkový guláš a horký čaj pro řidiče"),
  ],
  budejovice: [
    "Specialita dne: kapr na černo z Třeboňska",
    "Specialita dne: budějcký guláš, pivo je i v něm",
    "Specialita dne: candát na másle",
    "Specialita dne: pečené koleno na tmavém",
    "Na čepu je ležák, který jel z pivovaru deset minut.",
    "Specialita dne: jihočeská kulajda s vejcem",
    warm("Specialita dne: borůvkový koláč z Borovan"),
    cold("Specialita dne: rybí polévka, ať je v domě rybník"),
  ],
  strakonice: [
    "Na čepu je Dudák a nikdo se na nic jiného neptá.",
    "Specialita dne: kapr z Vodňan, hranolky z pytle",
    "Specialita dne: pečené kuře z Vodňanska",
    "Specialita dne: domácí klobása s křenem",
    "Hospodský pustil dudáckou muziku. Pes odešel sám.",
    "Specialita dne: rybí prsty pro dospělé, tedy kapří hranolky",
    warm("Specialita dne: jahodové knedlíky, jahody jsou z Bavorova"),
    cold("Specialita dne: rybí polévka z Blatenska"),
  ],
  ceskaLipa: [
    "Na čepu je pivo z Cvikova a sklenice z Nového Boru.",
    "Specialita dne: sklářský guláš, pálí jako od pece",
    "Specialita dne: kapr z Holan na másle",
    "Specialita dne: bramboráky velké jako poklička",
    "Specialita dne: svíčková podle babičky ze Zákup",
    "Hospodský umyl tabuli a zapomněl na ni napsat jídlo. Je guláš.",
    warm("Specialita dne: smažený sýr pro všechny, co nestihli stánek u Máchova jezera"),
    cold("Specialita dne: zelňačka a grog pro ty, co jdou z Lužických hor"),
  ],
  decin: [
    "Na čepu je pivo z Varnsdorfu i z Krásné Lípy. Štamgasti se hádají, které první.",
    "Specialita dne: pečené koleno, nůž je z Mikulášovic",
    "Specialita dne: kapr na másle, prý až z Rybniště",
    "Specialita dne: bramboračka s houbami od Sněžníku",
    "Specialita dne: klobása s hořčicí, objednat jde česky i německy",
    "Hospodský přeložil jídelní lístek do němčiny. Teď se smějí i Němci.",
    warm("Specialita dne: borůvkové knedlíky, borůvky jsou z Lužických hor"),
    cold("Specialita dne: česnečka pro ty, co zmrzli na Jedlové"),
  ],
  pribram: [
    "Na čepu je pivo z Podlesí i z Vysokého Chlumce. Štamgasti se hádají, které první.",
    "Specialita dne: nakládaný Hermelín, jak jinak než ze Sedlčan",
    "Specialita dne: smažený Hermelín a k němu tatarka navíc",
    "Specialita dne: havířský guláš, talíř je hluboký jak Vojtěch",
    "Specialita dne: pstruh na másle, prý až z Litavky",
    "Specialita dne: bramboračka s houbami z Brd",
    warm("Specialita dne: borůvkové knedlíky, borůvky jsou z Brd"),
    cold("Specialita dne: česnečka pro ty, co zmrzli na Monínci"),
  ],
  praha: [
    "Specialita dne: trhané vepřové v bulce a k tomu dvanáctka",
    "Na čepu je pivo z minipivovaru v Karlíně. Štamgasti ho pozorují z dálky.",
    "Specialita dne: burger s hranolky, na kole ho nevozíme",
    "Specialita dne: svíčková, vaří ji kluk z bistra vedle",
    "Za barem je nový kávovar. Umí všechno, jen ne pivo.",
    "Specialita dne: tatarák s topinkami, česnek podle odvahy",
    "Hospodský dal na stůl QR menu. Půlka štamgastů pořád ukazuje prstem.",
    "Specialita dne: guláš v chlebu bez fronty a bez turistů",
    "Nové pivo z Holešovic, prý chutná po grepu. Štamgasti nevědí, co na to říct.",
    "Specialita dne: utopenec, tradiční i veganský. Ten druhý zbyl.",
  ],
};

export const CAT_LINES: readonly PubLine[] = [
  "{name} dal hospodské kočce kus klobásy. Od té chvíle ho neopustila.",
  "Kočka se ztratila a hledala ji půlka hospody. Spala celou dobu v bubnu od pračky.",
  "{name} měl kotě na klíně a hodinu se nepohnul. Prý se to nedělá.",
  "Kočka shodila z baru půllitr a dívala se, kdo za to může. {name} radši odvrátil zrak.",
  "{name} si sedl na kočičí židli. Kočka si sedla na něj.",
  "Kočka přinesla hospodskému myš přímo na pult. Zrovna když se podávala sekaná.",
  "{name} přišel v černém svetru a odcházel v chlupatém.",
  "Kočka vypila smetanu do kávy a hospodský to napsal na sekeru. {name} to zaplatil.",
  "{name} se přetahoval s kočkou o tkaničku. Prohrál i botu.",
  "Kočka si lehla na šachovnici v rozhodující chvíli. {name} tvrdil, že vyhrával.",
];

export const PRIEST_LINES: readonly PubLine[] = [
  "Pan farář zaskočil na malé. {name} si vyslechl, že i za fauly se chodí ke zpovědi.",
  "Pan farář varoval kluky před pitím. Dal si u toho druhé.",
  "Pan farář vyprávěl o derby z roku 78. Tehdy ještě hrál sám, na křídle.",
  "Pan farář prohrál v prší a poprvé v hospodě nikdo nenadával. {name} to vydržel s vypětím.",
  "{name} se pana faráře zeptal, jestli se za vítězství smí modlit. Smí, ale prý to chce i trénovat.",
  "Pan farář slíbil, že se za mužstvo přimluví. Za obranu prý dvakrát.",
  "{name} chtěl vědět, jestli je ofsajd hřích. Pan farář řekl, že jen ten úmyslný.",
  "Pan farář objednal klukům polévku. Prý na lačno se špatně káže i poslouchá.",
  "Pan farář pochválil docházku. Myslel tu do hospody.",
];

export const WIFE_CALL_LINES: readonly PubLine[] = [
  "{name} zvedl telefon, řekl třikrát „jo“ a jednou „hned“. Bundu si oblékal cestou ven.",
  "{name} dostal zprávu o jednom slově. Zaplatil a šel.",
  "Do hospody přišla žena jednoho z kluků. {name} vstal dřív, než stihla promluvit.",
  "{name} vypnul telefon. Zazvonila tedy pevná linka za barem.",
  "{name} řekl do telefonu, že je u kamaráda. Zrovna v tu chvíli dal někdo gól a řvala celá hospoda.",
  "{name} slíbil, že bude do osmi doma. V devět se přišly děti podívat, jestli ještě žije.",
  "Hospodský zvedl telefon, poslechl si to a předal ho. {name} zestárl o deset let.",
  "{name} dostal fotku večeře v koši. Víc se neřeklo.",
  "{name} tvrdil doma, že má trénink. Trénink ale stál ve dveřích a měl v ruce kabelku.",
  "{name} dostal doma na jednu noc padáka. Kluci mu našli gauč.",
];

/** Žaludek si neporadí: den mimo. */
export const BAD_FOOD_LINES: readonly PubLine[] = [
  "{name} si dal guláš, co pamatoval lepší dny. Ráno přísahal, že už nikdy.",
  "{name} snědl utopence ze dna sklenice. Hospodský neví, kdy je nakládal. Žaludek už to ví.",
  "{name} si objednal klobásu se slevou. Druhý den zjistil, za co ta sleva byla.",
  "{name} riskl smažený sýr těsně před zavíračkou. Riskl moc.",
  "{name} dojedl polévku, kterou ostatní vrátili. Tělo ji vrátilo taky.",
  "{name} se vsadil, že do sebe dostane šest utopenců. Sázku vyhrál, noc prohrál.",
  "{name} si dal hermelín neznámého stáří. Doma pak nesundal ruku z kliky od záchodu.",
  "{name} snědl tatarák s pěti hlavami česneku. Mluvit s ním nejde a běhat už vůbec.",
  "{name} si pochutnal na buchtách z minulé pouti. Teď leží a buchty se připomínají.",
  "{name} ochutnal hospodského novou omáčku. Hospodský ji od té doby z lístku škrtl.",
  "{name} zajedl nakládané okurky šlehačkovým dortem. Neptejte se.",
  "{name} si dal rybu v den, kdy ji nikdo jiný nechtěl. Měl si toho všimnout.",
  "{name} vylízal hrnec od dršťkové. Ráno litoval on i sousedi za zdí.",
];

/** Drobné nehody: den mimo. */
export const PUB_ACCIDENT_LINES: readonly PubLine[] = [
  "{name} sklouzl po rozlitém pivu a přistál na zádech. Pivo zachránil, záda ne.",
  "{name} uklouzl na záchodě a má na čele bouli jak vajíčko.",
  "{name} šel do sklepa pro sud a posledních pět schodů sjel po zadku.",
  "{name} chytil při šipkách šipku do dlaně. Kluci to uznali za deset bodů.",
  "{name} se praštil loktem o pípu tak, že zazvonila.",
  "{name} chtěl předvést salto přes židli. Židle je v pořádku.",
  "{name} se ohnul pro dvoukorunu a už se nenarovnal.",
  "{name} narazil čelem do trámu, na který všichni místní dávno zvykli.",
  "{name} se před hospodou zhoupl na zábradlí. Zábradlí povolilo a záda taky.",
  "{name} zakopl o psa, který tam leží už osm let.",
  "{name} chtěl ukázat, jak se dělá kotrmelec. Už to ví. Takhle ne.",
  "{name} si přivřel prsty do dveří od lokálu. Odnesl to jen ukazováček a hrdost.",
  "{name} seděl na židli, o které hospodský od jara říká, že ji opraví.",
  "{name} zkoušel hlavičkovat lustr. Lustr vyhrál na body.",
  cold("{name} to na zledovatělých schodech před hospodou otočil o celou otáčku."),
];

/** Rvačka dvou spoluhráčů: oba den mimo a horší nálada. */
export const DRUNK_FIGHT_LINES: readonly PubLine[] = [
  "{name1} a {name2} se nepohodli, kdo z nich je lepší obránce. Ani jeden nebránil dobře.",
  "{name1} řekl něco, co neměl. {name2} řekl ještě něco horšího. Zbytek řekly pěsti.",
  "{name1} a {name2} se chytli kvůli poslednímu panákovi. Rozlil se.",
  "{name1} a {name2} si to šli vyříkat na dvůr. Vrátili se s modřinami a mlčeli.",
  "{name1} vytáhl starý faul z tréninku. {name2} mu ho připomněl názorně.",
  "{name1} a {name2} se servali u kulečníku. Tágo to odneslo nejvíc.",
  "{name1} a {name2} se pohádali o to, kdo komu nepřihrál. Hospodský je rozdělil kýblem vody.",
  "{name1} si sedl na místo, kde sedává {name2}. Stačilo to.",
  "{name1} a {name2} se nedohodli na pravidlech prší. Karty se našly až ráno.",
  "{name1} tvrdil, že {name2} neumí prohrávat. {name2} to jednou ranou potvrdil.",
  "{name1} a {name2} se přetahovali o mikrofon na karaoke. Zpíval nakonec hospodský.",
];

/** Dluh na sekeře, jen příhoda. */
export const TAB_LINES: readonly PubLine[] = [
  "Hospodský vyvěsil seznam dlužníků. {name} je na něm tučně.",
  "{name} se dozvěděl, že dokud nezaplatí, dostane jen čaj.",
  "{name} chtěl zaplatit kartou. Hospodský se zasmál a připsal mu to na sekeru.",
  "{name} zaplatil celou sekeru. Hospodský si ty peníze vyfotil.",
  "{name} smlouval o sekeře a odešel s o jedno pivo větší.",
  "Hospodský sečetl sekery kabiny. {name} by podle něj mohl mít vlastní židli i s cedulkou.",
  "{name} tvrdil, že ty čárky na lístku nejsou jeho. Byly tam i s podpisem.",
  "{name} nabídl, že si dluh odpracuje u dřezu. Po třetí sklenici ho hospodský poslal domů.",
  "{name} našel v bundě stovku a hned ji dal hospodskému. Zbývá už jen zbytek.",
];

/** Větší výhra jednoho hráče. */
export const JACKPOT_LINES: readonly PubLine[] = [
  "{name} vsadil Sportku z legrace a trefil čtyři čísla. Legrace skončila, začala oslava.",
  "{name} cvrnkl do automatu poslední minci a rozcinkalo se to jak o Vánocích.",
  "{name} vyhrál v tombole půlku prasete. Nesl ji domů na rameni a zpíval.",
  "{name} vsadil na výsledek, který nikdo nečekal. Vyšel do puntíku.",
  "{name} našel ve staré bundě los. Setřel ho u výčepu a hospoda zařvala jak po gólu.",
  "{name} trefil v tombole hlavní cenu, pánské kolo. Domů na něm radši nejel.",
  "{name} vyhrál sázku, na kterou už všichni zapomněli. On ne.",
  "{name} vyhrál v kartách tolik, že mu soupeři zůstali dlužní i zapalovač.",
  "{name} vyhrál v hospodské tipovačce celý bank. Druhý v pořadí se odmítl zvednout ze židle.",
];

/** Někdo platí rundu všem. */
export const FREE_ROUND_POOL: DistrictPool<PubLine> = {
  core: [
    "Starosta vletěl do hospody a zaplatil kolo. Kdo ví, co bude chtít.",
    "Hospodský má narozeniny a druhé pivo je na něj.",
    "Důchodce u okna otevřel obálku s důchodem a poručil rundu všem.",
    "Čerstvý dědeček zaplatil kolo na vnučku. Tři kila dvacet a hlas po babičce.",
    "Někdo prodal auto, které už nikdo nečekal, že se prodá. Platil celé hospodě.",
    "Místní řidič náklaďáku se vrátil po třech týdnech z Itálie a pustil do pípy celé stravné.",
    "Štamgast prohrál sázku, že se neožení. Rundu zaplatil i s úsměvem.",
    "Soused dostal přeplatek za elektřinu a chtěl ho vidět protéct.",
    "Pán u baru zaplatil všem a řekl jen: hrajte, kluci. Nikdo ho neznal.",
    "Parta zedníků dodělala střechu a pozvala celý lokál.",
    warm("Zemědělec svezl seno minutu před bouřkou a z radosti zaplatil všem."),
    cold("Hospodský nalil každému horkou slivovici. Prý na účet mrazu."),
  ],
  prachatice: [
    "Jeden místní se vrátil z práce v Rakousku a položil na pult padesátku. „Pijte, kluci, je dobře.“",
    "Chlap od vedle ze vsi prohrál sázku a platí kolo. Vesnický zákon.",
    "Myslivec z Volar slaví divočáka a platí celé hospodě.",
    "Turista z Bavorska prohrál v šipkách a platí všem. Eura hospodský bere rád.",
    "Chalupář z Prahy chtěl zapadnout mezi místní. Po rundě zapadl.",
    "Řezník z Netolic dobře prodal a pivo teklo na jeho účet.",
    "Chalupář konečně dostavěl plot a kolem se smířil s půlkou vsi.",
    warm("Houbař prodal u silnice bedýnku hřibů a výdělek hned obrátil v rundu."),
  ],
  budejovice: [
    "Chlápek z pivovaru slavil povýšení a pil se samozřejmě ležák.",
    "Majitel jachty na Lipně zaplatil všem. Jachta je prý nafukovací.",
    "Fanda Motoru slavil výhru a poručil kolo, i když tady jsme na fotbal.",
    "Rybář z Třeboňska prodal kapry a připil si s celým lokálem.",
    "Student z koleje dostal stipendium a pochopil ho po svém. Zaplatil všem.",
  ],
  strakonice: [
    "Sběratel prodal starou čezetu do Německa a zaplatil z toho rundu i slzy.",
    "Dudák odehrál tři svatby za víkend a honorář nechal na pípě.",
    "Rybář z Blatenska měl dobrý výlov a poručil všem.",
    "Vodák se ztratil z Otavy až sem a z vděčnosti za teplo zaplatil kolo.",
    "Pán z fabriky slavil čtyřicet let u jednoho stroje. Platil on, ne fabrika.",
  ],
  ceskaLipa: [
    "Sklář prodal vázu do Japonska a zaplatil všem. Pít chtěl jen ze své sklenice.",
    "Sázkař z mimoňských dostihů konečně trefil koně a poručil kolo.",
    "Chalupář od Máchova jezera pronajal i kůlnu a výdělek nechal na pípě.",
    "Závodník z autodromu slavil druhé místo. Platil, jako by vyhrál.",
    "Vodák utopil v Ploučnici pádlo a zapíjel to s celou hospodou. Účet vzal na sebe.",
  ],
  decin: [
    "Lodník se vrátil z Hamburku a první výplatu nechal na pípě.",
    "Němec ze Sebnitz slavil narozeniny a zaplatil všem. Zpíval taky za všechny.",
    "Majitel penzionu v Hřensku měl celé léto plno a poručil kolo.",
    "Frézař z Varnsdorfu dostal prémii a do zavíračky ji měl propitou. Za celou hospodu.",
    "Chalupář konečně opravil podstávku a z radosti zaplatil všem.",
  ],
  pribram: [
    "Bývalý havíř slavil osmdesátiny a zaplatil všem. Zdař Bůh!",
    "Chatař od Orlíku konečně prodal loď a z radosti zaplatil celé hospodě.",
    "Zlatokop z Kocáby našel zrnko zlata a propil ho dřív, než ho stihl zvážit.",
    "Tavič z huti dostal prémii a do zavíračky ji měl propitou. Za celou hospodu.",
    "Poutník se vrátil ze Svaté Hory a poručil kolo. Prý to má odpuštěné dopředu.",
  ],
  praha: [
    "Bývalý spoluhráč přišel rovnou z kanceláře, v obleku, a hodil rundu. „Dneska platím já.“",
    "Cizinec od vedlejšího stolu prohrál sázku u baru a platí všem. Hospodský bere i karty.",
    "Ajťák od vedle dostal výpověď i s odstupným, přišel to zapít a zaplatil celé hospodě.",
    "Pán prodal byt na Vinohradech a na poslední pivo ve staré čtvrti pozval všechny.",
    "Kurýr dojezdil směnu a z dýšek postavil lokálu rundu. Nohy prý stejně necítí.",
    "Bývalý barman z Karlína přišel na návštěvu a natočil všem ze cti řemesla.",
  ],
};

/** Vítěz šipek, kvízu, karaoke… */
export const BAR_CHAMPION_POOL: DistrictPool<PubLine> = {
  core: [
    "{name} hodil v šipkách tři dvacítky do trojky. Hospoda zaburácela jak po gólu.",
    "{name} vyhrál pivní kvíz. Věděl, za koho všechno hrál Bican, a to i pozpátku.",
    "{name} vyhrál turnaj ve fotbálku. Pohár je hrnec od zelí a nese ho domů.",
    "{name} zazpíval v karaoke Michala Davida tak procítěně, že hospodský zhasl světla.",
    "{name} porazil v šachu dědu od okna. Poprvé po letech, děda chtěl video.",
    "{name} vypil tuplák bez nadechnutí. Pak dlouho nemluvil, ale tvářil se vítězně.",
    "{name} přetlačil v páce chlapa, co má předloktí jak poleno.",
    "{name} vyhrál mariáš a soupeři museli zaplatit v desetnících z krabičky.",
    "{name} postavil z pivních tácků sedm pater. Osmé spadlo až po fotce.",
    "{name} uhodl podle hmatu všech pět druhů knedlíku. Porota byla dojatá.",
    "{name} vyhrál v prší dvanáctkrát za sebou. Karty mu pak hospodský zkontroloval.",
    "{name} trefil papírovou kuličkou koš přes celý lokál. Napotřetí, ale to se neřeší.",
    "{name} držel plný půllitr v natažené ruce nejdýl ze všech. Pak ho z ní nešlo vyndat.",
  ],
  prachatice: [
    "{name} vyhrál kvíz díky otázce na Zlatou stezku. Prý ji má od mládí v nohách.",
    "{name} zazpíval v karaoke tak, že i chlapi z Vimperka zatleskali.",
    "{name} vyhrál prší o poslední jitrnici. Poražení ji sledovali až do konce.",
    "{name} přetlačil v páce řezníka z Netolic. Ten chtěl odvetu levou.",
    "{name} věděl v kvízu, kolik metrů má Boubín. Konvice piva putovala k němu.",
    "{name} vydržel stát na jedné noze, než dohrála celá dechovka.",
  ],
  budejovice: [
    "{name} poznal v kvízu všechny sochy na Samsonově kašně. Podezřele rychle.",
    "{name} vyhrál páku nad chlapem, co válí sudy v pivovaru.",
    "{name} zazpíval v karaoke hokejovou znělku a hospoda vstala.",
    "{name} trefil v kvízu, kolik schodů má Černá věž. Prý je jednou šel po čtyřech.",
  ],
  strakonice: [
    "{name} zahrál na vypůjčené dudy první tón, který nikoho nevyhnal.",
    "{name} poznal po zvuku čezetu od jawy a hospoda ho nechala napsat na zeď.",
    "{name} vyhrál kvíz díky otázce na strakonický hrad. Chodil tam za školu.",
    "{name} porazil v prší rybáře z Vodňan. Kapra dostal na hlavu, tedy do tašky.",
  ],
  ceskaLipa: [
    "{name} poznal v kvízu podle broušení, ze které sklárny je váza. Byla z bazaru.",
    "{name} vyhrál páku nad sklářem, který má ruce jak kleště.",
    "{name} trefil v kvízu, který císař založil Máchovo jezero. Prý se tam chodil koupat.",
    "{name} udržel na hlavě broušenou sklenici, dokud nedohrála harmonika.",
  ],
  decin: [
    "{name} vyhrál páku nad frézařem z Varnsdorfu. Ten pak zkoušel, jestli se neviklá stůl.",
    "{name} trefil v kvízu, které město je v republice nejsevernější. Tchyně bydlí ve Šluknově.",
    "{name} porazil v prší Němce ze Sebnitz. Pravidla mu vysvětlil až po výhře.",
    "{name} uhodl v kvízu výšku Pastýřské stěny. Prý z ní jednou nechtěl slézt.",
  ],
  pribram: [
    "{name} vyhrál páku nad kameníkem z Kozárovic. Ten chtěl odvetu levou a prohrál i tu.",
    "{name} trefil v kvízu, jak hluboko se v Příbrami dostali v roce 1875. Hádal prý podle dluhu na lístku.",
    "{name} uhodl v kvízu, co mají Jince ve znaku. Nikdo jiný to slovo neuměl ani napsat.",
    "{name} porazil v prší celý stůl dřevařů z Brd. Odvetu chtěli až do zavíračky.",
  ],
  praha: [
    "{name} vyhrál kvíz otázkou, kolik stanic má metro C. Jezdí ho každé ráno.",
    "{name} zazpíval v karaoke Nohavicu a zatleskala i partička z Vinohrad.",
    "{name} přetlačil v páce chlápka z posilovny na Smíchově. Hospoda skandovala.",
    "{name} zazpíval v karaoke Kabát a přidal se i stůl z kanceláří.",
    "{name} sundal v šipkách přeborníka ze Žižkova. Ten od té doby chodí jinam.",
    "{name} vyhrál fotbálek a poražení museli objednat rundu přes appku. Trvalo to hodinu.",
  ],
};

/** Hospoda si někoho z hráčů oblíbila. */
export const VILLAGE_HERO_POOL: DistrictPool<PubLine> = {
  core: [
    "{name} má v rohu hospody vyvěšený dres. Hospodský si ho sám vyžehlil.",
    "{name} si vyslechl od nejstaršího štamgasta, že je budoucnost klubu. Slza ukápla oběma.",
    "{name} má za pípou nálepku Hráč měsíce. Pod ní je ještě vidět loňský kalendář.",
    "{name} dostal od štamgastů přezdívku. Dá se říct i před dětmi, což je pocta.",
    "{name} nemusel celý večer zvednout ruku. Hospodský hlídal půllitr sám.",
    "{name} vešel a u baru se zvedl jeden potlesk, pak druhý a pak celá hospoda.",
    "{name} se na lístku s nabídkou našel jako jídlo dne. Řízek nese jeho jméno.",
    "{name} dostal židli u kamen. Na tu se čeká roky.",
    "{name} se musel podepsat klukovi na sádru. A pak jeho tátovi na účtenku.",
    "{name} slyšel, jak u vedlejšího stolu někdo říká: tenhle kluk je náš.",
    "{name} si četl na nástěnce svoje jméno napsané křídou a s hvězdičkou.",
    "{name} dostal od hospodské buchtu na cestu. Ostatní dostali účet.",
  ],
  prachatice: [
    "{name} má dres hned vedle vlajky okresu. „Tohle je domácí poklad,“ řekl hospodský.",
    "{name} prý kope jako nejlepší kanonýr, co kdy vyšel z Vimperka. Řekl to děda a ten se neplete.",
    "{name} má jméno křídou nad pípou a s hvězdičkou. Na Prachaticku vyšší pocty není.",
    "{name} by se prý vešel do mužstva na zažloutlé fotce. Tu fotku nosí děda v peněžence od mládí.",
    "{name} visí na nástěnce u hasičárny, hned vedle rozpisu služeb.",
  ],
  budejovice: [
    "{name} si vyslechl, že je pevnější než Samson na kašně. A taky míň mokrý.",
    "{name} dostal od hospodského zlatou pokličku od sudu. V Budějcích platí jako medaile.",
    "{name} má na zdi místo mezi podepsaným hokejovým dresem a hodinami.",
  ],
  strakonice: [
    "{name} si poslechl na dudy skladbu na svou počest. Vydržel ji celou.",
    "{name} má podobiznu na tácku. Prý dvojník Švandy dudáka, jen bez dud.",
    "{name} dostal od štamgastů fez a musel ho mít na hlavě do zavíračky.",
  ],
  ceskaLipa: [
    "{name} má za barem vlastní broušený půllitr. Nikdo jiný na něj nesmí sáhnout.",
    "{name} by se podle štamgastů neztratil ani v Pekle. Myslí tím to u Lípy.",
    "{name} dostal od místního skláře pohár. Hospodský ho leští víc než výčep.",
  ],
  decin: [
    "{name} by podle štamgastů patřil vytesat do skály. Hned vedle trpaslíků u Jetřichovic.",
    "{name} má v hospodě vlastní nůž na řízek. Je z Mikulášovic a nikdo jiný na něj nesmí sáhnout.",
    "{name} dostal od hospodského stálé místo u kamen. Dřív ho měl jenom kocour.",
  ],
  pribram: [
    "{name} by podle štamgastů patřil do Hornického muzea. Hned vedle toho vláčku.",
    "{name} má v hospodě vlastní půllitr s hornickými kladívky. Nikdo jiný na něj nesmí sáhnout.",
    "{name} dostal od hospodského stálé místo u kamen a první Hermelín večera zdarma.",
  ],
  praha: [
    "{name} má dres v rohu vedle šály se lvíčkem. „Náš nejlepší,“ říká hospodský každému.",
    "{name} dostal stálou židli u okna i s cedulkou. V Praze vzácnější než parkování.",
    "{name} by se podle pána od kulečníku neztratil ani na Letné. Vyšší chvála tu nepadla.",
    "{name} byl napsaný na tabuli místo polévky. Bral to jako poctu.",
    "{name} měl pivo na stole dřív, než si sedl. Vyšší respekt v Praze neexistuje.",
  ],
};

/** Setkání se starým známým. */
export const FRIENDLY_REUNION_POOL: DistrictPool<PubLine> = {
  core: [
    "{name} seděl do noci s bývalým kapitánem, co tu hrál v devadesátkách. Vzpomínky byly skoro pravdivé.",
    "{name} si dal pivo s tátou. Mluvili o fotbale, takže vlastně o všem.",
    "{name} potkal kamaráda z dětství po patnácti letech. Poznali se podle smíchu.",
    "{name} narazil na svého trenéra ze žáků. Dostal pochvalu, na kterou čekal dvacet let.",
    "{name} potkal kluka, se kterým se kdysi popral o míč. Teď se pohádali, kdo zaplatí.",
    "{name} seděl s bratrancem, co se vrátil z ciziny. Míchal dva jazyky a tři druhy piva.",
    "{name} potkal spolužáka ze základky. Oba tvrdili, že ten druhý zestárl víc.",
    "{name} se potkal s bývalým spoluhráčem, co přestoupil. Bez urážek, jen s jednou narážkou.",
    "{name} probral s dědou celou jeho kariéru. Dědovu. Trvala jeden a půl zápasu.",
    "{name} potkal staré kluky z dorostu. Do rána si přihrávali už jen historky.",
  ],
  prachatice: [
    "{name} vzpomínal na žákovská léta se spolužákem, co se odstěhoval do Vimperka.",
    "{name} potkal kamaráda, co dělá průvodce na Boubíně. Slíbili si výlet, který nejspíš nebude.",
    "{name} řešil do noci se starým brankářem z Volar, který gól tenkrát vlastně platil.",
    "{name} seděl se sousedem z pily ve Vimperku. Jako kluci nosili dřevo a míč zároveň.",
    "{name} po letech potkal bývalého trenéra žáků z Netolic a uslyšel „dobrá práce, chlapče“.",
    "{name} popíjel s kmotrem z Lhenic jeho vlastní mošt. Vzpomínek bylo víc než moštu.",
  ],
  budejovice: [
    "{name} potkal parťáka z koleje ve Čtyřech Dvorech. Zpaměti zazpívali i to, co neměli.",
    "{name} seděl s kamarádem, co dělá v pivovaru. O práci se nemluvilo, ta se pila.",
    "{name} narazil na bývalého spoluhráče z Lišova a dohodli se na zápase starých pánů. V sedmdesáti.",
  ],
  strakonice: [
    "{name} potkal kluka, se kterým jezdil jako malý na čezetě po poli. Bez řidičáku a bez brzd.",
    "{name} seděl se strejdou z Blatné. Přivezl kapra a rady do života.",
    "{name} narazil na parťáka z Volyně a do noci se hádali, kdo koho tenkrát fauloval.",
  ],
  ceskaLipa: [
    "{name} potkal kluka, se kterým se učil foukat sklo. Dneska foukali do pěny.",
    "{name} seděl se strejdou z Doks. Přivezl uzenou rybu a rady do života.",
    "{name} narazil na parťáka ze směny v Dubicích. O práci se mluvilo přesně jedno pivo.",
  ],
  decin: [
    "{name} potkal kluka, se kterým jezdil na kole za hranice pro bonbony. Dneska tam jezdí pro prací prášek.",
    "{name} seděl se strejdou z Rumburku. Přivezl okurky a rady do života.",
    "{name} narazil na parťáka ze směny v kabelovně. O práci nemělo padnout slovo. Padlo jich asi tisíc.",
  ],
  pribram: [
    "{name} potkal parťáka, se kterým šel poprvé do Prčic. Dneska by nedošli ani na autobus.",
    "{name} seděl se strejdou ze Sedlčan. Přivezl Hermelín a rady do života.",
    "{name} narazil na spolužáka z Dobříše. Pořád mu dluží rukavice, jen už každou jinou.",
  ],
  praha: [
    "{name} vzpomínal se starým spoluhráčem na žákovská léta na Pankráci.",
    "{name} potkal bývalého spolubydlícího z koleje na Strahově. Pořád mu dluží rychlovarnou konvici.",
    "{name} potkal kluka, se kterým kopal na hřišti u Nuselského mostu. Most stojí, hřiště ne.",
    "{name} si dal jedno s tátou, co přišel rovnou z práce. Probrali, proč se dneska nekope jako dřív.",
    "{name} potkal bývalého spoluhráče, co trénuje děti na Smíchově. Prý ho neposlouchají ani tam.",
  ],
};

export const COACH_TACTICS_LINES: readonly PubLine[] = [
  "Trenér nakreslil na ubrousek 4-3-3. Hospodský z toho pak udělal jídelníček.",
  "Trenér kreslil na tácek obrannou pětku. {name} mu do ní domaloval chybějícího šestého.",
  "Trenér pustil na telefonu záznam zápasu. Kluci se dvacet minut tvářili, že ho sledují.",
  "Trenér vysvětloval pressing a bušil do stolu. Hospodský se přišel zeptat, jestli je všechno v pořádku.",
  "Trenér si vyžádal ticho a představil svou filozofii. Pivo mu mezitím zvětralo.",
  "Trenér rozestavil na stole půllitry jako obranu. {name} mu vypil stopera.",
  "Trenér hledal pro taktiku tužku. Našel rozestavení, co tam nakreslil loni.",
  "Trenér předváděl standardku se solničkou. {name} si přisolil a akce byla zkažená.",
  "Trenér se zeptal, kdo ví, co je zóna. Přihlásil se jen hospodský.",
  "Trenér vysvětloval, že vyhrávají ti, co běhají bez míče. {name} se zeptal, jestli to platí i bez běhání.",
];

export const COACH_JOINS_LINES: readonly PubLine[] = [
  "Trenér zaskočil na jedno. Po čtvrtém zpíval s klukama druhý hlas.",
  "Trenér se stavil v teplácích, prý jen projížděl na kole. Kolo si pro něj přijelo ráno.",
  "Trenér dal s mužstvem rundu za dobrý trénink. Vzácný okamžik, jeden to i natočil.",
  "Trenér přijal výzvu na panáky. Třetí už řešil na zahradě.",
  "Trenér si přisedl ke klukům a hodinu nepadlo slovo fotbal. Pak už jen to.",
  "Trenér prozradil, jak se mu na vojně říkalo. Kabina slíbila mlčet a neslíbila to vážně.",
  "Trenér hrál s klukama prší a dvakrát podváděl. Oboje se mu povedlo.",
  "Trenér přinesl domácí klobásu na ochutnání. Vydržela kratší dobu než jeho projev.",
  "Trenér se vsadil, že odejde první. Zhasínal s hospodským.",
  "Trenér se smál vlastnímu vtipu tak dlouho, až se začali smát všichni.",
];

export const COACH_PRAISE_LINES: readonly PubLine[] = [
  "Trenér zvedl půllitr a řekl: „Kluci, takhle se maká.“ Ukazoval přitom na jednoho. {name} se rozzářil.",
  "Trenér prohlásil před celou hospodou, že {name} je nejlepší, co klub za poslední roky potkalo.",
  "Trenér se zastavil u stolu a řekl: „Jen tak dál, synku.“ {name} to slyšel i přes rádio.",
  "Trenér přiznal, že {name} hraje líp, než kdy hrál on sám. Kabina si to nechala zopakovat.",
  "Trenér dal za příklad jednoho jediného. Byl to {name} a ostatní museli připít.",
  "Trenér objednal polévku navíc. {name} ji prý má za ten poslední trénink.",
  "Trenér řekl, že kdyby měl jedenáct takových, spí v noci klidně. {name} dělal, že neposlouchá.",
  "Trenér napsal na tácek jméno a dvakrát ho podtrhl. {name} si tácek odnesl domů.",
];

export const COACH_SCOLD_LINES: readonly PubLine[] = [
  "Trenér se postavil ke stolu: „Ty piješ víc, než běháš.“ {name} polkl a hospoda ztichla.",
  "Trenér spočítal prázdné sklenice u jednoho místa. {name} tvrdil, že jsou společné.",
  "Trenér řekl nahlas, že takhle se do základu nikdo nedostane. {name} věděl, o kom je řeč.",
  "Trenér se podíval na hodinky a pak na jednoho z kluků. {name} dopil ve stoje.",
  "Trenér sebral ze stolu panáka a vylil ho do kytky. {name} se díval, jak kytka vadne.",
  "Trenér se zeptal, kolikáté to je. {name} odpověděl číslem, kterému nevěřil ani on.",
  "Trenér ukázal na dveře a pak na postel, tedy směrem domů. {name} pochopil.",
  "Trenér si přisedl a mlčel. Deset minut. {name} by radši ten křik.",
];

/** Trenér platí všem. */
export const COACH_LOST_BET_LINES: readonly PubLine[] = [
  "Trenér se vsadil s kapitánem, že vyhraje v šipkách. Prohrál a platí všem.",
  "Trenér se nechal vyzvat k pití na ex. Selhal. Trest je kolo pro celou kabinu.",
  "Trenér tvrdil, že hodí ubrousek do koše přes celý lokál. Trefil polévku a platil rundu.",
  "Trenér se vsadil, že si vzpomene na všechny loňské góly. Vzpomněl si na tři.",
  "Trenér prohrál v kámen, nůžky, papír s gólmanem. Rundu poručil i s panáky.",
  "Trenér se vsadil, že dá na nohy sto nožiček. Bylo jich jedenáct. Platil.",
  "Trenér tvrdil, že zítra nebude pršet. Pršelo ještě ten večer a runda šla na něj.",
  "Trenér se vsadil, že kluci neznají hymnu. Zazpívali obě sloky a objednali si.",
  "Trenér prohrál prší s klukem, co se ho včera naučil. Zaplatil všem a pravidla chtěl vidět napsaná.",
];

export const COACH_NAPS_LINES: readonly PubLine[] = [
  "Trenér se opřel na okamžik o pípu a usnul. Hospodský mu nakreslil knír.",
  "Trenér na chvíli zavřel oči. Když je otevřel, zametalo se.",
  "Trenér usnul nad salátem. Nikdo ho nebudil, salát byl zeleninový.",
  "Trenér chrápal tak, že hospodský musel zesílit televizi.",
  "Trenér ve spánku udílel pokyny. Největší pochvalu dostal nějaký Bohouš.",
  "Trenér spal s hlavou na tabulce. Otiskla se mu čtvrtá příčka.",
  "Trenér usnul vsedě a kluci mu dali do ruky píšťalku. V noci zapískal konec.",
  "Trenér tvrdil, že nespal, jen přemýšlel nad sestavou. Přemýšlel hodinu a půl.",
];

/** Myslivci. Bez okresních vět se příhoda nestane. */
export const HUNTERS_POOL: DistrictPool<PubLine> = {
  core: [],
  prachatice: [
    "Myslivci z Volar přinesli srnčí. {name} si přidal dvakrát.",
    "Myslivecký spolek slavil konec honu. {name} dostal nejlepší kus a hrdě ho nesl domů.",
    "Myslivci se po honu na Boubíně stavili na jedno. Bylo z toho deset a nálada výborná.",
    "Starý myslivec vyprávěl o jelenovi, co mu utekl na Mářském vrchu. Příběh byl lepší než úlovek.",
    "Myslivci přinesli na zeď paroží. {name} pod ním pózoval celý večer.",
    "Myslivci přinesli klobásu z divočáka. {name} stál frontu dvakrát.",
    "Starý myslivec předváděl, jak troubí jelen. {name} mu odpověděl a málem se dorozuměli.",
    "Myslivci se dohadovali, kdo trefil první. {name} rozhodl, že zajíc.",
    "Hajný přinesl srnčí hřbet rovnou do kuchyně. {name} tvrdil, že líp nejedl ani na svatbě.",
    "Myslivci sčítali zvěř a {name} jim pomáhal sčítat prázdné.",
    "Myslivci pasovali nového člena. {name} držel klobouk a smál se u toho nejvíc.",
    "Myslivecký pes usnul pod stolem kabiny. {name} mu tajně dával knedlík.",
  ],
};

/** Zabíjačka a domácí maso. */
export const PIG_SLAUGHTER_POOL: DistrictPool<PubLine> = {
  core: [],
  prachatice: [
    "Řezník přivezl do hospody čerstvou tlačenku. {name} byl u mísy první.",
    "Řezník uspořádal na baru ochutnávku jitrnic a jelítek. {name} hlasoval pro jelítka třikrát.",
    "Ze sousední vsi přišla mísa ovaru. {name} si nabral dřív, než pozdravil.",
    "Hospodský vařil prdelačku podle babičky. {name} chtěl recept, dostal přídavek.",
    "Na stole stála mísa škvarků. {name} od ní nevstal ani kvůli telefonu.",
    "Od Lhenic přišly jitrnice pro celou kabinu. {name} hlídal, aby nezbyly.",
    cold("U sousedů byla zabíjačka: jitrnice, jelítka, ovar. {name} odcházel kolébavě jak kachna."),
    cold("Zabíjačkové hody v hospodě. {name} snědl tolik prejtu, že nedopil ani pivo."),
    cold("Zabíjačková polévka voněla po celé vsi. {name} přišel za vůní a zůstal do rána."),
    cold("Po zabíjačce voněla celá ves škvarky. {name} přišel na jedno a odešel s pytlíkem tlačenky."),
    cold("Zabíjačková mísa byla prázdná dřív, než dohrála dechovka. {name} u toho nechyběl."),
  ],
};

/** Zabloudilý turista. */
export const LOST_TOURIST_POOL: DistrictPool<PubLine> = {
  core: [
    "Zbloudilý turista se ptal na cestu. {name} mu ji nakreslil na tácek, opačně.",
    "Promočený cyklista se přišel schovat. {name} ho mezitím naučil mariáš a obral o dvacku.",
    "Cizinec si dal první české pivo v životě. {name} mu hned objednal druhé.",
    "Turistka hledala bankomat. {name} ukázal na hospodského.",
    "Řidiče sem dovedla navigace a tvrdila, že je v cíli. {name} jí dal za pravdu.",
    "Pár na výletě chtěl něco bez masa. {name} jim doporučil řízek, ten je prý hlavně z housky.",
    "Kurýr hledal číslo popisné, které neexistuje. {name} mu balík podepsal a pak hledali spolu.",
    "Turista se zeptal, co se tu dá vidět. {name} mu ukázal tabulku okresní soutěže.",
    "Cizinec se ptal na wifi. {name} mu nadiktoval heslo, které platí od roku 2016.",
    "Turisté chtěli jen na záchod. {name} je tu potkal ještě v deset večer.",
  ],
  prachatice: [
    "Německý turista se ptal na cestu na Boubín. {name} mu to nakreslil na tácek, opačně.",
    "Poutník z Bavorska si dal první české pivo. {name} mu hned objednal druhé.",
    "Dva Holanďani hledali Churáňov. Skončili na pivu a Churáňov vzdali.",
    "Zbloudilý houbař z Prahy hledal cestu z lesa. {name} ho dovedl rovnou k pípě.",
    "Rakouský cyklista si spletl hranici. {name} ho ujistil, že pivo je tu levnější, a cyklista zůstal.",
    "Turistka hledala vlak do Vimperka. {name} jí prozradil, že další jede až ráno.",
    "Skauti zabloudili při přechodu Šumavy. {name} jim nad mapou ukázal zkratku ke kofole.",
    "Němec hledal pravý český knedlík. {name} mu objednal rovnou dva.",
  ],
  budejovice: [
    "Rakušan hledal Černou věž. {name} mu poradil, ať se podívá nahoru.",
    "Japonci si spletli Budějovice s Krumlovem. {name} jim neřekl nic, měli takovou radost.",
    "Vodák z Vltavy přišel v neoprenu. {name} mu půjčil bundu a zaplatil polévku.",
    "Turista se ptal, kde je pivovar. {name} se nabídl, že ho doprovodí. Celou cestu tam i zpátky.",
  ],
  strakonice: [
    "Vodáci z Otavy hledali kemp. {name} je poslal na hřiště a ráno se divil trenér.",
    "Němec hledal muzeum čezet. {name} mu ukázal tu svoji, na dvoře a bez kola.",
    "Turista chtěl vidět dudáka. {name} zahrál na plynovou trubku a turista odešel spokojený.",
    "Cyklisti hledali hrad. {name} jim řekl, že je zavřeno. Hospoda ne.",
  ],
  ceskaLipa: [
    "Turisti hledali Peklo. {name} jim řekl, že už sedí u správného stolu.",
    "Němec hledal sklárnu. {name} mu ukázal prázdný půllitr a hospodský pochopil.",
    "Rodinka se ptala na cestu k Máchovu jezeru. {name} je poslal za nosem a za hodinu byli zpátky.",
    "Motorkáři hledali Pekelné doly. {name} jim nakreslil mapu na tácek a měl pivo zadarmo.",
  ],
  decin: [
    "Turisti hledali Pravčickou bránu. {name} jim nabídl tu na hřišti, prý je blíž.",
    "Němec hledal benzinku. {name} ho navedl k pípě a oba byli spokojení.",
    "Rodinka se ptala na lodičky. {name} jim nakreslil cestu na tácek a hospodský ho pak hledal.",
    "Lezci přišli ze skal i s lanem. {name} se k nim pro jistotu přivázal, než šel na záchod.",
  ],
  pribram: [
    "Poutníci hledali Svatou Horu. {name} jim poradil, ať jdou pořád do kopce, a měl pravdu.",
    "Turista se zeptal, jak se dostane do Prčic. {name} si myslel, že ho uráží, a vysvětlovalo se to půl hodiny.",
    "Rodinka hledala Dvořákův dům. {name} jim zapískal Rusalku a poslal je do Vysoké.",
    "Výletník vyšel z Brd na špatné straně. {name} mu ukázal autobus a hospodský polévku.",
  ],
  praha: [
    "Cizinec hledal ubytování a měl vybitý telefon. {name} mu půjčil nabíječku a objednal pivo.",
    "Dva turisté hledali Karlův most. Most vzdali, pivo ne.",
    "Zmatený návštěvník vystoupil o tři zastávky dřív. {name} ho navedl rovnou k pípě.",
    "Mladá dvojice si točila, že objevila autentickou hospodu. {name} zamával do kamery.",
    "Cizinec se ptal, kde koupí lístek na metro. {name} mu vysvětloval pásma a pak to vzdal.",
    "Turista byl přesvědčený, že je Hrad za rohem. {name} mu řekl, ať dopije, stejně už mají zavřeno.",
    "Skupinka Italů hledala přístav. {name} jim objednal pivo a na lodě zapomněli.",
    "Slovenka hledala nejlepší trdelník. {name} ji přemluvil na utopence a měl pravdu.",
  ],
};

/** Dobrovolní hasiči. */
export const FIREFIGHTERS_POOL: DistrictPool<PubLine> = {
  core: [],
  prachatice: [
    "Hasiči z Lhenic přijeli rovnou ze soutěže. Pohár stál uprostřed stolu a všichni kolem něj chodili po špičkách.",
    "{name} pomohl hasičům smotat hadice. Rundu platil velitel.",
    "Hasiči z Netolic předváděli pohár každému, kdo se nestihl odvrátit. {name} si na něj ťukl.",
    "Hasiči se po planém poplachu stavili na jedno. Bylo jich pět, těch jedno taky.",
    "Hasiči z Husince dovezli pohár. {name} do něj načepoval a neprotekl.",
    "Hasiči po celodenním cvičení zapadli na jedno. {name} jim uvolnil stůl i pípu.",
    "Velitel vyprávěl, jak tahali traktor z rybníka. S každým pivem byl rybník hlubší.",
    "Hasiči řešili, kdo příště pojede vpředu. {name} navrhl losování a prohrál i za ně.",
    "Hasiči slavili nové auto. Je z roku 98, ale svítí všechno.",
    "Hasiči zkoušeli sirénu a {name} tím pádem taky dopil dřív.",
    warm("Mladí hasiči trénovali na návsi s proudnicí. {name} přišel do hospody mokrý a spokojený."),
    cold("Hasiči polili plácek u rybníka na kluziště. {name} ho v botách vyzkoušel první."),
  ],
};

/** Pouť, slavnost, ples. */
export const VILLAGE_FAIR_POOL: DistrictPool<PubLine> = {
  core: [],
  prachatice: [
    "Ve vsi hrála kapela, ale nejlepší nálada byla v hospodě. {name} to může potvrdit.",
    "Tombola měla hlavní cenu sele. Vyhrál ho {name} a neví, kam s ním.",
    "Z oslavy na sále zbylo sedm chlebíčků. {name} je zachránil.",
    "Na sále se tancovalo do noci. {name} přišel do hospody bez saka a s cizí kravatou.",
    warm("V Prachaticích jsou Slavnosti Zlaté stezky a dobrá nálada došla až sem."),
    warm("Do vsi dorazily kolotoče. {name} vystřelil na střelnici plyšáka a věnoval ho hospodské."),
    warm("Po pouti rozdával cukrář zbylé perníky. {name} si dal tři a jeden na cestu."),
    warm("Na pouti v Husinci hrál flašinet. {name} se vrátil s cukrovou vatou místo piva."),
    warm("Pouťové autodromy hučely do noci. {name} v nich naboural třikrát a jednou schválně."),
    warm("Po pouti zbyl u hospody stánek s klobásami. {name} se o zbytek postaral."),
    cold("Hasiči pořádali ples. {name} vyhrál v tombole vysavač a tancoval s ním."),
    cold("Obcí prošel masopust. {name} šel za medvěda a kostým si nesundal ani u piva."),
    cold("Na návsi rozsvítili stromek. {name} zpíval koledy, i když ho nikdo neprosil."),
  ],
  praha: [
    "Ve čtvrti byla sousedská slavnost. Kapela dohrála a celá se přesunula do hospody.",
    "Na Smíchově hrála na ulici kapela z Balkánu. {name} učil chlapy tancovat kolo.",
    "Žižkovský blešák sbalil stánky. {name} vyhandloval starý dres za rundu.",
    "Po slavnosti zůstal v hospodě žonglér. {name} rozbil při učení dva tácky a jednu žárovku.",
    warm("Festival jídla na náplavce skončil a kuchaři rozdávali zbytky. {name} si dal tři porce."),
    warm("Farmářské trhy skončily a prodavači zapadli na jedno. {name} vyhandloval kýbl jahod."),
    warm("Karlínské grilování rozehnal déšť. Čtvrť se přesunula k nám i s buřty."),
    cold("Na náměstí byly trhy a svařák. {name} přišel zahřátý a s perníkovým srdcem na krku."),
    cold("Žižkovem prošel masopust. {name} se přidal a skončil v čele průvodu."),
  ],
};

/** Výpadek proudu, vichřice. Bez efektu. */
export const STORM_BLACKOUT_POOL: DistrictPool<PubLine> = {
  core: [],
  prachatice: [
    "Vypadl proud a hospodský čepoval při svíčkách. Nikdo se kvůli tomu nezvedl.",
    "Vichr shodil dráty a ves byla ve tmě. {name} tvrdil, že takhle bylo líp za mlada.",
    "Spadl strom přes silnici z Kubovy Huti. {name} uvízl v hospodě a nestěžoval si.",
    "Vyhodilo to pojistky. {name} přísahal, že po tmě pivo chutná líp.",
    "Vichr strhl plech ze střechy. Než přijede pokrývač, hospodský nalévá na uklidněnou.",
    "Vichřice zavřela silnici. {name} přečkal noc na lavici a byl spokojený.",
    "Fičelo tak, že se dveře otevíraly samy. {name} pokaždé zdvořile pozdravil.",
    warm("Bouřka uhodila do trafostanice. {name} navrhl, že když nejde televize, bude se točit aspoň pivo."),
    cold("Na Churáňově napadl metr sněhu. {name} to radši přečkal u piva."),
    cold("Ledovka spolkla cestu z Vimperka a nikdo se nedostal domů. {name} spal u kamen."),
    cold("Sníh zavál příjezdovku. {name} odházel vchod a dostal za to pivo."),
  ],
};

/** Houbaři. V zimě se chlubí zásobami. */
export const MUSHROOM_BRAG_POOL: DistrictPool<PubLine> = {
  core: [
    "{name} ukazoval fotku hřibu velkého jak talíř. Byla rozmazaná, jako vždycky.",
    "{name} se dušoval, že pozná hřib od muchomůrky poslepu. Zkoušet to nikdo nechtěl.",
    "{name} po třetím pivu prozradil své houbařské místo. Ráno toho litoval.",
    "{name} přinesl sklenici nakládaných hřibů a hlídal, kdo si nabírá dvakrát.",
    "{name} vyměnil s hospodským pytlík sušených hub za tři piva. Obchod století.",
    "{name} vysvětloval, že houby rostou podle měsíce. Hospodský roste podle tržby.",
    warm("{name} přinesl plný košík hřibů a obešel s ním všechny stoly."),
    warm("{name} vstával na houby ve čtyři. Soused tam byl ve tři a zamával mu."),
    warm("{name} se vrátil z lesa s jednou houbou a dvaceti klíšťaty."),
  ],
  prachatice: [
    "{name} tvrdil, že nejlepší hřiby jsou pod Boubínem. Kde přesně, to prý nechá v závěti.",
    "{name} nosil po stolech sušené hřiby od Boubína. Hospodský by je vzal do guláše hned.",
    warm("{name} položil na bar hřib jak bochník a prohlásil, že takový roste jen nad Zlatou stezkou."),
    warm("{name} vyrazil na houby ještě za tmy. Soused z Lhenic mu tam nechal na pařezu vzkaz."),
  ],
};

/** Starosta nebo zastupitel zaskočí. */
export const OFFICIAL_VISIT_LINES: readonly PubLine[] = [
  "Starosta zaskočil na pivo a sliboval, že se na všechno podívá. Díval se hlavně na utopence.",
  "Zastupitel přišel zjistit náladu mezi lidmi a zůstal do zavíračky.",
  "Místostarosta přinesl plán nové zastávky. {name} mu do něj domaloval lavičku a pípu.",
  "Starosta koupil klukům kolo za reprezentaci obce. Reprezentovali do rána.",
  "Starosta chtěl slyšet, co lidi trápí. Slyšel to dvě hodiny.",
  "Starosta hrál s klukama šipky a nechal je vyhrát. Aspoň to tvrdil.",
  "Zastupitelka přinesla koláče z obecní oslavy. {name} hlasoval pro, a to několikrát.",
  "Starosta přišel pozdravit mužstvo a znal všechny jménem. {name} dostal i tykání.",
  "Starosta si přisedl a prozradil, že taky kopal. Na fotce to nebyl on, ale nikdo to neřekl.",
];

/** Trapas zastupitelů. Bez efektu. */
export const OFFICIAL_SCANDAL_LINES: readonly PubLine[] = [
  "Zastupitel po šestém pivu prozradil, kolik stál kruhový objezd. Ticho jak v kostele.",
  "Starosta kopl na dvoře penaltu a trefil okno radnímu. Zápis bude na příští schůzi.",
  "Dva zastupitelé se u baru pohádali o dotaci. Hospodský jim odebral slovo i sklenice.",
  "Zastupitel slíbil opravený most. Místní si to napsali na tácek a tácek schovali.",
  "Starosta poslal omylem pracovní zprávu do hospodské skupiny. Ves ví o vyhlášce dřív než úřad.",
  "Místostarosta hlasoval zvednutím ruky a přišlo mu osm piv.",
  "Starosta usnul při debatě o kanalizaci. Kanalizace zatím počká.",
  "Zastupitel zapomněl na stole složku. {name} ji poctivě vrátil. Přečtenou.",
  "Starosta zpíval v karaoke a nahrávka obletěla ves rychleji než vyhláška.",
];

/** Rvačka s hostem z jiného klubu. {club} stojí v závorce. */
export const CROSS_FIGHT_LINES: readonly PubLine[] = [
  "{local} a {visitor} ({club}) se chytli nad pivem. Hospodský je rozdělil koštětem.",
  "{visitor} ({club}) řekl něco o našem hřišti. {local} mu odpověděl ručně.",
  "{local} a {visitor} ({club}) vytáhli starý faul a dohráli ho u šipek.",
  "{visitor} ({club}) si přisedl bez zeptání. {local} ho bez zeptání zvedl.",
  "{local} a {visitor} ({club}) si vyměnili názory a pak i pár ran. Názory zůstaly stejné.",
  "{visitor} ({club}) shodil nástěnku s výsledky. {local} to nenechal být a židle taky ne.",
  "{local} a {visitor} ({club}) se strkali tak dlouho, až je hospodský vystrčil oba.",
];

/** Přátelské posezení s hostem z jiného klubu. */
export const CROSS_BROTHERHOOD_LINES: readonly PubLine[] = [
  "{local} a {visitor} ({club}) proklábosili noc do dvou. Žádné nepřátelství.",
  "{visitor} ({club}) přišel se zdviženýma rukama. {local} mu do jedné dal pivo.",
  "{local} a {visitor} ({club}) zjistili, že mají stejného trenéra z dorostu. A stejné noční můry.",
  "{visitor} ({club}) zaplatil rundu a {local} vrátil druhou. Pak se to přestalo počítat.",
  "{local} a {visitor} ({club}) si vyměnili dresy. Ráno oba hledali ten svůj.",
  "{visitor} ({club}) přiznal, že se mu u nás hraje blbě. {local} se přiznal taky.",
  "{local} a {visitor} ({club}) se shodli, že za všechno můžou rozhodčí.",
];

/** Provokace od hosta, domácí to nakopne. */
export const CROSS_PROVOCATION_LINES: readonly PubLine[] = [
  "{visitor} ({club}) prohlásil, že u nás neumíme kopnout. {local} si to zapsal za uši.",
  "{visitor} ({club}) se ptal, jestli tu hrajeme fotbal, nebo sázíme brambory. {local} zatnul zuby.",
  "{visitor} ({club}) si na nástěnce přepsal výsledek. {local} ho přepsal zpátky a přitvrdil.",
  "{visitor} ({club}) nabídl, že nám půjčí brankáře. {local} mu slíbil odpověď na hřišti.",
  "{visitor} ({club}) zazpíval u baru hymnu svého klubu. {local} si do příštího zápasu nevezme volno.",
  "{visitor} ({club}) vtipkoval o naší obraně celý večer. {local} se nesmál ani jednou.",
];

/** Kdo vypil nejvíc. {beers} je vždycky aspoň 14, tedy „piv“. */
export const DRINK_RECORD_LINES: readonly PubLine[] = [
  "{name} vypil {beers} piv, rekord večera.",
  "{name} skončil na {beers}. Hospodský mu přinesl diplom z účtenky.",
  "{name} dal {beers} piv a pak se loučil i s věšákem.",
  "{name} nechal za sebou {beers} čárek a jednu botu.",
  "{name} se zastavil až u čísla {beers}. Dál už lístek neměl místo.",
  "{name} vypil {beers} piv a chtěl domů. Zkoušel to dveřmi od spíže.",
  "{name} zvládl {beers} piv. Ráno zvládne tak sklenici vody.",
  "{name} dal {beers} piv a prohlásil, že je v pohodě. Říkal to automatu na cigarety.",
  "{name} měl na lístku {beers} čárek a na čele otisk tácku.",
  "{name} vypil {beers} piv a zazpíval všechny sloky. I ty, co ta písnička nemá.",
];

/** Kdo další přebral. {names} v prvním pádě, {i} = „i“ v množném čísle. */
export const HANGOVER_OTHERS_LINES: readonly PubLine[] = [
  "Pořádně přebral{i} i {names}.",
  "Pozadu nezůstal{i} ani {names}.",
  "Hospodský sundával z věšáku poslední bundy. Zapomněl{i} si je tam {names}.",
  "Ráno bude bolet hlava. Do zavíračky zůstal{i} i {names}.",
  "Tempo držel{i} i {names}. Tělo to spočítá.",
  "O jedno víc, než je zdrávo, měl{i} i {names}.",
];

/** Výhra na automatu. */
export const AUTOMAT_WIN_LINES: readonly PubLine[] = [
  "{name} vyhrál na automatu {win} Kč.",
  "{name} vytřásl z automatu {win} Kč a tvrdil, že na to má systém.",
  "{name} hodil do automatu poslední minci a vypadlo {win} Kč.",
  "{name} má z automatu {win} Kč. Kolik do něj naházel, radši neřekl.",
  "{name} si odnesl z automatu {win} Kč a úsměv od ucha k uchu.",
  "{name} zmáčkl omylem špatné tlačítko a vyhrál {win} Kč.",
];

/** Trenér vzal celou kabinu na jedno. */
export const COACH_LED_ALL_LINES: readonly PubLine[] = [
  "Trenér zavelel: „Jdeme na jedno!“ Celý tým skončil v hospodě.",
  "Trenér místo proslovu ukázal na dveře hospody. Takhle rychle kabina ještě nenastoupila.",
  "Trenér vzal celé mužstvo na pivo. Hospodský srazil čtyři stoly a sundal ubrusy.",
  "Trenér svolal poradu do hospody. Program měl jeden bod a ten se čepoval.",
  "Trenér pozval kabinu na jedno. Že jich bylo víc, to se do zápisu nedostalo.",
  "Celé mužstvo v hospodě a trenér v čele stolu. Zpívalo se i to, co se zpívat nemá.",
];

/** Trenér a jeden hráč. */
export const COACH_LED_ONE_LINES: readonly PubLine[] = [
  "Trenér měl na pivu jen jednoho hosta. {name} si konečně řekl, co ho trápí.",
  "{name} seděl s trenérem v rohu a probrali celou sezónu.",
  "{name} dostal od trenéra pivo a hodinu času. Pomohlo obojí.",
  "{name} čekal od trenéra kázání. Dostal polévku a normální řeč.",
  "{name} a trenér mluvili chvíli o fotbale a pak o všem ostatním.",
  "{name} si s trenérem dal jedno a domů šel o dost lehčí.",
];
