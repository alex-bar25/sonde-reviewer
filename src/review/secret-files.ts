import picomatch from "picomatch";

const DEFAULT_SECRET_PATTERNS = [
  "**/.env",
  "**/.env.*",
  "**/*.{pem,key,p12,pfx,jks,keystore,tfvars,tfstate}",
  "**/{.npmrc,.pypirc,.netrc,.htpasswd,.pgpass,.git-credentials,kubeconfig}",
  "**/id_{rsa,dsa,ecdsa,ed25519}",
  "**/{.aws,.kube,.docker,.ssh}/**",
  "**/*{secret,credential}*.{json,yml,yaml,toml,ini,xml,properties,conf,txt}",
];
const ALLOWED_ENV_TEMPLATES = ["**/.env.example", "**/.env.sample"];
export const isSecretFile = picomatch(DEFAULT_SECRET_PATTERNS, {
  dot: true,
  nocase: true,
  ignore: ALLOWED_ENV_TEMPLATES,
});
