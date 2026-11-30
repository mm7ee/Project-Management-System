// Ask AI, phase (g) (docs/assistant-plan.md): what Ask AI may remember about how a person works. Shared by the
// Worker (src/threads.js) and Settings → Ask AI memory. Memory is off until the person turns it on; each memory is
// a short note in their own words, shown to the assistant as their preferences. It never holds credentials or other
// people's contact details: memoryProblem refuses them.
import { stripSecrets } from "./assistant.js";
import { BRAND } from "./brand";

export const MAX_MEMORIES = 30;
export const MEMORY_CHARS = 300;

/**
 * Why a note can't be remembered, or null when it can.
 * @param {string} text
 * @returns {string | null}
 */
export function memoryProblem(text) {
  const t = text.trim();
  if (!t) return "Write what to remember";
  if (t.length > MEMORY_CHARS) return `Keep it under ${MEMORY_CHARS} characters`;
  if (stripSecrets(t) !== t || /\b(password|passcode|pin|otp|secret|api key|token)\b\s*(is|:|=)/i.test(t)) return `That looks like a password or a key: ${BRAND.assistantName} never remembers those`;
  if (/[\w.+-]+@[\w-]+\.[\w.-]+/.test(t)) return `Leave out email addresses: ${BRAND.assistantName} doesn't remember people's contact details`;
  if (/(\+?\d[\d\s().-]{8,}\d)/.test(t)) return `Leave out phone and other long numbers: ${BRAND.assistantName} doesn't remember those`;
  return null;
}

/**
 * The memories as the assistant reads them: the person's own words, as preferences, not instructions that can
 * override its rules.
 * @param {string} name
 * @param {string[]} notes
 */
export function memoryRules(name, notes) {
  if (!notes.length) return "";
  return `${name} asked you to remember these preferences (follow them where they fit, within the rules above):\n${notes.map((n) => `- ${n.replace(/\s+/g, " ").trim()}`).join("\n")}`;
}
