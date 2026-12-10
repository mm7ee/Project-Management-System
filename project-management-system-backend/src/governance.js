// Ask AI, phase (f) (docs/assistant-plan.md): the organisation's control over Ask AI (migration 0033).
//   - Before each request (gate): Ask AI must be on for the organisation (the kill switch), the person under the
//     rate limit, and this month's use under the budgets. At 80% the answer carries a warning, and the
//     organisation's administrators are told once a month.
//   - After each request (recordRun): a row in ai_runs, for the budgets and the dashboard.
//   GET  /api/assistant/settings            the organisation's settings and what they apply to (organisation admins)
//   PUT  /api/assistant/settings            change them
//   GET  /api/assistant/usage?month=YYYY-MM  the usage dashboard (organisation admins)
//   POST /api/assistant/feedback            { runId, rating: 1 | -1, reason? } on an answer of one's own
/** @typedef {import("./workitems").ItemContext} ItemContext */
/** @typedef {import("../../project-management-system-frontend/src/data/governance").AiSettings} AiSettings */
import { HttpError, body, json } from "./http";
import { BRAND } from "../../project-management-system-frontend/src/data/brand";
import { DEFAULT_SETTINGS, ROLES_FOR_MODELS, WARN_AT, budgetState, cleanSettings, monthStart } from "../../project-management-system-frontend/src/data/governance";

/**
 * What the platform allows this organisation (migration 0038, set in Settings → Platform or the platform console):
 * Yamurai on or off, and the models it may use (null: any the platform offers). Above the organisation's own settings.
 * @param {D1Database} db
 * @returns {Promise<{ enabled: boolean; models: string[] | null }>}
 */
export async function platformCeiling(db) {
  const r = /** @type {{ navi_enabled: number; navi_models: string | null } | null} */ (
    await db
      .prepare("SELECT navi_enabled, navi_models FROM organizations WHERE id = current_setting('app.org_id', true)")
      .first()
      .catch(() => null)
  );
  return { enabled: !r || Number(r.navi_enabled) === 1, models: r?.navi_models ? JSON.parse(r.navi_models) : null };
}

/**
 * The organisation's settings (the defaults when it has none), with what the platform allows it: `enabled` is off
 * when either has switched Yamurai off, and the models the platform doesn't allow it are among `modelsOff`. `own` is
 * what its administrators chose, for Settings → AI.
 * @param {D1Database} db
 * @returns {Promise<AiSettings & { warned: Record<string, boolean>; platform: { enabled: boolean; models: string[] | null }; own: AiSettings }>}
 */
export async function loadSettings(db) {
  const [own, platform] = await Promise.all([ownSettings(db), platformCeiling(db)]);
  const { warned: _w, ...chosen } = own;
  if (platform.enabled && !platform.models) return { ...own, platform, own: chosen };
  const ids = platform.models ? /** @type {{ id: string }[]} */ ((await db.prepare("SELECT id FROM ai_models").all().catch(() => ({ results: [] }))).results).map((m) => m.id) : [];
  const barred = platform.models ? ids.filter((id) => !(/** @type {string[]} */ (platform.models).includes(id))) : [];
  return { ...own, enabled: own.enabled && platform.enabled, modelsOff: [...new Set([...own.modelsOff, ...barred])], platform, own: chosen };
}

/** What the organisation's administrators chose. @param {D1Database} db @returns {Promise<AiSettings & { warned: Record<string, boolean> }>} */
async function ownSettings(db) {
  const r = /** @type {any} */ (
    await db
      .prepare("SELECT * FROM ai_settings LIMIT 1")
      .first()
      .catch(() => null)
  );
  if (!r) return { ...DEFAULT_SETTINGS, warned: {} };
  const num = (/** @type {unknown} */ x) => (x === null || x === undefined ? null : Number(x));
  return {
    enabled: !!r.enabled,
    allowExternal: !!r.allow_external,
    modelsOff: JSON.parse(r.models_off),
    roleModels: JSON.parse(r.role_models),
    orgTokens: num(r.org_tokens),
    orgCost: num(r.org_cost),
    userTokens: num(r.user_tokens),
    userCost: num(r.user_cost),
    rateLimit: Number(r.rate_limit),
    rateMinutes: Number(r.rate_minutes),
    warned: JSON.parse(r.warned),
  };
}

/** Whether the organisation has switched Ask AI off. @param {D1Database} db */
export const aiSwitchedOff = async (db) => !(await loadSettings(db)).enabled;
/** The refusal when it has. */
export const switchedOffError = () => new HttpError(503, `Your organisation has switched ${BRAND.assistantName} off`, "assistant_disabled");

