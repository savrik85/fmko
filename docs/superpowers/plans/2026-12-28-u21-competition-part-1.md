# U21 jako soutěž, 1. část: plán

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Umístění U21 vynese klubu peníze, U21 hraje v 17:00, ve vedení soutěže je Ředitel U21 s návrhy a s prvním druhem případů (výjimka pro starší hráče) a výsledek U21 se trenér dozví.

**Architecture:** Odměny a prémie jsou další položky dnešního sazebníku a dnešní fáze `rewards`. Hodinu výkopu dál určuje jediné místo, `lib/match-tick-schedule.ts`, které nově vrací i to, co se smí hrát. Případy mají jednu tabulku a jeden modul `competition/cases.ts` s pravidly společnými pro všechny funkce, druh případu dodá jen to, co se stane po povolení.

**Tech Stack:** Hono, D1, Cloudflare Queues a crony, vitest + Miniflare, Next.js, `@/components/ui`.

**Spec:** `docs/superpowers/specs/2026-12-28-u21-competition-design.md` (oddíly A, B, C bez okresního trenéra, E „Pravidla společná pro všechny“, F, Technická omezení)

## Global Constraints

- Identifikátory, soubory a id v testech anglicky. Texty pro hráče česky, krátce, bez dlouhé pomlčky. Žádný prázdný catch.
- UI jen z `@/components/ui`, předloha `RefereesPanel` a `referee-decision.tsx`. Text nejméně 14 px, jména klubů a hráčů jsou odkazy, stránky projdou na 375 px.
- Migrace bez `ON DELETE CASCADE`. Čísla 0362, 0363, 0364. Na produkci jen se zálohou a souhlasem, před kódem.
- Podmínky výčtem vlastností (typ ligy, klub s trenérem), nikdy „všechno kromě“ ani seznam okresů. Čekající liga (`leagues.waiting = 1`) do ničeho nevstupuje.
- Nic nenutí být online v určitou hodinu. Bez rozhodnutí platí po třech dnech předem daný výsledek.
- Sazebník se čte přes id dospělé ligy (`leagues.parent_league_id` ligy U21).
- Testovat, commitovat po úkolech, nic neposílat na testing bez pokynu.

## Rozhodnutí, která návrh nechal otevřená

| Věc | Hodnota | Proč |
|---|---|---|
| Pobyt starších v U21 | dnešní `parent_club_id` + `next_match_return = 1` a nový sloupec `players.u21_return_week` (NULL = po příštím zápase jako dnes) | všechny zákazy pro takového hráče (přestup, výměna, inzerát, AI trenér) už fungují |
| Návrat | po kole U21, jehož číslo je aspoň `u21_return_week`, nejpozději před stárnutím na konci sezóny | běží i dvakrát beze škody |
| Kdo může jít | víc než 21 let, není na hostování, nemá stopku, není zraněný ani už na výjimce, hodnocení nejvýš jako nejlepší hráč U21 (hosté z áčka se do toho nejlepšího nepočítají) | hráče do 21 let pošle klub i dnes bez ptaní |
| Pojistka áčka | po přesunu musí v áčku zbýt aspoň 11 hráčů | výjimka začne platit i tři dny po žádosti, bez dalšího kliknutí |
| Lhůta | `decide_by` = den žádosti + 3 dny včetně, uzavírá ji ranní tick dalšího dne | „rozhodni do pátku“ |
| Když nesmí rozhodnout nikdo | případ doběhne do konce lhůty jako každý jiný | okamžité povolení by zvýhodnilo klub prezidenta |
| Pozastavený funkcionář | nerozhoduje a prezident ho nezastupuje, stejně jako dnešní `actsFor` | |
| Kdo vidí otevřený případ | kdo o něm rozhoduje a klub, kterého se týká. Rozhodnuté vidí všichni, bez hodnocení hráčů | cizí hodnocení se jinde ve hře zjišťuje skautingem |
| Prémie za minuty | `floor(prémie × minuty klubu / minuty všech)`, hráči do 18 let včetně (`age <= 18`) | |
| Odměny při krácení | `floor` na stovky jako u dospělých (`scaledRewards`) | |
| Volba Ředitele U21 | mimo přechod sezóny jen tehdy, když pro tu sezónu už volba na `u21` existuje | letos by se volilo na pár týdnů |
| Typ transakce klubu | odměna za místo i prémie `season_reward` s popisem „U21“ | je to sezónní odměna, popis ji odliší |
| Typ v pokladně soutěže | `u21_place_reward`, `u21_minutes_bonus` | |

