import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import * as toolCache from "@actions/tool-cache";
import { errorMessage } from "../core/errors.js";

interface GitleaksArchive {
  readonly name: string;
  readonly sha256: string;
}

interface GitleaksRelease {
  readonly version: string;
  readonly downloadUrl: string;
  readonly archives: Readonly<Record<string, GitleaksArchive>>;
}

interface GitleaksInstallOutcome {
  readonly binary?: string;
  readonly note?: string;
}

const PINNED_RELEASE: GitleaksRelease = {
  version: "8.30.1",
  downloadUrl: "https://github.com/gitleaks/gitleaks/releases/download/v8.30.1",
  archives: {
    "linux-x64": {
      name: "gitleaks_8.30.1_linux_x64.tar.gz",
      sha256: "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb",
    },
    "linux-arm64": {
      name: "gitleaks_8.30.1_linux_arm64.tar.gz",
      sha256: "e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080",
    },
    "darwin-x64": {
      name: "gitleaks_8.30.1_darwin_x64.tar.gz",
      sha256: "dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709",
    },
    "darwin-arm64": {
      name: "gitleaks_8.30.1_darwin_arm64.tar.gz",
      sha256: "b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5",
    },
  },
};

async function downloadVerified(release: GitleaksRelease, archive: GitleaksArchive): Promise<string> {
  const archivePath = await toolCache.downloadTool(`${release.downloadUrl}/${archive.name}`);
  const sha256 = createHash("sha256")
    .update(await readFile(archivePath))
    .digest("hex");
  if (sha256 !== archive.sha256) {
    throw new Error(`checksum mismatch for ${archive.name}`);
  }
  const extracted = await toolCache.extractTar(archivePath);
  return toolCache.cacheDir(extracted, "gitleaks", release.version);
}

export async function installGitleaks(release: GitleaksRelease = PINNED_RELEASE): Promise<GitleaksInstallOutcome> {
  const platform = `${process.platform}-${process.arch}`;
  const archive = release.archives[platform];
  if (archive === undefined) {
    return { note: `No pinned gitleaks release for ${platform}` };
  }

  try {
    const cached = toolCache.find("gitleaks", release.version);
    const directory = cached.length > 0 ? cached : await downloadVerified(release, archive);
    return { binary: path.join(directory, "gitleaks") };
  } catch (error) {
    return { note: `Could not install gitleaks: ${errorMessage(error)}` };
  }
}
