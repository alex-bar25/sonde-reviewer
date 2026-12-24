import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { DiffFile, ReviewInput } from "../../core/types.js";
import { isSafeRepoRelativePath } from "./exec.js";

export interface GitleaksRules {
  readonly config?: string | undefined;
  readonly ignore?: string | undefined;
}

export interface ScanWorkspace {
  readonly root: string;
  readonly contentDir: string;
  readonly rulesDir: string;
  readonly configPath: string;
}

const DEFAULT_CONFIG = "[extend]\nuseDefault = true\n";
const IGNORE_FILE = ".gitleaksignore";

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

function canKeepPath(file: DiffFile): boolean {
  return isSafeRepoRelativePath(file.path) && path.posix.normalize(file.path) !== IGNORE_FILE;
}

function textsWithoutPath(review: ReviewInput, files: readonly DiffFile[]): string[] {
  return [
    review.title,
    review.description,
    ...files.map(removedText),
    ...files.filter((file) => !canKeepPath(file)).map(newSideText),
    ...(review.conventions ?? []).map((convention) => convention.content),
    ...(review.reviewExamples ?? []).flatMap((example) => [example.diffHunk, example.comment]),
    ...(review.codebaseContext ?? []).map((snippet) => snippet.content),
  ].filter((text) => text.length > 0);
}

async function writeRules(rulesDir: string, configPath: string, rules: GitleaksRules): Promise<void> {
  await mkdir(rulesDir);
  await writeFile(configPath, rules.config ?? DEFAULT_CONFIG);
  if (rules.ignore !== undefined) {
    await writeFile(path.join(rulesDir, IGNORE_FILE), rules.ignore);
  }
}

async function writeContent(contentDir: string, review: ReviewInput): Promise<void> {
  const files = review.files.filter((file) => file.status !== "deleted");
  await mkdir(contentDir);
  for (const file of files.filter(canKeepPath)) {
    const target = path.join(contentDir, file.path);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, newSideText(file), { flag: "wx" });
  }
  const unnamedDir = await mkdtemp(path.join(contentDir, "sonde-"));
  for (const [index, text] of textsWithoutPath(review, files).entries()) {
    await writeFile(path.join(unnamedDir, `${String(index)}.txt`), text);
  }
}

export async function createScanWorkspace(review: ReviewInput, rules: GitleaksRules): Promise<ScanWorkspace> {
  const root = await mkdtemp(path.join(tmpdir(), "sonde-scan-"));
  const rulesDir = path.join(root, "rules");
  const workspace = {
    root,
    contentDir: path.join(root, "content"),
    rulesDir,
    configPath: path.join(rulesDir, "gitleaks.toml"),
  };
  try {
    await writeRules(rulesDir, workspace.configPath, rules);
    await writeContent(workspace.contentDir, review);
    return workspace;
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}
