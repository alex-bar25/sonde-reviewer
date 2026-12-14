import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import { ConfigError, ProviderError } from "../core/errors.js";
import type {
  GenerateObjectRequest,
  GenerateObjectResult,
  LlmProvider,
} from "./provider.js";

export const aiSdkProviderConfigSchema = z
  .object({
    provider: z.enum(["openai", "anthropic", "google", "openai-compatible"]),
    model: z.string().trim().min(1),
    apiKey: z.string().trim().min(1),
    baseUrl: z.url().optional(),
    maxRetries: z.number().int().min(0).max(5).default(2),
  })
  .refine(
    (config) =>
      config.provider !== "openai-compatible" || config.baseUrl !== undefined,
    {
      error: "baseUrl is required when provider is openai-compatible",
      path: ["baseUrl"],
    },
  );

export type AiSdkProviderConfig = z.infer<typeof aiSdkProviderConfigSchema>;

function buildLanguageModel(config: AiSdkProviderConfig): LanguageModel {
  switch (config.provider) {
    case "openai": {
      const client = createOpenAI({
        apiKey: config.apiKey,
        ...(config.baseUrl !== undefined ? { baseURL: config.baseUrl } : {}),
      });
      return client(config.model);
    }
    case "anthropic": {
      const client = createAnthropic({
        apiKey: config.apiKey,
        ...(config.baseUrl !== undefined ? { baseURL: config.baseUrl } : {}),
      });
      return client(config.model);
    }
    case "google": {
      const client = createGoogleGenerativeAI({
        apiKey: config.apiKey,
        ...(config.baseUrl !== undefined ? { baseURL: config.baseUrl } : {}),
      });
      return client(config.model);
    }
    case "openai-compatible": {
      if (config.baseUrl === undefined) {
        throw new ConfigError(
          "baseUrl is required when provider is openai-compatible",
        );
      }
      const client = createOpenAICompatible({
        name: "openai-compatible",
        apiKey: config.apiKey,
        baseURL: config.baseUrl,
      });
      return client(config.model);
    }
  }
}

export function createAiSdkProvider(rawConfig: unknown): LlmProvider {
  const parsed = aiSdkProviderConfigSchema.safeParse(rawConfig);
  if (!parsed.success) {
    const summary = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "config"}: ${issue.message}`)
      .join("; ");
    throw new ConfigError(`Invalid LLM provider config: ${summary}`);
  }

  const config = parsed.data;
  const languageModel = buildLanguageModel(config);

  return {
    name: config.provider,
    capabilities() {
      return {
        structuredOutput: true,
        promptCaching: config.provider !== "google",
      };
    },
    async generateObject<T>(
      request: GenerateObjectRequest<T>,
      signal?: AbortSignal,
    ): Promise<GenerateObjectResult<T>> {
      try {
        const result = await generateText({
          model: languageModel,
          instructions: request.system,
          prompt: request.prompt,
          output: Output.object({
            schema: request.schema,
            ...(request.schemaName !== undefined
              ? { name: request.schemaName }
              : {}),
          }),
          maxRetries: config.maxRetries,
          ...(signal !== undefined ? { abortSignal: signal } : {}),
        });

        return {
          value: result.output,
          usage: {
            inputTokens: result.usage.inputTokens ?? 0,
            outputTokens: result.usage.outputTokens ?? 0,
          },
        };
      } catch (error) {
        if (error instanceof ProviderError) {
          throw error;
        }
        const message =
          error instanceof Error ? error.message : "Unknown provider error";
        throw new ProviderError(
          `LLM generation failed (${config.provider}): ${message}`,
          { cause: error },
        );
      }
    },
  };
}
