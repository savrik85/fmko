# Okresní fotbalový ples

Stav: schválený 26. 12. 2026. Plán stavby: `docs/superpowers/plans/2026-12-26-district-ball.md`.

## Proč

Ples je dnes jedno tlačítko v Událostech se dvěma volbami: velký (+3 000 Kč, +10 reputace) a skromný (+6 000 Kč, +3 reputace).
V Praze má tři volby (velká party +5 000 Kč, +10 reputace, +10 nálada a −15 kondice; pivko v hospodě; nic).
Každý klub si ho odklikne sám, výsledek je předem napsaný a nikdo při tom nikoho nepotká. V datech z 22. 12. čeká u 39 klubů.

Nově je to jeden společný večer. Trenéři rozhodnou předem, hra ho odehraje a druhý den si každý přečte, co jeho lidi vyvedli,
kolik klub vydělal a kdo si s kým sedl nebo nesedl.

**Neúspěch by byl:**
- trenér, který musí být v určitou hodinu u hry,
- slib v textu, který nemá ve hře dopad,
- kopie listopadové pouti s jiným názvem,
- klub, který přišel, a nic o sobě nečetl,
- rozbité ligové kolo kvůli kocovině.

## Co se bere z pouti a co je nové

Pouť ve Vacově (1. 11.): pozváno 22 klubů, odpovědělo 14, přišlo 14 trenérů a 62 hráčů. Model napsal 7 scén a **5 ze 14 klubů, jejichž
trenér přišel, v žádné nebylo**. Pozvánka přišla jen den předem.

| | Pouť | Ples |
|---|---|---|
| Pozvánka | den předem | týden předem |
| Rozhodnutí | s kluky, sám, nejdu | k tomu cena do tomboly a host u stolu |
| Peníze | žádné | lístky a tombola |
| Sponzor, starosta | ne | host u tvého stolu |
| Scény | jedna dávka za celý okres | po stolech, každý klub má aspoň jednu |
| Dohra | článek | článek a volba krále plesu |
| Vztahy mezi hráči | ne | může vzniknout kamarádství nebo rivalita v kabině |

## Zvážené cesty

| Cesta | Pro | Proti |
|---|---|---|
| Nechat tlačítko, jen přidat volby | nejmíň práce | pořád každý sám, pořád předem známý výsledek |
| Spustit pouť znovu pod názvem Ples | hotový kód | bez peněz a hostů, třetina klubů bez scény, zdvojení |
| **Ples jako druhý typ okresní akce (zvoleno)** | společný večer, stojí na hotových dílech, opraví i chyby pouti | víc práce, potřebuje migraci |

## Kdy

| Den | Co se děje |
|---|---|
| pá 8. 1. dopoledne | pozvánka v Telefonu, oznámení na mobil |
| do pá 15. 1. 18:00 | odpověď, cena do tomboly a host; jde to kdykoli změnit |
| čt 14. 1. 19:00 | jedno připomenutí tomu, kdo neodpověděl |
| **pá 15. 1. večer** | ples |
| so 16. 1. od 9:30 | zpráva z plesu, peníze, reportáž, hlasování o králi |
| ne 17. 1. 20:00 | konec hlasování |
| po 18. 1. od 9:30 | král plesu ve Zpravodaji |

**Proč pátek, a ne sobota:** po posunu ligy hraje III. třída Prachatice (14 lidských klubů) v neděli 17. 1. a ostatní v pondělí 18. 1.
Po sobotním plese by 14 klubů šlo s kocovinou rovnou na zápas. V pátek mají všichni aspoň jeden den na vyspání. Áčko v pátek nehraje nikdo,
jen některé U21, a ty se odehrají samy. Pohár se hraje v sobotu ve 12:00, ale semifinále vychází po posunu ligy až na 23. 1.
Kdo si na sobotu 16. 1. domluví přátelák, hraje ho s kocovinou, to je jeho volba; přáteláky se kvůli plesu neblokují.

Termíny jsou z kopie dat z 22. 12. a posunu ligy o týden. Před spuštěním se ověří na produkci. Pozvánka musí odejít 8. 1.; když ples do té doby
nebude nasazený, hledá se jiný termín. Posun o týden nejde, v sobotu 23. 1. je semifinále poháru.

## Kdo jde

