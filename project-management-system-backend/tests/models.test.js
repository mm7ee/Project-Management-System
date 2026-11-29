// Ask AI, phase (e): the model registry (migration 0032, src/models.js), Auto routing, the picker, falling back to
// the next model, and comparing answers, through the real Worker on PGlite (or the Neon dev branch with PMS_DB=dev)
// with a stand-in Workers AI that records which model each turn went to.
//   - Auto sends a short lookup to the fast model and an analysis to the reasoning one; a pick overrides it.
//   - A model that fails hands over to the next in its chain, and the answer says which answered.
//   - External models are never used while the organisation hasn't allowed them, even when the platform offers one.
//   - Only Platform Administrators change the registry; a comparison is offered no write tools.
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth.js";
import { purgeDueOrganizations } from "../src/platform.js";
import { testBackend, testDatabase, workerClient } from "./helpers/worker.js";

const url = testDatabase();
const tag = Date.now().toString(36);
const SLOW = url === "pglite" ? 120_000 : 900_000;
const PASSWORD = "Models-Test-Pass-47!";
const PLATFORM_TEMP = "Platform-Temp-Pass-47!";
const MODELS = { scout: "@cf/meta/llama-4-scout-17b-16e-instruct", flash: "@cf/zai-org/glm-4.7-flash", gemma: "@cf/google/gemma-4-26b-a4b-it" };

