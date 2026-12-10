import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Splash } from "../src/loadable";

// The loading screen is drawn twice: in index.html (before any script) and by React (Splash). React's takes over
// without a jump only if both draw the same pieces.
describe("the loading screen", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const react = renderToString(createElement(Splash));
  const pieces = ["sp-bg", "sp-core", "sp-ring", "sp-track", "sp-arc", "sp-mark", "p1", "p2", "p3", "p4", "sp-word", "sp-tag", "sp-bar", "sp-status"];

  it("draws the same pieces before and after the script loads", () => {
    for (const p of pieces) {
      expect(html, p).toContain(`class="${p}`);
      expect(react, p).toMatch(new RegExp(`class="[^"]*\\b${p}\\b`));
    }
  });

  it("is announced once, as loading, and its changing lines are not read out", () => {
    expect(react).toContain('role="status"');
    expect(react).toContain('aria-label="Loading"');
    expect(react).toMatch(/class="sp-status" aria-hidden="true"/);
  });

  it("has its styles in index.html, so the first screen needs no script", () => {
    expect(html).toContain(".sp {");
    expect(html).toContain("prefers-reduced-motion");
  });
});
