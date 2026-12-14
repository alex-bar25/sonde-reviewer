import { chmod } from "node:fs/promises";
import { build } from "esbuild";

const shared = {
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
  sourcemap: true,
};

await Promise.all([
  build({
    ...shared,
    entryPoints: ["src/cli/index.ts"],
    outfile: "dist/cli.js",
    banner: { js: "#!/usr/bin/env node" },
  }),
  build({
    ...shared,
    entryPoints: ["src/action/index.ts"],
    outfile: "dist/action.js",
  }),
  build({
    ...shared,
    entryPoints: ["src/app/index.ts"],
    outfile: "dist/app.js",
  }),
  build({
    ...shared,
    entryPoints: ["src/plugin.ts"],
    outfile: "dist/plugin.js",
  }),
]);

await chmod("dist/cli.js", 0o755);
