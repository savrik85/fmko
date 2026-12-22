/**
 * O zlatého kapra: co se stane mezi zápasy. Večer před hracím dnem přijde nejvýš jedna příhoda na klub,
 * trenér má na odpověď noc i dopoledne, pak rozhodne kapitán. Každá volba má dopad na zápas nebo na náladu.
 */

import { createRng } from "../generators/rng";
import { logger } from "../lib/logger";
import { applyRelationEvent } from "../community/manager-relations";
import { ANSWER_UNTIL, pragueIso, restDay } from "./calendar";
import type { Fours } from "./engine";
import { loadSquad, NO_DAY, resolveRoster, type TeamDay } from "./play";
import type { DayEffect } from "./roster";
import { CARP_TITLE, isAiClub, loadEntrants, M, money, payOnce, seedOf, sendCaretakerMessage, type CarpRow, type EntrantRow } from "./store";

export type IncidentKind = "black_soles" | "cookies" | "mulled_wine" | "absence" | "raffle" | "new_year_eve";

export interface IncidentRow {
  id: string; carp_id: string; team_id: string; play_day: string; kind: IncidentKind; player_id: string | null;
  data: string | null; answer_until: string; choice: string | null; chosen_by: "coach" | "captain" | null; resolved_at: string | null;
}

interface IncidentData {
  playerName?: string;
  fours?: Fours<string>;
  adults?: string[];
  alcohol?: Record<string, number>;
  lenderTeamId?: string;
  lent?: boolean;
  prize?: string;
}

interface IncidentDef {
  text: (d: IncidentData) => string;
  options: Array<{ id: string; label: string }>;
  captain: string;
  /** Co správce odepíše na volbu trenéra. */
  done: Record<string, (d: IncidentData) => string>;
  /** Nálada celé soupisky po volbě. */
  morale?: Record<string, number>;
}

const TICKET_PRICE = 100;
const TICKETS: Record<string, number> = { none: 0, three: 3, ten: 10 };

export const INCIDENTS: Record<IncidentKind, IncidentDef> = {
  black_soles: {
    text: (d) => `Máme problém. ${d.playerName} má s sebou jen boty s černou podrážkou a v těch ho na palubovku nepustím. Co s ním?`,
    options: [{ id: "socks", label: "Bude hrát v ponožkách" }, { id: "bench", label: "Nebude hrát" }, { id: "borrow", label: "Půjčit boty jinde" }],
    captain: "socks",
    done: {
      socks: () => "Dobře, ale ať si dá pozor, v ponožkách to klouže.",
      bench: () => "Rozumím, oba zápasy prosedí. Na palubovku jde místo něj žolík.",
      borrow: () => "Zeptám se jiného trenéra. Když do 11:30 nikdo boty nepůjčí, hraje v ponožkách.",
    },
  },
  cookies: {
    text: () => "Máma vašeho kapitána tu nechala krabici cukroví. Na všechny to nevyjde. Komu ho dám?",
    options: [{ id: "first", label: "První čtveřici" }, { id: "second", label: "Druhé čtveřici" }, { id: "third", label: "Třetí čtveřici" }],
    captain: "first",
    done: { first: () => "Jasně, první čtveřice se cpe. Síly se jim vrátily.", second: () => "Druhá čtveřice děkuje. Síly se jim vrátily.", third: () => "Třetí čtveřice se na nás usmívá s plnou pusou. Síly se jim vrátily." },
  },
  mulled_wine: {
    text: () => "Před zápasy se na chodbě vaří svařák a vaši se po něm už ptají. Jeden uklidní ruku v zakončení, po dalších se plete míč pod nohama. Mladým do osmnácti nenaliju. Kolik jim mám dát?",
    options: [{ id: "none", label: "Nikomu nic" }, { id: "one", label: "Každému jeden" }, { id: "free", label: "Kolik chtějí" }],
    captain: "none",
    done: { none: () => "Dobře, dostanou čaj.", one: () => "Jeden na hlavu a dost. Rozumná volba.", free: () => "Já bych to teda nedělal, ale jak myslíte." },
    morale: { none: 0, one: 1, free: 3 },
  },
  absence: {
    text: (d) => `Volal ${d.playerName}, že na nejbližší dva zápasy asi nedorazí. Doma mají tchyni a řízky pro patnáct lidí. Mám mu něco vyřídit?`,
    options: [{ id: "let_go", label: "Ať zůstane doma" }, { id: "insist", label: "Ať přijede hrát" }],
    captain: "let_go",
    done: { let_go: () => "Vyřídím. Byl rád, zahraje si za něj někdo jiný.", insist: () => "Přijede, ale radost z toho neměl a řízků už snědl dost." },
  },
  raffle: {
    text: () => `U vchodu prodáváme tombolu, los stojí ${money(TICKET_PRICE)}. Vyhrát jde ${money(1500)}, sud piva, sada míčů a vysavač. Kolik losů vám mám nechat?`,
    options: [{ id: "none", label: "Žádný los" }, { id: "three", label: "Tři losy" }, { id: "ten", label: "Deset losů" }],
    captain: "none",
    done: { none: () => "Nevadí, třeba za rok." , three: (d) => raffleResult(d), ten: (d) => raffleResult(d) },
  },
  new_year_eve: {
    text: () => "Na Silvestra se nehraje, ale hned na Nový rok máte semifinále. Kluci se mě ptají, co jim na oslavu dovolíte. Co jim mám říct?",
    options: [{ id: "ban", label: "Nic, na Nový rok se hraje" }, { id: "midnight", label: "Do půlnoci a domů" }, { id: "free", label: "Ať si to užijí" }],
    captain: "midnight",
    done: {
      ban: () => "Vyřídím. Nadšení nebyli, ale na semifinále budou svěží.",
      midnight: () => "Do půlnoci, platí. Kdo rád pije, na Nový rok to trochu pocítí.",
      free: () => "To budou mít radost. Jak to bude vypadat na Nový rok, to radši nedomýšlím.",
    },
    morale: { ban: -3, midnight: 2, free: 5 },
  },
};

