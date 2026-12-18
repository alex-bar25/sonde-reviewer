import { chmod, copyFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { build } from "esbuild";

const require = createRequire(import.meta.url);

const WASM_FILES = [
  "web-tree-sitter/web-tree-sitter.wasm",
  "@vscode/tree-sitter-wasm/wasm/tree-sitter-typescript.wasm",
  "@vscode/tree-sitter-wasm/wasm/tree-sitter-tsx.wasm",
  "@vscode/tree-sitter-wasm/wasm/tree-sitter-javascript.wasm",
];

const esmRequireBanner =
  'import { createRequire as __sondeCreateRequire } from "node:module"; const require = __sondeCreateRequire(import.meta.url);';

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
    banner: { js: `#!/usr/bin/env node\n${esmRequireBanner}` },
  }),
  build({
    ...shared,
    entryPoints: ["src/action/index.ts"],
    outfile: "dist/action.js",
    banner: { js: esmRequireBanner },
  }),
  build({
    ...shared,
    entryPoints: ["src/app/index.ts"],
    outfile: "dist/app.js",
    banner: { js: esmRequireBanner },
  }),
  build({
    ...shared,
    entryPoints: ["src/plugin.ts"],
    outfile: "dist/plugin.js",
  }),
]);

await chmod("dist/cli.js", 0o755);

await mkdir("dist/wasm", { recursive: true });
await Promise.all(
  WASM_FILES.map((specifier) => copyFile(require.resolve(specifier), path.join("dist/wasm", path.basename(specifier)))),
);
