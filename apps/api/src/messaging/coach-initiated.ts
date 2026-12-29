/**
 * Konverzace, které začne trenér — 1:1 s libovolným hráčem i zpráva do kabiny.
 *
 * Dosud uměl chat jen hráč: cron vybral někoho, kdo měl důvod si postěžovat,
 * a trenér mohl leda odpovědět. Napsat sám od sebe šlo, ale zpráva zapadla bez
 * reakce. Tenhle modul to otáčí.
 *
 * Každá odpověď stojí kredit na telefonu (`phone-credit.ts`) — to je jediná
 * brzda proti tomu, aby se tudy protopila celá AI kvóta. Kdo kredit nemá,
 * zprávu neodešle a ví proč.
 */

import { logger } from "../lib/logger";
import { historyBody } from "./player-photo";
import { coachChatAlreadyCounted, coachRelationStmts } from "../lib/coach-relation";
import { getTeamGameDate } from "../community/manager-relations";
import { createRng, cryptoSeed } from "../generators/rng";
import { nazevSituace } from "../incidents/situace";
import { loadRecentLifeEvent } from "../incidents/life-news";
import { temaZeStavu } from "../incidents/tema";
import { nactiZnalostiHrace } from "../incidents/znalosti-db";
import {
  REPLY_HISTORY_LIMIT,
  coachQuote, generateCoachInitiatedReply, generateSquadGroupReaction, GeminiUnavailableError, playerTimeContext,
} from "./ai-player-chat";
import { SQUAD_ATTENDANCE_TOPIC_RE, recordAttendancePledge, type RawAttendancePledge } from "./attendance-pledge";
import { coachAskedSinceReply, coachStreak, leftOnReadChance, markCoachMessagesRead, readDelayMs } from "./left-on-read";
import {
  INJURY_COLUMN, afterPlayerReply, loadLastMatchContext, loadLastOwnMessageAt, loadPlayerSnapshot, loadRecentlyPostponed, loadTeamContext, loadTransferAhead, nactiSituaceTymu,
  pockejNezDopise, pushPlayerReply, scheduleRetryReply,
} from "./ai-player-spawn";
import type { OptionalPushKeys } from "../community/phone-push";
import { loadChatMemory } from "./player-memory";
import { loadOwnLinesAcross, loadOwnRecentLines, loadTeammateLines } from "./repetition";
import { loadCoachAddress } from "./address-form";
import { addressedPlayers, applySpeech, persuadeAbsentees, pickResponders } from "./squad-talk";
import { handleSquadBet } from "./coach-commitments";
import { handleSquadRule } from "./coach-rules";
import { refundCoachSms } from "./phone-credit";
import type { PlayerSnapshot } from "./ai-player-scenarios";
import { carryWeightTalk, weightTalkFromState } from "../season/weight-talk";
import { playerInClub } from "./player-reach";
import { persuasionPending } from "./persuasion";

const M = "coach-initiated";

/**
 * Kolik výměn trenér ↔ hráč u konverzace, kterou začal trenér.
 *
 * Schválně vysoko, ne dvě jako u vláken, která si otevře hráč sám. Tam je
 * krátký strop záměr: hráč přišel s jednou věcí a ta se má probrat a zavřít.
 * Když si ale píše trenér od sebe, useknout mu konverzaci po třetí zprávě
 * nedává smysl, konec si má určit sám tím, že přestane psát.
 *
 * Číslo tu zůstává jako pojistka proti zacyklení, ne jako herní pravidlo:
 * konverzaci stejně zavře dřív sám model, jakmile je téma probrané
 * (`conversation_complete`).
 */
const MAX_VYMEN = 30;

