# O zlatého kapra: vánoční halový turnaj

Stav: hotové na localhostu nad kopií produkce (`backups/zlaty-kapr`). Na testing a produkci
až po výslovném souhlasu.

## Proč

Mezi svátky se (po posunu ligy) dvanáct dní nehraje. Listopadová sálovka (8b002db5, revert 18835d46)
vyplnila díru turnajem, který trenér neovlivnil a který nic neznamenal: vybral deset jmen, zbytek byl
automat a kód měl v hlavičce „sálovka nemá trvalé následky“. Tady platí opak:

1. Trenér rozhoduje každý den a rozhodnutí je v zápase vidět.
2. Hala hraje jinak než tráva, takže vyniknou jiní hráči.
3. Turnaj si klub odnese do ligy, dobré i špatné.

**Co by byl neúspěch:** slib v textu, který nikde nemá dopad; trenér, který musí být v určitou hodinu u hry;
rozbitá liga po Novém roce.

**Tvrdé pravidlo (uživatel 22. 12.):** hra nikdy nenutí nikoho být online v konkrétní čas. Zápas je jako ligový: nastaví se
předem, odehraje se sám a záznam si trenér pustí, kdy chce.

## Zvážené cesty

| Cesta | Pro | Proti |
|---|---|---|
| Oživit starou sálovku | hotový kód | přesně to, co bylo vyhozeno |
| Jeden večer naživo | hustý zážitek | 18. až 20. hodina má 8–14 lidí za hodinu z ~34 aktivních klubů |
| Zápasy řízené naživo z lavičky | trenér něco dělá i při zápase | nutí být v 18:00 u hry; postaveno a 22. 12. celé vyhozeno |
| **Pět hracích dnů, dva zápasy denně bez řízení (zvoleno 22. 12.)** | rozhodovat jde celý den, záznam kdykoli | delší příprava, stojí na posunu ligy |

Ze staré sálovky se bere: rozpoznání odpovědi na pozvánku, los, trofej, článek. Zápas se počítá vlastním malým
enginem, jedenáctkový `engine/simulation.ts` se nemění.

## Kalendář 2026

| Den | Co |
|---|---|
| hned po nasazení (jinak první xx:30 od 20. 12.), bez ohledu na hodinu | SMS pozvánka s letákem od správce haly, odpověď tlačítkem nebo volným textem |
| so 26. 12. 20:00 | uzávěrka, hned los: skupina, hala, soupeři |
| ne 27., po 28., út 29. 12. ve 12:00 a v 18:00 | čtyři skupiny po osmi, dva zápasy denně a pokaždé s jiným soupeřem |
| st 30. 12. ve 12:00 a v 18:00 | osmifinále Kapra i Salátu, pak čtvrtfinále; kdo osmifinále prohrál, hraje o kapří šupinu |
| čt 31. 12. | nehraje se, Silvestr |
| pá 1. 1. | semifinále 12:00, o 3. místo a finále 18:00 |
| so 2. 1. | volno |

Podmínka: posun kol ze svátků (`POST /api/admin/holiday-break/shift`). Hned po něm to klubům oznámí liga, že vyhověla
žádosti pořadatele: SMS od Předsedy Přeboru (`POST /api/admin/broadcast`) a článek v okresních Zpravodajích
(`POST /api/admin/news/district-article`). Všechny tři endpointy už na produkci jsou, nasazení k tomu není potřeba.

### Kontrola posunu (kopie produkce, 22. 12.)

Posouvají se až kola od 27. 12. (`?from=2026-12-27`), kola 23. a 24. 12. i U21 25. 12. se odehrají v původním termínu. Je to 95 kol
a každé jde přesně o týden, konec ligy taky. Žádný klub nemá dva zápasy v jeden den, liga má dál rozestup 3 až 4 dny, výkopy zůstaly
v 18:00 a U21 hraje pokaždé den po áčku. Hostování, která by skončila mezi 27. 12. a 2. 1. (10), se prodlouží o týden.
Těsné je jen čtvrtfinále poháru 2. 1. ve 12:00: 18 hodin po finále v hale a dva dny před ligou. Návrh: sobota 9. 1. ve 12:00.

### Kolik týmů

Vždy 32, čtyři skupiny po osmi, aby každý odehrál stejně zápasů (nejmíň osm). Ve skupině má tým šest zápasů se šesti různými soupeři, na sedmého se nedostane. Chybějící doplní AI kluby,
o účasti rozhodují přes model; když jich nestačí, správce haly přemluví další. Lidí se vejde 32, kdo dřív přijde; další jsou náhradníci a startovné neplatí.
Každá skupina má svou halu, pátá (Jízdárna) je v záloze.

První čtyři ze skupiny jdou na Zlatého kapra (16 týmů), zbylých 16 na Bramborový salát. O třetí místo se hraje v obou pavoucích.

