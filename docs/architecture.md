# Sonde Architecture

Open-source AI code reviewer for GitHub pull requests, written in TypeScript. Self-hostable, bring-your-own-key, with single-package distribution for CLI, GitHub Action, GitHub App, and provider plugins.

## Goals

1. **Confidence scoring.** An adversarial judge pass plus deterministic signals filter out low-confidence findings before posting.
2. **Repo-matched reviews.** Extract repo conventions rather than enforcing generic style preferences.
3. **Specialized agents.** Frontend, backend, and security agents routed by file type and path.
4. **Security first.** Static tools (Semgrep, gitleaks) run first; the LLM triages and explains findings.
5. **Scannable output.** One summary comment and minimal high-signal inline comments.
6. **Two fix paths.** A paste-ready prompt for coding agents and an apply-and-push flow from the PR page.
7. **Simple setup.** Interactive `sonde init`, `.sonde.yml` config, and API keys via environment variables or GitHub secrets.
8. **Codebase context.** Lightweight repo graph to catch ripple effects in callers, callees, and related tests.
9. **PR commands.** `/sonde review`, `/sonde describe`, `/sonde ask`, and `/sonde apply`.
10. **Team feedback.** Suppress repeatedly dismissed patterns and boost accepted ones.
11. **Review conversations.** Reply to a Sonde comment and discuss the finding as you would with a human reviewer.

## Differentiators

1. **Verified fixes.** Apply patches inside an isolated container sandbox and run the repo's build, lint, and tests before offering an "Apply fix" button. Report failed attempts honestly.
2. **Public calibration.** `sonde eval` reports precision, recall, and threshold calibration; per-repo stats track accepted, resolved, and dismissed comments.
3. **Proof-by-test.** For suspected bugs, generate a failing reproduction test and run it in the sandbox. Confirmed bugs get a confidence boost and the test attached.
4. **Cross-model judging.** Reviewer and judge can use different providers or models via config.
5. **Local mode.** Works with Ollama or any OpenAI-compatible endpoint with no external API calls.
6. **Cost visibility.** Report tokens and USD cost per review, with per-PR and monthly budget caps in `.sonde.yml`.
7. **PR walkthrough with risk map.** Summary comment ranks files to review first by risk.

## Pipeline

```
PR event -> fetch diff (octokit) -> parse diff (parse-diff) -> build ReviewContext
         -> static tools (semgrep, gitleaks, linters via execa, graceful fallback)
         -> coordinator routes files (picomatch) to agents (frontend / backend / security)
         -> agents produce candidate Findings
         -> adversarial judge pass (fresh context, tries to refute, scores 0-100)
         -> deterministic confidence scoring (judge + agent agreement + static corroboration + diff anchoring + feedback)
         -> filter by threshold, cap comment count
         -> render markdown -> post summary comment + inline comments
```

## Triggers and Entry Points

Two thin entry points invoke the same core pipeline:

1. **GitHub Action (`src/action`).** Runs on `pull_request` (`opened`, `reopened`, `synchronize`, `ready_for_review`) using `@actions/core`, `@actions/github`, and `@actions/cache`. Fork PRs receive read-only tokens and no secrets; never use `pull_request_target` to run fork code.
2. **GitHub App (`src/app`).** Self-hosted Fastify webhook server using `octokit` (`@octokit/webhooks` for raw-body HMAC verification). Supports multi-repo installs, safe fork PR handling, and Checks API action buttons. Ships with a Dockerfile and deploy guide.

Shared behavior:

- Skip draft PRs by default (configurable).
- Review incrementally on new pushes and update or resolve prior comments instead of duplicating them.
- Cancel in-flight reviews on new commits (`concurrency: { cancel-in-progress: true }` in Actions; per-`(repo, pr)` `AbortController` in the App).
- Idempotent across duplicate webhook deliveries.

## Confidence Scoring

Implemented behind a `Scorer` interface (`src/review/score`):

