/**
 * Odpovědi majitele firmy v kole jednání. Fanoušek a patriot tykají, obchodník a opatrný
 * vykají (stejně jako SMS majitelů). Majitelé jsou muži (generateSponsorOwner). Žádná dlouhá pomlčka.
 */
import type { OwnerPersonality } from "./owners";
import type { PromiseKind } from "./promise-kinds";

export const RESPONSE_KINDS = ["offer", "accept", "counter_money", "counter_wish", "reject", "insulted", "walked_away"] as const;
export type ResponseKind = (typeof RESPONSE_KINDS)[number];

/** Přání ve 4. pádě pro větu „slib mi …" / „přidejte …". */
export const WISH_ACCUSATIVE: Record<PromiseKind, string> = {
  league_position: "slušné umístění v lize",
  promotion: "postup",
  no_relegation: "záchranu v soutěži",
  cup_round: "pořádnou jízdu v poháru",
  coach_licence: "vyšší trenérskou licenci",
  stadium_upgrade: "modernizaci stadionu",
  jersey_logo: "logo na rukávu dresu",
  sector_exclusivity: "exkluzivitu mého oboru",
  attendance: "plný stadion",
  youth: "víc mladých kluků v sestavě",
  reputation: "dobré jméno klubu",
  no_riots: "klid na tribunách",
};

