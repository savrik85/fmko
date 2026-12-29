import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Hlídá věty, které hra losuje hráčům: každý soubor s pooly textů projde větu po větě. Šablony
 * nemají skloňovadlo, takže jméno ani klub nesmí stát za předložkou, a v textech pro hráče nikdy
 * není dlouhá pomlčka.
 */
const FILES = [
  "engine/commentary-templates.ts", "engine/fan-posts.ts", "engine/fan-favourites.ts", "engine/fan-reactions.ts", "engine/fan-groups.ts", "engine/missed-calls.ts",
  "events/absence-texts.ts", "events/youth-excuses.ts", "events/injury-sms.ts", "events/between-rounds-texts.ts",
  "generators/shared-work-excuses.ts", "generators/occupations.ts",
  "season/pub-texts.ts", "season/training-texts.ts", "season/seasonal-event-texts.ts", "season/random-events.ts", "season/weather.ts",
  "community/relation-texts.ts", "transfers/transfer-news-texts.ts", "transfers/offer-rejection-impact.ts", "transfers/player-offer-reaction.ts",
  "transfers/ai-seller-texts.ts", "transfers/player-agency.ts", "transfers/unrest.ts",
  "incidents/texty.ts", "incidents/amends.ts", "incidents/punishment-reaction.ts",
  "messaging/system-notices.ts", "messaging/promise-texts.ts", "messaging/coach-commitments.ts", "messaging/coach-rewards.ts", "messaging/squad-talk.ts",
  "multiplayer/left-out.ts", "multiplayer/wants-first-team.ts", "fines/reaction.ts", "fines/squad.ts", "fines/captain.ts",
  "news/interview-invites.ts", "news/manager-arrival-texts.ts", "news/match-line-texts.ts", "news/journalists.ts", "news/post-match-questions.ts",
  "sponsors/owner-sms-texts.ts", "sponsors/negotiation-texts.ts", "sponsors/request-texts.ts", "sponsors/job-texts.ts", "sponsors/invitations.ts", "staff/staff-generator.ts", "staff/team-manager-texts.ts", "staff/u21-coach-texts.ts",
  "events/player-offers.ts", "transfers/virtual-teams.ts", "transfers/demands.ts", "transfers/unrest-reasons.ts", "transfers/courting.ts",
  "season/body-drift.ts", "season/celebrity-spawn.ts", "messaging/message-generator.ts", "weddings/wedding.ts", "villages/council.ts",
  "routes/matches.ts", "news/ultras-report.ts",
];

interface Pool { where: string; texts: string[] }

/** Věta: řetězec nebo šablona s mezerou a českým slovem, ne SQL ani regulární výraz. */
function sentence(node: ts.Node): string | null {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((s) => `\${${s.expression.getText()}}${s.literal.text}`).join("");
  if (ts.isArrowFunction(node) && !ts.isBlock(node.body)) return sentence(node.body);
  if (ts.isObjectLiteralExpression(node)) {
    const props = node.properties.filter(ts.isPropertyAssignment);
    const text = ["smsText", "text", "description", "body"].map((key) => props.find((p) => p.name.getText() === key)).find(Boolean);
    return text ? sentence(text.initializer) : null;
  }
  return null;
}

function poolsOf(file: string): Pool[] {
  const path = join(__dirname, "../..", file);
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const pools: Pool[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isArrayLiteralExpression(node)) {
      const texts = node.elements.map(sentence).filter((t): t is string => t !== null && /\s/.test(t.trim()));
      if (texts.length > 1) pools.push({ where: `${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`, texts });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return pools;
}

const POOLS = FILES.flatMap(poolsOf);
/** Pokyny pro model, dotazy a vzory: hráč je nevidí. */
const NOT_FOR_PLAYERS = /SELECT |UPDATE |INSERT |Vrať POUZE|kind: |\\b|^- "|Jsi (?:trenér|kapitán|redaktor|zapisovatel)/;
const all = POOLS.flatMap((p) => p.texts.filter((t) => !NOT_FOR_PLAYERS.test(t)).map((text) => ({ where: p.where, text })));

const offenders = (test: (text: string) => boolean) => all.filter((x) => test(x.text)).map((x) => `${x.where} ${x.text}`);

/** Značka, za kterou se dosadí jméno člověka nebo klubu v 1. pádě. */
const NAME = "(?:\\{(?:hrac|svedek|rival|zlodej|player|team|opp|opponent|klub|club|clubs|firm|vudce|skupina|jmeno|name|a|b)\\}|\\$\\{(?:o|who|fullName|c\\.opponentName|m\\.(?:team|opponent)|n\\.(?:my|their)(?:Name|Manager)|a\\.(?:team|manager))\\})";

describe("texty pro hráče", () => {
  it("test opravdu čte pooly ze všech souborů", () => {
    for (const file of FILES) expect(POOLS.some((p) => p.where.startsWith(`${file}:`)), file).toBe(true);
    expect(all.length).toBeGreaterThan(4000);
  });

  it("nikde není dlouhá pomlčka", () => {
    expect(offenders((t) => /[–—]/.test(t))).toEqual([]);
  });

  // „se“ chybí schválně: „Ozval se {team}“ je zvratné sloveso, ne předložka.
  it("jméno ani klub nestojí za předložkou, šablona ho neskloňuje", () => {
    const re = new RegExp(`(?<![\\p{L}])(?:s|z|ze|od|do|na|pro|proti|u|k|ke|ku|v|ve|před|za|nad|pod|přes|o|po|bez|kvůli|podle|mezi)\\s+${NAME}`, "iu");
    expect(offenders((t) => re.test(t))).toEqual([]);
  });

  it("české uvozovky se zavírají správně", () => {
    expect(offenders((t) => /„[^“]*"/.test(t))).toEqual([]);
  });

  it("v jednom poolu není stejná věta dvakrát", () => {
    const twice = POOLS.flatMap((p) => p.texts.filter((t, i) => p.texts.indexOf(t) !== i).map((t) => `${p.where} ${t}`));
    expect(twice).toEqual([]);
  });

  it("věta nemá dvojité mezery ani mezeru před tečkou", () => {
    expect(offenders((t) => /\S {2,}\S/.test(t) || / [.,!?](?!\.)/.test(t.replace(/\{\w+\}|\$\{[^}]*\}/g, "X")))).toEqual([]);
  });
});
