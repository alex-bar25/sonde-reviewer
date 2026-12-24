# Roadmap

V1 includes items 1 through 22, built in order so each step produces working, tested software. Item 23 is post-v1. Update this checklist as items are completed.

1. [x] Project skeleton, ESLint module boundary rules, CI (lint, format:check, typecheck, test, build)
2. [x] Minimal pipeline: fetch diff, one agent behind `LlmProvider`, post inline comments, triggered by a GitHub Action on PR open
3. [x] Eval harness with initial PR fixtures
4. [x] Adversarial judge pass, deterministic confidence scoring, and threshold filtering
5. [x] Specialized agents and path routing
6. [x] Security: Semgrep and gitleaks integration
7. [x] Repo convention extraction: lint/format configs, `AGENTS.md`/`CLAUDE.md`, and past maintainer review comments (the recent merged code sample moved to step 8, where it can reuse the context graph)
8. [ ] Codebase context graph: symbols, imports, callers/callees, retrieval beyond the diff (callers of changed symbols, definitions of called functions, and relative imports in TS/TSX/JS done; related tests, co-change history, more languages, and a recent merged code sample remaining)
9. [ ] Rendering: summary comment, severity badges, snapshot tests
10. [ ] Suggestion blocks and paste-ready prompts
11. [ ] YAML config and `sonde init`
12. [ ] PR commands: `/sonde describe` and `/sonde ask` with commenter permission checks
13. [ ] Review conversations: reply to any Sonde comment and discuss it in the thread; Sonde explains, concedes, or defends the finding using the code and the thread so far
14. [ ] GitHub App and apply button (Checks API), `/sonde apply` fallback
15. [ ] Cost tracking, budget caps, and cross-model judge config
16. [ ] Provider plugin system: npm and executable plugins, OpenAI-compatible endpoints, local Ollama mode
17. [ ] PR walkthrough with risk map
18. [ ] Feedback learning: suppress dismissed patterns, boost accepted ones
19. [ ] Sandbox and verified fixes: build, lint, and tests before showing the Apply button
20. [ ] Public calibration: `sonde eval` report and per-repo acceptance stats
21. [ ] Proof-by-test: reproduce suspected bugs with a failing test
22. [ ] Docs, README with eval numbers, v1 release (npm package, GitHub Action, App container image)
23. [ ] Post-v1: learned scorer trained on eval and feedback data, GitLab and Bitbucket support

## Follow-ups

Known gaps found after step 6. Each names the step that should close it.

- [ ] Re-running on `synchronize` posts duplicate inline comments. Update or skip prior comments (step 9 for the Action, step 14 for the App).
- [ ] Agent findings are merged by `file:line`, so two different bugs on one line collapse into one. Merge by location and title or category (step 9).
- [ ] Static tool notes and agent failures only reach the Action log. Show them in the summary comment (step 9).
- [ ] gitleaks runs `dir .` over the whole checkout and filters to diff lines afterward. Limit the scan to the files that reach prompts: changed files and codebase context (step 8).
- [ ] gitleaks honors `.gitleaks.toml`, `.gitleaksignore`, and `gitleaks:allow` from the PR checkout, so a PR can hide a secret from the scan. Use trusted config from the base branch (step 11).
- [ ] The Action does not install Semgrep, and GitHub-hosted runners do not ship it, so it reports `unavailable`. Add pinned setup or document it (step 22 at the latest).
- [ ] `sonde eval` drops agent failures, so a failing agent silently lowers recall. Report failures per case (step 20).
- [ ] `sonde eval` scores only findings that pass the threshold. Add precision and recall per threshold for calibration (step 20).
- [ ] The eval set is saturated: fixtures 01 to 10 all pass on both `claude-haiku-5-5` and `claude-opus-5-5`, so it cannot show whether a prompt change helps. Add harder fixtures, including near-miss clean cases (step 20).
- [ ] `openai-compatible` providers never receive the output schema: the AI SDK drops it unless `supportsStructuredOutputs` is set, while `capabilities()` reports `structuredOutput: true`. Decide per endpoint and report it correctly (step 16).
- [ ] LLM requests set no timeout of their own, so they rely on Node `fetch` defaults (300 s for headers and for the body) and 2 retries. One stalled call can hold a review for about 15 minutes. Add an explicit request timeout (step 15).