const TEXTS: Record<OwnerPersonality, Record<ResponseKind, readonly string[]>> = {
  patriot: {
    offer: [
      "Pro naše kluky jsem si něco připravil. Koukni na to.", "Tady je, co ti můžu dát. Myslím, že je to férové.",
      "Doma jsme to probrali a tohle ti můžu dát s čistým svědomím.",
      "Sepsal jsem to večer u stolu. Přečti si to v klidu.",
    ],
    accept: [
      "Plácneme si. Pro naše kluky rád.", "Beru. Ať je to vidět na hřišti i v hospodě.",
      "Ruka na to. Doma jsme na to pyšní.",
      "Platí. A po zápase tě zvu na jedno.",
    ],
    counter_money: [
      "Tolik ti dát nemůžu. Takhle to jde, co ty na to?", "Trochu jsem to přitáhl, víc firma neunese.",
      "Rád bych dal víc, ale mám i lidi na výplatách. Takhle to zvládnu.",
      "Přepočítal jsem to třikrát. Tohle je, co jde.",
    ],
    counter_wish: [
      "Dám ti, co chceš, když mi slíbíš {wish}.", "Tvůj návrh beru, jen přidej {wish}. To je pro mě srdcovka.",
      "Peníze seženu, ale chci za to {wish}.",
      "Podepíšu to hned, když k tomu přidáš {wish}.",
    ],
    reject: [
      "Tohle nepůjde, jsme malá firma.", "Takhle ne. Zkus to přepočítat.",
      "To by mi doma neprošlo.",
      "Srdce by chtělo, peněženka ne.",
    ],
    insulted: [
      "Děláš si ze mě legraci? Takové peníze nemám.", "Tohle mě urazilo. Myslel jsem, že si rozumíme.",
      "Tohle bych od vás nečekal.",
      "S takovou se u nás na dvůr nechodí.",
    ],
    walked_away: [
      "Dost. Teď se mi chvíli neozývej.", "Nechme toho, za pár týdnů možná.",
      "Končím, než si řekneme něco, co by nás mrzelo.",
      "Nechám to uležet. Za pár týdnů se uvidí.",
    ],
  },
  businessman: {
    offer: [
      "Připravil jsem vám návrh smlouvy. Prostudujte si ho.", "Tohle je moje nabídka. O podrobnostech se dá mluvit.",
      "Posílám podmínky, za kterých to pro mě dává smysl.",
      "Návrh máte před sebou. Čekám na vaše vyjádření.",
    ],
    accept: [
      "Dohodnuto. Připravím smlouvu.", "Čísla sedí, jdeme do toho.",
      "Souhlasím. Podpis můžeme vyřídit hned.",
      "Tohle je rozumná dohoda. Platí.",
    ],
    counter_money: [
      "Tohle je můj strop. Upravil jsem to, podívejte se.", "V téhle podobě to neprojde. Posílám upravenou verzi.",
      "Rozumím vám, ale rozpočet je rozpočet. Tady je protinávrh.",
      "Potkejme se někde uprostřed. Posílám nová čísla.",
    ],
    counter_wish: [
      "Návrh přijmu, pokud k němu přidáte {wish}.", "Za {wish} vám to podepíšu tak, jak to je.",
      "Částka je v pořádku, chybí mi {wish}.",
      "Přidejte {wish} a máme hotovo.",
    ],
    reject: [
      "Tohle se mi nevyplatí.", "Na tyhle podmínky nemám rozpočet.",
      "Tady obchod nevidím.",
      "S těmito čísly bych neobstál před vlastním účetním.",
    ],
    insulted: [
      "Takovou nabídku nemůžu brát vážně.", "S tímhle za mnou příště nechoďte.",
      "Vážím si svého času. Tohle ho ubralo dost.",
      "Tohle není vyjednávání, ale pokus o vtip.",
    ],
    walked_away: [
      "Myslím, že jsme skončili. Ozvěte se za pár týdnů.", "Tady se neshodneme. Odložíme to.",
      "Dál to nemá smysl prodlužovat. Možná jindy.",
      "Jednání končím. Za pár týdnů to můžeme zkusit znovu.",
    ],
  },
  fan: {
    offer: [
      "Už jsem to měl nachystané! Tady je, co ti dám.", "Na tohle jsem se těšil. Mrkni, co jsem vymyslel.",
      "Celou noc jsem to počítal a žena o tom neví. Koukej!",
      "Tady to je! Ruce se mi trochu třesou, tak promiň ten rukopis.",
    ],
    accept: [
      "Jasně, beru! Ať to lítá.", "Plácnem si, na tohle jsem čekal.",
      "Beru, beru, beru! Kde to podepíšu?",
      "Ruka na to! Dneska platím já.",
    ],
    counter_money: [
      "Tolik ne. Takhle to dám.", "Kousek jsem ubral, víc to nejde.",
      "Já bych dal všechno, ale musím nechat i na lístky. Takhle?",
      "Kdybych mohl, dám dvojnásobek. Můžu tohle.",
    ],
    counter_wish: [
      "Beru, ale slib mi {wish}. Chci vidět výsledky.", "Dám ti to celé, když přidáš {wish}.",
      "Mám jedno přání: {wish}. A je to tvoje.",
      "Slib mi {wish} a já jdu pro propisku.",
    ],
    reject: [
      "To je moc i na mě.", "Tohle nedám, přepočítej to.",
      "Fandím vám, ale tohle by mě položilo.",
      "Ani s tou největší láskou k týmu. Tohle nejde.",
    ],
    insulted: [
      "To snad nemyslíš vážně.", "Po tomhle mě chvíli nezvi ani na pivo.",
      "Au. Tohle zabolelo víc než prohra v derby.",
      "Já vám fandím a vy na mě takhle?",
    ],
    walked_away: [
      "Mám toho dost. Ozvi se za pár týdnů.", "Končím. Za čas uvidíme.",
      "Musím to rozchodit. Teď na mě chvíli nemluv.",
      "Nechme to být, než mě to přestane bavit úplně.",
    ],
  },
  cautious: {
    offer: [
      "Dovolil jsem si připravit návrh. Snad vám bude vyhovovat.", "Tohle je, co vám mohu nabídnout. Podmínky jsem volil opatrně.",
      "Nechal jsem si poradit a vyšlo mi tohle. Co říkáte?",
      "Je to skromnější, ale spolehlivé. Posílám návrh.",
    ],
    accept: [
      "Dobře. S tímhle můžu v klidu spát.", "Souhlasím, podmínky jsou rozumné.",
      "Dobře, jdu do toho. Snad nebudu litovat.",
      "Přečetl jsem to dvakrát a souhlasím.",
    ],
    counter_money: [
      "Tolik riskovat nechci. Navrhuji tohle.", "Takhle je to pro mě přijatelné.",
      "Rád bych si nechal rezervu. Šlo by to takhle?",
      "Trochu jsem ubral, ať oba klidně spíme.",
    ],
    counter_wish: [
      "Přijmu to, když mi zaručíte {wish}.", "Potřebuji jistotu. Přidejte {wish} a podepíšu.",
      "Pomohlo by mi mít od vás {wish}. Pak podepíšu.",
      "Jediné, co mi ke klidu chybí, je tohle: slibte mi {wish}.",
    ],
    reject: [
      "To je pro mě moc velké riziko.", "Na tohle nemohu přistoupit.",
      "Tady by mě bolelo břicho.",
      "Tolik odvahy v sobě nemám.",
    ],
    insulted: [
      "To je nepřiměřené. Jsem zklamaný.", "Takhle se jednat nedá.",
      "Tohle mě zaskočilo a nepříjemně.",
      "Myslel jsem, že spolu mluvíme slušně.",
    ],
    walked_away: [
      "Raději to na čas uzavřeme.", "Teď ne. Zkusíme to jindy.",
      "Tohle na mě bylo moc. Dejte mi čas.",
      "Radši přestaneme. Za pár týdnů to třeba uvidím jinak.",
    ],
  },
};

export function ownerResponse(
  personality: OwnerPersonality, kind: ResponseKind, roundIndex: number, wish?: PromiseKind,
): string {
  const pool = TEXTS[personality][kind];
  const text = pool[Math.abs(roundIndex) % pool.length];
  return text.replace("{wish}", wish ? WISH_ACCUSATIVE[wish] : "něco navíc");
}