## Review Focus

- Kolo U21, které v 17:00 nevyšlo (výpadek cronu, ztracená zpráva): v 18:00 se dohraje právě jednou a áčka na něj nečekají. → úkol 2
- Výplata na konci sezóny spadne v půlce a pustí se znovu: nikdo nedostane nic podruhé a krácení vyjde všem stejně. → úkol 3
- Žádost o výjimku začne platit až za tři dny a hráč mezitím odešel, zranil se, nebo by áčku zbylo míň než 11: přesunou se jen ti, kdo můžou, a nic nespadne. → úkol 7
- Hráč na výjimce je v U21, když se kolo zpracuje dvakrát nebo skončí sezóna: vrátí se po pátém kole, ne dřív, a zestárne jen jednou. → úkol 7
- O výjimku žádá klub prezidenta a ředitel není: prezident si ji sám nepovolí ani neuvidí tlačítko. → úkoly 6 a 10

## Úkoly

### Task 1: Migrace

**Files:** Create `apps/api/migrations/0362_u21_director.sql`, `0363_u21_rules.sql`, `0364_competition_cases.sql`. Test `apps/api/src/competition/u21-migrations.db.test.ts`.

**Interfaces — Produces:** role a gesce `u21` v CHECK tří tabulek; `competition_rules.u21_reward_pct` 10, `u21_minutes_pot` 0, `u21_cup_win_bonus` 0, `u21_district_coaches` 1; `players.u21_return_week INTEGER NULL`;
`competition_cases(id, league_id, season_number, kind, gesce, source_key, team_id, other_team_id, player_id, match_id, sanction_id, transfer_id, payload, club_comment, status, opened_game_date, decide_by, decided_game_date, decided_by_team_id, as_president, decision, reason, created_at)`,
`status` = `open | granted | rejected | closed`, unikátní `(kind, source_key) WHERE status != 'rejected'`. Bez CHECK na `kind` a `gesce`, aby další druh nepotřeboval přestavbu.

- [ ] **Step 1: test.** Miniflare, migrace po 0361, vložit funkcionáře se všemi počítadly (`used_ref_pause = 2`), volbu a návrh, potom pustit 0362 až 0364.
```ts
expect(after.officials).toEqual(before.officials); // každý sloupec, i used_ref_pause
expect(after.elections).toEqual(before.elections);
expect(after.proposals).toEqual(before.proposals);
expect(after.indexes).toEqual(before.indexes);     // sqlite_master, i částečný idx_comp_official_active
await expect(insertOfficial("u21")).resolves.toBeDefined();
await expect(insertOfficial("mladez")).rejects.toThrow(/CHECK/);
expect(rules).toMatchObject({ u21_reward_pct: 10, u21_minutes_pot: 0, u21_cup_win_bonus: 0, u21_district_coaches: 1 });
```
- [ ] **Step 2:** `npx vitest run src/competition/u21-migrations.db.test.ts` → FAIL (soubory chybí).
- [ ] **Step 3:** 0362 podle `0159_komisar_integrity.sql`, sloupce vždy jménem. 0363 a 0364 jen přidávají.
- [ ] **Step 4:** test → PASS. Potom všechny tři na místní kopii produkce, počty řádků před a po (15 funkcionářů, 17 voleb, 113 návrhů).
- [ ] **Step 5:** commit `feat(vedeni): databáze pro Ředitele U21, odměny a případy`.

### Task 2: U21 hraje v 17:00

**Files:** Modify `apps/api/src/lib/match-tick-schedule.ts`, `src/index.ts`, `src/queue/producer.ts`, `src/league/u21-generator.ts`, `src/season/holiday-shift.ts`, `src/season/calendar.ts`, `src/ai-coach/jobs.ts`, `apps/api/wrangler.toml`, `CLAUDE.md`, web `components/ui/napoveda.tsx`, `components/dashboard/widgets/items/match-widgets.tsx`. Create `apps/api/src/league/u21-kickoff.ts`. Test: `lib/match-tick-schedule.test.ts`, `queue/producer.db.test.ts`, `league/u21-round-dates.test.ts`, `season/holiday-shift.test.ts`, `league/u21-kickoff.db.test.ts`.

