// Ask AI, phase (g) (docs/assistant-plan.md): conversations that stay, and memory (migration 0034).
//   - Each answer is saved to the person's thread (a new one for a new conversation); the next question continues
//     it, with the last turns read back on the server.
//   - Sharing a thread with named members of the workspace is checked against every work item its answers drew on
//     (`touched`): only people who can see them all may be given it, and opening it checks again.
//   GET    /api/assistant/threads               own threads and those shared with me
//   GET    /api/assistant/threads/:id           its messages
//   PATCH  /api/assistant/threads/:id           { title?, pinned? } (own)
//   DELETE /api/assistant/threads/:id           (own)
//   POST   /api/assistant/threads/:id/share     { with: [userId] } (own; [] stops sharing)
//   GET    /api/me/ai-memory                    { on, memories }
//   POST   /api/me/ai-memory                    { text } (memory must be on)
//   PATCH  /api/me/ai-memory/:id                { text }
//   DELETE /api/me/ai-memory/:id
/** @typedef {import("./workitems").ItemContext} ItemContext */
import { HttpError, body, json } from "./http";
import { newToken } from "./auth";
import { itemAccess, viewersOf } from "./access";
import { MAX_MEMORIES, memoryProblem } from "../../project-management-system-frontend/src/data/memory";
import { BRAND } from "../../project-management-system-frontend/src/data/brand";

const KEY = /\b[A-Z][A-Z0-9]{1,9}-\d{1,7}\b/g;
/** Work item keys in a text (what a thread's answers drew on). @param {string} text */
export const keysIn = (text) => [...new Set(text.match(KEY) ?? [])].slice(0, 500);

/** Whether memory is on for this person (their preferences). @param {ItemContext} c */
export async function memoryOn(c) {
  if (c.guest) return false;
  const r = /** @type {{ prefs: string } | null} */ (await c.db.prepare("SELECT prefs FROM users WHERE id = ?").bind(c.me.id).first());
  try {
    return JSON.parse(r?.prefs ?? "{}").aiMemory === "on";
  } catch {
    return false;
  }
}
/** This person's memories, newest last. @param {ItemContext} c */
export async function memoriesOf(c) {
  return /** @type {{ id: string; text: string; updated_at: string }[]} */ ((await c.db.prepare("SELECT id, text, updated_at FROM ai_memories WHERE user_id = ? ORDER BY created_at").bind(c.me.id).all()).results);
}

/** A thread this person may open: their own, or shared with them. @param {ItemContext} c @param {string} id */
async function threadFor(c, id) {
  const t = /** @type {any} */ (await c.db.prepare("SELECT * FROM ai_threads WHERE id = ?").bind(id).first());
  if (!t) return null;
  const own = t.user_id === c.me.id;
  if (!own && !JSON.parse(t.shared_with).includes(c.me.id)) return null;
  return { ...t, own };
}

/**
 * The last turns of the person's own thread, for the model (instead of what the browser sends).
 * @param {ItemContext} c
 * @param {string} threadId
 * @returns {Promise<{ q: string; a: string }[] | null>}  null when it isn't theirs
 */
export async function threadHistory(c, threadId) {
  const t = await threadFor(c, threadId);
  if (!t || !t.own) return null;
  const rows = /** @type {{ role: string; content: string }[]} */ ((await c.db.prepare("SELECT role, content FROM ai_messages WHERE thread_id = ? ORDER BY id DESC LIMIT 8").bind(threadId).all()).results).reverse();
  /** @type {{ q: string; a: string }[]} */ const out = [];
  for (let i = 0; i < rows.length - 1; i++) if (rows[i].role === "user" && rows[i + 1].role === "assistant") out.push({ q: rows[i].content, a: rows[i + 1].content });
  return out.slice(-4);
}

/**
 * Saves a question and its answer to the person's thread: `threadId` is their own thread, or (with `create`) the
 * id the new one gets.
 * @param {ItemContext} c
 * @param {{ threadId: string; create: boolean; question: string; answer: Record<string, any>; touched: string[]; runId: string; context: Record<string, unknown>; skill?: string | null }} t
 */
export async function saveTurn(c, t) {
  const id = t.threadId;
  if (t.create) {
    const title = (t.skill || t.question).replace(/\s+/g, " ").trim().slice(0, 120) || "Conversation";
    await c.db.prepare("INSERT INTO ai_threads (id, user_id, title, context, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").bind(id, c.me.id, title, JSON.stringify(t.context), c.now, c.now).run();
  }
  // What the panel needs to show the answer again (not the proposals' live state: their cards are fetched).
  const { text, sources, tables, actions, unverified, modelLabel, route, tools, ms } = t.answer;
  const payload = JSON.stringify({ sources, tables, actions: (actions ?? []).map((/** @type {any} */ a) => ({ id: a.id, title: a.title })), unverified, modelLabel, route, tools: (tools ?? []).length, ms, ...(t.skill ? { skill: t.skill } : {}) }).slice(0, 290000);
  await c.db.batch([
    c.db.prepare("INSERT INTO ai_messages (thread_id, role, content, created_at) VALUES (?, 'user', ?, ?)").bind(id, t.question.slice(0, 20000), c.now),
    c.db.prepare("INSERT INTO ai_messages (thread_id, role, content, payload, touched, run_id, created_at) VALUES (?, 'assistant', ?, ?, ?, ?, ?)").bind(id, String(text ?? "").slice(0, 20000), payload.startsWith("{") ? payload : "{}", JSON.stringify(t.touched), t.runId, c.now),
    c.db.prepare("UPDATE ai_threads SET updated_at = ? WHERE id = ?").bind(c.now, id),
  ]);
  return id;
}

