import { beforeEach, describe, expect, it, vi } from "vitest";
import { forgetRefreshes, readThroughCache, type LoadProgress } from "./stale-cache";

const KEY = "test:v1";
const FRESH = 60_000;
const BACKGROUND = 300_000;

function memoryKv() {
  const store = new Map<string, string>();
  return {
    store,
    kv: {
      get: async (key: string) => { const raw = store.get(key); return raw === undefined ? null : JSON.parse(raw); },
      put: async (key: string, value: string) => { store.set(key, value); },
    } as unknown as KVNamespace,
  };
}

let now = 0;
let background: Promise<unknown>[] = [];
let cache = memoryKv();

function read<T>(load: (progress: LoadProgress) => Promise<T>) {
  return readThroughCache({
    kv: cache.kv, key: KEY, freshForMs: FRESH, backgroundForMs: BACKGROUND, load,
    waitUntil: (p) => { background.push(p); }, now: () => now,
  });
}

beforeEach(() => {
  now = 1_000_000;
  background = [];
  cache = memoryKv();
  forgetRefreshes();
});

describe("uložená odpověď s poslední známou verzí", () => {
  it("čerstvou verzi vrátí bez nového výpočtu", async () => {
    const load = vi.fn(async () => "první");
    expect(await read(load)).toBe("první");
    now += FRESH - 1;
    expect(await read(load)).toBe("první");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("starší verzi vrátí hned a novou si spočítá na pozadí", async () => {
    await read(async () => "stará");
    now += FRESH + 1;
    expect(await read(async () => "nová")).toBe("stará");
    await Promise.all(background);
    expect(await read(async () => "další")).toBe("nová");
  });

  it("nárazová vlna spustí jediný nový výpočet", async () => {
    await read(async () => "stará");
    now += FRESH + 1;
    const load = vi.fn(async () => "nová");
    const answers = await Promise.all(Array.from({ length: 50 }, () => read(load)));
    expect(new Set(answers)).toEqual(new Set(["stará"]));
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("hodně starou verzi neukáže, počká na novou", async () => {
    await read(async () => "včerejší");
    now += BACKGROUND + 1;
    expect(await read(async () => "dnešní")).toBe("dnešní");
  });

  it("když výpočet selže, ukáže poslední známou verzi, i hodně starou", async () => {
    await read(async () => "poslední");
    now += BACKGROUND + 1;
    expect(await read(async () => { throw new Error("D1 DB is overloaded"); })).toBe("poslední");
  });

  it("selhání na pozadí nic neshodí a verze zůstane", async () => {
    await read(async () => "poslední");
    now += FRESH + 1;
    expect(await read(async () => { throw new Error("D1 DB is overloaded"); })).toBe("poslední");
    await expect(Promise.all(background)).resolves.toBeDefined();
    expect(await read(async () => { throw new Error("D1 DB is overloaded"); })).toBe("poslední");
  });

  it("bez uložené verze chybu nezakrývá", async () => {
    await expect(read(async () => { throw new Error("D1 DB is overloaded"); })).rejects.toThrow("overloaded");
  });

  it("neúplný výsledek se neuloží a přednost má poslední úplná verze", async () => {
    expect(await read(async (progress) => { progress.markIncomplete(); return "děravá"; })).toBe("děravá");
    expect(cache.store.size).toBe(0);
    await read(async () => "úplná");
    now += BACKGROUND + 1;
    expect(await read(async (progress) => { progress.markIncomplete(); return "děravá"; })).toBe("úplná");
  });

  it("nedostupné úložiště odpověď nezastaví", async () => {
    cache.kv = {
      get: async () => { throw new Error("KV"); },
      put: async () => { throw new Error("KV"); },
    } as unknown as KVNamespace;
    expect(await read(async () => "spočítáno")).toBe("spočítáno");
  });
});
