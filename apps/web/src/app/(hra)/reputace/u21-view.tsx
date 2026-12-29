"use client";

/**
 * Reputace U21: jaké má klub jméno mezi mladými, k čemu to je a co s ní hýbe.
 * Je to jiné číslo než reputace klubu, nic neodemyká a peníze nevydělává.
 */

import { ProgressBar, SectionLabel } from "@/components/ui";
import { academyText, signingText, type U21Reputation } from "@/lib/u21-reputation";
import { EarnRow, GainFactorNote, ReputationHeadline, ReputationHistory, SourceRow } from "./parts";

/** Body odpovídají enginu (api season/u21-reputation.ts, season/reputation-sources.ts). */
const SOURCES_UP = [
  {
    label: "Umístění v lize U21",
    detail: "Rozdá se jednou za sezónu podle konečné tabulky, stejně jako u áčka. Ve čtrnáctičlenné lize dostane vítěz +5, druhý +4, šesté místo +1.",
    href: "/u21?tab=liga",
  },
  {
    label: "Postup",
    detail: "+5, když U21 postoupí do vyšší soutěže. Rozhoduje její tabulka, ne áčko.",
    href: "/u21?tab=liga",
  },
  {
    label: "Hráč z U21 se prosadí v áčku",
    detail: "+2, když odehraje aspoň pět zápasů za U21 a potom pátý ligový zápas za áčko. Počítají se zápasy, ve kterých byl na hřišti aspoň 45 minut. Nejvýš tři hráči za sezónu.",
    href: "/u21?tab=rozvoj",
  },
  {
    label: "Série výher",
    detail: "+2 za pátou výhru v řadě, pak znovu za desátou a patnáctou. Remíza sérii ukončí stejně jako prohra.",
    href: "/u21?tab=liga",
  },
  {
    label: "Rodáci v U21",
    detail: "Když aspoň 40 % kádru U21 bydlí ve stejné obci jako klub, je to +1 každý měsíc.",
    href: "/u21",
  },
];

const sourcesDown = (baseline: number) => [
  {
    label: "Spodní polovina tabulky",
    detail: "Ve čtrnáctičlenné lize začíná ztráta od devátého místa a poslední tým přijde o 5 bodů.",
  },
  {
    label: "Sestup",
    detail: "−5, když U21 spadne do nižší soutěže.",
  },
  {
    label: "Série proher",
    detail: "−2 za pátou porážku v řadě, jednou za sezónu.",
  },
  {
    label: "Zapomenutí rodáci",
    detail: "Když je z obce nejvýš desetina kádru U21, je to −1 měsíčně.",
  },
  {
    label: "Měsíc bez úspěchu",
    detail: `Když U21 celý měsíc nezíská ani bod, přijde o 1 týdně. Pod ${baseline} ji to nesrazí.`,
  },
];

export function U21ReputationView({ data }: { data: U21Reputation }) {
  return (
    <>
      <div className="card p-4 sm:p-5">
        <SectionLabel>Reputace U21</SectionLabel>
        <ReputationHeadline reputation={data.reputation} tier={data.tier} gainFactor={data.gainFactor}>
          <ProgressBar value={data.reputation} label={`Reputace U21: ${data.reputation} ze 100`} />
        </ReputationHeadline>
        <div className="text-sm text-muted mt-5 pt-4 border-t border-line-soft space-y-1.5">
          <p>
            Jaké jméno má tvoje U21 mezi mladými. <strong className="text-ink">S reputací klubu nesouvisí</strong>, hýbou s ní
            výsledky U21 a hráči, kteří se prosadí v áčku.
          </p>
          <GainFactorNote gainFactor={data.gainFactor} />
        </div>
      </div>

      <div className="card p-4 sm:p-5">
        <SectionLabel>K čemu ti je</SectionLabel>
        <div className="-mx-4 sm:-mx-5 -mb-4 sm:-mb-5 border-t border-line">
          <EarnRow icon="🤝" label="Podpis volného hráče do 21 let" note="Platí i pro ty, které najde skaut." now={signingText(data.effects.signing)} />
          <EarnRow icon="🎒" label="Děti, které přijdou do akademie" now={academyText(data.effects.academyPct)} />
          <EarnRow icon="🔁" label="Přestup a hostování hráčů do 21 let, lákání žáků"
            note="Rozhoduje rozdíl proti U21 druhého klubu. K lepší U21 půjdou mladí radši." />
          <EarnRow icon="👥" label="Diváci na zápasech U21" note="Čím lepší jméno, tím víc jich přijde." />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="card p-4 sm:p-5">
          <SectionLabel>Jak ji zvednout</SectionLabel>
          <div className="-mx-4 sm:-mx-5 -mb-4 sm:-mb-5 border-t border-line">
            {SOURCES_UP.map((s) => <SourceRow key={s.label} {...s} positive />)}
          </div>
        </div>
        <div className="card p-4 sm:p-5">
          <SectionLabel>Co ji sráží</SectionLabel>
          <div className="-mx-4 sm:-mx-5 -mb-4 sm:-mb-5 border-t border-line">
            {sourcesDown(data.baseline).map((s) => <SourceRow key={s.label} {...s} href={null} positive={false} />)}
          </div>
        </div>
      </div>

      <ReputationHistory history={data.history} />
    </>
  );
}