- Jen lidské kluby. AI kluby se okresních akcí neúčastní.
- **Prachatice (28), Strakonice (2) a České Budějovice (3) mají ples společný**, v kulturním domě v Prachaticích. Se dvěma trenéry by
  ples ve Strakonicích nebyl.
- **Praha (6) má vlastní.**

**Když přijde málo lidí,** ples se nezruší, jen se zmenší. Od tří trenérů výš se hraje všechno. S jedním nebo dvěma je jeden stůl,
tombola se nekoná (cena se nestrhne) a král se nevolí. Když nepřijde nikdo, klubům se nic nestrhne a pořadatel napíše, že se nesešlo dost lidí.

## Co trenér rozhoduje

**1. Účast**, tlačítkem nebo vlastními slovy v SMS:

| Volba | Co přinese | Co riskuje |
|---|---|---|
| Jdu s klukama | 3 až 6 hráčů, každý z nich jistě +4 nálada, šance na nová kamarádství, všechny lístky | kocovina, rvačka |
| Jdu sám | host u stolu, tombola, žádná kocovina | bez kluků se prodá o třetinu lístků míň, nikomu nestoupne nálada a klub nemá kandidáta na krále |
| Nejdu | nic | může tam jít nejvýš pár pijáků na vlastní pěst |

**2. Cena do tomboly:** nic, drobnosti za 500 Kč, pořádná cena za 1 500 Kč. **Ekonom** ji sežene levněji, podle schopností o 20 až 50 %.

**3. Host u stolu:** hlavní sponzor, starosta tvé obce, nebo nikdo. Jen jeden, takže je to volba. Sponzora má 37 z 39 klubů, starostu všechny.

Kdo neodpoví, nic neztrácí: bere se to jako „nejdu“. Když má šéfa fanklubu, ten za klub prodá aspoň polovinu lístků.

```
Telefon                              Události
┌──────────────────────────────┐     ┌──────────────────────────────┐
│ Výbor plesu                  │     │ FOTBALOVÝ PLES       pá 15.1.│
│ Pátek 15. 1., kulturní dům   │     │ Kulturní dům Prachatice      │
│ Prachatice. Kapela, tombola, │     │                              │
│ sál je zamluvený. Přijdeš?   │     │ Kdo půjde                    │
│                              │     │ [S klukama] [Sám] [Nejdu]    │
│ [Jdu s klukama]              │     │ Cena do tomboly              │
│ [Jdu sám]                    │     │ [Nic] [500 Kč] [1 500 Kč]    │
│ [Nejdu]                      │     │ Host u stolu                 │
│                              │     │ [Sponzor] [Starosta] [Nikdo] │
│ Platí. Ještě tombola a stůl: │     │                              │
│ [Otevřít Události]           │     │                    [Uložit]  │
└──────────────────────────────┘     └──────────────────────────────┘
```

## Peníze

- **Lístky:** klub jich prodá 10 % průměrné domácí návštěvy z posledních pěti zápasů, nejmíň 10 a nejvýš 60. Z lístku má 50 Kč,
  zbytek jde na sál a kapelu. **Šéf fanklubu** prodá podle schopností o 20 až 50 % víc. Průměrný klub (349 diváků) dostane asi 1 750 Kč.
- **Tombola:** za každý prodaný lístek v sále se utratí 30 Kč za losy. Dělí se mezi kluby, které daly cenu, podle její hodnoty,
  nejvýš trojnásobek ceny (simulace 26. 12.: bez stropu by jediný dárce dostal až 39 000 Kč).
  Když dá cenu málo klubů, vrátí se víc, když skoro všechny, spíš se prodělá. Klub to dopředu neví.
- Cena do tomboly se strhne až v den plesu. Do té doby se nic neplatí a volbu jde změnit.
- **Cíl:** běžný klub vydělá 1 500 až 3 000 Kč, nejlepší kolem 5 000 Kč. Dnešní tlačítko dá 3 000 nebo 6 000 Kč bez práce a bez rizika.

## Co se na plese stane

Přítomní se rozsadí ke stolům po třech až pěti klubech. Rivalové a spojenci se dávají k sobě, ať se něco děje. Každý stůl napíše model zvlášť,
2 až 4 scény. **Kód hlídá, že každý klub, jehož lidé přišli, je aspoň v jedné scéně.**

