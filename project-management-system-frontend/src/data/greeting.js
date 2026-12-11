// Yamurai's opening line in an empty conversation: an introduction, then a greeting
// that fits the time of day, picked so it changes from visit to visit.

/** @typedef {"early" | "morning" | "afternoon" | "evening" | "late"} DayPart */

/** @param {number} hour 0–23 @returns {DayPart} */
export function dayPart(hour) {
  if (hour < 5) return "late";
  if (hour < 8) return "early";
  if (hour < 12) return "morning";
  if (hour < 17) return "afternoon";
  if (hour < 22) return "evening";
  return "late";
}

/** The salutation for the time of day, then lines to follow the introduction. `{name}` is the person's first name. */
export const GREETINGS = /** @type {Record<DayPart, {hello: string[], lines: string[]}>} */ ({
  early: {
    hello: ["Good morning, {name}", "Up with the sun, {name}", "Early start, {name}"],
    lines: [
      "Coffee's brewing, the dashboards are fresh. Where shall we start?",
      "You're ahead of the day already. What can I help you get done?",
      "Quiet hours are the best for planning. What's on your mind?",
    ],
  },
  morning: {
    hello: ["Good morning, {name}", "Morning, {name}", "Hello, {name}"],
    lines: [
      "Fresh day, fresh deadlines. How can I be of assistance today?",
      "Let's get the day moving. What would you like to know?",
      "The projects are where you left them. What shall we look at first?",
    ],
  },
  afternoon: {
    hello: ["Good afternoon, {name}", "Afternoon, {name}", "Hi, {name}"],
    lines: [
      "Halfway through the day. How can I help you finish strong?",
      "Need a quick status check or a hand with a draft?",
      "Post-lunch slump? Let me do the digging. What do you need?",
    ],
  },
  evening: {
    hello: ["Good evening, {name}", "Evening, {name}", "Hi, {name}"],
    lines: [
      "Wrapping up? I can sum up today or line up tomorrow.",
      "Still at it. What can I take off your plate?",
      "Let's close the day out tidily. What do you need?",
    ],
  },
  late: {
    hello: ["Burning the midnight oil, {name}", "Hello, night owl", "Working late, {name}"],
    lines: [
      "I don't sleep, so ask away. What can I help with?",
      "The office is quiet and the data's all here. What do you need?",
      "Let's make this quick so you can get some rest. How can I help?",
    ],
  },
});

/**
 * @param {{ name?: string, assistant: string, date?: Date, random?: () => number }} o
 * @returns {{ hello: string, intro: string, line: string, part: DayPart }}
 */
export function greeting({ name, assistant, date = new Date(), random = Math.random }) {
  const part = dayPart(date.getHours());
  const set = GREETINGS[part];
  const first = (name ?? "").trim().split(/\s+/)[0];
  const pick = (/** @type {string[]} */ list) => list[Math.floor(random() * list.length) % list.length];
  let hello = pick(set.hello);
  hello = first ? hello.replace("{name}", first) : hello.replace(/,?\s*\{name\}/, "");
  return { hello, intro: `I'm ${assistant}.`, line: pick(set.lines), part };
}
