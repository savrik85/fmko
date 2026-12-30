import { Hono, type Context } from "hono";
import { REGISTRATION_DISTRICTS } from "@okresni-masina/shared";
import type { Bindings } from "../index";
import { requireAdmin, requireAuth } from "../auth/middleware";
import { createSession, type Session } from "../auth/session";
import { checkHuman, humanCheckSiteKey } from "../auth/human-check";
import { hashPassword } from "../auth/password";
import { districtStartInfo } from "../league/mid-season-schedule";
import { districtAccess, founderHold, INVITE_VALID_MS } from "../registration/district-access";
import {
  DISTRICT_FULL_CODE, createCapacityLookup, districtFullMessage, listOpenDistricts,
} from "../registration/district-capacity";
import { deactivateDistrict } from "../registration/deactivate-district";
import { accountConsent } from "../lib/analytics-consent";
import { logger } from "../lib/logger";
import { notifyAdmins } from "../lib/notify-admins";
import { readThroughCache, requestWaitUntil, type LoadProgress } from "../lib/stale-cache";
import {
  bumpCounters, counterKey, REGISTRATION_IP_MAX, REGISTRATION_WINDOW_SECONDS, UNKNOWN_IP, normalizeClientAddress,
} from "../auth/attempt-limiter";

/**
 * Neplatné tělo požadavku. Hláška chyby z JSON.parse obsahuje kus vstupu a tady
 * jde o hesla a aktivační tokeny, proto se loguje jen druh chyby.
 */
function logBodyError(e: unknown): void {
  logger.warn({ module: "registration" }, `neplatné tělo požadavku (${e instanceof Error ? e.name : typeof e})`);
}

/** Seznam žádostí v administraci. */
const REQUESTS_ADMIN_LINK = "/admin?tab=lide";
/** O žádosti ví správce i ze SMS v herním telefonu. */
const REQUESTS_SMS = { smsButton: "Otevřít žádosti" };

export const registrationRouter = new Hono<{ Bindings: Bindings }>();

export async function hashActivationToken(token: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}

export function newToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Nejvýš REGISTRATION_IP_MAX registrací za hodinu z jedné adresy. Počítadlo je atomický zápis v D1
 * (auth/attempt-limiter.ts); v KV šlo čtení se zápisem obejít souběžnými požadavky.
 * Bez hlavičky s adresou se počítá do společného koše, dřív se limit celý přeskočil.
 * Vrací hotovou odpověď, když registrace dál nesmí, jinak null.
 */
async function rejectRateLimited(c: Context<{ Bindings: Bindings }>): Promise<Response | null> {
  try {
    const key = await counterKey("registration-ip", normalizeClientAddress(c.req.header("CF-Connecting-IP") ?? UNKNOWN_IP));
    const count = (await bumpCounters(c.env.DB, [key], REGISTRATION_WINDOW_SECONDS)).get(key) ?? Infinity;
    if (count > REGISTRATION_IP_MAX) return c.json({ error: "Příliš mnoho žádostí. Zkus to prosím za hodinu." }, 429);
    return null;
  } catch (e) {
    logger.error({ module: "registration" }, "počítadlo registrací", e);
    c.header("Retry-After", "30");
    return c.json({ error: "Registraci teď nejde ověřit. Zkus to prosím za chvíli." }, 503);
  }
}

/** Zastaví robota dřív, než spotřebuje limit adresy, kterou sdílí se skutečnými lidmi. */
async function rejectRobot(c: Context<{ Bindings: Bindings }>, token: unknown): Promise<Response | null> {
  const result = await checkHuman(c.env, token, c.req.header("CF-Connecting-IP"));
  if (result === "ok") return null;
  if (result === "refused") return c.json({ error: "Nepovedlo se ověřit, že nejsi robot. Zkus to prosím znovu." }, 403);
  c.header("Retry-After", "30");
  return c.json({ error: "Registraci teď nejde ověřit. Zkus to prosím za chvíli." }, 503);
}

