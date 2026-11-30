/** @import { PasswordPolicy } from '../data/password' */
import { useEffect, useState } from "react";
import { MIN_EXPIRY_DAYS, PASSWORD_BOUNDS, cleanPasswordPolicy, describePasswordPolicy } from "../data/password";
import PasswordRules from "./PasswordRules";

/** Expiry choices; "custom" shows a number box. */
const EXPIRY_CHOICES = [0, 30, 60, 90, 180, 365];

/**
 * The organisation's password policy: length, the kinds of character, not their name, reuse and expiry. Organisation
 * Administrators only (the server refuses others). The server cleans what is saved, the same way as here.
 * @param {{ policy: PasswordPolicy; onSave: (p: PasswordPolicy) => Promise<boolean> }} props
 */
export default function PasswordPolicyEditor({ policy, onSave }) {
  const [draft, setDraft] = useState(policy);
  const [saved, setSaved] = useState(false);
  const [sample, setSample] = useState("");
  useEffect(() => setDraft(policy), [policy]);
  const clean = cleanPasswordPolicy(draft);
  const dirty = JSON.stringify(clean) !== JSON.stringify(cleanPasswordPolicy(policy));
  const set = /** @param {Partial<PasswordPolicy>} p */ (p) => {
    setSaved(false);
    setDraft((d) => ({ ...d, ...p }));
  };
  const number = /** @param {"minLength" | "history" | "warnDays"} k @param {string} label @param {string} hint */ (k, label, hint) => (
    <label className="field">
      <span>{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={PASSWORD_BOUNDS[k][0]}
        max={PASSWORD_BOUNDS[k][1]}
        required
        value={Number.isNaN(draft[k]) ? "" : draft[k]}
        onChange={(e) => set({ [k]: e.target.valueAsNumber })}
      />
      <small className="field-hint">
        {hint} Between {PASSWORD_BOUNDS[k][0]} and {PASSWORD_BOUNDS[k][1]}.
      </small>
    </label>
  );
  const check = /** @param {"letter" | "mixedCase" | "number" | "symbol" | "notName"} k @param {string} label */ (k, label) => (
    <label className="org-check">
      <input type="checkbox" checked={draft[k]} onChange={(e) => set({ [k]: e.target.checked })} /> {label}
    </label>
  );
  const custom = !EXPIRY_CHOICES.includes(draft.expiryDays);
  return (
    <section className="matrix-section">
      <header className="page-head">
        <div>
          <h2>Password policy</h2>
          <p>
            The rules everyone in the organisation follows when they choose a password. A tighter rule applies to each person the next time they
            sign in: if their password no longer meets it, they choose a new one before they carry on.
          </p>
        </div>
        <button className="btn btn-navy" disabled={!dirty} onClick={async () => setSaved(await onSave(clean))}>
          {saved && !dirty ? "Saved" : "Save"}
        </button>
      </header>
      <div className="limits-grid set-card">
        {number("minLength", "Minimum length", "Longer passwords are the strongest protection.")}
        <fieldset className="org-fieldset">
          <legend>A password must include</legend>
          {check("letter", "A letter")}
          {check("mixedCase", "Upper and lower case letters")}
          {check("number", "A number")}
          {check("symbol", "A symbol, such as ! @ # $ - _")}
          {check("notName", "Nothing of the person's name or username")}
        </fieldset>
        {number("history", "Old passwords that can't be used again", "Counts the current one: 5 means not this one nor the 4 before it. 0 lets people reuse them.")}
        <label className="field">
          <span>Passwords expire</span>
          <select
            value={custom ? "custom" : String(draft.expiryDays)}
            onChange={(e) => set({ expiryDays: e.target.value === "custom" ? 120 : Number(e.target.value) })}
          >
            {EXPIRY_CHOICES.map((d) => (
              <option key={d} value={d}>
                {d ? `Every ${d} days` : "Never"}
              </option>
            ))}
            <option value="custom">Another number of days…</option>
          </select>
          {custom && (
            <input
              type="number"
              inputMode="numeric"
              aria-label="Days before a password expires"
              min={MIN_EXPIRY_DAYS}
              max={PASSWORD_BOUNDS.expiryDays[1]}
              value={Number.isNaN(draft.expiryDays) ? "" : draft.expiryDays}
              onChange={(e) => set({ expiryDays: e.target.valueAsNumber })}
            />
          )}
          <small className="field-hint">
            Never is the default, and what current guidance recommends unless a password may have been exposed. With expiry on, people choose a new
            password at their first sign-in after it expires. At least {MIN_EXPIRY_DAYS} days.
          </small>
        </label>
        {clean.expiryDays > 0 && number("warnDays", "Warn this many days before", "People see a reminder in the app.")}
      </div>
      <p className="set-note">
        <b>In short:</b> {describePasswordPolicy(clean)}.
      </p>
      <label className="field">
        <span>Try a password against these rules</span>
        <input type="text" autoComplete="off" value={sample} onChange={(e) => setSample(e.target.value)} placeholder="Nothing typed here is saved or sent" />
      </label>
      <PasswordRules password={sample} policy={clean} showReuse />
    </section>
  );
}
