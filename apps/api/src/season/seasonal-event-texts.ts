/**
 * Další znění popisů sezónních událostí (`seasonal-events.ts`).
 *
 * Klíč je typ události. Základní popis je u šablony, tady jsou jeho varianty: musí sedět ke
 * stejným volbám a dopadům. Pražské kluby mají jiné události, a proto vlastní sadu.
 */

import type { SeasonalEventType } from "./seasonal-events";

type Variants = Partial<Record<SeasonalEventType, readonly string[]>>;

/** Události s pevným kolem (`EVENT_TEMPLATES`). */
export const SEASON_VARIANTS: Variants = {
  zabijacka: [
    "Řezník má volný termín a výbor už brousí nože. Klubová kasa si přijde na své, kluci si přijdou na kocovinu.",
    "Kotle jsou vypůjčené, jitrnice objednané předem. Zbývá rozhodnout, jak velké to letos bude.",
  ],
  ples: [
    "Sál je zamluvený a tombola se sbírá už týden. Ples umí klubu vydělat i udělat ostudu.",
    "Kapela čeká na potvrzení a manželky na šaty. Z plesu bývají peníze, řeči a občas i roztržená košile.",
  ],
  silvestr: [
    "Starší proti mladším, brankář v útoku a rozhodčí s prskavkou. Silvestrovský zápas se nebere vážně.",
    "Rok končí na hřišti jako vždycky. Sestavu určuje klobouk a skóre si nikdo nepamatuje.",
  ],
  letni_soustredeni: [
    "Než začne sezóna, dá se odjet a pořádně potrénovat. Kluci se vrátí v kondici, kasa o něco lehčí.",
    "Chata u rybníka má volný termín. Běhat se tam dá do kopce i z kopce, zadarmo to ale není.",
  ],
  obecni_zpravodaj: [
    "Obecní zpravodaj má celou stránku o fotbale. Fotka je sice loňská, ale text potěší.",
    "Mezi svozem odpadu a jubilanty vyšel článek o vašem týmu. Čte ho každý, kdo má schránku.",
  ],
  den_obce: [
    "Na návsi se staví pódium a starosta shání program. Fotbalisté jsou první, komu volal.",
    "Obec slaví a hledá, kdo zabaví děti i dědky. Nabízí se ukázkový zápas.",
  ],
  pout: [
    "Přijely kolotoče a kabina má jediné téma. Kluci by chtěli místo tréninku na střelnici.",
    "Pouť je tady, voní cukrová vata a na trénink se nikomu nechce.",
  ],
  brigada_hriste: [
    "Lajny skoro nejsou vidět a u rohu roste pampeliškové pole. Materiál dá obec, ruce musí dát klub.",
    "Po zimě hřiště volá po hrábích. Obec přiveze písek a barvu, o práci se musí postarat tým.",
  ],
  sponzorsky_den: [
    "Hlavní sponzor pořádá firemní den a rád by viděl hráče v dresech. Fotit se bude u auta i u klobás.",
    "Sponzor chce ukázat zaměstnancům, komu dává peníze. Kdo z klubu půjde?",
  ],
  konec_skoly: [
    "Vysvědčení jsou rozdaná a u hřiště postávají kluci s míčem. Ptají se, jestli můžou na trénink.",
    "Prázdniny začaly a mládež má spoustu času. Pár kluků by ho rádo strávilo na vašem hřišti.",
  ],
};

