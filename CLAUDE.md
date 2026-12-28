# CLAUDE.md — fmko (Prales) project guardrails

> **Tento soubor je povinný read** na začátku každé session. Obsahuje tvrdá pravidla,
> postupy a reference. Memory a hooky jsou druhá vrstva — toto je první.

---

## 🚨 Tvrdá pravidla (hlídají je i hooky)

1. **NIKDY push/merge/deploy na `main` bez výslovného souhlasu.**
   - Výslovný souhlas = uživatel napsal "nasad na main", "dej na prod", "mergni", nebo podobné.
   - Všechno ostatní = testing branch.
   - Hook `block-main-push.sh` to technicky blokuje — neobcházet.

2. **NIKDY oprav bug bez investigace + schválení.**
   - Protokol: **reprodukuj → root cause → report → čekat na OK → fix**.
   - Použij subagent `bug-hunter` (read-only) pro systematickou analýzu.
   - Žádný "symptom fix". Žádný "asi by to mohlo být tohle".

3. **NIKDY prázdný catch** (`.catch(() => {})`, `.catch(() => null)`, `catch {}`).
   - Server: `logger.warn({ module: "xyz" }, "popis", e)` nebo `logger.error`
   - Client: `console.error("popis:", e)` nebo `console.warn`
   - Hook `check-empty-catch.sh` to detekuje a upozorní.

4. **NIKDY write operace na `prales-db-prod` bez souhlasu.**
   - Testovací DB: `prales-db-test`
   - Hook `block-prod-d1-write.sh` blokuje UPDATE/DELETE/INSERT/REPLACE/DROP/TRUNCATE i ALTER kromě `ADD COLUMN`.
   - Přidávací migrace (`ALTER TABLE ... ADD COLUMN`, `CREATE TABLE/INDEX`) pouští, i přes `--file` (kontroluje obsah souboru). Záloha před nimi dál povinná.

5. **NIKDY "zdá se že to funguje".**
   - Backend změna → curl test API endpointu + ověření výstupu
   - Frontend změna → MCP browser test (login, navigace, screenshot)
   - Hybrid → oboje
   - Použij slash command `/verify` pro checklist.

6. **NIKDY české identifikátory v kódu.**
   - Proměnné, funkce, typy, komponenty, názvy souborů, props, klíče objektů i id v testech: anglicky.
   - Česky jen texty pro hráče, komentáře a popisy testů (`describe`/`it`).
   - České názvy, které už v repu jsou (`tymyDivaka`, `youth.ts`…), nenapodobovat.
   - Před každým commitem projít nové názvy: `git diff --cached | grep "^+" | grep -oE "\b(const|let|function|interface|type|class)\s+\w+" | sort -u`

7. **NIKDY ručně stavěné UI prvky. Každá stránka stojí na `@/components/ui`.**
   - Tlačítko = `<Button variant="primary|secondary|danger|ghost" size=…>` (nebo `btn btn-*`), nikdy `<button className="px-3 py-2.5 rounded-control bg-pitch-500 …">`.
   - Chyba = `ErrorBox`, stav = `StatusChip`, seznam = `ListCard`/`ListRow`, volba ze 2–6 možností = `ChoiceGroup`,
     pole = `Input` / třída `select` / `MoneyInput`, potvrzení = `useConfirm({ sheet: true })`, načítání = `PageLoading`/`SectionLoading`,
     částka = `formatKc`. Barvy jen tokeny (`border-line`, ne `border-gray-200`).
   - Před psaním nové stránky otevřít nejbližší existující stránku (Finance, Trénink…) a převzít její strukturu a díly 1:1.
     Když díl něco neumí, říct to uživateli, ne si postavit vlastní.
   - Před commitem UI: `git diff --cached | grep "^+" | grep -nE "<button|<select|border-gray-|bg-gray-|rounded-control|text-card-red\"|window.confirm"`
     a každý nález nahradit dílem z kitu. Platí i pro UI napsané subagentem.
   - Postup a seznam dílů: `docs/redesign-prvku/plan.md`. Porušeno 11-28 na Pokladničce.

---

## 🚢 Deploy workflow

```
1. Implement on testing branch (git checkout testing)
2. Build locally: cd apps/web && npx next build --no-lint
3. Commit staged changes with descriptive message
4. git push origin testing
5. Wait ~90s: sleep 80 && gh run list --branch testing --limit 1 --json status,conclusion
6. Verify API: curl k ověření endpointu
7. Verify FE: MCP browser — login, navigace, screenshot
8. ✋ STOP — čekat na "nasad na main"
9. Cherry-pick schválených commitů ve worktree + `git push origin HEAD:main` (postup v `/ship-prod`; merge testingu by vzal i neschválené commity)
10. Verify prod deploy (sleep + gh run)
```

