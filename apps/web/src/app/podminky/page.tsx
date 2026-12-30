import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, OperatorDetails } from "@/components/legal/legal-page";
import { publicPageMetadata } from "@/lib/seo";

export const metadata: Metadata = publicPageMetadata({
  title: "Podmínky hry | Prales",
  description: "Pravidla fotbalového manažeru Prales: účet, herní peníze, chování, nahlašování obsahu a ukončení hry.",
  path: "/podminky",
});

export default function TermsPage() {
  return (
    <LegalPage title="Podmínky hry" lead="Pravidla, se kterými souhlasíš, když si v Pralesu založíš účet.">
      <h2>Kdo hru provozuje</h2>
      <OperatorDetails />
      <p>Stejná adresa slouží i úřadům a všem, kdo chtějí nahlásit nezákonný obsah.</p>

      <h2>Co je Prales</h2>
      <p>
        Prales je fotbalový manažer v prohlížeči. Hraje se zdarma. Obce, okresy, příjmení a názvy místních firem jsou
        skutečné. Kluby, hráči a události jsou vymyšlené a případná podoba se skutečnými lidmi je náhodná. Název firmy
        ve hře sám o sobě neznamená, že s Pralesem spolupracuje. Texty, fotky a hlasy postav vytváří umělá inteligence.
      </p>

      <h2>Účet</h2>
      <ul>
        <li>Hrát můžeš od 15 let.</li>
        <li>Účet je tvůj, nepředávej ho dalším lidem a heslo si nech pro sebe.</li>
        <li>Když máš víc účtů, dej to vědět na <a href="mailto:admin@prales.fun">admin@prales.fun</a>. Kluby jednoho člověka spolu nesmí obchodovat ani na sebe sázet.</li>
        <li>Když se 45 dní nepřihlásíš, může klub převzít trenér řízený počítačem. Po návratu si ho můžeš vzít zpátky. Po 90 dnech ho může dostat nový hráč.</li>
      </ul>

      <h2>Herní peníze a sázky</h2>
      <p>
        Peníze ve hře jsou jen herní body, i když se jim říká koruny. Nedají se koupit, prodat ani vyměnit za skutečné
        peníze nebo výhry. Platí to i pro sázky na zápasy: sází se jen herní peníze a nic skutečného se nedá vyhrát ani prohrát.
      </p>

      <h2>Jak se chovat</h2>
      <p>Hecování k okresnímu fotbalu patří. Do hry ale nepatří:</p>
      <ul>
        <li>vyhrožování, šikana, nenávist vůči skupinám lidí a sexuální obsah,</li>
        <li>osobní údaje a fotky jiných lidí bez jejich souhlasu,</li>
        <li>vydávání se za někoho jiného, reklama, podvody a cokoli nezákonného,</li>
        <li>obcházení pravidel, zneužívání chyb, roboti a domlouvání výsledků nebo přestupů mezi vlastními účty.</li>
      </ul>

      <h2>Co napíšeš a nahraješ</h2>
      <p>
        Texty, fotky a nahrávky zůstávají tvoje a odpovídáš za ně. Provozovateli dovoluješ zdarma je uložit, zobrazit
        ostatním podle toho, kam je pošleš, a zpracovat je pro chod hry, dokud je nebo účet nesmažeš.
      </p>

      <h2>Nahlášení a mazání obsahu</h2>
      <p>
        Příspěvek nebo komentář nahlásíš přímo u něj. Cokoli jiného, nebo když nemáš účet, nahlas na{" "}
        <a href="mailto:admin@prales.fun">admin@prales.fun</a>: napiš, kde to je a proč to vadí. O nahlášení rozhoduje
        člověk, ne automat.
      </p>
      <p>
        Obsah, který porušuje pravidla nebo zákon, může správce smazat. Při vážném nebo opakovaném porušení může účet
        omezit nebo zrušit. Důvod se dozvíš a na stejné adrese se můžeš odvolat.
      </p>

      <h2>Provoz a změny hry</h2>
      <p>
        Prales se průběžně mění: přibývají funkce, upravují se pravidla a vyvážení. Občas může být nedostupný nebo udělat
        chybu a správce ji může opravit i zpětně. Nepřetržitý provoz ani zachování herního postupu se u bezplatné hry
        nezaručuje. Zákonná práva spotřebitele tím nejsou dotčená a provozovatel dál odpovídá za újmu způsobenou úmyslně
        nebo z hrubé nedbalosti a za újmu na zdraví.
      </p>

      <h2>Konec hry</h2>
      <p>
        Účet můžeš kdykoli smazat v Nastavení. Kdyby měl Prales skončit, dozvíš se to ve hře aspoň 30 dní předem.
      </p>

      <h2>Změny podmínek a spory</h2>
      <p>
        O podstatné změně podmínek se dozvíš ve hře předem. Když s ní nesouhlasíš, můžeš účet smazat. Podmínky se řídí
        českým právem. Spotřebitelský spor jde řešit mimosoudně u{" "}
        <a href="https://coi.gov.cz" rel="noopener">České obchodní inspekce</a>, Gorazdova 1969/24, 120&nbsp;00 Praha&nbsp;2.
      </p>

      <p>Jak se zachází s osobními údaji, popisují <Link href="/soukromi">zásady ochrany osobních údajů</Link>.</p>
    </LegalPage>
  );
}
