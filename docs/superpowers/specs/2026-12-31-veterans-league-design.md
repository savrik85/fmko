# Liga veteránů: návrh

Schváleno v chatu 31. 12. 2026 („ok tak dáme 33+“, „ok“ k částkám a třem skupinám). Odměny kromě peněz přibyly na přání
„potřebuji, aby to bylo motivační tam ty hráče posílat“, uživatel je dostal napsané před stavbou. Místní názvy výběrů
přibyly na přání „ať si každá ta reprezentace zvolí nějaký název, ideálně nějaký lokální“.

Vedoucí výběru, jeho volba, nominování, sestava a přejmenování byly v prvním návrhu navíc. Uživatel je nechtěl a 31. 12. je
zrušil: výběr skládá jen hra a manažer rozhoduje, jestli svého hráče pustí. Nevracet.

## Proč

Hráči od 33 let dnes klubu nic zvláštního nepřinášejí a po sezóně jsou první na řadě ve dvojicích „Kdo zůstane?“.
Liga veteránů jim dá vlastní soutěž a manažerovi skutečné rozhodnutí: pustit svého hráče do výběru ligy, nebo ne.

Jednorázový „výběr okresu“ (732c12b3) jsme 21. 11. vyhodili, protože klubům skoro nic nepřinesl.
Proto tady musí mít puštění i odmítnutí následek.

## Čísla, ze kterých návrh vychází (soupisky na produkci 31. 12. 2026)

- 11 hrajících lig, 154 klubů, z toho 103 s manažerem. Hráčů 33+ je 743, ve Schwan lize nejmíň (36).
- Bez hráče 33+ je jediný klub s manažerem.
- Při nejvýš dvou hráčích z klubu má každá liga aspoň 23 zdravých, na 16 míst tedy jde aspoň sedmkrát odmítnout.
- Po odchodech „Kdo zůstane?“ jich bude pořád dost (Schwan liga odhadem 28).
- Z nejlepších 16 v lize patří zhruba čtyři z pěti do nejlepší jedenáctky svého klubu, puštění tedy něco stojí.

## Pravidla

**Kdo hraje.** Každá hrající liga dospělých postaví jeden výběr. Zavřené a čekající ligy ne.

**Skupiny.** Ligy se seřadí podle síly nejlepší jedenáctky hráčů 33+ (nejvýš dva z klubu) a rozdělí po čtyřech
(nejmíň 3, nejvýš 5). Ve skupině hraje každý s každým dvakrát, v pětičlenné jednou. Teď vycházejí tři skupiny a šest sobot.

**Název výběru.** Každý výběr má od začátku místní jméno (Zlatá stezka, Pražský orloj, Strakoničtí dudáci…), v okrese
vybírá první nejsilnější liga. Dva výběry se stejně nejmenují. Jméno výběru zůstává i do dalších sezón. Místní jména mají přesně vyjmenované okresy, ostatní dostanou
„Stará garda <okres>“. V textech stojí před jménem vždy slovo „výběr“, aby sedělo sloveso i u jmen v množném čísle.

**Nominace.** 16 hráčů a pořadí náhradníků. Aspoň 33 let, nejvýš dva z klubu, aspoň dva brankáři, ne na hostování. Vybírá hra
podle hodnocení, ke kterému přičte nebo odečte průměrnou známku a formu z posledních 20 zápasů za klub (`nominationScore`). Známka se
měří s běžnou známkou na stejném místě: celá známka nad průměrem = 10 bodů, naplno od 10 zápasů, plná forma = 4 body. Kdo nehrál,
má jen hodnocení. Stejně se staví jedenáctka na zápas (`startingEleven`) a stránka ukazuje tu samou. Když brankář 33+ chybí, bere se nejstarší mladší.

**Puštění hráče.** Klubu přijde SMS s volbou „Pustit“ a „Nepustit“. Bez odpovědi hráč jede. Rozhodnutí jde kdykoli změnit,
platí pro další zápas. Odpovědět jde i vlastními slovy a jen o jednom z hráčů („Hájka nepustím“). Po posledním zápase výběru
už se nerozhoduje a vlákno v Telefonu se zavře. Za odmítnutého, zraněného nebo prodaného jde další náhradník.
Za AI kluby rozhoduje AI trenér přes model.

| | Pustit | Nepustit |
|---|---|---|
| Klub | za každý zápas, do kterého hráč nastoupí, 1 000 Kč, +2 přízeň obce a o 2 % rychlejší trénink hráčů do 21 let (áčko i U21, nejvýš 20 %, do konce sezóny) | nic |
| Hráč | lepší nálada | horší nálada |
| Riziko | v sobotu ztratí kondici, může se zranit, liga hraje v neděli nebo v pondělí | žádné |

**Přednost klubu.** Když klub hraje v den zápasu výběru ligu nebo pohár, jeho hráč zůstane v klubu a jede náhradník.

**Když nominovaní nestačí.** Hra přizve na volné místo nejlepšího dalšího hráče ligy od 33 let a jeho klubu se zeptá předem
jako u nominovaných.
Klubu, který už dva hráče nepustil, o dalšího nežádá. Mladší brankář jede, jen když starší žádný nemůže.

**Zápas.** V sobotu v 15:30, odehraje se sám. Nastoupí nejlepší jedenáctka z těch, kdo jedou. Karty ani statistiky se do ligy nepočítají. Hráč sbírá zkušenosti jako v poháru.

