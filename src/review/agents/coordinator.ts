import { errorMessage } from "../../core/errors.js";
import {
  addUsage,
  EMPTY_USAGE,
  SEVERITY_RANK,
  type Finding,
  type ReviewInput,
  type TokenUsage,
} from "../../core/types.js";
import type { LlmProvider } from "../../llm/provider.js";
import { runReviewAgent, type ReviewAgentOutput } from "../agent.js";
import type { CandidateFinding } from "../score/scorer.js";
import { routeFilesToAgents, type AgentPrompts, type AgentRole, type RoutingRules } from "./router.js";

export interface AgentFailure {
  readonly role: AgentRole;
  readonly error: unknown;
}

interface CoordinatorInput {
  readonly provider: LlmProvider;
  readonly review: ReviewInput;
  readonly agentPrompts: AgentPrompts;
  readonly routing?: RoutingRules | undefined;
  readonly signal?: AbortSignal | undefined;
}

interface CoordinatorOutput {
  readonly candidates: readonly CandidateFinding[];
  readonly usage: TokenUsage;
  readonly failures: readonly AgentFailure[];
}

interface RoleFindings {
  readonly role: AgentRole;
  readonly findings: readonly Finding[];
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

function mergeAgentFindings(roleResults: readonly RoleFindings[]): CandidateFinding[] {
  const mergedByProblem = new Map<string, MergedFinding>();

  for (const { role, findings } of roleResults) {
    for (const finding of findings) {
      const key = `${finding.file}:${String(finding.line)}:${finding.category}`;
      const existing = mergedByProblem.get(key);
      if (existing === undefined) {
        mergedByProblem.set(key, { finding, roles: new Set([role]) });
        continue;
      }

      existing.roles.add(role);
      if (shouldReplaceFinding(existing.finding, finding)) {
        existing.finding = finding;
      }
    }
  }

  return [...mergedByProblem.values()].map((entry) => ({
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
      usage: EMPTY_USAGE,
      failures: [],
    };
  }

  const outcomes: AgentOutcome[] = await Promise.all(
    assignments.map(async ([role, files]): Promise<AgentOutcome> => {
      try {
        const output = await runReviewAgent({
          provider: input.provider,
          review: { ...input.review, files },
          systemPrompt: input.agentPrompts[role],
          signal: input.signal,
        });
        return { ok: true, role, output };
      } catch (error) {
        return { ok: false, role, error };
      }
    }),
  );

  input.signal?.throwIfAborted();

  const successes: RoleFindings[] = [];
  const failures: AgentFailure[] = [];
  let usage = EMPTY_USAGE;

  for (const outcome of outcomes) {
    if (outcome.ok) {
      successes.push({ role: outcome.role, findings: outcome.output.findings });
      usage = addUsage(usage, outcome.output.usage);
    } else {
      failures.push({ role: outcome.role, error: outcome.error });
    }
  }

  if (successes.length === 0 && failures.length > 0) {
    const [first] = failures;
    if (failures.length === 1 && first !== undefined) {
      throw first.error;
    }
    const reasons = failures.map(({ role, error }) => `${role}: ${errorMessage(error)}`);
    throw new AggregateError(
      failures.map((failure) => failure.error),
      `All ${String(failures.length)} review agents failed. ${reasons.join("; ")}`,
    );
  }

  return {
    candidates: mergeAgentFindings(successes),
    usage,
    failures,
  };
}
