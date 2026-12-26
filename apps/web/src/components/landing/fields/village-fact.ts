/** Suché věty o založení, poloze a počtu obyvatel na úvod nepatří. */
const DULL_FACT = /obyvatel|zmínk|zmiňuj|zmíněn|(^|\s)leží\s|katastr|samostatn|patřil|místní část/i;

/** Jedna zajímavost o obci, která stojí za přečtení. */
export function villageFact(village: { name: string; flavor_facts: string | null }): string | null {
  if (!village.flavor_facts) return null;
  try {
    const facts = JSON.parse(village.flavor_facts) as string[];
    const fact = facts.find((f) => !DULL_FACT.test(f) && f.length <= 150);
    return fact ? fact.replace(/\.?$/, ".") : null;
  } catch (e) {
    console.warn("Zajímavosti obce nejdou přečíst:", village.name, e);
    return null;
  }
}
