// Ask AI, phase (e) (docs/assistant-plan.md): which model answers. Shared by the Worker (src/models.js) and the panel.
//   - The registry (ai_models, migration 0032) lists the models the platform offers: Workers AI by default, external
//     providers (Anthropic, OpenAI, Google, through Cloudflare AI Gateway) off until a Platform Administrator turns
//     one on and the organisation allows data to leave Cloudflare (phase f).
//   - The person picks Auto (the default), a slot (Fast, Balanced, Deep reasoning, Long documents), or a model.
//   - Auto: rules choose the slot from the request; each slot has a chain of models, and a model that fails or times
//     out hands over to the next.

/** The slots the picker offers, with what each is for. */
export const SLOTS = /** @type {const} */ (["fast", "balanced", "reasoning", "long", "extraction"]);
/** @type {Record<Slot, { label: string; hint: string }>} */
export const SLOT_INFO = {
  fast: { label: "Fast", hint: "Quick lookups" },
  balanced: { label: "Balanced", hint: "Most questions" },
  reasoning: { label: "Deep reasoning", hint: "Analysis, forecasts, plans" },
  long: { label: "Long documents", hint: "Reading and comparing documents" },
  extraction: { label: "Extraction", hint: "Tables from documents" },
};
/** The choices in the picker besides specific models; extraction is chosen by Auto, not by people. */
export const PICKS = /** @type {const} */ (["auto", "fast", "balanced", "reasoning", "long"]);

const ANALYSIS = /\b(why|analy[sz]e|analysis|forecast|predict|compare|comparison|trend|plan|planning|prioriti[sz]e|recommend|should we|risk of|root cause|what if|trade-?offs?|estimate|bottleneck|explain)\b/i;
const DOCUMENTS = /\b(document|brs|bss|pcn|spec|specification|requirements?|release notes|minutes|meeting notes|contract|policy|section|version)\b/i;
const LOOKUP = /^(what|which|who|when|where|is|are|does|do|how many|list|show|find)\b/i;

/**
 * Auto's choice of slot for a request, and why (shown under the answer).
 * @param {{ question: string; skill?: { id: string; context?: string } | null; section?: string; document?: boolean }} r
 * @returns {{ slot: Slot; reason: string }}
 */
export function routeSlot(r) {
  const q = r.question.trim();
  const id = r.skill?.id ?? "";
  if (id.startsWith("extract_") || id === "traceability") return { slot: "extraction", reason: "an extraction" };
  if (["compare_versions", "doc_summary"].includes(id) || r.document) return { slot: "long", reason: "reading documents" };
  if (["forecast", "steering_brief", "gate_check", "stage_times", "off_track", "breakdown", "suggest_assignee"].includes(id)) return { slot: "reasoning", reason: "analysis" };
  if (ANALYSIS.test(q) || q.length > 400) return { slot: "reasoning", reason: "analysis" };
  if (DOCUMENTS.test(q) || r.section === "docs") return { slot: "long", reason: "about documents" };
  if (q.length <= 90 && LOOKUP.test(q)) return { slot: "fast", reason: "a short lookup" };
  return { slot: "balanced", reason: "a general question" };
}

/**
 * The models to try for a slot, in order: those made for it (by their position), then the balanced ones, then any
 * other that can call tools. Only usable models (on, tool calling, and on Cloudflare unless external ones are
 * allowed) are given.
 * @param {Slot} slot
 * @param {ModelEntry[]} usable
 * @returns {ModelEntry[]}
 */
export function chainFor(slot, usable) {
  const byPos = [...usable].sort((a, b) => a.position - b.position);
  const out = /** @type {ModelEntry[]} */ ([]);
  for (const m of [...byPos.filter((m) => m.strengths.includes(slot)), ...byPos.filter((m) => m.strengths.includes("balanced")), ...byPos]) if (!out.includes(m)) out.push(m);
  return out.slice(0, 3);
}

/**
 * Whether a model may be used for a person's request.
 * @param {ModelEntry} m
 * @param {{ externalAllowed: boolean }} o
 */
export const usable = (m, o) => m.enabled && m.toolCalling && (m.onCloudflare || o.externalAllowed);

/**
 * A model as the registry describes it.
 * @typedef {Object} ModelEntry
 * @property {string} id  the registry's id (llama-4-scout)
 * @property {"workers-ai" | "anthropic" | "openai" | "google"} provider
 * @property {string} model  the provider's id (@cf/meta/…, anthropic/claude-…)
 * @property {string} label
 * @property {Slot[]} strengths
 * @property {number | null} context  tokens
 * @property {number | null} costIn  US dollars per million input tokens
 * @property {number | null} costOut
 * @property {boolean} toolCalling
 * @property {boolean} onCloudflare  data stays on Cloudflare
 * @property {boolean} enabled
 * @property {number} position
 * @property {string} [note]
 */
/** @typedef {typeof SLOTS[number]} Slot */
