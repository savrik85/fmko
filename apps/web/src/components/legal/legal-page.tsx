import Link from "next/link";
import type { ReactNode } from "react";
import { LegalBackLink } from "./legal-back-link";
import styles from "./legal-page.module.css";

/** Od kdy právní texty platí. Při nasazení a při každé změně textu nastavit na den nasazení. */
export const LEGAL_TEXTS_VALID_FROM = "30. prosince 2026";

/** Společná stránka pro zásady a podmínky: čitelný sloupec textu, veřejná i bez přihlášení. */
export function LegalPage({ title, lead, children }: { title: string; lead: string; children: ReactNode }) {
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Link href="/" className={styles.logo}><img src="/brand/logo-wordmark.png" alt="Prales" width={720} height={367} /></Link>
        <LegalBackLink />
      </header>
      <article className={styles.text}>
        <h1>{title}</h1>
        <p className={styles.lead}>{lead}</p>
        {children}
        <p className={styles.validity}>Platí od {LEGAL_TEXTS_VALID_FROM}.</p>
      </article>
    </main>
  );
}

/** Provozovatel, stejně v zásadách i v podmínkách. */
export function OperatorDetails() {
  return (
    <p>
      Hru Prales provozuje <strong>Jungvirt, s.r.o.</strong>, Školská 660/3, 110&nbsp;00 Praha&nbsp;1, IČO&nbsp;30338646,
      zapsaná pod spisovou značkou C&nbsp;461242 u&nbsp;Městského soudu v&nbsp;Praze. Ve všem piš na{" "}
      <a href="mailto:admin@prales.fun">admin@prales.fun</a>, česky.
    </p>
  );
}
