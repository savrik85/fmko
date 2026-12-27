# Okresní fotbalový ples: plán stavby

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Provádí se v téže relaci, testy vždy napřed, commit po každém úkolu.

**Goal:** Jeden společný ples okresu: trenéři rozhodnou předem, hra večer odehraje a druhý den si každý přečte, co jeho lidi vyvedli a kolik klub vydělal.

**Architecture:** Ples je `district_events.kind = 'ball'` a sdílí s poutí pozvánku, Telefon, Události i Zpravodaj. Vlastní pravidla má v `apps/api/src/ball/`: čisté funkce (termín, peníze, stoly, scény, král) a nad nimi krok z hodinového běhu. Stoly píše model po jednom přes `MATCH_QUEUE`, následky se zapíší až najednou a každý nejvýš jednou.

**Tech Stack:** Hono, D1, Cloudflare Queues, vitest + Miniflare, Next.js, `@/components/ui`.

**Spec:** `docs/superpowers/specs/2026-12-26-district-ball-design.md`

## Global Constraints

- Identifikátory, soubory a id v testech anglicky; texty pro hráče česky, bez dlouhé pomlčky. Žádný prázdný catch.
- UI jen z `@/components/ui`. Každá obrazovka se kontroluje i v 375 px.
- Migrace `0356_district_ball.sql` jen přidává, bez `ON DELETE CASCADE`.
- Pozvánka pá 8. 1. 2027, uzávěrka pá 15. 1. 18:00, vyhodnocení so od 9:30, hlasování do ne 20:00, král po od 9:30. Všechno v pražském čase.
- Každé číslo z návrhu platí doslova: lístky 10 % průměru pěti domácích zápasů, 10 až 60 kusů, 50 Kč klubu, 30 Kč do tomboly; dary 0 / 500 / 1 500 Kč; hráč s trenérem +4 nálada; host +4 / +6 / −4, obec polovina; reputace +3; král +10 nálada.
- Text slibuje jen to, co se opravdu zapsalo (skutečná změna reputace po útlumu, skutečně stržená cena).

## Rozhodnutí, která návrh nechal otevřená

| Věc | Hodnota | Proč |
|---|---|---|
| Id plesu | `ball-s<sezóna>-<region>`, region `south` nebo `prague` | druhé spuštění nic nezaloží |
| Sál | Kulturní dům Prachatice; Národní dům na Smíchově | návrh, u Prahy skutečný sál |
| Termín | první pátek po 20. kole všech lig s lidským áčkem, bez ligy a poháru v pátek i v sobotu | budoucí kola poháru nejsou v databázi, bere se jejich výpočet z `cup/cup.ts` |
| Pozdní nasazení | pozvánka odejde 7 až 3 dny předem, později ne a zapíše se chyba | pod tři dny by na odpověď nebyl čas |
| Ekonom, šéf fanklubu | 20 % + 30 % × schopnost / 20 | „o 20 až 50 %“ |
| Pořadí u lístků | nejdřív meze 10 až 60, pak šéf fanklubu, pak účast | strop platí pro klub, schopnost ho smí přebít |
| Cena, na kterou klub nemá | nestrhne se, klub v tombole není a dozví se to | do mínusu ples nikoho neposílá |
| Rvačka u hosta | text scény rvačku opravdu popisuje a pral se v ní někdo z klubu | −4 místo kladné změny |
| Vypínač | `district_ball = off` v CACHE_KV | stejně jako u AI trenérů |
| Nanečisto | posunuté hodiny `carpNow` | na localhostu projde celý týden za pár minut |

## Review Focus

- Trenér změní odpověď po uzávěrce nebo přesně v ní: dozví se, že je pozdě, a platí poslední včasná volba.
- Běh spadne mezi zápisem peněz a zprávou: opakování nic nepřipíše dvakrát a chybějící zprávu pošle.
- Hráč z plesu do pondělka přestoupí nebo je propuštěný: král se vyhlásí, klub dostane reputaci, nic nespadne.
- Klub se po pozvánce uvolní nebo ho převezme AI: ples ho vynechá a neposílá mu zprávy.
- Model napíše scénu se jmény, která u stolu nesedí, nebo klub vynechá: scéna se zahodí nebo doplní, klub má vždycky aspoň jednu.

## Soubory

