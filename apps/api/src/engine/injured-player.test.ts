import { describe, expect, it } from "vitest";
import { simulateMatch } from "./simulation";
import { createRng } from "../generators/rng";
import { createPlayer, createTeam } from "./test-helpers/lineup";
import type { MatchEvent, MatchResult, TeamSetup } from "./types";

/**
 * Zraněný hráč na hřišti nezůstane, ani když už není kým střídat.
 *
 * Engine dřív střídal zraněného jen s volným střídáním a s někým na lavičce. Jinak hráč
 * hrál dál a mohl se zranit znovu: 11. 12. na produ U21 Greenwattu spotřebovala všech pět
 * střídání na zraněné a Študlar pak dostal v 74. minutě křeče a v 75. si zranil koleno.
 */

// Sníh, rozbité hřiště a tvrdá hra na obou stranách: zranění padají často,
// takže v části zápasů dojdou střídání i lavička.
function play(home: TeamSetup, away: TeamSetup, seed: number): MatchResult {
  home.hardness = "hard";
  away.hardness = "hard";
  return simulateMatch(createRng(seed), { home, away, weather: "snow", pitchCondition: 0, isHomeAdvantage: false });
}

/** Domácí mají plnou lavičku jako Greenwatt U21 (7 náhradníků), takže jim dojde pět střídání. */
function teamWithFullBench(): TeamSetup {
  const team = createTeam(1, "Domácí");
  team.subs.push(createPlayer(115, "DEF"), createPlayer(116, "MID"), createPlayer(117, "FWD"), createPlayer(118, "GK"));
  return team;
}

const substitutedAt = (r: MatchResult, injury: MatchEvent) =>
  r.events.some((e) => e.type === "substitution" && e.minute === injury.minute && e.teamId === injury.teamId
    && e.description.endsWith(`za ${injury.playerName}`));

describe("zraněný hráč, za kterého už nejde střídat", () => {
  it("odejde ze hřiště, tým dohraje v oslabení a hráč se v zápase podruhé nezraní", () => {
    let benchUsedUp = 0;
    let noBench = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const away = createTeam(2, "Hosté");
      away.subs = []; // hosté nemají lavičku: každý jejich zraněný musí ven bez náhrady
      const r = play(teamWithFullBench(), away, seed);

      const injuries = r.events.filter((e) => e.type === "injury");
      const injured = injuries.map((e) => e.playerId);
      expect(new Set(injured).size, `zápas ${seed}: některý hráč se zranil dvakrát`).toBe(injured.length);

      for (const injury of injuries) {
        const where = `zápas ${seed}, ${injury.minute}. minuta, ${injury.playerName}`;
        const finalLineup = injury.teamId === 1 ? r.homeLineup : r.awayLineup;
        expect(finalLineup.some((p) => p.id === injury.playerId), `${where}: dohrál zápas`).toBe(false);
        expect(r.playerMinutes[injury.playerId]?.left, `${where}: minuty neskončily zraněním`).toBe(injury.minute);
        if (substitutedAt(r, injury)) continue;
        expect(r.events.some((e) => e.minute === injury.minute && e.playerId === injury.playerId && e.detail === "injury_off"),
          `${where}: chybí zpráva, že tým dohraje v oslabení`).toBe(true);
        if (injury.teamId === 1) benchUsedUp++; else noBench++;
      }

      // Hosté bez lavičky dohrají o každého zraněného a vyloučeného méně.
      const awayOut = r.events.filter((e) => e.teamId === 2 && (e.type === "injury" || (e.type === "card" && e.detail === "red"))).length;
      expect(r.awayLineup.length, `zápas ${seed}: hostů na hřišti na konci`).toBe(11 - awayOut);
    }
    // Oba případy opravdu nastaly: domácím došlo pět střídání, hosté neměli koho poslat.
    expect(benchUsedUp).toBeGreaterThan(0);
    expect(noBench).toBeGreaterThan(0);
  });

  // Na produ hraje bez jediného náhradníka zhruba každý čtrnáctý tým (66 z 900 za tři týdny
  // do 11. 12.) a nejhorší trávník má stav 5. Bez spodní hranice tým v sněhu a blátě klesal
  // ke dvěma hráčům a při prázdné straně simulace spadla (gkValue), takže by spadlo celé kolo.
  it("kvůli zraněním neklesne tým pod sedm hráčů a simulace nespadne", () => {
    let stoppedAtSeven = 0;
    for (let seed = 1; seed <= 600; seed++) {
      const home = createTeam(1, "Domácí");
      const away = createTeam(2, "Hosté");
      home.subs = [];
      away.subs = [];
      let r: MatchResult;
      try {
        r = play(home, away, seed);
      } catch (e) {
        throw new Error(`zápas ${seed} spadl: ${(e as Error).message}`);
      }

      // Přehrát odchody: červená ubere hráče vždy, zraněný bez náhrady jen dokud jich zbývá víc než sedm.
      const onPitch: Record<number, number> = { 1: 11, 2: 11 };
      for (const e of r.events) {
        if (e.type === "card" && e.detail === "red") onPitch[e.teamId]--;
        if (e.detail === "injury_off") {
          expect(onPitch[e.teamId], `zápas ${seed}, ${e.minute}. minuta: zraněný odešel, když jich bylo jen ${onPitch[e.teamId]}`).toBeGreaterThan(7);
          onPitch[e.teamId]--;
        }
      }
      expect(r.homeLineup.length, `zápas ${seed}: domácích na konci`).toBe(onPitch[1]);
      expect(r.awayLineup.length, `zápas ${seed}: hostů na konci`).toBe(onPitch[2]);
      if (onPitch[1] === 7 || onPitch[2] === 7) stoppedAtSeven++;
    }
    // Hranice se opravdu uplatnila, jinak by test nic neověřil.
    expect(stoppedAtSeven).toBeGreaterThan(0);
  });
});
