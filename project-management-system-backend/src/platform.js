// Platform Administrators (multi-tenancy, phase (d)): accounts outside every organisation, who create, rename,
// suspend and archive organisations and give each its first administrator. They can't open an organisation's
// data: nothing here reads projects, work items or anything else inside an organisation, and their cookie only
// goes to /api/platform, so it can't reach the rest of the API. Signing in always needs an authenticator app
// (set up at the first sign-in). Everything runs on the owner connection (env.ROOT): these tables are outside
// every tenant, and pulse_app can't read them.
import { brandingFor, saveBranding } from "./branding";
import { applyBlueprint } from "./blueprints";
import { cleanProfile } from "./orgadmin";
import { BRAND } from "../../project-management-system-frontend/src/data/brand";
import { BUILT_IN_TEMPLATES } from "../../project-management-system-frontend/src/data/workspaceTemplates";
import { themeApi } from "./theme";
import { platformModelsApi } from "./models";
import { hashPassword, newToken, newTotpSecret, openSecret, sealSecret, tempPassword, tokenHash, totpUri, verifyPassword, verifyTotp } from "./auth";
import { HttpError, body, json } from "./http";
import { passwordProblem } from "../../project-management-system-frontend/src/data/password";

// The Platform Administrators' cookie. Its old name (pulse_platform) is still read.
const COOKIE = "pms_platform";
const OLD_COOKIE = "pulse_platform";
const SESSION_HOURS = 8;
const TICKET_MINUTES = 10;
const MAX_CODE_TRIES = 5;
const WINDOW_MINUTES = 15;
const ACCOUNT_TRIES = 5;
const ADDRESS_TRIES = 20;
const REFUSED = "Wrong username, password or code.";
const DUMMY_HASH = `pbkdf2$100000$${"00".repeat(16)}$${"00".repeat(32)}`;
const TEMPLATE_ORG = "pulse-template";
const TEMPLATE_WORKSPACE = "pulse-template-ws";
/** Days between a Platform Administrator asking to delete an organisation and it being deleted. */
export const DELETE_AFTER_DAYS = 30;

/**
 * Deletes the archived organisations whose deletion date has passed (the hourly job). Each one goes in its own
 * transaction (tenancy_purge_organization, migration 0017), entirely or not at all; a failure is logged and tried
 * again the next hour.
 * @param {TenantDatabase} root  the owner's handle
 * @returns {Promise<number>}  how many were deleted
 */
export async function purgeDueOrganizations(root) {
  const due = /** @type {{ id: string; name: string; code: string }[]} */ (
    (await root.prepare("SELECT id, name, code FROM organizations WHERE status = 'archived' AND delete_after IS NOT NULL AND delete_after <= ? AND id <> ?").bind(new Date().toISOString(), TEMPLATE_ORG).all()).results
  );
  let n = 0;
  for (const o of due) {
    try {
      const rows = /** @type {{ n: number } | null} */ (await root.prepare("SELECT tenancy_purge_organization(?) AS n").bind(o.id).first());
      await root
        .prepare("INSERT INTO platform_activity (at, admin_id, actor, action, target, detail, ip) VALUES (?, NULL, 'System', 'organization_deleted', ?, ?, NULL)")
        .bind(new Date().toISOString(), o.id, JSON.stringify({ name: o.name, code: o.code, rows: Number(rows?.n ?? 0) }))
        .run();
      n += 1;
    } catch (e) {
      console.error("Deleting an organisation failed", o.id, e);
    }
  }
  return n;
}

/**
 * @param {Request} req
 * @returns {string | null}
 */
