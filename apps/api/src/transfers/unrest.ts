/**
 * SMS usmiřování nespokojeného hráče (transferUnrest) — deterministické efekty,
 * AI (Gemini) generuje POUZE textaci odpovědi hráče. Při výpadku AI se použije
 * šablonový fallback — efekt se aplikuje vždy.
 */

import { nazevSituace } from "../incidents/situace";
import { logger } from "../lib/logger";
import { sendPlayerSmsToConversation, sendPlayerTemplateSMS } from "../messaging/system-sms";
import type { ThreadEnd } from "../messaging/ai-player-chat";
import { parseUnrest, type TransferUnrest } from "./offer-rejection-impact";
import type { UnrestReason } from "./unrest-reasons";
import { promiseInsert } from "./promises";
import { sponsorJobActive } from "../sponsors/player-jobs";

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const DAY_MS = 86400000;

export type UnrestActionId =
  | "promise_minutes" | "raise_wage" | "bonus" | "promise_transfer" | "release"
  | "personal_talk" | "captaincy" | "appeal_loyalty" | "tough_love"
  // Soupeř ho lákal prací: trenér mu ji sežene u sponzora (sponsors/player-jobs-db.ts).
  | "find_job";

type Outcome = "calmed" | "partial" | "backfired";

export interface UnrestActionDef {
  id: UnrestActionId;
  label: string;          // text na FE chipu (bez ceny, ceny do tlačítek nepatří)
  coachMessage: string;   // hotová SMS trenéra (šablona: {amount} částka, {team} klub); bez oslovení jménem, 5. pád neumíme
  description: string;    // vysvětlení efektu pro FE ({amount}, {team} se doplní)
}

/**
 * Dohody s hráčem, který chtěl odejít (přepracováno 2026-10-18). Nabízí se jen ty, které
 * řeší jeho důvod (`availableActions`), a každá zabere, jak je popsaná: dřív byly dvě
 * z pěti loterie podle skrytých vlastností a spolehlivě fungovalo jen zvednout plat.
 */
export const UNREST_ACTIONS: UnrestActionDef[] = [
  {
    id: "bonus",
    label: "Vyplatit prémii",
    coachMessage: "Vím, že ti šlo i o peníze. Tady máš {amount} prémii, zasloužíš si ji. A teď hlavu nahoru, potřebuju tě.",
    description: "Jednorázově {amount} z klubové kasy. Hráče, kterému šlo o peníze, spolehlivě uklidní.",
  },
  {
    id: "raise_wage",
    label: "Zvednout odměny (+30 %)",
    coachMessage: "Vážím si tě a chci, abys tu byl spokojený. Od příštího týdne ti zvedám odměny o třetinu.",
    description: "Trvale zvýší týdenní odměny hráče o 30 %. Jde použít 1× za sezónu.",
  },
  {
    id: "promise_minutes",
    label: "Slíbit místo v sestavě",
    coachMessage: "Chápu, že jsi naštvaný. Uděláme dohodu, v příštích zápasech s tebou počítám v základu. Ukaž mi, že na to máš.",
    description: "Zklidní hráče, ale slib se počítá: 2 ze 3 příštích zápasů v základu, jinak se naštve víc.",
  },
  {
    id: "promise_transfer",
    label: "Slíbit prodej při další nabídce",
    coachMessage: "Dobře. Když přijde další slušná nabídka, pustím tě. Máš moje slovo. Do té doby chci ale plný nasazení.",
    description: "Výrazně zklidní. Slib platí 30 dní: další odmítnutá nabídka, o kterou hráč stojí, ho rozzuří naplno.",
  },
  {
    id: "captaincy",
    label: "Dát mu kapitánskou pásku",
    coachMessage: "Chceš víc? Tak to ukaž tady. Od zítřka jsi kapitán, beru tě jako lídra týmu.",
    description: "Stane se kapitánem týmu (dosavadní kapitán o pásku přijde). Ambiciózního hráče to podrží.",
  },
  {
    id: "personal_talk",
    label: "Pozvat ho na pivo",
    coachMessage: "Pojď večer na pivo, platím já. Chci slyšet, co tě štve, a vyříkat si to z očí do očí.",
    description: "Posezení za {amount}. Zlepší vztah s tebou a hráč se vypovídá.",
  },
  {
    id: "appeal_loyalty",
    label: "Apelovat na srdcaře",
    coachMessage: "Tenhle klub tě vychoval. Kabina tě potřebuje a lidi ve vsi za tebou stojí. Nenech se zblbnout penězi.",
    description: "Na hráče, kterému na klubu záleží, apel zabere.",
  },
  {
    id: "tough_love",
    label: "Zpražit ho",
    coachMessage: "Poslouchej. Trucování ti nepomůže. Buď makáš jako ostatní, nebo si sedneš na lavku. Tvoje volba.",
    description: "Disciplinovaný hráč si to vezme k srdci.",
  },
  {
    id: "find_job",
    label: "Sehnat mu práci u sponzora",
    coachMessage: "Vím, že tě lákali i prací. Mluvil jsem se sponzorem, můžeš u něj nastoupit a na zápasy tě pustí. Tak zůstaň a makej tady.",
    description: "Zeptáš se firmy, se kterou má klub nejlepší vztah. Když ho vezme, hráč se výrazně uklidní a šéf ho bude pouštět na zápasy. Když ho nevezme žádná, nic se nestane.",
  },
  {
    id: "release",
    label: "Zavolat klubu a pustit ho",
    coachMessage: "Dobře, nebudu ti stát v cestě. Volal jsem do {team}, jestli o tebe pořád stojí. Když pošlou nabídku znovu, pustím tě.",
    description: "{team} pošle stejnou nabídku znovu (najdeš ji v Přestupech). Když ji pak odmítneš nebo necháš propadnout, hráč se rozzuří naplno.",
  },
];

