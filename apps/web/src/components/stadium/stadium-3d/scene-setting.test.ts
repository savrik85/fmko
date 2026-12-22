import { describe, expect, it } from "vitest";
import { matchSceneProps, seasonForDate, stadiumSceneProps, sunAltitude, timeOfDayAt, toSettlement } from "./scene-setting";

const at = (iso: string) => new Date(iso);

describe("roční období scény", () => {
  it("mění se podle toho, jak vypadá krajina", () => {
    expect(seasonForDate(at("2026-01-10T12:00:00Z"))).toBe("winter");
    expect(seasonForDate(at("2026-03-15T12:00:00Z"))).toBe("winter");
    expect(seasonForDate(at("2026-03-16T12:00:00Z"))).toBe("spring");
    expect(seasonForDate(at("2026-06-01T12:00:00Z"))).toBe("summer");
    expect(seasonForDate(at("2026-09-16T12:00:00Z"))).toBe("autumn");
    expect(seasonForDate(at("2026-11-16T12:00:00Z"))).toBe("winter");
    expect(seasonForDate(at("2026-12-31T23:00:00Z"))).toBe("winter");
  });
});

describe("denní světlo podle výšky slunce", () => {
  it("poledne o slunovratech odpovídá zeměpisné šířce", () => {
    expect(sunAltitude(at("2026-06-21T11:04:00Z"))).toBeCloseTo(64.4, 0);
    expect(sunAltitude(at("2026-12-21T11:04:00Z"))).toBeCloseTo(17.5, 0);
  });

  it("ligový zápas v 18:00: v červnu za světla, v září za soumraku, v prosinci potmě", () => {
    expect(timeOfDayAt(at("2026-06-15T16:00:00Z"), 2)).toBe("day");
    expect(timeOfDayAt(at("2026-09-28T16:30:00Z"), 2)).toBe("sunset");
    expect(timeOfDayAt(at("2026-12-08T17:00:00Z"), 2)).toBe("night");
  });

  it("klub bez osvětlení zůstane v noci za soumraku", () => {
    expect(timeOfDayAt(at("2026-12-08T17:00:00Z"), 0)).toBe("sunset");
    expect(timeOfDayAt(at("2026-12-08T11:00:00Z"), 0)).toBe("day");
  });
});

describe("zasazení scény", () => {
  it("prohlídka stadionu je vždycky ve dne, i v noci a bez osvětlení", () => {
    for (const lighting of [0, 3]) {
      expect(stadiumSceneProps({ gameDate: "2026-12-22", facilities: { lighting } }, at("2026-12-22T01:00:00Z"))).toMatchObject({ season: "winter", initialTimeOfDay: "day" });
    }
    expect(stadiumSceneProps({}, at("2026-12-22T21:00:00Z")).initialTimeOfDay).toBe("day");
  });

  it("stadion bere roční období ze hry", () => {
    const scene = stadiumSceneProps(
      { gameDate: "2026-07-05", currentWeather: "sunny", currentTemperature: 24, facilities: { lighting: 3 }, settlement: { size: "town", population: 4000 } },
      at("2026-12-22T11:00:00Z"),
    );
    expect(scene).toEqual({ season: "summer", initialTimeOfDay: "day", frost: false, settlement: { size: "town", population: 4000 }, lastMatch: null });
  });

  it("jinovatka je jen v mrazu bez sněhu a deště", () => {
    const kickoffAt = "2026-12-08T17:00:00.000Z";
    expect(matchSceneProps({ kickoffAt, weather: "cloudy", temperature: -2 }, 1).frost).toBe(true);
    expect(matchSceneProps({ kickoffAt, weather: "snow", temperature: -2 }, 1).frost).toBe(false);
    expect(matchSceneProps({ kickoffAt, weather: "cloudy", temperature: 3 }, 1).frost).toBe(false);
    expect(matchSceneProps({ kickoffAt, weather: "cloudy", temperature: null }, 1).frost).toBe(false);
  });

  it("rozumí i času bez značky pásma", () => {
    expect(matchSceneProps({ kickoffAt: "2026-08-01 16:02:16" }, 1)).toMatchObject({ season: "summer", initialTimeOfDay: "day" });
  });

  it("neznámá obec je vesnice", () => {
    expect(toSettlement(null).size).toBe("village");
    expect(toSettlement({ size: "megapolis", population: 1 }).size).toBe("village");
  });
});
