import { expect, test } from "vitest";
import { orgLookupError } from "../src/components/Login";
import { ApiError } from "../src/data/api";

test("only a 404 says the organisation wasn't found", () => {
  expect(orgLookupError(new ApiError(404, "Not found"))).toMatch(/couldn't find that organisation/);
  for (const status of [500, 502, 503]) expect(orgLookupError(new ApiError(status, "Something went wrong"))).toMatch(/temporarily unavailable/);
});

test("too many tries and no connection keep their own messages", () => {
  expect(orgLookupError(new ApiError(429, "Too many requests."))).toBe("Too many requests.");
  expect(orgLookupError(new TypeError("Failed to fetch"))).toMatch(/Couldn't reach the server/);
});
