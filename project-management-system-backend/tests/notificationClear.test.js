// Clearing notifications (migration 0042): one, or all of them, from the panel. Cleared ones leave the list and the
// unread count, stay in the table (their dedupe key still stops a repeat), and nobody can clear someone else's.
// Through the real Worker on PGlite, with the demo organisation's people.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEMO_CODE, buildDemo } from "../scripts/demo-org.mjs";
import { devVar, testBackend, testDatabase, workerClient } from "./helpers/worker.js";

const url = testDatabase();
const SLOW = url === "pglite" ? 180_000 : 1_200_000;

describe.runIf(url === "pglite")("clearing notifications", () => {
  /** @type {Awaited<ReturnType<typeof testBackend>>} */ let backend;
  /** @type {ReturnType<typeof workerClient>} */ let api;
  /** @type {Awaited<ReturnType<typeof buildDemo>>} */ let demo;
  const signIn = async (/** @type {string} */ username) => {
    const r = await api.call("/api/login", { method: "POST", body: { organization: DEMO_CODE, username, password: demo.password } });
    if (r.status !== 200) throw new Error(JSON.stringify(r.data));
    return /** @type {string} */ (r.cookie);
  };
  const idOf = (/** @type {string} */ username) => `${demo.orgId}-${username.replace(/\W/g, "-")}`;
  /** Three notifications for a person, one already read. @param {string} username */
  const give = async (username) => {
    const now = Date.now();
    for (const [i, read] of [[1, false], [2, false], [3, true]]) {
      const at = new Date(now - Number(i) * 60_000).toISOString();
      await backend.sql`INSERT INTO notifications (organization_id, workspace_id, id, user_id, kind, title, body, dedupe, created_at, read_at)
        VALUES (${demo.orgId}, ${demo.workspaces.Development}, ${`${username}-n${i}`}, ${idOf(username)}, 'assigned', ${`Note ${i}`}, '', ${`test:${username}:${i}`}, ${at}, ${read ? at : null})`;
    }
  };
  const feed = async (/** @type {string} */ cookie) => (await api.call("/api/notifications", { cookie })).data;

  beforeAll(async () => {
    backend = await testBackend(url);
    demo = await buildDemo({ root: backend.root, sql: backend.sql, env: { MFA_KEY: devVar("MFA_KEY") ?? "test-only-key" } });
    api = workerClient(backend);
    await give("demo.admin");
    await give("demo.dev1");
  }, SLOW);
  afterAll(async () => {
    await backend?.close();
  });

  it("clears one: it leaves the list and the unread count, and stays in the table", async () => {
    const admin = await signIn("demo.admin");
    const before = await feed(admin);
    expect(before.items.map((/** @type {any} */ n) => n.title)).toEqual(expect.arrayContaining(["Note 1", "Note 2", "Note 3"]));
    const r = await api.call("/api/notifications/clear", { method: "POST", cookie: admin, body: { id: "demo.admin-n1" } });
    expect(r.data).toEqual({ ok: true, cleared: 1 });
    const after = await feed(admin);
    expect(after.items.some((/** @type {any} */ n) => n.id === "demo.admin-n1")).toBe(false);
    expect(after.unread).toBe(before.unread - 1);
    const [row] = await backend.sql`SELECT cleared_at, read_at, dedupe FROM notifications WHERE id = 'demo.admin-n1'`;
    expect(row.cleared_at).toBeTruthy();
    expect(row.read_at).toBeTruthy();
    expect(row.dedupe).toBe("test:demo.admin:1");
  }, SLOW);

  it("can't clear someone else's", async () => {
    const admin = await signIn("demo.admin");
    const r = await api.call("/api/notifications/clear", { method: "POST", cookie: admin, body: { id: "demo.dev1-n1" } });
    expect(r.data.cleared).toBe(0);
    const dev = await signIn("demo.dev1");
    expect((await feed(dev)).items.some((/** @type {any} */ n) => n.id === "demo.dev1-n1")).toBe(true);
  }, SLOW);

  it("clears all of one's own, and only one's own", async () => {
    const admin = await signIn("demo.admin");
    await api.call("/api/notifications/clear", { method: "POST", cookie: admin, body: {} });
    const after = await feed(admin);
    expect(after.items).toEqual([]);
    expect(after.unread).toBe(0);
    const dev = await signIn("demo.dev1");
    expect((await feed(dev)).items.filter((/** @type {any} */ n) => n.title.startsWith("Note "))).toHaveLength(3);
  }, SLOW);
});
