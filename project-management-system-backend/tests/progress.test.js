// Measured progress and On hold (src/progress.js, src/data/progress.js), through the real Worker on PGlite (or the Neon
// dev branch with PMS_DB=dev): progress follows the lifecycle and the work items as they move through their workflow and
// can't be typed over; a project with neither is still set by hand; the plan to the due date gives "expected by now";
// a hold needs a reason, tells the team, pauses the health rating and is undone by resuming.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth.js";
import { purgeDueOrganizations } from "../src/platform.js";
import { refreshProgress } from "../src/progress.js";
import { testBackend, testDatabase, workerClient } from "./helpers/worker.js";

const url = testDatabase();
const tag = Date.now().toString(36);
const SLOW = url === "pglite" ? 120_000 : 900_000;
const PASSWORD = "Progress-Test-Pass-47!";
const DAY = 86_400_000;

/** Two stages (60 and 40), progress blended half and half with the work. */
const TWO = {
  settings: { selfSignoff: false, advanceBy: ["lead", "manager", "admin"], sendBackBy: ["lead", "manager", "admin"], skipApprovedBy: ["manager", "admin"], signoffReminderDays: 2, overdueEscalateTo: ["manager"], progress: { lifecycleWeight: 0.5 }, onClose: { status: "LIVE" } },
  phases: [{ code: "A", name: "Build" }, { code: "B", name: "Close" }],
  stages: [
    { code: "BUILD", name: "Dev Work", phase: "A", type: "work", responsible: ["lead"], targetDays: 30, weight: 60, exit: [{ kind: "checklist", key: "built", label: "Built" }], transitions: { sendBackTo: [], canSkip: false }, deliverables: [], signoff: null, testing: null, deployment: null, automation: { onEnter: [], onExit: [], onOverdue: [] }, checklistAsWorkItems: false },
    { code: "CLOSE", name: "Close Project", phase: "B", type: "closure", responsible: ["lead"], targetDays: 10, weight: 40, exit: [{ kind: "checklist", key: "handover", label: "Handed over" }], transitions: { sendBackTo: [], canSkip: false }, deliverables: [], signoff: null, testing: null, deployment: null, automation: { onEnter: [], onExit: [], onOverdue: [] }, checklistAsWorkItems: false },
  ],
};

