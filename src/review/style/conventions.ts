import { decode } from "gpt-tokenizer";
import type { RepoConvention } from "../../core/types.js";
import { encodeText } from "../tokens.js";

const LINT_AND_FORMAT_CONFIG_FILES = [
  "eslint.config.js",
  "eslint.config.mjs",
  "eslint.config.cjs",
  "eslint.config.ts",
  ".eslintrc.json",
  ".eslintrc.js",
  ".eslintrc.cjs",
  ".eslintrc.yml",
  ".eslintrc.yaml",
  ".eslintrc",
  "biome.json",
  "biome.jsonc",
  ".prettierrc",
  ".prettierrc.json",
  ".prettierrc.yml",
  ".prettierrc.yaml",
  "prettier.config.js",
  "prettier.config.mjs",
  ".editorconfig",
  "ruff.toml",
  ".ruff.toml",
  ".golangci.yml",
  ".golangci.yaml",
  ".rubocop.yml",
  "rustfmt.toml",
  ".rustfmt.toml",
];

const AGENT_INSTRUCTION_FILES = ["AGENTS.md", "CLAUDE.md"];

export const CONVENTION_FILE_PATHS: readonly string[] = [...LINT_AND_FORMAT_CONFIG_FILES, ...AGENT_INSTRUCTION_FILES];

export const TRUNCATION_MARKER = "\n[truncated]";

interface ConventionBudget {
  readonly maxTokensPerFile: number;
  readonly maxTotalTokens: number;
}

const DEFAULT_CONVENTION_BUDGET: ConventionBudget = { maxTokensPerFile: 1500, maxTotalTokens: 4000 };

function priority(convention: RepoConvention): number {
  return CONVENTION_FILE_PATHS.indexOf(convention.path);
}

export function selectConventions(
  files: readonly RepoConvention[],
  budget: ConventionBudget = DEFAULT_CONVENTION_BUDGET,
): RepoConvention[] {
  const ranked = files
    .filter((file) => CONVENTION_FILE_PATHS.includes(file.path) && file.content.trim().length > 0)
    .toSorted((left, right) => priority(left) - priority(right));

  const selected: RepoConvention[] = [];
  let remaining = budget.maxTotalTokens;

  for (const file of ranked) {
    if (remaining <= 0) {
      break;
    }
    const tokens = encodeText(file.content);
    const limit = Math.min(budget.maxTokensPerFile, remaining);
    if (tokens.length <= limit) {
      selected.push(file);
      remaining -= tokens.length;
      continue;
    }
    selected.push({ path: file.path, content: `${decode(tokens.slice(0, limit))}${TRUNCATION_MARKER}` });
    remaining -= limit;
  }

  return selected;
}
