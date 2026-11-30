/** @import { Status, System } from '../data/systems' */
/** @import { FeatureStatus, Priority } from '../data/features' */
/** @import { ActivityEntry, Role, User } from '../data/roles' */
/** @import { WorkItemType, WorkPriority, WorkStatus } from '../data/workitems' */
import { BRAND } from "../data/brand";
import { useCallback, useEffect, useState } from "react";
import { channelList, cleanChannels } from "../data/updateRequests";
import { AlertTriangle, Download, LogIn, RefreshCw, Search } from "lucide-react";
import { api } from "../data/api";
import { STATUS_META, initials } from "../data/systems";
import { FEATURE_STATUS_META, PRIORITY_META } from "../data/features";
import { PERMISSIONS, ROLE_LABEL } from "../data/roles";
import { STATUS_META as ITEM_STATUS, TYPE_META, WORK_PRIORITY_META, formatMinutes } from "../data/workitems";
import { timeAgo } from "../time";
import { cleanPasswordPolicy, describePasswordPolicy } from "../data/password";
/** @type {{ key: Kind; label: string }[]} */ const KINDS = [
  { key: "", label: "Everything" },
  { key: "signin", label: "Sign-ins" },
  { key: "failed", label: "Failed sign-ins" },
  { key: "systems", label: "Projects" },
  { key: "features", label: "Feature requests" },
  { key: "items", label: "Work items" },
  { key: "workflows", label: "Workflows & boards" },
  { key: "sprints", label: "Sprints" },
  { key: "search", label: "Filters & dashboards" },
  { key: "automation", label: "Automation" },
  { key: "integrations", label: "Integrations & API" },
  { key: "schemes", label: "Schemes, levels & fields" },
  { key: "service_desk", label: "Service desk" },
  { key: "project", label: "Documents & blockers" },
  { key: "admin", label: "Users & roles" },
  { key: "account", label: "Own account" },
];
const str =
  /** @param {unknown} v
   * @returns {string}
   */ (v) => (v == null ? "" : String(v));
const statusLabel =
  /** @param {unknown} s
   * @returns {any}
   */ (s) => STATUS_META[/** @type {Status} */ (s)]?.label ?? str(s);
const roleLabel =
  /** @param {unknown} r
   * @returns {any}
   */ (r) => ROLE_LABEL[/** @type {Role} */ (r)] ?? str(r);
const prioLabel =
  /** @param {unknown} p
   * @returns {any}
   */ (p) => PRIORITY_META[/** @type {Priority} */ (p)]?.label ?? str(p);
const featureStatusLabel =
  /** @param {unknown} s
   * @returns {any}
   */ (s) => FEATURE_STATUS_META[/** @type {FeatureStatus} */ (s)]?.label ?? str(s);
const permLabel =
  /** @param {string} p
   * @returns {string}
   */ (p) => PERMISSIONS.find((x) => x.key === p)?.label.toLowerCase() ?? p;
/**
 * "Edge on Windows" from a user-agent string; good enough to recognise a device.
 * @param {string | null} agent
 * @returns {string}
 */
export function device(agent) {
  if (!agent) return "Unknown device";
  const browser = /Edg\//.test(agent) ? "Edge" : /OPR\//.test(agent) ? "Opera" : /Firefox\//.test(agent) ? "Firefox" : /Chrome\//.test(agent) ? "Chrome" : /Safari\//.test(agent) ? "Safari" : /node|curl|python|wget/i.test(agent) ? "Script" : "Browser";
  const os = /Windows/.test(agent) ? "Windows" : /Android/.test(agent) ? "Android" : /iPhone|iPad|iOS/.test(agent) ? "iOS" : /Mac OS X|Macintosh/.test(agent) ? "macOS" : /Linux/.test(agent) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}
/** @type {Record<string, string>} */ const FIELD_WORDS = {
  summary: "summary",
  description: "description",
  type: "type",
  status: "status",
  resolution: "resolution",
  onHold: "on hold",
  priority: "priority",
  assignee: "assignee",
  parent: "parent",
  labels: "labels",
  component: "component",
  storyPoints: "story points",
  originalEstimate: "original estimate",
  remainingEstimate: "remaining estimate",
  startDate: "start date",
  dueDate: "due date",
  client: "requested by",
  notes: "notes",
  systemId: "project",
};
const itemType =
  /** @param {unknown} v
   * @returns {any}
   */ (v) => TYPE_META[/** @type {WorkItemType} */ (v)]?.label.toLowerCase() ?? "work item";
const itemStatus =
  /** @param {unknown} v
   * @returns {any}
   */ (v) => ITEM_STATUS[/** @type {WorkStatus} */ (v)]?.label ?? (v ? String(v) : "none");
const itemPriority =
  /** @param {unknown} v
   * @returns {any}
   */ (v) => WORK_PRIORITY_META[/** @type {WorkPriority} */ (v)]?.label ?? String(v);
/**
 * Plain-language sentence for one entry. Names come from the entry, so deleted things still read well.
 * @param {ActivityEntry} e
 * @param {User[]} users
 * @param {System[]} systems
 * @returns {string}
 */
