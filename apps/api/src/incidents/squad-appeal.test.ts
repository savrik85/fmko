import { beforeEach, describe, expect, it, vi } from "vitest";

// Násobek šance měníme po testech: 0 = nikdo se neozve, 10 = ozve se každý, kdo má aspoň trochu šanci.
const factor = vi.hoisted(() => ({ value: 10 }));
vi.mock("./nastaveni", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./nastaveni")>();
  return { ...actual, get SQUAD_APPEAL_FACTOR() { return factor.value; } };
});
vi.mock("./club-messages", () => ({ sendIncidentPlayerTemplate: vi.fn(async () => undefined), sendIncidentPlayerSms: vi.fn(async () => undefined) }));
vi.mock("../messaging/ai-player-spawn", () => ({ getOrCreatePlayerConversation: vi.fn(async () => "konv-1") }));
vi.mock("./incident-db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./incident-db")>();
  return {
    ...actual,
    nactiHraceKadru: vi.fn(async (_db: unknown, _team: string, id: string) => ({
      ...hrac({ id, jmeno: id === "p" ? "Pepa Průšvih" : "Jan Svědek", disciplina: 90, temperament: 10, vztahKTrenerovi: 90 }),
      krestni: id === "p" ? "Pepa" : "Jan", prijmeni: id === "p" ? "Průšvih" : "Svědek", mzda: 1000, silnychVztahu: 0,
    })),
  };
});

import { sendIncidentPlayerSms, sendIncidentPlayerTemplate } from "./club-messages";
import type { IncidentRadek } from "./incident-db";
import { handleSquadAppeal, squadAppealChance } from "./squad-appeal";
import { FalesnaD1, jakoD1, type Pravidlo } from "./testovaci-d1";
import { hrac, incidentRadek } from "./testovaci-stav";

const TODAY = "2026-12-03T16:00:00.000Z";
const TOILETS_LOSS = JSON.stringify([{ typ: "stadion", zarizeni: "toilets", urovni: 1 }]);
const PARTY = incidentRadek({ id: "inc-1", kind: "oslava_v_kabine", category: "poskozeni", loss: TOILETS_LOSS });
const VANDAL = incidentRadek({
  id: "inc-1", kind: "vandal", category: "poskozeni", culprit_type: "cizi", culprit_player_id: null,
  loss: JSON.stringify([{ typ: "travnik", pred: 80, po: 50 }]),
});