/** Veřejný klíč pro políčko „nejsem robot“ na webu, null = ochrana je vypnutá. */
registrationRouter.get("/human-check", (c) => c.json({ siteKey: humanCheckSiteKey(c.env) }));

function validPassword(password: unknown): password is string {
  return typeof password === "string" && password.length >= 8 && password.length <= 128
    && /[a-z]/.test(password) && /[A-Z]/.test(password) && /[0-9]/.test(password);
}

export const DISTRICTS_CACHE_KEY = "registration-districts:v1";
/** Volná místa smí být o chvíli pozadu, plný okres stejně znovu ověří samotná registrace. */
const DISTRICTS_FRESH_MS = 60_000;
const DISTRICTS_BACKGROUND_MS = 5 * 60_000;

/** Správce nebo žádost změnily stav okresu: uložené veřejné seznamy by dál ukazovaly ten starý. */
async function forgetDistrictLists(kv: KVNamespace): Promise<void> {
  const { LANDING_CACHE_KEY } = await import("./public-landing");
  await Promise.all([LANDING_CACHE_KEY, DISTRICTS_CACHE_KEY].map((key) => kv.delete(key)
    .catch((e) => logger.warn({ module: "registration" }, `smazání uloženého seznamu ${key}`, e))));
}

async function loadDistrictList(db: D1Database, progress: LoadProgress) {
  // founderFree: připravený okres bez zakladatele a bez lidských klubů, první hráč v něm povede ligu.
  const { results } = await db.prepare(`SELECT d.district, d.status,
      d.founder_request_id IS NULL AND d.founder_team_id IS NULL AND NOT EXISTS (
        SELECT 1 FROM teams t JOIN villages v ON v.id = t.village_id
        WHERE v.district = d.district AND t.user_id <> 'ai' AND COALESCE(t.team_type, 'senior') <> 'u21'
      ) AS founder_free
    FROM district_registrations d`).all<{ district: string; status: string; founder_free: number }>();
  const rows = new Map(results.map(row => [row.district, row]));
  // Plný nebo ručně zavřený okres v seznamu zůstává, jen nové kluby nepřijímá.
  const capacityOf = createCapacityLookup(db, new Date(), () => progress.markIncomplete());
  const managers = await db.prepare(`SELECT v.district, COUNT(DISTINCT t.user_id) AS managers
      FROM teams t JOIN villages v ON v.id = t.village_id
      WHERE t.user_id <> 'ai' AND COALESCE(t.team_type, 'senior') <> 'u21' GROUP BY v.district`)
    .all<{ district: string; managers: number }>()
    .catch((e) => { logger.warn({ module: "registration" }, "počty manažerů v okresech", e); progress.markIncomplete(); return { results: [] as Array<{ district: string; managers: number }> }; });
  const managersOf = new Map(managers.results.map(row => [row.district, row.managers]));
  const list = await Promise.all(REGISTRATION_DISTRICTS.map(async (name) => {
    const row = rows.get(name);
    const capacity = row?.status === "ready" ? await capacityOf(name) : null;
    return {
      name, status: row?.status ?? "available",
      founderFree: row?.status === "ready" && !capacity?.full && Boolean(row.founder_free),
      full: Boolean(capacity?.full), closed: Boolean(capacity?.manuallyClosed), freeSlots: capacity ? capacity.freeSlots : null,
      managers: managersOf.get(name) ?? 0,
      // Hraje se hned, nebo liga začne až s novou sezónou? Zájemce to má vědět před registrací.
      start: capacity && !capacity.full ? await districtStartInfo(db, name)
        .catch((e) => { logger.warn({ module: "registration" }, `začátek ligy v okrese ${name}`, e); progress.markIncomplete(); return null; }) : null,
    };
  }));
  return list;
}

