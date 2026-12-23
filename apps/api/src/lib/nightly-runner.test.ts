import { describe, expect, it } from "vitest";
import {
  findColo,
  handleNightlyRequest,
  isNightlyCron,
  isNightlyRunnerEnabled,
  NIGHTLY_LOCATION_HINT,
  probeNightlyRunner,
  runNightlyRemotely,
} from "./nightly-runner";

type LogEntry = { level: string; msg: string };

function memoryStorage() {
  const map = new Map<string, unknown>();
  return {
    map,
    async get<T>(key: string): Promise<T | undefined> { return map.get(key) as T | undefined; },
    async put(key: string, value: unknown): Promise<void> { map.set(key, value); },
  };
}

/** Napodobenina jmenného prostoru Durable Objectů: požadavky jdou rovnou do zadané obsluhy. */
function fakeNamespace(handler: (request: Request) => Promise<Response>) {
  const calls: Array<{ name: string; locationHint?: string }> = [];
  const ns = {
    idFromName: (name: string) => ({ name }),
    get: (id: { name: string }, options?: { locationHint?: string }) => {
      calls.push({ name: id.name, locationHint: options?.locationHint });
      return { fetch: (url: string, init?: RequestInit) => handler(new Request(url, init)) };
    },
  };
  return { ns: ns as unknown as DurableObjectNamespace, calls };
}

function collectLog() {
  const entries: LogEntry[] = [];
  return { entries, log: (level: "info" | "warn" | "error", msg: string) => { entries.push({ level, msg }); } };
}

const NOW = new Date("2026-12-05T03:00:05Z");

describe("isNightlyCron", () => {
  it("noční crony ve 3:00 a 5:00 UTC", () => {
    expect(isNightlyCron("0 3 * * *")).toBe(true);
    expect(isNightlyCron("0 5 * * *")).toBe(true);
  });
  it("ostatní crony ne", () => {
    expect(isNightlyCron("15 * * * *")).toBe(false);
    expect(isNightlyCron("0 6 * * *")).toBe(false);
    expect(isNightlyCron("")).toBe(false);
  });
});

describe("isNightlyRunnerEnabled", () => {
  const kv = (value: string | null) => ({ get: async () => value }) as unknown as KVNamespace;
  it("bez klíče je zapnutý", async () => {
    expect(await isNightlyRunnerEnabled(kv(null))).toBe(true);
  });
  it("nightly_runner = off vrací noční běh do cronu", async () => {
    expect(await isNightlyRunnerEnabled(kv("off"))).toBe(false);
  });
  it("nečitelné KV běh nezastaví, zůstane zapnutý", async () => {
    const broken = { get: async () => { throw new Error("KV down"); } } as unknown as KVNamespace;
    expect(await isNightlyRunnerEnabled(broken)).toBe(true);
  });
});

describe("runNightlyRemotely", () => {
  it("pošle běh do objektu umístěného ve východní Evropě, blízko databáze", async () => {
    const storage = memoryStorage();
    const ran: string[] = [];
    const { ns, calls } = fakeNamespace((req) =>
      handleNightlyRequest(req, storage, async (cron) => { ran.push(cron); }, { findColo: async () => "FRA" }));
    const { log, entries } = collectLog();

    const outcome = await runNightlyRemotely(ns, "0 3 * * *", log, NOW);

    expect(outcome).toBe("remote");
    expect(ran).toEqual(["0 3 * * *"]);
    expect(NIGHTLY_LOCATION_HINT).toBe("eeur");
    expect(calls.every((c) => c.locationHint === "eeur")).toBe(true);
    expect(entries.some((e) => e.level === "info" && e.msg.includes("FRA"))).toBe(true);
  });

  it("když se objekt nerozběhl, vrátí inline a cron udělá práci sám", async () => {
    const storage = memoryStorage();
    let first = true;
    const { ns } = fakeNamespace(async (req) => {
      if (first) { first = false; throw new Error("Durable Object is overloaded"); }
      return handleNightlyRequest(req, storage, async () => {}, { findColo: async () => null });
    });
    const { log, entries } = collectLog();

    expect(await runNightlyRemotely(ns, "0 3 * * *", log, NOW)).toBe("inline");
    expect(entries.some((e) => e.level === "error")).toBe(true);
  });

  it("když objekt běh začal a pak spadl, cron ho podruhé nespouští", async () => {
    const storage = memoryStorage();
    const { ns } = fakeNamespace((req) =>
      handleNightlyRequest(req, storage, async () => { throw new Error("D1 timeout"); }, { findColo: async () => null }));
    const { log, entries } = collectLog();

    expect(await runNightlyRemotely(ns, "0 5 * * *", log, NOW)).toBe("remote_failed");
    expect(entries.some((e) => e.level === "error" && e.msg.includes("0 5 * * *"))).toBe(true);
  });

  it("spojení se přerušilo, objekt ale běh začal: neopakovat", async () => {
    const storage = memoryStorage();
    storage.map.set("started:0 3 * * *", "2026-12-05");
    let first = true;
    const { ns } = fakeNamespace(async (req) => {
      if (first) { first = false; throw new Error("Network connection lost"); }
      return handleNightlyRequest(req, storage, async () => {}, { findColo: async () => null });
    });
    const { log } = collectLog();

    expect(await runNightlyRemotely(ns, "0 3 * * *", log, NOW)).toBe("remote_failed");
  });

  it("objekt nejde ani zeptat, jestli začal: cron udělá práci sám", async () => {
    const { ns } = fakeNamespace(async () => { throw new Error("binding unavailable"); });
    const { log } = collectLog();

    expect(await runNightlyRemotely(ns, "0 3 * * *", log, NOW)).toBe("inline");
  });

  it("včerejší značka o začátku neplatí", async () => {
    const storage = memoryStorage();
    storage.map.set("started:0 3 * * *", "2026-12-04");
    let first = true;
    const { ns } = fakeNamespace(async (req) => {
      if (first) { first = false; throw new Error("Network connection lost"); }
      return handleNightlyRequest(req, storage, async () => {}, { findColo: async () => null });
    });
    const { log } = collectLog();

    expect(await runNightlyRemotely(ns, "0 3 * * *", log, NOW)).toBe("inline");
  });
});

