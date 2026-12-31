/**
 * Konec soutěže: pořadí skupin, odměna rozdělená podle startů, pohár, reputace a zpráva manažerům.
 * Závěr se smí utnout a pustit znovu, proto se ročník zavírá až úplně nakonec.
 */

import { runOnce } from "../events/event-steps";
import { money } from "../golden-carp/store";
import { logger } from "../lib/logger";
import { applyManagerAttrDelta } from "../lib/manager-attrs";
import { applyReputationDelta } from "../lib/reputation";
import { publishFinalNews } from "./news";
import { messageClub } from "./notify";
import { APPEARANCE_FEE, groupPrizes, splitPrize, WINNER_REPUTATION } from "./rules";
import { CUP_TITLE, HUMAN_CLUB, loadMatches, loadSquads, loadStarts, M, type CupRow, type SquadRow, type VeteranEnv } from "./store";
import { groupNumbers, groupTable } from "./table";

const PLACES = ["", "první", "druhý", "třetí", "čtvrtý", "pátý"];

/** `grouped` = ročník má víc skupin, vítěz skupiny tedy nevyhrál celou soutěž. */
interface Verdict { squad: SquadRow; place: number; prize: number; shares: Map<string, number>; starts: Map<string, number>; grouped: boolean }

/** Uzavře dohraný ročník. false = ještě se hraje. */
export async function finishCup(env: VeteranEnv, cup: CupRow, now: Date): Promise<boolean> {
  const db = env.DB;
  if (cup.status !== "playing") return false;
  const [squads, matches, starts] = await Promise.all([loadSquads(db, cup.id), loadMatches(db, cup.id), loadStarts(db, cup.id)]);
  if (matches.some((m) => m.status !== "simulated")) return false;

  const groups = groupNumbers(squads);
  const verdicts = groups.flatMap((group) => groupTable(squads, matches, group).map((row): Verdict => {
    const prizes = groupPrizes(group);
    const prize = row.place === 1 ? prizes.winner : row.place === 2 ? prizes.runnerUp : 0;
    const own = starts.get(row.squadId) ?? new Map<string, number>();
    return { squad: squads.find((s) => s.id === row.squadId)!, place: row.place, prize, starts: own, shares: splitPrize(prize, own), grouped: groups.length > 1 };
  }));
  const day = now.toISOString().slice(0, 10);
  for (const v of verdicts) {
    await payPrize(db, cup, v, day);
    if (v.place === 1) await rewardWinner(db, cup, v, day);
  }
  await sendResults(env, cup, verdicts);
  await publishFinalNews(env, cup, groups.map((group) => {
    const at = (place: number) => {
      const squad = verdicts.find((v) => v.squad.group_no === group && v.place === place)?.squad;
      return squad ? { name: squad.name, league: squad.league_name } : null;
    };
    const prizes = groupPrizes(group);
    return { group, winner: at(1)!, runnerUp: at(2), prize: prizes.winner, runnerUpPrize: prizes.runnerUp };
  }), now).catch((e) => logger.error({ module: M }, "závěrečný článek", e));
  await db.prepare("UPDATE veteran_cups SET status = 'finished', finished_at = ? WHERE id = ? AND status = 'playing'").bind(now.toISOString(), cup.id).run();
  logger.info({ module: M }, `${CUP_TITLE} sezóny ${cup.season_number} skončila, vítězové: ${verdicts.filter((v) => v.place === 1).map((v) => v.squad.name).join(", ")}`);
  return true;
}

/** Umístění výběru a podíly klubů v jedné dávce. */
async function payPrize(db: D1Database, cup: CupRow, v: Verdict, day: string): Promise<void> {
  await runOnce(db, cup.id, `prize:${v.squad.id}`, [
    db.prepare("UPDATE veteran_squads SET place = ?, prize = ? WHERE id = ?").bind(v.place, v.prize, v.squad.id),
    ...[...v.shares].flatMap(([clubId, share]) => [
      db.prepare(
        `INSERT INTO transactions (id, team_id, type, amount, balance_after, description, reference_id, game_date)
         SELECT ?, id, 'veteran_prize', ?, budget + ?, ?, ?, ? FROM teams WHERE id = ?`,
      ).bind(`${cup.id}-prize:${clubId}`, share, share, `${CUP_TITLE}: ${v.place}. místo výběru ${v.squad.name}`, `${cup.id}-prize`, day, clubId),
      db.prepare("UPDATE teams SET budget = budget + ? WHERE id = ?").bind(share, clubId),
    ]),
  ]);
}