describe("measured progress and On hold", () => {
  /** @type {Awaited<ReturnType<typeof testBackend>>} */ let backend;
  /** @type {any} */ let db;
  /** @type {ReturnType<typeof workerClient>} */ let api;
  const org = { id: `zzpg${tag}`, code: `zz-pg-${tag}` };
  const ws = `${org.id}-ws`;
  const people = { ada: { orgAdmin: 1, role: "admin" }, mia: { orgAdmin: 0, role: "manager" }, tom: { orgAdmin: 0, role: "developer" } };
  const id = (/** @type {string} */ p) => `${p}-${tag}`;
  /** @type {Record<string, string>} */ const cookie = {};
  const as = (/** @type {string} */ who, /** @type {string} */ path, /** @type {{ method?: string; body?: unknown }} */ o = {}) => api.call(path, { ...o, cookie: cookie[who] });
  const stored = async (/** @type {string} */ sid) => JSON.parse((await db`SELECT data FROM systems WHERE id = ${sid}`)[0].data);
  let manualId = "";
  let measuredId = "";
  /** @type {string[]} */ const keys = [];
  const move = async (/** @type {string} */ key, /** @type {string[]} */ path) => {
    for (const to of path) {
      const r = await as("ada", `/api/items/${key}/transitions`, { method: "POST", body: { to } });
      expect(r.status, JSON.stringify(r.data)).toBe(200);
    }
  };

  beforeAll(async () => {
    backend = await testBackend(url);
    db = backend.sql;
    const [{ organization_id: source }] = await db`SELECT organization_id FROM tenancy_legacy`;
    const now = new Date().toISOString();
    const hash = await hashPassword(PASSWORD);
    await db.begin(async (/** @type {any} */ tx) => {
      await tx`INSERT INTO organizations (id, name, code, status, created_at, updated_at) VALUES (${org.id}, ${`Org ${org.code}`}, ${org.code}, 'active', ${now}, ${now})`;
      await tx`SELECT tenancy_seed_organization(${org.id}, ${source})`;
      await tx`INSERT INTO workspaces (id, organization_id, name, key, created_at, updated_at) VALUES (${ws}, ${org.id}, 'Projects', 'PRJ', ${now}, ${now})`;
      for (const [p, d] of Object.entries(people)) {
        await tx`INSERT INTO accounts (id, username, name, role, password_hash, organization_id, org_admin, email)
                 VALUES (${id(p)}, ${id(p)}, ${p}, ${d.role}, ${hash}, ${org.id}, ${d.orgAdmin}, ${`${p}-${tag}@example.test`})`;
        await tx`INSERT INTO workspace_members (organization_id, workspace_id, user_id, role, joined_at) VALUES (${org.id}, ${ws}, ${id(p)}, ${d.role}, ${now})`;
      }
    });
    api = workerClient(backend);
    for (const p of Object.keys(people)) cookie[p] = await api.signIn(id(p), PASSWORD);
    const started = new Date(Date.now() - 20 * DAY).toISOString().slice(0, 10);
    const due = new Date(Date.now() + 20 * DAY).toISOString().slice(0, 10);

    // Before any lifecycle exists: a project with nothing to measure.
    const m = await as("ada", "/api/systems", { method: "POST", body: { name: `Manual ${tag}`, startedAt: started, dueAt: due, key: "MAN", status: "WIP" } });
    expect(m.status, JSON.stringify(m.data)).toBe(201);
    manualId = m.data.id;

    // Then a default lifecycle, so the next project starts on it, led by Mia with Tom developing.
    const t = await as("ada", "/api/lifecycle/templates", { method: "POST", body: { name: "Two", definition: TWO } });
    expect(t.status, JSON.stringify(t.data)).toBe(201);
    expect((await as("ada", `/api/lifecycle/templates/${t.data.template.id}/publish`, { method: "POST", body: { default: true } })).status).toBe(200);
    const p = await as("ada", "/api/systems", { method: "POST", body: { name: `Measured ${tag}`, startedAt: started, dueAt: due, key: "MSR", lead: id("mia"), status: "WIP" } });
    expect(p.status, JSON.stringify(p.data)).toBe(201);
    measuredId = p.data.id;
    expect((await as("ada", `/api/systems/${measuredId}`, { method: "PATCH", body: { developers: [id("tom")] } })).status).toBeLessThan(300);
    for (let i = 0; i < 4; i++) {
      const r = await as("ada", "/api/items", { method: "POST", body: { systemId: measuredId, type: "TASK", summary: `Task ${i}`, priority: "MEDIUM" } });
      expect(r.status, JSON.stringify(r.data)).toBe(201);
      keys.push(r.data.key);
    }
  }, SLOW);

  afterAll(async () => {
    if (!db) return;
    await db`UPDATE organizations SET status = 'archived', delete_after = '2000-01-01T00:00:00.000Z' WHERE id = ${org.id}`;
    await purgeDueOrganizations(backend.root);
    await backend.close();
  }, SLOW);

  it("a project with no lifecycle or work items is still set by hand", async () => {
    const r = await as("ada", `/api/systems/${manualId}/progress`);
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data.measured).toBeNull();
    // Without a lifecycle, the plan is the share of the time gone: 20 of 40 days.
    expect(r.data.expected).toBeGreaterThanOrEqual(48);
    expect(r.data.expected).toBeLessThanOrEqual(52);
    expect((await as("ada", `/api/systems/${manualId}`, { method: "PATCH", body: { progress: 40 } })).status).toBe(200);
    expect((await stored(manualId)).progress).toBe(40);
  }, SLOW);

  it("follows the lifecycle and the work as it moves through the workflow, and can't be typed over", async () => {
    // Four tasks to do in Dev Work (half of its 60 of 100): stages 30%, work 0%, blended half and half.
    let r = await as("ada", `/api/systems/${measuredId}/progress`);
    expect(r.data.measured).toMatchObject({ source: "lifecycle_work", stages: 30, value: 15 });
    // One done, one in progress: work (1 + 0.5) / 4 = 37.5%, so 30 × 0.5 + 37.5 × 0.5 = 33.75.
    await move(keys[0], ["IN_PROGRESS", "IN_REVIEW", "DONE"]);
    await move(keys[1], ["IN_PROGRESS"]);
    const s = await stored(measuredId);
    expect(s.progress).toBe(34);
    expect(s.progressSource).toBe("lifecycle_work");
    expect(s.progressAt).toBeTruthy();
    r = await as("ada", `/api/systems/${measuredId}/progress`);
    expect(r.data.measured.work).toMatchObject({ items: 4, done: 1, inProgress: 1, byPoints: false });
    // The plan: halfway to the due date sits at 20 of the 40 target days, two thirds through Dev Work.
    expect(r.data.expected).toBeGreaterThan(25);
    expect(r.data.expected).toBeLessThan(50);
    const typed = await as("ada", `/api/systems/${measuredId}`, { method: "PATCH", body: { progress: 90 } });
    expect(typed.status).toBe(400);
    expect(typed.data.code).toBe("progress_measured");
    expect((await stored(measuredId)).progress).toBe(34);
  }, SLOW);

  it("story points weight the work when the team estimates", async () => {
    // Points on every item: the done one is 8, the rest 1 each → (8 + 0.5) / 11 of the work.
    await db`UPDATE work_items SET story_points = CASE WHEN number = 1 THEN 8 ELSE 1 END WHERE system_id = ${measuredId}`;
    expect(await refreshProgress(backend.root, new Date().toISOString(), [measuredId])).toBe(1);
    const r = await as("ada", `/api/systems/${measuredId}/progress`);
    expect(r.data.measured.work.byPoints).toBe(true);
    expect(r.data.measured.value).toBe(Math.round(30 * 0.5 + ((8 + 0.5) / 11) * 100 * 0.5));
  }, SLOW);

  it("the overview shows the plan and the pace beside the measured figure", async () => {
    const o = await as("ada", `/api/systems/${measuredId}/overview`);
    expect(o.status, JSON.stringify(o.data)).toBe(200);
    const k = o.data.kpis.progress;
    expect(k.source).toBe("lifecycle_work");
    expect(typeof k.expected).toBe("number");
    expect(k.pace).toBe(k.value - k.expected);
    expect(k.detail).toContain("of 4 work items done");
  }, SLOW);

  it("On hold needs a reason, tells the team, stops the health rating, and resuming brings it back", async () => {
    const none = await as("tom", `/api/systems/${measuredId}`, { method: "PATCH", body: { hold: { reason: " " } } });
    expect(none.status).toBe(400);
    const held = await as("tom", `/api/systems/${measuredId}`, { method: "PATCH", body: { hold: { reason: "Waiting for the client's sign-off" } } });
    expect(held.status, JSON.stringify(held.data)).toBe(200);
    const s = await stored(measuredId);
    expect(s.hold).toMatchObject({ reason: "Waiting for the client's sign-off", by: "tom" });
    expect(s.status).toBe("WIP"); // its own status stays underneath
    // The lead hears of it (a project alert, src/projectAlerts.js); whoever did it doesn't.
    const told = await db`SELECT user_id, title, body FROM notifications WHERE title = ${`On hold: Measured ${tag}`}`;
    expect(told.map((/** @type {any} */ n) => n.user_id)).toEqual([id("mia")]);
    expect(told[0].body).toContain("Waiting for the client's sign-off");
    // Not rated while it's paused, with the reason.
    const o = await as("ada", `/api/systems/${measuredId}/overview`);
    expect(o.data.health.rag).toBe("NONE");
    expect(o.data.health.reasons[0]).toContain("On hold since");
    // Resuming clears it and is in the history.
    expect((await as("tom", `/api/systems/${measuredId}`, { method: "PATCH", body: { hold: null } })).status).toBe(200);
    expect((await stored(measuredId)).hold).toBeUndefined();
    const log = await db`SELECT detail FROM activity WHERE action = 'system_progress' AND target = ${measuredId} ORDER BY id`;
    const details = log.map((/** @type {any} */ r) => (typeof r.detail === "string" ? JSON.parse(r.detail) : r.detail));
    expect(details.some((/** @type {any} */ d) => d.hold === "Waiting for the client's sign-off")).toBe(true);
    expect(details.some((/** @type {any} */ d) => d.resumed === 0)).toBe(true);
  }, SLOW);
});