describe("handleNightlyRequest", () => {
  it("jiný než noční cron odmítne a nic nespustí", async () => {
    const storage = memoryStorage();
    let ran = false;
    const res = await handleNightlyRequest(
      new Request("https://nightly?op=run&cron=15+*+*+*+*&day=2026-12-05", { method: "POST" }),
      storage, async () => { ran = true; }, { findColo: async () => null });
    expect(res.status).toBe(400);
    expect(ran).toBe(false);
    expect(storage.map.size).toBe(0);
  });

  it("začátek zapíše dřív, než se pustí do práce", async () => {
    const storage = memoryStorage();
    let seenAtStart: unknown;
    const res = await handleNightlyRequest(
      new Request("https://nightly?op=run&cron=0+3+*+*+*&day=2026-12-05", { method: "POST" }),
      storage, async () => { seenAtStart = storage.map.get("started:0 3 * * *"); }, { findColo: async () => "WAW" });
    expect(res.status).toBe(200);
    expect(seenAtStart).toBe("2026-12-05");
    expect(await res.json()).toMatchObject({ colo: "WAW" });
  });

  it("bez dne v adrese běh nespustí", async () => {
    let ran = false;
    const res = await handleNightlyRequest(
      new Request("https://nightly?op=run&cron=0+3+*+*+*", { method: "POST" }),
      memoryStorage(), async () => { ran = true; }, { findColo: async () => null });
    expect(res.status).toBe(400);
    expect(ran).toBe(false);
  });
});

describe("probeNightlyRunner", () => {
  it("změří databázi z místa, kde objekt běží, a noční práci nespustí", async () => {
    const storage = memoryStorage();
    let queries = 0;
    let ran = false;
    const { ns, calls } = fakeNamespace((req) =>
      handleNightlyRequest(req, storage, async () => { ran = true; }, { findColo: async () => "WAW", query: async () => { queries++; } }));
    expect(await probeNightlyRunner(ns, 25)).toMatchObject({ colo: "WAW", queries: 25 });
    expect(queries).toBe(25);
    expect(ran).toBe(false);
    expect(storage.map.size).toBe(0);
    expect(calls[0].locationHint).toBe("eeur");
  });
  it("selhání databáze se neschová", async () => {
    const { ns } = fakeNamespace((req) =>
      handleNightlyRequest(req, memoryStorage(), async () => {}, { findColo: async () => null, query: async () => { throw new Error("D1 down"); } }));
    await expect(probeNightlyRunner(ns, 5)).rejects.toThrow("D1 down");
  });
});

describe("findColo", () => {
  it("přečte datacentrum ze stránky trace", async () => {
    const fetcher = async () => new Response("fl=1\nh=www.cloudflare.com\ncolo=FRA\nloc=CZ\n");
    expect(await findColo(fetcher as unknown as typeof fetch)).toBe("FRA");
  });
  it("chyba sítě běh nezastaví", async () => {
    const fetcher = async () => { throw new Error("offline"); };
    expect(await findColo(fetcher as unknown as typeof fetch)).toBeNull();
  });
});
