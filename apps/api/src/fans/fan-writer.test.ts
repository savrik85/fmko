import { beforeEach, describe, expect, it, vi } from "vitest";

const generateText = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<string | null>>());
vi.mock("../lib/ai-provider", () => ({ generateText }));

import { askFanWriter, resetFanWriter } from "./fan-writer";

const ctx = { provider: "gemini" } as const;
const NOW = 1_000_000;
const ask = (now = NOW) => askFanWriter(ctx, "zadání", { module: "test" }, now);

beforeEach(() => { resetFanWriter(); generateText.mockReset(); });

describe("pojistka proti výpadku modelu", () => {
  it("po třech mlčeních se deset minut neptá, pak to zkusí znovu", async () => {
    generateText.mockResolvedValue(null);
    for (let i = 0; i < 10; i++) expect(await ask()).toBeNull();
    expect(generateText).toHaveBeenCalledTimes(3);

    generateText.mockResolvedValue("Jedeme!");
    expect(await ask(NOW + 9 * 60_000)).toBeNull();
    expect(await ask(NOW + 10 * 60_000)).toBe("Jedeme!");
  });

  it("odpověď počítadlo vynuluje a každý dotaz má časový limit", async () => {
    for (const answer of [null, null, "Jedeme!", null, null, "Zas!"]) {
      generateText.mockResolvedValueOnce(answer);
      expect(await ask()).toBe(answer);
    }
    expect(generateText.mock.calls[0][2]).toMatchObject({ timeoutMs: 20_000 });
  });
});