registrationRouter.get("/districts", async (c) => c.json(await readThroughCache({
  kv: c.env.CACHE_KV, key: DISTRICTS_CACHE_KEY, freshForMs: DISTRICTS_FRESH_MS, backgroundForMs: DISTRICTS_BACKGROUND_MS,
  load: (progress) => loadDistrictList(c.env.DB, progress), waitUntil: requestWaitUntil(c),
})));

registrationRouter.post("/requests", async c => {
  const body = await c.req.json().catch((e) => { logBodyError(e); return null; });
  if (!body || typeof body.name !== "string" || typeof body.email !== "string" || typeof body.district !== "string") {
    return c.json({ error: "Vyplň jméno, e-mail a okres." }, 400);
  }
  const name = body.name.trim();
  const email = body.email.trim().toLowerCase();
  const district = body.district;
  if (name.length < 2 || name.length > 80 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    || !(REGISTRATION_DISTRICTS as readonly string[]).includes(district)) {
    return c.json({ error: "Zkontroluj jméno (2–80 znaků), platný e-mail a výběr okresu." }, 400);
  }
  const robot = await rejectRobot(c, body.humanToken);
  if (robot) return robot;
  const rateLimited = await rejectRateLimited(c);
  if (rateLimited) return rateLimited;
  const existing = await c.env.DB.prepare("SELECT id FROM users WHERE email = ? COLLATE NOCASE").bind(email).first();
  if (existing) return c.json({ error: "Pro tento e-mail už účet existuje. Přihlas se ke svému účtu." }, 409);
  // Žádost do plného nebo zavřeného okresu je zápis na čekací listinu: žádná příprava dat ani aktivační odkaz.
  const { full: waitlist, manuallyClosed } = await createCapacityLookup(c.env.DB)(district);
  const id = crypto.randomUUID();
  // Jediná dávka: duplicita nikdy nepřepíše kontakt ani rezervaci zakladatele.
  const result = await c.env.DB.batch([
    c.env.DB.prepare("INSERT OR IGNORE INTO league_requests (id, name, email, district) VALUES (?, ?, ?, ?)").bind(id, name, email, district),
    c.env.DB.prepare(`INSERT OR IGNORE INTO district_registrations (district, founder_request_id)
      SELECT district, id FROM league_requests WHERE id = ?`).bind(id),
  ]);
  if (!result[0].meta.changes) {
    return c.json({ error: waitlist
      ? `Tenhle e-mail už na čekací listině nebo mezi žádostmi máme. Ozveme se, až ${manuallyClosed ? "okres otevřeme" : "se místo uvolní"}.`
      : "Žádost pro tento e-mail už máme. Jakmile bude okres připravený, pošleme ti na něj odkaz do hry." }, 409);
  }
  await forgetDistrictLists(c.env.CACHE_KV);
  // Data okresu připravuje správce ručně, bez oznámení by o žádosti nevěděl.
  await notifyAdmins(c.env, waitlist ? `Čekací listina: ${district}` : `Zájem o nový okres: ${district}`,
    manuallyClosed ? `${name} čeká, až se okres ${district} otevře.`
      : waitlist ? `${name} čeká na volné místo v okrese ${district}.` : `${name} chce hrát v okrese ${district}. Připrav data a pošli odkaz.`, REQUESTS_ADMIN_LINK, REQUESTS_SMS);
  return c.json({ accepted: true, waitlist }, 201);
});

/** Nemůže se v okrese teď založit klub, protože je plný nebo ještě nemá data? */
async function isWaitingForDistrict(db: D1Database, district: string, capacityOf: ReturnType<typeof createCapacityLookup>): Promise<boolean> {
  const ready = await db.prepare("SELECT 1 FROM district_registrations WHERE district = ? AND status = 'ready'").bind(district).first();
  return !ready || (await capacityOf(district)).full;
}

/**
 * Zakladatel připravovaného okresu odešel hrát jinam: místo zakladatele dostane další čekající.
 * Když nikdo nečeká, okres je zase volný, jinak by zůstal „v přípravě“ napořád.
 * Patří do stejné dávky jako založení účtu, bez něj se nic nemění.
 */
