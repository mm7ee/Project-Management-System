// The spare database (src/failover.js says when PMS uses it). Databases are named by their key in .dev.vars, or in the
// environment: PG_MAIN is the live one, PG_STANDBY the spare; PG_SUPABASE is for moving to Supabase.
//
//   node scripts/standby.mjs prepare PG_STANDBY            mark a database as the spare: copies may REPLACE EVERYTHING in it
//   node scripts/standby.mjs copy    PG_MAIN PG_STANDBY    copy the first over the second, all or nothing, and check it
//   node scripts/standby.mjs status  PG_STANDBY            when it was last copied
//   node scripts/standby.mjs promote PG_STANDBY            it is the main database now: no copy may replace it any more
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { copyDatabase, isSpare, latestCopy, markSpare, unmarkSpare } from "./standby-copy.mjs";

const args = process.argv.slice(2);
const [command, ...keys] = args.filter((a) => !a.startsWith("--"));
const option = (/** @type {string} */ name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

/** @type {any[]} */ const open = [];
function connect(/** @type {string | undefined} */ key) {
  if (!key || !/^PG_[A-Z]+$/.test(key)) throw new Error("Name the database by its key, such as PG_MAIN or PG_STANDBY (see the top of this script).");
  let url = process.env[key];
  if (!url) {
    let vars = "";
    try {
      vars = readFileSync(fileURLToPath(new URL("../.dev.vars", import.meta.url)), "utf8");
    } catch {
      // Not there on GitHub Actions, where the environment has the addresses.
    }
    url = vars.split(/\r?\n/).find((l) => l.startsWith(`${key}=`))?.slice(key.length + 1).trim().replace(/^["']|["']$/g, "");
  }
  if (!url) throw new Error(`${key} isn't in .dev.vars or the environment.`);
  let at;
  try {
    at = new URL(url);
  } catch {
    throw new Error(`${key} isn't a database address.`); // never print it: it holds the password
  }
  const sql = postgres(url, { max: 1, ssl: "require", connect_timeout: 30, onnotice: () => undefined });
  open.push(sql);
  return { sql, name: `${decodeURIComponent(at.username)}@${at.hostname}` };
}

const commands = {
  async prepare() {
    const { sql, name } = connect(keys[0]);
    if (await isSpare(sql)) return console.log(`${name} is already marked as the spare.`);
    if (option("replace") !== name) {
      throw new Error(`Copies will replace EVERYTHING in ${keys[0]} (${name}). If that's right, run this again with --replace=${name}`);
    }
    await markSpare(sql);
    console.log(`${name} is now the spare.`);
  },
  async copy() {
    const [from, to] = [connect(keys[0]), connect(keys[1])];
    const done = await copyDatabase(from.sql, to.sql, { allowShrink: args.includes("--allow-shrink") });
    if (!process.env.CI) for (const [t, n] of done.tables) console.log(`  ${String(n).padStart(6)}  ${t}`);
    console.log(`Copied ${done.rows} rows in ${done.tables.length} tables from ${keys[0]} to ${keys[1]}; every checksum matches.`);
  },
  async status() {
    const { sql, name } = connect(keys[0]);
    if (!(await isSpare(sql))) return console.log(`${name} isn't marked as the spare.`);
    const last = await latestCopy(sql);
    console.log(last ? `${name}: last copied ${last.copiedAt}, ${last.rows} rows.` : `${name}: the spare, never copied yet.`);
  },
  async promote() {
    const { sql, name } = connect(keys[0]);
    if (!(await isSpare(sql))) return console.log(`${name} isn't marked as the spare: nothing to do.`);
    if (!(await latestCopy(sql))) throw new Error(`${name} has never been copied to, so it can't be the main database.`);
    await unmarkSpare(sql);
    console.log(`${name} is no longer the spare: no copy can replace it.`);
  },
};

try {
  if (!Object.hasOwn(commands, command ?? "")) throw new Error("Usage: node scripts/standby.mjs prepare|copy|status|promote <key> [<key>]");
  await commands[/** @type {keyof typeof commands} */ (command)]();
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await Promise.all(open.map((s) => s.end({ timeout: 5 })));
}
