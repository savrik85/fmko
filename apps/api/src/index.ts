import { Hono } from "hono";
import { cors } from "hono/cors";
import { registrationRouter } from "./routes/registration";
import { publicDistrictRouter } from "./routes/public-district";
import { publicLandingRouter } from "./routes/public-landing";
import { authRouter } from "./routes/auth";
import { villagesRouter } from "./routes/villages";
import { teamsRouter } from "./routes/teams";
import { matchesRouter } from "./routes/matches";
import { friendliesRouter } from "./routes/friendlies";
import { leagueRouter } from "./routes/league";
import { sponsorsRouter } from "./routes/sponsors";
import { gameRouter } from "./routes/game";
import { messagingRouter } from "./routes/messaging";
import { groupChatsRouter } from "./routes/group-chats";
import { socialRouter } from "./routes/social";
import { bugReportsRouter } from "./routes/bug-reports";
import { christmasRouter } from "./routes/christmas";
import { passwordResetRouter } from "./routes/password-reset";
import { goldenCarpRouter } from "./routes/golden-carp";
import { ballRouter } from "./routes/ball";
import { veteransRouter } from "./routes/veterans";
import { pushRouter } from "./routes/push";
import { votesRouter } from "./routes/votes";
import { cashLoansRouter } from "./routes/cash-loans";
import { relationsRouter } from "./routes/relations";
import u21Router from "./routes/u21";
import developmentRouter from "./routes/development";
import { obligationsRouter } from "./routes/obligations";
import { staffRouter } from "./routes/staff";
import { negotiationsRouter } from "./routes/negotiations";
import { scoutingRouter } from "./routes/scouting";
import { coachRouter } from "./routes/coach";
import { equipmentMarketRouter } from "./routes/equipment-market";
import { refereesRouter } from "./routes/referees";
import { fansRouter } from "./routes/fans";
import { incidentsRouter } from "./routes/incidents";
import competitionRouter from "./routes/competition";
import bettingRouter from "./routes/betting";
import tournamentRouter from "./routes/tournament";
import clubPrefixRouter from "./routes/club-prefix";
import finesRouter from "./routes/fines";
import { clubWebsiteRouter } from "./routes/club-website";
import { squadAnalysisRouter } from "./routes/squad-analysis";
import { rivalRouter } from "./routes/rival";
import { menuBadgesRouter } from "./routes/menu-badges";
import { uiPrefsRouter } from "./routes/ui-prefs";
import { analyticsConsentRouter } from "./routes/analytics-consent";
import { adminAiClubsRouter } from "./routes/admin-ai-clubs";
import { adminAiCoachRouter } from "./routes/admin-ai-coach";
import { guardTeamReads } from "./auth/team-read-guard";
import { corsOrigin } from "./lib/cors-origins";
import { requireAdmin } from "./auth/middleware";
// transfers endpoints are in gameRouter
import { recoverStuckRounds } from "./multiplayer/match-runner";
import { ROUND_WATCH_CRON } from "./lib/match-tick-schedule";
import { handleNightlyRequest, isNightlyCron, isNightlyRunnerEnabled, runNightlyRemotely } from "./lib/nightly-runner";
import { executeDailyTick } from "./season/daily-tick";
import { applyMarketLevels } from "./transfers/market-levels";
import {
  isTransientDbError,
  TRANSIENT_DB_ERROR_MESSAGE,
  TRANSIENT_DB_RETRY_AFTER_SECONDS,
} from "./lib/transient-db-error";
import { withDbReadRetry } from "./lib/d1-read-retry";
import type { MatchQueueMessage, ReportQueueMessage } from "./queue/messages";

export type Bindings = {
  DB: D1Database;
  SESSION_KV: KVNamespace;
  CACHE_KV: KVNamespace;
  SEED_DATA: R2Bucket;
  /**
   * Fronty. Volitelné — bez bindingu (lokální dev, starý deploy) běží zpracování
   * po staré cestě "loop". Viz docs/analyza-fronty-2026-08-16.md.
   */
  MATCH_QUEUE?: Queue<MatchQueueMessage>;
  REPORTS_QUEUE?: Queue<ReportQueueMessage>;
  /** Workers AI — používá se jen když je ai_provider = "workers-ai" (dnes testing). */
  AI?: Ai;
  GEMINI_API_KEY: string;
  /** Claude Sonnet pro SMS hráčů a zaměstnanců (lib/claude-text.ts). Zapíná až přepínač `claude_sms` v CACHE_KV. */
  ANTHROPIC_API_KEY?: string;
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;
  VAPID_SUBJECT: string;
  /** GitHub token (jen Actions: zápis na repo fmko), kterým noční cron spouští zálohu DB (lib/backup-trigger.ts). */
  GITHUB_BACKUP_TOKEN?: string;
  /**
   * Základ Cloudflare AI Gateway pro Gemini. Když chybí, volá se Google přímo
   * (dosavadní chování). Nastavuje se jako secret, aby v konfiguraci nefiguroval
   * account id.
   */
  AI_GATEWAY_URL?: string;
  SUNO_API_KEY?: string;
  /** "off" = denní běh nahrávky chorálů sám neobjednává (testing má účet Suno společný s produkcí). */
  CHANT_AUDIO_AUTO?: string;
  REPLICATE_API_TOKEN?: string;
  API_BASE_URL?: string;
  /** Ochrana registrace proti robotům (auth/human-check.ts). Bez obou klíčů je vypnutá. */
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  /** Jen `wrangler dev --var`: vánoční turnaj a okresní ples se na localhostu zkouší s posunutými hodinami (golden-carp/clock.ts). */
  CARP_TEST_CLOCK?: string;
  /**
   * Durable Object pro noční crony, umístěný blízko D1 (lib/nightly-runner.ts).
   * Bez bindingu (testy, lokální skripty) běží noční práce přímo v cronu.
   */
  NIGHTLY_RUNNER?: DurableObjectNamespace;
};

/**
 * Pojistka (recoverStuckRounds) hraje jen zápasy. Agendu po kole (oznámení, články,
 * události mezi koly, úklid) doběhne tohle; dřív ji musel někdo pustit ručně.
 */
