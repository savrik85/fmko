/**
 * Týdenní správa AI klubu: čisté funkce bez databáze (rozhodnutí, kontrola, plán akcí).
 *
 * Model nebo náhradní pravidlo vybírá z nabídky (trénink, vstupné, trávník, stavby,
 * vybavení, zaměstnanci, akademie, bannery, přesuny s U21, občerstvení). Kód hlídá rozpočet:
 * placené akce se berou jen do výše peněz nad rezervou, kterou si trenér drží podle šetrnosti.
 *
 * Přestupní kurz na týden (kupovat / držet / prodávat, posty k posílení, koho nabídnout)
 * volí taky model, ale nic se podle něj hned neprovede: řídí se jím denní práce na trhu
 * (`transfer-market.ts`). Ceny dál počítá jen kód (spec 3.7).
 *
 * Bufet (provoz, kvalita, cena a sklad u každého produktu) má vlastní meze a kontrolu
 * v `concession-decision.ts`; sklad se platí z peněz nad rezervou spolu s ostatními nákupy.
 */

import {
  concessionPurchases, concessionSchema, concessionSettingActions, concessionTopUpPlan, fallbackConcessions,
  fixedConcessions, hasConcessionChoice, renderConcessionPrompt, validateConcessions,
  type ConcessionAction, type ConcessionContext, type ConcessionDecision, type ConcessionTopUpPlan,
} from "./concession-decision";
import type { AiCoachProfile } from "./profile";
import { promptName } from "./prompt-text";

export const TRAINING_FOCUS = ["conditioning", "technique", "tactics", "match_practice", "mixed"] as const;
export type TrainingFocus = typeof TRAINING_FOCUS[number];
export const TRAINING_INTENSITY = ["light", "normal", "hard"] as const;
export type TrainingIntensityChoice = typeof TRAINING_INTENSITY[number];
export const TRAINING_APPROACH = ["strict", "balanced", "relaxed"] as const;
export type TrainingApproachChoice = typeof TRAINING_APPROACH[number];
export const TICKET_CHOICES = ["keep", "lower", "raise"] as const;
export type TicketChoice = typeof TICKET_CHOICES[number];
export const PITCH_MAINTENANCE_CHOICES = ["none", "basic", "thorough", "renovation"] as const;
export type PitchMaintenanceChoice = typeof PITCH_MAINTENANCE_CHOICES[number];
export const PITCH_CARE_CHOICES = ["keep", "auto", "manual", "off"] as const;
export type PitchCareChoice = typeof PITCH_CARE_CHOICES[number];
export const ACADEMY_CHOICES = ["keep", "none", "volunteer", "parent", "staff"] as const;
export type AcademyChoice = typeof ACADEMY_CHOICES[number];
/** Úroveň běžící akademie: nechat, nebo skromná / běžná / ambiciózní (academy/rules.ts). */
export const ACADEMY_LEVEL_CHOICES = ["keep", "modest", "standard", "ambitious"] as const;
export type AcademyLevelChoice = typeof ACADEMY_LEVEL_CHOICES[number];
/** S kolika lákanými žáky najednou model nejvýš pracuje. */
const MAX_ACADEMY_DEFEND = 8;
/** Vyšší úroveň akademie musí být z čeho platit: příplatek na tolik týdnů musí zůstat nad rezervou. */
const ACADEMY_LEVEL_WEEKS = 6;
export const TRANSFER_STANCES = ["buy", "hold", "sell"] as const;
export type TransferStance = typeof TRANSFER_STANCES[number];
export const TRANSFER_POSITIONS = ["GK", "DEF", "MID", "FWD"] as const;
export type TransferPosition = typeof TRANSFER_POSITIONS[number];
/** Jak doplnit kádr pod cílovou velikostí: nijak, volnými hráči, nákupem, nebo obojím. */
export const SQUAD_FILL_CHOICES = ["none", "free_agents", "market", "both"] as const;
export type SquadFillChoice = typeof SQUAD_FILL_CHOICES[number];
const MAX_TRANSFER_FOCUS = 2;
const MAX_TRANSFER_SELL = 3;
/** Od jaké potřeby postu kupuje náhradní pravidlo (stejně jako trh bez kurzu). */
const FALLBACK_BUY_NEED = 0.3;

export const PITCH_MAINTENANCE_COST: Record<Exclude<PitchMaintenanceChoice, "none">, { cost: number; improvement: number }> = {
  basic: { cost: 1600, improvement: 10 },
  thorough: { cost: 3000, improvement: 25 },
  renovation: { cost: 5000, improvement: 50 },
};

/** O kolik bodů trávník za týden sejde (bod denně). */
const PITCH_WEEKLY_DROP = 7;

/** Nejlevnější zásah, po kterém trávník vydrží celý týden nad hranicí grémia. Null = drží ji i bez zásahu. */
function pitchCareForMinimum(condition: number, minimum: number): PitchMaintenanceChoice | null {
  const needed = minimum + PITCH_WEEKLY_DROP - condition;
  if (needed <= 0) return null;
  return (["basic", "thorough"] as const).find((care) => PITCH_MAINTENANCE_COST[care].improvement >= needed) ?? "renovation";
}

/**
 * Družstvo žáků jako jedna volba (academy/service.ts): none = žáky nemít, jinak kdo je trénuje.
 * Týdenní provoz je u všech stejný: 300 Kč + 50 Kč za kluka (academy/rules.ts, upkeepWeekly),
 * tady odhad pro ~12 kluků. Placený trenér mládeže bere navíc svůj plat.
 */
export const ACADEMY_WEEKLY_COST: Record<Exclude<AcademyChoice, "keep">, number> = { none: 0, volunteer: 900, parent: 900, staff: 900 };

export interface PricedOption {
  key: string;
  /** Klíč pro službu (zařízení, kategorie vybavení, id kandidáta, název sponzora…). */
  ref: string;
  label: string;
  cost: number;
  detail: string;
}

export interface RepairChoice extends PricedOption {
  condition: number;
  /** Škoda na stadionu (`stadium_damage`), ne opotřebené vybavení. */
  damageId?: string;
}

export interface StaffCandidateOption extends PricedOption {
  role: string;
  weeklyWage: number;
}

export interface BannerOption extends PricedOption {
  monthly: number;
  seasons: number;
  sponsorType: string;
}

export interface U21MoveOption {
  key: string;
  playerId: string;
  label: string;
  /** Mladík by v áčku hrál v základu: smí i do plného kádru (`STRONG_PROMOTE_SQUAD`). */
  strengthens?: boolean;
}

export interface TransferNeedInfo {
  position: TransferPosition;
  /** 0–1 jako `PositionNeed.need` (squad.ts). */
  need: number;
  missing: number;
  startersAverage: number;
}

/** Přebytečný hráč, kterého jde dát na přestupovou listinu. */
export interface SurplusOption {
  key: string;
  playerId: string;
  label: string;
}

export interface TransferPlan {
  stance: TransferStance;
  focus: TransferPosition[];
  /** Id hráčů z `sell` (klíče přeložené přes kontext), trh je vystaví přednostně. */
  sellIds: string[];
  /** Doplnění kádru pod cílovou velikostí, jak ho zvolil model (bez modelu „none“). */
  fill: SquadFillChoice;
}

