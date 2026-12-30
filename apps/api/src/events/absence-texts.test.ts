import { describe, expect, it } from "vitest";
import * as texts from "./absence-texts";
import type { ExcuseText } from "./absence-texts";
import { YOUTH_EXCUSES } from "./youth-excuses";
import { OCCUPATIONS } from "../generators/occupations";
import { sharedWorkExcuses } from "../generators/shared-work-excuses";
import { generateAbsences, type PlayerForAbsence } from "./absence";
import { createRng } from "../generators/rng";

const pools = Object.entries(texts).filter((entry): entry is [string, readonly ExcuseText[]] => typeof entry[1][0] === "object");
const excuses = pools.flatMap(([pool, list]) => list.map((e) => ({ pool, ...e })));
const work = OCCUPATIONS.flatMap((o) => [...o.excuses, ...sharedWorkExcuses(o.id)].map((e) => ({ pool: o.name, text: e.text })));
const all = [...excuses, ...YOUTH_EXCUSES.map((e) => ({ pool: "youth", ...e })), ...work];

/** Místní jména a okres, ke kterému patří. */
const LOCAL_NAMES: Record<string, RegExp> = {
  Prachatice: /Prachatic|Vimper|Netolic|Husin|Čkyn|Spůl|Volar|Boubín|Kvild|Zadov|Stachách|Lhenic|Libín|Lenor|Strážn/i,
  "České Budějovice": /Budějc|Hlubok|Samson|Trhov|Boršov|Budvar/,
  Strakonice: /Strakonic|Blatn(?:á|ý|é)(?! )|Volyn|Vodňan|Katovic|Radomyšl|Podsrp/,
  Děčín: /Děčín|Hřensk|Rumburk|Jedlov|Varnsdorf|Tolštejn|Pastýřsk|Pravčick|Šluknov|soutěsk|Sebnitz|podstávk/,
  Příbram: /Příbram|Svat(?:á|ou|é) Ho|Litavk|Rožmitál|Dobříš|Prčic|Orlík|Kocáb|Monín|do Brd|Podlesí|důlní vláček/,
  Praha: /Žižkov|Smíchov|Vinohrad|Karlín|Lítačk|metra? |Hradě|Letný|Petřín|Václavák/,
};

describe("texty omluvenek", () => {
  it("bez dlouhých pomlček a bez urážek", () => {
    for (const { pool, text } of all) {
      expect(text, pool).not.toMatch(/[—–]/);
      expect(text, pool).not.toMatch(/cik[áa]n|\bbuz(?:na|erant)|negr|kokot|posral/i);
    }
  });

  it("nejmenuje den zápasu a den předem nepíše „dneska“", () => {
    for (const { pool, text } of all) expect(text, pool).not.toMatch(/v neděli|v sobotu|v pondělí/);
    for (const e of excuses.filter((x) => x.timing === "day_before")) expect(e.text).not.toMatch(/\bdnes/i);
    for (const e of excuses.filter((x) => x.timing === "match_day")) expect(e.text).not.toMatch(/\bzítra\b/i);
    for (const { pool, text } of work) expect(text, pool).not.toMatch(/\bdnes/i);
  });

  it("místní názvy jen ve svém okrese", () => {
    for (const [district, names] of Object.entries(LOCAL_NAMES)) {
      for (const e of excuses) if (names.test(e.text)) expect(e.district, e.text).toBe(district);
    }
  });

  it("žádná výmluva není dvakrát", () => {
    const list = excuses.map((e) => e.text);
    expect(list.filter((t, i) => list.indexOf(t) !== i)).toEqual([]);
  });

  it("v zimě žádné houby, borůvky ani koupaliště, v létě žádný led", () => {
    const squad: PlayerForAbsence[] = Array.from({ length: 40 }, (_, i) => ({
      firstName: "Jan", lastName: `Hráč${i}`, age: 17 + i, occupation: "Zedník", discipline: 5, patriotism: 30, alcohol: 60,
      temper: 40, morale: 30, stamina: 50, injuryProneness: 50, commuteKm: 12,
    }));
    const collect = (temperature: number) => {
      const out = new Set<string>();
      for (const district of ["Prachatice", "České Budějovice", "Strakonice", "Praha"])
        for (let seed = 0; seed < 150; seed++)
          for (const timing of ["day_before", "match_day"] as const)
            for (const a of generateAbsences(createRng(seed), squad, { timing, district, weather: "cloudy", temperature })) out.add(a.smsText);
      return [...out];
    };
    const [winter, summer] = [collect(-1), collect(24)];
    expect(winter.filter((t) => /houby|borůvk|kukuřic|moštov|včel|třešn|sršň|kombajn a|vedru/i.test(t))).toEqual([]);
    expect(summer.filter((t) => /zamrzla|na ledě|masopust|minus dvacet|svařák/i.test(t))).toEqual([]);
    expect(winter.length).toBeGreaterThan(400);
  });
});
