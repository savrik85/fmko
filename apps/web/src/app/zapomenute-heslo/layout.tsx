import type { Metadata } from "next";

// Do vyhledávače nepatří: druhá stránka se otevírá jen z odkazu v e-mailu.
export const metadata: Metadata = {
  title: "Zapomenuté heslo | Prales, fotbalový manažer",
  robots: { index: false, follow: true },
};

export default function ForgottenPasswordLayout({ children }: { children: React.ReactNode }) {
  return children;
}