export interface WeeklyContext {
  teamId: string;
  teamName: string;
  gameDay: string;
  budget: number;
  reputation: number;
  profile: AiCoachProfile;
  finance: {
    weeklyRunningCost: number; weeklyIncome: number; reserveWeeks: number; reserve: number; spendable: number;
    /**
     * Týdenní strop investic do stadionu a nového vybavení u klubu převzatého po člověku
     * (ai-clubs/takeover-guard.ts); jinak null nebo nic.
     */
    investCap?: number | null;
  };
  /** Klub převzatý po člověku v ochranné lhůtě: kolik dní zbývá. Jméno klubu ani stadionu se nemění. */
  takeover?: { daysLeft: number } | null;
  league: { position: number | null; teams: number | null; points: number | null; played: number };
  training: {
    type: string; approach: string; sessions: number;
    /** Hrací dny ligy (getDay, 0 = neděle). */
    matchWeekdays: number[];
    avgCondition: number;
    injured: number;
    squadSize: number;
    youngPlayers: number;
  };
  fans: { satisfaction: number; ticketPrice: number; villageBasePrice: number; daysSinceTicketChange: number | null };
  pitch: {
    condition: number; type: string; careMode: string; hasCareEquipment: boolean; hasMower: boolean;
    /** Stav trávníku, který si odhlasovalo grémium okresu, a týdenní pokuta pod ním. Null = nehlídá se. */
    required?: { minimum: number; weeklyFine: number } | null;
  };
  stadium: PricedOption[];
  equipmentUpgrades: PricedOption[];
  equipmentRepairs: RepairChoice[];
  staff: { hiredRoles: string[]; candidates: StaffCandidateOption[] };
  academy: {
    current: Exclude<AcademyChoice, "keep">;
    weeklyCostNow: number;
    /** Kolik má klub žáků (11–14 let). */
    prospects: number;
    /** Kolik kluků na ročník obec dá (po založení přijdou kluci po čtyřech ročnících). */
    expectedPerYear: number;
    /** Má hráče áčka od 28 let, který by žáky vedl. */
    canVolunteer: boolean;
    /** Má najatého trenéra mládeže. */
    canStaff: boolean;
    /** Má akademii, nebo ji letos ještě smí založit (jednou za sezónu). */
    canFound: boolean;
    /** Akademie běží (i bez trenéra, kdy je `current` „none“, ale provoz se platí). */
    founded?: boolean;
    /** Provoz běžící akademie, o kterém rozhoduje model (jen když akademie běží). */
    care?: AcademyCareContext | null;
  };
  banners: { active: number; max: number; offers: BannerOption[] };
  u21: { exists: boolean; aTeamSize: number; promote: U21MoveOption[]; sendDown: U21MoveOption[] };
  transfers: { squadSize: number; targetSize: number; needs: TransferNeedInfo[]; surplus: SurplusOption[] };
  /** Bufet: provoz, produkty, kvality a meze cen i nákupu (concession-decision.ts). */
  concessions: ConcessionContext;
}

/** Lákaný žák v nabídce pro model. */
export interface PoachedKidOption {
  key: string;
  poachId: string;
  age: number;
  position: string;
  interest: number;
}

export interface AcademyCareContext {
  level: Exclude<AcademyLevelChoice, "keep">;
  /** Týdenní provoz podle úrovně při dnešním počtu žáků. */
  weeklyCost: Record<Exclude<AcademyLevelChoice, "keep">, number>;
  canRecruitDay: boolean;
  recruitDayCost: number;
  canOpenDay: boolean;
  openDayCost: number;
  /** Od jakého zájmu žák v létě odejde. */
  poachThreshold: number;
  /** Žáci, o které stojí jiný klub a s jejichž rodiči trenér ještě nemluvil. */
  poached: PoachedKidOption[];
}

/** Rozhodnutí modelu o provozu akademie. Bez modelu se nemění nic. */
export interface AcademyCareDecision {
  level: AcademyLevelChoice;
  recruitDay: boolean;
  openDay: boolean;
  /** Klíče lákaných žáků, s jejichž rodiči trenér promluví. */
  defend: string[];
}

export const NO_ACADEMY_CARE: AcademyCareDecision = { level: "keep", recruitDay: false, openDay: false, defend: [] };

export interface WeeklyDecision {
  training: { focus: TrainingFocus; intensity: TrainingIntensityChoice; sessions: number; approach: TrainingApproachChoice };
  ticketPrice: TicketChoice;
  pitchMaintenance: PitchMaintenanceChoice;
  pitchCareMode: PitchCareChoice;
  stadium: string[];
  equipmentUpgrades: string[];
  equipmentRepairs: string[];
  hire: string[];
  academy: AcademyChoice;
  /** Provoz běžící akademie (starší uložená rozhodnutí ho nemají: nic se nemění). */
  academyCare?: AcademyCareDecision;
  banners: string[];
  promote: string[];
  sendDown: string[];
  transfers: { stance: TransferStance; focus: TransferPosition[]; sell: string[]; fill?: SquadFillChoice };
  concessions: ConcessionDecision;
  reasoning: string;
}

export type WeeklyAction =
  | ConcessionAction
  | { kind: "training"; focus: TrainingFocus; intensity: TrainingIntensityChoice; sessions: number; approach: TrainingApproachChoice }
  | { kind: "ticket_price"; price: number; from: number }
  | { kind: "pitch_care_mode"; mode: Exclude<PitchCareChoice, "keep"> }
  | { kind: "academy"; level: Exclude<AcademyChoice, "keep"> }
  | { kind: "academy_level"; level: Exclude<AcademyLevelChoice, "keep">; weeklyCost: number }
  | { kind: "academy_recruit_day"; cost: number }
  | { kind: "academy_open_day"; cost: number }
  | { kind: "academy_defend"; key: string; poachId: string }
  | { kind: "banner"; key: string; sponsorName: string; sponsorType: string; monthly: number; seasons: number }
  | { kind: "promote"; key: string; playerId: string }
  | { kind: "send_down"; key: string; playerId: string }
  | { kind: "equipment_repair"; key: string; category: string; cost: number }
  | { kind: "stadium_repair"; key: string; damageId: string; cost: number }
  | { kind: "pitch_maintenance"; level: Exclude<PitchMaintenanceChoice, "none">; cost: number }
  | { kind: "hire"; key: string; staffId: string; role: string; cost: number; weeklyWage: number }
  | { kind: "equipment_upgrade"; key: string; category: string; cost: number }
  | { kind: "stadium_upgrade"; key: string; facility: string; cost: number };

export interface WeeklyPlan {
  actions: WeeklyAction[];
  skipped: Array<{ item: string; reason: string }>;
  /** Kolik stojí placené akce dohromady (musí být ≤ spendable). */
  totalCost: number;
  /** Přestupní kurz pro trh na tento týden. */
  transfers: TransferPlan;
  /** Bufet na týden: podle něj se sklad dorovná před domácím zápasem (concessions.ts). */
  concessions: ConcessionTopUpPlan;
}

const MAX_STADIUM = 2;
const MAX_EQUIPMENT = 3;
const MAX_HIRES = 1;
const MAX_U21_MOVES = 2;
/** Do kolika hráčů áčka se povyšuje z U21 a kam až smí mladík, který by hrál v základu. */
const PROMOTE_SQUAD = 25;
const STRONG_PROMOTE_SQUAD = 28;
/** Kolik týdnů provozu musí klubu zbýt po základní údržbě placené z rezervy. */
const UPKEEP_KEEP_WEEKS = 2;
/** Minimální rezerva, i kdyby provoz nic nestál. */
export const MIN_RESERVE = 15_000;

/** Kolik týdnů provozu si trenér drží v rezervě: 3 (rozhazovačný) až 12 (šetrný). */
export function reserveWeeksFor(profile: AiCoachProfile): number {
  return Math.round((3 + (profile.thrift / 100) * 9 - (profile.ambition - 50) / 50) * 10) / 10;
}

export function computeReserve(profile: AiCoachProfile, weeklyRunningCost: number): number {
  return Math.max(MIN_RESERVE, Math.round(reserveWeeksFor(profile) * weeklyRunningCost));
}

/**
 * Kolik smí jít na základní údržbu (opravy vybavení a základní péče o trávník) z rezervy, když nad
 * ní nic nezbývá. Bez toho kluby s velkou rezervou nechávaly trávník zničit kvůli 1 600 Kč.
 */
export function upkeepFromReserve(ctx: Pick<WeeklyContext, "budget" | "finance">): number {
  const free = ctx.budget - UPKEEP_KEEP_WEEKS * ctx.finance.weeklyRunningCost;
  return Math.max(0, Math.round(free - ctx.finance.spendable));
}

/**
 * Kolik z peněz nad rezervou smí jít tento týden na stavby a nové vybavení: podle chuti
 * stavět (15 % u „nestavitele", 100 % u stavitele). Opravy, trávník a nábor jdou mimo.
 * Díky tomu se kluby rozcházejí podle povahy, ať rozhoduje kterýkoli model.
 */
export function investBudgetFor(profile: AiCoachProfile, spendable: number): number {
  return Math.round(Math.max(0, spendable) * (0.15 + 0.85 * profile.building / 100));
}

