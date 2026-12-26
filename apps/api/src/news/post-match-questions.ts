/**
 * Šablonové otázky pozápasového rozhovoru.
 *
 * Používají se, když Gemini není k dispozici nebo selže. Rozhovor musí vzniknout
 * vždycky — kdyby výpadek v cronu znamenal, že se hráč o funkci vůbec nedozví,
 * byla by celá fáze k ničemu.
 *
 * Deterministické: varianta se vybírá seedem zápasu, ne `Math.random()`, aby
 * opakovaný běh dal tentýž rozhovor.
 */

import { createRng } from "../generators/rng";
import { seedFromString } from "../lib/seed";
import type { PostMatchContext, TopicKey } from "./post-match-context";

function pick(rng: { int: (a: number, b: number) => number }, arr: readonly string[]): string {
  return arr[rng.int(0, arr.length - 1)];
}

function vysledekQuestions(c: PostMatchContext): string[] {
  const skore = `${c.ownScore}:${c.oppScore}`;
  // Vedle neutrálních otázek i rýpavé, ať redaktor není jen tiskový mluvčí.
  // Rýpou jen do toho, co je ve výsledku vidět, nic si nedomýšlí.
  if (c.outcome === "win") {
    return [
      `Bereš tři body za ${skore} (soupeř ${c.opponentName}). Co rozhodlo?`,
      `Vyhráli jste ${skore}. Byl to výkon, na kterém se dá stavět, nebo spíš zápas, co se odehrál sám?`,
      `${skore} pro vás. Čekal jsi to takhle, nebo tě mužstvo překvapilo?`,
      `${skore}. Vyhráli jste vy, nebo spíš prohrál ${c.opponentName}?`,
      `Tři body jsou doma. Kdo z tvých si dneska zaslouží pivo zadarmo?`,
      `${skore}. Kdy sis byl na lavičce poprvé jistý, že to dopadne?`,
      `Co jsi klukům řekl do kabiny, že z toho bylo ${skore}?`,
      `Výhra ${skore}. Je na tom výkonu něco, co se ti i tak nelíbilo?`,
    ];
  }
  if (c.outcome === "loss") {
    const thrashing = c.oppScore - c.ownScore >= 3;
    return [
      `Prohra ${skore}, soupeř ${c.opponentName}. Kde se to zlomilo?`,
      `${skore} bolí. Co budeš v kabině říkat?`,
      `Skončilo to ${skore}. Byl soupeř lepší, nebo jste si to udělali sami?`,
      `Prohráli jste ${skore}. Co bys dnes udělal jinak než ráno?`,
      `${skore}. Šel ten zápas ještě otočit a kdy naposled?`,
      `Co si z prohry ${skore} odneseš, kromě špatné nálady?`,
      `Prohra ${skore}. Kdo za ni nese vinu víc, hráči, nebo trenér?`,
      thrashing
        ? `${skore} je výprask. Dlužíte fanouškům omluvu?`
        : `${skore}. Poslouchá tě ještě kabina?`,
    ];
  }
  return [
    `Remíza ${skore}. Bod dobrý, nebo ztracené dva?`,
    `${skore}, soupeř ${c.opponentName}. Spokojenost, nebo zklamání?`,
    `Dělíte se o body. Sáhli jste si na víc?`,
    `Jen ${skore}. Nestačí ti to málo?`,
    `Bod po výsledku ${skore}. Kdo ho získal a kdo ho ztratil?`,
    `${skore}. Kdyby se hrálo ještě deset minut, kdo by dal gól?`,
    `Remízy se prý špatně slaví. Jak to zapijete vy?`,
  ];
}

