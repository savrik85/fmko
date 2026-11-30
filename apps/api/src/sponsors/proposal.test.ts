/**
 * Validace návrhu (anti-podvrh) a katalog slibů pro klienta.
 */
import { describe, expect, it } from "vitest";
import { NO_LEAGUE_MOVEMENT } from "../league/district-promotion";
import { MONTHS_PER_SEASON } from "./ambition";
import { evaluateRound, requestCost, willingness, type NegotiationContext } from "./negotiation";
import { GOAL_BONUS_KINDS, notOfferableError } from "./promise-kinds";
import { constructionOptions, MAX_PROMISES, promiseCatalog, validateProposal } from "./proposal";

const CTX: NegotiationContext = {
  category: "main", personality: "fan", wishes: ["league_position"], budgetB: 10000, season: 3, leagueTeams: 14,
  expectedPosition: 7, cupTotalRounds: 7, lastAvgAttendance: 200, reputation: 50, licenceLevel: 1,
  sponsorType: "pub", sectorBannerActive: false, sleeveHeldBySponsor: false,
  facilities: [
    { facility: "stands", currentLevel: 1, locked: false, costs: [0, 55000, 170000, 450000] },
    { facility: "roof", currentLevel: 0, locked: true, costs: [0, 30000, 90000, 230000] },
  ],
  equipment: [{ category: "balls", currentLevel: 1, nextLevel: 2, cost: 8000, locked: false }],
  currentTerminationFee: 0, seasonProgressMonths: 0, leagueMovement: NO_LEAGUE_MOVEMENT,
};
/** III. třída v okrese s přeborem: postupuje se. */
const LOWER: NegotiationContext = { ...CTX, leagueMovement: { promotion: true, relegation: false } };
/** Přebor v okrese s III. třídou: sestupuje se. */
const UPPER: NegotiationContext = { ...CTX, leagueMovement: { promotion: false, relegation: true } };

const ok = (raw: unknown) => validateProposal(raw, CTX);
const demands = { monthly: 6000, winBonus: 0, signingBonus: 0, goalBonuses: {}, construction: null, equipment: null, payCurrentFee: false };

