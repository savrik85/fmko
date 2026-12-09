import { describe, expect, it, vi } from "vitest";
import { triggerNightlyBackup } from "./backup-trigger";

describe("noční spuštění zálohy", () => {
  it("pošle workflow_dispatch na main s příznakem noční zálohy", async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 204 }));
    expect(await triggerNightlyBackup("tok", fetcher as unknown as typeof fetch)).toBe("dispatched");
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/actions/workflows/backup-prod-db.yml/dispatches");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect(JSON.parse(init.body as string)).toEqual({ ref: "main", inputs: { nocni: "true" } });
  });

  it("bez tokenu nic nevolá", async () => {
    const fetcher = vi.fn();
    expect(await triggerNightlyBackup(undefined, fetcher as unknown as typeof fetch)).toBe("no-token");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("odmítnutí GitHubem i výpadek sítě vrátí failed a nehodí", async () => {
    const denied = vi.fn(async () => new Response("Bad credentials", { status: 401 }));
    expect(await triggerNightlyBackup("tok", denied as unknown as typeof fetch)).toBe("failed");
    const broken = vi.fn(async () => { throw new Error("síť"); });
    expect(await triggerNightlyBackup("tok", broken as unknown as typeof fetch)).toBe("failed");
  });
});