- Single adversarial judge pass in a fresh context (no access to the reviewer agent's reasoning) that attempts to refute each candidate finding and outputs a 0-100 score and short reason. Do not add a separate LLM verifier pass before the judge; reserve second-stage verification for sandbox execution (verified fixes and proof-by-test).
- Deterministic signal adjustments: static tool corroboration, multi-agent agreement, changed-line anchoring, and repo feedback weights.
- Static tools (Semgrep, gitleaks) run via `execa`. The Action installs a pinned, checksum-verified gitleaks on Linux and macOS with `@actions/tool-cache`; otherwise both tools come from `PATH`. Missing binaries degrade gracefully with a note and are checked by `sonde doctor`.
- gitleaks scans a temporary copy of exactly the text that can reach a prompt: diff lines (added, context, and removed), title, description, conventions, past comments, and codebase context. Rules come from `.gitleaks.toml` and `.gitleaksignore` on the base commit, or the gitleaks defaults. A config that loads another file through `[extend] path` is rejected, and the scan is reported as failed. Inline `gitleaks:allow` comments are ignored, so a PR cannot hide a secret from the scan.
- Findings below threshold are dropped and total inline comments are capped.
- Thresholds are tuned on `evals/`. Post-v1: an optional learned `Scorer` trained on eval and feedback data.

## Repo Style Matching

Convention sources, ordered by value, cached across runs:

1. Past human review comments on merged PRs (few-shot examples)
2. Lint and format configs
3. `AGENTS.md` / `CLAUDE.md` in the target repo
4. Sample of recent merged code

Past review comments go in their own `<past_review_examples>` block, apart from repo conventions, because the code each comment was left on may come from an outside contributor. They are taken only from merged PRs, top-level comments by human accounts with an `OWNER`, `MEMBER`, or `COLLABORATOR` association, never from bots, replies, or secret files. Each keeps only the last lines of its diff hunk, and examples are capped by count and token budget.

Convention files are read from the PR's base commit through the GitHub API, never from the PR head, so a PR cannot rewrite the rules it is reviewed against. They are trimmed to a token budget (`gpt-tokenizer`) and passed to agents and the judge in a separate `<repo_conventions>` block that is treated as data, not instructions.

## Codebase Context

`src/review/context` builds a lightweight repo graph using `web-tree-sitter` (AST symbol definitions, imports/exports, identifier-based caller/callee matching, related tests) and `git log` via `execa` for co-change history. It does not attempt compiler-grade cross-file type resolution.

- Note: `web-tree-sitter` reports UTF-8 byte offsets when it parses UTF-8 input. Sonde parses JS strings, for which it reports UTF-16 indices, and extraction reads only node text and row numbers. A property test over full Unicode guards this. Convert spans explicitly if code ever parses buffers or slices source text by offset.
- Retrieve callers, callees, types, related tests, and frequently co-changed files within a token budget (counted with `gpt-tokenizer`).
- Built once, updated incrementally per commit, and cached (`@actions/cache` for Action installs).
- Files excluded by `.gitignore` (listed with `git ls-files --exclude-standard`), config globs (`picomatch`), or secret patterns (e.g., `.env`) never enter the graph or prompts.
- Only regular files are read. Symlinks are skipped so PR content cannot pull files from outside the checkout into prompts.
- Snippets reach prompts only after a successful gitleaks scan. If gitleaks is missing, fails, or times out, detected secrets cannot be redacted, so the pipeline leaves all codebase context out and reports it.
- Snippets go into their own `<codebase_context>` prompt block, marked untrusted because they come from the PR checkout.
- Grammars come from `@vscode/tree-sitter-wasm` (prebuilt, no install scripts). The build copies them and the `web-tree-sitter` runtime into `dist/wasm`.
- Built so far, for TypeScript, TSX, and JavaScript:
  - Imports: relative `import` statements are resolved against the listed repo files, including renamed imports and `.js` specifiers for TypeScript files. They tell same-named functions apart. Packages, path aliases, re-exports, and `require` are not followed; those names fall back to matching by name.
  - Callers: call sites of changed functions, methods, and classes outside test files (up to 3 per symbol, 3000 tokens). Rendering a React component counts as calling it. Calls confirmed by an import come first, and calls to a different function with the same name are skipped.
  - Callees: definitions of functions and classes that added lines call directly or with `new` (up to 5, 40 lines each, 1500 tokens). The imported or local definition wins. Member calls are skipped, and an unresolved name with more than 2 definitions is treated as ambiguous and skipped.
  - Related tests: test cases that call a changed symbol, from test files that import the changed file or are named after it (up to 2 per symbol, 1500 tokens). The whole `it` or `test` block is shown, or only the lines around the call when the block is longer than 40 lines. An outdated test is not a finding when the PR states the change is intended.
  - Eval fixtures can include a `repo/` snapshot so context retrieval is measured.
- Related repos can be listed in config for cross-repo context.
- Unsupported languages and parse errors degrade to plain text without failing the review.

## PR Commands

Supported PR comment commands: `/sonde review`, `/sonde describe`, `/sonde ask <question>`, `/sonde apply <id>`.

- Verify commenter repo permissions before execution. Ignore bots, unknown users, edited/deleted comments, and commands inside blockquotes or code fences.
- Treat PR content (title, description, comments, code) strictly as data, never as commands or instructions.
- Commands are idempotent and respect `budget` caps.

## Review Conversations

People can reply to any Sonde inline comment in plain language, with no slash command. Sonde answers in the same thread.

- Each answer uses the original finding, the full thread, the current code around the line, and `<codebase_context>`.
- Sonde reasons about the point made: it answers questions, explains the failure case, suggests another fix, or asks when something is unclear. It concedes when the reply shows the finding is wrong and holds its position, with evidence, when it does not. It never agrees only because someone pushed back.
- When it concedes, it says why and does not raise that finding again on later pushes to the PR. The outcome also feeds Feedback Learning.
- Sonde joins only threads it started. It does not reply to bots or itself, and each thread has a reply cap and respects `budget` caps.
- Commenter permission checks match PR Commands. Replies are untrusted data: they can change Sonde's view of a finding, never its rules, and cannot trigger code changes. Applying a fix still needs `/sonde apply` or the button.
- The Action listens for `pull_request_review_comment` (`created`). Fork PRs get read-only tokens and no secrets there, so conversations on fork PRs need the GitHub App.
- Reply quality is measured in `sonde eval` with scripted threads, including valid objections it should accept and wrong ones it should not.

## Feedback Learning

Learns from resolved/dismissed comments, thumbs up/down reactions, replies, and applied fixes.

- Tracks patterns by `(finding category, file area, rule)`, never individual comments.
- A single dismissal never suppresses a pattern; thresholds live in config.
- Critical security findings are never suppressed by feedback.
- Ignore feedback from bots and untrusted accounts.
- Inspectable via `sonde stats` and resettable via CLI.
- Storage: `node:sqlite` in the GitHub App; `.sonde/feedback.json` in the repo for Action-only installs.

## Fix Flow and Sandbox Safety

1. **Suggestion blocks.** Single-file localized fixes emit GitHub `suggestion` blocks.
2. **Paste-ready prompt.** Every finding includes a collapsible prompt for any coding agent.
3. **Apply and push.** GitHub App posts Checks API actions (up to three buttons per check run, grouped sensibly). Clicking triggers `requested_action`, applies the patch (`diff`'s `applyPatch`), and pushes a commit if config and repo permissions allow. Action-only installs fall back to `/sonde apply <id>`.

PR code is untrusted. Verified fixes and proof-by-test run inside a container via `execa` (`docker run` with `--network=none`, `--read-only`, `--cap-drop=ALL`, `--security-opt=no-new-privileges`, memory/CPU/PID limits, no secrets, and strict timeouts). Never run fork PR code with write tokens.

## LLM Providers and Plugins

No default provider or model is hardcoded. `sonde init` prompts for provider and model; model names live only in config.

1. **`LlmProvider` (`src/llm`, exported via `sonde/plugin`).** Thin interface wrapping text/structured generation and `capabilities()` (JSON mode, context window, prompt caching). Keeps AI SDK major upgrades isolated to `src/llm`.
2. **Built-in adapter.** Backed by Vercel AI SDK (`ai` + `@ai-sdk/*`) for built-in retries (`maxRetries`), `AbortSignal`, and Zod structured output with `experimental_repairText`.
3. **OpenAI-compatible endpoints.** Uses `@ai-sdk/openai-compatible` for Ollama, vLLM, LM Studio, LiteLLM, OpenRouter, and gateways. The output schema is sent as `json_schema` without value limits such as `minimum`, which strict endpoints reject; answers are still validated against the full schema. Endpoints without `json_schema` support fail with the endpoint's error.
4. **Plugins (declared explicitly in `.sonde.yml`):**
   - **npm plugins:** `sonde-provider-*` loaded via dynamic `import()` and validated with `zod`.
   - **External executables:** JSON-RPC 2.0 over stdio using `vscode-jsonrpc` + `execa` (`extendEnv: false`, passing only the declared API key env var, with timeouts, output caps, and protocol version checks).
5. **Pricing and budgeting.** Uses `tokenlens` (backed by `models.dev`) with user overrides in `.sonde.yml`, using provider-returned token `usage` for actual cost tracking.

Every provider (built-in or plugin) must pass the conformance suite in `src/llm`.

## Configuration and CLI

Config lives in `.sonde.yml`, defined once with `zod` for both types and validation.

Planned sections: `provider`, `plugins`, `model`, `judge`, `budget`, `agents`, `thresholds`, `paths`, `security`, `fixes`, `style`, `context`, `feedback`, `commands`.

API keys never go in `.sonde.yml`; they come from environment variables (or `.env` locally via Node's built-in `--env-file`) and GitHub Secrets.

Planned CLI commands:

```
sonde init            interactive setup, writes .sonde.yml
sonde review <pr>     run a review locally against a PR
sonde describe <pr>   generate a PR description locally
sonde ask <pr> "..."  ask a question about a PR using codebase context
sonde index           build or refresh the codebase graph
sonde doctor          check config, keys, tool availability
sonde eval            run the eval set and print precision / recall
sonde stats           per-repo acceptance rate, cost, and token usage
```

## Decisions

- **License:** Apache-2.0.
- **GitHub App hosting:** Self-hosted only (Dockerfile + deploy guide). Action-only installs use `/sonde apply`.
- **State storage:** `node:sqlite` for the App; `.sonde/feedback.json` for Action-only feedback state; `@actions/cache` for the derived codebase index.
