import { createHash } from "node:crypto";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { execa } from "execa";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installGitleaks } from "../../src/action/gitleaks.js";

const PLATFORM = `${process.platform}-${process.arch}`;
const ARCHIVE_NAME = "gitleaks.tar.gz";

let workDir: string;
let archive: Buffer;
let server: Server;
let downloadUrl: string;
let requestedPaths: (string | undefined)[];

async function buildArchive(directory: string): Promise<Buffer> {
  await writeFile(path.join(directory, "gitleaks"), "#!/bin/sh\necho fake-gitleaks\n");
  await chmod(path.join(directory, "gitleaks"), 0o755);
  await execa("tar", ["-czf", ARCHIVE_NAME, "gitleaks"], { cwd: directory });
  return readFile(path.join(directory, ARCHIVE_NAME));
}

function releaseWith(sha256: string, name = ARCHIVE_NAME) {
  return { version: "9.9.9", downloadUrl, archives: { [PLATFORM]: { name, sha256 } } };
}

beforeEach(async () => {
  workDir = await mkdtemp(path.join(tmpdir(), "sonde-gitleaks-"));
  vi.stubEnv("RUNNER_TEMP", path.join(workDir, "temp"));
  vi.stubEnv("RUNNER_TOOL_CACHE", path.join(workDir, "cache"));
  archive = await buildArchive(workDir);
  requestedPaths = [];
  server = createServer((request, response) => {
    requestedPaths.push(request.url);
    const found = request.url === `/${ARCHIVE_NAME}`;
    response.writeHead(found ? 200 : 404);
    response.end(found ? archive : undefined);
  });
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Fake release server did not bind to a TCP port");
  }
  downloadUrl = `http://127.0.0.1:${String(address.port)}`;
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await new Promise<void>((resolveClose) =>
    server.close(() => {
      resolveClose();
    }),
  );
  await rm(workDir, { recursive: true, force: true });
});

describe("installGitleaks", () => {
  it("downloads a verified binary once and reuses the cached copy", async () => {
    const release = releaseWith(createHash("sha256").update(archive).digest("hex"));

    const first = await installGitleaks(release);
    const second = await installGitleaks(release);

    expect(second).toEqual(first);
    expect(requestedPaths).toEqual([`/${ARCHIVE_NAME}`]);
    const run = await execa(first.binary ?? "missing", []);
    expect(run.stdout).toBe("fake-gitleaks");
  });

  it("rejects a download whose checksum does not match", async () => {
    const outcome = await installGitleaks(releaseWith("0".repeat(64)));

    expect(outcome).toEqual({ note: `Could not install gitleaks: checksum mismatch for ${ARCHIVE_NAME}` });
  });

  it("returns a note when the download fails", async () => {
    const outcome = await installGitleaks(releaseWith("0".repeat(64), "missing.tar.gz"));

    expect(outcome).toEqual({ note: "Could not install gitleaks: Unexpected HTTP response: 404" });
  });

  it("returns a note on platforms without a pinned release", async () => {
    const outcome = await installGitleaks({ version: "9.9.9", downloadUrl, archives: {} });

    expect(outcome).toEqual({ note: `No pinned gitleaks release for ${PLATFORM}` });
  });
});