function raffleResult(d: IncidentData): string {
  const text: Record<string, string> = {
    cash: `Vyhráli jste ${money(1500)}! Peníze máte na účtu.`,
    keg: "Vyhráli jste sud piva! Kabina ho už narazila, nálada je výborná.",
    balls: "Vyhráli jste sadu míčů, posílám ji k vám do skladu.",
    vacuum: "Vyhráli jste vysavač. K fotbalu vám nepomůže, ale v kabině aspoň bude čisto.",
  };
  return text[d.prize ?? ""] ?? "Tentokrát nic, losy byly prázdné. Díky za podporu.";
}

const parseData = (row: Pick<IncidentRow, "data">): IncidentData => (row.data ? JSON.parse(row.data) as IncidentData : {});

function optionsFor(row: Pick<IncidentRow, "id" | "kind">) {
  return INCIDENTS[row.kind].options.map((o) => ({ id: `inc:${row.id}:${o.id}`, label: o.label, text: o.label }));
}

/** Do kdy čeká odpověď: v hrací den před poledním zápasem, na Silvestra až do večera. */
function answerDeadline(day: string, kind: IncidentKind): { at: string; label: string } {
  return kind === "new_year_eve"
    ? { at: pragueIso(day, 17, 30), label: "zítra do 17:30" }
    : { at: pragueIso(day, ANSWER_UNTIL.hour, ANSWER_UNTIL.minute), label: `zítra do ${ANSWER_UNTIL.hour}:${ANSWER_UNTIL.minute}` };
}

