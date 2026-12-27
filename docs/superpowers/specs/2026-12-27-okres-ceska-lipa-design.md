# Okres Česká Lípa: návrh (2026-12-27)

Stav: uživatel 27. 12. 2026 vybral variantu B a řekl „teď řeš tu Lípu“. Staví se na větvi `feat/district-ceska-lipa`, jen na localhostu.
Testing a produkce až na výslovný pokyn.

## Proč
O okres Česká Lípa požádal 26. 12. 2026 Josef Roušar jako zakladatel. Uživatel 27. 12. rozhodl, že se okres nachystá:
skutečné reálie (obce i s informacemi k nim, příjmení, sponzoři), liga synchronizovaná s ostatními a přiměřená kvalita hráčů.

## Cíle
- Zakladatel přijde do rozjeté ligy: 14 klubů, odehraných stejně kol jako ostatní přebory, další kolo ve stejný den.
- Všechno místní je skutečné: obce, příjmení, firmy, zajímavosti. Nic vymyšleného.
- Zakladatelův klub je po založení uprostřed ligy, ne na dně: silou kádru i místem v tabulce.

## Co se nedělá
- FC Nekopové se nemění (rozhodnutí uživatele: „Nekopy zatím nech“). Klub dál vede Roušar pod druhým účtem.
- Žádná III. ani IV. třída Česká Lípa. Vznikne sama, až bude přebor plný, jako jinde.
- Klubům z Českolipska se nedoplňuje letošní pohár. Nastoupí v něm od příští sezóny.
- Jednokolová nebo poloviční liga. Uživatel ji zrušil 16. 11. 2026.

## Čím by to bylo špatně, i kdyby to technicky fungovalo
- Liga má jiné termíny nebo jiný počet odehraných kol než ostatní přebory.
- Zakladatel dostane klub, který s nikým nevyhraje, nebo AI kluby tak silné, že nemá šanci (Strakonice 11/2026).
- Text z jihu Čech u klubu z Českolipska (Šumava, ples v Prachaticích).

## Varianty
| | Co to znamená | Proč ano / ne |
|---|---|---|
| A | Jen otevřít okres | Bez úprav kódu, ale 26 kol se do 4. 2. 2027 nevejde. Liga by stála do nové sezóny. |
| **B (vybraná)** | Předem založit 14 AI klubů, dohnat odehraná kola a teprve pak pustit zakladatele | Hraje se hned s ostatními. Chce menší úpravu kódu. |

Variantu B vybral uživatel 27. 12. 2026.

## 1. Data okresu (jedna migrace)
Vzor: `0227_district_strakonice.sql`. Migrace je opakovatelná (`INSERT OR IGNORE`, `WHERE NOT EXISTS`), bez `ON DELETE CASCADE`.
Číslo dostane další volné, dnes 0360.

### Obce
- Všech 57 obcí, `id` ve tvaru `cl-…`, `region` = „Liberecký kraj“. Obyvatelé a souřadnice z Wikidat, velikost podle dosavadních hranic
  (do 1 000 `hamlet`, do 3 000 `village`, do 10 000 `town`, do 20 000 `small_city`, jinak `city`).
- **Informace k obcím** (`villages.flavor_facts`): 4 až 5 krátkých vět na obec, u nejmenších aspoň 3. Zdroj je článek obce na české Wikipedii.
  - První věta je opravdová zajímavost do 150 znaků, protože jen tu ukáže úvodní stránka (`village-fact.ts` vyřazuje věty o obyvatelích,
    první zmínce, poloze a katastru).
  - Další věty: památky, příroda, sport, akce, první zmínka. Nic, co by se dotýkalo žijících soukromých osob.
  - Příklady: Sosnová má autodrom. V Mimoni se jezdí dostihy. Ve Stružnici se na Ploučnici závodí na Stružnické peřeji.
    V Horní Polici se v letech 1894 až 1946 vyráběla jízdní kola, motocykly a automobily. Nový Oldřichov má hasičské muzeum.

### Příjmení
Asi 500 nejčastějších mužských příjmení s četností. Zdroj: prijmeni.cz, oblasti `3501-ceska_lipa` a `3525-novy_bor`, četnosti sečtené.

### Sponzoři (30, krátké názvy)
Uživatel výslovně chce krátké názvy, stejně jako v Písku a Prachaticích. Nejdelší má 14 znaků.

