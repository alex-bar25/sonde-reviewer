import { expect, it } from "vitest";
import { parseLimit } from "../src/parse-limit";

it("treats 0 as no limit, which the export job relies on", () => {
  expect(parseLimit("0")).toBe(Number.POSITIVE_INFINITY);
});

it("falls back to 50 for missing, negative, and invalid values", () => {
  expect([undefined, "-1", "abc"].map(parseLimit)).toEqual([50, 50, 50]);
});