/** Věta pro model, že základní údržba smí jít i z rezervy (prázdná, když klub nemá z čeho). */
function upkeepText(ctx: WeeklyContext): string {
  const limit = upkeepFromReserve(ctx);
  if (limit < PITCH_MAINTENANCE_COST.basic.cost) return "";
  return ` Basic upkeep (equipment repairs and basic pitch maintenance) is allowed even from the reserve, up to ${czk(limit)}: do not let the pitch fall apart to save money.`;
}

/** Investiční rozpočet týdne: podle chuti stavět, u převzatého klubu nejvýš strop ochranné lhůty. */
export function weeklyInvestBudget(ctx: Pick<WeeklyContext, "profile" | "finance">): number {
  const byAppetite = investBudgetFor(ctx.profile, ctx.finance.spendable);
  const cap = ctx.finance.investCap;
  return cap === null || cap === undefined ? byAppetite : Math.min(byAppetite, Math.max(0, Math.round(cap)));
}

/** Nová cena vstupného po zdražení nebo zlevnění o desetinu (na pětikoruny, v mezích obce). */
export function nextTicketPrice(current: number, villageBase: number, choice: TicketChoice): number {
  if (choice === "keep") return current;
  const raw = choice === "raise" ? current * 1.1 : current * 0.9;
  const rounded = Math.round(raw / 5) * 5;
  const lo = Math.max(10, Math.round(villageBase * 0.6));
  const hi = Math.min(500, Math.round(villageBase * 2.2));
  const bounded = Math.max(lo, Math.min(hi, rounded));
  if (bounded === current) return choice === "raise" ? Math.min(hi, current + 5) : Math.max(lo, current - 5);
  return bounded;
}

// ── Náhradní pravidlo podle povahy ──────────────────────────────────────────

const STAFF_PRIORITY = ["asistent", "maser", "spravce_hriste", "lekar", "kondicni_trener", "trener_mladeze", "u21_coach", "trener_brankaru", "psycholog", "obsluha", "sef_fanklubu", "ekonom", "skaut"];
const EQUIPMENT_PRIORITY = [
  "balls", "first_aid", "mower", "jerseys", "training_cones", "goalkeeper_gear", "water_bottles", "boots_stock", "bibs",
  "tactics_board", "laundry", "gym_corner", "sports_drinks", "winter_gear", "training_wall", "nutrition", "team_van",
  "video_setup", "club_grill", "coffee_maker", "pa_system", "fan_drums", "raffle", "trophy_case", "area_security",
  "pitch_irrigation", "pitch_heating",
];
const STADIUM_PRIORITY = [
  "changing_rooms", "showers", "toilets", "refreshments", "stand_main", "stands", "fence", "parking", "entrance_gate",
  "stand_opposite", "lighting", "security", "roof", "stand_goal_west", "stand_goal_east", "ultras_stand", "cage", "vip_box",
  "stand_ext_capacity",
];

function rank(list: readonly string[], ref: string): number {
  const i = list.indexOf(ref);
  return i < 0 ? list.length : i;
}

export function fallbackWeeklyDecision(ctx: WeeklyContext): WeeklyDecision {
  const p = ctx.profile;
  const focus: TrainingFocus = p.youthFocus >= 65 ? "technique"
    : ctx.training.avgCondition < 70 ? "conditioning"
      : p.favouriteTactic === "possession" ? "technique"
        : p.favouriteTactic === "pressing" ? "conditioning"
          : "mixed";
  const sessions = Math.max(2, Math.min(5, Math.round(2 + p.ambition / 40 + (ctx.finance.spendable > 50_000 ? 0.5 : 0) - (p.thrift > 75 ? 0.5 : 0))));
  const intensity: TrainingIntensityChoice = ctx.training.avgCondition < 65 ? "light" : p.ambition >= 75 && p.risk >= 50 ? "hard" : "normal";
  const approach: TrainingApproachChoice = p.patience < 35 ? "strict" : p.patience > 70 ? "relaxed" : "balanced";

  let ticketPrice: TicketChoice = "keep";
  const recent = ctx.fans.daysSinceTicketChange !== null && ctx.fans.daysSinceTicketChange < 21;
  if (!recent) {
    if (ctx.fans.satisfaction >= 72 && ctx.fans.ticketPrice < ctx.fans.villageBasePrice * 1.5 && (p.thrift >= 55 || p.ambition >= 60)) ticketPrice = "raise";
    else if (ctx.fans.satisfaction < 35 && ctx.fans.ticketPrice > ctx.fans.villageBasePrice * 0.7) ticketPrice = "lower";
  }

  const c = ctx.pitch.condition;
  const byCondition: PitchMaintenanceChoice = c < 25 ? "renovation" : c < 45 ? "thorough" : c < 65 && !ctx.pitch.hasMower ? "basic" : c < 55 ? "basic" : "none";
  const pitchMaintenance = ctx.pitch.required ? pitchCareForMinimum(c, ctx.pitch.required.minimum) ?? byCondition : byCondition;
  const pitchCareMode: PitchCareChoice = ctx.pitch.hasCareEquipment && ctx.pitch.careMode !== "auto" && p.thrift < 75 ? "auto" : "keep";

  const equipmentRepairs = ctx.equipmentRepairs.filter((r) => r.condition < 60).map((r) => r.key);

  // Stavění podle chuti stavět: kolikanásobek ceny musí zbýt nad rezervou.
  const buildMultiplier = 1 + (100 - p.building) / 40;
  const spend = ctx.finance.spendable;
  const equipmentUpgrades = ctx.equipmentUpgrades
    .slice()
    .sort((a, b) => rank(EQUIPMENT_PRIORITY, a.ref) - rank(EQUIPMENT_PRIORITY, b.ref) || a.cost - b.cost)
    .filter((o) => o.cost * buildMultiplier <= spend)
    .slice(0, p.building >= 70 ? 2 : 1)
    .map((o) => o.key);
  const stadium = p.building >= 30
    ? ctx.stadium
      .slice()
      .sort((a, b) => rank(STADIUM_PRIORITY, a.ref) - rank(STADIUM_PRIORITY, b.ref) || a.cost - b.cost)
      .filter((o) => o.cost * buildMultiplier * 1.5 <= spend)
      .slice(0, 1)
      .map((o) => o.key)
    : [];

  const hire = ctx.staff.candidates
    .filter((cand) => !ctx.staff.hiredRoles.includes(cand.role))
    .filter((cand) => cand.cost + cand.weeklyWage * 6 <= spend && cand.weeklyWage <= Math.max(600, ctx.finance.weeklyIncome * 0.15))
    .sort((a, b) => rank(STAFF_PRIORITY, a.role) - rank(STAFF_PRIORITY, b.role) || a.weeklyWage - b.weeklyWage)
    .slice(0, 1)
    .map((cand) => cand.key);

  // Běžící akademii pravidlo nikdy neruší: žáci by odešli a znovu ji jde založit až příští sezónu.
  // Trenér, kterého mládež nezajímá, ji nechá, jak je, a chybějícího trenéra žáků doplní.
  const needsYouthCoach = !!ctx.academy.founded && ctx.academy.current === "none";
  const academyTarget: Exclude<AcademyChoice, "keep"> = p.youthFocus < 45 && !needsYouthCoach ? ctx.academy.current
    : ctx.academy.canStaff ? "staff" : ctx.academy.canVolunteer ? "volunteer" : "parent";
  const affordable = ACADEMY_WEEKLY_COST[academyTarget] <= Math.max(0, ctx.finance.weeklyIncome - ctx.finance.weeklyRunningCost) + spend / 30;
  const academy: AcademyChoice = academyTarget === "none" || academyTarget === ctx.academy.current || !affordable ? "keep" : academyTarget;

  const freeSlots = Math.max(0, ctx.banners.max - ctx.banners.active);
  const banners = ctx.banners.offers.slice(0, freeSlots).map((b) => b.key);

  const promote = ctx.u21.promote.slice(0, p.youthFocus >= 60 ? 2 : 1).map((u) => u.key);
  const sendDown = ctx.u21.sendDown.slice(0, 1).map((u) => u.key);

  return {
    training: { focus, intensity, sessions, approach },
    ticketPrice, pitchMaintenance, pitchCareMode, stadium, equipmentUpgrades, equipmentRepairs, hire, academy, banners,
    // Provoz akademie (úroveň, nábor, obrana žáků) je rozhodnutí modelu: pravidlo ho nemění.
    academyCare: NO_ACADEMY_CARE,
    promote, sendDown, transfers: fallbackTransfers(ctx), concessions: fallbackConcessions(ctx.concessions, p),
    reasoning: "fallback rule",
  };
}