**Ples se koná vždycky, i když model selže.** Stůl, který se nepovede ani na třetí pokus, dostane krátkou větu bez zvláštních následků.
Peníze, tombola a jistá nálada se počítají bez modelu, takže o ně nikdo nepřijde.

| Kdo | Dopad | Meze |
|---|---|---|
| Hráč | nálada, kondice, vztah k trenérovi, kocovina | stejné meze jako u pouti |
| Hráč | zranění, stopka | **za celý ples** nejvýš 2 lehká zranění a 1 stopka, ne za stůl |
| Dva spoluhráči | nové kamarádství od piva, nebo rivalita | nejvýš jedno na klub; v kabině to potom každý týden hýbe náladou |
| Trenéři | respekt a napětí mezi nimi | jako u pouti |
| Sponzor u stolu | náklonnost ke klubu +4, s pořádnou cenou do tomboly +6 | když se tvoji lidé u stolu poperou, −4 |
| Starosta u stolu | stejně, a to u něj osobně; u obce jako celku polovina, z té se počítá týdenní příspěvek obce | stejně |
| Klub | +3 reputace za účast trenéra | |

Kvůli plesu žádný hráč nevynechá zápas (kromě té jedné stopky a zranění).

## Král plesu

V sobotu dostane každý trenér, který přišel, SMS se 4 až 6 kandidáty: hráči, kteří večer něco předvedli, z každého klubu nejvýš jeden.
Pro svého hlasovat nejde. Při shodě rozhodne los, bez hlasů vybere krále pořadatel.
Král má +10 náladu a jeho klub +3 reputace. Stačí dva kandidáti; když se nesejdou ani ti, volba se nekoná.

## Kde to trenér uvidí

- **Telefon:** pozvánka, potvrzení, v sobotu zpráva „co tvoji lidi vyvedli“ s výdělkem.
- **Události:** karta s volbami, po plese scény s tvářemi hráčů a rozpis peněz.
- **Zpravodaj:** reportáž nahoře v listu všech lig, SMS od Redakce s odkazem, v pondělí král.
- **Finance:** lístky, tombola a cena jako tři řádky.

## Co se u toho opraví na okresních akcích

1. Akce se zruší už po druhém nepovedeném pokusu, má až po třetím.
2. Zrušená pouť (nebo jiná akce bez peněz) klubům nic nenapíše. Nově přijde omluva pořadatele. Plesu se to netýká, ten se koná vždycky.
3. Když běh spadne uprostřed vyhodnocení, akce zůstane viset navždy. Nově se po hodině vrátí a dokončí, následky se nezapíší dvakrát.
4. „Zítra“ a ikona pouti jsou napsané natvrdo. Nově se řídí datem a typem akce.
5. Připomínka se posílá bez ohledu na datum akce, takže by u týdenní pozvánky chodila každý den.

## Co se zruší

Staré tlačítko „Fotbalový ples“ (i pražské). Čekající se zavřou jako nahrazené, podobně jako vánoční turnaj u Zlatého kapra. Zmizí z Událostí,
z odznaku v menu i z oznámení po kole. Zavřít jen řádky v databázi nestačí: odznak (`routes/game.ts:999`) a oznámení (`season/league-round.ts:1188`)
čtou i šablony a popisek nahrazené události je napsaný natvrdo na Zlatého kapra (`udalosti/page.tsx:293`).

## Co návrh nedělá

- Nepřidává živé hraní, tancování ani minihru.
- Nepřidává novou vlastnost hráče.
- Neúčastní se AI kluby.
- Nesahá na svatby, které mají vlastní pravidla.

## Rozhodnutí na staviteli

- Tabulky a migrace (jen přidávací, bez kaskády): typ akce, více okresů u jedné akce, cena, host, vyúčtování, kandidáti a hlasy.
- Vyhodnocení běží v hodinovém běhu Telefonu, ne v nočním, aby nikomu nechodily zprávy ve čtyři ráno.
- Rozdělení práce do fronty, aby jeden běh nečekal na šest stolů po sobě.
- Spouštění: samo každou sezónu, první pátek po 20. kole, kdy žádné lidské áčko nehraje ligu ani pohár ten den ani den potom. K tomu ruční spuštění v adminu a vypínač.
- Znění textů, bez dlouhých pomlček, hráči i hosté podle skutečných jmen.

## Ověření před nasazením

