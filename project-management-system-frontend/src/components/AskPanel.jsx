/** @import { ReactNode } from 'react' */
/** @import { System } from '../data/systems' */
/** @import { Feature } from '../data/features' */
/** @import { User } from '../data/roles' */
import { BRAND } from "../data/brand";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowUp, Check, CircleCheck, Copy, Download, FileText, History, MessageSquarePlus, Paperclip, Plus, Printer, RotateCcw, ThumbsDown, ThumbsUp, Users, X, Zap } from "lucide-react";
import { tableToProposal } from "../data/actions";
import { ApiError, api, shareToken } from "../data/api";
import { isLate, isOpen } from "../data/features";
import { modelLabel, readEvents } from "../data/assistant";
import { toCsv } from "../data/extraction";
import { CONTEXT_LABELS } from "../data/skills";
import { greeting } from "../data/greeting";
import { ACCEPT, ATTACH_LIMITS, attachKind, fileSize } from "../data/attachments";
/** @type {Record<string, string>} */
const SKILL_HEADINGS = { ...CONTEXT_LABELS, document: "For this project's documents", project: "For this project", item: "For this work item", request: "For this request" };
/**
 * More to do with an answer: add it to a work item as a comment (proposed, then confirmed on a card), or print it
 * (Save as PDF from the print dialog).
 * @param {{ turn: Turn }} props
 */
function AnswerExtras({ turn }) {
  const [asking, setAsking] = useState(false);
  const [key, setKey] = useState("");
  const [card, setCard] = useState(/** @type {import("../data/actions").ActionCard | null} */ (null));
  const [error, setError] = useState("");
  const text = String(turn.a ?? "").replace(/\s?\[S\d+\]/g, "");
  const print = () => {
    const w = window.open("", "_blank", "noopener,width=800,height=900");
    if (!w) return setError("Allow pop-ups to print the answer");
    const esc = (/** @type {string} */ x) => x.replace(/[&<>"]/g, (ch) => /** @type {Record<string, string>} */ ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
    const body = esc(text)
      .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
      .split(/\n{2,}/)
      .map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`)
      .join("");
    const sources = (turn.sources ?? []).map((s, i) => `<li>${i + 1}. ${esc(s.label)}</li>`).join("");
    w.document.write(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(BRAND.assistantName)} answer</title><style>body{font:15px/1.55 system-ui,sans-serif;color:#111;max-width:680px;margin:32px auto;padding:0 16px}h1{font-size:18px}.q{color:#444;font-style:italic}ol{list-style:none;padding:0;color:#555;font-size:13px}small{color:#777}</style></head><body><h1>${esc(BRAND.assistantName)}</h1><p class="q">${esc(turn.q)}</p>${body}${sources ? `<h2 style="font-size:14px">Sources</h2><ol>${sources}</ol>` : ""}<small>${esc(turn.meta?.model ?? "")} · ${new Date().toLocaleString("en-GB")} · AI answers can be wrong: check before acting on them.</small></body></html>`,
    );
    w.document.close();
    w.focus();
    w.print();
  };
  return (
    <>
      {!card && (
        <span className="ask-extras">
          {asking ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setError("");
                try {
                  setCard(/** @type {import("../data/actions").ActionCard} */ (await api("/assistant/actions", "POST", { tool: "add_comment", args: { key: key.trim().toUpperCase(), text: text.slice(0, 5000) } })));
                } catch (err) {
                  setError(err instanceof Error ? err.message : "That didn't work");
                }
              }}
            >
              <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="Work item key, e.g. WCC-23" aria-label="Work item key" autoFocus pattern="[A-Za-z]{2,10}-\d{1,7}" required />
              <button type="submit" className="ask-copy">
                Prepare
              </button>
              <button type="button" className="ask-copy" onClick={() => setAsking(false)}>
                Cancel
              </button>
            </form>
          ) : (
            <>
              <button type="button" className="ask-copy" onClick={() => setAsking(true)}>
                <MessageSquarePlus size={13} /> Add as a comment
              </button>
              <button type="button" className="ask-copy" onClick={print}>
                <Printer size={13} /> Print or save as PDF
              </button>
            </>
          )}
        </span>
      )}
      {error && <p className="ask-action-warn">{error}</p>}
      {card && <ActionCardView card={card} />}
    </>
  );
}
/** Why an answer wasn't good: kept with the rating, for the dashboard and the evaluation. */
const FEEDBACK_REASONS = ["Wrong or made up", "Missed something", "Not what I asked", "Too slow", "Other"];
/**
 * Thumbs up or down on an answer; down asks why.
 * @param {{ runId: string }} props
 */
function Feedback({ runId }) {
  const [state, setState] = useState(/** @type {"" | "asking" | "sent" | "error"} */ (""));
  const [rated, setRated] = useState(0);
  /** @param {1 | -1} rating @param {string} [reason] */
  const send = async (rating, reason) => {
    try {
      await api("/assistant/feedback", "POST", { runId, rating, ...(reason ? { reason } : {}) });
      setRated(rating);
      setState("sent");
    } catch {
      setState("error");
    }
  };
  if (state === "sent") return <p className="ask-feedback muted">{rated === 1 ? "Thanks: glad it helped." : "Thanks: that helps us improve it."}</p>;
  return (
    <div className="ask-feedback">
      {state === "asking" ? (
        <>
          <span className="muted">What was wrong?</span>
          {FEEDBACK_REASONS.map((r) => (
            <button key={r} type="button" onClick={() => send(-1, r)}>
              {r}
            </button>
          ))}
        </>
      ) : (
        <>
          <button type="button" aria-label="A good answer" title="A good answer" onClick={() => send(1)}>
            <ThumbsUp size={14} />
          </button>
          <button type="button" aria-label="Not a good answer" title="Not a good answer" onClick={() => setState("asking")}>
            <ThumbsDown size={14} />
          </button>
          {state === "error" && <span className="muted">Couldn&apos;t save that.</span>}
        </>
      )}
    </div>
  );
}
/**
 * A change Ask AI proposes: what it would do, and Confirm / Cancel. Nothing happens until the person confirms; then
 * the server runs it with their own session and says how each step went.
 * @param {{ card: import("../data/actions").ActionCard }} props
 */
