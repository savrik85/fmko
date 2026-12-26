/**
 * Co předseda cizího klubu odpoví na nabídku. Tón vybírá `decideAiSellerReply`,
 * tady jsou jen věty. Bez dlouhých pomlček, jako všechny texty pro hráče.
 */

import type { AiReplyTone } from "./ai-seller";
import type { Rng } from "../generators/rng";

const TEXTS: Record<AiReplyTone, string[]> = {
  agree: [
    "Dobře, plácneme si. Jestli se s klukem domluvíte, je váš.",
    "Bereme. Ať se u vás ukáže.",
    "Za tohle ho pustíme. Dejte vědět, až podepíše.",
    "Platí. Papíry připravím, vy sežeňte propisku.",
    "Dobře, ruka na to. Hodnej kluk, ať se mu daří.",
  ],
  squeeze: [
    "Jste blízko. Dejte {amount} a máte ho.",
    "Skoro. Za {amount} si plácneme hned.",
    "Přidejte ještě trochu. {amount} a je ruka v rukávě.",
    "Chybí málo. {amount} a nemusíme si už volat.",
    "Za {amount} vám ho přivezu osobně.",
  ],
  fair: [
    "Ještě kousek. Za {amount} jsme domluvení.",
    "Pod {amount} ho nepustíme, ale bavit se můžeme.",
    "Kluci by mě ukamenovali. {amount} a beru to.",
    "Slušná nabídka, ale výbor chce {amount}.",
    "Potkáme se na {amount}? Pak nemám co řešit.",
  ],
  firm: [
    "To je málo. Za {amount} se můžeme bavit.",
    "Kluk nám drží záložní řadu, {amount} je naše cena.",
    "Za to vám ho nedáme. Chceme {amount}.",
    "Za tyhle peníze mi ho kabina nepustí. {amount}.",
    "Máme ho rádi a nespěcháme. Cena je {amount}.",
  ],
  insulted: [
    "To myslíte vážně? Za tohle nedám ani jeho kopačky. Cena je {amount}.",
    "Tohle je výsměch. Řekl jsem {amount}.",
    "S takovou nabídkou mi příště nevolejte. {amount}.",
    "Zasmál jsem se, díky. Teď vážně: {amount}.",
    "Za to vám prodám tak síť z branky. Hráč stojí {amount}.",
  ],
  repeat: [
    "Posíláte mi pořád to samé. {amount}, jinak končíme.",
    "Točíme se v kruhu. Chceme {amount}.",
    "Už jsem to jednou četl a odpověď je stejná. {amount}.",
    "Číslo se od minula nezměnilo ani u nás. {amount}.",
    "Zkoušíte, kdo koho unaví? {amount}.",
  ],
  final: [
    "Níž už opravdu nejdu. {amount} je poslední slovo.",
    "{amount} a ani korunu míň. Výbor by mě jinak vyhodil.",
    "Víc slevit neumím. {amount}, berte, nebo nechte být.",
    "Tady už se dno nehne. {amount}.",
    "{amount}. Kdybych šel níž, musel bych se odstěhovat.",
  ],
  last_round: [
    "Naposledy: {amount}. Další kolo už nebude.",
    "Už mě to přestává bavit. {amount}, nebo konec.",
    "Dám vám poslední šanci. {amount} a hotovo.",
    "Ještě jednou a pak pokládám telefon. {amount}.",
    "Tohle je naposled, co o něm mluvíme. {amount}.",
  ],
  break_off: [
    "Takhle to nemá cenu. S vámi se o něm bavit nebudeme.",
    "Končíme. Zkuste to jinde.",
    "Na tohle nemám nervy. Hráč zůstává u nás.",
    "Dost. Kluk zůstává a já jdu dělat něco užitečného.",
    "Díky za zájem, ale tady jsme skončili.",
    "Už o něm s vámi mluvit nebudu. Mějte se.",
  ],
};

export function aiReplyText(rng: Rng, tone: AiReplyTone, amount?: number): string {
  const text = rng.pick(TEXTS[tone]);
  return amount != null ? text.replace("{amount}", `${amount.toLocaleString("cs-CZ")} Kč`) : text;
}
