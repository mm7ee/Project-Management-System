import { Check, X } from "lucide-react";
import { DEFAULT_PASSWORD_POLICY, passwordRules } from "../data/password";
/** @import { PasswordPolicy } from '../data/password' */
/**
 * The password policy as a live checklist, ticked off while typing.
 * @param {{
 *   password: string;
 *   confirm?: string; // when given, "Both passwords match" is one of the rules
 *   who?: { username?: string; name?: string };
 *   showReuse?: boolean; // mention the no-reuse rule (checked on the server)
 *   className?: string;
 *   policy?: PasswordPolicy; // the organisation's rules; the defaults when not given
 * }} props
 */
export default function PasswordRules({ password, confirm, who, showReuse = false, className = "", policy = DEFAULT_PASSWORD_POLICY }) {
  return (
    <ul className={`pw-rules ${className}`} aria-label="Password requirements">
      {passwordRules(password, who, policy).map((r) => (
        <li key={r.label} className={r.ok ? "ok" : ""}>
          {r.ok ? <Check size={13} /> : <X size={13} />} {r.label}
        </li>
      ))}
      {confirm !== undefined && <li className={password && confirm === password ? "ok" : ""}>{password && confirm === password ? <Check size={13} /> : <X size={13} />} Both passwords match</li>}
      {showReuse && policy.history > 1 && <li className="pw-note">Not one of your last {policy.history} passwords</li>}
      {showReuse && policy.history === 1 && <li className="pw-note">Not the password you have now</li>}
    </ul>
  );
}
/**
 * A random password that meets any policy (upper and lower case, a digit and a symbol, and long enough), for an
 * administrator to issue as a temporary one.
 * @param {PasswordPolicy} [policy]
 * @returns {string}
 */
export function generatePassword(policy = DEFAULT_PASSWORD_POLICY) {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnpqrstuvwxyz";
  const letters = upper + lower;
  const digits = "23456789";
  const symbols = "!@#$%-_";
  const all = letters + digits + symbols;
  const pick = /** @param {string} set */ (set) => set[crypto.getRandomValues(new Uint32Array(1))[0] % set.length];
  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols), ...Array.from({ length: Math.max(16, policy.minLength) - 4 }, () => pick(all))];
  // Shuffle so the guaranteed characters aren't always first.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}
