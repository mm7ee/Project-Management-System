// Ask AI, phase (e) (docs/assistant-plan.md): the model registry (ai_models, migration 0032) and how a model is
// called. Workers AI models run on the AI binding; external ones (Anthropic, OpenAI, Google) through Cloudflare AI
// Gateway on the same binding (`{ gateway: { id } }`, Unified Billing: no provider keys in PMS), in the OpenAI chat
// completions shape, which parseToolCalls and parseText already read.
//   GET   /api/assistant/models          the choices for the panel's picker: Auto, the slots, the usable models
//   GET   /api/platform/ai/models        the whole registry (Platform Administrators)
//   POST  /api/platform/ai/models        add a model
//   PATCH /api/platform/ai/models/:id    change one (turn it on or off, its strengths, prices, position…)
/** @typedef {import("./workitems").ItemContext} ItemContext */
/** @typedef {import("../../project-management-system-frontend/src/data/models").ModelEntry} ModelEntry */
/** @typedef {import("../../project-management-system-frontend/src/data/models").Slot} Slot */
import { HttpError, body, json } from "./http";
import { PICKS, SLOTS, SLOT_INFO, chainFor, routeSlot, usable } from "../../project-management-system-frontend/src/data/models";
import { modelAllowed } from "../../project-management-system-frontend/src/data/governance";
import { loadSettings } from "./governance";

/** The model when the registry can't be read (and the one before it existed). */
export const FALLBACK_MODEL = /** @type {ModelEntry} */ ({ id: "llama-4-scout", provider: "workers-ai", model: "@cf/meta/llama-4-scout-17b-16e-instruct", label: "Llama 4 Scout", strengths: ["balanced", "extraction"], context: 131000, costIn: 0.27, costOut: 0.85, toolCalling: true, onCloudflare: true, enabled: true, position: 10 });

/** @param {any} r @returns {ModelEntry} */
const fromRow = (r) => ({
  id: r.id,
  provider: r.provider,
  model: r.model,
  label: r.label,
  strengths: JSON.parse(r.strengths),
  context: r.context === null ? null : Number(r.context),
  costIn: r.cost_in === null ? null : Number(r.cost_in),
  costOut: r.cost_out === null ? null : Number(r.cost_out),
  toolCalling: !!r.tool_calling,
  onCloudflare: !!r.on_cloudflare,
  enabled: !!r.enabled,
  position: Number(r.position),
  ...(r.note ? { note: r.note } : {}),
});
/** The registry, in order. @param {D1Database} db @returns {Promise<ModelEntry[]>} */
export async function loadModels(db) {
  const rows = await db
    .prepare("SELECT * FROM ai_models ORDER BY position, id")
    .all()
    .catch(() => null);
  return rows ? /** @type {any[]} */ (rows.results).map(fromRow) : [FALLBACK_MODEL];
}

/**
 * Whether this person's organisation lets data go to providers outside Cloudflare: off until its administrators
 * allow it (Settings → AI).
 * @param {ItemContext} c
 */
export async function externalAllowed(c) {
  return (await loadSettings(c.db)).allowExternal;
}

/**
 * The models this person may use: on for the platform, calling tools, on Cloudflare unless the organisation allows
 * others, not switched off by the organisation, and open to their role.
 * @param {ItemContext} c
 */
export async function usableModels(c) {
  const [all, s] = await Promise.all([loadModels(c.db), loadSettings(c.db)]);
  // Empty when the organisation leaves this role no model: the request is refused, not answered by another.
  return all.filter((m) => usable(m, { externalAllowed: s.allowExternal }) && modelAllowed(s, m.id, c.me.role));
}

/**
 * The models to try for a request, in order, and why: a model the person picked (then the balanced ones if it
 * fails), a slot, or Auto's choice.
 * @param {ModelEntry[]} list  usable models
 * @param {string | undefined} pick  "auto", a slot, or a model id
 * @param {Parameters<typeof routeSlot>[0]} request
 * @returns {{ chain: ModelEntry[]; slot: Slot | null; reason: string; pick: string }}
 */
