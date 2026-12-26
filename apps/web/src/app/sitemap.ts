import type { MetadataRoute } from "next";
import { slugifyTeamName } from "@okresni-masina/shared";
import { isIndexable, siteUrl, sitemapEntries } from "@/lib/site-index";

export const runtime = "edge";
export const dynamic = "force-dynamic";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";

/** Část mapy webu z API. Výpadek jedné části nesmí shodit zbytek, jen se zapíše. */
async function load<T>(path: string, pick: (data: T) => string[]): Promise<string[]> {
  try {
    const r = await fetch(`${API}${path}`, { cache: "no-store" });
    if (!r.ok) {
      console.error("mapa webu: část se nenačetla", path, r.status);
      return [];
    }
    return pick((await r.json()) as T);
  } catch (e) {
    console.error("mapa webu: část se nenačetla", path, e);
    return [];
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const url = siteUrl();
  if (!isIndexable(url)) return sitemapEntries(url);
  const [clubs, districts] = await Promise.all([
    load<{ slugs: string[] }>("/api/public/clubs", (d) => d.slugs),
    load<{ districts: Array<{ name: string }> }>("/api/public/landing", (d) => d.districts.map((x) => slugifyTeamName(x.name))),
  ]);
  return sitemapEntries(url, clubs, districts);
}