function platformToken(req) {
  const all = req.headers.get("cookie") ?? "";
  const m = all.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]{64})`)) ?? all.match(new RegExp(`(?:^|;\\s*)${OLD_COOKIE}=([a-f0-9]{64})`));
  return m ? m[1] : null;
}
/**
 * Only sent to /api/platform, never readable by scripts, never sent from another site.
 * @param {string} token
 * @param {Request} req
 * @param {number} maxAge
 */
const platformCookie = (token, req, maxAge) =>
  `${COOKIE}=${token}; Path=/api/platform; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${new URL(req.url).protocol === "https:" ? "; Secure" : ""}`;
/** @param {Env} env */
function sealKey(env) {
  if (!env.MFA_KEY) throw new HttpError(500, "Two-step verification isn't configured on the server (MFA_KEY is missing)");
  return env.MFA_KEY;
}
/**
 * @param {unknown} v
 * @returns {string}
 */
export function cleanCode(v) {
  const code = String(v ?? "")
    .trim()
    .toLowerCase()
    .slice(0, 32);
  return /^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$/.test(code) ? code : "";
}
/**
 * @param {unknown} v
 * @param {string} field
 * @param {number} max
 * @returns {string}
 */
function text(v, field, max) {
  const s = String(v ?? "").trim();
  if (!s) throw new HttpError(400, `${field} is required`);
  return s.slice(0, max);
}
/**
 * @param {TenantDatabase} db
 * @param {Request} req
 * @param {{ id: string | null; name: string }} who
 * @param {string} action
 * @param {string | null} target
 * @param {Record<string, unknown>} [detail]
 */
async function log(db, req, who, action, target, detail = {}) {
  await db
    .prepare("INSERT INTO platform_activity (at, admin_id, actor, action, target, detail, ip) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(new Date().toISOString(), who.id, who.name.slice(0, 64), action, target, JSON.stringify(detail), req.headers.get("cf-connecting-ip"))
    .run()
    .catch((e) => console.error("platform log failed", e));
}
/**
 * Failed platform sign-ins share login_failures (no organisation; the name is marked "platform:").
 * @param {TenantDatabase} db
 * @param {Request} req
 * @param {string} name
 */
async function tooManyFailures(db, req, name) {
  const since = Date.now() - WINDOW_MINUTES * 60_000;
  const ip = req.headers.get("cf-connecting-ip");
  const [account, address] = await Promise.all([
    /** @type {Promise<{ n: number } | null>} */ (db.prepare("SELECT COUNT(*) AS n FROM login_failures WHERE username = ? AND at > ?").bind(`platform:${name}`, since).first()),
    ip ? /** @type {Promise<{ n: number } | null>} */ (db.prepare("SELECT COUNT(*) AS n FROM login_failures WHERE ip = ? AND at > ? AND reason <> 'org_code'").bind(ip, since).first()) : Promise.resolve({ n: 0 }),
  ]);
  return Number(account?.n ?? 0) >= ACCOUNT_TRIES || Number(address?.n ?? 0) >= ADDRESS_TRIES;
}
/**
 * @param {TenantDatabase} db
 * @param {Request} req
 * @param {string} name
 */
async function recordFailure(db, req, name) {
  await db
    .prepare("INSERT INTO login_failures (id, at, username, user_id, ip, reason) VALUES (?, ?, ?, NULL, ?, 'password')")
    .bind(newToken().slice(0, 16), Date.now(), `platform:${name}`.slice(0, 64), req.headers.get("cf-connecting-ip"))
    .run();
}

/**
 * The /api/platform routes, or null for any other path.
 * @param {Env} env
 * @param {Request} req
 * @param {string} path
 * @returns {Promise<Response | null>}
 */
export async function platformApi(env, req, path) {
  if (!path.startsWith("/api/platform/")) return null;
  const db = env.ROOT;
  const method = req.method;

  // ---------- signing in: password, then the authenticator app (set up the first time) ----------
  if (path === "/api/platform/login" && method === "POST") {
    const b = /** @type {{ username?: unknown; password?: unknown }} */ (await body(req));
    const name = String(b.username ?? "")
      .trim()
      .toLowerCase()
      .slice(0, 64);
    const row = /** @type {{ id: string; name: string; password_hash: string; mfa_secret: string | null } | null} */ (
      await db.prepare("SELECT id, name, password_hash, mfa_secret FROM platform_admins WHERE lower(username) = ?").bind(name).first()
    );
    const ok = await verifyPassword(String(b.password ?? ""), row?.password_hash ?? DUMMY_HASH);
    if ((await tooManyFailures(db, req, name)) || !row || !ok) {
      await recordFailure(db, req, name);
      await log(db, req, { id: row?.id ?? null, name: name || "(blank)" }, "platform_login_failed", null, {});
      throw new HttpError(401, REFUSED);
    }
    const ticket = newToken();
    const pending = row.mfa_secret ? null : newTotpSecret();
    await db.batch([
      db.prepare("DELETE FROM platform_challenges WHERE expires_at < ? OR admin_id = ?").bind(Date.now(), row.id),
      db
        .prepare("INSERT INTO platform_challenges (token_hash, admin_id, pending_secret, expires_at) VALUES (?, ?, ?, ?)")
        .bind(await tokenHash(ticket), row.id, pending ? await sealSecret(pending, sealKey(env)) : null, Date.now() + TICKET_MINUTES * 60_000),
    ]);
    // First sign-in: the app is set up now, with this secret, before anything else is possible.
    return json(pending ? { ticket, setup: { secret: pending, uri: totpUri(pending, `platform:${name}`) } } : { ticket });
  }
  if (path === "/api/platform/login/code" && method === "POST") {
    const b = /** @type {{ ticket?: unknown; code?: unknown }} */ (await body(req));
    const hash = await tokenHash(String(b.ticket ?? ""));
    const ch = /** @type {{ admin_id: string; pending_secret: string | null; attempts: number } | null} */ (
      await db.prepare("SELECT admin_id, pending_secret, attempts FROM platform_challenges WHERE token_hash = ? AND expires_at > ?").bind(hash, Date.now()).first()
    );
    if (!ch) throw new HttpError(401, "That sign-in has expired. Enter your password again.", "mfa_expired");
    const row = /** @type {{ id: string; name: string; username: string; mfa_secret: string | null; mfa_last_step: number } | null} */ (
      await db.prepare("SELECT id, name, username, mfa_secret, mfa_last_step FROM platform_admins WHERE id = ?").bind(ch.admin_id).first()
    );
    if (!row) throw new HttpError(401, "That sign-in has expired. Enter your password again.", "mfa_expired");
    const sealed = ch.pending_secret ?? row.mfa_secret;
    const step = sealed ? await verifyTotp(await openSecret(sealed, sealKey(env)), String(b.code ?? "")) : null;
    if (step === null || step <= Number(row.mfa_last_step)) {
      const tries = ch.attempts + 1;
      await recordFailure(db, req, row.username);
      await log(db, req, row, "platform_login_failed", null, { reason: "wrong code" });
      if (tries >= MAX_CODE_TRIES) {
        await db.prepare("DELETE FROM platform_challenges WHERE token_hash = ?").bind(hash).run();
        throw new HttpError(401, "Too many wrong codes. Enter your password again.", "mfa_expired");
      }
      await db.prepare("UPDATE platform_challenges SET attempts = ? WHERE token_hash = ?").bind(tries, hash).run();
      throw new HttpError(401, REFUSED);
    }
    const token = newToken();
    await db.batch([
      db.prepare("DELETE FROM platform_challenges WHERE token_hash = ?").bind(hash),
      db.prepare("UPDATE platform_admins SET mfa_secret = COALESCE(?, mfa_secret), mfa_last_step = ?, last_login_at = ? WHERE id = ?").bind(ch.pending_secret, step, new Date().toISOString(), row.id),
      db.prepare("INSERT INTO platform_sessions (token_hash, admin_id, expires_at) VALUES (?, ?, ?)").bind(await tokenHash(token), row.id, Date.now() + SESSION_HOURS * 3_600_000),
    ]);
    await log(db, req, row, ch.pending_secret ? "platform_mfa_set_up" : "platform_login", null, {});
    return json({ ok: true }, 200, { "set-cookie": platformCookie(token, req, SESSION_HOURS * 3600) });
  }

  // ---------- everything else needs a platform session ----------
  const token = platformToken(req);
  const me = token
    ? /** @type {{ id: string; name: string; username: string; password_hash: string; must_change_password: number } | null} */ (
        await db
          .prepare("SELECT a.id, a.name, a.username, a.password_hash, a.must_change_password FROM platform_sessions s JOIN platform_admins a ON a.id = s.admin_id WHERE s.token_hash = ? AND s.expires_at > ?")
          .bind(await tokenHash(token), Date.now())
          .first()
      )
    : null;
  if (!me) throw new HttpError(401, "Not signed in", "platform_signin");
  if (path === "/api/platform/logout" && method === "POST") {
    await db.prepare("DELETE FROM platform_sessions WHERE token_hash = ?").bind(await tokenHash(/** @type {string} */ (token))).run();
    await log(db, req, me, "platform_logout", null);
    return json({ ok: true }, 200, { "set-cookie": platformCookie("", req, 0) });
  }
  if (path === "/api/platform/me" && method === "GET") return json({ id: me.id, name: me.name, username: me.username, mustChangePassword: !!me.must_change_password });
  if (path === "/api/platform/me/password" && method === "POST") {
    const b = /** @type {{ current?: unknown; password?: unknown }} */ (await body(req));
    if (!(await verifyPassword(String(b.current ?? ""), me.password_hash))) throw new HttpError(400, "Your current password isn't right");
    const fresh = String(b.password ?? "");
    const problem = passwordProblem(fresh, { username: me.username, name: me.name });
    if (problem) throw new HttpError(400, problem, "password_policy");
    if (await verifyPassword(fresh, me.password_hash)) throw new HttpError(400, "Choose a new password", "password_reused");
    await db.batch([
      db.prepare("UPDATE platform_admins SET password_hash = ?, must_change_password = 0 WHERE id = ?").bind(await hashPassword(fresh), me.id),
      db.prepare("DELETE FROM platform_sessions WHERE admin_id = ? AND token_hash <> ?").bind(me.id, await tokenHash(/** @type {string} */ (token))),
    ]);
    await log(db, req, me, "platform_password_changed", me.id);
    return json({ ok: true });
  }
  if (me.must_change_password) throw new HttpError(403, "Choose your own password first", "password_change_required");
  // Ask AI's model registry (src/models.js).
  const models = await platformModelsApi(db, req, path, method, (action, target, detail) => log(db, req, me, action, target, detail), me.id);
  if (models) return models;

  // ---------- organisations (shared with Settings → Platform) ----------
  const orgs = await organizationsApi({ env, req, path, method, base: "/api/platform", me, log: (action, target, detail) => log(db, req, me, action, target, detail) });
  if (orgs) return orgs;
  throw new HttpError(404, "Not found");
}
/**
 * An organisation's settings as given when it is made or changed: its profile, limits and Yamurai. Each part is optional;
 * what isn't given keeps `before`.
 * @param {Record<string, unknown>} b
 * @param {OrgSettings} before
 * @param {string[]} modelIds  the platform's models
 * @returns {OrgSettings}
 */
function cleanOrgSettings(b, before, modelIds) {
  const p = /** @type {Record<string, unknown>} */ (b.profile ?? {});
  const profile = cleanProfile(p, before.profile);
  const l = /** @type {Record<string, unknown>} */ (b.limits ?? {});
  const limit = /** @param {unknown} v @param {number | null} was @param {number} max @param {string} what */ (v, was, max, what) => {
    if (v === undefined) return was;
    if (v === null || v === "") return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > max) throw new HttpError(400, `The most ${what} is a whole number from 1 to ${max}, or blank for no limit`);
    return n;
  };
  const limits = { maxPeople: limit(l.maxPeople, before.limits.maxPeople, 100000, "people"), maxWorkspaces: limit(l.maxWorkspaces, before.limits.maxWorkspaces, 1000, "workspaces") };
  const n = /** @type {Record<string, unknown>} */ (b.navi ?? {});
  /** @type {string[] | null} */ let models = before.navi.models;
  if (n.models !== undefined) {
    if (n.models === null) models = null;
    else if (!Array.isArray(n.models) || n.models.some((m) => !modelIds.includes(String(m)))) throw new HttpError(400, `Choose ${BRAND.assistantName}'s models from the platform's`);
    else models = [...new Set(n.models.map(String))];
    if (models && !models.length) throw new HttpError(400, `Allow at least one model, or switch ${BRAND.assistantName} off`);
  }
  const navi = { enabled: n.enabled === undefined ? before.navi.enabled : !!n.enabled, models };
  return { profile, limits, navi };
}
/**
 * @typedef {{ profile: import("./orgadmin").OrgProfile; limits: { maxPeople: number | null; maxWorkspaces: number | null }; navi: { enabled: boolean; models: string[] | null } }} OrgSettings
 */
/** @type {OrgSettings} */
const NEW_ORG_SETTINGS = {
  profile: { timeZone: "Africa/Harare", workDays: [1, 2, 3, 4, 5], workStart: "08:00", workEnd: "17:00", contactEmail: null },
  limits: { maxPeople: null, maxWorkspaces: null },
  navi: { enabled: true, models: null },
};
/**
 * An organisation's row as its settings.
 * @param {Record<string, unknown>} r
 * @returns {OrgSettings}
 */
const settingsOf = (r) => ({
  profile: { timeZone: String(r.time_zone), workDays: String(r.work_days).split(",").map(Number), workStart: String(r.work_start), workEnd: String(r.work_end), contactEmail: /** @type {string | null} */ (r.contact_email ?? null) },
  limits: { maxPeople: r.max_people === null || r.max_people === undefined ? null : Number(r.max_people), maxWorkspaces: r.max_workspaces === null || r.max_workspaces === undefined ? null : Number(r.max_workspaces) },
  navi: { enabled: Number(r.navi_enabled ?? 1) === 1, models: r.navi_models ? JSON.parse(String(r.navi_models)) : null },
});
/** @param {Env} env */
const modelIdsOf = async (env) => /** @type {{ id: string }[]} */ ((await env.ROOT.prepare("SELECT id FROM ai_models ORDER BY position, id").all()).results).map((m) => m.id);

/**
 * Managing organisations, for the platform console (/api/platform: a Platform Administrator) and for Settings →
 * Platform (/api/operator: one of the platform owner's people who may manage organisations, checked by index.js
 * first). The same rules for both, and neither reads anything inside an organisation: its name, code, status, counts,
 * settings, branding and theme only.
 * @param {{ env: Env; req: Request; path: string; method: string; base: string; me: { id: string; name: string }; operator?: boolean; log: (action: string, target: string | null, detail?: Record<string, unknown>) => Promise<void> }} c
 * @returns {Promise<Response | null>}
 */
export async function organizationsApi({ env, req, path, method, base, me, operator = false, log: record }) {
  if (path !== `${base}/organizations` && !path.startsWith(`${base}/organizations/`)) return null;
  const db = env.ROOT;
  const sub = path.slice(`${base}/organizations`.length);
  // What a new organisation can start with: the built-in workspace templates, and the models Yamurai may be given.
  if (sub === "/options" && method === "GET") {
    const models = /** @type {{ id: string; label: string; provider: string; enabled: number }[]} */ ((await db.prepare("SELECT id, label, provider, enabled FROM ai_models ORDER BY position, id").all()).results);
    return json({
      templates: BUILT_IN_TEMPLATES.map((t) => ({ id: t.id, name: t.name, description: t.description, key: t.key })),
      models: models.map((m) => ({ id: m.id, label: m.label, provider: m.provider, offered: !!m.enabled })),
      defaults: NEW_ORG_SETTINGS,
    });
  }
  if (!sub && method === "GET") {
    // What may be known about an organisation: its name, code, status, settings, when it was made, and how many
    // workspaces and people it has. Nothing inside it.
    const rows = /** @type {D1Result<Record<string, unknown>>} */ (
      await db
        .prepare(
          `SELECT o.id, o.name, o.code, o.status, o.created_at, o.delete_after, o.platform_owner, o.time_zone, o.work_days, o.work_start, o.work_end, o.contact_email,
                  o.max_people, o.max_workspaces, o.navi_enabled, o.navi_models,
                  (SELECT COUNT(*) FROM workspaces w WHERE w.organization_id = o.id AND w.status = 'active') AS workspaces,
                  (SELECT COUNT(*) FROM accounts a WHERE a.organization_id = o.id AND a.deactivated_at IS NULL) AS people,
                  (SELECT COUNT(*) FROM accounts a WHERE a.organization_id = o.id AND a.org_admin = 1) AS admins
           FROM organizations o WHERE o.id <> ? ORDER BY o.created_at`,
        )
        .bind(TEMPLATE_ORG)
        .all()
    );
    return json({
      organizations: rows.results.map((r) => ({
        id: r.id,
        name: r.name,
        code: r.code,
        status: r.status,
        createdAt: r.created_at,
        ...(r.delete_after ? { deleteAfter: r.delete_after } : {}),
        ...(Number(r.platform_owner) === 1 ? { platformOwner: true } : {}),
        workspaces: Number(r.workspaces),
        people: Number(r.people),
        admins: Number(r.admins),
        settings: settingsOf(r),
      })),
    });
  }
  if (!sub && method === "POST") {
    const b = /** @type {{ name?: unknown; code?: unknown; admin?: unknown; workspaces?: unknown } & Record<string, unknown>} */ (await body(req));
    const name = text(b.name, "The organisation's name", 80);
    const code = cleanCode(b.code);
    if (!code) throw new HttpError(400, "A code is 1–32 lower-case letters, numbers and dashes, such as acme or acme-zw");
    if (code === TEMPLATE_ORG) throw new HttpError(409, "That code is taken");
    if (await db.prepare("SELECT 1 FROM organizations WHERE code = ?").bind(code).first()) throw new HttpError(409, "That code is taken");
    const admin = newAdmin(b.admin);
    const settings = cleanOrgSettings(b, NEW_ORG_SETTINGS, await modelIdsOf(env));
    // Its starting workspaces: built-in templates (src/data/workspaceTemplates.js), or one plain "Projects".
    const picked = Array.isArray(b.workspaces) ? [...new Set(b.workspaces.map(String))] : [];
    const templates = picked.map((id) => {
      const t = BUILT_IN_TEMPLATES.find((x) => x.id === id);
      if (!t) throw new HttpError(400, "Choose the starting workspaces from the templates");
      return t;
    });
    const spaces = templates.length
      ? templates.map((t, i) => ({ id: newToken().slice(0, 16), name: t.name, key: t.key, position: i, template: t }))
      : [{ id: newToken().slice(0, 16), name: "Projects", key: "PROJECTS", position: 0, template: null }];
    if (settings.limits.maxWorkspaces !== null && spaces.length > settings.limits.maxWorkspaces) throw new HttpError(400, `It starts with ${spaces.length} workspaces, more than its limit of ${settings.limits.maxWorkspaces}`);
    const orgId = newToken().slice(0, 16);
    const accountId = `${admin.username.replace(/[^a-z0-9]+/g, "-").slice(0, 40)}-${newToken().slice(0, 6)}`;
    const temp = tempPassword();
    const now = new Date().toISOString();
    const { profile, limits, navi } = settings;
    // One transaction: the organisation with its settings, its configuration from the template, its starting
    // workspaces (with the template's service desk request types) and its first administrator, in every one of
    // them, who must choose a password at the first sign-in.
    await db.batch([
      db
        .prepare(
          `INSERT INTO organizations (id, name, code, status, created_at, updated_at, time_zone, work_days, work_start, work_end, contact_email, max_people, max_workspaces, navi_enabled, navi_models)
           VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(orgId, name, code, now, now, profile.timeZone, profile.workDays.join(","), profile.workStart, profile.workEnd, profile.contactEmail, limits.maxPeople, limits.maxWorkspaces, navi.enabled ? 1 : 0, navi.models ? JSON.stringify(navi.models) : null),
      db.prepare("SELECT tenancy_seed_organization(?, ?)").bind(orgId, TEMPLATE_ORG),
      ...spaces.flatMap((w) => [
        db.prepare("INSERT INTO workspaces (id, organization_id, name, key, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(w.id, orgId, w.name, w.key, w.position, now, now),
        db.prepare("SELECT tenancy_seed_workspace(?, ?)").bind(w.id, TEMPLATE_WORKSPACE),
      ]),
      db
        .prepare("INSERT INTO accounts (id, username, name, email, role, password_hash, must_change_password, organization_id, org_admin) VALUES (?, ?, ?, ?, 'admin', ?, 1, ?, 1)")
        .bind(accountId, admin.username, admin.name, admin.email, await hashPassword(temp), orgId),
      ...spaces.map((w) => db.prepare("INSERT INTO workspace_members (organization_id, workspace_id, user_id, role, joined_at) VALUES (?, ?, ?, 'admin', ?)").bind(orgId, w.id, accountId, now)),
    ]);
    // Each templated workspace gets its template's statuses, workflows, item types and fields. Should that fail, the
    // half-made organisation goes, so it can be tried again.
    try {
      for (const w of spaces) if (w.template) await applyBlueprint(db.withScope({ orgId, workspaceId: w.id }), w.id, w.name, w.template.blueprint);
    } catch (e) {
      await db.prepare("UPDATE organizations SET status = 'archived', delete_after = ? WHERE id = ?").bind("2000-01-01T00:00:00.000Z", orgId).run();
      await db.prepare("SELECT tenancy_purge_organization(?)").bind(orgId).run();
      throw e;
    }
    await record("organization_created", orgId, { name, code, admin: admin.username, workspaces: spaces.map((w) => w.name), ...settings });
    return json(
      {
        organization: { id: orgId, name, code, status: "active" },
        admin: { username: admin.username, temporaryPassword: temp },
        signInLink: `${env.PUBLIC_URL ?? new URL(req.url).origin}/#/o/${code}`,
      },
      201,
    );
  }
  const orgMatch = sub.match(/^\/([A-Za-z0-9_-]{1,64})(\/admins|\/deletion|\/branding|\/theme(?:\/draft|\/publish|\/rollback|\/off)?)?$/);
  if (!orgMatch) return null;
  const org = /** @type {{ id: string; name: string; code: string; status: string; delete_after: string | null; platform_owner: number } & Record<string, unknown> | null} */ (
    orgMatch[1] === TEMPLATE_ORG ? null : await db.prepare("SELECT * FROM organizations WHERE id = ?").bind(orgMatch[1]).first()
  );
  if (!org) throw new HttpError(404, "Organisation not found");
  const owner = Number(org.platform_owner) === 1;
  // Its branding: the same rules as its own administrators' (worker/branding.js), written as the owner.
  if (orgMatch[2] === "/branding" && method === "GET") return json({ branding: await brandingFor(db, org.id) });
  if (orgMatch[2] === "/branding" && method === "PUT") {
    const { view, diff } = await saveBranding(db, org.id, /** @type {import("./branding").BrandingInput} */ (await body(req)), me.id);
    if (diff) await record("organization_branding_updated", org.id, { name: org.name, code: org.code, ...diff });
    return json({ branding: view });
  }
  // Its theme: the same routes as its own administrators' (worker/theme.js), written as the owner.
  if (orgMatch[2]?.startsWith("/theme")) {
    return themeApi({
      env,
      req,
      method,
      sub: orgMatch[2].slice("/theme".length),
      db,
      orgId: org.id,
      me,
      platform: true,
      audit: (action, detail) => record(action, org.id, { name: org.name, code: org.code, ...detail }),
    });
  }
  // From Settings, the platform owner's own organisation can't be closed: it would lock its managers out.
  const ownerGuard = () => {
    if (operator && owner) throw new HttpError(409, `${org.name} runs the platform: it can't be suspended, archived or deleted from here`);
  };
  // Deleting, for good: only an archived organisation, confirmed by typing its code, and only DELETE_AFTER_DAYS
  // later (the hourly job does it; worker/index.js scheduled). Until then it can be called off, or reactivated.
  if (orgMatch[2] === "/deletion" && method === "POST") {
    ownerGuard();
    const b = /** @type {{ code?: unknown }} */ (await body(req));
    if (org.status !== "archived") throw new HttpError(409, "Archive the organisation before deleting it");
    if (String(b.code ?? "").trim().toLowerCase() !== org.code) throw new HttpError(400, `Type the organisation's code, ${org.code}, to confirm`);
    const when = new Date(Date.now() + DELETE_AFTER_DAYS * 86_400_000).toISOString();
    await db.prepare("UPDATE organizations SET delete_after = ?, updated_at = ? WHERE id = ?").bind(when, new Date().toISOString(), org.id).run();
    await record("organization_deletion_scheduled", org.id, { name: org.name, code: org.code, deleteAfter: when });
    return json({ organization: { id: org.id, name: org.name, code: org.code, status: org.status, deleteAfter: when } });
  }
  if (orgMatch[2] === "/deletion" && method === "DELETE") {
    if (!org.delete_after) return json({ ok: true });
    await db.prepare("UPDATE organizations SET delete_after = NULL, updated_at = ? WHERE id = ?").bind(new Date().toISOString(), org.id).run();
    await record("organization_deletion_cancelled", org.id, { name: org.name, code: org.code });
    return json({ ok: true });
  }
  // Rename, suspend (nobody in it can sign in or use a link or token until it's active again), archive, or change
  // its settings: profile, limits and Yamurai.
  if (!orgMatch[2] && method === "PATCH") {
    const b = /** @type {{ name?: unknown; status?: unknown } & Record<string, unknown>} */ (await body(req));
    const name = b.name === undefined ? org.name : text(b.name, "The organisation's name", 80);
    const status = b.status === undefined ? org.status : String(b.status);
    if (!["active", "suspended", "archived"].includes(status)) throw new HttpError(400, "Status is active, suspended or archived");
    if (status !== org.status) ownerGuard();
    const before = settingsOf(org);
    const after = b.profile === undefined && b.limits === undefined && b.navi === undefined ? before : cleanOrgSettings(b, before, await modelIdsOf(env));
    const { profile, limits, navi } = after;
    await db.batch([
      // Anything but archived calls off a planned deletion.
      db
        .prepare(
          `UPDATE organizations SET name = ?, status = ?, delete_after = CASE WHEN ? = 'archived' THEN delete_after END, time_zone = ?, work_days = ?, work_start = ?, work_end = ?,
             contact_email = ?, max_people = ?, max_workspaces = ?, navi_enabled = ?, navi_models = ?, updated_at = ? WHERE id = ?`,
        )
        .bind(name, status, status, profile.timeZone, profile.workDays.join(","), profile.workStart, profile.workEnd, profile.contactEmail, limits.maxPeople, limits.maxWorkspaces, navi.enabled ? 1 : 0, navi.models ? JSON.stringify(navi.models) : null, new Date().toISOString(), org.id),
      // Leaving "active" ends every session in it at once (they would stop working anyway).
      ...(status !== "active" ? [db.prepare("DELETE FROM sessions WHERE organization_id = ?").bind(org.id)] : []),
    ]);
    if (status !== org.status || name !== org.name) {
      await record(status !== org.status ? `organization_${status === "active" ? "reactivated" : status}` : "organization_renamed", org.id, { from: { name: org.name, status: org.status }, to: { name, status } });
    }
    const was = /** @type {Record<string, unknown>} */ (before);
    const changedParts = /** @type {(keyof OrgSettings)[]} */ (["profile", "limits", "navi"]).filter((k) => JSON.stringify(was[k]) !== JSON.stringify(after[k]));
    if (changedParts.length) {
      await record("organization_settings_changed", org.id, { name, code: org.code, from: Object.fromEntries(changedParts.map((k) => [k, before[k]])), to: Object.fromEntries(changedParts.map((k) => [k, after[k]])) });
    }
    return json({ organization: { id: org.id, name, code: org.code, status, settings: after } });
  }
  // Another administrator for an organisation that has lost all of its own.
  if (orgMatch[2] === "/admins" && method === "POST") {
    const admin = newAdmin(await body(req));
    if (await db.prepare("SELECT 1 FROM accounts WHERE organization_id = ? AND lower(username) = lower(?)").bind(org.id, admin.username).first()) throw new HttpError(409, "That username is taken in this organisation");
    const ws = /** @type {{ id: string } | null} */ (await db.prepare("SELECT id FROM workspaces WHERE organization_id = ? AND status = 'active' ORDER BY position, name LIMIT 1").bind(org.id).first());
    if (!ws) throw new HttpError(409, "This organisation has no active workspace");
    const accountId = `${admin.username.replace(/[^a-z0-9]+/g, "-").slice(0, 40)}-${newToken().slice(0, 6)}`;
    const temp = tempPassword();
    const now = new Date().toISOString();
    await db.batch([
      db
        .prepare("INSERT INTO accounts (id, username, name, email, role, password_hash, must_change_password, organization_id, org_admin) VALUES (?, ?, ?, ?, 'admin', ?, 1, ?, 1)")
        .bind(accountId, admin.username, admin.name, admin.email, await hashPassword(temp), org.id),
      db.prepare("INSERT INTO workspace_members (organization_id, workspace_id, user_id, role, joined_at) VALUES (?, ?, ?, 'admin', ?)").bind(org.id, ws.id, accountId, now),
    ]);
    await record("organization_admin_added", org.id, { username: admin.username });
    return json({ admin: { username: admin.username, temporaryPassword: temp }, signInLink: `${env.PUBLIC_URL ?? new URL(req.url).origin}/#/o/${org.code}` }, 201);
  }
  return null;
}
/**
 * An organisation's first (or a new) administrator, as given.
 * @param {unknown} v
 * @returns {{ username: string; name: string; email: string | null }}
 */
function newAdmin(v) {
  const a = /** @type {{ username?: unknown; name?: unknown; email?: unknown }} */ (v ?? {});
  const username = String(a.username ?? "")
    .trim()
    .toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) throw new HttpError(400, "The administrator's username: 3–32 letters, numbers, dots, dashes");
  const email = String(a.email ?? "").trim();
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, "That email address doesn't look right");
  return { username, name: text(a.name, "The administrator's name", 80), email: email ? email.slice(0, 200) : null };
}
