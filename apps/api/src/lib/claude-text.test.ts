/**
 * SMS hráčů a zaměstnanců píše Claude Sonnet 5.6, Gemini je záloha.
 *
 * Síť je podvržená: odpovídá zvlášť za Claude a zvlášť za Gemini, SDK i skutečné
 * `generateText` běží. Záloha musí zabrat při každém způsobu, kterým Claude může selhat:
 * došlé kredity, limit workspace, výpadek, odmítnutí, useknutá odpověď, zaseknutí.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiContextFromEnv, generateText, CLAUDE_SMS_KEY } from "./ai-provider";
import { CLAUDE_TEXT_MODEL } from "./claude-text";

const CLAUDE_HOST = "https://api.anthropic.com/";
type Reply = () => Response | Promise<Response>;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const claudeSays = (text: string, extra: Record<string, unknown> = {}) => json({
  id: "msg_1", type: "message", role: "assistant", model: CLAUDE_TEXT_MODEL,
  content: [{ type: "thinking", thinking: "", signature: "x" }, { type: "text", text }],
  stop_reason: "end_turn", usage: { input_tokens: 100, output_tokens: 20 }, ...extra,
});
const claudeError = (status: number, type: string, message: string) => json({ type: "error", error: { type, message } }, status);
const geminiSays = (text: string) => json({ candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }] });

let requests: Array<{ host: "claude" | "gemini"; body: Record<string, unknown>; headers: Headers }>;

function network(claude: Reply, gemini: Reply = () => geminiSays("píše Gemini")) {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const host = url.startsWith(CLAUDE_HOST) ? "claude" as const : "gemini" as const;
    requests.push({ host, body: JSON.parse(String(init?.body ?? "{}")), headers: new Headers(init?.headers) });
    if (host === "gemini") return gemini();
    const signal = init?.signal;
    return Promise.race([
      Promise.resolve(claude()),
      new Promise<Response>((_, reject) => signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
    ]);
  }));
}
const hosts = () => requests.map((r) => r.host);

const ctx = { provider: "gemini" as const, geminiApiKey: "g-key", claudeApiKey: "c-key" };
const sms = { preferClaude: true, json: true, temperature: 0.95, maxTokens: 256 };

beforeEach(() => {
  requests = [];
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("SMS přes Claude", () => {
  it("odpoví Claude a Gemini se vůbec nevolá", async () => {
    network(() => claudeSays('{"body":"Jasně, trenére"}'));
    expect(await generateText(ctx, "zadání", sms)).toBe('{"body":"Jasně, trenére"}');
    expect(hosts()).toEqual(["claude"]);
  });

  it("pošle Sonnetu zadání s krátkým přemýšlením a bez teploty, kterou model odmítá", async () => {
    network(() => claudeSays("ahoj"));
    await generateText(ctx, "zadání", sms);
    const { body } = requests[0];
    expect(body.model).toBe("claude-sonnet-5-6");
    expect(body.thinking).toEqual({ type: "adaptive" });
    expect(body.output_config).toEqual({ effort: "low" });
    expect(body).not.toHaveProperty("temperature");
    // Přemýšlení se počítá do stropu: s 256 tokeny by na SMS nezbylo nic.
    expect(body.max_tokens).toBeGreaterThanOrEqual(4096);
  });

  it("dlouhá pomlčka se do SMS nedostane", async () => {
    network(() => claudeSays("Jasně \u2014 přijdu"));
    expect(await generateText(ctx, "zadání", sms)).not.toContain("\u2014");
  });
});

describe("záloha Gemini", () => {
  const failures: Array<[string, Reply]> = [
    ["došlé kredity", () => claudeError(400, "invalid_request_error", "Your credit balance is too low to access the Claude API.")],
    ["limit workspace", () => claudeError(400, "invalid_request_error", "You have reached your specified workspace API usage limits.")],
    ["vypnutý klíč", () => claudeError(401, "authentication_error", "invalid x-api-key")],
    ["přetížení", () => claudeError(529, "overloaded_error", "Overloaded")],
    ["odmítnutá odpověď", () => claudeSays("", { content: [], stop_reason: "refusal" })],
    ["useknutá odpověď", () => claudeSays("Trenére, to", { stop_reason: "max_tokens" })],
    ["prázdná odpověď", () => claudeSays("  ")],
    ["výpadek sítě", () => Promise.reject(new TypeError("fetch failed"))],
  ];
  for (const [name, reply] of failures) {
    it(`${name}: SMS napíše Gemini`, async () => {
      network(reply);
      expect(await generateText(ctx, "zadání", sms)).toBe("píše Gemini");
      expect(hosts().at(-1)).toBe("gemini");
      expect(hosts().filter((h) => h === "claude")).toHaveLength(1);
    });
  }

  it("zaseknutý Claude nechá Gemini dost času a celé se vejde do limitu", async () => {
    network(() => new Promise<Response>(() => undefined));
    const started = Date.now();
    expect(await generateText(ctx, "zadání", { ...sms, timeoutMs: 8_000 })).toBe("píše Gemini");
    expect(hosts()).toEqual(["claude", "gemini"]);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("lichý zbytek času Claude nevyřadí (SDK bere jen celé milisekundy)", async () => {
    network(() => claudeSays("píše Claude"));
    expect(await generateText(ctx, "zadání", { ...sms, timeoutMs: 19_987 })).toBe("píše Claude");
    expect(hosts()).toEqual(["claude"]);
  });

  it("když na Claude nezbývá dost času, jde se rovnou na Gemini", async () => {
    network(() => claudeSays("píše Claude"));
    expect(await generateText(ctx, "zadání", { ...sms, timeoutMs: 5_000 })).toBe("píše Gemini");
    expect(hosts()).toEqual(["gemini"]);
  });

  it("když selžou oba, vrátí null jako při výpadku modelu", async () => {
    network(() => claudeError(529, "overloaded_error", "Overloaded"), () => json({}, 503));
    expect(await generateText(ctx, "zadání", sms)).toBeNull();
  });
});

describe("testing: místo Gemini jede Workers AI", () => {
  const ai = { run: vi.fn(async () => ({ response: "píše Workers AI" })) };
  const testing = { provider: "workers-ai" as const, geminiApiKey: "g-key", claudeApiKey: "c-key", ai: ai as unknown as Ai };
  beforeEach(() => ai.run.mockReset().mockResolvedValue({ response: "píše Workers AI" }));

  it("SMS píše Claude i tam", async () => {
    network(() => claudeSays("píše Claude"));
    expect(await generateText(testing, "zadání", sms)).toBe("píše Claude");
    expect(ai.run).not.toHaveBeenCalled();
  });

  it("záloha je Workers AI, placené Gemini se nevolá", async () => {
    network(() => claudeError(529, "overloaded_error", "Overloaded"));
    expect(await generateText(testing, "zadání", sms)).toBe("píše Workers AI");
    expect(hosts()).toEqual(["claude"]);
  });

  it("ostatní texty dál píše Workers AI", async () => {
    network(() => claudeSays("píše Claude"));
    expect(await generateText(testing, "článek", { maxTokens: 2048 })).toBe("píše Workers AI");
    expect(hosts()).toEqual([]);
  });
});

describe("kdy se Claude nepoužije", () => {
  it("články dál píše Gemini, i když je Claude zapnutý", async () => {
    network(() => claudeSays("x"));
    expect(await generateText(ctx, "článek", { maxTokens: 2048 })).toBe("píše Gemini");
    expect(hosts()).toEqual(["gemini"]);
  });

  it("bez klíče Claude jde SMS přes Gemini", async () => {
    network(() => claudeSays("x"));
    expect(await generateText({ provider: "gemini", geminiApiKey: "g-key" }, "zadání", sms)).toBe("píše Gemini");
    expect(hosts()).toEqual(["gemini"]);
  });

  it("vypnuté generování nevolá nikoho", async () => {
    network(() => claudeSays("x"));
    expect(await generateText({ ...ctx, provider: "off" }, "zadání", sms)).toBeNull();
    expect(hosts()).toEqual([]);
  });
});

describe("přepínač v KV", () => {
  const kv = (values: Record<string, string>) => ({ get: async (key: string) => values[key] ?? null }) as unknown as KVNamespace;
  const env = { GEMINI_API_KEY: "g-key", ANTHROPIC_API_KEY: "c-key" };

  it("samotný klíč nic nezapne, zapíná až přepínač", async () => {
    expect((await aiContextFromEnv({ ...env, CACHE_KV: kv({}) })).claudeApiKey).toBeUndefined();
    expect((await aiContextFromEnv({ ...env, CACHE_KV: kv({ [CLAUDE_SMS_KEY]: "off" }) })).claudeApiKey).toBeUndefined();
    expect((await aiContextFromEnv({ ...env, CACHE_KV: kv({ [CLAUDE_SMS_KEY]: "on" }) })).claudeApiKey).toBe("c-key");
  });

  it("na testingu s vypnutým generováním zůstane Claude taky vypnutý", async () => {
    const ctxOff = await aiContextFromEnv({ ...env, CACHE_KV: kv({ [CLAUDE_SMS_KEY]: "on", ai_provider: "off" }) });
    network(() => claudeSays("x"));
    expect(await generateText(ctxOff, "zadání", sms)).toBeNull();
    expect(hosts()).toEqual([]);
  });
});