**Interfaces — Produces:**
```ts
export const U21_MATCH_HOUR_PRAGUE = 17;
export type MatchTickScope = "u21" | "all";
export function matchTickScope(cron: string | undefined, hourInPrague: number | null): MatchTickScope | null; // nahradí isMatchTickNow
export function isRoundRecoveryTickNow(cron: string | undefined, hourInPrague: number | null): boolean;       // 17 i 18
export async function enqueueMatchTick(env: Bindings, options?: { retryOnly?: boolean; scope?: MatchTickScope }): Promise<EnqueueResult>;
export async function isU21RoundRunning(db: D1Database): Promise<boolean>;                         // ai-coach/jobs.ts
export async function moveU21Kickoffs(db: D1Database, opts: { dryRun: boolean }): Promise<{ rounds: number; sample: Array<{ from: string; to: string }> }>;
```

- [ ] **Step 1: testy plánu hodin.**
```ts
expect(matchTickScope("0 16 * * *", 17)).toBe("u21");  // zima
expect(matchTickScope("0 15 * * *", 17)).toBe("u21");  // léto
expect(matchTickScope("0 17 * * *", 18)).toBe("all");
expect(matchTickScope("0 16 * * *", 18)).toBe("all");
expect(matchTickScope("0 15 * * *", 16)).toBeNull();
expect(matchTickScope("0 17 * * *", 19)).toBeNull();
expect(matchTickScope(undefined, 9)).toBe("all");
expect(matchTickScope("0 16 * * *", null)).toBe("all");
```
Pro 25. 10. 2026, 28. 3. 2027, 31. 10. 2027 a den před a po nich: přes `pragueHour` každého cronu vyjde za den právě jeden tick `u21` a jeden `all` na minutu 0, a `u21` je dřív. Každý zápasový, záchranný a hlídací cron z kódu je v obou seznamech `wrangler.toml`.
- [ ] **Step 2: testy fronty.** V rozsahu `u21` se zařadí jen kola U21, bez zpoždění a bez údržby. V rozsahu `all` jdou áčka hned, U21 jen když její splatné kolo ještě nikdo nezamkl (se zpožděním 8 minut), potom údržba.
- [ ] **Step 3: testy termínů.** `u21RoundDates` dá v zimě `16:00Z` a v létě `15:00Z`, totéž `mirrorScheduleToU21` a posun kvůli svátkům. `moveU21Kickoffs` změní jen `scheduled` kola lig `u21` běžící sezóny, která mají zápasy, den nechá, podruhé nezmění nic.
- [ ] **Step 4:** spustit → FAIL, napsat, spustit → PASS.
- [ ] **Step 5:** v `index.ts` smí při rozsahu `u21` běžet jen kola U21 a záchrana zaseklých kol; přáteláky, turnaj a údržba jen při `all` (i v režimu `loop` a v bloku záchrany). Crony `0/5/20 15`, hlídač kola od 15 UTC. `POST /api/admin/u21-kickoff?dry=1` volá `moveU21Kickoffs`.
- [ ] **Step 6:** texty o 18:00 u U21 v nápovědě, ve widgetu příštího zápasu a v komentářích; CLAUDE.md: počty cronů a 17:00.
- [ ] **Step 7:** commit `feat(u21): liga U21 se hraje v 17:00`.

### Task 3: Odměny za umístění U21

**Files:** Create `apps/api/src/season/u21-rewards.ts` (+ `u21-rewards.db.test.ts`). Modify `competition/defaults.ts`, `competition/projection.ts` (+ test), `competition/ledger.ts`, `competition/rules.ts`, `routes/competition.ts`, `season/end-season.ts`, `season/season-recap.ts`, `routes/u21.ts`; web `soutez/types.ts`, `soutez/panels.tsx`, `components/players/u21-league-tab.tsx`, `konec-sezony/page.tsx`.

**Interfaces — Produces:**
```ts
export function u21PlacementReward(rules: CompetitionRules, pos: number, level: string): number; // round(placementReward × pct / 100)
export function u21PlacementSum(rules: CompetitionRules, teams: number, level: string): number;
interface SeasonCost { placement: number; u21Placement: number; u21Minutes: number; bonus: number; referees: number; training?: number; total: number }
export async function u21LeagueOf(db: D1Database, seniorLeagueId: string): Promise<string | null>; // competition/rules.ts
export interface U21PayoutInput { leagueId: string; u21LeagueId: string; level: string; seasonNumber: number; gameDate: string }
export async function applyU21PlaceRewards(db: D1Database, input: U21PayoutInput): Promise<number>; // počet vyplacených
// GET /api/teams/:id/u21 navíc: seasonReward: { position: number; amount: number; minutesBonus: number } | null
```
`reference_id`: klub `season-{n}-u21rwd-{teamId}`, pokladna `u21rwd-{n}-{teamId}`.

