import picomatch from "picomatch";

const DEFAULT_SECRET_PATTERNS = ["**/.env", "**/.env.*", "**/*.pem", "**/*.key"];
const ALLOWED_ENV_TEMPLATES = ["**/.env.example", "**/.env.sample"];
export const isSecretFile = picomatch(DEFAULT_SECRET_PATTERNS, { dot: true, ignore: ALLOWED_ENV_TEMPLATES });
