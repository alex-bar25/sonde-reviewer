import parseDiff from "parse-diff";
import type { DiffFile, DiffHunk, DiffLine } from "../core/types.js";

const PATH_ESCAPES = /((?:\\[0-3][0-7]{2})+)|\\([abtnvfr"\\])/g;
const ESCAPED_CHARACTERS: Readonly<Record<string, string>> = {
  a: "\x07",
  b: "\b",
  t: "\t",
  n: "\n",
  v: "\v",
  f: "\f",
  r: "\r",
};

function decodeGitPath(quotedPath: string): string {
  return quotedPath.replace(PATH_ESCAPES, (_match, octalBytes: string | undefined, character: string) => {
    if (octalBytes === undefined) {
      return ESCAPED_CHARACTERS[character] ?? character;
    }
    const bytes = octalBytes.split("\\").slice(1);
    return Buffer.from(bytes.map((byte) => Number.parseInt(byte, 8))).toString("utf8");
  });
}

function resolveStatus(file: parseDiff.File): DiffFile["status"] {
  if (file.deleted === true || file.to === "/dev/null") {
    return "deleted";
  }
  if (file.new === true || file.from === "/dev/null") {
    return "added";
  }
  if (file.from !== undefined && file.to !== undefined && file.from !== file.to) {
    return "renamed";
  }
  return "modified";
}

function resolvePath(file: parseDiff.File, status: DiffFile["status"]): string {
  if (status === "deleted") {
    return file.from ?? "";
  }
  return file.to ?? file.from ?? "";
}

function stripDiffPrefix(content: string): string {
  const first = content[0];
  if (first === "+" || first === "-" || first === " ") {
    return content.slice(1);
  }
  return content;
}

function mapChange(change: parseDiff.Change): DiffLine | null {
  if (change.content.startsWith("\\ No newline")) {
    return null;
  }
  if (change.type === "add") {
    return {
      type: "add",
      content: stripDiffPrefix(change.content),
      oldLine: null,
      newLine: change.ln,
    };
  }
  if (change.type === "del") {
    return {
      type: "del",
      content: stripDiffPrefix(change.content),
      oldLine: change.ln,
      newLine: null,
    };
  }
  return {
    type: "context",
    content: stripDiffPrefix(change.content),
    oldLine: change.ln1,
    newLine: change.ln2,
  };
}

function mapHunk(chunk: parseDiff.Chunk): DiffHunk {
  const lines: DiffLine[] = [];
  for (const change of chunk.changes) {
    const mapped = mapChange(change);
    if (mapped !== null) {
      lines.push(mapped);
    }
  }
  return {
    oldStart: chunk.oldStart,
    oldLines: chunk.oldLines,
    newStart: chunk.newStart,
    newLines: chunk.newLines,
    lines,
  };
}

export function parsePullRequestDiff(rawDiff: string): DiffFile[] {
  const parsed = parseDiff(rawDiff);
  const files: DiffFile[] = [];

  for (const file of parsed) {
    const status = resolveStatus(file);
    const path = decodeGitPath(resolvePath(file, status));
    if (path.length === 0) {
      continue;
    }

    files.push({
      path,
      previousPath: status === "renamed" && file.from !== undefined ? decodeGitPath(file.from) : null,
      status,
      hunks: file.chunks.map(mapHunk),
    });
  }

  return files;
}