Pořadí ve skupině: body, vzájemné zápasy, rozdíl skóre, góly, reputace (stejně jako P-Mobile).

## Sestava

- 15 hráčů: brankář, **tři čtveřice** (vesnice nemá fyzičku na dvě), žolík a druhý brankář nebo další hráč.
- Kratší třetí čtveřice projde jen klubu, který po zraněních nemá koho přidat.
- Před každým zápasem se vybírá z celého kádru, nic se nezamyká. Celý kádr tak jde během turnaje protočit.
- Poledne a večer mají každé svou sestavu, obě se pošlou předem (nikdo nemusí být mezi 12:00 a 18:00 online). Bez vlastní večerní sestavy hrají večer titíž jako v poledne.
- Sestava platí každý hrací den, dokud ji trenér nezmění. Kdo vypadne, toho nahradí nejčerstvější ze zbytku kádru.
- Kdo má v poledne volno, ten si do večera odpočine stejně jako lavička.
- AI klub vybírá čtveřice před každým zápasem znovu (model), s ohledem na síly.
- Může někdo vypadnout (tchyně, hory, moc řízku). Ví se to večer předem, trenér má do 11:30 druhého dne čas přeskládat. Kdo to
  neudělá, dostane na jeho místo žolíka.
- Hrají jen hráči áčka a U21 vlastního klubu, zdraví. Hráč na hostování jede s klubem, kde právě hostuje.

### Halové číslo

Technika, přihrávka, střelba, přehled, zkušenost; málo rychlost a síla, výška vůbec. Brankář: chytání a reflexy.
První pokus o váhy (32/20/18/14/8/8) dal na skutečných kádrech jen 1,5 z 8 hráčů mimo běžnou desítku.
Výsledný vzorec přičítá, o kolik fotbalovost převyšuje tělo, a dává **2,8 z 8** (cíl byl 3).

### Nohy

Zásoba sil 0–100 pro každého hráče. Ubývá podle odehraného podílu a výdrže, přes noc se doplní zčásti. Trenér
určuje, jak moc jede první čtveřice: 33/33/33, 45/35/20, 60/30/10. Únava roste
rychleji než čas na palubovce: jízda na první čtveřici se vyplatí v jednom zápase, za pět dnů stojí asi 5 bodů % výher.

## Zápas 4+1, 2 × 10 minut

Spočítá se celý najednou v čase výkopu, jako ligový. Trenér nastaví předem styl a střídání čtveřic zvlášť pro první a druhý
zápas dne, společně oddechový čas, letmého brankáře a večer. Nastavení je zamčené jen chvíli, kdy se zápas odehrává; mezi polednem a večerem jde změnit.

- **Styl:** klepaná > zalezlí > nátlak u mantinelu > klepaná.
- **Oddechák:** jednou za zápas, srazí soupeři tlak. Pokyn předem: po dvou gólech v řadě, nebo když nás tlačí.
- **Letmý brankář:** v posledních dvou minutách, když tým prohrává. Víc šancí na obou stranách, zapíná se předem.
- **Bez pokynů:** styl vybere kapitán (podle vůdcovství).

### Haly

| Hala | Co mění |
|---|---|
| Sokolovna | nízký strop: vysoké míče a síla ve vzduchu neplatí, klepaná je lepší |
| Školní tělocvična | úzká: síla u žebřin, víc oděrek |
| Nafukovačka | 8 °C: nohy ubývají rychleji |
| Kulturák | navoskované parkety: víc kiksů |
| Jízdárna | měkký povrch: rychlost skoro neplatí |
| Velká hala Prachatice | bez zvláštnosti, plné hlediště; vyřazovací část |

## Mezi zápasy

Příhoda chodí jako SMS večer předem v 19:00, odpověď jde poslat do 11:30 (na Silvestra do 17:30), jinak rozhodne kapitán. Nejvýš jedna na klub a hrací den.

- **Černá podrážka:** hráče s nízkou disciplínou správce nepustí. Ponožky (horší technika), nechat ho sedět, nebo SMS
  s prosbou o boty jinému trenérovi turnaje. Když půjčí, vztah trenérů stoupne.
- **Cukroví od kapitánovy mámy:** doplní nohy jedné čtveřici podle výběru.
- **Svařák:** první uklidní zakončení, další kazí techniku. Hráčům do 18 let se nenalévá.
- **Tombola:** 30. 12., los za 100 Kč, nejvýš 10. Míče, sud piva, hotovost, vysavač (nic).
- **Po zápase:** domů / na jedno / do hospody. Víc nálady, míň noh druhý den.
- **Silvestr** (jen semifinalisté): zákaz (horší nálada), do půlnoci, volná ruka (kocovina 1. 1. podle pití hráče).

## Skauti na turnaji (přání uživatele 22. 12.)

