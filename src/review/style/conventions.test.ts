import * as fc from "fast-check";
import { encode } from "gpt-tokenizer";
import { describe, expect, it } from "vitest";
import { CONVENTION_FILE_PATHS, selectConventions, TRUNCATION_MARKER } from "./conventions.js";

function contentTokens(content: string): number {
  const withoutMarker = content.endsWith(TRUNCATION_MARKER) ? content.slice(0, -TRUNCATION_MARKER.length) : content;
  return encode(withoutMarker).length;
}

describe("selectConventions", () => {
  it("orders lint and format configs before agent instruction files and drops unknown paths", () => {
    const selected = selectConventions([
      { path: "AGENTS.md", content: "Use parameterized queries." },
      { path: "README.md", content: "Project readme." },
      { path: ".prettierrc", content: '{ "semi": true }' },
      { path: "eslint.config.mjs", content: "export default [];" },
    ]);

    expect(selected.map((convention) => convention.path)).toEqual(["eslint.config.mjs", ".prettierrc", "AGENTS.md"]);
  });

  it("skips files whose content is blank", () => {
    expect(selectConventions([{ path: "AGENTS.md", content: "  \n\t" }])).toEqual([]);
  });

  it("truncates a file over the per-file token budget and marks it as truncated", () => {
    const [selected] = selectConventions([{ path: "AGENTS.md", content: "word ".repeat(200) }], {
      maxTokensPerFile: 10,
      maxTotalTokens: 100,
    });

    expect(selected?.path).toBe("AGENTS.md");
    expect(selected?.content.endsWith(TRUNCATION_MARKER)).toBe(true);
    expect(contentTokens(selected?.content ?? "")).toBe(10);
  });

  it("keeps files that mention tokenizer special tokens", () => {
    const file = { path: "AGENTS.md", content: "Never emit <|endoftext|> in prompts." };

    expect(selectConventions([file])).toEqual([file]);
  });

  it("stops adding files once the total token budget is spent", () => {
    const selected = selectConventions(
      [
        { path: "eslint.config.mjs", content: "word ".repeat(200) },
        { path: "AGENTS.md", content: "Use parameterized queries." },
      ],
      { maxTokensPerFile: 50, maxTotalTokens: 50 },
    );

    expect(selected.map((convention) => convention.path)).toEqual(["eslint.config.mjs"]);
  });

  it("never selects more content tokens than the total budget", async () => {
    await fc.assert(
      fc.property(
        fc.array(
          fc.record({
            path: fc.constantFrom(...CONVENTION_FILE_PATHS),
            content: fc.string({ unit: "binary", maxLength: 300 }),
          }),
          {
            maxLength: 8,
          },
        ),
        fc.integer({ min: 1, max: 40 }),
        fc.integer({ min: 1, max: 80 }),
        (files, maxTokensPerFile, maxTotalTokens) => {
          const selected = selectConventions(files, { maxTokensPerFile, maxTotalTokens });
          const total = selected.reduce((sum, convention) => sum + contentTokens(convention.content), 0);
          expect(total).toBeLessThanOrEqual(maxTotalTokens);
        },
      ),
      { seed: 7 },
    );
  });
});
