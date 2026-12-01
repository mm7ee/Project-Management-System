/** @import { System } from './systems' */
/** @import { Prefs } from './roles' */
// Project alerts (DECISIONS.md "Project alerts: critical, overdue, on hold"), shared by the Worker (which decides and
// sends them, src/projectAlerts.js) and Settings (where each person chooses what they get).
//
// Three states a project's lead and team should hear about, each told when it starts, again each week it lasts, and
// once when it's over:
//   critical  its health is Red (Off track) for a reason other than its due date: blocked for long, far behind pace,
//             a stage far over its target, no update for long, many overdue work items (src/data/projectHealth.js)
//   overdue   past its due date and not finished
//   on_hold   paused on purpose, with a reason (told the moment it's put on hold, by whoever did it)
// A project on hold is neither critical nor overdue: it was paused on purpose.
import { getSchedule } from "./systems";

export const PROJECT_ALERT_KINDS = /** @type {const} */ (["critical", "overdue", "on_hold"]);
/** @typedef {typeof PROJECT_ALERT_KINDS[number]} ProjectAlertKind */
/** A reminder each this many days while it lasts. */
export const REMINDER_DAYS = 7;
const DAY = 86_400_000;

/** @type {Record<ProjectAlertKind, { label: string; pref: "alertCritical" | "alertOverdue" | "alertOnHold"; about: string }>} */
export const PROJECT_ALERT_META = {
  critical: { label: "Critical projects", pref: "alertCritical", about: "Its health turns Red (Off track): blocked for long, far behind pace, a stage far over its target, or many overdue work items." },
  overdue: { label: "Overdue projects", pref: "alertOverdue", about: "It goes past its due date without being finished." },
  on_hold: { label: "Projects on hold", pref: "alertOnHold", about: "Someone puts it on hold (with the reason), and when it resumes." },
};
/** What each person gets for each kind: the notifications panel and email, only the panel, or nothing. */
export const ALERT_CHOICES = /** @type {const} */ (["all", "panel", "off"]);
/** @typedef {typeof ALERT_CHOICES[number]} AlertChoice */
export const ALERT_CHOICE_LABEL = { all: "Panel and email", panel: "Panel only", off: "Off" };

/**
 * This person's choice for a kind.
 * @param {Partial<Prefs>} prefs
 * @param {ProjectAlertKind} kind
 * @returns {AlertChoice}
 */
export function alertChoice(prefs, kind) {
  const v = /** @type {Record<string, unknown>} */ (prefs)[PROJECT_ALERT_META[kind].pref];
  return v === "panel" || v === "off" ? v : "all";
}

/** The due-date reason the health rule gives first; not a reason to call it critical (overdue says it). */
const DUE_REASON = /^Past its due date/;
const PACE_REASON = /points behind pace/;

/**
 * Which alerts a project is in now, each with what to say about it.
 * @param {Pick<System, "status" | "dueAt" | "finishedAt" | "startedAt" | "hold">} s
 * @param {{ rag: string; reasons: string[]; red?: string[] }} health  ragOf's answer
 * @param {number} now
 * @returns {Partial<Record<ProjectAlertKind, string>>}  kind → the detail
 */
export function projectAlertStates(s, health, now) {
  /** @type {Partial<Record<ProjectAlertKind, string>>} */ const out = {};
  if (s.hold) {
    out.on_hold = s.hold.reason;
    return out;
  }
  if (s.finishedAt) return out;
  if (getSchedule(/** @type {any} */ (s), now) === "OVERDUE" && s.dueAt) {
    const late = Math.max(1, Math.floor((now - Date.parse(s.dueAt)) / DAY));
    out.overdue = `Due ${s.dueAt.slice(0, 10)}: ${late} ${late === 1 ? "day" : "days"} late.`;
  }
  // Only a Red reason besides the due date makes it critical (being late alone is the overdue alert). Past its due
  // date the plan expects 100%, so "behind pace" says the same as overdue and doesn't count either.
  const red = health.rag === "RED" ? (health.red ?? health.reasons).filter((r) => !DUE_REASON.test(r) && !(out.overdue && PACE_REASON.test(r))) : [];
  if (red.length) out.critical = red.join("; ");
  return out;
}

/**
 * The words of an alert: its title and body, for the panel, email, chat and Teams.
 * @param {ProjectAlertKind} kind
 * @param {"started" | "reminder" | "cleared"} event
 * @param {{ name: string; detail?: string; by?: string; days?: number }} p
 * @returns {{ title: string; body: string }}
 */
export function alertText(kind, event, p) {
  const d = p.detail ? ` ${p.detail}` : "";
  const forDays = p.days ? ` for ${p.days} ${p.days === 1 ? "day" : "days"}` : "";
  if (kind === "critical") {
    if (event === "cleared") return { title: `${p.name} is no longer critical`, body: "Its health is out of the Red." };
    return { title: event === "reminder" ? `Still critical${forDays}: ${p.name}` : `Critical: ${p.name} is off track`, body: `Why:${d}` };
  }
  if (kind === "overdue") {
    if (event === "cleared") return { title: `${p.name} is no longer overdue`, body: "It's finished, or its due date has moved." };
    return { title: event === "reminder" ? `Still overdue${forDays}: ${p.name}` : `Overdue: ${p.name} is past its due date`, body: d.trim() };
  }
  if (event === "cleared") return { title: `${p.name} has resumed`, body: p.by ? `${p.by} resumed it${forDays ? ` after${forDays.replace(" for", "")} on hold` : ""}.` : "It's no longer on hold." };
  return { title: event === "reminder" ? `Still on hold${forDays}: ${p.name}` : `On hold: ${p.name}`, body: `${p.by ? `${p.by} put it on hold. ` : ""}Reason:${d}` };
}