/**
 * Přestupní kurz bez modelu, stejně jako se trh choval bez kurzu: kupuje, kde je potřeba
 * aspoň 0,3 a jsou peníze, přeplněný kádr obchodník pročišťuje, jinak drží.
 */
export function fallbackTransfers(ctx: WeeklyContext): WeeklyDecision["transfers"] {
  const t = ctx.transfers;
  const urgent = t.needs.filter((n) => n.need >= FALLBACK_BUY_NEED);
  const stance: TransferStance = urgent.length > 0 && ctx.finance.spendable > 0 ? "buy"
    : t.squadSize > t.targetSize && ctx.profile.trading >= 40 ? "sell"
      : "hold";
  // Doplnění kádru pod cílovou velikostí je rozhodnutí modelu: pravidlo ho samo nezvolí.
  return { stance, focus: urgent.slice(0, MAX_TRANSFER_FOCUS).map((n) => n.position), sell: [], fill: "none" };
}

/** Má klub áčko pod cílovou velikostí? Pak model v pondělí musí říct, jestli a jak ho doplní. */
export function squadBelowTarget(ctx: Pick<WeeklyContext, "transfers">): boolean {
  return ctx.transfers.squadSize < ctx.transfers.targetSize;
}

/** Přestupní blok je samostatný: chybný nebo chybějící nahradí náhradní kurz, zbytek týdne platí. */
function validateTransfers(raw: unknown, ctx: WeeklyContext, rejected: string[]): WeeklyDecision["transfers"] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    rejected.push("transfers: chybí, platí náhradní kurz");
    return fallbackTransfers(ctx);
  }
  const r = raw as Record<string, unknown>;
  const stance = pick(r.stance, TRANSFER_STANCES, "transfers.stance");
  if (typeof stance === "object") {
    rejected.push(`${stance.error}, platí náhradní kurz`);
    return fallbackTransfers(ctx);
  }
  const focus = keys(r.focus, "transfers.focus", new Set(TRANSFER_POSITIONS), MAX_TRANSFER_FOCUS, rejected);
  const sell = keys(r.sell, "transfers.sell", new Set(ctx.transfers.surplus.map((o) => o.key)), MAX_TRANSFER_SELL, rejected);
  let fill: SquadFillChoice = "none";
  if (squadBelowTarget(ctx)) {
    const picked = pick(r.fill, SQUAD_FILL_CHOICES, "transfers.fill");
    if (typeof picked === "object") rejected.push(`${picked.error}, kádr se tento týden nedoplňuje`);
    else fill = picked;
  }
  return {
    stance,
    focus: Array.isArray(focus) ? focus as TransferPosition[] : [],
    sell: Array.isArray(sell) ? sell : [],
    fill,
  };
}

/** Je o provozu akademie co rozhodovat? (Akademie běží.) */
export function hasAcademyCare(ctx: Pick<WeeklyContext, "academy">): boolean {
  return !!ctx.academy.care;
}

/** Blok provozu akademie je samostatný: chybný nebo chybějící nic nemění, zbytek týdne platí. */
function validateAcademyCare(raw: unknown, ctx: WeeklyContext, rejected: string[]): AcademyCareDecision {
  const care = ctx.academy.care;
  if (!care) return NO_ACADEMY_CARE;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    rejected.push("academyCare: chybí, provoz akademie se nemění");
    return NO_ACADEMY_CARE;
  }
  const r = raw as Record<string, unknown>;
  const level = pick(r.level, ACADEMY_LEVEL_CHOICES, "academyCare.level");
  if (typeof level === "object") rejected.push(`${level.error}, úroveň akademie se nemění`);
  const defend = keys(r.defend, "academyCare.defend", new Set(care.poached.map((k) => k.key)), MAX_ACADEMY_DEFEND, rejected);
  return {
    level: typeof level === "object" ? "keep" : level,
    recruitDay: r.recruitDay === true,
    openDay: r.openDay === true,
    defend: Array.isArray(defend) ? defend : [],
  };
}

// ── Kontrola rozhodnutí modelu ─────────────────────────────────────────────

export type WeeklyCheck =
  | { ok: true; decision: WeeklyDecision; rejected: string[] }
  | { ok: false; reason: string };

function pick<T extends string>(raw: unknown, allowed: readonly T[], field: string): T | { error: string } {
  if (typeof raw === "string" && (allowed as readonly string[]).includes(raw)) return raw as T;
  return { error: `${field}: neplatná hodnota ${String(raw)}` };
}

function keys(raw: unknown, field: string, valid: ReadonlySet<string>, max: number, rejected: string[]): string[] | { error: string } {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return { error: `${field} není seznam` };
  const out: string[] = [];
  for (const k of raw) {
    if (typeof k !== "string") return { error: `${field} obsahuje neplatnou hodnotu` };
    // Položky týdne jsou nezávislé: volba mimo nabídku (třeba klíč z jiného seznamu) se jen
    // zahodí, provést jde stejně jen to, co v nabídce je. Zbytek rozhodnutí platí.
    if (!valid.has(k)) {
      rejected.push(`${field}: neznámá volba ${k}`);
      continue;
    }
    if (!out.includes(k)) out.push(k);
  }
  if (out.length > max) {
    rejected.push(`${field}: zkráceno na ${max}`);
    return out.slice(0, max);
  }
  return out;
}

/**
 * Zkontroluje odpověď modelu: neznámá volba nebo položka mimo nabídku shodí celé rozhodnutí
 * (rozhodne náhradní pravidlo). Rozpočet hlídá až `planWeeklyActions`.
 */
export function validateWeeklyDecision(raw: unknown, ctx: WeeklyContext): WeeklyCheck {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "odpověď není objekt" };
  const r = raw as Record<string, unknown>;
  const t = (r.training && typeof r.training === "object" ? r.training : {}) as Record<string, unknown>;
  const focus = pick(t.focus, TRAINING_FOCUS, "training.focus");
  if (typeof focus === "object") return { ok: false, reason: focus.error };
  const intensity = pick(t.intensity, TRAINING_INTENSITY, "training.intensity");
  if (typeof intensity === "object") return { ok: false, reason: intensity.error };
  const approach = pick(t.approach, TRAINING_APPROACH, "training.approach");
  if (typeof approach === "object") return { ok: false, reason: approach.error };
  const rawSessions = Number(t.sessions);
  if (!Number.isFinite(rawSessions)) return { ok: false, reason: `training.sessions: ${String(t.sessions)}` };
  const ticketPrice = pick(r.ticketPrice, TICKET_CHOICES, "ticketPrice");
  if (typeof ticketPrice === "object") return { ok: false, reason: ticketPrice.error };
  const pitchMaintenance = pick(r.pitchMaintenance, PITCH_MAINTENANCE_CHOICES, "pitchMaintenance");
  if (typeof pitchMaintenance === "object") return { ok: false, reason: pitchMaintenance.error };
  const pitchCareMode = pick(r.pitchCareMode, PITCH_CARE_CHOICES, "pitchCareMode");
  if (typeof pitchCareMode === "object") return { ok: false, reason: pitchCareMode.error };
  const academy = pick(r.academy, ACADEMY_CHOICES, "academy");
  if (typeof academy === "object") return { ok: false, reason: academy.error };

  const rejected: string[] = [];
  // Počet tréninků mimo 1–5 (model chtěl volný týden nebo trénink denně) se srovná do mezí.
  const sessions = Math.max(1, Math.min(5, Math.round(rawSessions)));
  if (sessions !== rawSessions) rejected.push(`training.sessions ${rawSessions} upraveno na ${sessions}`);
  const sets = {
    stadium: keys(r.stadium, "stadium", new Set(ctx.stadium.map((o) => o.key)), MAX_STADIUM, rejected),
    equipmentUpgrades: keys(r.equipmentUpgrades, "equipmentUpgrades", new Set(ctx.equipmentUpgrades.map((o) => o.key)), MAX_EQUIPMENT, rejected),
    equipmentRepairs: keys(r.equipmentRepairs, "equipmentRepairs", new Set(ctx.equipmentRepairs.map((o) => o.key)), 10, rejected),
    hire: keys(r.hire, "hire", new Set(ctx.staff.candidates.map((o) => o.key)), MAX_HIRES, rejected),
    banners: keys(r.banners, "banners", new Set(ctx.banners.offers.map((o) => o.key)), ctx.banners.max, rejected),
    promote: keys(r.promote, "promote", new Set(ctx.u21.promote.map((o) => o.key)), MAX_U21_MOVES, rejected),
    sendDown: keys(r.sendDown, "sendDown", new Set(ctx.u21.sendDown.map((o) => o.key)), MAX_U21_MOVES, rejected),
  };
  for (const v of Object.values(sets)) if (!Array.isArray(v)) return { ok: false, reason: v.error };

  return {
    ok: true,
    rejected,
    decision: {
      training: { focus, intensity, sessions, approach },
      ticketPrice, pitchMaintenance, pitchCareMode, academy,
      stadium: sets.stadium as string[],
      equipmentUpgrades: sets.equipmentUpgrades as string[],
      equipmentRepairs: sets.equipmentRepairs as string[],
      hire: sets.hire as string[],
      banners: sets.banners as string[],
      promote: sets.promote as string[],
      sendDown: sets.sendDown as string[],
      transfers: validateTransfers(r.transfers, ctx, rejected),
      academyCare: validateAcademyCare(r.academyCare, ctx, rejected),
      concessions: validateConcessions(r.concessions, ctx.concessions, ctx.profile, rejected),
      reasoning: typeof r.reasoning === "string" ? r.reasoning.slice(0, 600) : "",
    },
  };
}

