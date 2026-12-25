# Roadmap

V1 includes items 1 through 22, built in order so each step produces working, tested software. Item 23 is post-v1. Update this checklist as items are completed.

1. [x] Project skeleton, ESLint module boundary rules, CI (lint, format:check, typecheck, test, build)
2. [x] Minimal pipeline: fetch diff, one agent behind `LlmProvider`, post inline comments, triggered by a GitHub Action on PR open
3. [x] Eval harness with initial PR fixtures
4. [x] Adversarial judge pass, deterministic confidence scoring, and threshold filtering
5. [x] Specialized agents and path routing
6. [x] Security: Semgrep and gitleaks integration
7. [x] Repo convention extraction: lint/format configs, `AGENTS.md`/`CLAUDE.md`, and past maintainer review comments (the recent merged code sample moved to step 8, where it can reuse the context graph)
8. [x] Codebase context graph: symbols, imports, callers/callees, related tests, co-change history, and recent merged code samples, for TypeScript, JavaScript, and seven more languages
9. [x] Rendering: review summary, severity badges, snapshot tests, and no repeated comments on later pushes
10. [x] Suggestion blocks and paste-ready prompts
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

- [ ] The GitHub App must also skip problems that earlier Sonde comments cover, as the Action does (step 14).
- [ ] A file that crashes the WASM parser turns codebase context off for the whole process. The App runs for a long time, so it must parse in a worker it can restart (step 14).
- [ ] GitHub refuses to return a diff over 300 files or 20,000 lines, and Sonde sets no token budget for the diff, so a very large PR fails or costs a lot. Read files through `pulls.listFiles` and cap what each agent sees (step 15).
- [ ] When every agent or the judge fails, a leaked key that gitleaks already confirmed is not posted. A finding without a judge verdict counts as 0, so it is dropped silently (step 15).
- [ ] The Action does not install Semgrep, and GitHub-hosted runners do not ship it, so it reports `unavailable`. Add pinned setup or document it (step 22 at the latest).
- [ ] `sonde eval` drops agent failures, so a failing agent silently lowers recall. Report failures per case (step 20).
- [ ] `sonde eval` scores only findings that pass the threshold. Add precision and recall per threshold for calibration (step 20).
- [ ] LLM requests set no timeout of their own, so they rely on Node `fetch` defaults (300 s for headers and for the body) and 2 retries. One stalled call can hold a review for about 15 minutes. Add an explicit request timeout (step 15).
