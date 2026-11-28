// Which model answers (src/data/models.js): Auto's choice of slot, each slot's chain of models, and which models a
// person may use (external providers only where the organisation allows them).
import { describe, expect, it } from "vitest";
import { chainFor, routeSlot, usable } from "../src/data/models.js";

/** @param {string} id @param {any[]} strengths @param {number} position @param {Partial<import("../src/data/models.js").ModelEntry>} [x] @returns {import("../src/data/models.js").ModelEntry} */
const m = (id, strengths, position, x = {}) => ({ id, provider: "workers-ai", model: `@cf/${id}`, label: id, strengths, context: null, costIn: null, costOut: null, toolCalling: true, onCloudflare: true, enabled: true, position, ...x });

describe("Auto's choice", () => {
  it("by the question", () => {
    expect(routeSlot({ question: "Which projects are blocked?" })).toEqual({ slot: "fast", reason: "a short lookup" });
    expect(routeSlot({ question: "Why is payroll late and what should we do?" }).slot).toBe("reasoning");
    expect(routeSlot({ question: "Forecast when WCC finishes" }).slot).toBe("reasoning");
    expect(routeSlot({ question: "Summarise the BRS" }).slot).toBe("long");
    expect(routeSlot({ question: "Draft a note to the client about next week" }).slot).toBe("balanced");
    expect(routeSlot({ question: `Which ${"very ".repeat(120)}long question` }).slot).toBe("reasoning");
  });
  it("by the skill and the page", () => {
    expect(routeSlot({ question: "x", skill: { id: "extract_risks" } }).slot).toBe("extraction");
    expect(routeSlot({ question: "x", skill: { id: "traceability" } }).slot).toBe("extraction");
    expect(routeSlot({ question: "x", skill: { id: "compare_versions" } }).slot).toBe("long");
    expect(routeSlot({ question: "x", skill: { id: "gate_check" } }).slot).toBe("reasoning");
    expect(routeSlot({ question: "What changed?", document: true }).slot).toBe("long");
    expect(routeSlot({ question: "Draft a note", section: "docs" }).slot).toBe("long");
  });
});

describe("chains and who may use what", () => {
  const scout = m("scout", ["balanced", "extraction"], 10);
  const flash = m("flash", ["fast"], 20);
  const gemma = m("gemma", ["long", "reasoning"], 30);
  const claude = m("claude", ["reasoning"], 5, { provider: "anthropic", onCloudflare: false });
  it("a slot's own models first (by position), then the balanced ones, then the rest; three at most", () => {
    expect(chainFor("fast", [scout, flash, gemma]).map((x) => x.id)).toEqual(["flash", "scout", "gemma"]);
    expect(chainFor("reasoning", [scout, flash, gemma]).map((x) => x.id)).toEqual(["gemma", "scout", "flash"]);
    expect(chainFor("balanced", [gemma, flash, scout]).map((x) => x.id)).toEqual(["scout", "flash", "gemma"]);
    expect(chainFor("reasoning", [scout, flash, gemma, claude]).map((x) => x.id)).toEqual(["claude", "gemma", "scout"]);
  });
  it("only models that are on and call tools; outside Cloudflare only when allowed", () => {
    expect(usable(claude, { externalAllowed: false })).toBe(false);
    expect(usable(claude, { externalAllowed: true })).toBe(true);
    expect(usable(m("off", ["fast"], 1, { enabled: false }), { externalAllowed: true })).toBe(false);
    expect(usable(m("notools", ["fast"], 1, { toolCalling: false }), { externalAllowed: true })).toBe(false);
  });
});
