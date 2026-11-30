// Measured progress and On hold, the shared rules (src/data/progress.js, projectHealth.js, project.js).
/** @import { System } from '../src/data/systems' */
/** @import { TemplateDefinition } from '../src/data/lifecycle' */
import { describe, expect, it } from "vitest";
import { describeProgress, holdReasonProblem, measureWork, measuredProgress, paceOf, plannedLifecycle, plannedProgress } from "../src/data/progress";
import { needsAttention, ragOf } from "../src/data/projectHealth";
import { DEFAULT_LIMITS, stalledDays } from "../src/data/project";

const DAY = 86_400_000;
const NOW = Date.parse("2026-11-25T10:00:00Z");
const ago = (/** @type {number} */ d) => new Date(NOW - d * DAY).toISOString();
/** @returns {System} */
const sys = (/** @type {Partial<System>} */ over = {}) => ({ id: "p1", name: "Payroll", short: "PR", description: "", url: "", status: "WIP", owner: "Systems", engagement: 0, progress: 30, startedAt: ago(40), dueAt: ago(-40), updatedAt: ago(1), ...over });
const none = { openBlockers: 0, oldestBlockerAt: null, openItems: 0, overdueItems: 0 };
/** Two stages: Build (target 30, weight 60) then Close (target 10, weight 40); work weighs half. */
const def = /** @type {TemplateDefinition} */ (/** @type {unknown} */ ({
  settings: { progress: { lifecycleWeight: 0.5 } },
  phases: [],
  stages: [
    { code: "BUILD", weight: 60, targetDays: 30 },
    { code: "CLOSE", weight: 40, targetDays: 10 },
  ],
}));
const item = (/** @type {string} */ category, /** @type {number | null} */ points = null) => ({ category, points });

describe("the work part", () => {
  it("credits each item by where it is in its workflow: done in full, in progress half", () => {
    const w = /** @type {NonNullable<ReturnType<typeof measureWork>>} */ (measureWork([item("DONE"), item("IN_PROGRESS"), item("TODO"), item("TODO")]));
    expect(w.share).toBe(0.375);
    expect(w).toMatchObject({ items: 4, done: 1, inProgress: 1, byPoints: false });
    expect(measureWork([])).toBeNull();
  });
  it("weights by story points when most items have them, the rest at the average", () => {
    // 4 of 5 have points (80%): the unpointed one counts as the average (2).
    const w = /** @type {NonNullable<ReturnType<typeof measureWork>>} */ (measureWork([item("DONE", 5), item("TODO", 1), item("TODO", 1), item("TODO", 1), item("DONE")]));
    expect(w.byPoints).toBe(true);
    expect(w.share).toBeCloseTo((5 + 2) / (5 + 1 + 1 + 1 + 2));
    // Fewer than 80% pointed: each item counts the same.
    expect(measureWork([item("DONE", 13), item("TODO"), item("TODO")])?.byPoints).toBe(false);
  });
});

describe("the measured figure", () => {
  it("blends the lifecycle and the work by the template's weight", () => {
    const work = measureWork([item("DONE"), item("TODO")]);
    const m = measuredProgress({ life: { def, stageCode: "BUILD", closed: false }, work });
    // Build is half credited: 30 of 100; work is 50%; half and half → 40.
    expect(m).toMatchObject({ value: 40, stages: 30, source: "lifecycle_work" });
    expect(describeProgress(/** @type {NonNullable<typeof m>} */ (m))).toContain("1 of 2 work items done");
  });
  it("uses the lifecycle alone, the work alone, or nothing (then it's set by hand)", () => {
    expect(measuredProgress({ life: { def, stageCode: "CLOSE", closed: false }, work: null })).toMatchObject({ value: 80, source: "lifecycle" });
    expect(measuredProgress({ life: null, work: measureWork([item("DONE"), item("DONE"), item("TODO"), item("TODO")]) })).toMatchObject({ value: 50, source: "work" });
    expect(measuredProgress({ life: null, work: null })).toBeNull();
    expect(measuredProgress({ life: { def, stageCode: "CLOSE", closed: true }, work: null })?.value).toBe(100);
  });
});

