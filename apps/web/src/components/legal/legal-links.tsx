import Link from "next/link";

/** Odkazy do patičky veřejných stránek. */
export function LegalLinks() {
  return <span><Link href="/podminky">Podmínky hry</Link>{" · "}<Link href="/soukromi">Ochrana osobních údajů</Link></span>;
}