- [ ] **Step 1: testy vzorce** přesně podle tabulky ve specu: součty 50 988, 43 340, 35 692 (14 týmů) a 71 703 (Praha, její sazebník), místa 15 000 / 10 500 / 7 350 / 600, 12 750 / 8 925 / 6 248 / 510, 10 500 / 7 350 / 5 145 / 420. `subsidyFor(14, "okresni_prebor")` stoupne o 52 518. Čerstvá pokladna (dotace a startovné) s výchozím sazebníkem projde `checkBudget`.
- [ ] **Step 2: testy výplaty** na D1: dostane i klub bez trenéra, peníze jsou na áčku, reputace ani půjčka se nezmění, liga bez pokladny vyplatí a nic nezapíše do `competition_ledger`, při 0 % se nevyplatí nic. Prázdná pokladna krátí všem stejně. Výplata přerušená po třech klubech a puštěná znovu dá stejné částky jako nepřerušená.
- [ ] **Step 3:** FAIL → napsat → PASS. Ve fázi `rewards` pořadí dospělí, U21, prémie, `paySeasonEndGrants`. Dostupné peníze = zůstatek + letos už vyplacené U21 položky. Stejně jako dospělí bez catch, ať se fáze zopakuje.
- [ ] **Step 4:** `outstandingCommitments` a `enableCost` počítají obě nové položky. Přehled konce sezóny dostane `u21: { position, totalTeams, reward, minutesBonus }`.
- [ ] **Step 5: web.** Záložka Liga: „Dnešní 4. místo vynese na konci sezóny 5 145 Kč.“ (jen když klub hrál a částka není nula). Projekce a sazebník v Pokladně: „Odměny U21“, „Podíl odměn U21“. Přehled konce sezóny: místo a odměna U21.
- [ ] **Step 6:** commit `feat(u21): odměny za umístění`.

### Task 4: Prémie za minuty mladých

**Files:** Modify `season/u21-rewards.ts` (+ test), `season/end-season.ts`, `routes/u21.ts`; web stejné soubory jako v úkolu 3.

**Interfaces — Produces:**
```ts
export function splitMinutesPot(pot: number, minutes: Map<string, number>): Map<string, number>;
export async function youngMinutes(db: D1Database, u21LeagueId: string, seasonNumber: number): Promise<Map<string, number>>; // klíč = id áčka
export async function applyU21MinutesBonus(db: D1Database, input: U21PayoutInput): Promise<number>;
```
`reference_id`: `season-{n}-u21min-{teamId}`, `u21min-{n}-{teamId}`.

- [ ] **Step 1: testy.** 28 000 Kč a 14 klubů se stejnými minutami → 2 000 Kč každý. Klub s polovinou průměru → 1 000 Kč (±5 Kč zaokrouhlení). Nikdo mladý nehrál → nic se nevyplatí. Počítají se jen minuty z lig U21 téhle sezóny a hráči, kterým ještě nebylo 18. Součet nikdy nepřekročí prémii. Opakovaný běh nic nepřidá.
- [ ] **Step 2:** FAIL → napsat → PASS. Na webu v řádku odměny přibude „Za minuty mladých zatím 1 240 Kč.“, jen když je prémie odhlasovaná.
- [ ] **Step 3:** commit `feat(u21): prémie za minuty mladých`.

### Task 5: Ředitel U21 a jeho návrhy

**Files:** Modify `competition/defaults.ts`, `competition/officials.ts` (+ testy), `competition/proposals.ts` podle potřeby; web `soutez/page.tsx`, `soutez/types.ts`, `soutez/panels.tsx`, `components/ui/napoveda.tsx`.

**Interfaces — Produces:** `Gesce` a `OfficialRole` s `"u21"`; `rolesFor(n)` od 9 klubů vrací i `"u21"`; `openElections(db, leagueId, seasonNumber, gameDate, opts?: { newSeason?: boolean })`; druhy návrhů `u21_reward_pct` (0 až 30, `pct`) a `u21_minutes_pot` (0 až 60 000, `czk`), oba `SIMPLE_MAJORITY`, `nextSeason: true`, v `BUDGET_KINDS`.

