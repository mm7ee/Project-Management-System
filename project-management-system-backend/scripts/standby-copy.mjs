// Copies one PMS database over another, all or nothing (used by scripts/standby.mjs and tested in
// tests/standbyCopy.test.js). `from` and `to` are postgres.js clients, or anything with its unsafe() and begin().
//
// Only ordinary owner rights are needed, as neither Neon nor Supabase gives a superuser: foreign keys are checked at
// the end rather than row by row, and the tables' own triggers are off while the rows go in, so rows arrive exactly
// as they were. Before anything is committed every table's row count and checksum must match the source.

const FETCH_BYTES = 4 * 1024 * 1024;
const FETCH_ROWS = 500;
/** Supabase's web-API roles. PMS never uses that API, so they get nothing. */
const API_ROLES = ["anon", "authenticated", "service_role"];

const id = (/** @type {string} */ name) => `"${name.replace(/"/g, '""')}"`;
const text = (/** @type {string} */ value) => `'${value.replace(/'/g, "''")}'`;

/** Whether this database is marked as the spare (its contents may be replaced). */
export async function isSpare(db) {
  const [r] = await db.unsafe("SELECT CASE WHEN to_regclass('pms_standby.copies') IS NULL THEN 0 ELSE 1 END AS n");
  return Number(r.n) === 1;
}
/** Marks a database as the spare: from now on a copy may replace everything in it. */
export const markSpare = (db) =>
  db.begin((tx) =>
    tx.unsafe("CREATE SCHEMA IF NOT EXISTS pms_standby; CREATE TABLE IF NOT EXISTS pms_standby.copies (id BIGSERIAL PRIMARY KEY, copied_at TEXT NOT NULL, row_count BIGINT NOT NULL)"),
  );
/** Takes the mark off, when the spare becomes the main database: no copy can replace it any more. */
export const unmarkSpare = (db) => db.begin((tx) => tx.unsafe("DROP SCHEMA IF EXISTS pms_standby CASCADE"));

/** The latest copy in a spare. */
export async function latestCopy(db) {
  const [r] = await db.unsafe("SELECT copied_at, row_count::text AS row_count FROM pms_standby.copies ORDER BY id DESC LIMIT 1");
  return r ? { copiedAt: r.copied_at, rows: Number(r.row_count) } : null;
}

/** Closes Supabase's web API to every PMS table, now and for tables made later, and makes sure of it. */
async function closeWebApi(tx) {
  const roles = (await tx.unsafe(`SELECT rolname FROM pg_roles WHERE rolname IN (${API_ROLES.map(text).join(", ")})`)).map((r) => r.rolname);
  if (!roles.length) return;
  const all = roles.map(id).join(", ");
  await tx.unsafe(
    ["TABLES", "SEQUENCES", "FUNCTIONS"].map((k) => `REVOKE ALL ON ALL ${k} IN SCHEMA public FROM ${all}; ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON ${k} FROM ${all}`).join("; "),
  );
  const open = await tx.unsafe(
    `SELECT DISTINCT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace CROSS JOIN pg_roles r
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'm', 'p') AND r.rolname IN (${roles.map(text).join(", ")})
       AND has_table_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, DELETE')`,
  );
  if (open.length) throw new Error(`Supabase's web API can still reach ${open.map((r) => r.relname).join(", ")}. Nothing was copied.`);
}

/** Every table with its columns, in a fixed order. */
async function tablesOf(tx) {
  const rows = await tx.unsafe(
    `SELECT c.relname AS t, a.attname AS col FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
     WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> 'schema_migrations'
     ORDER BY c.relname COLLATE "C", a.attname COLLATE "C"`,
  );
  /** @type {Map<string, string[]>} */ const out = new Map();
  for (const r of rows) out.set(r.t, [...(out.get(r.t) ?? []), r.col]);
  return out;
}
const migrationsOf = async (tx) => (await tx.unsafe("SELECT name FROM schema_migrations ORDER BY name")).map((r) => r.name);
const columns = (cols) => cols.map(id).join(", ");
// Rows travel as JSON, which can't tell a JSON null in a JSON column from an empty one. PMS has one such column
// (tenancy's row_data): it holds whole rows and is NOT NULL, so a null there would stop the copy, not change it.
/** A row count and a checksum that doesn't depend on the order of the rows. */
async function checksum(tx, table, cols) {
  const [r] = await tx.unsafe(
    `SELECT count(*)::text AS n, coalesce(sum(('x' || substr(md5(j), 1, 16))::bit(64)::bigint::numeric), 0)::text AS sum, coalesce(max(length(j)), 0)::text AS longest
     FROM (SELECT row_to_json(pms_row)::text AS j FROM (SELECT ${columns(cols)} FROM public.${id(table)}) pms_row) x`,
  );
  return { n: Number(r.n), sum: r.sum, longest: Number(r.longest) };
}
/** The same text for the same value on both sides, and an error instead of rows hidden by row-level security. */
const SESSION = "SET LOCAL TIME ZONE 'UTC'; SET LOCAL row_security = off; SET LOCAL extra_float_digits = 1; SET LOCAL statement_timeout = 0";

