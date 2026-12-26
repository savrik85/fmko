import type { Metadata } from "next";
import { siteUrl } from "./site-index";

/** Jméno hry ve strukturovaných datech; ostatní stránky se na ni odkazují přes `@id`. */
export const GAME_ID = `${siteUrl()}/#game`;

/**
 * Metadata veřejné stránky. Next z kořenového layoutu přebírá `openGraph` jen vcelku,
 * takže stránka s vlastním titulkem by přišla o název webu i adresu. Proto se skládají tady.
 */
export function publicPageMetadata({ title, description, path }: { title: string; description: string; path: string }): Metadata {
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: { title, description, url: path, siteName: "Prales", locale: "cs_CZ", type: "website" },
    twitter: { card: "summary_large_image", title, description },
  };
}

/**
 * JSON-LD jde do HTML jako surový text uvnitř <script>. Bez escapování by text s `</script>`
 * ukončil blok a zbytek by prohlížeč spustil jako HTML (XSS).
 */
export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** Popis hry pro vyhledávače a AI. Jen to, co ve hře opravdu je; hodnocení nemáme, tak tu není. */
export function gameJsonLd(description: string, questions: ReadonlyArray<readonly [string, string]>) {
  const url = siteUrl();
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization", "@id": `${url}/#organization`, name: "Prales", alternateName: "prales.fun", url,
        logo: { "@type": "ImageObject", url: `${url}/icon-512.png`, width: 512, height: 512 },
        email: "admin@prales.fun",
      },
      {
        "@type": "WebSite", "@id": `${url}/#website`, name: "Prales", alternateName: ["Prales fotbalový manažer", "prales.fun"],
        url, inLanguage: "cs", publisher: { "@id": `${url}/#organization` },
      },
      {
        "@type": ["VideoGame", "WebApplication"], "@id": GAME_ID, name: "Prales", url, description, inLanguage: "cs",
        image: `${url}/opengraph-image.jpg`, applicationCategory: "GameApplication", genre: ["Fotbalový manažer", "Sportovní strategie"],
        gamePlatform: ["Webový prohlížeč", "Mobilní telefon", "Počítač"], operatingSystem: "Libovolný s webovým prohlížečem",
        playMode: "MultiPlayer", isAccessibleForFree: true, offers: { "@type": "Offer", price: "0", priceCurrency: "CZK" },
        publisher: { "@id": `${url}/#organization` },
      },
      {
        "@type": "FAQPage", "@id": `${url}/#faq`, inLanguage: "cs",
        mainEntity: questions.map(([name, text]) => ({ "@type": "Question", name, acceptedAnswer: { "@type": "Answer", text } })),
      },
    ],
  };
}

/** Stránka okresu: kde na webu leží a které kluby na ni patří. Vymyšlené zápasy se jako sportovní události neuvádějí. */
export function districtJsonLd(district: { name: string; slug: string; clubs: ReadonlyArray<{ name: string; site: string | null }> }, name: string, description: string) {
  const url = siteUrl();
  const page = `${url}/okres/${district.slug}`;
  const clubs = district.clubs.filter((c) => c.site);
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage", "@id": `${page}#page`, url: page, name, description, inLanguage: "cs",
        isPartOf: { "@id": `${url}/#website` }, about: { "@id": GAME_ID }, breadcrumb: { "@id": `${page}#breadcrumb` },
        ...(clubs.length > 0 && {
          mainEntity: {
            "@type": "ItemList", name: `Kluby v okrese ${district.name}`, numberOfItems: clubs.length,
            itemListElement: clubs.map((c, i) => ({ "@type": "ListItem", position: i + 1, name: c.name, url: `${url}/klub/${c.site}` })),
          },
        }),
      },
      {
        "@type": "BreadcrumbList", "@id": `${page}#breadcrumb`,
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Prales", item: url },
          { "@type": "ListItem", position: 2, name: `Okres ${district.name}`, item: page },
        ],
      },
    ],
  };
}
