"use client";

import Link from "next/link";
import { useTeam } from "@/context/team-context";

/** Hráč přišel z Nastavení, návštěvník z úvodní stránky. */
export function LegalBackLink() {
  const { token, teamId } = useTeam();
  return token && teamId ? <Link href="/nastaveni">Zpátky do Nastavení</Link> : <Link href="/">Zpátky na úvod</Link>;
}