Slash commands:
- `/ship-test` — kroky 1–7
- `/ship-prod` — kroky 9–10 (JEN po souhlasu)

---

## 🐛 Bug investigation protokol

```
1. Reprodukuj — curl API / MCP browser / DB query
2. Root cause — PROČ, ne jen CO
3. Related code — find_referencing_symbols, Grep
4. Impact — co dalšího se rozbije?
5. Report uživateli:
   ## Příčina
   ## Řešení (návrh)
   ## Dopad
6. ✋ STOP — čekat na schválení
7. Teprve pak implementuj + testuj
```

Pro tento workflow použij **subagent `bug-hunter`** — má read-only tools a vrací strukturovaný report.

---

## 🗄️ D1 query cheat sheet

**Escape hell řešen jednou provždy.**

### ✅ FUNKČNÍ vzor
```bash
# Single quotes wrapping --command, double quotes uvnitř
npx wrangler d1 execute prales-db-test --remote --json --command 'SELECT col FROM table WHERE x = "value"'
```

### ✅ JSON extract (`$.field`)
```bash
npx wrangler d1 execute prales-db-test --remote --json --command 'SELECT json_extract(data, "$.field") FROM players WHERE team_id = "abc"'
```

### ✅ UPDATE s JSON
```bash
npx wrangler d1 execute prales-db-test --remote --json --command 'UPDATE players SET life_context = json_set(life_context, "$.condition", 100) WHERE team_id = "abc"'
```

### ❌ NEPOUŽÍVAT
```bash
# Backslash escape ve double quotes — rozbité v bash
npx wrangler d1 execute prales-db-test --remote --json --command "SELECT json_extract(x, '\$.field')"

# Smíšené quotes — taky rozbité
npx wrangler d1 execute prales-db-test --remote --json --command "SELECT * FROM t WHERE x = 'value'"
```

**Pravidlo:** vnější `'`, vnitřní `"`. Nikdy backslash před `$`.

### Hromadné SQL soubory
Pokud je SQL složité, napiš do `/tmp/query.sql` a pak:
```bash
npx wrangler d1 execute prales-db-test --remote --file /tmp/query.sql
```

---

## ☁️ Cloudflare gotchas

