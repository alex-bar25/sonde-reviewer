import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse as parseToml } from "smol-toml";
import type { DiffFile, ReviewInput } from "../../core/types.js";
import { isSafeRepoRelativePath } from "./exec.js";

export interface GitleaksRules {
  readonly config?: string | undefined;
  readonly ignore?: string | undefined;
}

export interface ScanWorkspace {
  readonly root: string;
  readonly contentDir: string;
  readonly configPath: string;
  readonly originalPaths: ReadonlyMap<string, string>;
}

const FILE_TYPE_GUARD = "\n".repeat(8192);
const DEFAULT_CONFIG = "[extend]\nuseDefault = true\n";

function newSideText(file: DiffFile): string {
  const lines: string[] = [];
  for (const { newLine, content } of file.hunks.flatMap((hunk) => hunk.lines)) {
    if (newLine !== null) {
      lines[newLine - 1] = content;
    }
  }
  return Array.from(lines, (line: string | undefined) => line ?? "").join("\n");
}

function removedText(file: DiffFile): string {
  return file.hunks
    .flatMap((hunk) => hunk.lines)
    .filter((line) => line.type === "del")
    .map((line) => line.content)
    .join("\n");
}

function loadsAnotherFile(config: string): boolean {
  return Object.entries(parseToml(config)).some(
    ([key, value]) =>
      key.toLowerCase() === "extend" && Object.keys(value).some((option) => option.toLowerCase() === "path"),
  );
}

function writeScanFile(target: string, text: string): Promise<void> {
  return writeFile(target, `${text}\n`, { flag: "wx" });
}

async function tryWriteAtPath(contentDir: string, file: DiffFile): Promise<boolean> {
  if (!isSafeRepoRelativePath(file.path)) {
    return false;
  }
  const target = path.join(contentDir, file.path);
  try {
    await mkdir(path.dirname(target), { recursive: true });
    await writeScanFile(target, newSideText(file));
    return true;
  } catch {
    return false;
  }
}

function textsWithoutPath(review: ReviewInput, files: readonly DiffFile[]): string[] {
  return [
    review.title,
    review.description,
    ...files.map(newSideText),
    ...files.map(removedText),
    ...(review.conventions ?? []).map((convention) => convention.content),
    ...(review.reviewExamples ?? []).flatMap((example) => [example.diffHunk, example.comment]),
    ...(review.codebaseContext ?? []).map((snippet) => snippet.content),
  ].filter((text) => text.length > 0);
}

async function writeContent(contentDir: string, review: ReviewInput): Promise<Map<string, string>> {
  const files = review.files.filter((file) => file.status !== "deleted");
  const unplaced: DiffFile[] = [];
  for (const file of files) {
    if (!(await tryWriteAtPath(contentDir, file))) {
      unplaced.push(file);
    }
  }

  const unnamedDir = await mkdtemp(path.join(contentDir, "sonde-"));
  const originalPaths = new Map<string, string>();
  for (const [index, file] of unplaced.entries()) {
    const name = `file-${String(index)}.txt`;
    await writeScanFile(path.join(unnamedDir, name), newSideText(file));
    originalPaths.set(`${path.basename(unnamedDir)}/${name}`, file.path);
  }
  for (const [index, text] of textsWithoutPath(review, files).entries()) {
    await writeScanFile(path.join(unnamedDir, `text-${String(index)}.txt`), `${FILE_TYPE_GUARD}${text}`);
  }
  return originalPaths;
}

export async function createScanWorkspace(review: ReviewInput, rules: GitleaksRules): Promise<ScanWorkspace> {
  const config = rules.config ?? DEFAULT_CONFIG;
  if (loadsAnotherFile(config)) {
    throw new Error("[extend] path is not supported in .gitleaks.toml");
  }

  const root = await mkdtemp(path.join(tmpdir(), "sonde-scan-"));
  const contentDir = path.join(root, "content");
  const configPath = path.join(root, "gitleaks.toml");
  try {
    await writeFile(configPath, config);
    await mkdir(contentDir);
    await writeFile(path.join(contentDir, ".gitleaksignore"), rules.ignore ?? "");
    const originalPaths = await writeContent(contentDir, review);
    return { root, contentDir, configPath, originalPaths };
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}
