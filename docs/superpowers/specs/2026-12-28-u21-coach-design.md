# Trenér U21, vlastní tréninky, růst podle minut a vybavení U21

Stav: schváleno 28. 12. 2026. Navazuje na první část `2026-12-28-u21-competition-design.md`, plán je `docs/superpowers/plans/2026-12-28-u21-coach.md`.

## Proč

Uživatel chce z U21 udělat plnohodnotnou soutěž. První část jí dala odměny, vlastní hrací čas a zastání ve vedení soutěže. Péče o ni
v klubu ale dál běží sama od sebe a hůř, než si trenér myslí:

| Dnes | Co ukazují data (kopie produkce, 24. 10. až 28. 12. 2026) |
|---|---|
| U21 trénuje podle plánu áčka, jenže hraje v jiné dny. Trénink v den zápasu propadne | Kluby s trenérem plánují v průměru 3,6 tréninku týdně, U21 jich odtrénuje 2,05. Po přesunu na volné dny by jich bylo 3,36 |
| Jestli kluk hraje, nebo sedí, na růstu skoro není znát | 92 % růstu dá trénink, 8 % zápasy. Desetina až šestina kádru U21 nehraje skoro vůbec |
| Půjčit kluka se nevyplatí, ani když v U21 sedí | Na hostování 0,30 bodu hodnocení týdně, v U21 0,36 |
| Sestavu skládá automat, vždycky „vyrovnaně“ a bez kapitána | Jiná taktika vynese i 0,15 bodu na zápas |
| Vybavení U21 v databázi je, ale nikdo ho nevidí a nejde koupit | Míče, dresy a lahve jsou v průměru na úrovni 0,57 a ve stavu 22 % |
| Doktor ani trenér brankářů v zápasech U21 nepomáhají | |
| Za trénink U21 se platí podle jiných dnů, než ve které opravdu trénuje | Většinou se zaplatí jeden trénink týdně |

## Co rozhodl uživatel

Schválil tenhle text (28. 12. 2026, „Ano a kompletně si to lokálně otestuj“):

- Trenér U21 jako nový zaměstnanec. Sám plánuje tréninky podle zápasů U21 a podle toho, co klukům chybí. V zápase volí taktiku a kapitána.
  Jednou týdně napíše, kdo je zralý na áčko a kdo jen sedí a má jít na hostování. Uživatel určí, jestli hrát na výsledek, nebo dát šanci všem.
  Formace a hráči, kteří musí hrát, zůstanou uživateli.
- Vlastní tréninky i bez něj. Co padne na zápas U21, přesune se na volný den.
- Kdo hraje, poroste rychleji než ten, kdo sedí. Minuty v lize dospělých mají větší váhu.
- Vybavení U21: vlastní míče, dresy, lékárnička a další věci do zápasu. Když áčko koupí lepší, staré dostane U21 zdarma, nebo jí klub koupí vlastní
  levněji. V zápasech pomáhají i zaměstnanci, třeba doktor.
- AI kluby pojedou podle stejných pravidel.
- U21 by měla růst zhruba jako dnes mladí v áčku, asi o pětinu rychleji než teď. Trenér mládeže zůstane na akademii a na to, kolik klukovi jeden
  trénink dá.

Všechno ostatní níž je moje rozhodnutí.

## Cíle

- Trenér ví, kdo v U21 hraje, kdo sedí a co to dělá s jeho růstem, a může s tím něco udělat.
- U21 trénuje tolikrát, kolikrát si klub naplánoval.
- Trenér U21 je znát na trénincích i na výsledcích a dobrý víc než slabý. Bez něj U21 funguje dál, jen o něco hůř.
- Jedna otázka má v celé hře jednu odpověď: kdy U21 trénuje, kdo je zralý na áčko a co stojí trénink.

## Co to být nemá

- Další věc, kterou je potřeba každý týden klikat. Kdo se o U21 nestará, nemusí dělat nic a nic se mu nerozbije.
- Zaměstnanec, který radí hůř než obrazovky, které klub má i bez něj.
- Druhá kopie áčka. U21 nedostane vlastní stadion, trenéra na profilu, kabinu ani pokuty.
- Trest za zranění nebo stopku. Zápas, ve kterém hráč nemohl nastoupit, se do minut nepočítá.