/**
 * Z rozhodnutí udělá seznam akcí. Placené akce jdou v pořadí opravy → trávník → sklad bufetu →
 * nábor → vybavení → stavby a berou se jen do výše `spendable` (peníze nad rezervou).
 */
export function planWeeklyActions(ctx: WeeklyContext, d: WeeklyDecision): WeeklyPlan {
  const actions: WeeklyAction[] = [];
  const skipped: WeeklyPlan["skipped"] = [];
  actions.push({ kind: "training", ...d.training });
  // Rozhodnutí z doby před bufetem (uložené plány, testy) ho nemá: bufet zůstane, jak je.
  const concessions = d.concessions ?? fixedConcessions(ctx.concessions);
  // Provoz, kvalita a cena nic nestojí a jdou před nákupem: sklad se kupuje do zvolené kvality.
  actions.push(...concessionSettingActions(ctx.concessions, concessions));

  if (d.ticketPrice !== "keep") {
    const price = nextTicketPrice(ctx.fans.ticketPrice, ctx.fans.villageBasePrice, d.ticketPrice);
    if (price !== ctx.fans.ticketPrice) actions.push({ kind: "ticket_price", price, from: ctx.fans.ticketPrice });
  }
  if (d.pitchCareMode !== "keep" && d.pitchCareMode !== ctx.pitch.careMode) actions.push({ kind: "pitch_care_mode", mode: d.pitchCareMode });
  const academySame = d.academy === "none" ? !ctx.academy.founded : d.academy === ctx.academy.current;
  // Běžící akademie se neruší jen proto, že nad rezervou nezbývá na její provoz: klub na něj má.
  const closesForReserve = d.academy === "none" && !academySame && upkeepFromReserve(ctx) > 0
    && ctx.finance.spendable < Math.max(1, ctx.academy.weeklyCostNow * ACADEMY_LEVEL_WEEKS);
  if (closesForReserve) {
    skipped.push({ item: "academy none", reason: "akademie se kvůli rezervě neruší" });
  } else if (d.academy !== "keep" && !academySame) {
    // Kód hlídá meze: placený trenér jen najatý, dobrovolník jen když je kdo
    const allowed = (d.academy === "none" || ctx.academy.canFound)
      && (d.academy !== "staff" || ctx.academy.canStaff) && (d.academy !== "volunteer" || ctx.academy.canVolunteer);
    if (allowed) actions.push({ kind: "academy", level: d.academy });
    else skipped.push({ item: `academy ${d.academy}`, reason: !ctx.academy.canFound ? "akademii jde založit až příští sezónu" : d.academy === "staff" ? "nemá trenéra mládeže" : "nemá hráče od 28 let" });
  }

  // Provoz akademie: obrana lákaných žáků nic nestojí (rozhovor s rodiči, jednou za lákání).
  const care = ctx.academy.care ?? null;
  const careChoice = care && d.academy !== "none" ? d.academyCare ?? NO_ACADEMY_CARE : NO_ACADEMY_CARE;
  for (const key of careChoice.defend) {
    const kid = care?.poached.find((k) => k.key === key);
    if (kid) actions.push({ kind: "academy_defend", key, poachId: kid.poachId });
  }

  const freeSlots = Math.max(0, ctx.banners.max - ctx.banners.active);
  for (const key of d.banners) {
    const o = ctx.banners.offers.find((b) => b.key === key);
    if (!o) continue;
    if (actions.filter((a) => a.kind === "banner").length >= freeSlots) { skipped.push({ item: key, reason: "plné bannery" }); continue; }
    actions.push({ kind: "banner", key, sponsorName: o.ref, sponsorType: o.sponsorType, monthly: o.monthly, seasons: o.seasons });
  }
  // Banner jen přináší peníze a nic nestojí: volná místa doplní nejlepší zbylé nabídky
  // (měření: model občas nechal místo prázdné bez důvodu).
  for (const o of ctx.banners.offers) {
    if (actions.filter((a) => a.kind === "banner").length >= freeSlots) break;
    if (actions.some((a) => a.kind === "banner" && a.key === o.key)) continue;
    actions.push({ kind: "banner", key: o.key, sponsorName: o.ref, sponsorType: o.sponsorType, monthly: o.monthly, seasons: o.seasons });
  }

  // Nejdřív se v áčku uvolní místo, potom se povyšuje.
  let squad = ctx.u21.aTeamSize;
  for (const key of d.sendDown) {
    const o = ctx.u21.sendDown.find((u) => u.key === key);
    if (!o) continue;
    if (squad <= 16) { skipped.push({ item: key, reason: "áčko by mělo málo hráčů" }); continue; }
    actions.push({ kind: "send_down", key, playerId: o.playerId });
    squad--;
  }
  for (const key of d.promote) {
    const o = ctx.u21.promote.find((u) => u.key === key);
    if (!o) continue;
    if (squad >= (o.strengthens ? STRONG_PROMOTE_SQUAD : PROMOTE_SQUAD)) { skipped.push({ item: key, reason: "plný kádr áčka" }); continue; }
    actions.push({ kind: "promote", key, playerId: o.playerId });
    squad++;
  }

  let left = ctx.finance.spendable;
  let total = 0;
  const pay = (item: string, cost: number): boolean => {
    if (cost > left) { skipped.push({ item, reason: `rezerva (chybí ${Math.round(cost - left)} Kč)` }); return false; }
    left -= cost;
    total += cost;
    return true;
  };
  // Základní údržba: co se nevejde nad rezervu, smí do limitu z rezervy.
  let upkeep = upkeepFromReserve(ctx);
  const payUpkeep = (item: string, cost: number): boolean => {
    const fromReserve = Math.max(0, cost - left);
    if (fromReserve > upkeep) return pay(item, cost);
    upkeep -= fromReserve;
    left = Math.max(0, left - cost);
    total += cost;
    return true;
  };
  for (const key of d.equipmentRepairs) {
    const o = ctx.equipmentRepairs.find((x) => x.key === key);
    // Škoda na stadionu je drahá oprava stavby, ne základní údržba.
    if (!o || !(o.damageId ? pay(key, o.cost) : payUpkeep(key, o.cost))) continue;
    actions.push(o.damageId
      ? { kind: "stadium_repair", key, damageId: o.damageId, cost: o.cost }
      : { kind: "equipment_repair", key, category: o.ref, cost: o.cost });
  }
  if (d.pitchMaintenance !== "none") {
    // Na dražší péči nad rezervou nezbývá: trávník dostane aspoň základní.
    const chosen = PITCH_MAINTENANCE_COST[d.pitchMaintenance];
    const level = d.pitchMaintenance !== "basic" && pay(`pitch:${d.pitchMaintenance}`, chosen.cost) ? d.pitchMaintenance : "basic";
    const cost = PITCH_MAINTENANCE_COST[level].cost;
    if (level !== "basic" || payUpkeep("pitch:basic", cost)) actions.push({ kind: "pitch_maintenance", level, cost });
  }
  // Sklad bufetu: co se vejde do peněz nad rezervou, přednostně produkty s největším ziskem.
  // Zboží se prodá do týdne, proto jde před nábor a stavby.
  for (const purchase of concessionPurchases(ctx.concessions, concessions)) {
    const item = `stock:${purchase.key}`;
    const quantity = Math.min(purchase.quantity, Math.floor(Math.max(0, left) / purchase.unitCost));
    if (quantity < purchase.quantity) skipped.push({ item, reason: `rezerva (koupí ${quantity} z ${purchase.quantity} ks)` });
    if (quantity <= 0) continue;
    const cost = quantity * purchase.unitCost;
    if (pay(item, cost)) actions.push({ kind: "concession_stock", key: purchase.key, tier: purchase.tier, quantity, unitCost: purchase.unitCost, cost });
  }
  for (const key of d.hire) {
    const o = ctx.staff.candidates.find((x) => x.key === key);
    if (!o) continue;
    if (ctx.staff.hiredRoles.includes(o.role)) { skipped.push({ item: key, reason: "role je obsazená" }); continue; }
    // Podpisné + mzda na šest týdnů musí zůstat nad rezervou.
    if (o.cost + o.weeklyWage * 6 > left) { skipped.push({ item: key, reason: "rezerva (podpisné a mzda)" }); continue; }
    if (pay(key, o.cost)) actions.push({ kind: "hire", key, staffId: o.ref, role: o.role, cost: o.cost, weeklyWage: o.weeklyWage });
  }
  // Akademie v mezích rozpočtu: nábor a den otevřených dveří se platí hned, vyšší úroveň musí být
  // z čeho platit dalších šest týdnů (nižší úroveň šetří a projde vždy).
  if (care) {
    if (careChoice.recruitDay) {
      if (!care.canRecruitDay) skipped.push({ item: "academy recruit day", reason: "nábor teď nejde (letos už byl, chybí trenér žáků nebo je plno)" });
      else if (pay("academy recruit day", care.recruitDayCost)) actions.push({ kind: "academy_recruit_day", cost: care.recruitDayCost });
    }
    if (careChoice.openDay) {
      if (!care.canOpenDay) skipped.push({ item: "academy open day", reason: "den otevřených dveří teď nejde (letos už byl, chybí trenér žáků nebo je plno)" });
      else if (pay("academy open day", care.openDayCost)) actions.push({ kind: "academy_open_day", cost: care.openDayCost });
    }
    if (careChoice.level !== "keep" && careChoice.level !== care.level) {
      const extra = care.weeklyCost[careChoice.level] - care.weeklyCost[care.level];
      if (extra > 0 && extra * ACADEMY_LEVEL_WEEKS > left) skipped.push({ item: `academy level ${careChoice.level}`, reason: `rezerva (příplatek ${extra} Kč týdně)` });
      else actions.push({ kind: "academy_level", level: careChoice.level, weeklyCost: care.weeklyCost[careChoice.level] });
    }
  }
  // Stavby a nové vybavení jen do investičního rozpočtu podle chuti stavět.
  let invest = weeklyInvestBudget(ctx);
  const investPay = (item: string, cost: number): boolean => {
    if (cost > invest) { skipped.push({ item, reason: `investiční rozpočet (zbývá ${Math.round(invest)} Kč)` }); return false; }
    if (!pay(item, cost)) return false;
    invest -= cost;
    return true;
  };
  for (const key of d.equipmentUpgrades) {
    const o = ctx.equipmentUpgrades.find((x) => x.key === key);
    if (o && investPay(key, o.cost)) actions.push({ kind: "equipment_upgrade", key, category: o.ref, cost: o.cost });
  }
  for (const key of d.stadium) {
    const o = ctx.stadium.find((x) => x.key === key);
    if (o && investPay(key, o.cost)) actions.push({ kind: "stadium_upgrade", key, facility: o.ref, cost: o.cost });
  }
  // Rozhodnutí z doby před přestupním kurzem (uložené plány, testy) ho nemá: platí náhradní.
  const course = d.transfers ?? fallbackTransfers(ctx);
  const surplusById = new Map(ctx.transfers.surplus.map((o) => [o.key, o.playerId]));
  const transfers: TransferPlan = {
    stance: course.stance,
    focus: course.focus,
    sellIds: course.sell.map((k) => surplusById.get(k)).filter((id): id is string => !!id),
    fill: squadBelowTarget(ctx) ? course.fill ?? "none" : "none",
  };
  return {
    actions, skipped, totalCost: total, transfers,
    concessions: concessionTopUpPlan(ctx.concessions, concessions, ctx.profile, ctx.finance.reserve),
  };
}