/**
 * The people (of those given) who can't see every work item the keys name.
 * @param {ItemContext} c
 * @param {string[]} userIds
 * @param {string[]} keys
 */
async function cantSee(c, userIds, keys) {
  if (!keys.length || !userIds.length) return [];
  const viewers = await viewersOf(c.db, userIds);
  /** @type {string[]} */ const out = [];
  for (const uid of userIds) {
    const v = viewers.get(uid);
    if (!v) {
      out.push(uid);
      continue;
    }
    // The rule picks what someone can see; an unknown (NULL, an item with no assignee) counts as not seen.
    const a = itemAccess(v, "w");
    const marks = keys.map(() => "?").join(", ");
    const hidden = /** @type {{ n: number } | null} */ (await c.db.prepare(`SELECT COUNT(*) AS n FROM work_items w JOIN systems s ON s.id = w.system_id WHERE s.key || '-' || w.number IN (${marks}) AND NOT COALESCE(${a.sql}, FALSE)`).bind(...keys, ...a.args).first());
    if (Number(hidden?.n ?? 0) > 0) out.push(uid);
  }
  return out;
}
/** Every key a thread's answers drew on. @param {ItemContext} c @param {string} threadId */
async function touchedBy(c, threadId) {
  const rows = /** @type {{ touched: string }[]} */ ((await c.db.prepare("SELECT touched FROM ai_messages WHERE thread_id = ? AND role = 'assistant'").bind(threadId).all()).results);
  return [...new Set(rows.flatMap((r) => /** @type {string[]} */ (JSON.parse(r.touched))))];
}

/**
 * @param {ItemContext} c
 * @param {string} path
 * @param {string} method
 * @returns {Promise<Response | null>}
 */
