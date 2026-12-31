/** Pravidla pro názvy, které si volí manažer. Stejná platí ve formuláři i na serveru. */

import { hasOffensiveWord } from "./offensive-words";

/** Nejdelší název klubu, který si manažer může zvolit (založení, přejmenování i zkratka). */
export const MAX_CLUB_NAME_LENGTH = 50;
export const MAX_STADIUM_NAME_LENGTH = 60;
export const MAX_MANAGER_NAME_LENGTH = 30;
/** Výběr v Lize veteránů: na telefonu se musí vejít vedle výsledku. */
export const MAX_SQUAD_NAME_LENGTH = 24;

export const OFFENSIVE_NAME_ERROR = "Tohle je na okresní vývěsku moc sprosté. Zkus to slušněji.";

/**
 * Název, který si manažer volí sám, smí mít jen písmena, číslice, mezery, tečku a pomlčku.
 * Název jde do promptů AI trenérů (soupeř v zápase, výzva na přátelák): jiné znaky v něm
 * nemají co dělat. Staré názvy a názvy po sponzorovi se nemění, do promptu se čistí samy.
 * `villageName` = obec klubu, její skutečné jméno v názvu být smí vždycky.
 */
export function clubNameError(name: string, villageName?: string | null): string | null {
  const trimmed = name.trim();
  if (trimmed.length < 2 || trimmed.length > MAX_CLUB_NAME_LENGTH) return `Název musí mít 2-${MAX_CLUB_NAME_LENGTH} znaků`;
  if (/[^\p{L}\p{N} .\-]/u.test(trimmed.normalize("NFC"))) return "Název smí mít jen písmena, číslice, mezery, tečku a pomlčku";
  if (!/\p{L}/u.test(trimmed)) return "Název musí obsahovat aspoň jedno písmeno";
  if (hasOffensiveWord(trimmed, villageName ? [villageName] : [])) return OFFENSIVE_NAME_ERROR;
  return null;
}

/** Název výběru ligy v Lize veteránů, píše ho jeho vedoucí. */
export function squadNameError(name: string): string | null {
  if (name.trim().length > MAX_SQUAD_NAME_LENGTH) return `Název smí mít nejvýš ${MAX_SQUAD_NAME_LENGTH} znaků`;
  return clubNameError(name);
}

export function stadiumNameError(name: string, villageName?: string | null): string | null {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > MAX_STADIUM_NAME_LENGTH) return `Název stadionu musí mít 1-${MAX_STADIUM_NAME_LENGTH} znaků`;
  if (hasOffensiveWord(trimmed, villageName ? [villageName] : [])) return OFFENSIVE_NAME_ERROR;
  return null;
}

export function managerNameError(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > MAX_MANAGER_NAME_LENGTH) return `Jméno trenéra musí mít 1-${MAX_MANAGER_NAME_LENGTH} znaků`;
  if (hasOffensiveWord(trimmed)) return OFFENSIVE_NAME_ERROR;
  return null;
}
