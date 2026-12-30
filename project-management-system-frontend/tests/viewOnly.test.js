import { afterEach, expect, test, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { noteViewOnly, viewOnlyMessage } from "../src/data/viewOnly";

afterEach(() => {
  noteViewOnly(null);
  vi.unstubAllGlobals();
});

test("says how old the data is on the spare, and not when it is current", () => {
  expect(viewOnlyMessage("2026-12-30T00:00:00.000Z")).toMatch(/copy from .*\d.*changes can't be saved/);
  expect(viewOnlyMessage("now")).not.toMatch(/copy from/);
});

test("the notice follows the server's latest reply", async () => {
  const { api } = await import("../src/data/api");
  const { useViewOnly } = await import("../src/data/viewOnly");
  const shown = () => {
    let value = null;
    renderToStaticMarkup(createElement(() => ((value = useViewOnly()), null)));
    return value;
  };
  const reply = (/** @type {Record<string, string>} */ headers) => vi.stubGlobal("fetch", async () => new Response("{}", { headers }));
  reply({ "x-pms-view-only": "2026-12-30T00:00:00.000Z" });
  await api("/data");
  expect(shown()).toBe("2026-12-30T00:00:00.000Z");
  reply({});
  await api("/data");
  expect(shown()).toBeNull();
});
