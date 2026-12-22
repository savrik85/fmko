/** Pruh s komentářem: nálada a zvýrazněné začátky vět. Bez Reactu, ať jde vybírat i v testu. */
export type StripTone = "goal" | "attacking" | "card" | "injury" | "chance" | "penalty" | null;

/** Zvýrazněný začátek věty („GÓÓÓL!“). */
export interface StripLead { text: string; className: string }
export const STRIP_LEAD = {
  goal: "font-[800] text-green-600 text-xl mr-2", failed: "font-[800] text-red-500 text-xl mr-2", missed: "font-bold text-red-400 mr-1", card: "font-bold text-yellow-500 mr-1",
  injury: "font-bold text-red-500 mr-1", penalty: "font-[800] text-gold-600 text-xl mr-2", neutral: "font-bold text-pitch-600 mr-1",
} as const;
