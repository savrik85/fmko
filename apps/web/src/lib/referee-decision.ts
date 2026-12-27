/**
 * Co okno komisaře rozhodčích řekne k jednomu sudímu. Rozhoduje server, tady se
 * z jeho odpovědi skládá věta, aby tlačítko nikdy nezmizelo beze slova.
 */
import type { CourseKind, RefereeData, RefereeRow } from "@/app/(hra)/soutez/types";

const day = (iso: string) => new Date(iso).toLocaleDateString("cs", { day: "numeric", month: "numeric", year: "numeric", timeZone: "Europe/Prague" });

/** Proč teď sudímu nejde dát stopka, nebo null. Server hlídá totéž znovu. */
export function pauseBlocked(
  r: Pick<RefereeRow, "banned" | "pausedUntil">, d: Pick<RefereeData, "canPause" | "pauseReason" | "pauseFrom">,
): string | null {
  if (r.banned) return "Z listiny je vyškrtnutý, letos už píská jen U21.";
  if (r.pausedUntil !== null) return `Stopku už má, a to do ${r.pausedUntil}. kola.`;
  if (d.canPause) return null;
  return [d.pauseReason ?? "Stopku teď dát nejde.", d.pauseFrom ? `Půjde to od ${day(d.pauseFrom)}.` : null].filter(Boolean).join(" ");
}

/** „zkušenost +10“, u domácího kotle slovy, protože tam je cílem neutrál. */
export function gainText(kind: CourseKind, change: number): string {
  if (change === 0) return "už nic nepřinese";
  if (kind === "emotions") return `vliv domácího kotle o ${Math.abs(change)} blíž k neutrálu`;
  return `${kind === "rules" ? "zkušenost" : "kondice"} +${change}`;
}