describe("validateProposal", () => {
  it("platný návrh projde a parametry se očistí", () => {
    const r = ok({ seasons: 2, promises: [{ kind: "league_position", params: { position: 3, hack: 1 } }], demands });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.proposal.promises[0].params).toEqual({ position: 3 });
  });
  it("délka 1 až 3 sezóny", () => {
    expect(ok({ seasons: 4, promises: [], demands }).ok).toBe(false);
    expect(ok({ seasons: 1.5, promises: [], demands }).ok).toBe(false);
  });
  it("na konci sezóny (zbývá méně než měsíc) smlouva na 1 sezónu neprojde, na 2 ano", () => {
    const end: NegotiationContext = { ...CTX, seasonProgressMonths: MONTHS_PER_SEASON - 0.5 };
    expect(validateProposal({ seasons: 1, promises: [], demands }, end))
      .toEqual({ ok: false, error: "Na konci sezóny jde smlouva podepsat nejméně na 2 sezóny." });
    expect(validateProposal({ seasons: 2, promises: [], demands }, end).ok).toBe(true);
    // Přesně měsíc před koncem ještě jde.
    expect(validateProposal({ seasons: 1, promises: [], demands }, { ...CTX, seasonProgressMonths: MONTHS_PER_SEASON - 1 }).ok).toBe(true);
  });
  it("víc než MAX_PROMISES slibů: hláška řekne limit, ne jen „neplatné“ (Greenwatt 11-30)", () => {
    const nine = Array.from({ length: MAX_PROMISES + 1 }, () => ({ kind: "no_riots", params: {} }));
    expect(ok({ seasons: 2, promises: nine, demands }))
      .toEqual({ ok: false, error: `Najednou jde slíbit nejvýš ${MAX_PROMISES} věcí, jeden slib odeber.` });
    expect(ok({ seasons: 2, promises: "x", demands })).toEqual({ ok: false, error: "Neplatné sliby" });
  });
  it("sezónní slib u smlouvy na 1 sezónu neprojde", () => {
    const r = ok({ seasons: 1, promises: [{ kind: "no_riots", params: {} }], demands });
    expect(r).toEqual({ ok: false, error: "Sezónní sliby platí až od příští sezóny, smlouva musí být aspoň na 2 sezóny" });
  });
  it("stejný druh slibu dvakrát neprojde", () => {
    const r = ok({ seasons: 2, promises: [{ kind: "no_riots", params: {} }, { kind: "no_riots", params: {} }], demands });
    expect(r.ok).toBe(false);
  });
  it("podvržené částky: záporné, necelé, přes strop", () => {
    expect(ok({ seasons: 2, promises: [], demands: { ...demands, monthly: -5 } }).ok).toBe(false);
    expect(ok({ seasons: 2, promises: [], demands: { ...demands, monthly: 100.5 } }).ok).toBe(false);
    expect(ok({ seasons: 2, promises: [], demands: { ...demands, monthly: 30001 } }).ok).toBe(false);
    expect(ok({ seasons: 2, promises: [], demands: { ...demands, signingBonus: 120001 } }).ok).toBe(false);
  });
  it("bonus za splnění jen u slíbeného druhu", () => {
    const r = ok({ seasons: 2, promises: [], demands: { ...demands, goalBonuses: { promotion: 1000 } } });
    expect(r.ok).toBe(false);
  });
  it("zamčená stavba neprojde, odemčená ano", () => {
    expect(ok({ seasons: 2, promises: [], demands: { ...demands, construction: "roof" } }).ok).toBe(false);
    expect(ok({ seasons: 2, promises: [], demands: { ...demands, construction: "stands" } }).ok).toBe(true);
  });
  it("malá měsíční podpora s velkým podpisovým příspěvkem v rámci stropů je platná (pravidlo o měsíční polovině zrušeno); majitel ji vyhodnotí podle ceny vs. ochotu jako jindy", () => {
    const raw = { seasons: 2, promises: [], demands: { ...demands, monthly: 1, signingBonus: 20000 } };
    const r = validateProposal(raw, CTX);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const cost = requestCost(r.proposal, CTX);
    const o = willingness(r.proposal, CTX);
    expect(cost).toBeLessThanOrEqual(o + 1e-6);
    expect(evaluateRound(r.proposal, CTX)).toEqual({ kind: "accept" });
  });
  it("stavbu nejde zaplatit i slíbit", () => {
    const r = ok({
      seasons: 2, promises: [{ kind: "stadium_upgrade", params: { facility: "stands", level: 3 } }],
      demands: { ...demands, construction: "stands" },
    });
    expect(r.ok).toBe(false);
  });
  it("logo na rukávu jen u stadionu, výpovědní pokuta jen když je co platit", () => {
    expect(ok({ seasons: 2, promises: [{ kind: "jersey_logo", params: {} }], demands }).ok).toBe(false);
    expect(ok({ seasons: 2, promises: [], demands: { ...demands, payCurrentFee: true } }).ok).toBe(false);
  });
  it("logo na rukávu nejde slíbit, když ho sponzor stadionu na rukávu už má (prodloužení)", () => {
    const stadiumCtx: NegotiationContext = { ...CTX, category: "stadium", sleeveHeldBySponsor: true };
    const r = validateProposal({ seasons: 2, promises: [{ kind: "jersey_logo", params: {} }], demands }, stadiumCtx);
    expect(r).toEqual({ ok: false, error: "Sponzor logo na rukávu dresu už má, slib by nic nepřidal." });
    // Volný rukáv (jiný nebo žádný sponzor): slib projde jako dřív.
    expect(validateProposal(
      { seasons: 2, promises: [{ kind: "jersey_logo", params: {} }], demands },
      { ...CTX, category: "stadium", sleeveHeldBySponsor: false },
    ).ok).toBe(true);
  });
  it("sponzor stadionu nedává bonus za výhru", () => {
    const r = validateProposal({ seasons: 2, promises: [], demands: { ...demands, winBonus: 500 } }, { ...CTX, category: "stadium" });
    expect(r.ok).toBe(false);
  });
  it("licence nad maximum a pod současnou neprojde", () => {
    expect(ok({ seasons: 2, promises: [{ kind: "coach_licence", params: { level: 5 } }], demands }).ok).toBe(false);
    expect(ok({ seasons: 2, promises: [{ kind: "coach_licence", params: { level: 1 } }], demands }).ok).toBe(false);
  });
  it("poslední (sestupové) místo v tabulce neprojde, bezpečné ano", () => {
    // leagueTeams 14, RELEGATION_SPOTS 2 → nejnižší slíbitelné místo je 12.
    expect(ok({ seasons: 2, promises: [{ kind: "league_position", params: { position: 14 } }], demands }).ok).toBe(false);
    expect(ok({ seasons: 2, promises: [{ kind: "league_position", params: { position: 13 } }], demands }).ok).toBe(false);
    expect(ok({ seasons: 2, promises: [{ kind: "league_position", params: { position: 12 } }], demands }).ok).toBe(true);
  });
  it("reputace jen o 1 vyšší než současná neprojde, o 3 ano", () => {
    // ctx.reputation 50 → nejnižší slíbitelná je 53.
    expect(ok({ seasons: 2, promises: [{ kind: "reputation", params: { reputation: 51 } }], demands }).ok).toBe(false);
    expect(ok({ seasons: 2, promises: [{ kind: "reputation", params: { reputation: 53 } }], demands }).ok).toBe(true);
  });
  it("liga bez postupu a sestupu: postup ani nesestup slíbit nejde", () => {
    for (const kind of ["promotion", "no_relegation"] as const) {
      const r = ok({ seasons: 2, promises: [{ kind, params: {} }], demands });
      expect(r).toEqual({ ok: false, error: notOfferableError(kind) });
    }
    expect(ok({ seasons: 2, promises: [{ kind: "league_position", params: { position: 7 } }], demands }).ok).toBe(true);
  });
  it("III. třída slíbí postup, nesestup ne; přebor slíbí nesestup, postup ne", () => {
    const promise = (kind: "promotion" | "no_relegation") => ({ seasons: 2, promises: [{ kind, params: {} }], demands });
    expect(validateProposal(promise("promotion"), LOWER).ok).toBe(true);
    expect(validateProposal(promise("no_relegation"), LOWER)).toEqual({ ok: false, error: "Z tvé ligy se nesestupuje, nesestup slíbit nejde." });
    expect(validateProposal(promise("no_relegation"), UPPER).ok).toBe(true);
    expect(validateProposal(promise("promotion"), UPPER)).toEqual({ ok: false, error: "Z tvé ligy se nepostupuje, postup slíbit nejde." });
  });
  it("postup a umístění jsou jeden cíl v lize, dohromady neprojdou", () => {
    const r = validateProposal({
      seasons: 2, demands,
      promises: [{ kind: "promotion", params: {} }, { kind: "league_position", params: { position: 3 } }],
    }, LOWER);
    expect(r).toEqual({ ok: false, error: "Umístění, postup a nesestup se navzájem vylučují, vyber jen jeden." });
  });
});

