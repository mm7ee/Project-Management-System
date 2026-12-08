// A report's letterhead on paper (Print / Save as PDF): the organisation's logo and name, the report's title, and
// when it was printed. Hidden on screen. useBranding() follows the organisation's branding as it arrives, so the
// logo is there even when the report drew first.
import { useSyncExternalStore } from "react";
import { currentBranding, subscribeBranding } from "../brandTheme";
import { organisationName } from "../data/tenant";
import OrgMark from "./OrgMark";

/** The open organisation's branding, kept up to date. */
export function useBranding() {
  return useSyncExternalStore(subscribeBranding, currentBranding);
}

/** @param {{ title: string; subtitle?: string }} p */
export default function PrintLetterhead({ title, subtitle }) {
  const b = useBranding();
  const printed = new Date().toLocaleString("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
  return (
    <header className="bi-print-head print-only print-letterhead">
      <div className="bi-print-brand">
        {b && <OrgMark branding={b} surface="light" size="md" />}
        <span>{b?.name ?? organisationName()}</span>
      </div>
      <div className="bi-print-title">
        <h1>{title}</h1>
        <p>{subtitle ? `${subtitle} · ` : ""}Printed {printed}</p>
      </div>
    </header>
  );
}
