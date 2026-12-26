/** Peníze z okresního plesu: lístky, cena do tomboly a její výtěžek. Schopnosti zaměstnanců jsou 0 až 20. */

import type { EventChoice } from "../events/district-event";

/** Kolik má klub z prodaného lístku; zbytek jde na sál a kapelu. */
export const TICKET_INCOME = 50;
/** Kolik se za jeden prodaný lístek utratí za losy. */
export const RAFFLE_PER_TICKET = 30;
/** Hodnota ceny do tomboly. */
export const RAFFLE_GIFTS = [0, 500, 1500] as const;
export type RaffleGift = (typeof RAFFLE_GIFTS)[number];
/** Pořádná cena: host u stolu ji ocení. */
export const BIG_GIFT: RaffleGift = 1500;

const TICKET_SHARE = 0.1;
const TICKETS_MIN = 10;
const TICKETS_MAX = 60;

/** 20 až 50 % podle schopnosti zaměstnance. */
const staffShare = (effectiveness: number) => 0.2 + 0.3 * (Math.max(0, Math.min(20, effectiveness)) / 20);

export function isRaffleGift(value: unknown): value is RaffleGift {
  return (RAFFLE_GIFTS as readonly unknown[]).includes(value);
}

/**
 * Kolik lístků klub prodá. Bez trenéra na plese neprodá nic, ledaže má šéfa fanklubu:
 * ten jich pak prodá polovinu toho, co by prodal s klukama.
 */
export function ticketsSold(input: { averageAttendance: number | null; fanLeader: number | null; choice: EventChoice | null }): number {
  const base = Math.max(TICKETS_MIN, Math.min(TICKETS_MAX, Math.round((input.averageAttendance ?? 0) * TICKET_SHARE)));
  const goes = input.choice === "with_players" || input.choice === "alone";
  if (!goes && input.fanLeader === null) return 0;
  const boost = input.fanLeader === null ? 1 : 1 + staffShare(input.fanLeader);
  const share = input.choice === "with_players" ? 1 : input.choice === "alone" ? 2 / 3 : 1 / 2;
  return Math.round(base * boost * share);
}

/** Kolik klub za cenu do tomboly zaplatí. Ekonom ji sežene levněji. */
export function giftCost(gift: RaffleGift, economist: number | null): number {
  if (economist === null) return gift;
  return Math.round((gift * (1 - staffShare(economist))) / 10) * 10;
}

/** Kolikrát se klubu cena nejvýš vrátí. Bez stropu by jediný dárce shrábl celou tombolu, i přes 30 000 Kč. */
export const RAFFLE_MAX_RETURN = 3;

/** Výtěžek tomboly podle hodnoty cen, nejvýš trojnásobek ceny. Rozdělí se přesně, zbylé koruny dostanou největší zbytky. */
export function splitRaffle(totalTickets: number, gifts: Array<{ teamId: string; gift: number }>): Map<string, number> {
  const donors = gifts.filter((g) => g.gift > 0);
  const value = donors.reduce((sum, g) => sum + g.gift, 0);
  const total = Math.min(totalTickets * RAFFLE_PER_TICKET, value * RAFFLE_MAX_RETURN);
  if (!value) return new Map();
  const shares = donors.map((g) => {
    const exact = (total * g.gift) / value;
    return { teamId: g.teamId, amount: Math.floor(exact), rest: exact - Math.floor(exact) };
  });
  let left = total - shares.reduce((sum, s) => sum + s.amount, 0);
  for (const share of [...shares].sort((a, b) => b.rest - a.rest || a.teamId.localeCompare(b.teamId))) {
    if (left <= 0) break;
    share.amount++;
    left--;
  }
  return new Map(shares.map((s) => [s.teamId, s.amount]));
}
