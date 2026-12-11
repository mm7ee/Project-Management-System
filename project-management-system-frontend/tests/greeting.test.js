import { describe, expect, it } from "vitest";
import { GREETINGS, dayPart, greeting } from "../src/data/greeting";

describe("Yamurai's greeting", () => {
  it("fits the time of day", () => {
    expect(dayPart(6)).toBe("early");
    expect(dayPart(9)).toBe("morning");
    expect(dayPart(14)).toBe("afternoon");
    expect(dayPart(19)).toBe("evening");
    expect(dayPart(23)).toBe("late");
    expect(dayPart(2)).toBe("late");
  });
  it("introduces Yamurai and uses the first name", () => {
    const g = greeting({ name: "Tendai Moyo", assistant: "Yamurai", date: new Date(2026, 0, 1, 9), random: () => 0 });
    expect(g.hello).toBe("Good morning, Tendai");
    expect(g.intro).toBe("I'm Yamurai.");
    expect(GREETINGS.morning.lines).toContain(g.line);
  });
  it("reads well without a name", () => {
    for (const part of Object.values(GREETINGS))
      for (let i = 0; i < part.hello.length; i++) {
        const g = greeting({ assistant: "Yamurai", random: () => i / part.hello.length });
        expect(g.hello).not.toMatch(/\{name\}|,\s*$/);
      }
  });
});