Texty: „Ředitel U21“, 4. pád „ředitele U21“, 3. pád „řediteli U21“, podzáložka „U21“. Pravomoci: „Rozhoduje, jestli klub smí do U21 poslat starší hráče, když nemá jedenáct.“, „Navrhuje podíl odměn U21 a prémii za minuty mladých, otevřených návrhů smí mít víc.“, „O vlastním klubu ani o klubu, se kterým má vyhrocený vztah, nerozhoduje.“

- [ ] **Step 1: testy.** `rolesFor(9)` má 6 funkcí, `rolesFor(8)` dvě. `openElections` uprostřed sezóny funkci `u21` nevypíše, s `newSeason: true` ano, a když v té sezóně volba na `u21` už byla, vypíše i doplňovací. `actsFor(…, "u21", …)` dá do první volby prezidentovi `{ ok: true, asPresident: true }`. Návrh na 30 % v nejhorším případě projde rozpočtem jen s volnými penězi v pokladně, 31 % neprojde vůbec.
- [ ] **Step 2:** FAIL → napsat → PASS. `rollover.ts` volá s `newSeason: true`.
- [ ] **Step 3:** web: mapy `GESCE_*`, `ROLE_OF_GESCE`, `Rules`, štítky pokladny. Adresa `/soutez?odbor=u21` otevře rovnou podzáložku.
- [ ] **Step 4:** commit `feat(vedeni): Ředitel U21 a jeho návrhy`.

### Task 6: Společná pravidla případů

**Files:** Create `competition/cases.ts`, `competition/conflict.ts` (+ `cases.db.test.ts`). Modify `competition/discipline.ts`, `competition/integrity.ts` (oba přes `conflict.ts`), `competition/rollover.ts`, `season/daily-tick.ts`, `routes/competition.ts`.

**Interfaces — Produces:**
```ts
export const CHAIR_HEAT_LIMIT = 60;                                                              // conflict.ts
export async function hasHeatedRelation(db: D1Database, teamA: string, teamB: string): Promise<boolean>;

export type CaseKind = "u21_older_players";
export interface CompetitionCase { id: string; leagueId: string; seasonNumber: number; kind: CaseKind; gesce: Gesce; teamId: string;
  payload: Record<string, unknown>; clubComment: string | null; status: "open" | "granted" | "rejected" | "closed"; openedGameDate: string; decideBy: string;
  decidedGameDate: string | null; decidedByTeamId: string | null; asPresident: boolean; reason: string | null }
export interface CaseRule { gesce: Gesce; onTimeout: "granted" | "rejected"; grant: (db: D1Database, c: CompetitionCase, gameDate: string) => Promise<{ ok: boolean; note?: string }>;
  notice: (c: CompetitionCase) => { title: string; body: string; url: string }; line: (c: CompetitionCase, clubName: string) => string }
export async function openCase(db: D1Database, input: { leagueId: string; seasonNumber: number; kind: CaseKind; sourceKey: string; teamId: string; payload: Record<string, unknown>; clubComment?: string; gameDate: string }): Promise<string | null>; // null = už existuje
export async function caseDecider(db: D1Database, c: Pick<CompetitionCase, "leagueId" | "seasonNumber" | "gesce" | "teamId">): Promise<{ teamId: string; asPresident: boolean } | null>;
export async function decideCase(db: D1Database, input: { caseId: string; teamId: string; decision: "grant" | "reject"; reason: string; gameDate: string }): Promise<{ ok: true } | { ok: false; status: 403 | 404 | 409; error: string }>;
export async function expireCases(db: D1Database, gameDate: string): Promise<number>;
export async function remindDeciders(db: D1Database, gameDate: string): Promise<number>;
export async function closeSeasonCases(db: D1Database, leagueId: string, seasonNumber: number, gameDate: string): Promise<number>;
// GET /api/competition/:leagueId/cases?gesce=u21&teamId=… → { open: CaseView[]; decided: CaseView[] }
// POST /api/teams/:teamId/competition/cases/:caseId/decision { decision, reason }
// GET …/competition/pending navíc: cases
```

