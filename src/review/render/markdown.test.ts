import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { escapeMarkdown, fencedBlock, joinWithinLimit } from "./markdown.js";

const FENCE = "```";

describe("escapeMarkdown", () => {
  it("neutralizes HTML tags, comments, and mentions but leaves comparisons alone", async () => {
    const part = fc.constantFrom(
      "</details>",
      "<img src=x>",
      "<!-- sonde:finding -->",
      "@octocat",
      "`",
      FENCE,
      "\n",
      "\\",
    );
    await fc.assert(
      fc.property(fc.array(part, { maxLength: 12 }), (parts) => {
        expect(escapeMarkdown(parts.join(""))).not.toMatch(/<[a-z/!?]|@\w/i);
      }),
    );
    expect(escapeMarkdown("if a < b, use `x`")).toBe("if a < b, use `x`");
  });

  it("closes a fence that was left open so it cannot swallow the rest of the comment", () => {
    expect(escapeMarkdown(`Look:\n${FENCE}ts\nconst a = 1;`).endsWith(`\n${FENCE}`)).toBe(true);
    expect(escapeMarkdown(`Look:\n${FENCE}\na\n${FENCE}`).endsWith(`a\n${FENCE}`)).toBe(true);
  });
});

describe("fencedBlock", () => {
  it("uses a fence longer than any backtick run in the content", async () => {
    await fc.assert(
      fc.property(fc.string({ unit: fc.constantFrom("`", "a", "\n") }), (content) => {
        const [opening = ""] = fencedBlock("", content).split("\n");
        expect(content).not.toContain(opening);
        expect(opening.length).toBeGreaterThanOrEqual(3);
      }),
    );
  });
});

describe("joinWithinLimit", () => {
  it("drops the optional sections that do not fit and keeps the later ones that do", () => {
    expect(joinWithinLimit(["required"], ["x".repeat(50), "short"], 30)).toBe("required\n\nshort");
  });
});
