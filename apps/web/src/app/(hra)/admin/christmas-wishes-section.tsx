"use client";

/** Přání Ježíškovi z vánoční stránky (/vanoce): co by hráči v Pralesu chtěli nového nebo jinak. */

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { pocet } from "@/lib/referee-info";
import { Button, ErrorBox, ListCard, ListEmpty, ListRow, SectionLoading } from "@/components/ui";

interface Wish {
  userId: string;
  teamId: string | null;
  teamName: string | null;
  wish: string;
  wishedAt: string;
}

interface WishList {
  seenCount: number;
  wishes: Wish[];
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Prague" });
}

export function ChristmasWishesSection() {
  const [list, setList] = useState<WishList | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    apiFetch<WishList>("/api/admin/christmas-wishes")
      .then(setList)
      .catch((e) => { console.error("přání Ježíškovi:", e); setFailed(true); });
  }, []);
  useEffect(load, [load]);

  return (
    <ListCard
      title="🎄 Přání Ježíškovi"
      count={list ? `${list.wishes.length} z ${pocet(list.seenCount, "hráče", "hráčů", "hráčů")}, co stránku viděli` : undefined}
    >
      {failed ? (
        <div className="p-4 space-y-3">
          <ErrorBox message="Přání se nepodařilo načíst." />
          <Button variant="secondary" size="sm" onClick={load}>Zkusit znovu</Button>
        </div>
      ) : list === null ? <SectionLoading /> : list.wishes.length === 0 ? (
        <ListEmpty icon="🎁">Zatím nikdo nic nenapsal. Až přání přijde, ukáže se tady.</ListEmpty>
      ) : list.wishes.map((wish) => (
        <ListRow
          key={wish.userId}
          title={wish.teamName ?? "bez klubu"}
          meta={formatTime(wish.wishedAt)}
          detail={<span className="whitespace-pre-wrap break-words">{wish.wish}</span>}
        />
      ))}
    </ListCard>
  );
}
