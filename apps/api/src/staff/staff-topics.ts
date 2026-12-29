/** Na co se jde kterého zaměstnance zeptat: hotové otázky pod vláknem a poznání tématu z psané SMS. */
import type { StaffRole } from "@okresni-masina/shared";
import { plainWords } from "../messaging/squad-talk";
import { MANAGER_QUESTIONS } from "./team-manager-sms";

export interface StaffQuestion { id: string; label: string; text: string }

interface StaffTopic extends StaffQuestion {
  /** Slova bez diakritiky, která sama znamenají dotaz nebo pokyn k práci („nadváha“, „promasíruj“). */
  sure?: RegExp;
  /** Slova z oboru, která padnou i v běžné řeči („Zajdeš po tréninku na pivo?“): platí jen v otázce na data. */
  pattern: RegExp;
  /** „Můžu vám říct, …“ */
  knows: string;
}

/** Trenér se ptá na data: kdo, co, kolik, jak na tom jsou. */
const ASKS = /\b(kdo|koho|komu|kter\w*|co|ceho|cem|jak|jaky|jaka|jake|kolik|kdy|nekdo|nekoho|neco|nejak\w*|vsichni|mame|stav|prehled)\b/;
/** „Trávník?“ */
const SHORT_WORDS = 2;

/** Vedoucí mužstva má vlastní otázky (team-manager-sms.ts). U rolí s víc tématy rozhoduje pořadí. */
const TOPICS: Record<Exclude<StaffRole, "team_manager">, readonly StaffTopic[]> = {
  lekar: [
    { id: "injured", label: "Kdo je zraněný?", text: "Kdo je zraněný a na jak dlouho?", knows: "kdo je zraněný a na jak dlouho",
      sure: /\b(zranen|marod|uzdrav|nemocn)/, pattern: /\b(zran|leci|zdrav|vrati|kolen|kotnik)/ },
  ],
  maser: [
    { id: "tired", label: "Kdo je unavený?", text: "Kdo je před zápasem unavený?", knows: "kdo je před zápasem unavený",
      sure: /\b(unaven|utahan|promasir|namasir)/, pattern: /\b(unav|kondic|masaz|masir|odpoc|sval)/ },
  ],
  kondicni_trener: [
    { id: "weight", label: "Kdo má řešit váhu?", text: "Kdo má nadváhu nebo podváhu a chodí na trénink?", knows: "kdo má nadváhu nebo podváhu a jestli chodí trénovat",
      sure: /\b(nadvah|podvah|hubn|zhubn|tlust)/, pattern: /\b(vah|vaz|nabir|nabr|kil|trenin|dochaz)/ },
  ],
  asistent: [
    { id: "progress", label: "Kdo se zlepšuje?", text: "Kdo se na tréninku zlepšuje a kdo stojí?", knows: "kdo se na tréninku zlepšuje a kdo stojí",
      sure: /\b(zlepsuj|stagn)/, pattern: /\b(zlep|trenin|stoji|rost|posun|pokrok|dre)/ },
  ],
  trener_mladeze: [
    { id: "youth", label: "Kdo z mladých roste?", text: "Kdo z mladých roste a kdo stojí?", knows: "kdo z mladých do 21 let roste a kdo stojí",
      sure: /\b(zlepsuj)/, pattern: /\b(mlad|dorost|rost|zlep|u21|pokrok|posun|stoji|trenin)/ },
  ],
  trener_brankaru: [
    { id: "keepers", label: "Jak chytají?", text: "Jak jsou na tom brankáři?", knows: "jak jsou na tom brankáři",
      sure: /\b(brankar|golman)/, pattern: /\b(brank|chyta|gol|zlep|trenin)/ },
  ],
  psycholog: [
    { id: "leaving", label: "Kdo chce pryč?", text: "Kdo chce pryč?", knows: "kdo chce pryč",
      pattern: /\b(pryc|odejit|odchod|odchaz|prestup|nastvan)/ },
    { id: "mood", label: "Kdo je bez nálady?", text: "Kdo má špatnou náladu?", knows: "kdo má špatnou náladu",
      pattern: /\b(nalad|moral|psychik|smutn|spokojen|nespokojen|zklaman|kabin)/ },
  ],
  spravce_hriste: [
    { id: "broken", label: "Co je rozbité?", text: "Co je rozbité a co dosluhuje?", knows: "co je rozbité, co dosluhuje",
      sure: /\b(rozbit|polaman|dosluh|nefung)/, pattern: /\b(oprav|vybaven)/ },
    { id: "pitch", label: "Jaký je trávník?", text: "Jak je na tom trávník?", knows: "jak je na tom trávník",
      sure: /\b(posek|zalij|travnik)/, pattern: /\b(trav|hrist|ploch|zalit)/ },
  ],
  obsluha: [
    { id: "stock", label: "Co dochází?", text: "Co nám u občerstvení dochází?", knows: "co na skladě dochází",
      sure: /\b(dochazi|doslo|dosel|dosly|dojde|sklad|zasob)/, pattern: /\b(piv|klobas|limonad|zbozi|bufet|nakoup|prod|obcerstv)/ },
  ],
  sef_fanklubu: [
    { id: "fans", label: "Co fanoušci?", text: "Jak jsou fanoušci spokojení a proč?", knows: "jak jsou fanoušci spokojení a proč",
      pattern: /\b(fanous|spokojen|divak|divac|atmosf|navstev|tribun)/ },
  ],
  ekonom: [
    { id: "sponsors", label: "Komu končí smlouva?", text: "Kterým sponzorům končí smlouva?", knows: "kterým sponzorům končí smlouva",
      sure: /\b(sponzor|obejdi)/, pattern: /\b(smlouv|firm)/ },
    { id: "week", label: "Jak dopadl týden?", text: "Jak dopadl týden v pokladně?", knows: "jak dopadl týden v pokladně",
      pattern: /\b(tyden|tydn|penez|penize|penezi|financ|pokladn|rozpoc|vydel|utrat|utrac|prijm|prijem|vydaj)/ },
  ],
  u21_coach: [
    { id: "u21_ready", label: "Kdo je zralý na áčko?", text: "Kdo je zralý na áčko?", knows: "kdo je zralý na áčko",
      // „Na lavičku“ = kdo by na ni v áčku měl, „na lavičce“ = kdo v U21 jen sedí, a stejně tak kdo v základu nehraje.
      pattern: /\b(zral|acko|acka)|^(?!.*\b(malo hraj|hraj\w* malo|nehraj)).*\b(zaklad|lavicku|strida[nt])/ },
    { id: "u21_sitting", label: "Kdo málo hraje?", text: "Kdo málo hraje?", knows: "kdo málo hraje",
      pattern: /\b(malo hraj|hraj\w* malo|nehraj|minut|sedi|lavic|hostov)/ },
    { id: "u21_week", label: "Co trénujete?", text: "Co tento týden trénujete?", knows: "co tento týden trénujeme",
      pattern: /\b(trenuj|trenin|rozpis|rozvrh)/ },
  ],
  skaut: [
    { id: "assignment", label: "Na čem děláš?", text: "Na čem teď děláš a kolik ti zbývá?", knows: "na čem teď dělám a kolik mi zbývá",
      sure: /\b(na cem|co delas|ukol|hledas|sledujes|zbyva|hotov|hlasen|nasel|nasla)/, pattern: /\b(skaut)/ },
  ],
};