export function chooseModels(list, pick, request) {
  const chosen = pick && pick !== "auto" ? list.find((m) => m.id === pick) : undefined;
  if (chosen) return { chain: [chosen, ...chainFor("balanced", list).filter((m) => m !== chosen)].slice(0, 3), slot: null, reason: "your choice", pick: chosen.id };
  if (pick && /** @type {readonly string[]} */ (SLOTS).includes(pick) && pick !== "extraction") return { chain: chainFor(/** @type {Slot} */ (pick), list), slot: /** @type {Slot} */ (pick), reason: "your choice", pick };
  const r = routeSlot(request);
  return { chain: chainFor(r.slot, list), slot: r.slot, reason: r.reason, pick: "auto" };
}

/**
 * Something with `run(model, input)` that sends a model id to the right place: Workers AI ids (@cf/…) to the
 * binding, external ones through AI Gateway. What the tools get as `x.ai`.
 * @param {Env} env
 * @returns {Ai}
 */
export function modelRunner(env) {
  const ai = /** @type {Ai} */ (env.AI);
  return {
    run: (model, input) => (model.startsWith("@cf/") ? ai.run(model, input) : ai.run(model, input, { gateway: { id: env.AI_GATEWAY ?? "default" } })),
    ...(ai.toMarkdown ? { toMarkdown: ai.toMarkdown.bind(ai) } : {}),
  };
}

/** What a request cost, in US dollars, when the model has prices. @param {ModelEntry} m @param {{ input: number; output: number }} u */
export const costOf = (m, u) => (m.costIn === null || m.costOut === null ? null : Math.round(((u.input * m.costIn + u.output * m.costOut) / 1e6) * 1e6) / 1e6);

/**
 * @param {ItemContext} c
 * @param {string} path
 * @param {string} method
 * @returns {Promise<Response | null>}
 */
export async function assistantModelsApi(c, path, method) {
  if (path !== "/api/assistant/models" || method !== "GET") return null;
  const list = await usableModels(c);
  return json({
    picks: PICKS.map((p) => ({ id: p, label: p === "auto" ? "Auto" : SLOT_INFO[p].label, hint: p === "auto" ? "Picks the model for each question" : SLOT_INFO[p].hint })),
    models: list.map((m) => ({ id: m.id, label: m.label, provider: m.provider, onCloudflare: m.onCloudflare, strengths: m.strengths, context: m.context, costIn: m.costIn, costOut: m.costOut })),
    externalAllowed: await externalAllowed(c),
  });
}

const PROVIDERS = ["workers-ai", "anthropic", "openai", "google"];
/**
 * The registry, for Platform Administrators (their own session; checked by platformApi before this is called).
 * @param {TenantDatabase} db  the owner
 * @param {Request} req
 * @param {string} path
 * @param {string} method
 * @param {(action: string, target: string, detail: Record<string, unknown>) => Promise<void>} log
 * @param {string} by  the administrator
 * @returns {Promise<Response | null>}
 */
