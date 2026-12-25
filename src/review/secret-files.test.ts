import { describe, expect, it } from "vitest";
import { comesFromSecretFile, isSecretFile } from "./secret-files.js";

describe("isSecretFile", () => {
  it.each([
    ".env",
    "apps/web/.env.production",
    "deploy/prod.env",
    "deploy/prod.env.local",
    ".envrc",
    "infra/terraform.tfstate.backup",
    "infra/prod.tfvars.json",
    "certs/Server.PEM",
    "keys/AuthKey_ABC.p8",
    "infra/prod.tfvars",
    ".npmrc",
    "deploy/.kube/config",
    "keys/id_ed25519",
    "config/client_secret.json",
    "k8s/db-credentials.yaml",
    "config/secrets.production.yml",
    ".github/deploy.pem",
    ".ssh/deploy_key",
    ".aws/sso/cache/token.json",
  ])("treats %s as a secret file", (filePath) => {
    expect(isSecretFile(filePath)).toBe(true);
  });

  it.each([
    ".env.example",
    "src/secret-files.ts",
    "src/credentials.py",
    "config/labels.json",
    "docs/keys.md",
    ".github/workflows/secrets.yml",
    ".docker/entrypoint.sh",
    "src/secretary.json",
    ".kube/deploy.ts",
  ])("still allows %s", (filePath) => {
    expect(isSecretFile(filePath)).toBe(false);
  });
});

describe("comesFromSecretFile", () => {
  it("covers a secret file that the PR renames to a harmless name", () => {
    const renamed = { path: "config.txt", previousPath: ".env", status: "renamed", hunks: [] } as const;

    expect(comesFromSecretFile(renamed)).toBe(true);
    expect(comesFromSecretFile({ ...renamed, previousPath: "old.txt" })).toBe(false);
  });
});
