# Chorály a plachty: návrh ke schválení (26. 12. 2026)

Motivy pocházejí ze skutečných zdrojů, znění je naše, aby šlo o fiktivní kluby a jména zůstala v 1. pádě.
Sloupec „Odkud“ říká, z čeho motiv je. „Bez předlohy“ znamená větu, ke které jsem skutečný vzor nenašel.

`{O}` obec, `{R}` obec rivala, `{P}` příjmení hráče, `{T}` příjmení trenéra, `{W}` povolání, `{H}` název obce po písmenech.

## Co je dnes na produkci špatně

Zdroj: 117 chorálů a 18 plachet na 39 veřejných klubových webech. Chorály bez nahrávky na webech nejsou, takže v součtu chybí.

| Vada | Kolik | Kde |
|---|---|---|
| Useknutý text | 3 | „Vlachovo B“ (FC Kávoviny), „Zálezly.“ (FK Hauser), „Radhostice“ (FK Dřevostroj) |
| Anglický zbytek zadání pro model | 2 | „Facts allowed:**“ (FK Hauser Zálezly), „hard times.“ (FK Řeznictví Černý) |
| Zpívá o jiné obci | 1 | FK Strojírna Volary má domácí chorál o Vlachově Březí |
| Zpívá sponzora | 7 | Schwan, Budvar, Jitona, Koh-i-noor, Strojírna, ZEFA, Rohlík |
| Záchody a střecha | 20 | 10 a 10, skoro stejnými slovy |
| Plachta z pevného seznamu místo vlastní | 18 z 18 | všechny kluby s kotlem |

## Příčiny

1. **Useknuté a anglické texty:** od 24. 10. do 2. 12. se do stropu délky počítalo i přemýšlení modelu. Opraveno 2. 12. (`7c924060`), staré texty ale zůstaly a domácí chorál se nikdy nepřepisuje. Kontrola dál nepozná useknuté slovo ani většinu angličtiny.
2. **Cizí obec:** když klub převezme nový trenér a přestěhuje ho, domácí chorál zůstane po původní obci (`zalozDomaciChoral` končí, jakmile nějaký existuje).
3. **Sponzor:** u plachet ho kód zakazuje, u chorálů ne.
4. **Patvar „Prachaticeku“:** zadání skládá `${okres}ku`, model to opisuje.
5. **Plachty bez modelu:** denní běh volá `prepoctiTransparent` bez `env` (`season/team-day.ts:613`, `routes/fans.ts:731`). Úprava z 1. 10. (`3d345382`) ho předávala, při slučování větví začátkem října se ztratila. V logu za 6 dní je 48 nových plachet a ani jeden pokus modelu.
6. **Chorály bez vzorů:** model dostává jen popis stavby, plachty mají skutečné ukázky a korektora.

## Návrh úprav

1. Chorály dostanou stejný postup jako plachty: skutečné motivy jako vzor, zákaz sponzora, korektor a kontrola, že se v lize neopakují. Záloha je seznam níže.
2. Miláček se zpívá podle toho, kdo to je: post, váha, věk, povolání, dlouhé jméno.
3. Záchody a střecha: nejvýš jeden klub z deseti, stížnosti jinak dál píšou party na svoji zeď.
4. Nové téma rozhodčí. Vznikne po zápase s červenou nebo penaltou proti nám a za pár dní dozní.
5. Po přestěhování klubu vznikne nový domácí chorál.
6. Plachtám se vrátí model a přibude 18 hesel níže.
7. Jednorázově se vymění 31 vadných chorálů (13 rozbitých a 18 dalších o záchodech a střeše). Nové nahrávky vyjdou asi na 40 Kč.

## Chorály

### Domácí chorál (každý klub má jeden napořád)