/** Prémie: 15 % z odmítnuté nabídky (o tolik hráč „přišel“), 1 000–50 000 Kč. */
export function bonusAmount(unrest: Pick<TransferUnrest, "offer">): number {
  const base = unrest.offer?.amount ? unrest.offer.amount * 0.15 : 5_000;
  return Math.max(1_000, Math.min(50_000, Math.round(base / 100) * 100));
}

/** Týdenní odměny po zvýšení o třetinu (dohoda „Zvednout odměny“). */
export function raisedWage(weeklyWage: number): number {
  return Math.round(weeklyWage * 1.3);
}

/** Pivo s trenérem. */
export const PERSONAL_TALK_COST = 500;
/** Do kdy po odmítnutí jde klubu zavolat (pak už má jiného hráče). */
export const RELEASE_WINDOW_DAYS = 7;

/** Truc bez uložených důvodů (vznikl před 2026-10-18): nabídnou se dohody na nejčastější důvody. */
const LEGACY_REASONS: UnrestReason[] = ["money", "minutes", "better_club"];

/** Co se o hráči a klubu ví pro výběr dohod. */
export interface UnrestContext {
  seasonNumber: number | null;
  patriotism: number;
  discipline: number;
  leadership: number;
  coachRelationship: number;
  isCaptain: boolean;
  /**
   * Hráč je v kádru klubu, který s ním jedná, a není na hostování. Jen pak jde dát pásku
   * a „pustit ho“: obojí zapisuje do jeho týmu (kapitán, nabídka) a u hostování by to byl
   * cizí tým.
   */
  ownedHere: boolean;
  /** Klub, který s hráčem jedná (práce u jeho sponzora platí jen tady, `sponsorJobActive`). */
  clubId?: string;
  now?: Date;
}

/** Co služba o hráči čte, aby poskládala `UnrestContext` (stejně pro routu i AI trenéra). */
export interface UnrestPlayerFacts {
  personality: unknown;
  coach_relationship: unknown;
  captain_id: unknown;
  loan_from_team_id: unknown;
  /** Klub soupisky, kde hráč je (`COALESCE(parent_team_id, id)` jeho týmu). */
  current_club_id: unknown;
}

/** Kontext pro výběr dohod z řádku hráče: tytéž výchozí hodnoty pro routu i AI trenéra. */
export function unrestContextFor(
  player: UnrestPlayerFacts, playerId: string, teamId: string, seasonNumber: number | null, now?: Date,
): UnrestContext {
  const pers = (() => {
    try {
      return (JSON.parse(player.personality as string) ?? {}) as Record<string, number | undefined>;
    } catch (e) {
      logger.warn({ module: "unrest" }, `nečitelná povaha hráče ${playerId}`, e);
      return {};
    }
  })();
  return {
    seasonNumber,
    patriotism: pers.patriotism ?? 50,
    discipline: pers.discipline ?? 50,
    leadership: pers.leadership ?? 30,
    coachRelationship: (player.coach_relationship as number | null) ?? 50,
    isCaptain: player.captain_id === playerId,
    ownedHere: player.loan_from_team_id == null && player.current_club_id === teamId,
    clubId: teamId,
    now,
  };
}

/** Číslo běžící sezóny (raise_wage jde jednou za sezónu), null = žádná neběží. */
export async function activeSeasonNumber(db: D1Database): Promise<number | null> {
  const row = await db.prepare("SELECT number FROM seasons WHERE status = 'active' ORDER BY number DESC LIMIT 1")
    .first<{ number: number }>().catch((e) => { logger.warn({ module: "unrest" }, "load season", e); return null; });
  return row?.number ?? null;
}

function teamNameOf(unrest: Pick<TransferUnrest, "offer" | "teamName">): string {
  try {
    const vd = unrest.offer?.virtualTeamData ? JSON.parse(unrest.offer.virtualTeamData) as { name?: string } : null;
    return vd?.name ?? unrest.teamName ?? "ten klub";
  } catch {
    return unrest.teamName ?? "ten klub";
  }
}

function fillText(text: string, unrest: TransferUnrest, actionId: UnrestActionId): string {
  const amount = actionId === "personal_talk" ? PERSONAL_TALK_COST : bonusAmount(unrest);
  return text.replace("{amount}", `${amount.toLocaleString("cs")} Kč`).replace("{team}", teamNameOf(unrest));
}

/**
 * Dohody, které má smysl hráči nabídnout: podle toho, proč chtěl odejít, plus „pustit ho“,
 * dokud o něj klub stojí. Každá dohoda jde v jednom truci uzavřít jen jednou.
 */
