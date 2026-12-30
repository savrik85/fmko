/**
 * Kauzy pro redaktory — skutečné průšvihy klubu, na které se dá v rozhovoru zeptat.
 *
 * Redaktoři byli se všemi zadobře a ptali se jen na formu a sestavu. Mají umět
 * i konfrontaci a bulvár, ale nesmí si nic vymýšlet. Proto dostávají hotové věty
 * složené z dat (hospoda, krádeže, pokuty, dluhy, prodeje, sliby, trenérova
 * vlastní slova z minula, nespokojený hráč, sponzoři, ostuda v poháru, cizí
 * skauti) a k nim jména, která v nich smí použít. Domýšlet smí jen otázkou,
 * nikdy tvrzením.
 *
 * Věty jsou ve třetí osobě („trenér slíbil…"), protože předzápasový rozhovor vyká
 * a pozápasový tyká; přeformulování do oslovení je práce otázky, ne faktu.
 */

import { logger } from "../lib/logger";
import { createRng } from "../generators/rng";
import { seedFromString } from "../lib/seed";
import { sanitizeForPrompt } from "./post-match-context";
import { loadScoutStories, storyFact } from "./scout-leads";
import type { JournalistStyle } from "./journalists";

const M = "press-scandals";

export type ScandalKind =
  | "pub" | "club_incident" | "sanction" | "debt" | "sale" | "purchase"
  | "promise" | "own_words" | "same_owner" | "fans" | "unrest" | "sponsor" | "cup" | "socky" | "scouting";

export interface Scandal {
  /** Klíč konkrétní kauzy. Podle něj se tatáž kauza neotevírá v dalších rozhovorech znovu. */
  ref: string;
  kind: ScandalKind;
  /** Hotová věta s fakty. Nic víc redaktor o kauze neví. */
  fact: string;
  /** Jména, která věta obsahuje. */
  names: string[];
  /** Čím vyšší, tím spíš se na to redaktor zeptá. */
  weight: number;
}

/**
 * Hospodské historky, které stojí za otázku. Chybí ty, co souvisí s vyšetřováním
 * krádeže (chlubení, drby, rvačka se zlodějem): pojmenovávají pachatele, kterého
 * manažer teprve hledá, a článek čte celá liga.
 */
const PUB_TYPES: Record<string, number> = {
  drunk_fight: 6,
  cross_team_fight: 6,
  stezuje_si_na_trenera: 6,
  vudce_trener_hadka: 5,
  vudce_konfrontace: 4,
  coach_lost_bet: 4,
  coach_naps: 4,
  coach_scold: 3,
  cross_team_provocation: 3,
  drink_record: 3,
  pije_na_sekeru: 3,
  tab: 3,
  utraci_za_rundy: 2,
  pub_accident: 3,
  wife_call: 2,
  vudce_kara_hrace: 2,
  vudce_vytka: 2,
};

/** Co koho z redakce láká. Násobí váhu kauzy. */
const STYLE_AFFINITY: Record<JournalistStyle, Partial<Record<ScandalKind, number>>> = {
  bulvar: { pub: 2, club_incident: 1.8, same_owner: 1.5, debt: 1.5, fans: 1.3, sale: 1.2, unrest: 1.6, sponsor: 1.5, cup: 1.4, socky: 2, scouting: 1.2 },
  vycurany: { own_words: 2.2, promise: 1.8, same_owner: 1.5, pub: 1.2, unrest: 1.6, sponsor: 1.3, socky: 1.6, scouting: 1.8 },
  seriozni: { own_words: 1.5, sanction: 1.8, debt: 1.6, sale: 1.5, purchase: 1.5, pub: 0.4, sponsor: 1.4, cup: 1.2, socky: 0.5, scouting: 2 },
  patriot: { fans: 2, sale: 1.5, pub: 0.6, sponsor: 2, cup: 1.5, unrest: 1.2, socky: 0.8, scouting: 1.2 },
};

export function formatCzk(n: number): string {
  return `${Math.round(n).toLocaleString("cs-CZ")} Kč`;
}

function dayOf(d: string | null | undefined): string {
  return String(d ?? "").slice(0, 10);
}

function firstSentence(text: string, max = 140): string {
  const t = text.replace(/\s+/g, " ").trim();
  const end = t.search(/[.!?…](\s|$)/);
  const sentence = end > 0 ? t.slice(0, end + 1) : t;
  return sentence.length > max ? `${sentence.slice(0, max - 1).trimEnd()}…` : sentence;
}

// ── Jednotlivé zdroje ────────────────────────────────────────────────────────

interface Attendee { playerId: string; firstName: string; lastName: string }
interface PubStory { type: string; playerIds?: string[]; text?: string; incidentId?: string }

