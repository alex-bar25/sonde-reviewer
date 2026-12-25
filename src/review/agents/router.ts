import picomatch from "picomatch";
import type { DiffFile } from "../../core/types.js";
import { comesFromSecretFile } from "../secret-files.js";

const AGENT_ROLES = ["frontend", "backend", "security"] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];
export type AgentPrompts = Readonly<Record<AgentRole, string>>;

export interface RoutingRules {
  readonly ignore?: readonly string[];
  readonly agents?: Readonly<Partial<Record<AgentRole, readonly string[]>>>;
}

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

const MATCH_OPTIONS = { dot: true };

function buildRoleMatchers(rules?: RoutingRules): Readonly<Record<AgentRole, (filePath: string) => boolean>> {
  const customFrontend = rules?.agents?.frontend;
  const customBackend = rules?.agents?.backend;
  const customSecurity = rules?.agents?.security;

  const isFrontend = picomatch([...(customFrontend ?? DEFAULT_FRONTEND_PATTERNS)], MATCH_OPTIONS);
  const isBackend =
    customBackend !== undefined
      ? picomatch([...customBackend], MATCH_OPTIONS)
      : (filePath: string) => !isFrontend(filePath);
  const isSecurity = picomatch([...(customSecurity ?? DEFAULT_SECURITY_PATTERNS)], MATCH_OPTIONS);

  return {
    frontend: isFrontend,
    backend: isBackend,
    security: isSecurity,
  };
}

export function selectReviewableFiles(files: readonly DiffFile[], rules?: RoutingRules): DiffFile[] {
  const isIgnored = picomatch([...DEFAULT_IGNORE_PATTERNS, ...(rules?.ignore ?? [])], MATCH_OPTIONS);
  return files.filter(
    (file) => file.status !== "deleted" && file.hunks.length > 0 && !comesFromSecretFile(file) && !isIgnored(file.path),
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