/** Pohár a reputace klubům, které pomohly vyhrát, a trenérská reputace vedoucímu výběru. Opakování nic nezdvojí. */
async function rewardWinner(db: D1Database, cup: CupRow, v: Verdict, day: string): Promise<void> {
  const description = `${CUP_TITLE}: výběr ${v.squad.name} vyhrál${v.grouped ? " skupinu" : ""}`;
  for (const clubId of v.starts.keys()) {
    await addTrophy(db, cup, v, clubId);
    await applyReputationDelta(db, clubId, WINNER_REPUTATION.club, "veterans", description, { referenceId: `${cup.id}-winner-${clubId}`, gameDate: day });
  }
  if (v.squad.coach_team_id) {
    await applyManagerAttrDelta(db, v.squad.coach_team_id, "reputation", WINNER_REPUTATION.coach, "veterans", description,
      { referenceId: `${cup.id}-coach-${v.squad.coach_team_id}`, gameDate: day });
  }
}

async function addTrophy(db: D1Database, cup: CupRow, v: Verdict, clubId: string): Promise<void> {
  const row = await db.prepare("SELECT trophies FROM teams WHERE id = ?").bind(clubId).first<{ trophies: string | null }>();
  if (!row) return;
  let list: Array<Record<string, unknown>>;
  try {
    list = JSON.parse(row.trophies ?? "[]") as Array<Record<string, unknown>>;
  } catch (e) {
    // Nečitelnou vitrínu nepřepisovat, zmizely by dřívější trofeje.
    logger.error({ module: M, teamId: clubId }, "nečitelné trofeje, pohár z Ligy veteránů se do vitríny nezapsal", e);
    return;
  }
  if (list.some((x) => x.leagueId === cup.id)) return;
  list.push({
    seasonNumber: cup.season_number, leagueId: cup.id, place: 1,
    // Klubový web skládá větu „Vítěz soutěže <leagueName>“, výběr v ní nesmí chybět.
    leagueName: `${CUP_TITLE}${v.grouped ? ` (skupina ${v.squad.group_no})` : ""}, výběr ${v.squad.name}`,
    title: `${v.grouped ? "Vítěz skupiny" : "Vítěz"}: ${CUP_TITLE}, výběr ${v.squad.name}`,
  });
  await db.prepare("UPDATE teams SET trophies = ? WHERE id = ?").bind(JSON.stringify(list), clubId).run();
}

const startCount = (n: number) => `${n} ${n === 1 ? "start" : n < 5 ? "starty" : "startů"}`;

function resultText(v: Verdict, clubId: string): string {
  const starts = v.starts.get(clubId) ?? 0;
  const share = v.shares.get(clubId) ?? 0;
  const out = [v.place === 1
    ? `Výběr ${v.squad.name} vyhrál ${v.grouped ? "svou skupinu" : "Ligu veteránů"}!`
    : `${CUP_TITLE} končí, výběr ${v.squad.name} skončil ${v.grouped ? "ve skupině " : ""}${PLACES[v.place]}.`];
  if (v.prize > 0) {
    out.push(starts > 0
      ? `Tvůj klub za ${startCount(starts)} dostává ${money(share)} z odměny${v.place === 1 ? " a do vitríny přibyl pohár" : ""}.`
      : "Z tvého klubu ale nikdo nehrál, odměnu si rozdělí ti, kdo hráče poslali.");
  } else {
    out.push(`Na odměnu to nestačilo${starts > 0 ? `, za ${startCount(starts)} si ale tvůj klub vydělal ${money(starts * APPEARANCE_FEE)}` : ""}.`);
  }
  if (v.place === 1 && v.squad.coach_team_id === clubId) out.push("Výběr vedeš ty, takže stoupla i tvoje trenérská reputace.");
  return out.join(" ");
}

async function sendResults(env: VeteranEnv, cup: CupRow, verdicts: Verdict[]): Promise<void> {
  for (const v of verdicts) {
    const clubs = (await env.DB.prepare(`SELECT t.id FROM teams t JOIN leagues l ON l.id = t.league_id WHERE t.league_id = ? AND ${HUMAN_CLUB} ORDER BY t.id`)
      .bind(v.squad.league_id).all<{ id: string }>()).results;
    for (const club of clubs) {
      const body = resultText(v, club.id);
      await messageClub(env, cup.id, club.id, {
        step: "result", body, push: v.place === 1 ? { title: `🏆 Výběr ${v.squad.name} vyhrál ${v.grouped ? "skupinu" : "Ligu veteránů"}`, body } : undefined,
      });
    }
  }
}
