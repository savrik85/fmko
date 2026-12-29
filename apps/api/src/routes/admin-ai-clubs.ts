/**
 * Admin: AI kluby jako normální kluby (spec docs/superpowers/specs/2026-10-25-ai-clubs-design.md).
 *
 * POST /api/admin/ai-clubs/level?leagueId=&mode=&seed=&dryRun=1
 *   Narovnání klubů ligy, které vede AI (3.8). `dryRun=1` vrátí jen plán (tabulka před a po
 *   pro každý klub), bez něj se plán rovnou provede. Stejné `seed` dá stejný plán, takže se
 *   nanečisto zkontrolovaný plán provede beze změny. Bez `seed` se vylosuje a vrátí v plánu.
 *   Volitelně `teamIds=a,b` jen pro vybrané kluby. U21 liga se narovná stejným voláním.
 *   Volitelně `refLeagueId`: vzorem jsou lidé z jiné ligy (league-humans: ČB podle Prahy,
 *   below-league: IV. třída pod III. třídu místo pod přebor).
 *   Lidský klub jen výslovně v `teamIds`, s `percentile=0.5` na střed vzoru: jen přidává,
 *   nic nebere, bez hráčů, zaměstnanců a AI povahy navíc (Strakonice a ČB 11/2026).
 *   `squadOnly=1` zvedne jen hráče, stadion, vybavení, peníze i reputace zůstanou.
 *   `top11=46.5` je pevný cíl jedenáctky místo vzoru, `maxRating=52` strop, nad který se nezvedne
 *   žádný hráč lidského klubu (kdo je výš, zůstane). Obojí jen s `teamIds`.
 *
 * POST /api/admin/ai-clubs/weaken?leagueId=&shift=8&budgetCap=60000&dryRun=1
 *   Oslabení původních AI klubů ligy o `shift` bodů hodnocení na hráče a rozpočet na
 *   `budgetCap` (ai-clubs/weaken.ts). Lidský a převzatý klub zůstanou. Jen jednou na ligu,
 *   znovu s `force=1`. `shift=0` s `budgetCap` srovná jen rozpočty: po dohnaných kolech, za
 *   která kluby dostaly vstupné, ale ne týdenní výdaje. Smí se opakovat, hráčů se netýká.
 *
 * POST /api/admin/ai-clubs/lower-league?district=Prachatice&seed=&dryRun=1
 *   III. třída okresu uprostřed sezóny (část 2): 14 AI klubů z největších obcí bez klubu,
 *   U21, rozpis středa a neděle do posledního kola přeboru, bez postupu a sestupu,
 *   narovnání. `dryRun=1` vrátí obce, jména klubů a rozpis. Opakované volání dokončí
 *   rozdělanou ligu (např. po překročení limitu dotazů).
 *   `level=iv_trida` založí pod III. třídou IV. třídu: úterý a sobota, doplňkové čtvrtky,
 *   když je potřeba, dohrávková neděle (čtyři kola týdně), síla klubů pod III. třídou.
 *   `villages=id1,id2` vynutí obce, které by se podle velikosti do výběru nedostaly.
 *
 * POST /api/admin/ai-clubs/open-district?district=České Budějovice&dryRun=1
 *   Spuštění ligy okresu: otevře okres registracím (část 1).
 *
 * POST /api/admin/ai-clubs/extend-schedule?leagueId=&dryRun=1
 *   Liga s jednokolovým rozpisem (založená registrací uprostřed sezóny do 2026-11-16) dostane
 *   plné dvoukolo: zbylá kola se posunou na dřívější termíny, přibudou odvety, U21 den po áčku.
 *   `dryRun=1` vrátí jen přehled posunů a nových kol. Opakované volání dokončí rozdělanou U21.
 *
 * POST /api/admin/ai-clubs/delete-league?leagueId=&dryRun=1&humanTeams=&closeDistrict=1
 *   Smaže seniorskou ligu i s U21: kluby, hráče, zápasy a všechno, co na ně odkazuje. Účty lidí
 *   zůstávají. `dryRun=1` vrátí, kolik řádků ve kterých tabulkách zmizí, a vazby na kluby mimo
 *   ligu, které smazání nedovolí. Naostro je potřeba `humanTeams` = počet klubů vedených
 *   člověkem z běhu nanečisto. `closeDistrict=1` zavře okres novým registracím.
 *
 * POST /api/admin/ai-clubs/align-schedule?leagueId=&refLeagueId=&dryRun=1
 *   Kola ligy (a její U21, o den později) dostanou termíny stejných kol vzorové ligy. Kola,
 *   jejichž termín už minul, pak dopočítá `POST /api/game/run-matches?leagueId=`, jedno na volání.
 *
 * POST /api/admin/ai-clubs/clear-schedule?leagueId=&dryRun=1
 *   Zruší rozpis ligy, která ještě nehrála (i U21). Kluby zůstanou, liga čeká v přípravném období.
 *
 * POST /api/admin/ai-clubs/start-league?leagueId=&dryRun=1
 *   Ruční spuštění ligy, která čeká bez rozpisu (jinak ji spustí první registrace): rozpis podle
 *   nejbližší vyšší soutěže okresu, U21 o den později, zameškaná kola dopočítá fronta zápasů.
 *   `refLeagueId=` vezme rozpis ligy z jiného okresu (přebor nového okresu).
 *
 * POST /api/admin/ai-clubs/district-league?district=Česká Lípa&refLeagueId=&villages=id1,…,id14&seed=&dryRun=1
 *   Přebor nového okresu před jeho otevřením: 14 AI klubů v uvedených obcích i s U21, narovnaných
 *   podle lidí ze vzorové ligy. Liga čeká zavřená bez rozpisu na `start-league` s `refLeagueId`.
 *   `dryRun=1` vrátí obce, jména klubů a termíny vzoru. Opakované volání dokončí rozdělanou ligu.
 *
 * POST /api/admin/ai-clubs/raise-pitch?teamIds=a,b&pitch=100&dryRun=1
 *   Trávník vyjmenovaných klubů (i lidských) pod `pitch` zvedne na tuhle hodnotu, umělku nechá být.
 *
 * POST /api/admin/ai-clubs/repair-opened-league?leagueId=&pitch=90&refundFines=1&dryRun=1
 *   Náprava ligy, která do 2026-12-26 čekala zavřená jen napůl: trávníky pod `pitch` na tuhle
 *   hodnotu, s `refundFines=1` i vrácení pokut za trávník, které AI kluby dostaly, když nehrály.
 *
 * POST /api/admin/ai-clubs/facilities?dryRun=1
 *   Řádek stadionu a vybavení všem klubům v ligách, které ho ještě nemají.
 *
 * POST /api/admin/ai-clubs/u21-ai-managers?dryRun=1
 *   Smaže AI trenéry, kteří omylem vznikli u U21 týmů (trenér patří áčku).
 *
 * POST /api/admin/ai-clubs/takeover?dryRun=1
 *   Převzetí opuštěných klubů hned, bez čekání na noční tick (3.1). `dryRun=1` jen vypíše,
 *   koho by AI převzala. Přepínač `ai_club_takeover` hlídá jen noční tick, tohle je ruční akce.
 */

