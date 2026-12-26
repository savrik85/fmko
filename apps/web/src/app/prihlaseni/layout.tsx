import type { Metadata } from "next";
import { publicPageMetadata } from "@/lib/seo";

// Stránka přihlášení je klientská, popis pro vyhledávače proto nese layout.
export const metadata: Metadata = publicPageMetadata({
  title: "Přihlášení | Prales, fotbalový manažer",
  description: "Přihlas se ke svému klubu ve fotbalovém manažeru Prales. Ještě žádný nemáš? Založíš si ho zdarma během pár minut.",
  path: "/prihlaseni",
});

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
