import { SEVERITY_RANK, type Finding, type ReviewInput, type TokenUsage } from "../../core/types.js";
import type { LlmProvider } from "../../llm/provider.js";
import { runReviewAgent, type ReviewAgentOutput } from "../agent.js";
import type { CandidateFinding } from "../score/scorer.js";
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
  readonly candidates: readonly CandidateFinding[];
  readonly usage: TokenUsage;
  readonly failures: readonly AgentFailure[];
}

interface MergedFinding {
  finding: Finding;
  roles: Set<AgentRole>;
}

type AgentOutcome =
  | { readonly ok: true; readonly role: AgentRole; readonly output: ReviewAgentOutput }
  | { readonly ok: false; readonly role: AgentRole; readonly error: unknown };

function shouldReplaceFinding(existing: Finding, candidate: Finding): boolean {
  const severityDiff = SEVERITY_RANK[candidate.severity] - SEVERITY_RANK[existing.severity];
  if (severityDiff !== 0) {
    return severityDiff > 0;
  }
  return candidate.body.length > existing.body.length;
}

function mergeAgentFindings(
  roleResults: readonly { readonly role: AgentRole; readonly findings: readonly Finding[] }[],
): CandidateFinding[] {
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

  return [...mergedByLocation.values()].map((entry) => ({
    finding: entry.finding,
    signals: { agentAgreementCount: entry.roles.size },
  }));
}

export async function runCoordinator(input: CoordinatorInput): Promise<CoordinatorOutput> {
  input.signal?.throwIfAborted();

  const routed = routeFilesToAgents(input.review.files, input.routing);
  const assignments = [...routed.entries()];
  if (assignments.length === 0) {
    return {
      candidates: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      failures: [],
    };
  }

  const outcomes: AgentOutcome[] = await Promise.all(
    assignments.map(async ([role, files]): Promise<AgentOutcome> => {
      try {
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
        return { ok: true, role, output };
      } catch (error) {
        return { ok: false, role, error };
      }
    }),
  );

  input.signal?.throwIfAborted();

  const successes: { readonly role: AgentRole; readonly findings: readonly Finding[] }[] = [];
  const failures: AgentFailure[] = [];
  let inputTokens = 0;
  let outputTokens = 0;

  for (const outcome of outcomes) {
    if (outcome.ok) {
      successes.push({ role: outcome.role, findings: outcome.output.findings });
      inputTokens += outcome.output.usage.inputTokens;
      outputTokens += outcome.output.usage.outputTokens;
    } else {
      failures.push({ role: outcome.role, error: outcome.error });
    }
  }

  if (successes.length === 0 && failures.length > 0) {
    const [first] = failures;
    if (failures.length === 1 && first !== undefined) {
      throw first.error;
    }
    throw new AggregateError(
      failures.map((failure) => failure.error),
      `All ${String(failures.length)} review agents failed`,
    );
  }

  return {
    candidates: mergeAgentFindings(successes),
    usage: { inputTokens, outputTokens },
    failures,
  };
}
