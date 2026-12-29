import { describe, expect, it } from "vitest";
import { initialStatus, isMeasuringAllowed, mergeWithAccount, parseBrowserConsent } from "./analytics-consent";

describe("souhlas s měřením", () => {
  it("bez odpovědi účtu se nikoho neptá, ani nepřihlášeného", () => {
    expect(initialStatus(null)).toBe("unknown");
    expect(initialStatus({ status: "denied", pending: true })).toBe("denied");
    expect(initialStatus({ status: "legacy", pending: false })).toBe("legacy");
  });

  it("měří se jen se souhlasem, nebo u účtu z doby před lištou", () => {
    expect(["granted", "legacy", "ask", "denied", "unknown"].map((s) => isMeasuringAllowed(s as never))).toEqual([true, true, false, false, false]);
  });

  it("volba, která se neuložila, se do účtu přenese později", () => {
    for (const account of ["ask", "legacy", "granted", "denied"] as const) {
      expect(mergeWithAccount(account, { status: "denied", pending: true })).toEqual({ status: "denied", upload: "denied" });
      expect(mergeWithAccount(account, { status: "granted", pending: true })).toEqual({ status: "granted", upload: "granted" });
    }
  });

  it("jinak platí účet: nový se zeptá i v prohlížeči po starém hráči", () => {
    expect(mergeWithAccount("ask", { status: "legacy", pending: false })).toEqual({ status: "ask", upload: null });
    expect(mergeWithAccount("ask", { status: "granted", pending: false })).toEqual({ status: "ask", upload: null });
    expect(mergeWithAccount("denied", { status: "granted", pending: false })).toEqual({ status: "denied", upload: null });
    expect(mergeWithAccount("legacy", null)).toEqual({ status: "legacy", upload: null });
  });

  it("nesmyslný záznam v prohlížeči není souhlas", () => {
    expect(parseBrowserConsent('{"status":"yes"}')).toBeNull();
    expect(parseBrowserConsent("null")).toBeNull();
    expect(parseBrowserConsent('{"status":"granted"}')).toEqual({ status: "granted", pending: false });
  });
});
