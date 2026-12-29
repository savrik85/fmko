/**
 * Podmínky trvalého přestupu mezi lidskými kluby: záloha, týdenní splátky a procenta
 * z příštího přestupu (spec 2026-10-03). Sdílené pro API i web, aby obě strany počítaly
 * zálohu, splátky i souhrn stejně.
 */

export const UPFRONT_PCT_MIN = 10;
export const INSTALLMENTS_MIN = 2;
export const INSTALLMENTS_MAX = 20;
export const SELL_ON_PCT_MAX = 50;
/** Nejnižší týdenní splátka. Menší nedává smysl, nejlevnější hráč má tržní cenu 500 Kč. */
export const INSTALLMENT_MIN_AMOUNT = 500;
export const SELL_ON_PCT_STEP = 5;
/** `seller_team_id` dohody, když se splácí cizímu klubu z trhu: peníze odcházejí mimo hru. */
export const CPU_CLUB_ID = "cpu";
/** Kolik splátkových přestupů může mít kupující najednou rozjetých. */
export const MAX_ACTIVE_INSTALLMENT_DEALS = 3;
/** Hodnota `arrival`: hráč přijde po sezóně (jinak den YYYY-MM-DD, nebo null = hned). */
export const ARRIVAL_AFTER_SEASON = "season";
/** Pozdější příchod: nejdřív za tolik dní. Kratší čekání nemá smysl, to jde rovnou koupit hned. */
export const ARRIVAL_MIN_DAYS = 7;

export interface TransferTerms {
  /** Cena celkem. */
  amount: number;
  /** Záloha v procentech ceny; 100 = jednorázově. */
  upfrontPct: number;
  /** Počet týdenních splátek; 0 = jednorázově. */
  installments: number;
  /** Procenta z příštího přestupu pro prodávajícího. */
  sellOnPct: number;
  /** Kdy hráč přijde: null = hned, ARRIVAL_AFTER_SEASON, nebo den YYYY-MM-DD. Do té doby hraje u prodávajícího. */
  arrival?: string | null;
}

/** Dny, na které jde příchod domluvit. Když `earliest` je za `latest`, zbývá jen příchod po sezóně. */
export interface ArrivalWindow {
  earliest: string;
  /** Poslední den sezóny. */
  latest: string;
}

export interface TransferSchedule {
  upfront: number;
  installmentAmount: number;
  /** Poslední splátka doplatí zbytek po zaokrouhlení. */
  lastInstallment: number;
  installments: number;
  remainingAfterUpfront: number;
}

/** Nejvyšší počet splátek, při kterém splátka neklesne pod minimum. 0 = na splátky to nejde. */
export function maxInstallmentsFor(amount: number, upfrontPct: number): number {
  const rest = amount - Math.round((amount * upfrontPct) / 100);
  const n = Math.min(INSTALLMENTS_MAX, Math.floor(rest / INSTALLMENT_MIN_AMOUNT));
  return n >= INSTALLMENTS_MIN ? n : 0;
}

/** Od jaké ceny jde při dané záloze platit na splátky (zaokrouhleno nahoru na stovky). */
export function minAmountForInstallments(upfrontPct: number): number {
  if (upfrontPct >= 100) return Number.POSITIVE_INFINITY;
  return Math.ceil((INSTALLMENTS_MIN * INSTALLMENT_MIN_AMOUNT) / (1 - upfrontPct / 100) / 100) * 100;
}

export function transferTermsError(t: TransferTerms): string | null {
  if (!Number.isInteger(t.upfrontPct) || t.upfrontPct < UPFRONT_PCT_MIN || t.upfrontPct > 100) {
    return `Záloha musí být ${UPFRONT_PCT_MIN}–100 %.`;
  }
  if (!Number.isInteger(t.installments) || (t.installments !== 0 && (t.installments < INSTALLMENTS_MIN || t.installments > INSTALLMENTS_MAX))) {
    return `Počet splátek musí být ${INSTALLMENTS_MIN}–${INSTALLMENTS_MAX}.`;
  }
  if ((t.upfrontPct < 100) !== (t.installments > 0)) {
    return "Na splátky jde jen záloha pod 100 % a se zálohou pod 100 % je potřeba počet splátek.";
  }
  if (t.installments > 0) {
    const max = maxInstallmentsFor(t.amount, t.upfrontPct);
    if (max === 0) return `Na splátky jde až od ceny ${minAmountForInstallments(t.upfrontPct).toLocaleString("cs-CZ")} Kč.`;
    if (t.installments > max) {
      return `Splátka musí být aspoň ${INSTALLMENT_MIN_AMOUNT} Kč. Při téhle ceně a záloze jde nejvýš ${max} splátek.`;
    }
  }
  if (!Number.isInteger(t.sellOnPct) || t.sellOnPct < 0 || t.sellOnPct > SELL_ON_PCT_MAX || t.sellOnPct % SELL_ON_PCT_STEP !== 0) {
    return `Procenta z dalšího prodeje musí být 0–${SELL_ON_PCT_MAX} % po ${SELL_ON_PCT_STEP} %.`;
  }
  return null;
}

