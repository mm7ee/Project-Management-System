// The spare database: copying the main one over it (scripts/standby-copy.mjs), and PMS answering from it, view-only,
// while the main one is down (src/failover.js). Two PGlite databases, the main one holding the demo organisation.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEMO_CODE, buildDemo } from "../scripts/demo-org.mjs";
import { copyDatabase, isSpare, latestCopy, markSpare, unmarkSpare } from "../scripts/standby-copy.mjs";
import worker from "../src/index.js";
import { databaseOver } from "../src/pg.js";
import { migratedPglite, pgliteClient, pgliteSql } from "./helpers/pglite.js";
import { workerClient } from "./helpers/worker.js";

const SLOW = 180_000;
const OUT = "Your account or project has exceeded the quota. Upgrade your plan to increase limits.";

describe("the spare database", () => {
  /** @type {any} */ let main;
  /** @type {any} */ let spare;
  /** @type {any} */ let demo;
  /** @type {ReturnType<typeof workerClient>} */ let api;
  let down = false;
  /** Queries the main database still answers before it goes down; -1 for no limit. */
  let left = -1;
  /** How far the clock is moved on (ms): what the Worker last saw goes stale with time. */
  let later = 0;
  const failing = () => {
    if (left === 0) down = true;
    if (left > 0) left--;
    if (down) throw new Error(OUT);
  };

  beforeAll(async () => {
    const [a, b] = await Promise.all([migratedPglite(), migratedPglite()]);
    [main, spare] = [
      { pg: a, sql: pgliteSql(a) },
      { pg: b, sql: pgliteSql(b) },
    ];
    // Every kind of value PMS stores, and some awkward ones.
    for (const { pg } of [main, spare]) await pg.exec("CREATE TABLE zz_kinds (id BIGSERIAL PRIMARY KEY, parent BIGINT REFERENCES zz_kinds (id), b BYTEA, v vector(3), d DOUBLE PRECISION, n NUMERIC, j JSONB, t TEXT, at TIMESTAMPTZ)");
    await a.exec(`INSERT INTO zz_kinds (id, parent, b, v, d, n, j, t, at) VALUES
      (1, 9007199254740993, '\\x00ff27', '[0.1,-2,3.5]', 0.1, 123456789012345678901234567890.123456789, '{"a":[1,null]}', E'it''s "quoted" \\\\ \\n é 🎉 $1 ?', '2026-12-30T01:02:03.456789+02'),
      (9007199254740993, NULL, NULL, NULL, 'NaN', NULL, NULL, '', NULL)`);
    // The roles Supabase's web API uses, allowed everything, as its projects do for new tables.
    await b.exec("CREATE ROLE anon; CREATE ROLE authenticated; GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated");
    demo = await buildDemo({ root: databaseOver(() => pgliteClient(a)), sql: /** @type {any} */ (main.sql), env: { MFA_KEY: "test-only-key" }, log: () => undefined });

    const real = pgliteClient(a);
    const mainRoot = databaseOver(
      () => /** @type {any} */ ({ unsafe: (/** @type {any[]} */ ...x) => (failing(), real.unsafe(...x)), begin: (/** @type {any} */ fn) => (failing(), real.begin(fn)) }),
    );
    api = workerClient({ root: mainRoot });
    const spareClient = pgliteClient(b);
    api.env.PG_STANDBY_ROOT = databaseOver(() => spareClient);
    const now = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => now() + later);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  }, SLOW);
  afterAll(async () => {
    vi.restoreAllMocks();
    await Promise.all([main?.pg.close(), spare?.pg.close()]);
  });
  beforeEach(() => {
    down = false;
    left = -1;
    delete api.env.READ_ONLY;
    later += 180_000; // so the main database is looked at afresh
  });
  const login = () => api.call("/api/login", { method: "POST", body: { organization: DEMO_CODE, username: "demo.admin", password: demo.password } });
  const count = async (/** @type {any} */ db, /** @type {string} */ from) => Number((await db.sql.unsafe(`SELECT count(*)::int AS n FROM ${from}`))[0].n);

  it("with the main database down and no copy yet, says PMS is unavailable", async () => {
    down = true;
    const r = await api.call("/api/me/workspaces");
    expect([r.status, r.data.code]).toEqual([503, "database_down"]);
  });

  it("replaces only a database marked as the spare, and never copies from one", async () => {
    await expect(copyDatabase(main.sql, spare.sql)).rejects.toThrow(/isn't marked as the spare/);
    await markSpare(spare.sql);
    await expect(copyDatabase(spare.sql, main.sql)).rejects.toThrow(/wrong way round/);
  });

  it("copies every table exactly, and closes Supabase's web API", async () => {
    const done = await copyDatabase(main.sql, spare.sql);
    expect(done.rows).toBeGreaterThan(200);
    for (const [t, n] of done.tables) expect([t, await count(spare, `"${t}"`)]).toEqual([t, n]);
    const kinds = "SELECT id::text, parent::text, b, v::text, d, n::text, j::text, t, at::text FROM zz_kinds ORDER BY id";
    expect(await spare.sql.unsafe(kinds)).toEqual(await main.sql.unsafe(kinds));
    expect(await count(spare, "information_schema.role_table_grants WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated')")).toBe(0);
    await spare.pg.exec("CREATE TABLE zz_later (id INT)");
    expect((await spare.sql.unsafe("SELECT has_table_privilege('anon', 'zz_later', 'SELECT') AS y"))[0].y).toBe(false);
    await spare.pg.exec("DROP TABLE zz_later");
  }, SLOW);

  it("copies again over the last copy, leaving keys, triggers and numbering as they were", async () => {
    const shape = async (/** @type {any} */ db) => [
      await db.sql.unsafe("SELECT conrelid::regclass::text AS t, conname, condeferrable, condeferred, convalidated FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2"),
      await db.sql.unsafe("SELECT tgrelid::regclass::text AS t, tgname, tgenabled FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1, 2"),
    ];
    await copyDatabase(main.sql, spare.sql);
    expect(await shape(spare)).toEqual(await shape(main));
    const sequences = "SELECT sequencename, last_value::text FROM pg_sequences WHERE schemaname = 'public' ORDER BY 1";
    expect(await spare.sql.unsafe(sequences)).toEqual(await main.sql.unsafe(sequences));
    // The audit log still can't be changed there.
    await expect(spare.pg.exec("TRUNCATE audit_log")).rejects.toThrow();
  }, SLOW);

  it("keeps the last good copy when a new one can't finish or looks wrong", async () => {
    const before = await latestCopy(spare.sql);
    const people = await count(spare, "accounts");
    const breaking = {
      unsafe: main.sql.unsafe,
      begin: (/** @type {any} */ fn) =>
        main.sql.begin((/** @type {any} */ tx) => {
          let pages = 0;
          return fn({ unsafe: (/** @type {string} */ q, /** @type {any} */ p) => (q.startsWith("FETCH") && ++pages > 20 ? Promise.reject(new Error(OUT)) : tx.unsafe(q, p)) });
        }),
    };
    await expect(copyDatabase(breaking, spare.sql)).rejects.toThrow(/quota/);
    await spare.pg.exec("INSERT INTO schema_migrations VALUES ('9999_extra.sql', '')");
    await expect(copyDatabase(main.sql, spare.sql)).rejects.toThrow(/same migrations/);
    await spare.pg.exec("DELETE FROM schema_migrations WHERE name = '9999_extra.sql'");
    await spare.pg.exec("UPDATE pms_standby.copies SET row_count = row_count * 3");
    await expect(copyDatabase(main.sql, spare.sql)).rejects.toThrow(/--allow-shrink/);
    await spare.pg.exec("UPDATE pms_standby.copies SET row_count = row_count / 3");
    expect(await latestCopy(spare.sql)).toEqual(before);
    expect(await count(spare, "accounts")).toBe(people);
  }, SLOW);

  it("uses the main database while it works", async () => {
    const r = await login();
    expect(r.status).toBe(200);
    expect(r.headers.get("x-pms-view-only")).toBeNull();
  });

  it("when the main database is down: sign-in and reading work, changes are refused, and it says so", async () => {
    down = true;
    const r = await login();
    expect(r.status).toBe(200);
    const cookie = /** @type {string} */ (r.cookie);
    const data = await api.call("/api/data", { cookie });
    expect(data.status).toBe(200);
    expect(data.headers.get("x-pms-view-only")).toBe((await latestCopy(spare.sql))?.copiedAt);
    expect((await api.call("/api/me/workspace", { method: "POST", cookie, body: { workspaceId: demo.workspaces.Marketing } })).status).toBe(200);
    const items = await count(spare, "work_items");
    for (const [method, path] of [["POST", "/api/items"], ["POST", "/api/me/password"], ["DELETE", "/api/me/mfa"], ["POST", "/api/password/forgot"], ["POST", "/api/assistant"], ["POST", "/api/integrations/github/webhook"]]) {
      const w = await api.call(path, { method, cookie, body: {} });
      expect([path, w.status, w.data.code]).toEqual([path, 503, "database_view_only"]);
      expect(w.headers.get("x-pms-view-only")).toBeTruthy();
    }
    expect(await count(spare, "work_items")).toBe(items);
    // Still no reading without signing in.
    expect((await api.call("/api/data")).status).toBe(401);
  }, SLOW);

  it("a read under way when the main database goes down is answered from the spare; a change isn't", async () => {
    const cookie = /** @type {string} */ ((await login()).cookie);
    await copyDatabase(main.sql, spare.sql); // so the spare knows this session
    left = 3;
    const read = await api.call("/api/data", { cookie });
    expect(down).toBe(true);
    expect([read.status, !!read.headers.get("x-pms-view-only")]).toEqual([200, true]);
    down = false;
    later += 180_000;
    left = 3;
    const write = await api.call("/api/items", { method: "POST", cookie, body: {} });
    expect([write.status, write.data.code]).toEqual([503, "database_view_only"]);
    expect(write.data.error).toMatch(/may not have been saved/);
  }, SLOW);

  it("goes back to the main database once it answers, and one failed query isn't an outage", async () => {
    down = true;
    expect((await api.call("/api/data")).headers.get("x-pms-view-only")).toBeTruthy();
    down = false;
    later += 40_000; // due another look, made after this reply
    expect((await api.call("/api/data")).headers.get("x-pms-view-only")).toBeTruthy();
    expect((await api.call("/api/data")).headers.get("x-pms-view-only")).toBeNull();

    later += 20_000;
    const root = api.env.PG_ROOT;
    let failed = false;
    api.env.PG_ROOT = { ...root, prepare: (/** @type {string} */ q) => { if (!failed) { failed = true; throw new Error("dropped"); } return root.prepare(q); } };
    expect((await api.call("/api/data")).headers.get("x-pms-view-only")).toBeNull();
    expect(failed).toBe(true);
    api.env.PG_ROOT = root;
  }, SLOW);

  it("runs no scheduled jobs on the spare, and refuses recovery codes there", async () => {
    down = true;
    const history = await count(spare, "activity");
    await worker.scheduled({ cron: "", scheduledTime: Date.parse("2026-11-16T05:00:00Z") }, api.env, /** @type {any} */ ({ waitUntil() {} }));
    expect(await count(spare, "activity")).toBe(history);
    await spare.pg.exec("INSERT INTO passkeys (id, user_id, name, public_key, alg, sign_count, created_at) SELECT 'zz-key', id, 'k', '', -7, 0, '' FROM accounts WHERE username = 'demo.admin'");
    const { ticket } = (await login()).data;
    const r = await api.call("/api/login/mfa", { method: "POST", body: { ticket, code: "ABCD-EFGH" } });
    expect([r.status, r.data.error]).toEqual([503, expect.stringMatching(/Recovery codes/)]);
  }, SLOW);

  it("READ_ONLY makes the main database view-only, for moving it", async () => {
    api.env.READ_ONLY = "1";
    const { cookie } = await login();
    const c = /** @type {string} */ (cookie);
    expect((await api.call("/api/data", { cookie: c })).headers.get("x-pms-view-only")).toBe("now");
    expect((await api.call("/api/items", { method: "POST", cookie: c, body: {} })).status).toBe(503);
  });

  it("once promoted, nothing can be copied over it", async () => {
    await unmarkSpare(spare.sql);
    expect(await isSpare(spare.sql)).toBe(false);
    await expect(copyDatabase(main.sql, spare.sql)).rejects.toThrow(/isn't marked as the spare/);
  });
});
