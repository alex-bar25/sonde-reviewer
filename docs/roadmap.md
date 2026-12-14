# Roadmap

V1 includes items 1 through 21, built in order so each step produces working, tested software. Item 22 is post-v1. Update this checklist as items are completed.

1. [x] Project skeleton, ESLint module boundary rules, CI (lint, format:check, typecheck, test, build)
2. [x] Minimal pipeline: fetch diff, one agent behind `LlmProvider`, post inline comments, triggered by a GitHub Action on PR open
3. [x] Eval harness with initial PR fixtures
4. [x] Adversarial judge pass, deterministic confidence scoring, and threshold filtering
5. [ ] Specialized agents and path routing
6. [ ] Security: Semgrep and gitleaks integration
7. [ ] Repo convention extraction
8. [ ] Codebase context graph: symbols, imports, callers/callees, retrieval beyond the diff
9. [ ] Rendering: summary comment, severity badges, snapshot tests
10. [ ] Suggestion blocks and paste-ready prompts
11. [ ] YAML config and `sonde init`
12. [ ] PR commands: `/sonde describe` and `/sonde ask` with commenter permission checks
13. [ ] GitHub App and apply button (Checks API), `/sonde apply` fallback
14. [ ] Cost tracking, budget caps, and cross-model judge config
15. [ ] Provider plugin system: npm and executable plugins, OpenAI-compatible endpoints, local Ollama mode
16. [ ] PR walkthrough with risk map
17. [ ] Feedback learning: suppress dismissed patterns, boost accepted ones
18. [ ] Sandbox and verified fixes: build, lint, and tests before showing the Apply button
19. [ ] Public calibration: `sonde eval` report and per-repo acceptance stats
20. [ ] Proof-by-test: reproduce suspected bugs with a failing test
21. [ ] Docs, README with eval numbers, v1 release (npm package, GitHub Action, App container image)
22. [ ] Post-v1: learned scorer trained on eval and feedback data, GitLab and Bitbucket support