function rozhodciQuestions(c: PostMatchContext): string[] {
  const jmeno = c.refereeName ?? "rozhodčí";

  if (c.incident) {
    const minuta = `${c.incident.minute}. minutě`;
    switch (c.incident.kind) {
      case "neuznany_gol":
        return [
          `V ${minuta} sudí ${jmeno} neuznal gól. Viděl jsi to stejně jako on?`,
          `Neuznaný gól v ${minuta}. Vysvětlil ti ${jmeno}, co viděl?`,
          `V ${minuta} míč skončil v síti a gól neplatil. Co se ti honilo hlavou?`,
        ];
      case "vymyslena_penalta":
        return [
          `Penalta v ${minuta} vyvolala dusno. Co na ni říkáš?`,
          `V ${minuta} ukázal ${jmeno} na puntík a tribuna nechápala. Chápal jsi ty?`,
          `Byla to v ${minuta} penalta, nebo dárek?`,
        ];
      case "neodpiskana_penalta":
        return [
          `V ${minuta} jste chtěli penaltu a ${jmeno} mávl, ať se hraje. Jak jsi to viděl?`,
          `Penalta, která v ${minuta} nebyla. Pořád ti leží v hlavě?`,
          `V ${minuta} zůstala píšťalka v kapse. Co jsi z lavičky viděl ty?`,
        ];
      case "chybna_cervena":
        return [
          `Červená v ${minuta} zamávala zápasem. Byla podle tebe na místě?`,
          `V ${minuta} vytáhl ${jmeno} červenou. Souhlasíš s ní?`,
          `Co na tu červenou z ${minuta} říkali kluci v kabině?`,
        ];
      case "prehlednuta_cervena":
        return [
          `Zákrok v ${minuta} skončil jen žlutou. Měl ${jmeno} sáhnout hloub do kapsy?`,
          `Ten faul v ${minuta} vypadal zle. Stačila na něj žlutá?`,
          `V ${minuta} zůstala červená schovaná. Je to správně?`,
        ];
      case "sporny_primak":
        return [
          `Přímý kop v ${minuta} se hodně řešil. Byl to faul?`,
          `V ${minuta} pískl ${jmeno} přímý kop a na lavičce bylo rušno. Proč?`,
          `Faul, nebo nic? Mluvím o přímém kopu v ${minuta}.`,
        ];
    }
  }

  // Bez sporné situace se ptáme na to, co v zápase objektivně bylo — nikdy
  // nenaznačovat, že se něco stalo.
  const out: string[] = [];
  if (c.ownCards + c.oppCards >= 5) {
    out.push(`${jmeno} rozdal ${c.ownCards + c.oppCards} karet, z toho ${c.ownCards} vám. Kouskoval zápas zbytečně?`);
  }
  if (c.ownCards >= 3) {
    out.push(`Odnesli jste to ${c.ownCards} kartami. Byla to vaše nedisciplinovanost, nebo jeho metr?`);
  }
  out.push(`${jmeno} je známý tím, že ${c.refereeTrait ?? "má svůj metr"}. Jak se s ním hrálo?`);
  out.push(`Pomohl ${jmeno} zápasu, nebo ho spíš zbytečně přerušoval?`);
  out.push(`Jakou známku by dnes od tebe ${jmeno} dostal?`);
  out.push(`${jmeno} řídil zápas po svém. Vadilo ti na něm něco?`);
  out.push(`Kdyby měl ${jmeno} pískat i příště, bral bys to?`);
  return out;
}

function vyrokQuestions(c: PostMatchContext): string[] {
  if (c.opponentStatement) {
    const kdo = c.opponentManagerName ?? `trenér ${c.opponentName}`;
    const uryvek = c.opponentStatement.quote.length > 90
      ? c.opponentStatement.quote.slice(0, 87) + "…"
      : c.opponentStatement.quote;
    return [
      `Před zápasem ${kdo} prohlásil: „${uryvek}“ Co na to teď?`,
      `${kdo} si před zápasem neodpustil poznámku: „${uryvek}“ Vrátil jsi mu to na hřišti?`,
      `„${uryvek}“ To před zápasem řekl ${kdo}. Četl jsi to klukům v kabině?`,
      `${kdo} měl před zápasem jasno: „${uryvek}“ Měl pravdu?`,
    ];
  }
  return [
    `Jak se ti hrálo proti týmu ${c.opponentName}? Sedí vám?`,
    `S týmem ${c.opponentName} se potkáváte pravidelně. Co je na něm nejnepříjemnější?`,
    `Bylo na týmu ${c.opponentName} něco, co tě dneska překvapilo?`,
    `Koho bys z týmu ${c.opponentName} bral k sobě?`,
    `Podali jste si s trenérem soupeře ruku? O čem byla řeč?`,
  ];
}

/** Kauza z dat a k ní přímá otázka. Fakt je hotová věta, otázka nic nepřidává. */
function scandalQuestions(fact: string): string[] {
  return [
    `${fact} Co na to říkáš?`,
    `${fact} Jak to vysvětlíš?`,
    `${fact} Je to v pořádku?`,
    `Okres řeší jedno: ${fact} Tvůj komentář?`,
  ];
}

/**
 * Poskládá otázky bez pomoci LLM. Vrací dvojici otázka + téma, aby zůstalo
 * jasné, na co která odpovídá — na tom stojí klasifikace odpovědí i validace.
 *
 * Kauza nahrazuje obecnou otázku na soupeře. Když ale soupeřův trenér před
 * zápasem něco prohlásil, zůstanou obě, protože citát je sám o sobě konfrontace.
 */
export function buildFallbackQuestions(c: PostMatchContext): Array<{ question: string; key: TopicKey; ref?: string }> {
  const rng = createRng(seedFromString(`postmatch|${c.matchId}|${c.teamId}`));
  const out: Array<{ question: string; key: TopicKey; ref?: string }> = [
    { question: pick(rng, vysledekQuestions(c)), key: "vysledek" },
  ];
  // Otázka na rozhodčího odpadá u zápasů odehraných před jeho zavedením.
  if (c.refereeName) out.push({ question: pick(rng, rozhodciQuestions(c)), key: "rozhodci" });
  if (c.scandal) out.push({ question: pick(rng, scandalQuestions(c.scandal.fact)), key: "scandal", ref: c.scandal.ref });
  if (c.opponentStatement || !c.scandal) out.push({ question: pick(rng, vyrokQuestions(c)), key: "vyrok_soupere" });
  return out;
}