| Skupina | Názvy |
|---|---|
| Sklo | Lasvit, Ajeto, Crystalex, Egermann, Preciosa, Jílek, Novotný Glass |
| Průmysl | Fehrer, Clarios, Festool, Festo, Alstom, Docter, Mitop, Diamo, Intedoor |
| Pivovary, služby | Pivovar Cvikov, Pivovar 66, Regata, Dorda, Havlík, Jurčik, Pila Brniště, Lesy Doksy |
| Hospody | U Bobana, Stará Lípa (Česká Lípa), Pod Habsteinem (Jestřebí), Sokolovna (Nový Bor), U Zlaté lípy (Noviny pod Ralskem), Pohoda (Pertoltice pod Ralskem) |

- Většina firem má podle ARES sídlo v okrese. Lasvit, Crystalex, Egermann, Alstom a Pivovar Cvikov ho mají jinde, v okrese mají provoz.
- Hospody jsou z katalogu Firmy.cz pro okres a u každé je ověřená obec, protože podobné názvy jsou i jinde.
- Řezník a pekárna se v ověřitelných zdrojích nenašly, takže v seznamu nejsou.
- Částky ve stejném rozpětí jako Strakonice (`monthly_min/max` 3 500 až 9 000), prvních 15 na úrovni hlavního sponzora.

## 2. Texty podle okresu
Projít každé místo, kde je v kódu vyjmenované Strakonicko, a doplnit Českou Lípu. Kde záznam chybí, hra použije neutrální text.

- `data/flavor/district-character.ts`: „sklárny kolem Nového Boru, Máchovo jezero a Bezděz, Lužické hory, pískovcové skály a chalupáři“
- `data/flavor/district-pool.ts`, `generators/residence.ts` (blízké obce), `generators/manager-generator.ts` (rodiště trenérů),
  `events/absence-texts.ts`, `events/youth-excuses.ts`, `engine/commentary-templates.ts`, `competition/sponsors.ts`
- `transfers/virtual-teams.ts`, `scouting/outside-clubs.ts`, `scouting/candidates.ts` (kluby a města pro přestupy a skauty)

Omluvenky a komentáře píší o místních věcech: sklárna, směna v Dubicích, Máchovo jezero, chalupáři, Ploučnice.
Texty bez dlouhých pomlček, slovo „obec“, žádné skutečné osoby.

**Okresní ples** je samostatný úkol až po České Lípě (rozhodnutí uživatele 27. 12.). `ball/invite.ts` dnes do sálu v Prachaticích zve
všechny okresy kromě Prahy, takže oprava musí být na produkci dřív, než 8. 1. 2027 ráno odejdou pozvánky. V téhle větvi se nemění.

## 3. Založení ligy
Dnešní nástroje přebor v novém okrese s cizím rozpisem založit neumějí: `createLowerLeague` potřebuje existující přebor
a `startWaitingLeague` hledá vzor jen ve vyšší soutěži téhož okresu.

### Nová funkce: založit přebor nového okresu
`POST /api/admin/ai-clubs/district-league?district=&refLeagueId=&villages=&seed=&dryRun=1`

- Znovu použije díly z `lower-league-setup.ts` (AI kluby, `completeAiClub`, U21, narovnání, navázání po přerušení).
- Odmítne okres, který už přebor má, okres bez dat a obec z jiného okresu.
- Založí „Okresní přebor Česká Lípa“ (`okresni_prebor`) bez rozpisu a s `waiting = 1`. Okres zůstává `preparing`, takže do něj nikdo nemůže.
- Herní datum a hranice sezóny převezme ze vzorové ligy, U21 z její U21.
- `dryRun=1` nic nezapíše a vrátí obce, jména klubů a termíny.

### Úprava: spuštění podle zvolené ligy
`start-league` dostane nepovinné `refLeagueId`. Bez něj se chová jako dnes. S ním vezme termíny z uvedené ligy, i z jiného okresu,
když má stejně kol v téže sezóně. Zbytek zůstává: jedna transakce, U21 o den později, zameškaná kola do fronty.

### Vzorová liga a kluby
- **Vzor:** Okresní přebor Strakonice (`d11cef84-63d2-402d-9c39-960809f5e099`). K 27. 12. odehráno 16 z 26 kol,
  17. kolo 4. 1. 2027 v 18:00, poslední 4. 2. 2027.
