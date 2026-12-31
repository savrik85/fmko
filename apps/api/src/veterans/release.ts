/** Pustit, nebo nepustit: otázka klubům, jejich odpověď v Telefonu a co udělá s hráčem. */

import { systemMessageStmts } from "../events/district-event-db";
import { money } from "../golden-carp/store";
import type { Outcome } from "./election";
import { CUP_LINK, messageClub } from "./notify";
import { APPEARANCE_FEE, SQUAD_SIZE, travellingSquad } from "./rules";
import { CONTACT, HUMAN_CLUB, loadPool, PARTICIPANT_PREFIX, SELECT_SQUAD, SQUAD_STILL_PLAYS, type CupRow, type PoolPlayer, type SquadRow, type VeteranEnv } from "./store";
import { loadNominated, withDecisions, type NominatedRow } from "./travel";

/** O kolik rozhodnutí klubu pohne hráči náladou. Bez odpovědi hráč jede a nálada se nemění. */
const MOOD = { released: 6, refused: -8 } as const;

export interface AskedPlayer { id: string; name: string; reserve: boolean }

const OPTION_PREFIX = "vet|";
const encode = (choices: Array<[string, boolean]>) => OPTION_PREFIX + choices.map(([id, go]) => `${id}=${go ? 1 : 0}`).join("|");

function decode(optionId: string | null): Map<string, boolean> | null {
  if (!optionId?.startsWith(OPTION_PREFIX)) return null;
  return new Map(optionId.slice(OPTION_PREFIX.length).split("|").map((part) => {
    const at = part.lastIndexOf("=");
    return [part.slice(0, at), part.slice(at + 1) === "1"];
  }));
}

export function releaseOptions(players: readonly AskedPlayer[]): Array<{ id: string; label: string; text: string }> {
  const all = (go: boolean) => encode(players.map((p) => [p.id, go]));
  if (players.length === 1) {
    return [{ id: all(true), label: "Pustit", text: "Klidně ať jede." }, { id: all(false), label: "Nepustit", text: "Nepustím ho, potřebuju ho doma." }];
  }
  const single = players.length === 2
    ? players.map((p) => ({ id: encode(players.map((x) => [x.id, x.id === p.id])), label: `Jen ${p.name}`, text: `Pojede jen ${p.name}.` }))
    : [];
  return [
    { id: all(true), label: players.length === 2 ? "Pustit oba" : "Pustit všechny", text: "Klidně ať jedou." },
    ...single,
    { id: all(false), label: "Nepustit nikoho", text: "Nepustím nikoho, potřebuju je doma." },
  ];
}

