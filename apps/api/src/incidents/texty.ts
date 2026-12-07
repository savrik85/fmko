import type { Rng } from "../generators/rng";

/**
 * Šablony textů incidentů.
 *
 * Pravidla (feedback uživatele a reference_generovane_ceske_texty):
 * - nikdy dlouhá pomlčka;
 * - jméno hráče jen v 1. pádě jako podmět ({hrac});
 * - název věci nebo zařízení stojí samostatně za dvojtečkou ({vec}, {zarizeni}),
 *   protože názvy mají různý rod i číslo a nedá se s nimi shodovat sloveso.
 */
export const TEXTY = {
  vloupani_zvenku: [
    "V noci někdo vypáčil dveře skladu. Zmizelo vybavení: {vec}.",
    "Rozbité okýnko u skladu a prázdné regály. Chybí vybavení: {vec}.",
    "Někdo se v noci vloupal do skladu. Pryč je vybavení: {vec}.",
  ],
  vloupani_zevnitr: [
    "Ze skladu zmizelo vybavení: {vec}. Zámek je celý, někdo odemkl klíčem.",
    "Ráno chybělo ve skladu vybavení: {vec}. Po vloupání nejsou žádné stopy.",
    "Sklad byl zamčený, a přesto je pryč vybavení: {vec}.",
  ],
  vitrina: [
    "Z vitríny v klubovně zmizely poháry.",
    "Někdo vybral vitrínu s poháry, zůstaly jen prázdné poličky.",
    "Poháry z vitríny jsou pryč, v kronice zbyly jen fotky.",
  ],
  dodavka_pujcena: [
    "Klubová dodávka stála ráno jinde, s prázdnou nádrží a novou ťukou na blatníku.",
    "Někdo si přes noc půjčil klubovou dodávku. Vrátila se s rozbitým zrcátkem a blátem až po střechu.",
    "Dodávka se vrátila z nočního výletu a je na ní každý kilometr znát.",
  ],
  dodavka_ukradena: [
    "Od hřiště přes noc zmizela klubová dodávka.",
    "Klubová dodávka ráno nestála na svém místě. Zůstaly jen střepy z okénka.",
    "Někdo ukradl klubovou dodávku. Tam, kde stávala, je jen olejová skvrna.",
  ],
  kradez_kamery: [
    "Někdo v noci odmontoval a odnesl kamerové zabezpečení.",
    "Zabezpečení areálu je pryč, zloděj ho odnesl i s kabely.",
    "Kamerové zabezpečení zmizelo. Kdo ho sebral, už nikdo nenatočil.",
  ],
  oslava_v_kabine: [
    "Oslava výhry se z hospody přesunula do kabiny a skončila špatně. Rozbité: {zarizeni}.",
    "Po včerejší výhře to kluci v kabině přehnali. Rozbité: {zarizeni}.",
    "Noční pokračování oslavy v kabině klub něco stálo. Rozbité: {zarizeni}.",
  ],
  kopnute_dvere: [
    "{hrac} po vyloučení vykopl dveře kabiny. Rozbité: {zarizeni}.",
    "{hrac} si vztek z červené karty vybil na kabině. Rozbité: {zarizeni}.",
    "{hrac} po červené kartě mlátil do všeho, co bylo v kabině. Rozbité: {zarizeni}.",
  ],
  koleje_trakturek: [
    "Někdo se v noci projel na zahradním traktůrku po hřišti. Trávník má koleje.",
    "Přes hřiště vedou koleje od traktůrku. Kdo se vozil, se neví.",
    "Traktůrek stál ráno uprostřed hřiště a za ním rozrytý trávník.",
  ],
  pozar_grilu: [
    "Při grilování se to vymklo kontrole a oheň poničil vybavení: {vec}.",
    "Od grilu chytil přístřešek. Poškozené vybavení: {vec}.",
    "Oheň od grilu musel hasit až soused. Poškozené vybavení: {vec}.",
  ],
  pozar_grilu_stanek: [
    "Oheň přeskočil i na stánek. Rozbité: {zarizeni}.",
    "Plameny olízly i stánek. Rozbité: {zarizeni}.",
    "Shořela i část stánku. Rozbité: {zarizeni}.",
  ],
  svetlice: [
    "Po výhře někdo odpálil světlice přímo na hřišti. Trávník má spálené fleky.",
    "Oslava výhry skončila světlicemi na trávníku. Na hřišti jsou černé kruhy.",
    "Kdosi po zápase zapálil světlice na hřišti. Trávník to odnesl.",
  ],
  vandal_zarizeni: [
    "Vandalové v noci řádili v areálu. Rozbité: {zarizeni}.",
    "Někdo přes noc ničil areál. Rozbité: {zarizeni}.",
    "Ráno bylo v areálu co uklízet. Rozbité: {zarizeni}.",
  ],
  vandal_travnik: [
    "Někdo v noci dělal na hřišti hodiny autem. Trávník je rozrytý.",
    "Přes hřiště vedou stopy od auta, někdo si tu v noci zajezdil.",
    "Vandalové rozryli trávník, na hřišti jsou hluboké koleje.",
  ],
  kasa_obcerstveni: [
    "Po zápase někdo vybral kasu u občerstvení. Chybí {castka} Kč.",
    "Kasa od stánku je prázdná. Z včerejší tržby chybí {castka} Kč.",
    "Ráno se ukázalo, že kasa u stánku nesedí. Schází {castka} Kč.",
    "Z tržby za občerstvení zmizelo {castka} Kč. Kasa byla přes noc bez dozoru.",
  ],
  tombola: [
    "Výtěžek z tomboly je pryč. Chybí {castka} Kč.",
    "Krabice s penězi z tomboly zůstala přes noc v kase a ráno v ní chybí {castka} Kč.",
    "Z tomboly zmizelo {castka} Kč. Kasička byla otevřená a prázdná.",
    "Peníze z tomboly se ztratily. Nesedí {castka} Kč.",
  ],
  // "Ekonom" je gramaticky mužský rod (na rozdíl od "obsluha" o pár řádků níž), takže
  // stejný trik nejde udělat holým dosazením role místo jména: sloveso vázané na "ekonom"
  // v minulém čase by pořád bylo mužské. Řešení: "ekonom" je podmětem jen u sloves
  // v přítomném čase (ta se v češtině rodem neliší - "má", "stará se"), minulý čas nese
  // vždy jiné, rodově neutrální podstatné jméno (kasa, klub, účetnictví).
  zpronevera_ekonoma: [
    "Klubová kasa přišla o {castka} Kč, které má na starosti ekonom. Jmenuje se: {jmeno}.",
    "Účetnictví klubu nesedí o {castka} Kč, na starosti je má ekonom. Je to: {jmeno}.",
    "Z klubové kasy zmizelo {castka} Kč, o které se stará ekonom. Jmenuje se: {jmeno}.",
    "Klub přišel o {castka} Kč, které má v kase na starosti ekonom. Jmenuje se: {jmeno}.",
  ],
  kasa_obsluha: [
    "Obsluha si z kasy u občerstvení vzala {castka} Kč. Jmenuje se: {jmeno}.",
    "Obsluha stála celý zápas u kasy, a přesto z ní chybělo {castka} Kč. Je to: {jmeno}.",
    "Obsluha schovala z tržby u občerstvení {castka} Kč dřív, než ji odevzdala. Prozradila se: {jmeno}.",
    "Obsluha odložila stranou {castka} Kč z kasy u občerstvení. Jmenuje se: {jmeno}.",
  ],
  utek_s_penezi: [
    "{hrac} zmizel z klubu i s penězi. Chybí {castka} Kč.",
    "{hrac} nedorazil na trénink a z kasy zmizelo {castka} Kč.",
    "{hrac} je pryč, telefon nebere. Spolu s ním zmizelo i {castka} Kč z klubu.",
    "{hrac} sebral z kasy {castka} Kč a beze stopy zmizel.",
  ],
  sms_utek: [
    "Trenére, {hrac} je pryč a s ním i {castka} Kč z klubové kasy. Signály tu byly, jenom jsme je nechtěli vidět.",
    "Trenére, {hrac} zmizel i s penězi. Dluhy ho dohnaly, klub na to doplatil {castka} Kč.",
    "Trenére, {hrac} nezvedá telefon a chybí {castka} Kč. Tohle jsme měli čekat.",
    "Trenére, {hrac} utekl s {castka} Kč z klubu. Věděli jsme o dluzích i o hospodě, a stejně nás to zaskočilo.",
  ],
  alarm_vyplasil: [
    "V noci se v areálu rozječel alarm. Zloděj utekl a nic neodnesl.",
    "Alarm vyplašil někoho, kdo se v noci dobýval do areálu. Nic nechybí.",
    "Kamera zachytila stín, pak se spustil alarm. Nic nezmizelo.",
  ],
  stopa_kamera_hrac: [
    "Kustod prošel záznam z kamery. {hrac} je na něm {misto} jasně vidět.",
    "Kamera to natočila {misto}. Na záznamu je jasně poznat hráč: {hrac}.",
    "Záznam z kamery nenechává pochybnosti. {hrac} se {misto} ani neschovával.",
  ],
  stopa_kamera_postava: [
    "Kamera zachytila {misto} postavu v kapuci. Obličej vidět není.",
    "Na záznamu z kamery je {misto} jen shrbená postava. Kdo to je, se poznat nedá.",
    "Kamera nahrála {misto} pohyb, ale obličej zůstal ve stínu.",
  ],
  stopa_kamera_cizi: [
    "Kamera zachytila {misto} neznámého muže v kapuci. Z kádru ho nikdo nepoznal.",
    "Na záznamu z kamery je {misto} cizí chlap s kuklou na hlavě.",
    "Kamera nahrála {misto} dva cizí muže. Obličeje měli zakryté.",
  ],
  stopa_kamera_nefunkcni: [
    "Kamera ten den nenahrávala, zabezpečení je sešlé (stav {stav} %).",
    "Záznam z kamery je prázdný. Zabezpečení je v bídném stavu ({stav} %).",
    "Kamera se v noci vypnula. Při stavu {stav} % se není čemu divit.",
  ],
  stopa_spravce_hrac: [
    "Správce hřiště viděl večer {misto} hráče, který tam neměl co dělat: {hrac}.",
    "Správce hřiště říká, že se {misto} pozdě večer motal hráč: {hrac}.",
    "Správce hřiště zamykal a {misto} potkal hráče, který spěchal pryč: {hrac}.",
  ],
  stopa_spravce_cizi: [
    "Správce hřiště viděl večer {misto} cizí auto s okresní značkou.",
    "Správce hřiště si všiml cizího auta, které stálo {misto} se zhasnutými světly.",
    "Správce hřiště zahlédl večer {misto} dva cizí chlapy. U nás je nikdy neviděl.",
  ],
  stopa_soused_hraci: [
    "Soused viděl v noci u hřiště někoho z klubu. Byl to jeden z nich: {jmena}.",
    "Sousedka v noci zahlédla u hřiště někoho z kádru. Tipuje jednoho z nich: {jmena}.",
    "Soused venčil psa a u hřiště potkal někoho z klubu. Mohl to být jeden z nich: {jmena}.",
  ],
  stopa_soused_cizi: [
    "Soused slyšel v noci u hřiště cizí auto bez rozsvícených světel.",
    "Sousedka viděla v noci u areálu dva cizí chlapy s baterkou.",
    "Sousedův pes v noci štěkal na cizího člověka u plotu.",
  ],
  stopa_svedek: [
    "{svedek} šel z hospody kolem hřiště a {misto} viděl hráče: {hrac}.",
    "{svedek} cestou z hospody zahlédl {misto} hráče: {hrac}.",
    "{svedek} viděl v noci {misto} známou postavu. Byl to {hrac}.",
  ],
  stopa_kamarad: [
    "{svedek} ví, kdo to udělal: {hrac}. Jsou kamarádi, tak to dlouho tajil.",
    "{svedek} přiznal, že mu to kamarád sám řekl. Udělal to {hrac}.",
    "{svedek} to ví z první ruky. Udělal to jeho kamarád {hrac}.",
  ],
  stopa_rival: [
    "{svedek} rád prozradil, kdo to byl: {hrac}.",
    "{svedek} viděl, kdo to udělal, a krýt ho nebude: {hrac}.",
    "{svedek} ukázal prstem na hráče, se kterým se nemusí: {hrac}.",
  ],
  stopa_svedek_cizi: [
    "{svedek} šel z hospody kolem hřiště a {misto} viděl cizí auto bez rozsvícených světel.",
    "{svedek} cestou z hospody zahlédl {misto} dva cizí chlapy. Nikoho z nich nepoznal.",
    "{svedek} šel tu noc z hospody kolem areálu a {misto} slyšel cizí hlasy. Z klubu to nebyl nikdo.",
  ],
  stopa_svedek_cizi_stanek: [
    "{svedek} si všiml, že se u stánku motal cizí chlap, kterého v obci nikdo nezná.",
    "{svedek} viděl u stánku neznámého člověka, jak se točil kolem pokladny.",
    "{svedek} si u stánku všiml cizího chlapa, který pak rychle zmizel.",
  ],
  stopa_oslava_svedek: [
    "{svedek} byl na oslavě taky a ví, kdo to rozbil: {hrac}.",
    "{svedek} u toho v kabině byl. Rozbil to hráč: {hrac}.",
    "{svedek} viděl, kdo to v kabině rozmlátil: {hrac}.",
  ],
  znalost_obvineny: [
    "Trenér tě obvinil: {nazev}. Tvrdíš, že jsi to nebyl.",
  ],
  obvineni_priznani: [
    "Trenére, máte pravdu. Byl jsem to já a stydím se za to.",
    "No jo, byl jsem to já. Nevím, co mě to popadlo.",
    "Omlouvám se, trenére. Udělal jsem to já.",
  ],
  obvineni_usvedcen: [
    "Myslete si, co chcete, trenére. Nic vám k tomu neřeknu.",
    "Na tohle vám nemám co říct.",
    "Dělejte si, co uznáte za vhodné.",
  ],
  obvineni_zapira: [
    "Já? S tím nemám nic společného, trenére.",
    "To myslíte vážně? Já nic neudělal.",
    "Tohle jsem nebyl já. Hledejte jinde.",
  ],
  stopa_priznani: [
    "{hrac} se trenérovi přiznal.",
    "{hrac} po obvinění všechno přiznal.",
    "{hrac} přiznal, že to byl on.",
  ],
  stopa_usvedcen: [
    "{hrac} zapíral, ale proti stopám neměl šanci.",
    "{hrac} se vykrucoval, jenže stopy mluví jasně.",
    "{hrac} nechtěl nic přiznat, stopy ho ale usvědčily.",
  ],
  policie_prijato: [
    "Přijali jsme oznámení: {nazev}. O výsledku šetření vám dáme vědět do týdne.",
    "Oznámení je zapsané: {nazev}. Do týdne se ozveme s výsledkem.",
    "Případ jsme převzali: {nazev}. Výsledek šetření oznámíme do týdne.",
  ],
  policie_udani: [
    "Převzali jsme oznámení na hráče: {hrac}. Věc předáme soudu.",
    "Oznámení na hráče je zapsané: {hrac}. Rozhodne soud.",
    "Případ jsme převzali, podezřelý je hráč: {hrac}. Věc půjde k soudu.",
  ],
  policie_neuspech: [
    "Šetření jsme odložili: {nazev}. Pachatele se zjistit nepodařilo.",
    "Bohužel nic: {nazev}. Pachatele jsme nenašli, případ vracíme.",
    "Šetření skončilo bez výsledku: {nazev}. Kdyby se něco objevilo, dejte vědět.",
  ],
  policie_podminka: [
    "Soud rozhodl, podmínku dostal hráč: {hrac}.",
    "Rozsudek padl. Podmínku dostal hráč: {hrac}.",
    "Soud to uzavřel podmínkou pro hráče: {hrac}.",
  ],
  policie_hrac: [
    "Šetření je uzavřené. Pachatel je z vašeho kádru: {hrac}.",
    "Máme pachatele a je z vašeho týmu: {hrac}.",
    "Stopy vedly do vaší kabiny. Udělal to hráč: {hrac}.",
  ],
  policie_nehoda: [
    "Šetření je uzavřené: {nazev}. Byla to nehoda, nikdo to neudělal schválně.",
    "Případ uzavíráme jako nehodu: {nazev}. Pachatele nehledáme.",
    "Nešlo o trestný čin: {nazev}. Byla to nešťastná náhoda.",
  ],
  policie_vraceno: [
    "Pachatele jsme dopadli. Věci jsou zpátky v klubu: {vec}.",
    "Zloděje máme. Vrácené vybavení: {vec}.",
    "Dopadli jsme ho a věci jsou zpátky: {vec}.",
  ],
  policie_lepsi: [
    "Pachatele jsme dopadli. Věci jsou na služebně, ale klub už má lepší: {vec}.",
    "Zloděje máme, jenže klub už má stejné nebo lepší vybavení: {vec}.",
    "Věci se našly, klub je ale mezitím nahradil: {vec}.",
  ],
  policie_nahrada: [
    "Pachatele jsme dopadli. Soud mu nařídil uhradit škodu, klub dostane {castka} Kč.",
    "Dopadený pachatel zaplatí klubu náhradu škody: {castka} Kč.",
    "Viník uhradí část škody, na účet klubu přijde {castka} Kč.",
  ],
  policie_hotovost: [
    "Pachatele jsme dopadli. Z ukradené hotovosti se klubu vrátí {castka} Kč.",
    "Zloděje máme. Zbylo mu u sebe {castka} Kč, ty se klubu vrátí.",
    "Dopadli jsme ho, z peněz se podařilo zajistit {castka} Kč.",
  ],
  policie_dopaden: [
    "Pachatele jsme dopadli: {nazev}.",
    "Případ je vyřešený, pachatele máme: {nazev}.",
    "Šetření skončilo úspěšně: {nazev}.",
  ],
  stopa_policie_hrac: [
    "Policie zjistila, kdo za tím stojí: {hrac}.",
    "Policejní šetření ukázalo na hráče z kádru: {hrac}.",
    "Policie má jasno. Udělal to hráč: {hrac}.",
  ],
  absence_vyslech: [
    "Trenére, mám předvolání na výslech na policii, nemůžu přijít.",
    "Musím na policii k výslechu, dneska to nestihnu.",
    "Mám výslech kvůli tomu průšvihu, nepřijdu.",
  ],
  absence_soud: [
    "Mám soud, nemůžu hrát.",
    "Dneska stojím před soudem, fotbal nepůjde.",
    "Musím k soudu, omlouvám se.",
  ],
  absence_vyrazen: [
    "Vím, že jsem vyřazenej. Nepřijdu.",
    "Jsem za trest mimo, dneska nehraju.",
    "Chápu, že mě nechcete. Tentokrát nehraju.",
  ],
  lhuta_kradez: [
    "Uzavřeno bez výsledku: {nazev}. Kdo za tím stál, se nezjistilo.",
  ],
  lhuta_poskozeni: [
    "Uzavřeno bez výsledku: {nazev}. Škoda zůstává na klubu.",
  ],
  lhuta_znamy: [
    "Uzavřeno: {nazev}. Trenér to nechal být.",
  ],
  znalost_svedek: [
    "Tu noc jsi šel z hospody kolem hřiště a {misto} jsi viděl hráče: {hrac}.",
    "Cestou z hospody jsi tu noc {misto} zahlédl hráče: {hrac}.",
    "Tu noc jsi {misto} potkal hráče, který tam neměl co dělat: {hrac}.",
  ],
  znalost_kamarad: [
    "Víš, že to udělal tvůj kamarád: {hrac}.",
    "Víš, kdo to udělal. Byl to tvůj kamarád: {hrac}.",
    "Je ti jasné, že za tím stojí tvůj kamarád: {hrac}.",
  ],
  znalost_rival: [
    "Tušíš, že to udělal hráč, se kterým se nemusíš: {hrac}.",
    "Jsi si skoro jistý, že za tím stojí hráč, kterého nemusíš: {hrac}.",
    "Máš podezření na hráče, se kterým se nesnášíš: {hrac}. Ten večer se divně vytrácel.",
  ],
  znalost_svedek_cizi: [
    "Tu noc jsi šel z hospody kolem hřiště a {misto} jsi viděl cizí auto bez rozsvícených světel. Kdo v něm seděl, nevíš.",
    "Cestou z hospody jsi tu noc {misto} zahlédl dva cizí chlapy. Nikoho z nich jsi nepoznal, z klubu to nebyl nikdo.",
    "Tu noc jsi šel z hospody kolem areálu a {misto} jsi slyšel cizí hlasy. Z klubu to nebyl nikdo.",
  ],
  znalost_svedek_cizi_stanek: [
    "U stánku se ten den motal cizí chlap, kterého v obci nikdo nezná. Všiml sis ho.",
    "Viděl jsi u stánku neznámého člověka, jak se točil kolem pokladny. Z klubu to nebyl nikdo.",
    "U stánku sis všiml cizího chlapa, který pak rychle zmizel. Nikdo ho tu nezná.",
  ],
  znalost_oslava_svedek: [
    "Byl jsi u toho v kabině, když to rozbil hráč: {hrac}.",
    "Na oslavě v kabině jsi viděl, kdo to rozmlátil: {hrac}.",
    "Pařil jsi v kabině taky a víš, kdo to rozbil: {hrac}.",
  ],
  sms_kabina_priznani: [
    "Trenére, nechtěl jsem to psát před klukama do kabiny. To jsem byl já. Mrzí mě to.",
    "Trenére, k tomu, co jste psal do kabiny: byl jsem to já. Před všema jsem to říct nechtěl.",
    "Trenére, píšu radši vám než do kabiny. Udělal jsem to já a stydím se za to.",
  ],
  sms_kabina_svedek: [
    "Trenére, do kabiny jsem to psát nechtěl. Ale vím, kdo to byl. Byl to {hrac}. Ode mě to nemáte.",
    "Trenére, k tomu, co jste psal do kabiny: viděl jsem to. Byl to {hrac}. Před klukama to říkat nebudu.",
    "Trenére, jen mezi námi. Udělal to {hrac}. Do kabiny jsem to psát nechtěl.",
  ],
  sms_kabina_svedek_cizi: [
    "Trenére, k tomu, co jste psal do kabiny: tu noc jsem šel z hospody kolem hřiště a {misto} jsem viděl cizí auto. Od nás to nebyl nikdo.",
    "Trenére, do kabiny jsem to psát nechtěl. Cestou z hospody jsem {misto} zahlédl dva cizí chlapy. Z klubu to nebyl nikdo, to vím jistě.",
    "Trenére, jen abyste věděl: tu noc jsem {misto} slyšel cizí hlasy. Kluci od nás to nebyli. Zkuste policii.",
  ],
  sms_kabina_svedek_cizi_stanek: [
    "Trenére, k tomu, co jste psal do kabiny: u stánku se motal cizí chlap, kterého tu nikdo nezná. Od nás to nebyl nikdo.",
    "Trenére, viděl jsem u stánku neznámého člověka, jak se točil kolem pokladny. Kluci od nás to nebyli.",
    "Trenére, jen abyste věděl: u stánku byl cizí chlap a pak rychle zmizel. Zkuste to dát policii.",
  ],
  znalost_pachatel: [
    "Tohle jsi udělal ty: {nazev}.",
  ],
  stopa_priznani_vyslech: [
    "{hrac} se trenérovi přiznal v rozhovoru.",
    "{hrac} to trenérovi v SMS sám přiznal.",
    "{hrac} se při rozhovoru s trenérem ke všemu přiznal.",
  ],
  krivda_obvineny: [
    "Trenére, pořád mi leží v hlavě to obvinění: {nazev}. Já to nebyl.",
    "Ještě k tomu obvinění, trenére: {nazev}. Mrzí mě, že si to o mně myslíte.",
    "Trenére, kvůli tomu obvinění jsem v noci nespal: {nazev}. Fakt jsem to nebyl já.",
  ],
  bazar_poznano: [
    "V bazaru je vybavení, které vypadá jako naše: {vec}. Dá se koupit zpátky.",
    "Na inzerátu v bazaru jsou věci, které vypadají jako ty naše ukradené: {vec}.",
    "Někdo v bazaru prodává vybavení, které se podobá našemu: {vec}. Stojí za to se podívat.",
  ],
  stopa_bazar: [
    "V bazaru se objevilo vybavení, které vypadá jako naše: {vec}.",
    "Na soukromém inzerátu v bazaru jsou věci, které vypadají jako naše: {vec}.",
    "Kradené věci se nejspíš objevily v bazaru: {vec}.",
  ],
  bazar_vraceno: [
    "Věci jsou zpátky v klubu: {vec}.",
    "Koupili jsme zpátky, co nám ukradli: {vec}.",
    "Vybavení z bazaru je zase naše: {vec}.",
  ],
  bazar_koupil_jiny: [
    "Vybavení z bazaru, které vypadalo jako naše, koupil klub: {klub}.",
    "Věci, které vypadaly jako naše, si z bazaru odvezl klub: {klub}.",
    "Inzerát s věcmi podobnými našim už je pryč, koupil je klub: {klub}.",
  ],
  policie_bazar: [
    "Inzerát jsme zajistili a přidali k šetření: {vec}.",
    "Zboží z bazaru je zajištěné a patří k probíhajícímu šetření: {vec}.",
    "Inzerát je stažený, věci prověříme v rámci šetření: {vec}.",
  ],
  hospoda_drby: [
    "{svedek} po třetím pivu vykládal, co ví o průšvihu v klubu. Pak si objednal ještě jedno.",
    "{svedek} se u výčepu rozpovídal o tom, co se v klubu stalo. Hospodský poslouchal pozorně.",
    "{svedek} po pár pivech pustil pusu na špacír a řekl víc, než chtěl.",
    "{svedek} u stolu vykládal, že ví, kdo za tím průšvihem v klubu stojí.",
    "{svedek} to v hospodě nevydržel a řekl nahlas, co ví.",
  ],
  stopa_hospoda_videl: [
    "{svedek} v hospodě po třetím pivu vykládal, že ten večer viděl {misto} hráče: {hrac}.",
    "{svedek} u výčepu povídal, že tu noc {misto} zahlédl hráče: {hrac}.",
    "{svedek} se v hospodě prořekl, že ten večer {misto} potkal hráče: {hrac}.",
  ],
  stopa_hospoda_tusi: [
    "{svedek} v hospodě po pár pivech prořekl, že za tím podle něj stojí hráč: {hrac}.",
    "{svedek} u výčepu vykládal, že ví, kdo to udělal. Jmenoval hráče: {hrac}.",
    "{svedek} se v hospodě nechal slyšet, že to má na svědomí hráč: {hrac}.",
  ],
  hospoda_nabizi: [
    "Nějaký chlap nabízel u výčepu levně vybavení: {vec}. Nikdo ho neznal.",
    "Cizí chlap obcházel stoly a nabízel vybavení za pár stovek: {vec}.",
    "U pultu se objevil neznámý chlap s taškou a nabízel vybavení: {vec}.",
    "Někdo cizí zkoušel v hospodě prodat vybavení: {vec}. Hospodský ho vyprovodil.",
    "Neznámý chlap nabízel po hospodě vybavení, prý levně a bez otázek: {vec}.",
  ],
  stopa_hospoda_nabizi_poznane: [
    "V hospodě nabízel cizí chlap vybavení, které vypadá jako naše: {vec}.",
    "Hospodský viděl cizího chlapa, jak nabízí vybavení podobné našemu: {vec}.",
    "Po hospodě chodil neznámý chlap s vybavením, které hodně připomíná naše: {vec}.",
  ],
  stopa_hospoda_nabizi: [
    "V hospodě nabízel cizí chlap levně vybavení: {vec}. Jestli je naše, se poznat nedá.",
    "Hospodský viděl cizího chlapa, jak nabízí vybavení: {vec}. Poznat se nedá, jestli je naše.",
    "Po hospodě chodil neznámý chlap a prodával vybavení: {vec}. Žádné poznávací znamení.",
  ],
  hospoda_stezuje: [
    "{hrac} si u piva stěžoval, že ho trenér obvinil. Kamarádi u stolu přikyvovali.",
    "{hrac} celý večer vykládal, jak ho trenér podezíral. Kamarádi mu dali za pravdu.",
    "{hrac} se u stolu rozčiloval kvůli obvinění od trenéra. Kamarádi to vzali za své.",
    "{hrac} si postěžoval kamarádům, že ho trenér obvinil, a oni se ho zastali.",
    "{hrac} nemohl přenést přes srdce, že ho trenér obvinil. Kamarádi u stolu se přidali.",
  ],
  hospoda_rvacka: [
    "{rival} vyčetl u stolu krádež a {zlodej} se neudržel. Hospodský je rozdělil koštětem.",
    "{rival} řekl nahlas, že se zloději nepije. {zlodej} po něm skočil a letěly židle.",
    "{zlodej} nesnesl poznámky o krádeži a {rival} dostal ránu. Skončilo to rvačkou před hospodou.",
    "{rival} a {zlodej} se chytli kvůli krádeži v klubu. Hospodský je musel roztrhnout.",
    "{rival} si neodpustil narážku na krádež. {zlodej} vstal od stolu a bylo zle.",
  ],
  hospoda_cela: [
    "Celá hospoda probírala průšvih v klubu: {nazev}.",
    "U každého stolu se mluvilo o jediném: {nazev}.",
    "V hospodě se nemluvilo o ničem jiném než o průšvihu v klubu: {nazev}.",
    "Hospodský celý večer poslouchal jen jednu historku: {nazev}.",
    "Štamgasti rozebírali, co se stalo v klubu: {nazev}.",
  ],
  hospoda_chlubi_zbozi: [
    "Po šestém pivu se {hrac} pochlubil, že za to vybavení dostal pěkné peníze: {vec}.",
    "{hrac} se u výčepu vytahoval, jak snadno přišel k penězům. Mluvil o vybavení: {vec}.",
    "{hrac} v opilosti vykládal, že si ze skladu vzal, co chtěl, a prodal to: {vec}.",
    "Po pár pivech {hrac} vyprávěl, komu prodal vybavení z klubu: {vec}.",
    "{hrac} platil rundu z peněz, o kterých tvrdil, že je dostal za vybavení: {vec}.",
  ],
  hospoda_sekera: [
    "{hrac} má u hospodského dluh a na sekeru už nedostane.",
    "{hrac} chtěl psát na sekeru, hospodský zavrtěl hlavou.",
    "{hrac} platil až po domluvě, sekeru už mu hospodský nedá.",
    "U výčepu bylo dusno, {hrac} má u hospodského dluh.",
    "{hrac} si objednal a hospodský mu připomněl, co dluží.",
  ],
  hospoda_rundy: [
    "{hrac} zaplatil rundu celé hospodě a nikdo nevěděl, odkud na to vzal.",
    "{hrac} objednal kolečko pro celý stůl, přestože v klubu ještě nedávno chyběly peníze.",
    "{hrac} rozdával peníze jako by nic a štamgasti si to dali dohromady.",
    "{hrac} platil rundu bez mrknutí oka a v hospodě se o tom hned mluvilo.",
    "{hrac} koupil celé hospodě pivo a lidé u výčepu si vyměnili pohledy.",
  ],
  hospoda_chlubi: [
    "Po šestém pivu se {hrac} pochlubil, že to byl on: {nazev}.",
    "{hrac} u výčepu vykládal, že ten průšvih v klubu má na svědomí on: {nazev}.",
    "{hrac} se v opilosti vytahoval, jak to celé provedl: {nazev}.",
    "Po pár pivech {hrac} vyprávěl celé hospodě, jak to bylo: {nazev}.",
    "{hrac} se u stolu smál, že na něj nikdo nepřišel: {nazev}.",
  ],
  stopa_hospoda_chlubi: [
    "{hrac} se v hospodě opilý pochlubil, že to byl on.",
    "{hrac} to v hospodě sám vykecal před celým lokálem.",
    "{hrac} se u výčepu vytahoval, že to udělal on.",
  ],
  ohlaseni_vloupani_sklad: [
    "{hrac} u výčepu vykládal, že si ze skladu něco odnese, stejně to tam jen leží.",
    "{hrac} po pár pivech tvrdil, že klíč od skladu má a klub si ani nevšimne, když něco zmizí.",
    "{hrac} u stolu prohlásil, že si ze skladu vezme, co mu klub dluží.",
    "{hrac} se chlubil, že sklad otevře kdykoli a vezme si, co bude chtít.",
    "{hrac} vykládal, že ve skladu se válí věci, které by doma využil líp.",
  ],
  ohlaseni_vitrina: [
    "{hrac} po pár pivech tvrdil, že poháry z vitríny by doma vypadaly líp.",
    "{hrac} u výčepu vykládal, že si z vitríny jeden pohár odnese na památku.",
    "{hrac} prohlásil, že ty poháry ve vitríně stejně nikdo nečistí, tak si je vezme.",
    "{hrac} se u stolu smál, že vitrínu v klubovně otevře i vidličkou.",
    "{hrac} vykládal, že za poháry z vitríny by v bazaru dostal pěkné peníze.",
  ],
  ohlaseni_dodavka_pujcena: [
    "{hrac} se u pultu chlubil, že si klubovou dodávku půjčí na víkend, klíče ví kde jsou.",
    "{hrac} vykládal, že klubovou dodávkou pojede stěhovat švagra, nikdo se ptát nebude.",
    "{hrac} u stolu prohlásil, že si v noci vezme dodávku a projede se.",
    "{hrac} tvrdil, že dodávka stejně celý týden stojí, tak si ji půjčí.",
    "{hrac} po pár pivech sliboval kamarádům odvoz klubovou dodávkou.",
  ],
  ohlaseni_koleje_trakturek: [
    "{hrac} vykládal, že si v noci projede hřiště traktůrkem, ať je aspoň sranda.",
    "{hrac} u výčepu tvrdil, že s traktůrkem udělá na hřišti kolečka.",
    "{hrac} po pár pivech sázel, že traktůrkem objede hřiště rychleji než brankář.",
    "{hrac} prohlásil, že traktůrek nastartuje i bez klíče a hřiště projede.",
    "{hrac} se u stolu smál, že hřiště by chtělo pár pořádných kolejí.",
  ],
  ohlaseni_kopnute_dvere: [
    "{hrac} u stolu hulákal, že trenérovi rozmlátí kabinu, když ho má za zloděje.",
    "{hrac} po pár pivech křičel, že dveře od kabiny zítra vykopne.",
    "{hrac} vykládal, že za to obvinění si trenér kabinu spraví sám.",
    "{hrac} u výčepu bouchal pěstí do stolu, že kabinu rozmlátí na třísky.",
    "{hrac} prohlásil, že kvůli obvinění nechá v kabině pořádnou spoušť.",
  ],
  sms_ohlaseni_kamarad: [
    "Trenére, radši ať to víte. Včera to v hospodě padlo nahlas.",
    "Trenére, nechci práskat, ale tohle byste měl vědět.",
    "Trenére, v hospodě jsem slyšel řeči, které se mi nelíbí.",
  ],
  sms_ohlaseni_hospodsky: [
    "Pane trenére, u výčepu jsem slyšel řeči, které byste měl znát.",
    "Pane trenére, tohle se u mě v hospodě říkalo nahlas.",
    "Pane trenére, jeden z vašich u pultu vykládal nepěkné věci.",
  ],
  znalost_hrozi: [
    "V hospodě jsi opilý vykládal, že provedeš tohle: {nazev}.",
  ],
  hrozi_splnil: [
    "{hrac} v hospodě nekecal, co vykládal, to udělal.",
    "{hrac} to v hospodě ohlásil a slovo dodržel.",
    "Řeči z hospody se naplnily, {hrac} to opravdu udělal.",
  ],
  hrozi_nestalo_se: [
    "{hrac} v hospodě vykládal, že provede průšvih, ale nic z toho nebylo.",
    "{hrac} to v hospodě přehnal s řečmi, ale nakonec nic neudělal.",
    "{hrac} v hospodě kecal, ale vystřízlivěl a nic se nestalo.",
  ],
  stopa_hospoda_ohlasil: [
    "{hrac} to předem ohlásil v hospodě.",
    "{hrac} to den předem vykládal v hospodě.",
    "{hrac} se tím v hospodě chlubil ještě předtím, než to udělal.",
  ],
  znalost_drb: [
    "V hospodě jsi slyšel drb, klub {klub} má průšvih: {nazev}.",
  ],
  situace_dluhy: [
    "{hrac} se dostal do dluhů. V kabině se říká, že mu volají z inkasa.",
    "{hrac} má doma dluhy a shání peníze, kde se dá.",
    "{hrac} dluží a začal brát brigády, kdy se dá.",
  ],
  situace_prisel_o_praci: [
    "{hrac} přišel o práci. Zatím to bere s humorem, ale je to znát.",
    "{hrac} dostal v práci výpověď.",
    "{hrac} je od tohoto týdne bez práce.",
  ],
  situace_rozvod: [
    "{hrac} se rozvádí a spí zatím v kabině.",
    "{hrac} se rozešel se ženou a stěhuje se.",
    "{hrac} si prochází rozvodem.",
  ],
  situace_zabaveny_ridicak: [
    "{hrac} přišel o řidičák.",
    "{hrac} má zabavený řidičák a na zápasy se bude vozit s někým.",
    "{hrac} nemá řidičák, na venkovní zápasy se bude vozit.",
  ],
  situace_svatba_spoluhrace: [
    "{hrac} se bude ženit a zve celou kabinu.",
    "{hrac} se žení. Kluci už vybírají oblek.",
    "{hrac} bude mít svatbu, kabina se těší.",
  ],
  situace_narozeni_ditete: [
    "{hrac} čeká narození dítěte.",
    "{hrac} bude tátou, termín je za pár dní.",
    "{hrac} se chystá do porodnice.",
  ],
  situace_nemocny_rodic: [
    "{hrac} má nemocného rodiče a jezdí do nemocnice.",
    "{hrac} se stará o nemocného rodiče.",
    "{hrac} tráví dny v nemocnici u rodiče.",
  ],
  sms_situace_dluhy: [
    "Trenére, dostal jsem se do problémů s penězi. Šlo by zálohu na výplatu? Vrátím to.",
    "Trenére, nerad o to prosím, ale potřeboval bych zálohu. Mám dluhy až nad hlavu.",
    "Trenére, můžu poprosit o zálohu? Doma je to teď s penězi zlé.",
    "Trenére, stydím se o to psát, ale nešla by záloha? Splátky mě dusí.",
    "Trenére, mám průšvih s penězi. Kdyby šlo něco dopředu z výplaty, hodně by mi to pomohlo.",
    "Trenére, potřeboval bych pomoct. Šla by záloha na mzdu? Vrátím to, slibuju.",
    "Trenére, volají mi z inkasa. Kdyby mi klub dal zálohu, hodně by mi pomohl.",
    "Trenére, nerad otravuju, ale jsem na suchu. Malá záloha by mě zachránila.",
  ],
  sms_situace_prisel_o_praci: [
    "Trenére, přišel jsem o práci. Trénovat budu chodit, aspoň mě to nebude žrát.",
    "Trenére, vyhodili mě z práce. Zatím to nějak zvládám.",
    "Trenére, jsem bez práce. Kdybyste o něčem věděli, dejte vědět.",
    "Trenére, v práci mě propustili. Aspoň budu mít víc času na trénink.",
    "Trenére, skončil jsem v práci. Kdybyste slyšel o nějaké brigádě, ozvěte se.",
    "Trenére, firma mě nechala jít. Hledám něco nového, fotbal ale nevynechám.",
    "Trenére, v práci jsem skončil, a ne v dobrým. Snad se brzo něco najde.",
    "Trenére, dostal jsem výpověď. Je to blbý, ale nějak to dám.",
  ],
  sms_situace_rozvod: [
    "Trenére, rozvádím se. Spím teď na kabině, snad to nevadí.",
    "Trenére, doma je konec. Fotbal je jediné, co mi zbylo.",
    "Trenére, rozcházíme se se ženou. Bude to chvíli divoké.",
    "Trenére, se ženou je konec. Teď potřebuju hlavně fotbal a kluky.",
    "Trenére, doma to definitivně prasklo. Na trénink chodit budu, aspoň přijdu na jiný myšlenky.",
    "Trenére, rozcházíme se. Hlavu mám jinde, ale snažit se budu.",
    "Trenére, žena mě vyhodila. Pár dní budu přespávat, kde se dá.",
    "Trenére, rozvádím se. Kdybych byl na tréninku mimo, tak proto.",
  ],
  sms_situace_zabaveny_ridicak: [
    "Trenére, vzali mi řidičák. Na venkovní zápasy mě bude muset někdo vzít.",
    "Trenére, přišel jsem o papíry. Doma zvládnu všechno, venku to bude horší.",
    "Trenére, jsem bez řidičáku. Domluvím se s klukama na odvoz.",
    "Trenére, přišel jsem o řidičák. Na venkovní zápasy budu potřebovat svézt.",
    "Trenére, policajti mi sebrali papíry. Na zápasy se budu muset s někým domluvit.",
    "Trenére, jsem pěšák, vzali mi řidičák. Snad mě někdo vezme.",
    "Trenére, bez řidičáku to bude složitý. Ven mě někdo musí vozit.",
    "Trenére, řidičák je pryč. Domluvím se s klukama, ať mě berou s sebou.",
  ],
  sms_situace_svatba_spoluhrace: [
    "Trenére, budu se ženit! Zvu vás na svatbu, kluci jsou pozvaní taky.",
    "Trenére, je to tady, žením se. Budu rád, když přijdete.",
    "Trenére, chystám svatbu a počítám s vámi i s klukama.",
    "Trenére, beru si ji! Svatba bude a vy na ní nesmíte chybět.",
    "Trenére, žením se. Kluci už o tom ví, vy jste další na řadě.",
    "Trenére, bude svatba! Rád bych vás tam viděl, i s celou kabinou.",
    "Trenére, řekla mi ano. Svatbu chystáme a vás zvu taky.",
    "Trenére, budu se ženit a kabinu chci mít celou u sebe. Přijďte taky.",
  ],
  sms_situace_narozeni_ditete: [
    "Trenére, jedeme do porodnice. Dám vědět, jak to dopadlo.",
    "Trenére, rodíme. Pár dní se neozvu.",
    "Trenére, bude to každou chvíli. Omlouvám se dopředu.",
    "Trenére, žena rodí, jedu s ní. Ozvu se, jak to dopadne.",
    "Trenére, začalo to, jedeme do porodnice. Držte palce.",
    "Trenére, už je to tady, rodíme. Pár dní budu mimo.",
    "Trenére, praskla voda, letím do porodnice. Dám vědět.",
    "Trenére, za chvíli budu tátou, jedeme. Omlouvám se, pár dní mě neuvidíte.",
  ],
  sms_situace_nemocny_rodic: [
    "Trenére, mám nemocného tátu, jezdím do nemocnice. Pár dní vynechám.",
    "Trenére, máma je v nemocnici. Musím být u ní.",
    "Trenére, rodič mi skončil v nemocnici. Ozvu se, až to půjde.",
    "Trenére, tátu odvezla záchranka. Musím za ním do nemocnice.",
    "Trenére, máma skončila v nemocnici. Pár dní budu jezdit za ní.",
    "Trenére, rodič je v nemocnici a já se o všechno starám. Na tréninky to teď nevidím.",
    "Trenére, táta je na tom špatně, jezdím za ním do nemocnice. Ozvu se.",
    "Trenére, mámu hospitalizovali. Teď musím být u ní, omlouvám se.",
  ],
  znalost_situace: [
    "Tohle se teď děje tobě: {nazev}.",
  ],
  zaloha_pujcena: [
    "Díky, trenére. Vrátím to do koruny.",
    "Trenére, díky. Tohle mi hodně pomohlo.",
    "Díky moc. Budu to splácet ze mzdy, jak jsme se domluvili.",
    "Díky, trenére. Ani nevíte, jak moc to potřebuju.",
    "Trenére, moc díky. Splatím to, jak jsme se domluvili.",
    "Díky, trenére, zachránil jste mě. Na hřišti vám to vrátím.",
    "Trenére, díky za důvěru. Nezklamu vás.",
    "Trenére, díky. Teď můžu zase v klidu spát.",
  ],
  zaloha_odmitnuta: [
    "Tak nic, trenére. Nějak to zvládnu sám.",
    "Chápu, trenére. Musím si poradit jinak.",
    "Beru na vědomí. Škoda, myslel jsem, že mi klub pomůže.",
    "Dobře, trenére. Nějak to vymyslím.",
    "Tak nic. Chápu, že klub nemá na rozdávání.",
    "Hm, škoda. Budu to muset řešit jinak, trenére.",
    "Beru, trenére. Zkusím to v bance, nebo kde.",
    "Tak to je blbý. Ale chápu, trenére.",
  ],
  zaloha_propadla: [
    "Trenére, už to neřešte. Sehnal jsem to jinde.",
    "Už nic, trenére. Vyřešil jsem to po svém.",
    "Nechte to být, trenére. Musel jsem si poradit sám.",
    "Trenére, už to nespěchá. Nějak jsem to vyřešil.",
    "Nechte to být, trenére. Půjčil mi známý.",
    "Už to neřešte, trenére. Bylo to potřeba hned.",
    "Trenére, to už je pasé. Vyřešil jsem to jinak.",
    "Zapomeňte na to, trenére. Už to mám z krku.",
  ],
  absence_porod: [
    "Trenére, jedeme do porodnice. Tenhle zápas vynechám.",
    "Trenére, rodíme. Omlouvám se ze zápasu.",
    "Trenére, bude to dřív, než jsme čekali. Na zápas nedorazím.",
  ],
  absence_nemocna_mama: [
    "Trenére, jedu do nemocnice za rodičem. Na zápas nedorazím.",
    "Trenére, musím do nemocnice za mámou. Omlouvám se.",
    "Trenére, rodič je v nemocnici a nemá tam nikoho. Nepřijdu.",
  ],
  absence_stehovani: [
    "Trenére, stěhuju se od ženy. Tenhle zápas vynechám.",
    "Trenére, musím se vystěhovat, jinak to nestihnu. Omlouvám se.",
    "Trenére, stěhování mi vyšlo přesně na zápas. Nedorazím.",
  ],
  // Svatba v kabině (weddings/): kocovina na zápas den po svatbě. Platí pro SMS den předem i v den zápasu.
  absence_hangover: [
    "Trenére, po té svatbě mě na zápas nečekejte, to nedám.",
    "Trenére, ze svatby se do zápasu nedám dohromady. Omlouvám se.",
    "Trenére, po svatbě nebudu k ničemu, na zápas to nevidím. Promiňte.",
  ],
  wedding_announcement: [
    "{player} se {day} žení a zve celou kabinu.",
    "{player} bude mít svatbu {day}. Kluci už vybírají oblek.",
    "{player} se {day} žení, kabina se těší na zábavu v sále.",
  ],
  wedding_invite: [
    "Trenére, {day} se žením! Zvu vás na svatbu, kluci z kabiny jsou pozvaní taky. Dejte mi vědět {deadline}, jestli dorazíte.",
    "Trenére, je to tady, {day} mám svatbu. Budu rád, když přijdete. Napište mi {deadline}, ať vím, s kým počítat.",
    "Trenére, {day} se žením a v sále bude veselo. Přijďte, ať je to pořádná svatba. Dejte vědět {deadline}.",
  ],
  wedding_invite_before_match: [
    "Trenére, {day} se žením! Zvu vás i kluky, i když druhý den hrajeme. Dejte mi vědět {deadline}, jak to vidíte.",
    "Trenére, {day} mám svatbu, den před zápasem, já vím. Budu rád, když přijdete a pohlídáte kluky. Napište mi {deadline}.",
    "Trenére, {day} se žením a kluci se už těší. Druhý den je zápas, tak dejte vědět {deadline}, co s tím.",
  ],
  wedding_thanks_attend: [
    "Trenére, díky, že jste přišel. Žena říkala, že jste byl nejlepší host.",
    "Trenére, díky za včerejšek. Bez vás by to kluci rozjeli úplně.",
    "Trenére, moc díky, že jste dorazil. Doma z vás byli nadšení.",
  ],
  wedding_thanks_gift: [
    "Trenére, díky za dar, to jste nemusel. Žena vás pozdravuje.",
    "Trenére, moc díky za dárek. Škoda, že jste nebyl s námi.",
    "Trenére, dar dorazil, děkujeme. Příště už přijďte osobně.",
  ],
  wedding_after_ban: [
    "Trenére, svatba byla. Kluci pili kofolu a tvářili se jak na pohřbu.",
    "Trenére, tak jsme se oženili. Nejsušší svatba ve vsi, díky vám.",
    "Trenére, svatba proběhla, kluci byli střízliví. Doufám, že to v zápase oceníte.",
  ],
  // Rozlučka se svobodou pár dní před svatbou (spouštěný incident `stag_party` v katalog.ts).
  stag_party: [
    "{player} měl v kabině rozlučku se svobodou a kluci to přehnali. Rozbité: {room}.",
    "Rozlučka se svobodou se protáhla do rána. {player} slavil a kabina to odnesla. Rozbité: {room}.",
    "{player} se loučil se svobodou v kabině a nebylo to tiché loučení. Rozbité: {room}.",
  ],

  // Pozitivní incidenty (spec 4d, 4e). Stejná pravidla jako výš, jen bez dlouhé
  // pomlčky a bez politování — dobrá zpráva se podává stejně věcně jako špatná.
  remeslnik_opravil: [
    "{hrac} vzal po tréninku nářadí a spravil, co bylo rozbité. Opravené: {vec}.",
    "{hrac} řekl, že to spraví sám, a taky to udělal. Opravené: {vec}.",
    "{hrac} přinesl vlastní nářadí a bez řečí to dal do pořádku. Opravené: {vec}.",
    "{hrac} se zastavil v kabině s nářadím a spravil, co šlo. Opravené: {vec}.",
  ],
  mechanik_dodavka: [
    "{hrac} zajel s klubovou dodávkou k sobě do dílny a spravil ji zadarmo.",
    "{hrac} vzal dodávku na zvedák a sám ji dal do pořádku.",
    "{hrac} řekl, že dodávka potřebuje servis, a rovnou ho udělal.",
    "{hrac} po tréninku otevřel kapotu dodávky a spravil ji jako novou.",
  ],
  hrdina: [
    "{hrac} po cestě z tréninku uhasil začínající požár stodoly a počkal, až dorazí sbor.",
    "{hrac} narazil na dopravní nehodu a do příjezdu záchranky sám zastavil krvácení.",
    "{hrac} zadržel na návsi zloděje, kterého honila celá vesnice.",
    "{hrac} vytáhl dítě z rybníka dřív, než si toho vůbec někdo všiml.",
  ],
  poctivy_nalezce: [
    "{hrac} našel na hřišti zapomenutou peněženku a hned ji odevzdal na úřadě.",
    "{hrac} objevil u kabin ztracený mobil a ještě ten večer ho doručil majiteli.",
    "{hrac} našel v šatně cizí hodinky a rovnou je odevzdal vedení klubu.",
    "{hrac} vrátil sousedovi ztracené doklady, přestože by si jich nikdo nevšiml.",
  ],
  dedictvi: [
    "Klubu dorazilo dědictví po zesnulém fanouškovi: {vec}.",
    "Věrný fanoušek klubu zemřel a v závěti mu odkázal: {vec}.",
    "Po smrti dlouholetého fanouška klub podle poslední vůle zdědil: {vec}.",
    "Zesnulý fanoušek pamatoval na klub v závěti a odkázal mu: {vec}.",
  ],
  // Zaměstnavatel dá buď levnou kategorii vybavení (varianty s {vec}), nebo rovnou
  // peníze (varianty s {castka}) — logika si podle výsledku vybere odpovídající dvojici.
  dar_zamestnavatele: [
    "{hrac} pracuje u podnikatele, který věnoval klubu {castka} Kč.",
    "{hrac} má šéfa, který se rozhodl podpořit klub částkou {castka} Kč.",
    "{hrac} dělá pro firmu, jejíž majitel poslal klubu vybavení: {vec}.",
    "{hrac} pracuje u obchodníka, který klubu daroval vybavení: {vec}.",
  ],
  anonymni_obalka: [
    "Ve schránce ležela obálka s {castka} Kč. Kdo ji tam dal, nikdo neví.",
    "Do klubové schránky někdo hodil obálku s {castka} Kč a beze slova zmizel.",
    "Ráno našel kustod ve schránce obálku s {castka} Kč, anonymně.",
    "V klubové schránce se objevila obálka s {castka} Kč, bez lístku a bez podpisu.",
  ],
  omluvny_dopis: [
    "Po letech dorazil anonymní dopis s omluvou a v obálce {castka} Kč, vrácené z toho, co kdysi klubu zmizelo.",
    "Přišel dopis bez podpisu. Pisatel se omlouvá za starou krádež a posílá zpátky {castka} Kč.",
    "Do klubu dorazila obálka s {castka} Kč a pár řádků omluvy za něco, co se stalo už dávno.",
    "Po letech se ozval bývalý zloděj. V dopise byla omluva a {castka} Kč nazpátek.",
  ],
} as const satisfies Record<string, readonly string[]>;

export type KlicTextu = keyof typeof TEXTY;

export function vypln(sablona: string, hodnoty: Record<string, string>): string {
  return sablona.replace(/\{(\w+)\}/g, (cela, klic: string) => hodnoty[klic] ?? cela);
}

export function text(rng: Rng, klic: KlicTextu, hodnoty: Record<string, string> = {}): string {
  return vypln(rng.pick(TEXTY[klic]), hodnoty);
}

/**
 * Kterou variantu šablony `key` hotový text vyplnil. Varianty stopy, znalosti a SMS svědka cizího
 * pachatele si odpovídají pořadím (auto, dva chlapi, hlasy): podle indexu stopy dostane znalost
 * i SMS stejný obraz. Jinak svědek v SMS „viděl dva chlapy“ a v chatu „slyšel hlasy“. Nic = -1.
 */
export function variantIndex(key: KlicTextu, filled: string, values: Record<string, string>): number {
  return TEXTY[key].findIndex((t) => vypln(t, values) === filled);
}