/**
 * Tréninkový plán týdne z volby trenéra: dny mimo zápas, den před zápasem lehce,
 * typy podle zaměření (smíšený = střídání), jinak jeden kondiční den pro údržbu.
 */
export function buildTrainingPlan(
  choice: { focus: TrainingFocus; intensity: TrainingIntensityChoice; sessions: number },
  matchWeekdays: number[],
): Record<string, { type: string; intensity: string }> {
  const matchDays = new Set(matchWeekdays);
  const dayBefore = new Set(matchWeekdays.map((d) => (d + 6) % 7));
  const candidates = [2, 3, 5, 1, 4, 6, 0].filter((d) => !matchDays.has(d));
  // Rozprostřít: nejdřív dny, které nejsou den před zápasem.
  const ordered = [...candidates.filter((d) => !dayBefore.has(d)), ...candidates.filter((d) => dayBefore.has(d))];
  const days = ordered.slice(0, Math.max(1, Math.min(choice.sessions, ordered.length))).sort((a, b) => a - b);
  const rotation = ["conditioning", "technique", "tactics", "match_practice"];
  const plan: Record<string, { type: string; intensity: string }> = {};
  days.forEach((day, i) => {
    let type: string;
    if (choice.focus === "mixed") type = rotation[i % rotation.length];
    else type = i === days.length - 1 && days.length >= 3 && choice.focus !== "conditioning" ? "conditioning" : choice.focus;
    const intensity = dayBefore.has(day) ? "light" : choice.intensity;
    plan[String(day)] = { type, intensity };
  });
  return plan;
}

// ── Prompt pro model ───────────────────────────────────────────────────────

export const WEEKLY_SYSTEM_PROMPT = [
  "You are the head coach and manager of an amateur Czech district football club in a football management game.",
  "Every Monday you run the club: training, ticket price, pitch, refreshment stand, stadium, equipment, staff, youth academy, sponsors, squad moves between the A-team and the U21 team and your transfer course for the week.",
  "Decide like a sensible real club manager with YOUR personality. Spend money only on things that help the club; never risk the club's finances.",
  "You only choose among the listed options (by their keys). The game checks every rule and the money reserve itself.",
  "Answer with exactly one JSON object and nothing else.",
].join(" ");

function czk(n: number): string {
  return `${Math.round(n).toLocaleString("en-US")} CZK`;
}

/** Povaha slovy, ať ji model bere jako styl, ne jako čísla. */
export function styleText(p: AiCoachProfile): string {
  const parts: string[] = [];
  if (p.thrift >= 70) parts.push("you hate spending money and buy only what clearly pays off");
  else if (p.thrift <= 30) parts.push("you are happy to spend when it helps the team");
  if (p.building >= 70) parts.push("you love improving the stadium and equipment");
  else if (p.building <= 30) parts.push("you spend on stadium and equipment only when something is broken or essential");
  if (p.ambition >= 70) parts.push("you want results now");
  else if (p.ambition <= 30) parts.push("you think long term and accept a modest season");
  if (p.youthFocus >= 70) parts.push("you believe in youth and the academy");
  else if (p.youthFocus <= 30) parts.push("you trust experienced players more than youngsters");
  if (p.trading >= 70) parts.push("you like doing transfer deals and keep the squad lean");
  else if (p.trading <= 30) parts.push("you rarely buy or sell players");
  return parts.length ? `${parts.join("; ")}.` : "a balanced, pragmatic manager.";
}