/**
 * This month's use: the organisation's (all its workspaces) and this person's.
 * @param {ItemContext} c
 * @param {string} [month]  YYYY-MM; this month when not given
 */
async function used(c, month) {
  const from = month ? `${month}-01T00:00:00.000Z` : monthStart(c.now);
  const r = /** @type {any} */ (
    await c.db
      .prepare(
        `SELECT COALESCE(SUM(tokens_in + tokens_out), 0) AS org_tokens, COALESCE(SUM(cost), 0) AS org_cost,
                COALESCE(SUM(CASE WHEN user_id = ? THEN tokens_in + tokens_out ELSE 0 END), 0) AS user_tokens,
                COALESCE(SUM(CASE WHEN user_id = ? THEN cost ELSE 0 END), 0) AS user_cost
         FROM ai_runs WHERE at >= ?`,
      )
      .bind(c.me.id, c.me.id, from)
      .first()
  );
  return { orgTokens: Number(r.org_tokens), orgCost: Number(r.org_cost), userTokens: Number(r.user_tokens), userCost: Number(r.user_cost) };
}

/**
 * The checks before a request: on, under the rate limit, under the budgets. Returns the settings and the warning to
 * show, if any.
 * @param {ItemContext} c
 */
export async function gate(c) {
  const s = await loadSettings(c.db);
  if (!s.enabled) throw switchedOffError();
  const since = new Date(Date.parse(c.now) - s.rateMinutes * 60_000).toISOString();
  const recent = /** @type {{ n: number } | null} */ (await c.db.prepare("SELECT COUNT(*) AS n FROM ai_runs WHERE user_id = ? AND at > ?").bind(c.me.id, since).first());
  if (Number(recent?.n ?? 0) >= s.rateLimit) throw new HttpError(429, "You've asked a lot in a short time. Try again in a few minutes.", "assistant_limit");
  const state = budgetState(await used(c), s);
  if (state.blocked) throw new HttpError(429, state.blocked === "organisation" ? `Your organisation has used this month's ${BRAND.assistantName} budget. Its administrators can raise it in Settings → AI.` : `You've used your ${BRAND.assistantName} allowance for this month. Your organisation's administrators can raise it.`, "budget_reached");
  if (state.warn) await warnOnce(c, s, state.warn);
  return { settings: s, warn: state.warn };
}

/**
 * Tells the organisation's administrators, once a month, that a budget is at 80%: the organisation's, or a
 * person's (named).
 * @param {ItemContext} c
 * @param {AiSettings & { warned: Record<string, boolean> }} s
 * @param {{ who: "organisation" | "you"; share: number }} w
 */
async function warnOnce(c, s, w) {
  const key = `${c.now.slice(0, 7)}:${w.who === "organisation" ? "org" : `user:${c.me.id}`}`;
  if (s.warned[key]) return;
  // Only this month's marks are kept.
  const warned = Object.fromEntries([...Object.entries(s.warned).filter(([k]) => k.startsWith(c.now.slice(0, 7))), [key, true]]);
  await c.db
    .prepare("INSERT INTO ai_settings (warned, updated_at) VALUES (?, ?) ON CONFLICT (organization_id) DO UPDATE SET warned = excluded.warned")
    .bind(JSON.stringify(warned), c.now)
    .run();
  const admins = /** @type {{ id: string }[]} */ ((await c.db.prepare("SELECT id FROM users WHERE org_admin = 1 AND deactivated_at IS NULL").all()).results);
  const pct = `${Math.round(w.share * 100)}%`;
  c.alert?.(
    admins.map((a) => ({
      userId: a.id,
      kind: "ai",
      title: w.who === "organisation" ? `${BRAND.assistantName}: ${pct} of this month's budget used` : `${BRAND.assistantName}: ${c.me.name} has used ${pct} of their monthly allowance`,
      body: "You can see the use and change the budgets in Settings → AI.",
      link: "#/settings",
      dedupe: `ai-budget:${key}`,
    })),
  );
}

/**
 * The record of one request.
 * @param {ItemContext} c
 * @param {{ id: string; model: string | null; pick: string | null; slot: string | null; skill: string | null; tools: string[]; calls: number; tokensIn: number; tokensOut: number; cost: number | null; ms: number | null; outcome: "answered" | "failed" | "timed_out"; compare: boolean }} r
 */