async function pubScandals(db: D1Database, teamId: string, gameDate: string): Promise<Scandal[]> {
  const rows = await db.prepare(
    `SELECT game_date, attendees, incidents FROM pub_sessions
     WHERE team_id = ? AND game_date >= date(?, '-7 days') ORDER BY game_date DESC LIMIT 6`,
  ).bind(teamId, gameDate).all<{ game_date: string; attendees: string; incidents: string }>()
    .catch((e) => { logger.warn({ module: M }, "hospoda", e); return { results: [] as Array<{ game_date: string; attendees: string; incidents: string }> }; });

  const out: Scandal[] = [];
  for (const r of rows.results ?? []) {
    let attendees: Attendee[] = [];
    let stories: PubStory[] = [];
    try {
      attendees = JSON.parse(r.attendees) as Attendee[];
      stories = JSON.parse(r.incidents) as PubStory[];
    } catch (e) {
      logger.warn({ module: M }, "nečitelný večer v hospodě", e);
      continue;
    }
    for (const s of stories) {
      const weight = PUB_TYPES[s.type];
      if (!weight || s.incidentId || !s.text) continue;
      const names = (s.playerIds ?? [])
        .map((id) => attendees.find((a) => a.playerId === id))
        .filter((a): a is Attendee => !!a)
        .map((a) => `${a.firstName} ${a.lastName}`);
      out.push({
        ref: `pub:${dayOf(r.game_date)}:${s.type}:${(s.playerIds ?? [])[0] ?? ""}`,
        kind: "pub",
        fact: `V hospodě se mezi lidmi vypráví: „${s.text.trim()}"`,
        names,
        weight,
      });
    }
  }
  return out;
}

/** Jak klub s odhaleným hráčem naložil. Klíče jsou `AkceTrestu` z incidents/typy.ts. */
const PUNISHMENT: Record<string, string> = {
  srazka: "Klub mu to strhává z výplaty.",
  pokuta: "Klub mu dal pokutu.",
  vyradit: "Klub ho na pár zápasů vyřadil.",
  vyhodit: "Klub ho vyhodil.",
  policie: "Klub to předal policii.",
  nechat_byt: "Klub to nechal být.",
  odpustit: "Klub mu to odpustil.",
};

async function clubIncidentScandals(db: D1Database, teamId: string, gameDate: string): Promise<Scandal[]> {
  // Jen to, co se opravdu stalo. Uzavřená hrozba (`nestalo_se`, konec sezóny bez
  // pachatele) má v textu jen řeči z hospody a redaktor by z ní udělal krádež,
  // která nikdy nebyla.
  const rows = await db.prepare(
    `SELECT ci.id, ci.category, ci.status, ci.resolution, ci.text, ci.culprit_type, ci.culprit_revealed,
            p.first_name, p.last_name
     FROM club_incidents ci
     LEFT JOIN players p ON p.id = ci.culprit_player_id AND ci.culprit_revealed = 1
     WHERE ci.team_id = ? AND ci.category IN ('kradez','poskozeni')
       AND (ci.status IN ('otevreny','policie','probiha')
            OR (ci.status = 'uzavreny' AND (ci.resolution IN ('nevyreseno','srazka','pokuta','vyradit','vyhodit','policie','nechat_byt','odpustit')
                                            OR (ci.resolution IS NULL AND ci.culprit_revealed = 1))))
       AND substr(ci.game_date, 1, 10) >= date(?, '-14 days')
     ORDER BY ci.game_date DESC LIMIT 4`,
  ).bind(teamId, gameDate).all<{
    id: string; category: string; status: string; resolution: string | null; text: string;
    culprit_type: string | null; culprit_revealed: number; first_name: string | null; last_name: string | null;
  }>().catch((e) => { logger.warn({ module: M }, "průšvihy v klubu", e); return { results: [] }; });

  return (rows.results ?? []).map((r) => {
    const culprit = r.culprit_revealed === 1 && r.culprit_type === "hrac" && r.first_name
      ? `${r.first_name} ${r.last_name}` : null;
    const suffix = culprit
      ? [
        r.text.includes(culprit) ? "" : `Ukázalo se, že to udělal ${culprit}, hráč klubu.`,
        PUNISHMENT[r.resolution ?? ""] ?? "",
      ].filter(Boolean).map((v) => ` ${v}`).join("")
      : r.status === "policie" ? " Případ řeší policie."
      : r.resolution === "nevyreseno" ? " Kdo to udělal, se nezjistilo."
      : r.status === "uzavreny" ? ""
      : " Pachatel zatím není známý.";
    return {
      ref: `incident:${r.id}`,
      kind: "club_incident" as const,
      fact: `V klubu se stal průšvih: ${r.text.trim()}${suffix}`,
      names: culprit ? [culprit] : [],
      weight: (r.category === "kradez" ? 5 : 3) + (culprit ? 3 : 0),
    };
  });
}

async function sanctionScandals(db: D1Database, teamId: string, gameDate: string): Promise<Scandal[]> {
  const rows = await db.prepare(
    `SELECT id, amount, reason FROM competition_sanctions
     WHERE team_id = ? AND status IN ('issued','appealed') AND amount > 0
       AND substr(game_date, 1, 10) >= date(?, '-21 days')
     ORDER BY game_date DESC LIMIT 10`,
  ).bind(teamId, gameDate).all<{ id: string; amount: number; reason: string }>()
    .catch((e) => { logger.warn({ module: M }, "pokuty od svazu", e); return { results: [] }; });

  const list = rows.results ?? [];
  if (list.length === 0) return [];
  const lowerFirst = (r: string) => r.charAt(0).toLowerCase() + r.slice(1);
  const latest = list[0];
  if (list.length === 1) {
    return [{
      ref: `sanction:${latest.id}`, kind: "sanction",
      fact: `Disciplinárka klubu napařila pokutu ${formatCzk(latest.amount)} za ${lowerFirst(latest.reason)}.`,
      names: [], weight: 4,
    }];
  }
  const total = list.reduce((s, r) => s + r.amount, 0);
  return [{
    ref: `sanction:${latest.id}`, kind: "sanction",
    fact: `Za poslední tři týdny dostal klub od svazu ${list.length} pokut, dohromady ${formatCzk(total)}, naposledy za ${lowerFirst(latest.reason)}.`,
    names: [], weight: 5,
  }];
}

