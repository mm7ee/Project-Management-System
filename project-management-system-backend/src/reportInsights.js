/** @import { ProjectReport, ProjectRow } from '../../project-management-system-frontend/src/data/projectReport' */
// What the Projects report says, in words: findings ranked by how much they need someone, each with its evidence and
// a recommended next step (the Excel export's Insights sheet and its Dashboard's "What stands out"). Worked out from
// the report's own figures only, so it never says more than the report shows the person exporting it.

const DAY = 86_400_000;
/** @typedef {"High" | "Medium" | "Info" | "Good"} Severity */
export const SEVERITY_RANK = /** @type {Record<Severity, number>} */ ({ High: 0, Medium: 1, Info: 2, Good: 3 });

/**
 * @typedef {Object} Insight
 * @property {Severity} severity
 * @property {string} area  Health, Schedule, Delivery, Flow, Resourcing, Lifecycle
 * @property {string} finding
 * @property {string} evidence
 * @property {string} recommendation
 * @property {string[]} projects  the projects it's about, by name
 */
/**
 * @typedef {Object} TrendWeek
 * @property {string} week
 * @property {number} created
 * @property {number} resolved
 * @property {number} hours
 * @property {number} scope
 * @property {number} done
 * @property {number | null} avgProgress
 */
/**
 * @typedef {Object} LifeSummary
 * @property {boolean} hasLifecycle
 * @property {{ phase: string; name: string; projects: number; overdue: number; avgDays: number | null; targetDays: number | null; onTime: number; late: number; sendBacks: number }[]} stages
 * @property {{ active: number; overdue: number; closed: number }} totals
 * @property {number | null} signoffTurnaroundDays
 * @property {string[]} bottlenecks
 * @property {Record<string, { rate: number | null }>} passRates
 * @property {Record<string, { open: number; total: number }>} findings
 */

