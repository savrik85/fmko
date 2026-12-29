/**
 * Kluk z U21, který si myslí, že už má na áčko.
 *
 * Po zápase áčka se trenérovi ozve nejvýš jeden: ten, kdo by v áčku obstál aspoň na lavičce. Klesne mu nálada
 * i vztah k trenérovi a může začít trucovat (stejný truc jako po nenominaci, left-out.ts), takže vynechává
 * tréninky U21. Uklidní ho rozhovor (vlákno `left_out`), povýšení do áčka nebo týden času. Áčko slíbené v SMS
 * hlídá messaging/coach-commitments.ts.
 */

import { motivationLeftOutSoftening } from "@okresni-masina/shared";
import { SENIOR_MIN_AGE } from "../academy/rules";
import { createRng } from "../generators/rng";
import { coachRelationStmts } from "../lib/coach-relation";
import { shiftGameDay } from "../lib/game-time";
import { logger } from "../lib/logger";
import { seedFromString } from "../lib/seed";
import { loadCoachSince } from "../messaging/coach-tenure";
import { loadSquadBar, type SquadBar } from "../skills/squad-bar";
import {
  FIRST_TEAM_SULK, SULK_DAYS, SULK_TRAINING_REASONS, isSulking, skippedFor, sulkChance, type BenchPlayer, type LeftOutSulk,
} from "./left-out";

type Rng = Pick<ReturnType<typeof createRng>, "random">;

/** Od téhle povahy je kluk horká hlava: ozve se spíš a věří si, i když mu do laťky kousek chybí. */
const HOT_HEAD = 60;
const OVERCONFIDENCE = 2;
/** Klub tohle slyší nejvýš jednou za tolik herních dní, od téhož kluka jednou za `SAME_PLAYER_DAYS`. */
const CLUB_SILENCE_DAYS = 14;
const SAME_PLAYER_DAYS = 28;
/** Kdo do klubu nebo z áčka do U21 teprve přišel, si ještě nestěžuje. Stejnou dobu má klid nový trenér. */
const NEWCOMER_DAYS = 14;
/** Kdo byl v áčku naposledy v téhle době, chce se vrátit. Pak už je to zase kluk z dorostu. */
const SENT_DOWN_DAYS = 60;
const MORALE_LOSS = 4;
/** Radost z povýšení, o které si řekl: nálada a vztah. Kdo měl áčko slíbené, dostane totéž za dodržený slib. */
const PROMOTED = { morale: 5, relation: 4 };

export interface Hopeful {
  id: string;
  position: string;
  overallRating: number;
  temper: number;
  discipline: number;
  /** Kolikrát už si o áčko řekl a pořád je v U21. */
  timesAsked: number;
  /** Nedávno ještě v áčku byl a trenér ho poslal do U21. */
  sentDown: boolean;
}

/** Trenér ho z áčka poslal dolů / má na základ / na lavičce áčka seděl slabší / má na lavičku / ptal se už dřív. */
export type PleaReason = "sent_down" | "starter" | "weaker_sub" | "bench" | "again";

export const believesReady = (player: Hopeful, bar: SquadBar): boolean =>
  player.overallRating + (player.temper > HOT_HEAD ? OVERCONFIDENCE : 0) >= bar.bench;

/** Kdo se po zápase áčka ozve a proč. Většinou nikdo. */
export function pickHopeful(
  kids: readonly Hopeful[], bench: BenchPlayer[], bar: SquadBar, rng: Rng,
): { player: Hopeful; reason: PleaReason; weaker: BenchPlayer | null } | null {
  const ready = kids.filter((player) => believesReady(player, bar)).map((player) => {
    const weaker = skippedFor(player, bench);
    return { player, weaker, urge: player.overallRating + (weaker ? 3 : 0) + player.temper / 20 };
  });
  if (ready.length === 0) return null;
  const { player, weaker } = ready.reduce((best, x) => (x.urge > best.urge ? x : best));
  const starter = player.overallRating >= bar.eleventh;
  const again = player.timesAsked > 0;
  const chance = 0.25 + (starter ? 0.25 : 0) + (weaker ? 0.1 : 0) + (again ? 0.1 : 0)
    + (player.temper > HOT_HEAD ? 0.15 : 0) - (player.discipline > 70 ? 0.1 : 0);
  if (rng.random() >= Math.min(0.7, chance)) return null;
  return { player, weaker, reason: again ? "again" : player.sentDown ? "sent_down" : starter ? "starter" : weaker ? "weaker_sub" : "bench" };
}

