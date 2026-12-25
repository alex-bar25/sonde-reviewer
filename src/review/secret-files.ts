import picomatch from "picomatch";

const DEFAULT_SECRET_PATTERNS = [
  "**/.env",
  "**/.env.*",
  "**/*.{pem,key,p12,pfx,jks,keystore,tfvars,tfstate}",
  "**/{.npmrc,.pypirc,.netrc,.htpasswd,.pgpass,.git-credentials,kubeconfig}",
  "**/id_{rsa,dsa,ecdsa,ed25519}*",
  "**/.ssh/{config,*_key}",
  "**/.aws/{config,credentials}",
  "**/.kube/config",
  "**/.docker/config.json",
  "**/{,*[-_.]}{secret,secrets,credential,credentials}{,[-_.]*}.{json,yml,yaml,toml,ini,xml,properties,conf,txt}",
];
const NEVER_SECRET_PATTERNS = ["**/.env.example", "**/.env.sample", ".github/workflows/*.{yml,yaml}"];
export const isSecretFile = picomatch(DEFAULT_SECRET_PATTERNS, {
  dot: true,
  nocase: true,
  ignore: NEVER_SECRET_PATTERNS,
});