**V tomhle kroku není:** ruční sestava U21, tvrdost hry U21, masér a psycholog pro U21, zápasové úkoly zaměstnanců a rozbor soupeře pro U21,
pohár U21 a okresní trenér (třetí část).

## Možnosti

### Tréninky U21

| | Plus | Mínus |
|---|---|---|
| **Plán klubu, co padne na zápas, se přesune** (vybráno) | Nic se neklikne. Klub dál určuje, kolik se trénuje a jak tvrdě | Trenér nemá pro U21 vlastní tabulku dnů |
| Samostatný týdenní plán U21 | Plná kontrola | Druhá tabulka k vyplnění. Kdo ji nevyplní, zůstane na tom jako dnes |
| Tréninky řídí jen trenér U21 | Silný důvod ho najmout | Bez něj by U21 dál přicházela o dvě pětiny tréninků, a to je chyba, ne výhoda |

### Růst podle minut

| | Plus | Mínus |
|---|---|---|
| **Násobek toho, co klukovi dá trénink** (vybráno) | Jedno místo v kódu, platí pro áčko, U21 i hostování. Trénink zůstane hlavní | Kdo netrénuje, z minut nic nemá |
| Body dovedností rovnou za zápas | Přímo vidět | Druhý zdroj růstu, který by se musel vyvažovat proti tréninku, stropům a věku |
| Víc zkušenosti za zápas | Nejmenší zásah | Zkušenost je jedna vlastnost a na hodnocení skoro nemá vliv |

### Kdo rozhoduje o trénincích a taktice U21

| | Plus | Mínus |
|---|---|---|
| **Výpočet ze stejných vzorců, podle kterých hra trénuje a hraje, s chybou podle síly trenéra** (vybráno) | Zadarmo, vždycky stejné, dá se otestovat. Rozdíl mezi dobrým a slabým je měřitelný | Trenér U21 nemá vlastní povahu |
| Jazykový model jako u AI klubů | Zajímavější texty | Stojí peníze každý týden za každý klub a vybíral by hůř než výpočet |

AI kluby dál rozhodují přes model o tom, jestli trenéra U21 najmou. Co potom dělá, je stejné jako u lidí.

### Vybavení

| | Plus | Mínus |
|---|---|---|
| **Vlastní řádek U21, osm věcí do zápasu** (vybráno) | V databázi už je a zápas ho čte. Chybí jen obrazovka, obchod a dědění po áčku | Další seznam na stránce |
| U21 hraje s věcmi áčka | Žádná práce | Uživatel chce vlastní a U21 by nebylo co kupovat |

## Návrh

### 1. Tréninkový týden U21

- U21 bere plán, dny, počet, druh i přístup k tréninku od áčka. Vlastní hodnoty v řádku U21 platí jen tam, kde áčko nemá žádné.
- Rozpis se skládá pro kalendářní týden od pondělí do neděle ze skutečných zápasů U21 v tom týdnu (liga, přátelák, pohár).
- Trénink, který padne na den zápasu, se přesune na nejbližší volný den. Volný je pondělí až pátek bez zápasu U21 a bez jiného tréninku. Když jsou
  dva stejně daleko, platí ten pozdější. Když není žádný, trénink odpadne. Na víkend se nic nepřesouvá, víkendové tréninky zůstávají, kde jsou.
- Přesunutý trénink je vždycky lehký a zkrácený, stihne se 60 % pokusů o zlepšení. Je blízko zápasu a s celým by U21 rostla rychleji, než bylo
  domluveno (změřeno při kalibraci). Ostatní tréninky si nechají druh, intenzitu i délku od klubu.
- Rozpis je jediná odpověď na otázku, kdy U21 trénuje. Berou ho noční trénink, placení, sliby docházky v SMS, týdenní rozpočet i web.
- Platí se podle skutečného rozpisu, pondělí až pátek, stejnou cenou jako dnes. Klub z obce zaplatí asi o 700 Kč týdně víc než dnes, protože za
  U21 dosud platil většinou jeden trénink ze tří.

