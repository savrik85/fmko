import type { Metadata } from "next";
import { publicPageMetadata } from "@/lib/seo";

// Stránka registrace je klientská, popis pro vyhledávače a náhled odkazu proto nese layout.
// Odkazy s okresem (?okres=…) jsou pro vyhledávač pořád jedna stránka, proto canonical bez parametrů.
export const metadata: Metadata = publicPageMetadata({
  title: "Registrace zdarma | Prales, fotbalový manažer",
  description: "Založ si klub ve svém okrese a veď ho v okresní lize proti kamarádům. Zdarma, v prohlížeči na mobilu i na počítači.",
  path: "/registrace",
});

export default function RegisterLayout({ children }: { children: React.ReactNode }) {
  return children;
}