import { Hono } from "hono";
import type { Bindings } from "../index";
import { requireAdmin, requireAuth } from "../auth/middleware";
import { applyLeveling, LEVELING_MODES, planLeveling, type LevelingMode } from "../ai-clubs/leveling";
import { applyWeakening, MAX_WEAKEN_SHIFT, planWeakening } from "../ai-clubs/weaken";
import { cryptoSeed } from "../generators/rng";
import { findAbandonedClubs, MAX_TAKEOVERS_PER_RUN, releaseClubForNewcomer, runAbandonedClubTakeover } from "../ai-clubs/abandoned";
import { openDistrictRegistration } from "../ai-clubs/district-opening";
import { alignLeagueSchedule } from "../league/align-schedule";
import { settleCaughtUpLeague } from "../league/catch-up-round";
import { closeWaitingLeague } from "../league/waiting-league";
import { repairOpenedLeague } from "../league/waiting-league-repair";
import { raisePitches } from "../stadium/raise-pitch";
import { withdrawStaleAiListings } from "../ai-clubs/stale-listings";
import { enqueueLeagueCatchUp, reviewOpenedClubs, startWaitingLeague } from "../league/start-league";
import { clearLeagueSchedule, deleteLeague } from "../league/delete-league";
import { extendLeagueToDouble } from "../league/extend-schedule";
import { backfillClubFacilities } from "../ai-clubs/facilities-backfill";
import { cleanupU21AiManagers } from "../ai-clubs/u21-manager-cleanup";
import { createLowerLeague, isLowerLeagueLevel, LowerLeagueError } from "../league/lower-league-setup";
import { createDistrictLeague, DistrictLeagueError } from "../league/district-league-setup";
import { logger } from "../lib/logger";

