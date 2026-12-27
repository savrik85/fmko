# Vedoucí mužstva: nový zaměstnanec, který obvolá kluky

Stav: schváleno 27. 12. 2026 i s ranním buzením, staví se. Směr schválil uživatel ve výběru funkcí: „den předem obvolá kluky, omluvenek asi o čtvrtinu
míň, jen zápasy, převezme souhrn pokut“. Zaměstnancům půjde psát SMS a odpoví podle skutečných dat.

## Proč

Lidskému klubu se na ligový zápas omluví v průměru 2 až 3 hráči (kopie ostrých dat: 2,56 na 1 665 zápasech). Trenér je
může v kabině jednou za zápas zkusit přemluvit, jenže musí být ve správnou chvíli u telefonu. Na skutečné vesnici tohle
dělá vedoucí mužstva. Zaměstnance kluby používají hodně: 32 z 39 lidských klubů jich má deset a víc.

## Co bude dělat

1. **Den před zápasem obvolá omluvené.** Koho přemluví, ten v kabině napíše, že přijde, a hraje.
2. **Ráno v den zápasu zvedne z postele ty, co by se omluvili na poslední chvíli** (kocovina, odvoz, výmluva).
3. **Napíše trenérovi jednu SMS, jak dopadl:** kdo přijde a kdo ne, jmény a s důvodem. Když se nikdo neomluvil, nepíše.
4. **Souhrn pokut** za minulý týden posílá on místo kapitána. Bez vedoucího ho dál posílá kapitán.
5. **Odpovídá na SMS** podle skutečných dat: kdo nepřijde na zápas a proč, kdo dluží pokuty, kdo vynechává tréninky.
   Pod zprávou budou i hotové otázky na jedno klepnutí. Na co data nemá, to řekne, nic si nevymýšlí.

Za trenéra nerozhoduje: sestavu, tresty ani výši pokut nemění.

## Pravidla

- Platí stejná pravidla jako pro přemlouvání trenérem (`persuadeChance`): výmluva a kocovina jdou rozmluvit snadno, práce
  a rodina hůř, rozhoduje i vztah hráče k trenérovi a jeho disciplína.
- Nemocného, zraněného, hráče se stopkou, na výslechu, na pohřbu ani celebritu nepřemluví. Komu dal volno trenér, toho nechá být.
- Koho nepřemluví, toho může trenér zkusit sám v kabině jako dosud.
- Jen ligové zápasy áčka. V poháru, přátelácích a U21 se omluvenky do kabiny nepíšou.
- Jeden na klub. AI kluby ho nenajímají, nemají kabinu a platily by za nic.
- Nikdo nemusí být v žádnou hodinu online. Všechno proběhne v nočním běhu hry.

## Najímání a cena

- Rozhoduje **komunikace**, pomáhá **pracovitost**. Skupina Provoz.
- Mzda a nástupní peníze podle stejného vzorce jako ostatní, tedy kolem 230 Kč týdně a 900 Kč při nástupu.
- Na trhu se začne objevovat v pondělí po nasazení. Hned půjde na místo posadit kohokoli s dobrou komunikací,
  třeba šéfa fanklubu nebo trenéra mládeže.

## Naměřený dopad (simulace na 39 skutečných kádrech, 2 340 zápasů)

| Vedoucí | Omluvenek na zápas | Míň o | Chybí z nejlepších 11 | Zápasy, kde chybí 5 a víc |
|---|---|---|---|---|
| žádný | 2,94 | | 1,38 | 17 % |
| slabý (síla 5) | 2,43 | 18 % | 1,12 | 9 % |
| průměrný (11) | 2,21 | 25 % | 1,02 | 7 % |
| špičkový (18) | 1,94 | 34 % | 0,89 | 5 % |

Šance přemluvit = šance podle pravidel kabiny × (0,4 + 1,0 × síla/20). Simulace počítá s oběma koly omluvenek
(den předem a ráno), bez zraněných a stopek.

**Body v tabulce** (27. 12., 17 472 zápasů ve skutečném enginu, dvě ligy z kopie ostrých dat, sestava vždy z nejlepších
dostupných, 26 kol; rozptyl je 95% interval):

| Vedoucí | Kádr jako ve hře (asi 26 hráčů) | Úzký kádr (16 hráčů) |
|---|---|---|
| slabý (síla 5) | +0,2 ± 0,2 bodu | +0,8 ± 0,2 bodu |
| průměrný (11) | +0,3 ± 0,2 bodu | +1,1 ± 0,2 bodu |
| špičkový (18) | +0,5 ± 0,2 bodu | +1,5 ± 0,3 bodu |

## Možnosti, které jsem zvažoval

| Varianta | Pro | Proti |
|---|---|---|
| **Obvolá den předem a ráno zvedne opozdilce** (doporučuji) | vyjde schválená čtvrtina, kvalita vedoucího je znát | |
| Jen den předem | jednodušší | průměrný ušetří jen 16 %, špičkový 22 %, protože skoro 40 % omluvenek přijde až ráno |
| Potichu snížit šanci na omluvenku | nejmíň práce | trenér neuvidí, že vedoucí něco udělal, a posunul by se los ostatních hráčů |

## Technicky

- Přemluvení je nová odpověď hráče „přijdu“ do kabiny zápasu. Zápas i sestava se už dnes řídí poslední odpovědí hráče
  (`recordedExcuses`), los omluvenek se proto nemění. Vlastní značka v metadatech, ne `persuaded`: ta blokuje výzvu trenéra.
- Místa: den předem a ráno v `season/team-day.ts`, souhrn `fines/weekly-summary.ts`, SMS větev v `routes/messaging.ts`
  po vzoru majitelů firem. Los přemluvení má semínko ze zápasu a hráče, opakovaný běh dopadne stejně.
- Role `team_manager`. Sloupec `staff_members.role` má v databázi pevný výčet rolí. Přestavba tabulky na produkci je
  zbytečné riziko, proto přibude nový sloupec a role se bude číst přes jedno společné místo. Unikátní místo v klubu pohlídá nový index.
- Role se musí doplnit i na klubový web, přehled trenéra, do kurzů a z nabídky pro AI kluby vynechat.
- Odpovědi na SMS píše model jen z faktů, která mu dá kód. Když model nejede, odejde odpověď složená kódem.

## Ověření

Testy: přemluvený hraje, nemocný a hráč s volnem od trenéra ne, opakovaný noční běh nepřemlouvá podruhé, výhoz vedoucího
mezi dnem předem a zápasem nic nerozbije, souhrn pokut přijde jednou. Celý průchod na localhostu: najmout, noční běh,
kabina, ranní běh, odehraný zápas, SMS. Chrome na počítači i 375 px.

## Co přijde potom (zvlášť)

Druhý krok ze schváleného výběru: psaní SMS i ostatním zaměstnancům, masér si v den zápasu sám vybere nejunavenější
a kondiční trenér předem upozorní, kdo nechodí na tréninky.
