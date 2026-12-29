import { describe, expect, it } from "vitest";
import { isGamePath, isPublicPath, signedInTarget } from "./game-path";

describe("veřejné stránky a hra", () => {
  it("pozná veřejný web, zakládání klubu a hru", () => {
    for (const path of ["/", "/prihlaseni", "/registrace", "/registrace/aktivace", "/pozvanka/klub-1", "/klub/sk-lhota", "/okres/prachatice", "/soukromi", "/podminky"]) {
      expect(isPublicPath(path)).toBe(true);
      expect(isGamePath(path)).toBe(false);
    }
    expect(isPublicPath("/onboarding")).toBe(false);
    expect(isGamePath("/onboarding")).toBe(false);
    for (const path of ["/prehled", "/zapas/1", "/klubovna", "/pohar"]) expect(isGamePath(path)).toBe(true);
  });
});

describe("přihlášený na vstupní stránce", () => {
  it("s klubem jde z pozvánky, registrace i přihlášení do hry", () => {
    for (const path of ["/pozvanka/cizi", "/registrace", "/prihlaseni"]) expect(signedInTarget(path, "muj")).toBe("/prehled");
  });

  it("bez klubu jde dokončit zakládání, z přihlášení se může přepnout na jiný účet", () => {
    expect(signedInTarget("/pozvanka/cizi", null)).toBe("/onboarding");
    expect(signedInTarget("/registrace", null)).toBe("/onboarding");
    expect(signedInTarget("/prihlaseni", null)).toBeNull();
  });

  it("vlastní pozvánka, aktivace účtu a ostatní stránky zůstanou otevřené", () => {
    for (const path of ["/pozvanka/muj", "/registrace/aktivace", "/", "/klub/cizi", "/prehled"]) expect(signedInTarget(path, "muj")).toBeNull();
  });
});
