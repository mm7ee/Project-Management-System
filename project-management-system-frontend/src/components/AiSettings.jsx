// Settings → Organisation → Ask AI (organisation administrators): the organisation's control over Ask AI, and what
// it's been used for. Backend: src/governance.js (GET/PUT /api/assistant/settings, GET /api/assistant/usage).
//   - On or off for everyone (the kill switch); whether data may go to providers outside Cloudflare.
//   - Which models the organisation uses, and which roles may use each.
//   - Monthly budgets (tokens or US dollars, for the organisation and per person; a warning at 80%) and the rate
//     limit.
//   - Usage this month (or an earlier one): requests, people, tokens, cost, models, skills, people, satisfaction.
import { useEffect, useState } from "react";
import { BarChart3, ShieldCheck } from "lucide-react";
import { api } from "../data/api";
import { BRAND } from "../data/brand";
import { ROLE_LABEL } from "../data/roles";
import { BUILT_IN_SKILLS } from "../data/skills";
import Panel from "./Panel";
import { Help, ToastProvider, useConfirm, useToast } from "./AdminKit";
import AssistantIcon from "./AssistantIcon";

/**
 * @typedef {import("../data/governance").AiSettings} AiSettings
 * @typedef {{ id: string; label: string; provider: string; onCloudflare: boolean; offeredByPlatform: boolean; note?: string }} OrgModel
 * @typedef {{ settings: AiSettings; platform?: { enabled: boolean; models: string[] | null }; roles: string[]; warnAt: number; models: OrgModel[] }} SettingsData
 */

export default function AiSettings() {
  return (
    <ToastProvider>
      <Settings />
      <Usage />
    </ToastProvider>
  );
}

/** A budget field: empty is "no budget". @param {number | null} v */
const shown = (v) => (v === null ? "" : String(v));
/** @param {string} v */
const parsed = (v) => (v.trim() === "" ? null : Number(v));

