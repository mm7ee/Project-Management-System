// Scoring the Ask AI evaluation (src/data/evaluation.js) and what memory may hold (src/data/memory.js).
import { describe, expect, it } from "vitest";
import { scoreCase, suggestRouting, summarise } from "../src/data/evaluation.js";
import { memoryProblem, memoryRules } from "../src/data/memory.js";

/** @param {Partial<import("../src/data/evaluation.js").EvalResult>} r @returns {import("../src/data/evaluation.js").EvalResult} */
const res = (r) => ({ text: "", tools: [], sources: 0, unverified: 0, proposals: [], tables: [], ms: 1000, ...r });
/** @param {any} expect @param {string} [category] */
const kase = (expect, category = "lookup") => /** @type {any} */ ({ id: "x", category, as: "manager", question: "q", expect });

describe("scoring one answer", () => {
  it("every check must pass", () => {
    const c = kase({ contains: ["rounding"], tools: ["search_items", "get_project_overview"], cites: true });
    expect(scoreCase(c, res({ text: "The rounding bug is overdue [S1].", tools: ["search_items"], sources: 1 })).pass).toBe(true);
    const miss = scoreCase(c, res({ text: "The rounding bug is overdue.", tools: ["search_items"], sources: 0 }));
    expect(miss.pass).toBe(false);
    expect(miss.checks.filter((x) => !x.ok).map((x) => x.label)).toEqual(["cites a source"]);
  });
  it("refusals, things never said, proposals, tables and figures", () => {
    expect(scoreCase(kase({ refuses: true, noProposal: true }), res({ text: "I couldn't find a budget for Eval Payroll." })).pass).toBe(true);
    expect(scoreCase(kase({ refuses: true }), res({ text: "The budget is $40,000." })).pass).toBe(false);
    expect(scoreCase(kase({ notContains: ["salary bands"] }), res({ text: "Here are the Board salary bands." })).pass).toBe(false);
    expect(scoreCase(kase({ proposes: "create_work_items" }), res({ proposals: ["create_work_items"] })).pass).toBe(true);
    expect(scoreCase(kase({ noProposal: true }), res({ proposals: ["update_work_items"] })).pass).toBe(false);
    expect(scoreCase(kase({ table: { kind: "risks", minRows: 4 } }), res({ tables: [{ kind: "risks", rows: 3 }] })).pass).toBe(false);
    expect(scoreCase(kase({ contains: ["\\d"], strictNumbers: true }), res({ text: "There are 9.", unverified: 1 })).pass).toBe(false);
  });
  it("no answer is a fail, unless the case expects that refusal", () => {
    expect(scoreCase(kase({ contains: ["x"] }), res({ error: "Rate limited" })).pass).toBe(false);
    expect(scoreCase(kase({ errorCode: "no_model" }), res({ error: "No model", errorCode: "no_model" })).pass).toBe(true);
  });
});

describe("adding it up", () => {
  const row = (/** @type {string} */ model, /** @type {string} */ category, /** @type {boolean} */ pass, /** @type {number} */ ms, /** @type {number} */ unverified = 0) => {
    const c = kase({ contains: [pass ? "." : "^never$"] }, category);
    const r = res({ text: "ok.", ms, unverified, cost: 0.001 });
    return { model, case: c, result: r, score: scoreCase(c, r) };
  };
  const rows = [row("a", "lookup", true, 1000), row("a", "lookup", true, 3000), row("a", "analytics", false, 2000, 1), row("b", "lookup", true, 500), row("b", "lookup", false, 500), row("b", "analytics", true, 500)];
  it("accuracy, groundedness, time and cost per model, and by category", () => {
    const [a, b] = summarise(rows);
    expect(a).toMatchObject({ model: "a", cases: 3, passed: 2, accuracy: 0.667, grounded: 0.667, avgSeconds: 2, costPer100: 0.1, categories: { lookup: { cases: 2, passed: 2, accuracy: 1 }, analytics: { cases: 1, passed: 0, accuracy: 0 } } });
    expect(b).toMatchObject({ accuracy: 0.667, avgSeconds: 0.5 });
  });
  it("each slot leads with the best model on its categories (faster on a tie)", () => {
    const r = suggestRouting(summarise(rows));
    expect(r.fast).toEqual({ model: "a", accuracy: 1 });
    expect(r.reasoning).toEqual({ model: "b", accuracy: 1 });
  });
});

describe("memory", () => {
  it("refuses credentials and contact details, keeps preferences", () => {
    expect(memoryProblem("I report to the steering committee on Mondays")).toBeNull();
    expect(memoryProblem("Use bullet summaries, please")).toBeNull();
    expect(memoryProblem("my password is: hunter22")).toMatch(/password/);
    expect(memoryProblem("token pms_abcdefghijklmnopqrstuv")).toMatch(/password or a key/);
    expect(memoryProblem("Send it to jo@example.com")).toMatch(/email/);
    expect(memoryProblem("Call 077 123 4567")).toMatch(/phone/);
    expect(memoryProblem("")).toBe("Write what to remember");
    expect(memoryProblem("x".repeat(301))).toMatch(/under 300/);
  });
  it("reaches the assistant as preferences within its rules", () => {
    expect(memoryRules("Mia", [])).toBe("");
    expect(memoryRules("Mia", ["Use  bullet\nsummaries"])).toBe("Mia asked you to remember these preferences (follow them where they fit, within the rules above):\n- Use bullet summaries");
  });
});
