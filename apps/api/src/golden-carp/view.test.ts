import { describe, expect, it } from "vitest";
import { hallLook } from "./view";

describe("podoba hráče pro záznam z haly", () => {
  const avatar = (over: object) => JSON.stringify({ body: { color: "#f2d6cb" }, hair: { id: "curly", color: "#272421" }, facialHair: { id: "none" }, glasses: { id: "none" }, ...over });

  it("posílá výšku, váhu, stavbu těla, účes, vousy a brýle", () => {
    expect(hallLook({ id: "p", age: 34, avatar: avatar({ facialHair: { id: "goatee6" }, glasses: { id: "glasses1" } }), physical: JSON.stringify({ height: 178, weight: 104, bodyType: "obese" }) }))
      .toEqual({ skin: "#f2d6cb", hair: "#272421", hairStyle: "curly", beard: "goatee6", glasses: true, height: 178, weight: 104, build: "obese", age: 34 });
  });

  it("plešatý má vlasy null a bez vousů a brýlí se nic nevymýšlí", () => {
    const look = hallLook({ id: "p", age: 20, avatar: avatar({ hair: { id: "short-bald", color: "#272421" } }), physical: null });
    expect(look.hair).toBeNull();
    expect(look.beard).toBeUndefined();
    expect(look.glasses).toBe(false);
    expect(look.weight).toBeUndefined();
  });

  it("hráč bez uložené podoby stránku nerozbije", () => {
    const look = hallLook({ id: "p", age: 20, avatar: null, physical: null });
    expect(look.skin).toBeUndefined();
    expect(look.hair).toBeUndefined();
    expect(look.age).toBe(20);
  });
});
