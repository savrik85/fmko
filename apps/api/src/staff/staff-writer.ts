/**
 * Text SMS od modelu jménem zaměstnance. Model smí jen to, co dostane ve faktech: co neprojde kontrolou,
 * nahradí volající větou složenou z dat.
 */
import { namesTeammate } from "../fines/reaction";
import { logger } from "../lib/logger";
import { deadlineIn } from "../lib/time-budget";
import type { ChatEnv } from "../messaging/ai-player-chat";
import { plainWords } from "../messaging/squad-talk";
import type { ClubStaff } from "./staff-member";

const M = "staff-writer";

/** Sliby a zařizování: zaměstnanec jen odpovídá, nic z toho by se nestalo. Úkol zadá jen tlačítko. */
const PROMISE_RE = /(?<!\p{L})(zařídím|domluvím|vyřídím|přemluvím|zajistím|pohlídám|slibuj|zavolám|obvolám|připravím|promasíruj[iu]|nacvičím|objednám|nakoupím|opravím|postarám|zajdu|zajdeme|přijdu|dorazím)/iu;

/** Společná kontrola: prázdno, zopakovaná minulá odpověď (`last`) a sliby. */
export function commonReplyProblem(body: string, last = ""): string | null {
  if (body.trim().length < 3) return "prázdný text";
  if (last && plainWords(body).join(" ") === plainWords(last).join(" ")) return "opakuje minulou odpověď";
  const promise = body.match(PROMISE_RE);
  return promise ? `slibuje („${promise[1]}“)` : null;
}

const numbersOf = (text: string): number[] =>
  [...text.matchAll(/(?<!\p{L})(?:\d{1,3}(?:[ \u00a0]\d{3})+|\d+)/gu)].map((m) => Number(m[0].replace(/\D/g, "")));

/** Proč text modelu nejde poslat, nebo null. Jména hráčů a čísla jen z `facts`. */
export function staffReplyProblem(body: string, o: { facts: string; squad: readonly string[]; last?: string }): string | null {
  const common = commonReplyProblem(body, o.last);
  if (common) return common;
  const stranger = namesTeammate(body, o.squad, o.squad.filter((name) => o.facts.includes(name)));
  if (stranger) return stranger;
  const known = new Set(numbersOf(o.facts));
  const wrong = numbersOf(body).find((n) => !known.has(n));
  return wrong === undefined ? null : `číslo ${wrong} ve faktech není`;
}

/** Skauti trenérovi odjakživa tykají, ostatní vykají. */
const addressRule = (staff: ClubStaff): string => (staff.role === "skaut" ? "tykáš mu" : "vykáš mu");

/**
 * `text` = použitelný text od modelu, nebo null. `answered` = model něco vrátil, i když to kontrola odmítla:
 * takové volání stojí peníze, takže trenér SMS platí (jinak by šlo odmítnutými dotazy volat model zdarma dokola).
 */
export interface StaffDraft { text: string | null; answered: boolean }

const NO_DRAFT: StaffDraft = { text: null, answered: false };

/** Text od modelu. `task` popíše, co napsat, `reject` vrátí důvod, proč text poslat nejde. */
export async function writeAsStaff(
  env: ChatEnv | undefined, staff: ClubStaff, task: string, reject: (body: string) => string | null, deadline = deadlineIn(),
): Promise<StaffDraft> {
  if (!env) return NO_DRAFT;
  try {
    const { isAiEnabled } = await import("../lib/ai-provider");
    if (!(await isAiEnabled(env))) return NO_DRAFT;
    const { askModelJson } = await import("../messaging/ai-player-chat");
    const out = await askModelJson<{ text?: unknown }>(env, [
      `Jsi ${staff.firstName} ${staff.lastName}, ${staff.roleTitle} vesnického fotbalového klubu. Jsi ${staff.gender === "f" ? "žena, piš o sobě v ženském rodě" : "muž, piš o sobě v mužském rodě"}.`,
      `Píšeš SMS trenérovi: ${addressRule(staff)}, oslovuješ ho „trenére“. Věcně, po lidsku, hovorovou češtinou, bez emotikonů a bez dlouhých pomlček.`,
      task,
      "Vrať POUZE JSON: {\"text\": \"...\"}",
    ].join("\n"), 260, { deadline, writesSms: true });
    const body = typeof out?.text === "string" ? out.text.replace(/\s+/g, " ").trim().slice(0, 400) : "";
    // Vlastní jméno smí napsat i zaměstnanec, který se jmenuje jako některý hráč.
    const why = reject(body.replaceAll(`${staff.firstName} ${staff.lastName}`, ""));
    if (why) {
      logger.warn({ module: M }, `text modelu za zaměstnance (${staff.role}) nejde použít (${why}): ${body}`);
      return { text: null, answered: true };
    }
    return { text: body, answered: true };
  } catch (e) {
    logger.warn({ module: M }, `model za zaměstnance (${staff.role})`, e);
    return NO_DRAFT;
  }
}

/** Řeč mimo data (poděkování, manželka) od modelu. `knowledge` = všechno, co zaměstnanec ví. */
export async function writeOffTopic(
  db: D1Database, env: ChatEnv, staff: ClubStaff, o: { convId: string; text: string }, knowledge: readonly string[],
  reject: (body: string, last: string | undefined) => string | null,
): Promise<StaffDraft> {
  const { COACH_TEXT_RULE, coachQuote } = await import("../messaging/ai-player-chat");
  const history = (await db.prepare("SELECT sender_type, body FROM messages WHERE conversation_id = ? ORDER BY julianday(sent_at) DESC, rowid DESC LIMIT 6")
    .bind(o.convId).all<{ sender_type: string; body: string }>()).results.reverse();
  const last = history.filter((h) => h.sender_type !== "user").at(-1)?.body;
  const task = [
    COACH_TEXT_RULE,
    "",
    "Co víš (nic jiného nevíš):",
    ...knowledge.map((k) => `- ${k.replace(/\n/g, " ")}`),
    "",
    "Poslední zprávy:",
    ...history.map((h) => (h.sender_type === "user" ? `Trenér: ${coachQuote(h.body)}` : `Ty: ${h.body.replace(/\s+/g, " ").slice(0, 300)}`)),
    "",
    `Odpověz na poslední zprávu trenéra: ${coachQuote(o.text)}`,
    "Nejvýš tři krátké věty, jen k tomu, co píše. Jména, důvody, čísla a částky ber jen odtud nahoře a vypisuj je, jen když se na ně ptá.",
    "Na běžnou řeč (poděkování, vtip, rodina, víkend, koníčky) odpověz jednou nebo dvěma větami lidsky a s humorem, obecně a bez vymyšlených událostí. Pozvání s díky odlož.",
    "Když se ptá na klub nebo hráče a tady to není, řekni, že to nevíš, a co víš místo toho. Nic neslibuj a nic nezařizuj.",
  ].join("\n");
  return writeAsStaff(env, staff, task, (body) => reject(body, last));
}
