import path from "node:path";
import { z } from "zod";
import { loadEvalFixtures, runEvalSuite } from "../../evals/runner.js";
import { formatEvalReport } from "../../evals/score.js";
import { ConfigError } from "../core/errors.js";
import { createAiSdkProvider } from "../llm/ai-sdk-adapter.js";
import { loadAgentPrompts, loadPrompt } from "../review/prompt.js";

const evalCommandOptionsSchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  baseUrl: z.string().min(1).optional(),
  fixtures: z.string().min(1),
});

export async function runEvalCommand(
  rawOptions: unknown,
  env: Readonly<Record<string, string | undefined>>,
  signal?: AbortSignal,
): Promise<string> {
  const parsed = evalCommandOptionsSchema.safeParse(rawOptions);
  if (!parsed.success) {
    throw new ConfigError(`Invalid sonde eval options:\n${z.prettifyError(parsed.error)}`);
  }

  const apiKey = env["SONDE_API_KEY"]?.trim() ?? "";
  if (apiKey.length === 0) {
    throw new ConfigError("SONDE_API_KEY environment variable is required for sonde eval.");
  }

  const { provider: providerName, model, baseUrl, fixtures: fixturesDir } = parsed.data;
  const provider = createAiSdkProvider({
    provider: providerName,
    model,
    apiKey,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
  });

  const [fixtures, agentPrompts, judgePrompt] = await Promise.all([
    loadEvalFixtures(path.resolve(fixturesDir)),
    loadAgentPrompts(),
    loadPrompt("judge"),
  ]);

  const report = await runEvalSuite({
    provider,
    fixtures,
    agentPrompts,
    judgePrompt,
    ...(signal !== undefined ? { signal } : {}),
  });

  return formatEvalReport(report);
}
