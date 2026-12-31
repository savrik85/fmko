import { describe, expect, it } from "vitest";
import { christmasHref, christmasReturnPath, newYearHref } from "./christmas-path";

describe("návrat z vánoční stránky", () => {
  it("vrátí hráče tam, odkud přišel, i s parametry", () => {
    const query = new URLSearchParams(christmasHref("/prestupy?tab=trh&okres=1").split("?")[1]);
    expect(christmasReturnPath(query.get("zpet"))).toBe("/prestupy?tab=trh&okres=1");
  });

  it("z novoročního přání se vrací stejně", () => {
    expect(newYearHref("/kadr")).toBe("/novy-rok?zpet=%2Fkadr");
  });

  it("bez adresy nebo s cizí adresou jde na Domů", () => {
    for (const value of [null, "", "/", "//evil.example", "/\\evil.example", "https://evil.example", "javascript:alert(1)", "/vanoce", "/vanoce?zpet=/kadr", "/novy-rok"]) {
      expect(christmasReturnPath(value)).toBe("/prehled");
    }
  });
});