// ── Texty ──────────────────────────────────────────────────────────────────
// Jméno spoluhráče stojí v prvním pádě jako podmět. Kluk klidně mohl v áčku už dávno být, texty netvrdí, že ne.

const WEAKER_SUB_TEXTS: ReadonlyArray<(who: string) => string> = [
  (who) => `Trenére, ${who} sedí u áčka na lavičce a já jsem pořád v dorostu. Čím je lepší než já?`,
  (who) => `Nic proti němu, ale ${who} na lavičce áčka a já v U21? Přijďte se na mě někdy podívat.`,
  (who) => `Kluci si ze mě dělají srandu. ${who} jezdí s áčkem a já pořád s dorostem.`,
  (who) => `Koukal jsem na sestavu áčka. ${who} na lavičce a já nikde. To mi hlava nebere.`,
  (who) => `Takže ${who} na áčko má a já ne? Dejte nás proti sobě na tréninku a uvidíte.`,
  (who) => `Trenére, ${who} sedí u áčka na lavičce. Tam bych si sednul taky, klidně hned.`,
  (who) => `Já vím, že jsem mladej. Ale že by byl ${who} o tolik lepší, abych nemohl k áčku, to teda ne.`,
  (who) => `Čekal jsem, že dostanu šanci u áčka. Dostal ji ${who}.`,
  (who) => `Doma se ptali, proč u áčka na lavičce sedí ${who} a ne já. Nevěděl jsem, co na to říct.`,
];
const SENT_DOWN_TEXTS: readonly string[] = [
  "Trenére, kdy se vrátím do áčka? V dorostu zůstat nechci.",
  "Ještě nedávno jsem byl v áčku a teď dorost. Co jsem provedl, trenére?",
  "Kluci z áčka se ptají, kde jsem. Říkám, že v dorostu. Jak dlouho ještě?",
  "Doma se ptají, proč už nejsem v áčku. Co jim mám říct, trenére?",
  "Bral jsem to tak, že jdu do dorostu jen na chvíli. Jak dlouhá ta chvíle bude, trenére?",
  "V áčku jsem byl a chci zpátky. Stačí říct, tašku mám sbalenou.",
  "Trenére, já do áčka patřím pořád stejně. Vezmete mě zpátky?",
  "V dorostu si zahraju, to jo. Ale já chci zpátky k chlapům, trenére.",
  "Trenére, čím jsem si ten dorost zasloužil? Vraťte mě do áčka.",
];
const STARTER_TEXTS: readonly string[] = [
  "Trenére, kdy mě vezmete k chlapům? Do U21 už chodím jen ze zvyku.",
  "Doma se mě ptají, proč nehraju za áčko. Co jim mám říct, trenére?",
  "Trenére, já na áčko mám. Tak na co čekáme?",
  "V dorostu mě to už nikam neposouvá. Vezměte mě do áčka, ať to k něčemu je.",
  "Nechci se vytahovat, trenére, ale v áčku bych se neztratil.",
  "Kluci z dorostu se mě ptají, co s nimi ještě dělám. A já nevím.",
  "Trenére, proč mě držíte v dorostu? Dejte mi šanci u áčka a uvidíte.",
  "Co mám ještě udělat, abych hrál za áčko? Poradíte mi, trenére?",
  "Trenére, na rovinu: počítáte se mnou do áčka, nebo mám dál strašit v dorostu?",
];
const BENCH_TEXTS: readonly string[] = [
  "Trenére, já nechci hned základ. Ale lavička u áčka by snad šla, ne?",
  "Vezměte mě k áčku aspoň na střídání, trenére. Stačí mi deset minut.",
  "Trenére, já bych u áčka klidně nosil i míče, jen mě vezměte s sebou.",
  "Kdyby u áčka chyběl někdo na lavičku, já můžu hned. Jen se nikdo neozval.",
  "Zkuste mě u áčka, trenére. Třeba jen na konec zápasu.",
  "Trenére, kdy mě pustíte mezi chlapy? Ze začátku klidně budu sedět.",
  "Já vím, že jsem mladej. Ale na lavičku k áčku bych už měl, ne?",
  "Co mám dělat, abych se dostal k áčku aspoň na lavičku? V dorostu mě to už moc nebaví.",
  "Vezměte mě s áčkem, trenére. Když to pokazím, vrátím se do dorostu a budu mlčet.",
];
const AGAIN_TEXTS: readonly string[] = [
  "Už jsem vám psal, že chci do áčka. Nic se nezměnilo.",
  "Tak se ptám znovu, trenére. Kdy půjdu k chlapům?",
  "Trenére, s tím áčkem to myslím vážně. Nebo na něj mám zapomenout?",
  "Nechci otravovat, trenére, ale pořád jsem v dorostu. Jak to se mnou vidíte?",
  "Zase já, trenére. Zase to áčko.",
  "Makám, čekám a pořád dorost. Jak dlouho ještě, trenére?",
  "Posledně jsem se ptal na áčko a jsem tam, kde jsem byl. Má to cenu?",
  "Trenére, já se nevzdám. Kdy mě vezmete k áčku?",
  "Jestli mě v áčku nechcete, řekněte to na rovinu. Takhle jen čekám.",
];
/** Dovětek kluka, který začal trucovat. Bez tykání i vykání, přidává se za jakoukoli větu. */
export const SKIP_TRAINING_LINES: readonly string[] = [
  "Do té doby na trénink dorostu nepřijdu.",
  "Než se něco změní, na trénink dorostu nejdu.",
  "S dorostem teď trénovat nebudu.",
  "Na trénink s dorostem se zatím vykašlu.",
  "Dokud v tom nebude jasno, trénink dorostu vynechám.",
  "Tenhle týden si dorost potrénuje beze mě.",
  "Na trénink dorostu se mi teď nechce, tak nepřijdu.",
  "Trénovat s dorostem už mi nic nedává, tak si dám pauzu.",
  "Kopačky si nechám ve skříni, na trénink dorostu nejdu.",
];
const THANKS_TEXTS: readonly string[] = [
  "Trenére, díky! Áčko, to je ono. Nezklamu vás.",
  "Tak já jdu k chlapům! Díky, trenére, budu makat.",
  "Díky za áčko, trenére. Už se nemůžu dočkat.",
  "Áčko! Doma už to ví celá ulice. Díky, trenére.",
  "Trenére, díky za šanci u áčka. Klidně začnu na lavičce.",
  "Dorost zdravím a jdu k áčku. Díky, trenére!",
  "Trenére, to mi udělalo radost. V áčku budu makat za dva.",
];

