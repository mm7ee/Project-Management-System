// Project alerts (migration 0039, src/projectAlerts.js), through the real Worker on PGlite (or the Neon dev branch with
// PMS_DB=dev): a project's lead and team are told when it goes overdue, is put on hold or resumes, on the panel, in the
// project's chat and (by their choice) by email; once, then weekly; never whoever did it; and as each person chose.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth.js";
import { runProjectAlerts } from "../src/projectAlerts.js";
import { purgeDueOrganizations } from "../src/platform.js";
import { devVar, testBackend, testDatabase, workerClient } from "./helpers/worker.js";

const url = testDatabase();
const tag = Date.now().toString(36);
const SLOW = url === "pglite" ? 120_000 : 900_000;
const PASSWORD = "Alerts-Test-Pass-47!";

describe("project alerts", () => {
  /** @type {Awaited<ReturnType<typeof testBackend>>} */ let backend;
  /** @type {any} */ let db;
  /** @type {ReturnType<typeof workerClient>} */ let api;
  const org = `zzpa${tag}`;
  const ws = `${org}-ws`;
  // mo: the administrator who changes things. lee: the project's lead. dan, dee: its developers (dee has overdue alerts off).
  // val: a developer not on it.
  const people = { mo: "admin", lee: "team_lead", dan: "developer", dee: "developer", val: "developer" };
  const id = (/** @type {string} */ p) => `${p}-${tag}`;
  /** @type {Record<string, string>} */ const cookie = {};
  const as = (/** @type {string} */ who, /** @type {string} */ path, /** @type {{ method?: string; body?: unknown }} */ o = {}) => api.call(path, { ...o, cookie: cookie[who] });
  const tenv = () => /** @type {any} */ ({ ROOT: backend.root, DB: backend.root.withScope({ orgId: org, workspaceId: ws }), PUBLIC_URL: "http://localhost", MFA_KEY: devVar("MFA_KEY") ?? "test-only-key" });
  const bell = async (/** @type {string} */ who) => (await db`SELECT title, body, dedupe FROM notifications WHERE user_id = ${id(who)} AND kind = 'project_alert' ORDER BY created_at, title`).map((/** @type {any} */ r) => r.title);
  let project = "";

  beforeAll(async () => {
    backend = await testBackend(url);
    db = backend.sql;
    const [{ organization_id: source }] = await db`SELECT organization_id FROM tenancy_legacy`;
    const now = new Date().toISOString();
    const hash = await hashPassword(PASSWORD);
    await db.begin(async (/** @type {any} */ tx) => {
      await tx`INSERT INTO organizations (id, name, code, status, created_at, updated_at) VALUES (${org}, ${`Org ${tag}`}, ${`zz-pa-${tag}`}, 'active', ${now}, ${now})`;
      await tx`SELECT tenancy_seed_organization(${org}, ${source})`;
      await tx`INSERT INTO workspaces (id, organization_id, name, key, created_at, updated_at) VALUES (${ws}, ${org}, 'Projects', 'PRJ', ${now}, ${now})`;
      for (const [p, role] of Object.entries(people)) {
        const prefs = p === "dee" ? JSON.stringify({ alertOverdue: "off" }) : "{}";
        await tx`INSERT INTO accounts (id, username, name, role, password_hash, organization_id, org_admin, email, prefs)
                 VALUES (${id(p)}, ${id(p)}, ${p}, ${role}, ${hash}, ${org}, 0, ${`${p}-${tag}@example.test`}, ${prefs})`;
        await tx`INSERT INTO workspace_members (organization_id, workspace_id, user_id, role, joined_at) VALUES (${org}, ${ws}, ${id(p)}, ${role}, ${now})`;
      }
    });
    api = workerClient(backend);
    for (const p of Object.keys(people)) cookie[p] = await api.signIn(id(p), PASSWORD);
    // Due a week ago, so it's overdue from the start.
    const due = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
    const r = await as("mo", "/api/systems", { method: "POST", body: { name: `Payroll ${tag}`, startedAt: "2026-09-01", dueAt: due, key: "PAY", lead: id("lee"), status: "WIP" } });
    expect(r.status, JSON.stringify(r.data)).toBe(201);
    project = r.data.id;
    expect((await as("mo", `/api/systems/${project}`, { method: "PATCH", body: { developers: [id("dan"), id("dee")] } })).status).toBe(200);
  }, SLOW);

  afterAll(async () => {
    if (!db) return;
    await db`UPDATE organizations SET status = 'archived', delete_after = '2000-01-01T00:00:00.000Z' WHERE id = ${org}`;
    await purgeDueOrganizations(backend.root);
    await backend.close();
  }, SLOW);

  it("an overdue project: its lead and team are told once, on the panel and in its chat, as each chose", async () => {
    await runProjectAlerts(tenv());
    const title = `Overdue: Payroll ${tag} is past its due date`;
    expect(await bell("lee")).toContain(title);
    expect(await bell("dan")).toContain(title);
    // dee chose Off for overdue projects; val isn't on it.
    expect(await bell("dee")).not.toContain(title);
    expect(await bell("val")).toEqual([]);
    // One line in the project's chat, from PMS, and those told are in the channel.
    const lines = await db`SELECT user_id, kind, body FROM chat_messages WHERE conversation_id = ${`p-${project}`} AND user_id = 'pms'`;
    expect(lines.map((/** @type {any} */ l) => l.body)).toEqual([expect.stringContaining(title)]);
    const members = (await db`SELECT user_id FROM chat_members WHERE conversation_id = ${`p-${project}`}`).map((/** @type {any} */ m) => m.user_id);
    expect(members).toEqual(expect.arrayContaining([id("lee"), id("dan")]));
    // Again within the week: nothing new.
    await runProjectAlerts(tenv());
    expect((await bell("lee")).filter((t) => t === title)).toHaveLength(1);
    // A week on, a reminder.
    await db`UPDATE project_alert_state SET last_sent_at = ${new Date(Date.now() - 8 * 86_400_000).toISOString()} WHERE system_id = ${project} AND kind = 'overdue'`;
    await runProjectAlerts(tenv());
    expect((await bell("lee")).some((t) => t.startsWith(`Still overdue`))).toBe(true);
  }, SLOW);

  it("on hold: told at once (not whoever did it), it isn't called overdue meanwhile, and resuming is told too", async () => {
    const r = await as("mo", `/api/systems/${project}`, { method: "PATCH", body: { hold: { reason: "Waiting for the client's sign-off" } } });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(await bell("lee")).toContain(`On hold: Payroll ${tag}`);
    expect(await bell("dee")).toContain(`On hold: Payroll ${tag}`);
    expect(await bell("mo")).toEqual([]);
    const [{ body }] = await db`SELECT body FROM notifications WHERE user_id = ${id("lee")} AND title = ${`On hold: Payroll ${tag}`}`;
    expect(body).toContain("mo put it on hold");
    expect(body).toContain("Waiting for the client's sign-off");
    // Paused on purpose: no longer overdue, and that's said once.
    const states = (await db`SELECT kind FROM project_alert_state WHERE system_id = ${project}`).map((/** @type {any} */ s) => s.kind);
    expect(states).toEqual(["on_hold"]);
    expect(await bell("lee")).toContain(`Payroll ${tag} is no longer overdue`);
    expect((await as("mo", `/api/systems/${project}`, { method: "PATCH", body: { hold: null } })).status).toBe(200);
    expect(await bell("dan")).toContain(`Payroll ${tag} has resumed`);
  }, SLOW);

  it("a critical project (blocked for over a week): told once, with why; overdue alone isn't called critical", async () => {
    // The overdue project was never called critical: being late (and so "behind pace") is the overdue alert.
    expect((await bell("lee")).some((t) => t.startsWith("Critical:"))).toBe(false);
    const due = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
    const r = await as("mo", "/api/systems", { method: "POST", body: { name: `Intranet ${tag}`, startedAt: new Date().toISOString().slice(0, 10), dueAt: due, key: "INT", lead: id("lee"), status: "WIP" } });
    expect(r.status, JSON.stringify(r.data)).toBe(201);
    await db`INSERT INTO blockers (organization_id, workspace_id, id, system_id, text, raised_by, raised_at)
             VALUES (${org}, ${ws}, ${`b-${tag}`}, ${r.data.id}, 'Waiting for the vendor API', ${id("lee")}, ${new Date(Date.now() - 10 * 86_400_000).toISOString()})`;
    await runProjectAlerts(tenv());
    const [n] = await db`SELECT title, body FROM notifications WHERE user_id = ${id("lee")} AND title = ${`Critical: Intranet ${tag} is off track`}`;
    expect(n.body).toContain("Blocked for 10 days");
    // Resolved: no longer critical, said once.
    await db`UPDATE blockers SET resolved_at = ${new Date().toISOString()}, resolved_by = ${id("lee")} WHERE id = ${`b-${tag}`}`;
    await runProjectAlerts(tenv());
    expect(await bell("lee")).toContain(`Intranet ${tag} is no longer critical`);
  }, SLOW);

  it("people choose for themselves, and administrators choose chat and Teams", async () => {
    const prefs = (await as("dan", "/api/data")).data.prefs;
    expect(prefs.alertCritical).toBe("all");
    expect((await as("dan", "/api/me/prefs", { method: "PUT", body: { ...prefs, alertCritical: "panel" } })).status).toBe(200);
    expect((await as("dan", "/api/data")).data.prefs.alertCritical).toBe("panel");
    // Only administrators change where alerts are posted.
    expect((await as("dan", "/api/settings/project-alerts", { method: "PUT", body: { chat: false } })).status).toBe(403);
  }, SLOW);
});