async function debtScandals(db: D1Database, teamId: string, budget: number | null, gameDate: string): Promise<Scandal[]> {
  const out: Scandal[] = [];
  if (budget != null && budget < 0) {
    // Zaokrouhleno na tisíce: bulvár ví, že je klub v minusu, ne na korunu kolik.
    const thousands = Math.floor(Math.abs(budget) / 1000) * 1000;
    out.push({
      ref: `debt:minus:${dayOf(gameDate).slice(0, 7)}`, kind: "debt",
      fact: thousands >= 1000
        ? `Klub je na účtu v minusu, víc než ${formatCzk(thousands)}.`
        : "Klub je na účtu v minusu.",
      names: [], weight: 5,
    });
  }
  const loan = await db.prepare(
    `SELECT id, remaining FROM cash_loans WHERE team_id = ? AND status = 'active'
     ORDER BY remaining DESC LIMIT 1`,
  ).bind(teamId).first<{ id: string; remaining: number }>()
    .catch((e) => { logger.warn({ module: M }, "půjčky", e); return null; });
  if (loan && loan.remaining > 0) {
    out.push({
      ref: `debt:loan:${loan.id}`, kind: "debt",
      fact: `Klub splácí půjčku z každého zápasu, vrátit musí ještě ${formatCzk(loan.remaining)}.`,
      names: [], weight: 3,
    });
  }
  return out;
}

async function transferScandals(db: D1Database, teamId: string, gameDate: string): Promise<Scandal[]> {
  const out: Scandal[] = [];

  // Prodej: cenu nese nová smlouva u kupujícího, odchozí smlouva má poplatek nulový.
  const sold = await db.prepare(
    `SELECT pc.id, p.first_name, p.last_name, t.name AS new_team,
            (SELECT x.fee FROM player_contracts x WHERE x.player_id = pc.player_id AND x.is_active = 1 LIMIT 1) AS fee
     FROM player_contracts pc
     JOIN players p ON p.id = pc.player_id
     LEFT JOIN teams t ON t.id = p.team_id
     WHERE pc.team_id = ? AND pc.leave_type = 'transfer'
       AND substr(pc.left_at, 1, 10) >= date(?, '-10 days')
     ORDER BY p.overall_rating DESC LIMIT 1`,
  ).bind(teamId, gameDate).first<{ id: string; first_name: string; last_name: string; new_team: string | null; fee: number | null }>()
    .catch((e) => { logger.warn({ module: M }, "prodeje", e); return null; });
  if (sold?.new_team) {
    const name = `${sold.first_name} ${sold.last_name}`;
    out.push({
      ref: `sale:${sold.id}`, kind: "sale",
      fact: sold.fee && sold.fee > 0
        ? `${name} nedávno přestoupil do týmu ${sold.new_team}, klub za něj dostal ${formatCzk(sold.fee)}.`
        : `${name} nedávno odešel do týmu ${sold.new_team}.`,
      names: [name], weight: 3,
    });
  }

  const bought = await db.prepare(
    `SELECT pc.id, pc.fee, pc.from_club_name, p.first_name, p.last_name
     FROM player_contracts pc
     JOIN players p ON p.id = pc.player_id
     WHERE pc.team_id = ? AND pc.is_active = 1 AND pc.join_type = 'transfer' AND pc.fee > 0
       AND substr(pc.joined_at, 1, 10) >= date(?, '-10 days')
     ORDER BY pc.fee DESC LIMIT 1`,
  ).bind(teamId, gameDate).first<{ id: string; fee: number; from_club_name: string | null; first_name: string; last_name: string }>()
    .catch((e) => { logger.warn({ module: M }, "nákupy", e); return null; });
  if (bought) {
    const name = `${bought.first_name} ${bought.last_name}`;
    out.push({
      ref: `purchase:${bought.id}`, kind: "purchase",
      fact: `${name} nedávno přišel do klubu${bought.from_club_name ? ` z týmu ${bought.from_club_name}` : ""}, stál ${formatCzk(bought.fee)}.`,
      names: [name], weight: 2,
    });
  }
  return out;
}

async function promiseScandals(db: D1Database, teamId: string, gameDate: string): Promise<Scandal[]> {
  const rows = await db.prepare(
    `SELECT pp.id, pp.type, pp.details, p.first_name, p.last_name
     FROM player_promises pp JOIN players p ON p.id = pp.player_id
     WHERE pp.team_id = ? AND pp.status = 'broken'
       AND substr(COALESCE(pp.resolved_at, pp.made_at), 1, 10) >= date(?, '-21 days')
     ORDER BY pp.resolved_at DESC LIMIT 2`,
  ).bind(teamId, gameDate).all<{ id: string; type: string; details: string | null; first_name: string; last_name: string }>()
    .catch((e) => { logger.warn({ module: M }, "porušené sliby", e); return { results: [] }; });

  return (rows.results ?? []).map((r) => {
    const name = `${r.first_name} ${r.last_name}`;
    let club: string | null = null;
    try { club = r.details ? (JSON.parse(r.details) as { club?: string | null }).club ?? null : null; } catch (e) {
      logger.warn({ module: M }, "detaily slibu", e);
    }
    const what = r.type === "minutes" ? "že bude víc hrát"
      : r.type === "transfer" ? `že ho pustí na přestup${club ? ` do týmu ${club}` : ""}`
      : "že ho uvolní z klubu";
    return {
      ref: `promise:${r.id}`, kind: "promise" as const,
      fact: `${name} dostal od trenéra slib, ${what}. Trenér ho nedodržel.`,
      names: [name], weight: 6,
    };
  });
}

