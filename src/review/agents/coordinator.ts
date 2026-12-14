import { SEVERITY_RANK, type Finding, type ReviewInput, type TokenUsage } from "../../core/types.js";
import type { LlmProvider } from "../../llm/provider.js";
import { runReviewAgent } from "../agent.js";
import type { ScoringSignals } from "../score/scorer.js";
import { routeFilesToAgents, type AgentPrompts, type AgentRole, type RoutingRules } from "./router.js";

export interface AgentFailure {
  readonly role: AgentRole;
  readonly error: unknown;
}

export interface CoordinatorInput {
  readonly provider: LlmProvider;
  readonly review: ReviewInput;
  readonly agentPrompts: AgentPrompts;
  readonly routing?: RoutingRules;
  readonly signal?: AbortSignal;
}

export interface CoordinatorOutput {
  readonly findings: readonly Finding[];
  readonly signals: readonly Partial<ScoringSignals>[];
  readonly usage: TokenUsage;
  readonly failures: readonly AgentFailure[];
}

interface MergedFinding {
  finding: Finding;
  roles: Set<AgentRole>;
}

function shouldReplaceFinding(existing: Finding, candidate: Finding): boolean {
  const severityDiff = SEVERITY_RANK[candidate.severity] - SEVERITY_RANK[existing.severity];
  if (severityDiff !== 0) {
    return severityDiff > 0;
  }
  return candidate.body.length > existing.body.length;
}

function mergeAgentFindings(
  roleResults: readonly { readonly role: AgentRole; readonly findings: readonly Finding[] }[],
): { readonly findings: Finding[]; readonly signals: Partial<ScoringSignals>[] } {
  const mergedByLocation = new Map<string, MergedFinding>();

  for (const { role, findings } of roleResults) {
    for (const finding of findings) {
      const key = `${finding.file}:${String(finding.line)}`;
      const existing = mergedByLocation.get(key);
      if (existing === undefined) {
        mergedByLocation.set(key, { finding, roles: new Set([role]) });
        continue;
      }

      existing.roles.add(role);
      if (shouldReplaceFinding(existing.finding, finding)) {
        existing.finding = finding;
      }
    }
  }

  const findings: Finding[] = [];
  const signals: Partial<ScoringSignals>[] = [];
  for (const entry of mergedByLocation.values()) {
    findings.push(entry.finding);
    signals.push({ agentAgreementCount: entry.roles.size });
  }

  return { findings, signals };
}

export async function runCoordinator(input: CoordinatorInput): Promise<CoordinatorOutput> {
  input.signal?.throwIfAborted();

  const routed = routeFilesToAgents(input.review.files, input.routing);
  const assignments = [...routed.entries()];
  if (assignments.length === 0) {
    return {
      findings: [],
      signals: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      failures: [],
    };
  }

  const settled = await Promise.allSettled(
    assignments.map(async ([role, files]) => {
      const output = await runReviewAgent({
        provider: input.provider,
        review: {
          title: input.review.title,
          description: input.review.description,
          files,
        },
        systemPrompt: input.agentPrompts[role],
        ...(input.signal !== undefined ? { signal: input.signal } : {}),
      });
      return { role, ...output };
    }),
  );

  input.signal?.throwIfAborted();

  const successes: { readonly role: AgentRole; readonly findings: readonly Finding[] }[] = [];
  const failures: AgentFailure[] = [];
  let inputTokens = 0;
  let outputTokens = 0;

  for (let index = 0; index < settled.length; index += 1) {
    const outcome = settled[index];
    const assignment = assignments[index];
    if (outcome === undefined || assignment === undefined) {
      continue;
    }

    if (outcome.status === "fulfilled") {
      successes.push({ role: outcome.value.role, findings: outcome.value.findings });
      inputTokens += outcome.value.usage.inputTokens;
      outputTokens += outcome.value.usage.outputTokens;
    } else {
      failures.push({ role: assignment[0], error: outcome.reason });
    }
  }

  if (successes.length === 0 && failures.length > 0) {
    throw failures[0]?.error;
  }

  const merged = mergeAgentFindings(successes);
  return {
    findings: merged.findings,
    signals: merged.signals,
    usage: { inputTokens, outputTokens },
    failures,
  };
}