/** Dotaz na hráče ve tvaru, jaký očekává `loadPlayerSnapshot`. */
const PLAYER_SELECT = `
  SELECT p.id, p.team_id, p.first_name, p.last_name, p.nationality, p.nickname, p.avatar, p.age, p.position,
         p.personality, p.life_context, p.coach_relationship, p.is_celebrity,
         0 AS recent_minutes, 6.5 AS recent_rating_avg,
         ${INJURY_COLUMN}
  FROM players p`;

/**
 * Hráč odpoví na zprávu, kterou mu trenér napsal sám od sebe.
 *
 * Zakládá thread se stejnými sloupci jako spawnované konverzace, takže další
 * výměnu už obslouží existující `handleAiPlayerReply` — tenhle modul řeší jen
 * ten první krok, který dosud chyběl.
 */
export async function startCoachThread(
  db: D1Database,
  env: { GEMINI_API_KEY?: string; CACHE_KV?: KVNamespace } & OptionalPushKeys,
  opts: {
    convId: string; teamId: string; playerId: string; coachMessage: string;
    /** Odpověď přichází se zpožděním po výpadku modelu (follow-ups.ts). */
    lateReply?: "offline";
    /** Opakovaný pokus z `retry_reply`: při výpadku modelu nový neplánuje, stará se follow-ups.ts. */
    fromRetry?: boolean;
    /** Rozpočet práce na pozadí (lib/time-budget.ts), když běží ve waitUntil. */
    deadline?: number;
  },
): Promise<boolean> {
  try {
    // Áčko, U21 i hráč půjčený jinam (klub ho dál vlastní): stejné pravidlo jako při
    // odeslání zprávy a v `handleAiPlayerReply` (player-reach.ts). SMS U21 klukovi dřív
    // končila tady a kredit byl pryč.
    const row = await playerInClub(db, opts.playerId, opts.teamId)
      ? await db.prepare(`${PLAYER_SELECT} WHERE p.id = ?`).bind(opts.playerId).first<Record<string, unknown>>()
      : null;
    if (!row) {
      logger.warn({ module: M }, `hráč ${opts.playerId} není v kádru ${opts.teamId}`);
      await refundCoachSms(db, opts.teamId, opts.convId, "hráč už v klubu není", opts.coachMessage);
      return false;
    }

    // Bez účasti v posledním zápase si hráč z výsledku týmu domyslel, že hrál.
    // U21 kluk nebo hráč na hostování hrál jinou soutěž: zápasy i tabulka se berou z týmu,
    // za který právě hraje, ne z áčka (stejně jako v `handleAiPlayerReply`).
    const playerTeamId = (row.team_id as string | null) ?? opts.teamId;
    const matchCtx = await loadLastMatchContext(db, playerTeamId, opts.teamId);
    const player = loadPlayerSnapshot(row, matchCtx);
    const situaceKind = (await nactiSituaceTymu(db, opts.teamId)).get(opts.playerId);
    player.zivotniSituace = situaceKind ? { kind: situaceKind, label: nazevSituace(situaceKind) } : undefined;
    player.recentLifeEvent = await loadRecentLifeEvent(db, opts.teamId, opts.playerId);
    const team = await loadTeamContext(db, opts.teamId, playerTeamId, opts.playerId);

    // Téma incidentu z tlačítka „Zeptat se" nebo z dřívější otázky (spec 7a).
    const vlakno = await db.prepare("SELECT ai_thread_state FROM conversations WHERE id = ?")
      .bind(opts.convId).first<{ ai_thread_state: string | null }>()
      .catch((e) => { logger.warn({ module: M }, "stav vlákna", e); return null; });
    const tema = temaZeStavu(vlakno?.ai_thread_state ?? null);
    // Domluva o váze (postava, část 3): výsledek rozhodla hra, model odpoví podle něj.
    const teamGameDate = await db.prepare("SELECT game_date FROM teams WHERE id = ?").bind(opts.teamId)
      .first<{ game_date: string | null }>()
      .catch((e) => { logger.warn({ module: M }, "herní den pro domluvu o váze", e); return null; });
    if (teamGameDate?.game_date) player.weightTalk = weightTalkFromState(vlakno?.ai_thread_state, teamGameDate.game_date);
    player.znalostiIncidentu = await nactiZnalostiHrace(db, { teamId: opts.teamId, playerId: opts.playerId, tema });
    player.lastOwnMessageAt = await loadLastOwnMessageAt(db, opts.convId, player.id);
    // Otázka na incident je vážná věc, a kdo už jednou odložil, odpoví hned (ai-player-chat.ts mustAnswerNow).
    player.seriousTopic = !!tema;
    player.recentlyPostponed = await loadRecentlyPostponed(db, opts.convId);
    player.lateReply = opts.lateReply;
    player.ownRecentLines = await loadOwnRecentLines(db, { playerId: player.id, convId: opts.convId });
    player.coachAddress = await loadCoachAddress(db, { playerId: player.id, convId: opts.convId });
    const memory = await loadChatMemory(db, player, { teamId: opts.teamId, convId: opts.convId });

    /*
     * Historie i tady: když trenér napíše podruhé po uzavřeném vlákně, hráč
     * musí vědět, co si spolu řekli. Bez toho by odpovídal, jako by se
     * potkali poprvé.
     */
    const drive = await db
      .prepare(
        `SELECT * FROM (
           SELECT sender_type, body, sent_at, json_extract(metadata, '$.photoAlt') AS photo_alt,
                  json_extract(metadata, '$.drunk') AS drunk FROM messages
           WHERE conversation_id = ? AND sender_type IN ('player','user')
           ORDER BY sent_at DESC LIMIT ?
         ) ORDER BY sent_at ASC`,
      ).bind(opts.convId, REPLY_HISTORY_LIMIT).all<{ sender_type: string; body: string; photo_alt: string | null; drunk: number | null }>()
      .catch((e) => { logger.warn({ module: M }, "historie konverzace", e); return null; });

    // Popis fotky, kterou hráč dřív poslal, ať si ji pamatuje (player-photo.ts).
    const historie = (drive?.results ?? []).map((m) => ({
      sender: (m.sender_type === "user" ? "coach" : "player") as "coach" | "player",
      body: historyBody(m.body, m.photo_alt, m.drunk === 1),
    }));
    // Poslední trenérova zpráva už v historii je (uložila se před tímhle voláním);
    // když tam z nějakého důvodu není, přidáme ji, ať na ni má hráč co odpovědět.
    if (historie[historie.length - 1]?.body !== opts.coachMessage) {
      historie.push({ sender: "coach", body: opts.coachMessage });
    }

    // „Přečteno“ (left-on-read.ts): hráč si zprávu přečte a neodpoví. Vlákno se
    // neotevírá, další zpráva trenéra to zkusí znovu (a třetí za sebou ho spíš otráví).
    const readInput = {
      closing: false,
      relationship: player.coachRelationship,
      coachStreak: await coachStreak(db, opts.convId),
      atWork: playerTimeContext(player, new Date()).situace === "prace",
      // Na otázku trenéra hráč odpoví (left-on-read.ts), jen naštvaný ji nechá na přečteno.
      coachAsked: coachAskedSinceReply(historie),
    };
    // Dotaz na incident, domluva o váze a přemlouvání s rozhodnutím hry čekají odpověď, na ty hráč odepíše vždycky.
    if (!tema && !player.weightTalk && !persuasionPending(player) && Math.random() < leftOnReadChance(readInput)) {
      await new Promise((resolve) => setTimeout(resolve, readDelayMs(Math.random())));
      await markCoachMessagesRead(db, opts.convId, new Date().toISOString());
      logger.info({ module: M }, `hráč ${opts.playerId} nechal trenéra na přečteno`);
      return false;
    }

    const zacatek = Date.now();
    const reply = await generateCoachInitiatedReply(env, player, team, historie, false, { deadline: opts.deadline });
    // Stejná pauza jako u spawnovaných vláken: i tady hráč odpovídá v čase,
    // ne okamžitě po odeslání.
    await pockejNezDopise(zacatek, reply.body, player, opts.deadline);

    const now = new Date().toISOString();
    const jmeno = `${player.firstName} ${player.lastName}`;
    await afterPlayerReply(db, {
      teamId: opts.teamId, convId: opts.convId, player, reply, at: now, offerIds: memory.offerIds,
      incidentId: tema && tema.den === teamGameDate?.game_date?.slice(0, 10) ? tema.incidentId : null,
    });
    // Když hráč rovnou uzavřel, thread se neotevírá — jinak by konverzace
    // čekala na odpověď, kterou už nikdo nedluží.
    const pokracuje = !reply.conversationComplete;

    // Uzavřenou konverzaci NEnecháváme ve stavu „done" — frontend podle něj
    // zamyká psaní a trenér by už tomu hráči nikdy nenapsal. Stav bez `awaiting`
    // znamená „nic neběží", takže další zpráva zase založí nové vlákno.
    // Téma incidentu v něm zůstává: platí do konce herního dne (spec 7a).
    const temaVeStavu = tema ? { incidentId: tema.incidentId, incidentDen: tema.den } : null;
    // Výsledek domluvy o váze platí do konce herního dne stejně jako téma incidentu.
    const carried = { ...(temaVeStavu ?? {}), ...carryWeightTalk(vlakno?.ai_thread_state) };
    const state = pokracuje
      ? {
        trigger: "coach_initiated",
        scenario_id: "coach_initiated",
        max_replies: MAX_VYMEN,
        current_replies: 1,
        awaiting: "coach",
        initiated_at: now,
        player_id: opts.playerId,
        ...carried,
      }
      : Object.keys(carried).length > 0 ? carried : null;

    // Rozhovor skončil hned touhle odpovědí: dopad na vztah a morálku se vyhodnotil
    // ve stejném volání modelu. Dřív se v tomhle případě nezapočítalo nic, protože
    // vyhodnocení (resolution) běželo jen při zavření vlákna, které se neotevřelo.
    const dopad = await dopadRozhovoru(db, opts.teamId, opts.playerId, pokracuje ? undefined : reply.effect);

    await db.batch([
      db.prepare(
        `INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, metadata, sent_at, read)
         VALUES (?, ?, 'player', ?, ?, ?, ?, ?, 0)`,
      ).bind(
        crypto.randomUUID(), opts.convId, opts.playerId, jmeno, reply.body,
        JSON.stringify({ ai_generated: true, scenario_id: "coach_initiated", turn: 1 }), now,
      ),
      db.prepare(
        `UPDATE conversations SET ai_thread_active = ?, ai_thread_state = ?, ai_thread_last_at = ?,
           unread_count = unread_count + 1, last_message_text = ?, last_message_at = ?
         WHERE id = ?`,
      ).bind(
        pokracuje ? 1 : 0, state ? JSON.stringify(state) : null, now,
        reply.body.slice(0, 100), now, opts.convId,
      ),
      ...dopad,
    ]);
    await pushPlayerReply(db, env, { teamId: opts.teamId, convId: opts.convId, sender: jmeno, text: reply.body });

    return true;
  } catch (e) {
    if (e instanceof GeminiUnavailableError) {
      logger.warn({ module: M }, `model nedostupný pro ${opts.playerId}`);
      // Trenér za SMS zaplatil: hráč odpoví, až model zase půjde (23. 10. neodepsal ~12 hodin nikdo).
      // Při opakovaném pokusu ne: nový řádek s čerstvým časem by počítal 36 h stále znovu (E2E 22. 11.).
      if (!opts.fromRetry) await scheduleRetryReply(db, { teamId: opts.teamId, playerId: opts.playerId, convId: opts.convId });
      return false;
    }
    logger.error({ module: M }, `konverzace s hráčem ${opts.playerId}`, e);
    // Tahle odpověď už nepřijde (žádný další pokus se neplánuje), SMS se vrací.
    await refundCoachSms(db, opts.teamId, opts.convId, "odpověď hráče spadla", opts.coachMessage);
    return false;
  }
}

