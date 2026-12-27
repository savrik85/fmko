/** Na co se jde kterého zaměstnance zeptat: hotové otázky pod vláknem a poznání tématu z psané SMS. */
import type { StaffRole } from "@okresni-masina/shared";
import { plainWords } from "../messaging/squad-talk";
import { MANAGER_QUESTIONS } from "./team-manager-sms";

export interface StaffQuestion { id: string; label: string; text: string }

interface StaffTopic extends StaffQuestion {
  /** Slova bez diakritiky, podle kterých se téma pozná. */
  pattern: RegExp;
  /** „Můžu vám říct, …“ */
  knows: string;
}

/** Vedoucí mužstva má vlastní otázky (team-manager-sms.ts). U rolí s víc tématy rozhoduje pořadí. */
const TOPICS: Record<Exclude<StaffRole, "team_manager">, readonly StaffTopic[]> = {
  lekar: [
    { id: "injured", label: "Kdo je zraněný?", text: "Kdo je zraněný a na jak dlouho?", knows: "kdo je zraněný a na jak dlouho",
      pattern: /\b(zran|marod|leci|zdrav|uzdrav|vrati|kolen|kotnik|nemocn)/ },
  ],
  maser: [
    { id: "tired", label: "Kdo je unavený?", text: "Kdo je před zápasem unavený?", knows: "kdo je před zápasem unavený",
      pattern: /\b(unav|kondic|masaz|masir|promasir|odpoc|utahan|sval)/ },
  ],
  kondicni_trener: [
    { id: "weight", label: "Kdo má řešit váhu?", text: "Kdo má nadváhu nebo podváhu a chodí na trénink?", knows: "kdo má nadváhu nebo podváhu a jestli chodí trénovat",
      pattern: /\b(vah|vaz|hubn|zhubn|nadvah|podvah|nabir|nabr|tlust|kil|trenin|dochaz)/ },
  ],
  asistent: [
    { id: "progress", label: "Kdo se zlepšuje?", text: "Kdo se na tréninku zlepšuje a kdo stojí?", knows: "kdo se na tréninku zlepšuje a kdo stojí",
      pattern: /\b(zlep|trenin|stoji|stagn|rost|posun|pokrok|dre)/ },
  ],
  trener_mladeze: [
    { id: "youth", label: "Kdo z mladých roste?", text: "Kdo z mladých roste a kdo stojí?", knows: "kdo z mladých do 21 let roste a kdo stojí",
      pattern: /\b(mlad|dorost|rost|zlep|u21|pokrok|posun|stoji|trenin)/ },
  ],
  trener_brankaru: [
    { id: "keepers", label: "Jak chytají?", text: "Jak jsou na tom brankáři?", knows: "jak jsou na tom brankáři",
      pattern: /\b(brank|golman|chyta|gol|zlep|trenin)/ },
  ],
  psycholog: [
    { id: "leaving", label: "Kdo chce pryč?", text: "Kdo chce pryč?", knows: "kdo chce pryč",
      pattern: /\b(pryc|odejit|odchod|odchaz|prestup|nastvan)/ },
    { id: "mood", label: "Kdo je bez nálady?", text: "Kdo má špatnou náladu?", knows: "kdo má špatnou náladu",
      pattern: /\b(nalad|moral|psychik|smutn|spokojen|nespokojen|zklaman|kabin)/ },
  ],
  spravce_hriste: [
    { id: "broken", label: "Co je rozbité?", text: "Co je rozbité a co dosluhuje?", knows: "co je rozbité a které vybavení dosluhuje",
      pattern: /\b(rozbit|oprav|vybaven|nefung|polaman|dosluh)/ },
    { id: "pitch", label: "Jaký je trávník?", text: "Jak je na tom trávník?", knows: "jak je na tom trávník",
      pattern: /\b(trav|hrist|ploch|posek|zalit)/ },
  ],
  obsluha: [
    { id: "stock", label: "Co dochází?", text: "Co nám u občerstvení dochází?", knows: "co na skladě dochází",
      pattern: /\b(dochaz|dosl|dojde|sklad|piv|klobas|limonad|zbozi|bufet|zasob|nakoup|prod|obcerstv)/ },
  ],
  sef_fanklubu: [
    { id: "fans", label: "Co fanoušci?", text: "Jak jsou fanoušci spokojení a proč?", knows: "jak jsou fanoušci spokojení a proč",
      pattern: /\b(fanous|spokojen|divak|divac|atmosf|navstev|tribun)/ },
  ],
  ekonom: [
    { id: "sponsors", label: "Komu končí smlouva?", text: "Kterým sponzorům končí smlouva?", knows: "kterým sponzorům končí smlouva",
      pattern: /\b(sponzor|smlouv|firm)/ },
    { id: "week", label: "Jak dopadl týden?", text: "Jak dopadl týden v pokladně?", knows: "jak dopadl týden v pokladně",
      pattern: /\b(tyden|tydn|penez|penize|penezi|financ|pokladn|rozpoc|vydel|utrat|utrac|prijm|prijem|vydaj)/ },
  ],
  skaut: [
    { id: "assignment", label: "Na čem děláš?", text: "Na čem teď děláš a kolik ti zbývá?", knows: "na čem teď dělám a kolik mi zbývá",
      pattern: /\b(na cem|co delas|ukol|hledas|sledujes|zbyva|hotov|hlasen|nasel|nasla)/ },
  ],
};

export function staffQuestions(role: StaffRole): readonly StaffQuestion[] {
  return role === "team_manager" ? MANAGER_QUESTIONS : TOPICS[role].map(({ id, label, text }) => ({ id, label, text }));
}

/** Témata role, na která odpovídá staff-answers.ts. Vedoucí mužstva tu žádná nemá. */
export const staffTopicIds = (role: StaffRole): readonly string[] => (role === "team_manager" ? [] : TOPICS[role].map((t) => t.id));

export function staffTopicOf(role: StaffRole, text: string): string | null {
  if (role === "team_manager") return null;
  const plain = plainWords(text).join(" ");
  return TOPICS[role].find((t) => t.pattern.test(plain))?.id ?? null;
}

/** Odpověď na otázku, na kterou data nejsou. */
export function unknownAnswer(role: Exclude<StaffRole, "team_manager">): string {
  const knows = TOPICS[role].map((t) => t.knows).join(" a ");
  return `Tohle nevím, trenére. Můžu ${role === "skaut" ? "ti" : "vám"} říct, ${knows}.`;
}