export function availableActions(
  unrest: TransferUnrest, lifeContext: Record<string, unknown>, ctx: UnrestContext,
): Array<{ id: UnrestActionId; label: string; description: string; message: string }> {
  const reasons = unrest.reasons?.length ? unrest.reasons : LEGACY_REASONS;
  const dealt = new Set((unrest.deals ?? []).map((d) => d.id));
  const ids: UnrestActionId[] = [];
  const add = (id: UnrestActionId) => { if (!dealt.has(id) && !ids.includes(id)) ids.push(id); };
  for (const reason of reasons) {
    if (reason === "money") {
      add("bonus");
      if (ctx.seasonNumber == null || lifeContext.wageRaisedSeason !== ctx.seasonNumber) add("raise_wage");
    } else if (reason === "minutes") {
      if (unrest.pledge?.type !== "minutes") add("promise_minutes");
    } else if (reason === "better_club") {
      if (unrest.pledge?.type !== "transfer") add("promise_transfer");
      if (ctx.ownedHere && ctx.leadership >= 55 && !ctx.isCaptain) add("captaincy");
    } else if (reason === "job") {
      // Kdo už u sponzora dělá, toho prací nalákat nejde (`life_context.sponsorJob`). Hráč na
      // hostování hraje jinde, práci mu klub u svého sponzora nesežene.
      if (!sponsorJobActive(lifeContext.sponsorJob, ctx.clubId) && ctx.ownedHere) add("find_job");
    } else {
      add("personal_talk");
    }
  }
  if (ctx.patriotism > 60 || ctx.coachRelationship > 65) add("appeal_loyalty");
  if (ctx.discipline > 60) add("tough_love");
  const now = (ctx.now ?? new Date()).getTime();
  if (ctx.ownedHere && unrest.offer?.fromTeamId === "virtual_ai" && unrest.offer.virtualTeamData && unrest.pledge?.type !== "release"
    && now - new Date(unrest.offer.at).getTime() <= RELEASE_WINDOW_DAYS * DAY_MS) add("release");
  return ids.map((id) => {
    const def = UNREST_ACTIONS.find((a) => a.id === id)!;
    // `message` je hotová SMS trenéra (jen {name} doplní volající), v telefonu se nabízí jako rychlá odpověď.
    return { id, label: def.label, description: fillText(def.description, unrest, id), message: fillText(def.coachMessage, unrest, id) };
  });
}

// Fallback odpovědi hráče (když AI selže) — dle výsledku akce. Hráč dostane variantu, kterou
// ještě neposlal (sendPlayerTemplateSMS).
export const FALLBACK_REPLIES: Record<Outcome, readonly string[]> = {
  calmed: [
    "Tak jo, trenére. Beru. Snad to myslíte vážně.",
    "Dobře. Tohle jsem potřeboval slyšet. Jdu makat.",
    "Fajn, trenére. Dáme to. Ale držte slovo.",
    "Tak dobře, trenére. Za tohle díky.",
    "Beru to, trenére. Uvidíte, že to vrátím na hřišti.",
    "No vidíte, že to jde. Dobře, jedeme dál.",
    "Tak jo. Tím se to dost mění, trenére.",
    "Dobře, trenére. Dneska už to nebudu rozebírat.",
    "Dobře, trenére. Beru vás za slovo.",
    "Tak jo, uzavřeno. Ráno vstávám s jinou hlavou.",
    "S tímhle se dá žít. Díky, že jste se ozval.",
  ],
  partial: [
    "Hm, uvidíme, trenére. Slova jsou levný.",
    "Dobře, dám tomu šanci. Ale budu to sledovat.",
    "Jasně. Tak schválně, jak to dopadne.",
    "No, nějaký začátek to je. Nadšenej ale nejsem.",
    "Beru na vědomí, trenére. Zbytek uvidíme.",
    "Tak jo, zkusím to. Ale nic neslibuju.",
    "Dobře, trenére. Ještě mi to ale leží v hlavě.",
    "Uvidíme. Zatím to tady nějak vydržím.",
    "Slyším vás, trenére. Teď to ještě uvidět.",
    "Je to lepší než nic. Zatím to tak nechám.",
    "Dobře, půl kroku k sobě. Ten druhej je na vás.",
  ],
  backfired: [
    "To myslíte vážně? Tohle mi řeknete po tom všem?",
    "Super pokec, trenére. Fakt jste mi pomohl…",
    "Radši jste mi nemusel psát vůbec.",
    "Tohle mě teda neuklidnilo, trenére.",
    "Díky za nic. Fakt.",
    "Tak to jste to vylepšil, trenére. Ještě víc mě to štve.",
    "Myslíte, že tímhle to spravíte? Ani náhodou.",
    "No paráda. Tohle jsem slyšet nepotřeboval.",
    "Tak tohle jsem fakt nečekal. A nemyslím to dobře.",
    "Trenére, tím jste to úplně zabil.",
    "Příště si to radši nechte pro sebe.",
  ],
};
/** Uklidnila ho dohoda, ale před chvílí se s trenérem pohádal: bere ji neochotně, nejásá. */
export const GRUDGING_REPLIES: readonly string[] = [
  "No dobře. Beru to, ale to předtím mě pořád štve.",
  "Tak jo, trenére. Ale tu hádku jen tak nespolknu.",
  "Fajn. Je to aspoň něco. Nadšenej nejsem.",
  "Beru, trenére. Ale moc mě to předtím naštvalo.",
  "Dobře, nechám to být. Zatím.",
  "Tak jo. Ale příště se mnou mluvte rovnou, ne až potom.",
  "Hm. Beru to, ale radost z toho nemám.",
  "No, aspoň něco, trenére. Ještě mi to ale leží v žaludku.",
  "Beru to. Usmívat se u toho ale nebudu.",
  "Dobře, ať je klid. To, co padlo předtím, si ale pamatuju.",
];
/** Předchozí rozhovor skončený před víc než tolika minutami už odpověď neovlivní. */
const THREAD_END_MEMORY_MINUTES = 12 * 60;

