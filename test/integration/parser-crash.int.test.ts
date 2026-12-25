import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execa } from "execa";
import { afterEach, beforeEach, expect, it } from "vitest";
import { parsePullRequestDiff } from "../../src/github/diff.js";
import { collectCodebaseContext } from "../../src/review/context/collect.js";

let repoDir: string;

beforeEach(async () => {
  repoDir = await mkdtemp(path.join(tmpdir(), "sonde-crash-"));
  await execa("git", ["init", "--quiet"], { cwd: repoDir });
});

afterEach(async () => {
  await rm(repoDir, { recursive: true, force: true });
});

it("collects no context, with a note, when a changed file crashes the parser", async () => {
  const hostile = "%w(".repeat(2800);
  await writeFile(path.join(repoDir, "Crash.cs"), hostile);
  const diff = `diff --git a/Crash.cs b/Crash.cs
new file mode 100644
--- /dev/null
+++ b/Crash.cs
@@ -0,0 +1 @@
+${hostile}
`;

  const outcome = await collectCodebaseContext({ cwd: repoDir, files: parsePullRequestDiff(diff) });

  expect(outcome.snippets).toEqual([]);
  expect(outcome.notes[0]).toBe("The code parser crashed on Crash.cs, so codebase context is incomplete.");
});
