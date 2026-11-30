// The password policy (ISO 27001 A.5.17), shared by the Worker (which enforces it) and the UI (which shows it while
// typing). Each organisation sets its own (Settings → Password & sign-in, org_settings "password_policy"); until an
// administrator changes it, the defaults below apply, which are the rules PMS always had. Platform Administrators
// always use the defaults.

/**
 * @typedef {Object} PasswordPolicy
 * @property {number} minLength   characters
 * @property {boolean} letter     at least one letter
 * @property {boolean} mixedCase  upper and lower case letters
 * @property {boolean} number     at least one digit
 * @property {boolean} symbol     at least one symbol
 * @property {boolean} notName    mustn't contain the person's name or username
 * @property {number} history     how many recent passwords (the current one included) can't be used again; 0: no check
 * @property {number} expiryDays  a password must be changed after this many days; 0: never
 * @property {number} warnDays    how many days before it expires people are told
 */
/** @type {PasswordPolicy} */ export const DEFAULT_PASSWORD_POLICY = Object.freeze({
  minLength: 12,
  letter: true,
  mixedCase: false,
  number: true,
  symbol: true,
  notName: true,
  history: 5,
  expiryDays: 0,
  warnDays: 14,
});
/** The range each number may take. Expiry is 0 (never) or 30 days and more. */
export const PASSWORD_BOUNDS = /** @type {const} */ ({ minLength: [8, 64], history: [0, 24], expiryDays: [0, 730], warnDays: [1, 30] });
/** The shortest expiry an administrator may set (more often pushes people to weak, predictable passwords). */
export const MIN_EXPIRY_DAYS = 30;
/** The defaults, as older code names them. */
export const PASSWORD_MIN = DEFAULT_PASSWORD_POLICY.minLength;
export const PASSWORD_HISTORY = DEFAULT_PASSWORD_POLICY.history;

/**
 * Keeps known keys with allowed values; anything missing or unreadable falls back to the default. At least one kind
 * of character stays required (a letter, when none is chosen).
 * @param {unknown} raw
 * @returns {PasswordPolicy}
 */
export function cleanPasswordPolicy(raw) {
  const r = /** @type {Record<string, unknown>} */ (raw && typeof raw === "object" ? raw : {});
  const out = { ...DEFAULT_PASSWORD_POLICY };
  for (const k of /** @type {(keyof typeof PASSWORD_BOUNDS)[]} */ (Object.keys(PASSWORD_BOUNDS))) {
    const n = Number(r[k]);
    if (r[k] !== undefined && r[k] !== null && r[k] !== "" && Number.isFinite(n)) out[k] = Math.min(PASSWORD_BOUNDS[k][1], Math.max(PASSWORD_BOUNDS[k][0], Math.round(n)));
  }
  if (out.expiryDays > 0 && out.expiryDays < MIN_EXPIRY_DAYS) out.expiryDays = MIN_EXPIRY_DAYS;
  for (const k of /** @type {const} */ (["letter", "mixedCase", "number", "symbol", "notName"])) if (typeof r[k] === "boolean") out[k] = r[k];
  if (!out.letter && !out.mixedCase && !out.number && !out.symbol) out.letter = true;
  return Object.freeze(out);
}

/**
 * Each rule of the policy and whether `pw` meets it. `who` adds the "not your name" rule when the policy has it.
 * @param {string} pw
 * @param {{ username?: string; name?: string }} [who]
 * @param {PasswordPolicy} [policy]
 * @returns {PasswordRule[]}
 */
export function passwordRules(pw, who, policy = DEFAULT_PASSWORD_POLICY) {
  const lower = pw.toLowerCase();
  const personal = [who?.username ?? "", ...(who?.name ?? "").split(/\s+/)].map((s) => s.toLowerCase().trim()).filter((s) => s.length >= 3);
  return [
    { label: `At least ${policy.minLength} characters`, ok: pw.length >= policy.minLength },
    ...(policy.letter && !policy.mixedCase ? [{ label: "A letter", ok: /[A-Za-z]/.test(pw) }] : []),
    ...(policy.mixedCase ? [{ label: "Upper and lower case letters", ok: /[A-Z]/.test(pw) && /[a-z]/.test(pw) }] : []),
    ...(policy.number ? [{ label: "A number", ok: /\d/.test(pw) }] : []),
    ...(policy.symbol ? [{ label: "A symbol, such as ! @ # $ - _", ok: /[^A-Za-z0-9\s]/.test(pw) }] : []),
    ...(policy.notName && personal.length ? [{ label: "Doesn't contain your name or username", ok: !personal.some((p) => lower.includes(p)) }] : []),
  ];
}
/**
 * Why `pw` breaks the policy, in one sentence, or null when it's fine.
 * @param {string} pw
 * @param {{ username?: string; name?: string }} [who]
 * @param {PasswordPolicy} [policy]
 * @returns {string | null}
 */
export function passwordProblem(pw, who, policy = DEFAULT_PASSWORD_POLICY) {
  const failed = passwordRules(pw, who, policy).filter((r) => !r.ok);
  if (!failed.length) return null;
  const personal = failed.find((r) => r.label.startsWith("Doesn't"));
  const missing = failed.filter((r) => r !== personal).map((r) => r.label.charAt(0).toLowerCase() + r.label.slice(1));
  return [...(missing.length ? [`Your password needs ${missing.join("; ")}.`] : []), ...(personal ? ["It must not contain your name or username."] : [])].join(" ");
}

/**
 * When a password set at `changedAt` expires under the policy, and whether that is now or soon.
 * @param {string | null | undefined} changedAt
 * @param {PasswordPolicy} policy
 * @param {number} now
 * @returns {{ expiresAt: string; expired: boolean; daysLeft: number; soon: boolean } | null}  null when passwords don't expire
 */
export function passwordExpiry(changedAt, policy, now) {
  if (!policy.expiryDays || !changedAt) return null;
  const at = Date.parse(changedAt) + policy.expiryDays * 86_400_000;
  if (!Number.isFinite(at)) return null;
  const daysLeft = Math.ceil((at - now) / 86_400_000);
  return { expiresAt: new Date(at).toISOString(), expired: at <= now, daysLeft: Math.max(0, daysLeft), soon: at > now && daysLeft <= policy.warnDays };
}

/**
 * The policy in one line, for settings pages and help text.
 * @param {PasswordPolicy} p
 * @returns {string}
 */
export function describePasswordPolicy(p) {
  const kinds = [p.mixedCase ? "upper and lower case letters" : p.letter ? "a letter" : null, p.number ? "a number" : null, p.symbol ? "a symbol" : null].filter(Boolean);
  return [
    `At least ${p.minLength} characters${kinds.length ? `, with ${kinds.join(", ")}` : ""}`,
    p.notName ? "not their name or username" : null,
    p.history ? `not one of their last ${p.history}` : "old passwords may be used again",
    p.expiryDays ? `changed every ${p.expiryDays} days` : "no expiry",
  ]
    .filter(Boolean)
    .join("; ");
}
/**
 * @typedef {Object} PasswordRule
 * @property {string} label
 * @property {boolean} ok
 */
