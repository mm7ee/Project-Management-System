// The organisation's password policy, the shared rules (src/data/password.js) and the sign-in rules' session length.
import { describe, expect, it } from "vitest";
import { DEFAULT_PASSWORD_POLICY, MIN_EXPIRY_DAYS, cleanPasswordPolicy, describePasswordPolicy, passwordExpiry, passwordProblem, passwordRules } from "../src/data/password";
import { DEFAULT_SIGNIN_RULES, cleanSigninRules } from "../src/data/signin";
import { generatePassword } from "../src/components/PasswordRules";

const DAY = 86_400_000;
const NOW = Date.parse("2026-11-30T10:00:00Z");

describe("the policy as saved", () => {
  it("defaults to the rules PMS always had, with no expiry", () => {
    expect(cleanPasswordPolicy(null)).toEqual({ minLength: 12, letter: true, mixedCase: false, number: true, symbol: true, notName: true, history: 5, expiryDays: 0, warnDays: 14 });
  });
  it("keeps numbers within bounds, expiry at least 30 days, and at least one kind of character", () => {
    const p = cleanPasswordPolicy({ minLength: 3, history: 99, expiryDays: 7, warnDays: 0, letter: false, mixedCase: false, number: false, symbol: false, notName: false, extra: "x" });
    expect(p).toMatchObject({ minLength: 8, history: 24, expiryDays: MIN_EXPIRY_DAYS, warnDays: 1, letter: true, notName: false });
    expect(p).not.toHaveProperty("extra");
    expect(cleanPasswordPolicy({ expiryDays: 0 }).expiryDays).toBe(0);
    expect(cleanPasswordPolicy({ minLength: "abc" }).minLength).toBe(12);
  });
});

describe("checking a password", () => {
  const strict = cleanPasswordPolicy({ minLength: 16, mixedCase: true, symbol: false });
  it("follows the organisation's rules", () => {
    expect(passwordRules("x", undefined, strict).map((r) => r.label)).toEqual(["At least 16 characters", "Upper and lower case letters", "A number"]);
    expect(passwordProblem("alllowercase-with-1-symbol", undefined, strict)).toBe("Your password needs upper and lower case letters.");
    expect(passwordProblem("Long Enough Passphrase 7", undefined, strict)).toBeNull();
    // The default still asks for a symbol; this policy doesn't.
    expect(passwordProblem("Long Enough Passphrase 7")).toContain("a symbol");
    expect(passwordProblem("short1!")).toContain("at least 12 characters");
  });
  it("can leave out the not-your-name rule", () => {
    const who = { username: "tino", name: "Tino Moyo" };
    expect(passwordProblem("Tino-is-here-2026!", who)).toContain("must not contain your name");
    expect(passwordProblem("Tino-is-here-2026!", who, cleanPasswordPolicy({ notName: false }))).toBeNull();
  });
  it("a generated temporary password meets any policy", () => {
    for (const p of [DEFAULT_PASSWORD_POLICY, strict, cleanPasswordPolicy({ minLength: 40, mixedCase: true })]) {
      for (let i = 0; i < 20; i++) expect(passwordProblem(generatePassword(p), undefined, p)).toBeNull();
    }
  });
  it("says the policy in one line", () => {
    expect(describePasswordPolicy(DEFAULT_PASSWORD_POLICY)).toBe("At least 12 characters, with a letter, a number, a symbol; not their name or username; not one of their last 5; no expiry");
  });
});

describe("expiry", () => {
  const p90 = cleanPasswordPolicy({ expiryDays: 90, warnDays: 14 });
  it("is never, by default", () => {
    expect(passwordExpiry(new Date(NOW - 400 * DAY).toISOString(), DEFAULT_PASSWORD_POLICY, NOW)).toBeNull();
  });
  it("counts from when the password was chosen, warns before, and is due after", () => {
    expect(passwordExpiry(new Date(NOW - 10 * DAY).toISOString(), p90, NOW)).toMatchObject({ expired: false, soon: false, daysLeft: 80 });
    expect(passwordExpiry(new Date(NOW - 80 * DAY).toISOString(), p90, NOW)).toMatchObject({ expired: false, soon: true, daysLeft: 10 });
    expect(passwordExpiry(new Date(NOW - 91 * DAY).toISOString(), p90, NOW)).toMatchObject({ expired: true, soon: false, daysLeft: 0 });
    expect(passwordExpiry(null, p90, NOW)).toBeNull();
  });
});

describe("how long a sign-in lasts", () => {
  it("is 7 days by default, 1 to 30", () => {
    expect(DEFAULT_SIGNIN_RULES.sessionDays).toBe(7);
    expect(cleanSigninRules({ sessionDays: 90 }).sessionDays).toBe(30);
    expect(cleanSigninRules({ sessionDays: 0 }).sessionDays).toBe(1);
    expect(cleanSigninRules({}).sessionDays).toBe(7);
  });
});