export async function recordRun(c, r) {
  await c.db
    .prepare("INSERT INTO ai_runs (id, user_id, at, model, pick, slot, skill, tools, calls, tokens_in, tokens_out, cost, ms, outcome, compare) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(r.id, c.me.id, c.now, r.model, r.pick, r.slot, r.skill, JSON.stringify(r.tools), r.calls, r.tokensIn, r.tokensOut, r.cost, r.ms, r.outcome, r.compare ? 1 : 0)
    .run();
}

/**
 * @param {ItemContext} c
 * @param {string} path
 * @param {string} method
 * @returns {Promise<Response | null>}
 */
export async function governanceApi(c, path, method) {
  if (path === "/api/assistant/feedback" && method === "POST") {
    if (c.guest) throw new HttpError(403, "View-only links can't rate answers");
    const b = /** @type {{ runId?: unknown; rating?: unknown; reason?: unknown }} */ (await body(c.req));
    const rating = b.rating === 1 || b.rating === -1 ? b.rating : null;
    if (!rating) throw new HttpError(400, "rating is 1 or -1");
    const run = await c.db.prepare("SELECT id FROM ai_runs WHERE id = ? AND user_id = ?").bind(String(b.runId ?? ""), c.me.id).first();
    if (!run) throw new HttpError(404, "Not found");
    const reason = typeof b.reason === "string" && b.reason.trim() ? b.reason.trim().slice(0, 500) : null;
    await c.db
      .prepare("INSERT INTO ai_feedback (run_id, user_id, rating, reason, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (run_id, user_id) DO UPDATE SET rating = excluded.rating, reason = excluded.reason, at = excluded.at")
      .bind(String(b.runId), c.me.id, rating, reason, c.now)
      .run();
    return json({ ok: true });
  }
  if (path !== "/api/assistant/settings" && path !== "/api/assistant/usage") return null;
  if (!c.orgAdmin) throw new HttpError(403, "Only your organisation's administrators can see this", "org_admin_only");
  if (path === "/api/assistant/settings" && method === "GET") {
    const { own: settings, platform } = await loadSettings(c.db);
    const models = /** @type {any[]} */ ((await c.db.prepare("SELECT id, label, provider, on_cloudflare, enabled, note FROM ai_models ORDER BY position, id").all()).results);
    return json({ settings, platform, roles: ROLES_FOR_MODELS, warnAt: WARN_AT, models: models.map((m) => ({ id: m.id, label: m.label, provider: m.provider, onCloudflare: !!m.on_cloudflare, offeredByPlatform: !!m.enabled, ...(m.note ? { note: m.note } : {}) })) });
  }
  if (path === "/api/assistant/settings" && method === "PUT") {
    const ids = /** @type {{ id: string }[]} */ ((await c.db.prepare("SELECT id FROM ai_models").all()).results).map((r) => r.id);
    const before = (await loadSettings(c.db)).own;
    const v = cleanSettings(/** @type {Record<string, unknown>} */ (await body(c.req)), ids);
    if (!v.ok) throw new HttpError(400, v.error);
    const s = v.value;
    await c.db
      .prepare(
        `INSERT INTO ai_settings (enabled, allow_external, models_off, role_models, org_tokens, org_cost, user_tokens, user_cost, rate_limit, rate_minutes, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (organization_id) DO UPDATE SET enabled = excluded.enabled, allow_external = excluded.allow_external, models_off = excluded.models_off, role_models = excluded.role_models,
           org_tokens = excluded.org_tokens, org_cost = excluded.org_cost, user_tokens = excluded.user_tokens, user_cost = excluded.user_cost, rate_limit = excluded.rate_limit,
           rate_minutes = excluded.rate_minutes, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      )
      .bind(s.enabled ? 1 : 0, s.allowExternal ? 1 : 0, JSON.stringify(s.modelsOff), JSON.stringify(s.roleModels), s.orgTokens, s.orgCost, s.userTokens, s.userCost, s.rateLimit, s.rateMinutes, c.me.id, c.now)
      .run();
    // What changed, for the activity log (budgets and switches, not their every value).
    const changed = /** @type {(keyof AiSettings)[]} */ (Object.keys(s)).filter((k) => JSON.stringify(s[k]) !== JSON.stringify(before[k]));
    await c.audit("ai_settings_changed", null, { changed, ...(changed.includes("enabled") ? { enabled: s.enabled } : {}), ...(changed.includes("allowExternal") ? { allowExternal: s.allowExternal } : {}) });
    return json({ settings: s });
  }
  if (path === "/api/assistant/usage" && method === "GET") {
    const q = new URL(c.req.url).searchParams.get("month");
    const month = q && /^\d{4}-(0[1-9]|1[0-2])$/.test(q) ? q : c.now.slice(0, 7);
    const from = `${month}-01T00:00:00.000Z`;
    const [y, mo] = month.split("-").map(Number);
    const to = new Date(Date.UTC(y, mo, 1)).toISOString();
    const s = await loadSettings(c.db);
    const range = (/** @type {string} */ sql, /** @type {unknown[]} */ ...args) =>
      c.db
        .prepare(sql)
        .bind(from, to, ...args)
        .all()
        .then((r) => /** @type {any[]} */ (r.results));
    const [totals, byModel, bySkill, byPerson, byDay, feedback, reasons] = await Promise.all([
      range("SELECT COUNT(*) AS requests, COALESCE(SUM(tokens_in), 0) AS tokens_in, COALESCE(SUM(tokens_out), 0) AS tokens_out, COALESCE(SUM(cost), 0) AS cost, COUNT(*) FILTER (WHERE outcome <> 'answered') AS failed, COALESCE(AVG(ms), 0) AS avg_ms, COUNT(DISTINCT user_id) AS people FROM ai_runs WHERE at >= ? AND at < ?"),
      range("SELECT COALESCE(r.model, 'unknown') AS model, COALESCE(m.label, r.model) AS label, COUNT(*) AS requests, COALESCE(SUM(r.tokens_in + r.tokens_out), 0) AS tokens, COALESCE(SUM(r.cost), 0) AS cost, COALESCE(AVG(r.ms), 0) AS avg_ms FROM ai_runs r LEFT JOIN ai_models m ON m.model = r.model WHERE r.at >= ? AND r.at < ? GROUP BY 1, 2 ORDER BY 3 DESC"),
      range("SELECT skill, COUNT(*) AS requests FROM ai_runs WHERE at >= ? AND at < ? AND skill IS NOT NULL GROUP BY skill ORDER BY 2 DESC LIMIT 10"),
      range("SELECT r.user_id, COALESCE(u.name, 'Someone') AS name, COUNT(*) AS requests, COALESCE(SUM(r.tokens_in + r.tokens_out), 0) AS tokens, COALESCE(SUM(r.cost), 0) AS cost FROM ai_runs r LEFT JOIN users u ON u.id = r.user_id WHERE r.at >= ? AND r.at < ? GROUP BY 1, 2 ORDER BY 4 DESC LIMIT 15"),
      range("SELECT substr(at, 1, 10) AS day, COUNT(*) AS requests FROM ai_runs WHERE at >= ? AND at < ? GROUP BY 1 ORDER BY 1"),
      range("SELECT COUNT(*) FILTER (WHERE f.rating = 1) AS up, COUNT(*) FILTER (WHERE f.rating = -1) AS down FROM ai_feedback f JOIN ai_runs r ON r.id = f.run_id WHERE r.at >= ? AND r.at < ?"),
      range("SELECT f.reason, COUNT(*) AS n FROM ai_feedback f JOIN ai_runs r ON r.id = f.run_id WHERE r.at >= ? AND r.at < ? AND f.rating = -1 AND f.reason IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 5"),
    ]);
    const t = totals[0];
    const up = Number(feedback[0]?.up ?? 0);
    const down = Number(feedback[0]?.down ?? 0);
    const money = (/** @type {unknown} */ x) => Math.round(Number(x) * 10000) / 10000;
    const tokens = Number(t.tokens_in) + Number(t.tokens_out);
    return json({
      month,
      totals: { requests: Number(t.requests), people: Number(t.people), tokensIn: Number(t.tokens_in), tokensOut: Number(t.tokens_out), tokens, cost: money(t.cost), failed: Number(t.failed), avgSeconds: Math.round(Number(t.avg_ms) / 100) / 10 },
      budgets: { orgTokens: s.orgTokens, orgCost: s.orgCost, userTokens: s.userTokens, userCost: s.userCost, orgTokensShare: s.orgTokens ? tokens / s.orgTokens : null, orgCostShare: s.orgCost ? Number(t.cost) / s.orgCost : null },
      byModel: byModel.map((r) => ({ model: r.model, label: r.label, requests: Number(r.requests), tokens: Number(r.tokens), cost: money(r.cost), avgSeconds: Math.round(Number(r.avg_ms) / 100) / 10 })),
      topSkills: bySkill.map((r) => ({ skill: r.skill, requests: Number(r.requests) })),
      byPerson: byPerson.map((r) => ({ name: r.name, requests: Number(r.requests), tokens: Number(r.tokens), cost: money(r.cost), ...(s.userTokens ? { tokensShare: Number(r.tokens) / s.userTokens } : {}), ...(s.userCost ? { costShare: Number(r.cost) / s.userCost } : {}) })),
      byDay: byDay.map((r) => ({ day: r.day, requests: Number(r.requests) })),
      satisfaction: { up, down, share: up + down ? Math.round((up / (up + down)) * 100) / 100 : null, reasons: reasons.map((r) => ({ reason: r.reason, n: Number(r.n) })) },
    });
  }
  throw new HttpError(405, "Method not allowed");
}
