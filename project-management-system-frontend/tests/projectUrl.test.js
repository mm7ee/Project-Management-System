// A project's address when adding it (src/data/systems.js withScheme): optional, and typed however people write it.
import { describe, expect, it } from "vitest";
import { withScheme } from "../src/data/systems.js";

describe("a project's address", () => {
  it("is optional: empty stays empty", () => {
    expect(withScheme("")).toBe("");
    expect(withScheme("   ")).toBe("");
  });
  it("one typed without a scheme gets http://, so it opens", () => {
    expect(withScheme("192.168.198.160:8087")).toBe("http://192.168.198.160:8087");
    expect(withScheme(" pms.example.com/login ")).toBe("http://pms.example.com/login");
  });
  it("one with a scheme is kept as typed", () => {
    expect(withScheme("https://pms.example.com")).toBe("https://pms.example.com");
    expect(withScheme("HTTP://10.0.0.5")).toBe("HTTP://10.0.0.5");
  });
});
