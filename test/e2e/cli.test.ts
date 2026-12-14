import { access } from "node:fs/promises";
import { resolve } from "node:path";
import { execa } from "execa";
import { beforeAll, describe, expect, it } from "vitest";

const ROOT_DIR = process.cwd();
const CLI_PATH = resolve(ROOT_DIR, "dist/cli.js");
const ACTION_PATH = resolve(ROOT_DIR, "dist/action.js");
const APP_PATH = resolve(ROOT_DIR, "dist/app.js");

async function ensureBuiltBundles(): Promise<void> {
  try {
    await Promise.all([access(CLI_PATH), access(ACTION_PATH), access(APP_PATH)]);
  } catch {
    await execa(process.execPath, [resolve(ROOT_DIR, "scripts/build.mjs")], { cwd: ROOT_DIR });
  }
}

describe("built bundle e2e", () => {
  beforeAll(async () => {
    await ensureBuiltBundles();
  });

  it("runs the built CLI executable cleanly", async () => {
    const result = await execa(CLI_PATH, [], { cwd: ROOT_DIR });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("sonde");
  });

  it("loads the bundled GitHub Action ESM module without running on import", async () => {
    const result = await execa(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { runAction } from ${JSON.stringify(ACTION_PATH)}; process.stdout.write(typeof runAction);`,
      ],
      { cwd: ROOT_DIR },
    );
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("function");
  });

  it("runs the built app entry point cleanly", async () => {
    const result = await execa(process.execPath, [APP_PATH], { cwd: ROOT_DIR });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("sonde-app");
  });
});