const M = "admin-ai-clubs";

export const adminAiClubsRouter = new Hono<{ Bindings: Bindings }>();

adminAiClubsRouter.use("*", requireAuth, requireAdmin);

function parseSeed(raw: string | undefined): number | null {
  if (raw === undefined || raw === "") return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 0xffffffff ? n : null;
}

function isDryRun(raw: string | undefined): boolean {
  return raw === "1" || raw === "true";
}

adminAiClubsRouter.post("/level", async (c) => {
  const leagueId = c.req.query("leagueId");
  const mode = c.req.query("mode") as LevelingMode | undefined;
  if (!leagueId) return c.json({ error: "Chybí leagueId" }, 400);
  if (!mode || !LEVELING_MODES.includes(mode)) {
    return c.json({ error: `Neznámý režim, povolené jsou ${LEVELING_MODES.join(", ")}` }, 400);
  }
  const rawSeed = c.req.query("seed");
  const parsedSeed = parseSeed(rawSeed);
  if (rawSeed !== undefined && rawSeed !== "" && parsedSeed === null) return c.json({ error: "seed musí být celé číslo 0 až 4294967295" }, 400);
  const seed = parsedSeed ?? cryptoSeed();
  const teamIds = c.req.query("teamIds")?.split(",").map((s) => s.trim()).filter(Boolean);
  const referenceLeagueId = c.req.query("refLeagueId") || undefined;
  if (referenceLeagueId && mode === "newcomer") return c.json({ error: "refLeagueId jde jen s režimy league-humans a below-league" }, 400);
  // Pevný percentil vzoru (lidský nováček na střed = 0.5); jen s výslovným seznamem klubů.
  const rawPercentile = c.req.query("percentile");
  const percentile = rawPercentile !== undefined && rawPercentile !== "" ? Number(rawPercentile) : undefined;
  if (percentile !== undefined && !(Number.isFinite(percentile) && percentile >= 0 && percentile <= 1)) {
    return c.json({ error: "percentile musí být číslo 0 až 1" }, 400);
  }
  if (percentile !== undefined && !teamIds?.length) return c.json({ error: "percentile jde jen s teamIds" }, 400);
  const limits: { top11?: number; maxRating?: number } = {};
  for (const key of ["top11", "maxRating"] as const) {
    const raw = c.req.query(key);
    if (raw === undefined || raw === "") continue;
    const value = Number(raw);
    if (!(Number.isFinite(value) && value >= 1 && value <= 99)) return c.json({ error: `${key} musí být číslo 1 až 99` }, 400);
    if (!teamIds?.length) return c.json({ error: `${key} jde jen s teamIds` }, 400);
    limits[key] = value;
  }

  const league = await c.env.DB.prepare("SELECT id FROM leagues WHERE id = ?").bind(leagueId).first<{ id: string }>();
  if (!league) return c.json({ error: "Liga neexistuje" }, 404);
  if (referenceLeagueId) {
    const ref = await c.env.DB.prepare("SELECT id FROM leagues WHERE id = ?").bind(referenceLeagueId).first<{ id: string }>();
    if (!ref) return c.json({ error: "Vzorová liga neexistuje" }, 404);
  }

  try {
    const squadOnly = c.req.query("squadOnly") === "1";
    const plan = await planLeveling(c.env.DB, { leagueId, mode, seed, teamIds, referenceLeagueId, percentile, squadOnly, ...limits });
    if (isDryRun(c.req.query("dryRun"))) return c.json({ dryRun: true, plan });
    const result = await applyLeveling(c.env.DB, plan);
    return c.json({ dryRun: false, plan, result });
  } catch (e) {
    logger.error({ module: M }, `narovnání ligy ${leagueId} (${mode})`, e);
    return c.json({ error: "Narovnání selhalo, podrobnosti jsou v logu" }, 500);
  }
});