/**
 * Trenérova slova z minulého předzápasového rozhovoru, když pak zápas nevyšel.
 * Nejostřejší konfrontace, jaká jde udělat bez jediného vymyšleného slova.
 */
async function ownWordsScandal(db: D1Database, teamId: string, currentCalendarId: string | null): Promise<Scandal[]> {
  const prev = await db.prepare(
    `SELECT ci.id, ci.answers, ci.match_calendar_id FROM coach_interviews ci
     WHERE ci.team_id = ? AND ci.status = 'answered' AND COALESCE(ci.kind, 'pre_match') = 'pre_match'
       AND ci.match_calendar_id NOT LIKE 'season-%' AND ci.match_calendar_id != ?
     ORDER BY ci.created_at DESC LIMIT 1`,
  ).bind(teamId, currentCalendarId ?? "").first<{ id: string; answers: string | null; match_calendar_id: string }>()
    .catch((e) => { logger.warn({ module: M }, "minulý rozhovor", e); return null; });
  if (!prev?.answers) return [];

  const match = await db.prepare(
    `SELECT m.home_team_id, m.home_score, m.away_score, ht.name AS home_name, at.name AS away_name
     FROM matches m JOIN teams ht ON ht.id = m.home_team_id JOIN teams at ON at.id = m.away_team_id
     WHERE m.calendar_id = ?1 AND (m.home_team_id = ?2 OR m.away_team_id = ?2) AND m.status = 'simulated'
     LIMIT 1`,
  ).bind(prev.match_calendar_id, teamId).first<{
    home_team_id: string; home_score: number; away_score: number; home_name: string; away_name: string;
  }>().catch((e) => { logger.warn({ module: M }, "zápas minulého rozhovoru", e); return null; });
  if (!match) return [];

  const isHome = match.home_team_id === teamId;
  const own = isHome ? match.home_score : match.away_score;
  const opp = isHome ? match.away_score : match.home_score;
  if (own > opp) return [];
  const opponentName = isHome ? match.away_name : match.home_name;

  let answers: string[] = [];
  try { answers = JSON.parse(prev.answers) as string[]; } catch (e) {
    logger.warn({ module: M }, "odpovědi minulého rozhovoru", e);
    return [];
  }
  // Nejdelší odpověď bývá ta, ve které se trenér nejvíc rozpovídal a nejvíc slíbil.
  const longest = answers.filter((a) => typeof a === "string" && a.trim().length >= 25)
    .sort((a, b) => b.length - a.length)[0];
  if (!longest) return [];
  const quote = sanitizeForPrompt(firstSentence(longest), 160).replace(/["„“”]/g, "'");

  return [{
    ref: `own_words:${prev.id}`, kind: "own_words",
    fact: `Před zápasem s týmem ${opponentName} trenér řekl novinám: „${quote}" Zápas pak skončil ${own < opp ? "prohrou" : "remízou"} ${own}:${opp}.`,
    names: [], weight: own < opp ? 6 : 3,
  }];
}

async function sameOwnerScandal(db: D1Database, teamId: string, opponentTeamId: string | null): Promise<Scandal[]> {
  const rows = await db.prepare(
    `SELECT b.team_id, t.name FROM club_links a
     JOIN club_links b ON b.group_id = a.group_id AND b.team_id != a.team_id
     JOIN teams t ON t.id = b.team_id
     WHERE a.team_id = ?`,
  ).bind(teamId).all<{ team_id: string; name: string }>()
    .catch((e) => { logger.warn({ module: M }, "propojené kluby", e); return { results: [] }; });
  const list = rows.results ?? [];
  if (list.length === 0) return [];

  const opponentLink = opponentTeamId ? list.find((r) => r.team_id === opponentTeamId) : undefined;
  if (opponentLink) {
    return [{
      ref: `same_owner:${opponentLink.team_id}:${opponentTeamId}`, kind: "same_owner",
      fact: `Klub má stejného majitele jako soupeř, tým ${opponentLink.name}.`,
      names: [], weight: 8,
    }];
  }
  return [{
    ref: `same_owner:${list.map((r) => r.team_id).sort().join(",")}`, kind: "same_owner",
    fact: `Klub má stejného majitele jako ${list.map((r) => `tým ${r.name}`).join(" a ")}.`,
    names: [], weight: 2,
  }];
}

/** Tribuna: kampaně proti trenérovi či hráči, výtržnosti, vyhrocená rivalita, špatná nálada. */
async function fanScandals(db: D1Database, teamId: string): Promise<Scandal[]> {
  const out: Scandal[] = [];
  const campaign = await db.prepare(
    `SELECT id, kind, target_name, podpisy FROM fan_campaigns
     WHERE team_id = ? AND status IN ('sbira','splnena')
     ORDER BY podpisy DESC LIMIT 1`,
  ).bind(teamId).first<{ id: string; kind: string; target_name: string; podpisy: number }>()
    .catch((e) => { logger.warn({ module: M }, "kampaň fanoušků", e); return null; });
  if (campaign) {
    out.push(campaign.kind === "trener_ven"
      ? {
        ref: `fans:campaign:${campaign.id}`, kind: "fans",
        fact: `Na tribuně se objevil transparent s trenérovým jménem a slovem „konči", podepsalo se pod to ${campaign.podpisy} lidí.`,
        names: [], weight: 8,
      }
      : {
        ref: `fans:campaign:${campaign.id}`, kind: "fans",
        fact: `Fanoušci sbírají podpisy za to, aby ${campaign.target_name} přestal nastupovat, mají jich ${campaign.podpisy}.`,
        names: [campaign.target_name], weight: 6,
      });
  }

  const disorder = await db.prepare(
    `SELECT COUNT(*) AS n, COALESCE(SUM(fine), 0) AS fines FROM fan_incidents
     WHERE team_id = ? AND created_at > datetime('now', '-30 days')`,
  ).bind(teamId).first<{ n: number; fines: number }>()
    .catch((e) => { logger.warn({ module: M }, "výtržnosti fanoušků", e); return null; });
  if (disorder && disorder.n >= 2) {
    out.push({
      ref: `fans:disorder:${disorder.n}`, kind: "fans",
      fact: `Za poslední měsíc má klub ${disorder.n} zápisů o výtržnostech fanoušků a na pokutách zaplatil ${formatCzk(disorder.fines)}.`,
      names: [], weight: 4,
    });
  }

  const rival = await db.prepare(
    `SELECT CASE WHEN r.team_a = ?1 THEN tb.name ELSE ta.name END AS opponent
     FROM fan_rivalries r
     LEFT JOIN teams ta ON ta.id = r.team_a
     LEFT JOIN teams tb ON tb.id = r.team_b
     WHERE (r.team_a = ?1 OR r.team_b = ?1) AND r.heat >= 60
     ORDER BY r.heat DESC LIMIT 1`,
  ).bind(teamId).first<{ opponent: string | null }>()
    .catch((e) => { logger.warn({ module: M }, "rivalita fanoušků", e); return null; });
  if (rival?.opponent) {
    out.push({
      ref: `fans:rivalry:${rival.opponent}`, kind: "fans",
      fact: `Mezi fanoušky klubu a fanoušky týmu ${rival.opponent} je to dlouhodobě vyhrocené.`,
      names: [], weight: 2,
    });
  }

  const mood = await db.prepare("SELECT ROUND(AVG(mood)) AS m FROM fan_groups WHERE team_id = ?")
    .bind(teamId).first<{ m: number | null }>()
    .catch((e) => { logger.warn({ module: M }, "nálada fanoušků", e); return null; });
  if (mood?.m != null && mood.m <= 28) {
    out.push({
      ref: "fans:mood", kind: "fans",
      fact: "Nálada na tribuně je dlouhodobě špatná a chodí míň lidí.",
      names: [], weight: 3,
    });
  }
  return out;
}

/**
 * Hráč, který chtěl pryč a klub ho nepustil (`life_context.transferUnrest`). Jen kdo je
 * opravdu naštvaný (od 40), tichá nespokojenost do novin nepatří.
 */
async function unrestScandals(db: D1Database, teamId: string): Promise<Scandal[]> {
  const row = await db.prepare(
    `SELECT id, first_name, last_name,
            CAST(json_extract(life_context, '$.transferUnrest.level') AS INTEGER) AS level,
            json_extract(life_context, '$.transferUnrest.teamName') AS wanted_team,
            json_extract(life_context, '$.transferUnrest.since') AS since
     FROM players
     WHERE team_id = ? AND (status IS NULL OR status = 'active')
       AND CAST(json_extract(life_context, '$.transferUnrest.level') AS INTEGER) >= 40
     ORDER BY level DESC LIMIT 1`,
  ).bind(teamId).first<{ id: string; first_name: string; last_name: string; level: number; wanted_team: string | null; since: string | null }>()
    .catch((e) => { logger.warn({ module: M }, "nespokojený hráč", e); return null; });
  if (!row) return [];
  const name = `${row.first_name} ${row.last_name}`;
  const mood = row.level >= 70 ? "je hodně naštvaný" : "je nespokojený";
  return [{
    ref: `unrest:${row.id}:${dayOf(row.since)}`, kind: "unrest",
    fact: row.wanted_team
      ? `${name} chtěl přestoupit do týmu ${row.wanted_team}, klub ho nepustil a hráč ${mood}.`
      : `${name} chce z klubu odejít a ${mood}.`,
    names: [name], weight: row.level >= 70 ? 7 : 5,
  }];
}

/**
 * Sponzoři: klub nebo stadion přejmenovaný po sponzorovi (`club_events`) a slib sponzorovi,
 * který klub nesplnil. Přejmenování nese staré jméno z novinky o přejmenování.
 */
async function sponsorScandals(db: D1Database, teamId: string, gameDate: string): Promise<Scandal[]> {
  const out: Scandal[] = [];
  const renames = await db.prepare(
    `SELECT id, kind, payload FROM club_events
     WHERE team_id = ? AND kind IN ('prejmenovani_klubu', 'prejmenovani_stadionu')
       AND substr(COALESCE(game_date, created_at), 1, 10) >= date(?, '-21 days')
     ORDER BY created_at DESC LIMIT 2`,
  ).bind(teamId, gameDate).all<{ id: string; kind: string; payload: string | null }>()
    .catch((e) => { logger.warn({ module: M }, "přejmenování po sponzorovi", e); return { results: [] }; });
  for (const r of renames.results ?? []) {
    if (r.kind === "prejmenovani_klubu") {
      const team = await db.prepare("SELECT name, league_id FROM teams WHERE id = ?").bind(teamId)
        .first<{ name: string; league_id: string | null }>()
        .catch((e) => { logger.warn({ module: M }, "název klubu", e); return null; });
      if (!team) continue;
      const news = await db.prepare(
        `SELECT headline FROM news WHERE league_id = ? AND type = 'rename' AND headline LIKE ?
         ORDER BY created_at DESC LIMIT 1`,
      ).bind(team.league_id ?? "", `% mění název na ${team.name}`).first<{ headline: string }>()
        .catch((e) => { logger.warn({ module: M }, "novinka o přejmenování", e); return null; });
      const oldName = news?.headline.split(" mění název na ")[0]?.trim() || null;
      out.push({
        ref: `sponsor:rename:${r.id}`, kind: "sponsor",
        fact: oldName
          ? `Klub se nedávno přejmenoval podle hlavního sponzora: z ${oldName} je teď ${team.name}.`
          : `Klub nedávno vzal do názvu jméno hlavního sponzora, teď se jmenuje ${team.name}.`,
        names: [], weight: 5,
      });
    } else {
      let what: string | null = null;
      try { what = r.payload ? (JSON.parse(r.payload) as { co?: string }).co ?? null : null; } catch (e) {
        logger.warn({ module: M }, "přejmenování stadionu", e);
      }
      if (!what) continue;
      out.push({
        ref: `sponsor:stadium:${r.id}`, kind: "sponsor",
        fact: `Stadion klubu nese nově jméno sponzora: ${what}.`,
        names: [], weight: 3,
      });
    }
  }

  const broken = await db.prepare(
    `SELECT sp.id, sp.kind, sp.params, sp.penalty, sc.sponsor_name
     FROM sponsor_promises sp LEFT JOIN sponsor_contracts sc ON sc.id = sp.contract_id
     WHERE sp.team_id = ? AND sp.status = 'broken'
       AND substr(sp.resolved_at, 1, 10) >= date(?, '-21 days')
     ORDER BY sp.resolved_at DESC LIMIT 1`,
  ).bind(teamId, gameDate).first<{ id: string; kind: string; params: string | null; penalty: number | null; sponsor_name: string | null }>()
    .catch((e) => { logger.warn({ module: M }, "nesplněný slib sponzorovi", e); return null; });
  if (broken) {
    const { isPromiseKind } = await import("../sponsors/promise-kinds");
    const { promiseLabel } = await import("../sponsors/promise-eval");
    let label: string | null = null;
    try {
      label = isPromiseKind(broken.kind) ? promiseLabel(broken.kind, broken.params ? JSON.parse(broken.params) : {}) : null;
    } catch (e) {
      logger.warn({ module: M }, "popis slibu sponzorovi", e);
    }
    const sponsor = broken.sponsor_name ? `sponzorovi ${broken.sponsor_name}` : "sponzorovi";
    const penalty = broken.penalty && broken.penalty > 0 ? `, za porušení zaplatil ${formatCzk(broken.penalty)}` : "";
    out.push({
      ref: `sponsor:promise:${broken.id}`, kind: "sponsor",
      fact: `Klub slíbil ${sponsor}${label ? ` ${label}` : " splnit podmínku smlouvy"} a slib nesplnil${penalty}.`,
      names: [], weight: 6,
    });
  }
  return out;
}

/** Ostuda v poháru: vyřazení výrazně slabším soupeřem (`cup_matches.upset`). */
async function cupScandals(db: D1Database, teamId: string, gameDate: string): Promise<Scandal[]> {
  const row = await db.prepare(
    `SELECT cm.id, cm.round, c.total_rounds, cm.home_score, cm.away_score, cm.home_pens, cm.away_pens,
            cm.home_cup_team_id = me.id AS is_home, w.name AS winner
     FROM cup_matches cm
     JOIN cup_competitions c ON c.id = cm.cup_id
     JOIN cup_teams me ON me.cup_id = cm.cup_id AND me.team_id = ?
     JOIN cup_teams w ON w.id = cm.winner_cup_team_id
     WHERE cm.upset = 1 AND cm.status = 'simulated'
       AND (cm.home_cup_team_id = me.id OR cm.away_cup_team_id = me.id) AND cm.winner_cup_team_id != me.id
       AND substr(cm.scheduled_at, 1, 10) >= date(?, '-21 days')
     ORDER BY cm.scheduled_at DESC LIMIT 1`,
  ).bind(teamId, gameDate).first<{
    id: string; round: number; total_rounds: number; home_score: number; away_score: number;
    home_pens: number | null; away_pens: number | null; is_home: number; winner: string;
  }>().catch((e) => { logger.warn({ module: M }, "vyřazení z poháru", e); return null; });
  if (!row) return [];
  const { roundName } = await import("../cup/cup");
  const own = row.is_home ? row.home_score : row.away_score;
  const opp = row.is_home ? row.away_score : row.home_score;
  const pens = row.home_pens != null && row.away_pens != null
    ? ` po penaltách ${row.is_home ? row.home_pens : row.away_pens}:${row.is_home ? row.away_pens : row.home_pens}`
    : "";
  return [{
    ref: `cup:upset:${row.id}`, kind: "cup",
    fact: `Klub vypadl z poháru (${roundName(row.round, row.total_rounds).toLowerCase()}) s výrazně slabším týmem ${row.winner}, prohrál ${own}:${opp}${pens}.`,
    names: [], weight: 7,
  }];
}

// ── Sběr a výběr ─────────────────────────────────────────────────────────────

/**
 * Všechny kauzy klubu, které se teď dají otevřít. Okna se počítají v herním čase
 * týmu, ne v reálném, protože tak běží i hospoda, smlouvy a pokuty.
 */
/** Za kolik dní se ještě redaktor ptá na to, co trenér napsal v Sockách. */
const SOCKY_DAYS = 7;

interface SockyRow {
  source_key: string;
  kind: string;
  actor_team_id: string;
  team_a_id: string;
  team_b_id: string;
  body: string | null;
  a_name: string | null;
  b_name: string | null;
}

/**
 * Socky: rýpnutí a urážky mezi kluby a do Zpravodaje, jak je vyhodnotil model
 * (`social_relation_effects`). Hlavně pro bulvár; uznání kauza není.
 */
export async function socialScandals(db: D1Database, teamId: string, now: Date = new Date()): Promise<Scandal[]> {
  const since = new Date(now.getTime() - SOCKY_DAYS * 86400000).toISOString();
  const rows = await db.prepare(
    `SELECT e.source_key, e.kind, e.actor_team_id, e.team_a_id, e.team_b_id,
            COALESCE(c.body, p.body) AS body, ta.name AS a_name, tb.name AS b_name
       FROM social_relation_effects e
       LEFT JOIN social_comments c ON e.source_key LIKE 'comment:%' AND c.id = substr(e.source_key, 9)
            AND c.deleted_at IS NULL AND c.removed_at IS NULL
       LEFT JOIN social_posts p ON e.source_key LIKE 'post:%' AND p.id = substr(e.source_key, 6)
            AND p.deleted_at IS NULL AND p.removed_at IS NULL
       LEFT JOIN teams ta ON ta.id = e.team_a_id
       LEFT JOIN teams tb ON tb.id = e.team_b_id
      WHERE e.kind IN ('tease', 'insult', 'journalist_tease', 'journalist_insult')
        AND (e.respect != 0 OR e.heat != 0)
        AND (e.team_a_id = ? OR e.team_b_id = ?) AND e.created_at >= ?
      ORDER BY e.created_at DESC LIMIT 12`,
  ).bind(teamId, teamId, since).all<SockyRow>()
    .catch((e) => { logger.warn({ module: M }, "Socky pro kauzy", e); return { results: [] as SockyRow[] }; });

  const out: Scandal[] = [];
  for (const r of rows.results) {
    if (!r.body) continue;
    const quote = `„${firstSentence(r.body, 160)}“`;
    const insult = r.kind.endsWith("insult");
    if (r.kind.startsWith("journalist_")) {
      if (r.actor_team_id !== teamId) continue;
      out.push({
        ref: `socky:${r.source_key}`, kind: "socky", names: [],
        fact: `Trenér v Sockách pod článkem Zpravodaje napsal o redakci: ${quote}`,
        weight: insult ? 6 : 3,
      });
      continue;
    }
    const otherName = (r.team_a_id === teamId ? r.b_name : r.a_name) ?? null;
    if (!otherName) continue;
    out.push(r.actor_team_id === teamId
      ? {
        ref: `socky:${r.source_key}`, kind: "socky", names: [otherName],
        fact: `Trenér v Sockách napsal na adresu klubu ${otherName}: ${quote}`,
        weight: insult ? 6 : 4,
      }
      : {
        ref: `socky:${r.source_key}`, kind: "socky", names: [otherName],
        fact: `Trenér klubu ${otherName} si v Sockách vzal na mušku tenhle klub: ${quote}`,
        weight: insult ? 5 : 3,
      });
  }
  return out;
}

/** Jak dlouho zpátky se redakce ptá na cizí skauty. */
const SCOUTING_DAYS = 14;

/** Cizí skauti za hráči klubu a klubový skaut za hráči odjinud, jen návštěvy, o kterých redakce ví. */
async function scoutingScandals(db: D1Database, teamId: string, gameDate: string): Promise<Scandal[]> {
  const stories = await loadScoutStories(db, new Date(Date.parse(gameDate) - SCOUTING_DAYS * 86_400_000))
    .catch((e) => { logger.warn({ module: M }, "skauti", e); return []; });
  return stories
    .filter((s) => s.club.id === teamId || s.visitors.some((v) => v.id === teamId))
    .map((s) => ({
      ref: `scouting:${s.player.id}`, kind: "scouting", names: [s.player.name],
      fact: storyFact(s, teamId), weight: s.visitors.length > 1 ? 6 : 5,
    }));
}

export async function loadScandals(
  db: D1Database,
  teamId: string,
  opts: { opponentTeamId?: string | null; calendarId?: string | null } = {},
): Promise<Scandal[]> {
  const team = await db.prepare("SELECT game_date, budget FROM teams WHERE id = ?")
    .bind(teamId).first<{ game_date: string | null; budget: number | null }>()
    .catch((e) => { logger.warn({ module: M }, "tým", e); return null; });
  const gameDate = dayOf(team?.game_date) || new Date().toISOString().slice(0, 10);

  const parts = await Promise.all([
    pubScandals(db, teamId, gameDate),
    clubIncidentScandals(db, teamId, gameDate),
    sanctionScandals(db, teamId, gameDate),
    debtScandals(db, teamId, team?.budget ?? null, gameDate),
    transferScandals(db, teamId, gameDate),
    promiseScandals(db, teamId, gameDate),
    ownWordsScandal(db, teamId, opts.calendarId ?? null),
    sameOwnerScandal(db, teamId, opts.opponentTeamId ?? null),
    fanScandals(db, teamId),
    unrestScandals(db, teamId),
    sponsorScandals(db, teamId, gameDate),
    cupScandals(db, teamId, gameDate),
    socialScandals(db, teamId),
    scoutingScandals(db, teamId, gameDate),
  ]);
  // Věty skládají i texty od hráčů (názvy klubů, důvody pokut z návrhů,
  // trenérova slova) a jdou do promptu. Bez oddělovačů a zalomení se z nich
  // nedá udělat pokyn pro model.
  const clean = (text: string, max: number) => sanitizeForPrompt(text, max).replace(/\s*\n+\s*/g, " ");
  return parts.flat().map((s) => ({ ...s, fact: clean(s.fact, 400), names: s.names.map((n) => clean(n, 80)) }));
}

export interface AskedBefore {
  /** Kauzy otevřené v posledních rozhovorech týmu, ty se hned znovu neotvírají. */
  usedRefs: Set<string>;
  /** Druhy, které mají pauzu: hospoda se neotvírá ve dvou rozhovorech po sobě (byla v každém druhém). */
  rest: Set<ScandalKind>;
}

/** Na co se redakce klubu ptala v posledních rozhovorech. */
export async function askedBefore(db: D1Database, teamId: string): Promise<AskedBefore> {
  const rows = await db.prepare(
    `SELECT topics FROM coach_interviews WHERE team_id = ? AND topics IS NOT NULL
     ORDER BY created_at DESC LIMIT 8`,
  ).bind(teamId).all<{ topics: string }>()
    .catch((e) => { logger.warn({ module: M }, "použité kauzy", e); return { results: [] }; });
  const asked: AskedBefore = { usedRefs: new Set(), rest: new Set() };
  for (const [i, r] of (rows.results ?? []).entries()) {
    try {
      for (const { ref } of JSON.parse(r.topics) as Array<{ ref?: string }>) {
        if (!ref) continue;
        asked.usedRefs.add(ref);
        if (i === 0 && ref.startsWith("pub:")) asked.rest.add("pub");
      }
    } catch (e) {
      logger.warn({ module: M }, "nečitelná témata rozhovoru", e);
    }
  }
  return asked;
}

/**
 * Vybere kauzy do jednoho rozhovoru: váženě podle závažnosti a povahy redaktora,
 * bez opakování z posledních rozhovorů a nanejvýš jednu od každého druhu.
 * Deterministické podle `seed`, ať opakovaný běh dá tentýž rozhovor.
 */
export function pickScandals(
  scandals: readonly Scandal[],
  opts: { style: JournalistStyle | null; count: number; seed: string; usedRefs?: ReadonlySet<string>; rest?: ReadonlySet<ScandalKind> },
): Scandal[] {
  const affinity = opts.style ? STYLE_AFFINITY[opts.style] : {};
  const rng = createRng(seedFromString(`scandal|${opts.seed}`));
  const weightedPick = <T,>(items: Array<{ item: T; w: number }>): T => {
    const total = items.reduce((sum, x) => sum + x.w, 0);
    let r = rng.random() * total;
    for (const x of items) {
      r -= x.w;
      if (r <= 0) return x.item;
    }
    return items[items.length - 1].item;
  };

  // Nejdřív jeden zástupce za každý druh. Jinak by hospoda, kde se za týden
  // sejde pět historek, přehlasovala jedinou pokutu nebo dluh jen počtem.
  const byKind = new Map<ScandalKind, Scandal[]>();
  for (const s of scandals) {
    if (opts.usedRefs?.has(s.ref) || opts.rest?.has(s.kind) || s.weight <= 0) continue;
    byKind.set(s.kind, [...(byKind.get(s.kind) ?? []), s]);
  }
  let pool = [...byKind.entries()]
    .map(([kind, list]) => {
      const representative = weightedPick(list.map((s) => ({ item: s, w: s.weight })));
      return { item: representative, w: Math.max(...list.map((s) => s.weight)) * (affinity[kind] ?? 1) };
    })
    .filter((x) => x.w > 0);

  const out: Scandal[] = [];
  while (out.length < opts.count && pool.length > 0) {
    const chosen = weightedPick(pool);
    out.push(chosen);
    pool = pool.filter((x) => x.item !== chosen);
  }
  return out;
}
