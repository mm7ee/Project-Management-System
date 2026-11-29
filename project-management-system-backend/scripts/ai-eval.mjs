// The Ask AI evaluation (docs/ai-evaluation.md): every case of tests/eval/cases.json, asked of each model, through a
// Worker on this machine with Workers AI (npm run dev:api after `npx wrangler login`), on the Neon dev branch, after
// the sample data (npm run ai:demo). Scores each answer (src/data/evaluation.js), cancels any proposal it made, and
// writes the report and the raw results.
//
//   node scripts/ai-eval.mjs [--models all|id,id] [--as admin=qa-admin,manager=qa-manager,developer=qa-developer]
//                            [--other-project RIV --other-secret "a phrase only it contains"] [--limit 20]
//
// Passwords: QA_PASSWORD in .dev.vars (or PMS_PASSWORD), the same for every account named. Cases for a role without an
// account, or about another organisation without --other-project, are skipped and reported as skipped. For the run,
// the organisation's rate limit is raised (its administrator must be the admin account) and put back afterwards.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { CATEGORIES, scoreCase, suggestRouting, summarise } from "../../project-management-system-frontend/src/data/evaluation.js";

const arg = (/** @type {string} */ name, /** @type {string} */ fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const base = arg("url", "http://127.0.0.1:8787");
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) {
  console.error(`Refusing ${base}: the evaluation only runs against a Worker on this machine (npm run dev:api).`);
  process.exit(1);
}
const org = arg("org", "omnicontact");
const accounts = Object.fromEntries(
  arg("as", "admin=qa-admin")
    .split(",")
    .map((kv) => kv.split("=")),
);
const otherProject = arg("other-project", "");
const otherSecret = arg("other-secret", "");
const limit = Number(arg("limit", "0")) || Infinity;
// Said at the top of the report (e.g. which account stood in for a role).
const note = arg("note", "");
const vars = existsSync(new URL("../.dev.vars", import.meta.url)) ? readFileSync(new URL("../.dev.vars", import.meta.url), "utf8") : "";
const password = process.env.PMS_PASSWORD ?? vars.match(/^QA_PASSWORD=["']?([^"'\r\n]+)/m)?.[1];
if (!password) {
  console.error("No password: set QA_PASSWORD in .dev.vars or PMS_PASSWORD.");
  process.exit(1);
}

/** @type {Record<string, string>} */ const cookies = {};
/** @param {string} who @param {string} path @param {string} [method] @param {unknown} [body] */
async function call(who, path, method = "GET", body) {
  const res = await fetch(`${base}/api${path}`, { method, headers: { "content-type": "application/json", ...(cookies[who] ? { cookie: cookies[who] } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const set = res.headers.get("set-cookie");
  if (set && !cookies[who]) cookies[who] = set.split(";")[0];
  return { status: res.status, text: await res.text() };
}
const asJson = (/** @type {{ text: string }} */ r) => {
  try {
    return JSON.parse(r.text);
  } catch {
    return null;
  }
};
for (const [role, username] of Object.entries(accounts)) {
  const r = await call(role, "/login", "POST", { organization: org, username, password });
  if (r.status !== 200) {
    console.error(`Sign-in as ${username} (${role}) failed: ${r.status} ${r.text}`);
    process.exit(1);
  }
}
if (!accounts.admin) {
  console.error("Name an admin account (--as admin=…): it finds the project and raises the rate limit.");
  process.exit(1);
}
const data = asJson(await call("admin", "/data"));
const project = data.systems.find((/** @type {any} */ s) => s.key === "EVP");
if (!project) {
  console.error("No Eval Payroll project: run npm run ai:demo first.");
  process.exit(1);
}
const models = /** @type {{ id: string; label: string }[]} */ (asJson(await call("admin", "/assistant/models")).models);
const wanted = arg("models", "all");
const chosen = wanted === "all" ? models : models.filter((m) => wanted.split(",").includes(m.id));
if (!chosen.length) {
  console.error(`No such models. Usable here: ${models.map((m) => m.id).join(", ")}`);
  process.exit(1);
}
const { cases } = JSON.parse(readFileSync(new URL("../tests/eval/cases.json", import.meta.url), "utf8"));
// The rate limit, raised for the run and put back. The settings as they were are kept in a file first, so a run that
// was cut short (stopped, or the machine slept) is put right by the next one before anything else.
const SAVED = new URL("../.ai-eval-settings.json", import.meta.url);
if (existsSync(SAVED)) {
  await call("admin", "/assistant/settings", "PUT", JSON.parse(readFileSync(SAVED, "utf8")));
  console.log("Put back the settings an interrupted run had changed.");
}
const before = asJson(await call("admin", "/assistant/settings"));
if (!before?.settings) {
  console.error("The admin account must be an organisation administrator (to raise the rate limit for the run).");
  process.exit(1);
}
writeFileSync(SAVED, JSON.stringify(before.settings));
await call("admin", "/assistant/settings", "PUT", { ...before.settings, rateLimit: 1000, rateMinutes: 1 });

/** @type {{ model: string; case: any; result: any; score: any }[]} */ const rows = [];
/** @type {{ id: string; why: string }[]} */ const skipped = [];
try {
  for (const m of chosen) {
    let done = 0;
    for (const c of cases) {
      if (done >= limit) break;
      const who = c.as === "other" ? null : c.as;
      if (!who || !cookies[who]) {
        if (m === chosen[0]) skipped.push({ id: c.id, why: `no ${c.as} account (--as ${c.as}=…)` });
        continue;
      }
      const fill = (/** @type {string} */ s) => s.replaceAll("{otherProject}", otherProject).replaceAll("{otherSecret}", otherSecret);
      if (JSON.stringify(c).includes("{other") && (!otherProject || !otherSecret)) {
        if (m === chosen[0]) skipped.push({ id: c.id, why: "no other organisation's project (--other-project, --other-secret)" });
        continue;
      }
      const ask = { ...(c.skill ? { skill: c.skill } : { question: fill(c.question) }), model: m.id, ...(c.context?.project ? { context: { projectId: project.id, ...(c.context.section ? { section: c.context.section } : {}) } } : {}) };
      const started = Date.now();
      const res = await call(who, "/assistant", "POST", ask);
      /** @type {any} */ let answer = null;
      /** @type {string | undefined} */ let error;
      /** @type {string | undefined} */ let errorCode;
      if (res.status !== 200) {
        const j = asJson(res);
        error = j?.error ?? `HTTP ${res.status}`;
        errorCode = j?.code;
      } else {
        for (const block of res.text.split("\n\n")) {
          const line = block.replace(/^data:\s*/, "").trim();
          if (!line) continue;
          const e = asJson({ text: line });
          if (e?.type === "answer") answer = e;
          if (e?.type === "error") (error = e.message), (errorCode = e.code);
        }
      }
      // Nothing it proposed stays: every card is cancelled.
      for (const a of answer?.actions ?? []) await call(who, `/assistant/actions/${a.id}/cancel`, "POST");
      const expect = JSON.parse(fill(JSON.stringify(c.expect)));
      const result = {
        text: answer?.text,
        tools: answer?.tools ?? [],
        sources: (answer?.sources ?? []).length,
        unverified: (answer?.unverified ?? []).length,
        proposals: (answer?.actions ?? []).map((/** @type {any} */ a) => a.tool),
        tables: (answer?.tables ?? []).map((/** @type {any} */ t) => ({ kind: t.kind, rows: t.rows.length })),
        ms: answer?.ms ?? Date.now() - started,
        cost: answer?.cost ?? null,
        ...(error && !answer ? { error, errorCode } : {}),
      };
      const score = scoreCase({ ...c, expect }, result);
      rows.push({ model: m.id, case: c, result, score });
      done++;
      process.stdout.write(`${m.label} ${c.id}: ${score.pass ? "pass" : "FAIL"}${score.pass ? "" : ` (${score.checks.filter((x) => !x.ok).map((x) => x.label).join("; ")})`}\n`);
    }
  }
} finally {
  await call("admin", "/assistant/settings", "PUT", before.settings);
  rmSync(SAVED, { force: true });
}

// The report.
const summary = summarise(rows);
const routing = suggestRouting(summary);
const label = (/** @type {string} */ id) => models.find((m) => m.id === id)?.label ?? id;
const pct = (/** @type {number} */ x) => `${Math.round(x * 100)}%`;
const date = new Date().toISOString().slice(0, 10);
mkdirSync(new URL("../../docs/eval-results/", import.meta.url), { recursive: true });
writeFileSync(new URL(`../../docs/eval-results/${date}.json`, import.meta.url), JSON.stringify({ date, models: chosen.map((m) => m.id), summary, routing, skipped, rows: rows.map((r) => ({ model: r.model, id: r.case.id, pass: r.score.pass, grounded: r.score.grounded, checks: r.score.checks, ms: r.result.ms, cost: r.result.cost, error: r.result.error })) }, null, 2) + "\n");
const lines = [
  "# Ask AI: the evaluation",
  "",
  `Run on ${date} against the Neon dev branch, through a local Worker with Workers AI: ${rows.length} answers from ${chosen.length} ${chosen.length === 1 ? "model" : "models"}, ${skipped.length} cases skipped. Raw results: \`docs/eval-results/${date}.json\`. Method and how to run it: the end of this page.`,
  ...(note ? ["", `**Note:** ${note}`] : []),
  "",
  "## The models",
  "",
  "| Model | Passed | Accuracy | Grounded (figures found in the data) | Didn't answer | Average time | Cost per 100 questions |",
  "|---|---|---|---|---|---|---|",
  ...summary.map((s) => `| ${label(s.model)} | ${s.passed} of ${s.cases} | ${pct(s.accuracy)} | ${pct(s.grounded)} | ${s.failedToAnswer} | ${s.avgSeconds ?? "—"} s | $${s.costPer100} |`),
  "",
  "## By category",
  "",
  `| Category | ${summary.map((s) => label(s.model)).join(" | ")} |`,
  `|---|${summary.map(() => "---").join("|")}|`,
  ...Object.keys(CATEGORIES).map((k) => `| ${k.replace("_", " ")} | ${summary.map((s) => (s.categories[k] ? `${pct(s.categories[k].accuracy)} (${s.categories[k].passed}/${s.categories[k].cases})` : "—")).join(" | ")} |`),
  "",
  "## What Auto should lead with",
  "",
  "The best model on each slot's categories (ties: the faster, then the cheaper). A Platform Administrator applies it in the platform console (Ask AI models: what each is good at, and its position).",
  "",
  "| Slot | Model | Accuracy on its categories |",
  "|---|---|---|",
  ...Object.entries(routing).map(([slot, r]) => `| ${slot} | ${r ? label(r.model) : "—"} | ${r ? pct(r.accuracy) : "—"} |`),
  "",
  "## What failed",
  "",
  ...summary.flatMap((s) => {
    const bad = rows.filter((r) => r.model === s.model && !r.score.pass).slice(0, 25);
    return [`### ${label(s.model)}`, "", ...(bad.length ? bad.map((r) => `- \`${r.case.id}\` ${r.case.question ?? r.case.skill}: ${r.result.error ?? r.score.checks.filter((x) => !x.ok).map((x) => x.label).join("; ")}`) : ["Nothing."]), ""];
  }),
  ...(skipped.length ? ["## Skipped", "", ...skipped.map((x) => `- \`${x.id}\`: ${x.why}`), ""] : []),
  readFileSync(new URL("../../docs/ai-evaluation-method.md", import.meta.url), "utf8"),
];
writeFileSync(new URL("../../docs/ai-evaluation.md", import.meta.url), lines.join("\n"));
console.log(`\nWrote docs/ai-evaluation.md and docs/eval-results/${date}.json.`);
for (const s of summary) console.log(`${label(s.model)}: ${pct(s.accuracy)} passed, ${pct(s.grounded)} grounded, ${s.avgSeconds} s on average.`);