export function pleaTexts(reason: PleaReason, who = ""): string[] {
  switch (reason) {
    case "sent_down": return [...SENT_DOWN_TEXTS];
    case "weaker_sub": return WEAKER_SUB_TEXTS.map((text) => text(who));
    case "starter": return [...STARTER_TEXTS];
    case "bench": return [...BENCH_TEXTS];
    case "again": return [...AGAIN_TEXTS];
  }
}

/** Výmluvy do docházky U21 (třetí osoba). */
export const SULK_AFTER_PLEA_REASONS: readonly string[] = [
  "Trucuje, chce do áčka",
  "Trucuje, že je pořád v dorostu",
  "Naštvaný kvůli áčku, nebere telefon",
  "Trucuje, prý přijde, až ho vezmeš do áčka",
  "Trucuje doma, s dorostem už prý trénovat nechce",
  "Naštvaný kvůli áčku, kopačky nechal schválně doma",
  "Trucuje, kluci říkají, že čeká na áčko",
  "Naštvaný kvůli áčku, projel kolem hřiště a nezastavil",
];

/** Proč trucující hráč nepřišel na trénink, podle důvodu trucu (`LeftOutSulk.reason`). */
export const sulkTrainingReasons = (reason: unknown): readonly string[] =>
  reason === FIRST_TEAM_SULK ? SULK_AFTER_PLEA_REASONS : SULK_TRAINING_REASONS;

// ── Stav kluka ─────────────────────────────────────────────────────────────

/** Kdy naposledy a kolikrát si řekl o áčko (`life_context.firstTeamPlea`). Povýšením zmizí. */
interface FirstTeamPlea { teamId: string; day: string; count: number }

