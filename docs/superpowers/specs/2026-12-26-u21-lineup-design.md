# Sestava U21: trenér řekne, kdo musí hrát

Stav: schváleno a postaveno (27. 12. 2026). Směr schválil uživatel ve výběru funkcí: „na stránce U21 formace a až 5 hráčů,
kteří musí hrát, zbytek se doplní sám“.

## Proč

Mladí rostou podle odehraných minut, ale trenér dnes nemá jak ovlivnit, kdo je dostane. V kopii dat je 1 879 sestav U21
a všech 1 879 složil automat: vždycky jedenáct nejlepších podle celkového hodnocení. Šestnáctiletý talent s nižším číslem
tak sedí na lavičce celou sezónu a trenér na to může jen koukat. Kádry U21 lidských klubů mají v průměru 19 hráčů
(9 až 30), je tedy z čeho vybírat.

## Cíl

- Trenér jednou nastaví, koho chce v U21 vidět hrát, a platí to do odvolání. Nemusí se o to starat před každým kolem.
- Kdo nastavení nechá prázdné, nepozná rozdíl.

Nechceme: druhou plnou sestavu s taktikou, pokyny a lavičkou na každé kolo. To už je v áčku a byla by to jen práce navíc.

## Jak to bude fungovat

Na stránce **U21, záložka Kádr**, pod nejbližším zápasem karta **Sestava U21**:

- **Formace:** „Podle hráčů“ (dnešní stav), nebo jedna z formací, které umí automat.
- **Musí hrát:** až 5 hráčů z kádru U21. Vybírá se přímo v seznamu kádru.
- Pod tím věta, co z toho pro příští zápas vychází: kdo z vybraných nastoupí a kdo ne a proč (zranění, trest, volno).
- Tlačítko **Uložit** dole.

Pravidla:

1. Vybraní nastoupí v základu, pokud můžou. Zraněný, potrestaný nebo omluvený se přeskočí, výběr mu ale zůstane.
2. Každý hraje na své pozici. Když je vybraných na řadu víc, než formace unese, hraje ten navíc na nejbližší jiné řadě.
   Na to karta předem upozorní. Dva brankáři vybrat nejdou.
3. Zbytek jedenáctky doplní automat jako dnes, nejlepší první.
4. Kdo odejde z U21 (povolání do áčka, přestup, věk), z výběru sám zmizí.
5. Platí pro ligové zápasy U21. Uzávěrka je začátek zápasu, změnit výběr jde kdykoli předem.

## Co to udělá se hrou

- Vybraní dostanou minuty a s nimi růst. To je smysl celé věci.
- Slabší sestava prohrává častěji. To je cena za výchovu a trenér ji uvidí v tabulce.
- Hráči U21 na lavičce si dál nestěžují, tak jak to je dnes.
- AI kluby se nemění.

Před stavbou se simulací ověří: o kolik víc minut a růstu za sezónu dostane vybraný hráč a kolik bodů stojí pět slabších
hráčů v základu. Když by výběr pěti nejslabších neznamenal v tabulce žádný rozdíl, je potřeba to říct a upravit.

## Možnosti, které jsem zvažoval

| Varianta | Pro | Proti |
|---|---|---|
| **Až 5 hráčů a formace, zbytek automat** (doporučuji) | jednou nastavit a hotovo, řeší přesně ten problém | nejde určit střídání |
| Plná sestava jako v áčku | úplná kontrola | práce navíc každé kolo, rozhodování, které málokdo chce dělat dvakrát |
| Volba „hrajou mladší“ místo jmen | jedno kliknutí | trenér nemůže podpořit konkrétního kluka, o kterého mu jde |

## Technicky

- Nová tabulka `u21_lineup_rules` (tým U21, formace, výběr hráčů, čas změny). Přidávací migrace, bez kaskády.
- `pickAutoEleven` (`engine/auto-lineup.ts`) dostane seznam hráčů, kteří mají přednost, a případně pevnou formaci. Používá
  se při skládání sestavy i při přestavbě v den zápasu, kdy jsou známé omluvenky (`match-runner.ts`), takže obě cesty dají stejný výsledek.
- API `GET` a `PUT /teams/:teamId/u21/lineup`, jen vlastní klub.
- Upozornění den předem dnes píše „Sestava se složí sama.“ Kdo má výběr, uvidí „V základu: Novák, Dvořák a Svoboda.“,
  a když někdo z nich nemůže, napíše to.

## Ověření

Testy výběru (plná řada, dva brankáři, zraněný, odešlý hráč, méně než 11 lidí), odehrané kolo U21 na localhostu
s vybranými hráči a kontrola minut, Chrome na počítači i 375 px, cizí klub a neplatný výběr.

## Naměřený dopad (27. 12. 2026)

Skutečný engine, data z 22. 12., 39 lidských U21, 26 kol, 20 280 zápasů na variantu:

| Varianta | Body za 26 kol | Skóre na zápas | Minuty vybraných | Růst vybraného za 26 kol |
|---|---|---|---|---|
| dnešní automat | 37,2 | 1,92 : 1,88 | | |
| 5 nejslabších musí hrát | 33,8 (−3,4) | 1,76 : 2,06 | 36 → 71 | 2,2 → 4,3 bodu |
| 5 největších talentů musí hrát | 36,5 (−0,7) | 1,86 : 1,89 | 56 → 66 | 3,6 → 4,3 bodu |

Výběr má skutečný přínos i cenu, pravidla se proto neměnila.

## Co se při stavbě změnilo

- Hráči se vybírají v okně otevřeném z karty (kádr po řadách), ne v rozbaleném řádku seznamu.
- Výpočet jedenáctky je ve sdíleném balíku, takže karta ukazuje totéž, co pak nastoupí.
- V kalendáři U21 visí neodehraná kola první sezóny. Příští zápas i zámek kola se proto berou jen z aktuální sezóny.
