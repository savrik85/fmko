import { LandingPage, landingMetadata } from "@/components/landing/fields/landing-page";

export const metadata = landingMetadata;

/** Úvod i pro přihlášené hráče: na rozdíl od `/` je neposílá rovnou do hry. */
export default function WelcomePage() {
  return <LandingPage redirectPlayers={false} />;
}
