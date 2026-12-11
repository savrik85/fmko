/** Událost zápasu tak, jak ji vrací API (`matches.events`), jen pole, podle kterých se vybírá. */
export interface TimelineEventLike {
  type: string;
  detail?: string;
}

/** Patří událost do průběhu zápasu (Celý průběh na stránce zápasu)? */
export function isTimelineEvent(e: TimelineEventLike): boolean {
  return ["goal", "card", "injury", "substitution", "penalty"].includes(e.type)
    // Penalta patří do průběhu i když skončí zahozením — jinak by z timeline
    // zmizelo, jak dopadla, a divák by u nařízené penalty zůstal viset.
    || (e.type === "chance" && (e.detail === "penalty_missed" || e.detail === "penalty_saved"))
    // Sporný verdikt patří do průběhu — bez něj by v timeline chyběl důvod, proč
    // gól neplatil nebo odkud se vzala penalta.
    || (e.type === "special" && !!e.detail?.startsWith("ref_error:"))
    // Pokyn z lavičky mění taktiku nebo tvrdost uprostřed zápasu. Bez něj by
    // divák viděl jen následky a nevěděl, odkud se vzaly.
    || (e.type === "special" && !!e.detail?.startsWith("plan:"))
    // Zraněný, za kterého už nešlo střídat, odešel bez náhrady a tým dohrál
    // v oslabení. Bez toho by v průběhu bylo jen zranění bez střídání.
    || (e.type === "special" && e.detail === "injury_off");
}
