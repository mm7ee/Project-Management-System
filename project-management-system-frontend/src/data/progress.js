/** @import { TemplateDefinition } from './lifecycle' */
// How a project's progress is measured, and where it should be by now. Shared by the Worker (which stores the measured
// figure on the project and rates its health) and the screens (which explain it), so both say the same thing.
//
// Measured, never typed: a project with a lifecycle or work items gets its progress from them.
// - The lifecycle: the stages done count by their weights, the current one half.
// - The work: its stories, tasks and bugs moving through their workflow. Done counts in full, in progress half, to do
//   nothing; won't-do items are left out. When the team estimates (most items have story points), each item counts by
//   its points, else each counts the same.
// - Both: blended by the lifecycle template's own weight (`settings.progress.lifecycleWeight`, 60% by default).
// Only a project with neither is updated by hand, as before.
//
// Where it should be by now follows the due date: the lifecycle's stages are laid out from the start to the due date
// in proportion to their targets, so the expected figure rises as each stage's weight would be earned; the work is
// expected to move evenly over the same time. Without a lifecycle, the expected figure is the share of the time gone.
import { lifecycleProgress, stageIndex } from "./lifecycle";

/** Credit for a work item by its status category: what "moving through its workflow" is worth. */
export const CATEGORY_CREDIT = /** @type {const} */ ({ TODO: 0, IN_PROGRESS: 0.5, DONE: 1 });
/** Items are weighted by story points when at least this share of them has points. */
export const POINTS_SHARE = 0.8;
/** The longest a hold reason may be. */
export const HOLD_REASON_MAX = 500;

/**
 * The work part of progress, from a project's countable items (stories, tasks and bugs that aren't won't-do).
 * @param {{ category: string; points: number | null }[]} items
 * @returns {WorkMeasure | null}  null when there is nothing to count
 */
export function measureWork(items) {
  if (!items.length) return null;
  const pointed = items.filter((i) => i.points != null && i.points > 0);
  const byPoints = pointed.length / items.length >= POINTS_SHARE;
  const mean = pointed.length ? pointed.reduce((a, i) => a + Number(i.points), 0) / pointed.length : 1;
  let total = 0;
  let earned = 0;
  let done = 0;
  let inProgress = 0;
  for (const i of items) {
    const w = byPoints ? (i.points != null && i.points > 0 ? Number(i.points) : mean) : 1;
    const credit = CATEGORY_CREDIT[/** @type {keyof typeof CATEGORY_CREDIT} */ (i.category)] ?? 0;
    total += w;
    earned += w * credit;
    if (i.category === "DONE") done++;
    else if (i.category === "IN_PROGRESS") inProgress++;
  }
  return { share: total ? earned / total : 0, items: items.length, done, inProgress, byPoints };
}

/**
 * The project's measured progress, or null when there's nothing to measure it from (it is then set by hand).
 * @param {{ life: LifeInput | null; work: WorkMeasure | null }} x
 * @returns {Measured | null}
 */
export function measuredProgress({ life, work }) {
  if (life) {
    const stages = lifecycleProgress(life.def, life.stageCode, life.closed, null);
    const value = lifecycleProgress(life.def, life.stageCode, life.closed, work ? work.share : null);
    return { value, source: work ? "lifecycle_work" : "lifecycle", stages, work, lifecycleWeight: work ? life.def.settings.progress.lifecycleWeight : 1 };
  }
  if (work) return { value: Math.round(work.share * 100), source: "work", stages: null, work, lifecycleWeight: 0 };
  return null;
}

/**
 * Where the project's progress should be by now, if it is to finish on its due date; null without a due date (or a
 * start after it).
 * @param {{ life: LifeInput | null; hasWork: boolean; startedAt: string; dueAt?: string | null; now: number }} x
 * @returns {number | null}
 */
export function plannedProgress({ life, hasWork, startedAt, dueAt, now }) {
  if (!dueAt) return null;
  const start = Date.parse(startedAt);
  const due = Date.parse(dueAt);
  if (!(due > start)) return null;
  const t = Math.min(1, Math.max(0, (now - start) / (due - start)));
  if (!life) return Math.round(t * 100);
  if (life.closed) return 100;
  const lifePart = plannedLifecycle(life.def, t);
  const lw = hasWork ? life.def.settings.progress.lifecycleWeight : 1;
  return Math.round(lifePart * lw + t * 100 * (1 - lw));
}