describe("where it should be by now, to finish on the due date", () => {
  it("without a lifecycle: the share of the time gone; nothing without a due date", () => {
    expect(plannedProgress({ life: null, hasWork: true, startedAt: ago(10), dueAt: ago(-30), now: NOW })).toBe(25);
    expect(plannedProgress({ life: null, hasWork: true, startedAt: ago(10), dueAt: null, now: NOW })).toBeNull();
    expect(plannedProgress({ life: null, hasWork: true, startedAt: ago(10), dueAt: ago(20), now: NOW })).toBeNull();
  });
  it("with a lifecycle: the stages laid out to the due date by their targets, earning their weights", () => {
    // 30 + 10 target days over the time to the due date: Build runs the first 75% of it.
    expect(plannedLifecycle(def, 0)).toBe(0);
    expect(plannedLifecycle(def, 0.375)).toBeCloseTo(30); // halfway through Build
    expect(plannedLifecycle(def, 0.75)).toBeCloseTo(60); // Build done
    expect(plannedLifecycle(def, 1)).toBe(100);
    // Halfway in time, with work: lifecycle 40 (Build two thirds done) × 0.5 + time 50 × 0.5 = 45.
    expect(plannedProgress({ life: { def, stageCode: "BUILD", closed: false }, hasWork: true, startedAt: ago(20), dueAt: ago(-20), now: NOW })).toBe(45);
  });
  it("a stage without a target takes the average of the others", () => {
    const d = /** @type {TemplateDefinition} */ (/** @type {unknown} */ ({ ...def, stages: [{ code: "A", weight: 50, targetDays: 10 }, { code: "B", weight: 50, targetDays: null }] }));
    expect(plannedLifecycle(d, 0.5)).toBeCloseTo(50);
  });
  it("pace is the points ahead (+) or behind (−)", () => {
    expect(paceOf(30, 45)).toBe(-15);
    expect(paceOf(50, null)).toBeNull();
  });
});

describe("health against the plan", () => {
  it("behind the plan's figure, not the straight line, when the plan is given", () => {
    // Straight line: 40 of 80 days → 50% expected, 20 points behind (Amber). The plan expects only 35%: 5 behind, fine.
    const s = sys({ progress: 30 });
    expect(ragOf(s, none, NOW, DEFAULT_LIMITS).rag).toBe("AMBER");
    expect(ragOf(s, { ...none, stage: { name: "Build", usedDays: 1, targetDays: null, expected: 35 } }, NOW, DEFAULT_LIMITS).rag).toBe("GREEN");
  });
});

describe("On hold", () => {
  const held = { reason: "Waiting for the client's budget", since: ago(30), by: "Mia" };
  it("isn't rated, says why, and isn't stalled or needing attention", () => {
    const s = sys({ hold: held, updatedAt: ago(60), dueAt: ago(5) });
    const r = ragOf(s, { ...none, openBlockers: 2, oldestBlockerAt: ago(20) }, NOW, DEFAULT_LIMITS);
    expect(r.rag).toBe("NONE");
    expect(r.reasons[0]).toBe(`On hold since ${held.since.slice(0, 10)}: Waiting for the client's budget`);
    expect(stalledDays(s, NOW, DEFAULT_LIMITS)).toBeNull();
    expect(needsAttention(s, true, NOW, DEFAULT_LIMITS)).toBe(false);
  });
  it("needs a reason", () => {
    expect(holdReasonProblem("")).toBe("Say why the project is on hold");
    expect(holdReasonProblem("  ok ")).toBe("Say why the project is on hold");
    expect(holdReasonProblem("  No budget until March ")).toBeNull();
    expect(holdReasonProblem("x".repeat(501))).toContain("500");
  });
});

describe("stalled means nothing moved", () => {
  it("measured progress moving counts as movement, not only a person's update", () => {
    expect(stalledDays(sys({ updatedAt: ago(30) }), NOW, DEFAULT_LIMITS)).toBe(30);
    expect(stalledDays(sys({ updatedAt: ago(30), progressAt: ago(2) }), NOW, DEFAULT_LIMITS)).toBeNull();
  });
});