function listNames(players: readonly AskedPlayer[]): string {
  const names = players.map((p) => (p.reserve ? `${p.name} (náhradník)` : p.name));
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} a ${names[names.length - 1]}`;
}

function askText(squadName: string, players: readonly AskedPlayer[]): string {
  const one = players.length === 1;
  return `Do výběru tvojí ligy (${squadName}) ${one ? "je nominovaný" : "jsou nominovaní"} ${listNames(players)}. ${one ? "Pustíš ho?" : "Pustíš je?"} `
    + `Za každý ${one ? "jeho" : "jejich"} zápas dostane klub ${money(APPEARANCE_FEE)}, v obci mu stoupne přízeň a mladí se od ${one ? "něj" : "nich"} na tréninku víc naučí. `
    + `Kdo hrál, nejde po sezóně do „Kdo zůstane?“. Koho nepustíš, toho to naštve. Rozmyslet se můžeš kdykoli, bez odpovědi ${one ? "jede" : "jedou"}.`;
}

const asked = (row: NominatedRow, pool: readonly PoolPlayer[]): AskedPlayer =>
  ({ id: row.player_id, name: pool.find((p) => p.playerId === row.player_id)?.name ?? "", reserve: row.place > SQUAD_SIZE });

/**
 * Srovná nominace se skutečností a zeptá se klubů, kterých se to týká: po přestupu rozhoduje nový klub od začátku,
 * a když náhradníci dojdou, přibude na konec další hráč ligy. Opakovaně se na nikoho neptá dvakrát.
 */
export async function askClubs(env: VeteranEnv, cup: CupRow, now: Date): Promise<number> {
  if (cup.status !== "playing") return 0;
  const squads = (await env.DB.prepare(`${SELECT_SQUAD} WHERE s.cup_id = ? AND ${SQUAD_STILL_PLAYS}`).bind(cup.id).all<SquadRow>()).results;
  let sent = 0;
  for (const squad of squads) sent += await askSquad(env, cup, squad, now);
  return sent;
}

/** Klubům, jejichž výběr má odehráno, zavře vlákno v Telefonu. Tlačítka „Pustit“ a „Nepustit“ by už nic neudělala. */
export async function closeThreads(db: D1Database, cupId: string): Promise<void> {
  await db.prepare(
    `UPDATE conversations SET ai_thread_active = 0 WHERE ai_thread_active = 1 AND id IN (
       SELECT '${PARTICIPANT_PREFIX}' || s.cup_id || '-' || t.id FROM veteran_squads s JOIN veteran_cups c ON c.id = s.cup_id JOIN teams t ON t.league_id = s.league_id
        WHERE s.cup_id = ? AND (c.status IN ('finished','cancelled') OR NOT ${SQUAD_STILL_PLAYS}))`,
  ).bind(cupId).run();
}

async function askSquad(env: VeteranEnv, cup: CupRow, squad: SquadRow, now: Date): Promise<number> {
  const db = env.DB;
  const pool = await loadPool(db, squad.league_id);
  const clubOf = new Map(pool.map((p) => [p.playerId, p.clubId]));
  let nominated = await loadNominated(db, squad.id);

  const moved = nominated.filter((r) => clubOf.has(r.player_id) && clubOf.get(r.player_id) !== r.team_id);
  const travelling = travellingSquad(nominated.map((r) => r.player_id), withDecisions(pool, nominated));
  const extra = travelling.filter((id) => !nominated.some((r) => r.player_id === id));
  const last = Math.max(0, ...nominated.map((r) => r.place));
  const changes = [
    ...moved.map((r) => db.prepare(
      "UPDATE veteran_players SET team_id = ?, release = 'asked', decided_by = NULL, decided_at = NULL, asked_at = NULL, mood = 0 WHERE squad_id = ? AND player_id = ?",
    ).bind(clubOf.get(r.player_id)!, squad.id, r.player_id)),
    ...extra.map((id, i) => db.prepare(
      `INSERT INTO veteran_players (squad_id, player_id, team_id, position, place) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (squad_id, player_id) DO UPDATE SET place = excluded.place`,
    ).bind(squad.id, id, clubOf.get(id)!, pool.find((p) => p.playerId === id)!.position, last + i + 1)),
  ];
  if (changes.length) {
    await db.batch(changes);
    nominated = await loadNominated(db, squad.id);
  }

  const waiting = nominated.filter((r) => !r.asked_at && clubOf.has(r.player_id));
  if (!waiting.length) return 0;
  const humans = new Set((await db.prepare(`SELECT t.id FROM teams t JOIN leagues l ON l.id = t.league_id WHERE t.league_id = ? AND ${HUMAN_CLUB}`)
    .bind(squad.league_id).all<{ id: string }>()).results.map((r) => r.id));
  const mark = (rows: NominatedRow[]) => rows.map((r) => db.prepare("UPDATE veteran_players SET asked_at = ? WHERE squad_id = ? AND player_id = ?").bind(now.toISOString(), squad.id, r.player_id));

  let sent = 0;
  for (const teamId of new Set(waiting.map((r) => r.team_id))) {
    const rows = waiting.filter((r) => r.team_id === teamId);
    // AI klub žádnou SMS nedostane, rozhodne jeho trenér v hodinovém běhu (ai-release.ts).
    if (!humans.has(teamId)) {
      await db.batch(mark(rows));
      continue;
    }
    const players = rows.map((r) => asked(r, pool));
    const fresh = await messageClub(env, cup.id, teamId, {
      step: `ask:${players.map((p) => p.id).sort().join("+")}`,
      body: askText(squad.name, players),
      metadata: { type: "veterans", options: releaseOptions(players) },
      also: mark(rows),
      push: { title: "👴 Výběr veteránů", body: `${listNames(players)}: pustíš ${players.length === 1 ? "ho" : "je"} do výběru?` },
    });
    if (fresh) sent++;
    else await db.batch(mark(rows));
  }
  return sent;
}

/** Rozhodnutí klubu o jeho hráči. Nálada se počítá od minulého rozhodnutí, přepínání ji nesčítá. */
export async function setRelease(
  db: D1Database, cup: CupRow, teamId: string, playerId: string, go: boolean, by: "coach" | "ai", now: Date,
): Promise<Outcome> {
  if (cup.status !== "playing") return { ok: false, error: "O puštění hráčů se teď nerozhoduje." };
  const row = await db.prepare(
    `SELECT vp.squad_id, vp.mood, ${SQUAD_STILL_PLAYS} AS plays FROM veteran_players vp JOIN veteran_squads s ON s.id = vp.squad_id JOIN players p ON p.id = vp.player_id
      WHERE s.cup_id = ? AND vp.player_id = ? AND vp.team_id = ? AND p.team_id = vp.team_id AND vp.place IS NOT NULL`,
  ).bind(cup.id, playerId, teamId).first<{ squad_id: string; mood: number; plays: number }>();
  if (!row) return { ok: false, error: "Tenhle hráč z tvého klubu ve výběru není." };
  if (!row.plays) return { ok: false, error: "Výběr už má letos odehráno." };
  const state = go ? "released" : "refused";
  const same = "squad_id = ? AND player_id = ? AND mood = ?";
  await db.batch([
    db.prepare(
      `UPDATE players SET life_context = json_set(life_context, '$.morale', MAX(0, MIN(100, COALESCE(json_extract(life_context, '$.morale'), 50) + ?)))
        WHERE id = ? AND EXISTS (SELECT 1 FROM veteran_players WHERE ${same})`,
    ).bind(MOOD[state] - row.mood, playerId, row.squad_id, playerId, row.mood),
    db.prepare(`UPDATE veteran_players SET release = ?, decided_by = ?, decided_at = ?, mood = ? WHERE ${same}`)
      .bind(state, by, now.toISOString(), MOOD[state], row.squad_id, playerId, row.mood),
  ]);
  return { ok: true };
}

/** Rozhodnutí vlastními slovy. null = není poznat. */
export function classifyRelease(text: string): boolean | null {
  const t = text.toLowerCase();
  const no = /(^|[^\p{L}])(ne|nepust\p{L}*|nepojed\p{L}*|nejed\p{L}*|ned[aá]m\p{L}*|nikdo|nikoho|z[uů]stan\p{L}*)(?=[^\p{L}]|$)/u.test(t);
  const yes = /(^|[^\p{L}])(ano|jo|jasn[eě]|klidn[eě]|jed(e|ou)|pojed(e|ou)|pust[ií]m\p{L}*|m[uů][žz](e|ou)|ber(te)?|ok)(?=[^\p{L}]|$)/u.test(t);
  return yes === no ? null : yes;
}

/** Odpověď trenéra ve vláknu Výběr veteránů: tlačítko, nebo vlastní slova. */
export async function handleVeteranReply(db: D1Database, convId: string, teamId: string, text: string, optionId: string | null, now: Date): Promise<void> {
  const conv = await db.prepare("SELECT participant_id FROM conversations WHERE id = ? AND team_id = ?").bind(convId, teamId).first<{ participant_id: string }>();
  if (!conv?.participant_id?.startsWith(PARTICIPANT_PREFIX)) return;
  const cup = await db.prepare("SELECT * FROM veteran_cups WHERE id = ?").bind(conv.participant_id.slice(PARTICIPANT_PREFIX.length)).first<CupRow>();
  const say = (body: string, metadata: Record<string, unknown> = CUP_LINK) => db.batch(systemMessageStmts(db, convId, CONTACT, body, true, metadata));
  if (cup?.status !== "playing") {
    await say("Teď po tobě nic nepotřebujeme. Co se ve výběru děje, najdeš na stránce soutěže.");
    return;
  }
  const mine = (await db.prepare(
    `SELECT vp.player_id AS id, p.first_name || ' ' || p.last_name AS name, vp.place > ${SQUAD_SIZE} AS reserve
       FROM veteran_players vp JOIN veteran_squads s ON s.id = vp.squad_id JOIN players p ON p.id = vp.player_id AND p.team_id = vp.team_id
      WHERE s.cup_id = ? AND vp.team_id = ? AND vp.place IS NOT NULL ORDER BY vp.place`,
  ).bind(cup.id, teamId).all<{ id: string; name: string; reserve: number }>()).results.map((r) => ({ ...r, reserve: !!r.reserve }));
  if (!mine.length) {
    await say("Nikdo z tvého klubu teď ve výběru není.");
    return;
  }
  const chosen = decode(optionId);
  const spoken = chosen ? null : classifyRelease(text);
  const verdict = mine.flatMap((p) => {
    const go = chosen ? chosen.get(p.id) : spoken ?? undefined;
    return go === undefined ? [] : [{ player: p, go }];
  });
  if (!verdict.length) {
    await say(`Nevím, jestli s ${mine.length === 1 ? "ním" : "nimi"} máme počítat: ${listNames(mine)}. Vyber jednu z možností.`, { type: "veterans", options: releaseOptions(mine) });
    return;
  }
  const failed: string[] = [];
  for (const v of verdict) {
    const result = await setRelease(db, cup, teamId, v.player.id, v.go, "coach", now);
    if (!result.ok) failed.push(result.error);
  }
  await say(failed[0] ?? confirmation(verdict));
}

function confirmation(verdict: Array<{ player: AskedPlayer; go: boolean }>): string {
  const going = verdict.filter((v) => v.go).map((v) => v.player.name);
  const staying = verdict.filter((v) => !v.go).map((v) => v.player.name);
  const change = "Když si to rozmyslíš, napiš, nebo to změň na stránce soutěže.";
  if (!staying.length) return `Díky, počítáme s nimi: ${going.join(", ")}.`.replace("s nimi", going.length === 1 ? "s ním" : "s nimi");
  if (!going.length) return `Škoda. Místo ${staying.length === 1 ? "něj pojede" : "nich pojede"} někdo jiný. ${change}`;
  return `Rozumím. Jede ${going.join(", ")}, doma zůstává ${staying.join(", ")}. ${change}`;
}
