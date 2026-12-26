import type { MetadataRoute } from "next";
import { isIndexable, siteUrl, sitemapEntries } from "@/lib/site-index";

export const runtime = "edge";
export const dynamic = "force-dynamic";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";

async function clubSlugs(): Promise<string[]> {
  try {
    const r = await fetch(`${API}/api/public/clubs`, { cache: "no-store" });
    if (!r.ok) {
      console.error("mapa webu: kluby se nenačetly", r.status);
      return [];
    }
    return ((await r.json()) as { slugs: string[] }).slugs;
  } catch (e) {
    console.error("mapa webu: kluby se nenačetly", e);
    return [];
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const url = siteUrl();
  return sitemapEntries(url, isIndexable(url) ? await clubSlugs() : []);
}
