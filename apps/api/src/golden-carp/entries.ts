/**
 * O zlatého kapra: založení ročníku, pozvánky od správce haly, přihlášky a los.
 * Každý krok jde zopakovat: stav se posouvá podmíněným UPDATE, zápasy mají pevná id.
 */

import { logger } from "../lib/logger";
import { callCoachModel } from "../ai-coach/llm";
import { createNotification } from "../community/notifications";
import { pushEnvOf } from "../community/phone-push";
import { activeSeasonNumber } from "../transfers/unrest";
import { groupCode, type DrawTeam } from "../tournament/draw";
import { carpDates, ENTRY_FEE, GROUP_NAMES, kickoffFor, MATCHES_PER_DAY, pragueDay, VENUES, venueFor } from "./calendar";
import { carpGroupSchedule, drawCarpGroups, TEAMS } from "./format";
import { PRIZES, prizeMoney, SPONSOR } from "./prizes";
import {
  CARETAKER, CARP_PARTICIPANT_PREFIX, CARP_PATH, CARP_TITLE, isAiClub, latestCarp, loadEntrants, M, money, payFee, seedOf, sendCaretakerMessage,
  type CarpEnv, type CarpRow, type EntrantRow,
} from "./store";

const DRAW_CLAIM_MS = 15 * 60_000;
/** Kolik AI klubů se ptá modelu naráz; víc by narazilo na limity Workers AI. */
const AI_PARALLEL = 6;

const NOT_LETTER = "(?:^|[^\\p{L}])";
const END = "(?=$|[^\\p{L}])";
const DECLINE_RE = new RegExp(
  `${NOT_LETTER}(ne|nee+|nn|letos ne|tentokr[aá]t ne|nep[řr]ihl\\p{L}*|nejde\\p{L}*|nebude\\p{L}*|nehraje\\p{L}*|nem[aá]me|nem[uů][žz]e\\p{L}*|nedoraz\\p{L}*|odhla[sš]\\p{L}*|bez n[aá]s|vynech\\p{L}*|nepojede\\p{L}*)${END}`, "iu",
);
const REGISTER_RE = new RegExp(
  `${NOT_LETTER}(ano|jo|jj|jasn\\p{L}*|ur[čc]it\\p{L}*|p[řr]ihl\\p{L}*|hl[aá]s[ií]m\\p{L}*|jdem\\p{L}*|bereme|beru|budem\\p{L}*|doraz[ií]m\\p{L}*|po[čc][ií]tej\\p{L}*|zapi[šs]\\p{L}*|jsme tam|jsme v tom|m[aá]te n[aá]s|sem s t[ií]m|hrajem\\p{L}*|pojedem\\p{L}*|ok|oki|okej|plat[ií]|plat[ií]m)${END}`, "iu",
);

/** Odpověď na pozvánku. Odmítnutí má přednost („jo, ale letos ne“). Null = správce se doptá. */
export function classifyInviteReply(text: string): "register" | "decline" | null {
  const t = text.toLowerCase().replace(/\s+/g, " ").trim();
  if (!t) return null;
  if (DECLINE_RE.test(t)) return "decline";
  return REGISTER_RE.test(t) ? "register" : null;
}

