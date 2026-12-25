import { describe, expect, it } from "vitest";
import { dueDate } from "./due-date";

describe("dueDate", () => {
  it("adds the payment term to the issue date", () => {
    expect(dueDate("2025-01-10", 14)).toBe("2025-01-24");
  });

  it("rolls over into the next year", () => {
    expect(dueDate("2025-12-20", 30)).toBe("2026-01-19");
  });
});