function releaseFounderSeat(db: D1Database, district: string, requestId: string, userId: string): D1PreparedStatement[] {
  return [
    db.prepare(`UPDATE district_registrations SET founder_request_id = (
        SELECT id FROM league_requests WHERE district = ?1 AND status <> 'activated' ORDER BY created_at, id LIMIT 1)
      WHERE district = ?1 AND founder_request_id = ?2 AND founder_team_id IS NULL AND EXISTS (SELECT 1 FROM users WHERE id = ?3)`)
      .bind(district, requestId, userId),
    db.prepare("DELETE FROM district_registrations WHERE district = ? AND status = 'preparing' AND founder_request_id IS NULL AND founder_team_id IS NULL AND EXISTS (SELECT 1 FROM users WHERE id = ?)")
      .bind(district, userId),
  ];
}

/**
 * Okamžitá registrace do PŘIPRAVENÉHO okresu: účet vznikne hned, bez ruční aktivace.
 * První hráč prázdného okresu (bez lidských týmů a bez zakladatele) se stává zakladatelem
 * a po založení klubu dostane první předsednický mandát. Nepřipravený okres jde dál přes /requests.
 */
registrationRouter.post("/join", async c => {
  const body = await c.req.json().catch((e) => { logBodyError(e); return null; });
  if (!body || typeof body.name !== "string" || typeof body.email !== "string" || typeof body.district !== "string") {
    return c.json({ error: "Vyplň jméno, e-mail, heslo a okres." }, 400);
  }
  const name = body.name.trim();
  const email = body.email.trim().toLowerCase();
  const district = body.district;
  if (name.length < 2 || name.length > 80 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    || !(REGISTRATION_DISTRICTS as readonly string[]).includes(district)) {
    return c.json({ error: "Zkontroluj jméno (2–80 znaků), platný e-mail a výběr okresu." }, 400);
  }
  if (!validPassword(body.password)) return c.json({ error: "Heslo musí mít 8–128 znaků, malé i velké písmeno a číslo." }, 400);
  const robot = await rejectRobot(c, body.humanToken);
  if (robot) return robot;
  const rateLimited = await rejectRateLimited(c);
  if (rateLimited) return rateLimited;
  const ready = await c.env.DB.prepare("SELECT 1 FROM district_registrations WHERE district = ? AND status = 'ready'").bind(district).first();
  if (!ready) return c.json({ error: "district_not_ready", message: "Tenhle okres ještě připravujeme. Pošli žádost a ozveme se." }, 409);
  // Plný nebo ručně zavřený okres odmítnout dřív, než vznikne účet, který by klub nezaložil.
  const capacityOf = createCapacityLookup(c.env.DB);
  const capacity = await capacityOf(district);
  if (capacity.full) {
    const openDistricts = await listOpenDistricts(c.env.DB, capacityOf)
      .catch((e) => { logger.warn({ module: "registration" }, "nabídka otevřených okresů", e); return []; });
    return c.json({ error: DISTRICT_FULL_CODE, message: districtFullMessage(district, capacity), openDistricts }, 409);
  }
  if (await c.env.DB.prepare("SELECT 1 FROM users WHERE email = ? COLLATE NOCASE").bind(email).first()) {
    return c.json({ error: "Pro tento e-mail už účet existuje. Přihlas se ke svému účtu." }, 409);
  }
  // Dřívější nevyřízená žádost se stejným e-mailem se použije (může nést rezervaci zakladatele).
  const previous = await c.env.DB.prepare("SELECT id, name, district, status FROM league_requests WHERE email = ?")
    .bind(email).first<{ id: string; name: string; district: string; status: string }>();
  // Kdo čeká na místo v plném okrese nebo na přípravu svého okresu, smí si vybrat jiný otevřený.
  const movesFrom = previous && previous.district !== district && previous.status !== "activated"
    && (await isWaitingForDistrict(c.env.DB, previous.district, capacityOf)) ? previous.district : null;
  if (previous && previous.district !== district && !movesFrom) {
    return c.json({ error: `Tvoje žádost je vedená pro okres ${previous.district}. Vyber ho, nebo napiš na admin@prales.fun.` }, 409);
  }
  if (previous?.status === "activated") return c.json({ error: "Účet je už aktivovaný. Přihlas se." }, 409);
  const requestId = previous?.id ?? crypto.randomUUID();
  const userId = crypto.randomUUID();
  const now = new Date().toISOString();
  const passwordHash = await hashPassword(body.password);
  const result = await c.env.DB.batch([
    c.env.DB.prepare("INSERT OR IGNORE INTO league_requests (id, name, email, district) VALUES (?, ?, ?, ?)").bind(requestId, name, email, district),
    c.env.DB.prepare(`INSERT INTO users (id, email, display_name, password_hash, registration_district)
      SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = ? COLLATE NOCASE)`)
      .bind(userId, email, name, passwordHash, district, email),
    c.env.DB.prepare(`UPDATE league_requests SET name = ?, district = ?, status = 'activated', user_id = ?, activated_at = ?, activation_hash = NULL
      WHERE id = ? AND status <> 'activated' AND EXISTS (SELECT 1 FROM users WHERE id = ?)`)
      .bind(name, district, userId, now, requestId, userId),
    // Zakladatel jen v úplně prázdném okrese; rozehrané okresy a jejich předsedy nepřepisujeme.
    c.env.DB.prepare(`UPDATE district_registrations SET founder_request_id = ?
      WHERE district = ? AND founder_request_id IS NULL AND founder_team_id IS NULL
        AND EXISTS (SELECT 1 FROM users WHERE id = ?)
        AND NOT EXISTS (SELECT 1 FROM teams t JOIN villages v ON v.id = t.village_id
          WHERE v.district = ? AND t.user_id <> 'ai' AND COALESCE(t.team_type, 'senior') <> 'u21')`)
      .bind(requestId, district, userId, district),
    ...(movesFrom ? releaseFounderSeat(c.env.DB, movesFrom, requestId, userId) : []),
  ]);
  if (!result[1].meta.changes) return c.json({ error: "Pro tento e-mail už účet existuje. Přihlas se ke svému účtu." }, 409);
  // E-mail se při registraci neověřuje a správce mohl na datech okresu už pracovat: ať o zrušené žádosti ví.
  if (previous && movesFrom) {
    await notifyAdmins(c.env, `Žádost o okres ${movesFrom} je zrušená`,
      `${previous.name} místo čekání zakládá klub v okrese ${district}.`, REQUESTS_ADMIN_LINK, REQUESTS_SMS);
  }
  const token = await createSession(c.env.SESSION_KV, userId, email, null);
  c.header("Cache-Control", "no-store");
  return c.json({ token, user: { id: userId, email, teamId: null, teamName: null, analyticsConsent: accountConsent(null, new Date().toISOString()) } }, 201);
});

