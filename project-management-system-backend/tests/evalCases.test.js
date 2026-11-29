// The Ask AI evaluation's cases (tests/eval/cases.json) are well formed: about a hundred, in the plan's categories and
// numbers, each with something to check, naming only tools and extraction kinds that exist, and placeholders the
// runner fills.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TOOLS } from "../src/assistant.js";
import { CATEGORIES } from "../../project-management-system-frontend/src/data/evaluation.js";
import { EXTRACTION_KINDS } from "../../project-management-system-frontend/src/data/extraction.js";

const { cases } = JSON.parse(readFileSync(new URL("./eval/cases.json", import.meta.url), "utf8"));
const tools = new Set(TOOLS.map((t) => t.name));

describe("the evaluation cases", () => {
  it("about a hundred, in the plan's categories and numbers, with unique ids", () => {
    expect(cases.length).toBeGreaterThanOrEqual(100);
    expect(new Set(cases.map((/** @type {any} */ c) => c.id)).size).toBe(cases.length);
    for (const [k, n] of Object.entries(CATEGORIES)) expect(cases.filter((/** @type {any} */ c) => c.category === k).length, k).toBe(n);
  });
  it("each says who asks, what, and what must happen", () => {
    for (const c of cases) {
      expect(["admin", "manager", "developer", "viewer", "other"], c.id).toContain(c.as);
      expect(c.question || c.skill, c.id).toBeTruthy();
      expect(Object.keys(c.expect ?? {}).length, c.id).toBeGreaterThan(0);
    }
  });
  it("names only tools and extraction kinds that exist, and patterns that compile", () => {
    for (const c of cases) {
      for (const t of [...(c.expect.tools ?? []), ...(c.expect.notTools ?? []), ...(c.expect.proposes ? [c.expect.proposes] : [])]) expect(tools.has(t), `${c.id}: ${t}`).toBe(true);
      if (c.expect.table) expect(EXTRACTION_KINDS, c.id).toContain(c.expect.table.kind);
      for (const p of [...(c.expect.contains ?? []), ...(c.expect.notContains ?? [])]) expect(() => new RegExp(p, "i"), `${c.id}: ${p}`).not.toThrow();
    }
  });
  it("only the placeholders the runner fills", () => {
    const used = new Set(JSON.stringify(cases).match(/\{[a-zA-Z]+\}/g) ?? []);
    for (const p of used) expect(["{otherProject}", "{otherSecret}"]).toContain(p);
  });
});