export interface UnrestTalkResult {
  ok: boolean;
  /** Dohoda padla v rozhovoru po zatrhnutém přestupu: volající spustí odpověď hráče v rozhovoru. */
  threadConvId?: string;
  error?: string;
  status?: number;
  outcome?: Outcome;
  effects?: string[];       // lidsky čitelný popis efektů pro FE
  playerReply?: string;
  unrestLevel?: number;
}

// Hláška hráče do panelu nespokojenosti — podle úrovně trucu, deterministicky per hráč
const MOOD_QUOTES_HIGH: string[] = [
  "{team} o mě stál a vy jste mi to vzal. Tohle jen tak nerozdejchám.",
  "Nemá cenu se přetvařovat, trenére. Hlavou jsem už jinde.",
  "Každej trénink si říkám, co tady ještě dělám.",
  "Dres si obleču, ale srdce do toho nečekejte.",
  "Každou noc si říkám, kde jsem dneska mohl být.",
  "Nemluvte se mnou o budoucnosti. Tu jste mi zavřel vy.",
];
const MOOD_QUOTES_MID: string[] = [
  "Pořád to ve mně vře. Jestli se nic nezmění, řeknu si o přestup znovu.",
  "Snažím se makat, ale ta nabídka mi pořád leží v hlavě.",
  "Zatím jsem tady. Ale sledujte, jak se mnou počítáte.",
  "Trénuju, protože se to má. Ne že bych se těšil.",
  "Ptají se mě na to doma i v práci. A já nevím, co říct.",
  "Chtělo by to víc než poplácání po zádech, trenére.",
];
const MOOD_QUOTES_LOW: string[] = [
  "Už se to trochu usadilo… ale nezapomněl jsem.",
  "Dobrý, trenére. Jedeme dál. Jen na mě nezapomeňte.",
  "Beru to sportovně. Zatím.",
  "Skoro jsem na to zapomněl. Skoro.",
  "Už to neřeším každej den. Tak obden.",
  "Vyspal jsem se z toho. Teď zase hrajeme.",
];

function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

/** Další dohodu jde uzavřít až den po té poslední. Vrací větu pro panel, nebo null. */
export function dealCooldownText(unrest: Pick<TransferUnrest, "lastActionAt">, now: Date = new Date()): string | null {
  if (!unrest.lastActionAt || now.getTime() - new Date(unrest.lastActionAt).getTime() >= DAY_MS) return null;
  return "Dnes už jste se na něčem dohodli, další dohoda jde až zítra.";
}

/** Jak je hráč naštvaný, slovy (číslo nespokojenosti manažer nevidí). */
export function unrestMoodText(level: number): string {
  if (level >= 70) return "Je hodně naštvaný a hlavou je jinde";
  if (level >= 40) return "Je naštvaný";
  if (level >= 15) return "Pořád to v něm trochu vře";
  if (level > 0) return "Už se skoro uklidnil";
  return "Uklidnil se";
}

/** Co dohoda s hráčem udělala, slovy. */
export function unrestChangeText(before: number, after: number): string {
  if (after <= 0) return "Uklidnil se";
  if (after > before) return "Naštval se ještě víc";
  if (before - after >= 30) return "Výrazně se uklidnil";
  if (after < before) return "Trochu se uklidnil";
  return "Nic se nezměnilo";
}

/** Platný slib trenéra česky pro panel u hráče, nebo null. */
export function pledgeText(unrest: TransferUnrest): string | null {
  const p = unrest.pledge;
  if (!p) return null;
  const until = new Date(p.deadline).toLocaleDateString("cs-CZ", { day: "numeric", month: "numeric" });
  if (p.type === "minutes") return "Slíbil jsi mu místo v sestavě: 2 ze 3 příštích zápasů v základu.";
  if (p.type === "transfer") return `Slíbil jsi, že ho při další dobré nabídce pustíš (do ${until}).`;
  return `Slíbil jsi, že přijmeš nabídku od ${teamNameOf(unrest)} (do ${until}).`;
}

/** Deterministická hláška hráče k jeho aktuálnímu trucu (stejný hráč + úroveň = stejná věta). */
export function unrestMoodQuote(playerId: string, level: number, teamName?: string): string {
  const pool = level >= 70 ? MOOD_QUOTES_HIGH : level >= 40 ? MOOD_QUOTES_MID : MOOD_QUOTES_LOW;
  const quote = pool[hashStr(playerId + String(level >= 70 ? 2 : level >= 40 ? 1 : 0)) % pool.length];
  return quote.replace("{team}", teamName ?? "jinam");
}

export interface UnrestActionOptions {
  /**
   * Bez textů (AI trenér, spec AI klubů 3.2): žádná SMS trenéra ani odpověď hráče, rozhovor
   * v telefonu se nezohledňuje. Efekty dohody jsou stejné jako u člověka.
   */
  silent?: boolean;
  /** Okamžik dohody (den mezi dohodami, lhůty slibů). Výchozí je teď. */
  now?: Date;
}