async function finishRoundAgendaAfterRecovery(
  env: Bindings, calendarId: string, log: (level: string, msg: string, err?: unknown) => void,
): Promise<void> {
  try {
    const { finishRecoveredRound } = await import("./season/league-round");
    const finished = await finishRecoveredRound(env, calendarId, { owner: true });
    log(finished.ok ? "info" : "warn", `agenda dohraného kola ${calendarId}: ${finished.ok ? `${finished.matches} zápasů` : finished.reason}`);
  } catch (e) {
    log("error", `agenda dohraného kola ${calendarId} selhala`, e);
  }
}

const app = new Hono<{ Bindings: Bindings }>();

// Jen web hry, náhledy Pages a localhost (lib/cors-origins.ts). Požadavky bez Origin CORS neřeší.
app.use("*", cors({ origin: corsOrigin }));

// AI Gateway se nastavuje jednou na vstupu; bez proměnné se volá Google přímo.
app.use("*", async (c, next) => {
  const { configureAiGateway } = await import("./news/gemini-helper");
  configureAiGateway(c.env.AI_GATEWAY_URL);
  // Spotřeba Gemini a hlídání kreditu (lib/gemini-usage.ts), stejně i u cronů a fronty.
  const { configureGeminiUsage } = await import("./lib/gemini-usage");
  configureGeminiUsage(c.env);
  return next();
});

// Úroveň tržních cen z posledních přestupů (transfers/market-levels.ts), stejně i u cronů a fronty.
app.use("*", async (c, next) => {
  await applyMarketLevels(c.env);
  return next();
});

// Global error handler — structured JSON logging, bez expose interních detailů klientovi.
app.onError((err, c) => {
  // Business-level guard z finance-processor: přeložit na 400 s uživatelskou hláškou.
  if (err.message.startsWith("BUDGET_BLOCKED:")) {
    return c.json({ error: err.message.replace(/^BUDGET_BLOCKED:\s*/, "") }, 400);
  }
  const reqId = crypto.randomUUID().slice(0, 8);
  const entry = {
    ts: new Date().toISOString(),
    level: "error",
    mod: "api",
    msg: `${c.req.method} ${c.req.url}`,
    err: err.message,
    stack: err.stack?.split("\n").slice(0, 4).join(" | "),
    reqId,
  };
  // Export databáze nebo přetížení při kole: nejde o chybu kódu, web to zkusí znovu.
  if (isTransientDbError(err)) {
    console.warn(JSON.stringify({ ...entry, level: "warn" }));
    c.header("Retry-After", String(TRANSIENT_DB_RETRY_AFTER_SECONDS));
    return c.json({ error: TRANSIENT_DB_ERROR_MESSAGE, reqId }, 503);
  }
  console.error(JSON.stringify(entry));
  // Vracíme pouze reqId pro debugging, nikoli raw err.message (může obsahovat SQL detaily).
  return c.json({ error: "Interní chyba serveru", reqId }, 500);
});

app.get("/", (c) => c.json({ name: "Prales API", version: "0.2.0" }));
app.get("/health", (c) => c.json({ status: "ok" }));

// Čtení dat klubu je soukromé, dokud cesta není na seznamu veřejných (auth/team-read-guard.ts).
// Musí být před připojením routerů: handler, který odpoví dřív, pozdější middleware nespustí.
app.use("/api/teams/*", guardTeamReads);
// Admin routy dřív chránilo jen to, že se matchesRouter s `use("/admin/*")` připojuje jako první.
// Výslovně tady, ať ochrana nezávisí na pořadí routerů.
app.use("/api/admin/*", requireAdmin);

app.route("/auth", authRouter);
app.route("/api/registration", registrationRouter);
app.route("/api/public", publicLandingRouter);
app.route("/api/public", publicDistrictRouter);
app.route("/api/villages", villagesRouter);
app.route("/api/teams", teamsRouter);
app.route("/api/teams", clubWebsiteRouter);
app.route("/api", matchesRouter);
app.route("/api", friendliesRouter);
app.route("/api", leagueRouter);
app.route("/api", sponsorsRouter);
app.route("/api", gameRouter);
app.route("/api", messagingRouter);
app.route("/api", groupChatsRouter);
app.route("/api", socialRouter);
app.route("/api", bugReportsRouter);
app.route("/api", christmasRouter);
app.route("/api", passwordResetRouter);
app.route("/api", goldenCarpRouter);
app.route("/api", ballRouter);
app.route("/api", veteransRouter);
app.route("/api", pushRouter);
app.route("/api", votesRouter);
app.route("/api", cashLoansRouter);
app.route("/api", relationsRouter);
app.route("/api", u21Router);
app.route("/api", developmentRouter);
app.route("/api", obligationsRouter);
app.route("/api", staffRouter);
app.route("/api", negotiationsRouter);
app.route("/api", scoutingRouter);
app.route("/api", coachRouter);
app.route("/api", equipmentMarketRouter);
app.route("/api", refereesRouter);
app.route("/api", fansRouter);
app.route("/api", incidentsRouter);
app.route("/api", competitionRouter);
app.route("/api", bettingRouter);
app.route("/api", tournamentRouter);
app.route("/api", clubPrefixRouter);
app.route("/api", finesRouter);
app.route("/api", squadAnalysisRouter);
app.route("/api", rivalRouter);
app.route("/api", menuBadgesRouter);
app.route("/api", uiPrefsRouter);
app.route("/api", analyticsConsentRouter);
app.route("/api/admin/ai-clubs", adminAiClubsRouter);
app.route("/api/admin/ai-coach", adminAiCoachRouter);