describe("promiseCatalog", () => {
  const cat = promiseCatalog(CTX, 50);
  it("umístění pro všechna slíbitelná místa ligy (bez sestupových), přání má vyšší hodnotu", () => {
    const lp = cat.filter((o) => o.kind === "league_position");
    expect(lp).toHaveLength(12);
    const seventh = lp.find((o) => o.params.position === 7)!;
    expect(seventh.value).toEqual({ low: 1856, high: 2644 });
    expect(seventh.seasonal).toBe(true);
  });
  it("liga bez postupu a sestupu: v katalogu není postup ani nesestup", () => {
    expect(cat.some((o) => o.kind === "promotion" || o.kind === "no_relegation")).toBe(false);
  });
  it("III. třída má v katalogu postup, přebor nesestup", () => {
    const kinds = (ctx: NegotiationContext) => promiseCatalog(ctx, 50).map((o) => o.kind)
      .filter((k) => k === "promotion" || k === "no_relegation");
    expect(kinds(LOWER)).toEqual(["promotion"]);
    expect(kinds(UPPER)).toEqual(["no_relegation"]);
    const promotion = promiseCatalog(LOWER, 50).find((o) => o.kind === "promotion")!;
    expect(promotion.label).toBe("postup, 1. nebo 2. místo");
    expect(promotion.seasonal).toBe(true);
  });
  it("bez loga na rukávu u hlavního sponzora, bez zamčené stavby", () => {
    expect(cat.some((o) => o.kind === "jersey_logo")).toBe(false);
    expect(cat.some((o) => o.kind === "stadium_upgrade" && o.params.facility === "roof")).toBe(false);
    expect(cat.filter((o) => o.kind === "stadium_upgrade").map((o) => o.params.level)).toEqual([2, 3]);
  });
  it("logo na rukávu u sponzora stadionu: v katalogu, dokud ho rukáv nenese", () => {
    expect(promiseCatalog({ ...CTX, category: "stadium", sleeveHeldBySponsor: false }, 50).some((o) => o.kind === "jersey_logo")).toBe(true);
    expect(promiseCatalog({ ...CTX, category: "stadium", sleeveHeldBySponsor: true }, 50).some((o) => o.kind === "jersey_logo")).toBe(false);
  });
  it("stavba zaplacená sponzorem: jen odemčená, o úroveň", () => {
    expect(constructionOptions(CTX)).toEqual([{ key: "stands", label: "Tribuny", level: 2, cost: 170000 }]);
  });
  it("katalog reputace nabízí jen hodnoty aspoň o 3 vyšší", () => {
    const rep = cat.filter((o) => o.kind === "reputation");
    expect(rep.every((o) => (o.params.reputation ?? 0) >= CTX.reputation + 3)).toBe(true);
  });
  it("sliby, které řeší klub (licence, stavba, exkluzivita), mají v katalogu šanci 1,0", () => {
    const clubControlled = cat.filter((o) => o.kind === "coach_licence" || o.kind === "stadium_upgrade" || o.kind === "sector_exclusivity");
    expect(clubControlled.length).toBeGreaterThan(0);
    expect(clubControlled.every((o) => o.chance === 1)).toBe(true);
  });
  it("sezónní šance v katalogu jde podle spojitého vzorce (1,15 − 0,5 × ambice)", () => {
    // Umístění 7 proti očekávanému 7. → ambice 1 → šance 0,65 (dřív 0,5 přes sponsorChance).
    const seventh = cat.find((o) => o.kind === "league_position" && o.params.position === 7)!;
    expect(seventh.chance).toBeCloseTo(0.65, 2);
  });
  it("katalog návštěvy nikdy nespadne pod minimum validátoru, i na zaokrouhlovací hraně", () => {
    // 205 × 0,9 = 184,5 → validátor kulatě na 185. Se starým Math.round na krok 10 by katalog
    // nabídl 180 (pod minimem); Math.ceil zaručí aspoň 190.
    const ctx205: NegotiationContext = { ...CTX, lastAvgAttendance: 205 };
    const min = Math.max(10, Math.round(ctx205.lastAvgAttendance * 0.9));
    const att = promiseCatalog(ctx205, 50).filter((o) => o.kind === "attendance");
    expect(att.length).toBeGreaterThan(0);
    expect(att.every((o) => (o.params.attendance ?? 0) >= min)).toBe(true);
  });
});