registrationRouter.get("/access", requireAuth, async c => {
  const session = c.get("session" as never) as Session;
  const user = await c.env.DB.prepare("SELECT display_name, registration_district FROM users WHERE id = ?")
    .bind(session.userId).first<{ display_name: string | null; registration_district: string | null }>();
  const { results } = await c.env.DB.prepare("SELECT district FROM district_registrations WHERE status = 'ready'").all<{ district: string }>();
  const capacityOf = createCapacityLookup(c.env.DB);
  const districts: string[] = [];
  for (const row of results) {
    if (!await districtAccess(c.env.DB, row.district, session.userId, capacityOf)) districts.push(row.district);
  }
  const home = user?.registration_district ?? null;
  // Účet zamčený na plný nebo zavřený okres: web mu řekne proč a nabídne ostatní otevřené okresy,
  // nejživější první, ať nováček vidí ligu s lidmi.
  const homeCapacity = home ? await capacityOf(home) : null;
  const homeFull = homeCapacity?.full ?? false;
  // Okres právě čeká na klub svého zakladatele: web řekne, kdy se otevře, a nabídne ostatní.
  const homeHold = home && !homeFull ? await founderHold(c.env.DB, home, session.userId) : null;
  if (homeFull || homeHold) {
    const open = await listOpenDistricts(c.env.DB, capacityOf)
      .catch((e) => { logger.warn({ module: "registration" }, "pořadí otevřených okresů", e); return []; });
    const order = new Map(open.map((d, i) => [d.name, i]));
    districts.sort((a, b) => (order.get(a) ?? 999) - (order.get(b) ?? 999));
  }
  // Co klub v okrese čeká (hrající liga, nová liga, přípravné období), ať to onboarding řekne předem.
  const starts: Record<string, Awaited<ReturnType<typeof districtStartInfo>>> = {};
  for (const name of districts) {
    starts[name] = await districtStartInfo(c.env.DB, name)
      .catch((e) => { logger.warn({ module: "registration" }, `začátek ligy v okrese ${name}`, e); return null; });
  }
  return c.json({
    district: home, name: user?.display_name ?? "", districts, homeFull, homeClosed: homeCapacity?.manuallyClosed ?? false, starts,
    homeHeld: homeHold !== null, homeOpensAt: homeHold?.until ?? null,
  });
});