- Klub vezme jednoho nebo víc svých skautů. 500 Kč za skauta a hrací den, strhává se po odvedeném dni
  (stejně jako dnešní mise, `SCOUT_MISSION_COST`).
- Vlastní tabulka `golden_carp_scouts`: ve `scout_assignments` smí mít skaut jen jeden hlavní úkol a 41 z 51 skautů ho
  22. 12. mělo. Hlášení jdou do běžných `scout_reports`. Skaut s rozběhnutým úkolem jet může, pondělní práce 28. 12. se mu bez stržení cestovného o týden odloží.
- **Hledat hráče:** po hracím dni nejvýš jeden tip na skauta. Vybírá z hráčů, kteří ten den hráli v turnaji, i z jiných
  okresů. Přednost mají ti, které jde získat: na přestupovém trhu, nespokojení, z AI klubů. Nedoporučí hráče, který by se
  nedostal do sestavy ani do ní nedoroste, ani nikoho nad 35 let. Hodnocení a potenciál jako rozmezí přes `fog.ts` podle kvality skauta, každý
  další den sledování rozmezí zužuje. Tip vede na profil hráče a do Hlášení skautů, odkud jde podat nabídka.
- **Okukovat soupeře:** před každým zápasem (na polední večer předem, na večerní hned po poledním) řekne styl soupeře a která čtveřice má méně noh. Slabší skaut se může splést a řekne,
  jak moc si je jistý.
- Když nikdo za řeč nestojí, skaut to napíše. Tip se nevymýšlí.

## Co si klub odnese

| Co | Kde se projeví |
|---|---|
| Odměna pro každého účastníka hned po vyřazení (`prizes.ts`): Kapr 70/40/25/16 tis., čtvrtfinále 8, osmifinále 4; Salát podle místa od 18 do 2 tis.; vítěz zápasu o kapří šupinu navíc 2 000 Kč; celkem 300 000 Kč. Startovné 1 000 Kč se strhne při losu, a kdo na něj nemá, tomu až z odměny; zbytek platí hlavní sponzor Blatenská ryba | `transactions` |
| Kapr 🐟 u jména v tabulkách do dalšího ročníku | tabulky přes společný díl |
| Trofej | `teams.trophies`, Síň slávy |
| Živý kapr: Blanice / sníst / vana | spokojenost fanoušků / nálada kabiny / jméno maskota na klubovém webu |
| Zlatá šupina, Podběrák, Starej sumec (35+), Plůdek (do 19) | profil hráče |
| Čtveřice, která spolu hrála | dvojice s aspoň šesti společnými zápasy: stávající vztah +5, nejvýš tři nová přátelství na klub |
| Start v hale | počítá se do nespokojenosti „nehraju“ |
| Únava (doplněno 27. 12., při vydání chyběla) | `players.life_context.condition` + `condition_log` se zdrojem `hall`: hráč nemá víc kondice než noh, platí po každém zápase i ráno. Po turnaji se vrací běžnou denní regenerací, do ligy 4. 1. je většina na 100 |
| Kapr ve vaně | řádek v `team_mascots`; vybraným maskotem se stane sám jen v klubu, který žádného nemá |
| Lehké zranění, zhruba každý pátý klub | `injuries` bez `match_id` (cizí klíč vede na `matches`) |

## Kde se to ukáže

- Stránka `/kapr`: přihláška, taktika a sestava na oba zápasy dne, zápasy, skupiny, pavouk, skauti, propozice. Jen díly z `@/components/ui`.
- Odehraný zápas, který trenér neviděl, se po příchodu do hry otevře sám s volbou „Sledovat zápas“ a „Přeskočit na výsledek“,
  stejně jako ligový. Zhlédnutí drží databáze (`home_seen_at`, `away_seen_at`). Push výsledek neprozradí.
- Stránka zápasu je stejná jako ligový záznam (přání uživatele 22. 12.) a skládá se ze stejných dílů (`components/match/replay-parts.tsx`): tabule, obraz, statistiky, přetáčení, pruh s komentářem, osa gólů, sestavy a celý komentář. Liší se jen hala místo hřiště a vlastní hlášky.
- Animovaný záznam ve 2D (přání uživatele 22. 12.): pohled do haly, hráči v dresech běhají, přihrávají a střílí podle skutečných událostí,
  výsledek se neprozradí dřív, než padne.
- Hráči v záznamu vypadají jako ve hře (přání uživatele 22. 12.): výška, váha, stavba těla, účes, vousy a brýle. Tlustý má břicho, klusá pomaleji
  a potí se, čahoun je vidět na první pohled. Na výsledek to vliv nemá, jen na obraz.
- Příjmení je jen pod vlastními hráči diváka, soupeř ho nemá (přání uživatele 22. 12., jména u všech rušila). V cizím zápase ho má jen hráč,
  o kterém je řeč, jinak ten s míčem. Dvě stejná příjmení rozliší začáteční písmeno.