export async function platformModelsApi(db, req, path, method, log, by) {
  const m = path.match(/^\/api\/platform\/ai\/models(?:\/([a-z0-9][a-z0-9.-]{1,59}))?$/);
  if (!m) return null;
  if (!m[1] && method === "GET") return json({ models: await loadModels(db), slots: SLOTS, providers: PROVIDERS });
  const b = /** @type {Record<string, unknown>} */ (await body(req));
  /** @param {boolean} partial */
  const clean = (partial) => {
    /** @type {Record<string, unknown>} */ const out = {};
    const has = (/** @type {string} */ k) => !partial || b[k] !== undefined;
    if (has("label")) {
      const v = String(b.label ?? "").trim();
      if (!v || v.length > 60) throw new HttpError(400, "Give the model a name, up to 60 characters");
      out.label = v;
    }
    if (has("model")) {
      const v = String(b.model ?? "").trim();
      if (v.length < 3 || v.length > 120 || /\s/.test(v)) throw new HttpError(400, "Give the provider's model id");
      out.model = v;
    }
    if (has("strengths")) {
      const v = Array.isArray(b.strengths) ? [...new Set(b.strengths.map(String))] : [];
      if (v.some((s) => !(/** @type {readonly string[]} */ (SLOTS).includes(s)))) throw new HttpError(400, `Strengths are ${SLOTS.join(", ")}`);
      out.strengths = JSON.stringify(v);
    }
    for (const [k, col] of /** @type {const} */ ([["costIn", "cost_in"], ["costOut", "cost_out"], ["context", "context"]])) {
      if (b[k] === undefined) continue;
      if (b[k] === null || b[k] === "") out[col] = null;
      else {
        const n = Number(b[k]);
        if (!Number.isFinite(n) || n < 0 || (k === "context" && (!Number.isInteger(n) || n === 0))) throw new HttpError(400, `${k} must be a positive number`);
        out[col] = n;
      }
    }
    for (const [k, col] of /** @type {const} */ ([["toolCalling", "tool_calling"], ["enabled", "enabled"]])) if (b[k] !== undefined) out[col] = b[k] ? 1 : 0;
    if (b.position !== undefined) {
      const n = Number(b.position);
      if (!Number.isInteger(n) || n < 0 || n > 10000) throw new HttpError(400, "position must be a whole number from 0 to 10000");
      out.position = n;
    }
    if (b.note !== undefined) out.note = b.note === null || b.note === "" ? null : String(b.note).slice(0, 300);
    return out;
  };
  const now = new Date().toISOString();
  if (!m[1] && method === "POST") {
    const id = String(b.id ?? "").trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9.-]{1,59}$/.test(id)) throw new HttpError(400, "The id: lower-case letters, digits, dots and dashes");
    const provider = String(b.provider ?? "");
    if (!PROVIDERS.includes(provider)) throw new HttpError(400, `The provider: ${PROVIDERS.join(", ")}`);
    const v = clean(false);
    if (provider === "workers-ai" && !String(v.model).startsWith("@cf/")) throw new HttpError(400, "A Workers AI model id starts with @cf/");
    if (provider !== "workers-ai" && !String(v.model).includes("/")) throw new HttpError(400, "An external model id is provider/model, as AI Gateway names it");
    if (await db.prepare("SELECT 1 FROM ai_models WHERE id = ?").bind(id).first()) throw new HttpError(409, "There's already a model with that id");
    await db
      .prepare("INSERT INTO ai_models (id, provider, model, label, strengths, context, cost_in, cost_out, tool_calling, on_cloudflare, enabled, position, note, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, provider, v.model, v.label, v.strengths, v.context ?? null, v.cost_in ?? null, v.cost_out ?? null, v.tool_calling ?? 1, provider === "workers-ai" ? 1 : 0, v.enabled ?? 0, v.position ?? 100, v.note ?? null, now, by)
      .run();
    await log("platform_ai_model_added", id, { model: v.model, provider });
    return json({ id }, 201);
  }
  if (m[1] && method === "PATCH") {
    const row = await db.prepare("SELECT provider FROM ai_models WHERE id = ?").bind(m[1]).first();
    if (!row) throw new HttpError(404, "Not found");
    const v = clean(true);
    const keys = Object.keys(v);
    if (keys.length) {
      await db
        .prepare(`UPDATE ai_models SET ${keys.map((k) => `${k} = ?`).join(", ")}, updated_at = ?, updated_by = ? WHERE id = ?`)
        .bind(...keys.map((k) => v[k]), now, by, m[1])
        .run();
      await log("platform_ai_model_changed", m[1], { changed: keys, ...(v.enabled !== undefined ? { enabled: !!v.enabled } : {}) });
    }
    return json((await loadModels(db)).find((x) => x.id === m[1]));
  }
  throw new HttpError(405, "Method not allowed");
}
