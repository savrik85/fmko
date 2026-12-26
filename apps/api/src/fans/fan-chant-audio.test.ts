/**
 * Nahrávky chorálů stojí kredit u Suna. Testing má účet společný s produkcí,
 * takže denní běh tam nesmí objednat nic.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { orderDailyRecordings } from "./fan-chant-audio";

const candidate = { id: "chant-1", team_id: "t1", kind: "domov", text: "Jeden buben, celá ves!", sila: 70 };

/** Databáze s jedním čekajícím chorálem, zápisy vždy projdou. */
function fakeDb() {
  const statement = {
    bind: () => statement,
    all: async () => ({ results: [candidate] }),
    run: async () => ({ meta: { changes: 1 } }),
  };
  return { prepare: vi.fn(() => statement) };
}

function stubSuno() {
  const call = vi.fn(async () => new Response(JSON.stringify({ code: 200, msg: "success", data: { taskId: "task-1" } })));
  vi.stubGlobal("fetch", call);
  return call;
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("objednávka nahrávek z denního běhu", () => {
  it("s vypínačem neobjedná nic a Suno ani nezavolá", async () => {
    const suno = stubSuno();
    const db = fakeDb();
    const result = await orderDailyRecordings({ SUNO_API_KEY: "k", DB: db as unknown as D1Database, CHANT_AUDIO_AUTO: "off" });
    expect(result.objednano).toBe(0);
    expect(suno).not.toHaveBeenCalled();
    expect(db.prepare).not.toHaveBeenCalled();
  });

  it("bez vypínače objednává jako dřív (produkce)", async () => {
    const suno = stubSuno();
    const result = await orderDailyRecordings({ SUNO_API_KEY: "k", DB: fakeDb() as unknown as D1Database });
    expect(result.objednano).toBe(1);
    expect(suno).toHaveBeenCalledTimes(1);
  });
});