export const SEASON_VARIANTS_PRAGUE: Variants = {
  zabijacka: [
    "Gril je zapůjčený a místo na náplavce potvrzené. Kasa si polepší, hlavy druhý den méně.",
    "Klobásy, sud a Vltava. Peníze do kasy to přinese, ranní trénink spíš ne.",
  ],
  ples: [
    "Podnik za rohem má volný pátek a kabina už řeší, kdo bude pouštět hudbu.",
    "Sezóna se chýlí ke konci a kluci chtějí pořádný večírek. Majitel klubu dává slevu na sál, ne na pití.",
  ],
  silvestr: [
    "Na Letné se hraje poslední zápas roku. Skóre nikdo nepočítá, fotky ano.",
    "Silvestrovský turnaj na Letné má jediné pravidlo: dohrát před půlnocí.",
  ],
  letni_soustredeni: [
    "Tři dny za Prahou, dvakrát denně trénink a žádný signál. Kondici to prospěje, kase ne.",
    "Než začne sezóna, dá se vyjet z města a pořádně potrénovat. Autobus i chata něco stojí.",
  ],
  obecni_zpravodaj: [
    "O týmu vyšel článek a čte se cestou do práce v každém vagonu. Na fotce je i trenér.",
    "Noviny z metra si všimly vašeho týmu. Spoluhráči si výtisky odnášejí po deseti.",
  ],
  den_obce: [
    "Městská část slaví a v parku se staví pódium. Fotbal má slíbené místo mezi dechovkou a skákacím hradem.",
    "Radnice pořádá den sousedů a shání program pro děti. Ukázkový trénink by se hodil.",
  ],
  pout: [
    "Žižkov žije do rána a kabina to ví. Buď tam klub bude mít stánek, nebo tam budou hráči sami od sebe.",
    "Ulice jsou plné hudby a stánků. Tým si může přivydělat, nebo dostat volno.",
  ],
  brigada_hriste: [
    "Na kabinách je přes noc nový nápis a není to název klubu. Městská část prosí o pomoc s čištěním.",
    "Plot areálu někdo pomaloval od brány až po střídačku. Buď ho umyje tým, nebo firma.",
  ],
  sponzorsky_den: [
    "Podnikatelé z městské části se scházejí u jednoho stolu. Kdo přijde v klubové bundě, toho si zapamatují.",
    "Setkání místních firem: chlebíčky, vizitky a šance, že někdo přispěje na tým.",
  ],
  konec_skoly: [
    "Prázdniny začaly a na hřišti za školou je plno. Pár šikovných kluků hledá tým.",
    "Školní rok skončil a do areálu chodí koukat mladí z okolí. Někteří se ptají, komu mají zavolat.",
  ],
};

