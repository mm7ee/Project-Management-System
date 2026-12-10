/** @import { AppNotification, Digest, NotificationKind } from '../data/notifications' */
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, AtSign, Bell, BellOff, CheckCheck, ListX, Eye, Timer, FileSignature, Lock, Mail, MessageSquare, Headset, AlarmClock, Newspaper, Sparkles, Sunrise, UserPlus, X, Zap, MessagesSquare, Stamp, Palette, Milestone, PenLine, Siren } from "lucide-react";
import { api } from "../data/api";
const POLL_MS = 60000;
/** @type {Record<NotificationKind, typeof Bell>} */ const ICON = {
  assigned: UserPlus,
  theme: Palette,
  stage: Milestone,
  signoff: PenLine,
  update_requested: MessageSquare,
  signature: FileSignature,
  daily_digest: Sunrise,
  monday_briefing: Newspaper,
  account_locked: Lock,
  mentioned: AtSign,
  watching: Eye,
  sprint: Timer,
  subscription: Mail,
  automation: Zap,
  service_desk: Headset,
  sla: AlarmClock,
  chat: MessagesSquare,
  approval: Stamp,
  ai: Sparkles,
  project_alert: Siren,
};
/**
 * @param {string} iso
 * @returns {string}
 */
function ago(iso) {
  const mins = Math.floor((Date.now() - Date.parse(iso)) / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
/**
 * @param {{ digest: Digest; onFollow: (link: string) => void }} arg1
 */
function DigestReader({ digest, onFollow }) {
  const when = /** @type {string} */ (digest.title.split(": ").pop());
  return (
    <div className="digest">
      <h3>{when[0].toUpperCase() + when.slice(1)}</h3>
      <p className="digest-summary">
        {digest.aiWritten && <Sparkles size={14} aria-label="AI-written" />} {digest.summary}
      </p>
      {digest.sections.map((s) => (
        <section key={s.title}>
          <h4>{s.title}</h4>
          <ul>
            {s.items.map((item, i) => (
              <li key={i}>
                {item.link ? (
                  <a
                    className="digest-link"
                    href={item.link.startsWith("#") ? item.link : "#"}
                    onClick={(e) => {
                      e.preventDefault();
                      onFollow(/** @type {NonNullable<typeof item.link>} */ (item.link));
                    }}
                  >
                    {item.text}
                  </a>
                ) : (
                  item.text
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {digest.aiWritten && <p className="ask-note">The opening is AI-written and can be wrong. The lists come straight from the live data.</p>}
    </div>
  );
}
/**
 * The bell in the top bar: alerts, the daily digest and the Monday Briefing.
 * @param {{ viewOnly: boolean; onFollow: (link: string) => void }} props
 */
export default function NotificationBell({ viewOnly, onFollow }) {
  const [items, setItems] = useState(/** @type {AppNotification[] | (() => AppNotification[])} */ ([]));
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [reading, setReading] = useState(/** @type {AppNotification | null | (() => AppNotification | null)} */ (null));
  const [leaving, setLeaving] = useState(/** @type {string[]} */ ([]));
  const [confirmAll, setConfirmAll] = useState(false);
  const load = useCallback(async () => {
    try {
      const feed = await /** @type {Promise<{ items: AppNotification[]; unread: number; }>} */ (/** @type {unknown} */ (api("/notifications")));
      setItems(feed.items);
      setUnread(feed.unread);
    } catch {
      // The bell just stays as it was until the next check.
    }
  }, []);
  useEffect(() => {
    load();
    const tick = () => {
      if (document.visibilityState === "visible") load();
    };
    const id = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [load]);
  useEffect(() => {
    if (!open) return;
    const onKey = /** @param {KeyboardEvent} e */ (e) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  const close = () => {
    setOpen(false);
    setReading(null);
    setConfirmAll(false);
  };
  const markRead = /** @param {AppNotification} n */ (n) => {
    if (n.readAt || viewOnly) return;
    setItems((list) => list.map((x) => (x.id === n.id ? { ...x, readAt: new Date().toISOString() } : x)));
    setUnread((u) => Math.max(0, u - 1));
    api("/notifications/read", "POST", { id: n.id }).catch(() => undefined);
  };
  /** Clears one: it slides out, then leaves the list. Hidden on the server, not deleted. @param {AppNotification} n */
  const clearOne = (n) => {
    if (viewOnly) return;
    setLeaving((l) => [...l, n.id]);
    if (!n.readAt) setUnread((u) => Math.max(0, u - 1));
    api("/notifications/clear", "POST", { id: n.id }).catch(() => load());
    setTimeout(() => {
      setItems((list) => list.filter((x) => x.id !== n.id));
      setLeaving((l) => l.filter((id) => id !== n.id));
    }, reduced() ? 0 : 220);
  };
  const clearAll = () => {
    setConfirmAll(false);
    setItems([]);
    setUnread(0);
    api("/notifications/clear", "POST", {}).catch(() => load());
  };
  const follow = /** @param {string} link */ (link) => {
    close();
    onFollow(link);
  };
  const choose = /** @param {AppNotification} n */ (n) => {
    markRead(n);
    if (n.digest) setReading(n);
    else if (n.link) follow(n.link);
  };
  return (
    <>
      <button className="notify-btn" onClick={() => setOpen(true)} aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} title="Notifications">
        <Bell size={19} />
        {unread > 0 && <span className="notify-count">{unread > 9 ? "9+" : unread}</span>}
      </button>
      {open && (
        <div className="backdrop drawer-backdrop ask-backdrop no-print" onClick={close}>
          <aside className="drawer ask notify" role="dialog" aria-label="Notifications" onClick={(e) => e.stopPropagation()}>
            <header className="ask-head">
              {reading ? (
                <button className="ask-clear notify-back" onClick={() => setReading(null)} aria-label="Back to notifications">
                  <ArrowLeft size={17} />
                </button>
              ) : (
                <span className="ask-badge">
                  <Bell size={18} />
                </span>
              )}
              <div>
                <h2>{reading ? (reading.kind === "monday_briefing" ? "Monday Briefing" : "Daily digest") : "Notifications"}</h2>
                {!reading && <p>{viewOnly ? "The latest Monday Briefing." : "What needs you, and your summaries."}</p>}
              </div>
              {!reading && unread > 0 && !viewOnly && (
                <button
                  className="ask-clear"
                  title="Mark all as read"
                  aria-label="Mark all as read"
                  onClick={() => {
                    setItems((list) => list.map((x) => ({ ...x, readAt: x.readAt ?? new Date().toISOString() })));
                    setUnread(0);
                    api("/notifications/read", "POST", {}).catch(() => undefined);
                  }}
                >
                  <CheckCheck size={16} />
                </button>
              )}
              <button className="close-btn" onClick={close} aria-label="Close">
                <X size={18} />
              </button>
            </header>
            <div className="ask-body">
              {reading?.digest ? (
                <DigestReader digest={reading.digest} onFollow={follow} />
              ) : items.length === 0 ? (
                <p className="notify-empty">
                  {!viewOnly && <BellOff size={22} aria-hidden="true" />}
                  {viewOnly ? "The first Monday Briefing will appear here." : "You're all caught up. You'll be told here when something needs you."}
                </p>
              ) : (
                <ul className="notify-list">
                  {items.map((n) => {
                    const Icon = ICON[n.kind] ?? Bell;
                    return (
                      <li key={n.id} className={leaving.includes(n.id) ? "notify-leaving" : undefined}>
                        <button className={`notify-item ${n.readAt || viewOnly ? "" : "unread"}`} onClick={() => choose(n)}>
                          <span className="notify-icon">
                            <Icon size={16} />
                          </span>
                          <span className="notify-text">
                            <b>{n.title}</b>
                            {n.body && <span>{n.body}</span>}
                            <small>{ago(n.createdAt)}</small>
                          </span>
                        </button>
                        {!viewOnly && (
                          <button type="button" className="notify-x" onClick={() => clearOne(n)} aria-label={`Clear "${n.title}"`} title="Clear">
                            <X size={15} />
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            {!reading && !viewOnly && items.length > 0 && (
              <footer className="notify-foot">
                {confirmAll ? (
                  <>
                    <span role="status">Clear all your notifications? They won't come back.</span>
                    <button type="button" className="btn btn-ghost sm" onClick={() => setConfirmAll(false)}>
                      Cancel
                    </button>
                    <button type="button" className="notify-clear-go" onClick={clearAll} autoFocus>
                      Clear
                    </button>
                  </>
                ) : (
                  <button type="button" className="notify-clear-all" onClick={() => setConfirmAll(true)}>
                    <ListX size={16} aria-hidden="true" /> Clear all
                  </button>
                )}
              </footer>
            )}
          </aside>
        </div>
      )}
    </>
  );
}

/** Whether to skip the slide-out. */
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduced";