- [ ] **Step 1: testy.** Rozhoduje ředitel, bez něj prezident; o klubu ředitele a o klubu s napětím 60 prezident; když nesmí ani ten, `null`; pozastavený ředitel → `null`. Cizí klub dostane 403, druhé rozhodnutí 409, zamítnutí bez deseti znaků důvodu 400. Žádost z pondělí jde rozhodnout ve čtvrtek a páteční tick ji povolí, jednou i při dvou bězích. Připomínka: dva otevřené případy = jedno oznámení „Na stole máš 2 případy.“, druhý běh téhož dne nic nepošle. Když `grant` spadne, případ zůstane otevřený.
- [ ] **Step 2:** FAIL → napsat → PASS. Nejdřív se případ zabere (`UPDATE … WHERE status = 'open'`), potom se provede následek.
- [ ] **Step 3:** krok `competition-cases` v denním ticku před `competition-meeting`; `applyGovernanceRollover` volá `closeSeasonCases`. Chování disciplinárky a integrity se nezmění (jejich testy projdou beze změny).
- [ ] **Step 4:** commit `feat(vedeni): případy s lhůtou tří dnů`.

### Task 7: Výjimka pro starší hráče

**Files:** Create `services/u21-older-players.ts` (+ `.db.test.ts`). Modify `season/u21-return.ts`, `services/u21-moves.ts`, `season/end-season.ts`, `routes/u21.ts`, `competition/cases.ts` (zápis druhu).

**Interfaces — Produces:**
```ts
export const OLDER_PLAYERS_MAX = 3; export const OLDER_PLAYERS_ROUNDS = 5; export const FULL_ELEVEN = 11; export const MIN_FIRST_TEAM = 11;
export interface OlderPlayersView { available: number; missing: number; limitRating: number | null; candidates: Array<{ id: string; name: string; age: number; position: string; rating: number }>;
  youngInFirstTeam: number; state: "none" | "waiting" | "running" | "used"; decideBy: string | null; untilWeek: number | null; players: Array<{ id: string; name: string }>; rejectedReason: string | null }
export async function olderPlayersView(db: D1Database, clubId: string): Promise<OlderPlayersView | null>;  // null = okres bez vedení nebo klub bez U21
export async function requestOlderPlayers(db: D1Database, clubId: string, body: unknown): Promise<{ ok: true; decideBy: string } | ServiceError>;
export async function returnNextMatchPlayers(db: D1Database, u21CalendarId: string): Promise<number>;       // jen u21_return_week NULL nebo <= kolo
export async function returnAllGuests(db: D1Database, seniorLeagueId: string): Promise<number>;             // pojistka před koncem sezóny
// GET a POST /api/teams/:teamId/u21/older-players (jen majitel) { playerIds, message? }
```
`source_key` = `{season}-{clubId}`.

- [ ] **Step 1: testy žádosti.** 8 hráčů k dispozici → nejvýš 3, 10 → nejvýš 1, 11 → 409 „Na příští zápas máš hráčů dost.“ Hráč s vyšším hodnocením než nejlepší z U21, hostující, se stopkou, zraněný nebo do 21 let neprojde. Druhá žádost v sezóně 409, po zamítnutí smí znovu. Okres bez vedení 409. Host z áčka na jeden zápas hranici hodnocení nezvedne.
- [ ] **Step 2: testy následků.** Povolení přesune hráče a nastaví kolo návratu (páté od příštího, na konci sezóny poslední). Hráč prodaný mezi žádostí a povolením se vynechá, ostatní jdou. Když by v áčku zbylo míň než 11, jdou jen ti, kolik jde. Nikdo nemůže jít → případ `closed` a žádost se nepočítá.
- [ ] **Step 3: testy návratu.** Po čtvrtém kole zůstávají, po pátém jsou zpátky, dvojí běh nic nezmění, mladý poslaný na jeden zápas se vrátí hned jako dnes. Trenér je smí stáhnout dřív (`promotePlayerFromU21` vyčistí i `u21_return_week`). `returnAllGuests` proběhne před fází `departures` a hráč zestárne o jeden rok.
- [ ] **Step 4:** FAIL → napsat → PASS → commit `feat(u21): výjimka pro starší hráče`.

### Task 8: Výsledek U21 se dozví áčko

**Files:** Modify `season/league-round.ts` (+ `season/match-result-notifications.db.test.ts`).

