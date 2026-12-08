/** @import { Cell, Chart, Sheet } from './xlsx' */
/** @import { ProjectReport, ProjectRow } from '../../project-management-system-frontend/src/data/projectReport' */
/** @import { LifeSummary, TrendWeek } from './reportInsights' */
// The Projects report as an Excel workbook (GET /api/reports/projects/export.xlsx): a Dashboard with the headline
// figures, what stands out and native charts; the Insights, written from the figures with what to do about each; the
// projects needing attention, each with a next step; then the data, as Excel tables with colours, data bars, links back
// to PMS and formulas: Projects, Resourcing, Trends by week, Throughput, Work items, Lifecycle; and About (the filters
// and how health is judged). The charts read a hidden "Chart data" sheet.
import { PALETTE as P, excelDate, sheetRange } from "./xlsx";
import { SEVERITY_RANK, nextStep, reportInsights } from "./reportInsights";
import { STAGE_KEYS, STAGE_LABEL } from "../../project-management-system-frontend/src/data/projectReport";
import { SCHEDULE_META } from "../../project-management-system-frontend/src/data/systems";
import { RAG_META, RAG_RULES } from "../../project-management-system-frontend/src/data/projectHealth";
import { BRAND } from "../../project-management-system-frontend/src/data/brand";

const DAY = 86_400_000;
const HEALTH_COLOURS = { RED: "C0392B", AMBER: "E39B1B", GREEN: "27AE60", NONE: "B0B8C4" };
const SCHEDULE_COLOURS = { OVERDUE: "C0392B", AT_RISK: "E39B1B", ON_TRACK: "27AE60", DONE: "1F63B8", UNSCHEDULED: "B0B8C4" };
const DATA = "Chart data";

/**
 * @typedef {Object} WorkbookInput
 * @property {ProjectReport} report
 * @property {{ weeks: TrendWeek[]; throughput: { id: string; name: string; resolved: number; hours: number }[] }} trends
 * @property {Cell[][]} items  [key, project, type, status, category, priority, assignee, points, due, created, resolved, overdue]
 * @property {LifeSummary} life
 * @property {string} heading  "Organisation · Workspace"
 * @property {string} by  who exported it
 * @property {string[]} filters  the filters in words
 * @property {string} publicUrl  PMS's address, for links back to each project
 * @property {number} stallDays
 * @property {number} now
 * @property {{ name: string; data: Uint8Array; type: "png" | "jpeg"; w: number; h: number } | null} [logo]  the organisation's, top right of the Dashboard and About sheets
 */

/**
 * @param {WorkbookInput} w
 * @returns {Sheet[]}
 */