/** The 6-digit code an authenticator app shows for a base32 secret (RFC 6238). */
function totp(/** @type {string} */ secret) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of secret.replace(/=+$/, "").toUpperCase()) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((x) => parseInt(x, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
const events = (/** @type {unknown} */ text) =>
  String(text ?? "")
    .split("\n\n")
    .map((b) => b.replace(/^data:\s*/, "").trim())
    .filter(Boolean)
    .map((b) => JSON.parse(b));

describe("which model answers", () => {
  /** @type {Awaited<ReturnType<typeof testBackend>>} */ let backend;
  /** @type {any} */ let db;
  /** @type {ReturnType<typeof workerClient>} */ let api;
  const org = { id: `zzma${tag}`, code: `zz-ma-${tag}` };
  const id = (/** @type {string} */ p) => `${p}-${tag}`;
  let cookie = "";
  /** @type {any[]} */ let saved = [];
  /** Each model call: [model, options]. */
  /** @type {[string, any, any][]} */ let calls = [];
  /** Models that fail when called. */
  let failing = new Set();
  const ask = async (/** @type {Record<string, unknown>} */ body) => {
    calls = [];
    const r = await api.call("/api/assistant", { method: "POST", body, cookie });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    const ev = events(r.data);
    return { answer: ev.find((e) => e.type === "answer"), steps: ev.filter((e) => e.type === "step") };
  };

  beforeAll(async () => {
    backend = await testBackend(url);
    db = backend.sql;
    saved = await db`SELECT id, enabled FROM ai_models`;
    const [{ organization_id: source }] = await db`SELECT organization_id FROM tenancy_legacy`;
    const now = new Date().toISOString();
    await db.begin(async (/** @type {any} */ tx) => {
      await tx`INSERT INTO organizations (id, name, code, status, created_at, updated_at) VALUES (${org.id}, ${`Org ${org.code}`}, ${org.code}, 'active', ${now}, ${now})`;
      await tx`SELECT tenancy_seed_organization(${org.id}, ${source})`;
      await tx`INSERT INTO workspaces (id, organization_id, name, key, created_at, updated_at) VALUES (${`${org.id}-ws`}, ${org.id}, 'Projects', 'PRJ', ${now}, ${now})`;
      await tx`INSERT INTO accounts (id, username, name, role, password_hash, organization_id, org_admin, email) VALUES (${id("mia")}, ${id("mia")}, 'mia', 'manager', ${await hashPassword(PASSWORD)}, ${org.id}, 0, ${`mia-${tag}@example.test`})`;
      await tx`INSERT INTO workspace_members (organization_id, workspace_id, user_id, role, joined_at) VALUES (${org.id}, ${`${org.id}-ws`}, ${id("mia")}, 'manager', ${now})`;
      await tx`INSERT INTO platform_admins (id, username, name, password_hash, must_change_password, created_at) VALUES (${`pm-${tag}`}, ${`pm-${tag}`}, 'Platform Test', ${await hashPassword(PLATFORM_TEMP)}, 0, ${now})`;
    });
    api = workerClient(backend);
    api.env.AI.run = async (/** @type {string} */ model, /** @type {any} */ input, /** @type {any} */ options) => {
      calls.push([model, input, options]);
      if (failing.has(model)) throw new Error(`${model} is down`);
      return { response: `Answered by ${model}.` };
    };
    cookie = await api.signIn(id("mia"), PASSWORD);
  }, SLOW);

  afterAll(async () => {
    if (!db) return;
    // The registry is the platform's: put back what the test changed.
    for (const r of saved) await db`UPDATE ai_models SET enabled = ${r.enabled} WHERE id = ${r.id}`;
    await db`DELETE FROM ai_models WHERE id = ${`test-${tag}`}`;
    await db`DELETE FROM platform_admins WHERE id = ${`pm-${tag}`}`;
    await db`UPDATE organizations SET status = 'archived', delete_after = '2000-01-01T00:00:00.000Z' WHERE id = ${org.id}`;
    await purgeDueOrganizations(backend.root);
    await backend.close();
  }, SLOW);

  it("the picker offers Auto, the slots and the models this person may use", async () => {
    const r = await api.call("/api/assistant/models", { cookie });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    expect(r.data.picks.map((/** @type {any} */ p) => p.id)).toEqual(["auto", "fast", "balanced", "reasoning", "long"]);
    expect(r.data.models.map((/** @type {any} */ m) => m.id)).toEqual(["llama-4-scout", "glm-4.7-flash", "gemma-4-26b"]);
    expect(r.data.externalAllowed).toBe(false);
  }, SLOW);

  it("Auto: a short lookup goes to the fast model, an analysis to the reasoning one; a pick overrides it", async () => {
    let r = await ask({ question: "Which projects are blocked?" });
    expect(calls[0][0]).toBe(MODELS.flash);
    expect(r.answer).toMatchObject({ model: MODELS.flash, modelLabel: "GLM 4.7 Flash", route: { pick: "auto", slot: "fast", reason: "a short lookup" } });
    r = await ask({ question: "Why is the payroll project late, and what should we do about it?" });
    expect(calls[0][0]).toBe(MODELS.gemma);
    expect(r.answer.route).toMatchObject({ slot: "reasoning", reason: "analysis" });
    r = await ask({ question: "Which projects are blocked?", model: "balanced" });
    expect(calls[0][0]).toBe(MODELS.scout);
    r = await ask({ question: "Which projects are blocked?", model: "gemma-4-26b" });
    expect(r.answer).toMatchObject({ modelId: "gemma-4-26b", route: { pick: "gemma-4-26b", reason: "your choice" } });
    // Workers AI models run on the binding, not through the gateway.
    expect(calls[0][2]).toBeUndefined();
  }, SLOW);

  it("a model that fails hands over to the next, and the answer says so", async () => {
    failing = new Set([MODELS.flash]);
    const r = await ask({ question: "Which projects are blocked?" });
    failing = new Set();
    expect(calls.map((c) => c[0])).toEqual([MODELS.flash, MODELS.scout]);
    expect(r.steps.map((s) => s.label)).toContain("GLM 4.7 Flash didn't answer: Llama 4 Scout is taking over");
    expect(r.answer).toMatchObject({ model: MODELS.scout, failed: ["GLM 4.7 Flash"] });
    const [row] = await db`SELECT detail FROM activity WHERE action = 'assistant_asked' AND user_id = ${id("mia")} ORDER BY id DESC LIMIT 1`;
    expect(JSON.parse(typeof row.detail === "string" ? row.detail : JSON.stringify(row.detail))).toMatchObject({ model: MODELS.scout, pick: "auto", slot: "fast", failedModels: ["GLM 4.7 Flash"] });
  }, SLOW);

  it("Workers AI's daily limit: no other model is tried, and people are told plainly, not 'try again'", async () => {
    const run = api.env.AI.run;
    api.env.AI.run = async (/** @type {string} */ model, /** @type {any} */ input) => {
      calls.push([model, input, undefined]);
      throw new Error("InferenceUpstreamError: 4006: you have used up your daily free allocation of 10,000 neurons");
    };
    calls = [];
    const r = await api.call("/api/assistant", { method: "POST", body: { question: "Which projects are blocked?" }, cookie });
    const ev = events(r.data);
    expect(calls).toHaveLength(1);
    expect(ev.filter((e) => e.type === "step")).toEqual([]);
    expect(ev.at(-1)).toMatchObject({ type: "error", code: "ai_quota", message: expect.stringContaining("today's usage limit") });
    // The earlier answer shares the limit: it says the same.
    api.env.AI.run = async () => {
      throw new Error("4006: you have used up your daily free allocation of 10,000 neurons");
    };
    const old = await api.call("/api/ask", { method: "POST", body: { question: "Hi" }, cookie });
    expect(old.status).toBe(503);
    expect(old.data.code).toBe("ai_quota");
    api.env.AI.run = run;
  }, SLOW);

  it("a comparison is offered no write tools", async () => {
    await ask({ question: "Which projects are blocked?" });
    expect(calls[0][1].tools.map((/** @type {any} */ t) => t.function.name)).toContain("create_work_items");
    const r = await ask({ question: "Which projects are blocked?", model: "balanced", compare: true });
    expect(r.answer.compare).toBe(true);
    expect(calls[0][1].tools.map((/** @type {any} */ t) => t.function.name)).not.toContain("create_work_items");
  }, SLOW);

  it("the app's own database role can read the registry but not change it", async () => {
    await expect(
      db.begin(async (/** @type {any} */ tx) => {
        await tx`SET LOCAL ROLE pulse_app`;
        expect((await tx`SELECT COUNT(*)::int AS n FROM ai_models`)[0].n).toBeGreaterThan(0);
        await tx`UPDATE ai_models SET enabled = 1`;
      }),
    ).rejects.toThrow(/permission denied/);
  }, SLOW);

  it("only Platform Administrators change the registry; an external model stays unused until the organisation allows it", async () => {
    expect((await api.call("/api/platform/ai/models", { cookie })).status).toBe(401);
    const first = await api.call("/api/platform/login", { method: "POST", body: { username: `pm-${tag}`, password: PLATFORM_TEMP } });
    const ok = await api.call("/api/platform/login/code", { method: "POST", body: { ticket: first.data.ticket, code: totp(first.data.setup.secret) } });
    expect(ok.status, JSON.stringify(ok.data)).toBe(200);
    const pcall = (/** @type {string} */ path, /** @type {{ method?: string; body?: unknown }} */ o = {}) => api.call(path, { ...o, cookie: /** @type {string} */ (ok.cookie) });
    const list = await pcall("/api/platform/ai/models");
    expect(list.status).toBe(200);
    expect(list.data.models.find((/** @type {any} */ m) => m.id === "claude-sonnet-5.5")).toMatchObject({ provider: "anthropic", onCloudflare: false, enabled: false });
    // Turned on by the platform: still not offered, because the organisation hasn't allowed external providers.
    const on = await pcall("/api/platform/ai/models/claude-sonnet-5.5", { method: "PATCH", body: { enabled: true } });
    expect(on.data.enabled).toBe(true);
    expect((await api.call("/api/assistant/models", { cookie })).data.models.map((/** @type {any} */ m) => m.id)).not.toContain("claude-sonnet-5.5");
    await ask({ question: "Why is the payroll project late?", model: "claude-sonnet-5.5" });
    expect(calls.every((c) => c[0].startsWith("@cf/"))).toBe(true);
    // A new Workers AI model, and checks on what's added.
    expect((await pcall("/api/platform/ai/models", { method: "POST", body: { id: `test-${tag}`, provider: "workers-ai", model: "not-a-cf-id", label: "Test" } })).status).toBe(400);
    expect((await pcall("/api/platform/ai/models", { method: "POST", body: { id: `test-${tag}`, provider: "workers-ai", model: "@cf/test/model", label: "Test", strengths: ["sorcery"] } })).status).toBe(400);
    const add = await pcall("/api/platform/ai/models", { method: "POST", body: { id: `test-${tag}`, provider: "workers-ai", model: "@cf/test/model", label: "Test model", strengths: ["fast"], position: 1, enabled: true } });
    expect(add.status, JSON.stringify(add.data)).toBe(201);
    // It now leads the fast chain.
    const r = await ask({ question: "Which projects are blocked?" });
    expect(calls[0][0]).toBe("@cf/test/model");
    expect(r.answer.modelLabel).toBe("Test model");
    const [log] = await db`SELECT action FROM platform_activity WHERE target = ${`test-${tag}`}`;
    expect(log.action).toBe("platform_ai_model_added");
  }, SLOW);
});
