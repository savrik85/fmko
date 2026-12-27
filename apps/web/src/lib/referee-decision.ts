/**
 * Co okno komisaře rozhodčích řekne k jednomu sudímu. Rozhoduje server, tady se
 * z jeho odpovědi skládá věta, aby tlačítko nikdy nezmizelo beze slova.
 */
import type { CourseKind, RefereeData, RefereeRow } from "@/app/(hra)/soutez/types";

const day = (iso: string) => new Date(iso).toLocaleDateString("cs", { day: "numeric", month: "numeric", year: "numeric", timeZone: "Europe/Prague" });

const BANNED = "Z listiny je vyškrtnutý, ligu dospělých letos už nepíská.";

/** Proč teď sudímu nejde dát stopka, nebo null. Server hlídá totéž znovu. */
export function pauseBlocked(
  r: Pick<RefereeRow, "banned" | "pausedUntil" | "u21">, d: Pick<RefereeData, "canPause" | "pauseReason" | "pauseFrom">,
): string | null {
  if (r.banned) return BANNED;
  if (r.u21) return "Je přeřazený na U21, stopka by nic nezměnila.";
  if (r.pausedUntil !== null) return `Stopku už má, a to do ${r.pausedUntil}. kola.`;
  if (d.canPause) return null;
  return [d.pauseReason ?? "Stopku teď dát nejde.", d.pauseFrom ? `Půjde to od ${day(d.pauseFrom)}.` : null].filter(Boolean).join(" ");
}

/** Proč teď sudího nejde přeřadit na U21, nebo null. */
export function u21Blocked(
  r: Pick<RefereeRow, "banned" | "pausedUntil" | "u21" | "licence">, d: Pick<RefereeData, "u21">,
): string | null {
  if (r.banned) return BANNED;
  if (r.u21) return `Na U21 už je, nejpozději do ${r.u21.untilWeek}. kola.`;
  if (r.pausedUntil !== null) return `Nejdřív mu musí doběhnout stopka, má ji do ${r.pausedUntil}. kola.`;
  if (r.licence === "C") return "S licencí C má pískat jen U21, trest by nic nezměnil.";
  return d.u21.blocked;
}

export const comma = (n: number) => n.toFixed(2).replace(".", ",");

/** Jak je na tom přeřazený sudí s návratem k dospělým. */
export function u21Progress(term: NonNullable<RefereeRow["u21"]>, rule: Pick<RefereeData["u21"], "matches" | "grade">): string {
  if (term.average === null) return "Na U21 zatím bez zápasu.";
  return term.played < rule.matches
    ? `Na U21 má ${term.played} ze ${rule.matches} zápasů, průměr ${comma(term.average)}.`
    : `Poslední ${rule.matches} zápasy na U21 s průměrem ${comma(term.average)}, k návratu potřebuje ${comma(rule.grade)} nebo lepší.`;
}

/** Pod jménem v listině: za co trest je, u U21 i jak daleko má sudí k návratu. Vidí to celá soutěž. */
export function penaltyNote(
  r: Pick<RefereeRow, "banned" | "ban" | "pausedUntil" | "pausedFor" | "u21">, rule: Pick<RefereeData["u21"], "matches" | "grade">,
): string | null {
  const because = (reason?: string | null) => reason?.trim() ? `Důvod: ${reason.trim()}` : null;
  const parts = r.banned ? [r.ban?.voted ? "Odhlasovalo grémium." : null, because(r.ban?.reason)]
    : r.u21 ? [u21Progress(r.u21, rule), because(r.u21.reason)]
    : r.pausedUntil !== null ? [because(r.pausedFor)] : [];
  return parts.filter(Boolean).join(" ") || null;
}

/** „zkušenost +10“, u domácího kotle slovy, protože tam je cílem neutrál. */
export function gainText(kind: CourseKind, change: number): string {
  if (change === 0) return "už nic nepřinese";
  if (kind === "emotions") return `vliv domácího kotle o ${Math.abs(change)} blíž k neutrálu`;
  return `${kind === "rules" ? "zkušenost" : "kondice"} +${change}`;
}
