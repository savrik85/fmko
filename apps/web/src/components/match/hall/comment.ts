/** Pruh s komentářem k halovému zápasu: stejný jako v ligovém záznamu, jen s halovými událostmi. */
import { STRIP_LEAD, type StripLead, type StripTone } from "../strip";
import type { HallEvent } from "./scenes";

/** Jaký začátek věty zvýraznit. `cut` je tentýž výkřik na začátku hlášky ze serveru, ať nezazní dvakrát. */
const LEADS: Partial<Record<HallEvent["type"], StripLead & { cut?: RegExp }>> = {
  goal: { text: "GÓÓÓL!", className: STRIP_LEAD.goal, cut: /^GÓL! / },
  empty_net: { text: "GÓL DO PRÁZDNÉ!", className: STRIP_LEAD.goal, cut: /^GÓL( do prázdné)?! / },
  save: { text: "Zákrok!", className: STRIP_LEAD.neutral, cut: /^Zákrok! / },
  miss: { text: "Mimo!", className: STRIP_LEAD.missed },
  slip: { text: "Kiks!", className: STRIP_LEAD.missed, cut: /^Kiks! / },
  suspension: { text: "Vyloučení!", className: STRIP_LEAD.injury, cut: /^Vyloučení na dvě minuty: / },
  injury: { text: "Zranění!", className: STRIP_LEAD.injury },
  flying_keeper: { text: "Vabank!", className: STRIP_LEAD.penalty },
};
const TONE: Partial<Record<HallEvent["type"], StripTone>> = {
  goal: "goal", empty_net: "goal", miss: "chance", post: "chance", slip: "chance", suspension: "card", injury: "injury", flying_keeper: "penalty",
};

export const toneOf = (e: HallEvent): StripTone => TONE[e.type] ?? null;

export function lineOf(e: HallEvent): { lead: StripLead | null; text: string; weight: "bold" | "medium" | null } {
  // Tyč i břevno mají v hláškách vlastní výkřik, ostatní věty dostanou „TYČ!“.
  const bar = e.type === "post" ? /^(TYČ|BŘEVNO)! /.exec(e.text) : null;
  const found = e.type === "post" ? { text: `${bar?.[1] ?? "TYČ"}!`, className: STRIP_LEAD.missed, cut: /^(TYČ|BŘEVNO)! / } : LEADS[e.type];
  return {
    lead: found ? { text: found.text, className: found.className } : null,
    text: found?.cut ? e.text.replace(found.cut, "") : e.text,
    weight: e.type === "goal" || e.type === "empty_net" ? "bold" : e.type === "miss" || e.type === "post" || e.type === "slip" ? "medium" : null,
  };
}