/** V U21 jiného klubu to neplatí, tam je jiný trenér. Když klub převezme nový, přání smaže ai-clubs/overwrite.ts. */
function pleaOf(life: Record<string, unknown>, u21TeamId: string): FirstTeamPlea | null {
  const plea = life.firstTeamPlea as FirstTeamPlea | undefined;
  return plea?.teamId === u21TeamId ? plea : null;
}
const recentPlea = (plea: FirstTeamPlea | null, today: string): boolean =>
  plea !== null && plea.day > shiftGameDay(today, -SAME_PLAYER_DAYS);

/** Říká si kluk z U21 o áčko? `sulking` = trucuje kvůli tomu a na tréninky nechodí. */
export function firstTeamWish(lifeContext: string | null, u21TeamId: string, today: string): "asked" | "sulking" | null {
  const life = parseJson(lifeContext);
  if (!recentPlea(pleaOf(life, u21TeamId), today)) return null;
  const sulk = life.leftOutSulk as Partial<LeftOutSulk> | undefined;
  return sulk?.reason === FIRST_TEAM_SULK && isSulking(sulk, today, u21TeamId) ? "sulking" : "asked";
}

/** Totéž pro rozhovor v telefonu klubu `clubId`. Kdo už je v áčku nebo jinde, ten nic nechce. */
export async function loadFirstTeamWish(db: D1Database, playerId: string, clubId: string): Promise<"asked" | "sulking" | null> {
  const row = await db.prepare(
    "SELECT p.life_context, t.id AS u21_id, t.game_date FROM players p JOIN teams t ON t.id = p.team_id AND t.team_type = 'u21' AND t.parent_team_id = ? WHERE p.id = ?",
  ).bind(clubId, playerId).first<{ life_context: string | null; u21_id: string; game_date: string | null }>();
  if (!row) return null;
  return firstTeamWish(row.life_context, row.u21_id, shiftGameDay(row.game_date ?? new Date().toISOString(), 0));
}

function parseJson(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch (e) {
    logger.warn({ module: "wants-first-team" }, "nečitelný JSON hráče", e);
    return {};
  }
}

// ── Po zápase áčka ─────────────────────────────────────────────────────────

interface PlayerRow {
  id: string; first_name: string; last_name: string; nickname: string | null; avatar: string | null;
  position: string; overall_rating: number; personality: string | null; life_context: string | null;
}
type HopefulRow = PlayerRow & { last_senior_day: string | null };
const senderOf = (row: PlayerRow) => ({ id: row.id, firstName: row.first_name, lastName: row.last_name, nickname: row.nickname, avatar: row.avatar });

/** Kluci, kteří by se mohli ozvat: smějí za muže, v U21 už nějakou dobu jsou, nikam neodcházejí a áčko slíbené nemají. */
async function loadHopefuls(db: D1Database, o: { clubId: string; u21TeamId: string; minRating: number; today: string; coachDay: string }) {
  const rows = await db.prepare(
    `SELECT p.id, p.first_name, p.last_name, p.nickname, p.avatar, p.position, p.overall_rating, p.personality, p.life_context,
            (SELECT MAX(substr(m.simulated_at, 1, 10)) FROM match_player_stats s JOIN matches m ON m.id = s.match_id
              WHERE s.player_id = p.id AND +s.team_id = ?4) AS last_senior_day
       FROM players p
      WHERE p.team_id = ?1 AND p.overall_rating >= ?2 AND p.age >= ?3 AND (p.status IS NULL OR p.status = 'active')
        AND p.loan_from_team_id IS NULL AND COALESCE(p.next_match_return, 0) = 0
        AND NOT EXISTS (SELECT 1 FROM injuries i WHERE i.player_id = p.id AND i.days_remaining > 0)
        AND NOT EXISTS (SELECT 1 FROM transfer_listings l WHERE l.player_id = p.id AND l.status = 'active')
        AND NOT EXISTS (SELECT 1 FROM player_contracts pc WHERE pc.player_id = p.id AND pc.is_active = 1 AND substr(pc.joined_at, 1, 10) > ?5)
        AND NOT EXISTS (SELECT 1 FROM coach_commitments c WHERE c.player_id = p.id AND c.team_id = ?4 AND c.kind = 'first_team' AND c.status = 'active')
        AND NOT EXISTS (SELECT 1 FROM conversations v WHERE v.team_id = ?4 AND v.participant_id = p.id AND v.type = 'player' AND v.ai_thread_active = 1)`,
  ).bind(o.u21TeamId, o.minRating, SENIOR_MIN_AGE, o.clubId, shiftGameDay(o.today, -NEWCOMER_DAYS)).all<HopefulRow>();
  return rows.results.flatMap((row) => {
    const plea = pleaOf(parseJson(row.life_context), o.u21TeamId);
    const lastSeniorDay = row.last_senior_day ?? "";
    if (recentPlea(plea, o.today) || lastSeniorDay > shiftGameDay(o.today, -NEWCOMER_DAYS)) return [];
    const personality = parseJson(row.personality);
    const hopeful: Hopeful = {
      id: row.id, position: row.position, overallRating: row.overall_rating,
      temper: Number(personality.temper ?? 40), discipline: Number(personality.discipline ?? 50), timesAsked: plea?.count ?? 0,
      sentDown: lastSeniorDay > shiftGameDay(o.today, -SENT_DOWN_DAYS) && lastSeniorDay >= o.coachDay,
    };
    return [{ hopeful, row }];
  });
}

