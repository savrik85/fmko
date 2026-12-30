/**
 * Hlášení mého skauta na profilu hráče. Nejnovější, i když už prošlo: jak je staré, říká datum.
 */

import { SectionLabel } from "@/components/ui";
import { ScoutReportNotes, ScoutReportNumbers } from "./ScoutReportFacts";
import type { ScoutReport } from "./ScoutReportSheet";

export function PlayerScoutReport({ report }: { report: ScoutReport }) {
  const written = new Date(report.createdAt).toLocaleDateString("cs", { day: "numeric", month: "numeric", year: "numeric" });
  return (
    <div className="card p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <SectionLabel>Hlášení skauta</SectionLabel>
        <span className="mb-3 text-sm text-muted">{report.scoutName ? `${report.scoutName}, ${written}` : written}</span>
      </div>
      <div className="grid gap-4 lg:grid-cols-2 lg:items-center">
        <ScoutReportNumbers r={report} />
        <ScoutReportNotes r={report} />
      </div>
    </div>
  );
}