/** Značka provedeného oslabení: podruhé by kluby klesly znovu o celý posun. */
const weakenDoneKey = (leagueId: string) => `ai_weaken_done:${leagueId}`;

adminAiClubsRouter.post("/weaken", async (c) => {
  const leagueId = c.req.query("leagueId");
  if (!leagueId) return c.json({ error: "Chybí leagueId" }, 400);
  const rawShift = c.req.query("shift");
  const shift = rawShift ? Number(rawShift) : NaN;
  const rawCap = c.req.query("budgetCap");
  const budgetCap = rawCap !== undefined && rawCap !== "" ? Number(rawCap) : null;
  if (budgetCap !== null && !(Number.isInteger(budgetCap) && budgetCap >= 0)) {
    return c.json({ error: "budgetCap musí být nezáporné celé číslo" }, 400);
  }
  const budgetsOnly = shift === 0 && budgetCap !== null;
  if (!budgetsOnly && !(Number.isInteger(shift) && shift >= 1 && shift <= MAX_WEAKEN_SHIFT)) {
    return c.json({ error: `shift musí být celé číslo 1 až ${MAX_WEAKEN_SHIFT}, nebo 0 s budgetCap` }, 400);
  }
  const league = await c.env.DB.prepare("SELECT id FROM leagues WHERE id = ?").bind(leagueId).first<{ id: string }>();
  if (!league) return c.json({ error: "Liga neexistuje" }, 404);

  const force = c.req.query("force") === "1";
  const done = await c.env.CACHE_KV.get(weakenDoneKey(leagueId));
  if (done && !force && !budgetsOnly) return c.json({ error: `Liga už oslabená byla (${done}). Znovu jen s force=1.` }, 409);

  try {
    const opts = { leagueId, shift, budgetCap };
    if (isDryRun(c.req.query("dryRun"))) return c.json({ dryRun: true, plan: await planWeakening(c.env.DB, opts) });
    const { plan, result } = await applyWeakening(c.env.DB, opts);
    if (!budgetsOnly) await c.env.CACHE_KV.put(weakenDoneKey(leagueId), `${new Date().toISOString()} o ${shift} bodů`);
    return c.json({ dryRun: false, plan, result });
  } catch (e) {
    logger.error({ module: M }, `oslabení ligy ${leagueId} o ${shift}`, e);
    return c.json({ error: "Oslabení selhalo, podrobnosti jsou v logu" }, 500);
  }
});