| Soubor | Odpovědnost |
|---|---|
| `src/events/district-event{,-db}.ts` | oprava pěti chyb, pouť zůstává |
| `src/ball/calendar.ts` | termín a časy |
| `src/ball/money.ts` | lístky, tombola, cena |
| `src/ball/seating.ts` | rozsazení ke stolům |
| `src/ball/scenes.ts` | zadání pro model, kontrola odpovědi, záložní věta |
| `src/ball/king.ts` | kandidáti a vítěz |
| `src/ball/store.ts` | řádky, platby, „jednou a dost“ |
| `src/ball/invite.ts` | založení, pozvánka, odpovědi, připomínka |
| `src/ball/night.ts` | zmrazení účasti, stoly, následky, zprávy, reportáž |
| `src/ball/vote.ts` | hlasování a vyhlášení |
| `src/ball/tick.ts` | co je na řadě |
| `src/ball/view.ts`, `src/routes/ball.ts` | data pro Události, uložení voleb, správa |
| `web/…/udalosti/BallCard.tsx` | karta plesu |

## Úkoly

### Task 1: Migrace a pět chyb okresních akcí
**Files:** `migrations/0356_district_ball.sql`, `src/events/district-event.ts`, `src/events/district-event-db.ts`, `web/…/udalosti/DistrictEvents.tsx`; test `src/events/district-event.db.test.ts` (nový).
**Produces:** `whenPhrase(eventDate, today): string` („dnes“, „zítra“, „v pátek 15. 1.“), `eventIcon(kind, title): string`, `releaseStuckEvents(db, now): Promise<number>` a schéma pro celý ples:
- migrace: `district_events` + `kind`, `districts` (JSON), `deadline_at`, `resolving_at`, `vote_until`, `king_player_id`, `king_team_id`, `king_decided_at`; `district_event_teams` + `raffle_gift`, `guest`, `gift_cost`, `tickets`, `ticket_income`, `raffle_income`, `reminded_at`, `reported_at`; tabulky `district_event_steps(event_id, step)`, `district_ball_tables(event_id, table_no, team_ids, status, attempts, report)`, `district_ball_candidates(event_id, player_id, team_id, note, score)`, `district_ball_votes(event_id, team_id, player_id, voted_at)`.

- [ ] Testy: po 2. nepovedeném pokusu `status = 'announced'`, po 3. `'failed'`; po zrušení má každý klub SMS s omluvou; akce s `resolving_at` starším než hodina se vrátí a druhé vyhodnocení nezmění náladu ani vztahy podruhé; pozvánka na akci za týden neobsahuje „zítra“; připomínka odejde jen den před akcí.
- [ ] Ověřit, že padají. Opravit: `ev.attempts >= MAX_ATTEMPTS` (čtení je už po zvýšení), následky v jednom batchi s prvním řádkem `INSERT INTO district_event_steps` (primární klíč shodí opakování celé), zadání pozvánky s datem.
- [ ] Testy projdou, commit.

### Task 2: Čistá pravidla
**Files:** `src/ball/{calendar,money,seating,king}.ts` a `*.test.ts`.
**Produces:**
- `pickBallDay({ rounds, busyDays, afterRound: 20 }): string | null`, `ballTimes(day): { inviteAt, remindAt, deadlineAt, resolveAt, voteUntil, kingAt }` (ISO v UTC)
- `ticketsSold({ averageAttendance, fanLeader, choice }): number`, `giftCost(gift, economist): number`, `splitRaffle(totalTickets, gifts: Array<{ teamId, gift }>): Map<string, number>`
- `seatTables(teams: SeatTeam[], pairs: CoachPairInfo[], rng): string[][]`
- `rankCandidates(scenes, eligible): Candidate[]`, `pickKing(candidates, votes, eventId): Candidate | null`

- [ ] Testy s čísly z návrhu: návštěva 349 a „s klukama“ → 35 lístků a 1 750 Kč, „sám“ → 23, „nejdu“ → 0 a se šéfem fanklubu polovina; 56 diváků → 10; 811 → 60; cena 1 500 Kč s nejlepším ekonomem 750 Kč; tombola rozdá přesně `30 × lístky` bez ztráty koruny; stoly mají 3 až 5 klubů, 1 až 2 kluby jeden stůl, 7 klubů 3 + 4; rivalové sedí spolu; pátek 15. 1. pro kalendář z kopie s posunem; zimní i letní čas; kandidáti nejvýš 6 a z klubu jeden; shoda hlasů vyjde pokaždé stejně.
- [ ] Ověřit pád, napsat, projít, commit.

### Task 3: Scény u stolu
**Files:** `src/ball/scenes.ts`, `src/ball/scenes.test.ts`. **Consumes:** `sanitizeEventReport`, `EventScene`, `PromptKeys`.
**Produces:** `buildTablePrompt(input): string`, `sanitizeTableReport(raw, input): BallScene[] | null`, `plainTableScenes(input): BallScene[]`, `capNight(tables: BallScene[][]): BallScene[][]`; `BallScene = EventScene & { fight: boolean; bond?: { a: string; b: string; kind: "friends" | "rivals" }; guestTeamIds: string[] }`.