registrationRouter.use("/admin/*", requireAdmin);
registrationRouter.get("/admin/requests", async c => {
  const { results } = await c.env.DB.prepare(`SELECT r.id, r.name, r.email, r.district, r.status, r.created_at,
    r.activation_expires_at, d.status AS district_status, d.founder_request_id = r.id AS is_founder
    FROM league_requests r JOIN district_registrations d ON d.district = r.district
    ORDER BY CASE r.status WHEN 'pending' THEN 0 WHEN 'invited' THEN 1 ELSE 2 END, r.created_at LIMIT 200`).all();
  return c.json(results);
});

/**
 * Ruční zavření okresu pro nové registrace (a zpět). Parametry `district` a `closed` (0/1)
 * v těle nebo v adrese. Okres zůstává na úvodní stránce i ve statistikách, jen nepřijímá
 * nové kluby. Vrací stav před a po.
 */
registrationRouter.post("/admin/districts/close", async c => {
  const body = await c.req.json().catch((e) => { logBodyError(e); return null; }) as { district?: unknown; closed?: unknown } | null;
  const district = typeof body?.district === "string" ? body.district : c.req.query("district");
  const closedRaw = body?.closed ?? c.req.query("closed");
  const closed = closedRaw === 1 || closedRaw === "1" || closedRaw === true ? 1
    : closedRaw === 0 || closedRaw === "0" || closedRaw === false ? 0 : null;
  if (!district || closed === null) return c.json({ error: "Zadej district a closed (0 nebo 1)." }, 400);
  const before = await c.env.DB.prepare("SELECT district, status, registration_closed FROM district_registrations WHERE district = ?")
    .bind(district).first<{ district: string; status: string; registration_closed: number }>();
  if (!before) return c.json({ error: "Okres v registracích není." }, 404);
  await c.env.DB.prepare("UPDATE district_registrations SET registration_closed = ? WHERE district = ?").bind(closed, district).run();
  // Bez smazání by zavřený okres dál zval k registraci.
  await forgetDistrictLists(c.env.CACHE_KV);
  const capacity = await createCapacityLookup(c.env.DB)(district);
  return c.json({
    district,
    before: { status: before.status, registrationClosed: Boolean(before.registration_closed) },
    after: { status: before.status, registrationClosed: Boolean(closed), full: capacity.full, freeSlots: capacity.freeSlots },
  });
});

/**
 * Povolení (nebo zákaz), aby registrace po zaplnění přeboru založila v okrese III. třídu.
 * Parametry `district` a `open` (0/1) v těle nebo v adrese. Už založených lig se netýká.
 */
