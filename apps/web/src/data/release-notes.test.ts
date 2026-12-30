import { describe, expect, it } from "vitest";
import { INTERNAL_LINK_RE, RELEASE_NOTES } from "./release-notes";

describe("Co je nového: odkazy v textu", () => {
  it("každý odkaz se vykreslí jako odkaz, závorky s adresou nikde nezůstanou", () => {
    const raw = RELEASE_NOTES.flatMap((n) => n.items).filter((i) => i.replace(INTERNAL_LINK_RE, "$1").includes("]("));
    expect(raw).toEqual([]);
  });

  it("umí i adresu s otevřenou záložkou, cizí web za odkaz nebere", () => {
    const hrefs = (text: string) => [...text.matchAll(INTERNAL_LINK_RE)].map((m) => m[2]);
    expect(hrefs("Doplatit jde v [Závazcích](/prestupy?tab=squad&tym=zavazky).")).toEqual(["/prestupy?tab=squad&tym=zavazky"]);
    expect(hrefs("[Pokuty](/pokuty) a [U21](/u21)")).toEqual(["/pokuty", "/u21"]);
    expect(hrefs("[web](https://example.com/a?b=c) [jinam](//example.com)")).toEqual([]);
  });
});
