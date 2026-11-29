// The Ask AI panel's saved conversations (backend src/threads.js): one's own (pinned first, then the latest) and
// those shared with one. Open one to read it again, or carry on with it (one's own); pin, rename, share or delete.
// Sharing names people in the workspace; the server refuses anyone who can't see every work item the answers drew on.
/** @import { User } from '../data/roles' */
import { useEffect, useState } from "react";
import { Pin, PinOff, Share2, Trash2, Pencil, Users } from "lucide-react";
import { api } from "../data/api";

/**
 * @typedef {{ id: string; title: string; pinned: boolean; updatedAt: string; own: boolean; sharedWith?: string[]; owner?: string }} ThreadRow
 */

/**
 * @param {{ users: User[]; me: User; current: string | null; onOpen: (id: string) => void; onDeleted: (id: string) => void }} props
 */
export default function AskThreads({ users, me, current, onOpen, onDeleted }) {
  const [threads, setThreads] = useState(/** @type {ThreadRow[] | null} */ (null));
  const [error, setError] = useState("");
  const [sharing, setSharing] = useState(/** @type {ThreadRow | null} */ (null));
  const [picked, setPicked] = useState(/** @type {string[]} */ ([]));
  const load = () =>
    api("/assistant/threads")
      .then((r) => setThreads(/** @type {{ threads: ThreadRow[] }} */ (r).threads))
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't load your conversations"));
  useEffect(() => {
    load();
  }, []);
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
  const when = (/** @type {string} */ iso) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  if (!threads) return <p className="muted ask-threads-empty">{error || "Loading…"}</p>;
  return (
    <div className="ask-threads">
      <p className="ask-skills-h">Your conversations</p>
      {error && <p className="ask-action-warn">{error}</p>}
      {threads.length === 0 && <p className="muted ask-threads-empty">Nothing yet: your questions and answers are kept here, so you can come back to them.</p>}
      <ul>
        {threads.map((t) => (
          <li key={t.id} className={t.id === current ? "on" : ""}>
            <button type="button" className="ask-thread-open" onClick={() => onOpen(t.id)}>
              <b>
                {t.pinned && <Pin size={12} aria-label="Pinned" />} {t.title}
              </b>
              <span className="muted">
                {when(t.updatedAt)}
                {!t.own && ` · shared by ${t.owner}`}
                {t.own && !!t.sharedWith?.length && ` · shared with ${t.sharedWith.length}`}
              </span>
            </button>
            {t.own && (
              <span className="ask-thread-tools">
                <button type="button" title={t.pinned ? "Unpin" : "Pin"} aria-label={t.pinned ? `Unpin ${t.title}` : `Pin ${t.title}`} onClick={() => act(() => api(`/assistant/threads/${t.id}`, "PATCH", { pinned: !t.pinned }))}>
                  {t.pinned ? <PinOff size={14} /> : <Pin size={14} />}
                </button>
                <button
                  type="button"
                  title="Rename"
                  aria-label={`Rename ${t.title}`}
                  onClick={() => {
                    const title = window.prompt("Name this conversation", t.title);
                    if (title && title.trim() && title !== t.title) act(() => api(`/assistant/threads/${t.id}`, "PATCH", { title }));
                  }}
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  title="Share"
                  aria-label={`Share ${t.title}`}
                  onClick={() => {
                    setSharing(t);
                    setPicked(t.sharedWith ?? []);
                  }}
                >
                  <Share2 size={14} />
                </button>
                <button
                  type="button"
                  title="Delete"
                  aria-label={`Delete ${t.title}`}
                  onClick={async () => {
                    if (window.confirm(`Delete "${t.title}"? It can't be brought back.`) && (await act(() => api(`/assistant/threads/${t.id}`, "DELETE")))) onDeleted(t.id);
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </span>
            )}
            {sharing?.id === t.id && (
              <div className="ask-thread-share">
                <p className="muted">
                  <Users size={13} aria-hidden="true" /> Share with people in this workspace. Only those who can see every work item it draws on can be given it.
                </p>
                <div className="ask-thread-people">
                  {users
                    .filter((u) => u.id !== me.id)
                    .map((u) => (
                      <label key={u.id}>
                        <input type="checkbox" checked={picked.includes(u.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, u.id] : picked.filter((x) => x !== u.id))} /> {u.name}
                      </label>
                    ))}
                </div>
                <div className="ask-action-buttons">
                  <button type="button" className="btn btn-primary sm" onClick={async () => (await act(() => api(`/assistant/threads/${t.id}/share`, "POST", { with: picked }))) && setSharing(null)}>
                    {picked.length ? `Share with ${picked.length}` : "Stop sharing"}
                  </button>
                  <button type="button" className="btn btn-ghost sm" onClick={() => setSharing(null)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
