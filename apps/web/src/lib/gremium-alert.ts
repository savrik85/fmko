import { plural } from "./plural";

/** Co na trenéra čeká v grémiu, jednou větou: případy na stole, hlasy a zápisy, které ještě neviděl. */
export function gremiumAlert({ cases, toVote, unseenMeetings }: { cases: number; toVote: number; unseenMeetings: number }): string {
  const parts = [
    cases && `${cases} ${plural(cases, "případ", "případy", "případů")} na stole`,
    toVote && `${toVote} ${plural(toVote, "neodevzdaný hlas", "neodevzdané hlasy", "neodevzdaných hlasů")} před zasedáním`,
    unseenMeetings === 1 ? "nový zápis ze zasedání"
      : unseenMeetings && `${unseenMeetings} ${plural(unseenMeetings, "nový zápis", "nové zápisy", "nových zápisů")} ze zasedání`,
  ].filter(Boolean).join(", ");
  return parts.charAt(0).toUpperCase() + parts.slice(1);
}
