import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
/** @import { Tenant } from '../data/api' */
/** @import { BrandingView } from '../data/branding' */
import { ArrowBigUp, ArrowRight, CircleCheck, Eye, EyeOff, Fingerprint, KeyRound, Layers, LifeBuoy, LoaderCircle, LockKeyhole, ShieldCheck, UserRound } from "lucide-react";
import { ApiError, api } from "../data/api";
import { cleanCode, codeInLink, forgetOrg, initialOrgCode, lastWorkspace, rememberOrg, rememberWorkspace } from "../data/tenant";
import { passkeysSupported, signWithPasskey } from "../data/passkeys";
import { BRAND } from "../data/brand";
import { applyBranding, setTitle } from "../brandTheme";
import OrgMark from "./OrgMark";
import { ForgotPassword, ResetPassword } from "./PasswordReset";
import { resetTokenIn } from "../data/passwordReset";
import LandingPage from "./LandingPage";
import { LogoMark, ProductPreview } from "./EntryParts";
import "./landing.css";
import "./entry.css";

/** Whether to animate: not when the person asked for less motion. */
const motionOk = () => !window.matchMedia("(prefers-reduced-motion: reduce)").matches && document.documentElement.dataset.motion !== "reduced";

/** One message for every code nobody may see: unknown, suspended, archived, mistyped. */
const NOT_FOUND = "We couldn't find that organisation. Check the code with your administrator.";
/** The server answered, but with a fault of its own: the code may well be right. */
const UNAVAILABLE = "Sign-in is temporarily unavailable. Your code may be fine. Please try again in a few minutes.";

/**
 * What to say when looking up an organisation fails.
 * @param {unknown} err
 */
export function orgLookupError(err) {
  if (!(err instanceof ApiError)) return "Couldn't reach the server. Check your connection and try again.";
  if (err.status === 404) return NOT_FOUND;
  return err.status === 429 ? err.message : UNAVAILABLE;
}

/**
 * Signing in, in two states (docs/branding-plan.md):
 *  - A, the platform page: no organisation chosen yet. Neutral: the PMS wordmark, one line of value and the
 *    organisation code. It never lists or looks up organisations by anything but the code someone types.
 *  - B, the organisation's page: its logo, name and accent (from the public branding lookup, which returns only
 *    those), then the usual sign-in. A wrong, suspended or archived code goes back to A with one message.
 * Workspaces are chosen after signing in, never before.
 * @param {{ onSignedIn: () => void }} arg1
 */
