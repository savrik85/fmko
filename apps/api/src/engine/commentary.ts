/**
 * FMK-34: Komentář zápasu ve stylu obecního rozhlasu. Věty jsou v commentary-templates.ts.
 *
 * Věta se vybírá podle toho, co se na hřišti opravdu stalo (`situationOf`): jak skončila střela,
 * co se zranilo, jestli gól vyrovnal nebo zvýšil. V jednom zápase se věta nezopakuje, dokud nejsou
 * použité všechny ostatní, a mezi koly se věty střídají po třetinách (`rotation`).
 */

import type { Rng } from "../generators/rng";
import type { MatchEvent } from "@okresni-masina/shared";
import {
  COMMENTARY, CROWD_REACTIONS, DISTRICT_COMMENTARY, DISTRICT_CROWD_REACTIONS, type Situation,
} from "./commentary-templates";

/** Na kolik dílů se pooly dělí: stejná věta se klubu vrátí nejdřív za tolik kol. */
const ROTATION_PARTS = 3;
/** O kolik gólů musí skončit zápas, aby to byl výprask. */
const BIG_WIN_MARGIN = 4;

export interface CommentaryOptions {
  /** Okres dějiště, kvůli místním větám. */
  district?: string;
  /** Číslo kola. Bez něj (pohár, přátelák) se díl poolu vylosuje. */
  rotation?: number;
  /** Vyřazovací zápas: po remíze následuje rozstřel. */
  shootoutAfterDraw?: boolean;
}

/** Sousední události téhož zápasu: co se stalo těsně před a po. */
interface EventNeighbours {
  previous?: MatchEvent;
  next?: MatchEvent;
}

const CHANCE_SITUATIONS: Record<string, Situation> = {
  "vedle": "chance_wide",
  "břevno": "chance_bar",
  "tyč": "chance_post",
  "chytil brankář": "chance_saved",
  "zblokováno": "chance_blocked",
};

const INJURY_SITUATIONS: Record<string, Situation> = {
  "natažený sval": "injury_muscle",
  "podvrtnutý kotník": "injury_ankle",
  "křeče": "injury_cramp",
  "koleno": "injury_knee",
  "naraženina": "injury_bruise",
};

/** `detail` události „special“, který má vlastní pool se stejným významem. */
const SPECIAL_SITUATIONS: Record<string, Situation> = {
  possession: "possession",
  block: "block",
  penalty_save: "penalty_save",
  gk_hero: "gk_hero",
  emergency_gk: "emergency_gk",
  injury_off: "injury_off",
  advantage: "advantage",
  argument: "argument",
  exhausted: "exhausted",
  hangover: "hangover",
  crowd: "crowd_event",
  half_time: "half_time",
  "plan:tactic": "plan_tactic",
  "plan:hardness": "plan_hardness",
};

/** Kope se hned po téhle události roh? */
function cornerFollows(event: MatchEvent, next: MatchEvent | undefined): boolean {
  return next?.type === "corner" && next.minute === event.minute;
}

function goalSituations(event: MatchEvent): Situation[] {
  switch (event.source) {
    case "penalty": return ["goal_penalty"];
    case "freekick": return ["goal_freekick"];
    case "corner": return ["goal_corner"];
    case "cross": return ["goal_cross"];
    case "scramble": return ["goal_scramble"];
    case "counter": return ["goal_counter"];
  }
  // Gól ze hry: obecné věty a k nim ty podle stavu po gólu.
  const [home, away] = (event.detail ?? "").split(":").map(Number);
  if (!Number.isFinite(home) || !Number.isFinite(away)) return ["goal_open"];
  const own = event.teamId === 1 ? home : away;
  const lead = own - (event.teamId === 1 ? away : home);
  const byScore: Situation = lead === 0 ? "goal_equalizer"
    : lead < 0 ? "goal_reduce"
    : lead > 1 ? "goal_extend"
    : own === 1 ? "goal_opening" : "goal_lead";
  return ["goal_open", byScore];
}

function setPieceMiss(event: MatchEvent): Situation {
  const text = event.description;
  if (event.detail === "header_missed") {
    if (text.includes("nad břevno")) return "header_over";
    if (text.includes("chytil brankář")) return "header_saved";
    return text.includes("zblokováno") ? "header_blocked" : "header_wide";
  }
  if (text.includes("do zdi")) return "freekick_wall";
  if (text.includes("nad břevno")) return "freekick_over";
  return text.includes("vyráží") ? "freekick_saved" : "freekick_wide";
}

function cardSituation(event: MatchEvent): Situation {
  const text = event.description;
  if (event.detail === "red") {
    if (text.startsWith("Druhá žlutá")) return "red_second";
    return text.includes("nikdo neví za co") ? "red_wrong" : "red_direct";
  }
  if (text.includes("za protesty")) return "yellow_protest";
  return text.startsWith("Jen žlutá") ? "yellow_lenient" : "yellow_foul";
}

function substitutionSituation(event: MatchEvent, previous: MatchEvent | undefined): Situation | null {
  const text = event.description;
  // Brankář za vyloučeného gólmana: věta z enginu říká i to, kdo jde ven.
  if (text.includes("do brány")) return null;
  if (text.startsWith("Plánované")) return "sub_planned";
  if (text.startsWith("Taktické")) return "sub_attack";
  const replacesInjured = previous?.type === "injury" && previous.minute === event.minute && previous.teamId === event.teamId;
  return replacesInjured ? "sub_injury" : "sub_tired";
}

function fullTimeSituation(event: MatchEvent, home: number, away: number, options: CommentaryOptions): Situation {
  if (home === away && options.shootoutAfterDraw) return "full_time_shootout";
  if (event.detail?.includes("poor_referee")) return "full_time_poor_referee";
  if (home === away) return "full_time_draw";
  return Math.abs(home - away) >= BIG_WIN_MARGIN ? "full_time_big_win" : "full_time_win";
}