### 2. Růst podle minut

Pro každého hráče do 21 let v jakémkoli týmu, lidském i AI, se počet pokusů o zlepšení na tréninku násobí číslem

> `0,65 + 0,55 × podíl`, kde `podíl = min(1, vážené minuty / (90 × zápasy))`

Násobí se pokusy, ne šance: ta je u kluků do 21 let na běžném tréninku z více než poloviny přes 100 % a bonus by se o ni opřel (změřeno na kopii produkce, z +20 % by zbylo +7 %).

- Počítá se posledních 28 herních dní před dneškem.
- Váha minut: liga a pohár dospělých 1,0, liga U21 0,7. Přáteláky a halový turnaj se nepočítají. Sčítají se minuty za všechny týmy, takže kdo přešel
  z U21 do áčka, o nic nepřijde.
- Zápasy: kolik jich za tu dobu odehrál dnešní tým od chvíle, co hráč patří klubu, bez těch, ve kterých hráč nemohl nastoupit (zranění, stopka, volno,
  omluvenka, tedy cokoli v `matches.absences`).
- Méně než tři takové zápasy = číslo 1,0. Platí pro nováčky, začátek sezóny i čekající ligy.

| Kdo | Číslo |
|---|---|
| Na hostování hraje v áčku všechno | 1,20 |
| V U21 hraje všechno | 1,04 |
| V U21 hraje půlku | 0,84 |
| Sedí | 0,65 |

### 3. Trenér U21

- Nová role „Trenér U21“, atributy Trénování a Úsudek, skupina Trenérský štáb. Najímá se jako každý jiný, i AI klubem. Klub bez U21 ho najmout nemůže.
- **Co se trénuje.** Trenér spočítá, kolik by kádru U21 dal který ze čtyř druhů tréninku, a rozdělí mezi ně tréninky týdne: nejvíc dostane ten nejužitečnější,
  ale ne všechny. Počet a intenzitu určuje dál klub. Na den před zápasem dá to, co nejmíň unaví. Slabý trenér se v odhadu plete, nejslabší až o 100 %,
  nejlepší vůbec.
- Rozvrh platí celý týden. Vzniká v pondělí před tréninkem a hned po nástupu trenéra. Když trenér skončí, platí zase druhy od klubu.
- **Zápas.** Taktiku vybírá podle toho, o kolik je soupeř silnější a jak která taktika kádru sedí. Silný trenér trefí nejlepší skoro vždycky, nejslabší
  zhruba dvakrát z pěti. Kapitán je ten z jedenáctky, kdo má největší autoritu. Trenér zvedá přihrávky, obranu a náladu stejným
  vzorcem jako trenér áčka, podle síly 20 až 70.
- **SMS v pondělí.** Kdo je zralý na áčko (stejné pravidlo jako „Už na to má“ v záložce Rozvoj, od 15 let) a kdo jen sedí a má jít na hostování (pod čtvrtinu
  minut z aspoň čtyř zápasů, ne zraněný, ne host z áčka ani z jiného klubu, ne už nabízený). Nejvýš dvě a dvě jména. O kom psal
  v posledních čtyřech týdnech, toho vynechá a jmenuje další. Když nikdo nový není, nenapíše nic. Pod zprávou je odkaz na záložku Rozvoj.
- Po nástupu se představí a řekne, na co se s kluky zaměří. V telefonu odpovídá na tři otázky: kdo je zralý na áčko, kdo málo hraje, co se tento týden
  trénuje.

### 4. Sestava: „Na výsledek“, nebo „Šanci všem“

- Volba v kartě Sestava U21, platí do odvolání a funguje i bez trenéra U21. Výchozí je Na výsledek, tedy jako dnes.
- „Šanci všem“: automat od hodnocení hráče odečte 30 × podíl minut, které za poslední čtyři týdny odehrál. Kdo hrál hodně, pustí ty, kdo seděli.
  Kdo musí hrát, hraje i tak. Web před uložením ukáže přesně tu jedenáctku, kterou zápas postaví.

