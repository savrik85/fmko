import { afterEach, describe, expect, it, vi } from "vitest";
import { callGemini, geminiOutputTokens, geminiResponseText, GEMINI_MIN_OUTPUT_TOKENS } from "./gemini-helper";

const answer = (text: string, finishReason?: string) => ({
  candidates: [{ content: { parts: [{ text: "přemýšlím…", thought: true }, { text }] }, ...(finishReason ? { finishReason } : {}) }],
  usageMetadata: { thoughtsTokenCount: 190, candidatesTokenCount: 4 },
});

describe("geminiResponseText", () => {
  it("vrátí text bez přemýšlení, když model skončil sám", () => {
    expect(geminiResponseText(answer("Trenére, jdu na trénink.", "STOP"), "test")).toBe("Trenére, jdu na trénink.");
  });

  it("bez finishReason text bere (starší tvar odpovědi)", () => {
    expect(geminiResponseText(answer("Zdar trenére"), "test")).toBe("Zdar trenére");
  });

  it("useknutý text (MAX_TOKENS) zahodí, ať neodejde SMS „Trenére, to“", () => {
    expect(geminiResponseText(answer("Trenére, to", "MAX_TOKENS"), "test")).toBeNull();
  });

  it("odpověď utnutou filtrem (SAFETY) taky zahodí", () => {
    expect(geminiResponseText(answer("Hoši, ty", "SAFETY"), "test")).toBeNull();
  });

  it("prázdná nebo chybějící odpověď = null", () => {
    expect(geminiResponseText(null, "test")).toBeNull();
    expect(geminiResponseText({ candidates: [] }, "test")).toBeNull();
    expect(geminiResponseText(answer("   ", "STOP"), "test")).toBeNull();
  });
});

describe("geminiOutputTokens", () => {
  it("nízký strop zvedne na minimum, protože se do něj počítá i přemýšlení", () => {
    expect(geminiOutputTokens(200)).toBe(GEMINI_MIN_OUTPUT_TOKENS);
    expect(geminiOutputTokens(undefined)).toBe(GEMINI_MIN_OUTPUT_TOKENS);
  });

  it("vyšší strop nechá", () => {
    expect(geminiOutputTokens(GEMINI_MIN_OUTPUT_TOKENS + 1000)).toBe(GEMINI_MIN_OUTPUT_TOKENS + 1000);
  });
});

describe("callGemini", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubFetch(body: unknown) {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("useknutou odpověď vrátí jako null", async () => {
    stubFetch(answer("Čau tren", "MAX_TOKENS"));
    expect(await callGemini("klic", "napiš SMS", { maxOutputTokens: 200 })).toBeNull();
  });

  it("pošle modelu strop aspoň GEMINI_MIN_OUTPUT_TOKENS, i když volající chce 200", async () => {
    const fetchMock = stubFetch(answer("Trenére, jdu.", "STOP"));
    expect(await callGemini("klic", "napiš SMS", { maxOutputTokens: 200 })).toBe("Trenére, jdu.");
    const sent = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(sent.generationConfig.maxOutputTokens).toBe(GEMINI_MIN_OUTPUT_TOKENS);
  });
});
