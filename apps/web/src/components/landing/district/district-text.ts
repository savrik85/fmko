import type { DistrictPageData } from "@/lib/public-district";
import { plural } from "../../../lib/plural";

/** Texty stránky okresu složené z čísel. Používá je stránka, popisek pro vyhledávače i náhled odkazu. */

const TIME_ZONE = "Europe/Prague";

const LEVEL_LABEL: Record<string, string> = { okresni_prebor: "Okresní přebor", okresni_soutez: "III. třída", iv_trida: "IV. třída" };

/** Název stupně soutěže, když ho liga nemá ve jméně („Schwan liga“ → Okresní přebor). */
export function levelLabel(league: { name: string; level: string }, district: string): string | null {
  const label = league.level === "okresni_prebor" && district === "Praha" ? "Přebor Prahy" : LEVEL_LABEL[league.level];
  return label && !league.name.toLocaleLowerCase("cs").includes(label.toLocaleLowerCase("cs")) ? label : null;
}

export function managersCount(n: number): string {
  return `${n} ${plural(n, "manažer", "manažeři", "manažerů")}`;
}

/** „neděle 3. ledna v 18:00“ podle Prahy, ať server i prohlížeč napíšou totéž. */
export function roundTime(iso: string): string {
  const d = new Date(iso);
  const day = d.toLocaleDateString("cs-CZ", { timeZone: TIME_ZONE, weekday: "long", day: "numeric", month: "long" });
  return `${day} v ${hourOf(iso)}`;
}

export function hourOf(iso: string): string {
  return new Date(iso).toLocaleTimeString("cs-CZ", { timeZone: TIME_ZONE, hour: "numeric", minute: "2-digit" });
}

export function dayOf(iso: string): string {
  return new Date(iso).toLocaleDateString("cs-CZ", { timeZone: TIME_ZONE, day: "numeric", month: "long" });
}

/** Kdo v okrese hraje a kolik je tu místa. */
export function districtFacts(d: DistrictPageData): string[] {
  const facts: string[] = [];
  if (d.clubs.length === 0 && d.closed) return ["Okres je zatím zavřený. Zapiš se a dáme ti vědět, až ho otevřeme."];
  if (d.clubs.length === 0) {
    facts.push(d.founderFree
      ? "Tady zatím nikdo nehraje. Kdo založí klub první, povede ligu na první období jako předseda."
      : "Okres je otevřený a čeká na svůj první klub.");
  } else {
    const robots = d.clubs.filter((c) => c.isAi).length;
    const people = d.clubs.length - robots;
    facts.push(robots === 0
      ? `${plural(people, "Jediný", "Všechny", "Všech")} ${people} ${plural(people, "klub", "kluby", "klubů")} tu ${plural(people, "vede člověk", "vedou lidé", "vedou lidé")}.`
      : `${plural(d.clubs.length, "Hraje", "Hrají", "Hraje")} tu ${d.clubs.length} ${plural(d.clubs.length, "klub", "kluby", "klubů")}, ${people} ${plural(people, "vede člověk", "vedou lidé", "vedou lidé")} a ${robots} zatím počítač.`);
  }
  if (d.closed) facts.push("Nové kluby sem teď nebereme. Zapiš se a dáme ti vědět, až registraci otevřeme.");
  else if (d.full) facts.push("Okres je teď plný, nové kluby čekají na volné místo.");
  else if (d.freeSlots) facts.push(`Volných míst pro nové kluby: ${d.freeSlots}.`);
  return facts;
}

export function districtTitle(name: string): string {
  return `Okres ${name} ve fotbalovém manažeru Prales`;
}

export function districtDescription(d: DistrictPageData): string {
  if (d.clubs.length === 0 && d.closed) {
    return `Okres ${d.name} v českém fotbalovém manažeru Prales je zatím zavřený. Zapiš se a dáme ti vědět, až ho otevřeme. Hrát jde zdarma už teď v jiném okrese.`;
  }
  if (d.clubs.length === 0) {
    return `Okres ${d.name} v českém fotbalovém manažeru Prales je otevřený a prázdný: ${d.villages.length} obcí čeká na první klub. Založ ho v té své, je to zdarma.`;
  }
  const leagues = d.leagues.map((l) => l.name).join(" a ");
  return `${leagues}: tabulka, výsledky, střelci a kluby okresu ${d.name} v českém fotbalovém manažeru Prales. Založ klub ve své obci, je to zdarma.`;
}
