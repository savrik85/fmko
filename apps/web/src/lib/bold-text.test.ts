import { describe, expect, it } from "vitest";
import { splitBold } from "./bold-text";

describe("tučné části v článku", () => {
  it("hvězdičky zmizí a text mezi nimi je tučný", () => {
    expect(splitBold("Nejvíc lidí přišlo na **Viktoria Netolice**, celkem **150 diváků**.")).toEqual([
      { text: "Nejvíc lidí přišlo na ", bold: false },
      { text: "Viktoria Netolice", bold: true },
      { text: ", celkem ", bold: false },
      { text: "150 diváků", bold: true },
      { text: ".", bold: false },
    ]);
  });

  it("text bez hvězdiček zůstane vcelku a osamocené hvězdičky se neztratí", () => {
    expect(splitBold("Hrálo se v dešti.")).toEqual([{ text: "Hrálo se v dešti.", bold: false }]);
    expect(splitBold("Výsledek ** nikdo nečekal")).toEqual([{ text: "Výsledek ** nikdo nečekal", bold: false }]);
  });
});
