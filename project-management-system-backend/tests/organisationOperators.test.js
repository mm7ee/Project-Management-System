// Organisations managed from Settings (migration 0038), through the real Worker on PGlite (or the Neon dev branch with
// PMS_DB=dev): only the platform owner's people given "Can manage organisations", with two-step verification on, may
// make and configure organisations; a new organisation gets its profile, starting workspaces from the templates,
// limits and Yamurai settings; the limits hold whatever path adds people or workspaces; and the platform's Yamurai
// settings sit above the organisation's own.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth.js";
import { purgeDueOrganizations } from "../src/platform.js";
import { testBackend, testDatabase, workerClient } from "./helpers/worker.js";

const url = testDatabase();
const tag = Date.now().toString(36);
const SLOW = url === "pglite" ? 120_000 : 900_000;
const PASSWORD = "Operators-Test-Pass-47!";

describe("managing organisations from Settings", () => {
  /** @type {Awaited<ReturnType<typeof testBackend>>} */ let backend;
  /** @type {any} */ let db;
  /** @type {ReturnType<typeof workerClient>} */ let api;
  /** @type {Record<string, string>} */ const cookie = {};
  const as = (/** @type {string} */ who, /** @type {string} */ path, /** @type {{ method?: string; body?: unknown }} */ o = {}) => api.call(path, { ...o, cookie: cookie[who] });
  const id = (/** @type {string} */ p) => `${p}-${tag}`;
  // In the owner organisation: boss (an Organisation Administrator), op (may manage organisations), pat (neither).
  // In another organisation: eve, its administrator.
  const other = { id: `zzop${tag}`, code: `zz-op-${tag}` };
  let owner = "";
  /** @type {string[]} */ const made = [];
  const newCode = `zz-new-${tag}`;

  beforeAll(async () => {
    backend = await testBackend(url);
    db = backend.sql;
    const [legacy] = await db`SELECT organization_id, first_workspace_id FROM tenancy_legacy`;
    owner = legacy.organization_id;
    const now = new Date().toISOString();
    const hash = await hashPassword(PASSWORD);
    await db.begin(async (/** @type {any} */ tx) => {
      for (const [p, admin] of /** @type {[string, number][]} */ ([["boss", 1], ["op", 0], ["pat", 0]])) {
        await tx`INSERT INTO accounts (id, username, name, role, password_hash, organization_id, org_admin) VALUES (${id(p)}, ${id(p)}, ${p}, 'manager', ${hash}, ${owner}, ${admin})`;
        await tx`INSERT INTO workspace_members (organization_id, workspace_id, user_id, role, joined_at) VALUES (${owner}, ${legacy.first_workspace_id}, ${id(p)}, 'manager', ${now})`;
      }
      await tx`INSERT INTO organizations (id, name, code, status, created_at, updated_at) VALUES (${other.id}, ${`Org ${other.code}`}, ${other.code}, 'active', ${now}, ${now})`;
      await tx`SELECT tenancy_seed_organization(${other.id}, ${owner})`;
      await tx`INSERT INTO workspaces (id, organization_id, name, key, created_at, updated_at) VALUES (${`${other.id}-ws`}, ${other.id}, 'Projects', 'PRJ', ${now}, ${now})`;
      await tx`INSERT INTO accounts (id, username, name, role, password_hash, organization_id, org_admin) VALUES (${id("eve")}, ${id("eve")}, 'eve', 'admin', ${hash}, ${other.id}, 1)`;
      await tx`INSERT INTO workspace_members (organization_id, workspace_id, user_id, role, joined_at) VALUES (${other.id}, ${`${other.id}-ws`}, ${id("eve")}, 'admin', ${now})`;
    });
    api = workerClient(backend);
    for (const p of ["boss", "op", "pat", "eve"]) cookie[p] = await api.signIn(id(p), PASSWORD);
  }, SLOW);

  afterAll(async () => {
    if (!db) return;
    for (const o of [other.id, ...made]) await db`UPDATE organizations SET status = 'archived', delete_after = '2000-01-01T00:00:00.000Z' WHERE id = ${o}`;
    await purgeDueOrganizations(backend.root);
    await db`DELETE FROM accounts WHERE id = ${id("boss")} OR id = ${id("op")} OR id = ${id("pat")}`;
    await backend.close();
  }, SLOW);

  it("only the owner organisation's administrators give 'Can manage organisations', and only to its people", async () => {
    // Another organisation's administrator: as if it didn't exist.
    expect((await as("eve", `/api/org/people/${id("eve")}`, { method: "PATCH", body: { platformOperator: true } })).status).toBe(404);
    // The database refuses it outside the owner organisation, whoever writes it.
    await expect(db`UPDATE accounts SET platform_operator = 1 WHERE id = ${id("eve")}`).rejects.toThrow(/platform owner/);
    const r = await as("boss", `/api/org/people/${id("op")}`, { method: "PATCH", body: { platformOperator: true } });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    const people = (await as("boss", "/api/org")).data.people;
    expect(people.find((/** @type {any} */ p) => p.id === id("op")).platformOperator).toBe(true);
    expect(people.find((/** @type {any} */ p) => p.id === id("pat")).platformOperator).toBeUndefined();
    expect((await as("op", "/api/me/workspaces")).data.platformOperator).toBe(true);
  }, SLOW);

  it("nobody else reaches it, and it needs two-step verification", async () => {
    expect((await as("pat", "/api/operator/organizations")).status).toBe(404);
    expect((await as("eve", "/api/operator/organizations")).status).toBe(404);
    const noMfa = await as("op", "/api/operator/organizations");
    expect(noMfa.status).toBe(403);
    expect(noMfa.data.code).toBe("operator_mfa_required");
    await db`UPDATE accounts SET mfa_secret = 'sealed-for-the-test' WHERE id = ${id("op")}`;
    const list = await as("op", "/api/operator/organizations");
    expect(list.status, JSON.stringify(list.data)).toBe(200);
    expect(list.data.organizations.find((/** @type {any} */ o) => o.id === owner).platformOwner).toBe(true);
  }, SLOW);

  it("makes an organisation with its profile, starting workspaces, limits and Yamurai, and logs it", async () => {
    const options = (await as("op", "/api/operator/organizations/options")).data;
    expect(options.templates.map((/** @type {any} */ t) => t.id)).toEqual(expect.arrayContaining(["software", "hr"]));
    const model = options.models[0].id;
    // More starting workspaces than its limit is refused.
    expect((await as("op", "/api/operator/organizations", { method: "POST", body: { name: "Too big", code: `${newCode}-x`, admin: { username: "ada", name: "Ada" }, workspaces: ["software", "hr"], limits: { maxWorkspaces: 1 } } })).status).toBe(400);
    const r = await as("op", "/api/operator/organizations", {
      method: "POST",
      body: {
        name: `New Org ${tag}`,
        code: newCode,
        admin: { username: "ada", name: "Ada Admin", email: "ada@example.test" },
        profile: { timeZone: "Africa/Johannesburg", workDays: [1, 2, 3, 4], workStart: "07:30", workEnd: "16:00", contactEmail: "hello@example.test" },
        workspaces: ["software", "hr"],
        limits: { maxPeople: 2, maxWorkspaces: 2 },
        navi: { enabled: true, models: [model] },
      },
    });
    expect(r.status, JSON.stringify(r.data)).toBe(201);
    const orgId = r.data.organization.id;
    made.push(orgId);
    const [o] = await db`SELECT time_zone, work_days, work_start, work_end, contact_email, max_people, max_workspaces, navi_enabled, navi_models FROM organizations WHERE id = ${orgId}`;
    expect(o).toMatchObject({ time_zone: "Africa/Johannesburg", work_days: "1,2,3,4", work_start: "07:30", work_end: "16:00", contact_email: "hello@example.test", max_people: 2, max_workspaces: 2, navi_enabled: 1, navi_models: JSON.stringify([model]) });
    const spaces = await db`SELECT w.name, w.key, (SELECT COUNT(*)::int FROM workspace_members m WHERE m.workspace_id = w.id) AS members, (SELECT COUNT(*)::int FROM item_types t WHERE t.workspace_id = w.id) AS types FROM workspaces w WHERE w.organization_id = ${orgId} ORDER BY w.position`;
    expect(spaces.map((/** @type {any} */ w) => [w.name, w.key, w.members])).toEqual([
      ["Software Development", "DEV", 1],
      ["HR", "HR", 1],
    ]);
    expect(spaces.every((/** @type {any} */ w) => w.types >= 5)).toBe(true);
    const [logged] = await db`SELECT admin_id, actor, action FROM platform_activity WHERE target = ${orgId} AND action = 'organization_created'`;
    expect(logged).toMatchObject({ admin_id: `account:${id("op")}`, action: "organization_created" });
    expect(logged.actor).toContain("op");
  }, SLOW);

  it("holds the limits whatever adds people or workspaces, and the platform's Yamurai settings sit above the organisation's", async () => {
    const [{ id: orgId }] = await db`SELECT id FROM organizations WHERE code = ${newCode}`;
    // ada is one person; one more fits, a third doesn't.
    const hash = await hashPassword(PASSWORD);
    await db`UPDATE accounts SET password_hash = ${hash}, must_change_password = 0 WHERE organization_id = ${orgId}`;
    const [ada] = await db`SELECT id, username FROM accounts WHERE organization_id = ${orgId}`;
    const [ws] = await db`SELECT id FROM workspaces WHERE organization_id = ${orgId} ORDER BY position LIMIT 1`;
    const adaCookie = (await api.call("/api/login", { method: "POST", body: { organization: newCode, username: ada.username, password: PASSWORD } })).cookie;
    const add = (/** @type {string} */ u) => api.call("/api/org/people", { method: "POST", cookie: adaCookie ?? "", body: { username: u, name: u, workspaces: [{ workspaceId: ws.id, role: "manager" }] } });
    const second = await add(`bo-${tag}`.slice(0, 32));
    expect(second.status, JSON.stringify(second.data)).toBe(201);
    const third = await add(`cy-${tag}`.slice(0, 32));
    expect(third.status).toBe(409);
    expect(third.data.code).toBe("organisation_limit");
    // A third active workspace is refused by the database too.
    await expect(db`INSERT INTO workspaces (id, organization_id, name, key, created_at, updated_at) VALUES (${`${orgId}-3`}, ${orgId}, 'Third', 'THREE', 'now', 'now')`).rejects.toThrow(/Organisation limit reached: 2 workspaces/);
    // Raising the limit lets it in.
    expect((await as("op", `/api/operator/organizations/${orgId}`, { method: "PATCH", body: { limits: { maxPeople: 3 } } })).status).toBe(200);
    expect((await add(`cy-${tag}`.slice(0, 32))).status).toBe(201);
    // Yamurai: switched off by the platform, it is off whatever the organisation chose; its own setting is kept.
    expect((await as("op", `/api/operator/organizations/${orgId}`, { method: "PATCH", body: { navi: { enabled: false } } })).status).toBe(200);
    const s = await api.call("/api/assistant/settings", { cookie: adaCookie ?? "" });
    expect(s.status, JSON.stringify(s.data)).toBe(200);
    expect(s.data.platform.enabled).toBe(false);
    expect(s.data.settings.enabled).toBe(true);
    const [changed] = await db`SELECT detail FROM platform_activity WHERE target = ${orgId} AND action = 'organization_settings_changed' ORDER BY id DESC LIMIT 1`;
    expect(JSON.parse(changed.detail).to.navi.enabled).toBe(false);
  }, SLOW);

  it("can't close the platform owner's own organisation from Settings", async () => {
    const r = await as("op", `/api/operator/organizations/${owner}`, { method: "PATCH", body: { status: "suspended" } });
    expect(r.status).toBe(409);
    const [o] = await db`SELECT status FROM organizations WHERE id = ${owner}`;
    expect(o.status).toBe("active");
  }, SLOW);
});