export function staffQuestions(role: StaffRole): readonly StaffQuestion[] {
  return role === "team_manager" ? MANAGER_QUESTIONS : TOPICS[role].map(({ id, label, text }) => ({ id, label, text }));
}

/** Témata role, na která odpovídá staff-answers.ts. Vedoucí mužstva tu žádná nemá. */
export const staffTopicIds = (role: StaffRole): readonly string[] => (role === "team_manager" ? [] : TOPICS[role].map((t) => t.id));

export function staffTopicOf(role: StaffRole, text: string): string | null {
  if (role === "team_manager") return null;
  const words = plainWords(text);
  const plain = words.join(" ");
  const asks = words.length <= SHORT_WORDS || ASKS.test(plain);
  return TOPICS[role].find((t) => t.sure?.test(plain) || (asks && t.pattern.test(plain)))?.id ?? null;
}

/** Odpověď na otázku, na kterou data nejsou. */
export function unknownAnswer(role: Exclude<StaffRole, "team_manager">): string {
  const known = TOPICS[role].map((t) => t.knows);
  const last = known.pop();
  return `Tohle nevím, trenére. Můžu ${role === "skaut" ? "ti" : "vám"} říct, ${known.length > 0 ? `${known.join(", ")} a ` : ""}${last}.`;
}