- Hráči běhají jako lidé (přání uživatele 22. 12.): každý vyrazí jindy, rozbíhá se a brzdí podle váhy, couvá, uskakuje do strany, kličkuje, kouká za míčem.
  Střídá se během z lavičky a na ni, nikdo se na místě nepromění v jiného. Čtveřice se drží tři minuty a oba týmy nestřídají celou čtveřici naráz.
- Kamera se přibližuje k šancím a střelci, kdo dal gól, hraje dál ve vánoční čepici. Vítěz jede po zápase mašinku, ve finále se zlatým kaprem nad hlavou.
- SMS od správce haly, od skauta a po zápase od kapitána. Rubrika ve Zpravodaji a SMS od Redakce po finále.
- Rozpis má vlastní kartu turnaje, Dnešní program na Domů ukazuje dnešní zápas v hale.
- Po skupině a před každým dalším kolem přijde SMS se soupeřem a časem. Když za trenéra rozhodl kapitán, přijde SMS, jak.

## Technicky

- Modul `apps/api/src/golden-carp/`: `format.ts` (skupiny, pavouk), `engine.ts` (čistý výpočet zápasu), `roster.ts`,
  `calendar.ts`, `store.ts`, `entries.ts` (přihlášky, los), `play.ts` (výkop, konec, pavouk), `incidents.ts`,
  `scouts.ts`, `ai-plans.ts`, `finish.ts`, `tick.ts` (řetěz fronty), `view.ts`, `clock.ts`.
- Migrace 0349, tabulky bez kaskád a bez cizích klíčů na hráče a týmy (jinak by nešel propustit hráč z turnaje). Identifikátory anglicky.
- Hodinový cron (xx:30) pošle zprávu `golden_carp` do `MATCH_QUEUE` a ta se přeposílá přesně na další termín. Večer ji
  každých deset minut zálohuje hlídač kola. Zápas i platby se zabírají atomicky,
  opakovaná zpráva nic nezdvojí. Zaseknutý zápas dohraje další běh.
- Otevřená textová událost `vanocni_turnaj` se s pozvánkou uzavře jako `replaced`.
- Šablona `vanocni_turnaj` je z `seasonal-events.ts` pryč: po posunu by ji 16. kolo založilo čtyřem ligám až v lednu.
- Přihlášený klub má hrací dny turnaje obsazené i pro přáteláky (`findBusy`), přátelák domluvený dřív se v den zápasu zruší stejně jako u poháru.
- AI kluby: účast i taktiku na každý den rozhoduje model podle povahy trenéra, vhodnosti stylů a posledního stylu soupeře.
  Bez odpovědi modelu platí pravidlo kapitána a zapíše se do logu. Ranní příhody AI kluby nedostávají.
- Zkouška na localhostu: `wrangler dev --var CARP_TEST_CLOCK:1` a posun hodin v CACHE_KV (`carp_test_clock_offset_ms`).

### Animovaný záznam

- `apps/web/src/components/match/hall/`: `stage.ts` (kdo kde kdy má být), `motion.ts` (jak se tam doběhne: setrvačnost, odstupy, střídání), `scenes.ts` (událost → scéna), `broadcast.ts` (časová osa záznamu),
  `body.ts` (míry těla z výšky a váhy), `frame.ts` (klouby podle pohybu), `figure.ts` (postava), `action.ts` (kopy a rozhodčí), `camera.ts` (záběr),
  `crowd.ts` (diváci, kapr, lavičky), `draw.ts` (snímek, míč, jmenovky, efekty), `hall-backdrop.tsx` (kulisa každé haly), `shouts.ts` (nápisy a bubliny), `hall-court.tsx` (komponenta).
- Kdo má v systému vypnuté animace, vidí stálý celek bez kamery a otřesů.
- Pohyb se neukládá, počítá se ze semínka zápasu a minuty: všichni diváci vidí totéž.
- Míč letí tam, kam říká komentář (`spot` z `commentary.ts`): stromeček, bufet, salát, betlém, žebřiny, kůň.

## Co v tom není

Sázky (kurzy jsou stavěné na jedenáctky), 3D hala, mluvený hlasatel.

## Jak se pozná, že je hotovo

- Celý turnaj odehraný na kopii produkce, bez zaseknutého zápasu.
- Simulace na skutečných kádrech. Naměřeno 22. 12.: 6,1 gólu na zápas, silnější tým bere 73 % rozhodnutých zápasů,
  žádný styl nevyhrává proti všem a jízda na první čtveřici se za osm zápasů nevyplatí.
- Každý slib z textů má dohledané místo, kde se zapíše, a místo, kde se projeví.
- Ruční průchod jako trenér na localhostu, desktop i 375 px, s volbami i bez nich.