/** Náhodné události po kole (`ADHOC_EVENT_POOL`). Vracejí se nejčastěji, proto mají variant nejvíc. */
export const ADHOC_VARIANTS: Variants = {
  hospoda: [
    "Kapitán se ptá za celou kabinu: po zápase na jedno, nebo rovnou domů?",
    "Hospodský vzkazuje, že má pro tým volný dlouhý stůl. Kluci už v duchu sedí.",
    "V kabině padl návrh na společný večer u piva. Čeká se, co řekneš ty.",
    "Někdo prý má svátek a chce to zapít s týmem. Pustíš je?",
    "Kluci se domluvili, že půjdou na pivo. Tebe se ptají ze slušnosti.",
  ],
  pratele: [
    "Vedlejší vesnice má volné hřiště a chuť si zahrát. Přátelák prověří formu, ale nohy taky.",
    "Sousedi volali, jestli si s nimi nezahrajete. Přátelsky, i když tam se přátelsky moc nehraje.",
    "Soused od vedle nabízí zápas a guláš po něm. Dobrá příprava, jen ať se nikdo nezraní.",
    "Přišla pozvánka na přátelák za humna. Hrálo by se bez bodů, zato před lidmi.",
  ],
  adhoc_brigada: [
    "U brankoviště je víc hlíny než trávy. Vezmou to kluci do rukou, nebo se zavolá firma?",
    "Správce ukazoval na díry v trávníku a dlouho vzdychal. Něco by se s tím mělo udělat.",
    "Trávník po posledních zápasech vypadá jak po výstavě tanků. Kdo ho dá dohromady?",
    "Hřiště potřebuje hrabat, sypat a zalévat. Buď se sejde tým, nebo přijede firma s fakturou.",
  ],
  stolni_fotbalek: [
    "Hospoda vytáhla stolní fotbálek a píše se pavouk. Zápisné je malé, prestiž velká.",
    "Turnaj ve fotbálku je za dveřmi a vaši útočníci tvrdí, že tam góly dávají. Přihlásit je?",
    "Kluci chtějí na turnaj ve stolním fotbálku. Kroutit se prý nesmí, ale všichni kroutí.",
    "U fotbálku v hospodě se hraje o věnec buřtů. Pojede tým, nebo má trénink?",
  ],
  sponzor_vecere: [
    "Hlavní sponzor zamluvil stůl a chce slyšet, jak se klubu daří. Účet platí on.",
    "Přišlo pozvání na večeři od sponzora. Bývá štědrý, hlavně po druhém chodu.",
    "Sponzor by se rád sešel osobně. Říkal, že u dobrého jídla se líp mluví o penězích.",
    "Volal hlavní sponzor, ať se zastavíte na večeři. Prý bez kravaty, ale s čísly.",
  ],
  obecni_slavnost: [
    "Na návsi se staví stánky a chybí silné ruce. Obec se obrátila na fotbalisty.",
    "Obec chystá slavnost a potřebuje někoho, kdo unese lavice a pivní sety. Ptají se vás.",
    "Starosta shání pořadatele na slavnost. Říkal, že fotbalisti aspoň vydrží stát.",
    "Bude slavnost, dechovka a guláš. Obec by ráda viděla fotbalisty i za stánkem, ne jen před ním.",
  ],
  exligovec: [
    "V okolí bydlí chlap, který kdysi kopal ligu. Nabídl, že si jednou vezme vaši partu na trénink.",
    "Ozval se bývalý ligista, prý mu chybí hřiště. Jeden trénink by s vámi rád odvedl.",
    "Bývalý profík viděl váš zápas a má pár připomínek. Přišel by je klukům ukázat.",
    "Chlap, co má doma na stěně ligový dres, nabízí trénink. Kluci by si to nenechali ujít.",
  ],
  narozeniny: [
    "Jeden z hráčů slaví kulatiny a sud už má objednaný. Zve celou kabinu.",
    "V kabině se vybírá na dárek a řeší se, jak moc se bude slavit. Kulatiny jsou jen jednou.",
    "Oslavenec pozval celý tým a slíbil řízky. Otázka je, jak to skončí.",
    "Přišla pozvánka na kulaté narozeniny spoluhráče. Kabina čeká, co na to ty.",
  ],
  vylet_zapas: [
    "Kluci by chtěli vidět ligu na vlastní oči. Autobus se dá sehnat, lístky taky.",
    "V kraji se hraje prvoligový zápas. Mohl by z toho být výlet celé kabiny.",
    "Někdo sehnal kontakt na lístky na ligu. Pojede tým, nebo se bude trénovat?",
    "Ligový zápas je pár desítek kilometrů daleko. Kabina už se dohaduje, kdo bude řídit.",
  ],
  kontrola_svaz: [
    "U brány stojí auto se svazovou nálepkou a chlap s deskami. Chce vidět hřiště i kabiny.",
    "Svaz poslal kontrolu a nikdo o ní nevěděl. Měří se lajny, zkouší sítě a kouká do sprch.",
    "Přijel komisař a první, co viděl, byla utržená síť. Teď si obchází celé hřiště.",
    "Kontrola ze svazu dorazila zrovna ve chvíli, kdy se sušily dresy na brance.",
  ],
};