**Odměny.** Vítěz skupiny 100 000 / 70 000 / 50 000 Kč (1. / 2. / 3. skupina), druhý vždy polovinu. Částka se rozdělí
rovnou mezi kluby ligy podle startů jejich hráčů, kdo nikoho nepustil, nedostane nic. Přes pokladnu nejde: ta výši odměn
klubů nezvedá, jen je umí krátit (`season/season-rewards.ts`), takže by z výhry kluby nic neměly. Kluby, jejichž hráči
nastoupili za vítězný výběr, dostanou pohár do vitríny a +2 k reputaci.
Když vyjde jen jedna skupina (na testu čtyři ligy), texty o skupině nemluví a vítěz vyhrál celou soutěž.

**Proč zrovna tyhle odměny.** Ověřeno v kódu, co má ve hře opravdový dopad: přízeň obce zvedá týdenní dotaci a otevírá
příspěvky obce na trávník a zázemí, rychlejší trénink mladých je vidět na jejich růstu. Vyřazené jako slabé nebo neviditelné:
spokojenost fanoušků, respekt trenérů, přízeň sponzora, vztah hráče k trenérovi.

**Kdy.** Začíná s novou sezónou: za 7 dní vyjdou nominace, pak aspoň 4 dny na odpověď a pak nejbližší sobota.
První ročník v sezóně 3 začíná už v lednu 2027 a je zkrácený: každý s každým jen jednou, tři soboty
(`POST /api/admin/veterans/start?once=1`), ať na něj nečeká přelom sezóny.
V sobotu nehraje žádná spuštěná liga (hrací dny přebírá od vzorové), hraje se jen pohár v poledne. Soboty, kdy je v poháru
víc než 32 klubů, se proto vynechají, v pozdějších platí přednost klubu. Vynechá se i vánoční přestávka.
Do běžící sezóny 3 se nevkládá.

## Co hráč hry uvidí

- Stránka **Liga veteránů**: tabulky skupin, rozpis a výsledky, výběr mojí ligy, moji nominovaní s tlačítky Pustit / Nepustit.
- Statistiky: střelci, asistence, známky, zákroky, čistá konta, karty a tabulka všech hráčů. Počítají se z uložených zápasů.
- Stránka každého výběru: kdo za něj jede (hodnocení, kondice, góly, asistence, karty, známka), umístění a zápasy. Vede na ni tabulka, zápasy i Rozpis.
- Detail zápasu se sestavami, góly a známkami.
- Zpravodaj: vlastní rubrika s článkem po každém kole.
- Na konci jeden společný článek a SMS od Redakce Zpravodaje.
- SMS jen když se něco týká mého klubu: začátek, nominace, po každém zápase jak hráč hrál a co z toho klub má, konec soutěže.
- Zápasy výběru v Rozpisu, v Kalendáři a v den zápasu na domovské stránce, starty hráče na jeho profilu.
- Správa hry: založit ročník hned, posunout ho na další krok, zrušit ho.

## Co se nedělá

Žádné nové hodnocení hráčů, žádné startovné, žádné vyřazovací boje, žádná povinnost být u toho v určitou hodinu.
Produkce jen po zvláštním souhlasu.

## Stavba

**Data (migrace 0372).** Výběr není klub, nemá tedy řádek v `teams`. Vlastní tabulky: `veteran_cups` (ročník a jeho fáze),
`veteran_squads` (výběr ligy, skupina, umístění), `veteran_players`
(pořadí nominace `place`, přizvaní hrou `called_up`, rozhodnutí klubu, zápasy a góly) a `veteran_matches`. Vlákno SMS má pevné id `vl-<ročník>-<klub>`.
Žádné ON DELETE CASCADE a žádný odkaz na `players`, jinak by nešlo hráče z kádru smazat.

**Co je na řadě** zjistí krok z databáze a hodin (`veterans/tick.ts`), volá ho hodinový cron v xx:30. Zápas = jedna zpráva
do fronty. Každý krok s následky jde přes `runOnce` (zápis kroku a následků v jedné dávce), takže opakovaný ani souběžný
běh nic nezdvojí. Zmeškaný zápas dohraje další hodina.

**Kdo jede.** Pořadí nominace je seznam 16 + až 8 náhradníků, za ním hráči přizvaní hrou. Kdo jede, se počítá znovu pro každý
zápas na jediném místě (`loadSquadState` a `travellingSquad`): za chybějícího jde první náhradník na stejném místě. Když se klub
rozmyslí nebo se hráč uzdraví, místo dostane zpátky. Odmítnutí patří klubu: platí, i když hráč z nominace mezitím vypadl,
a po přestupu se rozhoduje znovu.

**Zápas** hraje běžný engine (`simulateMatch`) na neutrální půdě s řádky hráčů ze všech klubů. Zapíše se výsledek, průběh,
sestavy a známky do `veteran_matches`, hráčům kondice, nálada a zranění v jejich klubu, klubu odměna za start. Do
`match_player_stats` ani `player_stats` nic, z nich se počítá forma a ligové statistiky. Zranění bez `match_id`
(cizí klíč na ligové zápasy).

**SMS** podle plesu: vlákno „Výběr veteránů“ na klub, volby `vet|<hráč>=1|…`, odpověď přes `routes/messaging.ts`.

**AI kluby** rozhodují v hodinovém kroku AI trenéra přes model; bez platné odpovědi se nic neuloží, zkusí se za hodinu
a hráč zatím jede jako u klubu, který mlčí.

**„Kdo zůstane?“** platí pro veterány stejně jako pro ostatní. Ochrana byla v prvním návrhu a uživatel ji zrušil:
místo veteránů by do dvojic šli mladší hráči, takže by pro klub byla nevýhoda.

**Konec sezóny** počká, než soutěž skončí (stejná brána jako u poháru). Novou založí fáze `veterans` v přechodu sezóny.
Zrušený ročník konec sezóny nebrzdí a v téže sezóně jde založit další.

**Web.** Stránka `/veterani`, výběr `/veterani/[id]`, detail zápasu na stávající
`/zapas/[id]`.