adminAiClubsRouter.post("/lower-league", async (c) => {
  const district = c.req.query("district")?.trim();
  if (!district) return c.json({ error: "Chybí district" }, 400);
  const rawSeed = c.req.query("seed");
  const parsedSeed = parseSeed(rawSeed);
  if (rawSeed !== undefined && rawSeed !== "" && parsedSeed === null) return c.json({ error: "seed musí být celé číslo 0 až 4294967295" }, 400);
  const seed = parsedSeed ?? cryptoSeed();
  const dryRun = isDryRun(c.req.query("dryRun"));
  const level = c.req.query("level") || "okresni_soutez";
  if (!isLowerLeagueLevel(level)) return c.json({ error: "level musí být okresni_soutez nebo iv_trida" }, 400);

  try {
    const includeVillageIds = (c.req.query("villages") ?? "").split(",").map((v) => v.trim()).filter(Boolean);
    const result = await createLowerLeague(c.env.DB, { district, seed, dryRun, level, includeVillageIds });
    return c.json({ seed, ...result });
  } catch (e) {
    if (e instanceof LowerLeagueError) return c.json({ error: e.message }, 400);
    logger.error({ module: M }, `založení nižší soutěže (${level}) v okrese ${district}`, e);
    return c.json({ error: "Založení soutěže selhalo, podrobnosti jsou v logu. Opakované volání rozdělanou ligu dokončí." }, 500);
  }
});