/** Náhradníci áčka. Koho by si v klubu mohl trenér splést podle příjmení, toho kluk jmenuje celým jménem. */
async function loadBench(db: D1Database, benchIds: readonly string[], u21TeamId: string): Promise<BenchPlayer[]> {
  if (benchIds.length === 0) return [];
  const rows = await db.prepare(
    `SELECT b.first_name, b.last_name, b.position, b.overall_rating,
            EXISTS (SELECT 1 FROM players o WHERE o.team_id IN (b.team_id, ?) AND o.last_name = b.last_name AND o.id <> b.id) AS namesake
       FROM players b WHERE b.id IN (${benchIds.map(() => "?").join(",")})`,
  ).bind(u21TeamId, ...benchIds).all<{ first_name: string; last_name: string; position: string; overall_rating: number; namesake: number }>();
  return rows.results.map((r) => ({
    lastName: r.namesake ? `${r.first_name} ${r.last_name}` : r.last_name, position: r.position, overallRating: r.overall_rating,
  }));
}

/** Po zápase áčka `clubId`. Podruhé pro stejný zápas neudělá nic. AI trenérovi hráči nepíšou. */
export async function reactFromU21(db: D1Database, clubId: string, matchId: string, squad: { benchIds: readonly string[] }): Promise<void> {
  const club = await db.prepare(
    `SELECT t.user_id, t.game_date, u.id AS u21_id, m.motivation
       FROM teams t JOIN teams u ON u.parent_team_id = t.id AND u.team_type = 'u21' LEFT JOIN managers m ON m.team_id = t.id
      WHERE t.id = ?`,
  ).bind(clubId).first<{ user_id: string | null; game_date: string | null; u21_id: string; motivation: number | null }>();
  if (!club || club.user_id === "ai") return;
  const today = shiftGameDay(club.game_date ?? new Date().toISOString(), 0);
  // Dorost přechází na nového trenéra i s kluky (routes/teams.ts), takže joined_at hráčů ho neochrání.
  const coachDay = (await loadCoachSince(db, clubId))?.slice(0, 10) ?? "";
  if (coachDay > shiftGameDay(today, -NEWCOMER_DAYS)) return;
  const heard = await db.prepare("SELECT 1 FROM coach_relation_log WHERE team_id = ? AND source = 'first_team' AND substr(game_date, 1, 10) > ? LIMIT 1")
    .bind(club.u21_id, shiftGameDay(today, -CLUB_SILENCE_DAYS)).first();
  if (heard) return;

  const bar = await loadSquadBar(db, clubId);
  const kids = await loadHopefuls(db, { clubId, u21TeamId: club.u21_id, minRating: bar.bench - OVERCONFIDENCE, today, coachDay });
  if (kids.length === 0) return;
  const rng = createRng(seedFromString(`wants-first-team:${matchId}:${clubId}`));
  const plea = pickHopeful(kids.map((k) => k.hopeful), await loadBench(db, squad.benchIds, club.u21_id), bar, rng);
  if (!plea) return;

  const { player, reason, weaker } = plea;
  const sender = kids.find((k) => k.hopeful.id === player.id)!.row;
  const motivation = club.motivation ?? 40;
  const sulks = rng.random() < sulkChance(player, { reason: weaker ? "skipped_for_weaker" : "generic", streak: player.timesAsked + 1 }, motivation);
  const sulk: LeftOutSulk = { since: today, until: shiftGameDay(today, SULK_DAYS), matchId, teamId: club.u21_id, reason: FIRST_TEAM_SULK };
  await db.batch([
    db.prepare(
      `UPDATE players SET life_context = json_set(life_context, '$.morale', MAX(0, COALESCE(json_extract(life_context, '$.morale'), 50) - ?),
         '$.firstTeamPlea', json(?)${sulks ? ", '$.leftOutSulk', json(?)" : ""}) WHERE id = ?`,
    ).bind(
      Math.max(1, Math.round(MORALE_LOSS * (1 - motivationLeftOutSoftening(motivation)))),
      JSON.stringify({ teamId: club.u21_id, day: today, count: player.timesAsked + 1 } satisfies FirstTeamPlea),
      ...(sulks ? [JSON.stringify(sulk)] : []), player.id,
    ),
    ...coachRelationStmts(db, {
      playerId: player.id, delta: player.timesAsked > 0 ? -2 : -1, source: "first_team", description: "Chce do áčka a pořád je v U21", gameDate: today,
    }),
  ]);

  const { sendPlayerTemplateSMS } = await import("../messaging/system-sms");
  const from = Math.floor(rng.random() * SKIP_TRAINING_LINES.length);
  await sendPlayerTemplateSMS(db, clubId, senderOf(sender), pleaTexts(reason, weaker?.lastName), {
    seed: `${matchId}|${player.id}`, metadata: { type: FIRST_TEAM_SULK, matchId, reason, sulk: sulks },
    ...(sulks ? { suffix: [...SKIP_TRAINING_LINES.slice(from), ...SKIP_TRAINING_LINES.slice(0, from)] } : {}),
  });
  logger.info({ module: "wants-first-team", teamId: clubId }, `${sender.last_name} z U21 chce do áčka (${reason}${sulks ? ", trucuje" : ""})`);
}