registrationRouter.post("/admin/districts/lower-league", async c => {
  const body = await c.req.json().catch((e) => { logBodyError(e); return null; }) as { district?: unknown; open?: unknown } | null;
  const district = typeof body?.district === "string" ? body.district : c.req.query("district");
  const openRaw = body?.open ?? c.req.query("open");
  const open = openRaw === 1 || openRaw === "1" || openRaw === true ? 1
    : openRaw === 0 || openRaw === "0" || openRaw === false ? 0 : null;
  if (!district || open === null) return c.json({ error: "Zadej district a open (0 nebo 1)." }, 400);
  const before = await c.env.DB.prepare("SELECT lower_league_open FROM district_registrations WHERE district = ?")
    .bind(district).first<{ lower_league_open: number }>();
  if (!before) return c.json({ error: "Okres v registracích není." }, 404);
  await c.env.DB.prepare("UPDATE district_registrations SET lower_league_open = ? WHERE district = ?").bind(open, district).run();
  await forgetDistrictLists(c.env.CACHE_KV);
  const capacity = await createCapacityLookup(c.env.DB)(district);
  return c.json({ district, before: before.lower_league_open === 1, after: open === 1, full: capacity.full, freeSlots: capacity.freeSlots });
});

/**
 * Vypnutí okresu, který nikdo nehraje a jehož liga je zmrazená: zmizí ze všech seznamů.
 * Parametry `district` a `dryRun` (1 = jen vypsat) v těle nebo v adrese.
 */
registrationRouter.post("/admin/districts/deactivate", async c => {
  const body = await c.req.json().catch((e) => { logBodyError(e); return null; }) as { district?: unknown; dryRun?: unknown } | null;
  const district = typeof body?.district === "string" ? body.district : c.req.query("district");
  if (!district) return c.json({ error: "Zadej district." }, 400);
  const dryRun = String(body?.dryRun ?? c.req.query("dryRun") ?? "0") === "1";
  const result = await deactivateDistrict(c.env.DB, district, { dryRun });
  if (!result.ok) return c.json({ error: result.reason }, result.status);
  if (!dryRun) await forgetDistrictLists(c.env.CACHE_KV);
  const { ok: _ok, ...report } = result;
  return c.json(report);
});

