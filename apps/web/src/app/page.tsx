import { LandingPage, landingMetadata } from "@/components/landing/fields/landing-page";

export const metadata = landingMetadata;

export default function Home() {
  return <LandingPage redirectPlayers />;
}
