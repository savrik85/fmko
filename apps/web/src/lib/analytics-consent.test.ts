import { describe, expect, it } from "vitest";
import { initialStatus, isMeasuringAllowed, mergeWithAccount, parseBrowserConsent } from "./analytics-consent";

describe("souhlas s měřením", () => {
  it("bez odpovědi účtu se nikoho neptá, ani nepřihlášeného", () => {
    expect(initialStatus(null)).toBe("unknown");
    expect(initialStatus({ status: "denied", pendingFor: "u1" })).toBe("denied");
    expect(initialStatus({ status: "legacy", pendingFor: null })).toBe("legacy");
  });

  it("měří se jen se souhlasem, nebo u účtu z doby před lištou", () => {
    expect(["granted", "legacy", "ask", "denied", "unknown"].map((s) => isMeasuringAllowed(s as never))).toEqual([true, true, false, false, false]);
  });

  it("volba, která se neuložila, se do účtu přenese později", () => {
    for (const account of ["ask", "legacy", "granted", "denied"] as const) {
      expect(mergeWithAccount(account, "u1", { status: "denied", pendingFor: "u1" })).toEqual({ status: "denied", upload: "denied" });
      expect(mergeWithAccount(account, "u1", { status: "granted", pendingFor: "u1" })).toEqual({ status: "granted", upload: "granted" });
    }
  });

  it("neuložená volba jednoho účtu se nepřipíše jinému", () => {
    expect(mergeWithAccount("denied", "u2", { status: "granted", pendingFor: "u1" })).toEqual({ status: "denied", upload: null });
    expect(mergeWithAccount("ask", "u2", { status: "granted", pendingFor: "u1" })).toEqual({ status: "ask", upload: null });
  });

  it("jinak platí účet: nový se zeptá i v prohlížeči po starém hráči", () => {
    expect(mergeWithAccount("ask", "u1", { status: "legacy", pendingFor: null })).toEqual({ status: "ask", upload: null });
    expect(mergeWithAccount("ask", "u1", { status: "granted", pendingFor: null })).toEqual({ status: "ask", upload: null });
    expect(mergeWithAccount("denied", "u1", { status: "granted", pendingFor: null })).toEqual({ status: "denied", upload: null });
    expect(mergeWithAccount("legacy", "u1", null)).toEqual({ status: "legacy", upload: null });
  });

  it("nesmyslný záznam v prohlížeči není souhlas", () => {
    expect(parseBrowserConsent('{"status":"yes"}')).toBeNull();
    expect(parseBrowserConsent("null")).toBeNull();
    expect(parseBrowserConsent('{"status":"granted"}')).toEqual({ status: "granted", pendingFor: null });
  });
});