export function describe(e, users, systems) {
  const d = e.detail;
  const userName = /** @param {unknown} id */ (id) => users.find((u) => u.id === id)?.name ?? (id ? str(id) : "nobody");
  const sysName = /** @param {unknown} id */ (id) => systems.find((s) => s.id === id)?.name ?? (id ? str(id) : "none");
  const name = str(d.name) || sysName(e.target);
  switch (e.action) {
    case "login":
      return d.temporaryPassword ? "Signed in with a temporary password" : d.twoStep === "recovery" ? "Signed in with a recovery code" : d.twoStep ? "Signed in with two-step verification" : "Signed in";
    case "login_failed":
      return d.reason ? `Failed sign-in: ${str(d.reason)}` : e.userId ? "Failed sign-in: wrong password" : `Failed sign-in: unknown username "${str(d.username)}"`;
    case "account_locked":
      return `Account locked after ${str(d.failures)} failed sign-ins, for ${str(d.minutes)} minutes`;
    case "account_unlocked":
      return `Unlocked ${str(d.name)}'s account`;
    case "signin_ip_blocked":
      return `Refused sign-ins from ${str(d.ip)} after ${str(d.failures)} failures in ${str(d.minutes)} minutes`;
    case "signin_rules_updated": {
      const to = /** @type {{ attempts: number; lockMinutes: number; ipAttempts: number; sessionDays?: number } | undefined} */ (d.to);
      return to
        ? `Set sign-in security: lock after ${to.attempts} wrong passwords for ${to.lockMinutes} minutes; refuse an address after ${to.ipAttempts} failures${to.sessionDays ? `; sign in again every ${to.sessionDays} days` : ""}`
        : "Changed sign-in security";
    }
    case "document_version_added":
      return `Added version ${str(d.revision)} of "${str(d.document)}" to ${name}${d.note ? `: ${str(d.note)}` : ""}`;
    case "password_policy_updated": {
      const to = d.to ? cleanPasswordPolicy(d.to) : null;
      return to ? `Set the password policy: ${describePasswordPolicy(to)}` : "Changed the password policy";
    }
    case "mfa_enabled":
      return "Turned on two-step verification";
    case "mfa_disabled":
      return "Turned off two-step verification";
    case "mfa_recovery_regenerated":
      return "Made new two-step recovery codes";
    case "mfa_reset":
      return `Reset two-step verification for ${str(d.name)}`;
    case "mfa_policy_updated": {
      const to = /** @type {string[] | undefined} */ (d.to) ?? [];
      return to.length ? `Required two-step verification for: ${to.map(roleLabel).join(", ")}` : "Made two-step verification optional for everyone";
    }
    case "logout":
      return "Signed out";
    case "logout_all":
      return "Signed out of all devices";
    case "password_changed":
      return "Changed their password";
    case "password_set_after_reset":
      return "Set a new password after a reset";
    case "password_reset_requested":
      return d.outcome === "emailed"
        ? "Asked for a password reset link (emailed)"
        : d.outcome === "admins_told"
          ? "Asked for a password reset (no email to send to, so administrators were told)"
          : d.outcome === "limited"
            ? "Asked for a password reset (too many requests, nothing sent)"
            : `Asked for a password reset for "${str(d.login)}", which isn't an account`;
    case "password_reset_by_email":
      return `Reset their password with an emailed link${d.unlocked ? ", which also unlocked the account" : ""}`;
    case "profile_updated":
      return `Updated their ${/** @type {string[] | undefined} */ (d.fields)?.join(" and ") ?? "contact details"}`;
    case "system_created":
      return d.pcn ? `Proposed ${name} with a Project Concept Note` : `Added project ${name} (${statusLabel(d.status)}, ${str(d.progress)}%)${d.template ? ` from the "${str(d.template)}" template` : ""}`;
    case "pcn_signed": {
      const verb = d.decision === "APPROVED" ? "approved" : d.decision === "DECLINED" ? "declined" : "withdrew a decision on";
      const who = d.recordedFor ? `Recorded that ${str(d.signatory)} ${verb}` : `Signed: ${verb}`;
      return `${who} the Project Concept Note for ${name}${d.from !== d.to ? `; now ${String(d.to).toLowerCase()}` : ""}`;
    }
    case "pcn_updated": {
      const signoffs = /** @type {string[] | undefined} */ (d.signoffs) ?? [];
      const moved = d.from !== d.to ? `; now ${String(d.to).toLowerCase()}` : "";
      return signoffs.length ? `Recorded PCN approvals on ${name}: ${signoffs.join(", ")}${moved}` : `${d.from ? "Edited" : "Added"} the Project Concept Note for ${name}${moved}`;
    }
    case "template_created":
      return `Saved project template "${str(d.template)}"${d.from ? ` from ${sysName(d.from)}` : ""}`;
    case "template_deleted":
      return `Deleted project template "${str(d.template)}"`;
    case "system_progress": {
      const from = /** @type {Record<string, unknown>} */ (d.from ?? {});
      const to = /** @type {Record<string, unknown>} */ (d.to ?? {});
      /** @type {string[]} */ const parts = [];
      if (from.progress !== to.progress) parts.push(`progress ${str(from.progress)}% → ${str(to.progress)}%`);
      if (from.status !== to.status) parts.push(`status ${statusLabel(from.status)} → ${statusLabel(to.status)}`);
      if (from.health !== to.health) parts.push(to.health === "Maintenance" ? "put under maintenance" : "maintenance ended");
      if (d.note) parts.push(`note "${str(d.note)}"`);
      if (d.hold) parts.push(`put on hold: "${str(d.hold)}"`);
      if (d.resumed !== undefined) parts.push(`resumed after ${str(d.resumed)} ${d.resumed === 1 ? "day" : "days"} on hold`);
      if (d.fromWorkItems) return `${name}'s progress moved with its work items: ${parts.join(", ") || "no change"}`;
      return `Updated ${name}: ${parts.join(", ") || "no change"}`;
    }
    case "system_updated": {
      if (d.key) {
        const k = /** @type {{ from: unknown; to: unknown }} */ (d.key);
        return `Changed ${name}'s key from ${str(k.from)} to ${str(k.to)}`;
      }
      if (d.agileMode) {
        return /** @type {{ to: unknown }} */ (d.agileMode).to === "scrum" ? `Set ${name} to plan in sprints` : `Set ${name} to Kanban only`;
      }
      if (d.progressFromItems) {
        return /** @type {{ to: unknown }} */ (d.progressFromItems).to ? `Set ${name} to take its progress from its work items` : `Set ${name}'s progress by hand again`;
      }
      const lead = /** @type {{ from: unknown; to: unknown } | undefined} */ (d.lead);
      const fields = (/** @type {string[] | undefined} */ (d.fields) ?? []).filter((f) => f !== "lead");
      const parts = [...(fields.length ? [`changed ${fields.join(", ")}`] : []), ...(lead ? [`lead ${userName(lead.from)} → ${userName(lead.to)}`] : [])];
      return `Edited ${name}: ${parts.join("; ")}`;
    }
    case "system_developers": {
      const added = /** @type {{ name: string; from: string | null }[] | undefined} */ (d.added) ?? [];
      const removed = /** @type {string[] | undefined} */ (d.removed) ?? [];
      const parts = [
        // `from` only appears on entries logged when a developer could be on one project at a time.
        ...added.map((a) => `added ${a.name}${a.from ? ` (moved from ${sysName(a.from)})` : ""}`),
        ...removed.map((n) => `removed ${n}`),
      ];
      return `Developers on ${name}: ${parts.join(", ") || "no change"}`;
    }
    case "system_deleted":
      return `Deleted project ${name}`;
    case "request_created":
      return `Requested an update on ${name}${Array.isArray(d.via) && d.via.length ? ` by ${channelList(cleanChannels(d.via))}` : ""}${d.message ? `: "${str(d.message)}"` : ""}`;
    case "feature_created":
      return `Logged feature request "${str(d.title)}" on ${name} (${prioLabel(d.priority)}${d.client ? `, for ${str(d.client)}` : ""}${d.assignee ? `, assigned to ${userName(d.assignee)}` : ""})`;
    case "feature_updated": {
      const status = /** @type {{ from: unknown; to: unknown } | undefined} */ (d.status);
      const priority = /** @type {{ from: unknown; to: unknown } | undefined} */ (d.priority);
      const assignee = /** @type {{ from: unknown; to: unknown } | undefined} */ (d.assignee);
      const fields = (/** @type {string[] | undefined} */ (d.fields) ?? []).filter((f) => !["status", "priority", "assignee"].includes(f));
      const parts = [
        ...(status ? [`status ${featureStatusLabel(status.from)} → ${featureStatusLabel(status.to)}`] : []),
        ...(priority ? [`priority ${prioLabel(priority.from)} → ${prioLabel(priority.to)}`] : []),
        ...(assignee ? [`developer ${userName(assignee.from)} → ${userName(assignee.to)}`] : []),
        ...(fields.length ? [`changed ${fields.join(", ")}`] : []),
      ];
      return `Updated feature request "${str(d.title)}" on ${name}: ${parts.join("; ")}`;
    }
    case "document_added":
      return `Added ${d.link ? "link" : "document"} "${str(d.document)}" to ${name}`;
    case "document_removed":
      return `Removed document "${str(d.document)}" from ${name}`;
    case "blocker_raised":
      return `Raised a blocker on ${name}: "${str(d.blocker)}"`;
    case "blocker_resolved":
      return `Resolved a blocker on ${name}: "${str(d.blocker)}"${d.resolution ? `, ${str(d.resolution)}` : ""}`;
    case "blocker_reopened":
      return `Reopened a blocker on ${name}: "${str(d.blocker)}"`;
    case "blocker_deleted":
      return `Deleted a blocker on ${name}: "${str(d.blocker)}"`;
    case "limits_updated": {
      const to = /** @type {{ projects: number; features: number; stallDays: number } | undefined} */ (d.to);
      return to ? `Set workload limits: ${to.projects} projects, ${to.features} open requests per developer; stalled after ${to.stallDays} days` : "Changed workload limits";
    }
    case "feature_deleted":
      return `Deleted feature request "${str(d.title)}" on ${name}`;
    case "request_dismissed":
      return `Dismissed an update request on ${name}`;
    case "user_created":
      return `Created user ${str(d.name)} (${str(d.username)}, ${roleLabel(d.role)})`;
    case "user_password_reset":
      return `Reset the password for ${str(d.name)}`;
    case "user_updated": {
      /** @type {string[]} */ const parts = [];
      const role = /** @type {{ from: unknown; to: unknown } | undefined} */ (d.role);
      const project = /** @type {{ from: unknown; to: unknown } | undefined} */ (d.project); // older, one-project entries
      const projects = /** @type {{ added: string[]; removed: string[] } | undefined} */ (d.projects);
      if (role) parts.push(`role ${roleLabel(role.from)} → ${roleLabel(role.to)}`);
      if (project) parts.push(`project ${sysName(project.from)} → ${sysName(project.to)}`);
      if (projects?.added.length) parts.push(`assigned to ${projects.added.map(sysName).join(", ")}`);
      if (projects?.removed.length) parts.push(`taken off ${projects.removed.map(sysName).join(", ")}`);
      if (d.fields) parts.push(`changed ${/** @type {string[]} */ (d.fields).join(", ")}`);
      if (d.passwordSet) parts.push("set a temporary password");
      return `Edited user ${str(d.name)}: ${parts.join("; ")}`;
    }
    case "user_deleted":
      return `Deleted user ${str(d.name)} (${str(d.username)})`;
    case "roles_updated": {
      const changes = /** @type {Record<string, { added: string[]; removed: string[] }>} */ (d.changes ?? {});
      return `Changed permissions: ${Object.entries(changes)
        .map(([r, c]) => [...c.added.map((p) => `${roleLabel(r)} can now ${permLabel(p)}`), ...c.removed.map((p) => `${roleLabel(r)} can no longer ${permLabel(p)}`)].join("; "))
        .join("; ")}`;
    }
    case "work_item_created":
      return d.clonedFrom ? `Cloned ${str(d.clonedFrom)} as ${str(d.key)} on ${name}` : `Created ${itemType(d.type)} ${str(d.key)} "${str(d.summary)}" on ${name}${d.assignee ? `, assigned to ${userName(d.assignee)}` : ""}`;
    case "work_item_updated": {
      const fields = /** @type {string[] | undefined} */ (d.fields) ?? [];
      const change = /** @param {string} k */ (k) => /** @type {{ from: unknown; to: unknown } | undefined} */ (d[k]);
      const parts = fields.map((f) => {
        const c = change(f);
        if (!c) return FIELD_WORDS[f] ?? f;
        if (f === "status") {
          const names = /** @type {{ from: unknown; to: unknown } | undefined} */ (d.statusNames);
          return `status ${names ? str(names.from) : itemStatus(c.from)} → ${names ? str(names.to) : itemStatus(c.to)}${d.transition ? ` (${str(d.transition)})` : ""}`;
        }
        if (f.startsWith("field:")) return `${f.slice(6)} ${str(c.from) || "none"} → ${str(c.to) || "none"}`;
        if (f === "securityLevel") return `security level ${str(c.from) || "none"} → ${str(c.to) || "none"}`;
        if (f === "priority") return `priority ${itemPriority(c.from)} → ${itemPriority(c.to)}`;
        if (f === "assignee") return `assignee ${c.from ? userName(c.from) : "nobody"} → ${c.to ? userName(c.to) : "nobody"}`;
        if (f === "type") return `type ${itemType(c.from)} → ${itemType(c.to)}`;
        if (f === "summary") return `summary "${str(c.from)}" → "${str(c.to)}"`;
        if (f === "systemId") return `moved to ${sysName(c.to)}${d.key && typeof d.key === "object" ? ` as ${str(/** @type {{ to: unknown }} */ (d.key).to)}` : ""}`;
        if (f === "onHold") return c.to ? "put on hold" : "taken off hold";
        if (f === "description" || f === "notes") return `${FIELD_WORDS[f]} changed`;
        if (f === "originalEstimate" || f === "remainingEstimate") return `${FIELD_WORDS[f]} ${formatMinutes(/** @type {number} */ (c.from))} → ${formatMinutes(/** @type {number} */ (c.to))}`;
        if (f === "labels") return `labels ${/** @type {string[]} */ (c.from).join(", ") || "none"} → ${/** @type {string[]} */ (c.to).join(", ") || "none"}`;
        return `${FIELD_WORDS[f] ?? f} ${c.from == null || c.from === "" ? "none" : str(c.from)} → ${c.to == null || c.to === "" ? "none" : str(c.to)}`;
      });
      const key = typeof d.key === "string" ? d.key : str(/** @type {{ to?: unknown } | undefined} */ (d.key)?.to);
      return `Updated ${key} "${str(d.summary)}" on ${name}: ${parts.join("; ")}`;
    }
    case "integration_updated":
      return `Changed the ${str(d.integration)} integration: ${(/** @type {string[]} */ (d.changed) ?? []).join(", ")}`;
    case "assistant_asked": {
      // The question itself isn't kept: only what the assistant did.
      const tools = /** @type {string[]} */ (Array.isArray(d.tools) ? d.tools : []);
      const where = e.target ? ` about ${sysName(e.target)}` : "";
      const did = tools.length ? `, looking up ${[...new Set(tools)].map((t) => t.replace(/^(get|list|find|search)_/, "").replace(/_/g, " ")).join(", ")}` : "";
      const outcome = d.outcome === "answered" ? "" : d.outcome === "timed_out" ? " (it ran out of time)" : " (it couldn't answer)";
      const how = d.skill ? ` with the skill "${String(d.skill).replace(/^custom:.*/, "of your organisation").replace(/_/g, " ")}"` : "";
      return `Asked ${BRAND.assistantName} a question${where}${how}${did}${outcome}`;
    }
    case "assistant_action":
      // A change Ask AI proposed, confirmed by this person: what it was and how it went.
      return `Confirmed ${BRAND.assistantName}'s proposal "${str(d.title)}"${d.outcome === "done" ? "" : d.outcome === "partly_done" ? `: ${str(d.done)} of ${str(d.steps)} steps done` : ": it didn't work"}`;
    case "ai_settings_changed": {
      const changed = /** @type {string[]} */ (Array.isArray(d.changed) ? d.changed : []);
      if (changed.includes("enabled")) return d.enabled ? `Switched ${BRAND.assistantName} back on for the organisation` : `Switched ${BRAND.assistantName} off for the organisation`;
      if (changed.includes("allowExternal")) return d.allowExternal ? `Allowed ${BRAND.assistantName} to use models outside Cloudflare` : `Kept ${BRAND.assistantName} to models on Cloudflare`;
      const what = { modelsOff: "models", roleModels: "who may use which model", orgTokens: "budgets", orgCost: "budgets", userTokens: "budgets", userCost: "budgets", rateLimit: "the rate limit", rateMinutes: "the rate limit" };
      return `Changed ${BRAND.assistantName}'s ${[...new Set(changed.map((k) => /** @type {Record<string, string>} */ (what)[k] ?? k))].join(", ") || "settings"}`;
    }
    case "assistant_thread_shared": {
      const people = /** @type {string[]} */ (Array.isArray(d.with) ? d.with : []);
      return people.length ? `Shared the ${BRAND.assistantName} conversation "${str(d.title)}" with ${people.join(", ")}` : `Stopped sharing the ${BRAND.assistantName} conversation "${str(d.title)}"`;
    }
    case "project_notified":
      return `Notified the people on ${name}: "${str(d.title)}" (${str(d.people)} ${Number(d.people) === 1 ? "person" : "people"})`;
    case "documents_indexed":
      return `Had ${BRAND.assistantName} read documents: ${str(d.indexed)} now searchable${Number(d.skipped) ? `, ${str(d.skipped)} without text` : ""}${Number(d.failed) ? `, ${str(d.failed)} failed` : ""}`;
    case "ai_skill_added":
      return `Added the ${BRAND.assistantName} skill "${str(d.skill)}"`;
    case "ai_skill_changed":
      return `Changed the ${BRAND.assistantName} skill "${str(d.skill)}"`;
    case "ai_skill_removed":
      return `Deleted the ${BRAND.assistantName} skill "${str(d.skill)}"`;
    case "api_token_created":
      return `Made the API token "${str(d.token)}" (${str(d.scope) === "write" ? "read and write" : "read only"}, ${str(d.days)} days)`;
    case "api_token_revoked":
      return `Revoked the API token "${str(d.token)}"${d.byAdministrator ? ` belonging to ${str(d.owner)}` : ""}`;
    case "webhook_created":
      return `Added the webhook "${str(d.webhook)}" to ${str(d.url)} for ${(/** @type {string[]} */ (d.events) ?? []).join(", ")}`;
    case "webhook_updated": {
      const from = /** @type {Record<string, unknown>} */ (d.from ?? {});
      const to = /** @type {Record<string, unknown>} */ (d.to ?? {});
      const parts = /** @type {const} */ (["name", "url", "events", "enabled", "project"])
        .filter((k) => JSON.stringify(from[k]) !== JSON.stringify(to[k]))
        .map((k) => (k === "enabled" ? (to.enabled ? "turned on" : "turned off") : `${k} ${Array.isArray(from[k]) ? /** @type {string[]} */ (from[k]).join(", ") : str(from[k])} → ${Array.isArray(to[k]) ? /** @type {string[]} */ (to[k]).join(", ") : str(to[k])}`));
      return `Edited the webhook "${str(d.webhook)}": ${parts.join("; ") || "no change"}`;
    }
    case "webhook_deleted":
      return `Deleted the webhook "${str(d.webhook)}"`;
    case "notification_scheme_updated": {
      const changes = /** @type {Record<string, { from: string; to: string }>} */ (d.changes ?? {});
      return `Changed the notification scheme: ${Object.entries(changes)
        .map(([ev, c]) => `${ev.toLowerCase()}: ${c.from} → ${c.to}`)
        .join("; ")}`;
    }
    case "notification_optouts_updated":
      return `Changed which work item notifications they get: off for ${(/** @type {string[]} */ (d.to) ?? []).join(", ").toLowerCase() || "nothing"}`;
    case "security_level_created":
      return `Added the security level "${str(d.level)}" for ${[...(/** @type {string[]} */ (d.roles) ?? []), ...(/** @type {string[]} */ (d.people) ?? [])].join(", ") || "administrators only"}`;
    case "security_level_updated": {
      const from = /** @type {{ roles?: string[]; people?: string[]; name?: string }} */ (d.from ?? {});
      const to = /** @type {{ roles?: string[]; people?: string[]; name?: string }} */ (d.to ?? {});
      return `Edited the security level "${str(d.level)}": ${[...(from.roles ?? []), ...(from.people ?? [])].join(", ") || "nobody extra"} → ${[...(to.roles ?? []), ...(to.people ?? [])].join(", ") || "nobody extra"}`;
    }
    case "chat_group_created":
      return `Started the group chat "${str(d.group)}" with ${(/** @type {string[]} */ (d.people) ?? []).join(", ")}`;
    case "chat_group_renamed":
      return `Renamed the group chat "${str(d.from)}" to "${str(d.to)}"`;
    case "chat_members_added":
      return `Added ${(/** @type {string[]} */ (d.people) ?? []).join(", ")} to the group chat "${str(d.group)}"`;
    case "chat_members_removed":
      return `Removed ${(/** @type {string[]} */ (d.people) ?? []).join(", ")} from the group chat "${str(d.group)}"`;
    case "chat_left":
      return `Left the group chat "${str(d.group)}"`;
    case "chat_message_removed":
      return `Removed someone's chat message in ${str(d.where)}`;
    case "security_level_deleted":
      return `Deleted the security level "${str(d.level)}"`;
    case "custom_field_created":
      return `Added the custom field "${str(d.field)}" (${str(d.kind).toLowerCase()}) to ${str(d.workspace)}${d.required ? ", required" : ""}`;
    case "custom_field_updated":
      return `Edited the custom field "${str(d.field)}" in ${str(d.workspace)}`;
    case "custom_field_deleted":
      return `Deleted the custom field "${str(d.field)}" from ${str(d.workspace)}${d.itemsWithValues ? `; ${str(d.itemsWithValues)} items had a value` : ""}`;
    case "service_request_raised":
      return `${str(d.customer)} raised ${str(d.key)}, a ${str(d.requestType).toLowerCase()}${d.viaPortalLink ? " through a portal link" : ""}`;
    case "service_desk_updated":
      return `Chose the service desk's project: ${/** @type {{ project?: string } | undefined} */ (d.to)?.project ? sysName(/** @type {{ project: string }} */ (d.to).project) : "none"}`;
    case "request_type_created":
      return `Added the request type "${str(d.requestType)}"`;
    case "request_type_updated":
      return `Edited the request type "${str(d.requestType)}"`;
    case "request_type_deleted":
      return `Deleted the request type "${str(d.requestType)}"`;
    case "holidays_updated":
      return `Changed the public holidays: ${[...(/** @type {string[]} */ (d.added) ?? []).map((h) => `added ${h}`), ...(/** @type {string[]} */ (d.removed) ?? []).map((h) => `removed ${h}`)].join("; ") || "no change"}`;
    case "portal_link_created":
      return `Made a service desk portal link for ${str(d.label)} (${str(d.days)} days)`;
    case "portal_link_revoked":
      return `Turned off the service desk portal link for ${str(d.label)}`;
    case "filter_created":
      return `Saved the filter "${str(d.filter)}" (${str(d.shared).toLowerCase()}): ${str(d.pql) || "everything"}`;
    case "filter_updated": {
      const from = /** @type {Record<string, unknown>} */ (d.from ?? {});
      const to = /** @type {Record<string, unknown>} */ (d.to ?? {});
      const parts = /** @type {const} */ (["name", "pql", "shared"]).filter((k) => from[k] !== to[k]).map((k) => `${k === "pql" ? "query" : k === "shared" ? "sharing" : k} ${str(from[k]) || "none"} → ${str(to[k]) || "none"}`);
      return `Edited the filter "${str(d.filter)}": ${parts.join("; ") || "no change"}`;
    }
    case "filter_deleted":
      return `Deleted the filter "${str(d.filter)}"`;
    case "filter_subscribed": {
      const day = d.weekday ? ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][Number(d.weekday) - 1] : "";
      return `Subscribed to "${str(d.filter)}": ${d.frequency === "daily" ? "every day" : `every ${day}`} at ${String(d.hour).padStart(2, "0")}:00`;
    }
    case "filter_unsubscribed":
      return `Stopped a subscription to "${str(d.filter)}"`;
    case "dashboard_created":
      return `Made the dashboard "${str(d.dashboard)}" (${str(d.shared).toLowerCase()})`;
    case "dashboard_updated": {
      const from = /** @type {Record<string, unknown>} */ (d.from ?? {});
      const to = /** @type {Record<string, unknown>} */ (d.to ?? {});
      const parts = /** @type {const} */ (["name", "layout", "shared"]).filter((k) => from[k] !== to[k]).map((k) => `${k === "shared" ? "sharing" : k} ${str(from[k])} → ${str(to[k])}`);
      const fg = (/** @type {string[]} */ (from.gadgets) ?? []).join(", ");
      const tg = (/** @type {string[]} */ (to.gadgets) ?? []).join(", ");
      if (fg !== tg) parts.push(`gadgets now ${tg || "none"}`);
      return `Edited the dashboard "${str(d.dashboard)}": ${parts.join("; ") || "no change"}`;
    }
    case "dashboard_deleted":
      return `Deleted the dashboard "${str(d.dashboard)}"`;
    case "automation_rule_created":
      return `Created the automation rule "${str(d.name)}" (${d.enabled ? "on" : "off"}): ${str(d.trigger).toLowerCase()}, then ${(/** @type {string[]} */ (d.actions) ?? []).join(", ").toLowerCase()}`;
    case "automation_rule_updated": {
      const from = /** @type {Record<string, unknown>} */ (d.from ?? {});
      const to = /** @type {Record<string, unknown>} */ (d.to ?? {});
      const parts = /** @type {const} */ (["name", "enabled", "trigger", "scope", "condition"]).filter((k) => from[k] !== to[k]).map((k) => (k === "enabled" ? (to.enabled ? "turned on" : "turned off") : `${k} ${str(from[k])} → ${str(to[k])}`));
      if (JSON.stringify(from.actions) !== JSON.stringify(to.actions)) parts.push(`actions now ${(/** @type {string[]} */ (to.actions) ?? []).join(", ").toLowerCase()}`);
      return `Edited the automation rule "${str(d.name)}": ${parts.join("; ") || "no change"}`;
    }
    case "automation_rule_deleted":
      return `Deleted the automation rule "${str(d.name)}"`;
    case "automation_rule_run":
      return `Ran the automation rule "${str(d.name)}" by hand${d.key ? ` on ${str(d.key)}` : ""}`;
    case "sprint_created":
      return `Planned ${str(d.sprint)} on ${name}, starting ${str(d.start)} for ${str(d.weeks)} week${d.weeks === 1 ? "" : "s"}`;
    case "sprint_updated": {
      const from = /** @type {Record<string, unknown>} */ (d.from ?? {});
      const to = /** @type {Record<string, unknown>} */ (d.to ?? {});
      const parts = /** @type {const} */ (["name", "goal", "start", "end"]).filter((k) => from[k] !== to[k]).map((k) => `${k} ${str(from[k]) || "none"} → ${str(to[k]) || "none"}`);
      return `Edited ${str(d.sprint)} on ${name}: ${parts.join("; ") || "no change"}`;
    }
    case "sprint_deleted":
      return `Deleted ${str(d.sprint)} on ${name}; ${str(d.itemsToBacklog)} items went back to the backlog`;
    case "sprint_started":
      return `Started ${str(d.sprint)} on ${name}, ending ${str(d.end)}`;
    case "sprint_completed":
      return `Completed ${str(d.sprint)} on ${name}: ${str(d.completedPoints)} of ${str(d.committedPoints)} committed points done; unfinished work to ${str(d.unfinishedTo)}`;
    case "sprint_scope_changed":
      return `Moved ${(/** @type {string[]} */ (d.keys) ?? []).join(", ")} to ${str(d.to)} on ${name}`;
    case "backlog_ranked":
      return `Re-ranked ${(/** @type {string[]} */ (d.keys) ?? []).join(", ")} in ${name}'s backlog${d.before ? `, above ${str(d.before)}` : ""}`;
    case "workflow_created":
      return `Created the workflow ${str(d.workflow)}, a copy of ${str(d.copiedFrom)}`;
    case "workflow_updated": {
      const to = /** @type {{ statuses?: string[]; moves?: string[] }} */ (d.to ?? {});
      const from = /** @type {{ statuses?: string[]; moves?: string[] }} */ (d.from ?? {});
      const parts = [
        ...(d.renamed ? [`renamed from ${str(/** @type {{ from: unknown }} */ (d.renamed).from)}`] : []),
        ...(JSON.stringify(from.statuses) !== JSON.stringify(to.statuses) ? [`statuses now ${(to.statuses ?? []).join(", ")}`] : []),
        ...(JSON.stringify(from.moves) !== JSON.stringify(to.moves) ? [`${(to.moves ?? []).length} moves: ${(to.moves ?? []).join("; ")}`] : []),
      ];
      return `Edited the ${str(d.workflow)} workflow${parts.length ? `: ${parts.join("; ")}` : ""}`;
    }
    case "workflow_deleted":
      return `Deleted the workflow ${str(d.workflow)}`;
    case "workflow_assigned": {
      const changed = /** @type {string[] | undefined} */ (d.changed) ?? [];
      const ws = Object.entries(/** @type {Record<string, { to: unknown }>} */ (d.workspaces ?? {})).map(([w, v]) => `${w} workspace → ${str(v.to)}`);
      const pr = Object.entries(/** @type {Record<string, { to: unknown }>} */ (d.projects ?? {})).map(([p, v]) => `${p} → ${str(v.to)}`);
      return `Changed which workflow is used: ${[...ws, ...pr].join("; ") || "no change"}${changed.length ? ` (${changed.length} project${changed.length === 1 ? "" : "s"} affected)` : ""}`;
    }
    case "status_created":
      return `Added the status ${str(d.status)} (${str(d.category).replace("_", " ").toLowerCase()})`;
    case "status_updated": {
      const from = /** @type {{ name?: unknown; category?: unknown }} */ (d.from ?? {});
      const to = /** @type {{ name?: unknown; category?: unknown }} */ (d.to ?? {});
      return `Changed the status ${str(from.name)}${from.name !== to.name ? ` to ${str(to.name)}` : ""}${from.category !== to.category ? `, now ${str(to.category).replace("_", " ").toLowerCase()}` : ""}`;
    }
    case "status_deleted":
      return `Deleted the status ${str(d.status)}${d.movedTo ? `; its work items moved to ${str(d.movedTo)}` : ""}`;
    case "work_items_moved":
      return `Moved ${str(d.count)} work item${d.count === 1 ? "" : "s"} from ${str(d.from)} to ${str(d.to)}: ${str(d.reason)}`;
    case "board_updated": {
      const parts = [
        ...(d.renamed ? [`renamed to ${str(/** @type {{ to: unknown }} */ (d.renamed).to)}`] : []),
        ...(d.swimlanes ? [`swimlanes ${str(/** @type {{ to: unknown }} */ (d.swimlanes).to)}`] : []),
        ...(d.columns ? [`columns: ${(/** @type {{ to: string[] }} */ (d.columns).to ?? []).join("; ")}`] : []),
      ];
      return `Changed the board ${str(d.board)}${parts.length ? `: ${parts.join("; ")}` : ""}`;
    }
    case "work_item_deleted":
      return `Deleted ${itemType(d.type)} ${str(d.key)} "${str(d.summary)}" from ${name}${d.subtasks ? ` with ${str(d.subtasks)} sub-task${d.subtasks === 1 ? "" : "s"}` : ""}`;
    case "comment_added":
      return `Commented on ${str(d.key)} "${str(d.summary)}": "${str(d.comment).slice(0, 120)}"`;
    case "comment_edited":
      return `Edited a comment on ${str(d.key)}: "${str(d.from).slice(0, 60)}" → "${str(d.to).slice(0, 60)}"`;
    case "comment_deleted":
      return `Deleted a comment on ${str(d.key)}: "${str(d.comment).slice(0, 120)}"`;
    case "link_added":
      return `Linked work items: ${str(d.link)}`;
    case "link_removed":
      return `Removed the link ${str(d.link)}`;
    case "attachment_added":
      return `Attached "${str(d.document)}" to ${str(d.key)}`;
    case "attachment_removed":
      return `Removed the attachment "${str(d.document)}" from ${str(d.key)}`;
    case "time_logged":
      return `Logged ${formatMinutes(Number(d.minutes))} on ${str(d.key)} for ${str(d.date)}${d.note ? `: "${str(d.note)}"` : ""}`;
    case "time_log_deleted":
      return `Removed ${formatMinutes(Number(d.minutes))} logged on ${str(d.key)} for ${str(d.date)}`;
    case "work_item_watched":
      return `Started watching ${str(d.key)} "${str(d.summary)}"`;
    case "work_item_unwatched":
      return `Stopped watching ${str(d.key)} "${str(d.summary)}"`;
    case "stage_commented":
      return `Commented on ${str(d.stage)}: "${str(d.comment)}"`;
    case "stage_changed":
      return `${d.kind === "send_back" || d.kind === "decline" ? "Sent" : "Moved"} ${str(d.name)} from ${str(d.from)} to ${str(d.to)}${d.reason ? `: ${str(d.reason)}` : ""}`;
    case "deliverable_added":
      return `Made "${str(d.document)}" the ${str(d.deliverable)}${d.version ? ` (version ${str(d.version)})` : ""}`;
    case "signoff_requested":
      return `Asked for sign-off on ${str(d.stage)}`;
    default:
      return e.action;
  }
}
const csvCell =
  /** @param {unknown} v
   * @returns {string}
   */ (v) => {
    const s = str(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
/**
 * @param {Props} arg17
 */
export default function ActivityPage({ users, systems, now }) {
  const [kind, setKind] = useState(/** @type {Kind | (() => Kind)} */ (""));
  const [user, setUser] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(/** @type {Page | null | (() => Page | null)} */ (null));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  // Search waits for a pause in typing.
  useEffect(() => {
    const id = setTimeout(() => setQuery(search.trim()), 350);
    return () => clearTimeout(id);
  }, [search]);
  const load = useCallback(
    /** @param {number} [before] */ async (before) => {
      setLoading(true);
      setError("");
      const params = new URLSearchParams({ limit: "100" });
      if (kind) params.set("kind", kind);
      if (user) params.set("user", user);
      if (query) params.set("q", query);
      if (before) params.set("before", String(before));
      try {
        const res = await /** @type {Promise<Page>} */ (/** @type {unknown} */ (api(`/activity?${params}`)));
        setPage((prev) => (before && prev ? { items: [...prev.items, ...res.items], next: res.next, stats: prev.stats } : res));
      } catch (e) {
        setError(e instanceof Error ? e.message : "Couldn't load the activity log");
      } finally {
        setLoading(false);
      }
    },
    [kind, user, query],
  );
  useEffect(() => {
    load();
  }, [load]);
  const items = page?.items ?? [];
  const stats = page?.stats;
  const downloadCsv = () => {
    const header = ["Time (UTC)", "Person", "Action", "What happened", "IP address", "Device"];
    const lines = items.map((e) => [e.at, e.actor, e.action, describe(e, users, systems), e.ip ?? "", device(e.agent)].map(csvCell).join(","));
    const blob = new Blob([[header.join(","), ...lines].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `pms-activity-${new Date(now).toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h2>Activity log</h2>
          <p>Who signed in, failed to sign in, and changed what. Kept for 12 months.</p>
        </div>
        <div className="page-actions">
          <button className="btn btn-ghost" onClick={() => load()} disabled={loading}>
            <RefreshCw size={16} /> Refresh
          </button>
          <button className="btn btn-navy" onClick={downloadCsv} disabled={!items.length}>
            <Download size={16} /> CSV
          </button>
        </div>
      </header>

      {stats && (
        <section className="stats">
          <div className="stat">
            <span className="stat-value text-navy">{stats.signins24h}</span>
            <span className="stat-label">Sign-ins, last 24 h</span>
          </div>
          <div className="stat">
            <span className={`stat-value ${stats.failed24h ? "text-red" : "text-green"}`}>{stats.failed24h}</span>
            <span className="stat-label">Failed sign-ins, 24 h</span>
          </div>
          <div className="stat">
            <span className="stat-value text-cyan">{stats.active7d}</span>
            <span className="stat-label">People active, 7 days</span>
          </div>
          <div className="stat">
            <span className="stat-value text-navy">{stats.changes7d}</span>
            <span className="stat-label">Changes, 7 days</span>
          </div>
        </section>
      )}

      <div className="viz-filters" role="group" aria-label="Activity filters">
        <div className="seg" role="radiogroup" aria-label="Kind of activity">
          {KINDS.map((k) => (
            <button key={k.key} role="radio" aria-checked={kind === k.key} className={kind === k.key ? "on" : ""} onClick={() => setKind(k.key)}>
              {k.label}
            </button>
          ))}
        </div>
        <select value={user} onChange={(e) => setUser(e.target.value)} aria-label="Person">
          <option value="">Everyone</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </select>
        <label className="search act-search">
          <Search size={16} />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, detail or IP" aria-label="Search activity" />
        </label>
      </div>

      {error && <p className="form-error banner">{error}</p>}

      <div className="table-wrap">
        <table className="table act-table">
          <thead>
            <tr>
              <th>When</th>
              <th>Who</th>
              <th>What happened</th>
              <th>From</th>
            </tr>
          </thead>
          <tbody>
            {items.map((e) => {
              const failed = e.action === "login_failed" || e.action === "account_locked" || e.action === "signin_ip_blocked";
              const signin = e.action === "login";
              return (
                <tr key={e.id} className={failed ? "act-failed" : ""}>
                  <td className="act-when" title={new Date(e.at).toLocaleString("en-GB")}>
                    <b>{timeAgo(e.at, now)}</b>
                    <small>{new Date(e.at).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</small>
                  </td>
                  <td>
                    <span className="user-cell">
                      <span className={`avatar ${e.userId ? "" : "unknown"}`}>{e.userId ? initials(e.actor) : "?"}</span>
                      <span>
                        <b>{e.actor}</b>
                        {!e.userId && <small>not a user</small>}
                      </span>
                    </span>
                  </td>
                  <td>
                    <span className="act-what">
                      {failed && <AlertTriangle size={15} className="text-red" aria-hidden="true" />}
                      {signin && <LogIn size={15} className="text-green" aria-hidden="true" />}
                      {describe(e, users, systems)}
                    </span>
                  </td>
                  <td className="act-from">
                    <span>{e.ip ?? "—"}</span>
                    <small>{device(e.agent)}</small>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!loading && !items.length && <p className="viz-empty act-empty">No activity matches these filters.</p>}
      </div>
      {page?.next && (
        <button className="btn btn-ghost act-more" onClick={() => load(/** @type {NonNullable<typeof page.next>} */ (page.next))} disabled={loading}>
          {loading ? "Loading…" : "Load older activity"}
        </button>
      )}
    </div>
  );
}
/** @typedef {"" | "signin" | "failed" | "account" | "systems" | "features" | "items" | "workflows" | "sprints" | "search" | "automation" | "integrations" | "schemes" | "service_desk" | "project" | "admin"} Kind */
/**
 * @typedef {Object} Props
 * @property {User[]} users
 * @property {System[]} systems
 * @property {number} now
 */
/**
 * @typedef {Object} Page
 * @property {ActivityEntry[]} items
 * @property {number | null} next
 * @property {{ signins24h: number; failed24h: number; active7d: number; changes7d: number }} [stats]
 */