export function transferSchedule(t: TransferTerms): TransferSchedule {
  if (t.installments === 0) {
    return { upfront: t.amount, installmentAmount: 0, lastInstallment: 0, installments: 0, remainingAfterUpfront: 0 };
  }
  const upfront = Math.round((t.amount * t.upfrontPct) / 100);
  const rest = t.amount - upfront;
  const installmentAmount = Math.floor(rest / t.installments);
  return {
    upfront,
    installmentAmount,
    lastInstallment: rest - installmentAmount * (t.installments - 1),
    installments: t.installments,
    remainingAfterUpfront: rest,
  };
}

export function sellOnShare(saleAmount: number, pct: number): number {
  return Math.round((saleAmount * pct) / 100);
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const MONTHS = ["ledna", "února", "března", "dubna", "května", "června", "července", "srpna", "září", "října", "listopadu", "prosince"];

/**
 * „12. ledna“ z dne YYYY-MM-DD (nebo z ISO času, bere se jen den). Měsíc slovem, protože „12. 1.“
 * na konci věty dělá dvě tečky za sebou.
 */
export function dayInWords(day: string): string {
  const [, month, date] = day.slice(0, 10).split("-").map(Number);
  return `${date}. ${MONTHS[month - 1]}`;
}

/** Kdy jde příchod domluvit. `null` = jen hned: sezóna už skončila, nebo její konec není znám. */
export function arrivalWindow(gameDate: string, seasonEnd: string | null | undefined): ArrivalWindow | null {
  const today = gameDate.slice(0, 10);
  const latest = seasonEnd?.slice(0, 10);
  if (!latest || !ISO_DAY.test(latest) || !ISO_DAY.test(today) || today > latest) return null;
  const earliest = new Date(Date.parse(`${today}T00:00:00Z`) + ARRIVAL_MIN_DAYS * 86_400_000).toISOString().slice(0, 10);
  return { earliest, latest };
}

/** `arrival` z těla požadavku: prázdné = hned, jinak ARRIVAL_AFTER_SEASON nebo skutečný den. */
export function parseArrival(value: unknown): { ok: true; arrival: string | null } | { ok: false } {
  if (value === undefined || value === null || value === "") return { ok: true, arrival: null };
  if (value === ARRIVAL_AFTER_SEASON) return { ok: true, arrival: ARRIVAL_AFTER_SEASON };
  if (typeof value !== "string" || !ISO_DAY.test(value)) return { ok: false };
  const parsed = new Date(`${value}T00:00:00Z`);
  // 30. února projde tvarem, ale Date ho přetočí na březen.
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? { ok: true, arrival: value } : { ok: false };
}

/** Proč na tenhle termín příchod domluvit nejde, nebo null. */
export function arrivalError(arrival: string | null | undefined, window: ArrivalWindow | null): string | null {
  if (!arrival) return null;
  if (!window) return "Sezóna už skončila, hráč může přijít jen hned.";
  if (arrival === ARRIVAL_AFTER_SEASON) return null;
  if (window.earliest > window.latest) return `Sezóna končí ${dayInWords(window.latest)}, hráč může přijít jen hned, nebo po sezóně.`;
  if (arrival < window.earliest) return `Hráč může přijít nejdřív ${dayInWords(window.earliest)}, nebo hned.`;
  if (arrival > window.latest) return `Sezóna končí ${dayInWords(window.latest)}. Na pozdější příchod zvol „po sezóně“.`;
  return null;
}

/** „hned“, „po sezóně“, „12. ledna“ */
export function arrivalLabel(arrival: string | null | undefined): string {
  if (!arrival) return "hned";
  return arrival === ARRIVAL_AFTER_SEASON ? "po sezóně" : dayInWords(arrival);
}

const kc = (v: number) => v.toLocaleString("cs-CZ");

/** Jeden řádek do seznamů: „45 000 Kč · záloha 13 500 + 3× 10 500 · 15 % z dalšího prodeje". */
export function formatTermsSummary(t: TransferTerms): string {
  const s = transferSchedule(t);
  const parts = [`${kc(t.amount)} Kč`];
  if (t.installments > 0) parts.push(`záloha ${kc(s.upfront)} + ${s.installments}× ${kc(s.installmentAmount)}`);
  if (t.sellOnPct > 0) parts.push(`${t.sellOnPct} % z dalšího prodeje`);
  if (t.arrival) parts.push(`hráč přijde ${arrivalLabel(t.arrival)}`);
  return parts.join(" · ");
}

/** Podmínky z řádku `transfer_offers` / `transfer_offer_events`; staré řádky = jednorázově. */
export function termsFromRow(
  row: { upfront_pct?: number | null; installments?: number | null; sell_on_pct?: number | null; arrival?: string | null },
  amount: number,
): TransferTerms {
  return {
    amount,
    upfrontPct: row.upfront_pct ?? 100,
    installments: row.installments ?? 0,
    sellOnPct: row.sell_on_pct ?? 0,
    ...(row.arrival ? { arrival: row.arrival } : {}),
  };
}
