import { describe, expect, it } from "vitest";
import type { ChatReactionGroup } from "@okresni-masina/shared";
import { ownReaction, sameReactions, withOwnReaction } from "./chat-reactions";

const team = (id: string) => ({ id, name: `Klub ${id}`, managerName: null });
const group = (emoji: ChatReactionGroup["emoji"], ...ids: string[]): ChatReactionGroup => ({ emoji, teams: ids.map(team) });
const shape = (groups: ChatReactionGroup[]) => groups.map((g) => [g.emoji, g.teams.map((t) => t.id)]);

describe("reakce na zprávu v chatu", () => {
  it("první reakce založí smajlíka, další se k němu přidá", () => {
    expect(shape(withOwnReaction([], "me", "👍"))).toEqual([["👍", ["me"]]]);
    expect(shape(withOwnReaction([group("👍", "a")], "me", "👍"))).toEqual([["👍", ["a", "me"]]]);
  });

  it("změna přesune klub k novému smajlíkovi a prázdný smajlík zmizí", () => {
    expect(shape(withOwnReaction([group("👍", "me"), group("😂", "a")], "me", "😂"))).toEqual([["😂", ["a", "me"]]]);
  });

  it("zrušení vezme jen vlastní reakci", () => {
    expect(shape(withOwnReaction([group("👍", "a", "me")], "me", null))).toEqual([["👍", ["a"]]]);
    expect(withOwnReaction([group("👍", "me")], "me", null)).toEqual([]);
  });

  it("původní seznam nemění, jde se k němu vrátit po chybě", () => {
    const before = [group("👍", "a", "me")];
    withOwnReaction(before, "me", "😂");
    expect(shape(before)).toEqual([["👍", ["a", "me"]]]);
  });

  it("vlastní reakce se najde, cizí ne", () => {
    expect(ownReaction([group("👍", "a"), group("😢", "me")], "me")).toBe("😢");
    expect(ownReaction([group("👍", "a")], "me")).toBeNull();
    expect(ownReaction(undefined, "me")).toBeNull();
  });

  it("pozná změnu smajlíka i výměnu klubů při stejném počtu", () => {
    expect(sameReactions([group("👍", "a")], [group("👍", "a")])).toBe(true);
    expect(sameReactions(undefined, [])).toBe(true);
    expect(sameReactions([group("👍", "a")], [group("👍", "b")])).toBe(false);
    expect(sameReactions([group("👍", "a")], [group("😂", "a")])).toBe(false);
    expect(sameReactions([group("👍", "a")], [])).toBe(false);
  });
});
