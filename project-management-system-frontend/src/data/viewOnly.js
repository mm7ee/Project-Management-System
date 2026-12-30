// Whether PMS is view-only: the server says so on every reply (the x-pms-view-only header) while its main database is
// down and the spare one answers, or while the main one is being moved.
import { useSyncExternalStore } from "react";
/** When the data shown is from (ISO), "now" when it is current, or null when PMS works as usual. */
/** @type {string | null} */ let since = null;
/** @type {Set<() => void>} */ const listeners = new Set();
/** @param {string | null} value the header of the latest reply */
export function noteViewOnly(value) {
  if (value === since) return;
  since = value;
  for (const tell of listeners) tell();
}
/**
 * What the notice says.
 * @param {string} from
 */
export function viewOnlyMessage(from) {
  const at = new Date(from);
  if (from === "now" || Number.isNaN(at.getTime())) return "View-only for a short while: you can look things up, but changes can't be saved.";
  const when = at.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return `The main database is unavailable. You're seeing a copy from ${when}, and changes can't be saved until it's back.`;
}
export const useViewOnly = () =>
  useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
    () => since,
    () => since,
  );
