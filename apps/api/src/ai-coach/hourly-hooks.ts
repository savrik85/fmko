/**
 * Hodinová práce AI trenéra skládaná z více částí (přáteláky, odpovědi na nabídky, trh).
 *
 * Každá část exportuje funkci se stejným podpisem a zapíše se sem. Úloha `hourly`
 * z fronty je projde postupně; chyba jedné části nezastaví ostatní.
 */

import type { Bindings } from "../index";
import { friendliesHourlyHook } from "./friendlies";
import { incidentsHourlyHook } from "./incidents";
import { playerOffersHourlyHook } from "./player-offers";
import { priceInquiriesHourlyHook } from "./price-inquiries";
import type { AiCoachProfile } from "./profile";
import { seasonDuelsHourlyHook } from "./season-duels";
import { postMatchSpeechHourlyHook } from "./speech";
import { transferMarketHourlyHook } from "./transfer-market";
import { transferRepliesHourlyHook } from "./transfer-replies";
import { unrestHourlyHook } from "./unhappy-players";
import { weddingsHourlyHook } from "./weddings";
import { veteranReleaseHourlyHook } from "../veterans/ai-release";

export type HourlyHook = (env: Bindings, teamId: string, profile: AiCoachProfile, now: Date) => Promise<void>;

export interface HourlyHookEntry {
  name: string;
  run: HourlyHook;
}

// Odpovědi na nabídky před vlastními nákupy: klub nejdřív vyřídí, co mu kdo nabízí.
// Nespokojení hráči až po přestupech: odmítnutá nabídka z téže hodiny se řeší hned.
export const HOURLY_HOOKS: HourlyHookEntry[] = [
  { name: "transfer_replies", run: transferRepliesHourlyHook },
  // Dotazy na cenu (transfers/price-inquiry.ts): rychlá odpověď, nabídka za citovanou cenu projde hned.
  { name: "price_inquiries", run: priceInquiriesHourlyHook },
  { name: "transfer_market", run: transferMarketHourlyHook },
  { name: "friendlies", run: friendliesHourlyHook },
  { name: "unrest", run: unrestHourlyHook },
  { name: "incidents", run: incidentsHourlyHook },
  { name: "weddings", run: weddingsHourlyHook },
  { name: "season_duels", run: seasonDuelsHourlyHook },
  { name: "player_offers", run: playerOffersHourlyHook },
  // Proslov kabině do 12 hodin po zápase (messaging/match-speech.ts), jako u lidského trenéra.
  { name: "post_match_speech", run: postMatchSpeechHourlyHook },
  // Hráči nominovaní do výběru ligy (Liga veteránů): pustit, nebo nechat doma.
  { name: "veteran_release", run: veteranReleaseHourlyHook },
];
