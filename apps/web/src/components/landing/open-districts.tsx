import type { RegistrationDistrict } from "@okresni-masina/shared";
import { Button } from "@/components/ui";
import { managersCount } from "@/components/landing/district/district-text";
import { startLabel } from "@/lib/district-start";

/** Okresy s volným místem jako tlačítka: kolik lidí tam hraje a kdy se začíná. */
export function OpenDistricts({ districts, onPick }: { districts: RegistrationDistrict[]; onPick: (name: string) => void }) {
  return (
    <span className="flex flex-wrap gap-2 mt-3">
      {districts.map((d) => (
        <Button key={d.name} type="button" variant="secondary" size="sm" className="max-w-full whitespace-normal text-left" onClick={() => onPick(d.name)}>
          {[d.name, d.managers ? managersCount(d.managers) : null, startLabel(d.start)].filter(Boolean).join(" · ")}
        </Button>
      ))}
    </span>
  );
}
