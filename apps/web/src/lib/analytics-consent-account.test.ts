import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiFetch = vi.fn();
vi.mock("./api", () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }));

const stored = new Map<string, string>();

async function openGame() {
  vi.resetModules();
  const account = await import("./analytics-consent-account");
  const { consentStatus, consentAfterSignOut } = await import("./analytics-consent");
  return { ...account, consentStatus, consentAfterSignOut };
}

beforeEach(() => {
  stored.clear();
  stored.set("om_token", "x");
  apiFetch.mockReset();
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { stored.set(key, value); },
    removeItem: (key: string) => { stored.delete(key); },
  });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("volba měření a účet", () => {
  it("odmítnutí, které se neuložilo, přežije přihlášení jiného hráče a pak se uloží", async () => {
    apiFetch.mockRejectedValueOnce(new Error("Network error"));
    let game = await openGame();
    await expect(game.chooseAnalytics("denied", "u1")).rejects.toThrow();
    expect(game.consentStatus()).toBe("denied");

    game = await openGame();
    game.applyAccountConsent("legacy", "u2");
    expect(game.consentStatus()).toBe("legacy");
    expect(apiFetch).toHaveBeenCalledTimes(1);

    apiFetch.mockResolvedValue({});
    game = await openGame();
    game.applyAccountConsent("legacy", "u1");
    expect(game.consentStatus()).toBe("denied");
    await vi.waitFor(() => expect([...stored.keys()]).toEqual(["om_token", "analytics_consent"]));
    expect(apiFetch).toHaveBeenCalledTimes(2);
  });

  it("vypnutí platí i bez id účtu a bez spojení", async () => {
    apiFetch.mockRejectedValue(new Error("Network error"));
    stored.set("analytics_consent", "legacy");
    const game = await openGame();
    expect(game.consentStatus()).toBe("legacy");
    await expect(game.chooseAnalytics("denied", null)).rejects.toThrow();
    expect(game.consentStatus()).toBe("denied");
    expect((await openGame()).consentStatus()).toBe("denied");
  });

  it("odpověď API bez souhlasu nic nemění, lišta se neukáže", async () => {
    const game = await openGame();
    game.applyAccountConsent(undefined, "u1");
    expect(game.consentStatus()).toBe("unknown");
  });

  it("po odhlášení se dál neměří a prohlížeč si volbu nepamatuje", async () => {
    const game = await openGame();
    game.applyAccountConsent("legacy", "u1");
    expect(game.consentStatus()).toBe("legacy");
    game.consentAfterSignOut();
    expect(game.consentStatus()).toBe("unknown");
    expect(stored.has("analytics_consent")).toBe(false);
  });
});
