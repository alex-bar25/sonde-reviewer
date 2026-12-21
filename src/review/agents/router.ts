import picomatch from "picomatch";
import type { DiffFile } from "../../core/types.js";

const AGENT_ROLES = ["frontend", "backend", "security"] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];
export type AgentPrompts = Readonly<Record<AgentRole, string>>;

export interface RoutingRules {
  readonly ignore?: readonly string[];
  readonly agents?: Readonly<Partial<Record<AgentRole, readonly string[]>>>;
}

const DEFAULT_SECRET_PATTERNS = ["**/.env", "**/.env.*", "**/*.pem", "**/*.key"];
const ALLOWED_ENV_TEMPLATES = ["**/.env.example", "**/.env.sample"];
export const isSecretFile = picomatch(DEFAULT_SECRET_PATTERNS, { dot: true, ignore: ALLOWED_ENV_TEMPLATES });

const DEFAULT_IGNORE_PATTERNS = [
  "**/pnpm-lock.yaml",
  "**/package-lock.json",
  "**/yarn.lock",
  "**/*.min.{js,css}",
  "**/*.map",
  "**/*.{md,txt,svg}",
];

const DEFAULT_FRONTEND_PATTERNS = [
  "**/*.{tsx,jsx,vue,svelte,css,scss,sass,less,html}",
  "**/components/**",
  "**/pages/**",
  "**/ui/**",
  "**/client/**",
  "**/frontend/**",
];

const DEFAULT_SECURITY_PATTERNS = [
  "**/*.{ts,tsx,js,jsx,mjs,cjs,py,go,rs,java,kt,rb,php,cs,sql,sh,bash,yml,yaml,toml}",
  "**/Dockerfile*",
  "**/*.dockerfile",
];

function compileMatcher(patterns: readonly string[]): (filePath: string) => boolean {
  if (patterns.length === 0) {
    return () => false;
  }
  return picomatch([...patterns], { dot: true });
}

function buildRoleMatchers(rules?: RoutingRules): Readonly<Record<AgentRole, (filePath: string) => boolean>> {
  const customFrontend = rules?.agents?.frontend;
  const customBackend = rules?.agents?.backend;
  const customSecurity = rules?.agents?.security;

  const isFrontend = compileMatcher(customFrontend ?? DEFAULT_FRONTEND_PATTERNS);
  const isBackend =
    customBackend !== undefined ? compileMatcher(customBackend) : (filePath: string) => !isFrontend(filePath);
  const isSecurity = compileMatcher(customSecurity ?? DEFAULT_SECURITY_PATTERNS);

  return {
    frontend: isFrontend,
    backend: isBackend,
    security: isSecurity,
  };
}

export function selectReviewableFiles(files: readonly DiffFile[], rules?: RoutingRules): DiffFile[] {
  const ignorePatterns = [...DEFAULT_IGNORE_PATTERNS, ...(rules?.ignore ?? [])];
  const isIgnored = compileMatcher(ignorePatterns);
  return files.filter(
    (file) => file.status !== "deleted" && file.hunks.length > 0 && !isSecretFile(file.path) && !isIgnored(file.path),
  );
}

export function routeFilesToAgents(files: readonly DiffFile[], rules?: RoutingRules): Map<AgentRole, DiffFile[]> {
  const reviewableFiles = selectReviewableFiles(files, rules);
  const matchers = buildRoleMatchers(rules);
  const routed = new Map<AgentRole, DiffFile[]>();

  for (const role of AGENT_ROLES) {
    const matched = reviewableFiles.filter((file) => matchers[role](file.path));
    if (matched.length > 0) {
      routed.set(role, matched);
    }
  }

  return routed;
}