/**
 * Situace, ze kterých se věta losuje. `null` = platí popis z enginu: sporné verdikty a incidenty
 * počasí nesou celou větu už v `description`.
 */
function situationOf(
  event: MatchEvent, home: number, away: number, options: CommentaryOptions, { previous, next }: EventNeighbours,
): Situation[] | null {
  const detail = event.detail ?? "";
  switch (event.type) {
    case "goal": return goalSituations(event);
    case "assist": return ["assist"];
    case "corner": return ["corner"];
    case "foul": return ["foul"];
    case "penalty": return ["penalty_awarded"];
    case "freekick": return [detail === "direct" ? "freekick_direct" : "cross"];
    case "card": return [cardSituation(event)];
    case "injury": return [INJURY_SITUATIONS[detail] ?? "injury_other"];
    case "substitution": {
      const situation = substitutionSituation(event, previous);
      return situation && [situation];
    }
    case "chance": {
      if (detail === "penalty_missed" || detail === "penalty_saved") return [detail];
      if (detail === "header_missed" || detail === "freekick_missed") return [setPieceMiss(event)];
      const situation = CHANCE_SITUATIONS[detail];
      if (!situation) return null;
      return [situation === "chance_wide" && cornerFollows(event, next) ? "chance_wide_corner" : situation];
    }
    case "special": {
      if (detail.startsWith("full_time")) return [fullTimeSituation(event, home, away, options)];
      if (detail.startsWith("Dorazil až")) return ["late"];
      if (detail === "save") {
        if (cornerFollows(event, next)) return ["save_corner"];
        return [event.description.includes("kluzký") ? "save_slippery" : "save"];
      }
      const situation = SPECIAL_SITUATIONS[detail];
      return situation ? [situation] : null;
    }
  }
}

/** Losuje věty jednoho zápasu a pamatuje si, které už zazněly. */
class LinePicker {
  private readonly used = new Map<string, number>();
  private readonly part: number;

  constructor(private readonly rng: Rng, rotation: number | undefined) {
    this.part = rotation === undefined ? rng.int(0, ROTATION_PARTS - 1) : Math.abs(rotation) % ROTATION_PARTS;
  }

  pick(pools: readonly (readonly string[])[]): string {
    const lines = pools.flatMap((pool) => pool.map((text, i) => ({ text, onTurn: i % ROTATION_PARTS === this.part })));
    const least = Math.min(...lines.map((line) => this.used.get(line.text) ?? 0));
    const freshest = lines.filter((line) => (this.used.get(line.text) ?? 0) === least);
    const onTurn = least === 0 ? freshest.filter((line) => line.onTurn) : [];
    const { text } = this.rng.pick(onTurn.length > 0 ? onTurn : freshest);
    this.used.set(text, least + 1);
    return text;
  }
}

interface MatchInfo {
  homeName: string;
  awayName: string;
  homeScore: number;
  awayScore: number;
}

function renderEvent(picker: LinePicker, event: MatchEvent, match: MatchInfo, options: CommentaryOptions, neighbours: EventNeighbours): string {
  const { homeName, awayName, homeScore, awayScore } = match;
  const situations = situationOf(event, homeScore, awayScore, options, neighbours);
  if (!situations) return event.description;

  const { district } = options;
  const local = district ? DISTRICT_COMMENTARY[district] : undefined;
  const template = picker.pick(situations.flatMap((s) => [COMMENTARY[s], local?.[s] ?? []]));
  const homeWon = homeScore > awayScore;

  // Nahrazuje se funkcí, ať se „$“ ve jméně klubu nebere jako zástupný znak.
  const values: Record<string, () => string> = {
    player: () => event.playerName,
    team: () => (event.teamId === 1 ? homeName : awayName),
    score: () => `${homeScore}:${awayScore}`,
    winner: () => (homeWon ? homeName : awayName),
    loser: () => (homeWon ? awayName : homeName),
    order: () => event.description.match(/„([^"“]+)["“]/)?.[1] ?? "",
    crowd: () => picker.pick([CROWD_REACTIONS, (district && DISTRICT_CROWD_REACTIONS[district]) || []]),
  };
  return template.replace(/\{(\w+)\}/g, (placeholder, key: string) => values[key]?.() ?? placeholder);
}

/** Komentář k jedné události. V zápase použij `generateMatchCommentary`, ta hlídá opakování. */
export function generateCommentary(
  rng: Rng,
  event: MatchEvent,
  homeName: string,
  awayName: string,
  homeScore: number,
  awayScore: number,
  options: CommentaryOptions = {},
): string {
  return renderEvent(new LinePicker(rng, options.rotation), event, { homeName, awayName, homeScore, awayScore }, options, {});
}

/** Komentář celého zápasu, jeden řádek na událost ve stejném pořadí. */
export function generateMatchCommentary(
  rng: Rng,
  events: MatchEvent[],
  homeName: string,
  awayName: string,
  options: CommentaryOptions = {},
): string[] {
  const picker = new LinePicker(rng, options.rotation);
  let homeScore = 0;
  let awayScore = 0;

  return events.map((event, i) => {
    if (event.type === "goal") {
      const scores = event.detail?.split(":").map(Number);
      if (scores?.length === 2) [homeScore, awayScore] = scores;
    }
    const line = renderEvent(picker, event, { homeName, awayName, homeScore, awayScore }, options, { previous: events[i - 1], next: events[i + 1] });
    // Oddělovač minuty čte web (stránka zápasu i záznam) regulárním výrazem.
    return `${event.minute}' — ${line}`;
  });
}