const worker = {
  // Čtení z D1 se při krátkém výpadku zopakuje (lib/d1-read-retry.ts), ve všech vstupech Workeru.
  fetch: (request: Request, env: Bindings, ctx?: ExecutionContext) => app.fetch(request, withDbReadRetry(env), ctx),

  async scheduled(event: ScheduledEvent, rawEnv: Bindings, ctx: ExecutionContext) {
    const cron = event.cron;
    const log = (level: string, msg: string, err?: any) => {
      const entry: Record<string, unknown> = { ts: new Date().toISOString(), level, mod: "cron", msg };
      if (err) { entry.err = err.message; entry.stack = err.stack?.split("\n").slice(0, 3).join(" | "); }
      console[level === "error" ? "error" : "log"](JSON.stringify(entry));
    };
    log("info", `trigger: cron=${cron || "manual"}`);

    // ── NOČNÍ CRONY (3:00 a 5:00 UTC) běží v Durable Objectu blízko D1, viz lib/nightly-runner.ts ──
    // Objekt pak zavolá tenhle handler znovu, už bez NIGHTLY_RUNNER, takže práce proběhne tam.
    // Vypnout jde v CACHE_KV klíčem nightly_runner = "off".
    if (rawEnv.NIGHTLY_RUNNER && isNightlyCron(cron) && await isNightlyRunnerEnabled(rawEnv.CACHE_KV)) {
      const outcome = await runNightlyRemotely(rawEnv.NIGHTLY_RUNNER, cron, log);
      if (outcome !== "inline") return;
    }

    let env = withDbReadRetry(rawEnv);

    // ── Přepínač poskytovatele AI ──
    // Testing má od 2026-08-17 vlastní crony a sdílí s produkcí hodnotu GEMINI_API_KEY.
    // Bez tohohle by testovací crony ujídaly produkční kvótu každý den. Default je
    // "gemini", takže bez klíče v KV se nic nemění.
    const { applyAiProvider } = await import("./lib/ai-provider");
    const { configureAiGateway } = await import("./news/gemini-helper");
    configureAiGateway(env.AI_GATEWAY_URL);
    const { configureGeminiUsage } = await import("./lib/gemini-usage");
    configureGeminiUsage(env);
    const aiSwitch = await applyAiProvider(env);
    env = aiSwitch.env;
    await applyMarketLevels(env);
    if (aiSwitch.provider !== "gemini") log("info", `AI poskytovatel: ${aiSwitch.provider}`);

    // ── NOČNÍ ZÁLOHA DB (1:20 UTC): jen spustí GitHub workflow, export běží tam ──
    if (cron === "20 1 * * *") {
      const { triggerNightlyBackup } = await import("./lib/backup-trigger");
      log("info", `noční záloha: ${await triggerNightlyBackup(env.GITHUB_BACKUP_TOKEN)}`);
      return;
    }

    // ── TELEFON KAŽDOU HODINU (xx:30): zprávy „jen tak" a odložené zprávy hráčů ──
    // Končí hned tady. Bloky níž se zčásti řídí jen pražskou hodinou (pohár od poledne),
    // hodinový cron by je spouštěl každou hodinu.
    if (cron === "30 * * * *") {
      try {
        const { runPhoneHourly } = await import("./messaging/casual-messages");
        const r = await runPhoneHourly(env.DB, env);
        log("info", `telefon: ${r.casual} zpráv jen tak, odložené ${r.followUps.delivered} doručeno / ${r.followUps.cancelled} zrušeno / ${r.followUps.retried} znovu`);
      } catch (e: any) {
        log("error", "hodinový běh telefonu selhal", e);
      }
      // Až po odložených zprávách: ty samy přepínají „čeká na hráče“ a odpověď hned dokončí.
      try {
        const { releaseStuckReplies } = await import("./messaging/stuck-replies");
        await releaseStuckReplies(env.DB);
      } catch (e: any) {
        log("error", "uvolnění zaseklých odpovědí selhalo", e);
      }
      // Okresní akce, jejichž vyhodnocení někdo utnul uprostřed: dopsat zbytek.
      try {
        const { finishStuckDistrictEvents } = await import("./events/district-event-db");
        const n = await finishStuckDistrictEvents(env, new Date());
        if (n > 0) log("info", `dokončené rozdělané okresní akce: ${n}`);
      } catch (e: any) {
        log("error", "dokončení okresních akcí selhalo", e);
      }
      // Přestupové nabídky po lhůtě: polední tick je uklízí jednou denně, do té doby visely
      // jako aktivní až 24 hodin. Jeden levný dotaz, nejvýš 20 nabídek za běh.
      try {
        const { expireIdleOffers } = await import("./transfers/offer-expiry");
        const n = await expireIdleOffers(env);
        if (n > 0) log("info", `propadlé přestupové nabídky: ${n}`);
      } catch (e: any) {
        log("error", "propadnutí přestupových nabídek selhalo", e);
      }
      // Dotazy na cenu bez odpovědi propadnou a hráči napíšou o nabídkách a dotazech na sebe
      // (transfers/price-inquiry.ts, transfers/player-offer-reaction.ts).
      try {
        const { expireInquiries } = await import("./transfers/price-inquiry");
        const n = await expireInquiries(env);
        if (n > 0) log("info", `propadlé dotazy na cenu: ${n}`);
      } catch (e: any) {
        log("error", "propadnutí dotazů na cenu selhalo", e);
      }
      try {
        const { runPlayerOfferReactions } = await import("./transfers/player-offer-reaction");
        const r = await runPlayerOfferReactions(env);
        if (r.offers + r.inquiries > 0) log("info", `hráči napsali o nabídkách ${r.offers}, o dotazech ${r.inquiries}`);
      } catch (e: any) {
        log("error", "zprávy hráčů o nabídkách selhaly", e);
      }
      // Cizí skaut se díval na hráče klubu a někdo si ho všiml (scouting/scout-sightings.ts).
      try {
        const { tellAboutScouts } = await import("./scouting/scout-sightings");
        const n = await tellAboutScouts(env);
        if (n > 0) log("info", `zprávy o cizích skautech: ${n}`);
      } catch (e: any) {
        log("error", "zprávy o cizích skautech selhaly", e);
      }
      // Redakce vypátrala, za kým jezdí cizí skauti: rubrika Zpravodaj zjistil (news/scout-investigation.ts).
      try {
        const { publishScoutInvestigations } = await import("./news/scout-investigation");
        const n = await publishScoutInvestigations(env);
        if (n > 0) log("info", `články Zpravodaj zjistil: ${n}`);
      } catch (e: any) {
        log("error", "články Zpravodaj zjistil selhaly", e);
      }
      // Štědrý den: dárky od Ježíška (christmas/gifts.ts). Jiný den skončí bez dotazu.
      try {
        const { deliverChristmasGifts } = await import("./christmas/gifts");
        const n = await deliverChristmasGifts(env.DB, new Date());
        if (n > 0) log("info", `dárky od Ježíška: ${n} klubů`);
      } catch (e: any) {
        log("error", "rozdání dárků od Ježíška selhalo", e);
      }
      // Vánoční turnaj O zlatého kapra (golden-carp/tick.ts): mimo svátky skončí po jednom dotazu.
      try {
        const { startCarpChain } = await import("./golden-carp/tick");
        await startCarpChain(env);
      } catch (e: any) {
        log("error", "krok turnaje O zlatého kapra selhal", e);
      }
      // Okresní ples (ball/tick.ts): pozvánky, připomínka, večer a král plesu. Mimo ples skončí po pár dotazech.
      try {
        const [{ tickBall }, { carpNow }] = await Promise.all([import("./ball/tick"), import("./golden-carp/clock")]);
        await tickBall(env, await carpNow(env));
      } catch (e: any) {
        log("error", "krok okresního plesu selhal", e);
      }
      // Liga veteránů (veterans/tick.ts): volba, nominace, zápasy a konec. Když se nehraje, skončí po jednom dotazu.
      try {
        const [{ tickVeterans }, { carpNow }] = await Promise.all([import("./veterans/tick"), import("./golden-carp/clock")]);
        await tickVeterans(env, await carpNow(env));
      } catch (e: any) {
        log("error", "krok Ligy veteránů selhal", e);
      }
      // Průvodce prvním týdnem: kapitán pošle další úkol, nebo starosta odměnu.
      try {
        const { advanceAllFirstWeekGuides } = await import("./onboarding/first-week");
        const n = await advanceAllFirstWeekGuides(env.DB, new Date(), env.CACHE_KV);
        if (n > 0) log("info", `průvodce prvním týdnem: ${n} klubů`);
      } catch (e: any) {
        log("error", "průvodce prvním týdnem selhal", e);
      }
      return;
    }

    // ── HLÍDAČ KOLA: dohraje kola a články, které nedoběhly. Taky končí hned tady. ──
    if (cron === ROUND_WATCH_CRON) {
      // Vánoční turnaj má vlastní řetěz zpráv, tady jen záloha, kdyby ho Cloudflare utnul.
      try {
        const { backUpCarpChain } = await import("./golden-carp/tick");
        await backUpCarpChain(env);
      } catch (e: any) {
        log("error", "záložní spuštění turnaje O zlatého kapra selhalo", e);
      }
      const { runRoundWatch } = await import("./queue/round-watch");
      const r = await runRoundWatch(env);
      if (r.stuck + r.agendas + r.replayed + r.repaired > 0) {
        log("warn", `hlídač kola: zaseklá kola ${r.stuck}, nedokončené agendy ${r.agendas}, dohrané zápasy ${r.replayed}, opravené zápasy ${r.repaired}`);
      }
      return;
    }

    // ── AI TRENÉŘI (ai-coach/jobs.ts): vlastní crony, končí hned tady ──
    // Cron jen rozešle zprávy do fronty (jeden klub = jedna zpráva), model nikdy nezdrží tick.
    //   0 7   sestavy na dnešní zápasy (pohár se hraje už od poledne) a v herní pondělí týdenní správa,
    //   45 12 sestavy na dnešní zápasy, které ráno ještě nebyly (přátelák domluvený přes den),
    //   15 *  hodinová práce (přáteláky, přestupy), přes den i chybějící sestavy; v 18:xx v Praze ne
    //         a v 17:xx jen když se nehraje U21, fronta patří kolu.
    // Bloky níž se řídí pražskou hodinou (pohár od poledne), tyhle crony by je spouštěly navíc.
    if (cron === "0 7 * * *" || cron === "45 12 * * *" || cron === "15 * * * *") {
      try {
        const { enqueueAiCoachJobs, isU21RoundRunning } = await import("./ai-coach/jobs");
        const now = new Date();
        if (cron === "15 * * * *") {
          const { pragueHour: hourNow, U21_MATCH_HOUR_PRAGUE } = await import("./lib/match-tick-schedule");
          const hour = hourNow();
          // Přes den (8 až 17 v Praze) i sestavy na zápasy, které přibyly po ránu (přátelák domluvený
          // odpoledne). Už připravené zápasy úloha přeskočí podle nároku, model se nevolá.
          if (hour !== null && hour >= 8 && hour <= 17) {
            const m = await enqueueAiCoachJobs(env, "match", now);
            if (m.teams > 0) log("info", `AI trenéři sestavy (hodinově): ${m.teams} klubů, ${m.queued} do fronty, ${m.inline} hned`);
          }
          if (hour !== 18 && !(hour === U21_MATCH_HOUR_PRAGUE && await isU21RoundRunning(env.DB))) {
            const r = await enqueueAiCoachJobs(env, "hourly", now);
            log("info", `AI trenéři hodinově: ${r.queued} do fronty, ${r.inline} hned${r.skipped ? ` (${r.skipped})` : ""}`);
          }
        } else {
          const m = await enqueueAiCoachJobs(env, "match", now);
          log("info", `AI trenéři sestavy: ${m.teams} klubů, ${m.queued} do fronty, ${m.inline} hned${m.skipped ? ` (${m.skipped})` : ""}`);
          if (cron === "0 7 * * *") {
            const w = await enqueueAiCoachJobs(env, "weekly", now);
            log("info", `AI trenéři týdenní správa: ${w.teams} klubů, ${w.queued} do fronty, ${w.inline} hned${w.skipped ? ` (${w.skipped})` : ""}`);
          }
        }
      } catch (e: any) {
        log("error", "úlohy AI trenérů selhaly", e);
      }
      return;
    }

    // Kolo U21 se hraje v 17:00 a áčka v 18:00 pražského času (lib/match-tick-schedule.ts).
    // Crony jsou v plánu pro letní i zimní čas, co se smí hrát, říká `tickScope`.
    const { pragueHour, matchTickScope, isRoundRecoveryTickNow, RECOVERY_CRONS, U21_MATCH_HOUR_PRAGUE } = await import("./lib/match-tick-schedule");
    const hourInPrague = pragueHour();
    const isRecoveryCron = RECOVERY_CRONS.includes(cron);

    // ── ODPOVĚDI CIZÍCH KLUBŮ: při každém cronu doručí odpovědi, jejichž čas nastal ──
    // Klub odpovídá s prodlevou 1–4 hodiny; kdo jednání zrovna nemá otevřené, dostane SMS
    // a push nejpozději s dalším cronem. Lhůty jednání se kontrolují tamtéž.
    if (!isRecoveryCron) {
      try {
        const { revealDueAiReplies, expireAiNegotiations } = await import("./transfers/ai-negotiation");
        const pushEnv = { VAPID_PUBLIC_KEY: env.VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY: env.VAPID_PRIVATE_KEY, VAPID_SUBJECT: env.VAPID_SUBJECT };
        const delivered = await revealDueAiReplies(env.DB, pushEnv, { limit: 200 });
        const expired = await expireAiNegotiations(env.DB, pushEnv);
        if (delivered > 0 || expired > 0) log("info", `jednání s cizími kluby: doručeno ${delivered}, vypršelo ${expired}`);
      } catch (e: any) {
        log("error", "odpovědi cizích klubů selhaly", e);
      }
    }

    // ── Čísla dresů: hráči, kteří přišli mimo přestup (mládež, hospoda, volní), dostanou číslo,
    // kolize se rozřeší. Když je vše v pořádku, jsou to jen dva agregační dotazy.
    try {
      const { ensureAllSquadNumbers } = await import("./players/squad-numbers");
      const fixed = await ensureAllSquadNumbers(env.DB);
      if (fixed.players > 0) log("info", `čísla dresů: doplněno ${fixed.players} hráčům v ${fixed.teams} týmech`);
    } catch (e: any) {
      log("error", "čísla dresů se nepodařilo doplnit", e);
    }

    // ── Úklid hlasových odpovědí trenéra, které se nahrály, ale neodeslaly (messaging/coach-voice.ts) ──
    if (cron === "0 3 * * *") {
      try {
        const { cleanupPendingCoachAudio } = await import("./messaging/coach-voice");
        const removed = await cleanupPendingCoachAudio(env.SEED_DATA);
        if (removed > 0) log("info", `neodeslané hlasové odpovědi: smazáno ${removed}`);
      } catch (e: any) {
        log("error", "úklid neodeslaných hlasových odpovědí selhal", e);
      }
      try {
        const { cleanupPendingCoachPhotos } = await import("./messaging/coach-photo");
        const removed = await cleanupPendingCoachPhotos(env.SEED_DATA);
        if (removed > 0) log("info", `neodeslané fotky trenéra: smazáno ${removed}`);
      } catch (e: any) {
        log("error", "úklid neodeslaných fotek trenéra selhal", e);
      }
    }

    // ── DAILY TICK: 4:00 CET (3:00 UTC) — posouvá dny, tréninky, zprávy ──
    // Manuální trigger (!cron) spustí denní tick + zápasový tick
    if (cron === "0 3 * * *" || !cron) {
      try {
        log("info", "daily tick starting");
        const result = await executeDailyTick(env);
        log("info", `daily tick done: ${result.events.length} events, training=${result.isTrainingDay}`);
      } catch (e: any) {
        log("error", "daily tick failed", e);
      }
    }

    // ── OPUŠTĚNÉ KLUBY: po denním ticku převezme AI trenér kluby, jejichž vlastník je 21 dní
    // neaktivní (ai-clubs/abandoned.ts). Jen ze skutečného cronu, ne z ručního spuštění.
    // Vypnout jde v CACHE_KV klíčem ai_club_takeover = "off".
    if (cron === "0 3 * * *") {
      try {
        const { isTakeoverEnabled, runAbandonedClubTakeover } = await import("./ai-clubs/abandoned");
        if (await isTakeoverEnabled(env.CACHE_KV)) {
          const taken = await runAbandonedClubTakeover(env.DB, new Date());
          if (taken > 0) log("info", `opuštěné kluby: ${taken} převzal AI trenér`);
        } else {
          log("info", "převzetí opuštěných klubů je vypnuté (ai_club_takeover = off)");
        }
      } catch (e: any) {
        log("error", "převzetí opuštěných klubů selhalo", e);
      }
    }

    // ── CUP TICK: pohár se hraje od poledne pražského času ──
    // Cloudflare umí crony jen v UTC, takže poledne v Praze padá na jinou hodinu v létě
    // (10:00 UTC) a v zimě (11:00 UTC). Proto jsou v plánu obě a rozhoduje se tady podle
    // skutečné pražské hodiny — první tick, kdy je v Praze 12:00 nebo víc, kolo odehraje;
    // ten druhý pak už nemá co dělat. Ranní crony (posun dne, zaměstnanci, preview) se
    // do poledne nedostanou samy od sebe.
    // Manuální trigger (!cron) pohár posune vždy — tam si o běh říká člověk.
    // Zbylé ticky (14, 16, 16:05) kolo dohrají, kdyby řetěz dávek ve frontě spadl.
    // Předčasně se nic neodehraje — maybeAdvanceCup simuluje jen kola, jejichž termín už nastal,
    // a herní datum se posouvá výhradně v nočním ticku.
    // Když by převod časové zóny z jakéhokoli důvodu selhal, radši kolo pustíme podle
    // samotného cronu, než aby pohár uvázl a neodehrál se nikdy — proto fallback 12, ne NaN
    // (NaN >= 12 je false, což by tick umlčelo natrvalo).
    let prahaHodina: number;
    try {
      prahaHodina = Number(
        new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Prague", hour: "numeric", hour12: false })
          .format(new Date()),
      );
      if (!Number.isFinite(prahaHodina)) throw new Error("nečitelná hodina");
    } catch (e: any) {
      log("warn", "pražská hodina se nespočítala, pohár jede podle cronu", e);
      prahaHodina = 12;
    }
    const isCupTick = !cron || (prahaHodina >= 12 && !["0 3 * * *", "0 5 * * *", "0 6 * * *"].includes(cron));
    if (isCupTick) {
      try {
        // Zápasy se skutečným klubem hraje fronta po malých dávkách (cup/cup-queue.ts).
        // V cronu zůstává jen levná část: založení poháru, kádry hostů a kola, kde
        // skutečný klub nehraje. Dřív tu běželo až 36 zápasů plným enginem v jedné invokaci.
        const { readMatchTickMode } = await import("./queue/messages");
        const cupViaQueue = (await readMatchTickMode(env.CACHE_KV)) === "queue";
        const { enqueueCupTick } = await import("./cup/cup-queue");
        const queued = cupViaQueue ? await enqueueCupTick(env) : 0;
        if (queued > 0) {
          log("info", `cup tick: ${queued} řetězů dávek ve frontě`);
        } else {
          const { maybeAdvanceCup } = await import("./cup/cup");
          const batches = await maybeAdvanceCup(env.DB, env, { maxChunks: 1, deadlineMs: Date.now() + 8 * 60_000 });
          if (batches > 0) log("info", `cup tick: ${batches} dávek`);
        }
      } catch (e: any) {
        log("error", "cup tick failed", e);
      }
    }

    // ── DOKONČENÍ DENNÍHO TICKU: 5:00 UTC ──
    // Když tick ve 3:00 spadl uprostřed, herní datum zůstalo včerejší a večerní kolo by se
    // nehrálo. Hotový den tohle volání přeskočí, rozpracovaný doběhne od nedokončených kroků.
    if (cron === "0 5 * * *") {
      try {
        const resumed = await executeDailyTick(env);
        if (resumed.events.length > 0) log("warn", `denní tick dokončen až v 5:00: ${resumed.events.length} událostí`);
      } catch (e: any) {
        log("error", "dokončení denního ticku selhalo", e);
      }
    }

    // ── STAFF TICK: 5:00 UTC — efekty zaměstnanců (masér, lékař, správce, psycholog, kurzy, skaut, pool) ──
    // Samostatný cron mimo daily-tick. Manuální trigger (!cron) ho spustí taky.
    // V 6:00 UTC podruhé: dodělá, co v 5:00 Cloudflare utnul. Hotový den hned přeskočí.
    if (cron === "0 5 * * *" || cron === "0 6 * * *" || !cron) {
      try {
        log("info", "staff tick starting");
        const { executeStaffTick } = await import("./staff/staff-tick");
        const r = await executeStaffTick(env);
        log("info", r.skipped ? `staff tick: přeskočeno (${r.skipped})` : `staff tick done: regen=${r.regenTeams} healed=${r.healedExtra} courses=${r.coursesDone} scout=${r.scoutTips} newCand=${r.newCandidates}`);
      } catch (e: any) {
        log("error", "staff tick failed", e);
      }
    }

    // ── DOTAŽENÍ NAHRÁVEK CHORÁLŮ ──
    // Objednává se v nočním ticku, Suno je hotové do půl minuty. Dotahovalo
    // se ale až v dalším nočním ticku, takže nahrávka objednaná ve 3:05 ležela
    // hotová u Suna čtyřiadvacet hodin a hráči svítilo „nahrává se".
    // Tady se vyzvedne ráno, pár hodin po objednávce. Když nic nečeká, je to
    // jeden dotaz do databáze a konec.
    if (cron === "0 5 * * *" || cron === "0 10 * * *" || cron === "0 14 * * *") {
      try {
        const { dotahniNahravky } = await import("./fans/fan-chant-audio");
        const r = await dotahniNahravky(env);
        if (r.hotovo > 0 || r.selhalo > 0) {
          log("info", `nahrávky chorálů: hotovo=${r.hotovo} čeká=${r.ceka} selhalo=${r.selhalo}`);
        }
      } catch (e: any) {
        log("error", "dotažení nahrávek chorálů selhalo", e);
      }
    }

    // ── TRANSFER PRESSURE: 12:00 CEST (10:00 UTC) — expirace nabídek, CPU nabídky, truc ──
    if (cron === "0 10 * * *") {
      try {
        log("info", "transfer pressure tick starting");
        const { executeTransferPressureTick } = await import("./transfers/transfer-pressure-tick");
        const r = await executeTransferPressureTick(env);
        log("info", `transfer pressure tick done: expired=${r.expiredOffers} aiOffers=${r.aiOffers} unrest=${r.unrestProcessed}${r.skipped ? " (skipped)" : ""}`);
      } catch (e: any) {
        log("error", "transfer pressure tick failed", e);
      }
    }

    // ── AI PLAYER CHATS: 16:00 CEST (14:00 UTC) — random thready od hráčů + expirace stale ──
    if (cron === "0 14 * * *") {
      try {
        log("info", "ai player chats tick starting");
        const { applyAiPlayerThreads, expireStaleAiThreads } = await import("./messaging/ai-player-spawn");
        const spawnRes = await applyAiPlayerThreads(env.DB, env);
        const expireRes = await expireStaleAiThreads(env.DB, env);
        log("info", `ai player chats: ${spawnRes.spawned} spawned, ${spawnRes.skipped} skipped, ${expireRes.offended} offended, ${expireRes.coachClosed} coach chats closed, ${expireRes.quietClosed} closed quietly, ${expireRes.safetyClosed} safety closed, ${expireRes.failed} failed`);
      } catch (e: any) {
        log("error", "ai player chats tick failed", e);
      }
      // Turnaj: zápas o 3. místo se hraje v 16:00 v Praze, dvě hodiny před finále.
      try {
        const { maybeAdvanceTournament } = await import("./tournament/advance");
        const tr = await maybeAdvanceTournament(env.DB);
        if (tr.played > 0) log("info", `tournament (14:00): ${tr.played} zápasů`);
      } catch (e) { log("error", "tournament tick (14:00) failed", e); }
    }

    // ── DOHRÁNÍ ZASEKLÝCH KOL: 17:20 a 18:20 v Praze, dvacet minut po výkopu U21 i áček ──
    // Recovery v zápasovém ticku bere jen kola zamčená déle než 15 minut, aby nesahala
    // na kolo, které konzumer z 18:00 pořád hraje. Kolo, které v 18:0x opravdu spadlo,
    // by tak čekalo do zítřejšího ticku; tenhle ho dohraje ještě týž den.
    if (isRoundRecoveryTickNow(cron, hourInPrague)) {
      try {
        const { readMatchTickMode } = await import("./queue/messages");
        const { ROUND_HEARTBEAT_STALE_MINUTES } = await import("./multiplayer/match-runner");
        // Fronta: každé zaseklé kolo dostane vlastní invokaci a dohraje se celé, i s agendou.
        const requeued = (await readMatchTickMode(env.CACHE_KV)) === "queue"
          ? await (await import("./queue/producer")).enqueueStuckRounds(env, ROUND_HEARTBEAT_STALE_MINUTES)
          : 0;
        if (requeued > 0) {
          log("warn", `zaseklá kola zpět do fronty: ${requeued}`);
        } else {
          const recovered = await recoverStuckRounds(env.DB, env.GEMINI_API_KEY);
          for (const r of recovered) {
            log("info", `recovered stuck round ${r.calendarId} (liga ${r.leagueId}): ${r.matches} zápasů dohráno`);
            await finishRoundAgendaAfterRecovery(env, r.calendarId, log);
          }
        }
      } catch (e) { log("error", "stuck round recovery (16:20) failed", e); }
      // Zápasy, které v odehraném kole zůstaly neodehrané (spadly na chybě i napodruhé).
      try {
        const { replayUnplayedMatches } = await import("./season/league-round");
        for (const r of await replayUnplayedMatches(env)) {
          log(r.unplayed > 0 ? "error" : "info", `kolo ${r.calendarId}: dodatečně dohráno ${r.played}, neodehraných zbývá ${r.unplayed}`);
        }
      } catch (e) { log("error", "dohrání neodehraných zápasů selhalo", e); }
      // Zápasy s výsledkem, ale bez dokončených následků (běh spadl uprostřed zpracování).
      try {
        const { repairHalfProcessedMatches } = await import("./season/league-round");
        for (const r of await repairHalfProcessedMatches(env.DB)) {
          log(r.repaired ? "warn" : "error", `zápas ${r.matchId}: ${r.repaired ? "následky dopočítány" : `napůl zpracovaný, nejde dopočítat (${r.reason})`}`);
        }
      } catch (e) { log("error", "oprava napůl zpracovaných zápasů selhala", e); }
      // Turnaj: dohraje zápasy dne, které v 18:00/18:05 spadly (zábor propadá po 15 min). V 17:20 ne:
      // zápasy dne mají uložených 16:00 UTC, v zimě by se odehrály o hodinu dřív.
      if (hourInPrague !== U21_MATCH_HOUR_PRAGUE) {
        try {
          const { maybeAdvanceTournament } = await import("./tournament/advance");
          const tr = await maybeAdvanceTournament(env.DB);
          if (tr.played > 0) log("info", `tournament recovery (18:20): ${tr.played} zápasů`);
        } catch (e) { log("error", "tournament recovery (18:20) failed", e); }
      }
    }

    // ── MATCH TICK: 17:00 v Praze liga U21, 18:00 áčka, přáteláky, turnaj a údržba lig ──
    // Režim "queue": cron jen rozešle zprávy, ligy se zpracují každá ve vlastní invokaci.
    // Režim "loop": stará cesta, všechny ligy v jedné invokaci (přepínač v CACHE_KV).
    const tickScope = matchTickScope(cron, hourInPrague);
    if (tickScope) {
      try {
        log("info", `match tick starting (${tickScope})`);

        // Recovery PŘED běžným zpracováním: dohraj kola uvízlá v 'lineup_locked'
        // (simulace spadla v půlce). Jinak match-tick locked kolo ignoruje a liga se zasekne.
        try {
          const recovered = await recoverStuckRounds(env.DB, env.GEMINI_API_KEY);
          for (const r of recovered) {
            log("info", `recovered stuck round ${r.calendarId} (liga ${r.leagueId}): ${r.matches} zápasů dohráno`);
            await finishRoundAgendaAfterRecovery(env, r.calendarId, log);
          }
        } catch (e) { log("error", "stuck round recovery failed", e); }

        const { readMatchTickMode } = await import("./queue/messages");
        const mode = await readMatchTickMode(env.CACHE_KV);
        let totalMatches = 0;

        if (mode === "queue") {
          // Cron je jen PRODUCENT — zjistí, co je splatné, a rozešle zprávy.
          // Doběhne za sekundu bez ohledu na počet lig; vlastní práci udělá
          // konzumer, kde každá liga dostane vlastní invokaci a vlastní rozpočet.
          const { enqueueMatchTick } = await import("./queue/producer");
          const { isMatchTickRetry } = await import("./lib/match-tick-schedule");
          const enq = await enqueueMatchTick(env, { retryOnly: isMatchTickRetry(cron), scope: tickScope });
          log("info", `match tick zařazen do fronty: ${enq.rounds} kol, ${enq.maintenance} údržeb`);
        } else {
          // ── STARÁ CESTA (režim "loop") ──
          // Všechny ligy v JEDNÉ invokaci = jeden sdílený rozpočet CPU a subrequestů.
          // České Budějovice se od spuštění ligy ČB (2026-10-25) nevylučují, hrají se
          // v obou režimech; produkce jede frontou, kde má každá liga vlastní invokaci.
          const { findLeaguesWithDueRound, processLeagueRound, processLeagueMaintenance } =
            await import("./season/league-round");
          const leagues = (await findLeaguesWithDueRound(env.DB)).filter((lg) => tickScope === "all" || lg.isU21);
          for (const lg of leagues) {
            const r = await processLeagueRound(env, lg.leagueId, { ctx });
            totalMatches += r.matches;
          }

          // Údržba lig (celebrity, AI inzeráty) — dřív dvě další globální smyčky
          // ve stejné invokaci, teď per liga uvnitř processLeagueMaintenance.
          const humanLeagues = tickScope === "u21" ? { results: [] as Array<{ league_id: string }> } : await env.DB.prepare(
            "SELECT DISTINCT league_id FROM teams WHERE user_id != 'ai' AND league_id IS NOT NULL"
          ).all<{ league_id: string }>().catch((e) => {
            log("error", "fetch human leagues for maintenance", e);
            return { results: [] as Array<{ league_id: string }> };
          });
          for (const hl of humanLeagues.results) {
            if (hl.league_id) await processLeagueMaintenance(env, hl.league_id);
          }
          log("info", `match tick: ${leagues.length} lig zpracováno smyčkou`);
        }
        if (tickScope === "all") {
          // ── Přáteláky: simulovat accepted challenges ──
          try {
            const { simulateFriendlyMatches } = await import("./multiplayer/friendly-runner");
            const friendlyCount = await simulateFriendlyMatches(env.DB);
            totalMatches += friendlyCount;
            if (friendlyCount > 0) log("info", `${friendlyCount} friendly matches simulated`);
          } catch (e) { log("error", "friendly matches failed", e); }

          // ── Turnaj P-Mobile: splatné zápasy dne najednou (každý zápas se před simulací zabere) ──
          try {
            const { maybeAdvanceTournament } = await import("./tournament/advance");
            const tr = await maybeAdvanceTournament(env.DB);
            totalMatches += tr.played;
            if (tr.played > 0) log("info", `${tr.played} tournament matches simulated`);
          } catch (e) { log("error", "tournament tick failed", e); }
        }

        log("info", `match tick done: ${totalMatches} matches simulated (režim ${mode}, rozsah ${tickScope})`);

        // Pozn.: spawn celebrit a AI inzeráty na trhu se přesunuly do
        // processLeagueMaintenance() v season/league-round.ts. Dřív to byly dvě další
        // globální smyčky přes ligy ve stejné invokaci jako zápasy — teď je to per liga,
        // takže to škáluje stejně jako zbytek zpracování.

      } catch (e: any) {
        log("error", "match tick failed", e);
      }
    }

    // ── HLÍDAČ: 6:00 UTC — kontrola, že se v noci opravdu něco stalo ──
    // Cloudflare umí upozornit na chybu, ne na ticho. Tohle hlídá ticho:
    // neproběhlé kolo, zaseklá kola, dead-letter frontu, rostoucí backlog.
    if (cron === "0 6 * * *") {
      try {
        const { runWatchdogAndAlert } = await import("./lib/watchdog");
        const r = await runWatchdogAndAlert(env);
        log(r.ok ? "info" : "error", `hlídač: ${r.ok ? "v pořádku" : r.problemy.map((p) => p.kod).join(", ")}`);
      } catch (e: any) {
        log("error", "hlídač selhal", e);
      }
    }

    // ── TRŽNÍ CENY: jednou týdně podle přestupů mezi manažery ──
    if (cron === "0 6 * * *") {
      try {
        const { refreshMarketLevels } = await import("./transfers/market-levels");
        await refreshMarketLevels(env);
      } catch (e: any) {
        log("error", "přepočet tržních cen selhal", e);
      }
    }

    // ── MATCHDAY PREVIEW: 6:00 UTC (8:00 CEST) — článek před kolem ──
    // Izolovaný od daily i match ticku — selhání neohrozí ostatní.
    // V režimu "queue" se jen zařadí zprávy (jeden článek = jedna invokace),
    // v režimu "loop" běží sériově jako dosud.
    if (cron === "0 6 * * *") {
      try {
        log("info", "matchday preview tick starting");
        // Ptáme se přepínače, ne klíče: náhled jede přes `generateText`, takže
        // ho Workers AI zvládne i bez gemini klíče.
        const { isAiEnabled: aiZapnuto } = await import("./lib/ai-provider");
        if (!(await aiZapnuto(env))) {
          log("warn", "skip matchday preview, generování textu je vypnuté");
        } else {
          const { readMatchTickMode } = await import("./queue/messages");
          const previewMode = await readMatchTickMode(env.CACHE_KV);

          if (previewMode === "queue") {
            const { enqueueMatchdayPreviews } = await import("./queue/producer");
            const queued = await enqueueMatchdayPreviews(env);
            log("info", `matchday preview zařazeno do fronty: ${queued} článků`);
          } else {
            const { generateMatchdayPreview, PREVIEW_LEAGUES_SQL } = await import("./news/matchday-preview");
            const leagues = await env.DB.prepare(PREVIEW_LEAGUES_SQL).all();
            let generated = 0;
            for (const lg of leagues.results) {
              const leagueId = lg.league_id as string;
              const gameDate = lg.game_date as string;
              if (!leagueId || !gameDate) continue;
              const gd = new Date(gameDate);
              const dayStart = new Date(gd); dayStart.setUTCHours(0, 0, 0, 0);
              const dayEnd = new Date(gd); dayEnd.setUTCHours(23, 59, 59, 999);
              const todayCal = await env.DB.prepare(
                "SELECT id FROM season_calendar WHERE league_id = ? AND status = 'scheduled' AND scheduled_at BETWEEN ? AND ? LIMIT 1"
              ).bind(leagueId, dayStart.toISOString(), dayEnd.toISOString()).first<{ id: string }>()
                .catch((e) => { log("warn", `preview cal lookup ${leagueId}`, e); return null; });
              if (!todayCal) continue;
              try {
                await generateMatchdayPreview(env.DB, env.GEMINI_API_KEY, leagueId, todayCal.id);
                generated++;
              } catch (e: any) {
                log("error", `preview failed for league ${leagueId}`, e);
              }
            }
            log("info", `matchday preview tick done: ${generated} articles`);
          }
        }
      } catch (e: any) {
        log("error", "matchday preview tick failed", e);
      }
    }
  },

  /**
   * Konzumer front. Jedna zpráva = jedna invokace = vlastní čerstvý rozpočet CPU,
   * subrequestů a paměti. Tohle je jádro škálování na libovolný počet lig.
   *
   * DLQ fronty (název končí na "-dlq") jdou do jiného handleru — tam se už nic
   * nezpracovává, jen se selhání zaznamená, aby liga nevypadla potichu.
   */
  async queue(
    batch: MessageBatch<MatchQueueMessage | ReportQueueMessage>,
    rawEnv: Bindings,
    ctx: ExecutionContext,
  ): Promise<void> {
    const env = withDbReadRetry(rawEnv);
    const { handleQueueBatch, handleDeadLetterBatch } = await import("./queue/consumer");
    if (batch.queue.includes("-dlq")) {
      await handleDeadLetterBatch(batch, env);
      return;
    }
    // Stejný přepínač jako u cronu — konzumer generuje články, takže bez něj
    // by testing na produkční kvótu sáhl právě tudy.
    const { applyAiProvider } = await import("./lib/ai-provider");
    const { configureAiGateway } = await import("./news/gemini-helper");
    configureAiGateway(env.AI_GATEWAY_URL);
    const { configureGeminiUsage } = await import("./lib/gemini-usage");
    configureGeminiUsage(env);
    const { env: aiEnv } = await applyAiProvider(env);
    await applyMarketLevels(aiEnv);
    await handleQueueBatch(batch, aiEnv, ctx);
  },
};

export default worker;

/**
 * Durable Object nočních cronů (lib/nightly-runner.ts). Vzniká s nápovědou umístění
 * ve východní Evropě, kde je D1, a spouští stejný handler `scheduled` jako cron.
 */
export class NightlyRunner {
  constructor(private readonly state: DurableObjectState, private readonly env: Bindings) {}

  fetch(request: Request): Promise<Response> {
    const ctx: ExecutionContext = {
      waitUntil: (promise) => this.state.waitUntil(promise),
      passThroughOnException: () => undefined,
      props: undefined,
    };
    // Bez NIGHTLY_RUNNER handler práci znovu nedeleguje a provede ji tady.
    const env: Bindings = { ...this.env, NIGHTLY_RUNNER: undefined };
    return handleNightlyRequest(request, this.state.storage, (cron) => {
      const event = { cron, scheduledTime: Date.now(), type: "scheduled", noRetry: () => undefined } as unknown as ScheduledEvent;
      return worker.scheduled(event, env, ctx);
    }, { query: () => env.DB.prepare("SELECT 1").first() });
  }
}