export default function Login({ onSignedIn }) {
  // Which organisation: a sign-in link (#/o/<code>) opens its page straight away. Otherwise the platform page comes
  // first, with the code last used on this device already filled in: one Continue away.
  const [orgCode, setOrgCode] = useState(codeInLink);
  const [orgDraft, setOrgDraft] = useState(initialOrgCode);
  const [branding, setBranding] = useState(/** @type {BrandingView | null} */ (null));
  // Each refusal on the platform page counts up, so its card shakes again.
  const [errorKey, setErrorKey] = useState(0);
  // Where Continue was, so the organisation's colour can flood out from it as its page opens.
  const [floodFrom, setFloodFrom] = useState(/** @type {{ x: number; y: number } | null} */ (null));
  // After signing in, someone in several workspaces chooses which to open.
  const [choices, setChoices] = useState(/** @type {Tenant | null} */ (null));
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Set once the password checked out for an account with two-step verification.
  const [ticket, setTicket] = useState(/** @type {string | null | (() => string | null)} */ (null));
  const [methods, setMethods] = useState(/** @type {Methods | (() => Methods)} */ ({ app: true, passkey: false }));
  // Forgot password: the request form, or the screen an emailed link opens.
  const [forgot, setForgot] = useState(false);
  const [resetToken, setResetToken] = useState(() => resetTokenIn(window.location.hash));
  const [notice, setNotice] = useState("");
  // The sign-in form's own: which fields are missing, Caps Lock, the password shown, the tick on success, the shake.
  const [missing, setMissing] = useState(/** @type {{ username?: boolean; password?: boolean }} */ ({}));
  const [capsOn, setCapsOn] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const form = useRef(/** @type {HTMLFormElement | null} */ (null));
  const shake = () => {
    const el = form.current;
    if (!el || !motionOk()) return;
    el.classList.remove("px-shake");
    void el.offsetWidth;
    el.classList.add("px-shake");
  };

  // The organisation's branding, once there is a code. Until then, and if the code leads nowhere, the page is the
  // neutral platform page.
  useEffect(() => {
    if (!orgCode) {
      setBranding(null);
      applyBranding(null);
      setTitle(null);
      return;
    }
    let live = true;
    api(`/public/org/${encodeURIComponent(orgCode)}/branding`)
      .then((b) => {
        if (!live) return;
        const view = /** @type {BrandingView} */ (b);
        // The moment the neutral platform becomes the organisation's system: the card morphs into its sign-in
        // page (View Transitions where the browser has them, else a crossfade), and its colour floods in.
        const become = () => {
          setBranding(view);
          applyBranding(view);
          setTitle(view.name);
        };
        const doc = /** @type {Document & { startViewTransition?: (cb: () => void) => unknown }} */ (document);
        if (motionOk() && typeof doc.startViewTransition === "function") doc.startViewTransition(() => flushSync(become));
        else become();
      })
      .catch((err) => {
        if (!live) return;
        forgetOrg();
        if (window.location.hash.startsWith("#/o/")) history.replaceState(null, "", window.location.pathname + window.location.search);
        setOrgDraft(orgCode);
        setOrgCode("");
        setFloodFrom(null);
        setError(orgLookupError(err));
        setErrorKey((k) => k + 1);
      });
    return () => {
      live = false;
    };
  }, [orgCode]);

  useEffect(() => {
    // A reset link opened in a tab that already shows the sign-in page.
    const onHash = () => {
      const t = resetTokenIn(window.location.hash);
      if (t) setResetToken(t);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const finish = async () => {
    rememberOrg(orgCode);
    try {
      const t = /** @type {Tenant} */ (/** @type {unknown} */ (await api("/me/workspaces")));
      if (t.workspaces.length > 1) {
        setChoices(t);
        return;
      }
      if (t.workspace && t.organization) rememberWorkspace(t.organization.id, t.workspace.id);
    } catch {
      // Nothing to choose: go on with the workspace the session opened.
    }
    onSignedIn();
  };
  const leaveReset = (message = "", done = false) => {
    // The link's secret shouldn't linger in the address bar or history.
    history.replaceState(null, "", window.location.pathname + window.location.search);
    setResetToken(null);
    setForgot(false);
    setPassword("");
    setError(done ? "" : message);
    setNotice(done ? message : "");
  };
  const backToPassword = (message = "") => {
    setTicket(null);
    setPassword("");
    setError(message);
  };
  /** "Not your organisation?": back to the platform page, forgetting the code on this device. */
  const notYours = () => {
    forgetOrg();
    if (window.location.hash.startsWith("#/o/")) history.replaceState(null, "", window.location.pathname + window.location.search);
    setOrgDraft("");
    setOrgCode("");
    setTicket(null);
    setForgot(false);
    setPassword("");
    setError("");
    setNotice("");
  };


  // State A: no organisation yet, or checking the code (LandingPage.jsx).
  if (!branding) {
    return (
      <LandingPage
        draft={orgDraft}
        onDraft={setOrgDraft}
        checking={!!orgCode}
        error={error}
        errorKey={errorKey}
        notice={notice}
        onSubmit={(from) => {
          const code = cleanCode(orgDraft);
          if (!code) {
            setError("Enter your organisation's code: letters, numbers and dashes, as your administrator gave it to you.");
            setErrorKey((k) => k + 1);
            return;
          }
          setError("");
          setNotice("");
          setFloodFrom(from ? { x: from.left + from.width / 2, y: from.top + from.height / 2 } : null);
          setOrgCode(code);
        }}
      >
        {resetToken ? <ResetPassword token={resetToken} onDone={() => leaveReset("Your password has been changed and every device signed out. Sign in with your new password.", true)} onBack={(m) => leaveReset(m)} /> : null}
      </LandingPage>
    );
  }

  // State B: the organisation's own sign-in page. A split screen: its brand on the left (its logo, name, a line that
  // turns over and the product), the sign-in on the right. On a phone the brand side shrinks to a header.
  const caps = (/** @type {import("react").KeyboardEvent} */ e) => setCapsOn(e.getModifierState?.("CapsLock") ?? false);
  return (
    <div className="landing px px-split">
      {floodFrom && motionOk() && (
        <span className="lp-flood" aria-hidden="true" style={/** @type {any} */ ({ "--fx": `${floodFrom.x}px`, "--fy": `${floodFrom.y}px` })} onAnimationEnd={() => setFloodFrom(null)} />
      )}
      <aside className="px-split-brand" aria-label={branding.name}>
        <div className="px-hero-bg" aria-hidden="true">
          <span className="px-grid" />
          <span className="px-glow px-glow-a" />
          <span className="px-glow px-glow-b" />
        </div>
        <div className="px-split-brand-in">
          <div className="px-split-org">
            <span className="px-split-logo">
              <OrgMark branding={branding} surface="dark" size="lg" />
            </span>
            {/* The name only when there's no logo to say it (a monogram doesn't). */}
            {!branding.logo && !branding.logoDark ? <span className="px-split-orgname">{branding.name}</span> : <span className="sr-only">{branding.name}</span>}
          </div>
          <p className="px-split-head" aria-hidden="true">
            Plan it. Track it.{" "}
            <span className="px-rot">
              <span>
                <i>Deliver it.</i>
                <i>Report it.</i>
                <i>Ship it.</i>
                <i>Deliver it.</i>
              </span>
            </span>
          </p>
          <p className="sr-only">Plan it. Track it. Deliver it.</p>
          <p className="px-split-lede">Your projects, tasks and team in one place.</p>
          <ProductPreview compact />
          <div className="px-snapshot" aria-hidden="true">
            <b>A day in {BRAND.shortName}</b>
            <span>
              <em className="t">12</em> tasks due
            </span>
            <span>
              <em className="r">3</em> projects at risk
            </span>
            <span>
              <em className="g">92%</em> on track
            </span>
          </div>
        </div>
      </aside>
      <main className="px-split-main">
        <div className="px-split-card">
          {resetToken ? (
            <ResetPassword token={resetToken} onDone={() => leaveReset("Your password has been changed and every device signed out. Sign in with your new password.", true)} onBack={(m) => leaveReset(m)} />
          ) : choices ? (
            <ChooseWorkspace tenant={choices} onChosen={onSignedIn} />
          ) : forgot ? (
            <ForgotPassword initial={username} organization={orgCode} onBack={() => leaveReset()} />
          ) : ticket ? (
            <SecondStep ticket={ticket} methods={methods} onSignedIn={finish} onBack={backToPassword} />
          ) : (
            <form
              ref={form}
              className="px-form"
              noValidate
              onSubmit={async (e) => {
                e.preventDefault();
                const gaps = { username: !username.trim(), password: !password };
                setMissing(gaps);
                if (gaps.username || gaps.password) {
                  setError(gaps.username && gaps.password ? "Enter your username and password." : gaps.username ? "Enter your username." : "Enter your password.");
                  shake();
                  return;
                }
                setBusy(true);
                setError("");
                setNotice("");
                try {
                  const r = await /** @type {Promise<{ ok?: boolean; mfa?: boolean; ticket?: string; methods?: Methods; }>} */ (/** @type {unknown} */ (api("/login", "POST", { organization: orgCode, username, password })));
                  if (r.mfa && r.ticket) {
                    setMethods(r.methods ?? { app: true, passkey: false });
                    setTicket(r.ticket);
                    setBusy(false);
                    return;
                  }
                  // A moment's tick, then in.
                  setSignedIn(true);
                  if (motionOk()) await new Promise((done) => setTimeout(done, 450));
                  await finish();
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Sign-in failed");
                  setBusy(false);
                  shake();
                }
              }}
            >
              <div className="px-form-head">
                <h1>Welcome back</h1>
                <p>Sign in to your {BRAND.shortName} workspace at {branding.name}</p>
              </div>
              <div className={`px-float-field ${missing.username ? "bad" : ""}`}>
                <UserRound size={18} aria-hidden="true" />
                <input
                  id="px-user"
                  autoFocus
                  autoComplete="username"
                  placeholder=" "
                  value={username}
                  aria-invalid={missing.username || undefined}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    if (missing.username) setMissing({ ...missing, username: false });
                  }}
                />
                <label htmlFor="px-user">Username or email</label>
              </div>
              <div className={`px-float-field ${missing.password ? "bad" : ""}`}>
                <LockKeyhole size={18} aria-hidden="true" />
                <input
                  id="px-pass"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder=" "
                  value={password}
                  aria-invalid={missing.password || undefined}
                  aria-describedby={capsOn ? "px-caps" : undefined}
                  onKeyDown={caps}
                  onKeyUp={caps}
                  onBlur={() => setCapsOn(false)}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (missing.password) setMissing({ ...missing, password: false });
                  }}
                />
                <label htmlFor="px-pass">Password</label>
                <button type="button" className="px-eye" aria-label={showPassword ? "Hide the password" : "Show the password"} aria-pressed={showPassword} onClick={() => setShowPassword((v) => !v)}>
                  {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                </button>
              </div>
              {capsOn && (
                <p className="px-caps" id="px-caps" role="status">
                  <ArrowBigUp size={15} aria-hidden="true" /> Caps Lock is on
                </p>
              )}
              <div className="px-form-row">
                <span className="px-form-note">Remembered on this device: {branding.name}</span>
                <button
                  type="button"
                  className="px-textlink"
                  onClick={() => {
                    setError("");
                    setNotice("");
                    setForgot(true);
                  }}
                >
                  Forgot password?
                </button>
              </div>
              {notice && (
                <p className="px-msg px-msg-ok" role="status">
                  {notice}
                </p>
              )}
              {error && (
                <p className="px-msg px-msg-err" role="alert">
                  {error}
                </p>
              )}
              <button type="submit" className={`px-btn px-solid px-block ${signedIn ? "px-done" : ""}`} disabled={busy} aria-busy={busy}>
                {signedIn ? (
                  <>
                    <CircleCheck size={19} aria-hidden="true" /> Signed in
                  </>
                ) : busy ? (
                  <>
                    <LoaderCircle size={18} className="px-spin" aria-hidden="true" /> Signing in…
                  </>
                ) : (
                  <>
                    Sign in <ArrowRight size={18} className="px-arrow" aria-hidden="true" />
                  </>
                )}
              </button>
              <p className="px-form-fine">
                <ShieldCheck size={14} aria-hidden="true" /> Need an account? Ask your administrator. Never share your password, including with the IT helpdesk.
              </p>
            </form>
          )}
          {!choices && (
            <button type="button" className="px-textlink px-switch" onClick={notYours}>
              Not your organisation?
            </button>
          )}
        </div>
        <footer className="px-split-foot">
          <LogoMark small /> {BRAND.poweredBy}
        </footer>
      </main>
    </div>
  );
}
/**
 * After signing in: which of your workspaces to open, the last one used on this device first. Only your own are
 * listed, and only now, after the password and any second step.
 * @param {{ tenant: Tenant; onChosen: () => void }} props
 */
