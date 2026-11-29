// Ask AI, phase (g): saved conversations and memory (migration 0034, src/threads.js), through the real Worker on
// PGlite (or the Neon dev branch with PMS_DB=dev) and a scripted stand-in model.
//   - Each answer is saved; the next question in the thread is answered with the saved turns; someone else's
//     thread can't be continued, renamed or deleted.
//   - Sharing is refused for anyone who can't see a work item the answers drew on, and checked again on opening.
//   - Memory is off until turned on; what's remembered reaches the assistant; credentials and contact details are
//     refused; the assistant proposes a memory only when it's on; turning memory off forgets.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth.js";
import { purgeDueOrganizations } from "../src/platform.js";
import { testBackend, testDatabase, workerClient } from "./helpers/worker.js";

const url = testDatabase();
const tag = Date.now().toString(36);
const SLOW = url === "pglite" ? 120_000 : 900_000;
const PASSWORD = "Threads-Test-Pass-47!";
const events = (/** @type {unknown} */ text) =>
  String(text ?? "")
    .split("\n\n")
    .map((b) => b.replace(/^data:\s*/, "").trim())
    .filter(Boolean)
    .map((b) => JSON.parse(b));

describe("conversations and memory", () => {
  /** @type {Awaited<ReturnType<typeof testBackend>>} */ let backend;
  /** @type {any} */ let db;
  /** @type {ReturnType<typeof workerClient>} */ let api;
  const org = { id: `zzta${tag}`, code: `zz-ta-${tag}` };
  const people = { ada: { orgAdmin: 1, role: "admin" }, mia: { orgAdmin: 0, role: "manager" }, tom: { orgAdmin: 0, role: "manager" } };
  const id = (/** @type {string} */ p) => `${p}-${tag}`;
  /** @type {Record<string, string>} */ const cookie = {};
  const as = (/** @type {string} */ who, /** @type {string} */ path, /** @type {{ method?: string; body?: unknown }} */ o = {}) => api.call(path, { ...o, cookie: cookie[who] });
  /** @type {any[]} */ let chats = [];
  let systemId = "";
  let secretKey = "";
  const call = (/** @type {string} */ name, /** @type {Record<string, unknown>} */ args) => ({ tool_calls: [{ id: `c-${name}`, function: { name, arguments: args } }] });
  const ask = async (/** @type {string} */ who, /** @type {Record<string, unknown>} */ body, /** @type {Record<string, unknown>[]} */ steps = []) => {
    chats = [];
    let n = 0;
    api.env.AI.run = async (/** @type {string} */ _m, /** @type {any} */ input) => {
      chats.push(input);
      return steps[n++] ?? { response: `Answer to: ${String(input.messages.at(-1)?.content ?? "").slice(0, 40)}` };
    };
    const r = await as(who, "/api/assistant", { method: "POST", body });
    expect(r.status, JSON.stringify(r.data)).toBe(200);
    return events(r.data).find((e) => e.type === "answer");
  };

  beforeAll(async () => {
    backend = await testBackend(url);
    db = backend.sql;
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
    for (const p of Object.keys(people)) cookie[p] = await api.signIn(id(p), PASSWORD);
    const p = await as("ada", "/api/systems", { method: "POST", body: { name: `Payroll ${tag}`, key: "THR", status: "WIP", startedAt: "2026-09-01", dueAt: "2027-03-01" } });
    systemId = p.data.id;
    const level = await as("ada", "/api/security-levels", { method: "POST", body: { name: `Board ${tag}`, roles: [], people: [] } });
    const secret = await as("ada", "/api/items", { method: "POST", body: { systemId, type: "TASK", summary: "Board pay review", priority: "HIGH", securityLevel: level.data.id } });
    secretKey = secret.data.key;
    await as("ada", "/api/items", { method: "POST", body: { systemId, type: "TASK", summary: "Email payslips", priority: "HIGH" } });
  }, SLOW);

  afterAll(async () => {
    if (!db) return;
    await db`UPDATE organizations SET status = 'archived', delete_after = '2000-01-01T00:00:00.000Z' WHERE id = ${org.id}`;
    await purgeDueOrganizations(backend.root);
    await backend.close();
  }, SLOW);

  it("an answer is saved; the next question continues the thread from what was saved", async () => {
    const first = await ask("mia", { question: "Which projects are blocked?" });
    expect(first.threadId).toMatch(/^[a-f0-9]{16}$/);
    const list = await as("mia", "/api/assistant/threads");
    expect(list.data.threads).toEqual([expect.objectContaining({ id: first.threadId, title: "Which projects are blocked?", own: true, pinned: false })]);
    // The browser sends no history: the server reads the thread.
    const second = await ask("mia", { question: "And the overdue ones?", threadId: first.threadId });
    expect(second.threadId).toBe(first.threadId);
    expect(chats[0].messages.map((/** @type {any} */ m) => m.content)).toContain("Which projects are blocked?");
    const t = await as("mia", `/api/assistant/threads/${first.threadId}`);
    expect(t.data.messages.map((/** @type {any} */ m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(t.data.messages[3]).toMatchObject({ content: expect.stringContaining("Answer to"), runId: second.runId });
    // Someone else can't continue it: their question starts a thread of their own.
    const other = await ask("tom", { question: "Hi", threadId: first.threadId });
    expect(other.threadId).not.toBe(first.threadId);
    expect(chats[0].messages.map((/** @type {any} */ m) => m.content)).not.toContain("Which projects are blocked?");
    expect((await as("tom", `/api/assistant/threads/${first.threadId}`)).status).toBe(404);
  }, SLOW);

  it("rename, pin and delete: only one's own", async () => {
    const a = await ask("mia", { question: "Something to rename" });
    expect((await as("tom", `/api/assistant/threads/${a.threadId}`, { method: "PATCH", body: { title: "Mine now" } })).status).toBe(404);
    expect((await as("mia", `/api/assistant/threads/${a.threadId}`, { method: "PATCH", body: { title: "Payroll questions", pinned: true } })).status).toBe(200);
    const list = (await as("mia", "/api/assistant/threads")).data.threads;
    expect(list[0]).toMatchObject({ id: a.threadId, title: "Payroll questions", pinned: true });
    expect((await as("mia", `/api/assistant/threads/${a.threadId}`, { method: "DELETE" })).status).toBe(200);
    expect((await as("mia", `/api/assistant/threads/${a.threadId}`)).status).toBe(404);
    expect(Number((await db`SELECT COUNT(*)::int AS n FROM ai_messages WHERE thread_id = ${a.threadId}`)[0].n)).toBe(0);
  }, SLOW);

  it("sharing: refused for someone who can't see what the answers drew on; checked again on opening", async () => {
    // Ada's answer drew on the restricted item.
    const secret = await ask("ada", { question: "What's on the board?" }, [call("search_items", { pql: "project = THR" })]);
    const no = await as("ada", `/api/assistant/threads/${secret.threadId}/share`, { method: "POST", body: { with: [id("mia")] } });
    expect(no.status).toBe(409);
    expect(no.data.error).toContain("mia can't see some of the work items");
    // One that drew only on what Mia can see.
    const plain = await ask("ada", { question: "Which projects are blocked?" });
    expect((await as("ada", `/api/assistant/threads/${plain.threadId}/share`, { method: "POST", body: { with: [id("mia")] } })).status).toBe(200);
    const seen = await as("mia", `/api/assistant/threads/${plain.threadId}`);
    expect(seen.status).toBe(200);
    expect(seen.data.own).toBe(false);
    expect((await as("mia", "/api/assistant/threads")).data.threads.find((/** @type {any} */ t) => t.id === plain.threadId)).toMatchObject({ own: false, owner: "ada" });
    // Shared, it's still Ada's: Mia can't change it.
    expect((await as("mia", `/api/assistant/threads/${plain.threadId}`, { method: "DELETE" })).status).toBe(403);
    // Only with people in the workspace.
    expect((await as("ada", `/api/assistant/threads/${plain.threadId}/share`, { method: "POST", body: { with: ["nobody"] } })).status).toBe(400);
    // Checked again on opening: if what it drew on becomes restricted, Mia can't open it.
    await db`UPDATE ai_messages SET touched = ${JSON.stringify([secretKey])} WHERE thread_id = ${plain.threadId} AND role = 'assistant'`;
    const later = await as("mia", `/api/assistant/threads/${plain.threadId}`);
    expect(later.status).toBe(403);
    expect(later.data.code).toBe("thread_hidden");
  }, SLOW);

  it("memory: off until turned on; refused for secrets and contact details; reaches the assistant; turning it off forgets", async () => {
    expect((await as("mia", "/api/me/ai-memory")).data).toEqual({ on: false, memories: [] });
    expect((await as("mia", "/api/me/ai-memory", { method: "POST", body: { text: "I report on Mondays" } })).data.code).toBe("memory_off");
    // Off: the assistant isn't offered `remember`.
    await ask("mia", { question: "Remember that I report on Mondays" });
    expect(chats[0].tools.map((/** @type {any} */ t) => t.function.name)).not.toContain("remember");
    const prefs = (await as("mia", "/api/data")).data.me?.prefs ?? {};
    expect((await as("mia", "/api/me/prefs", { method: "PUT", body: { ...prefs, aiMemory: "on" } })).status).toBe(200);
    for (const bad of ["My password is hunter2hunter", "Email the report to boss@example.com", "Call me on +263 77 123 4567"]) {
      const r = await as("mia", "/api/me/ai-memory", { method: "POST", body: { text: bad } });
      expect(r.status, bad).toBe(400);
      expect(r.data.code).toBe("memory_refused");
    }
    expect((await as("mia", "/api/me/ai-memory", { method: "POST", body: { text: "I report to the steering committee on Mondays" } })).status).toBe(201);
    // It reaches the assistant, as preferences; and `remember` is offered.
    await ask("mia", { question: "Draft my update" });
    expect(chats[0].messages[0].content).toContain("- I report to the steering committee on Mondays");
    expect(chats[0].tools.map((/** @type {any} */ t) => t.function.name)).toContain("remember");
    // The assistant proposes one; it's saved only when confirmed.
    const p = await ask("mia", { question: "Remember I like bullet summaries" }, [call("remember", { text: "Use bullet summaries" })]);
    expect(p.actions[0]).toMatchObject({ tool: "remember", title: "Remember this about how you work" });
    expect((await as("mia", "/api/me/ai-memory")).data.memories).toHaveLength(1);
    expect((await as("mia", `/api/assistant/actions/${p.actions[0].id}/confirm`, { method: "POST" })).data.status).toBe("done");
    expect((await as("mia", "/api/me/ai-memory")).data.memories.map((/** @type {any} */ m) => m.text)).toEqual(["I report to the steering committee on Mondays", "Use bullet summaries"]);
    // Someone else's memories are theirs.
    expect((await as("tom", "/api/me/ai-memory")).data.memories).toEqual([]);
    // Off: forgotten.
    expect((await as("mia", "/api/me/prefs", { method: "PUT", body: { ...prefs, aiMemory: "off" } })).status).toBe(200);
    expect((await as("mia", "/api/me/ai-memory")).data).toEqual({ on: false, memories: [] });
  }, SLOW);
});
