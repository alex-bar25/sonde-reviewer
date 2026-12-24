import * as core from "@actions/core";
import { z } from "zod";
import { ConfigError } from "../core/errors.js";
import { DEFAULT_MAX_COMMENTS, DEFAULT_MIN_CONFIDENCE } from "../review/pipeline.js";

const thresholdInputsSchema = z.object({
  minConfidence: z.coerce.number().int().min(0).max(100),
  maxComments: z.coerce.number().int().min(0).max(100),
});

interface ActionInputs {
  readonly githubToken: string;
  readonly provider: {
    readonly provider: string;
    readonly model: string;
    readonly apiKey: string;
    readonly baseUrl?: string;
  };
  readonly minConfidence: number;
  readonly maxComments: number;
}

export function readActionInputs(): ActionInputs {
  const githubToken = core.getInput("github-token", { required: true });
  const provider = core.getInput("provider", { required: true });
  const model = core.getInput("model", { required: true });
  const apiKey = core.getInput("api-key", { required: true });
  const baseUrl = core.getInput("base-url").trim();
  const minConfidence = core.getInput("min-confidence").trim();
  const maxComments = core.getInput("max-comments").trim();

  core.setSecret(githubToken);
  core.setSecret(apiKey);

  const thresholds = thresholdInputsSchema.safeParse({
    minConfidence: minConfidence.length > 0 ? minConfidence : DEFAULT_MIN_CONFIDENCE,
    maxComments: maxComments.length > 0 ? maxComments : DEFAULT_MAX_COMMENTS,
  });
  if (!thresholds.success) {
    throw new ConfigError(`Invalid min-confidence or max-comments action input:\n${z.prettifyError(thresholds.error)}`);
  }

  return {
    githubToken,
    provider: { provider, model, apiKey, ...(baseUrl.length > 0 ? { baseUrl } : {}) },
    ...thresholds.data,
  };
}
