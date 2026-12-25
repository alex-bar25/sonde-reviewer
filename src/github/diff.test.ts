import { describe, expect, it } from "vitest";
import { parsePullRequestDiff } from "./diff.js";

const SAMPLE_DIFF = `diff --git a/src/math.ts b/src/math.ts
index 1111111..2222222 100644
--- a/src/math.ts
+++ b/src/math.ts
@@ -1,3 +1,4 @@
 export function add(a: number, b: number): number {
-  return a - b;
+  return a + b;
+  // trailing
 }
diff --git a/src/new.ts b/src/new.ts
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/src/new.ts
@@ -0,0 +1,2 @@
+export const ok = true;
+export const count = 1;
diff --git a/src/old.ts b/src/old.ts
deleted file mode 100644
index 4444444..0000000
--- a/src/old.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-export const legacy = true;
-export const unused = 0;
diff --git a/src/a.ts b/src/b.ts
similarity index 90%
rename from src/a.ts
rename to src/b.ts
index 5555555..6666666 100644
--- a/src/a.ts
+++ b/src/b.ts
@@ -1,1 +1,1 @@
-export const x = 1;
+export const x = 2;
diff --git a/logo.png b/logo.png
new file mode 100644
index 0000000..7777777
Binary files /dev/null and b/logo.png differ
`;

describe("parsePullRequestDiff", () => {
  it("returns an empty array for an empty diff", () => {
    expect(parsePullRequestDiff("")).toEqual([]);
    expect(parsePullRequestDiff("   \n")).toEqual([]);
  });

  it("parses modified, added, deleted, renamed, and binary files with line numbers", () => {
    const files = parsePullRequestDiff(SAMPLE_DIFF);

    expect(files).toHaveLength(5);

    const modified = files[0];
    expect(modified?.path).toBe("src/math.ts");
    expect(modified?.status).toBe("modified");
    expect(modified?.previousPath).toBeNull();
    expect(modified?.hunks).toHaveLength(1);
    expect(modified?.hunks[0]?.lines).toEqual([
      {
        type: "context",
        content: "export function add(a: number, b: number): number {",
        oldLine: 1,
        newLine: 1,
      },
      {
        type: "del",
        content: "  return a - b;",
        oldLine: 2,
        newLine: null,
      },
      {
        type: "add",
        content: "  return a + b;",
        oldLine: null,
        newLine: 2,
      },
      {
        type: "add",
        content: "  // trailing",
        oldLine: null,
        newLine: 3,
      },
      {
        type: "context",
        content: "}",
        oldLine: 3,
        newLine: 4,
      },
    ]);

    expect(files[1]?.path).toBe("src/new.ts");
    expect(files[1]?.status).toBe("added");
    expect(files[1]?.hunks[0]?.lines).toHaveLength(2);

    expect(files[2]?.path).toBe("src/old.ts");
    expect(files[2]?.status).toBe("deleted");

    expect(files[3]?.path).toBe("src/b.ts");
    expect(files[3]?.previousPath).toBe("src/a.ts");
    expect(files[3]?.status).toBe("renamed");

    expect(files[4]?.path).toBe("logo.png");
    expect(files[4]?.hunks).toEqual([]);
  });

  it("ignores git no-newline-at-eof markers without shifting line numbers", () => {
    const noEofDiff = `diff --git a/file.ts b/file.ts
index 1111111..2222222 100644
--- a/file.ts
+++ b/file.ts
@@ -1,1 +1,2 @@
-const a = 1;
\\ No newline at end of file
+const a = 2;
+const b = 3;
\\ No newline at end of file
`;

    const files = parsePullRequestDiff(noEofDiff);
    const lines = files[0]?.hunks[0]?.lines ?? [];

    expect(lines).toEqual([
      { type: "del", content: "const a = 1;", oldLine: 1, newLine: null },
      { type: "add", content: "const a = 2;", oldLine: null, newLine: 1 },
      { type: "add", content: "const b = 3;", oldLine: null, newLine: 2 },
    ]);
  });

  it("decodes paths that Git quotes", () => {
    const quoted = (name: string) => `diff --git "a/${name}" "b/${name}"
--- "a/${name}"
+++ "b/${name}"
@@ -1 +1 @@
-a
+b
`;
    const renamed = `diff --git "a/alt \\303\\251.ts" "b/neu \\303\\251.ts"
similarity index 100%
rename from "alt \\303\\251.ts"
rename to "neu \\303\\251.ts"
`;
    const names = [String.raw`gr\303\266\303\237e.ts`, String.raw`a\"b.ts`, String.raw`c\\303.ts`, String.raw`t\tb.ts`];
    const files = parsePullRequestDiff([...names.map(quoted), renamed].join(""));

    expect(files.map((file) => file.path)).toEqual(["größe.ts", 'a"b.ts', String.raw`c\303.ts`, "t\tb.ts", "neu é.ts"]);
    expect(files.at(-1)?.previousPath).toBe("alt é.ts");
  });
});