/**
 * @param {any} from the main database
 * @param {any} to the spare
 * @param {{ allowShrink?: boolean; now?: () => Date }} [options] allowShrink: copy even when the source has lost over
 *   half its rows since the last copy
 * @returns {Promise<{ copiedAt: string; rows: number; tables: [string, number][] }>}
 */
export async function copyDatabase(from, to, { allowShrink = false, now = () => new Date() } = {}) {
  if (await isSpare(from)) throw new Error("The database to copy from is marked as the spare. Are the two the wrong way round?");
  if (!(await isSpare(to))) throw new Error("The database to copy to isn't marked as the spare, so nothing in it will be replaced. Mark it first (standby.mjs prepare).");
  const before = await latestCopy(to);

  return from.begin(async (src) => {
    // One moment in time, however long the copy takes.
    await src.unsafe(`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY; ${SESSION}`);
    const copiedAt = now().toISOString();
    return to.begin(async (dst) => {
      await dst.unsafe(SESSION);
      const [a, b] = [await migrationsOf(src), await migrationsOf(dst)];
      if (a.join() !== b.join()) throw new Error("The two databases don't have the same migrations. Migrate the spare first (db.mjs migrate).");
      const [tables, theirs] = [await tablesOf(src), await tablesOf(dst)];
      if (JSON.stringify([...tables]) !== JSON.stringify([...theirs])) throw new Error("The two databases don't have the same tables and columns.");

      /** @type {Map<string, Awaited<ReturnType<typeof checksum>>>} */ const expected = new Map();
      for (const [t, cols] of tables) expected.set(t, await checksum(src, t, cols));
      const rows = [...expected.values()].reduce((sum, c) => sum + c.n, 0);
      if (!expected.get("accounts")?.n) throw new Error("The database to copy from has no accounts, so it isn't a working PMS database.");
      if (before && !allowShrink && rows < before.rows / 2) {
        throw new Error(`The database to copy from has ${rows} rows; the last copy had ${before.rows}. If that's right, copy again with --allow-shrink.`);
      }

      await closeWebApi(dst);
      const names = [...tables.keys()].map((t) => `public.${id(t)}`);
      const keys = await dst.unsafe(
        `SELECT c.relname AS t, k.conname AS key FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND k.contype = 'f' AND NOT k.condeferrable`,
      );
      const setKeys = (/** @type {string} */ how) => keys.map((k) => `ALTER TABLE public.${id(k.t)} ALTER CONSTRAINT ${id(k.key)} ${how}`).join("; ") || "SELECT 1";
      await dst.unsafe(names.map((t) => `ALTER TABLE ${t} DISABLE TRIGGER USER`).join("; "));
      await dst.unsafe(`TRUNCATE ${names.join(", ")}`);
      await dst.unsafe(setKeys("DEFERRABLE INITIALLY DEFERRED"));

      for (const [t, cols] of tables) {
        const { n, longest } = /** @type {{ n: number; longest: number }} */ (expected.get(t));
        if (!n) continue;
        const size = Math.max(1, Math.min(FETCH_ROWS, Math.floor(FETCH_BYTES / Math.max(1, longest))));
        await src.unsafe(`DECLARE pms_rows NO SCROLL CURSOR FOR SELECT row_to_json(pms_row)::text AS j FROM (SELECT ${columns(cols)} FROM public.${id(t)}) pms_row`);
        for (;;) {
          const page = await src.unsafe(`FETCH ${size} FROM pms_rows`);
          if (!page.length) break;
          await dst.unsafe(`INSERT INTO public.${id(t)} (${columns(cols)}) SELECT ${columns(cols)} FROM json_populate_recordset(NULL::public.${id(t)}, $1::text::json)`, [`[${page.map((r) => r.j).join(",")}]`]);
        }
        await src.unsafe("CLOSE pms_rows");
      }

      // Every foreign key is checked here, then goes back to how it was.
      await dst.unsafe("SET CONSTRAINTS ALL IMMEDIATE");
      await dst.unsafe(setKeys("NOT DEFERRABLE"));
      await dst.unsafe(names.map((t) => `ALTER TABLE ${t} ENABLE TRIGGER USER`).join("; "));

      for (const { s } of await src.unsafe("SELECT sequencename AS s FROM pg_sequences WHERE schemaname = 'public'")) {
        const [v] = await src.unsafe(`SELECT last_value::text AS v, CASE WHEN is_called THEN 'true' ELSE 'false' END AS called FROM public.${id(s)}`);
        await dst.unsafe(`SELECT setval(${text(`public.${id(s)}`)}, ${v.v}, ${v.called})`);
      }

      for (const [t, cols] of tables) {
        const [want, got] = [expected.get(t), await checksum(dst, t, cols)];
        if (want?.n !== got.n || want?.sum !== got.sum) throw new Error(`"${t}" didn't arrive exactly (${got.n} rows of ${want?.n}). Nothing was changed.`);
      }
      await dst.unsafe(`INSERT INTO pms_standby.copies (copied_at, row_count) VALUES (${text(copiedAt)}, ${rows}); DELETE FROM pms_standby.copies WHERE id <= (SELECT max(id) FROM pms_standby.copies) - 60`);
      return { copiedAt, rows, tables: [...expected].map(([t, c]) => /** @type {[string, number]} */ ([t, c.n])) };
    });
  });
}
