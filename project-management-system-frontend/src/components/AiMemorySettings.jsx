// Settings → Ask AI memory (everyone): whether Ask AI may remember how you work, and what it remembers. Off until
// you turn it on; turning it off forgets everything. Each note is in your words and shown to Ask AI as your
// preferences; it never keeps passwords, keys or other people's contact details (checked by the server,
// src/data/memory.js). Backend: src/threads.js (/api/me/ai-memory).
/** @import { Prefs } from '../data/roles' */
import { useEffect, useState } from "react";
import { Brain, Trash2 } from "lucide-react";
import { api } from "../data/api";
import { BRAND } from "../data/brand";
import { MAX_MEMORIES, MEMORY_CHARS } from "../data/memory";
import { Section } from "./SettingsParts";

/**
 * @param {{ prefs: Prefs; setPref: (k: "aiMemory", v: "on" | "off") => Promise<void> }} props
 */
export default function AiMemorySettings({ prefs, setPref }) {
  const [memories, setMemories] = useState(/** @type {{ id: string; text: string }[] | null} */ (null));
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const on = prefs.aiMemory === "on";
  const load = () =>
    api("/me/ai-memory")
      .then((r) => setMemories(/** @type {{ memories: { id: string; text: string }[] }} */ (r).memories))
      .catch(() => setMemories([]));
  useEffect(() => {
    load();
  }, [on]);
  /** @param {() => Promise<unknown>} fn */
  const act = async (fn) => {
    setError("");
    try {
      await fn();
      await load();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work");
      return false;
    }
  };
  return (
    <Section icon={<Brain size={18} />} title={`${BRAND.assistantName} memory`} sub={`Let ${BRAND.assistantName} remember how you like to work, such as when you report or how you like answers written. Only you see it.`}>
      <label className="aiset-switch">
        <input
          type="checkbox"
          checked={on}
          onChange={async (e) => {
            if (!e.target.checked && memories?.length && !window.confirm(`Turn memory off? ${BRAND.assistantName} forgets the ${memories.length} ${memories.length === 1 ? "thing" : "things"} it remembers.`)) return;
            await setPref("aiMemory", e.target.checked ? "on" : "off");
          }}
        />
        <span>
          <b>Remember my preferences</b>
          <small>{on ? `On. You can also say "remember that…" in ${BRAND.assistantName}, and confirm it.` : "Off: nothing is remembered between conversations."}</small>
        </span>
      </label>
      {on && (
        <>
          <ul className="aimem-list">
            {(memories ?? []).map((m) => (
              <li key={m.id}>
                <input
                  defaultValue={m.text}
                  maxLength={MEMORY_CHARS}
                  aria-label="What to remember"
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v && v !== m.text) act(() => api(`/me/ai-memory/${m.id}`, "PATCH", { text: v }));
                  }}
                />
                <button type="button" className="btn btn-ghost sm" aria-label={`Forget "${m.text}"`} onClick={() => act(() => api(`/me/ai-memory/${m.id}`, "DELETE"))}>
                  <Trash2 size={14} />
                </button>
              </li>
            ))}
          </ul>
          {(memories?.length ?? 0) < MAX_MEMORIES && (
            <form
              className="aimem-add"
              onSubmit={async (e) => {
                e.preventDefault();
                if (draft.trim() && (await act(() => api("/me/ai-memory", "POST", { text: draft })))) setDraft("");
              }}
            >
              <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={MEMORY_CHARS} placeholder="e.g. I report to the steering committee on Mondays" aria-label="Something to remember" />
              <button className="btn btn-primary sm" type="submit" disabled={!draft.trim()}>
                Remember
              </button>
            </form>
          )}
          <p className="muted aiset-note">Never passwords, keys, email addresses or phone numbers.</p>
        </>
      )}
      {error && <p className="ask-action-warn">{error}</p>}
    </Section>
  );
}
