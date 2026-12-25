import picomatch from "picomatch";
import type { DiffFile } from "../core/types.js";

const DEFAULT_SECRET_PATTERNS = [
  "**/{.env,.envrc,*.env}",
  "**/{.env,*.env}.*",
  "**/*.{pem,key,p8,p12,pfx,jks,keystore}",
  "**/*.{tfvars,tfstate}{,.*}",
  "**/{.npmrc,.pypirc,.netrc,.htpasswd,.pgpass,.git-credentials,kubeconfig}",
  "**/id_{rsa,dsa,ecdsa,ed25519}*",
  "**/{.ssh,.aws,.kube}/**",
  "**/.docker/config.json",
  "**/{,*[-_.]}{secret,secrets,credential,credentials}{,[-_.]*}.{json,yml,yaml,toml,ini,xml,properties,conf,txt}",
];
const NEVER_SECRET_PATTERNS = [
  "**/.env.{example,sample}",
  ".github/workflows/*.{yml,yaml}",
  "**/{.ssh,.aws,.kube}/**/*.{ts,js,mjs,py,rb,go,sh}",
];
export const isSecretFile = picomatch(DEFAULT_SECRET_PATTERNS, {
  dot: true,
  nocase: true,
  ignore: NEVER_SECRET_PATTERNS,
});

export function comesFromSecretFile(file: DiffFile): boolean {
  return isSecretFile(file.path) || (file.previousPath !== null && isSecretFile(file.previousPath));
}
