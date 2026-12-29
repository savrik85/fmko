import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, OperatorDetails } from "@/components/legal/legal-page";
import { publicPageMetadata } from "@/lib/seo";

export const metadata: Metadata = publicPageMetadata({
  title: "Ochrana osobních údajů | Prales",
  description: "Jaké údaje o hráčích Prales ukládá, k čemu je používá, komu je předává a jak je smazat.",
  path: "/soukromi",
});

/**
 * Každá věta popisuje, co hra opravdu dělá. Když se to změní (nová služba, jiná doba uložení,
 * nová tabulka s údaji hráče), musí se změnit i tahle stránka a lib/account-deletion.ts v API.
 */
export default function PrivacyPage() {
  return (
    <LegalPage title="Ochrana osobních údajů" lead="Co o tobě Prales ví, k čemu to používá, kdo se k tomu dostane a jak to smazat.">
      <h2>Kdo údaje spravuje</h2>
      <OperatorDetails />

      <h2>Jaké údaje hra ukládá</h2>
      <ul>
        <li><strong>Účet:</strong> jméno a e-mail z registrace, okres, datum založení, kdy jsi byl naposledy ve hře, a heslo v podobě otisku, ze kterého se nedá přečíst.</li>
        <li><strong>Trenér a klub:</strong> jméno trenéra, jeho podoba a bydliště ve hře, klub a všechno, co s ním ve hře uděláš.</li>
        <li><strong>Co napíšeš a nahraješ:</strong> zprávy hráčům i trenérům, příspěvky a komentáře, odpovědi v rozhovorech, fotky a hlasové zprávy i s jejich přepisem nebo popisem.</li>
        <li><strong>Hlášení chyb:</strong> tvůj text, snímek obrazovky, adresa stránky a údaje o prohlížeči.</li>
        <li><strong>Upozornění:</strong> adresa tvého prohlížeče pro upozornění, pokud si je zapneš.</li>
        <li><strong>Bezpečnost:</strong> IP adresa při registraci a přihlášení. K počítání pokusů se ukládá jen její otisk.</li>
        <li><strong>Měření používání:</strong> jen za podmínek popsaných níž.</li>
      </ul>

      <h2>K čemu a na jakém základě</h2>
      <ul>
        <li><strong>Aby hra fungovala</strong> (plnění smlouvy, tedy podmínek hry): účet, klub, zprávy, soutěže a upozornění.</li>
        <li><strong>Ochrana před zneužitím a opravy chyb</strong> (oprávněný zájem): omezení pokusů o přihlášení, kontrola robotů, provozní záznamy, hlášení chyb a řešení podvodů.</li>
        <li><strong>Měření používání</strong> (tvůj souhlas): hledání chyb a vylepšování hry.</li>
      </ul>
      <p>Údaje se neprodávají a nepoužívají se k cílené reklamě.</p>

      <h2>Měření používání</h2>
      <p>
        Se souhlasem hra přes službu PostHog zaznamenává, které stránky otevřeš, na co klikneš, chyby a rychlost
        načítání a pořizuje záznam obrazovky. Na záznamu je vidět i text, který napíšeš, včetně zpráv. Hesla vidět nejsou.
        Po přihlášení se k měření přiřadí tvůj účet, e-mail a klub.
      </p>
      <p>
        Bez souhlasu se nic z toho neděje a hrát můžeš úplně stejně. Volbu změníš kdykoli v Nastavení, části Soukromí.
        Nepřihlášení se neměří a nového účtu se hra zeptá hned po založení. Účtům z doby před zavedením těchto zásad
        běží měření dál, dokud ho v Nastavení nevypnou.
      </p>

      <h2>Umělá inteligence</h2>
      <p>
        Fotbalisté, zaměstnanci, novináři, fanoušci a část soupeřících trenérů jsou vymyšlené postavy. Jejich zprávy, články,
        fotky, hlasy a chorály vytváří umělá inteligence. Aby ti postavy mohly odpovídat, posílá se jim text konverzace,
        jméno trenéra a situace v klubu. Hlasové zprávy se převádějí na text a k fotkám se vytváří popis.
        Nepiš proto do hry nic, co má zůstat jen mezi živými lidmi.
      </p>
      <p>Umělá inteligence nerozhoduje o ničem, co by mělo dopad mimo hru.</p>

      <h2>Komu se údaje předávají</h2>
      <ul>
        <li><strong>Cloudflare:</strong> provoz webu, databáze a souborů, ochrana před roboty, přepis hlasu, popis fotek a část textů postav.</li>
        <li><strong>Anthropic (Claude):</strong> odpovědi postav ve zprávách.</li>
        <li><strong>Google (Gemini):</strong> články, část zpráv a hlasy postav.</li>
        <li><strong>Suno:</strong> nahrávky chorálů, posílá se jen jejich text.</li>
        <li><strong>PostHog:</strong> měření používání, data jsou uložená v Evropské unii.</li>
        <li><strong>GitHub:</strong> přes jeho servery prochází noční záloha databáze.</li>
        <li><strong>Apple, Google nebo Mozilla:</strong> doručení upozornění podle tvého prohlížeče.</li>
      </ul>
      <p>
        Některé z těchto firem zpracovávají údaje i mimo Evropskou unii, hlavně v USA. Předání se opírá o rozhodnutí Evropské
        komise o odpovídající ochraně nebo o standardní smluvní doložky.
      </p>

      <h2>Co vidí ostatní</h2>
      <p>
        Ostatní hráči vidí jméno a podobu tvého trenéra, klub, jeho výsledky, příspěvky a komentáře, vzkazy ve společných
        chatech a články o tobě. Weby klubů a některé články vidí i lidé bez účtu. Odeslaná fotka má náhodnou adresu:
        kdo ji zná, otevře ji i bez přihlášení.
      </p>

      <h2>Jak dlouho se údaje drží</h2>
      <ul>
        <li>Účet, klub a to, co napíšeš: dokud účet nesmažeš.</li>
        <li>Fotky a hlasové zprávy, které nahraješ, ale neodešleš: zhruba jeden den.</li>
        <li>Záznamy obrazovky z měření: 30 dní.</li>
        <li>Ostatní údaje z měření: dokud nesmažeš účet nebo nepožádáš o jejich smazání.</li>
        <li>Zálohy databáze: denní 35 dní. Jedna záloha z každého měsíce zůstává déle, kvůli obnově hry po vážné chybě.</li>
      </ul>

      <h2>Smazání účtu</h2>
      <p>
        Účet smažeš v Nastavení, části Účet. Zmizí účet, trenér, zprávy, fotky, nahrávky, příspěvky, komentáře a rozhovory.
        Klub zůstane v soutěži a převezme ho trenér řízený počítačem. Ve starých textech může jméno trenéra
        někde zůstat, třeba skloňované, ve zprávách jiných trenérů, nebo když se stejně jmenuje i někdo jiný ve hře. Na požádání se odstraní také. Údaje z měření se mažou ručně, nejpozději do 30 dnů.
        Ze záloh údaje zmizí, až zálohy vyprší, a do hry se z nich nevracejí.
      </p>
      <p>Když ještě nemáš klub nebo se nemůžeš přihlásit, napiš na <a href="mailto:admin@prales.fun">admin@prales.fun</a> z e-mailu, se kterým hraješ.</p>

      <h2>Tvoje práva</h2>
      <p>
        Můžeš chtít kopii svých údajů, jejich opravu, smazání, omezení nebo přenesení, vznést námitku proti zpracování
        z oprávněného zájmu a kdykoli odvolat souhlas. Stačí napsat na <a href="mailto:admin@prales.fun">admin@prales.fun</a>,
        odpověď přijde do měsíce. Stížnost můžeš podat u{" "}
        <a href="https://uoou.gov.cz" rel="noopener">Úřadu pro ochranu osobních údajů</a>, Pplk. Sochora 27, 170&nbsp;00 Praha&nbsp;7.
      </p>

      <h2>Co se ukládá v prohlížeči</h2>
      <p>
        Hra si v prohlížeči pamatuje přihlášení, tvoji volbu o měření a drobná nastavení, třeba pohled na zápas. Bez toho by
        nefungovala. PostHog si ukládá vlastní identifikátor jen tehdy, když měření běží, a při odmítnutí se smaže.
        Při registraci může kontrola robotů od Cloudflare použít technické cookies.
      </p>

      <h2>Věk</h2>
      <p>Prales je pro hráče od 15 let.</p>

      <p>Pravidla hry najdeš v <Link href="/podminky">podmínkách hry</Link>.</p>
    </LegalPage>
  );
}