/**
 * Příkazy, které promítnou dopad rozhovoru od trenéra: vztah (s důvodem do Kabiny)
 * a morálku. Zlepšení nejvýš jednou za herní den na hráče, zhoršení vždy.
 */
export async function dopadRozhovoru(
  db: D1Database,
  teamId: string,
  playerId: string,
  effect: { relationshipDelta: number; moraleDelta: number; summary: string } | undefined,
): Promise<D1PreparedStatement[]> {
  if (!effect || (effect.relationshipDelta === 0 && effect.moraleDelta === 0)) return [];
  const den = (await getTeamGameDate(db, teamId)).slice(0, 10);
  let vztah = effect.relationshipDelta;
  let moralka = effect.moraleDelta;
  if ((vztah > 0 || moralka > 0) && await coachChatAlreadyCounted(db, playerId, den)) {
    logger.info({ module: M }, `rozhovor s ${playerId} dnes (${den}) už vztah zlepšil, další zlepšení přeskočeno`);
    vztah = Math.min(0, vztah);
    moralka = Math.min(0, moralka);
  }
  if (vztah === 0 && moralka === 0) return [];
  const stmts: D1PreparedStatement[] = [];
  if (moralka !== 0) {
    stmts.push(db.prepare(
      `UPDATE players SET life_context = json_set(COALESCE(life_context, '{}'), '$.morale',
         MAX(0, MIN(100, COALESCE(json_extract(life_context, '$.morale'), 50) + ?)))
       WHERE id = ?`,
    ).bind(moralka, playerId));
  }
  // Záznam s nulovým vztahem nevznikne, takže dnešní strop spotřebuje jen skutečné zlepšení vztahu.
  stmts.push(...coachRelationStmts(db, {
    playerId,
    delta: vztah,
    source: "sms_coach",
    description: `Rozhovor v telefonu: ${effect.summary}`,
    gameDate: den,
  }));
  return stmts;
}