export function projectWorkbook(w) {
  const { report, trends, now } = w;
  const t = report.totals;
  const rows = report.rows;
  const insights = reportInsights({ report, weeks: trends.weeks, life: w.life.hasLifecycle ? w.life : null, now, stallDays: w.stallDays });
  const link = (/** @type {string} */ id) => (w.publicUrl ? `${w.publicUrl.replace(/\/$/, "")}/#/projects/${id}` : undefined);
  const period = `${fmtDate(report.filters.from)} to ${fmtDate(report.filters.to)}`;
  const generated = new Date(report.generatedAt).toLocaleString("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Harare" });

  // ---------- Chart data (hidden): every chart's numbers, in blocks ----------
  /** @type {Cell[][]} */ const cd = [];
  const put = (/** @type {number} */ r, /** @type {number} */ c, /** @type {Cell} */ v) => {
    while (cd.length <= r) cd.push([]);
    cd[r][c] = v;
  };
  const block = (/** @type {number} */ col, /** @type {string[]} */ heads, /** @type {Cell[][]} */ data) => {
    heads.forEach((h, i) => put(0, col + i, h));
    const body = data.length ? data : [["None", ...heads.slice(1).map(() => 0)]];
    body.forEach((row, r) => row.forEach((v, i) => put(r + 1, col + i, v)));
    return body.length;
  };
  // Only the health and schedule groups with projects in them (an empty slice is just a stray "0").
  const ALL_RAGS = /** @type {const} */ (["RED", "AMBER", "GREEN", "NONE"]);
  const RAGS = ALL_RAGS.filter((k) => t.byRag[k]).length ? ALL_RAGS.filter((k) => t.byRag[k]) : [...ALL_RAGS];
  const nHealth = block(0, ["Health", "Projects"], RAGS.map((k) => [RAG_META[k].label, t.byRag[k]]));
  const stagesShown = STAGE_KEYS.filter((k) => t.byStage[k]);
  const nStage = block(3, ["Stage", "Projects"], (stagesShown.length ? stagesShown : STAGE_KEYS).map((k) => [STAGE_LABEL[k], t.byStage[k]]));
  const schedKeys = /** @type {(keyof typeof SCHEDULE_COLOURS)[]} */ (Object.keys(SCHEDULE_COLOURS)).filter((k) => t.bySchedule[k]);
  const nSched = block(6, ["Schedule", "Projects"], schedKeys.map((k) => [SCHEDULE_META[k].label, t.bySchedule[k]]));
  const pace = rows
    .filter((r) => r.expected !== null && !r.finishedAt)
    .sort((a, b) => /** @type {number} */ (b.expected) - b.progress - (/** @type {number} */ (a.expected) - a.progress))
    .slice(0, 12);
  const nPace = block(9, ["Project", "Progress %", "Expected %"], pace.map((r) => [short(r.name), r.progress, r.expected]));
  const weeks = trends.weeks;
  const nWeeks = block(13, ["Week", "Created", "Resolved", "Total items", "Done items", "Average progress %"], weeks.map((x) => [fmtWeek(x.week), x.created, x.resolved, x.scope, x.done, x.avgProgress]));
  const devs = [...report.developers].sort((a, b) => b.projects - a.projects || a.name.localeCompare(b.name)).slice(0, 15);
  const nDevs = block(20, ["Developer", "Projects"], devs.map((d) => [d.name, d.projects]));
  // Stages with time actually spent in them (a project has left them), so the chart compares real averages.
  const lifeStages = w.life.hasLifecycle ? w.life.stages.filter((s) => s.avgDays !== null && s.avgDays > 0) : [];
  const nLife = block(23, ["Stage", "Average days", "Target days"], lifeStages.map((s) => [s.name, s.avgDays ?? 0, s.targetDays ?? 0]));
  const R = (/** @type {number} */ c, /** @type {number} */ n) => sheetRange(DATA, c, 1, c, n);

  // ---------- Dashboard ----------
  /** @type {Cell[][]} */ const dash = [];
  /** @type {string[]} */ const merges = [];
  /** @type {Record<number, number>} */ const heights = {};
  const at = (/** @type {number} */ r, /** @type {number} */ c, /** @type {Cell} */ v) => {
    while (dash.length <= r) dash.push([]);
    dash[r][c] = v;
  };
  const span = (/** @type {number} */ r, /** @type {number} */ c1, /** @type {number} */ c2) => merges.push(`${col(c1)}${r + 1}:${col(c2)}${r + 1}`);
  at(0, 0, { v: "Projects report", style: "title" });
  span(0, 0, 11);
  heights[0] = 34;
  at(1, 0, { v: `${w.heading} · ${period}`, style: { font: { b: true, sz: 12, color: P.ink } } });
  span(1, 0, 11);
  at(2, 0, { v: `Generated ${generated} by ${w.by}${w.filters.length > 1 ? ` · ${w.filters.slice(1).join(" · ")}` : ""} · ${BRAND.poweredBy}`, style: "subtitle" });
  span(2, 0, 11);
  // Headline figures: two rows of six tiles, each two columns wide.
  const late = t.bySchedule.OVERDUE ?? 0;
  const overdueShare = t.openItems ? Math.round((t.overdueItems / t.openItems) * 100) : 0;
  /** @type {[string, number | string, string][][]} */ const tiles = [
    [
      ["Projects in this report", t.projects, "kpi"],
      ["Off track", t.byRag.RED, t.byRag.RED ? "red" : "green"],
      ["At risk", t.byRag.AMBER, t.byRag.AMBER ? "amber" : "green"],
      ["On track", t.byRag.GREEN, "green"],
      ["Past their due date", late, late ? "red" : "green"],
      ["Average progress (being built)", `${t.averageProgress}%`, "kpi"],
    ],
    [
      ["Need attention", t.needsAttention, t.needsAttention ? "amber" : "green"],
      ["Open blockers", t.openBlockers, t.openBlockers ? "red" : "green"],
      ["Open work items", t.openItems, "kpi"],
      ["Overdue work items", `${t.overdueItems} (${overdueShare}%)`, overdueShare > 20 ? "red" : overdueShare > 10 ? "amber" : "green"],
      ["Developers over the limit", t.overloadedDevelopers, t.overloadedDevelopers ? "amber" : "green"],
      ["Unanswered update requests", t.overdueRequests, t.overdueRequests ? "amber" : "green"],
    ],
  ];
  const tileStyle = { kpi: ["kpiValue", "kpiLabel"], red: ["kpiRed", "kpiRedLabel"], amber: ["kpiAmber", "kpiAmberLabel"], green: ["kpiGreen", "kpiGreenLabel"] };
  tiles.forEach((line, li) => {
    const vr = 4 + li * 3;
    heights[vr] = 38;
    heights[vr + 1] = 30;
    line.forEach(([label, value, tone], i) => {
      const [vs, ls] = tileStyle[/** @type {keyof typeof tileStyle} */ (tone)];
      at(vr, i * 2, { v: value, style: vs });
      at(vr, i * 2 + 1, { v: null, style: vs });
      at(vr + 1, i * 2, { v: label, style: ls });
      at(vr + 1, i * 2 + 1, { v: null, style: ls });
      span(vr, i * 2, i * 2 + 1);
      span(vr + 1, i * 2, i * 2 + 1);
    });
  });
  // What stands out: the five most pressing insights.
  let r0 = 11;
  at(r0, 0, { v: "What stands out", style: "section" });
  for (let c = 1; c < 12; c++) at(r0, c, { v: null, style: "section" });
  const top = insights.slice(0, 6);
  top.forEach((ins, i) => {
    const r = r0 + 1 + i;
    at(r, 0, { v: ins.severity, style: severityStyle(ins.severity) });
    at(r, 1, { v: `${ins.finding} ${ins.recommendation}`, style: "wrap" });
    span(r, 1, 11);
    heights[r] = 32;
  });
  r0 += top.length + 2;
  at(r0, 0, { v: "The full list, with the evidence for each, is on the Insights sheet; the projects to act on are on the Attention sheet.", style: "note" });
  span(r0, 0, 11);
  r0 += 2;
  at(r0, 0, { v: "Charts", style: "section" });
  for (let c = 1; c < 12; c++) at(r0, c, { v: null, style: "section" });
  const c0 = r0 + 1;
  /** @type {Chart[]} */ const charts = [
    { type: "doughnut", title: "Health", categories: R(0, nHealth), series: [{ name: "Projects", values: R(1, nHealth), color: P.navy, pointColors: RAGS.map((k) => HEALTH_COLOURS[k]) }], at: { col: 0, row: c0, cols: 4, rows: 15 }, labels: true },
    { type: "column", title: "Projects by stage", categories: R(3, nStage), series: [{ name: "Projects", values: R(4, nStage), color: P.blue }], at: { col: 4, row: c0, cols: 4, rows: 15 }, labels: true, legend: false },
    { type: "doughnut", title: "Schedule", categories: R(6, nSched), series: [{ name: "Projects", values: R(7, nSched), color: P.navy, pointColors: schedKeys.map((k) => SCHEDULE_COLOURS[k]) }], at: { col: 8, row: c0, cols: 4, rows: 15 }, labels: true },
    { type: "bar", title: "Progress against plan (furthest behind first)", categories: R(9, nPace), series: [{ name: "Progress %", values: R(10, nPace), color: P.navy }, { name: "Expected by today %", values: R(11, nPace), color: "9DBDF0" }], at: { col: 0, row: c0 + 16, cols: 6, rows: 20 }, numFmt: '0"%"', max: 100 },
    { type: "line", title: "Work items created and resolved, by week", categories: R(13, nWeeks), series: [{ name: "Created", values: R(14, nWeeks), color: "E39B1B" }, { name: "Resolved", values: R(15, nWeeks), color: P.blue }], at: { col: 6, row: c0 + 16, cols: 6, rows: 20 } },
    { type: "bar", title: "Projects per developer", categories: R(20, nDevs), series: [{ name: "Projects", values: R(21, nDevs), color: P.blue, pointColors: devs.map((d) => (d.overloaded ? P.red : null)) }], at: { col: 0, row: c0 + 37, cols: 6, rows: 20 }, labels: true, legend: false },
    { type: "line", title: "Burn-up: all work items and those done", categories: R(13, nWeeks), series: [{ name: "Total items", values: R(16, nWeeks), color: "8A94A6" }, { name: "Done items", values: R(17, nWeeks), color: P.green }], at: { col: 6, row: c0 + 37, cols: 6, rows: 20 } },
  ];
  if (lifeStages.length) charts.push({ type: "column", title: "Lifecycle: average business days in each stage against its target", categories: R(23, nLife), series: [{ name: "Average days", values: R(24, nLife), color: P.navy }, { name: "Target days", values: R(25, nLife), color: "9DBDF0" }], at: { col: 0, row: c0 + 58, cols: 12, rows: 18 } });
  // Rows reach the charts' bottom, so they're within the sheet.
  at(c0 + (lifeStages.length ? 77 : 58), 0, null);

  // ---------- Insights ----------
  /** @type {Cell[][]} */ const ins = [["#", "Severity", "Area", "Finding", "Evidence", "Recommendation", "Projects"]];
  insights.forEach((x, i) => ins.push([i + 1, { v: x.severity, style: severityStyle(x.severity) }, x.area, { v: x.finding, style: "wrap" }, { v: x.evidence, style: "wrap" }, { v: x.recommendation, style: "wrap" }, { v: x.projects.join(", "), style: "wrap" }]));

  // ---------- Attention ----------
  const attention = rows
    .filter((r) => r.rag === "RED" || r.rag === "AMBER" || r.schedule === "OVERDUE" || r.openBlockers)
    .sort((a, b) => RAG_META[b.rag].rank - RAG_META[a.rag].rank || gapOf(b) - gapOf(a) || a.name.localeCompare(b.name));
  /** @type {Cell[][]} */ const att = [["Project", "Health", "Schedule", "Lead", "Progress %", "Expected %", "Why", "Recommended next step", "Open blockers", "Overdue work items", "Due"]];
  for (const r of attention)
    att.push([
      { v: r.name, link: link(r.id), style: "link" },
      r.ragLabel,
      r.scheduleLabel,
      r.lead,
      r.progress,
      r.expected,
      { v: r.reasons.join("; "), style: "wrap" },
      { v: nextStep(r), style: "wrap" },
      r.openBlockers,
      r.overdueItems,
      excelDate(r.dueAt),
    ]);
  if (attention.length === 0) att.push(["Nothing needs attention right now.", "", "", "", null, null, "", "", null, null, null]);

  // ---------- Projects ----------
  /** @type {Cell[][]} */ const proj = [
    ["Project", "Workspace", "Stage", "Schedule", "Health", "Progress %", "Expected %", "Variance (points)", "Lead", "Developers", "Developer names", "Open work items", "Overdue work items", "Overdue share %", "Done work items", "Open blockers", "Open update requests", "Overdue update requests", "Started", "Due", "Days to due date", "Delivered", "Last update", "Days since last update", "Health reasons"],
  ];
  rows.forEach((r, i) => {
    const n = i + 2;
    const variance = r.expected === null ? null : r.progress - r.expected;
    const share = r.openItems ? Math.round((r.overdueItems / r.openItems) * 100) : null;
    const toDue = r.dueAt && !r.finishedAt ? Math.round((Date.parse(`${r.dueAt}T00:00:00Z`) - Date.parse(new Date(now).toISOString().slice(0, 10) + "T00:00:00Z")) / DAY) : null;
    proj.push([
      { v: r.name, link: link(r.id), style: "link" },
      r.workspace,
      r.stageLabel,
      r.scheduleLabel,
      r.ragLabel,
      r.progress,
      r.expected,
      variance === null ? null : { v: variance, f: `IF(G${n}="","",F${n}-G${n})` },
      r.lead,
      r.developers,
      r.developerNames.join(", "),
      r.openItems,
      r.overdueItems,
      share === null ? null : { v: share, f: `IF(L${n}=0,"",ROUND(M${n}/L${n}*100,0))` },
      r.doneItems,
      r.openBlockers,
      r.openRequests,
      r.overdueRequests,
      excelDate(r.startedAt),
      excelDate(r.dueAt),
      toDue === null ? null : { v: toDue, f: `IF(OR(T${n}="",V${n}<>""),"",T${n}-TODAY())` },
      excelDate(r.finishedAt),
      excelDate(r.lastUpdate),
      r.daysSinceUpdate,
      { v: r.reasons.join("; "), style: "wrap" },
    ]);
  });
  const pn = Math.max(2, rows.length + 1);

  // ---------- Resourcing ----------
  /** @type {Cell[][]} */ const res = [["Developer", "Projects (all)", "Open feature requests", "Over the limit", "Why", "Projects in this report"]];
  for (const d of [...report.developers].sort((a, b) => Number(b.overloaded) - Number(a.overloaded) || b.projects - a.projects)) res.push([d.name, d.projects, d.openFeatures, d.overloaded ? "Yes" : "No", d.reasons.join("; "), { v: d.projectsInReport.join(", "), style: "wrap" }]);
  const dn = Math.max(2, report.developers.length + 1);

  // ---------- Trends by week ----------
  /** @type {Cell[][]} */ const wk = [["Week starting", "Average progress %", "Items created", "Items resolved", "Net change", "Hours logged", "Total items (burn-up)", "Done items (burn-up)", "Done %"]];
  weeks.forEach((x, i) => {
    const n = i + 2;
    wk.push([excelDate(x.week), x.avgProgress, x.created, x.resolved, { v: x.created - x.resolved, f: `C${n}-D${n}` }, x.hours, x.scope, x.done, { v: x.scope ? Math.round((x.done / x.scope) * 100) : 0, f: `IF(G${n}=0,0,ROUND(H${n}/G${n}*100,0))` }]);
  });
  const wn = Math.max(2, weeks.length + 1);

  // ---------- Throughput ----------
  /** @type {Cell[][]} */ const thr = [["Project", "Items resolved in the period", "Hours logged in the period", "Hours per resolved item"]];
  trends.throughput.forEach((x, i) => thr.push([{ v: x.name, link: link(x.id), style: "link" }, x.resolved, x.hours, x.resolved ? { v: Math.round((x.hours / x.resolved) * 10) / 10, f: `IF(B${i + 2}=0,"",ROUND(C${i + 2}/B${i + 2},1))` } : null]));
  const tn = Math.max(2, trends.throughput.length + 1);

  // ---------- Work items ----------
  const today = new Date(now).toISOString().slice(0, 10);
  /** @type {Cell[][]} */ const items = [["Item", "Project", "Type", "Status", "Status category", "Priority", "Assignee", "Story points", "Due", "Created", "Resolved", "Overdue", "Days overdue", "Age (days)"]];
  for (const it of w.items) {
    const [key, project, type, status, category, priority, assignee, points, due, created, resolved, overdue] = it;
    const daysOver = overdue === "Yes" && typeof due === "string" ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${due}T00:00:00Z`)) / DAY) : null;
    const age = typeof created === "string" ? Math.round(((typeof resolved === "string" && resolved ? Date.parse(`${resolved}T00:00:00Z`) : Date.parse(`${today}T00:00:00Z`)) - Date.parse(`${created}T00:00:00Z`)) / DAY) : null;
    items.push([key, project, type, status, category, priority, assignee, points, excelDate(/** @type {string} */ (due)), excelDate(/** @type {string} */ (created)), excelDate(/** @type {string} */ (resolved)), overdue === "Yes" ? "Yes" : "", daysOver, age]);
  }
  const inN = Math.max(2, w.items.length + 1);

  // ---------- Lifecycle ----------
  /** @type {Cell[][]} */ const lc = w.life.hasLifecycle
    ? [
        ["Phase", "Stage", "Projects now", "Overdue now", "Average business days in stage", "Target (business days)", "Over target (days)", "On time", "Late", "Sent back"],
        ...w.life.stages.map(/** @returns {Cell[]} */ (s, i) => [s.phase, s.name, s.projects, s.overdue, s.avgDays, s.targetDays, s.avgDays !== null && s.targetDays ? { v: Math.round((s.avgDays - s.targetDays) * 10) / 10, f: `IF(OR(E${i + 2}="",F${i + 2}=""),"",ROUND(E${i + 2}-F${i + 2},1))` } : null, s.onTime, s.late, s.sendBacks]),
      ]
    : [["No project is on a lifecycle yet."]];
  const ln = Math.max(2, (w.life.hasLifecycle ? w.life.stages.length : 0) + 1);
  /** @type {Cell[][]} */ const lifeFacts = w.life.hasLifecycle
    ? [
        [],
        [{ v: "In short", style: "section" }, { v: null, style: "section" }],
        ["Active projects", w.life.totals.active],
        ["Overdue in their stage", w.life.totals.overdue],
        ["Closed", w.life.totals.closed],
        ["Average sign-off turnaround (days)", w.life.signoffTurnaroundDays],
        ["Bottlenecks", w.life.bottlenecks.join(", ") || "None"],
        ...Object.entries(w.life.passRates).map(/** @returns {Cell[]} */ ([k, v]) => [`${k} pass rate %`, v.rate]),
        ...Object.entries(w.life.findings).map(/** @returns {Cell[]} */ ([k, v]) => [`${k} security findings open / total`, `${v.open} / ${v.total}`]),
      ]
    : [];

  // ---------- About ----------
  /** @type {Cell[][]} */ const about = [
    [{ v: "About this report", style: "title" }],
    [{ v: w.heading, style: "subtitle" }],
    [],
    [{ v: "Generated", style: "bold" }, generated],
    [{ v: "Generated by", style: "bold" }, w.by],
    ...w.filters.map(/** @returns {Cell[]} */ (line) => {
      const [k, ...v] = line.split(": ");
      return [{ v: k, style: "bold" }, v.join(": ")];
    }),
    [],
    [{ v: "How health is judged", style: "section" }, { v: null, style: "section" }],
    ["Off track (red)", { v: `Any of: past its due date; blocked for over ${RAG_RULES.blockerDaysRed} days; over ${RAG_RULES.behindRed} points behind pace; over ${Math.round(RAG_RULES.overdueShareRed * 100)}% of open work items overdue; a lifecycle stage at ${RAG_RULES.stageOverFactorRed}× its target; no update for ${RAG_RULES.staleFactorRed}× the stall limit.`, style: "wrap" }],
    ["At risk (amber)", { v: `Any of: an open blocker; over ${RAG_RULES.behindAmber} points behind pace; over ${Math.round(RAG_RULES.overdueShareAmber * 100)}% of open work items overdue; due within ${RAG_RULES.dueSoonDays} days below ${RAG_RULES.dueSoonProgress}%; a stage over its target; no update for the stall limit (${w.stallDays} days).`, style: "wrap" }],
    ["On track (green)", { v: "On pace, unblocked and recently updated.", style: "wrap" }],
    ["Not rated", { v: "Not started yet, delivered, or on hold.", style: "wrap" }],
    ["Expected %", { v: "Where a project should be today to finish on its due date: the lifecycle's plan when it has one, else the share of the time from start to due date that has passed.", style: "wrap" }],
    ["Variance", { v: "Progress minus expected: negative is behind.", style: "wrap" }],
    [],
    [{ v: "Every figure respects what you may see in PMS: work items you can't open aren't counted.", style: "note" }],
    [{ v: BRAND.poweredBy, style: "note" }],
  ];

  // The organisation's logo, top right, inside a box that keeps its shape. Excel's column width in characters is
  // about 7 pixels each, plus 5.
  /** @returns {import("./xlsx").Picture[] | undefined} */
  const logoAt = (/** @type {number[]} */ widths, /** @type {number} */ maxH) => {
    const logo = w.logo;
    if (!logo) return undefined;
    const scale = Math.min(1, 200 / logo.w, maxH / logo.h);
    const lw = Math.round(logo.w * scale);
    const lh = Math.round(logo.h * scale);
    const px = widths.map((c) => Math.floor(c * 7 + 5));
    let x = px.reduce((a, c) => a + c, 0) - lw - 6;
    let col = 0;
    while (col < px.length - 1 && x >= px[col]) x -= px[col++];
    return [{ name: logo.name, data: logo.data, type: logo.type, w: lw, h: lh, at: { col, row: 0, dx: Math.max(0, x), dy: 4 } }];
  };
  heights[1] = heights[1] ?? 20;

  return [
    { name: "Dashboard", images: logoAt(Array(12).fill(14), 58), rows: dash, header: false, gridLines: false, widths: Array(12).fill(14), merges, rowHeights: heights, charts, tabColor: P.navy, freeze: { row: 0, col: 0 }, filter: false },
    {
      name: "Insights",
      rows: ins,
      table: "Insights",
      widths: [5, 11, 13, 52, 48, 52, 36],
      columnStyles: [{ valign: "top", align: "center" }, null, { valign: "top" }, null, null, null, null],
      tabColor: P.navy,
    },
    {
      name: "Attention",
      rows: att,
      table: attention.length ? "Attention" : undefined,
      widths: [30, 12, 12, 18, 11, 11, 52, 52, 13, 13, 13],
      columnStyles: [null, null, null, null, "pct", "pct", null, null, "int", "int", "date"],
      conditional: [...healthMarks(`B2:B${Math.max(2, attention.length + 1)}`), ...scheduleMarks(`C2:C${Math.max(2, attention.length + 1)}`), { type: "dataBar", ref: `E2:E${Math.max(2, attention.length + 1)}`, max: 100, color: P.blue }],
      freeze: { row: 1, col: 1 },
      tabColor: P.red,
    },
    {
      name: "Projects",
      rows: proj,
      table: "Projects",
      widths: [30, 16, 13, 12, 12, 11, 11, 12, 18, 11, 30, 12, 12, 12, 11, 11, 12, 12, 12, 12, 12, 12, 12, 12, 70],
      columnStyles: [null, null, null, null, null, "pct", "pct", "signed", null, "int", null, "int", "int", "pct", "int", "int", "int", "int", "date", "date", "int", "date", "date", "int", null],
      conditional: [
        ...healthMarks(`E2:E${pn}`),
        ...scheduleMarks(`D2:D${pn}`),
        { type: "dataBar", ref: `F2:F${pn}`, max: 100, color: P.blue },
        { type: "cellIs", ref: `H2:H${pn}`, operator: "lessThan", value: -RAG_RULES.behindAmber, mark: "red" },
        { type: "cellIs", ref: `H2:H${pn}`, operator: "greaterThanOrEqual", value: 0, mark: "green" },
        { type: "colorScale", ref: `N2:N${pn}` },
        { type: "cellIs", ref: `P2:P${pn}`, operator: "greaterThan", value: 0, mark: "red" },
        { type: "cellIs", ref: `U2:U${pn}`, operator: "lessThan", value: 0, mark: "red" },
        { type: "colorScale", ref: `X2:X${pn}` },
      ],
      freeze: { row: 1, col: 1 },
    },
    {
      name: "Resourcing",
      rows: res,
      table: "Resourcing",
      widths: [24, 14, 20, 14, 40, 60],
      columnStyles: [null, "int", "int", null, { wrap: true }, null],
      conditional: [{ type: "text", ref: `D2:D${dn}`, text: "Yes", mark: "red" }, { type: "dataBar", ref: `B2:B${dn}`, color: P.blue }, { type: "dataBar", ref: `C2:C${dn}`, color: "9DBDF0" }],
    },
    {
      name: "Trends by week",
      rows: wk,
      table: "Weeks",
      widths: [15, 18, 14, 14, 12, 14, 20, 20, 10],
      columnStyles: ["date", "pct", "int", "int", "int", "dec1", "int", "int", "pct"],
      conditional: [{ type: "cellIs", ref: `E2:E${wn}`, operator: "greaterThan", value: 0, mark: "amber" }, { type: "cellIs", ref: `E2:E${wn}`, operator: "lessThan", value: 0, mark: "green" }, { type: "dataBar", ref: `I2:I${wn}`, max: 100, color: P.green }],
    },
    {
      name: "Throughput",
      rows: thr,
      table: trends.throughput.length ? "Throughput" : undefined,
      widths: [32, 26, 26, 22],
      columnStyles: [null, "int", "dec1", "dec1"],
      conditional: [{ type: "dataBar", ref: `B2:B${tn}`, color: P.blue }, { type: "dataBar", ref: `C2:C${tn}`, color: "9DBDF0" }],
    },
    {
      name: "Work items",
      rows: items,
      table: w.items.length ? "WorkItems" : undefined,
      widths: [13, 26, 12, 16, 15, 11, 20, 12, 13, 13, 13, 10, 13, 11],
      columnStyles: [null, null, null, null, null, null, null, "int", "date", "date", "date", null, "int", "int"],
      conditional: [{ type: "text", ref: `L2:L${inN}`, text: "Yes", mark: "red" }, { type: "text", ref: `F2:F${inN}`, text: "Highest", mark: "red" }, { type: "colorScale", ref: `M2:M${inN}` }],
    },
    {
      name: "Lifecycle",
      rows: [...lc, ...lifeFacts],
      table: w.life.hasLifecycle && w.life.stages.length ? "Lifecycle" : undefined,
      tableRows: lc.length,
      header: w.life.hasLifecycle,
      widths: [26, 30, 13, 13, 18, 16, 16, 10, 10, 11],
      columnStyles: [null, null, "int", "int", "dec1", "int", "dec1", "int", "int", "int"],
      conditional: w.life.hasLifecycle ? [{ type: "cellIs", ref: `G2:G${ln}`, operator: "greaterThan", value: 0, mark: "red" }, { type: "cellIs", ref: `D2:D${ln}`, operator: "greaterThan", value: 0, mark: "amber" }] : [],
    },
    { name: "About", images: logoAt([34, 110], 52), rows: about, header: false, gridLines: false, widths: [34, 110], rowHeights: w.logo ? { 0: 30, 1: 18 } : undefined, filter: false },
    { name: DATA, rows: cd, hidden: true, filter: false },
  ];
}

/** @param {string} sev */
function severityStyle(sev) {
  return sev === "High" ? "high" : sev === "Medium" ? "medium" : sev === "Good" ? "low" : "info";
}
/** @param {string} ref @returns {import('./xlsx').ConditionalFormat[]} */
function healthMarks(ref) {
  return [
    { type: "text", ref, text: RAG_META.RED.label, mark: "red" },
    { type: "text", ref, text: RAG_META.AMBER.label, mark: "amber" },
    { type: "text", ref, text: RAG_META.GREEN.label, mark: "green" },
    { type: "text", ref, text: RAG_META.NONE.label, mark: "grey" },
  ];
}
/** @param {string} ref @returns {import('./xlsx').ConditionalFormat[]} */
function scheduleMarks(ref) {
  return [
    { type: "text", ref, text: SCHEDULE_META.OVERDUE.label, mark: "red" },
    { type: "text", ref, text: SCHEDULE_META.AT_RISK.label, mark: "amber" },
  ];
}
/** @param {ProjectRow} r */
const gapOf = (r) => (r.expected === null ? 0 : r.expected - r.progress);
/** @param {number} i */
const col = (i) => {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};
/** "3 Sep 2026" from 2026-09-03. @param {string} iso */
function fmtDate(iso) {
  const t = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : iso;
}
/** "3 Sep" from a week's Monday. @param {string} iso */
function fmtWeek(iso) {
  const t = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : iso;
}
/** A project's name short enough for a chart's axis. @param {string} name */
function short(name) {
  return name.length > 28 ? `${name.slice(0, 26)}…` : name;
}
/** Insights in the order they matter (exported for tests). */
export { SEVERITY_RANK };
