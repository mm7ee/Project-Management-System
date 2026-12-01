/** @import { Alert } from './notify' */
/** @import { System } from '../../project-management-system-frontend/src/data/systems' */
/** @import { Limits } from '../../project-management-system-frontend/src/data/project' */
/** @import { ProjectAlertKind } from '../../project-management-system-frontend/src/data/projectAlerts' */
// Project alerts (DECISIONS.md "Project alerts: critical, overdue, on hold"; the rules in src/data/projectAlerts.js).
// For one workspace at a time (its handle): which projects are critical, overdue or on hold, compared with what was
// last told (project_alert_state, migration 0039), and for each change its lead and team are told:
//   - under the bell, and by email, as each person chooses in Settings → Notifications (raise() in notify.js also
//     keeps to their "Email me alerts");
//   - in the project's chat channel, one line from PMS (the people told are added to the channel, unless they left it);
//   - in the Teams channel, once.
// The chat line and the Teams post are the organisation's to switch off (Settings → Email & Teams).
// Run every hour (index.js scheduled), and at once for a project whose hold, status, progress or due date changed.
import { raise } from "./notify";
import { settingRow } from "./settings";
import { stageFacts } from "./lifecycle";
import { itemCountsQuery } from "./projectReports";
import { ragOf } from "../../project-management-system-frontend/src/data/projectHealth";
import { DEFAULT_LIMITS } from "../../project-management-system-frontend/src/data/project";
import { PROJECT_ALERT_KINDS, REMINDER_DAYS, alertChoice, alertText, projectAlertStates } from "../../project-management-system-frontend/src/data/projectAlerts";

/** Who sends PMS's own lines in chat (not an account). */
export const PMS_SENDER = "pms";
const DAY = 86_400_000;

/**
 * Where project alerts go besides each person's panel and email: the project's chat channel and the Teams channel.
 * Both on until an organisation administrator turns one off.
 * @param {D1Database} db
 * @returns {Promise<{ chat: boolean; teams: boolean }>}
 */
export async function alertChannels(db) {
  const row = await settingRow(db, "project_alerts").catch(() => null);
  const v = row ? /** @type {Record<string, unknown>} */ (JSON.parse(row.value)) : {};
  return { chat: v.chat !== false, teams: v.teams !== false };
}

/**
 * Checks the workspace's projects (or one of them) and tells their people what changed.
 * @param {Env} env  scoped to the workspace
 * @param {{ systemId?: string; actor?: { id: string; name: string } }} [o]  actor: whoever just changed it (not told,
 *   and named in what's said)
 * @returns {Promise<{ started: number; reminded: number; cleared: number }>}
 */
export async function runProjectAlerts(env, o = {}) {
  const db = env.DB;
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const one = o.systemId ? " WHERE id = ?" : "";
  const counts = itemCountsQuery({ id: "", role: "admin", all: true, ownOnly: false, guest: false }, now.slice(0, 10), o.systemId);
  const bind = /** @param {D1PreparedStatement} s */ (s) => (o.systemId ? s.bind(o.systemId) : s);
  const [systems, items, blockers, limitsRow, stages, states, assigned, people, channels] = await Promise.all([
    bind(db.prepare(`SELECT id, data FROM systems${one}`)).all(),
    db
      .prepare(counts.sql)
      .bind(...counts.args)
      .all(),
    bind(db.prepare(`SELECT system_id, raised_at FROM blockers WHERE resolved_at IS NULL${o.systemId ? " AND system_id = ?" : ""}`)).all(),
    settingRow(db, "workload_limits"),
    stageFacts(/** @type {any} */ ({ db, now })),
    bind(db.prepare(`SELECT system_id, kind, since, last_sent_at FROM project_alert_state${o.systemId ? " WHERE system_id = ?" : ""}`)).all(),
    bind(db.prepare(`SELECT user_id, system_id FROM assignments${o.systemId ? " WHERE system_id = ?" : ""}`)).all(),
    db.prepare("SELECT id, prefs FROM users WHERE deactivated_at IS NULL").all(),
    alertChannels(db),
  ]);
  /** @type {Limits} */ const limits = limitsRow ? { ...DEFAULT_LIMITS, ...JSON.parse(limitsRow.value) } : DEFAULT_LIMITS;
  const itemsOf = new Map(/** @type {{ system_id: string; open: number; overdue: number }[]} */ (items.results).map((r) => [r.system_id, { open: Number(r.open), overdue: Number(r.overdue) }]));
  /** @type {Map<string, string[]>} */ const blockersOf = new Map();
  for (const b of /** @type {{ system_id: string; raised_at: string }[]} */ (blockers.results)) blockersOf.set(b.system_id, [...(blockersOf.get(b.system_id) ?? []), b.raised_at]);
  /** @type {Map<string, { since: string; last_sent_at: string }>} */ const was = new Map();
  for (const r of /** @type {{ system_id: string; kind: string; since: string; last_sent_at: string }[]} */ (states.results)) was.set(`${r.system_id}:${r.kind}`, r);
  /** @type {Map<string, string[]>} */ const teamOf = new Map();
  for (const a of /** @type {{ user_id: string; system_id: string }[]} */ (assigned.results)) teamOf.set(a.system_id, [...(teamOf.get(a.system_id) ?? []), a.user_id]);
  const prefsOf = new Map(/** @type {{ id: string; prefs: string }[]} */ (people.results).map((p) => [p.id, safeJson(p.prefs)]));

  const tally = { started: 0, reminded: 0, cleared: 0 };
  for (const row of /** @type {{ id: string; data: string }[]} */ (systems.results)) {
    const s = /** @type {System} */ ({ ...JSON.parse(row.data), id: row.id });
    const open = blockersOf.get(s.id) ?? [];
    const c = itemsOf.get(s.id) ?? { open: 0, overdue: 0 };
    const health = ragOf(s, { openBlockers: open.length, oldestBlockerAt: open.sort()[0] ?? null, openItems: c.open, overdueItems: c.overdue, stage: stages[s.id] ?? null }, nowMs, limits);
    const active = projectAlertStates(s, health, nowMs);
    for (const kind of PROJECT_ALERT_KINDS) {
      const detail = active[kind];
      const prev = was.get(`${s.id}:${kind}`);
      /** @type {"started" | "reminder" | "cleared" | null} */ let event = null;
      if (detail !== undefined && !prev) {
        // Remembered first, in one statement that only one run can win, so two runs at once don't both tell it.
        const won = await db.prepare("INSERT INTO project_alert_state (system_id, kind, since, last_sent_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING").bind(s.id, kind, kind === "on_hold" && s.hold?.since ? s.hold.since : now, now).run();
        if (won.meta.changes) event = "started";
      } else if (detail !== undefined && prev && nowMs - Date.parse(prev.last_sent_at) >= REMINDER_DAYS * DAY) {
        const won = await db.prepare("UPDATE project_alert_state SET last_sent_at = ? WHERE system_id = ? AND kind = ? AND last_sent_at = ?").bind(now, s.id, kind, prev.last_sent_at).run();
        if (won.meta.changes) event = "reminder";
      } else if (detail === undefined && prev) {
        const won = await db.prepare("DELETE FROM project_alert_state WHERE system_id = ? AND kind = ?").bind(s.id, kind).run();
        if (won.meta.changes) event = "cleared";
      }
      if (!event) continue;
      tally[event === "started" ? "started" : event === "reminder" ? "reminded" : "cleared"]++;
      const since = event === "started" ? null : (prev?.since ?? null);
      const days = since ? Math.max(1, Math.round((nowMs - Date.parse(since)) / DAY)) : undefined;
      const by = kind === "on_hold" ? (o.actor?.name ?? (event === "started" ? s.hold?.by : undefined)) : undefined;
      const text = alertText(kind, event, { name: s.name, detail, by, days });
      await tell(env, { system: s, kind, event, text, stamp: event === "started" ? now.slice(0, 16) : event === "reminder" ? now.slice(0, 10) : now.slice(0, 16), team: teamOf.get(s.id) ?? [], prefsOf, actorId: o.actor?.id, channels });
    }
  }
  return tally;
}

