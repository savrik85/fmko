/**
 * Noční crony (3:00 a 5:00 UTC) běží v Durable Objectu umístěném ve východní Evropě.
 *
 * Cloudflare spouští crony v náhodném datacentru. Noční tick dělá tisíce dotazů do D1
 * po sobě a databáze je v EEUR: z Evropy trvá dotaz pár milisekund, z Ameriky nebo Asie
 * kolem 150 ms. 19. 11. až 4. 12. 2026 doběhl tick z Evropy vždy do 4 minut, odjinud ho
 * Cloudflare v 8 z 10 nocí utnul po 15 minutách (`exceededWallTime`). Nastavení `placement`
 * ve wrangler.toml platí jen pro fetch, ne pro crony a frontu, Durable Object jde umístit
 * nápovědou `locationHint`.
 *
 * Cron jen zavolá objekt a čeká. Když se objekt vůbec nerozběhl, udělá cron práci sám
 * jako dřív. Když objekt běh začal a pak spadl, cron ho hned neopakuje: spadlý běh může ještě
 * doznívat. Zbytek nočního ticku dokončí běh v 5:00 a zbytek práce zaměstnanců běh v 6:00,
 * oba podle záznamu hotových kroků.
 */

export const NIGHTLY_CRONS: readonly string[] = ["0 3 * * *", "0 5 * * *"];

/** Region D1 `prales-db-prod` (served_by_region EEUR). Nápověda platí jen při prvním vytvoření objektu. */
export const NIGHTLY_LOCATION_HINT: DurableObjectLocationHint = "eeur";

const OBJECT_NAME = "nightly";
const ORIGIN = "https://nightly-runner";

type Log = (level: "info" | "warn" | "error", msg: string, err?: unknown) => void;

/** remote = objekt doběhl, remote_failed = objekt začal a spadl, inline = objekt nezačal, práci udělá cron. */
export type NightlyOutcome = "remote" | "remote_failed" | "inline";

/** Vypínač v CACHE_KV: `nightly_runner = off` vrátí noční běh do cronu bez nového nasazení. */
export const NIGHTLY_RUNNER_KEY = "nightly_runner";

export async function isNightlyRunnerEnabled(kv: KVNamespace): Promise<boolean> {
  try {
    return (await kv.get(NIGHTLY_RUNNER_KEY)) !== "off";
  } catch (e) {
    console.warn("noční běh: vypínač v KV se nepřečetl, zůstává zapnutý:", e);
    return true;
  }
}

export function isNightlyCron(cron: string): boolean {
  return NIGHTLY_CRONS.includes(cron);
}

function startedKey(cron: string): string {
  return `started:${cron}`;
}

function stubFor(ns: DurableObjectNamespace) {
  return ns.get(ns.idFromName(OBJECT_NAME), { locationHint: NIGHTLY_LOCATION_HINT });
}

export interface NightlyProbe { colo: string | null; queries: number; ms: number }

/** Nejvíc dotazů na jedno měření. Přes 10 000, ať jde ověřit zvednutý strop z wrangler.toml ([limits]). */
const PROBE_MAX_QUERIES = 12_000;

