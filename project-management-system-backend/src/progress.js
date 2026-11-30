/** @import { LifeInput, Measured, WorkMeasure } from '../../project-management-system-frontend/src/data/progress' */
// Measured progress (src/data/progress.js has the rules): worked out here from each project's lifecycle and work items,
// and stored on the project, so the dashboard, lists, reports and digests read the same figure the project page shows.
// It is refreshed when a work item is created, moved, changed or deleted, when a project changes stage, and every hour
// for the whole workspace (src/index.js scheduled), which also picks up anything changed another way.
//
// The stored figure counts every work item in the project. The project page works the same figure out again from the
// items the viewer may see (src/overview.js), so a restricted item never shows through it.
import { cleanTemplate } from "../../project-management-system-frontend/src/data/lifecycle";
import { lifeInput, measureWork, measuredProgress, plannedProgress } from "../../project-management-system-frontend/src/data/progress";

/** The items progress counts: stories, tasks and bugs, not won't-do. Sub-tasks count through their parent. */
const COUNTED = `w.type IN ('STORY', 'TASK', 'BUG') AND COALESCE(w.resolution, '') <> 'WONT_DO'`;

/**
 * Each project's lifecycle position and countable work items, for the given projects or all in the workspace.
 * @param {D1Database} db  the workspace's handle (or one with an access rule already applied through `access`)
 * @param {string[] | null} systemIds
 * @param {{ sql: string; args: unknown[] }} [access]  a visibility rule on work items `w` (itemAccess), for one viewer
 * @returns {Promise<Map<string, { life: LifeInput | null; work: WorkMeasure | null }>>}
 */
export async function loadInputs(db, systemIds, access) {
  const only = systemIds ? ` AND %s IN (${systemIds.map(() => "?").join(", ")})` : "";
  const ids = systemIds ?? [];
  if (systemIds && !systemIds.length) return new Map();
  const [lives, items] = await Promise.all([
    db.prepare(`SELECT l.system_id, l.stage_code, l.state, t.definition FROM project_lifecycle l JOIN lifecycle_templates t ON t.id = l.template_id WHERE 1 = 1${only.replace("%s", "l.system_id")}`).bind(...ids).all(),
    db
      .prepare(
        `SELECT w.system_id, st.category, w.story_points AS points FROM work_items w JOIN work_statuses st ON st.id = w.status
         WHERE ${COUNTED}${access ? ` AND ${access.sql}` : ""}${only.replace("%s", "w.system_id")}`,
      )
      .bind(...(access?.args ?? []), ...ids)
      .all(),
  ]);
  /** @type {Map<string, ReturnType<typeof cleanTemplate>>} */ const defs = new Map();
  /** @type {Map<string, { life: LifeInput | null; work: WorkMeasure | null }>} */ const out = new Map();
  /** @type {Map<string, { category: string; points: number | null }[]>} */ const bySystem = new Map();
  for (const r of /** @type {{ system_id: string; category: string; points: unknown }[]} */ (items.results)) {
    const list = bySystem.get(r.system_id) ?? [];
    list.push({ category: r.category, points: r.points == null ? null : Number(r.points) });
    bySystem.set(r.system_id, list);
  }
  for (const r of /** @type {{ system_id: string; stage_code: string; state: string; definition: string }[]} */ (lives.results)) {
    if (!defs.has(r.definition)) defs.set(r.definition, cleanTemplate(r.definition));
    out.set(r.system_id, { life: lifeInput(/** @type {ReturnType<typeof cleanTemplate>} */ (defs.get(r.definition)), r.stage_code, r.state === "closed"), work: null });
  }
  for (const [id, list] of bySystem) out.set(id, { life: out.get(id)?.life ?? null, work: measureWork(list) });
  return out;
}

/**
 * Measures the given projects (or every project in the workspace) and stores any figure that changed. A project with
 * neither a lifecycle nor work items keeps the figure people set by hand.
 * @param {D1Database} db  the workspace's handle
 * @param {string} now  ISO time
 * @param {string[] | null} [systemIds]
 * @returns {Promise<number>}  how many projects changed
 */
export async function refreshProgress(db, now, systemIds = null) {
  const inputs = await loadInputs(db, systemIds);
  if (!inputs.size) return 0;
  const ids = [...inputs.keys()];
  const rows = /** @type {{ id: string; data: string }[]} */ ((await db.prepare(`SELECT id, data FROM systems WHERE id IN (${ids.map(() => "?").join(", ")})`).bind(...ids).all()).results);
  const stmts = [];
  for (const r of rows) {
    const m = measuredProgress(/** @type {NonNullable<ReturnType<typeof inputs.get>>} */ (inputs.get(r.id)));
    if (!m) continue;
    const data = JSON.parse(r.data);
    if (data.progress === m.value && data.progressSource === m.source) continue;
    // progressAt: when the measured figure last moved, so a project whose work moves isn't called stalled.
    const next = { ...data, progress: m.value, progressSource: m.source, ...(data.progress !== m.value ? { progressAt: now } : {}) };
    stmts.push(db.prepare("UPDATE systems SET data = ? WHERE id = ?").bind(JSON.stringify(next), r.id));
  }
  if (stmts.length) await db.batch(stmts);
  return stmts.length;
}

/**
 * One project's measured progress and where it should be by now, as the update form explains it.
 * @param {D1Database} db
 * @param {{ id: string; progress: number; startedAt: string; dueAt?: string | null }} sys
 * @param {number} now
 * @param {{ sql: string; args: unknown[] }} [access]
 * @returns {Promise<{ measured: Measured | null; expected: number | null }>}
 */
export async function progressOf(db, sys, now, access) {
  const input = (await loadInputs(db, [sys.id], access)).get(sys.id) ?? { life: null, work: null };
  const measured = measuredProgress(input);
  const expected = plannedProgress({ life: input.life, hasWork: !!input.work, startedAt: sys.startedAt, dueAt: sys.dueAt, now });
  return { measured, expected };
}