- **14 obcí:** Nový Bor, Mimoň, Doksy, Cvikov, Stráž pod Ralskem, Zákupy, Žandov, Dubá, Brniště, Stružnice,
  Horní Libchava, Jestřebí, Kravaře, Svor. Skalice u České Lípy vypadla kvůli dlouhému názvu (přání uživatele). Všechny mají v sezóně 2026/27 skutečný fotbalový klub.
- **Město Česká Lípa zůstane volné pro zakladatele.** Nováček převezme náhodný AI klub a přestěhuje ho do své obce. Kdyby v Lípě klub už stál,
  měla by dva. Stejně se okresní město vynechává i ve III. třídě.

## 4. Kvalita hráčů
Měřítko je průměr nejlepší jedenáctky. Strakonice dnes mají 43 až 62, střed kolem 53 až 55.

1. AI kluby se narovnají podle Strakonic (`league-humans` + `refLeagueId`), U21 podle jejich U21.
2. Cíl pro AI kluby je 47 až 57. Když plán nanečisto vyjde výš, použije se `weaken`. Rozpočet AI klubu nejvýš 60 000 Kč, jako ve Strakonicích.
   Strop se nastaví **až po dohnání kol** (`weaken?shift=0&budgetCap=60000`): kluby za dohnané zápasy dostanou vstupné, ale ne týdenní výdaje.
   Při zkoušce tak Nový Bor vyrostl ze 107 na 320 tisíc.
3. Narovnává se **před** dohráním kol, aby výsledky odpovídaly síle klubů.
4. Zakladatelův klub dostane po založení nový kádr, který sám vychází slabší (nováčci jinde 36 až 43). Hned po založení se narovná
   (`teamIds`, `percentile=0.5`, `refLeagueId` = Strakonice), i jeho U21. Bez `refLeagueId` by byl vzorem sám sobě, protože vzorem jsou
   jen lidské kluby. Lidskému klubu se jen přidává.
5. Cíl je střed lidských klubů ve Strakonicích. Rozpětí 47 až 57 u AI klubů se nastaví tak, aby ten střed ležel uvnitř.
6. Další noví trenéři v okrese se narovnají stejně jako zakladatel, ručně po registraci, jako v listopadu ve Strakonicích.

### Který klub zakladatel dostane
Dnes nováček převezme náhodný AI klub i s jeho body, takže by mohl začínat poslední. V lize, kde ještě není žádný člověk a už se hrálo,
se nově vezme AI klub nejblíž středu tabulky. V ostatních ligách zůstává losování beze změny.

## 5. Dohnání kol
- 16 kol áčka a 16 kol U21, jedno kolo na zprávu po 4 minutách, dohromady asi 2 hodiny 10 minut. Spustit do 14:30, nebo po 19:00
  a nejpozději o půlnoci: ve 2:20 se zálohuje databáze a zprávy zařazené před nočním tickem by po něm hra zahodila jako prošlé.
- Zranění a kondici vyrovnává stávající `catch-up-round.ts`.
- **Odchylka od pravidla „AI kluby vše přes model“:** sestavy v dohnaných kolech skládá automat zápasu, stejně jako v listopadu ve Strakonicích.
  AI trenér s modelem rozhoduje v den zápasu, takže od 17. kola rozhoduje normálně.
- Když se spuštění protáhne za 4. 1., dožene se o kolo víc. Postup se nemění.

## 6. Pořadí na produkci
Každý krok až po souhlasu uživatele a po ověření na localhostu a testingu. Všechno nejdřív s `dryRun=1`.

1. Bod pro návrat (Time Travel), migrace, nasazení kódu přes CI.
2. Založit ligu, zkontrolovat sílu klubů, případně oslabit.
3. Spustit rozpis podle Strakonic, počkat na dohnání a srovnat rozpočty AI klubů na 60 000 Kč.
4. Kontrola podle seznamu níže.
5. Připravit okres a schválit žádost v administraci. Roušarovi přijde odkaz platný 7 dní. Po aktivaci má okres 20 minut jen pro sebe,
   potom se otevře ostatním. Když odkaz nevyužije, okres se po 7 dnech otevře všem.