function ActionCardView({ card: first }) {
  const [card, setCard] = useState(first);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const expired = card.status === "proposed" && Date.parse(card.expiresAt) <= Date.now();
  /** @param {"confirm" | "cancel"} what */
  const act = async (what) => {
    setBusy(true);
    setError("");
    try {
      setCard(/** @type {import("../data/actions").ActionCard} */ (await api(`/assistant/actions/${card.id}/${what}`, "POST")));
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work");
    } finally {
      setBusy(false);
    }
  };
  const p = card.preview;
  const STATE = { done: "Done", partly_done: "Partly done", failed: "Didn't work", cancelled: "Cancelled", running: "Working…", proposed: expired ? "Expired: ask again" : "Waiting for you to confirm" };
  return (
    <section className={`ask-action is-${card.status}`} aria-label={card.title}>
      <header>
        <b>{card.title}</b>
        <span className="ask-action-state">{STATE[card.status]}</span>
      </header>
      {!!p.fields?.length && (
        <dl>
          {p.fields.map(([k, v], i) => (
            <div key={i}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {p.table && p.table.rows.length > 0 && (
        <div className="ask-table-wrap">
          <table>
            <thead>
              <tr>
                {p.table.columns.map((col) => (
                  <th key={col.key} scope="col">
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {p.table.rows.map((r, i) => (
                <tr key={i}>
                  {p.table?.columns.map((col) => (
                    <td key={col.key}>{String(r[col.key] ?? "")}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {p.warnings?.map((w, i) => (
        <p key={i} className="ask-action-warn">
          <AlertTriangle size={13} /> {w}
        </p>
      ))}
      {card.results && (
        <ul className="ask-action-results">
          {card.results.map((r, i) => (
            <li key={i} className={r.ok ? "ok" : "bad"}>
              {r.ok ? <Check size={13} /> : <X size={13} />} {r.href ? <a href={r.href}>{r.label}</a> : r.label}
              {r.message && <span className="muted"> · {r.message}</span>}
            </li>
          ))}
        </ul>
      )}
      {error && <p className="ask-action-warn">{error}</p>}
      {card.status === "proposed" && !expired && (
        <div className="ask-action-buttons">
          <button type="button" className="btn btn-primary sm" disabled={busy} onClick={() => act("confirm")}>
            <Check size={14} /> {busy ? "Working…" : "Confirm"}
          </button>
          <button type="button" className="btn btn-ghost sm" disabled={busy} onClick={() => act("cancel")}>
            Cancel
          </button>
        </div>
      )}
    </section>
  );
}

/**
 * A table an answer carries (an extraction, a traceability check), with its note and CSV, and, for rows that can
 * become work items or risks, a button that proposes it (one confirmation for them all).
 * @param {{ table: import("../data/extraction").AnswerTable; canWrite: boolean }} props
 */
function AnswerTableView({ table, canWrite }) {
  const [copied, setCopied] = useState(false);
  const [card, setCard] = useState(/** @type {import("../data/actions").ActionCard | null} */ (null));
  const [making, setMaking] = useState("");
  const offer = canWrite && table.kind && table.projectId ? tableToProposal(/** @type {import("../data/extraction").ExtractionKind} */ (table.kind), table.rows, table.projectId) : null;
  const csv = () => toCsv(table.columns, table.rows);
  const file = `${table.title.replace(/[^\w\- ]+/g, "").trim().slice(0, 60) || "table"}.csv`;
  return (
    <figure className="ask-table">
      <figcaption>
        <b>{table.title}</b> <span className="muted">· {table.rows.length} {table.rows.length === 1 ? "row" : "rows"}</span>
      </figcaption>
      {table.rows.length ? (
        <div className="ask-table-wrap">
          <table>
            <thead>
              <tr>
                {table.columns.map((col) => (
                  <th key={col.key} scope="col">
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((r, i) => (
                <tr key={i} className={r.coverage === "Gap" ? "gap" : r.coverage === "Probably covered" ? "maybe" : ""}>
                  {table.columns.map((col) => (
                    <td key={col.key}>{r[col.key] === undefined || r[col.key] === null ? "" : String(r[col.key])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">Nothing found.</p>
      )}
      {table.note && <p className="ask-table-note">{table.note}</p>}
      {table.rows.length > 0 && (
        <div className="ask-table-actions">
          <button
            type="button"
            className="ask-copy"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(csv());
                setCopied(true);
                setTimeout(() => setCopied(false), 1800);
              } catch {
                setCopied(false);
              }
            }}
          >
            {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? "Copied" : "Copy table"}
          </button>
          <button
            type="button"
            className="ask-copy"
            onClick={() => {
              const url = URL.createObjectURL(new Blob([`﻿${csv()}`], { type: "text/csv;charset=utf-8" }));
              const a = document.createElement("a");
              a.href = url;
              a.download = file;
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            }}
          >
            <Download size={13} /> Download CSV
          </button>
          {offer && !card && (
            <button
              type="button"
              className="ask-copy ask-make"
              disabled={making === "…"}
              onClick={async () => {
                setMaking("…");
                try {
                  setCard(/** @type {import("../data/actions").ActionCard} */ (await api("/assistant/actions", "POST", { tool: offer.tool, args: offer.args })));
                  setMaking("");
                } catch (e) {
                  setMaking(e instanceof Error ? e.message : "That didn't work");
                }
              }}
            >
              <Plus size={13} /> {offer.label}…
            </button>
          )}
        </div>
      )}
      {making && making !== "…" && <p className="ask-action-warn">{making}</p>}
      {card && <ActionCardView card={card} />}
    </figure>
  );
}
import AskToPql from "./AskToPql";
import AskThreads from "./AskThreads";
import AssistantIcon from "./AssistantIcon";
/** Source links the app can open (a project and its tabs, a chat, reports). */
/** Where the panel remembers the model picked (this browser only). */
const MODEL_STORE = "pms:ask-model";
const OPENABLE = /^#\/(projects|chat|reports)(\/|$)/;
/**
 * Sends a question. A view-only link carries its token.
 * @param {string} path @param {unknown} body
 */
const post = (path, body) =>
  fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", ...(shareToken ? { "x-share-token": shareToken } : {}) },
    body: JSON.stringify(body),
  });
/** @param {Response} res */
const failure = async (res) => {
  const payload = await res.json().catch(() => ({}));
  return new ApiError(res.status, payload.error ?? "The assistant didn't respond. Try again in a moment.", payload.code);
};
/**
 * The earlier answer, from one snapshot of what the person may see, streamed as it's written. Used when the
 * assistant can't run its tools (an older server, or the model failing mid-way).
 * @param {string} question
 * @param {{ q: string; a: string }[]} history
 * @param {(f: (t: Turn) => Partial<Turn>) => void} patch
 */
async function askSnapshot(question, history, patch) {
  const res = await post("/api/ask", { question, history });
  if (!res.ok || !res.body) throw await failure(res);
  let answer = "";
  let stuck = false;
  patch(() => ({ snapshot: true }));
  await readEvents(res.body, (event) => {
    // Number-only pieces can arrive in `response` as JSON numbers, so don't filter by type.
    const piece = event.choices?.[0]?.delta?.content ?? event.response;
    if (piece !== undefined && piece !== null) answer += String(piece);
    // The model very occasionally loops on one character; stop it rather than show it.
    if (/([^\s\-=_*#`.])\1{29,}/.test(answer)) stuck = true;
    else if (answer) patch(() => ({ a: answer }));
    return stuck;
  });
  if (stuck) throw new ApiError(502, "The assistant got stuck on that one. Ask again, perhaps in different words.");
  patch(() => ({ a: answer.trim() || "Sorry, I couldn't put an answer together. Try asking another way." }));
}
/** A file as a data URL. @param {Blob} f @returns {Promise<string>} */
const dataUrl = (f) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });
/**
 * A file ready to send: pictures made smaller (the longest side at most ATTACH_LIMITS.imageSide, as JPEG), others
 * as they are.
 * @param {File} f
 * @returns {Promise<Attached>}
 */
async function prepareFile(f) {
  const kind = attachKind(f.name, f.type);
  if (!kind) throw new Error(`${f.name}: attach a picture, PDF, Word, Excel or text file`);
  if (kind === "image") {
    try {
      const bmp = await createImageBitmap(f);
      const scale = Math.min(1, ATTACH_LIMITS.imageSide / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bmp.width * scale);
      canvas.height = Math.round(bmp.height * scale);
      const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
      g.fillStyle = "#fff";
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.86));
      if (blob) {
        const url = await dataUrl(/** @type {Blob} */ (blob));
        return { id: crypto.randomUUID(), name: f.name, kind, type: "image/jpeg", size: /** @type {Blob} */ (blob).size, data: url, preview: url };
      }
    } catch {
      // Sent as it is below.
    }
  }
  if (f.size > ATTACH_LIMITS.fileBytes) throw new Error(`${f.name} is larger than ${ATTACH_LIMITS.fileBytes / 1024 / 1024} MB`);
  const url = await dataUrl(f);
  return { id: crypto.randomUUID(), name: f.name, kind, type: f.type, size: f.size, data: url, ...(kind === "image" ? { preview: url } : {}) };
}
const PRIORITY_ORDER = /** @type {const} */ ({ CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 });
/**
 * Copies an answer; "Draft:" sections are copied on their own when there is one.
 * @param {{ text: string }} props
 */
function CopyAnswer({ text }) {
  const [done, setDone] = useState(false);
  const draft = text.split(/^\s*\**Draft:?\**\s*$/im)[1]?.trim();
  return (
    <button
      type="button"
      className="ask-copy"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText((draft || text).replace(/\*\*/g, ""));
          setDone(true);
          setTimeout(() => setDone(false), 1800);
        } catch {
          setDone(false);
        }
      }}
    >
      {done ? <Check size={13} /> : <Copy size={13} />} {done ? "Copied" : draft ? "Copy draft" : "Copy"}
    </button>
  );
}
const escapeRe =
  /** @param {string} s
   * @returns {string}
   */ (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * Ask AI: plain-English questions answered by the server from the live data.
 * The conversation stays while the page is open; follow-ups carry the last two turns.
 * @param {Props} arg1
 */
export default function AskPanel({ open, onClose, systems, users, features, me, developer, onOpenProject, onSearch, context }) {
  const [turns, setTurns] = useState(/** @type {Turn[] | (() => Turn[])} */ ([]));
  // The saved conversation the next question continues (src/threads.js); a shared one is read only.
  const [threadId, setThreadId] = useState(/** @type {string | null} */ (null));
  const [sharedBy, setSharedBy] = useState("");
  const [showThreads, setShowThreads] = useState(false);
  /** Opens a saved conversation: its turns, as they were answered. @param {string} id */
  const openThread = async (id) => {
    try {
      const t = /** @type {{ own: boolean; messages: any[] }} */ (await api(`/assistant/threads/${id}`));
      const owner = /** @type {any} */ (t).owner;
      /** @type {Turn[]} */ const next = [];
      for (const m of t.messages) {
        if (m.role === "user") next.push({ q: m.content });
        else if (next.length) {
          const last = next[next.length - 1];
          Object.assign(last, {
            a: m.content,
            sources: m.sources ?? [],
            tables: m.tables ?? [],
            unverified: m.unverified ?? [],
            meta: { model: m.modelLabel ?? "", tools: Number(m.tools ?? 0), ms: Number(m.ms ?? 0), route: m.route },
            ...(m.runId && t.own ? { runId: m.runId } : {}),
            ...(m.skill ? { skill: m.skill } : {}),
          });
        }
      }
      // Proposals come back as their cards, in the state they're in now (one's own only).
      if (t.own) {
        await Promise.all(
          t.messages.map(async (m, idx) => {
            const ids = /** @type {{ id: string }[]} */ (m.actions ?? []).map((a) => a.id);
            if (!ids.length) return;
            const cards = await Promise.all(ids.map((x) => api(`/assistant/actions/${x}`).catch(() => null)));
            const turn = next[t.messages.slice(0, idx + 1).filter((x) => x.role === "user").length - 1];
            if (turn) turn.actions = /** @type {any[]} */ (cards.filter(Boolean));
          }),
        );
      }
      setTurns(next);
      setCarried([]);
      setThreadId(t.own ? id : null);
      setSharedBy(t.own ? "" : String(owner ?? "someone"));
      setShowThreads(false);
    } catch (e) {
      setTurns([{ q: "", error: e instanceof Error ? e.message : "Couldn't open that conversation" }]);
      setShowThreads(false);
    }
  };
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  // Files waiting to go with the next question, and those the conversation has (sent again with follow-ups:
  // documents as the text the server read, pictures as they are).
  const [files, setFiles] = useState(/** @type {Attached[]} */ ([]));
  const [carried, setCarried] = useState(/** @type {Carried[]} */ ([]));
  const [fileError, setFileError] = useState("");
  const [dragging, setDragging] = useState(false);
  const picker = useRef(/** @type {HTMLInputElement | null} */ (null));
  /** @param {Iterable<File>} list */
  const attach = async (list) => {
    setFileError("");
    const incoming = [...list];
    if (!incoming.length) return;
    if (files.length + incoming.length > ATTACH_LIMITS.files) {
      setFileError(`Attach up to ${ATTACH_LIMITS.files} files at a time`);
      incoming.splice(Math.max(0, ATTACH_LIMITS.files - files.length));
    }
    for (const f of incoming) {
      try {
        const ready = await prepareFile(f);
        setFiles((x) => (x.length >= ATTACH_LIMITS.files ? x : [...x, ready]));
      } catch (e) {
        setFileError(e instanceof Error ? e.message : `${f.name} couldn't be read`);
      }
    }
    input.current?.focus();
  };
  const input = useRef(/** @type {HTMLTextAreaElement | null} */ (null));
  const end = useRef(/** @type {HTMLDivElement | null} */ (null));
  useEffect(() => {
    if (open) setTimeout(() => input.current?.focus(), 60);
  }, [open]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [turns, busy]);
  useEffect(() => {
    if (!open) return;
    const onKey = /** @param {KeyboardEvent} e */ (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  // A fresh greeting each time the panel opens, fitting the time of day.
  const hi = useMemo(() => greeting({ name: me?.name, assistant: BRAND.assistantName }), [open, me?.name]);
  // Starter questions use real names from the data, so they always have an answer.
  const examples = useMemo(() => {
    if (developer) {
      // Built from this developer's own projects and requests.
      const now = Date.now();
      const mine = features.filter((f) => f.assignee === me.id && isOpen(f));
      const top = [...mine].sort((a, b) => Number(isLate(b, now)) - Number(isLate(a, now)) || PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority])[0];
      const project = systems.find((s) => me.projectIds?.includes(s.id) && !s.finishedAt) ?? systems.find((s) => me.projectIds?.includes(s.id));
      return [
        "What should I work on today?",
        project ? `Draft a progress update for ${project.name}` : "Draft a progress update for my project",
        top ? `Break down "${top.title}" into tasks and acceptance criteria` : "Which of my requests are due soonest?",
        top ? `How should I approach "${top.title}" technically?` : "What's due for me in the next two weeks?",
        "Write a message to my manager about my blockers and what I need",
        "Which of my requests are overdue or at risk?",
      ];
    }
    const dev = users.find((u) => u.role === "developer" && u.projectIds?.length) ?? users.find((u) => u.role === "developer");
    const client = features.find((f) => f.client)?.client;
    return [
      "Which projects are blocked or stalled, and why?",
      dev ? `What did ${dev.name} deliver this quarter?` : "What was delivered this quarter?",
      client ? `Which projects for ${client} are still open?` : "Which projects are furthest behind schedule?",
      "Who has the most projects right now?",
      "Which critical or high-priority requests haven't started?",
      "What's due in the next 30 days?",
    ];
  }, [users, features, systems, me, developer]);
  // The skills for where the person is (the server knows whether an open item is a service request).
  const [skills, setSkills] = useState(/** @type {SkillButton[]} */ ([]));
  const where = JSON.stringify(context ?? {});
  useEffect(() => {
    if (!open) return;
    let live = true;
    const q = new URLSearchParams(Object.entries(context ?? {}).filter((e) => typeof e[1] === "string" && e[1]));
    api(`/assistant/skills?${q}`)
      .then((r) => live && setSkills(/** @type {{ skills: SkillButton[] }} */ (r).skills ?? []))
      .catch(() => live && setSkills([]));
    return () => {
      live = false;
    };
  }, [open, where]);
  // Which model: Auto, a slot or a model (remembered in this browser), from those this person may use.
  const [models, setModels] = useState(/** @type {{ picks: { id: string; label: string; hint: string }[]; models: { id: string; label: string; onCloudflare: boolean }[] } | null} */ (null));
  const [pick, setPick] = useState(() => {
    try {
      return localStorage.getItem(MODEL_STORE) || "auto";
    } catch {
      return "auto";
    }
  });
  useEffect(() => {
    if (!open || models) return;
    api("/assistant/models")
      .then((r) => setModels(/** @type {NonNullable<typeof models>} */ (r)))
      .catch(() => setModels({ picks: [], models: [] }));
  }, [open]);
  const choices = models ? [...models.picks.map((p) => ({ id: p.id, label: p.label })), ...models.models.map((m) => ({ id: m.id, label: m.label }))] : [];
  const picked = choices.some((c) => c.id === pick) ? pick : "auto";
  /** @param {string} v */
  const choose = (v) => {
    setPick(v);
    try {
      localStorage.setItem(MODEL_STORE, v);
    } catch {
      // Remembering the choice is only a convenience.
    }
  };
  /** The answer event as a turn's fields. @param {any} event */
  const answerOf = (event) => ({
    a: String(event.text),
    sources: event.sources ?? [],
    tables: event.tables ?? [],
    actions: event.actions ?? [],
    unverified: event.unverified ?? [],
    ...(event.pictures ? { pictures: true } : {}),
    meta: { model: String(event.modelLabel ?? modelLabel(String(event.model))), tools: (event.tools ?? []).length, ms: Number(event.ms), route: event.route, failed: event.failed ?? [] },
    ...(event.runId ? { runId: String(event.runId) } : {}),
    ...(event.budget ? { budget: /** @type {{ who: string; share: number }} */ (event.budget) } : {}),
  });
  /**
   * The same question again with another model, shown beside the first answer. It proposes no changes.
   * @param {number} index  the turn
   * @param {string} other  a pick or model id
   */
  const compareWith = async (index, other) => {
    const t = turns[index];
    if (!t || busy) return;
    const history = turns
      .slice(0, index)
      .filter((x) => x.a)
      .slice(-4)
      .map((x) => ({ q: x.q, a: /** @type {string} */ (x.a) }));
    /** @param {Partial<NonNullable<Turn["alt"]>>} p */
    const set = (p) => setTurns((all) => all.map((x, i) => (i === index ? { ...x, alt: { ...(x.alt ?? { label: "" }), ...p } } : x)));
    set({ label: choices.find((c) => c.id === other)?.label ?? other, a: undefined, error: undefined });
    setBusy(true);
    try {
      const res = await post("/api/assistant", { ...(t.skillId ? { skill: t.skillId } : { question: t.q }), history, context, model: other, compare: true });
      if (!res.ok || !res.body) throw await failure(res);
      let done = false;
      await readEvents(res.body, (event) => {
        if (event.type === "answer") {
          done = true;
          const { a, sources, meta, unverified } = answerOf(event);
          set({ a, sources, meta, unverified });
        }
        if (event.type === "error") set({ error: String(event.message) });
      });
      if (!done) set({ error: "No answer came back." });
    } catch (e) {
      set({ error: e instanceof ApiError ? e.message : "Couldn't reach the server." });
    } finally {
      setBusy(false);
    }
  };
  /** @param {string} question @param {SkillButton} [skill] */
  const ask = async (question, skill) => {
    const q = (skill ? skill.prompt : question).trim();
    const sending = files;
    if ((!q && !sending.length) || busy) return;
    setDraft("");
    setFiles([]);
    setFileError("");
    // This question's files, and the conversation's earlier ones (the newest few).
    /** @type {Carried[]} */ const fresh = sending.map((f) => ({ name: f.name, type: f.type, data: f.data, kind: f.kind }));
    const attachments = [...carried.filter((c) => !fresh.some((f) => f.name === c.name)), ...fresh].slice(-ATTACH_LIMITS.files);
    const history = turns
      .filter((t) => t.a)
      .slice(-4)
      .map((t) => ({ q: t.q, a: /** @type {NonNullable<typeof t.a>} */ (t.a) }));
    setTurns((t) => [...t, { q, steps: [], ...(sending.length ? { files: sending.map((f) => ({ name: f.name, kind: f.kind, size: f.size, ...(f.preview ? { preview: f.preview } : {}) })) } : {}), ...(skill ? { skill: skill.label, skillId: skill.id } : {}) }]);
    setBusy(true);
    /** @param {(t: Turn) => Partial<Turn>} f */
    const patch = (f) => setTurns((t) => t.map((x, i) => (i === t.length - 1 ? { ...x, ...f(x) } : x)));
    try {
      // The assistant looks things up with tools, as the person asking, and cites what it found.
      // A skill sends only its id: the server builds its question and decides its tools.
      const res = await post("/api/assistant", { ...(skill ? { skill: skill.id } : { question: q }), history, context, model: picked, ...(threadId ? { threadId } : {}), ...(attachments.length ? { attachments: attachments.map((a) => (a.text !== undefined ? { name: a.name, text: a.text } : { name: a.name, type: a.type, data: a.data })) } : {}) });
      let answered = false;
      // The usage limit: the earlier answer shares it, so say so rather than try it.
      let limit = "";
      // An older server (404) or the assistant off (503): the snapshot answer below says why, or answers.
      if (res.ok && res.body) {
        await readEvents(res.body, (event) => {
          if (event.type === "error" && event.code === "ai_quota") limit = String(event.message);
          if (event.type === "step") patch((t) => ({ steps: [...(t.steps ?? []), String(event.label)] }));
          if (event.type === "answer") {
            answered = true;
            patch(() => answerOf(event));
            // Documents the server read come back as text: follow-ups send that, not the file again.
            const read = /** @type {{ name: string; text: string }[]} */ (event.files ?? []);
            setCarried(attachments.map((a) => {
              const r = a.text === undefined && a.kind === "document" ? read.find((x) => x.name === a.name) : undefined;
              return r ? { name: a.name, kind: a.kind, text: r.text } : a;
            }));
            // The conversation is saved: the next question continues it.
            if (event.threadId) {
              setThreadId(String(event.threadId));
              setSharedBy("");
            }
          }
        });
      } else if (![404, 405, 503].includes(res.status) || attachments.length) throw await failure(res);
      if (limit) throw new ApiError(503, limit, "ai_quota");
      // The earlier way can't read files: say so rather than answer without them.
      if (!answered && attachments.length) throw new ApiError(502, "The assistant couldn't read the files this time. Try again in a moment.");
      if (!answered) await askSnapshot(q, history.slice(-2), patch);
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : "Couldn't reach the server. Check your connection.";
      setTurns((t) => t.map((x, i) => (i === t.length - 1 ? { ...x, error: msg } : x)));
    } finally {
      setBusy(false);
    }
  };
  // Project names in answers become links to the project page.
  const linkify = useMemo(() => {
    const named = [...systems].filter((s) => s.name.trim().length > 2).sort((a, b) => b.name.length - a.name.length);
    if (!named.length) return /** @param {string} text @returns {ReactNode} */ (text) => text;
    const byName = new Map(named.map((s) => [s.name.toLowerCase(), s.id]));
    const re = new RegExp(`(${named.map((s) => escapeRe(s.name)).join("|")})`, "gi");
    return /** @param {string} text @returns {ReactNode} */ (text) =>
      text.split(re).map((part, i) => {
        const id = byName.get(part.toLowerCase());
        return id ? (
          <button
            key={i}
            className="ask-link"
            onClick={() => {
              onOpenProject(id);
              onClose();
            }}
          >
            {part}
          </button>
        ) : (
          part
        );
      });
  }, [systems, onOpenProject, onClose]);
  /** @param {string} href */
  const go = (href) => {
    window.location.hash = href.slice(1);
    onClose();
  };
  // [S2] marks become numbered links to the source they cite.
  /** @param {string} text @param {Source[]} sources */
  const cite = (text, sources) =>
    text.split(/\s?\[(S\d+)\]/g).map((part, i) => {
      if (i % 2 === 0) return <span key={i}>{linkify(part)}</span>;
      const n = sources.findIndex((s) => s.id === part);
      const s = sources[n];
      if (!s) return null;
      return OPENABLE.test(s.href) ? (
        <button key={i} type="button" className="ask-cite" title={s.label} onClick={() => go(s.href)}>
          {n + 1}
        </button>
      ) : (
        <sup key={i} className="ask-cite" title={s.label}>
          {n + 1}
        </sup>
      );
    });
  /** @type {Source[]} */ let citing = [];
  const inline = /** @param {string} text */ (text) => text.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <b key={i}>{cite(part, citing)}</b> : <span key={i}>{cite(part, citing)}</span>));
  // A light reading of the model's markdown: paragraphs, "-" and "1." lists, ``` code blocks
  // and headings (shown as bold lines).
  const render = /** @param {string} answer @param {Source[]} [sources] */ (answer, sources = []) => {
    citing = sources;
    /** @type {ReactNode[]} */ const blocks = [];
    /** @type {string[]} */ let list = [];
    let ordered = false;
    /** @type {string[] | null} */ let code = null;
    const flush = () => {
      if (list.length) {
        const items = list.map((l, i) => <li key={i}>{inline(l)}</li>);
        blocks.push(ordered ? <ol key={blocks.length}>{items}</ol> : <ul key={blocks.length}>{items}</ul>);
      }
      list = [];
    };
    for (const raw of answer.split("\n")) {
      if (raw.trim().startsWith("```")) {
        if (code) {
          blocks.push(
            <pre key={blocks.length} className="ask-code">
              <code>{code.join("\n")}</code>
            </pre>,
          );
          code = null;
        } else {
          flush();
          code = [];
        }
        continue;
      }
      if (code) {
        code.push(raw);
        continue;
      }
      const line = raw.trim();
      const bullet = line.match(/^[-*•]\s+(.*)$/);
      const numbered = line.match(/^\d+[.)]\s+(.*)$/);
      if (bullet || numbered) {
        if (list.length && ordered !== !!numbered) flush();
        ordered = !!numbered;
        list.push(/** @type {RegExpMatchArray} */ (bullet ?? numbered)[1]);
      } else {
        flush();
        if (/^#+\s/.test(line))
          blocks.push(
            <p key={blocks.length} className="ask-h">
              {inline(line.replace(/^#+\s*/, ""))}
            </p>,
          );
        else if (line) blocks.push(<p key={blocks.length}>{inline(line)}</p>);
      }
    }
    flush();
    // An unfinished code block while the answer is still streaming in.
    if (code)
      blocks.push(
        <pre key={blocks.length} className="ask-code">
          <code>{/** @type {string[]} */ (code).join("\n")}</code>
        </pre>,
      );
    return blocks;
  };
  if (!open) return null;
  return (
    <div className="backdrop drawer-backdrop ask-backdrop no-print" onClick={onClose}>
      <aside
        className={`drawer ask${dragging ? " ask-dragging" : ""}`}
        role="dialog"
        aria-label={BRAND.assistantName}
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          if (shareToken || !e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(/** @type {Node | null} */ (e.relatedTarget))) setDragging(false);
        }}
        onDrop={(e) => {
          if (shareToken) return;
          e.preventDefault();
          setDragging(false);
          attach(e.dataTransfer.files);
        }}
      >
        {dragging && (
          <div className="ask-drop" aria-hidden="true">
            <Paperclip size={22} /> Drop files for {BRAND.assistantName} to read
          </div>
        )}
        <header className="ask-head">
          <span className="ask-badge">
            <AssistantIcon size={40} />
          </span>
          <div>
            <h2>{BRAND.assistantName}</h2>
          </div>
          {!shareToken && (
            <button className={`ask-clear ask-history${showThreads ? " on" : ""}`} onClick={() => setShowThreads(!showThreads)} title="Your conversations" aria-label="Your conversations" aria-pressed={showThreads}>
              <History size={16} />
            </button>
          )}
          {turns.length > 0 && (
            <button
              className="ask-clear"
              onClick={() => {
                setTurns([]);
                setCarried([]);
                setThreadId(null);
                setSharedBy("");
                setShowThreads(false);
              }}
              title="Start a new conversation"
              aria-label="Start a new conversation"
            >
              <RotateCcw size={16} />
            </button>
          )}
          <button className="close-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </header>

        <div className="ask-body">
          {showThreads && (
            <AskThreads
              users={users}
              me={me}
              current={threadId}
              onOpen={openThread}
              onDeleted={(id) => {
                if (id === threadId) {
                  setTurns([]);
                setCarried([]);
                  setThreadId(null);
                }
              }}
            />
          )}
          {!showThreads && sharedBy && (
            <p className="ask-action-warn">
              <Users size={13} /> Shared with you by {sharedBy}. Your questions start a conversation of your own.
            </p>
          )}
          {!showThreads && turns.length === 0 && (
            <div className="ask-empty">
              <div className="ask-greet">
                <p className="ask-greet-hi">
                  {hi.hello}! {hi.intro}
                </p>
                <p className="ask-greet-line">{hi.line}</p>
              </div>
              {skills.length > 0 ? (
                // Skills for where the person is: the first context's first (a project, a document, an item…).
                [...new Set(skills.map((s) => s.context))].map((ctx) => (
                  <section key={ctx} className="ask-skills" aria-label={SKILL_HEADINGS[ctx] ?? "Skills"}>
                    <p className="ask-skills-h">{SKILL_HEADINGS[ctx] ?? "Skills"}</p>
                    <div className="ask-examples">
                      {skills
                        .filter((s) => s.context === ctx)
                        .map((s) => (
                          <button key={s.id} title={s.prompt} onClick={() => ask("", s)}>
                            <Zap size={13} aria-hidden="true" /> {s.label}
                            {s.custom && <span className="ask-skill-own">Your organisation's</span>}
                          </button>
                        ))}
                    </div>
                  </section>
                ))
              ) : (
                <>
                  <div className="ask-examples">
                    {examples.map((e) => (
                      <button key={e} onClick={() => ask(e)}>
                        {e}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
          {!showThreads && turns.map((t, i) => (
            <div key={i} className="ask-turn">
              <div className="ask-q">
                {t.skill && (
                  <span className="ask-q-skill">
                    <Zap size={12} aria-hidden="true" /> {t.skill}
                  </span>
                )}
                {t.files && (
                  <span className="ask-q-files">
                    {t.files.map((f) =>
                      f.preview ? (
                        <img key={f.name} src={f.preview} alt={f.name} title={f.name} />
                      ) : (
                        <span key={f.name} className="ask-file-chip" title={f.name}>
                          <FileText size={13} aria-hidden="true" /> {f.name}
                        </span>
                      ),
                    )}
                  </span>
                )}
                {t.q}
              </div>
              {t.a && (
                <div className="ask-a">
                  {/* Compared with another model: the two answers side by side, in the answer's place. */}
                  {!t.alt && render(t.a, t.sources)}
                  {t.alt && (
                    <div className="ask-compare" aria-label="The same question, two models">
                      <div>
                        <p className="ask-compare-h">{t.meta?.model}</p>
                        {render(t.a, t.sources)}
                      </div>
                      <div>
                        <p className="ask-compare-h">{t.alt.meta?.model ?? t.alt.label}</p>
                        {t.alt.a ? render(t.alt.a, t.alt.sources) : <p className="muted">{t.alt.error ?? "Asking…"}</p>}
                        {t.alt.meta && (
                          <p className="ask-meta">
                            {t.alt.unverified?.length ? <span className="ask-unverified">Check {t.alt.unverified.slice(0, 4).join(", ")}</span> : <span className="ask-verified">Figures checked</span>}
                            <span>
                              {t.alt.meta.tools} {t.alt.meta.tools === 1 ? "lookup" : "lookups"} · {(t.alt.meta.ms / 1000).toFixed(1)} s
                            </span>
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                  {t.tables?.map((tb, n) => <AnswerTableView key={n} table={tb} canWrite={!shareToken} />)}
                  {t.actions?.map((card) => <ActionCardView key={card.id} card={card} />)}
                  {!!t.sources?.length && (
                    <ol className="ask-sources" aria-label="Sources">
                      {t.sources.map((s) => (
                        <li key={s.id}>
                          {OPENABLE.test(s.href) ? (
                            <button type="button" onClick={() => go(s.href)}>
                              {s.label}
                            </button>
                          ) : (
                            <span>{s.label}</span>
                          )}
                        </li>
                      ))}
                    </ol>
                  )}
                  {t.meta && (
                    <p className="ask-meta">
                      {t.unverified?.length ? (
                        <span className="ask-unverified" title="These figures weren't in anything the assistant looked up. Check them before you rely on them.">
                          <AlertTriangle size={13} /> Check {t.unverified.slice(0, 4).join(", ")}: not found in the data
                        </span>
                      ) : t.pictures ? (
                        <span className="ask-unverified" title="Figures read from a picture can't be checked automatically.">
                          <AlertTriangle size={13} /> Read from your picture: check the figures
                        </span>
                      ) : (
                        <span className="ask-verified">
                          <CircleCheck size={13} /> Figures checked against the data
                        </span>
                      )}
                      <span title={t.meta.route ? (t.meta.route.pick === "auto" ? `Auto chose ${t.meta.model} for ${t.meta.route.reason}` : "The model you chose") : undefined}>
                        {t.meta.route?.pick === "auto" ? "Auto · " : ""}
                        {t.meta.model} · {t.meta.tools} {t.meta.tools === 1 ? "lookup" : "lookups"} · {(t.meta.ms / 1000).toFixed(1)} s
                      </span>
                      {!!t.meta.failed?.length && <span className="ask-unverified">{t.meta.failed.join(", ")} didn't answer</span>}
                    </p>
                  )}
                  {t.meta && !t.snapshot && choices.length > 1 && !busy && (
                    <label className="ask-compare-pick">
                      Compare with
                      <select
                        value=""
                        onChange={(e) => {
                          if (e.target.value) compareWith(i, e.target.value);
                        }}
                      >
                        <option value="">another model…</option>
                        {choices
                          .filter((c) => c.id !== "auto" && c.label !== t.meta?.model)
                          .map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.label}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                  {t.snapshot && !busy && <p className="ask-meta">Answered from a snapshot of the data.</p>}
                  {t.budget && (
                    <p className="ask-action-warn">
                      <AlertTriangle size={13} /> {t.budget.who === "you" ? `You've used ${Math.round(t.budget.share * 100)}% of your ${BRAND.assistantName} allowance for this month.` : `Your organisation has used ${Math.round(t.budget.share * 100)}% of this month's ${BRAND.assistantName} budget.`}
                    </p>
                  )}
                  {t.runId && !shareToken && (!busy || i < turns.length - 1) && <Feedback runId={t.runId} />}
                  {(!busy || i < turns.length - 1) && <CopyAnswer text={t.a.replace(/\s?\[S\d+\]/g, "")} />}
                  {(!busy || i < turns.length - 1) && !shareToken && <AnswerExtras turn={t} />}
                  {onSearch && !shareToken && (!busy || i < turns.length - 1) && <AskToPql question={t.q} onSearch={onSearch} />}
                </div>
              )}
              {t.error && <div className="ask-a ask-error">{t.error}</div>}
              {!t.a && !t.error && (
                <div className="ask-a ask-thinking" aria-live="polite">
                  {!!t.steps?.length && (
                    <ul className="ask-steps">
                      {t.steps.map((s, n) => (
                        <li key={n}>
                          <Check size={12} /> {s}
                        </li>
                      ))}
                    </ul>
                  )}
                  <span className="ask-dots">
                    <i />
                    <i />
                    <i />
                  </span>
                  {t.steps?.length ? "Working it out…" : "Reading the latest data…"}
                </div>
              )}
            </div>
          ))}
          <div ref={end} />
        </div>
        {turns.length > 0 && skills.length > 0 && !busy && (
          <div className="ask-skill-row" aria-label="Skills">
            {skills.slice(0, 8).map((s) => (
              <button key={s.id} title={s.prompt} onClick={() => ask("", s)}>
                <Zap size={12} aria-hidden="true" /> {s.label}
              </button>
            ))}
          </div>
        )}

        {(files.length > 0 || fileError) && (
          <div className="ask-attached" aria-label="Attached files">
            {files.map((f) => (
              <span key={f.id} className="ask-attached-file">
                {f.preview ? <img src={f.preview} alt="" /> : <FileText size={16} aria-hidden="true" />}
                <span className="ask-attached-name">
                  {f.name}
                  <small>{fileSize(f.size)}</small>
                </span>
                <button type="button" onClick={() => setFiles((x) => x.filter((y) => y.id !== f.id))} aria-label={`Remove ${f.name}`} title="Remove">
                  <X size={13} />
                </button>
              </span>
            ))}
            {fileError && <p className="ask-file-error">{fileError}</p>}
          </div>
        )}
        <form
          className="ask-form"
          onSubmit={(e) => {
            e.preventDefault();
            ask(draft);
          }}
        >
          {!shareToken && (
            <>
              <button type="button" className="ask-attach" onClick={() => picker.current?.click()} disabled={busy || files.length >= ATTACH_LIMITS.files} aria-label="Attach files" title="Attach pictures or documents">
                <Paperclip size={18} />
              </button>
              <input
                ref={picker}
                type="file"
                multiple
                accept={ACCEPT}
                hidden
                onChange={(e) => {
                  attach(e.target.files ?? []);
                  e.target.value = "";
                }}
              />
            </>
          )}
          <textarea
            ref={input}
            rows={1}
            value={draft}
            maxLength={400}
            placeholder={files.length ? "Ask about the files, or just send…" : turns.length ? "Ask a follow-up…" : "Ask a question, or attach a file…"}
            aria-label="Your question"
            onChange={(e) => setDraft(e.target.value)}
            onPaste={(e) => {
              // Pictures pasted from the clipboard (a screenshot) are attached.
              const pasted = [...e.clipboardData.files];
              if (!pasted.length || shareToken) return;
              e.preventDefault();
              attach(pasted);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                ask(draft);
              }
            }}
          />
          <button type="submit" className="ask-send" disabled={(!draft.trim() && !files.length) || busy} aria-label="Ask">
            <ArrowUp size={18} strokeWidth={2.5} />
          </button>
        </form>
        <div className="ask-foot">
          {choices.length > 1 && (
            <label className="ask-model">
              Model
              <select value={picked} onChange={(e) => choose(e.target.value)} disabled={busy}>
                {models?.picks.map((p) => (
                  <option key={p.id} value={p.id} title={p.hint}>
                    {p.label}
                  </option>
                ))}
                {!!models?.models.length && (
                  <optgroup label="Models">
                    {models.models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                        {m.onCloudflare ? "" : " (outside Cloudflare)"}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
          )}
          <p className="ask-note">AI answers can be wrong. Check the project page before acting on them.</p>
        </div>
      </aside>
    </div>
  );
}
/**
 * @typedef {Object} Turn
 * @property {string} q
 * @property {string} [a]
 * @property {string} [error]
 * @property {string[]} [steps]  what the assistant looked up, as it goes
 * @property {Source[]} [sources]  what the answer cites
 * @property {string[]} [unverified]  figures in the answer that nothing looked up contains
 * @property {{ model: string; tools: number; ms: number; route?: { pick: string; slot: string | null; reason: string }; failed?: string[] }} [meta]  model: its name
 * @property {boolean} [snapshot]  answered the earlier way, from one snapshot
 * @property {import("../data/extraction").AnswerTable[]} [tables]  extractions and checks, shown under the answer
 * @property {string} [skill]  the skill that asked
 * @property {string} [skillId]
 * @property {string} [runId]  the request, for feedback
 * @property {{ who: string; share: number }} [budget]  a budget at 80% or more
 * @property {{ label: string; a?: string; sources?: Source[]; meta?: Turn["meta"]; unverified?: string[]; error?: string }} [alt]  the same question with another model
 * @property {import("../data/actions").ActionCard[]} [actions]  changes proposed, waiting for the person to confirm
 * @property {{ name: string; kind: "image" | "document"; size: number; preview?: string }[]} [files]  attached to the question
 * @property {boolean} [pictures]  the answer read pictures: its figures couldn't be checked
 */
/**
 * A file attached in the panel, ready to send.
 * @typedef {{ id: string; name: string; kind: "image" | "document"; type: string; size: number; data: string; preview?: string }} Attached
 */
/**
 * A file the conversation carries into follow-ups: as sent, or (a document) as the text the server read.
 * @typedef {{ name: string; kind: "image" | "document"; type?: string; data?: string; text?: string }} Carried
 */
/**
 * A skill the server offers for where the person is.
 * @typedef {{ id: string; label: string; context: string; custom: boolean; prompt: string }} SkillButton
 */
/**
 * @typedef {Object} Source
 * @property {string} id
 * @property {string} label
 * @property {string} href
 */
/**
 * @typedef {Object} Props
 * @property {boolean} open
 * @property {() => void} onClose
 * @property {System[]} systems
 * @property {User[]} users
 * @property {Feature[]} features
 * @property {User} me
 * @property {boolean} developer
 * @property {(id: string) => void} onOpenProject
 * @property {(pql: string) => void} [onSearch]
 * @property {{ projectId?: string; section?: string; itemKey?: string; document?: string; page?: string }} [context]  the page the person is on
 */