registrationRouter.post("/admin/requests/:id/approve", async c => {
  const request = await c.env.DB.prepare("SELECT id, email, district, status FROM league_requests WHERE id = ?")
    .bind(c.req.param("id")).first<{ id: string; email: string; district: string; status: string }>();
  if (!request) return c.json({ error: "Žádost nebyla nalezena." }, 404);
  if (request.status === "activated") return c.json({ error: "Účet je už aktivovaný." }, 409);
  const body = await c.req.json().catch((e) => { logBodyError(e); return null; });
  if (body?.dataReady !== true) return c.json({ error: "Nejdřív potvrď dokončení místních dat." }, 400);
  // Kontrola základních dat; obsah a kvalitu správce potvrzuje v administraci.
  const data = await c.env.DB.prepare(`SELECT
    (SELECT COUNT(*) FROM villages WHERE district = ?) AS villages,
    (SELECT COUNT(*) FROM district_surnames WHERE district = ?) AS surnames,
    (SELECT COUNT(*) FROM district_sponsors WHERE district = ?) AS sponsors`)
    .bind(request.district, request.district, request.district).first<{ villages: number; surnames: number; sponsors: number }>();
  if (!data?.villages || !data.surnames || !data.sponsors) return c.json({ error: "Okres ještě nemá obce, místní příjmení a sponzory. Nejprve doplň data." }, 409);
  const activationToken = newToken();
  const hash = await hashActivationToken(activationToken);
  const expiresAt = new Date(Date.now() + INVITE_VALID_MS).toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE district_registrations SET status = 'ready', ready_at = COALESCE(ready_at, ?)
      WHERE district = ?`).bind(new Date().toISOString(), request.district),
    c.env.DB.prepare(`UPDATE league_requests SET status = 'invited', activation_hash = ?, activation_expires_at = ?
      WHERE id = ? AND status <> 'activated'`).bind(hash, expiresAt, request.id),
  ]);
  await forgetDistrictLists(c.env.CACHE_KV);
  // Odkaz dostává jen přihlášený správce; veřejná odpověď žádosti není přihlášení.
  c.header("Cache-Control", "no-store");
  return c.json({ activationToken, email: request.email, expiresAt });
});

registrationRouter.post("/activation", async c => {
  const body = await c.req.json().catch((e) => { logBodyError(e); return null; });
  if (!body || typeof body.token !== "string" || !/^[a-f0-9]{64}$/.test(body.token)) return c.json({ error: "Neplatný aktivační odkaz." }, 400);
  const hash = await hashActivationToken(body.token);
  const request = await c.env.DB.prepare(`SELECT r.id, r.name, r.email, r.district, d.founder_request_id = r.id AS is_founder
    FROM league_requests r JOIN district_registrations d ON d.district = r.district
    WHERE r.activation_hash = ? AND r.status = 'invited' AND r.activation_expires_at > ? AND d.status = 'ready'`)
    .bind(hash, new Date().toISOString()).first<{ id: string; name: string; email: string; district: string; is_founder: number }>();
  c.header("Cache-Control", "no-store");
  if (!request) return c.json({ error: "Odkaz vypršel nebo už byl použit. Přihlas se, nebo požádej na admin@prales.fun o nový." }, 410);
  return c.json({ name: request.name, email: request.email, district: request.district, isFounder: Boolean(request.is_founder) });
});

registrationRouter.post("/activate", async c => {
  const body = await c.req.json().catch((e) => { logBodyError(e); return null; });
  if (!body || typeof body.token !== "string" || !/^[a-f0-9]{64}$/.test(body.token) || !validPassword(body.password)) {
    return c.json({ error: "Heslo musí mít 8–128 znaků, malé i velké písmeno a číslo. Použij platný aktivační odkaz." }, 400);
  }
  const hash = await hashActivationToken(body.token);
  const now = new Date().toISOString();
  const request = await c.env.DB.prepare(`SELECT r.* FROM league_requests r
    JOIN district_registrations d ON d.district = r.district AND d.status = 'ready'
    WHERE r.activation_hash = ? AND r.status = 'invited' AND r.activation_expires_at > ?`)
    .bind(hash, now).first<{ id: string; name: string; email: string; district: string }>();
  if (!request) return c.json({ error: "Odkaz vypršel nebo už byl použit. Požádej o nový aktivační odkaz." }, 410);
  const userId = crypto.randomUUID();
  const passwordHash = await hashPassword(body.password);
  // Podmíněný INSERT a spotřeba tokenu v jedné D1 transakci odolávají dvojímu odeslání.
  const result = await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO users (id, email, display_name, password_hash, registration_district)
      SELECT ?, email, name, ?, district FROM league_requests
      WHERE id = ? AND status = 'invited' AND activation_hash = ? AND activation_expires_at > ?`)
      .bind(userId, passwordHash, request.id, hash, new Date().toISOString()),
    c.env.DB.prepare(`UPDATE league_requests SET status = 'activated', user_id = ?, activated_at = ?, activation_hash = NULL
      WHERE id = ? AND status = 'invited' AND EXISTS (SELECT 1 FROM users WHERE id = ?)`)
      .bind(userId, now, request.id, userId),
  ]);
  if (!result[0].meta.changes) return c.json({ error: "Odkaz už byl použit. Přihlas se ke svému účtu." }, 410);
  const token = await createSession(c.env.SESSION_KV, userId, request.email, null);
  c.header("Cache-Control", "no-store");
  return c.json({ token, user: { id: userId, email: request.email, teamId: null, teamName: null, analyticsConsent: accountConsent(null, new Date().toISOString()) } }, 201);
});