/**
 * Na trenérovu zprávu do kabiny se ozve jeden hráč.
 *
 * Jeden, ne dva — kredit se pak dá spočítat dopředu („jedna zpráva, jedna
 * odpověď") a hráč ví, co ho to stojí. Kdo se ozve, rozhoduje losování vážené
 * povahou: ukecaní a vzteklí mají navrch, zakřiknutí mlčí.
 */
export async function replyInSquadGroup(
  db: D1Database,
  env: { GEMINI_API_KEY?: string },
  /** `deadline`: rozpočet práce na pozadí (lib/time-budget.ts), další hlasy jen když zbývá čas. */
  opts: { convId: string; teamId: string; coachMessage: string; deadline?: number },
): Promise<boolean> {
  const replied = await replyInSquadGroupInner(db, env, opts);
  // Kabina se podruhé nezkouší: když se nikdo neozval, SMS se vrací.
  if (!replied) await refundCoachSms(db, opts.teamId, opts.convId, "v kabině se nikdo neozval", opts.coachMessage);
  return replied;
}

async function replyInSquadGroupInner(
  db: D1Database,
  env: { GEMINI_API_KEY?: string },
  opts: { convId: string; teamId: string; coachMessage: string; deadline?: number },
): Promise<boolean> {
  try {
    const rows = await db
      .prepare(`${PLAYER_SELECT} WHERE p.team_id = ? AND (p.status IS NULL OR p.status = 'active')`)
      .bind(opts.teamId)
      .all<Record<string, unknown>>();
    if (rows.results.length === 0) return false;

    const situace = await nactiSituaceTymu(db, opts.teamId);
    const matchCtx = await loadLastMatchContext(db, opts.teamId);
    const kadr = rows.results.map((r) => {
      const snap = loadPlayerSnapshot(r, matchCtx);
      const kind = situace.get(snap.id);
      snap.zivotniSituace = kind ? { kind, label: nazevSituace(kind) } : undefined;
      return snap;
    });
    // Komu trenér odpovídá: kdo v kabině psal poslední (před trenérovou zprávou).
    const last = await db.prepare(
      `SELECT sender_id, sent_at FROM messages WHERE conversation_id = ? AND sender_type = 'player'
        ORDER BY julianday(sent_at) DESC LIMIT 1`,
    ).bind(opts.convId).first<{ sender_id: string; sent_at: string }>()
      .catch((e) => { logger.warn({ module: M }, "kdo v kabině psal poslední", e); return null; });
    const awake = await awakeFirst(db, opts.convId, kadr);
    // Když spí všichni, `awakeFirst` vrací celý kádr a SMS vzbudí jen jednoho, ne celou partu.
    const allAsleep = kadr.every((p) => playerTimeContext(p, new Date()).situace === "spi");
    // Oslovený hráč odpoví, i když zrovna spí: trenér ho volá jménem (squad-talk.ts).
    const responders = pickResponders(
      [...awake, ...kadr.filter((p) => !awake.includes(p) && addressedPlayers([p], opts.coachMessage).length > 0)],
      opts.coachMessage,
      last ? { id: last.sender_id, at: last.sent_at } : null,
      (pool) => vyberMluvciho([...pool]),
    ).slice(0, allAsleep ? 1 : 3);
    if (responders.length === 0) return false;
    const addressed = new Set(addressedPlayers(kadr, opts.coachMessage).map((p) => p.id));

    const team = await loadTeamContext(db, opts.teamId);

    // Proslov před zápasem, výzva „žádné omluvenky“ a sázka kabiny (squad-talk.ts, coach-commitments.ts).
    // Selhání žádné z nich nesmí zastavit odpověď kabiny.
    // Běží souběžně, celá odpověď kabiny se musí vejít do limitu práce na pozadí (~30 s).
    const captainId = await db.prepare("SELECT captain_id FROM teams WHERE id = ?").bind(opts.teamId).first<{ captain_id: string | null }>()
      .then((r) => r?.captain_id ?? null)
      .catch((e) => { logger.warn({ module: M }, "kapitán kabiny", e); return null; });
    const representative = kadr.find((p) => p.id === captainId) ?? responders[0];
    // Proslov po zápase má přednost (do 12 hodin od konce zápasu), jinak proslov před zápasem
    // (messaging/match-speech.ts). Obojí má dopad na zápas, ne jen na náladu.
    const speechStep = async () => {
      const { applyPostSpeech } = await import("./match-speech");
      const post = await applyPostSpeech(db, env, { teamId: opts.teamId, convId: opts.convId, message: opts.coachMessage })
        .catch((e) => { logger.warn({ module: M, teamId: opts.teamId }, "proslov po zápase", e); return null; });
      if (post) return post;
      return applySpeech(db, env, { teamId: opts.teamId, convId: opts.convId, message: opts.coachMessage, nextMatch: team.nextMatch })
        .catch((e) => { logger.warn({ module: M, teamId: opts.teamId }, "proslov před zápasem", e); return null; });
    };
    const [speech] = await Promise.all([
      speechStep(),
      persuadeAbsentees(db, { teamId: opts.teamId, convId: opts.convId, message: opts.coachMessage, squad: kadr })
        .catch((e) => { logger.warn({ module: M, teamId: opts.teamId }, "přemlouvání omluvených", e); return []; }),
      handleSquadBet(db, env, { teamId: opts.teamId, convId: opts.convId, message: opts.coachMessage, representative }),
      // Pravidla a tresty pro kabinu („kdo nechodí, nehraje“, kolečka, poslední šance; coach-rules.ts).
      handleSquadRule(db, env, { teamId: opts.teamId, convId: opts.convId, message: opts.coachMessage, squad: kadr, representative }),
    ]);

    let posted = 0;
    for (const [i, mluvci] of responders.entries()) {
      try {
        // Před celou kabinou nikdo nic neprozradí: jen veřejné znalosti (spec 10b).
        mluvci.znalostiIncidentu = await nactiZnalostiHrace(db, { teamId: opts.teamId, playerId: mluvci.id });
        mluvci.lastOwnMessageAt = await loadLastOwnMessageAt(db, opts.convId, mluvci.id);
        // Co už napsal v kabině i trenérovi 1:1: ať neopakuje pořád stejné hlášky (repetition.ts).
        mluvci.ownRecentLines = await loadOwnLinesAcross(db, { playerId: mluvci.id, convIds: [opts.convId], teamId: opts.teamId });
        // Tykání a vykání podle jeho konverzace s trenérem 1:1 (v kabině se kontroluje jen prompt).
        mluvci.coachAddress = await loadCoachAddress(db, { playerId: mluvci.id, teamId: opts.teamId });
        // A co v kabině právě napsali spoluhráči: dva hráči jinak píšou doslova totéž (E2E 22. 11.).
        const teammateLines = await loadTeammateLines(db, { convId: opts.convId, playerId: mluvci.id });

        /*
         * Poslední výměna v kabině — CHRONOLOGICKY a včetně toho, co psal trenér
         * i co už na jeho zprávu odpověděli spoluhráči.
         *
         * Dřív se posílaly jen hlášky hráčů, navíc od nejnovější. Model z toho četl
         * rozhovor pozpátku bez poloviny replik a reagoval na nejstarší téma, které
         * uviděl: na „Zdar" odpovídal hráčům, že z prvního místa se neodchází.
         *
         * Systémová oznámení (nabídky, absence) se vynechávají — do hovoru nepatří
         * a model je bral jako repliky.
         */
        const predchozi = await db
          .prepare(
            `SELECT * FROM (
               SELECT sender_type, sender_name, body, sent_at FROM messages
               WHERE conversation_id = ? AND sender_type IN ('player','user')
               ORDER BY julianday(sent_at) DESC LIMIT 6
             ) ORDER BY julianday(sent_at) ASC`,
          ).bind(opts.convId).all<{ sender_type: string; sender_name: string; body: string }>()
          .catch((e) => { logger.warn({ module: M }, "historie kabiny", e); return null; });

        let pledge: RawAttendancePledge | null = null;
        const transferAhead = await loadTransferAhead(db, mluvci.id, opts.teamId);
        const text = await generateSquadGroupReaction(
          env, mluvci, { ...team, transferAhead }, opts.coachMessage,
          (predchozi?.results ?? []).map((m) =>
            m.sender_type === "user" ? `TRENÉR: ${coachQuote(m.body)}` : `${m.sender_name}: ${m.body}`),
          {
            addressed: addressed.has(mluvci.id), mood: speech?.mood || undefined, afterTeammates: i > 0, deadline: opts.deadline, teammateLines,
            onPledge: SQUAD_ATTENDANCE_TOPIC_RE.test(opts.coachMessage) ? (p) => { pledge = p; } : undefined,
          },
        );
        if (!text) continue;

        // Další hlas pár vteřin po předchozím, ať se zprávy nepřekrývají.
        const at = new Date(Date.now() + i * 3000).toISOString();
        const jmeno = `${mluvci.firstName} ${mluvci.lastName}`;
        await db.batch([
          db.prepare(
            `INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, metadata, sent_at, read)
             VALUES (?, ?, 'player', ?, ?, ?, ?, ?, 0)`,
          ).bind(
            crypto.randomUUID(), opts.convId, mluvci.id, jmeno, text,
            JSON.stringify({ ai_generated: true, kabina: true }), at,
          ),
          db.prepare(
            `UPDATE conversations SET unread_count = unread_count + 1, last_message_text = ?, last_message_at = ?
             WHERE id = ?`,
          ).bind(`${jmeno}: ${text}`.slice(0, 100), at, opts.convId),
        ]);
        posted++;
        // „Já dorazím“ před celou kabinou platí stejně jako v SMS (attendance-pledge.ts).
        if (pledge) {
          await recordAttendancePledge(db, {
            clubTeamId: opts.teamId, convId: opts.convId, playerId: mluvci.id, playerFirstName: mluvci.firstName, pledge,
            now: new Date(Date.parse(at)), replyBody: text,
          });
        }
      } catch (e) {
        // První odpověď je zaplacená SMS; když spadne až druhý hlas, kabina už odpověděla.
        if (posted === 0) throw e;
        logger.warn({ module: M, teamId: opts.teamId }, `další hlas v kabině (${mluvci.id})`, e);
      }
    }

    return posted > 0;
  } catch (e) {
    if (e instanceof GeminiUnavailableError) {
      logger.warn({ module: M }, `model nedostupný pro kabinu ${opts.teamId}`);
      return false;
    }
    logger.error({ module: M }, `reakce v kabině ${opts.teamId}`, e);
    return false;
  }
}

