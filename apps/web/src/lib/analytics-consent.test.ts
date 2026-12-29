import { describe, expect, it } from "vitest";
import { initialStatus, isMeasuringAllowed, mergeWithAccount } from "./analytics-consent";

describe("souhlas s měřením", () => {
  it("bez odpovědi účtu se nikoho neptá, ani nepřihlášeného", () => {
    expect(initialStatus(null, true)).toBe("unknown");
    expect(initialStatus("denied", true)).toBe("denied");
    expect(initialStatus("legacy", true)).toBe("legacy");
  });

  it("nepřihlášený se neměří, ani když prohlížeč zná volbu posledního hráče", () => {
    for (const stored of ["legacy", "granted", "denied", null]) expect(initialStatus(stored, false)).toBe("unknown");
  });

  it("nesmyslný záznam v prohlížeči není souhlas a lištu neukáže", () => {
    for (const raw of ["", "yes", "ask", "null", '{"status":"granted"}']) expect(initialStatus(raw, true), raw).toBe("unknown");
  });

  it("měří se jen se souhlasem, nebo u účtu z doby před lištou", () => {
    expect((["granted", "legacy", "ask", "denied", "unknown"] as const).map(isMeasuringAllowed)).toEqual([true, true, false, false, false]);
  });

  it("neuložená volba účtu má přednost a uloží se do něj", () => {
    for (const account of ["ask", "legacy", "granted", "denied", "unknown"] as const) {
      expect(mergeWithAccount(account, "denied")).toEqual({ status: "denied", upload: "denied" });
      expect(mergeWithAccount(account, "granted")).toEqual({ status: "granted", upload: "granted" });
    }
  });

  it("jinak platí účet", () => {
    for (const account of ["ask", "legacy", "granted", "denied"] as const) {
      expect(mergeWithAccount(account, null)).toEqual({ status: account, upload: null });
    }
    expect(mergeWithAccount("denied", "legacy")).toEqual({ status: "denied", upload: null });
  });
});
