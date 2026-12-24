import { describe, expect, it } from "vitest";
import { resolveImports } from "./imports.js";

function resolvePath(importer: string, specifier: string, repoPaths: readonly string[]): string | undefined {
  const imports = resolveImports(importer, [{ localName: "run", importedName: "run", specifier }], new Set(repoPaths));
  return imports.get("run")?.path;
}

describe("resolveImports", () => {
  it.each([
    ["an extensionless specifier", "./retry", "src/retry.ts"],
    ["a parent directory", "../lib/retry", "lib/retry.ts"],
    ["a directory index", "./retry", "src/retry/index.ts"],
    ["the current directory index", ".", "src/index.ts"],
    ["a .js specifier for a .ts file", "./retry.js", "src/retry.ts"],
    ["a .js specifier for a .tsx file", "./retry.js", "src/retry.tsx"],
    ["a .mjs specifier for a .mts file", "./retry.mjs", "src/retry.mts"],
    ["an exact JavaScript file", "./retry.js", "src/retry.js"],
    ["a file name with an extra dot", "./retry.service", "src/retry.service.ts"],
  ])("resolves %s", (_description, specifier, expected) => {
    expect(resolvePath("src/jobs.ts", specifier, ["src/jobs.ts", expected])).toBe(expected);
  });

  it("prefers the TypeScript source over compiled JavaScript next to it", () => {
    expect(resolvePath("src/jobs.ts", "./retry.js", ["src/retry.js", "src/retry.ts"])).toBe("src/retry.ts");
  });

  it.each([
    ["a package", "retry"],
    ["a path alias", "@/retry"],
    ["a missing file", "./gone"],
    ["a path outside the repository", "../../retry"],
  ])("leaves %s unresolved but keeps the binding", (_description, specifier) => {
    const imports = resolveImports(
      "src/jobs.ts",
      [{ localName: "again", importedName: "retry", specifier }],
      new Set(["src/retry.ts", "retry.ts"]),
    );

    expect([...imports]).toEqual([["again", { name: "retry", path: undefined }]]);
  });
});