/** Ročník se založí před Vánoci; po svátcích už ne. */
export async function ensureCarp(db: D1Database, now: Date): Promise<CarpRow | null> {
  const day = pragueDay(now);
  const year = Number(day.slice(0, 4));
  const existing = await latestCarp(db);
  if (existing && existing.year === year) return existing;
  // Finále se hraje 1. 1.: v lednu patří turnaj ještě k loňskému roku.
  if (existing && existing.status !== "finished" && existing.status !== "cancelled") return existing;
  if (day < `${year}-12-20` || day > `${year}-12-26`) return existing;
  const dates = carpDates(year);
  const season = (await activeSeasonNumber(db)) ?? 1;
  await db.prepare(
    "INSERT OR IGNORE INTO golden_carps (id, year, season_number, invite_at, deadline_at, first_day, entry_fee) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).bind(`carp-${year}`, year, season, now.toISOString(), dates.deadlineAt, dates.firstDay, ENTRY_FEE).run();
  return latestCarp(db);
}

export const PURSE = prizeMoney(ENTRY_FEE);
export const INVITE_TEXT = `Zdravím do kabiny! Posílám leták na náš vánoční turnaj ${CARP_TITLE}. Hraje se o ${money(PURSE.total)}, z toho ${money(PURSE.sponsor)} dává ${SPONSOR}. `
  + "Nastupují čtyři a gólman na 2× 10 minut, od 27. do 30. prosince je každý den jeden zápas ve 12:00 a druhý v 18:00, finále je 1. ledna. Každý odehraje aspoň osm zápasů. "
  + "U hry být nemusíte, všechno nastavíte předem a záznam si pustíte, kdy budete chtít. Liga má mezi svátky volno. "
  + `Startovné je ${money(ENTRY_FEE)} a i poslední si odveze ${money(PRIZES.salad_r16.prize)}. `
  + "Přihlášky beru do 26. prosince do 20:00, stačí odepsat.";

/** Leták u pozvánky. Částky a termíny jsou v obrázku nakreslené, hlídá je prizes.test.ts. */
const FLYER = {
  imagePath: "/images/golden-carp-flyer.webp",
  photoAlt: `Leták: vánoční halový turnaj O zlatého kapra, 27. 12. až 1. 1., hraje se o ${money(PURSE.total)}, přihlášky do 26. 12. do 20:00`,
};

export const INVITE_OPTIONS = [
  { id: "register", label: "Přihlásit se", text: "Hlásíme se, počítejte s námi." },
  { id: "decline", label: "Letos ne", text: "Letos bez nás, díky." },
];

interface InvitableTeam { id: string; name: string; user_id: string; budget: number; reputation: number; district: string | null }

async function invitableTeams(db: D1Database): Promise<InvitableTeam[]> {
  const rows = await db.prepare(
    `SELECT t.id, t.name, t.user_id, t.budget, COALESCE(t.reputation, 50) AS reputation, v.district
       FROM teams t JOIN leagues l ON l.id = t.league_id LEFT JOIN villages v ON v.id = t.village_id
      WHERE t.user_id IS NOT NULL AND t.parent_team_id IS NULL AND COALESCE(l.waiting, 0) = 0`,
  ).all<InvitableTeam>();
  return rows.results;
}

export async function sendInvitations(env: CarpEnv, carp: CarpRow): Promise<number> {
  const db = env.DB;
  const claimed = await db.prepare(
    "UPDATE golden_carps SET status = 'registration', invited_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id = ? AND status = 'planned'",
  ).bind(carp.id).run();
  if (!claimed.meta.changes) return 0;
  // Textová událost „Vánoční halový turnaj" by vedle skutečného turnaje jen mátla (a strhla startovné podruhé).
  await db.prepare("UPDATE seasonal_events SET status = 'resolved', chosen_choice_id = 'replaced' WHERE type = 'vanocni_turnaj' AND season = ? AND status = 'pending'")
    .bind(String(carp.season_number)).run().catch((e) => logger.error({ module: M }, "stará vánoční událost se nezavřela", e));
  const humans = (await invitableTeams(db)).filter((t) => !isAiClub(t));
  const metadata = JSON.stringify({ type: "golden_carp", carpId: carp.id, options: INVITE_OPTIONS, ...FLYER });
  const pushEnv = pushEnvOf(db, env);
  for (const t of humans) {
    const convId = crypto.randomUUID();
    try {
      // ai_thread_active = 1: Telefon pod zprávou ukáže hotové odpovědi.
      await db.batch([
        db.prepare(
          `INSERT INTO conversations (id, team_id, type, title, participant_id, ai_thread_active, pinned, unread_count, last_message_text, last_message_at, created_at)
           VALUES (?, ?, 'system', ?, ?, 1, 0, 1, ?, strftime('%Y-%m-%dT%H:%M:%SZ','now'), strftime('%Y-%m-%dT%H:%M:%SZ','now'))`,
        ).bind(convId, t.id, CARETAKER, `${CARP_PARTICIPANT_PREFIX}${carp.id}`, INVITE_TEXT.slice(0, 100)),
        db.prepare(
          `INSERT INTO messages (id, conversation_id, sender_type, sender_name, body, metadata, sent_at)
           VALUES (?, ?, 'system', ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ','now'))`,
        ).bind(crypto.randomUUID(), convId, CARETAKER, INVITE_TEXT, metadata),
        db.prepare("INSERT OR IGNORE INTO golden_carp_entries (carp_id, team_id, conv_id) VALUES (?, ?, ?)").bind(carp.id, t.id, convId),
      ]);
    } catch (e) {
      logger.error({ module: M, teamId: t.id }, "pozvánka na turnaj se neposlala", e);
      continue;
    }
    await createNotification(db, t.id, "event", `🐟 ${CARP_TITLE}`, `Vánoční turnaj v hale o ${money(PURSE.total)} a živého kapra. Přihlášky do 26. 12. do 20:00.`, `/telefon/${convId}`, pushEnv)
      .catch((e) => logger.warn({ module: M, teamId: t.id }, "upozornění na turnaj", e));
  }
  logger.info({ module: M }, `pozvánky na turnaj ${carp.year}: ${humans.length} klubů`);
  return humans.length;
}

/** Pravidlo, když model mlčí: klub, který má aspoň osminásobek startovného, jede. */
export function fallbackAiEntry(team: { budget: number }): boolean {
  return team.budget >= ENTRY_FEE * 8;
}

/**
 * AI kluby, které se ještě nevyjádřily, se rozhodnou přes model. Kód hlídá jen peníze.
 * Běží ve frontě; přerušený běh naváže tam, kde skončil.
 */
export async function decideAiEntries(env: CarpEnv, carp: CarpRow): Promise<number> {
  const db = env.DB;
  const known = new Set((await db.prepare("SELECT team_id FROM golden_carp_entries WHERE carp_id = ?").bind(carp.id).all<{ team_id: string }>()).results.map((r) => r.team_id));
  const waiting = (await invitableTeams(db)).filter((t) => isAiClub(t) && !known.has(t.id));
  const decide = async (t: InvitableTeam) => {
    let join = false;
    if (t.budget >= carp.entry_fee) {
      const answer = await callCoachModel(env, {
        system: "Jsi trenér vesnického fotbalového klubu v českém okrese. Rozhoduješ sám za svůj klub. Odpovídej jen JSON.",
        user: `Klub ${t.name} (okres ${t.district ?? "neznámý"}), na účtu ${t.budget} Kč, reputace ${t.reputation} ze 100. `
          + `Přišla pozvánka na vánoční halový turnaj ${CARP_TITLE}: 4+1, dva zápasy denně od 27. do 30. prosince a finále 1. ledna, startovné ${carp.entry_fee} Kč, `
          + `odměnu dostane každý účastník, nejmíň ${PRIZES.salad_r16.prize} Kč, vítěz ${PRIZES.winner.prize} Kč. Někdo si může přivodit lehké zranění, zato si zahrají i ti z lavičky. `
          + 'Přihlásíš se? Odpověz {"join": true nebo false}.',
        maxTokens: 60, reasoningEffort: "low", timeoutMs: 60_000,
        schema: { name: "carp_entry", schema: { type: "object", properties: { join: { type: "boolean" } }, required: ["join"], additionalProperties: false } },
      });
      const said = (answer.json as { join?: unknown } | null)?.join;
      join = typeof said === "boolean" ? said : fallbackAiEntry(t);
      if (typeof said !== "boolean") logger.warn({ module: M, teamId: t.id }, `AI klub o turnaji rozhodl pravidlem (${answer.error ?? "odpověď bez join"}): ${join ? "jede" : "nejede"}`);
    }
    await db.prepare(
      "INSERT OR IGNORE INTO golden_carp_entries (carp_id, team_id, status, answered_at) VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
    ).bind(carp.id, t.id, join ? "registered" : "declined").run();
  };
  for (let i = 0; i < waiting.length; i += AI_PARALLEL) {
    const results = await Promise.allSettled(waiting.slice(i, i + AI_PARALLEL).map(decide));
    for (const r of results) if (r.status === "rejected") logger.error({ module: M }, "rozhodnutí AI klubu o turnaji", r.reason);
  }
  return waiting.length;
}

async function humanPosition(db: D1Database, carpId: string, teamId: string): Promise<number> {
  const humans = (await loadEntrants(db, carpId)).filter((t) => !isAiClub(t));
  return humans.findIndex((t) => t.team_id === teamId) + 1;
}

/** Odpověď trenéra na pozvánku (tlačítko nebo volný text). Do uzávěrky si to může rozmyslet. */
export async function answerInvitation(db: D1Database, carp: CarpRow, entry: { conv_id: string; team_id: string; status: string }, text: string, optionId: string | null): Promise<void> {
  const again = { type: "golden_carp", carpId: carp.id, options: INVITE_OPTIONS };
  const reply = (body: string, metadata?: Record<string, unknown>) => sendCaretakerMessage(db, entry.conv_id, body, metadata);
  const choice = optionId === "register" || optionId === "decline" ? optionId : classifyInviteReply(text);
  if (!choice) return reply("Teď nevím, jestli jedete. Napište mi ano, nebo ne.", again);
  if (choice === "decline") {
    await db.prepare("UPDATE golden_carp_entries SET status = 'declined', answered_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE carp_id = ? AND team_id = ?").bind(carp.id, entry.team_id).run();
    return reply("Škoda, kapr se bude divit. Kdybyste si to rozmysleli, ozvěte se do 26. prosince do 20:00.", again);
  }
  if (entry.status === "registered") return reply("Vás už mám napsané, nebojte.");
  const team = await db.prepare("SELECT budget FROM teams WHERE id = ?").bind(entry.team_id).first<{ budget: number }>();
  const fee = (team?.budget ?? 0) >= carp.entry_fee
    ? `Startovné ${money(carp.entry_fee)} strhnu při losu 26. prosince ve 20:00.`
    : `Na startovné ${money(carp.entry_fee)} teď na účtu nemáte, ale to nevadí. Když ho nebudete mít ani při losu 26. prosince ve 20:00, strhnu ho až z odměny.`;
  await db.prepare("UPDATE golden_carp_entries SET status = 'registered', answered_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE carp_id = ? AND team_id = ?").bind(carp.id, entry.team_id).run();
  const position = await humanPosition(db, carp.id, entry.team_id);
  if (position > TEAMS) {
    return reply(`Je plno, vejde se nás ${TEAMS}. Píšu si vás jako ${position - TEAMS}. náhradníky. Když se někdo odhlásí, jedete, a dozvíte se to při losu. Startovné zatím nestrhávám.`);
  }
  return reply(`Máte to! ${fee} Sestavu na každý zápas, styl hry i skauty si nastavíte na stránce turnaje. Kdo nic nenastaví, za toho to vezme kapitán.`);
}

/** Skupina, hala a první dva soupeři do SMS. `today` = turnaj začíná ještě ten den, co zpráva odchází. */
export function drawNews(code: string, rivals: string[], feePaid: boolean, today = false): string {
  const g = GROUP_NAMES.findIndex((_, i) => groupCode(i) === code);
  const venue = VENUES[venueFor("group", g)];
  return `Jste ve skupině ${GROUP_NAMES[g]}, hraje se tady: ${venue.name}. ${venue.quirk} `
    + `Hrajete dva zápasy denně a pokaždé s někým jiným. ${today ? "Dnes" : "Zítra"} ve 12:00 je to ${rivals[0]}, v 18:00 ${rivals[1]}. `
    + `${feePaid ? "Startovné jsem strhl." : "Startovné vám strhnu až z odměny."} Sestavu pošlete ${today ? "dnes" : "do zítřka"} do 12:00, jinak ji sestaví kapitán.`;
}

/** Los hned po uzávěrce. Vrací počet týmů, 0 = nic se nelosovalo. */
export async function drawCarp(env: CarpEnv, carp: CarpRow, now: Date): Promise<number> {
  const db = env.DB;
  const stale = new Date(now.getTime() - DRAW_CLAIM_MS).toISOString();
  const claimed = await db.prepare(
    "UPDATE golden_carps SET status = 'drawing', drawn_at = ? WHERE id = ? AND (status = 'registration' OR (status = 'drawing' AND drawn_at < ?))",
  ).bind(now.toISOString(), carp.id, stale).run();
  if (!claimed.meta.changes) return 0;

  const entrants = await loadEntrants(db, carp.id);
  const humans = entrants.filter((t) => !isAiClub(t));
  const playing = humans.slice(0, TEAMS);
  if (playing.length === 0) {
    await db.prepare("UPDATE golden_carps SET status = 'cancelled' WHERE id = ?").bind(carp.id).run();
    logger.warn({ module: M }, `turnaj ${carp.year} zrušen, nikdo se nepřihlásil`);
    return 0;
  }
  const byReputation = (a: EntrantRow, b: EntrantRow) => b.reputation - a.reputation || a.team_id.localeCompare(b.team_id);
  const field = [...playing, ...entrants.filter(isAiClub).sort(byReputation).slice(0, TEAMS - playing.length)];
  if (field.length < TEAMS) await persuadeAiClubs(db, carp, field);
  if (field.length < TEAMS) throw new Error(`Na los chybí týmy: ${field.length} z ${TEAMS}`);

  const inField = new Set(field.map((t) => t.team_id));
  const seed = seedOf(carp.id);
  const drawTeams: DrawTeam[] = [...field].sort((a, b) => a.team_id.localeCompare(b.team_id))
    .map((t) => ({ id: t.team_id, reputation: t.reputation, village: t.village_id, district: t.district }));
  const groups = drawCarpGroups(drawTeams, seed);
  const schedule = carpGroupSchedule(groups, seed);
  const groupIndex = new Map(groups.flatMap((g, i) => g.map((id) => [id, i] as const)));

  const stmts: D1PreparedStatement[] = [];
  schedule.forEach((pairs, round) => pairs.forEach((p, i) => {
    const g = groupIndex.get(p.home) as number;
    const { day, at } = kickoffFor(carp.first_day, "group", round);
    // Pořadí v hracím dni: druhé kolo dne navazuje na první.
    const pos = (round % MATCHES_PER_DAY) * pairs.length + i;
    stmts.push(db.prepare(
      `INSERT OR IGNORE INTO golden_carp_matches (id, carp_id, bracket, stage, group_code, bracket_pos, play_day, kickoff_at, venue, home_team_id, away_team_id)
       VALUES (?, ?, 'group', 'group', ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(`${carp.id}-group-${Math.floor(round / MATCHES_PER_DAY)}-${pos}`, carp.id, groupCode(g), pos, day, at, venueFor("group", g), p.home, p.away));
  }));
  for (const [teamId, g] of groupIndex) stmts.push(db.prepare("UPDATE golden_carp_entries SET group_code = ? WHERE carp_id = ? AND team_id = ?").bind(groupCode(g), carp.id, teamId));
  for (const t of entrants) if (!inField.has(t.team_id)) stmts.push(db.prepare("UPDATE golden_carp_entries SET status = 'declined' WHERE carp_id = ? AND team_id = ?").bind(carp.id, t.team_id));
  await db.batch(stmts);

  const day = pragueDay(now);
  const paid = new Set<string>();
  for (const t of field) {
    try {
      if (await payFee(db, carp, t.team_id, day, "account")) paid.add(t.team_id);
    } catch (e) {
      logger.error({ module: M, teamId: t.team_id }, "startovné turnaje, strhne se z odměny", e);
    }
  }
  await db.prepare("UPDATE golden_carps SET status = 'groups', team_count = ? WHERE id = ? AND status = 'drawing'").bind(TEAMS, carp.id).run();

  const nameOf = new Map(field.map((t) => [t.team_id, t.name]));
  for (const t of playing) {
    if (!t.conv_id) continue;
    const g = groupIndex.get(t.team_id) as number;
    const rivals = schedule.slice(0, MATCHES_PER_DAY).map((pairs) => {
      const p = pairs.find((x) => x.home === t.team_id || x.away === t.team_id);
      return nameOf.get(p?.home === t.team_id ? p.away : p?.home ?? "") ?? "?";
    });
    await sendCaretakerMessage(db, t.conv_id, `Je vylosováno! ${drawNews(groupCode(g), rivals, paid.has(t.team_id))}`)
      .catch((e) => logger.warn({ module: M, teamId: t.team_id }, "SMS o losu", e));
  }
  for (const t of humans.slice(TEAMS)) {
    if (t.conv_id) await sendCaretakerMessage(db, t.conv_id, "Nikdo se neodhlásil, takže na vás letos místo nezbylo. Mrzí mě to. Startovné jsem nestrhl.").catch((e) => logger.warn({ module: M, teamId: t.team_id }, "SMS náhradníkovi", e));
  }
  logger.info({ module: M }, `turnaj ${carp.year} vylosován: ${TEAMS} týmů, z toho ${playing.length} s trenérem`);
  return TEAMS;
}

/** Když se AI klubů přihlásilo málo, správce přemluví další. Nejdřív ty, které mají na startovné. */
async function persuadeAiClubs(db: D1Database, carp: CarpRow, field: EntrantRow[]): Promise<void> {
  const inField = new Set(field.map((t) => t.team_id));
  const canPay = (t: InvitableTeam) => Number(t.budget >= carp.entry_fee);
  const more = (await invitableTeams(db)).filter((t) => isAiClub(t) && !inField.has(t.id))
    .sort((a, b) => canPay(b) - canPay(a) || b.reputation - a.reputation || a.id.localeCompare(b.id)).slice(0, TEAMS - field.length);
  if (more.length === 0) return;
  logger.warn({ module: M }, `do turnaje se přihlásilo málo AI klubů, správce přemluvil dalších ${more.length}`);
  await db.batch(more.map((t) => db.prepare(
    `INSERT INTO golden_carp_entries (carp_id, team_id, status, answered_at) VALUES (?, ?, 'registered', strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT (carp_id, team_id) DO UPDATE SET status = 'registered'`,
  ).bind(carp.id, t.id)));
  const ids = new Set(more.map((t) => t.id));
  field.push(...(await loadEntrants(db, carp.id)).filter((t) => ids.has(t.team_id)));
}

export { CARP_PATH };