### 5. Pomoc v zápase a vybavení

- V zápasech U21 pomáhají trenér brankářů, kondiční trenér a lékař klubu stejně jako áčku. Šéf fanklubu, rozbor soupeře a zápasové úkoly ne.
- Osm věcí do zápasu: míče, dresy, lékárnička, kopačky, lahve, brankářské vybavení, zimní výbava, sportovní nápoje. Trénuje se dál na vybavení klubu.
- Když áčko dostane v obchodě nebo bazaru lepší kus, jeho starý přejde U21 v tom stavu, v jakém je, pokud je lepší než ten její. Platí to i pro AI kluby.
- Klub může U21 koupit nebo opravit vlastní kus za polovinu ceny áčka. Odemyká se stejně jako áčku. Prodat ani zastavit nejde.
- Vybavení U21 se opotřebovává jako vybavení áčka a pomáhá mu stejný správce i prádelna.
- Na stránce Vybavení přibude přepínač Áčko a U21.

### 6. AI kluby

Rozpis, růst podle minut, dědění vybavení a pomoc v zápase platí i pro ně. O najmutí trenéra U21 rozhodne model v týdenní správě klubu, v zápase
a na trénincích pak pracuje stejně. SMS nepíše. Vlastní vybavení pro U21 AI klub nekupuje.

### 7. Vlastní reputace U21

Přání uživatele z 28. 12. 2026: „taky bych chtěl aby u21 měly nějakou vlastní reputaci“. Číslo U21 v databázi už má (dnes 34 až 59), jen o něm trenér
neví: od října ho hýbou jen rodáci a útlum a kromě návštěvy zápasů U21 nic neovlivňuje.

| Zvedá a sráží ji | O kolik |
|---|---|
| Konečné umístění v lize U21 | stejně jako áčku, ve čtrnáctičlenné lize +5 až −5 |
| Série výher (5, 10, 15) a pět proher v řadě | +2 a −2, stejně jako áčku |
| Kluk z U21 se prosadil v áčku: odehrál aspoň pět zápasů za U21 a potom pátý ligový zápas za áčko, vždycky aspoň 45 minut | +2, nejvýš třikrát za sezónu |
| Rodáci v U21, měsíc bez úspěchu | beze změny, platí už dnes |
| Pohár U21 | až s pohárem (třetí část) |

| K čemu je | O kolik, střed je 45 |
|---|---|
| Volný hráč a hráč od skauta do 21 let spíš kývne | −8 až +12 bodů šance |
| Zájem hráče do 21 let o přestup nebo hostování podle rozdílu obou U21 (cizí klub mimo hru se bere jako 45) | −8 až +8 bodů |
| Do akademie přijde víc dětí: ze školy, z dne otevřených dveří i z okolních obcí | 0,85 až 1,3násobek |
| Lákání žáků mezi akademiemi podle rozdílu obou U21 | −12 až +12 bodů zájmu |
| Na zápasy U21 chodí víc lidí | platí už dnes |

- Klub bez U21 nic nezíská ani neztratí.
- Na začátku má každá U21 45 bodů a hned se jí připíše loňské umístění, letošní série a kluci, kteří už v áčku hrají. Spustí se to jednou, stejným
  krokem po nasazení jako rozjezd odměn (`/api/admin/u21-kickoff`).
- Trenér ji uvidí na stránce Reputace (přepínač Klub a U21) s důvody, proč se pohnula, a na stránce U21 jako číslo s odkazem. U soupeřů je na stránce
  jejich U21.
- AI kluby mají totéž.

### 8. Co trenér uvidí

- **U21, záložka Rozvoj:** Tréninky tento týden po dnech, s poznámkou, co se přesunulo a odkud. U každého hráče minuty za čtyři týdny a co s růstem dělají.
  Kdo tréninky vede, nebo odkaz na Zaměstnance, když nikdo.
