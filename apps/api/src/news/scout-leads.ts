/**
 * Co redakce Zpravodaje ví o skautech klubů. Dozví se jen o části návštěv (`pressKnows`), o těch ale ví
 * přesně, kdo přijel a za kým. Ptá se na ně v rozhovorech (press-scandals.ts) a píše o nich
 * (scout-investigation.ts). O nabídkách ani o tom, jak skaut hráče ohodnotil, neví nic.
 */

import { joinCs } from "../analysis/squad-analysis-text";
import { assignmentPositions } from "../scouting/scout-work";
import { SCOUT_VISITS_SQL, pressKnows } from "../scouting/scout-sightings";
import type { Gender } from "../scouting/scout-sighting-texts";

interface PressClub { id: string; name: string; leagueId: string | null; human: boolean }

export interface Visitor extends PressClub {
  scoutGender: Gender;
  /** Posty, kvůli kterým klub skauta poslal; bez zadaného postu prázdné. */
  wanted: string[];
  /** Klub ho poslal přímo za tímhle hráčem. */
  targeted: boolean;
}

/** Hráč, za kterým v posledních týdnech jezdili cizí skauti. */
export interface ScoutStory {
  /** Nejnovější návštěva. */
  reportId: string;
  visitedAt: string;
  player: { id: string; name: string; position: string; isU21: boolean };
  /** Klub hráče, u U21 mateřský. */
  club: PressClub & { leagueId: string };
  /** Kluby, které za hráčem někoho poslaly, každý jednou, nejnovější návštěva první. */
  visitors: Visitor[];
}

interface VisitRow {
  id: string; created_at: string; player_id: string; first_name: string; last_name: string; position: string; is_u21: number;
  club_id: string; club_name: string; club_league: string; club_user: string;
  scout_club_id: string; scout_club_name: string; scout_league: string | null; scout_user: string; scout_gender: string | null;
  wanted_position: string | null; wanted_positions: string | null; assignment_type: string | null;
}

/**
 * Návštěvy od `since`, o kterých se redakce dozvěděla, seskupené podle hráče; nejnovější příběh první.
 * Tipy z halového turnaje O zlatého kapra (hlášení bez úkolu) mezi ně nepatří, tam skauti nejezdí za hráčem.
 */
export async function loadScoutStories(db: D1Database, since: Date): Promise<ScoutStory[]> {
  const rows = await db.prepare(
    `SELECT r.id, r.created_at, p.id AS player_id, p.first_name, p.last_name, p.position, t.parent_team_id IS NOT NULL AS is_u21,
            c.id AS club_id, c.name AS club_name, c.league_id AS club_league, c.user_id AS club_user,
            s.id AS scout_club_id, s.name AS scout_club_name, s.league_id AS scout_league, s.user_id AS scout_user,
            m.gender AS scout_gender, a.position AS wanted_position, a.positions AS wanted_positions, a.assignment_type
       FROM ${SCOUT_VISITS_SQL}
      WHERE r.created_at >= ? AND r.assignment_id IS NOT NULL AND c.id != s.id AND c.league_id IS NOT NULL AND COALESCE(l.waiting, 0) = 0
        AND COALESCE((SELECT sl.waiting FROM leagues sl WHERE sl.id = s.league_id), 0) = 0
      ORDER BY r.created_at DESC, r.id`,
  ).bind(since.toISOString().slice(0, 19) + "Z").all<VisitRow>();

  const stories = new Map<string, ScoutStory>();
  for (const r of rows.results) {
    if (!pressKnows(r.id)) continue;
    const story = stories.get(r.player_id) ?? {
      reportId: r.id, visitedAt: r.created_at,
      player: { id: r.player_id, name: `${r.first_name} ${r.last_name}`, position: r.position, isU21: r.is_u21 === 1 },
      club: { id: r.club_id, name: r.club_name, leagueId: r.club_league, human: r.club_user !== "ai" },
      visitors: [],
    };
    stories.set(r.player_id, story);
    if (story.visitors.some((v) => v.id === r.scout_club_id)) continue;
    story.visitors.push({
      id: r.scout_club_id, name: r.scout_club_name, leagueId: r.scout_league, human: r.scout_user !== "ai",
      scoutGender: r.scout_gender === "f" ? "f" : "m",
      wanted: assignmentPositions({ position: r.wanted_position, positions: r.wanted_positions }) ?? [],
      targeted: r.assignment_type === "player",
    });
  }
  return [...stories.values()];
}

/** Hotová věta pro rozhovor s trenérem klubu `clubId`; jména hráčů i klubů jen v 1. pádě. */
export function storyFact(story: ScoutStory, clubId: string): string {
  const { player, club, visitors } = story;
  const u21 = player.isU21 ? " z U21" : "";
  const from = club.id === clubId ? u21 : player.isU21 ? `${u21} klubu ${club.name}` : ` z klubu ${club.name}`;
  if (visitors.length > 1) {
    return `${player.name}${from} je v hledáčku, v posledních týdnech se na něj byli podívat skauti klubů ${joinCs(visitors.map((v) => v.name))}.`;
  }
  const came = visitors[0].scoutGender === "f" ? "byla podívat skautka" : "byl podívat skaut";
  return `${player.name}${from} je v hledáčku, nedávno se na něj ${came} klubu ${visitors[0].name}.`;
}