const pct = (/** @type {number} */ n, /** @type {number} */ d) => (d ? Math.round((n / d) * 100) : 0);
const plural = (/** @type {number} */ n, /** @type {string} */ one, /** @type {string} */ many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = (/** @type {string[]} */ xs, max = 3) => (xs.length <= max ? xs.join(", ") : `${xs.slice(0, max).join(", ")} and ${xs.length - max} more`);
/** A project still being built: in progress, testing or waiting to deploy (not started, live and completed aren't). @param {ProjectRow} r */
const active = (r) => !r.finishedAt && ["WIP", "TESTING", "TO_DEPLOY"].includes(r.stage);

/**
 * The next step for a project needing attention, from why its health is what it is.
 * @param {ProjectRow} r
 * @returns {string}
 */
export function nextStep(r) {
  /** @type {string[]} */ const steps = [];
  const has = (/** @type {RegExp} */ re) => r.reasons.some((x) => re.test(x));
  if (has(/^Past its due date/) || r.schedule === "OVERDUE") steps.push("Agree a new due date or a recovery plan with the lead");
  if (has(/^Blocked for|open blocker/)) steps.push("Escalate and clear the blocker");
  if (has(/behind pace/)) steps.push("Re-plan the remaining work, cut scope or add capacity");
  if (has(/over its .*target/)) steps.push("Drive the lifecycle stage to its exit criteria, or record why it needs longer");
  if (has(/work items overdue/)) steps.push("Re-prioritise or re-date the overdue work items");
  if (has(/No progress update/)) steps.push("Ask the lead for a progress update");
  if (has(/^Due in/)) steps.push("Confirm it will land on time; reduce scope if not");
  if (!r.developers && active(r)) steps.push("Assign developers");
  if (!r.leadId) steps.push("Give it a lead");
  return steps.length ? steps.join("; ") : "Keep watching: review at the next portfolio meeting";
}

/**
 * The findings, most pressing first.
 * @param {{ report: ProjectReport; weeks: TrendWeek[]; life: LifeSummary | null; now: number; stallDays: number }} input
 * @returns {Insight[]}
 */
export function reportInsights({ report, weeks, life, now, stallDays }) {
  const rows = report.rows;
  const t = report.totals;
  /** @type {Insight[]} */ const out = [];
  const add = (/** @type {Insight} */ i) => out.push(i);
  const names = (/** @type {ProjectRow[]} */ xs) => xs.map((r) => r.name);
  if (!rows.length) {
    add({ severity: "Info", area: "Portfolio", finding: "No projects match this report's filters.", evidence: `${plural(t.portfolio, "project")} in the portfolio`, recommendation: "Widen the period or clear a filter.", projects: [] });
    return out;
  }

  // ---- health ----
  const red = rows.filter((r) => r.rag === "RED");
  const amber = rows.filter((r) => r.rag === "AMBER");
  const rated = rows.filter((r) => r.rag !== "NONE").length;
  if (red.length)
    add({
      severity: "High",
      area: "Health",
      finding: `${plural(red.length, "project")} ${red.length === 1 ? "is" : "are"} off track: ${pct(red.length, rated)}% of those rated.`,
      evidence: `Off track: ${list(names(red))}`,
      recommendation: "Review each with its lead this week; the Attention sheet gives the reason and a next step for each.",
      projects: names(red),
    });
  if (amber.length)
    add({
      severity: "Medium",
      area: "Health",
      finding: `${plural(amber.length, "project")} ${amber.length === 1 ? "is" : "are"} at risk.`,
      evidence: `At risk: ${list(names(amber))}`,
      recommendation: "Act on the early warnings before they turn red: most are blockers, slipping pace or a due date close by.",
      projects: names(amber),
    });
  if (rated && !red.length && !amber.length) add({ severity: "Good", area: "Health", finding: "Every rated project is on track.", evidence: `${plural(rated, "project")} rated green`, recommendation: "Keep the cadence of updates going.", projects: [] });

  // ---- schedule ----
  const late = rows.filter((r) => r.schedule === "OVERDUE");
  if (late.length) {
    const days = late.map((r) => Math.max(0, Math.floor((now - Date.parse(`${r.dueAt}T00:00:00Z`)) / DAY)));
    const worst = late[days.indexOf(Math.max(...days))];
    add({
      severity: "High",
      area: "Schedule",
      finding: `${plural(late.length, "project")} ${late.length === 1 ? "is" : "are"} past ${late.length === 1 ? "its" : "their"} due date, on average ${Math.round(days.reduce((a, b) => a + b, 0) / days.length)} days late.`,
      evidence: `Latest: ${worst.name}, ${Math.max(...days)} days past ${worst.dueAt}`,
      recommendation: "Re-baseline: agree realistic dates with each lead, or a recovery plan, and update them in PMS so the report stays honest.",
      projects: names(late),
    });
  }
  const soon = rows.filter((r) => r.schedule === "AT_RISK" && r.progress < 80);
  if (soon.length)
    add({
      severity: "Medium",
      area: "Schedule",
      finding: `${plural(soon.length, "project")} ${soon.length === 1 ? "is" : "are"} due within a week but below 80% done.`,
      evidence: soon.map((r) => `${r.name} (${r.progress}%, due ${r.dueAt})`).slice(0, 4).join("; "),
      recommendation: "Confirm with each lead what will land on the due date; agree scope to drop or a new date now rather than after it passes.",
      projects: names(soon),
    });

  // ---- delivery pace ----
  const behind = rows.filter((r) => r.expected !== null && active(r) && /** @type {number} */ (r.expected) - r.progress > 10).sort((a, b) => /** @type {number} */ (b.expected) - b.progress - (/** @type {number} */ (a.expected) - a.progress));
  if (behind.length) {
    const gap = (/** @type {ProjectRow} */ r) => /** @type {number} */ (r.expected) - r.progress;
    add({
      severity: behind.some((r) => gap(r) > 25) ? "High" : "Medium",
      area: "Delivery",
      finding: `${plural(behind.length, "project")} ${behind.length === 1 ? "is" : "are"} behind the pace needed to finish on time.`,
      evidence: behind.slice(0, 3).map((r) => `${r.name}: ${r.progress}% against ${r.expected}% expected (${gap(r)} points behind)`).join("; "),
      recommendation: "The bigger the gap, the sooner to act: re-plan the remaining work, reduce scope, or add people to the furthest behind.",
      projects: names(behind),
    });
  }
  const activeRows = rows.filter(active);
  if (activeRows.length) {
    const ahead = activeRows.filter((r) => r.expected !== null && r.progress >= /** @type {number} */ (r.expected));
    if (ahead.length) add({ severity: "Good", area: "Delivery", finding: `${plural(ahead.length, "project")} ${ahead.length === 1 ? "is" : "are"} at or ahead of plan.`, evidence: list(names(ahead)), recommendation: "Share what's working with the teams behind.", projects: names(ahead) });
  }
  const delivered = rows.filter((r) => r.finishedAt && r.finishedAt >= report.filters.from && r.finishedAt <= report.filters.to);
  if (delivered.length) add({ severity: "Good", area: "Delivery", finding: `${plural(delivered.length, "project")} delivered in this period.`, evidence: list(names(delivered), 5), recommendation: "Close them out: release notes, sign-off and lessons learned.", projects: names(delivered) });

  // ---- updates, blockers, requests ----
  const stale = rows.filter((r) => active(r) && r.daysSinceUpdate !== null && r.daysSinceUpdate >= stallDays).sort((a, b) => /** @type {number} */ (b.daysSinceUpdate) - /** @type {number} */ (a.daysSinceUpdate));
  if (stale.length)
    add({
      severity: stale.some((r) => /** @type {number} */ (r.daysSinceUpdate) >= stallDays * 2) ? "High" : "Medium",
      area: "Health",
      finding: `${plural(stale.length, "project")} ${stale.length === 1 ? "has" : "have"} had no progress update for ${stallDays} days or more.`,
      evidence: stale.slice(0, 4).map((r) => `${r.name} (${r.daysSinceUpdate} days)`).join("; "),
      recommendation: "Request an update from each lead in PMS; a project nobody updates can't be steered.",
      projects: names(stale),
    });
  if (t.openBlockers) {
    const blocked = rows.filter((r) => r.openBlockers);
    add({
      severity: rows.some((r) => r.reasons.some((x) => /^Blocked for/.test(x))) ? "High" : "Medium",
      area: "Health",
      finding: `${plural(t.openBlockers, "open blocker")} on ${plural(blocked.length, "project")}.`,
      evidence: blocked.map((r) => `${r.name} (${r.openBlockers})`).slice(0, 4).join("; "),
      recommendation: "Name an owner and a date for each blocker; escalate any older than a week.",
      projects: names(blocked),
    });
  }
  if (t.overdueRequests)
    add({ severity: "Medium", area: "Health", finding: `${plural(t.overdueRequests, "update request")} unanswered for over 3 working days.`, evidence: `${plural(t.openRequests, "request")} open in all`, recommendation: "Follow up with the developers concerned; unanswered requests hide problems.", projects: names(rows.filter((r) => r.overdueRequests)) });

  // ---- work item flow ----
  if (t.openItems) {
    const share = pct(t.overdueItems, t.openItems);
    const worst = [...rows].filter((r) => r.overdueItems).sort((a, b) => b.overdueItems - a.overdueItems);
    add({
      severity: share > 20 ? "High" : share > 10 ? "Medium" : "Good",
      area: "Flow",
      finding: share ? `${share}% of open work items are overdue (${t.overdueItems} of ${t.openItems}).` : `No open work item is overdue (${t.openItems} open).`,
      evidence: worst.length ? `Most overdue: ${worst.slice(0, 3).map((r) => `${r.name} (${r.overdueItems})`).join("; ")}` : "Due dates are being kept",
      recommendation: share > 10 ? "Triage the overdue items: re-date what's still wanted, close what isn't, and unblock the rest." : "Keep due dates realistic as work is added.",
      projects: names(worst),
    });
  }
  const recent = weeks.slice(-4);
  if (recent.length >= 2) {
    const created = recent.reduce((n, w) => n + w.created, 0);
    const resolved = recent.reduce((n, w) => n + w.resolved, 0);
    const perWeek = resolved / recent.length;
    if (created || resolved) {
      const growing = created > resolved * 1.2 && created - resolved >= 3;
      const shrinking = resolved > created * 1.2 && resolved - created >= 3;
      add({
        severity: growing ? "Medium" : shrinking ? "Good" : "Info",
        area: "Flow",
        finding: growing
          ? `Work is arriving faster than it's finished: ${created} items created against ${resolved} resolved in the last ${recent.length} weeks.`
          : shrinking
            ? `The backlog is shrinking: ${resolved} items resolved against ${created} created in the last ${recent.length} weeks.`
            : `Work in and out is balanced: ${created} created, ${resolved} resolved in the last ${recent.length} weeks.`,
        evidence: `About ${Math.round(perWeek * 10) / 10} items resolved a week${t.openItems && perWeek ? `; at that rate the ${t.openItems} open items take about ${Math.ceil(t.openItems / perWeek)} weeks` : ""}`,
        recommendation: growing ? "Limit work in progress and agree priorities with the business before taking more on." : "Keep the pace; watch the forecast against due dates.",
        projects: [],
      });
    }
    const hours = recent.reduce((n, w) => n + w.hours, 0);
    if (hours) add({ severity: "Info", area: "Flow", finding: `${Math.round(hours)} hours logged in the last ${recent.length} weeks.`, evidence: `${Math.round((hours / recent.length) * 10) / 10} hours a week`, recommendation: "Compare with capacity in Settings → Workload limits.", projects: [] });
  }

  // ---- resourcing ----
  const over = report.developers.filter((d) => d.overloaded);
  if (over.length)
    add({
      severity: over.length > 2 ? "High" : "Medium",
      area: "Resourcing",
      finding: `${plural(over.length, "developer")} ${over.length === 1 ? "is" : "are"} over the workload limit.`,
      evidence: over.map((d) => `${d.name} (${d.reasons.join(", ")})`).slice(0, 4).join("; "),
      recommendation: "Rebalance: move a project or feature requests to someone with room (the Resourcing sheet shows who).",
      projects: [],
    });
  const noTeam = activeRows.filter((r) => !r.developers);
  if (noTeam.length) add({ severity: "Medium", area: "Resourcing", finding: `${plural(noTeam.length, "project")} in progress ${noTeam.length === 1 ? "has" : "have"} no developer assigned.`, evidence: list(names(noTeam)), recommendation: "Assign developers, or move them back to Upcoming.", projects: names(noTeam) });
  const noLead = rows.filter((r) => !r.leadId && !r.finishedAt);
  if (noLead.length) add({ severity: "Medium", area: "Resourcing", finding: `${plural(noLead.length, "project")} ${noLead.length === 1 ? "has" : "have"} no lead.`, evidence: list(names(noLead)), recommendation: "Give each a lead: someone has to own the date.", projects: names(noLead) });
  /** @type {Map<string, number>} */ const byLead = new Map();
  for (const r of activeRows) if (r.lead) byLead.set(r.lead, (byLead.get(r.lead) ?? 0) + 1);
  const busiest = [...byLead].sort((a, b) => b[1] - a[1])[0];
  if (busiest && busiest[1] >= 4) add({ severity: "Info", area: "Resourcing", finding: `${busiest[0]} leads ${busiest[1]} active projects, the most of anyone.`, evidence: `${byLead.size} people lead the ${activeRows.length} active projects`, recommendation: "Check they have the time; share the lead role if not.", projects: [] });

  // ---- lifecycle ----
  if (life?.hasLifecycle) {
    if (life.totals.overdue) add({ severity: "Medium", area: "Lifecycle", finding: `${plural(life.totals.overdue, "project")} ${life.totals.overdue === 1 ? "is" : "are"} over the target time for ${life.totals.overdue === 1 ? "its" : "their"} lifecycle stage.`, evidence: life.stages.filter((s) => s.overdue).map((s) => `${s.name} (${s.overdue})`).join("; "), recommendation: "Push each stage to its exit criteria, or record why it needs longer.", projects: [] });
    if (life.bottlenecks.length) add({ severity: "Medium", area: "Lifecycle", finding: `Bottleneck stages: ${life.bottlenecks.join(", ")}.`, evidence: life.stages
          .filter((s) => life.bottlenecks.includes(s.name))
          .map((s) => (s.avgDays ? `${s.name}: ${s.avgDays} business days on average against a ${s.targetDays ?? "?"}-day target` : `${s.name}: ${plural(s.projects, "project")} in it now, ${s.overdue} over target`))
          .join("; "), recommendation: "Look at what these stages wait on (sign-offs, environments, testers) and remove it.", projects: [] });
    if (life.signoffTurnaroundDays !== null && life.signoffTurnaroundDays > 5) add({ severity: "Medium", area: "Lifecycle", finding: `Sign-offs take ${life.signoffTurnaroundDays} days on average.`, evidence: "From the request to the last signature", recommendation: "Agree a turnaround with the signatories, and use reminders.", projects: [] });
    for (const [k, v] of Object.entries(life.passRates)) if (v.rate !== null && v.rate < 80) add({ severity: "Medium", area: "Lifecycle", finding: `The ${k} pass rate is ${v.rate}%.`, evidence: "Test runs in the lifecycle's testing stages", recommendation: "Look at the failing cases before release; quality caught late costs more.", projects: [] });
    const sentBack = life.stages.filter((s) => s.sendBacks).sort((a, b) => b.sendBacks - a.sendBacks)[0];
    if (sentBack) add({ severity: "Info", area: "Lifecycle", finding: `${sentBack.name} sends work back the most (${plural(sentBack.sendBacks, "time")}).`, evidence: "Send-backs and declined sign-offs", recommendation: "Tighten what the stage before it must deliver.", projects: [] });
  }
  return out.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
}