describe("bonus za splnění (kolo 5)", () => {
  const base = { ...demands, monthly: 9000 };
  it("u návštěvy, reputace a exkluzivity oboru bonus sjednat nejde", () => {
    const cases = [
      { kind: "attendance", params: { attendance: 220 } },
      { kind: "reputation", params: { reputation: 55 } },
      { kind: "sector_exclusivity", params: {} },
    ];
    for (const c of cases) {
      const r = ok({ seasons: 2, promises: [c], demands: { ...base, goalBonuses: { [c.kind]: 1000 } } });
      expect(r).toEqual({ ok: false, error: "Za tenhle slib bonus za splnění sjednat nejde." });
      // Nulový bonus nevadí (klient může poslat všechny klíče).
      expect(ok({ seasons: 2, promises: [c], demands: { ...base, goalBonuses: { [c.kind]: 0 } } }).ok).toBe(true);
    }
  });
  it("u povolených druhů bonus projde", () => {
    const r = ok({ seasons: 2, promises: [{ kind: "youth", params: { count: 2 } }], demands: { ...base, goalBonuses: { youth: 1000 } } });
    expect(r.ok).toBe(true);
  });
  it("licence +1, měsíčně 1 Kč a velký bonus za splnění: platí, žádný spodní práh na měsíční podporu", () => {
    const promises = [{ kind: "coach_licence", params: { level: 2 } }];
    expect(ok({ seasons: 1, promises, demands: { ...demands, monthly: 1, goalBonuses: { coach_licence: 27900 } } }).ok).toBe(true);
  });
  it("sezónní bonusy (youth + no_riots) i s malou měsíční podporou projdou", () => {
    const promises = [{ kind: "youth", params: { count: 2 } }, { kind: "no_riots", params: {} }];
    const goalBonuses = { youth: 20000, no_riots: 20000 };
    expect(ok({ seasons: 3, promises, demands: { ...demands, monthly: 1, goalBonuses } }).ok).toBe(true);
  });
  it("katalog nabízí bonus jen u povolených druhů", () => {
    const cat = promiseCatalog(CTX, 50);
    expect(cat.every((o) => o.goalBonus === GOAL_BONUS_KINDS.has(o.kind))).toBe(true);
    for (const kind of ["attendance", "reputation", "sector_exclusivity"]) {
      const opts = cat.filter((o) => o.kind === kind);
      expect(opts.length).toBeGreaterThan(0);
      expect(opts.every((o) => !o.goalBonus)).toBe(true);
    }
    expect(cat.filter((o) => o.kind === "coach_licence").every((o) => o.goalBonus)).toBe(true);
  });
});