adminAiClubsRouter.post("/district-league", async (c) => {
  const district = c.req.query("district")?.trim();
  const referenceLeagueId = c.req.query("refLeagueId")?.trim();
  if (!district || !referenceLeagueId) return c.json({ error: "Chybí district nebo refLeagueId" }, 400);
  const rawSeed = c.req.query("seed");
  const parsedSeed = parseSeed(rawSeed);
  if (rawSeed !== undefined && rawSeed !== "" && parsedSeed === null) return c.json({ error: "seed musí být celé číslo 0 až 4294967295" }, 400);
  const seed = parsedSeed ?? cryptoSeed();
  const villageIds = (c.req.query("villages") ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  try {
    const result = await createDistrictLeague(c.env.DB, { district, referenceLeagueId, villageIds, seed, dryRun: isDryRun(c.req.query("dryRun")) });
    return c.json({ seed, ...result });
  } catch (e) {
    if (e instanceof DistrictLeagueError) return c.json({ error: e.message }, 400);
    logger.error({ module: M }, `založení přeboru v okrese ${district}`, e);
    return c.json({ error: "Založení přeboru selhalo, podrobnosti jsou v logu. Opakované volání rozdělanou ligu dokončí." }, 500);
  }
});

adminAiClubsRouter.post("/delete-league", async (c) => {
  const leagueId = c.req.query("leagueId")?.trim();
  if (!leagueId) return c.json({ error: "Chybí leagueId" }, 400);
  const dryRun = isDryRun(c.req.query("dryRun"));
  const rawHumans = c.req.query("humanTeams");
  const expectedHumanTeams = rawHumans !== undefined && /^\d+$/.test(rawHumans) ? Number(rawHumans) : undefined;
  try {
    const result = await deleteLeague(c.env.DB, leagueId, {
      dryRun, expectedHumanTeams, closeDistrict: c.req.query("closeDistrict") === "1",
    });
    return c.json(result, result.ok ? 200 : 400);
  } catch (e) {
    logger.error({ module: M }, `smazání ligy ${leagueId}`, e);
    return c.json({ error: "Smazání ligy selhalo, podrobnosti jsou v logu. Opakované volání domaže zbytek." }, 500);
  }
});

adminAiClubsRouter.post("/align-schedule", async (c) => {
  const leagueId = c.req.query("leagueId")?.trim();
  const referenceLeagueId = c.req.query("refLeagueId")?.trim();
  if (!leagueId || !referenceLeagueId) return c.json({ error: "Chybí leagueId nebo refLeagueId" }, 400);
  try {
    const result = await alignLeagueSchedule(c.env.DB, leagueId, referenceLeagueId, { dryRun: isDryRun(c.req.query("dryRun")) });
    return c.json(result, result.ok ? 200 : 400);
  } catch (e) {
    logger.error({ module: M }, `srovnání rozpisu ligy ${leagueId}`, e);
    return c.json({ error: "Srovnání rozpisu selhalo, podrobnosti jsou v logu" }, 500);
  }
});

// Zpětné vyrovnání kol, která liga dohnala po termínu dřív, než to runner uměl sám
// (Strakonice 2026-11-16): zkrácení zranění a vrácení kondice. S dryRun=1 jen náhled.
adminAiClubsRouter.post("/settle-catch-up", async (c) => {
  const leagueId = c.req.query("leagueId")?.trim();
  if (!leagueId) return c.json({ error: "Chybí leagueId" }, 400);
  try {
    const result = await settleCaughtUpLeague(c.env.DB, c.env.CACHE_KV, leagueId, { dryRun: isDryRun(c.req.query("dryRun")) });
    return c.json(result, result.ok ? 200 : 400);
  } catch (e) {
    logger.error({ module: M }, `vyrovnání dohnaných kol ligy ${leagueId}`, e);
    return c.json({ error: "Vyrovnání dohnaných kol selhalo, podrobnosti jsou v logu" }, 500);
  }
});

// Inzeráty AI klubů s cenou pod pojistkou 60 % dnešní tržní ceny (hráči po vystavení stouplo
// hodnocení, typicky narovnáním): AI by nabídku ve výši inzerátu odmítla, stáhnou se. S dryRun=1 náhled.
adminAiClubsRouter.post("/withdraw-stale-listings", async (c) => {
  const leagueId = c.req.query("leagueId")?.trim();
  if (!leagueId) return c.json({ error: "Chybí leagueId" }, 400);
  try {
    const result = await withdrawStaleAiListings(c.env.DB, leagueId, { dryRun: isDryRun(c.req.query("dryRun")) });
    return c.json(result, result.ok ? 200 : 400);
  } catch (e) {
    logger.error({ module: M }, `zastaralé inzeráty AI klubů ligy ${leagueId}`, e);
    return c.json({ error: "Stažení inzerátů selhalo, podrobnosti jsou v logu" }, 500);
  }
});

// Zavření čekající ligy (IV. třída do zásoby) do první přihlášky: AI kluby nic nedělají,
// trh a přáteláky ji nevidí, rozjeté inzeráty, nabídky a výzvy se stáhnou. S dryRun=1 náhled.
adminAiClubsRouter.post("/close-waiting-league", async (c) => {
  const leagueId = c.req.query("leagueId")?.trim();
  if (!leagueId) return c.json({ error: "Chybí leagueId" }, 400);
  try {
    const result = await closeWaitingLeague(c.env.DB, leagueId, { dryRun: isDryRun(c.req.query("dryRun")) });
    return c.json(result, result.ok ? 200 : 400);
  } catch (e) {
    logger.error({ module: M }, `zavření čekající ligy ${leagueId}`, e);
    return c.json({ error: "Zavření ligy selhalo, podrobnosti jsou v logu" }, 500);
  }
});

adminAiClubsRouter.post("/repair-opened-league", async (c) => {
  const leagueId = c.req.query("leagueId")?.trim();
  if (!leagueId) return c.json({ error: "Chybí leagueId" }, 400);
  const pitch = Number(c.req.query("pitch"));
  if (!Number.isInteger(pitch) || pitch < 1 || pitch > 100) return c.json({ error: "pitch musí být celé číslo 1 až 100" }, 400);
  try {
    const result = await repairOpenedLeague(c.env.DB, {
      leagueId, pitch, refundFines: c.req.query("refundFines") === "1", dryRun: isDryRun(c.req.query("dryRun")),
    });
    return c.json(result, result.ok ? 200 : 400);
  } catch (e) {
    logger.error({ module: M }, `náprava ligy ${leagueId}`, e);
    return c.json({ error: "Náprava ligy selhala, podrobnosti jsou v logu" }, 500);
  }
});

adminAiClubsRouter.post("/raise-pitch", async (c) => {
  const teamIds = [...new Set((c.req.query("teamIds") ?? "").split(",").map((id) => id.trim()).filter(Boolean))];
  if (teamIds.length === 0 || teamIds.length > 50) return c.json({ error: "teamIds: 1 až 50 klubů oddělených čárkou" }, 400);
  const pitch = Number(c.req.query("pitch"));
  if (!Number.isInteger(pitch) || pitch < 1 || pitch > 100) return c.json({ error: "pitch musí být celé číslo 1 až 100" }, 400);
  try {
    return c.json({ ok: true, ...(await raisePitches(c.env.DB, { teamIds, pitch, dryRun: isDryRun(c.req.query("dryRun")) })) });
  } catch (e) {
    logger.error({ module: M }, "zvednutí trávníku", e);
    return c.json({ error: "Zvednutí trávníku selhalo, podrobnosti jsou v logu" }, 500);
  }
});

adminAiClubsRouter.post("/start-league", async (c) => {
  const leagueId = c.req.query("leagueId")?.trim();
  if (!leagueId) return c.json({ error: "Chybí leagueId" }, 400);
  try {
    const result = await startWaitingLeague(c.env.DB, leagueId, {
      dryRun: isDryRun(c.req.query("dryRun")), referenceLeagueId: c.req.query("refLeagueId")?.trim() || undefined,
    });
    const opened = result.ok && !result.dryRun;
    const enqueued = opened ? await enqueueLeagueCatchUp(c.env, result, leagueId) : 0;
    const reviews = opened ? await reviewOpenedClubs(c.env, leagueId) : 0;
    return c.json({ ...result, enqueued, reviews }, result.ok ? 200 : 400);
  } catch (e) {
    logger.error({ module: M }, `spuštění ligy ${leagueId}`, e);
    return c.json({ error: "Spuštění ligy selhalo, podrobnosti jsou v logu" }, 500);
  }
});

adminAiClubsRouter.post("/clear-schedule", async (c) => {
  const leagueId = c.req.query("leagueId")?.trim();
  if (!leagueId) return c.json({ error: "Chybí leagueId" }, 400);
  try {
    const result = await clearLeagueSchedule(c.env.DB, leagueId, { dryRun: isDryRun(c.req.query("dryRun")) });
    return c.json(result, result.ok ? 200 : 400);
  } catch (e) {
    logger.error({ module: M }, `zrušení rozpisu ligy ${leagueId}`, e);
    return c.json({ error: "Zrušení rozpisu selhalo, podrobnosti jsou v logu" }, 500);
  }
});

adminAiClubsRouter.post("/open-district", async (c) => {
  const district = c.req.query("district")?.trim();
  if (!district) return c.json({ error: "Chybí district" }, 400);
  try {
    const result = await openDistrictRegistration(c.env.DB, district, isDryRun(c.req.query("dryRun")));
    return c.json(result);
  } catch (e) {
    logger.error({ module: M }, `otevření okresu ${district}`, e);
    return c.json({ error: "Otevření okresu selhalo, podrobnosti jsou v logu" }, 500);
  }
});

adminAiClubsRouter.post("/extend-schedule", async (c) => {
  const leagueId = c.req.query("leagueId")?.trim();
  if (!leagueId) return c.json({ error: "Chybí leagueId" }, 400);
  try {
    const result = await extendLeagueToDouble(c.env.DB, leagueId, { dryRun: isDryRun(c.req.query("dryRun")) });
    return c.json(result, result.ok ? 200 : 400);
  } catch (e) {
    logger.error({ module: M }, `rozšíření rozpisu ligy ${leagueId}`, e);
    return c.json({ error: "Rozšíření rozpisu selhalo, podrobnosti jsou v logu. Opakované volání dokončí rozdělanou U21." }, 500);
  }
});

adminAiClubsRouter.post("/facilities", async (c) => {
  try {
    const result = await backfillClubFacilities(c.env.DB, isDryRun(c.req.query("dryRun")));
    return c.json(result);
  } catch (e) {
    logger.error({ module: M }, "doplnění stadionů a vybavení", e);
    return c.json({ error: "Doplnění selhalo, podrobnosti jsou v logu" }, 500);
  }
});

adminAiClubsRouter.post("/u21-ai-managers", async (c) => {
  try {
    const result = await cleanupU21AiManagers(c.env.DB, isDryRun(c.req.query("dryRun")));
    return c.json(result);
  } catch (e) {
    logger.error({ module: M }, "úklid AI trenérů u U21", e);
    return c.json({ error: "Úklid selhal, podrobnosti jsou v logu" }, 500);
  }
});

adminAiClubsRouter.post("/takeover", async (c) => {
  const now = new Date();
  try {
    const candidates = await findAbandonedClubs(c.env.DB, now);
    const names = await Promise.all(candidates.map(async (club) => {
      const row = await c.env.DB.prepare("SELECT name FROM teams WHERE id = ?").bind(club.teamId).first<{ name: string }>()
        .catch((e) => { logger.warn({ module: M }, `jméno klubu ${club.teamId}`, e); return null; });
      return { teamId: club.teamId, name: row?.name ?? club.teamId };
    }));
    if (isDryRun(c.req.query("dryRun"))) return c.json({ dryRun: true, clubs: names, brake: MAX_TAKEOVERS_PER_RUN });
    // Nad brzdou jen s výslovným force=1: admin viděl seznam a převzetí potvrzuje.
    const force = c.req.query("force") === "1";
    if (candidates.length > MAX_TAKEOVERS_PER_RUN && !force) {
      return c.json({ error: `Opuštěných klubů je ${candidates.length}, víc než brzda ${MAX_TAKEOVERS_PER_RUN}. Zkontroluj seznam a potvrď force=1.`, clubs: names }, 409);
    }
    const taken = await runAbandonedClubTakeover(c.env.DB, now, { force });
    return c.json({ dryRun: false, clubs: names, taken });
  } catch (e) {
    logger.error({ module: M }, "ruční převzetí opuštěných klubů", e);
    return c.json({ error: "Převzetí selhalo, podrobnosti jsou v logu" }, 500);
  }
});

// Ruční uvolnění klubu neaktivního vlastníka pro nového hráče: klub převezme AI a příští
// registrace v okrese ho hned přepíše vlastním klubem. S dryRun=1 jen ukáže, o který klub jde.
// ownerAgreed=1 = vlastník klub sám předává, neplatí pro něj 7 dní nečinnosti.
adminAiClubsRouter.post("/release", async (c) => {
  const teamId = c.req.query("teamId")?.trim();
  if (!teamId) return c.json({ error: "Chybí teamId" }, 400);
  try {
    const club = await c.env.DB.prepare(
      `SELECT t.name, t.user_id, t.ai_former_user_id, l.name AS league, u.display_name, u.last_activity_at, u.last_login_at
         FROM teams t
         LEFT JOIN leagues l ON l.id = t.league_id
         LEFT JOIN users u ON u.id = CASE WHEN t.user_id = 'ai' THEN t.ai_former_user_id ELSE t.user_id END
        WHERE t.id = ?`,
    ).bind(teamId).first();
    if (!club) return c.json({ error: "Klub neexistuje" }, 404);
    if (isDryRun(c.req.query("dryRun"))) return c.json({ dryRun: true, club });
    const result = await releaseClubForNewcomer(c.env.DB, teamId, new Date(), { ownerAgreed: c.req.query("ownerAgreed") === "1" });
    return c.json({ dryRun: false, club, ...result }, result.released ? 200 : 409);
  } catch (e) {
    logger.error({ module: M }, `uvolnění klubu ${teamId}`, e);
    return c.json({ error: "Uvolnění klubu selhalo, podrobnosti jsou v logu" }, 500);
  }
});
