/**
 * Trenér pokutu promine v SMS („tuhle pokutu ti prominu“, „pade ti prominu“).
 *
 * Dřív se nestalo nic: trenér ji hráči prominul slovy a peníze zůstaly v kase (prod 11. a 18. 12.).
 * Teď se pokuta opravdu promine, a to dřív, než hráč odpoví, takže o tom ví. Pod zprávou trenéra
 * je poznámka jen pro něj, co se stalo a jestli to vadí těm, kdo za totéž platili.
 *
 * Bere se jen jasné prominutí v první osobě: ne omluva („promiň“), otázka, zápor ani obecné „první
 * absence se promíjí“ (tu hra promíjí sama). S podmínkou („prominu ti to, když přijdeš“) pokuta
 * platí dál a trenér se to dozví; důvod („když máš prázdný kapsy“) podmínka není.
 */

import { logger } from "../lib/logger";
import { forgiveFine } from "./actions";
import { addDays, gameDay } from "./store";

const M = "fines-forgive-sms";

/** Jak staré pokuty se slovy „promíjím“ ještě myslí. */
const FORGIVABLE_DAYS = 14;
/** Zmínka o pokutě chybí: bere se to, jen když hráč kvůli pokutě psal v posledních zprávách. */
const CONTEXT_MESSAGES = 4;

export interface FineForgiveness {
  /** Mluví o pokutě výslovně, nebo jen „promíjím ti to“ (pak rozhoduje, o čem si píšou). */
  explicit: boolean;
  /** Kolik pokut: jedna, vyjmenovaný počet („obě“, „ty tři pokuty“), nebo všechny. */
  count: number | "all";
  /** Částka, kterou trenér jmenoval. */
  amount: number | null;
  /** „Půlku ti prominu“: jde prominout jen celá pokuta. */
  partial: boolean;
  /** „Pade z té pokuty“: částka je část jedné pokuty, ne pokuta za 50 Kč odjinud. */
  outOf: boolean;
  /** „Prominu ti ji, když přijdeš“: hra podmínku nehlídá, pokuta zatím platí. */
  conditional: boolean;
}

