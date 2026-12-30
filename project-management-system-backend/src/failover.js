// The spare database. A copy of the main one, made on a schedule by scripts/standby.mjs, that takes over while the
// main database doesn't answer (an outage, or its plan's quota used up). On the spare PMS is view-only: people sign
// in and look things up, and anything that would change data is refused, because the next copy replaces everything
// on the spare and an edit made there would be lost.
//
// Nothing here runs until a spare is configured (the HYPERDRIVE_STANDBY binding).
import { HttpError } from "./http";

/** How long the main database counts as working before a request checks again. */
const UP_FOR_MS = 15_000;
/** On the spare: how often the main database is tried again, after a reply rather than before it. */
const RETRY_AFTER_MS = 30_000;
/** On the spare, but nobody has asked for this long: check before replying, as the main one may well be back. */
const STALE_AFTER_MS = 120_000;
const MAIN_WAIT_MS = 4_000;
/** Longer: the spare may be asleep, and waking takes a moment. */
const SPARE_WAIT_MS = 10_000;

/**
 * What this copy of the Worker last saw. Plain values only: Workers refuses a promise or a connection made in one
 * request and used in another.
 * @type {{ up: boolean; at: number; copiedAt: string | null }}
 */
let seen = { up: true, at: 0, copiedAt: null };
/**
 * @template T
 * @param {Promise<T>} work
 * @param {number} ms
 * @returns {Promise<T>}
 */
function within(work, ms) {
  /** @type {any} */ let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`No answer from the database in ${ms} ms`)), ms);
  });
  return /** @type {Promise<T>} */ (Promise.race([work, late])).finally(() => clearTimeout(timer));
}

/**
 * Whether a database answers. now() matters: Hyperdrive never caches a query with it, so the answer really comes
 * from the database.
 * @param {TenantDatabase} db
 */
async function answers(db) {
  try {
    await within(db.prepare("SELECT now() AS at").first(), MAIN_WAIT_MS);
    return true;
  } catch (e) {
    console.error("The main database didn't answer", e);
    return false;
  }
}

/**
 * When the spare was last copied; null when it can't be used (no answer, or never copied).
 * @param {TenantDatabase} spare
 * @returns {Promise<string | null>}
 */
async function lastCopy(spare) {
  try {
    const row = /** @type {{ copied_at: string } | null} */ (await within(spare.prepare("SELECT copied_at FROM pms_standby.copies ORDER BY id DESC LIMIT 1").first(), SPARE_WAIT_MS));
    return row?.copied_at ?? null;
  } catch (e) {
    console.error("The spare database can't be used", e);
    return null;
  }
}

/**
 * @param {TenantDatabase} main
 * @param {TenantDatabase} spare
 */
async function look(main, spare) {
  // A second try before leaving the main database: one dropped connection isn't an outage.
  const up = (await answers(main)) || (seen.up && (await answers(main)));
  seen = { up, at: Date.now(), copiedAt: up ? null : await lastCopy(spare) };
}

const unavailable = () => new HttpError(503, "PMS is temporarily unavailable. Try again in a few minutes.", "database_down");

/**
 * The database for this request.
 * @param {TenantDatabase} main
 * @param {TenantDatabase | null} spare
 * @param {ExecutionContext} ctx
 * @param {boolean} [now=false] check the main database now, whatever was last seen
 * @returns {Promise<{ root: TenantDatabase; copiedAt: string | null }>} copiedAt: set when `root` is the spare
 */
export async function chooseDatabase(main, spare, ctx, now = false) {
  if (!spare) return { root: main, copiedAt: null };
  const age = Date.now() - seen.at;
  if (now || age > (seen.up ? UP_FOR_MS : STALE_AFTER_MS) || (!seen.up && !seen.copiedAt)) await look(main, spare);
  else if (!seen.up && age > RETRY_AFTER_MS) {
    seen = { ...seen, at: Date.now() }; // so only one request does it
    ctx.waitUntil(look(main, spare));
  }
  if (seen.up) return { root: main, copiedAt: null };
  if (!seen.copiedAt) throw unavailable();
  return { root: spare, copiedAt: seen.copiedAt };
}

/** Sent other than by GET, but changing nothing that has to last: signing in and out, switching workspace, and searches. */
const ALLOWED = new Set(["/api/login", "/api/login/mfa", "/api/login/passkey/options", "/api/login/passkey", "/api/logout", "/api/me/workspace", "/api/search", "/api/ask/pql"]);
/**
 * Refuses anything that would change data while PMS is view-only.
 * @param {string} method
 * @param {string} path
 */
export function refuseChanges(method, path) {
  if (method === "GET" || method === "HEAD" || ALLOWED.has(path)) return;
  throw new HttpError(503, "PMS is view-only at the moment, so this wasn't saved. Try again when the notice at the bottom of the page has gone.", "database_view_only");
}

/**
 * Tells the page it is view-only, and from when the data is ("now" when it is the main database's own).
 * @param {Response} res
 * @param {string} since
 */
export function markViewOnly(res, since) {
  const out = new Response(res.body, res);
  out.headers.set("x-pms-view-only", since);
  return out;
}