/**
 * The lifecycle's planned progress at a share `t` of the time from start to due date: the stages laid end to end in
 * proportion to their targets (a stage without one takes the average), each earning its weight evenly as it runs.
 * @param {TemplateDefinition} def
 * @param {number} t  0 … 1
 * @returns {number}  0 … 100
 */
export function plannedLifecycle(def, t) {
  const stages = def.stages;
  if (!stages.length) return Math.round(t * 100);
  const targets = stages.map((s) => (s.targetDays && s.targetDays > 0 ? s.targetDays : null));
  const known = /** @type {number[]} */ (targets.filter((x) => x !== null));
  const avg = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 1;
  const lengths = targets.map((x) => x ?? avg);
  const span = lengths.reduce((a, b) => a + b, 0);
  const totalW = stages.reduce((a, s) => a + s.weight, 0);
  const weight = (/** @type {number} */ i) => (totalW ? stages[i].weight : 1);
  const allW = totalW || stages.length;
  let at = t * span;
  let earned = 0;
  for (let i = 0; i < stages.length; i++) {
    if (at >= lengths[i]) {
      earned += weight(i);
      at -= lengths[i];
    } else {
      earned += weight(i) * (at / lengths[i]);
      break;
    }
  }
  return Math.min(100, (earned / allW) * 100);
}

/**
 * Ahead of or behind where it should be, in points (negative: behind).
 * @param {number} actual
 * @param {number | null} expected
 */
export const paceOf = (actual, expected) => (expected === null ? null : Math.round(actual - expected));

/**
 * The words for the measured figure, as the update form and the project page show them.
 * @param {Measured} m
 * @returns {string}
 */
export function describeProgress(m) {
  const work = m.work
    ? `${m.work.done} of ${m.work.items} work ${m.work.items === 1 ? "item" : "items"} done${m.work.inProgress ? `, ${m.work.inProgress} in progress` : ""}${m.work.byPoints ? " (by story points)" : ""}`
    : null;
  if (m.source === "lifecycle_work") return `Stages ${m.stages}% and work ${Math.round(/** @type {WorkMeasure} */ (m.work).share * 100)}% (${work}), weighted ${Math.round(m.lifecycleWeight * 100)} : ${Math.round((1 - m.lifecycleWeight) * 100)}`;
  if (m.source === "lifecycle") return `From the lifecycle stages (no work items yet)`;
  return /** @type {string} */ (work);
}

/**
 * The lifecycle position a measurement needs, from a project's lifecycle row and its template.
 * @param {TemplateDefinition} def
 * @param {string} stageCode
 * @param {boolean} closed
 * @returns {LifeInput | null}  null for a stage the template doesn't have
 */
export function lifeInput(def, stageCode, closed) {
  return stageIndex(def, stageCode) < 0 && !closed ? null : { def, stageCode, closed };
}

/**
 * A reason to put a project on hold: required, trimmed, at most HOLD_REASON_MAX characters.
 * @param {unknown} raw
 * @returns {string | null}  the problem, or null when it's fine
 */
export function holdReasonProblem(raw) {
  const v = typeof raw === "string" ? raw.trim() : "";
  if (v.length < 3) return "Say why the project is on hold";
  if (v.length > HOLD_REASON_MAX) return `Keep the reason under ${HOLD_REASON_MAX} characters`;
  return null;
}

/**
 * @typedef {Object} WorkMeasure
 * @property {number} share       0 … 1, the work earned through the workflow
 * @property {number} items
 * @property {number} done
 * @property {number} inProgress
 * @property {boolean} byPoints   weighted by story points
 */
/**
 * @typedef {Object} LifeInput
 * @property {TemplateDefinition} def
 * @property {string} stageCode
 * @property {boolean} closed
 */
/**
 * @typedef {Object} Measured
 * @property {number} value                 0 … 100
 * @property {"lifecycle_work" | "lifecycle" | "work"} source
 * @property {number | null} stages        the lifecycle part, 0 … 100
 * @property {WorkMeasure | null} work
 * @property {number} lifecycleWeight      the lifecycle's share of the blend (1: lifecycle only, 0: work only)
 */