/** Malá písmena bez diakritiky. */
function plain(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

const FORGIVE_RE = /\b(prominu|promijim|promineme|promijime)\b|\bprominul[ai]?\b(?=.*\bjs(em|me)\b)|\bjs(em|me)\b.*\bprominul[ai]?\b/;
/** Jiná slova pro prominutí platí jen spolu s pokutou („pokutu ti ruším“). */
const CANCEL_RE = /\b(odpoustim|odpustim|rusim|zrusim|skrtam|skrtnu|mazu|smazu)\b|\bjsem\b.*\b(odpustil|zrusil|skrtl|smazal)a?\b/;
/** „Pokutu pořád neplatíš“ je výtka, proto jen „nic neplatíš“. */
const NO_PAY_RE = /\b(nemusis (to |ji |ty |nic )?(za)?platit|(za)?platit (to |ji |ty |nic )?nemusis|neplat|nic neplatis)\b/;
const FINE_WORD_RE = /\b(pokut\w*|pade|padesat\w*|dvack\w*|tricitk\w*|ctyrick\w*|ctyricitk\w*|stovk\w*|kilo|petikilo|sazebnik\w*|\d+ ?kc|korun\w*)\b/;
const CONDITION_RE = /\b(jestli\w*|pokud|kdyz|kdyby|az|jinak|jakmile|mozna|uvidim\w*|zvazim|rozmyslim|bych|bychom)\b/;
/**
 * „Když“ je i důvod: „když máš prázdný kapsy, tak ti to prominu“ (E2E 26. 12.: hráč poděkoval a pokuta
 * platila dál). Důvod mluví o tom, co je nebo bylo, podmínka o tom, co hráč teprve udělá („když přijdeš“).
 * Při pochybnosti podmínka: trenér dostane poznámku a pokutu promine na stránce Pokuty.
 */
const WHEN_CLAUSE_RE = /\bkdyz\b(.*?)(?=,|;|\btak\b|\bkdyz\b|$)/g;
const PRESENT_OR_PAST_RE = /\b(mas|nemas|mate|nemate|jsi|jses|nejsi|je|jsou|neni|nejsou|ses|sis|byl[aoiy]?|nebyl[aoiy]?|mel[aoiy]?|nemel[aoiy]?|se (?:ti|vam) \w{3,}l[aoi]?)\b/;
const NOT_YET_RE = /\b(?:(?:ne)?bud\w*|(?!(?:jsme|mame)\b)\w+(?:eme|ime|ame)|(?!(?:mas|nemas|jses|ses|sis|cas|vcas|dnes|zas|nas|vas|hlas|pres)\b)\w+(?:es|is|as))\b/;

/** Promíjí se pod podmínkou? */
function isConditional(sentence: string): boolean {
  const withoutReasons = sentence.replace(WHEN_CLAUSE_RE, (clause, what: string) =>
    (PRESENT_OR_PAST_RE.test(what) && !NOT_YET_RE.test(what) ? " " : clause));
  return CONDITION_RE.test(withoutReasons);
}
/** Před slovesem: „příště ti to prominu“ není prominutí dnešní pokuty. */
const LATER_RE = /\b(priste|jindy|nikdy|nebudu|nechci|naposledy)\b/;
const PARTIAL_RE = /\b(pulku|pulka|polovinu|tretinu|ctvrtinu|cast|kousek|zbytek|neco z)\b/;

// „Pokuty“ je množné číslo i 2. pád jednotného („z té pokuty“, „půlku pokuty“). Víc pokut se
// promíjí, jen když je množné číslo jisté: E2E 26. 12. „pade z té pokuty ti prominu“ prominulo
// všech pět pokut hráče.
const FINE_ATTRIBUTES = "(?:(?:te|ty|tehle|tyhle|teto|tyto|tvoji|tvoje|tve|posledni|minule|dnesni|vcerejsi|jedne) )*";
const OUT_OF_FINE_RE = new RegExp(`\\b(?:z|ze|od) ${FINE_ATTRIBUTES}pokut[ay]?\\b`);
const SINGLE_FINE_RE = new RegExp(`\\b(?:pokutu|(?:te|tehle|teto|jedne) ${FINE_ATTRIBUTES}pokuty|(?:bez|u|do|misto|ohledne|vcetne|pulku|polovinu|tretinu|ctvrtinu|cast|kousek|zbytek) ${FINE_ATTRIBUTES}pokuty)\\b`);
const COUNT_WORDS: ReadonlyArray<[RegExp, number]> = [
  [/\b(obe|dve|2) (\w+ )?pokuty\b/, 2], [/\b(tri|3) (\w+ )?pokuty\b/, 3], [/\b(ctyri|4) (\w+ )?pokuty\b/, 4],
];

/** Kolik pokut trenér myslí. Při pochybnosti jedna: další promine na stránce Pokuty. */
function fineCount(sentence: string): number | "all" {
  if (/\bvsechny (\w+ )?pokuty\b/.test(sentence)) return "all";
  if (!/\bpokuty\b/.test(sentence) || OUT_OF_FINE_RE.test(sentence) || SINGLE_FINE_RE.test(sentence)) return 1;
  return COUNT_WORDS.find(([re]) => re.test(sentence))?.[1] ?? "all";
}

const WORD_AMOUNTS: ReadonlyArray<[RegExp, number]> = [
  [/\b(petikilo|pet set|petistovk\w*|pet stovek)\b/, 500],
  [/\b(dve ste|dve kila|dvoustovk\w*|dve stovky)\b/, 200],
  [/\b(tri sta|tri kila|tristovk\w*|tri stovky)\b/, 300],
  [/\b(tisicovk\w*|tisic|litr)\b/, 1000],
  [/\b(stopadesat\w*|sto padesat|kilo a pul)\b/, 150],
  [/\b(pade|padesat\w*)\b/, 50],
  // „Dvacet minut“ koruny nejsou, proto číslovka jen s korunami.
  [/\b(ctyrick\w*|ctyricitk\w*|ctyricet (kc|korun))\b/, 40],
  [/\b(tricitk\w*|tricet (kc|korun))\b/, 30],
  [/\b(dvack\w*|dvacet (kc|korun))\b/, 20],
  [/\b(kilo|stovk\w*|sto korun)\b/, 100],
];

function amountIn(sentence: string): number | null {
  // Číslo s tečkou nebo dvojtečkou je datum nebo hodina, ne koruny.
  const digits = /\b(\d{1,2} \d{3}|\d{2,4})\b(?![.:]|\s*(?:%|procent|dn|minut|hod))/.exec(sentence);
  if (digits) return Number(digits[1].replace(/\D/g, ""));
  return WORD_AMOUNTS.find(([re]) => re.test(sentence))?.[1] ?? null;
}

/** Prominutí pokuty ve zprávě trenéra, nebo null. */
export function detectFineForgiveness(text: string): FineForgiveness | null {
  let conditional: FineForgiveness | null = null;
  // Tečka za číslem větu nekončí („pokutu z 18. 12. ti prominu“).
  for (const raw of text.split(/(?<=[!?…]|(?<!\d)\.)\s+|\n+/)) {
    const sentence = raw.trim();
    if (!sentence || sentence.endsWith("?")) continue;
    const s = plain(sentence);
    const ifOnly = isConditional(s);
    const mentionsFine = FINE_WORD_RE.test(s);
    const match = FORGIVE_RE.exec(s) ?? (mentionsFine && !ifOnly ? CANCEL_RE.exec(s) ?? NO_PAY_RE.exec(s) : null);
    if (!match || LATER_RE.test(s.slice(0, match.index))) continue;
    const amount = amountIn(s);
    const outOf = OUT_OF_FINE_RE.test(s);
    const found: FineForgiveness = {
      explicit: mentionsFine,
      // „Tý pokuty“ je hovorově 2. pád jednotného čísla, bez háčků a čárek by splynulo s „ty pokuty“.
      count: /(?<!\p{L})tý(hle|to)? (\p{L}+ )?pokuty/iu.test(sentence) ? 1 : fineCount(s),
      amount,
      partial: PARTIAL_RE.test(s) || (outOf && amount === null),
      outOf,
      conditional: ifOnly,
    };
    // Jasné prominutí v další větě má přednost před podmínkou v téhle.
    if (!ifOnly) return found;
    conditional ??= found;
  }
  return conditional;
}

interface CandidateFine {
  id: string;
  status: "paid" | "refused" | "forgiven";
  amount_czk: number | null;
}

/**
 * Které pokuty trenér myslel. Bez počtu jedna: ta, kvůli které hráč zrovna psal (`about`), jinak
 * poslední. Když už je prominutá, vezme se starší jen jako dluh, na zaplacenou se nesahá. Pokuty za
 * totéž stojí stejně, takže podle částky je rozlišit nejde (E2E 26. 12.: „těch čtyřicet korun ti
 * prominu“ sáhlo na prominutou a dluh 40 Kč zůstal).
 * „Pade z té pokuty“ platí jen pro jednu pokutu, a jen když je celá za 50 Kč.
 */
export function pickForgiven(f: FineForgiveness, fines: readonly CandidateFine[], about: readonly string[] = []): CandidateFine[] {
  const open = (x: CandidateFine) => x.status !== "forgiven";
  if (f.count !== 1) return fines.filter(open).slice(0, f.count === "all" ? undefined : f.count);
  const discussed = fines.find((x) => about.includes(x.id) && open(x));
  const fits = (x: CandidateFine | undefined) => x && (f.amount === null || x.amount_czk === f.amount);
  if (f.outOf) {
    const [one] = [discussed ?? fines[0]].filter((x) => fits(x) && open(x));
    return one ? [one] : [];
  }
  if (discussed && fits(discussed)) return [discussed];
  const matching = fines.filter(fits);
  const pick = matching[0] && open(matching[0]) ? matching[0] : matching.find((x) => x.status === "refused");
  return pick ? [pick] : [];
}

/**
 * Zpráva trenéra hráči: když v ní promíjí pokutu, promine ji. Volá se před odpovědí hráče
 * a nikdy nehází. Vrací id prominutých pokut.
 */
export async function handleFineForgiveness(
  db: D1Database, o: { teamId: string; convId: string; playerId: string; text: string; now?: Date },
): Promise<string[]> {
  try {
    const forgiveness = detectFineForgiveness(o.text);
    if (!forgiveness) return [];
    const now = o.now ?? new Date();
    // Pokuty vede áčko i za kluky z U21 (sms-fine.ts).
    const club = await db.prepare(
      "SELECT a.id, a.game_date FROM teams t JOIN teams a ON a.id = COALESCE(t.parent_team_id, t.id) WHERE t.id = ?",
    ).bind(o.teamId).first<{ id: string; game_date: string | null }>();
    if (!club) return [];
    const day = gameDay(club.game_date ?? now);
    const rows = await db.prepare(
      `SELECT id, status, amount_czk FROM fines WHERE team_id = ? AND player_id = ? AND game_date > ?
        ORDER BY game_date DESC, created_at DESC, rowid DESC`,
    ).bind(club.id, o.playerId, addDays(day, -FORGIVABLE_DAYS)).all<CandidateFine>();
    const fines = rows.results ?? [];
    if (!fines.some((f) => f.status !== "forgiven")) return [];
    const about = await finesInTalk(db, o.convId);
    if (!forgiveness.explicit && !about) return [];
    if (forgiveness.conditional) {
      await note(db, o.convId, now, "ℹ️ Pokuta zatím platí, podmínku hra nehlídá. Prominout ji můžeš na stránce Pokuty.");
      return [];
    }
    const picked = forgiveness.partial ? [] : pickForgiven(forgiveness, fines, about ?? []);
    if (picked.length === 0) {
      // Pokuta platí dál a trenér se to musí dozvědět, i s pravým důvodem.
      const alreadyDone = !forgiveness.partial && !forgiveness.outOf
        && fines.some((f) => f.status === "forgiven" && (forgiveness.amount === null || f.amount_czk === forgiveness.amount));
      await note(db, o.convId, now, alreadyDone
        ? "ℹ️ Tahle pokuta už prominutá je. Ostatní platí dál, najdeš je na stránce Pokuty."
        : "ℹ️ Ve hře se nic nezměnilo. Prominout jde jen celá pokuta, najdeš ji na stránce Pokuty.");
      return [];
    }
    const done: CandidateFine[] = [];
    let unfair = "";
    let refunded = 0;
    for (const f of picked) {
      const r = await forgiveFine(db, { teamId: club.id, fineId: f.id, day });
      if (!r.ok) { logger.warn({ module: M, teamId: club.id }, `prominutí pokuty ${f.id} ze SMS: ${r.error}`); continue; }
      done.push(f);
      refunded += r.refundedCzk ?? 0;
      unfair ||= r.message.replace(/^Prominuto\.\s*/, "");
    }
    if (done.length === 0) return [];
    await note(db, o.convId, now, forgivenNote(done, refunded, unfair));
    return done.map((f) => f.id);
  } catch (e) {
    logger.error({ module: M, teamId: o.teamId }, `prominutí pokuty v konverzaci ${o.convId}`, e);
    return [];
  }
}

const czk = (n: number) => `${n.toLocaleString("cs-CZ").replace(/\u00a0/g, " ")} Kč`;

/** Poznámka pro trenéra, co se s pokutou stalo. `refunded` = kolik se opravdu vrátilo z kasy. */
export function forgivenNote(done: ReadonlyArray<Pick<CandidateFine, "status" | "amount_czk">>, refunded: number, unfair: string): string {
  const sum = (fines: typeof done) => fines.reduce((s, f) => s + (f.amount_czk ?? 0), 0);
  const paid = sum(done.filter((f) => f.status === "paid"));
  const what = done.length === 1
    ? `Pokuta ${czk(sum(done))} je prominutá`
    : `Prominuto: ${done.length} ${done.length < 5 ? "pokuty" : "pokut"}, dohromady ${czk(sum(done))}`;
  const money = paid === 0 ? "." : refunded >= paid ? ", peníze se vrátily z kasy."
    : refunded > 0 ? `. Z kasy se vrátilo jen ${czk(refunded)}, víc v ní nebylo.` : ". Kasa je prázdná, nebylo z čeho vracet.";
  return `ℹ️ ${what}${money}${unfair ? ` ${unfair}` : ""}`;
}

/** Pokuty, kvůli kterým hráč psal v posledních zprávách konverzace. Null, když si o pokutě nepíšou. */
async function finesInTalk(db: D1Database, convId: string): Promise<string[] | null> {
  const row = await db.prepare(
    `SELECT json_extract(metadata, '$.fineIds') AS ids
       FROM (SELECT metadata FROM messages WHERE conversation_id = ? ORDER BY julianday(sent_at) DESC, rowid DESC LIMIT ${CONTEXT_MESSAGES})
      WHERE json_extract(metadata, '$.type') = 'fine_reaction' LIMIT 1`,
  ).bind(convId).first<{ ids: string | null }>();
  if (!row) return null;
  return row.ids ? (JSON.parse(row.ids) as string[]) : [];
}

/** Poznámka pod zprávou trenéra (jako messaging/coach-claims.ts): přečtená, jen pro něj. */
async function note(db: D1Database, convId: string, now: Date, body: string): Promise<void> {
  await db.prepare(
    `INSERT INTO messages (id, conversation_id, sender_type, sender_name, body, metadata, sent_at, read)
     VALUES (?, ?, 'system', 'Systém', ?, ?, ?, 1)`,
  ).bind(crypto.randomUUID(), convId, body,
    JSON.stringify({ type: "coach_claim_note", kind: "fine_forgiven", href: "/pokuty?tab=historie", label: "Otevřít Pokuty" }),
    new Date(now.getTime() + 1000).toISOString()).run();
}
