import { describe, expect, it } from "vitest";
import { landingQuestions } from "../components/landing/fields/landing-content";
import { gameJsonLd, publicPageMetadata, serializeJsonLd } from "./seo";
import { sitemapEntries } from "./site-index";

const openDistrict = (name: string) => ({ name, managers: 1, founderFree: false, full: false, closed: false });

describe("metadata veřejných stránek", () => {
  it("má kanonickou adresu, název webu i popis ve všech náhledech", () => {
    const meta = publicPageMetadata({ title: "T", description: "D", path: "/registrace" });
    expect(meta.alternates?.canonical).toBe("/registrace");
    expect(meta.openGraph).toMatchObject({ title: "T", description: "D", url: "/registrace", siteName: "Prales" });
    expect(meta.twitter).toMatchObject({ title: "T", description: "D" });
  });
});

describe("strukturovaná data", () => {
  it("text se značkou </script> neukončí blok a po načtení je stejný", () => {
    const value = { name: "</script><script>alert(1)</script> & spol." };
    const text = serializeJsonLd(value);
    expect(text).not.toContain("<");
    expect(text).not.toContain("&");
    expect(JSON.parse(text)).toEqual(value);
  });
  it("otázky v datech odpovídají otázkám na stránce a hodnocení se nevymýšlí", () => {
    const questions = landingQuestions([openDistrict("Prachatice")]);
    const data = gameJsonLd("popis", questions);
    const faq = data["@graph"].find((g) => g["@type"] === "FAQPage") as { mainEntity: Array<{ name: string; acceptedAnswer: { text: string } }> };
    expect(faq.mainEntity.map((q) => [q.name, q.acceptedAnswer.text])).toEqual(questions.map((q) => [...q]));
    expect(JSON.stringify(data)).not.toMatch(/aggregateRating|review/i);
  });
});

describe("otázka na okresy", () => {
  const answer = (names: string[]) => landingQuestions(names.map(openDistrict)).find(([q]) => q.includes("okresech"))?.[1] ?? "";
  it("vyjmenuje otevřené okresy podle české abecedy (ch až po h)", () => {
    expect(answer(["Praha", "České Budějovice", "Prachatice"])).toContain("České Budějovice, Praha a Prachatice.");
  });
  it("bez dat neuvádí žádný výčet", () => {
    expect(answer([])).not.toContain("Otevřené okresy");
  });
});

describe("mapa webu", () => {
  it("na produkci obsahuje weby klubů a okresy, na testu nic", () => {
    expect(sitemapEntries("https://prales.fun", [], ["ceske-budejovice"]).map((e) => e.url)).toContain("https://prales.fun/okres/ceske-budejovice");
    expect(sitemapEntries("https://prales.fun", ["fk-vimperk"]).map((e) => e.url)).toContain("https://prales.fun/klub/fk-vimperk");
    expect(sitemapEntries("https://test.prales.fun", ["fk-vimperk"])).toEqual([]);
  });
});