- Simulace peněz nad kopií produkce: rozdělení výdělku všech 39 klubů při účasti 40, 65 a 90 %, zvlášť Praha se dvěma až šesti kluby. Když medián nebude 1 500 až 3 000 Kč, upraví se sazby.
- Simulace následujícího kola: kluby, které šly s klukama, nesmí kvůli plesu ztratit v průměru víc než 5 % kondice jedenáctky.
- Celý průběh na localhostu se skutečným modelem, počítač i 375 px: pozvánka, změna názoru, uzávěrka, zpráva, hlasování, král.
- Pád uprostřed vyhodnocení a opakované spuštění: nic se nesmí zapsat dvakrát.

## Rozhodnutí při stavbě

Kde se hotový ples liší od návrhu výše nebo kde návrh mlčel.

**Pozná to hráč**
- Tombola vrátí nejvýš trojnásobek hodnoty ceny. Bez stropu by jediný dárce vydělal až 39 000 Kč.
- Cena a host se vybírají jen v Událostech. SMS mění jen to, s kým trenér jde, cenu a hosta nechá.
- Klub, který přibyl po ohlášení, dostane pozvánku dodatečně až do uzávěrky. Nový trenér převzatého klubu dostane vlastní a volbu po předchůdci nezdědí.
- „Nikdo nepřišel“ znamená, že nepřišel žádný trenér. Hráči bez trenéra ples sami nedělají a šéf fanklubu lístky neprodá.
- Při jednom nebo dvou trenérech sedí u stolu jen jejich lidé.
- Klub bez peněz na cenu ji nedá, v tombole není a dozví se to. Do minusu ho ples nepošle.
- Jak dopadla volba krále, se dozví SMS každý trenér, který přišel.
- Nejasné jméno v hlasovací SMS se nepočítá, výbor se zeptá znovu.
- U stolu je nejvýš 5 scén (návrh měl 4), aby se vešel každý klub. Do novin jde nejvýš 10 scén, od každého stolu aspoň jedna. Všechny svoje scény má klub v Událostech.
- Zranění a stopku dostane předem jen pár vylosovaných stolů, ať text neslibuje nic, co strop večera zahodí.
- Ve scéně je jen ten, koho text jmenuje, a jen on nese následky. Jméno na začátku věty platí, když člověka uvedl i model nebo u něj stojí křestní jméno (Malý, Král a Veselý jsou i obyčejná slova).
- Rvačka platí, jen když ji text opravdu popisuje. Hosta naštve jen klub, jehož lidé se prali.
- Karta ukazuje reputaci, kterou klub opravdu dostal. Silným klubům ji hra krátí na +1 nebo +2.
- Krátká zpráva z okresu se ve Zpravodaji láme do jednoho sloupce a rubrika má místo pouti 🎉.
- Pražský sál se jmenuje „Národní dům Smíchov“.

**Pod kapotou**
- Každý krok večera se zapisuje jednou i se svými následky, jedna zpráva fronty je jeden krok. Peníze se vyplácejí před reportáží, ať v ní je skutečná tombola.
- Vztahy trenérů se mění nejvýš jednou. Při pádu přesně mezi krokem a zápisem se jeden vztah nezmění.
- Stůl má u modelu čtyři pokusy (hned, po 1, 10 a 30 minutách), první dva musí mít scénu pro každý klub. Potom nastoupí náhradní věta.
- Úvod reportáže píše model zvlášť až ze scén všech stolů.
- Ples a dokončení rozdělaných akcí spouští `index.ts` hodinovým cronem, testovací hodiny jsou společné se Zlatým kaprem.
- Ruční ohlášení v adminu platí pro oba kraje a jen jednou za sezónu.

**Odloženo (drobnosti)**
- Dva běhy ve stejnou chvíli můžou poslat SMS Redakce dvakrát. Když model nenapíše úvod oběma krajům, mají stejný titulek.
- Host, který má klub na stovce (dva starostové ze 115), dostane v textu +4, i když se už nemá kam zvednout.
- Utnutý běh může klub připravit o upozornění na pozvánku nebo připomínku. SMS v Telefonu zůstane.
- Staré tlačítko „Fotbalový ples“ se zavírá až při ohlášení plesu.
- Připomínka odchází v 19:30, ne v 19:00.
- Před nasazením ověřit, že na cílové databázi nevisí pouť ve stavu `resolving`.
