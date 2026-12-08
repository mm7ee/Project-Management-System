// The sidebar menu a person chooses (Settings → Appearance → Sidebar menu): kept with their preferences, cleaned of
// anything that isn't a sidebar item (Settings can never be hidden), and offered only for the items their role has.
import { describe, expect, it } from "vitest";
import { START_KEYS, cleanPrefs } from "../../project-management-system-frontend/src/data/roles.js";
import { cleanHiddenNav, navItemsFor } from "../../project-management-system-frontend/src/data/navPrefs.js";

describe("the sidebar menu a person chooses", () => {
  it("keeps known items once each, and never Settings", () => {
    expect(cleanHiddenNav(["boards", "search", "boards", "settings", "nope", 3, null])).toEqual(["boards", "search"]);
    expect(cleanHiddenNav("boards")).toEqual([]);
    expect(cleanPrefs({ hiddenNav: ["chat", "settings"] }, START_KEYS).hiddenNav).toEqual(["chat"]);
    // Showing everything again leaves nothing stored.
    expect(cleanPrefs({ hiddenNav: [] }, START_KEYS)).not.toHaveProperty("hiddenNav");
  });

  it("offers only the items the person's menu has", () => {
    const all = navItemsFor({ simple: false, canReports: true, viewOnly: false }).map((i) => i.key);
    expect(all).toEqual(["dashboard", "projects", "pipeline", "features", "boards", "search", "chat", "service-desk", "pcns", "reports"]);
    // A manager's high-level menu, and a view-only link.
    expect(navItemsFor({ simple: true, canReports: true, viewOnly: false }).map((i) => i.key)).toEqual(["dashboard", "projects", "pipeline", "chat", "pcns", "reports"]);
    expect(navItemsFor({ simple: false, canReports: false, viewOnly: true }).map((i) => i.key)).toEqual(["dashboard", "projects", "pipeline", "features", "boards", "pcns"]);
  });
});
