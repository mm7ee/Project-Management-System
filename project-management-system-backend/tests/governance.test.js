// Ask AI, phase (f): the organisation's control over Ask AI (migration 0033, src/governance.js), through the real
// Worker on PGlite (or the Neon dev branch with PMS_DB=dev) with a stand-in model that reports token use.
//   - Only the organisation's administrators see and change the settings; what they save is checked.
//   - The kill switch stops Ask AI (and the earlier answer); models can be switched off or kept to some roles;
//     external providers are used only once allowed.
//   - Budgets: a warning at 80% (and the administrators told), a stop at 100%.
//   - Every request is recorded; feedback on one's own answers; the usage dashboard adds it up.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth.js";
import { purgeDueOrganizations } from "../src/platform.js";
import { testBackend, testDatabase, workerClient } from "./helpers/worker.js";

const url = testDatabase();
const tag = Date.now().toString(36);
const SLOW = url === "pglite" ? 120_000 : 900_000;
const PASSWORD = "Governance-Test-Pass-47!";
const events = (/** @type {unknown} */ text) =>
  String(text ?? "")
    .split("\n\n")
    .map((b) => b.replace(/^data:\s*/, "").trim())
    .filter(Boolean)
    .map((b) => JSON.parse(b));

describe("the organisation's control over Ask AI", () => {
  /** @type {Awaited<ReturnType<typeof testBackend>>} */ let backend;
  /** @type {any} */ let db;
  /** @type {ReturnType<typeof workerClient>} */ let api;
  const org = { id: `zzga${tag}`, code: `zz-ga-${tag}` };
  const people = { ada: { orgAdmin: 1, role: "admin" }, mia: { orgAdmin: 0, role: "manager" } };
  const id = (/** @type {string} */ p) => `${p}-${tag}`;
  /** @type {Record<string, string>} */ const cookie = {};
  const as = (/** @type {string} */ who, /** @type {string} */ path, /** @type {{ method?: string; body?: unknown }} */ o = {}) => api.call(path, { ...o, cookie: cookie[who] });
  /** @type {[string, any, any][]} */ let calls = [];
  let claudeWas = 0;
  const ask = async (/** @type {string} */ who, /** @type {Record<string, unknown>} */ body) => {
    calls = [];
    const r = await as(who, "/api/assistant", { method: "POST", body });
    return { status: r.status, data: r.data, answer: r.status === 200 ? events(r.data).find((e) => e.type === "answer") : null };
  };
  const settings = async (/** @type {Record<string, unknown>} */ patch) => {
    const now = (await as("ada", "/api/assistant/settings")).data.settings;
    const r = await as("ada", "/api/assistant/settings", { method: "PUT", body: { ...now, ...patch } });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    return r.data.settings;
  };

  beforeAll(async () => {
    backend = await testBackend(url);
    db = backend.sql;
    claudeWas = (await db`SELECT enabled FROM ai_models WHERE id = 'claude-sonnet-5.5'`)[0].enabled;
    const [{ organization_id: source }] = await db`SELECT organization_id FROM tenancy_legacy`;
    const now = new Date().toISOString();
    const hash = await hashPassword(PASSWORD);
    await db.begin(async (/** @type {any} */ tx) => {
      await tx`INSERT INTO organizations (id, name, code, status, created_at, updated_at) VALUES (${org.id}, ${`Org ${org.code}`}, ${org.code}, 'active', ${now}, ${now})`;
      await tx`SELECT tenancy_seed_organization(${org.id}, ${source})`;
      await tx`INSERT INTO workspaces (id, organization_id, name, key, created_at, updated_at) VALUES (${`${org.id}-ws`}, ${org.id}, 'Projects', 'PRJ', ${now}, ${now})`;
      for (const [p, d] of Object.entries(people)) {
        await tx`INSERT INTO accounts (id, username, name, role, password_hash, organization_id, org_admin, email) VALUES (${id(p)}, ${id(p)}, ${p}, ${d.role}, ${hash}, ${org.id}, ${d.orgAdmin}, ${`${p}-${tag}@example.test`})`;
        await tx`INSERT INTO workspace_members (organization_id, workspace_id, user_id, role, joined_at) VALUES (${org.id}, ${`${org.id}-ws`}, ${id(p)}, ${d.role}, ${now})`;
      }
    });
    api = workerClient(backend);
    // Each answer reports 50 tokens in and 40 out.
    api.env.AI.run = async (/** @type {string} */ model, /** @type {any} */ input, /** @type {any} */ options) => {
      calls.push([model, input, options]);
      return { response: "Here it is.", usage: { prompt_tokens: 50, completion_tokens: 40 } };
    };
    for (const p of Object.keys(people)) cookie[p] = await api.signIn(id(p), PASSWORD);
  }, SLOW);

  afterAll(async () => {
    if (!db) return;
    await db`UPDATE ai_models SET enabled = ${claudeWas} WHERE id = 'claude-sonnet-5.5'`;
    await db`UPDATE organizations SET status = 'archived', delete_after = '2000-01-01T00:00:00.000Z' WHERE id = ${org.id}`;
    await purgeDueOrganizations(backend.root);
    await backend.close();
  }, SLOW);

  it("only the organisation's administrators see and change the settings; what they save is checked", async () => {
    expect((await as("mia", "/api/assistant/settings")).status).toBe(403);
    const r = await as("ada", "/api/assistant/settings");
    expect(r.status).toBe(200);
    expect(r.data.settings).toEqual({ enabled: true, allowExternal: false, modelsOff: [], roleModels: {}, orgTokens: null, orgCost: null, userTokens: null, userCost: null, rateLimit: 20, rateMinutes: 10 });
    expect(r.data.models.map((/** @type {any} */ m) => m.id)).toContain("claude-sonnet-5.5");
    const bad = (/** @type {Record<string, unknown>} */ b) => as("ada", "/api/assistant/settings", { method: "PUT", body: { ...r.data.settings, ...b } });
    expect((await bad({ modelsOff: ["no-such-model"] })).status).toBe(400);
    expect((await bad({ roleModels: { "gemma-4-26b": ["wizard"] } })).status).toBe(400);
    expect((await bad({ userTokens: -5 })).status).toBe(400);
    expect((await bad({ rateLimit: 0 })).status).toBe(400);
    expect((await bad({ enabled: "yes" })).status).toBe(400);
  }, SLOW);

  it("the kill switch stops Ask AI, and the earlier answer too", async () => {
    await settings({ enabled: false });
    let r = await ask("mia", { question: "Which projects are blocked?" });
    expect(r.status).toBe(503);
    expect(r.data.code).toBe("assistant_disabled");
    expect((await as("mia", "/api/ask", { method: "POST", body: { question: "Hi" } })).data.code).toBe("assistant_disabled");
    await settings({ enabled: true });
    r = await ask("mia", { question: "Which projects are blocked?" });
    expect(r.status).toBe(200);
    const [log] = await db`SELECT detail FROM activity WHERE action = 'ai_settings_changed' AND user_id = ${id("ada")} ORDER BY id LIMIT 1`;
    expect(JSON.parse(typeof log.detail === "string" ? log.detail : JSON.stringify(log.detail))).toMatchObject({ changed: ["enabled"], enabled: false });
  }, SLOW);

  it("models switched off, kept to some roles, and external ones only once allowed", async () => {
    const models = async (/** @type {string} */ who) => (await as(who, "/api/assistant/models")).data.models.map((/** @type {any} */ m) => m.id);
    await settings({ modelsOff: ["glm-4.7-flash"], roleModels: { "gemma-4-26b": ["admin"] } });
    expect(await models("mia")).toEqual(["llama-4-scout"]);
    expect(await models("ada")).toEqual(["llama-4-scout", "gemma-4-26b"]);
    // The fast question now goes to the one model Mia may use.
    await ask("mia", { question: "Which projects are blocked?" });
    expect(calls[0][0]).toBe("@cf/meta/llama-4-scout-17b-16e-instruct");
    // An external model: the platform offers it and the organisation allows it, then it's used through the gateway.
    await db`UPDATE ai_models SET enabled = 1 WHERE id = 'claude-sonnet-5.5'`;
    expect(await models("mia")).not.toContain("claude-sonnet-5.5");
    await settings({ allowExternal: true });
    expect(await models("mia")).toContain("claude-sonnet-5.5");
    const r = await ask("mia", { question: "Why is the payroll project late?", model: "claude-sonnet-5.5" });
    expect(calls[0][0]).toBe("anthropic/claude-sonnet-5-5");
    expect(calls[0][2]).toEqual({ gateway: { id: "default" } });
    expect(r.answer.modelLabel).toBe("Claude Sonnet 5.5");
    // Nothing left for a role: refused, not answered by another model.
    await settings({ allowExternal: false, modelsOff: ["llama-4-scout", "glm-4.7-flash"] });
    const none = await ask("mia", { question: "Hello?" });
    expect(none.status).toBe(403);
    expect(none.data.code).toBe("no_model");
    await settings({ modelsOff: [], roleModels: {} });
  }, SLOW);

  it("budgets: a warning at 80% (and the administrators told), a stop at 100%", async () => {
    // Mia has used 90 tokens a request so far this month; give her an allowance just above what she's used.
    const [{ n }] = await db`SELECT COALESCE(SUM(tokens_in + tokens_out), 0)::int AS n FROM ai_runs WHERE user_id = ${id("mia")}`;
    await settings({ userTokens: n + 100 });
    // Under 80% before this one: no warning.
    let r = await ask("mia", { question: "Which projects are blocked?" });
    expect(r.answer.budget).toBeUndefined();
    // Now at (n + 90) / (n + 100): over 80%.
    r = await ask("mia", { question: "Which projects are blocked?" });
    expect(r.answer.budget).toMatchObject({ who: "you" });
    const told = await db`SELECT title FROM notifications WHERE user_id = ${id("ada")} AND kind = 'ai'`;
    expect(told.map((/** @type {any} */ t) => t.title)).toEqual([expect.stringMatching(/mia has used \d+% of their monthly allowance$/)]);
    // Over 100%: stopped. The administrator isn't.
    r = await ask("mia", { question: "Which projects are blocked?" });
    expect(r.status).toBe(429);
    expect(r.data.code).toBe("budget_reached");
    expect((await ask("ada", { question: "Which projects are blocked?" })).status).toBe(200);
    // Told once a month, not on every request.
    expect((await db`SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = ${id("ada")} AND kind = 'ai'`)[0].n).toBe(1);
    await settings({ userTokens: null });
  }, SLOW);

  it("every request is recorded; feedback on one's own answers; the dashboard adds it up", async () => {
    const r = await ask("mia", { question: "Summarise the BRS" });
    const [run] = await db`SELECT user_id, model, slot, tokens_in, tokens_out, outcome FROM ai_runs WHERE id = ${r.answer.runId}`;
    expect(run).toMatchObject({ user_id: id("mia"), slot: "long", tokens_in: 50, tokens_out: 40, outcome: "answered" });
    expect((await as("mia", "/api/assistant/feedback", { method: "POST", body: { runId: r.answer.runId, rating: -1, reason: "Missed the integration section" } })).status).toBe(200);
    expect((await as("ada", "/api/assistant/feedback", { method: "POST", body: { runId: r.answer.runId, rating: 1 } })).status).toBe(404);
    expect((await as("mia", "/api/assistant/feedback", { method: "POST", body: { runId: r.answer.runId, rating: 5 } })).status).toBe(400);
    expect((await as("mia", "/api/assistant/usage")).status).toBe(403);
    const u = await as("ada", "/api/assistant/usage");
    expect(u.status, JSON.stringify(u.data)).toBe(200);
    expect(u.data.totals.requests).toBeGreaterThanOrEqual(7);
    expect(u.data.totals.people).toBe(2);
    expect(u.data.totals.tokens).toBe(u.data.totals.requests * 90);
    expect(u.data.byModel.map((/** @type {any} */ m) => m.label)).toContain("Llama 4 Scout");
    expect(u.data.byPerson.map((/** @type {any} */ p) => p.name)).toEqual(expect.arrayContaining(["mia", "ada"]));
    expect(u.data.satisfaction).toMatchObject({ up: 0, down: 1, share: 0, reasons: [{ reason: "Missed the integration section", n: 1 }] });
    expect(u.data.byDay.at(-1).requests).toBe(u.data.totals.requests);
  }, SLOW);
});
