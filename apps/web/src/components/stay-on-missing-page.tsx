"use client";

import { useEffect } from "react";
import { useTeam } from "@/context/team-context";

/** Na stránce 404 vypne přesměrování nepřihlášených na přihlášení, jinak by ji nikdo z venku neviděl. */
export function StayOnMissingPage() {
  const { setPageMissing } = useTeam();
  useEffect(() => {
    setPageMissing(true);
    return () => setPageMissing(false);
  }, [setPageMissing]);
  return null;
}
