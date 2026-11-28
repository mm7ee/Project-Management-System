// Ask AI, phase (f) (docs/assistant-plan.md): an organisation's control over Ask AI. Shared by the Worker
// (src/governance.js) and Settings → AI: the defaults, checking what an administrator saves, budgets (a warning at
// 80%, a stop at 100%) and which models a role may use.

/** When nothing has been set. */
export const DEFAULT_SETTINGS = /** @type {AiSettings} */ ({
  enabled: true,
  allowExternal: false,
  modelsOff: [],
  roleModels: {},
  orgTokens: null,
  orgCost: null,
  userTokens: null,
  userCost: null,
  rateLimit: 20,
  rateMinutes: 10,
});
/** A budget warns at this share. */
export const WARN_AT = 0.8;
export const ROLES_FOR_MODELS = /** @type {const} */ (["admin", "manager", "team_lead", "assistant", "developer", "viewer"]);

/**
 * What an administrator may save: known keys, sensible ranges; anything else is refused with a reason.
 * @param {Record<string, unknown>} raw
 * @param {string[]} modelIds  the registry's
 * @returns {{ ok: true; value: AiSettings } | { ok: false; error: string }}
 */
export function cleanSettings(raw, modelIds) {
  const v = { ...DEFAULT_SETTINGS, ...Object.fromEntries(Object.entries(raw).filter(([k]) => k in DEFAULT_SETTINGS)) };
  if (typeof v.enabled !== "boolean" || typeof v.allowExternal !== "boolean") return { ok: false, error: "On and off settings must be true or false" };
  if (!Array.isArray(v.modelsOff) || v.modelsOff.some((m) => !modelIds.includes(String(m)))) return { ok: false, error: "Unknown model in the list of models switched off" };
  if (!v.roleModels || typeof v.roleModels !== "object" || Array.isArray(v.roleModels)) return { ok: false, error: "Which roles may use which models must be an object" };
  /** @type {Record<string, string[]>} */ const roleModels = {};
  for (const [m, roles] of Object.entries(v.roleModels)) {
    if (!modelIds.includes(m)) return { ok: false, error: `Unknown model "${m}"` };
    if (!Array.isArray(roles) || roles.some((r) => !(/** @type {readonly string[]} */ (ROLES_FOR_MODELS)).includes(String(r)))) return { ok: false, error: `Unknown role for "${m}"` };
    roleModels[m] = [...new Set(roles.map(String))];
  }
  /** @param {unknown} x */
  const amount = (x) => (x === null || x === undefined || x === "" ? null : Number(x));
  const budgets = /** @type {const} */ (["orgTokens", "orgCost", "userTokens", "userCost"]);
  /** @type {Record<string, number | null>} */ const b = {};
  for (const k of budgets) {
    const n = amount(v[k]);
    if (n !== null && (!Number.isFinite(n) || n <= 0 || (k.endsWith("Tokens") && !Number.isInteger(n)) || n > 1e12)) return { ok: false, error: `${k}: a positive ${k.endsWith("Tokens") ? "whole number" : "amount"}, or empty for no budget` };
    b[k] = n === null ? null : k.endsWith("Cost") ? Math.round(n * 100) / 100 : n;
  }
  const rateLimit = Number(v.rateLimit);
  const rateMinutes = Number(v.rateMinutes);
  if (!Number.isInteger(rateLimit) || rateLimit < 1 || rateLimit > 1000) return { ok: false, error: "The rate limit: 1 to 1,000 questions" };
  if (!Number.isInteger(rateMinutes) || rateMinutes < 1 || rateMinutes > 1440) return { ok: false, error: "The rate limit's window: 1 to 1,440 minutes" };
  return {
    ok: true,
    value: { enabled: v.enabled, allowExternal: v.allowExternal, modelsOff: [...new Set(v.modelsOff.map(String))], roleModels, orgTokens: b.orgTokens, orgCost: b.orgCost, userTokens: b.userTokens, userCost: b.userCost, rateLimit, rateMinutes },
  };
}

/**
 * Whether the organisation lets this role use this model: not switched off, and either no roles named for it or
 * this one among them.
 * @param {AiSettings} s
 * @param {string} modelId
 * @param {string} role
 */
export const modelAllowed = (s, modelId, role) => !s.modelsOff.includes(modelId) && (!s.roleModels[modelId]?.length || s.roleModels[modelId].includes(role));

/** The first instant of the month (UTC) a date is in, as ISO. @param {string} iso */
export const monthStart = (iso) => `${iso.slice(0, 7)}-01T00:00:00.000Z`;

/**
 * Where this month's use stands against the budgets: each one's share, whether a budget is used up (and whose), and
 * the warning to show (the highest share at 80% or more).
 * @param {{ orgTokens: number; orgCost: number; userTokens: number; userCost: number }} used
 * @param {AiSettings} s
 * @returns {{ shares: Record<"orgTokens" | "orgCost" | "userTokens" | "userCost", number | null>; blocked: "organisation" | "you" | null; warn: { who: "organisation" | "you"; share: number } | null }}
 */
export function budgetState(used, s) {
  /** @param {number} u @param {number | null} limit */
  const share = (u, limit) => (limit ? u / limit : null);
  const shares = { orgTokens: share(used.orgTokens, s.orgTokens), orgCost: share(used.orgCost, s.orgCost), userTokens: share(used.userTokens, s.userTokens), userCost: share(used.userCost, s.userCost) };
  const org = Math.max(shares.orgTokens ?? 0, shares.orgCost ?? 0);
  const me = Math.max(shares.userTokens ?? 0, shares.userCost ?? 0);
  const blocked = org >= 1 ? "organisation" : me >= 1 ? "you" : null;
  const top = org >= me ? { who: /** @type {const} */ ("organisation"), share: org } : { who: /** @type {const} */ ("you"), share: me };
  return { shares, blocked, warn: !blocked && top.share >= WARN_AT ? { who: top.who, share: Math.round(top.share * 100) / 100 } : null };
}

/**
 * @typedef {Object} AiSettings
 * @property {boolean} enabled  Ask AI on (the kill switch off)
 * @property {boolean} allowExternal  data may go to providers outside Cloudflare
 * @property {string[]} modelsOff  models the organisation doesn't use
 * @property {Record<string, string[]>} roleModels  a model → the roles that may use it (none: every role)
 * @property {number | null} orgTokens  a month, for the whole organisation
 * @property {number | null} orgCost  US dollars a month
 * @property {number | null} userTokens  a month, for each person
 * @property {number | null} userCost
 * @property {number} rateLimit  questions a person may ask in rateMinutes
 * @property {number} rateMinutes
 */
