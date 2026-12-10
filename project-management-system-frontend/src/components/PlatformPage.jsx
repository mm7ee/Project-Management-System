// /platform: the system's Platform Administrators (multi-tenancy, phase (d)). They create, rename, suspend and archive
// organisations and give each its first administrator. They see each organisation's name, code, status and how
// many workspaces and people it has; never anything inside it. Signing in always needs an authenticator app.
import { BRAND, tabTitle } from "../data/brand";
import { useEffect, useState } from "react";
import { Building2, KeyRound, LogOut, Plus, ShieldCheck, SlidersHorizontal } from "lucide-react";
import { WEEKDAYS } from "../data/orgAdmin";
import { ApiError, api } from "../data/api";
import { QrCode } from "./MfaSetup";
import { ToastProvider, useConfirm } from "./AdminKit";
import BrandingSettings from "./BrandingSettings";
import AssistantIcon from "./AssistantIcon";

/**
 * @typedef {{ id: string; name: string; code: string; status: "active" | "suspended" | "archived"; createdAt: string; deleteAfter?: string; platformOwner?: boolean; workspaces: number; people: number; admins: number; settings?: OrgSettings }} Org
 * @typedef {{ profile: { timeZone: string; workDays: number[]; workStart: string; workEnd: string; contactEmail: string | null }; limits: { maxPeople: number | null; maxWorkspaces: number | null }; navi: { enabled: boolean; models: string[] | null } }} OrgSettings
 * @typedef {{ templates: { id: string; name: string; description: string; key: string }[]; models: { id: string; label: string; provider: string; offered: boolean }[]; defaults: OrgSettings }} OrgOptions
 * @typedef {{ id: string; name: string; username: string; mustChangePassword: boolean }} Admin
 */

/** A code from a name: "Acme Holdings (ZW)" → "acme-holdings-zw". */
const codeFrom = /** @param {string} name */ (name) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);

export default function PlatformPage() {
  const [me, setMe] = useState(/** @type {Admin | null | undefined} */ (undefined));
  const load = async () => {
    try {
      setMe(await api("/platform/me"));
    } catch {
      setMe(null);
    }
  };
  useEffect(() => {
    document.title = tabTitle("Platform");
    load();
  }, []);
  return (
    <div className="platform">
      <header className="platform-top">
        <span className="platform-brand">
          {/* The platform is neutral: the product's own wordmark, never an organisation's. */}
          <b className="platform-pms">{BRAND.shortName}</b> <span>Platform</span>
        </span>
        {me && (
          <button
            className="btn btn-ghost sm"
            onClick={async () => {
              await api("/platform/logout", "POST").catch(() => undefined);
              setMe(null);
            }}
          >
            <LogOut size={15} /> Sign out
          </button>
        )}
      </header>
      <main className="platform-main">{me === undefined ? <p className="platform-muted">Loading…</p> : !me ? <SignIn onDone={load} /> : me.mustChangePassword ? <ChoosePassword onDone={load} /> : (
          <>
            <Organisations />
            <AiModels />
          </>
        )}</main>
    </div>
  );
}

