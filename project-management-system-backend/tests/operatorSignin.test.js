// Platform managers sign in to any organisation (migration 0041), through the real Worker on PGlite (or the Neon dev
// branch with PMS_DB=dev): a person of the platform's owner with "Manages organisations" signs in on another
// organisation's page with their own username, password and two-step verification, as a linked account there that
// has no password of its own; it ends when they stop being a platform manager, and the organisation can turn it off.
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth.js";
import { purgeDueOrganizations } from "../src/platform.js";
import { testBackend, testDatabase, workerClient } from "./helpers/worker.js";

const url = testDatabase();
const tag = Date.now().toString(36);
const SLOW = url === "pglite" ? 120_000 : 900_000;
const PASSWORD = "Operators-Signin-Pass-63!";

/** The 6-digit code an authenticator app shows for a base32 secret (RFC 6238), `offset` steps from now. */
function totp(/** @type {string} */ secret, offset = 0) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of secret.replace(/=+$/, "").toUpperCase()) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + offset));
  const mac = createHmac("sha1", key).update(counter).digest();
  const o = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

describe("platform managers sign in to any organisation", () => {
  /** @type {Awaited<ReturnType<typeof testBackend>>} */ let backend;
  /** @type {any} */ let db;
  /** @type {ReturnType<typeof workerClient>} */ let api;
  const id = (/** @type {string} */ p) => `${p}-${tag}`;
  const other = { id: `zzsi${tag}`, code: `zz-si-${tag}` };
  let owner = "";
  /** @type {string[]} */ let recovery = [];
  /** @type {string} */ let linkedId = "";
  /** @type {string} */ let eveCookie = "";
  const login = (/** @type {string} */ username, organization = other.code, password = PASSWORD) => api.call("/api/login", { method: "POST", body: { organization, username, password } });

  beforeAll(async () => {
    backend = await testBackend(url);
    db = backend.sql;
    const [legacy] = await db`SELECT organization_id, first_workspace_id FROM tenancy_legacy`;
    owner = legacy.organization_id;
    const now = new Date().toISOString();
    const hash = await hashPassword(PASSWORD);
    await db.begin(async (/** @type {any} */ tx) => {
      // In the owner organisation: op (a platform manager) and pat (not one).
      for (const [p, op] of /** @type {[string, number][]} */ ([["op", 1], ["pat", 0]])) {
        await tx`INSERT INTO accounts (id, username, name, role, password_hash, organization_id, platform_operator) VALUES (${id(p)}, ${id(p)}, ${`Name ${p}`}, 'manager', ${hash}, ${owner}, ${op})`;
        await tx`INSERT INTO workspace_members (organization_id, workspace_id, user_id, role, joined_at) VALUES (${owner}, ${legacy.first_workspace_id}, ${id(p)}, 'manager', ${now})`;
      }
      // Another organisation, with two workspaces and its own administrator eve; at its people limit already.
      await tx`INSERT INTO organizations (id, name, code, status, created_at, updated_at, max_people) VALUES (${other.id}, ${`Org ${other.code}`}, ${other.code}, 'active', ${now}, ${now}, 1)`;
      await tx`SELECT tenancy_seed_organization(${other.id}, ${owner})`;
      for (const [w, pos] of /** @type {[string, number][]} */ ([["a", 0], ["b", 1]])) {
        await tx`INSERT INTO workspaces (id, organization_id, name, key, position, created_at, updated_at) VALUES (${`${other.id}-${w}`}, ${other.id}, ${`Space ${w}`}, ${`S${w.toUpperCase()}`}, ${pos}, ${now}, ${now})`;
      }
      await tx`INSERT INTO accounts (id, username, name, role, password_hash, organization_id, org_admin) VALUES (${id("eve")}, ${id("eve")}, 'eve', 'admin', ${hash}, ${other.id}, 1)`;
      await tx`INSERT INTO workspace_members (organization_id, workspace_id, user_id, role, joined_at) VALUES (${other.id}, ${`${other.id}-a`}, ${id("eve")}, 'admin', ${now})`;
    });
    api = workerClient(backend);
    eveCookie = await api.signIn(id("eve"), PASSWORD);
  }, SLOW);

  afterAll(async () => {
    if (!db) return;
    await db`UPDATE organizations SET status = 'archived', delete_after = '2000-01-01T00:00:00.000Z' WHERE id = ${other.id}`;
    await purgeDueOrganizations(backend.root);
    await db`DELETE FROM accounts WHERE id = ${id("op")} OR id = ${id("pat")}`;
    await backend.close();
  }, SLOW);

  it("is refused without two-step verification, and to anyone who isn't a platform manager", async () => {
    // A wrong password, and someone who isn't a platform manager: the usual refusal, nothing more.
    expect((await login(id("op"), other.code, "Wrong-Password-11!")).status).toBe(401);
    expect((await login(id("pat"))).status).toBe(401);
    // The right password but no two-step verification yet: told how to fix it.
    const r = await login(id("op"));
    expect(r.status).toBe(403);
    expect(r.data.code).toBe("operator_mfa_required");
    expect((await db`SELECT COUNT(*)::int AS n FROM accounts WHERE operator_home = ${id("op")}`)[0].n).toBe(0);
  }, SLOW);

  it("signs in with their own password and code, as an Organisation Administrator in every workspace there", async () => {
    // op turns on an authenticator app in their own organisation.
    const home = await api.signIn(id("op"), PASSWORD);
    const setup = await api.call("/api/me/mfa/setup", { method: "POST", cookie: home });
    const enabled = await api.call("/api/me/mfa/enable", { method: "POST", cookie: home, body: { code: totp(setup.data.secret) } });
    expect(enabled.status, JSON.stringify(enabled.data)).toBe(200);
    recovery = enabled.data.recoveryCodes;
    const first = await login(id("op"));
    expect(first.status, JSON.stringify(first.data)).toBe(200);
    expect(first.data.mfa).toBe(true);
    const done = await api.call("/api/login/mfa", { method: "POST", body: { ticket: first.data.ticket, code: totp(setup.data.secret, 1) } });
    expect(done.status, JSON.stringify(done.data)).toBe(200);
    const me = await api.call("/api/me/workspaces", { cookie: /** @type {string} */ (done.cookie) });
    expect(me.status).toBe(200);
    expect(me.data.organization.id).toBe(other.id);
    expect(me.data.orgAdmin).toBe(true);
    // Its linked account: theirs, an administrator in both workspaces, outside the people limit, no usable password.
    const [acc] = await db`SELECT id, username, name, org_admin, organization_id, title FROM accounts WHERE operator_home = ${id("op")}`;
    linkedId = acc.id;
    expect(acc).toMatchObject({ username: id("op"), name: "Name op", org_admin: 1, organization_id: other.id });
    expect(acc.title).toContain("Platform manager");
    const roles = await db`SELECT workspace_id, role FROM workspace_members WHERE user_id = ${acc.id} ORDER BY workspace_id`;
    expect(roles.map((/** @type {any} */ r) => [r.workspace_id, r.role])).toEqual([
      [`${other.id}-a`, "admin"],
      [`${other.id}-b`, "admin"],
    ]);
    // Logged in that organisation's audit log as theirs.
    const [logged] = await db`SELECT detail FROM activity WHERE user_id = ${acc.id} AND action = 'login' ORDER BY id DESC LIMIT 1`;
    expect(JSON.parse(logged.detail)).toMatchObject({ platformManager: "Name op", twoStep: "app" });
    // Its administrators see who it is.
    const people = (await api.call("/api/org", { cookie: eveCookie })).data.people;
    expect(people.find((/** @type {any} */ p) => p.id === acc.id).platformManager).toBe(true);
  }, SLOW);

  it("has no way in of its own: no password sign-in, reset or reset link", async () => {
    expect((await login(id("op"), other.code, "anything-at-all")).status).toBe(401);
    // Even if a password were set on it, it would never be accepted.
    await db`UPDATE accounts SET password_hash = ${await hashPassword(PASSWORD)} WHERE id = ${linkedId}`;
    const direct = await login(id("op"));
    expect(direct.data.mfa, "goes through the home account, not the linked one").toBe(true);
    const reset = await api.call(`/api/org/people/${linkedId}/reset-password`, { method: "POST", cookie: eveCookie });
    expect(reset.status).toBe(400);
    const forgot = await api.call("/api/password/forgot", { method: "POST", body: { organization: other.code, login: id("op") } });
    expect([200, 202]).toContain(forgot.status);
    expect((await db`SELECT COUNT(*)::int AS n FROM password_resets WHERE user_id = ${linkedId}`)[0].n).toBe(0);
  }, SLOW);

  it("ends when they stop being a platform manager, and the organisation can turn it off", async () => {
    const first = await login(id("op"));
    const done = await api.call("/api/login/mfa", { method: "POST", body: { ticket: first.data.ticket, code: recovery[0] } });
    expect(done.status, JSON.stringify(done.data)).toBe(200);
    const cookie = /** @type {string} */ (done.cookie);
    expect((await api.call("/api/me/workspaces", { cookie })).status).toBe(200);
    await db`UPDATE accounts SET platform_operator = 0 WHERE id = ${id("op")}`;
    expect((await api.call("/api/me/workspaces", { cookie })).status).toBe(401);
    expect((await login(id("op"))).status).toBe(401);
    await db`UPDATE accounts SET platform_operator = 1 WHERE id = ${id("op")}`;
    // The organisation's administrators deactivate it: the right password and code are refused, saying why.
    await db`UPDATE accounts SET deactivated_at = ${new Date().toISOString()} WHERE id = ${linkedId}`;
    const again = await login(id("op"));
    const off = await api.call("/api/login/mfa", { method: "POST", body: { ticket: again.data.ticket, code: recovery[1] } });
    expect(off.status).toBe(403);
    expect(off.data.code).toBe("operator_access_off");
    // The database keeps the link to platform managers only.
    await expect(db`UPDATE accounts SET operator_home = ${id("pat")} WHERE id = ${id("eve")}`).rejects.toThrow(/platform manager/);
  }, SLOW);
});
