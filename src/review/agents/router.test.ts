import { describe, expect, it } from "vitest";
import type { DiffFile } from "../../core/types.js";
import { routeFilesToAgents } from "./router.js";

function makeFile(filePath: string, status: DiffFile["status"] = "modified", hasHunks = true): DiffFile {
  return {
    path: filePath,
    previousPath: null,
    status,
    hunks: hasHunks
      ? [
          {
            oldStart: 1,
            oldLines: 1,
            newStart: 1,
            newLines: 1,
            lines: [{ type: "add", content: "const x = 1;", oldLine: null, newLine: 1 }],
          },
        ]
      : [],
  };
}

describe("routeFilesToAgents", () => {
  it("routes frontend, backend, and security files by default path and extension rules", () => {
    const files = [
      makeFile("src/components/Button.tsx"),
      makeFile("src/styles/theme.css"),
      makeFile("src/api/users.ts"),
      makeFile("db/migrations/001.sql"),
      makeFile(".github/workflows/deploy.yml"),
    ];

    const routed = routeFilesToAgents(files);

    expect(routed.get("frontend")?.map((file) => file.path)).toEqual([
      "src/components/Button.tsx",
      "src/styles/theme.css",
    ]);
    expect(routed.get("backend")?.map((file) => file.path)).toEqual([
      "src/api/users.ts",
      "db/migrations/001.sql",
      ".github/workflows/deploy.yml",
    ]);
    expect(routed.get("security")?.map((file) => file.path)).toEqual([
      "src/components/Button.tsx",
      "src/api/users.ts",
      "db/migrations/001.sql",
      ".github/workflows/deploy.yml",
    ]);
  });

  it("skips deleted files, binary files, lockfiles, markdown docs, minified assets, and custom ignored globs", () => {
    const files = [
      makeFile("src/old.ts", "deleted", true),
      makeFile("assets/logo.png", "added", false),
      makeFile("pnpm-lock.yaml"),
      makeFile("README.md"),
      makeFile("dist/bundle.min.js"),
      makeFile("src/generated/client.ts"),
      makeFile("src/service.ts"),
    ];

    const routed = routeFilesToAgents(files, {
      ignore: ["**/generated/**"],
    });

    expect(routed.has("frontend")).toBe(false);
    expect(routed.get("backend")?.map((file) => file.path)).toEqual(["src/service.ts"]);
    expect(routed.get("security")?.map((file) => file.path)).toEqual(["src/service.ts"]);
  });

  it("supports custom per-agent glob overrides", () => {
    const files = [makeFile("web/app.ts"), makeFile("infra/main.tf")];

    const routed = routeFilesToAgents(files, {
      agents: {
        frontend: ["web/**"],
        backend: ["infra/**"],
        security: ["infra/**"],
      },
    });

    expect(routed.get("frontend")?.map((file) => file.path)).toEqual(["web/app.ts"]);
    expect(routed.get("backend")?.map((file) => file.path)).toEqual(["infra/main.tf"]);
    expect(routed.get("security")?.map((file) => file.path)).toEqual(["infra/main.tf"]);
  });

  it("excludes secret files (.env, .env.*, .pem, .key) while still allowing .env.example", () => {
    const files = [
      makeFile(".env"),
      makeFile("apps/api/.env.production"),
      makeFile("certs/server.pem"),
      makeFile("certs/private.key"),
      makeFile(".env.example"),
      makeFile("src/index.ts"),
    ];

    const routed = routeFilesToAgents(files);

    expect(routed.get("backend")?.map((file) => file.path)).toEqual([".env.example", "src/index.ts"]);
    expect(routed.get("security")?.map((file) => file.path)).toEqual(["src/index.ts"]);
  });

  it("omits agents that receive no matching files and handles dotfile paths", () => {
    const files = [makeFile("styles/reset.css")];
    const routed = routeFilesToAgents(files);

    expect([...routed.keys()]).toEqual(["frontend"]);
  });
});
