/** Ochrana registrace proti robotům (Cloudflare Turnstile): co server pustí a co ne. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkHuman, humanCheckSiteKey } from "./human-check";
import type { Bindings } from "../index";

const env = (over: Partial<Bindings> = {}) => ({ TURNSTILE_SITE_KEY: "site", TURNSTILE_SECRET_KEY: "secret", ...over }) as Bindings;
const answer = (body: unknown, status = 200) => {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};
afterEach(() => { vi.unstubAllGlobals(); });

describe("ochrana proti robotům", () => {
  it("ověří token u Cloudflare i s adresou návštěvníka", async () => {
    const fetchMock = answer({ success: true });
    expect(await checkHuman(env(), "token", "203.0.113.5")).toBe("ok");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    expect(JSON.parse(init.body as string)).toEqual({ secret: "secret", response: "token", remoteip: "203.0.113.5" });
  });
  it("bez tokenu nebo s nesmyslem se Cloudflare vůbec neptá", async () => {
    const fetchMock = answer({ success: true });
    for (const token of [undefined, null, "", 5, {}, "x".repeat(2049)]) expect(await checkHuman(env(), token)).toBe("refused");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("neplatný nebo už použitý token odmítne", async () => {
    answer({ success: false, "error-codes": ["timeout-or-duplicate"] });
    expect(await checkHuman(env(), "token")).toBe("refused");
  });
  it("výpadek ověřování ani náš špatný klíč nevydává za robota", async () => {
    answer({ success: false, "error-codes": ["invalid-input-secret"] });
    expect(await checkHuman(env(), "token")).toBe("unavailable");
    answer({ success: false, "error-codes": ["internal-error"] });
    expect(await checkHuman(env(), "token")).toBe("unavailable");
    answer("chyba", 502);
    expect(await checkHuman(env(), "token")).toBe("unavailable");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("síť"); }));
    expect(await checkHuman(env(), "token")).toBe("unavailable");
  });
  it("zapnutá je, jen když má oba klíče; jinak by nešlo registrovat nikoho", async () => {
    const fetchMock = answer({ success: false });
    expect(humanCheckSiteKey(env())).toBe("site");
    for (const over of [{ TURNSTILE_SITE_KEY: undefined }, { TURNSTILE_SECRET_KEY: undefined }, { TURNSTILE_SITE_KEY: "", TURNSTILE_SECRET_KEY: "" }]) {
      expect(humanCheckSiteKey(env(over))).toBeNull();
      expect(await checkHuman(env(over), undefined)).toBe("ok");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