function setup(inc: IncidentRadek, roles: Array<{ player_id: string; role: string; willingness: number }>, dalsi: Pravidlo[] = []) {
  const db = new FalesnaD1([
    ...dalsi,
    { sql: /SELECT t\.game_date, \(SELECT number FROM seasons/, first: { game_date: TODAY, season: 4 } },
    { sql: /SELECT id, kind, loss FROM club_incidents/, all: [{ id: inc.id, kind: inc.kind, loss: inc.loss }] },
    { sql: /FROM club_incidents WHERE id = \? AND team_id = \?/, first: inc },
    { sql: /SELECT player_id, role, willingness FROM club_incident_knowledge/, all: roles },
    { sql: /SELECT nickname, avatar FROM players/, first: { nickname: null, avatar: "{}" } },
  ]);
  return db;
}

const smsKeys = () => vi.mocked(sendIncidentPlayerTemplate).mock.calls.map((c) => c[3]);

beforeEach(() => {
  vi.clearAllMocks();
  factor.value = 10;
});

describe("šance po výzvě v kabině", () => {
  it("je díl šance soukromého výslechu", () => {
    factor.value = 0.5;
    expect(squadAppealChance({ isCulprit: true, confessChance: 60 })).toBe(30);
    expect(squadAppealChance({ isCulprit: false, roles: [{ role: "svedek", willingness: 60 }], trust: 50 })).toBe(30);
    // Hráč s víc rolemi mluví jako ta nejméně ochotná (kamarád kryje).
    expect(squadAppealChance({ isCulprit: false, roles: [{ role: "svedek", willingness: 60 }, { role: "kamarad", willingness: 20 }], trust: 50 })).toBe(0);
  });
});

describe("výzva k přiznání v kabině (Kávoviny 11/2026)", () => {
  it("zpráva bez incidentu nic nespustí", async () => {
    const db = setup(PARTY, [{ player_id: "p", role: "pachatel", willingness: 0 }]);
    expect(await handleSquadAppeal(jakoD1(db), { teamId: "tym-a", text: "Zítra Chlumany rozbijeme!" })).toBeNull();
    expect(db.pocet(/squad_appeal_on/)).toBe(0);
    expect(db.pocet(/asked_on/)).toBe(0);
  });

  it("pachatel se trenérovi soukromě přizná, incident se odhalí a SMS má incident jako téma", async () => {
    const db = setup(PARTY, [{ player_id: "p", role: "pachatel", willingness: 0 }]);
    const r = await handleSquadAppeal(jakoD1(db), { teamId: "tym-a", text: "Kdo rozmlátil ty záchody, ať se okamžitě přizná." });
    expect(r).toEqual({ incidentId: "inc-1", responders: [{ playerId: "p", result: "priznal" }] });
    expect(smsKeys()).toEqual(["sms_kabina_priznani"]);
    expect(db.pocet(/SET culprit_revealed = 1/)).toBe(1);
    // Celá kabina je tázaná, bez filtru na hráče.
    const asked = db.dotazy.find((d) => /SET asked_on/.test(d.sql));
    expect(asked?.sql).not.toContain("player_id = ?");
    expect(db.pocet(/UPDATE conversations SET ai_thread_state/)).toBe(1);
  });

  it("svědek prozradí pachatele jménem", async () => {
    const db = setup(PARTY, [{ player_id: "s", role: "svedek", willingness: 60 }]);
    const r = await handleSquadAppeal(jakoD1(db), { teamId: "tym-a", text: "Kdo rozbil ty sociálky?" });
    expect(r?.responders).toEqual([{ playerId: "s", result: "prozradil" }]);
    expect(smsKeys()).toEqual(["sms_kabina_svedek"]);
    expect(vi.mocked(sendIncidentPlayerTemplate).mock.calls[0][4].values).toMatchObject({ hrac: "Pepa Průšvih" });
    expect(db.pocet(/UPDATE club_incident_clues SET found = 1/)).toBe(1);
  });

  it("svědek cizího pachatele napíše, co viděl, a nikoho nejmenuje", async () => {
    const db = setup(VANDAL, [{ player_id: "s", role: "svedek", willingness: 70 }]);
    await handleSquadAppeal(jakoD1(db), { teamId: "tym-a", text: "Kdo má co dočinění s tím rozrytým trávníkem??" });
    expect(smsKeys()).toEqual(["sms_kabina_svedek_cizi"]);
    expect(vi.mocked(sendIncidentPlayerTemplate).mock.calls[0][4].values).toEqual({ misto: "na hřišti" });
  });

  it("svědek cizího napíše v SMS totéž, co má ve znalosti (stejný obraz jako v chatu)", async () => {
    const fact = "Tu noc jsi šel z hospody kolem areálu a na hřišti jsi slyšel cizí hlasy. Z klubu to nebyl nikdo.";
    const db = setup(VANDAL, [{ player_id: "s", role: "svedek", willingness: 70 }], [
      { sql: /SELECT fact FROM club_incident_knowledge/, first: { fact } },
    ]);
    await handleSquadAppeal(jakoD1(db), { teamId: "tym-a", text: "Kdo má co dočinění s tím rozrytým trávníkem??" });
    expect(smsKeys()).toEqual([]);
    expect(vi.mocked(sendIncidentPlayerSms).mock.calls[0][3]).toContain("slyšel cizí hlasy");
  });

  it("druhá výzva ke stejnému incidentu už nikoho nerozmluví, tázaní se ale zapíšou", async () => {
    const db = setup(PARTY, [{ player_id: "p", role: "pachatel", willingness: 0 }], [{ sql: /SET squad_appeal_on/, changes: 0 }]);
    expect(await handleSquadAppeal(jakoD1(db), { teamId: "tym-a", text: "Ptám se naposledy, kdo rozbil ty záchody?" }))
      .toEqual({ incidentId: "inc-1", responders: [] });
    expect(smsKeys()).toEqual([]);
    expect(db.pocet(/SET asked_on/)).toBe(1);
  });

  it("kdo se neozve, nemá zapsaný výsledek: soukromý výslech mu zůstává", async () => {
    factor.value = 0;
    const db = setup(PARTY, [{ player_id: "p", role: "pachatel", willingness: 0 }, { player_id: "s", role: "svedek", willingness: 60 }]);
    expect((await handleSquadAppeal(jakoD1(db), { teamId: "tym-a", text: "Kdo rozbil ty záchody?" }))?.responders).toEqual([]);
    expect(db.pocet(/SET interrogation = \?/)).toBe(0);
    expect(smsKeys()).toEqual([]);
  });
});
