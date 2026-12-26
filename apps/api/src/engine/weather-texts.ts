/**
 * Věty k příhodám počasí v zápase. {player} stojí vždy v 1. pádě jako podmět.
 * Do komentáře jdou celé, bez další šablony.
 */
export const SLIP_SNOW_LINES = [
  "{player} na zasněženém trávníku podklouzl a dojel na zadku až k lajně.",
  "{player} na zmrzlé zemi ztratil rovnováhu a poroučel se k zemi.",
  "Dlouhý skluz na sněhu. {player} zastavil až za postranní čárou.",
  "{player} se zvedá ze sněhu a oklepává si dres.",
  "{player} chtěl zabrzdit, sníh měl jiný plán. Skončil na zádech.",
  "Nohy jely jinam než zbytek. {player} sedí ve sněhu a směje se.",
  "{player} uklouzl a vzal s sebou i hromádku odhrnutého sněhu.",
  "Pod sněhem byl led a {player} to zjistil jako první.",
  "{player} předvedl piruetu, za kterou by na zimáku dostal známku.",
] as const;

export const SLIP_WET_LINES = [
  "{player} uklouzl na mokré trávě a natáhl se, jak dlouhý tak široký.",
  "{player} podklouzl v rozbředlém vápně a míč mu utekl do autu.",
  "Kopačky na mokru nedržely, {player} skončil na zemi.",
  "{player} se sbírá z promáčeného trávníku a ždímá si dres.",
  "{player} dojel po břiše dál než míč.",
  "{player} hledal pod nohama pevnou zem a nenašel ji.",
  "Bláto stříklo až na lajnu. {player} vstává a barvu dresu už není poznat.",
  "{player} zabrzdil, tráva ne. Na hřišti zůstala dvoumetrová brázda.",
  "Uklouznutí jak z grotesky. {player} si plivl do dlaní a jde dál.",
] as const;

export const PUDDLE_LINES = [
  "Přihrávka do běhu se zastavila v hluboké kaluži na vápně.",
  "Míč uvízl v bahně uprostřed hřiště a sbíhají se k němu čtyři.",
  "{player} se pokusil o kličku, ale míč zůstal stát ve vodě.",
  "Voda stříká od kopaček při každém kroku, trávník se mění v oranici.",
  "{player} kopl do kaluže. Voda letěla dál než balon.",
  "Míč plave. {player} ho postrkuje špičkou, jako by to byla loďka.",
  "Přízemní přihrávka po dvou metrech skončila, dál ji voda nepustila.",
  "{player} vytáhl nohu z bahna, kopačka tam málem zůstala.",
  "Balon cákl do louže a sudí je mokrý až po píšťalku.",
] as const;

export const WIND_LINES = [
  "Poryv větru stočil centr daleko za bránu.",
  "Odkop od brány vrátil vítr zpátky na půlku.",
  "Míč ve větru zaplaval a {player} ho netrefil.",
  "Dlouhý pas sfoukl boční vítr do autu.",
  "Vítr si s balonem hraje líp než oba týmy.",
  "{player} čekal míč na hlavu, spadl mu dva metry za záda.",
  "Zafoukalo tak, že rohový praporek leží na zemi.",
  "Brankář vykopl a balon se mu málem vrátil do náruče.",
  "{player} si stavěl míč třikrát, vítr mu ho pokaždé odkutálel.",
] as const;
