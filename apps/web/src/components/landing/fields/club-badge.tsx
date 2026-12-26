import type { MapVillage } from "@/components/map/DistrictMap";
import { badgeSvgMarkup, type BadgePattern } from "@/components/ui/badge-markup";

export type VillageClubs = MapVillage["clubs"];
type BadgeClub = Pick<VillageClubs[number], "name" | "primaryColor" | "secondaryColor" | "badge">;

export function clubInitials(club: BadgeClub): string {
  return club.badge.initials || club.name.split(" ").map((w) => w[0]).filter(Boolean).slice(0, 3).join("").toUpperCase();
}

export function clubBadgeMarkup(club: BadgeClub, size: number): string {
  return badgeSvgMarkup({
    primary: club.badge.primary ?? club.primaryColor,
    secondary: club.badge.secondary ?? club.secondaryColor,
    pattern: (club.badge.pattern ?? "shield") as BadgePattern,
    initials: clubInitials(club),
    symbol: club.badge.symbol,
    size,
  });
}

/** Klubový znak jako obyčejné SVG, funguje i na stránce složené na serveru. */
export function ClubBadge({ club, size = 26 }: { club: BadgeClub; size?: number }) {
  return <svg className="flex-none" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" dangerouslySetInnerHTML={{ __html: clubBadgeMarkup(club, size) }} />;
}
