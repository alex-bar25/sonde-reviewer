import { constants } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import path from "node:path";
import picomatch from "picomatch";
import { isSecretFile } from "../secret-files.js";
import { resolveImports, type ResolvedImport } from "./imports.js";
import { grammarFor } from "./languages.js";
import { type FileSymbols, type SymbolExtractor } from "./symbols.js";

export interface SourceFile {
  readonly path: string;
  readonly source: string;
  readonly symbols: FileSymbols;
  readonly imports: ReadonlyMap<string, ResolvedImport>;
}

const MISSING_FILE_CODES: ReadonlySet<unknown> = new Set(["ENOENT", "ENOTDIR", "ELOOP"]);
const MAX_SOURCE_BYTES = 256 * 1024;
const PRIVATE_KEY_HEADER = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;
const TEST_FILE_PATTERNS = [
  "**/*.{test,spec}.*",
  "**/{test,tests,__tests__}/**",
  "spec/**",
  "**/spec/**/*.rb",
  "**/*.*{Test,Tests}/**",
  "**/{test_*,conftest}.py",
  "**/tests.{py,rs}",
  "**/*_test.{py,go,rb}",
  "**/*_spec.rb",
  "**/*{Test,Tests}.{java,php,cs}",
  "**/*IT.java",
];

export const isTestFile = picomatch(TEST_FILE_PATTERNS, { dot: true });

export function isContextCandidate(filePath: string): boolean {
  return grammarFor(filePath) !== undefined && !isSecretFile(filePath);
}

export function canBeShown(source: string): boolean {
  return source.length <= MAX_SOURCE_BYTES && !PRIVATE_KEY_HEADER.test(source);
}

async function openWithoutFollowingLinks(absolutePath: string): Promise<FileHandle | undefined> {
  try {
    return await open(absolutePath, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if (error instanceof Error && "code" in error && MISSING_FILE_CODES.has(error.code)) {
      return undefined;
    }
    throw error;
  }
}

export async function readContextFile(cwd: string, filePath: string): Promise<string | undefined> {
  const handle = await openWithoutFollowingLinks(path.join(cwd, filePath));
  if (handle === undefined) {
    return undefined;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > MAX_SOURCE_BYTES) {
      return undefined;
    }
    const source = await handle.readFile("utf8");
    return canBeShown(source) ? source : undefined;
  } finally {
    await handle.close();
  }
}

interface ParseOptions {
  readonly repoPaths: ReadonlySet<string>;
  readonly extract: SymbolExtractor;
}

export function parseSourceFile(filePath: string, source: string, options: ParseOptions): SourceFile | undefined {
  const symbols = options.extract(filePath, source);
  if (symbols === undefined) {
    return undefined;
  }
  return { path: filePath, source, symbols, imports: resolveImports(filePath, symbols.imports, options.repoPaths) };
}

interface LoadSourceFilesInput extends ParseOptions {
  readonly cwd: string;
  readonly paths: readonly string[];
  readonly mentioning: ReadonlySet<string>;
  readonly signal?: AbortSignal | undefined;
}

export async function loadSourceFiles(input: LoadSourceFilesInput): Promise<SourceFile[]> {
  const names = [...input.mentioning];
  const sourceFiles: SourceFile[] = [];
  for (const filePath of input.paths) {
    input.signal?.throwIfAborted();
    const source = await readContextFile(input.cwd, filePath);
    if (source === undefined || !names.some((name) => source.includes(name))) {
      continue;
    }
    const sourceFile = parseSourceFile(filePath, source, input);
    if (sourceFile !== undefined) {
      sourceFiles.push(sourceFile);
    }
  }
  return sourceFiles;
}