function Settings() {
  const toast = useToast();
  const [dialog, confirm] = useConfirm();
  const [data, setData] = useState(/** @type {SettingsData | null} */ (null));
  const [s, setS] = useState(/** @type {AiSettings | null} */ (null));
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    api("/assistant/settings")
      .then((r) => {
        const d = /** @type {SettingsData} */ (r);
        setData(d);
        setS(d.settings);
      })
      .catch((e) => toast(e instanceof Error ? e.message : "Couldn't load the settings", false));
  }, []);
  if (!data || !s) return <p className="muted">Loading…</p>;
  const changed = JSON.stringify(s) !== JSON.stringify(data.settings);
  /** @param {Partial<AiSettings>} p */
  const set = (p) => setS({ ...s, ...p });
  const save = async () => {
    if (data.settings.enabled && !s.enabled && !(await confirm({ title: `Switch ${BRAND.assistantName} off for everyone?`, body: "No one in the organisation can ask it anything until it's switched back on.", confirm: "Switch it off", danger: true }))) return;
    if (!data.settings.allowExternal && s.allowExternal && !(await confirm({ title: "Allow models outside Cloudflare?", body: "Questions, and what " + BRAND.assistantName + " looks up to answer them, may then go to Anthropic, OpenAI or Google for the models your platform offers. Only what the person asking may see is ever sent.", confirm: "Allow them" }))) return;
    setSaving(true);
    try {
      const r = /** @type {{ settings: AiSettings }} */ (await api("/assistant/settings", "PUT", s));
      setData({ ...data, settings: r.settings });
      setS(r.settings);
      toast("Saved.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save", false);
    } finally {
      setSaving(false);
    }
  };
  const roleLabel = (/** @type {string} */ r) => /** @type {Record<string, string>} */ (ROLE_LABEL)[r] ?? r;
  return (
    <Panel
      title={BRAND.assistantName}
      icon={AssistantIcon}
      action={
        <button className="btn btn-primary sm" disabled={!changed || saving} onClick={save}>
          {saving ? "Saving…" : "Save"}
        </button>
      }
    >
      {dialog}
      <Help>These settings apply to every workspace in your organisation. {BRAND.assistantName} only ever sees what the person asking may see.</Help>
      {/* What the platform allows this organisation (Settings → Platform, migration 0038): above these settings. */}
      {data.platform && !data.platform.enabled && <p className="form-error">The platform has switched {BRAND.assistantName} off for your organisation, so it's off whatever you choose here. Ask the platform owner to switch it back on.</p>}
      {data.platform?.enabled && data.platform.models && <p className="form-ok">The platform allows your organisation {data.platform.models.length === 1 ? "one model" : `${data.platform.models.length} models`}; the others stay off whatever you choose here.</p>}
      <div className="aiset-switches">
        <label className="aiset-switch">
          <input type="checkbox" checked={s.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
          <span>
            <b>{BRAND.assistantName} is on</b>
            <small>Switch it off to stop it for everyone at once.</small>
          </span>
        </label>
        <label className="aiset-switch">
          <input type="checkbox" checked={s.allowExternal} onChange={(e) => set({ allowExternal: e.target.checked })} />
          <span>
            <b>Allow models outside Cloudflare</b>
            <small>Off: everything stays on Cloudflare. On: the Claude, GPT and Gemini models your platform offers can be used.</small>
          </span>
        </label>
      </div>

      <h4 className="aiset-h">Models</h4>
      <div className="org-table-wrap">
        <table className="org-table">
          <caption className="sr-only">Models your organisation may use</caption>
          <thead>
            <tr>
              <th scope="col">Model</th>
              <th scope="col">Data</th>
              <th scope="col">Used</th>
              <th scope="col">Roles (none ticked: everyone)</th>
            </tr>
          </thead>
          <tbody>
            {data.models.map((m) => {
              const off = s.modelsOff.includes(m.id);
              const roles = s.roleModels[m.id] ?? [];
              const unavailable = !m.offeredByPlatform ? "Not offered by the platform yet" : data.platform?.models && !data.platform.models.includes(m.id) ? "Not allowed for your organisation by the platform" : !m.onCloudflare && !s.allowExternal ? "Needs models outside Cloudflare allowed" : "";
              return (
                <tr key={m.id} className={off || unavailable ? "org-off" : ""}>
                  <th scope="row">
                    {m.label}
                    {unavailable && <div className="muted">{unavailable}</div>}
                  </th>
                  <td>{m.onCloudflare ? "Stays on Cloudflare" : `Goes to ${m.provider === "anthropic" ? "Anthropic" : m.provider === "openai" ? "OpenAI" : "Google"}`}</td>
                  <td>
                    <input type="checkbox" checked={!off} aria-label={`Use ${m.label}`} onChange={(e) => set({ modelsOff: e.target.checked ? s.modelsOff.filter((x) => x !== m.id) : [...s.modelsOff, m.id] })} />
                  </td>
                  <td>
                    {data.roles.map((r) => (
                      <label key={r} className="aiset-chip">
                        <input
                          type="checkbox"
                          checked={roles.includes(r)}
                          onChange={(e) => {
                            const next = e.target.checked ? [...roles, r] : roles.filter((x) => x !== r);
                            const { [m.id]: _old, ...rest } = s.roleModels;
                            set({ roleModels: next.length ? { ...rest, [m.id]: next } : rest });
                          }}
                        />{" "}
                        {roleLabel(r)}
                      </label>
                    ))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <h4 className="aiset-h">Monthly budgets</h4>
      <p className="muted aiset-note">Empty means no budget. At {Math.round(data.warnAt * 100)}% people see a warning and you&apos;re told; at 100% {BRAND.assistantName} stops until the next month (or until you raise it).</p>
      <div className="org-grid">
        {/** @type {[keyof AiSettings, string, string][]} */ ([
          ["orgTokens", "Organisation: tokens", "e.g. 5000000"],
          ["orgCost", "Organisation: US dollars", "e.g. 50"],
          ["userTokens", "Each person: tokens", "e.g. 200000"],
          ["userCost", "Each person: US dollars", "e.g. 5"],
        ]).map(([k, label, hint]) => (
          <label key={k} className="field">
            {label}
            <input type="number" min={0} step={k.endsWith("Cost") ? 0.01 : 1} value={shown(/** @type {number | null} */ (s[k]))} placeholder={hint} onChange={(e) => set({ [k]: parsed(e.target.value) })} />
          </label>
        ))}
      </div>
      <h4 className="aiset-h">Rate limit</h4>
      <div className="aiset-rate">
        Each person may ask up to
        <input type="number" min={1} max={1000} value={s.rateLimit} aria-label="Questions" onChange={(e) => set({ rateLimit: Number(e.target.value) })} />
        questions in
        <input type="number" min={1} max={1440} value={s.rateMinutes} aria-label="Minutes" onChange={(e) => set({ rateMinutes: Number(e.target.value) })} />
        minutes.
      </div>
    </Panel>
  );
}

/**
 * @typedef {{ month: string; totals: { requests: number; people: number; tokens: number; cost: number; failed: number; avgSeconds: number }; budgets: { orgTokens: number | null; orgCost: number | null; orgTokensShare: number | null; orgCostShare: number | null };
 *   byModel: { label: string; requests: number; tokens: number; cost: number; avgSeconds: number }[]; topSkills: { skill: string; requests: number }[];
 *   byPerson: { name: string; requests: number; tokens: number; cost: number; tokensShare?: number; costShare?: number }[]; satisfaction: { up: number; down: number; share: number | null; reasons: { reason: string; n: number }[] } }} UsageData
 */
function Usage() {
  const toast = useToast();
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() - i);
    return d.toISOString().slice(0, 7);
  });
  const [month, setMonth] = useState(months[0]);
  const [u, setU] = useState(/** @type {UsageData | null} */ (null));
  useEffect(() => {
    setU(null);
    api(`/assistant/usage?month=${month}`)
      .then((r) => setU(/** @type {UsageData} */ (r)))
      .catch((e) => toast(e instanceof Error ? e.message : "Couldn't load the usage", false));
  }, [month]);
  const n = (/** @type {number} */ x) => x.toLocaleString("en-GB");
  const usd = (/** @type {number} */ x) => `$${x.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
  const pct = (/** @type {number | null | undefined} */ x) => (x === null || x === undefined ? "" : `${Math.round(x * 100)}%`);
  const skillLabel = (/** @type {string} */ id) => (id.startsWith("custom:") ? "Your organisation's skill" : (BUILT_IN_SKILLS.find((s) => s.id === id)?.label ?? id));
  const monthName = (/** @type {string} */ m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <Panel
      title="Usage"
      icon={BarChart3}
      action={
        <select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
          {months.map((m) => (
            <option key={m} value={m}>
              {monthName(m)}
            </option>
          ))}
        </select>
      }
    >
      {!u ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          <div className="aidoc-tiles aiset-tiles">
            {/** @type {[string, string, string][]} */ ([
              ["Requests", n(u.totals.requests), `${n(u.totals.people)} ${u.totals.people === 1 ? "person" : "people"}`],
              ["Tokens", n(u.totals.tokens), u.budgets.orgTokens ? `${pct(u.budgets.orgTokensShare)} of ${n(u.budgets.orgTokens)}` : "no budget"],
              ["Cost", usd(u.totals.cost), u.budgets.orgCost ? `${pct(u.budgets.orgCostShare)} of ${usd(u.budgets.orgCost)}` : "no budget"],
              ["Satisfaction", u.satisfaction.share === null ? "—" : pct(u.satisfaction.share), `${n(u.satisfaction.up)} up · ${n(u.satisfaction.down)} down`],
              ["Didn't answer", n(u.totals.failed), `average ${u.totals.avgSeconds} s`],
            ]).map(([label, big, sub]) => (
              <div key={label} className={`aidoc-tile${label === "Tokens" && (u.budgets.orgTokensShare ?? 0) >= 0.8 ? " bad" : label === "Cost" && (u.budgets.orgCostShare ?? 0) >= 0.8 ? " bad" : ""}`}>
                <b>{big}</b>
                <span>{label}</span>
                <small>{sub}</small>
              </div>
            ))}
          </div>
          {u.totals.requests === 0 ? (
            <p className="muted aiset-note">No questions in {monthName(u.month)}.</p>
          ) : (
            <div className="aiset-tables">
              <UsageTable title="By model" head={["Model", "Requests", "Tokens", "Cost", "Avg time"]} rows={u.byModel.map((m) => [m.label, n(m.requests), n(m.tokens), usd(m.cost), `${m.avgSeconds} s`])} />
              <UsageTable title="By person" head={["Person", "Requests", "Tokens", "Cost", "Of allowance"]} rows={u.byPerson.map((p) => [p.name, n(p.requests), n(p.tokens), usd(p.cost), pct(Math.max(p.tokensShare ?? 0, p.costShare ?? 0) || null)])} />
              {u.topSkills.length > 0 && <UsageTable title="Top skills" head={["Skill", "Requests"]} rows={u.topSkills.map((s) => [skillLabel(s.skill), n(s.requests)])} />}
              {u.satisfaction.reasons.length > 0 && <UsageTable title="Why answers weren't good" head={["Reason", "Times"]} rows={u.satisfaction.reasons.map((r) => [r.reason, n(r.n)])} />}
            </div>
          )}
          <p className="muted aiset-note">
            <ShieldCheck size={13} aria-hidden="true" /> Questions aren&apos;t kept: only who asked, which model answered, what it used and how long it took.
          </p>
        </>
      )}
    </Panel>
  );
}

/** @param {{ title: string; head: string[]; rows: string[][] }} props */
function UsageTable({ title, head, rows }) {
  return (
    <div className="org-table-wrap">
      <table className="org-table">
        <caption className="aiset-caption">{title}</caption>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (j === 0 ? <th key={j} scope="row">{c}</th> : <td key={j}>{c}</td>))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
