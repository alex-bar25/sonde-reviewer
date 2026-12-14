import { describe, expect, it } from "vitest";
import { createGreeting } from "./greeting.js";

describe("createGreeting", () => {
  it("returns the default greeting when called with no arguments", () => {
    expect(createGreeting()).toBe("hello from sonde");
  });

  it("trims whitespace around a custom target", () => {
    expect(createGreeting("  world  ")).toBe("hello from world");
  });

  it.each(["", "   ", "\t\n"])(
    "falls back to sonde when target is blank (%j)",
    (blank) => {
      expect(createGreeting(blank)).toBe("hello from sonde");
    },
  );
});