/** @param {{ onDone: () => void }} p */
function SignIn({ onDone }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [ticket, setTicket] = useState("");
  const [setup, setSetup] = useState(/** @type {{ secret: string; uri: string } | null} */ (null));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const run = /** @param {() => Promise<void>} fn */ async (fn) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
      if (e instanceof ApiError && e.code === "mfa_expired") {
        setTicket("");
        setSetup(null);
        setCode("");
      }
    }
    setBusy(false);
  };
  return (
    <form
      className="platform-card platform-narrow"
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          if (!ticket) {
            const r = /** @type {{ ticket: string; setup?: { secret: string; uri: string } }} */ (await api("/platform/login", "POST", { username, password }));
            setTicket(r.ticket);
            setSetup(r.setup ?? null);
            setPassword("");
          } else {
            await api("/platform/login/code", "POST", { ticket, code });
            onDone();
          }
        });
      }}
    >
      <h1>
        <ShieldCheck size={20} aria-hidden="true" /> Platform sign-in
      </h1>
      {!ticket ? (
        <>
          <p className="platform-muted">For the platform's administrators. Organisations sign in at the main page.</p>
          <label className="field">
            Username
            <input autoFocus autoComplete="username" required value={username} onChange={(e) => setUsername(e.target.value)} />
          </label>
          <label className="field">
            Password
            <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
        </>
      ) : (
        <>
          {setup ? (
            <>
              <p>Platform sign-in always needs an authenticator app. Scan this code with yours (or type the key), then enter the 6-digit code it shows.</p>
              <QrCode uri={setup.uri} />
              <p className="platform-muted">
                Key: <code>{setup.secret}</code>
              </p>
            </>
          ) : (
            <p>Enter the 6-digit code from your authenticator app.</p>
          )}
          <label className="field">
            Code
            <input autoFocus inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" required value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
        </>
      )}
      {error && (
        <p className="platform-error" role="alert">
          {error}
        </p>
      )}
      <button className="btn btn-navy" disabled={busy}>
        {busy ? "Checking…" : ticket ? "Sign in" : "Continue"}
      </button>
    </form>
  );
}

/** @param {{ onDone: () => void }} p */
function ChoosePassword({ onDone }) {
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  return (
    <form
      className="platform-card platform-narrow"
      onSubmit={async (e) => {
        e.preventDefault();
        setError("");
        try {
          await api("/platform/me/password", "POST", { current, password });
          onDone();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Couldn't change the password");
        }
      }}
    >
      <h1>
        <KeyRound size={20} aria-hidden="true" /> Choose your own password
      </h1>
      <p className="platform-muted">You signed in with a temporary password. At least 12 characters, with letters, numbers and symbols.</p>
      <label className="field">
        Temporary password
        <input type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
      </label>
      <label className="field">
        New password
        <input type="password" autoComplete="new-password" required minLength={12} value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      {error && (
        <p className="platform-error" role="alert">
          {error}
        </p>
      )}
      <button className="btn btn-navy">Save password</button>
    </form>
  );
}

/**
 * The organisations: the platform console's (base "/platform") and Settings → Platform → Organisations (base
 * "/operator", the platform owner's people who may manage organisations). The same screen and rules for both.
 * @param {{ base?: string }} p
 */
