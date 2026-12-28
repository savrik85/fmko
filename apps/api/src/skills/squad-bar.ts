/** Laťky kádru, jak vypadá dnes: proti nim se poměřuje výhled hráče i to, kdo z U21 už má na áčko. */
import { logger } from "../lib/logger";

/** Laťka klubu, který v áčku nikoho nemá. */
const DEFAULT_BAR = 45;

export interface SquadBar {
  /** Průměr celého kádru. */
  average: number;
  /** Nejslabší z jedenácti nejlepších: hranice, přes kterou se leze do sestavy. */
  eleventh: number;
  best: number;
}

/**
 * Hranice je hodnocení NEJSLABŠÍHO hráče základní jedenáctky, ne její průměr: odpovídá na otázku
 * „hraje už za áčko?“. Průměr leží uprostřed, takže pod ním skončí zhruba půlka vlastních opor.
 * Naměřeno na produkci: 499 z 946 hráčů základních sestav dostávalo verdikt „možná sestava áčka“,
 * přestože v té sestavě stáli. Stačil jeden vytáhlý hráč (63 proti zbytku kolem 51) a laťka
 * utekla nad osm z jedenácti.
 *
 * Touž hodnotou se řídí i `pasmo` ve `verdikt.ts`, jeho pásmo 2 vyslovuje TUTÉŽ větu („sestava áčka“)
 * jako odznak. Se dvěma laťkami by si stránka odporovala. U klubu se třinácti hráči tím pásmo
 * „střídání v áčku“ skoro zmizí a je to správně: jedenáct z nich hraje a lavička prakticky není.
 */
export async function loadSquadBar(db: D1Database, clubId: string): Promise<SquadBar> {
  const row = await db.prepare(
    `SELECT ROUND(AVG(overall_rating)) AS average,
            MIN(CASE WHEN rank <= 11 THEN overall_rating END) AS eleventh,
            MAX(overall_rating) AS best
       FROM (SELECT overall_rating, ROW_NUMBER() OVER (ORDER BY overall_rating DESC) AS rank
               FROM players WHERE team_id = ? AND (status IS NULL OR status = 'active'))`,
  ).bind(clubId).first<{ average: number | null; eleventh: number | null; best: number | null }>()
    .catch((e) => { logger.warn({ module: "squad-bar", teamId: clubId }, "laťky kádru", e); return null; });
  const eleventh = row?.eleventh ?? DEFAULT_BAR;
  return { average: row?.average ?? eleventh - 5, eleventh, best: row?.best ?? eleventh + 5 };
}