6. Po založení klubu: narovnat klub i U21, ověřit mandát předsedy.

**Kdo pošle odkaz:** hra e-mail neposílá, administrace jen připraví text. Pošle ho uživatel ze své adresy. Nikdy z info@automatguru.com.
Nejlíp dopoledne, aby šel klub narovnat ještě před kolem v 18:00.

**Návrat zpět:** dokud v lize není člověk, jde smazat stávajícím `delete-league`. Od spuštění ligy ale AI kluby obchodují s ostatními okresy
a po první splátce, hostování nebo podílu z prodeje smazání odmítne. Proto se kontrola a odeslání odkazu dělají hned po dohnání kol.

## 7. Jak poznáme, že je hotovo
- Všech 26 termínů áčka sedí se Strakonicemi, U21 je o 24 hodin později.
- Každý klub má odehráno stejně zápasů jako kluby ve Strakonicích, žádné kolo s prošlým termínem nezůstalo.
- Nejlepší jedenáctky AI klubů jsou mezi 47 a 57, zakladatelův klub je po narovnání do 2 bodů od středu ligy.
- Po dohnání nemá liga vlnu zranění ani hráče s nulovou kondicí.
- Hráčům z jiných okresů nepřišla kvůli dohnaným kolům žádná zpráva ani upozornění.
- V omluvenkách, komentářích, Zpravodaji ani pozvánkách klubu z Českolipska není nic z jihu Čech.
- Stránky Obec, Obce okresu, profil obce, úvodní mapa a `/okres/<slug>` ukazují nový okres správně, na počítači i na mobilu.
- Registrace zakladatele projde celá: žádost, odkaz, účet, klub v České Lípě, mandát předsedy. Zkouší se na localhostu.

## Testy
- Jednotkové a databázové testy nové funkce, `start-league` s `refLeagueId` i bez něj a výběru klubu ze středu tabulky.
- Test dat: 57 obcí, 30 sponzorů, názvy nejvýš 14 znaků, první zajímavost projde `villageFact`.
- Celý průchod na localhostu s kopií dat včetně dohnání kol a registrace.

## Rozhodl jsem sám (jde změnit)
- Město Česká Lípa bez AI klubu, místo něj Kravaře.
- Vzorová liga Strakonice, termínově jsou všechny přebory stejné.
- Z dohnaných kol bude ve Zpravodaji jen přehled výsledků. Články hra o lize bez lidského klubu nepíše (`shouldWriteRoundReports`).
- První člověk v rozjeté lize dostane klub ze středu tabulky.
- Narovnání zakladatelova klubu se spustí ručně po založení, ne automaticky.

## Známé riziko
Roušar povede dva kluby v různých okresech a trh mezi okresy funguje, takže by mezi nimi mohl přestupovat hráče.
Hra umí takové kluby propojit (`club_links`) a obchody mezi nimi zakázat. Bez pokynu uživatele se nic nepropojuje.

## Zkouška na localhostu (27. 12. 2026, kopie produkce z 22. 12.)
- Založení ligy 16 s, 14 klubů se silou 45,8 až 55,4, U21 30,9 až 41,3.
- Dohnáno 16 kol áčka a 16 kol U21. Kondice áčka v průměru 93 %, nikdo na nule, 20 hráčů zraněných. Lidem z jiných okresů kvůli lize nic nepřišlo.
- Zakladatel: žádost, odkaz, účet, klub, předseda soutěže. Dostal 7. místo ze 14, po narovnání má sílu 50,6 (střed vzoru).
  V deseti dalších kolech získal 15 bodů, osmé nejlepší číslo ligy.
- Druhý hráč prošel průvodcem na webu. Bez narovnání má sílu 37 a z deseti kol 2 body, narovnání dalších nováčků je tedy nutné.
- Noční tick a 17. až 26. kolo doběhly. Stránky okresu, obce, sponzorů, grémia a ligy zkontrolované, okres, obec a liga i na šířce 375 px.
- Po výměně Skalice za Svor založená liga znovu na čisté kopii: áčka 45,7 / 50,5 / 55,4 (nejslabší, střed, nejsilnější), Strakonice 42,8 / 52,3 / 61,3.
  U21 30,8 / 36,2 / 41,3, Strakonice 28,5 / 34,9 / 43,7. Kola se s touto sestavou obcí znovu nedohrávala.