| Text | Kdy | Odkud |
|---|---|---|
| Kdo jste vy? My jsme {O}! | kdykoli | [diváci malého klubu, web SK Sparta Řevničov](https://skspartarevnicov.wordpress.com/hlasky/) |
| {O}, {O}, heja, heja, {O}! | kdykoli | [bubeník a diváci na dědině, Denník N 2020](https://dennikn.sk/2055299/futbal-v-dedinskej-lige-zlomil-mi-nohu-a-opytal-sa-ci-ma-mal-radsej-nechat-strelit-gol/) |
| {H}! {O}! | hláskování, jen krátké názvy | [zpěvník amatérského Dulwich Hamlet, Brixton Buzz](https://www.brixtonbuzz.com/2013/10/dulwich-hamlet-fc-songbook-the-great-chants-from-champion-hill/) |
| Nikdo nás nezná? Nám je to fuk! {O}! | malá obec | [zpěvník amatérského Dulwich Hamlet, Brixton Buzz](https://www.brixtonbuzz.com/2013/10/dulwich-hamlet-fc-songbook-the-great-chants-from-champion-hill/) |
| Jeden buben, celá ves: {O}! | malá obec | [vesnické kotle a soud o bubny (Studenec, Třebětice, Baťov), Deník 2022](https://www.denik.cz/fotbal/soud-fotbal-studenec-judikat-bubny-pribehy-2022/) |
| Sousedi, promiňte, dneska se hraje! {O}! | kdykoli | [vesnické kotle a soud o bubny (Studenec, Třebětice, Baťov), Deník 2022](https://www.denik.cz/fotbal/soud-fotbal-studenec-judikat-bubny-pribehy-2022/) |
| Tlesk, tlesk, tlesk! {O}! | kdykoli | [volání a odpověď, tleskaný rytmus, Wikipedie](https://en.wikipedia.org/wiki/Football_chant) |
| Kdo neskáče, není náš! Hop, hop, {O}! | kdykoli | [Kdo neskáče…, Deník 2011](https://www.denik.cz/zdravi/kdo-neskace-neni-cech-aneb-20110811.html) |
| Je nás pár, slyšet každej: {O}! | malá obec | [Tomáš Hořava o vesnickém fotbale, Kladenský deník 2022](https://kladensky.denik.cz/fotbal-perlicky/vesnicky-fotbal-ma-kouzlo-v-radejove-se-mi-libi-pochvaluje-si-tomas-horava-20220/) |
| Všichni vstát! Kdo sedí, ten nefandí! {O}! | větší obec | [polské pokřiky podle situace, WP SportoweFakty 2017](https://sportowefakty.wp.pl/inne/quiz/679907/jestes-kibicem-musisz-znac-te-przyspiewki-i-okrzyki-z-hal-i-stadionow) |

### Miláček kotle (podle toho, kdo to je)

| Text | Kdy | Odkud |
|---|---|---|
| Komu to dáme? {P}! A kdo to dá? {P}! | záložník, útočník | [zpěvník amatérského Dulwich Hamlet, Brixton Buzz](https://www.brixtonbuzz.com/2013/10/dulwich-hamlet-fc-songbook-the-great-chants-from-champion-hill/) |
| {P}! {P}! Ještě jednou: {P}! | kdokoli | [děti na výjezdu Baníku skandují jména, Seznam Zprávy 2025](https://www.seznamzpravy.cz/clanek/sport-fotbal-mladi-chachari-na-vyjezdu-bez-rodicu-jak-si-liga-vychovava-nove-fanousky-275027) |
| {P} zůstane! Slyšíš, výbore? {P} zůstane! | když o něj stojí jiný klub | [zpěvník amatérského Dulwich Hamlet, Brixton Buzz](https://www.brixtonbuzz.com/2013/10/dulwich-hamlet-fc-songbook-the-great-chants-from-champion-hill/) |
| {P} chybí? Jdeme do hospody! | kdokoli | [zpěvník amatérského Dulwich Hamlet, Brixton Buzz](https://www.brixtonbuzz.com/2013/10/dulwich-hamlet-fc-songbook-the-great-chants-from-champion-hill/) |
| Kam s tím? Nikam! Chytá {P}! | brankář | [zpěvník amatérského Dulwich Hamlet, Brixton Buzz](https://www.brixtonbuzz.com/2013/10/dulwich-hamlet-fc-songbook-the-great-chants-from-champion-hill/) |
| Dál už ne! Tady stojí {P}! | obránce | bez předlohy |
| Všechno začíná vzadu: {P}! | obránce | [zpěvník amatérského Dulwich Hamlet, Brixton Buzz](https://www.brixtonbuzz.com/2013/10/dulwich-hamlet-fc-songbook-the-great-chants-from-champion-hill/) |
| Balon ví, kam má jít: {P}! | záložník | [zpěvník amatérského Dulwich Hamlet, Brixton Buzz](https://www.brixtonbuzz.com/2013/10/dulwich-hamlet-fc-songbook-the-great-chants-from-champion-hill/) |
| Obrana se klepe, {P} už jde! | útočník | [zpěvník amatérského Dulwich Hamlet, Brixton Buzz](https://www.brixtonbuzz.com/2013/10/dulwich-hamlet-fc-songbook-the-great-chants-from-champion-hill/) |
| Je ho kus a je náš: {P}! | nad 95 kg | [hlášky z okresu, web FC Vsetín C](https://fcvsetinc.webnode.cz/hlasky/) |
| Kdo ho obejde? Nikdo! {P}! | nad 95 kg | [hlášky z okresu, web FC Vsetín C](https://fcvsetinc.webnode.cz/hlasky/) |
| {P} neběhá! {P} ví, kam stoupnout! | nad 36 let | [hlášky z okresu, web FC Vsetín C](https://fcvsetinc.webnode.cz/hlasky/) |
| Do padesáti bude hrát: {P}! | nad 36 let | [hlášky z okresu, web FC Vsetín C](https://fcvsetinc.webnode.cz/hlasky/) |
| Přes den {W}, na hřišti král: {P}! | podle povolání | bez předlohy |
| Dlouhý jméno, ještě delší kopy: {P}! | příjmení od 10 písmen | [zpěvník amatérského Dulwich Hamlet, Brixton Buzz](https://www.brixtonbuzz.com/2013/10/dulwich-hamlet-fc-songbook-the-great-chants-from-champion-hill/) |

### Proti rivalovi

| Text | Kdy | Odkud |
|---|---|---|
| {R}? Nikde! A my? Tady! | kdykoli | [volání a odpověď, tleskaný rytmus, Wikipedie](https://en.wikipedia.org/wiki/Football_chant) |
| {R}, {R}, to je ticho! Zapomněli buben! | kdykoli | [vesnické kotle a soud o bubny (Studenec, Třebětice, Baťov), Deník 2022](https://www.denik.cz/fotbal/soud-fotbal-studenec-judikat-bubny-pribehy-2022/) |
| Vstávej, vstávej, nic ti není! | kdykoli | [polské pokřiky podle situace, WP SportoweFakty 2017](https://sportowefakty.wp.pl/inne/quiz/679907/jestes-kibicem-musisz-znac-te-przyspiewki-i-okrzyki-z-hal-i-stadionow) |
| Lehátko pro hosty! {R}, vstávat! | kdykoli | [německá okresní liga, Jungle World 2022](https://jungle.world/artikel/2022/19/dat-kreisliga-dat-raffste-nie) |
| Měšťáci, pozor, tady je bahno! | rival je z větší obce | [hlášky z okresu, web FC Vsetín C](https://fcvsetinc.webnode.cz/hlasky/) |
| Kdo umí prohrávat? {R}! Kdo to ví? Celej okres! | kdykoli | bez předlohy |

### Trenér: když se daří

| Text | Kdy | Odkud |
|---|---|---|
| {T} má plán! A my žízeň! | kdykoli | [hlášky z okresu, web FC Vsetín C](https://fcvsetinc.webnode.cz/hlasky/) |
| Kdo to vymyslel? {T}! Kdo to zaplatí? Výbor! | kdykoli | bez předlohy |
| {T}, jedno pivo máš u nás! | kdykoli | [německá okresní liga, Jungle World 2022](https://jungle.world/artikel/2022/19/dat-kreisliga-dat-raffste-nie) |
| Zůstaň tu, {T}, neblázni! | kdykoli | [zpěvník amatérského Dulwich Hamlet, Brixton Buzz](https://www.brixtonbuzz.com/2013/10/dulwich-hamlet-fc-songbook-the-great-chants-from-champion-hill/) |
| {T} ví, {T} zná, soupeř zase prohrává! | kdykoli | [polské pokřiky podle situace, WP SportoweFakty 2017](https://sportowefakty.wp.pl/inne/quiz/679907/jestes-kibicem-musisz-znac-te-przyspiewki-i-okrzyki-z-hal-i-stadionow) |

### Trenér: kampaň za odvolání

| Text | Kdy | Odkud |
|---|---|---|
| Děkujem, odejděte! {T}, odejděte! | kdykoli | bez předlohy, české protestní heslo z náměstí |
| Radši nikdo než {T}! | kdykoli | [dřívější rešerše plachet](../plachty-inspirace/zahranici.md), Racing |
| Kdo tu má plán? Nikdo! {T}, konec! | kdykoli | [hlášky z okresu, web FC Vsetín C](https://fcvsetinc.webnode.cz/hlasky/) |
| {T}, balte míče, jede se domů! | kdykoli | bez předlohy |

### Série výher

| Text | Kdy | Odkud |
|---|---|---|
| Nastartujte traktor, jede se na náves! | kdykoli | [vesnické kotle a soud o bubny (Studenec, Třebětice, Baťov), Deník 2022](https://www.denik.cz/fotbal/soud-fotbal-studenec-judikat-bubny-pribehy-2022/) |
| Hospodo, otevři, vyhráli jsme zas! | kdykoli | bez předlohy |
| Ještě jeden! Ještě jeden! A pak pivo! | kdykoli | bez předlohy |
| Za rok budem o třídu výš! | kdykoli | [polské pokřiky podle situace, WP SportoweFakty 2017](https://sportowefakty.wp.pl/inne/quiz/679907/jestes-kibicem-musisz-znac-te-przyspiewki-i-okrzyki-z-hal-i-stadionow) |
| Kdo to platí? Výbor! Kdo to vypije? My! | kdykoli | [volání a odpověď, tleskaný rytmus, Wikipedie](https://en.wikipedia.org/wiki/Football_chant) |
| Na derby tři bubny, na oslavu pět! | kdykoli | [vesnické kotle a soud o bubny (Studenec, Třebětice, Baťov), Deník 2022](https://www.denik.cz/fotbal/soud-fotbal-studenec-judikat-bubny-pribehy-2022/) |

### Když je zle

| Text | Kdy | Odkud |
|---|---|---|
| Nic se nestalo! Hlavy nahoru! | kdykoli | [polské pokřiky podle situace, WP SportoweFakty 2017](https://sportowefakty.wp.pl/inne/quiz/679907/jestes-kibicem-musisz-znac-te-przyspiewki-i-okrzyki-z-hal-i-stadionow) |
| Fotbal bída, pivo dobrý! Přijdem zas! | kdykoli | [okresní derby Bakov – Nová Ves, TN 2013](https://tn.nova.cz/sport/clanek/285782-okresni-prebor-vyhecovane-derby-bavil-v-nem-fotbalista-s-podivnym-ucesem-v-hadracich) |
| Ať vyhrajem, nebo ne, tady stojíme! | kdykoli | [polské pokřiky podle situace, WP SportoweFakty 2017](https://sportowefakty.wp.pl/inne/quiz/679907/jestes-kibicem-musisz-znac-te-przyspiewki-i-okrzyki-z-hal-i-stadionow) |
| Proč sem chodíme? Protože jsme odsud! | kdykoli | [zpěvník amatérského Dulwich Hamlet, Brixton Buzz](https://www.brixtonbuzz.com/2013/10/dulwich-hamlet-fc-songbook-the-great-chants-from-champion-hill/) |
| Nevadí, nevadí! V hospodě to spravíme! | kdykoli | [dedinský futbal, Schudni hravo 2023 (humor)](https://schudnihravo.sk/dedinsky-futbal-je-ked-pre-odkopnutu-loptu-lezies-cez-plot/) |
| Dejte aspoň jeden! Stačí nám jeden! | kdykoli | [dřívější rešerše plachet](../plachty-inspirace/zahranici.md), Ferro Carril Oeste |

### Co chybí na hřišti (dnes 20 ze 117 chorálů na produkci, zůstane nejvýš jeden klub z deseti)

| Text | Kdy | Odkud |
|---|---|---|
| Strom už nemůže, postavte záchod! | záchody | [bubeník a diváci na dědině, Denník N 2020](https://dennikn.sk/2055299/futbal-v-dedinskej-lige-zlomil-mi-nohu-a-opytal-sa-ci-ma-mal-radsej-nechat-strelit-gol/) |
| Fronta za kabinou! Postavte záchod! | záchody | [bubeník a diváci na dědině, Denník N 2020](https://dennikn.sk/2055299/futbal-v-dedinskej-lige-zlomil-mi-nohu-a-opytal-sa-ci-ma-mal-radsej-nechat-strelit-gol/) |
| Prší, prší, jen se leje, výbor v suchu se nám směje! | střecha, na lidovku Prší, prší | [chorály z lidovek a říkanek, RTÉ 2022](https://www.rte.ie/brainstorm/2022/0331/1289474-soccer-fans-chants-musicology) |
| Hospoda je daleko! Postavte stánek! | občerstvení | [bubeník a diváci na dědině, Denník N 2020](https://dennikn.sk/2055299/futbal-v-dedinskej-lige-zlomil-mi-nohu-a-opytal-sa-ci-ma-mal-radsej-nechat-strelit-gol/) |
| Nohy bolí, lavička žádná! Chceme tribunu! | tribuna | bez předlohy |
| Posekejte trávu, ztratil se nám míč! | hřiště | [hlášky z okresu, web FC Vsetín C](https://fcvsetinc.webnode.cz/hlasky/) |
| Krtek hraje za hosty! Srovnejte to hřiště! | hřiště | [hlášky z okresu, web FC Vsetín C](https://fcvsetinc.webnode.cz/hlasky/) |
| Dejte nám místo, nebo přelezem plot! | sektor pro kotel | [vesnické kotle a soud o bubny (Studenec, Třebětice, Baťov), Deník 2022](https://www.denik.cz/fotbal/soud-fotbal-studenec-judikat-bubny-pribehy-2022/) |

### Nové téma: rozhodčí (po zápase s jejich červenou nebo penaltou proti nám)

| Text | Kdy | Odkud |
|---|---|---|
| Rozhodčí, bačkora! Rozhodčí, bačkora! | kdykoli | [polské pokřiky podle situace, WP SportoweFakty 2017](https://sportowefakty.wp.pl/inne/quiz/679907/jestes-kibicem-musisz-znac-te-przyspiewki-i-okrzyki-z-hal-i-stadionow) |
| Sudí, hni se z toho kolečka! | kdykoli | [německá okresní liga, Jungle World 2022](https://jungle.world/artikel/2022/19/dat-kreisliga-dat-raffste-nie) |
| Kdo má píšťalku? On! Kdo má brejle? Nikdo! | kdykoli | bez předlohy |
| Dej mu kartu! Dej mu dvě! | kdykoli | [diváci malého klubu, web SK Sparta Řevničov](https://skspartarevnicov.wordpress.com/hlasky/) |

## Nová hesla na plachty

Dosavadních zhruba 60 hesel z `docs/plachty-inspirace/` zůstává.

### Klid

| Heslo | Poznámka | Odkud |
|---|---|---|
| ZÁPLOŤÁCI | fanoušci za plotem v Baťově | [vesnické kotle a soud o bubny (Studenec, Třebětice, Baťov), Deník 2022](https://www.denik.cz/fotbal/soud-fotbal-studenec-judikat-bubny-pribehy-2022/) |
| FANDIT SMÍME. BUBNOVAT A TROUBIT NE. | rozsudek ze Studence | [vesnické kotle a soud o bubny (Studenec, Třebětice, Baťov), Deník 2022](https://www.denik.cz/fotbal/soud-fotbal-studenec-judikat-bubny-pribehy-2022/) |
| PIVO LEPŠÍ NEŽ FOTBAL |  | [okresní derby Bakov – Nová Ves, TN 2013](https://tn.nova.cz/sport/clanek/285782-okresni-prebor-vyhecovane-derby-bavil-v-nem-fotbalista-s-podivnym-ucesem-v-hadracich) |
| MÍČ V POTOCE JE AUT |  | [dedinský futbal, Schudni hravo 2023 (humor)](https://schudnihravo.sk/dedinsky-futbal-je-ked-pre-odkopnutu-loptu-lezies-cez-plot/) |
| DRESY JEŠTĚ SCHNOU |  | [dedinský futbal, Schudni hravo 2023 (humor)](https://schudnihravo.sk/dedinsky-futbal-je-ked-pre-odkopnutu-loptu-lezies-cez-plot/) |
| JEDEN BUBEN STAČÍ |  | [vesnické kotle a soud o bubny (Studenec, Třebětice, Baťov), Deník 2022](https://www.denik.cz/fotbal/soud-fotbal-studenec-judikat-bubny-pribehy-2022/) |
| NIKDO NÁS NEZNÁ. JE NÁM TO FUK. |  | [zpěvník amatérského Dulwich Hamlet, Brixton Buzz](https://www.brixtonbuzz.com/2013/10/dulwich-hamlet-fc-songbook-the-great-chants-from-champion-hill/) |

### Proti rivalovi

| Heslo | Poznámka | Odkud |
|---|---|---|
| MĚŠŤÁCI, POZOR, BAHNO | rival z větší obce | [hlášky z okresu, web FC Vsetín C](https://fcvsetinc.webnode.cz/hlasky/) |
| NA DERBY TŘI BUBNY |  | [vesnické kotle a soud o bubny (Studenec, Třebětice, Baťov), Deník 2022](https://www.denik.cz/fotbal/soud-fotbal-studenec-judikat-bubny-pribehy-2022/) |
| VSTÁVEJ, NIC TI NENÍ |  | [polské pokřiky podle situace, WP SportoweFakty 2017](https://sportowefakty.wp.pl/inne/quiz/679907/jestes-kibicem-musisz-znac-te-przyspiewki-i-okrzyki-z-hal-i-stadionow) |

### Názor na hru

| Heslo | Poznámka | Odkud |
|---|---|---|
| HLAVNĚ NEBĚHEJTE! | defenziva, držení míče | [hlášky z okresu, web FC Vsetín C](https://fcvsetinc.webnode.cz/hlasky/) |
| KOPNI TO. NĚKAM. | nakopávání | [diváci malého klubu, web SK Sparta Řevničov](https://skspartarevnicov.wordpress.com/hlasky/) |

### Prohry

| Heslo | Poznámka | Odkud |
|---|---|---|
| NIC SE NESTALO. HLAVY NAHORU. |  | [polské pokřiky podle situace, WP SportoweFakty 2017](https://sportowefakty.wp.pl/inne/quiz/679907/jestes-kibicem-musisz-znac-te-przyspiewki-i-okrzyki-z-hal-i-stadionow) |
| PŘÍPRAVKA. O PADESÁT LET STARŠÍ. |  | [hlášky z okresu, web FC Vsetín C](https://fcvsetinc.webnode.cz/hlasky/) |
| NEJLEPŠÍ BYLO TO PIVO |  | [hlášky z okresu, web FC Vsetín C](https://fcvsetinc.webnode.cz/hlasky/) |

### Výhry

| Heslo | Poznámka | Odkud |
|---|---|---|
| TRAKTOR UŽ STARTUJE |  | [vesnické kotle a soud o bubny (Studenec, Třebětice, Baťov), Deník 2022](https://www.denik.cz/fotbal/soud-fotbal-studenec-judikat-bubny-pribehy-2022/) |
| ZA ROK O TŘÍDU VÝŠ |  | [polské pokřiky podle situace, WP SportoweFakty 2017](https://sportowefakty.wp.pl/inne/quiz/679907/jestes-kibicem-musisz-znac-te-przyspiewki-i-okrzyki-z-hal-i-stadionow) |

### Rozhodčí

| Heslo | Poznámka | Odkud |
|---|---|---|
| SUDÍ BAČKORA |  | [polské pokřiky podle situace, WP SportoweFakty 2017](https://sportowefakty.wp.pl/inne/quiz/679907/jestes-kibicem-musisz-znac-te-przyspiewki-i-okrzyki-z-hal-i-stadionow) |

## Co se nepodařilo

- Dvě vysokoškolské práce o chorálech (theses.cz, lidemesta.cuni.cz) se nedaly otevřít.
- Pokřiky konkrétních českých vesnických kotlů nikde sepsané nejsou, články popisují bubny, vlajky a traktory, ale texty neuvádějí. Proto je u domácích klubů tolik motivů z Dulwiche a Polska.
- Rasistické, homofobní a násilné pokřiky ze zdrojů jsou vynechané.