/**
 * Kdo v kabině může odpovědět: jen ti, kdo jsou vzhůru. Když spí všichni, vrací celý
 * kádr a SMS jednoho vzbudí. Ten pak 30 minut nespí (`AWAKE_AFTER_OWN_MESSAGE_MS`),
 * takže na další zprávy odpovídá zase on. Dřív ve Vimperku ve 23:15 napsalo pět hráčů
 * za sebou „vzbudils mi rodinu" (prod 2026-10-22).
 */
async function awakeFirst(db: D1Database, convId: string, kadr: PlayerSnapshot[]): Promise<PlayerSnapshot[]> {
  const recent = await db.prepare(
    `SELECT sender_id, strftime('%Y-%m-%dT%H:%M:%SZ', MAX(julianday(sent_at))) AS at FROM messages
      WHERE conversation_id = ? AND sender_type = 'player' AND julianday(sent_at) > julianday('now', '-1 hour')
      GROUP BY sender_id`,
  ).bind(convId).all<{ sender_id: string; at: string }>()
    .catch((e) => { logger.warn({ module: M }, "kdo v kabině nedávno psal", e); return { results: [] as Array<{ sender_id: string; at: string }> }; });
  const wrote = new Map(recent.results.map((r) => [r.sender_id, r.at]));
  const now = new Date();
  const awake = kadr.filter((p) => {
    p.lastOwnMessageAt = wrote.get(p.id) ?? p.lastOwnMessageAt;
    return playerTimeContext(p, now).situace !== "spi";
  });
  return awake.length > 0 ? awake : kadr;
}

/**
 * Kdo se v kabině ozve.
 *
 * Váha, ne čistá náhoda: v každé partě je někdo, kdo má pořád co říct, a někdo,
 * kdo za celou sezónu nepromluví. Vzteklí, vůdčí a naštvaní mluví nejvíc.
 */
export function vyberMluvciho(kadr: PlayerSnapshot[], rng = createRng(cryptoSeed())): PlayerSnapshot | null {
  if (kadr.length === 0) return null;
  const vahy: Record<string, number> = {};
  for (const p of kadr) {
    vahy[p.id] = 1
      + (p.temper > 60 ? 2 : 0)
      + (p.leadership > 60 ? 2 : 0)
      + (p.morale < 40 ? 2 : 0)
      + (p.coachRelationship > 70 ? 1 : 0);
  }
  const id = rng.weighted(vahy);
  return kadr.find((p) => p.id === id) ?? kadr[0];
}