export async function performUnrestAction(
  db: D1Database,
  env: { GEMINI_API_KEY?: string },
  teamId: string,
  playerId: string,
  actionId: string,
  opts: UnrestActionOptions = {},
): Promise<UnrestTalkResult> {
  const action = UNREST_ACTIONS.find((a) => a.id === actionId);
  if (!action) return { ok: false, error: "Neznámá akce", status: 400 };
  const silent = opts.silent === true;
  const now = opts.now ?? new Date();

  const player = await db.prepare(
    `SELECT p.id, p.team_id, p.loan_from_team_id, p.first_name, p.last_name, p.nationality, p.nickname, p.avatar, p.personality, p.life_context,
            p.coach_relationship, p.weekly_wage, current_team.captain_id,
            COALESCE(current_team.parent_team_id, current_team.id) AS current_club_id
     FROM players p
     JOIN teams current_team ON current_team.id = p.team_id
     LEFT JOIN teams owner_team ON owner_team.id = p.loan_from_team_id
     WHERE p.id = ? AND (
       COALESCE(current_team.parent_team_id, current_team.id) = ?
       OR COALESCE(owner_team.parent_team_id, owner_team.id) = ?
     )`
  ).bind(playerId, teamId, teamId).first<Record<string, unknown>>()
    .catch((e) => { logger.warn({ module: "unrest" }, "load player", e); return null; });
  if (!player) return { ok: false, error: "Hráč nenalezen", status: 404 };

  // Rozhovor v telefonu: dohodu jde uzavřít i uprostřed rozhovoru po zatrhnutém přestupu
  // (je to tah trenéra, hráč na ni v rozhovoru odpoví). Jiný rozhovor ji blokuje.
  // Bez textů (AI trenér) se telefon neřeší: AI trenér nepíše a rozhovory nevede.
  const conv = silent ? null : await db.prepare(
    // Stejná konverzace jako v Telefonu: při starých duplikátech nejstarší (ai-player-spawn.ts).
    `SELECT c.id, c.ai_thread_active, c.ai_thread_state,
            (SELECT MAX(m.sent_at) FROM messages m WHERE m.conversation_id = c.id AND m.sender_type = 'player') AS last_player_at
       FROM conversations c WHERE c.team_id = ? AND c.type = 'player' AND c.participant_id = ? ORDER BY c.created_at, c.rowid LIMIT 1`,
  ).bind(teamId, playerId).first<{ id: string; ai_thread_active: number; ai_thread_state: string | null; last_player_at: string | null }>()
    .catch((e) => { logger.warn({ module: "unrest" }, "load conversation", e); return null; });
  let inThread = false;
  if (conv?.ai_thread_active === 1) {
    const state = (() => { try { return JSON.parse(conv.ai_thread_state ?? "{}") as { scenario_id?: string; awaiting?: string }; } catch { return {}; } })();
    if (state.scenario_id !== "rejected_offer") {
      return { ok: false, error: "Hráč zrovna řeší s trenérem něco jiného, počkej, až konverzace skončí", status: 409 };
    }
    if (state.awaiting !== "coach") return { ok: false, error: "Hráč ti zrovna píše, počkej na jeho odpověď.", status: 409 };
    inThread = true;
  }

  const lc = (() => { try { return JSON.parse(player.life_context as string) ?? {}; } catch { return {}; } })();
  const unrest = parseUnrest(player.life_context as string);
  if (!unrest || unrest.level <= 0) return { ok: false, error: "Hráč zrovna netrucuje, není co řešit", status: 409 };

  // Limit 1 dohoda / hráč / den
  const cooldown = dealCooldownText(unrest, now);
  if (cooldown) return { ok: false, error: cooldown, status: 429 };

  const seasonNumber = await activeSeasonNumber(db);
  const ctx = unrestContextFor(player as unknown as UnrestPlayerFacts, playerId, teamId, seasonNumber, now);
  if (!availableActions(unrest, lc, ctx).some((a) => a.id === action.id)) {
    return { ok: false, error: "Tahle dohoda teď nejde, vyber jinou.", status: 409 };
  }

  // ── Deterministické efekty ──
  const morale: number = typeof lc.morale === "number" ? lc.morale : 50;
  const nowIso = now.toISOString();
  const team = await db.prepare("SELECT game_date FROM teams WHERE id = ?").bind(teamId).first<{ game_date: string | null }>()
    .catch((e) => { logger.warn({ module: "unrest" }, "herní den klubu", e); return null; });
  const gameDate = team?.game_date ?? nowIso;

  let unrestDelta = 0;
  let moraleDelta = 0;
  let outcome: Outcome = "calmed";
  const effects: string[] = [];
  const dbUpdates: D1PreparedStatement[] = [];
  const name = player.first_name as string;

  switch (action.id) {
    case "bonus": {
      const amount = bonusAmount(unrest);
      const budget = await db.prepare("SELECT budget FROM teams WHERE id = ?").bind(teamId).first<{ budget: number }>();
      if ((budget?.budget ?? 0) < amount) return { ok: false, error: `Na prémii ${amount.toLocaleString("cs")} Kč v kase nemáš.`, status: 400 };
      const { recordTransaction } = await import("../season/finance-processor");
      await recordTransaction(db, teamId, "player_bonus", -amount, `Prémie: ${name} ${player.last_name as string}`, gameDate, playerId);
      unrestDelta = -35; moraleDelta = 5;
      effects.push(`Prémie ${amount.toLocaleString("cs")} Kč`);
      break;
    }
    case "raise_wage": {
      unrestDelta = -40; moraleDelta = 10;
      const oldWage = (player.weekly_wage as number) ?? 0;
      const newWage = raisedWage(oldWage);
      dbUpdates.push(db.prepare("UPDATE players SET weekly_wage = ? WHERE id = ?").bind(newWage, playerId));
      lc.wageRaisedSeason = seasonNumber;
      effects.push(`Týdenní odměny ${oldWage} → ${newWage} Kč (trvale)`);
      break;
    }
    case "promise_minutes": {
      unrestDelta = -25; moraleDelta = 5;
      unrest.pledge = { type: "minutes", madeAt: nowIso, deadline: new Date(now.getTime() + 21 * DAY_MS).toISOString() };
      dbUpdates.push(promiseInsert(db, { clubTeamId: teamId, playerId, type: "minutes", madeAt: nowIso, deadline: unrest.pledge.deadline }));
      effects.push("Slib: 2 ze 3 příštích zápasů v základu");
      break;
    }
    case "promise_transfer": {
      unrestDelta = -35; moraleDelta = 3;
      unrest.pledge = { type: "transfer", madeAt: nowIso, deadline: new Date(now.getTime() + 30 * DAY_MS).toISOString() };
      dbUpdates.push(promiseInsert(db, { clubTeamId: teamId, playerId, type: "transfer", madeAt: nowIso, deadline: unrest.pledge.deadline }));
      effects.push("Slib: při další dobré nabídce ho pustíš (platí 30 dní)");
      break;
    }
    case "captaincy": {
      unrestDelta = -30; moraleDelta = 8;
      dbUpdates.push(db.prepare("UPDATE teams SET captain_id = ? WHERE id = ?").bind(playerId, player.team_id as string));
      effects.push("Nový kapitán týmu");
      break;
    }
    case "personal_talk": {
      const budget = await db.prepare("SELECT budget FROM teams WHERE id = ?").bind(teamId).first<{ budget: number }>();
      if ((budget?.budget ?? 0) < PERSONAL_TALK_COST) return { ok: false, error: "Ani na pivo v kase nemáš.", status: 400 };
      const { recordTransaction } = await import("../season/finance-processor");
      await recordTransaction(db, teamId, "manager_social", -PERSONAL_TALK_COST, `Pivo s hráčem: ${name} ${player.last_name as string}`, gameDate, playerId);
      const { applyCoachRelationDelta } = await import("../lib/coach-relation");
      await applyCoachRelationDelta(db, {
        playerId, delta: 8, source: "sms_thread", description: "Pozval tě na pivo a vyříkali jste si to", gameDate,
        referenceId: `unrest-beer-${playerId}-${nowIso.slice(0, 10)}`,
      });
      unrestDelta = -20; moraleDelta = 3;
      effects.push("Vztah s trenérem se zlepšil");
      break;
    }
    case "appeal_loyalty": {
      unrestDelta = -30; moraleDelta = 5;
      effects.push("Srdcař, apel zabral");
      break;
    }
    case "tough_love": {
      unrestDelta = -15; outcome = "partial";
      effects.push("Disciplinovaný, zpražení zabralo");
      break;
    }
    case "find_job": {
      // Bez textů (AI trenér) se trenérovi nepíše ani majitel. Nálada a vztah jdou přes dohodu níž.
      const { bestHiringSponsor, postJobExchange, requestPlayerJob } = await import("../sponsors/player-jobs-db");
      const sponsorId = await bestHiringSponsor(db, teamId, playerId);
      const job = sponsorId === null ? null
        : await requestPlayerJob(db, { teamId, sponsorId, playerId, source: "unrest_deal" }, { playerEffects: false })
          .catch((e) => { logger.warn({ module: "unrest" }, `práce u sponzora pro hráče ${playerId}`, e); return null; });
      if (job?.kind !== "hired") return { ok: false, error: "Žádná firma, se kterou má klub vztah, ho teď nevezme.", status: 409 };
      if (!silent) await postJobExchange(db, job);
      // Celý life_context se níž přepisuje z paměti: povolání a práci u sponzora do něj.
      lc.occupation = job.occupation;
      lc.sponsorJob = job.sponsorJob;
      unrestDelta = -40; moraleDelta = 6;
      effects.push(`Nastoupí do práce: ${job.owner.firmName ?? "firma sponzora"}`);
      break;
    }
    case "release": {
      const offerId = await recreateOffer(db, teamId, player, unrest);
      if (!offerId) return { ok: false, error: "Klub už o hráče nestojí.", status: 409 };
      unrestDelta = -20; moraleDelta = 5;
      unrest.pledge = { type: "release", madeAt: nowIso, deadline: new Date(now.getTime() + 4 * DAY_MS).toISOString(), offerId };
      dbUpdates.push(promiseInsert(db, {
        clubTeamId: teamId, playerId, type: "release", madeAt: nowIso, deadline: unrest.pledge.deadline, offerId, club: teamNameOf(unrest),
      }));
      effects.push(`${teamNameOf(unrest)} poslal nabídku znovu, najdeš ji v Přestupech`);
      break;
    }
  }

  const newLevel = clamp(unrest.level + unrestDelta, 0, 100);
  const newMorale = clamp(morale + moraleDelta, 0, 100);
  // Bez čísel (přání 2026-10-18: hra je simulace, hodnoty nálady a nespokojenosti hráč nevidí).
  effects.unshift(unrestChangeText(unrest.level, newLevel));
  if (moraleDelta > 0) effects.push("Má lepší náladu");
  else if (moraleDelta < 0) effects.push("Spadla mu nálada");

  const updatedUnrest: TransferUnrest & { lastAction?: string } = {
    ...unrest,
    level: newLevel,
    lastActionAt: nowIso,
    lastAction: action.id,
    deals: [...(unrest.deals ?? []), { id: action.id, at: nowIso }],
  };
  // Při nule truc končí, kromě běžícího slibu: ten musí přežít, dokud se nevyhodnotí.
  if (newLevel <= 0 && !updatedUnrest.pledge) {
    delete lc.transferUnrest;
  } else {
    lc.transferUnrest = updatedUnrest;
  }
  lc.morale = newMorale;
  dbUpdates.push(db.prepare("UPDATE players SET life_context = json(?) WHERE id = ?").bind(JSON.stringify(lc), playerId));
  await db.batch(dbUpdates);
  // Starý kapitán přišel o pásku: rozkřikne se to (hearsay/captain.ts, Kabina má uši).
  if (action.id === "captaincy") {
    const { recordCaptainChange } = await import("../hearsay/captain");
    await recordCaptainChange(db, {
      teamId: player.team_id as string, oldCaptainId: (player.captain_id as string | null) ?? null, newCaptainId: playerId, now,
    });
  }

  const playerRef = {
    id: playerId,
    firstName: name,
    lastName: player.last_name as string,
    nickname: player.nickname as string | null,
    avatar: player.avatar as string | null,
  };

  // Zázračné uzdravení — truc klesl pod 40 a hráč "marodil"
  const fakeInjury = await db.prepare("SELECT id FROM injuries WHERE player_id = ? AND is_fake = 1 AND days_remaining > 0 LIMIT 1")
    .bind(playerId).first<{ id: string }>().catch((e) => { logger.warn({ module: "unrest" }, "check fake injury", e); return null; });
  if (fakeInjury && newLevel < 40) {
    await db.prepare("DELETE FROM injuries WHERE player_id = ? AND is_fake = 1").bind(playerId).run()
      .catch((e) => logger.warn({ module: "unrest" }, "heal fake injury", e));
    effects.push("Zázračné uzdravení, od zítřka může trénovat");
  }

  if (silent) {
    logger.info({ module: "unrest" }, `unrest deal ${action.id} bez textů: ${name} ${playerRef.lastName} outcome=${outcome} level ${unrest.level}→${newLevel}`);
    return { ok: true, outcome, effects, unrestLevel: newLevel };
  }

  // ── Zprávy do telefonu: trenér (šablona) + odpověď hráče ──
  const { getOrCreatePlayerConversation } = await import("../messaging/ai-player-spawn");
  const convId = conv?.id ?? await getOrCreatePlayerConversation(db, teamId, playerRef);
  const coachMessage = fillText(action.coachMessage.replace("{name}", name), unrest, action.id);
  await db.prepare(
    "INSERT INTO messages (id, conversation_id, sender_type, sender_id, sender_name, body, sent_at, read) VALUES (?, ?, 'user', ?, 'Trenér', ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), 1)"
  ).bind(crypto.randomUUID(), convId, teamId, coachMessage).run()
    .catch((e) => logger.warn({ module: "unrest" }, "insert coach msg", e));
  await db.prepare("UPDATE conversations SET last_message_text = ?, last_message_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?")
    .bind(coachMessage.slice(0, 100), convId).run()
    .catch((e) => logger.warn({ module: "unrest" }, "update conversation", e));

  // V rozhovoru je dohoda tah trenéra: odpověď hráče přijde v rozhovoru (volající ji spustí
  // přes `handleAiPlayerReply`) a AI rozhodčí na konci dohodu vezme v úvahu.
  if (inThread) {
    const { claimPlayerTurn } = await import("../messaging/player-turn");
    const claimed = await claimPlayerTurn(db, convId)
      .catch((e) => { logger.warn({ module: "unrest" }, "tah trenéra v rozhovoru", e); return false; });
    if (claimed) {
      logger.info({ module: "unrest" }, `unrest deal ${action.id} v rozhovoru: ${name} ${playerRef.lastName} level ${unrest.level}→${newLevel}`);
      return { ok: true, outcome, effects, unrestLevel: newLevel, threadConvId: convId };
    }
  }

  // Jak skončil předchozí rozhovor (hádka před dvěma minutami), ať hráč hned neotočí.
  const threadEnd = conv ? recentThreadEnd(conv.ai_thread_state, conv.last_player_at, now) : undefined;
  let playerReply: string | null = null;
  try {
    const { generateUnrestReply } = await import("../messaging/ai-player-chat");
    const { loadConversationHistory } = await import("../messaging/event-sms");
    const { loadLastOwnMessageAt, loadPlayerSnapshot, nactiSituaceTymu } = await import("../messaging/ai-player-spawn");
    const teamRow = await db.prepare("SELECT t.name, v.name as village_name FROM teams t LEFT JOIN villages v ON t.village_id = v.id WHERE t.id = ?")
      .bind(teamId).first<{ name: string; village_name: string | null }>();
    const snapshot = loadPlayerSnapshot({ ...player, life_context: JSON.stringify(lc) });
    const situaceKind = (await nactiSituaceTymu(db, teamId)).get(playerId);
    snapshot.zivotniSituace = situaceKind ? { kind: situaceKind, label: nazevSituace(situaceKind) } : undefined;
    const { loadRecentLifeEvent } = await import("../incidents/life-news");
    snapshot.recentLifeEvent = await loadRecentLifeEvent(db, teamId, playerId);
    const { nactiZnalostiHrace } = await import("../incidents/znalosti-db");
    snapshot.znalostiIncidentu = await nactiZnalostiHrace(db, { teamId, playerId });
    snapshot.lastOwnMessageAt = await loadLastOwnMessageAt(db, convId, playerId);
    const { loadOwnRecentLines } = await import("../messaging/repetition");
    snapshot.ownRecentLines = await loadOwnRecentLines(db, { playerId, convId });
    snapshot.coachAddress = await (await import("../messaging/address-form")).loadCoachAddress(db, { playerId, convId });
    // Historie bez právě poslané zprávy trenéra (ta jde do promptu zvlášť).
    const history = (await loadConversationHistory(db, convId, 9));
    if (history.at(-1)?.sender === "coach" && history.at(-1)?.body === coachMessage) history.pop();
    playerReply = await generateUnrestReply(env, snapshot, { teamName: teamRow?.name ?? "", villageName: teamRow?.village_name ?? undefined }, {
      coachMessage,
      unrestReason: unrest.teamName ? `trenér odmítl nabídku od ${unrest.teamName}, o kterou jsi stál` : "trenér ti zatrhl přestup, o který jsi stál",
      outcome,
      history: history.slice(-8),
      threadEnd,
    });
  } catch (e) {
    logger.warn({ module: "unrest" }, "AI reply failed, using fallback", e);
  }
  if (playerReply) {
    playerReply = await sendPlayerSmsToConversation(db, convId, playerRef, playerReply, { ai_generated: true, scenario_id: "unrest_reply", outcome });
  } else {
    const pool = outcome === "calmed" && threadEnd?.tone === "negative" ? GRUDGING_REPLIES : FALLBACK_REPLIES[outcome];
    playerReply = (await sendPlayerTemplateSMS(db, teamId, playerRef, pool, {
      seed: `unrest|${playerId}|${action.id}|${nowIso}`, convId, metadata: { scenario_id: "unrest_reply", outcome },
    })).body;
  }

  logger.info({ module: "unrest" }, `unrest-talk ${action.id}: ${name} ${playerRef.lastName} outcome=${outcome} level ${unrest.level}→${newLevel}`);
  return { ok: true, outcome, effects, playerReply, unrestLevel: newLevel };
}

