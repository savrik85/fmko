import type { Metadata } from "next";
import { LandingPage } from "@/components/landing/landing-page";

export const metadata: Metadata = {
  title: "Prales. Tvůj okres. Tvoje liga. Vaše rivalita.",
  description: "Fotbalový manažer z vašeho okresu. Převezmi klub ze skutečné obce a hraj ligu proti sousedním vesnicím. Klidně sám, kamarády přizveš později. Zdarma, v mobilu, pár minut denně.",
  alternates: { canonical: "/" },
};

export default function WelcomePage() {
  return <LandingPage redirectPlayers={false} />;
}
