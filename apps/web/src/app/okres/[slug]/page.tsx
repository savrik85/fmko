import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DistrictPage } from "@/components/landing/district/district-page";
import { districtDescription, districtTitle } from "@/components/landing/district/district-text";
import { fetchDistrict } from "@/lib/public-district";
import { districtJsonLd, publicPageMetadata, serializeJsonLd } from "@/lib/seo";

export const runtime = "edge";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const district = await fetchDistrict((await params).slug);
  if (!district) return { title: "Okres nenalezen | Prales", robots: { index: false, follow: true } };
  return publicPageMetadata({ title: districtTitle(district.name), description: districtDescription(district), path: `/okres/${district.slug}` });
}

export default async function Page({ params }: Props) {
  const district = await fetchDistrict((await params).slug);
  if (!district) notFound();
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(districtJsonLd(district, districtTitle(district.name), districtDescription(district))) }} />
      <DistrictPage district={district} />
    </>
  );
}
