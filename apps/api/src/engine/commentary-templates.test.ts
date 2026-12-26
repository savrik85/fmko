import { describe, it, expect } from "vitest";
import { COMMENTARY, CROWD_REACTIONS, DISTRICT_COMMENTARY, DISTRICT_CROWD_REACTIONS } from "./commentary-templates";

/** Jména ani názvy klubů se neskloňují, proto smí stát jen v 1. pádě jako podmět. */

const templates = [
  ...Object.entries(COMMENTARY).flatMap(([key, lines]) => lines.map((text) => ({ key, text }))),
  ...Object.entries(DISTRICT_COMMENTARY).flatMap(([district, pools]) =>
    Object.entries(pools).flatMap(([key, lines]) => (lines ?? []).map((text) => ({ key: `${district}/${key}`, text })))),
];
const all = [...templates, ...[CROWD_REACTIONS, ...Object.values(DISTRICT_CROWD_REACTIONS)].flat().map((text) => ({ key: "crowd", text }))];

const NAME = "\\{(?:player|team|winner|loser)\\}";
/** Předložka nebo slovo, které si říká o jiný pád, těsně před jménem. */
const CASE_BEFORE_NAME = new RegExp(`(?:^|[\\s„(])(?:pro|od|po|u|na|za|k|ke|s|se|z|ze|do|proti|mezi|před|nad|bez|kolem|podle|faul|střela|rána|hlavička|zákrok|zranění|chyba|sólo|karta|žlutá|červená) ${NAME}`, "iu");

describe("věty komentáře", () => {
  it("jméno je vždycky v prvním pádě", () => {
    for (const { key, text } of templates) expect(CASE_BEFORE_NAME.test(text), `${key}: ${text}`).toBe(false);
    for (const { key, text } of templates) expect(text, key).not.toMatch(new RegExp(`${NAME}\\p{L}`, "u"));
  });

  it("klub nemá za sebou sloveso v minulém čase (rod klubu neznáme)", () => {
    for (const { key, text } of templates) expect(text, key).not.toMatch(/\{(?:team|winner|loser)\} (?:si |se |to |už )?\p{L}+(?:al|il|el|ul|yl|la|lo|li)(?=[\s.,!?])/u);
  });

  it("bez dlouhých pomlček a neznámých značek", () => {
    for (const { key, text } of all) {
      expect(text, key).not.toMatch(/[—–]/);
      for (const [, placeholder] of text.matchAll(/\{(\w+)\}/g)) expect(["player", "team", "score", "winner", "loser", "order", "crowd"], text).toContain(placeholder);
      expect(text, key).toMatch(/[.!?“]$|\}$/);
    }
  });

  it("žádná věta není dvakrát", () => {
    const texts = all.filter(({ key }) => !key.includes("/")).map(({ text }) => text);
    expect(texts.filter((t, i) => texts.indexOf(t) !== i)).toEqual([]);
  });

  it("nejčastější situace mají věty aspoň na tři kola", () => {
    expect(COMMENTARY.possession.length).toBeGreaterThanOrEqual(75);
    expect(COMMENTARY.corner.length).toBeGreaterThanOrEqual(36);
    expect(COMMENTARY.foul.length).toBeGreaterThanOrEqual(36);
  });
});
