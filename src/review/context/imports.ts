import path from "node:path";
import type { ImportBinding } from "./symbols.js";

export interface ResolvedImport {
  readonly name: string;
  readonly path: string | undefined;
}

const SOURCE_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];

const TYPESCRIPT_EXTENSIONS: ReadonlyMap<string, readonly string[]> = new Map([
  [".js", [".ts", ".tsx"]],
  [".jsx", [".tsx"]],
  [".mjs", [".mts"]],
  [".cjs", [".cts"]],
]);

function resolveSpecifier(importer: string, specifier: string, repoPaths: ReadonlySet<string>): string | undefined {
  if (!/^\.\.?(\/|$)/.test(specifier)) {
    return undefined;
  }
  const target = path.posix.join(path.posix.dirname(importer), specifier);
  const { dir, name, ext } = path.posix.parse(target);
  const typescriptExtensions = TYPESCRIPT_EXTENSIONS.get(ext) ?? [];
  const possiblePaths = [
    ...typescriptExtensions.map((extension) => path.posix.join(dir, `${name}${extension}`)),
    target,
    ...SOURCE_EXTENSIONS.map((extension) => `${target}${extension}`),
    ...SOURCE_EXTENSIONS.map((extension) => path.posix.join(target, `index${extension}`)),
  ];
  return possiblePaths.find((possiblePath) => repoPaths.has(possiblePath));
}

export function resolveImports(
  importer: string,
  bindings: readonly ImportBinding[],
  repoPaths: ReadonlySet<string>,
): Map<string, ResolvedImport> {
  return new Map(
    bindings.map(({ localName, importedName, specifier }) => [
      localName,
      { name: importedName, path: resolveSpecifier(importer, specifier, repoPaths) },
    ]),
  );
}
