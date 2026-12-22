/** Jak je divák oblečený. Barvy jsou hotové hodnoty, takže stejný člověk vypadá stejně v každém snímku. */
export interface Outfit {
  shirt: string;
  pants: string;
  skin: string;
  headwear: "hair" | "cap" | "beanie";
  /** Barva vlasů nebo čepice. */
  headwearColor: string;
  beer: boolean;
  /** Barva šály, nebo null. */
  scarf: string | null;
}

export interface ClubColors {
  teamColor: string;
  secondaryColor: string;
}

const SUMMER_SHIRTS = [
  "#F4F4F2", "#D9534F", "#4F8FCB", "#4FA876", "#E0AB3D", "#E08344", "#62B4D2", "#CDD3DA",
  "#CB4E66", "#E8D463", "#8F7DC4", "#84B3DE", "#3C4C66", "#353C47",
];
const WINTER_JACKETS = [
  "#2C3B54", "#3D5C46", "#7C2F3B", "#2D3137", "#6B7380", "#BD8A33", "#41709F", "#AE3D3B",
  "#8A6D50", "#54606F", "#C9CED4", "#C4663A", "#5B4B73",
];
const SUMMER_PANTS = ["#4A6FA5", "#6E8FBD", "#8D97A5", "#C2B8A3", "#4B5666", "#33507F", "#A8A29A"];
const WINTER_PANTS = ["#3A5580", "#4B5666", "#2F3744", "#5D6774", "#6B5D4C", "#26406B"];
const SKINS = ["#F2CFB6", "#EBC1A3", "#E4B492", "#F0C8AB", "#D8A27E", "#C78E6A"];
const HAIR = ["#3A2A20", "#584031", "#8A6844", "#B78E56", "#2A2523", "#98938D", "#C8C3BB", "#6E3F28"];
const HATS = ["#F1F1EF", "#C9453F", "#3F72B5", "#DD9A35", "#3E9B72", "#2F3742", "#7B818B"];

/** Podíl lidí v klubových barvách na běžné tribuně a v kotli. */
const CLUB_SHARE = { stand: 0.4, ultras: 0.86 };

/**
 * @param cold v mrazu a v zimě bundy, kulichy a víc šál, v létě trička a kšiltovky
 */
export function pickOutfit(rand: () => number, club: ClubColors, cold: boolean, ultras = false): Outfit {
  const pick = (list: string[]) => list[Math.floor(rand() * list.length) % list.length];
  const clubRoll = rand();
  const clubShare = ultras ? CLUB_SHARE.ultras : cold ? CLUB_SHARE.stand * 0.6 : CLUB_SHARE.stand;
  const civilian = pick(cold ? WINTER_JACKETS : SUMMER_SHIRTS);
  const shirt = clubRoll < clubShare * 0.7 ? club.teamColor : clubRoll < clubShare ? club.secondaryColor : civilian;

  const headRoll = rand();
  const headwear = cold ? (headRoll < 0.62 ? "beanie" : headRoll < 0.72 ? "cap" : "hair") : headRoll < 0.34 ? "cap" : "hair";
  const clubHat = rand() < (ultras ? 0.95 : 0.35);
  const headwearColor = headwear === "hair" ? pick(HAIR) : clubHat ? (rand() < 0.65 ? club.teamColor : club.secondaryColor) : pick(HATS);

  const scarfShare = ultras ? 0.75 : cold ? 0.45 : 0.12;
  const hasScarf = rand() < scarfShare;
  // Šála v barvě bundy by nebyla vidět.
  const scarf = shirt === club.teamColor ? club.secondaryColor : club.teamColor;
  return {
    shirt,
    pants: pick(cold ? WINTER_PANTS : SUMMER_PANTS),
    skin: pick(SKINS),
    headwear,
    headwearColor,
    beer: rand() < (ultras ? 0.45 : 0.3),
    scarf: hasScarf ? scarf : null,
  };
}