/**
 * Tells a project's lead and team about one alert, each as they chose, and posts it to the project's chat and the
 * Teams channel.
 * @param {Env} env
 * @param {{ system: System; kind: ProjectAlertKind; event: "started" | "reminder" | "cleared"; text: { title: string; body: string }; stamp: string; team: string[]; prefsOf: Map<string, Record<string, unknown>>; actorId?: string; channels: { chat: boolean; teams: boolean } }} a
 */
async function tell(env, a) {
  const db = env.DB;
  const link = `#/projects/${a.system.id}`;
  const recipients = [...new Set([a.system.lead, ...a.team].filter(/** @returns {x is string} */ (x) => !!x))].filter((id) => id !== a.actorId && a.prefsOf.has(id));
  /** @type {Alert[]} */ const alerts = [];
  /** @type {string[]} */ const listening = [];
  for (const userId of recipients) {
    const choice = alertChoice(/** @type {any} */ (a.prefsOf.get(userId) ?? {}), a.kind);
    if (choice === "off") continue;
    listening.push(userId);
    alerts.push({
      userId,
      kind: "project_alert",
      title: a.text.title.slice(0, 200),
      body: a.text.body,
      link,
      dedupe: `project-alert:${a.system.id}:${a.kind}:${a.event}:${a.stamp}`,
      // "Panel only": never by email. A word that it's over is the panel's alone, to keep email for what needs doing.
      email: choice === "all" && a.event !== "cleared",
    });
  }
  // The bell and email (raise), and the Teams channel with them.
  await raise(env, alerts, a.channels.teams ? { title: a.text.title, body: a.text.body, link } : undefined).catch((e) => console.error("Project alert failed", a.system.id, e));
  // The project's chat channel: one line from PMS; whoever is told and isn't in it yet joins it (left_at stays as it
  // was for anyone who left).
  if (a.channels.chat) {
    const conv = `p-${a.system.id}`;
    const at = new Date().toISOString();
    try {
      await db.batch([
        db.prepare("INSERT INTO chat_conversations (id, kind, system_id, created_at) VALUES (?, 'project', ?, ?) ON CONFLICT DO NOTHING").bind(conv, a.system.id, at),
        ...listening.map((u) => db.prepare("INSERT INTO chat_members (conversation_id, user_id, joined_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING").bind(conv, u, at)),
        db.prepare("INSERT INTO chat_messages (conversation_id, user_id, kind, body, created_at, updated_at) VALUES (?, ?, 'event', ?, ?, ?)").bind(conv, PMS_SENDER, `${a.text.title}. ${a.text.body}`.slice(0, 1000), at, at),
        db.prepare("UPDATE chat_conversations SET last_message_at = ? WHERE id = ?").bind(at, conv),
      ]);
    } catch (e) {
      console.error("Project alert chat line failed", a.system.id, e);
    }
  }
}

/** @param {string} s @returns {Record<string, unknown>} */
function safeJson(s) {
  try {
    return JSON.parse(s || "{}");
  } catch {
    return {};
  }
}