/** Kde objekt běží a jak daleko to má do databáze. Nic nemění. */
export async function probeNightlyRunner(ns: DurableObjectNamespace, queries: number): Promise<NightlyProbe> {
  const res = await stubFor(ns).fetch(`${ORIGIN}?${new URLSearchParams({ op: "probe", queries: String(queries) }).toString()}`);
  if (!res.ok) throw new Error(`měření nočního běhu: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json<NightlyProbe>();
}

function nightlyUrl(op: "run" | "started", cron: string, day: string): string {
  return `${ORIGIN}?${new URLSearchParams({ op, cron, day }).toString()}`;
}

async function wasStarted(ns: DurableObjectNamespace, cron: string, day: string, log: Log): Promise<boolean> {
  try {
    const res = await stubFor(ns).fetch(nightlyUrl("started", cron, day));
    if (!res.ok) {
      log("error", `noční běh ${cron}: objekt nevrátil, jestli běh začal (HTTP ${res.status})`);
      return false;
    }
    const body = await res.json<{ started?: boolean }>();
    return body.started === true;
  } catch (e) {
    log("error", `noční běh ${cron}: objekt nejde zeptat, jestli běh začal`, e);
    return false;
  }
}

/** Strana cronu: pošle běh do objektu v Evropě a počká na něj. */
export async function runNightlyRemotely(
  ns: DurableObjectNamespace,
  cron: string,
  log: Log,
  now: Date = new Date(),
): Promise<NightlyOutcome> {
  const day = now.toISOString().slice(0, 10);
  const startedAt = Date.now();
  try {
    const res = await stubFor(ns).fetch(nightlyUrl("run", cron, day), { method: "POST" });
    if (res.ok) {
      const body = await res.json<{ colo?: string | null }>();
      const seconds = Math.round((Date.now() - startedAt) / 1000);
      log("info", `noční běh ${cron} doběhl v Durable Objectu (datacentrum ${body.colo ?? "neznámé"}, ${seconds} s)`);
      return "remote";
    }
    const text = await res.text();
    log("error", `noční běh ${cron} v Durable Objectu selhal (HTTP ${res.status}): ${text.slice(0, 300)}`);
  } catch (e) {
    log("error", `noční běh ${cron}: volání Durable Objectu selhalo`, e);
  }
  if (await wasStarted(ns, cron, day, log)) {
    log("error", `noční běh ${cron} v Durable Objectu začal a nedoběhl, znovu se nespouští`);
    return "remote_failed";
  }
  log("warn", `noční běh ${cron} v Durable Objectu nezačal, běží v cronu`);
  return "inline";
}

/** Datacentrum, ve kterém kód běží (stránka trace Cloudflaru). Jen do logu, chyba nic nezastaví. */
export async function findColo(fetcher: typeof fetch = fetch): Promise<string | null> {
  try {
    const res = await fetcher("https://www.cloudflare.com/cdn-cgi/trace", { signal: AbortSignal.timeout(3000) });
    const match = /^colo=(\w+)$/m.exec(await res.text());
    return match ? match[1] : null;
  } catch (e) {
    console.warn("noční běh: datacentrum se nezjistilo:", e);
    return null;
  }
}

type NightlyStorage = {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
};

/** Strana Durable Objectu: `run` spustí noční práci, `started` řekne, jestli dnes začala, `probe` změří databázi. */
export async function handleNightlyRequest(
  request: Request,
  storage: NightlyStorage,
  run: (cron: string) => Promise<void>,
  options: { findColo?: () => Promise<string | null>; query?: () => Promise<unknown> } = {},
): Promise<Response> {
  const url = new URL(request.url);
  const op = url.searchParams.get("op");
  if (op === "probe") {
    const queries = Math.min(PROBE_MAX_QUERIES, Math.max(1, Math.trunc(Number(url.searchParams.get("queries"))) || 1));
    const colo = await (options.findColo ?? findColo)();
    const startedAt = Date.now();
    try {
      for (let i = 0; i < queries; i++) await options.query?.();
    } catch (e) {
      console.error("měření nočního běhu:", e);
      return Response.json({ error: e instanceof Error ? e.message : String(e), colo }, { status: 500 });
    }
    return Response.json({ colo, queries, ms: Date.now() - startedAt } satisfies NightlyProbe);
  }
  const cron = url.searchParams.get("cron") ?? "";
  const day = url.searchParams.get("day") ?? "";
  if (!isNightlyCron(cron) || !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    return Response.json({ error: "neznámý cron nebo den" }, { status: 400 });
  }

  if (op === "started") {
    const started = await storage.get<string>(startedKey(cron));
    return Response.json({ started: started === day });
  }

  if (op === "run" && request.method === "POST") {
    await storage.put(startedKey(cron), day);
    const colo = await (options.findColo ?? findColo)();
    console.log(JSON.stringify({ ts: new Date().toISOString(), level: "info", mod: "cron", msg: `noční běh ${cron} začíná v Durable Objectu, datacentrum ${colo ?? "neznámé"}` }));
    try {
      await run(cron);
    } catch (e) {
      console.error(`noční běh ${cron} v Durable Objectu spadl:`, e);
      const message = e instanceof Error ? e.message : String(e);
      return Response.json({ error: message, colo }, { status: 500 });
    }
    return Response.json({ colo });
  }

  return Response.json({ error: "neznámý úkon" }, { status: 404 });
}