### Cron triggers
- **Plán: Workers Paid ($5/měs)** — limit **250 cron triggers/účet**, prostor je volný
- Produkce (`wrangler.toml` top level): **21 cronů** (20 1, 0 3, 0 5, 0 6, 0 7, 0 10, 0 11, 45 12, 0 14, 0 15, 5 15, 20 15, 0 16, 5 16, 20 16, 0 17, 5 17, 20 17, 15 * * * *, 30 * * * *, hlídač kola 8,18,28,38,48,58 15-20) — můžeš přidávat další
- `30 * * * *` = Telefon každou hodinu (zprávy „jen tak" a odložené zprávy hráčů, `messaging/casual-messages.ts`).
  V `index.ts` se zpracuje hned na začátku a skončí `return`: bloky níž se řídí jen pražskou hodinou
  (pohár od poledne) a hodinový cron by je spouštěl každou hodinu.
- **AI trenéři** (`ai-coach/jobs.ts`, od 2026-10-25), taky s `return` hned na začátku `index.ts`:
  `0 7` sestavy na dnešní zápasy a v herní pondělí týdenní správa klubu, `45 12` chybějící sestavy,
  `15 * * * *` hodinová práce (odpovědi na nabídky, trh, přáteláky; v 18:xx v Praze ne, fronta patří kolu).
  Cron jen rozešle zprávy `ai_coach` do MATCH_QUEUE, jeden klub = jedna zpráva. Přepínač
  `ai_coach_mode` v CACHE_KV (`off` | `shadow` | `on`), převzetí opuštěných klubů vypíná `ai_club_takeover = off`.
- **Liga U21 hraje v 17:00 a áčka v 18:00 v Praze: v létě 15:xx a 16:xx UTC, v zimě 16:xx a 17:xx UTC.**
  Co smí který cron hrát, rozhoduje skutečná pražská hodina (`matchTickScope` v `lib/match-tick-schedule.ts`):
  v 17:xx jen ligy U21, přáteláky, turnaj a údržba lig až v 18:xx. Kolo se bere podle dne, takže áčko
  zařazené v 17:00 by se odehrálo o hodinu dřív (stalo se v zimě do 2026-10-24).
- `20 16` / `20 17` jen dohrává zaseklá kola (v 18:20 v Praze). Recovery bere kolo až po 15 minutách od zamčení
  (`season_calendar.locked_at`), protože kolo se hraje ~5 minut a recovery z `5 16` dřív
  sahala na běžící kolo a zápasy se odsimulovaly dvakrát (incident 2026-09-21).
- **Hlídač kola** (`queue/round-watch.ts`, od 2026-12-03, taky s časným `return`): každých deset minut vrátí do fronty
  kola bez pulsu a kola bez dokončené agendy (Zpravodaj) a dopočítá napůl zpracované zápasy. Běh fronty může Cloudflare
  kdykoli utnout, 9. 11. a 3. 12. tak spadla všechna rozehraná kola naráz.
- **Kolo se hraje po jednom zápase na zprávu** (`handOverRound` v `season/league-round.ts`): běh odehraje zápas a kolo
  předá další zprávě, poslední kolo uzavře (sázky, rozhovory, Zpravodaj). Utnutý běh tak vezme nanejvýš jeden zápas.
  V `queue_runs` jsou průběžné zprávy `partial` a uzavření `done`. Vcelku se hrají jen dopočítávaná kola (`whole`).
- **Noční crony `0 3` a `0 5` běží v Durable Objectu** `NIGHTLY_RUNNER` (`lib/nightly-runner.ts`, od 2026-12-23), protože
  Cloudflare pouští crony v náhodném datacentru a z Ameriky nebo Asie noční práce nestihla 15 minut (D1 je ve východní Evropě).
  Vypnutí bez nasazení: klíč `nightly_runner = off` v CACHE_KV. Kde běží a jak rychle odpovídá databáze:
  `GET /api/admin/nightly-runner`.
- **Práce zaměstnanců (`staff-tick.ts`) se po utnutí navazuje v `0 6`** podle kroků `staff:*` v `daily_tick_steps`, klub = jedna
  dávka i se záznamem. Stav `GET /api/admin/staff-tick`, ruční dodělání `POST /api/admin/staff-tick/finish`.
  Nový denní krok přidávat vždy se záznamem kroku, ne jako další dotaz do smyčky přes kluby.
- **Crony jsou v UTC, poledne v Praze se v čase posouvá.** Proto jsou v plánu `0 10` i `0 11`:
  v létě je poledne 10:00 UTC, v zimě 11:00 UTC. Pohárový tick se řídí skutečnou pražskou
  hodinou (`Intl.DateTimeFormat` s `Europe/Prague` v `index.ts`), ne samotným cronem.
  Pohár se **neposouvá v nočním ticku** — od 2026-08-28 to `daily-tick.ts` nedělá, jinak by se
  kolo odbylo v 5 ráno, než kdokoli vstane.
- Testing (`[env.testing.triggers]`): **od 2026-08-17 zrcadlí produkci, teď 20 cronů** (bez noční zálohy `20 1`).
  Dřívější pravidlo `crons = []` vzniklo kvůli limitu Free plánu (5/účet) a je zastaralé.
  Ověřeno přes Cloudflare API: účet je na Workers Paid, napříč workery běželo 8 cronů,
  po přidání testingu je jich 15 z 250.
- ⚠️ **Testing sdílí s produkcí hodnotu `GEMINI_API_KEY`.** Aby testovací crony neujídaly
  produkční kvótu, drží se přepínač `ai_provider` v testing CACHE_KV na `off`
  (nebo `workers-ai`). Default je `gemini`, takže produkce je nedotčená.
  Přepnutí: `POST /api/admin/ai-provider?provider=off|gemini|workers-ai`
- Před přidáním cronu zkontroluj že není už stejný (nebo podobný) jinde

### D1 migrace
- `wrangler d1 migrations apply` často selhává na existující tabulky
- Preferovat manuální: `npx wrangler d1 execute <db> --remote --command 'ALTER TABLE ...'`
- Prod: jen po výslovném souhlasu

### Deploy failures
- `cron triggers exceeded limit` → sečíst crony přes VŠECHNY workery účtu (limit 250), ne jen prales-api
- `rows_read exceeded` → D1 query čte příliš dat, zoptimalizovat nebo index
- `FK constraint failed` → orphan data, postupně mazat reference přes všechny tabulky

---

## 🧪 Testing protocol (povinné pro každou změnu)

### Backend (API)
```bash
# Ověřit endpoint přímo
curl -s "https://api-test.prales.fun/api/teams/TEAMID/something" | python3 -m json.tool
```

### Frontend (FE)
```
1. mcp__claude-in-chrome__tabs_context_mcp (createIfEmpty: true)
2. mcp__claude-in-chrome__navigate → https://test.prales.fun/login
3. Login jako testovací uživatel
4. Navigate na upravenou stránku
5. Screenshot + verify visual
6. Klikatelný flow — happy path + 1 error case
```

### Obojí (hybrid)
Backend endpoint + FE stránka co ho používá → oboje ověřit.

**Nikdy netvrdit "funguje" bez verifikace.** Slash command `/verify` má checklist.

---

## 🧠 Memory reference

Všechny feedback a reference jsou v `~/.claude/projects/-Users-savrik-Projects-fmko/memory/`. Důležité:

- `feedback_testing_only.md` — absolutní zákaz main pushů
- `feedback_no_empty_catch.md` — žádné prázdné catches
- `feedback_test_before_claiming.md` — testovat před tvrzením
- `feedback_complete_testing.md` — API + MCP browser oboje
- `feedback_bug_investigation.md` — investigate před fix
- `feedback_approval_required.md` — žádný fix bez schválení
- `reference_d1_escape.md` — D1 query escape cheat sheet
- `reference_cloudflare_limits.md` — Cloudflare nástrahy
- `reference_wipe_script.md` — wipe DB skript

Plné memory index v `MEMORY.md`.

---

## 📂 Projekt struktura

```
fmko/
├── apps/
│   ├── api/  (Hono + D1 + Cloudflare Workers, testing+prod envs)
│   └── web/  (Next.js 15 + Cloudflare Pages)
├── packages/
│   ├── db/      (Drizzle schema)
│   ├── shared/  (sdílené typy)
│   └── ui/      (Tailwind komponenty)
├── scripts/
│   └── upload-seed.mjs
├── .claude/
│   ├── settings.json      (sdílené hooks config)
│   ├── settings.local.json (lokální permissions — allow-list)
│   ├── hooks/             (shell skripty pro hooks)
│   ├── commands/          (slash commands)
│   └── agents/            (custom subagents)
└── CLAUDE.md              (tento soubor)
```

**Branches:**
- `main` — produkce, auto-deploy na `*.prales.fun`
- `testing` — testovací, auto-deploy na `*-test.prales.fun`

**Deploy trvá ~90 sekund** po push, čekat s `sleep 80 && gh run list`.

---

## 🛑 Red flags — když nastanou, STOP a ptej se

- Uživatel zmiňuje production/prod/main → zkontrolovat branch
- Úkol zahrnuje mazání dat → dvojitý souhlas
- Nejasný scope úkolu → ptát se, ne hádat
- Pre-existing test selhává → není to moje chyba, reportovat
- "Prostě to oprav" bez kontextu → nejdřív investigate
- Uživatel vyjadřuje frustraci z chyby → poslouchat, ne překrývat

---

## 🎨 Design inspirace (`.claude/design-md/`)

Kolekce DESIGN.md z 54 populárních webů ([awesome-design-md](https://github.com/VoltAgent/awesome-design-md)). Každá složka obsahuje `DESIGN.md` s kompletním design systémem dané aplikace — barvy, typografie, spacing, komponenty, interaction patterns.

**Dostupné designy:**
airbnb, airtable, apple, bmw, cal, claude, clay, clickhouse, cohere, coinbase, composio, cursor, elevenlabs, expo, figma, framer, hashicorp, ibm, intercom, kraken, linear.app, lovable, minimax, mintlify, miro, mistral.ai, mongodb, notion, nvidia, ollama, opencode.ai, pinterest, posthog, raycast, replicate, resend, revolut, runwayml, sanity, sentry, spacex, spotify, stripe, supabase, superhuman, together.ai, uber, vercel, voltagent, warp, webflow, wise, x.ai, zapier

**Jak použít:**
- Před designováním UI: `Read .claude/design-md/<name>/DESIGN.md`
- Uživatel řekne "udělej to ve stylu Linear" → přečti `linear.app/DESIGN.md`
- Pro fmko (béžový/sport) jsou relevantní: Stripe, Notion, Superhuman, Raycast (minimalismus + typografie)

## ⚡ Quick reference

| Akce | Příkaz |
|------|--------|
| Spustit dev | `npm run dev` |
| Build web | `cd apps/web && npx next build --no-lint` |
| Typecheck | `npm run typecheck` |
| D1 test query | `npx wrangler d1 execute prales-db-test --remote --json --command '...'` |
| Deploy status | `gh run list --branch testing --limit 1 --json status,conclusion` |
| Wipe test data | `bash apps/api/scripts/wipe-game-data.sh` |
| Memory index | Read `~/.claude/projects/-Users-savrik-Projects-fmko/memory/MEMORY.md` |