export async function threadsApi(c, path, method) {
  if (path.startsWith("/api/me/ai-memory")) return memoryApi(c, path, method);
  if (!path.startsWith("/api/assistant/threads")) return null;
  if (c.guest) throw new HttpError(403, "View-only links don't keep conversations");
  if (path === "/api/assistant/threads" && method === "GET") {
    const rows = /** @type {any[]} */ ((await c.db.prepare("SELECT t.id, t.user_id, t.title, t.pinned, t.shared_with, t.updated_at, u.name AS owner FROM ai_threads t LEFT JOIN users u ON u.id = t.user_id ORDER BY t.pinned DESC, t.updated_at DESC LIMIT 200").all()).results);
    const mine = rows.filter((r) => r.user_id === c.me.id || JSON.parse(r.shared_with).includes(c.me.id));
    return json({ threads: mine.map((r) => ({ id: r.id, title: r.title, pinned: !!r.pinned, updatedAt: r.updated_at, own: r.user_id === c.me.id, ...(r.user_id === c.me.id ? { sharedWith: JSON.parse(r.shared_with) } : { owner: r.owner }) })) });
  }
  const m = path.match(/^\/api\/assistant\/threads\/([a-f0-9]{16})(\/share)?$/);
  if (!m) return null;
  const t = await threadFor(c, m[1]);
  if (!t) throw new HttpError(404, "Not found");
  if (!m[2] && method === "GET") {
    // Someone it was shared with: only while they can still see everything it drew on.
    if (!t.own && (await cantSee(c, [c.me.id], await touchedBy(c, t.id))).length) throw new HttpError(403, "This conversation draws on work items you can't see", "thread_hidden");
    const rows = /** @type {any[]} */ ((await c.db.prepare("SELECT role, content, payload, run_id, created_at FROM ai_messages WHERE thread_id = ? ORDER BY id").bind(t.id).all()).results);
    const owner = t.own ? null : /** @type {{ name: string } | null} */ (await c.db.prepare("SELECT name FROM users WHERE id = ?").bind(t.user_id).first())?.name ?? "someone";
    return json({ id: t.id, title: t.title, pinned: !!t.pinned, own: t.own, ...(owner ? { owner } : {}), context: JSON.parse(t.context), messages: rows.map((r) => ({ role: r.role, content: r.content, ...(r.role === "assistant" ? { ...JSON.parse(r.payload), runId: r.run_id } : {}), at: r.created_at })) });
  }
  if (!t.own) throw new HttpError(403, "Only whoever started this conversation can change it");
  if (!m[2] && method === "PATCH") {
    const b = /** @type {{ title?: unknown; pinned?: unknown }} */ (await body(c.req));
    if (b.title !== undefined) {
      const title = String(b.title).replace(/\s+/g, " ").trim().slice(0, 120);
      if (!title) throw new HttpError(400, "Give it a name");
      await c.db.prepare("UPDATE ai_threads SET title = ? WHERE id = ?").bind(title, t.id).run();
    }
    if (b.pinned !== undefined) await c.db.prepare("UPDATE ai_threads SET pinned = ? WHERE id = ?").bind(b.pinned ? 1 : 0, t.id).run();
    return json({ ok: true });
  }
  if (!m[2] && method === "DELETE") {
    await c.db.prepare("DELETE FROM ai_threads WHERE id = ?").bind(t.id).run();
    return json({ ok: true });
  }
  if (m[2] && method === "POST") {
    const b = /** @type {{ with?: unknown }} */ (await body(c.req));
    const ids = [...new Set((Array.isArray(b.with) ? b.with : []).map(String))].filter((u) => u !== c.me.id).slice(0, 50);
    // Members of this workspace only.
    const members = ids.length ? /** @type {{ id: string; name: string }[]} */ ((await c.db.prepare(`SELECT u.id, u.name FROM users u JOIN workspace_members m ON m.user_id = u.id WHERE u.id IN (${ids.map(() => "?").join(", ")}) AND u.deactivated_at IS NULL`).bind(...ids).all()).results) : [];
    const unknown = ids.filter((u) => !members.some((x) => x.id === u));
    if (unknown.length) throw new HttpError(400, "Share only with people in this workspace");
    const blocked = await cantSee(c, ids, await touchedBy(c, t.id));
    if (blocked.length) throw new HttpError(409, `Not shared: ${members.filter((x) => blocked.includes(x.id)).map((x) => x.name).join(", ")} can't see some of the work items it draws on`, "share_refused");
    await c.db.prepare("UPDATE ai_threads SET shared_with = ? WHERE id = ?").bind(JSON.stringify(ids), t.id).run();
    await c.audit("assistant_thread_shared", null, { title: t.title, with: members.map((x) => x.name) });
    return json({ ok: true, sharedWith: ids });
  }
  throw new HttpError(405, "Method not allowed");
}

/** @param {ItemContext} c @param {string} path @param {string} method */
async function memoryApi(c, path, method) {
  if (c.guest) throw new HttpError(403, "View-only links have no memory");
  if (path === "/api/me/ai-memory" && method === "GET") return json({ on: await memoryOn(c), memories: (await memoriesOf(c)).map((x) => ({ id: x.id, text: x.text, updatedAt: x.updated_at })) });
  const m = path.match(/^\/api\/me\/ai-memory(?:\/([a-f0-9]{16}))?$/);
  if (!m) return null;
  /** @param {unknown} v */
  const check = (v) => {
    const text = String(v ?? "").trim();
    const why = memoryProblem(text);
    if (why) throw new HttpError(400, why, "memory_refused");
    return text;
  };
  if (!m[1] && method === "POST") {
    if (!(await memoryOn(c))) throw new HttpError(409, `Turn memory on first, in Settings → ${BRAND.assistantName} memory`, "memory_off");
    const text = check(/** @type {{ text?: unknown }} */ (await body(c.req)).text);
    const n = /** @type {{ n: number } | null} */ (await c.db.prepare("SELECT COUNT(*) AS n FROM ai_memories WHERE user_id = ?").bind(c.me.id).first());
    if (Number(n?.n ?? 0) >= MAX_MEMORIES) throw new HttpError(409, `${BRAND.assistantName} remembers up to ${MAX_MEMORIES} things: delete one first`);
    const id = newToken().slice(0, 16);
    await c.db.prepare("INSERT INTO ai_memories (id, user_id, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").bind(id, c.me.id, text, c.now, c.now).run();
    return json({ id, text }, 201);
  }
  if (!m[1]) throw new HttpError(405, "Method not allowed");
  const own = await c.db.prepare("SELECT 1 FROM ai_memories WHERE id = ? AND user_id = ?").bind(m[1], c.me.id).first();
  if (!own) throw new HttpError(404, "Not found");
  if (method === "PATCH") {
    const text = check(/** @type {{ text?: unknown }} */ (await body(c.req)).text);
    await c.db.prepare("UPDATE ai_memories SET text = ?, updated_at = ? WHERE id = ?").bind(text, c.now, m[1]).run();
    return json({ ok: true });
  }
  if (method === "DELETE") {
    await c.db.prepare("DELETE FROM ai_memories WHERE id = ?").bind(m[1]).run();
    return json({ ok: true });
  }
  throw new HttpError(405, "Method not allowed");
}