- **U21, karta Sestava:** volba Na výsledek, nebo Šanci všem.
- **Trénink:** jedna věta, že U21 trénuje ve stejné dny a co padne na zápas, se přesune, s odkazem.
- **Zaměstnanci, Vybavení, Telefon:** podle bodů výš.

## Čísla, podle kterých poznám, že to sedí

- Kádr U21 lidských klubů roste v průměru o 15 až 30 % rychleji než dnes, bez trenéra blíž dolní hranici.
- Kdo v U21 hraje přes 70 % minut, roste aspoň o 40 % rychleji než kdo hraje pod 10 %.
- Kluk, který v U21 sedí, roste na hostování s pravidelnou hrou rychleji než doma. Kluk, který v U21 hraje, zhruba stejně.
- Trenér síly 15 a víc dá na trénincích aspoň o 10 % víc než plán klubu a v zápase aspoň o 0,05 bodu víc než „vyrovnaná“.

## Technická omezení

- Migrace jen přidávají a jsou bez `ON DELETE CASCADE`: 0365.
- Noční běh může kdykoli skončit a pokračuje dalším. Nic se nesmí stát dvakrát: ani rozvrh, ani SMS, ani platba.
- Čtení stránky nic nezapisuje. Když rozvrh týdne ještě není, spočítá se stejně, jako ho v noci uloží tick.
- Zavřená liga (`leagues.waiting = 1`) netratí za tréninky jako dnes. Bez zápasů platí pro růst číslo 1,0.
- Nic nenutí být online v určitou hodinu.

## Nasazení (soutěž U21 i trenér U21 najednou)

Na test i na produkci ve stejném pořadí a jen na výslovný pokyn. Ne mezi 16:00 a 19:00 (hrají se kola) a ne v noci, kdy běží tick.

1. Zapsat počty řádků `competition_officials`, `competition_elections` a `competition_proposals` (na testu 28. 12. 2026 to bylo 6, 11 a 26).
2. Migrace 0363, 0364, 0365 a 0367 (jen přidávají) pustit na databázi **před** kódem. Migraci 0362 na produkci nepouštět: přestavuje tyhle tři tabulky,
   protože SQLite neumí uvolnit CHECK, a zastaví ji pojistka `block-prod-d1-write.sh`. Totéž udělá krok 4, po výslovném souhlasu a se zálohou.
   Kód do té doby funguje i se starými tabulkami, jen v nich neprojde návrh ani funkce `u21`.
   0367 jen přidá sloupec `seasons.u21_stakes` s nulou: rozehraná sezóna se dohraje bez postupů a odměn U21, další je má mít.
3. Na produkci napřed přepsat datum záznamu „U21 jako plnohodnotná soutěž“ v Co je nového na den nasazení. Poslat kód a počkat na nasazení. Přibudou tři crony (`0/5/20 15`) a hlídač kola začíná o hodinu dřív.
4. Hned po nasazení `POST /api/admin/u21-kickoff?dry=1`: `tables` ukáže počty řádků z kroku 1 a `allowsU21: false`, `reputation.teams` se musí rovnat
   počtu týmů U21. Potom totéž bez `dry`: počty řádků stejné a `allowsU21: true`. Přestavba tabulek projde celá, nebo se nezmění nic.
   Po chybě 500 pustit znovu, pokračuje, kde skončil. Nedělat to v den, kdy U21 ještě hraje: dnešní kolo by se odehrálo v 17:00 místo v 18:00.
5. `POST /api/admin/staff-pool` doplní mezi volné zaměstnance trenéry U21.
6. Zkontrolovat Grémium (odbor U21), Zaměstnance (Volní), Vybavení (U21), Reputaci (U21), záložku Rozvoj a další den kolo U21 v 17:00.
7. Po přechodu do nové sezóny ověřit, že aktivní sezóna má `u21_stakes = 1`. Pohár U21 se staví až na konci sezóny podle počtu skutečných hráčů (rozhodnutí uživatele 29. 12.), Co je nového ho zatím jen obecně ohlašuje.

Na produkci nejpozději 27. 1. 2027: odměny a reputace U21 čtou tabulku běžící sezóny a sezóna se překlápí 6. až 8. 2.