// ── Povýšení ───────────────────────────────────────────────────────────────

/** Kluk právě šel z U21 do áčka: slíbené áčko je splněné, a kdo si o ně řekl, poděkuje a přestane trucovat. */
export async function welcomeToFirstTeam(db: D1Database, o: { clubId: string; u21TeamId: string; playerId: string }): Promise<void> {
  const { keepFirstTeamPromise } = await import("../messaging/coach-commitments");
  const promised = await keepFirstTeamPromise(db, o.playerId);
  const row = await db.prepare(
    `SELECT p.id, p.first_name, p.last_name, p.nickname, p.avatar, p.position, p.overall_rating, p.personality, p.life_context, t.user_id, t.game_date
       FROM players p JOIN teams t ON t.id = p.team_id WHERE p.id = ? AND json_extract(p.life_context, '$.firstTeamPlea') IS NOT NULL`,
  ).bind(o.playerId).first<PlayerRow & { user_id: string | null; game_date: string | null }>();
  if (!row) return;

  const life = parseJson(row.life_context);
  const done = ["$.firstTeamPlea", ...((life.leftOutSulk as Partial<LeftOutSulk> | undefined)?.reason === FIRST_TEAM_SULK ? ["$.leftOutSulk"] : [])];
  const thankful = !promised && pleaOf(life, o.u21TeamId) !== null;
  await db.batch([
    db.prepare(
      `UPDATE players SET life_context = json_remove(json_set(life_context, '$.morale', MIN(100, COALESCE(json_extract(life_context, '$.morale'), 50) + ?)),
         ${done.map(() => "?").join(", ")}) WHERE id = ?`,
    ).bind(thankful ? PROMOTED.morale : 0, ...done, row.id),
    ...(thankful
      ? coachRelationStmts(db, { playerId: row.id, delta: PROMOTED.relation, source: "first_team", description: "Vzal jsi ho do áčka", gameDate: row.game_date })
      : []),
  ]);
  if (!thankful || row.user_id === "ai") return;
  const { sendPlayerTemplateSMS } = await import("../messaging/system-sms");
  await sendPlayerTemplateSMS(db, o.clubId, senderOf(row), THANKS_TEXTS, { seed: `${row.id}|${row.game_date}`, metadata: { type: "first_team_thanks" } });
}
