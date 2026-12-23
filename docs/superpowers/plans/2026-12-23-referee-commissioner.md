# Komisař rozhodčích, 1. fáze: plán

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Provádí se v téže relaci, testy vždy napřed.

**Goal:** Komisař rozhodčích může sudí školit a dávat jim licence, a jeho tresty stojí důvěru k němu, ne vztah k jeho klubu.

**Architecture:** Tři malé moduly v `src/referees/` (`trust.ts`, `licences.ts`, `courses.ts`). Delegace dostane filtr podle licence, denní tick dokončuje kurzy, API a panel jsou ve stávajícím grémiu.

**Tech Stack:** Hono, D1, vitest + Miniflare, Next.js, `@/components/ui`.

**Spec:** `docs/superpowers/specs/2026-12-23-referee-commissioner-design.md`

## Global Constraints

- Identifikátory anglicky, texty česky bez dlouhé pomlčky, žádný prázdný catch, UI jen z `@/components/ui`.
- Migrace jen přidává, bez `ON DELETE CASCADE`. `REFEREE_POOL_MIX` se nemění.
- Důvěra nikdy nevstupuje do zápasu. Okres bez licencí se deleguje přesně jako dnes.
- Zápas nikdy nezůstane bez sudího.

## Rozhodnutí, která spec nechal otevřená

| Věc | Hodnota | Proč |
|---|---|---|
| Klíč důvěry | sudí + `teams.user_id` komisaře | patří člověku, nový trenér klubu začíná od nuly |
| Kurz | +15 důvěry při zaplacení | |
| Licence | +20 důvěry | |
| Licence nevyřízená 14 herních dnů po splnění podmínky | −10, opakuje se po dalších 14 dnech | spec: „stojí důvěru“ |
| Prahy | pod −50 odmítne, pod −20 polovina, od +30 o čtvrtinu víc | jeden kurz a licence stačí na +35 |
| Hojení | záporná důvěra se vrací o bod za odehrané kolo řídící soutěže, kladná zůstává | bez toho by se z −50 nešlo vrátit |
| Kurzy | zkušenost +10, kondice +15, domácí prostředí o 15 blíž k 50 | přínos se spočítá při objednání a komisař ho vidí předem |
| Rozpočet | pravidlo `referee_training_budget`, 0 až 60 000 Kč, výchozí 0, platí hned po schválení | tři souběžné kurzy po 14 dnech = nejvýš 15 kurzů za sezónu |
| Kdo platí | pokladna řídící soutěže, jen z volných peněz | |
| První licence | dostane je okres, kde je obsazená funkce komisaře | prezident v zastoupení licence nezakládá |
| Pohár a turnaje | píská aspoň licence B | „C jen U21“ |

## Review Focus

- Kurz objednaný dvakrát rychle po sobě: strhnou se jedny peníze a běží jeden kurz.
- Opakovaný denní tick: přínos kurzu se přičte jednou.
- Konec sezóny uprostřed kurzu: herní čas se vrátí zpět, kurz se přesto dokončí.
- Všichni sudí s licencí A mají ten den zápas: přebor dostane licenci B, ne unaveného sudího.
- Cizí klub si vyžádá listinu: důvěru v odpovědi nenajde.

## Úkoly

### 1. Důvěra
- `migrations/0351_referee_commissioner.sql`: `referee_commissioner_trust(referee_id, user_id, trust, reason, updated_at, PK)`, `referee_courses`, `referees.licence`, `referees.licence_due_since`, `competition_rules.referee_training_budget`.
- `src/referees/trust.ts`: `changeTrust(db, { refereeId, userId, delta, reason })`, `trustOf(db, userId)`, `healTrust(db, district)`, `commissionerUser(db, teamId)`.
- `swapReferee`, `applyRefereePause`, `applyRefereeBan({ bannedByTeamId })` píšou do důvěry; hlasované vyškrtnutí beze změny.
- Test: `src/referees/commissioner.db.test.ts`.

### 2. Licence a delegace
- `src/referees/licences.ts`: `licenceFor(experience)`, `requiredLicence({ level, league_type })`, `eligibleReferees(pool, required)`, `ensureLicences(db, district)`, `grantLicence(...)`, `punishOverdueLicences(db, gameDate)`.
- `pickRefereesForRound(..., required?)`; kola téhož dne se delegují od přeboru dolů; výměna nabízí jen sudí s licencí.
- Test: `src/referees/licences.test.ts` a db test.

### 3. Školení
- `src/referees/courses.ts`: `COURSES`, `courseGain(kind, referee, trust)`, `orderCourse(...)`, `finishRefereeCourses(db, gameDate)`.
- Nový typ `referee_training` v pokladně, `reference_id` = `refcourse-<id>`, krok denního ticku, oznámení komisaři.

### 4. API
- `GET /competition/:id/referees` + licence, kurzy, rozpočet; důvěra jen přihlášenému komisaři.
- `POST /teams/:id/competition/referee-courses`, `POST /teams/:id/competition/referee-licences`, `GET /referees/:id` + licence a kurzy.

### 5. Web
- Panel komisaře (školení, licence, důvěra, tlačítka z kitu), karta sudího, listina, pokladna, pravomoci, nápověda.

### 6. Ověření
- Simulace delegace a sporných situací na kopii produkce, volání API lokálně, prohlížeč na počítači i 375 px, build webu.
