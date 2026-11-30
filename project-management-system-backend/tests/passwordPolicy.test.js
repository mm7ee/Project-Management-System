// The organisation's password and sign-in policy, through the real Worker on PGlite (or the Neon dev branch with
// PMS_DB=dev): only Organisation Administrators change it; a change of password follows it (length, kinds of
// character, reuse); an expired password must be replaced at the next sign-in; the session lasts as long as the
// organisation says; and two-step verification isn't required until an administrator chooses roles for it.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth.js";
import { purgeDueOrganizations } from "../src/platform.js";
import { testBackend, testDatabase, workerClient } from "./helpers/worker.js";

const url = testDatabase();
const tag = Date.now().toString(36);
const SLOW = url === "pglite" ? 120_000 : 900_000;
const PASSWORD = "Policy-Test-Pass-47!";
const DAY = 86_400_000;

describe("the organisation's password and sign-in policy", () => {
  /** @type {Awaited<ReturnType<typeof testBackend>>} */ let backend;
  /** @type {any} */ let db;
  /** @type {ReturnType<typeof workerClient>} */ let api;
  const org = { id: `zzpw${tag}`, code: `zz-pw-${tag}` };
  const ws = `${org.id}-ws`;
  const people = { ada: { orgAdmin: 1, role: "admin" }, mia: { orgAdmin: 0, role: "admin" }, tom: { orgAdmin: 0, role: "developer" } };
  const id = (/** @type {string} */ p) => `${p}-${tag}`;
  /** @type {Record<string, string>} */ const cookie = {};
  const as = (/** @type {string} */ who, /** @type {string} */ path, /** @type {{ method?: string; body?: unknown }} */ o = {}) => api.call(path, { ...o, cookie: cookie[who] });
  const signIn = (/** @type {string} */ p, /** @type {string} */ pw) => api.call("/api/login", { method: "POST", body: { organization: org.code, username: id(p), password: pw } });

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
        await tx`INSERT INTO accounts (id, username, name, role, password_hash, organization_id, org_admin, email, password_changed_at)
                 VALUES (${id(p)}, ${id(p)}, ${p}, ${d.role}, ${hash}, ${org.id}, ${d.orgAdmin}, ${`${p}-${tag}@example.test`}, ${now})`;
        await tx`INSERT INTO workspace_members (organization_id, workspace_id, user_id, role, joined_at) VALUES (${org.id}, ${ws}, ${id(p)}, ${d.role}, ${now})`;
      }
    });
    api = workerClient(backend);
    for (const p of Object.keys(people)) cookie[p] = await api.signIn(id(p), PASSWORD);
  }, SLOW);

  afterAll(async () => {
    if (!db) return;
    await db`UPDATE organizations SET status = 'archived', delete_after = '2000-01-01T00:00:00.000Z' WHERE id = ${org.id}`;
    await purgeDueOrganizations(backend.root);
    await backend.close();
  }, SLOW);

  it("starts with the usual rules, no expiry, and two-step required of nobody", async () => {
    const d = (await as("tom", "/api/data")).data;
    expect(d.passwordPolicy).toMatchObject({ minLength: 12, history: 5, expiryDays: 0 });
    expect(d.passwordExpiry).toBeNull();
    expect(d.mfaPolicy.roles).toEqual([]);
  }, SLOW);

  it("only Organisation Administrators change it, and the change is cleaned and audited", async () => {
    expect((await as("mia", "/api/settings/password", { method: "PUT", body: { minLength: 20 } })).status).toBe(403);
    const r = await as("ada", "/api/settings/password", { method: "PUT", body: { minLength: 16, mixedCase: true, symbol: false, history: 2, expiryDays: 10, warnDays: 7 } });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data).toMatchObject({ minLength: 16, mixedCase: true, symbol: false, history: 2, expiryDays: 30, warnDays: 7 });
    const [entry] = await db`SELECT detail FROM activity WHERE action = 'password_policy_updated' AND user_id = ${id("ada")}`;
    expect(JSON.parse(entry.detail).to.minLength).toBe(16);
  }, SLOW);

  it("a new password follows it: length, kinds of character, and the last two can't be reused", async () => {
    const change = (/** @type {string} */ next, /** @type {string} */ current) => as("tom", "/api/me/password", { method: "POST", body: { current, next } });
    expect((await change("Short1aA", PASSWORD)).data.error).toContain("at least 16 characters");
    expect((await change("all lower case and long 1", PASSWORD)).data.error).toContain("upper and lower case");
    expect((await change(PASSWORD.replace("47", "4700000"), PASSWORD)).status).toBe(200); // no symbol needed now, but allowed
    const second = "Second Long Passphrase 9";
    expect((await change(second, PASSWORD.replace("47", "4700000"))).status).toBe(200);
    // history 2: the current and the one before can't be used again; the one before that can.
    expect((await change(PASSWORD.replace("47", "4700000"), second)).data.code).toBe("password_reused");
    expect((await change(PASSWORD, second)).status).toBe(200);
    const [{ password_changed_at: at }] = await db`SELECT password_changed_at FROM accounts WHERE id = ${id("tom")}`;
    expect(Date.now() - Date.parse(at)).toBeLessThan(60_000);
  }, SLOW);

  it("an expired password must be replaced at the next sign-in; the app warns before", async () => {
    // Chosen 25 days ago, expiring every 30, warned 7 before: a reminder now.
    await db`UPDATE accounts SET password_changed_at = ${new Date(Date.now() - 25 * DAY).toISOString()} WHERE id = ${id("mia")}`;
    const soon = (await as("mia", "/api/data")).data.passwordExpiry;
    expect(soon).toMatchObject({ soon: true, expired: false, daysLeft: 5 });
    // Chosen 31 days ago: signing in leads only to choosing a new one.
    await db`UPDATE accounts SET password_changed_at = ${new Date(Date.now() - 31 * DAY).toISOString()} WHERE id = ${id("mia")}`;
    const s = await signIn("mia", PASSWORD);
    expect(s.status).toBe(200);
    const blocked = await api.call("/api/data", { cookie: /** @type {string} */ (s.cookie) });
    expect(blocked.status).toBe(403);
    expect(blocked.data.code).toBe("password_change_required");
    expect(blocked.data.error).toContain("expired");
    expect(blocked.data.policy).toMatchObject({ minLength: 16, expiryDays: 30 });
    const fresh = "Brand New Passphrase 2026";
    expect((await api.call("/api/me/password", { method: "POST", cookie: /** @type {string} */ (s.cookie), body: { next: fresh } })).status).toBe(200);
    expect((await api.call("/api/data", { cookie: /** @type {string} */ (s.cookie) })).status).toBe(200);
  }, SLOW);

  it("a sign-in lasts as many days as the organisation says", async () => {
    expect((await as("ada", "/api/settings/signin", { method: "PUT", body: { attempts: 5, lockMinutes: 15, ipAttempts: 20, sessionDays: 2 } })).status).toBe(200);
    const s = await signIn("ada", PASSWORD);
    expect(s.headers.get("set-cookie")).toMatch(/Max-Age=172800\b/);
    const [{ expires_at: exp }] = await db`SELECT expires_at FROM sessions WHERE user_id = ${id("ada")} ORDER BY expires_at ASC LIMIT 1`; // the new one: the others last 7 days
    expect(Math.round((Number(exp) - Date.now()) / DAY)).toBe(2);
  }, SLOW);

  it("the reset link page gets the organisation's rules to show", async () => {
    const token = "reset-token-" + tag;
    const { tokenHash } = await import("../src/auth.js");
    await db`INSERT INTO password_resets (organization_id, id, created_at, login, user_id, outcome, token_hash, expires_at)
             VALUES (${org.id}, ${`rs${tag}`}, ${Date.now()}, ${id("tom")}, ${id("tom")}, 'sent', ${await tokenHash(token)}, ${Date.now() + 600_000})`;
    const r = await api.call("/api/password/reset/check", { method: "POST", body: { token } });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data.policy).toMatchObject({ minLength: 16, mixedCase: true });
  }, SLOW);
});