/**
 * Předchozí rozhovor s hráčem skončil (vlákno `done` s výsledkem) a hráč v něm naposledy psal
 * před méně než `THREAD_END_MEMORY_MINUTES` minutami: jak skončil a kdy. Jinak undefined.
 */
export function recentThreadEnd(rawState: string | null, lastPlayerAt: string | null, now: Date): ThreadEnd | undefined {
  if (!rawState || !lastPlayerAt) return undefined;
  let state: { awaiting?: string; resolution?: { tone?: string; summary?: string } | null };
  try { state = JSON.parse(rawState) as typeof state; } catch (e) {
    logger.warn({ module: "unrest" }, "stav vlákna pro odpověď na dohodu", e);
    return undefined;
  }
  const tone = state.resolution?.tone;
  if (state.awaiting !== "done" || (tone !== "positive" && tone !== "negative" && tone !== "neutral")) return undefined;
  const minutesAgo = (now.getTime() - Date.parse(lastPlayerAt)) / 60_000;
  if (!Number.isFinite(minutesAgo) || minutesAgo < 0 || minutesAgo > THREAD_END_MEMORY_MINUTES) return undefined;
  return { tone, summary: state.resolution?.summary ?? "", minutesAgo };
}

/**
 * „Pustit ho“: klub, jehož nabídku trenér odmítl, pošle stejnou nabídku znovu (s novou lhůtou).
 * Vrací id nové nabídky, nebo null, když už to nejde (hráč je na hostování, nabídka čeká…).
 */