export const ADHOC_VARIANTS_PRAGUE: Variants = {
  hospoda: [
    "Kabina se po zápase přesunula na Roháček. Čepují tam nový ležák a nikdo nespěchal.",
    "Po zápase to vzali kluci přes Roháček. Poslední tramvaj stihli jen dva.",
    "Na Roháčku měli pro tým dlouhý stůl. Večer pomohl náladě, nohám míň.",
    "Zápas se rozebíral na Roháčku až do zavíračky. Závěr zní, že za to mohl vítr.",
  ],
  pratelak: [
    "Kluci z Letné shání soupeře a hřiště už mají. Hrálo by se u nich.",
    "Parta z Letné vzkazuje, že se vás nebojí. Chtějí přátelák, co nejdřív.",
    "Na Letné mají volný termín a potřebují protivníka. Dobrá příprava, trochu to ale zabolí.",
    "Přišla výzva z Letné. Bez bodů, bez diváků, zato s výhledem na Prahu.",
  ],
  brigada: [
    "Po koncertu zůstaly na hřišti kelímky a jedna bota. Městská část zaplatí tomu, kdo uklidí.",
    "Hudba dohrála a trávník vypadá podle toho. Za úklid nabízí radnice odměnu.",
    "Na hřišti stálo pódium a po něm zbyl nepořádek. Kdo přiloží ruce, dostane zaplaceno.",
    "Koncert se povedl, hřiště méně. Městská část shání partu na úklid a něco za to dá.",
  ],
  sipky: [
    "V hospodě se házely šipky a tým měl u terče svůj stůl. Domů se šlo v dobré náladě.",
    "Šipkový turnaj zvedl kabinu ze židlí. Nejlíp házel brankář, aspoň to tvrdí.",
    "Hrálo se o sud a tleskalo se každé trojce. Kluci si večer užili.",
    "Turnaj v šipkách přilákal půlku kádru. Do terče se trefili skoro všichni.",
  ],
  grilovani: [
    "Sponzor rozdělal gril u Vltavy a pozval celou kabinu. Přidal i něco do kasy.",
    "Na náplavce voněly klobásy a platil sponzor. Náladě to prospělo a klubu taky.",
    "Sponzor vzal tým na náplavku. Fotilo se, jedlo se a na konci předal obálku.",
    "Grilovalo se u řeky, sponzor obracel maso osobně. Klub dostal i menší dar.",
  ],
  streetfood: [
    "V parku bude festival jídla a pořadatel má volné jedno místo. Klobásy a pivo by zvládl i váš tým.",
    "Na festival jídla se čeká plno lidí. Stánek by klubu vydělal, ale stojí se u něj celý den.",
    "Městská část pořádá festival jídla. Můžete prodávat, nebo jen ochutnávat.",
    "Pořadatel festivalu shání někoho, kdo udrží gril i frontu. Napadl ho fotbalový tým.",
  ],
  exligovec: [
    "V sousedství žije bývalý slávista a chybí mu vůně kabiny. Nabídl, že s kluky odtrénuje jednu lekci.",
    "Chlap, co kopal za Slavii, chodí kolem areálu se psem. Teď se zeptal, jestli nechcete pomoct s tréninkem.",
    "Bývalý hráč Slavie si všiml vašeho zápasu a ozval se. Sparťani v kabině o tom ještě nevědí.",
    "Ozval se bývalý slávista z vedlejší ulice. Jeden trénink by s vámi rád odvedl.",
  ],
  narozeniny: [
    "Jeden z hráčů slaví a na Žižkově má zamluvený celý bar. Kabina se těší víc než on.",
    "Oslava se chystá v baru na Žižkově, kde oslavence znají jménem. Zve celý tým.",
    "Přišla pozvánka na narozeniny do baru na Žižkově. Kabina čeká, co na to ty.",
    "Na Žižkově se bude slavit a spoluhráči už vybírají na dárek. Jak moc to pustíš?",
  ],
  vylet_zapas: [
    "Hraje se derby Sparta proti Slavii a kabina je rozdělená napůl. Na jednom se ale shodne: chce tam.",
    "Lístky na derby se dají sehnat, ale rychle mizí. Vezmeš tým na Spartu se Slavií?",
    "Pražské derby je tu a v kabině se už dva dny nemluví o ničem jiném. Půjdete všichni?",
    "Někdo má známého, co sežene lístky na derby. Půjde tým, nebo se bude trénovat?",
  ],
  kontrola_svaz: [
    "Pražský svaz poslal kontrolu a pán s metrem už stojí u brankové čáry.",
    "V areálu je komisař z pražského svazu. Zajímají ho lajny, sítě i lékárnička.",
    "Kontrola z pražského svazu přijela tramvají a neohlášeně. Hřiště si chce projít celé.",
    "Komisař ze svazu si fotí umělku u rohového praporku. Něco se mu tam nelíbí.",
  ],
};
