import { describe, expect, it } from "vitest";
import { isSecretFile } from "./secret-files.js";

describe("isSecretFile", () => {
  it.each([
    ".env",
    "apps/web/.env.production",
    "certs/Server.PEM",
    "infra/prod.tfvars",
    ".npmrc",
    "deploy/.kube/config",
    "keys/id_ed25519",
    "config/client_secret.json",
    "k8s/db-credentials.yaml",
    "config/secrets.production.yml",
    ".github/deploy.pem",
    ".ssh/deploy_key",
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
