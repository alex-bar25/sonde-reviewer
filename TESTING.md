# Testing

## Failure Rule

When a test fails:

1. Read the full failure output.
2. Assume the code is wrong first, find the root cause, and fix the code.
3. Change a test only if it encodes a wrong requirement, and explain why in the commit message.
4. If the intended behavior is unclear, ask Vlad before changing either side.

Never make a test pass by:

- Deleting or loosening assertions, or changing expected values to match broken output
- Adding `.skip`, `.only`, `.todo`, or commenting tests out
- Raising timeouts or adding sleeps to mask races
- Swallowing errors or using `@ts-ignore`, `@ts-expect-error`, or `as any`
- Running `vitest -u` without reviewing every changed snapshot line by line

## Workflow

- **Deterministic core (TDD):** Write a failing test first, verify it fails for the right reason, then implement and refactor. Applies to comment anchoring, scoring/thresholds, config validation, markdown rendering, feedback suppression logic, and command parsing.
- **Prompts and agent quality:** Covered by `sonde eval`, not unit tests.
- **Thin glue code:** Covered by integration and end-to-end tests.
- **Bug fixes:** Always start with a failing regression test that reproduces the bug.

## Tooling

- **Vitest:** Test runner (separate projects for unit, integration, e2e), built-in fake timers (`vi.useFakeTimers`), inline snapshots, and `@vitest/coverage-v8`.
- **`msw`:** HTTP faking for GitHub and LLM APIs.
- **`execa`:** Running the built CLI in e2e tests.
- **`fast-check`:** Property-based tests for our own invariants (e.g., anchoring never points outside a diff hunk, scores stay within `[0, 100]`, comment caps are never exceeded). Do not write fuzzers or tests to re-verify third-party libraries (`parse-diff`, `yaml`, `zod`, `@octokit/webhooks`).

## Test Layers

- **Unit (`src/**/*.test.ts`):** Pure logic, fast (<100 ms each), no network, no real clocks, no unseeded randomness. Use temporary directories via `node:fs/promises` `mkdtemp` and clean them up.
- **Integration (`test/integration/*.int.test.ts`):** Wire real internal modules together; fake only external edges with `msw` and a scripted `FakeLlmProvider` (valid responses, malformed JSON, empty output, errors, timeouts).
- **End-to-end (`test/e2e/`):** Run the built CLI via `execa` and full webhook/apply-fix flows against mock GitHub and fake LLM servers. Real container sandbox isolation tests run in a dedicated CI job and still gate merges.
- **Smoke (`test/smoke/*.smoke.test.ts`):** Install the real pinned third-party tools and check that our assumptions about them hold (for example, that a PR cannot hide a secret from gitleaks). They need the network, so they run with `pnpm test:smoke` in their own CI job, not in `pnpm test`. They never call an LLM or the GitHub API.
- **Tests vs. Evals:** Tests verify code correctness and **never call a real LLM or the real GitHub API**. Evals (`sonde eval`) measure review quality.

## Standards

- Test through the public contract so refactors do not break tests.
- Name tests by behavior (`it("skips comments anchored outside the diff")`).
- Assert exact values, structures, or typed error classes rather than `toBeDefined()` or `not.toThrow()`.
- Prefer small working fakes (`FakeLlmProvider`) over mock call expectations; when asserting mock calls, check their arguments.
- Keep fixtures small and inline. Use inline snapshots only for rendered GitHub markdown.
- Casts are allowed in tests only when passing intentionally invalid input to runtime validators.
- Tests must be deterministic and pass in parallel in any order. A flaky test is a bug; fix the root cause rather than retrying.

## High-Risk Invariants to Test

Focus edge-case tests on Sonde's own failure modes rather than re-testing upstream libraries:

- **Diff anchoring & suggestions:** Deleted lines, out-of-hunk lines, multi-line ranges, outdated comments after force push, suggestion blocks containing backticks/fences.
- **LLM failure modes:** Malformed/truncated/fenced JSON, hallucinated file paths or line numbers, duplicate findings, single agent failing while others succeed, token budget exceeded, cancellation via `AbortSignal`.
- **Prompt injection & permissions:** Instructions embedded in PR titles/diffs/comments never trigger commands or alter behavior; unauthorized users, bots, edited/deleted comments, and quoted/fenced commands are ignored.
- **Scoring & feedback:** Exact threshold boundaries (`N - 1`, `N`, `N + 1`), out-of-range/NaN scores, deterministic tie-breaking and comment capping; single dismissal never suppresses; critical security findings are never suppressed; corrupted feedback state fails safely.
- **Plugins & subprocesses:** Missing binaries (`semgrep`, `gitleaks`) degrade gracefully; crashing/hanging/flooding executable plugins hit timeouts and output caps; `extendEnv: false` isolates env vars.
- **Rendering & secrets:** Escaping `</details>`, backticks, raw HTML, and `@mentions`; comments exceeding GitHub's size limit; detected secrets redacted in comments and never logged.
- **Apply-fix & sandbox:** Stale patches that fail to apply, failed verification never gets an Apply button, permission checks before push, duplicate webhook idempotency, container timeout/network block/cleanup.

## CI Gate

All of these must pass before a change is done:

```
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm build
```

Coverage (`vitest run --coverage`) is a diagnostic signal, not a numeric target.
