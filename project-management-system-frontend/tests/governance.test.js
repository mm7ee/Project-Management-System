// An organisation's control over Ask AI (src/data/governance.js): checking what administrators save, which models a
// role may use, and where the month stands against the budgets (a warning at 80%, a stop at 100%).
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, budgetState, cleanSettings, modelAllowed, monthStart } from "../src/data/governance.js";

const ids = ["llama-4-scout", "gemma-4-26b"];

describe("saving the settings", () => {
  it("keeps known keys, rounds money, and drops everything else", () => {
    const r = cleanSettings({ ...DEFAULT_SETTINGS, orgCost: "12.345", userTokens: "5000", roleModels: { "gemma-4-26b": ["admin", "admin", "manager"] }, sneaky: true }, ids);
    expect(r).toEqual({ ok: true, value: { ...DEFAULT_SETTINGS, orgCost: 12.35, userTokens: 5000, roleModels: { "gemma-4-26b": ["admin", "manager"] } } });
  });
  it("refuses what doesn't make sense, saying why", () => {
    const bad = (/** @type {Record<string, unknown>} */ x) => cleanSettings({ ...DEFAULT_SETTINGS, ...x }, ids);
    expect(bad({ modelsOff: ["gpt-9"] })).toMatchObject({ ok: false, error: "Unknown model in the list of models switched off" });
    expect(bad({ roleModels: { "gemma-4-26b": ["owner"] } }).ok).toBe(false);
    expect(bad({ userTokens: 1.5 }).ok).toBe(false);
    expect(bad({ orgCost: -1 }).ok).toBe(false);
    expect(bad({ rateLimit: 0 }).ok).toBe(false);
    expect(bad({ rateMinutes: 2000 }).ok).toBe(false);
    expect(bad({ allowExternal: "yes" }).ok).toBe(false);
    // Empty means no budget.
    expect(bad({ orgTokens: "" })).toMatchObject({ ok: true, value: { orgTokens: null } });
  });
});

describe("models a role may use", () => {
  const s = { ...DEFAULT_SETTINGS, modelsOff: ["llama-4-scout"], roleModels: { "gemma-4-26b": ["admin"] } };
  it("not switched off, and either open to everyone or to this role", () => {
    expect(modelAllowed(s, "llama-4-scout", "admin")).toBe(false);
    expect(modelAllowed(s, "gemma-4-26b", "admin")).toBe(true);
    expect(modelAllowed(s, "gemma-4-26b", "developer")).toBe(false);
    expect(modelAllowed(s, "glm-4.7-flash", "developer")).toBe(true);
  });
});

describe("budgets", () => {
  const s = { ...DEFAULT_SETTINGS, orgTokens: 1000, userCost: 10 };
  it("no warning under 80%; a warning from 80%, for whichever is higher; stopped at 100%", () => {
    expect(budgetState({ orgTokens: 500, orgCost: 0, userTokens: 0, userCost: 5 }, s)).toMatchObject({ blocked: null, warn: null, shares: { orgTokens: 0.5, userCost: 0.5, orgCost: null, userTokens: null } });
    expect(budgetState({ orgTokens: 850, orgCost: 0, userTokens: 0, userCost: 1 }, s)).toMatchObject({ blocked: null, warn: { who: "organisation", share: 0.85 } });
    expect(budgetState({ orgTokens: 100, orgCost: 0, userTokens: 0, userCost: 9 }, s)).toMatchObject({ warn: { who: "you", share: 0.9 } });
    expect(budgetState({ orgTokens: 1000, orgCost: 0, userTokens: 0, userCost: 1 }, s)).toMatchObject({ blocked: "organisation", warn: null });
    expect(budgetState({ orgTokens: 0, orgCost: 0, userTokens: 0, userCost: 10 }, s).blocked).toBe("you");
    expect(budgetState({ orgTokens: 9e9, orgCost: 9e9, userTokens: 9e9, userCost: 9e9 }, DEFAULT_SETTINGS)).toMatchObject({ blocked: null, warn: null });
  });
  it("the month starts on the 1st, UTC", () => {
    expect(monthStart("2026-11-29T18:00:00.000Z")).toBe("2026-11-01T00:00:00.000Z");
  });
});