function ChooseWorkspace({ tenant, onChosen }) {
  const orgId = tenant.organization?.id ?? "";
  const last = lastWorkspace(orgId);
  const ordered = [...tenant.workspaces].sort((a, b) => Number(b.id === last) - Number(a.id === last));
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const open = /** @param {string} id */ async (id) => {
    setBusy(id);
    setError("");
    try {
      if (id !== tenant.workspace?.id) await api("/me/workspace", "POST", { workspaceId: id });
      rememberWorkspace(orgId, id);
      onChosen();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't open that workspace");
      setBusy("");
    }
  };
  return (
    <div className="lp-card">
      <div className="lp-card-head">
        <span className="lp-card-icon">
          <Layers size={20} />
        </span>
        <div>
          <h2>Choose a workspace</h2>
          <p>{tenant.organization?.name ?? "Your organisation"}: you can switch later from the top bar.</p>
        </div>
      </div>
      <ul className="lp-workspaces" aria-label="Your workspaces">
        {ordered.map((w, i) => (
          <li key={w.id}>
            <button type="button" className="lp-workspace" autoFocus={i === 0} disabled={!!busy} onClick={() => open(w.id)}>
              <span>
                <b>{w.name}</b>
                {w.id === last && <span className="lp-workspace-last"> · last used</span>}
              </span>
              {busy === w.id ? <span aria-live="polite">Opening…</span> : <ArrowRight size={18} aria-hidden="true" />}
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p className="lp-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
/**
 * Set after signing in with a recovery code, so the app can suggest moving to a new phone.
 * @type {"pms:recovery-signin"}
 */
export const RECOVERY_SIGNIN = "pms:recovery-signin";
/**
 * The second sign-in step. Offers whichever methods the account has (authenticator app,
 * passkey or security key), recovery codes for a lost phone, and, when nothing is left, a
 * request to an administrator.
 * @param {{ ticket: string; methods: Methods; onSignedIn: () => void; onBack: (message?: string) => void }} props
 */
function SecondStep({ ticket, methods, onSignedIn, onBack }) {
  const canPasskey = methods.passkey && passkeysSupported();
  const [mode, setMode] = useState(/** @type {Mode | (() => Mode)} */ (methods.app ? "app" : canPasskey ? "passkey" : "recovery"));
  const [code, setCode] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const go = /** @param {Mode} m */ (m) => {
    setMode(m);
    setCode("");
    setError("");
  };
  const attempt = /** @param {() => Promise<void>} fn */ async (fn) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError && err.code === "mfa_expired") return onBack(err.message);
      setError(err instanceof Error ? err.message : "Sign-in failed");
      setCode("");
    }
  };
  const signInWithPasskey = () =>
    attempt(async () => {
      const options = await /** @type {Promise<{ challenge: string; rpId: string; allow: string[]; }>} */ (/** @type {unknown} */ (api("/login/passkey/options", "POST", { ticket })));
      const credential = await signWithPasskey(options);
      await api("/login/passkey", "POST", { ticket, credential });
      onSignedIn();
    });
  const head = {
    app: ["Two-step verification", "Enter the 6-digit code from your authenticator app"],
    passkey: ["Two-step verification", "Use a passkey: Windows Hello, your phone's fingerprint or face, or a security key"],
    recovery: ["Use a recovery code", "Enter one of the codes you saved when you turned on two-step verification"],
    help: ["Ask for help", "An administrator can reset two-step verification once they've confirmed it's you"],
    helpSent: ["Request sent", "Your administrator has been told"],
  }[mode];
  const links = (
    <div className="lp-links">
      {mode !== "passkey" && canPasskey && (
        <button type="button" className="lp-link" onClick={() => go("passkey")}>
          <Fingerprint size={14} /> Use a passkey or security key
        </button>
      )}
      {mode !== "app" && methods.app && (
        <button type="button" className="lp-link" onClick={() => go("app")}>
          Use a code from the app
        </button>
      )}
      {mode !== "recovery" && (
        <button type="button" className="lp-link" onClick={() => go("recovery")}>
          Lost your phone? Use a recovery code
        </button>
      )}
      {mode !== "help" && (
        <button type="button" className="lp-link" onClick={() => go("help")}>
          Can't use any of these? Ask an administrator
        </button>
      )}
      <button type="button" className="lp-link" onClick={() => onBack()}>
        Back
      </button>
    </div>
  );
  return (
    <form
      className="lp-card"
      onSubmit={(e) => {
        e.preventDefault();
        if (mode === "passkey") return signInWithPasskey();
        if (mode === "help")
          return attempt(async () => {
            await api("/login/mfa/help", "POST", { ticket, message: note });
            setBusy(false);
            setMode("helpSent");
          });
        attempt(async () => {
          await api("/login/mfa", "POST", { ticket, code });
          if (mode === "recovery") {
            try {
              sessionStorage.setItem(RECOVERY_SIGNIN, "1");
            } catch {
              // Only a reminder; fine without it.
            }
          }
          onSignedIn();
        });
      }}
    >
      <div className="lp-card-head">
        <span className="lp-card-icon">{mode === "passkey" ? <Fingerprint size={20} /> : mode.startsWith("help") ? <LifeBuoy size={20} /> : <ShieldCheck size={20} />}</span>
        <div>
          <h2>{head[0]}</h2>
          <p>{head[1]}</p>
        </div>
      </div>

      {(mode === "app" || mode === "recovery") && (
        <label className="lp-field">
          <span>{mode === "recovery" ? "Recovery code" : "Code"}</span>
          <span className="lp-input">
            <KeyRound size={17} />
            <input
              key={mode}
              autoFocus
              required
              autoComplete="one-time-code"
              inputMode={mode === "recovery" ? "text" : "numeric"}
              maxLength={mode === "recovery" ? 12 : 7}
              value={code}
              onChange={(e) => setCode(mode === "recovery" ? e.target.value : e.target.value.replace(/[^\d ]/g, ""))}
              placeholder={mode === "recovery" ? "xxxx-xxxx" : "123 456"}
            />
          </span>
        </label>
      )}
      {mode === "recovery" && <p className="lp-help">Each code works once. After signing in, move two-step verification to your new phone in Settings.</p>}

      {mode === "help" && (
        <>
          <label className="lp-field">
            <span>What happened? (optional)</span>
            <span className="lp-input">
              <textarea rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. My phone was stolen and I can't find my recovery codes" />
            </span>
          </label>
          <p className="lp-help">They'll confirm it's really you, for example by phone or in person, before resetting anything. Nobody will ever ask you for your password.</p>
        </>
      )}

      {mode === "helpSent" && <p className="lp-help lp-help-strong">Once an administrator has reset it, sign in with your password and set up two-step verification again: on a new phone, or with a passkey. Found a recovery code in the meantime? You can still use it.</p>}

      {error && (
        <p className="lp-error" role="alert">
          {error}
        </p>
      )}
      {mode !== "helpSent" && (
        <button type="submit" className="lp-submit" disabled={busy}>
          {mode === "passkey" ? (
            busy ? (
              "Waiting for your device…"
            ) : (
              <>
                <Fingerprint size={18} /> Use passkey
              </>
            )
          ) : mode === "help" ? (
            busy ? (
              "Sending…"
            ) : (
              "Send request"
            )
          ) : busy ? (
            "Checking…"
          ) : (
            <>
              Verify <ArrowRight size={18} />
            </>
          )}
        </button>
      )}
      {links}
    </form>
  );
}
/** @typedef {"app" | "passkey" | "recovery" | "help" | "helpSent"} Mode */
/**
 * @typedef {Object} Methods
 * @property {boolean} app
 * @property {boolean} passkey
 */