/** Příhoda klubu na den `day`, chodí večer předem. Opakované volání nic nepřidá (jedna na klub a den). */
export async function createIncident(db: D1Database, carp: CarpRow, entry: EntrantRow, day: string, dayIndex: number): Promise<boolean> {
  if (isAiClub(entry) || !entry.conv_id) return false;
  const rng = createRng(seedOf(`${carp.id}:${entry.team_id}:${day}`));
  const past = new Set((await db.prepare("SELECT kind FROM golden_carp_incidents WHERE carp_id = ? AND team_id = ?").bind(carp.id, entry.team_id).all<{ kind: string }>()).results.map((r) => r.kind));
  const squad = await loadSquad(db, carp.id, entry.team_id);
  const roster = resolveRoster(entry, squad);
  if (!roster) return false;
  const field = roster.fours.flat().map((id) => squad.find((p) => p.id === id)).filter((p) => p !== undefined);
  const listed = squad.filter((p) => [roster.keeper, ...roster.fours.flat(), ...roster.bench].includes(p.id));

  let kind: IncidentKind;
  if (day === restDay(carp.first_day)) kind = "new_year_eve";
  else if (dayIndex === 3) kind = "raffle";
  else {
    if (rng.random() > 0.65) return false;
    const pool = (["black_soles", "cookies", "mulled_wine", "absence"] as const).filter((k) => !past.has(k));
    if (pool.length === 0) return false;
    kind = rng.pick(pool);
  }
  const data: IncidentData = {};
  let playerId: string | null = null;
  if (kind === "black_soles" || kind === "absence") {
    // Boty si splete spíš nepořádník, doma zůstane spíš ten, komu je fotbal míň svatý.
    const key = kind === "black_soles" ? "discipline" : "workRate";
    const careless = [...field].sort((a, b) => Number(a.personality[key] ?? 50) - Number(b.personality[key] ?? 50)).slice(0, 3);
    const player = rng.pick(careless);
    playerId = player.id;
    data.playerName = player.name;
  } else if (kind === "cookies") data.fours = roster.fours;
  else if (kind === "mulled_wine") data.adults = listed.filter((p) => p.age >= 18).map((p) => p.id);
  else if (kind === "new_year_eve") data.alcohol = Object.fromEntries(listed.filter((p) => p.age >= 18).map((p) => [p.id, Number(p.personality.alcohol ?? 30)]));

  const id = `${carp.id}-${day}-${entry.team_id}`;
  const deadline = answerDeadline(day, kind);
  const res = await db.prepare(
    "INSERT OR IGNORE INTO golden_carp_incidents (id, carp_id, team_id, play_day, kind, player_id, data, answer_until) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  ).bind(id, carp.id, entry.team_id, day, kind, playerId, JSON.stringify(data), deadline.at).run();
  if (!res.meta.changes) return false;
  await sendCaretakerMessage(db, entry.conv_id, `${INCIDENTS[kind].text(data)} Dejte vědět ${deadline.label}.`, { type: "golden_carp", carpId: carp.id, options: optionsFor({ id, kind }) });
  return true;
}

export async function loadIncident(db: D1Database, id: string): Promise<IncidentRow | null> {
  return db.prepare("SELECT * FROM golden_carp_incidents WHERE id = ?").bind(id).first<IncidentRow>();
}

export async function openIncident(db: D1Database, carpId: string, teamId: string, now: Date): Promise<IncidentRow | null> {
  return db.prepare("SELECT * FROM golden_carp_incidents WHERE carp_id = ? AND team_id = ? AND choice IS NULL AND answer_until > ? ORDER BY play_day DESC LIMIT 1")
    .bind(carpId, teamId, now.toISOString()).first<IncidentRow>();
}

async function shiftMorale(db: D1Database, playerIds: string[], delta: number): Promise<void> {
  if (!delta || playerIds.length === 0) return;
  await db.prepare(
    `UPDATE players SET life_context = json_set(life_context, '$.morale', MAX(0, MIN(100, COALESCE(json_extract(life_context, '$.morale'), 50) + ?)))
      WHERE id IN (${playerIds.map(() => "?").join(",")})`,
  ).bind(delta, ...playerIds).run();
}

/** Zapíše volbu a provede její okamžité následky. Vrací text odpovědi, null = už je rozhodnuto. */
export async function decideIncident(db: D1Database, carp: CarpRow, row: IncidentRow, choice: string, by: "coach" | "captain", now: Date): Promise<string | null> {
  const def = INCIDENTS[row.kind];
  if (!def.options.some((o) => o.id === choice)) return null;
  const data = parseData(row);
  const tickets = row.kind === "raffle" ? TICKETS[choice] : 0;
  if (tickets > 0) {
    const team = await db.prepare("SELECT budget FROM teams WHERE id = ?").bind(row.team_id).first<{ budget: number }>();
    if ((team?.budget ?? 0) < tickets * TICKET_PRICE) return `Na ${tickets} losů teď na účtu nemáte. Kolik si jich vezmete?`;
    data.prize = drawRaffle(row.id, tickets);
  }
  // Cukroví dostane čtveřice, jak ji má trenér rozdělenou teď, ne jak byla, když zpráva odešla.
  if (row.kind === "cookies") {
    const entry = (await loadEntrants(db, carp.id)).find((e) => e.team_id === row.team_id);
    const roster = entry && resolveRoster(entry, await loadSquad(db, carp.id, row.team_id));
    if (roster) data.fours = roster.fours;
  }
  const claimed = await db.prepare(
    "UPDATE golden_carp_incidents SET choice = ?, chosen_by = ?, data = ?, resolved_at = ? WHERE id = ? AND choice IS NULL",
  ).bind(choice, by, JSON.stringify(data), now.toISOString(), row.id).run();
  if (!claimed.meta.changes) return null;

  const members = (await db.prepare("SELECT player_id FROM golden_carp_players WHERE carp_id = ? AND team_id = ?").bind(carp.id, row.team_id).all<{ player_id: string }>()).results.map((r) => r.player_id);
  await shiftMorale(db, members, def.morale?.[choice] ?? 0);
  if (row.kind === "absence" && row.player_id) await shiftMorale(db, [row.player_id], choice === "let_go" ? 3 : -5);
  if (tickets > 0) {
    await payOnce(db, row.team_id, "carp_raffle", -tickets * TICKET_PRICE, `${CARP_TITLE}: tombola, ${tickets} losů`, `${row.id}-tickets`, row.play_day);
    if (data.prize === "cash") await payOnce(db, row.team_id, "carp_raffle", 1500, `${CARP_TITLE}: výhra v tombole`, `${row.id}-prize`, row.play_day);
    if (data.prize === "keg") await shiftMorale(db, members, 4);
    if (data.prize === "balls") await db.prepare("UPDATE equipment SET balls = MAX(balls, 1), balls_condition = MIN(100, balls_condition + 30) WHERE team_id = ?").bind(row.team_id).run();
  }
  if (row.kind === "black_soles" && choice === "borrow") await askForShoes(db, carp, row, data);
  return def.done[choice](data);
}

/** Los 100 Kč, vyhrává zhruba každý sedmý. Z deseti losů se bere nejlepší výhra. */
export function drawRaffle(seed: string, tickets: number): string | undefined {
  const rng = createRng(seedOf(`${seed}:raffle`));
  const won = Array.from({ length: tickets }, () => {
    const r = rng.random();
    return r < 0.02 ? "cash" : r < 0.05 ? "keg" : r < 0.09 ? "balls" : r < 0.14 ? "vacuum" : null;
  });
  return ["cash", "keg", "balls", "vacuum"].find((p) => won.includes(p as never));
}

async function askForShoes(db: D1Database, carp: CarpRow, row: IncidentRow, data: IncidentData): Promise<void> {
  const others = (await loadEntrants(db, carp.id)).filter((e) => e.team_id !== row.team_id && !isAiClub(e) && e.conv_id);
  if (others.length === 0) return;
  const lender = createRng(seedOf(`${row.id}:lender`)).pick(others);
  const team = await db.prepare("SELECT name FROM teams WHERE id = ?").bind(row.team_id).first<{ name: string }>();
  await db.prepare("UPDATE golden_carp_incidents SET data = ? WHERE id = ?").bind(JSON.stringify({ ...data, lenderTeamId: lender.team_id }), row.id).run();
  await sendCaretakerMessage(db, lender.conv_id as string,
    `Mám na vás prosbu. ${data.playerName} z klubu ${team?.name ?? "soupeře"} má jen boty s černou podrážkou. Půjčíte mu na zítra jedny halové?`, {
      type: "golden_carp", carpId: carp.id,
      options: [{ id: `lend:${row.id}:yes`, label: "Půjčíme", text: "Jasně, půjčíme." }, { id: `lend:${row.id}:no`, label: "Nepůjčíme", text: "Bohužel, nemáme." }],
    });
}

/** Odpověď trenéra, kterého správce poprosil o boty. */
export async function answerLending(db: D1Database, row: IncidentRow, lenderTeamId: string, lend: boolean, now: Date): Promise<string> {
  const data = parseData(row);
  if (data.lenderTeamId !== lenderTeamId) return "Tohle už je vyřízené.";
  if (data.lent !== undefined) return "To už máme vyřízené, díky.";
  if (now.toISOString() >= row.answer_until) return "Už je pozdě, hraje v ponožkách. Ale díky.";
  const res = await db.prepare("UPDATE golden_carp_incidents SET data = json_set(data, '$.lent', json(?)) WHERE id = ? AND json_extract(data, '$.lent') IS NULL").bind(lend ? "true" : "false", row.id).run();
  if (!res.meta.changes) return "To už máme vyřízené, díky.";
  const borrower = await db.prepare("SELECT conv_id FROM golden_carp_entries WHERE carp_id = ? AND team_id = ?").bind(row.carp_id, row.team_id).first<{ conv_id: string | null }>();
  const lender = await db.prepare("SELECT name FROM teams WHERE id = ?").bind(lenderTeamId).first<{ name: string }>();
  if (borrower?.conv_id) {
    await sendCaretakerMessage(db, borrower.conv_id, lend
      ? `Boty jsou! Půjčil je klub ${lender?.name}. ${data.playerName} může hrát normálně.`
      : `S botami to nevyšlo, ${lender?.name} žádné navíc nemá. ${data.playerName} bude hrát v ponožkách.`);
  }
  if (lend) {
    await applyRelationEvent(db, lenderTeamId, row.team_id, { respect: 5, icon: "👟", text: `Na turnaji ${CARP_TITLE} půjčili soupeři halové boty` })
      .catch((e) => logger.warn({ module: M }, "vztah za půjčené boty", e));
  }
  return lend ? "Jste zlatí, hned mu je nesu." : "Nevadí, nějak si poradí.";
}

/** Po termínu rozhodne kapitán. */
export async function resolveOverdue(db: D1Database, carp: CarpRow, now: Date): Promise<number> {
  const rows = await db.prepare("SELECT * FROM golden_carp_incidents WHERE carp_id = ? AND choice IS NULL AND answer_until <= ?").bind(carp.id, now.toISOString()).all<IncidentRow>();
  for (const row of rows.results) {
    const def = INCIDENTS[row.kind];
    const said = await decideIncident(db, carp, row, def.captain, "captain", now);
    if (!said) continue;
    const entry = await db.prepare("SELECT conv_id FROM golden_carp_entries WHERE carp_id = ? AND team_id = ?").bind(carp.id, row.team_id).first<{ conv_id: string | null }>();
    const picked = def.options.find((o) => o.id === def.captain)?.label ?? "";
    if (entry?.conv_id) {
      await sendCaretakerMessage(db, entry.conv_id, `Odpověď od vás nepřišla, tak to rozhodl kapitán: ${picked[0].toLowerCase()}${picked.slice(1)}.`)
        .catch((e) => logger.warn({ module: M, teamId: row.team_id }, "SMS o rozhodnutí kapitána", e));
    }
  }
  return rows.results.length;
}

/** Co se dnes klubu stalo, přeložené pro zápas. Silvestr se počítá den poté. */
export async function dayOfTeam(db: D1Database, carp: CarpRow, teamId: string, day: string, previousDay: string): Promise<TeamDay> {
  const rows = await db.prepare("SELECT * FROM golden_carp_incidents WHERE carp_id = ? AND team_id = ? AND (play_day = ? OR (play_day = ? AND kind = 'new_year_eve'))")
    .bind(carp.id, teamId, day, previousDay).all<IncidentRow>();
  return rows.results.reduce<TeamDay>((acc, row) => mergeDay(acc, incidentEffect(row)), NO_DAY);
}

function mergeDay(a: TeamDay, b: TeamDay): TeamDay {
  return { absent: [...a.absent, ...b.absent], effects: { ...a.effects, ...b.effects }, legs: { ...a.legs, ...b.legs } };
}

export function incidentEffect(row: Pick<IncidentRow, "kind" | "choice" | "player_id" | "data">): TeamDay {
  const data = parseData(row);
  const choice = row.choice ?? INCIDENTS[row.kind].captain;
  const all = <T>(ids: string[], value: (id: string) => T): Record<string, T> => Object.fromEntries(ids.map((id) => [id, value(id)]));
  const player = row.player_id ?? "";
  switch (row.kind) {
    case "black_soles":
      if (choice === "bench") return { ...NO_DAY, absent: [player] };
      return choice === "borrow" && data.lent ? NO_DAY : { ...NO_DAY, effects: { [player]: { hall: -8 } } };
    case "cookies":
      return { ...NO_DAY, legs: all(data.fours?.[choice === "third" ? 2 : choice === "second" ? 1 : 0] ?? [], () => 15) };
    case "mulled_wine": {
      const effect: DayEffect | null = choice === "one" ? { finishing: 4 } : choice === "free" ? { finishing: 4, hall: -6 } : null;
      return effect ? { ...NO_DAY, effects: all(data.adults ?? [], () => effect) } : NO_DAY;
    }
    case "absence":
      return choice === "let_go" ? { ...NO_DAY, absent: [player] } : { ...NO_DAY, legs: { [player]: -12 } };
    case "new_year_eve": {
      const alcohol = data.alcohol ?? {};
      if (choice === "ban") return NO_DAY;
      return { ...NO_DAY, legs: all(Object.keys(alcohol), (id) => -Math.round(alcohol[id] / (choice === "free" ? 3 : 10))) };
    }
    default:
      return NO_DAY;
  }
}