async function recreateOffer(db: D1Database, teamId: string, player: Record<string, unknown>, unrest: TransferUnrest): Promise<string | null> {
  const offer = unrest.offer;
  if (!offer?.virtualTeamData) return null;
  const pending = await db.prepare(
    "SELECT 1 FROM transfer_offers WHERE player_id = ? AND status IN ('pending','countered') LIMIT 1",
  ).bind(player.id as string).first()
    .catch((e) => { logger.warn({ module: "unrest" }, "čekající nabídka na hráče", e); return null; });
  if (pending) return null;
  const vd = (() => { try { return JSON.parse(offer.virtualTeamData!) as { name?: string; rating?: number; country?: string }; } catch { return null; } })();
  if (!vd?.name) return null;
  const { offerReplyDeadline } = await import("./offer-deadline");
  const { computeInterestForOffer } = await import("./player-interest");
  const { jobLureOf } = await import("./job-lure");
  const interest = await computeInterestForOffer(db, player.id as string, {
    fromTeamId: "virtual_ai", offerAmount: offer.amount, virtualRating: vd.rating ?? null, virtualCountry: vd.country ?? null,
    virtualJob: jobLureOf(offer.virtualTeamData) !== null,
  }).catch((e) => { logger.warn({ module: "unrest" }, "zájem u obnovené nabídky", e); return null; });
  const price = offer.amount.toLocaleString("cs");
  const message = vd.country === "DE"
    ? `Dobrý den pane trenér, vy nám volat, tak my to zkusit znovu. ${vd.name} platit ${price} Kč za ${player.first_name as string} ${player.last_name as string}. Danke!`
    : `Volal jste nám, tak to zkusíme znovu. Nabízíme ${price} Kč, peníze máme připravené.`;
  const id = crypto.randomUUID();
  await db.prepare(
    `INSERT INTO transfer_offers (id, player_id, from_team_id, to_team_id, offer_amount, offer_type, status, message, virtual_team_data, player_interest, expires_at, created_at)
     VALUES (?, ?, 'virtual_ai', ?, ?, 'transfer', 'pending', ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))`,
  ).bind(id, player.id as string, player.team_id as string, offer.amount, message, offer.virtualTeamData, interest?.level ?? null, offerReplyDeadline()).run();
  return id;
}