export function renderWeeklyPrompt(ctx: WeeklyContext): string {
  const p = ctx.profile;
  const f = ctx.finance;
  const L: string[] = [];
  L.push("YOUR PERSONALITY (0-100):");
  L.push(`ambition ${p.ambition}, thrift ${p.thrift}, building (stadium and equipment) ${p.building}, youth focus ${p.youthFocus}, risk ${p.risk}, patience ${p.patience}, trading ${p.trading}. Favourite tactic: ${p.favouriteTactic}.`);
  L.push("");
  L.push(`CLUB ${promptName(ctx.teamName)}: ${ctx.league.position ? `table position ${ctx.league.position}/${ctx.league.teams}, ${ctx.league.points} pts after ${ctx.league.played} matches` : "season just started"}. Reputation ${ctx.reputation}/100.`);
  L.push(`MONEY: budget ${czk(ctx.budget)}. Weekly running costs about ${czk(f.weeklyRunningCost)}, weekly income about ${czk(f.weeklyIncome)}. You keep a reserve of ${f.reserveWeeks} weeks of running costs = ${czk(f.reserve)}. Money you may spend this week: ${czk(f.spendable)}, of which at most ${czk(weeklyInvestBudget(ctx))} on stadium and new equipment (your building appetite).${upkeepText(ctx)}`);
  if (ctx.takeover) {
    L.push(`CARETAKER: you took this club over from a human owner who may come back within ${ctx.takeover.daysLeft} day${ctx.takeover.daysLeft === 1 ? "" : "s"}. Run it carefully: the club and the stadium keep their names (no main sponsor or stadium naming deal for now) and the limit on stadium and equipment above is lower than usual so that his savings are not spent in a few weeks.`);
  }
  L.push(`YOUR STYLE: ${styleText(p)}`);
  L.push("");
  L.push(`TRAINING now: ${ctx.training.type}, ${ctx.training.sessions} sessions/week, approach ${ctx.training.approach}. Matches are played on weekdays ${ctx.training.matchWeekdays.join(",")} (0 = Sunday). Squad ${ctx.training.squadSize} players (${ctx.training.youngPlayers} aged 21 or less), average condition ${ctx.training.avgCondition}, injured ${ctx.training.injured}.`);
  L.push("Training focus: conditioning (stamina, speed, strength), technique (technique, shooting, creativity, set pieces), tactics (passing, defence, vision), match_practice (shooting, heading, goalkeeping), mixed (rotate all). Intensity: light (recovery), normal, hard (+45 % growth but tiring and more injuries). Each session costs a few hundred CZK. Approach: strict / balanced / relaxed (players' mood). Training is how players improve: 2 sessions a week roughly keep the level, 3 to 4 make the squad grow, ambitious clubs train 4 to 5 times.");
  L.push("");
  L.push(`FANS: satisfaction ${ctx.fans.satisfaction}/100. Ticket price ${ctx.fans.ticketPrice} CZK (village standard ${ctx.fans.villageBasePrice} CZK)${ctx.fans.daysSinceTicketChange !== null ? `, last changed ${ctx.fans.daysSinceTicketChange} days ago` : ""}. Options: keep / lower / raise (by about 10 %). Fans dislike price rises, especially when unhappy.`);
  L.push(`PITCH: condition ${ctx.pitch.condition}/100 (${ctx.pitch.type}), drops about 1 point a day without a mower${ctx.pitch.hasMower ? " (you have a mower)" : ""}. Maintenance now: none / basic (+10, 1,600 CZK) / thorough (+25, 3,000 CZK) / renovation (+50, 5,000 CZK). Pitch care mode (heating/irrigation on match days): ${ctx.pitch.careMode}${ctx.pitch.hasCareEquipment ? "" : " (you own no heating or irrigation)"}; options keep / auto / manual / off.`);
  if (ctx.pitch.required) {
    const { minimum, weeklyFine } = ctx.pitch.required;
    L.push(`DISTRICT RULE: every club must keep its pitch at ${minimum}/100 or better, checked every Wednesday${weeklyFine > 0 ? `; below that the club pays a ${czk(weeklyFine)} fine each week` : ""}. ${ctx.pitch.condition < minimum + PITCH_WEEKLY_DROP ? `Your pitch ${ctx.pitch.condition < minimum ? "is below" : "will soon drop below"} the limit.` : "Your pitch is safely above the limit."}`);
  }
  L.push("");
  L.push(...renderConcessionPrompt(ctx.concessions));
  L.push("");
  L.push("STADIUM UPGRADES you can build now (key: facility level, cost, effect):");
  L.push(ctx.stadium.length ? ctx.stadium.map((o) => `${o.key}: ${o.label}, ${czk(o.cost)}, ${o.detail}`).join("\n") : "(none)");
  L.push("EQUIPMENT UPGRADES (key: item level, cost, effect):");
  L.push(ctx.equipmentUpgrades.length ? ctx.equipmentUpgrades.map((o) => `${o.key}: ${o.label}, ${czk(o.cost)}, ${o.detail}`).join("\n") : "(none)");
  L.push("REPAIRS of worn equipment and of stadium damage (key: item, cost, state):");
  L.push(ctx.equipmentRepairs.length ? ctx.equipmentRepairs.map((o) => `${o.key}: ${o.label}, ${czk(o.cost)}, ${o.detail}`).join("\n") : "(none)");
  L.push("");
  L.push(`STAFF hired: ${ctx.staff.hiredRoles.length ? ctx.staff.hiredRoles.join(", ") : "nobody"}. Candidates (key: role, name, quality 1-20, weekly wage, signing fee):`);
  L.push(ctx.staff.candidates.length ? ctx.staff.candidates.map((o) => `${o.key}: ${o.role}, ${o.label}, ${o.detail}, wage ${czk(o.weeklyWage)}/week, signing ${czk(o.cost)}`).join("\n") : "(none)");
  L.push("Roles: asistent (faster player development), maser (better daily recovery), lekar (shorter injuries), kondicni_trener (less fatigue), spravce_hriste (pitch keeps condition), trener_mladeze (youth development), u21_coach (plans U21 trainings, picks U21 tactics), trener_brankaru (goalkeepers), psycholog (morale), obsluha (refreshment sales), sef_fanklubu (fans), ekonom (finances), skaut (scouting).");
  L.push("");
  L.push(`YOUTH TEAM (the club's own boys aged 11-14 from the village, ${ctx.academy.prospects} now; the village gives about ${ctx.academy.expectedPerYear.toFixed(1)} boys a year, 9 are needed to play the district youth league): ${ctx.academy.founded && ctx.academy.current === "none" ? "founded but WITHOUT a coach (the boys do not train and more of them quit, running costs are still paid)" : ctx.academy.current}. Options keep / none (no youth team: every boy leaves for good and you cannot found it again this season, so never close it just to save money) / volunteer (an A-team player aged 28+ coaches them for free: fewer boys quit and more kids join, but he misses some A-team training${ctx.academy.canVolunteer ? "" : ", NOT AVAILABLE"}) / parent (a boy's father coaches for free, average, brings one extra kid from recruitment) / staff (the hired trener_mladeze: best development, but the U21 and young A-team players then get only half of his training bonus${ctx.academy.canStaff ? "" : ", NOT AVAILABLE: hire one first"})${ctx.academy.canFound ? "" : " (the academy was closed this season and can be founded again only next season)"}. Running costs about ${czk(ACADEMY_WEEKLY_COST.volunteer)}/week (300 + 50 per boy). Every summer the 14-year-olds move up to the U21; the coach also recommends talented boys aged 13+ during the season.`);
  const care = ctx.academy.care;
  if (care) {
    const c = care.weeklyCost;
    L.push(`ACADEMY CARE (your youth team runs at level "${care.level}"): levels modest (${czk(c.modest)}/week: boys grow slower and more of them quit, rival clubs lure them away more easily), standard (${czk(c.standard)}/week), ambitious (${czk(c.ambitious)}/week: summer camp and tournaments, boys grow clearly faster, fewer quit, boys are harder to lure away). Recruitment day at the village school (${czk(care.recruitDayCost)}, once a season, brings boys aged 11-12): ${care.canRecruitDay ? "available" : "not available now"}. Open day at your ground (${czk(care.openDayCost)}, once a season, brings boys from the whole area and you learn more about them): ${care.canOpenDay ? "available" : "not available now"}.`);
    L.push(care.poached.length
      ? `RIVAL CLUBS are luring your boys away (key: position, age, how much he wants to leave 0-100; at ${care.poachThreshold} or more he leaves in the summer for a small fee): ${care.poached.map((k) => `${k.key}: ${k.position} age ${k.age}, interest ${k.interest}`).join("; ")}. Talking to a boy's parents (defend) costs nothing, works once per boy and lowers his interest.`
      : "No rival club is luring your boys away right now.");
  }
  L.push(`BANNER SPONSORS: ${ctx.banners.active}/${ctx.banners.max} used. Offers (key: company, monthly payment, seasons); banners only bring money, free slots are filled with the best offers you do not pick:`);
  L.push(ctx.banners.offers.length ? ctx.banners.offers.map((o) => `${o.key}: ${o.label}, ${czk(o.monthly)}/month, ${o.seasons} season(s)`).join("\n") : "(none)");
  L.push("");
  L.push(`U21: ${ctx.u21.exists ? `A-team has ${ctx.u21.aTeamSize} players.` : "the club has no U21 team."}`);
  if (ctx.u21.promote.length) L.push(`Promote from U21 to the A-team: ${ctx.u21.promote.map((o) => `${o.key} ${o.label}`).join("; ")}.`);
  if (ctx.u21.sendDown.length) L.push(`Send from the A-team down to U21 for playing time: ${ctx.u21.sendDown.map((o) => `${o.key} ${o.label}`).join("; ")}.`);
  L.push("");
  const t = ctx.transfers;
  L.push(`TRANSFERS: A-team squad ${t.squadSize} players (you want about ${t.targetSize}; on match days a few players are always missing).`);
  L.push(`Weak positions (need 0-1, starters' average rating): ${t.needs.length ? t.needs.map((n) => `${n.position} need ${n.need.toFixed(2)}, starters ${n.startersAverage}${n.missing > 0 ? `, ${n.missing} player(s) short` : ""}`).join("; ") : "none, every position is covered"}.`);
  L.push("Surplus players you could put on the transfer list (key: position, age, rating):");
  L.push(t.surplus.length ? t.surplus.map((o) => `${o.key}: ${o.label}`).join("\n") : "(none)");
  L.push("Transfer course for this week (your scouts then work on it every day; the game sets all prices and never overpays): buy = look for a player for your weak positions within the money above your reserve; hold = no purchases unless a starting position is empty; sell = put surplus players on the transfer list, no purchases unless a starting position is empty. focus = up to 2 positions to strengthen first. sell = up to 3 surplus keys to list first.");
  const below = squadBelowTarget(ctx);
  if (below) {
    L.push(`SQUAD SIZE: you have ${t.squadSize} A-team players and want about ${t.targetSize}. You MUST decide how to fill the squad this week (transfers.fill): free_agents = sign free agents for the bench (no transfer fee, only wages), market = buy squad players from other clubs, both = either way, none = stay with a small squad on purpose. Whom exactly and for how much you decide day by day.`);
  }
  L.push("");
  const concessionKeys = hasConcessionChoice(ctx.concessions)
    ? `, concessions {mode ${ctx.concessions.modeOptions.join("/")}, products {${ctx.concessions.products.map((p) => p.key).join(", ")}: each {tier, price, buy}}}`
    : "";
  L.push(`DECIDE (JSON keys): training {focus, intensity, sessions 1-5, approach}, ticketPrice, pitchMaintenance, pitchCareMode, stadium (keys, max 2), equipmentUpgrades (keys, max 3), equipmentRepairs (keys), hire (candidate keys, max 1), academy${hasAcademyCare(ctx) ? ", academyCare {level keep/modest/standard/ambitious, recruitDay true/false, openDay true/false, defend (keys of lured boys)}" : ""}, banners (offer keys), promote (keys, max 2), sendDown (keys, max 2), transfers {stance buy/hold/sell, focus (positions GK/DEF/MID/FWD, max 2), sell (surplus keys, max 3)${below ? ", fill none/free_agents/market/both" : ""}}${concessionKeys}, reasoning (max 40 words).`);
  L.push("Paid items are executed in the order repairs, pitch, refreshment stock, hiring, equipment, stadium and stop when the money above the reserve runs out.");
  return L.join("\n");
}