- [ ] **Step 1: test.** Po zápase U21 má oznámení áčko s trenérem: titulek „U21 dohrála“, text „Sokol Lhota U21 3:1 FK Zbytiny U21“, odkaz `/u21?tab=liga`, bez pushe. Tým U21 a klub bez trenéra nedostanou nic. Áčko má po svém zápase oznámení i push beze změny.
- [ ] **Step 2:** FAIL → napsat → PASS → commit `fix(u21): výsledek zápasu U21 přijde áčku`.

### Task 9: Rozhodnutí funkcionářů ve Zpravodaji

**Files:** Modify `competition/minutes.ts` (+ `minutes.test.ts`), `competition/meeting.ts`, `competition/cases.ts`.

**Interfaces — Consumes:** `CaseRule.line`. **Produces:** `MinutesInput.decisions?: string[]`; `decisionsSince(db, leagueId, afterGameDate, untilGameDate): Promise<string[]>`; `publishDecisionsOnly(db, input): Promise<string | null>`.

- [ ] **Step 1: testy.** Zápis se zasedáním obsahuje oddíl „Funkcionáři tento týden rozhodli:“ s řádkem „• FK Zbytiny smí na pět kol poslat do U21 tři starší hráče. Rozhodl prezident soutěže Karel Novák (AC Lhota).“ a u zamítnutí i důvod. Povolení bez rozhodnutí: „Nikdo se nevyjádřil, takže žádost platí.“ Středa bez zasedání a s rozhodnutím → jeden krátký článek `governance_minutes`, opakovaný běh ho nezdvojí. Týden bez rozhodnutí → text jako dnes.
- [ ] **Step 2:** FAIL → napsat → PASS, `rebuildMeeting` skládá oddíl taky → commit `feat(vedeni): rozhodnutí funkcionářů ve Zpravodaji`.

### Task 10: Web

**Files:** Create `soutez/cases-panel.tsx`, `soutez/case-decision.tsx`, `components/players/u21-older-players-card.tsx`. Modify `soutez/page.tsx`, `u21/page.tsx`, `hooks/use-menu-badges.ts`, `components/ui/napoveda.tsx`.

- [ ] **Step 1:** `CasesPanel` (společný pro všechny odbory): „Na stole“ s termínem „rozhodni do pátku“, u případu počet hráčů, jména s věkem a hodnocením, vzkaz klubu, „Rozhodnout“ otevře okno s Povolit a Zamítnout a s důvodem. Pod tím „Rozhodnuto“ s důvodem a jménem. Tlačítko jen pro toho, koho určil server.
- [ ] **Step 2:** karta v U21, záložka Kádr, jen když na příští zápas chybí hráči nebo žádost běží: kolik jich je, kolik mladých jde poslat z áčka hned bez ptaní, výběr starších, vzkaz, tlačítko Požádat. Potom stav: čeká se do kdy, do kterého kola hrají, důvod zamítnutí. U hráče v kádru „vrátí se po 14. kole“.
- [ ] **Step 3:** odznak v menu a na podzáložce počítá případy na mém stole. Nápověda k U21 a k vedení soutěže.
- [ ] **Step 4:** `npx tsc --noEmit`, `npx vitest run`, `npx next build --no-lint` → bez chyb. Greps z CLAUDE.md na UI a identifikátory. Commit `feat(u21): případy a výjimka na webu`.

### Task 11: Ověření celku

- [ ] **Step 1:** Celé kolo U21 a potom áček přes `POST /api/game/run-matches` na kopii dat, dřív i jako dva ticky různého rozsahu: v rozsahu `u21` nezačne žádný zápas áček.
- [ ] **Step 2:** Konec sezóny nanečisto na kopii produkce: odměny podle tabulky ve specu, druhý běh nic nevyplatí, přehled konce sezóny ukazuje U21, volba Ředitele U21 je vypsaná, sazebník další sezóny má odhlasované hodnoty.
- [ ] **Step 3:** Případ v prohlížeči čtyřikrát: jako prezident v zastoupení, jako klub, který žádá, jako klub prezidenta a bez rozhodnutí po třech dnech. Na počítači i na 375 px, šest podzáložek vedle sebe.
- [ ] **Step 4:** Celá sada testů API a webu, `tsc`, build. Potom jedna nezávislá kontrola celé větve čerstvým agentem.
- [ ] **Step 5:** Ukázat uživateli na localhostu. O testing si říct zvlášť.
