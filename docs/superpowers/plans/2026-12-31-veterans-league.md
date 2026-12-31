# Liga veteránů: plán stavby

**Cíl:** Ligové výběry hráčů od 33 let hrají soutěž mezi ligami, klub své hráče pouští nebo ne.

**Spec:** `docs/superpowers/specs/2026-12-31-veterans-league-design.md`

**Postup:** nativně v jedné session, TDD, na konci jeden nezávislý přehled, celá lokální zkouška, pak testing.
Produkce jen po zvláštním souhlasu.

## Pravidla pro každý úkol

- Identifikátory, soubory a id v testech anglicky; texty pro hráče česky, tykání, jména v 1. pádě, bez dlouhé pomlčky,
  nikdy „kluk“, žádná čísla nálady ani hodnocení v SMS.
- Tabulky bez ON DELETE CASCADE a bez cizích klíčů na hráče a kluby.
- Krok s následky jen přes `runOnce` nebo s pevnou referencí. Žádný prázdný catch.
- UI jen z `@/components/ui`. Rozhodnutí AI klubů jen přes model.

## Úkoly

1. **Pravidla a termíny** (`veterans/rules.ts`, `veterans/calendar.ts`): `travellingSquad(order, pool)` místo `replacementFor`;
   `veteranDates(start, opts)`; `playDays(firstDay, rounds, blocked)`; výkop v sobotu 15:30.
2. **Databáze a založení** (migrace `0372_veterans_league.sql`, `veterans/store.ts`, `veterans/create.ts`):
   `createVeteranCup(db, seasonNumber, start, opts) → { created, squads, rounds }`; skupiny, rozpis, termíny bez velkých
   sobot poháru, SMS a článek o začátku.
3. **Volba** (`veterans/election.ts`): `setCandidacy`, `castVote`, `closeElection`, `takeSquad`.
4. **Nominace a pouštění** (`veterans/nomination.ts`, `veterans/release.ts`): `saveNomination`, `closeNomination`,
   `askClubs` (SMS klubům, kterých se to týká), `setRelease` s náladou, odpověď v Telefonu.
5. **AI kluby** (`veterans/ai-release.ts` v `HOURLY_HOOKS`).
6. **Zápas** (`veterans/match.ts`): `playVeteranMatch(db, matchId, now)`, následky v jedné dávce, odměna klubům.
7. **Tick, fronta, konec** (`veterans/tick.ts`, `veterans/finish.ts`, `queue/*`, `index.ts`): tabulky, odměny, SMS.
8. **Zpravodaj** (`veterans/news.ts`): článek po kole a na konci, šablona jako záloha.
9. **Sezóna**: fáze `veterans` v přechodu sezóny, brána v `end-season.ts`, výjimka v `buildDuels`.
10. **API** (`veterans/view.ts`, `routes/veterans.ts`): přehled, výběr hráčů, detail zápasu, správa.
11. **Web**: `/veterani`, `/veterani/nominace`, `/veterani/sestava`, detail zápasu, menu, nápověda, Rozpis, Kalendář,
    Přehled, Zpravodaj, profil hráče, konec sezóny, administrace.
12. **Přehled nezávislým čtenářem, lokální zkouška celé soutěže i na 375 px, testing.**

## Na co si dát pozor

- Klub nemá žádného hráče 33+ nebo celá liga nemá manažera: stránka i soutěž musí dávat smysl.
- Nominovaný hráč mezitím odejde, zraní se, přestoupí v lize, nebo klub hraje pohár: jede náhradník.
- Liga nemá dost hráčů: zápas se kontumuje, soutěž jde dál a konec sezóny se nezasekne.
- Běh se utne uprostřed zápasu nebo výplaty: další hodina dokončí zbytek a nic nezdvojí.
- Trenér výběru odejde ze hry: výběr zůstane bez vedoucího a jde si ho vzít.