- [ ] Testy: klub bez scény dostane doplněnou; pouto jen mezi spoluhráči a jedno na klub; za celý večer nejvýš 2 zranění a 1 stopka napříč stoly; záložní scény nemají následky; zadání obsahuje hosty jménem a nezná hráče od jiných stolů; dlouhá pomlčka zmizí.
- [ ] Ověřit pád, napsat, projít, commit.

### Task 4: Pozvánka a volby
**Files:** `src/ball/{store,invite,tick}.ts`, `src/routes/{ball,messaging,game}.ts`, `src/messaging/casual-messages.ts`, `src/season/{seasonal-events,daily-tick}.ts`; test `src/ball/ball.db.test.ts`.
**Produces:** `runOnce(db, eventId, step, stmts): Promise<boolean>`, `tickBall(env, now): Promise<void>`, `answerBall(db, args, now): Promise<{ ok: true; text: string } | { ok: false; error: string }>`, `PUT /api/teams/:teamId/ball/:eventId` s `{ choice, gift, guest }`.

- [ ] Testy: 7 dní předem se založí dva plesy (27 + 6 klubů podle okresů v testu), druhý krok nezaloží nic; AI klub pozvánku nemá; vypínač drží; staré `ples` řádky mají `replaced`; odpověď v 17:59 platí, v 18:00 ne; host „sponzor“ bez sponzora vrátí chybu; volba z cizího klubu vrátí 403; připomínka přijde ve čtvrtek jednou a jen tomu, kdo neodpověděl; noční tick na ples nesáhne.
- [ ] Ověřit pád, napsat, projít, commit.

### Task 5: Večer a ráno po něm
**Files:** `src/ball/night.ts`, `src/queue/{messages,consumer}.ts`, `src/season/finance-processor.ts` (`ball_tickets`, `ball_raffle`, `ball_gift`), `web/src/lib/transaction-labels.ts`.
**Consumes:** `payOnce` (rozšířit typy), `applyIncidentEffects`, `favorDeltaStmts`, `ensureGlobalFavor`, `applyReputationDelta`, `notifyDistrictEventArticle`.
**Produces:** `seatBall(env, ball, now)`, `writeTable(env, eventId, tableNo)`, `closeBall(env, ball, now)`, zpráva fronty `{ kind: "district_ball", eventId, tableNo, enqueuedAt }`.

- [ ] Testy: každý klub, jehož lidé přišli, má scénu, SMS a tři správné řádky ve Financích; model vrací nesmysl → ples se dokončí, peníze sedí, následky nejsou; dvojí doručení zprávy a dvojí `closeBall` nezmění nic; pád po penězích a nové spuštění dopíše zbytek; sponzor +4 / +6 / −4, starosta totéž a obec polovina; nikdo nepřišel → nic se nestrhne a přijde zpráva pořadatele; dva trenéři → bez tomboly a krále; Strakonice i Budějovice mají reportáž ve své lize.
- [ ] Ověřit pád, napsat, projít, commit.

### Task 6: Král plesu
**Files:** `src/ball/vote.ts`, `src/routes/messaging.ts`. **Produces:** `openVote`, `castVote(db, eventId, teamId, playerId, now)`, `crownKing(db, ball, now)`.

- [ ] Testy: vlastní hráč v nabídce není a podvržená volba neprojde; druhý hlas přepíše první; ve 20:00 už ne; bez hlasů vybere pořadatel; prodaný hráč nespadne; král se vyhlásí jednou, +10 nálada, +3 reputace klubu, článek ve všech ligách plesu.
- [ ] Ověřit pád, napsat, projít, commit.

### Task 7: Web
**Files:** `web/…/udalosti/{BallCard,DistrictEvents,page}.tsx`, `web/src/components/ui/napoveda.tsx`, `reputace/page.tsx`, správa v `admin/page.tsx`; `src/ball/view.ts`, `src/routes/villages.ts` (akce podle `districts`).

- [ ] Karta s `ChoiceGroup` pro účast, cenu a hosta, `Button` Uložit dole, po plese scény a rozpis peněz, po pondělku král. Odznak v menu počítá pozvánku do uzávěrky a hlasování do neděle.
- [ ] `tsc`, build, kontrola diffu na ruční prvky, commit.

### Task 8: Ověření
- [ ] Simulace peněz nad kopií produkce: 39 klubů při účasti 40, 65 a 90 %, Praha se 2 až 6 kluby. Medián mimo 1 500 až 3 000 Kč znamená úpravu sazeb a zápis do návrhu.
- [ ] Simulace následujícího kola: jedenáctka klubů „s klukama“ neztratí kvůli plesu v průměru víc než 5 % kondice.
- [ ] Celý týden na localhostu se skutečným modelem v Chromu, počítač i 375 px: pozvánka, změna názoru, uzávěrka, zpráva, hlasování, král, cizí klub, odpověď po termínu.
- [ ] Všechny dotčené testy, `/verify`, kontrola diffu.
