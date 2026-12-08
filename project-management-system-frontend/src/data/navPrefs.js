// Which sidebar items each person shows (Settings → Your account → Sidebar menu). A personal choice kept with their
// preferences (prefs.hiddenNav): hiding a page only takes it off their menu; it still opens from a link, a search or a
// notification, and the page that is open always shows. Settings can't be hidden, so the choice can always be undone.

/** @typedef {"dashboard" | "projects" | "pipeline" | "features" | "boards" | "search" | "chat" | "service-desk" | "pcns" | "reports"} NavKey */

/** Every item that may be hidden, in the sidebar's order. @type {{ key: NavKey; label: string }[]} */
export const NAV_ITEMS = [
  { key: "dashboard", label: "Dashboard" },
  { key: "projects", label: "Projects" },
  { key: "pipeline", label: "Pipeline" },
  { key: "features", label: "Feature requests" },
  { key: "boards", label: "Boards" },
  { key: "search", label: "Search" },
  { key: "chat", label: "Chat" },
  { key: "service-desk", label: "Service desk" },
  { key: "pcns", label: "Concept Notes" },
  { key: "reports", label: "Reports" },
];
const KEYS = new Set(NAV_ITEMS.map((i) => i.key));

/**
 * The items this person's sidebar has at all (their role and how they opened PMS decide), in order.
 * @param {{ simple: boolean; canReports: boolean; viewOnly: boolean }} o  simple: a manager's high-level menu
 * @returns {{ key: NavKey; label: string }[]}
 */
export function navItemsFor({ simple, canReports, viewOnly }) {
  /** @type {Record<NavKey, boolean>} */ const has = {
    dashboard: true,
    projects: true,
    pipeline: true,
    features: !simple,
    boards: !simple,
    search: !viewOnly && !simple,
    chat: !viewOnly,
    "service-desk": !viewOnly && !simple,
    pcns: true,
    reports: canReports,
  };
  return NAV_ITEMS.filter((i) => has[i.key]);
}

/**
 * The stored list, cleaned: known items only, once each.
 * @param {unknown} raw
 * @returns {NavKey[]}
 */
export function cleanHiddenNav(raw) {
  if (!Array.isArray(raw)) return [];
  return /** @type {NavKey[]} */ ([...new Set(raw.filter((k) => typeof k === "string" && KEYS.has(/** @type {NavKey} */ (k))))]);
}