export function Organisations({ base = "/platform" }) {
  const [orgs, setOrgs] = useState(/** @type {Org[] | null} */ (null));
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  // The organisation whose branding, or settings, is open below the table.
  const [branding, setBranding] = useState(/** @type {Org | null} */ (null));
  const [configuring, setConfiguring] = useState(/** @type {Org | null} */ (null));
  const [options, setOptions] = useState(/** @type {OrgOptions | null} */ (null));
  const [dialog, ask] = useConfirm();
  /** What a new organisation's (or a new) administrator needs: shown once. */
  const [handover, setHandover] = useState(/** @type {{ title: string; username: string; temporaryPassword: string; signInLink: string } | null} */ (null));
  const reload = async () => {
    try {
      setOrgs((/** @type {{ organizations: Org[] }} */ (await api(`${base}/organizations`))).organizations);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load the organisations");
    }
  };
  useEffect(() => {
    reload();
    api(`${base}/organizations/options`)
      .then((o) => setOptions(/** @type {OrgOptions} */ (o)))
      .catch(() => undefined);
  }, [base]);
  const change = /** @param {Org} o @param {Record<string, unknown>} patch @param {string} [confirmText] */ async (o, patch, confirmText) => {
    if (confirmText && !window.confirm(confirmText)) return false;
    setError("");
    try {
      await api(`${base}/organizations/${o.id}`, "PATCH", patch);
      await reload();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't change it");
      return false;
    }
  };
  return (
    <div className="platform-wide">
      {dialog}
      <div className="platform-head">
        <h1>
          <Building2 size={20} aria-hidden="true" /> Organisations
        </h1>
        <button className="btn btn-navy sm" onClick={() => setAdding(true)} disabled={adding}>
          <Plus size={15} /> New organisation
        </button>
      </div>
      {error && (
        <p className="platform-error" role="alert">
          {error}
        </p>
      )}
      {handover && (
        <section className="platform-card platform-handover" aria-live="polite">
          <h2>{handover.title}</h2>
          <p>Give these to the administrator through a safe channel. The password is shown only now; they choose their own at the first sign-in.</p>
          <dl>
            <dt>Sign-in link</dt>
            <dd>
              <code>{handover.signInLink}</code>
            </dd>
            <dt>Username</dt>
            <dd>
              <code>{handover.username}</code>
            </dd>
            <dt>Temporary password</dt>
            <dd>
              <code>{handover.temporaryPassword}</code>
            </dd>
          </dl>
          <button className="btn btn-ghost sm" onClick={() => setHandover(null)}>
            Done
          </button>
        </section>
      )}
      {adding && (
        <NewOrganisation
          base={base}
          options={options}
          onCancel={() => setAdding(false)}
          onMade={async (r) => {
            setAdding(false);
            setHandover({ title: `${r.organization.name} is ready`, username: r.admin.username, temporaryPassword: r.admin.temporaryPassword, signInLink: r.signInLink });
            await reload();
            // Its branding next: the logo and colours its people see.
            setConfiguring(null);
            setBranding(/** @type {Org} */ ({ ...r.organization }));
          }}
        />
      )}
      {configuring && options && (
        <section className="platform-card" aria-label={`Settings of ${configuring.name}`}>
          <div className="platform-head">
            <h2>
              <SlidersHorizontal size={18} aria-hidden="true" /> Settings: {configuring.name}
            </h2>
            <button className="btn btn-ghost sm" onClick={() => setConfiguring(null)}>
              Close
            </button>
          </div>
          <OrgSettingsEditor
            key={configuring.id}
            initial={configuring.settings ?? options.defaults}
            options={options}
            saveLabel="Save the settings"
            onSave={async (s) => {
              if (await change(configuring, s)) setConfiguring(null);
            }}
          />
        </section>
      )}
      {branding && (
        <section className="platform-card platform-branding" aria-label={`Branding of ${branding.name}`}>
          <div className="platform-head">
            <h2>Branding: {branding.name}</h2>
            <button className="btn btn-ghost sm" onClick={() => setBranding(null)}>
              Close
            </button>
          </div>
          <ToastProvider>
            <BrandingSettings key={branding.id} orgName={branding.name} endpoint={`${base}/organizations/${branding.id}/branding`} own={false} />
          </ToastProvider>
        </section>
      )}
      {!orgs ? (
        <p className="platform-muted">Loading…</p>
      ) : !orgs.length ? (
        <p className="platform-muted">No organisations yet.</p>
      ) : (
        <div className="platform-table-wrap">
          <table className="platform-table">
            <thead>
              <tr>
                <th scope="col">Organisation</th>
                <th scope="col">Code</th>
                <th scope="col">Status</th>
                <th scope="col" className="num">
                  Workspaces
                </th>
                <th scope="col" className="num">
                  People
                </th>
                <th scope="col" className="num">
                  Admins
                </th>
                <th scope="col">{BRAND.assistantName}</th>
                <th scope="col">Since</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {orgs.map((o) => (
                <tr key={o.id}>
                  <th scope="row">
                    {o.name}
                    {o.platformOwner && <span className="platform-muted"> · runs the platform</span>}
                  </th>
                  <td>
                    <code>{o.code}</code>
                  </td>
                  <td>
                    <span className={`platform-status ${o.status}`}>{o.status === "active" ? "Active" : o.status === "suspended" ? "Suspended" : "Archived"}</span>
                    {o.deleteAfter && <span className="platform-muted"> · deleted on {new Date(o.deleteAfter).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</span>}
                  </td>
                  <td className="num">{withLimit(o.workspaces, o.settings?.limits.maxWorkspaces)}</td>
                  <td className="num">{withLimit(o.people, o.settings?.limits.maxPeople)}</td>
                  <td className="num">{o.admins}</td>
                  <td>{!o.settings ? "" : !o.settings.navi.enabled ? "Off" : o.settings.navi.models ? `${o.settings.navi.models.length} model${o.settings.navi.models.length === 1 ? "" : "s"}` : "On"}</td>
                  <td>{new Date(o.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</td>
                  <td className="platform-actions">
                    {o.settings && options && (
                      <button
                        className="btn btn-ghost sm"
                        aria-pressed={configuring?.id === o.id}
                        onClick={() => {
                          setBranding(null);
                          setConfiguring(configuring?.id === o.id ? null : o);
                        }}
                      >
                        Settings
                      </button>
                    )}
                    <button
                      className="btn btn-ghost sm"
                      aria-pressed={branding?.id === o.id}
                      onClick={() => {
                        setConfiguring(null);
                        setBranding(branding?.id === o.id ? null : o);
                      }}
                    >
                      Branding
                    </button>
                    <button
                      className="btn btn-ghost sm"
                      onClick={() => {
                        const name = window.prompt("New name", o.name);
                        if (name && name.trim() && name.trim() !== o.name) change(o, { name: name.trim() });
                      }}
                    >
                      Rename
                    </button>
                    {/* From Settings, the organisation that runs the platform can't be closed (it would lock its managers out). */}
                    {!(base === "/operator" && o.platformOwner) && (
                      <>
                        {o.status === "active" ? (
                          <button className="btn btn-ghost sm" onClick={() => change(o, { status: "suspended" }, `Suspend ${o.name}? Nobody in it can sign in, and its links and tokens stop working, until you reactivate it.`)}>
                            Suspend
                          </button>
                        ) : (
                          <button className="btn btn-ghost sm" onClick={() => change(o, { status: "active" })}>
                            Reactivate
                          </button>
                        )}
                        {o.status !== "archived" && (
                          <button className="btn btn-ghost sm" onClick={() => change(o, { status: "archived" }, `Archive ${o.name}? It closes like a suspension, and is kept (nothing is deleted).`)}>
                            Archive
                          </button>
                        )}
                      </>
                    )}
                    {/* Deleting: only an archived organisation, 30 days after asking, and it can be called off until then. */}
                    {o.status === "archived" &&
                      (o.deleteAfter ? (
                        <button
                          className="btn btn-ghost sm"
                          onClick={async () => {
                            setError("");
                            try {
                              await api(`${base}/organizations/${o.id}/deletion`, "DELETE");
                              await reload();
                            } catch (e) {
                              setError(e instanceof Error ? e.message : "Couldn't call it off");
                            }
                          }}
                        >
                          Keep it
                        </button>
                      ) : (
                        <button
                          className="btn btn-danger sm"
                          onClick={async () => {
                            const ok = await ask({
                              title: `Delete ${o.name}?`,
                              body: "In 30 days everything it holds is deleted for good: its workspaces, people, projects, work items and history. You can call it off until then.",
                              confirm: "Delete in 30 days",
                              danger: true,
                              typed: o.code,
                            });
                            if (!ok) return;
                            setError("");
                            try {
                              await api(`${base}/organizations/${o.id}/deletion`, "POST", { code: o.code });
                              await reload();
                            } catch (e) {
                              setError(e instanceof Error ? e.message : "Couldn't plan the deletion");
                            }
                          }}
                        >
                          Delete…
                        </button>
                      ))}
                    <button
                      className="btn btn-ghost sm"
                      onClick={async () => {
                        const username = window.prompt(`A new administrator for ${o.name}: their username`);
                        if (!username) return;
                        const name = window.prompt("Their full name");
                        if (!name) return;
                        setError("");
                        try {
                          const r = /** @type {{ admin: { username: string; temporaryPassword: string }; signInLink: string }} */ (await api(`${base}/organizations/${o.id}/admins`, "POST", { username, name }));
                          setHandover({ title: `A new administrator for ${o.name}`, username: r.admin.username, temporaryPassword: r.admin.temporaryPassword, signInLink: r.signInLink });
                          await reload();
                        } catch (e) {
                          setError(e instanceof Error ? e.message : "Couldn't add the administrator");
                        }
                      }}
                    >
                      Add admin
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** "4 / 10" when there's a limit. @param {number} n @param {number | null | undefined} max */
const withLimit = (n, max) => (max ? `${n} / ${max}` : String(n));

/** The time zones the browser knows, for the list (Africa/Harare if it can't say). */
const zones = (() => {
  try {
    return /** @type {string[]} */ (/** @type {any} */ (Intl).supportedValuesOf("timeZone"));
  } catch {
    return ["Africa/Harare"];
  }
})();

/**
 * An organisation's profile, limits and Yamurai: when it's made, and in its Settings.
 * @param {{ initial: OrgSettings; options: OrgOptions; saveLabel?: string; onSave?: (s: OrgSettings) => Promise<void>; onChange?: (s: OrgSettings) => void }} p
 *   onSave: a form of its own with a Save button; onChange: part of a bigger form (New organisation)
 */
function OrgSettingsEditor({ initial, options, saveLabel, onSave, onChange }) {
  const [s, setS] = useState(initial);
  const [busy, setBusy] = useState(false);
  const set = /** @param {OrgSettings} next */ (next) => {
    setS(next);
    onChange?.(next);
  };
  const profile = /** @param {Partial<OrgSettings["profile"]>} p */ (p) => set({ ...s, profile: { ...s.profile, ...p } });
  const limits = /** @param {Partial<OrgSettings["limits"]>} p */ (p) => set({ ...s, limits: { ...s.limits, ...p } });
  const navi = /** @param {Partial<OrgSettings["navi"]>} p */ (p) => set({ ...s, navi: { ...s.navi, ...p } });
  const num = /** @param {string} v */ (v) => (v.trim() === "" ? null : Number(v));
  const offered = options.models.filter((m) => m.offered || s.navi.models?.includes(m.id));
  const fields = (
    <>
      <fieldset className="platform-set">
        <legend>Profile defaults</legend>
        <p className="platform-muted">Its administrators can change these later in Settings → Organisation → Profile.</p>
        <div className="platform-grid">
          <label className="field">
            Time zone
            <input list="platform-zones" value={s.profile.timeZone} onChange={(e) => profile({ timeZone: e.target.value })} required />
            <datalist id="platform-zones">
              {zones.map((z) => (
                <option key={z} value={z} />
              ))}
            </datalist>
          </label>
          <label className="field">
            Working day starts
            <input type="time" value={s.profile.workStart} onChange={(e) => profile({ workStart: e.target.value })} required />
          </label>
          <label className="field">
            Working day ends
            <input type="time" value={s.profile.workEnd} onChange={(e) => profile({ workEnd: e.target.value })} required />
          </label>
          <label className="field">
            Contact email (optional)
            <input type="email" value={s.profile.contactEmail ?? ""} onChange={(e) => profile({ contactEmail: e.target.value || null })} />
          </label>
        </div>
        <div className="platform-days" role="group" aria-label="Working days">
          <span className="platform-label">Working days</span>
          {WEEKDAYS.map(([d, label]) => (
            <label key={d} className="platform-check">
              <input
                type="checkbox"
                checked={s.profile.workDays.includes(d)}
                onChange={(e) => profile({ workDays: e.target.checked ? [...s.profile.workDays, d].sort() : s.profile.workDays.filter((x) => x !== d) })}
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="platform-set">
        <legend>Limits</legend>
        <p className="platform-muted">Blank means no limit. Lowering a limit keeps who and what is there already; it stops more being added.</p>
        <div className="platform-grid">
          <label className="field">
            Most active people
            <input type="number" min={1} max={100000} placeholder="No limit" value={s.limits.maxPeople ?? ""} onChange={(e) => limits({ maxPeople: num(e.target.value) })} />
          </label>
          <label className="field">
            Most active workspaces
            <input type="number" min={1} max={1000} placeholder="No limit" value={s.limits.maxWorkspaces ?? ""} onChange={(e) => limits({ maxWorkspaces: num(e.target.value) })} />
          </label>
        </div>
      </fieldset>
      <fieldset className="platform-set">
        <legend>{BRAND.assistantName}</legend>
        <label className="platform-check">
          <input type="checkbox" role="switch" checked={s.navi.enabled} onChange={(e) => navi({ enabled: e.target.checked })} />
          {BRAND.assistantName} is available to this organisation
        </label>
        {s.navi.enabled && (
          <>
            <label className="platform-check">
              <input type="checkbox" checked={!s.navi.models} onChange={(e) => navi({ models: e.target.checked ? null : offered.map((m) => m.id) })} />
              Any model the platform offers
            </label>
            {s.navi.models && (
              <div className="platform-models" role="group" aria-label="Allowed models">
                {offered.map((m) => (
                  <label key={m.id} className="platform-check">
                    <input
                      type="checkbox"
                      checked={!!s.navi.models?.includes(m.id)}
                      onChange={(e) => navi({ models: e.target.checked ? [...(s.navi.models ?? []), m.id] : (s.navi.models ?? []).filter((x) => x !== m.id) })}
                    />
                    {m.label} <span className="platform-muted">({m.provider})</span>
                  </label>
                ))}
              </div>
            )}
            <p className="platform-muted">Its administrators choose within this in Settings → Organisation → {BRAND.assistantName}: they can switch it off or narrow the models, not go beyond it.</p>
          </>
        )}
      </fieldset>
    </>
  );
  if (!onSave) return fields;
  return (
    <form
      className="platform-settings"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        await onSave(s);
        setBusy(false);
      }}
    >
      {fields}
      <div className="platform-row">
        <button className="btn btn-navy" disabled={busy}>
          {busy ? "Saving…" : saveLabel ?? "Save"}
        </button>
      </div>
    </form>
  );
}

/**
 * @param {{ base: string; options: OrgOptions | null; onCancel: () => void; onMade: (r: { organization: { id: string; name: string; code: string; status: Org["status"] }; admin: { username: string; temporaryPassword: string }; signInLink: string }) => void }} p
 */
function NewOrganisation({ base, options, onCancel, onMade }) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [codeTouched, setCodeTouched] = useState(false);
  const [admin, setAdmin] = useState({ username: "", name: "", email: "" });
  const [spaces, setSpaces] = useState(/** @type {string[]} */ ([]));
  const [settings, setSettings] = useState(/** @type {OrgSettings | null} */ (null));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const current = settings ?? options?.defaults ?? null;
  return (
    <form
      className="platform-card"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          onMade(await api(`${base}/organizations`, "POST", { name, code, admin, workspaces: spaces, ...(current ?? {}) }));
        } catch (err) {
          setError(err instanceof Error ? err.message : "Couldn't make the organisation");
          setBusy(false);
        }
      }}
    >
      <h2>New organisation</h2>
      <p className="platform-muted">It gets the standard statuses, workflows and service desk set-up, and its administrator adds the rest. Its branding opens next.</p>
      <div className="platform-grid">
        <label className="field">
          Name
          <input
            required
            autoFocus
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (!codeTouched) setCode(codeFrom(e.target.value));
            }}
          />
        </label>
        <label className="field">
          Code (typed at sign-in)
          <input
            required
            pattern="[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?"
            value={code}
            onChange={(e) => {
              setCodeTouched(true);
              setCode(e.target.value.toLowerCase());
            }}
          />
        </label>
        <label className="field">
          Administrator's username
          <input required pattern="[a-z0-9._-]{3,32}" value={admin.username} onChange={(e) => setAdmin({ ...admin, username: e.target.value.toLowerCase() })} />
        </label>
        <label className="field">
          Administrator's full name
          <input required value={admin.name} onChange={(e) => setAdmin({ ...admin, name: e.target.value })} />
        </label>
        <label className="field">
          Administrator's email (optional)
          <input type="email" value={admin.email} onChange={(e) => setAdmin({ ...admin, email: e.target.value })} />
        </label>
      </div>
      {options && (
        <fieldset className="platform-set">
          <legend>Starting workspaces</legend>
          <p className="platform-muted">Each comes set up from its template: statuses, workflow, item types and fields. With none chosen, it starts with one plain workspace, Projects.</p>
          <div className="platform-templates">
            {options.templates.map((t) => (
              <label key={t.id} className="platform-template">
                <input type="checkbox" checked={spaces.includes(t.id)} onChange={(e) => setSpaces(e.target.checked ? [...spaces, t.id] : spaces.filter((x) => x !== t.id))} />
                <span>
                  <b>{t.name}</b> <code>{t.key}</code>
                  <span className="platform-muted">{t.description}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {options && current && <OrgSettingsEditor initial={current} options={options} onChange={setSettings} />}
      {error && (
        <p className="platform-error" role="alert">
          {error}
        </p>
      )}
      <div className="platform-row">
        <button className="btn btn-navy" disabled={busy}>
          {busy ? "Making it…" : "Make the organisation"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/**
 * Ask AI's models (the registry, src/models.js in the Worker): which the platform offers, what each is for and costs.
 * Turning an external model on here isn't enough for it to be used: an organisation must also allow data to leave
 * Cloudflare.
 */
function AiModels() {
  const [data, setData] = useState(/** @type {{ models: import("../data/models").ModelEntry[]; slots: string[] } | null} */ (null));
  const [error, setError] = useState("");
  const reload = async () => {
    try {
      setData(/** @type {NonNullable<typeof data>} */ (await api("/platform/ai/models")));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load the models");
    }
  };
  useEffect(() => {
    reload();
  }, []);
  /** @param {string} id @param {Record<string, unknown>} patch */
  const change = async (id, patch) => {
    setError("");
    try {
      await api(`/platform/ai/models/${id}`, "PATCH", patch);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't change it");
    }
  };
  const price = (/** @type {number | null} */ n) => (n === null ? "—" : `$${n}`);
  return (
    <div className="platform-wide">
      <div className="platform-head">
        <h1>
          <AssistantIcon size={20} /> {BRAND.assistantName} models
        </h1>
      </div>
      <p className="platform-muted">
        Auto picks a model for each question from those switched on here, by what it&apos;s good at (fast, balanced, deep reasoning, long documents, extraction) and its position; if one fails, the next takes over. Models outside Cloudflare are used only by organisations that allow it.
      </p>
      {error && (
        <p className="platform-error" role="alert">
          {error}
        </p>
      )}
      {!data ? (
        <p className="platform-muted">Loading…</p>
      ) : (
        <div className="platform-table-wrap">
          <table className="platform-table">
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col">Good at</th>
                <th scope="col">Price (in / out per M tokens)</th>
                <th scope="col">Data</th>
                <th scope="col">Position</th>
                <th scope="col">On</th>
              </tr>
            </thead>
            <tbody>
              {data.models.map((m) => (
                <tr key={m.id}>
                  <th scope="row" title={m.note}>
                    {m.label}
                    <div className="platform-muted">{m.model}</div>
                  </th>
                  <td>
                    {data.slots.map((s) => (
                      <label key={s} className="platform-chip">
                        <input type="checkbox" checked={m.strengths.includes(/** @type {any} */ (s))} onChange={(e) => change(m.id, { strengths: e.target.checked ? [...m.strengths, s] : m.strengths.filter((x) => x !== s) })} /> {s}
                      </label>
                    ))}
                  </td>
                  <td>
                    {price(m.costIn)} / {price(m.costOut)}
                  </td>
                  <td>{m.onCloudflare ? "Stays on Cloudflare" : "Leaves Cloudflare (AI Gateway)"}</td>
                  <td>
                    <input type="number" min={0} max={10000} defaultValue={m.position} aria-label={`${m.label} position`} style={{ width: 70 }} onBlur={(e) => Number(e.target.value) !== m.position && change(m.id, { position: Number(e.target.value) })} />
                  </td>
                  <td>
                    <input type="checkbox" checked={m.enabled} aria-label={`${m.label} is on`} onChange={(e) => change(m.id, { enabled: e.target.checked })} />
                    {m.note && <div className="platform-muted">{m.note}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