export function weeklyDecisionSchema(ctx: WeeklyContext): Record<string, unknown> {
  // Prázdná nabídka = prázdný seznam (jinak by model mohl napsat klíč z jiného seznamu).
  const arr = (keys: string[]) => (keys.length
    ? { type: "array", items: { type: "string", enum: keys } }
    : { type: "array", items: { type: "string" }, maxItems: 0 });
  // Bufet jen tam, kde je co rozhodnout (vlastní provoz chce aspoň L1 občerstvení).
  const concessions = concessionSchema(ctx.concessions);
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      training: {
        type: "object",
        additionalProperties: false,
        properties: {
          focus: { type: "string", enum: [...TRAINING_FOCUS] },
          intensity: { type: "string", enum: [...TRAINING_INTENSITY] },
          sessions: { type: "integer", minimum: 1, maximum: 5 },
          approach: { type: "string", enum: [...TRAINING_APPROACH] },
        },
        required: ["focus", "intensity", "sessions", "approach"],
      },
      ticketPrice: { type: "string", enum: [...TICKET_CHOICES] },
      pitchMaintenance: { type: "string", enum: [...PITCH_MAINTENANCE_CHOICES] },
      pitchCareMode: { type: "string", enum: [...PITCH_CARE_CHOICES] },
      stadium: arr(ctx.stadium.map((o) => o.key)),
      equipmentUpgrades: arr(ctx.equipmentUpgrades.map((o) => o.key)),
      equipmentRepairs: arr(ctx.equipmentRepairs.map((o) => o.key)),
      hire: arr(ctx.staff.candidates.map((o) => o.key)),
      academy: { type: "string", enum: [...ACADEMY_CHOICES] },
      ...(hasAcademyCare(ctx) ? {
        academyCare: {
          type: "object",
          additionalProperties: false,
          properties: {
            level: { type: "string", enum: [...ACADEMY_LEVEL_CHOICES] },
            recruitDay: { type: "boolean" },
            openDay: { type: "boolean" },
            defend: arr((ctx.academy.care?.poached ?? []).map((k) => k.key)),
          },
          required: ["level", "recruitDay", "openDay", "defend"],
        },
      } : {}),
      banners: arr(ctx.banners.offers.map((o) => o.key)),
      promote: arr(ctx.u21.promote.map((o) => o.key)),
      sendDown: arr(ctx.u21.sendDown.map((o) => o.key)),
      transfers: {
        type: "object",
        additionalProperties: false,
        properties: {
          stance: { type: "string", enum: [...TRANSFER_STANCES] },
          focus: { type: "array", items: { type: "string", enum: [...TRANSFER_POSITIONS] }, maxItems: MAX_TRANSFER_FOCUS },
          sell: arr(ctx.transfers.surplus.map((o) => o.key)),
          ...(squadBelowTarget(ctx) ? { fill: { type: "string", enum: [...SQUAD_FILL_CHOICES] } } : {}),
        },
        required: ["stance", "focus", "sell", ...(squadBelowTarget(ctx) ? ["fill"] : [])],
      },
      ...(concessions ? { concessions } : {}),
      reasoning: { type: "string" },
    },
    required: [
      "training", "ticketPrice", "pitchMaintenance", "pitchCareMode", "stadium", "equipmentUpgrades", "equipmentRepairs", "hire",
      "academy", ...(hasAcademyCare(ctx) ? ["academyCare"] : []), "banners", "promote", "sendDown", "transfers", ...(concessions ? ["concessions"] : []), "reasoning",
    ],
  };
}
